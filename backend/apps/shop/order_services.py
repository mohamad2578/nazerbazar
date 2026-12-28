"""منطق ثبت و گردش سفارش (لایه سرویس؛ نه API).

`place_order` در یک تراکنش: اعتبارسنجی اقلام/بسته‌ها، قفل ردیف کالاها، کنترل موجودی و سقف خرید هر کاربر، محاسبه مبلغ (تخفیف بسته،
مالیات و هزینه ارسال فروشگاه ویژه)، شماره فاکتور و کسر موجودی از دفتر انبار. **تماس با درگاه داخل تراکنش نیست**:
بعد از ثبت، `start_online_payment` صدا زده می‌شود و در صورت خطا سفارش لغو و موجودی آزاد می‌شود.

وضعیت‌ها: awaiting_payment → new → confirmed → preparing → ready → out_for_delivery → delivered، و canceled.
لغو: موجودی برمی‌گردد و پرداخت‌شده به کیف پول بازگردانده می‌شود. سفارش اینترنتیِ پرداخت‌نشده بعد از `UNPAID_TTL` (۳۰ دقیقه) با
`expire_unpaid_orders` (از `daily_jobs` و ویترین) لغو می‌شود.
"""
from datetime import timedelta

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from apps.accounts.models import User, notify
from apps.core.utils import normalize_mobile, tracking_code
from apps.orgs.models import Store

from . import coupons, inventory, wallet
from . import delivery as delivery_mod
from .commerce import PurchaseRequest, ShopBundle, UserAddress, WalletTx
from .models import ShopProduct
from .orders import Order, OrderEvent, OrderItem

MAX_QTY = 99
# سفارش اینترنتی که پرداختش تکمیل نشود پس از این مدت لغو و موجودی‌اش آزاد می‌شود
UNPAID_TTL = timedelta(minutes=30)


def _clean_qty(v) -> int:
    try:
        return max(1, min(MAX_QTY, int(v or 1)))
    except (TypeError, ValueError):
        return 1


def _qty_map(rows, key: str) -> dict[int, int]:
    """[{product|bundle: id, quantity: n}] را امن به {id: n} تبدیل می‌کند (ورودی نامعتبر → خطای ۴۰۰ نه ۵۰۰)."""
    out: dict[int, int] = {}
    if not isinstance(rows, list):
        raise ValidationError({"items": "فهرست اقلام نامعتبر است."})
    for r in rows[:100]:
        if not isinstance(r, dict) or not r.get(key):
            continue
        try:
            pk = int(r[key])
        except (TypeError, ValueError):
            raise ValidationError({"items": "شناسه کالا نامعتبر است."})
        out[pk] = out.get(pk, 0) + _clean_qty(r.get("quantity"))
    return out


def _coord(v, lo: float, hi: float):
    """مختصات جغرافیایی را اعتبارسنجی و به ۶ رقم اعشار گرد می‌کند؛ مقدار خالی None است."""
    if v in (None, ""):
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        raise ValidationError({"address": "موقعیت نقشه نامعتبر است."})
    if not lo <= f <= hi:
        raise ValidationError({"address": "موقعیت نقشه نامعتبر است."})
    return round(f, 6)


def expire_unpaid_orders(store: Store | None = None, limit: int = 100) -> int:
    """سفارش‌های اینترنتی پرداخت‌نشده‌ی قدیمی‌تر از مهلت را لغو و موجودی‌شان را آزاد می‌کند (دسته‌ای، با سقف)."""
    cutoff = timezone.now() - UNPAID_TTL
    from .commerce import Payment

    # سفارشی که همین حالا پرداختش در درگاه در جریان است (۱۵ دقیقه‌ی اخیر) لغو نمی‌شود
    live = Payment.objects.filter(status=Payment.Status.PENDING, created_at__gte=timezone.now() - timedelta(minutes=15),
                                  order__isnull=False).values("order_id")
    qs = Order.objects.filter(status=Order.Status.AWAITING_PAYMENT, created_at__lt=cutoff).exclude(pk__in=live)
    if store is not None:
        qs = qs.filter(store=store)
    n = 0
    for o in qs.order_by("created_at")[:limit]:
        release_unpaid_order(o, "پرداخت در مهلت مقرر انجام نشد")
        n += 1
    return n


def _approved_requests_for(customer: User, found: dict, need: dict) -> list:
    """کالاهای نیازمند درخواست: برای هر کدام باید درخواست تاییدشدهٔ مصرف‌نشده با تعداد کافی باشد؛ همان‌ها مصرف می‌شوند."""
    out = []
    for pid, qty in need.items():
        p = found[pid]
        if not p.needs_request:
            continue
        rows = list(PurchaseRequest.objects.select_for_update().filter(user=customer, product=p, status=PurchaseRequest.Status.APPROVED).order_by("created_at"))
        got, picked = 0, []
        for r in rows:
            if got >= qty:
                break
            picked.append(r)
            got += r.quantity
        if got < qty:
            raise ValidationError({"items": f"برای خرید «{p.name}» ابتدا باید درخواست ثبت و توسط واحد فروش تایید شود"
                                            + (f"؛ تعداد تاییدشدهٔ شما {got} عدد است." if got else ".")})
        out += picked
    return out


@transaction.atomic
def place_order(customer: User, store: Store, rows: list[dict], data: dict, bundles: list[dict] | None = None,
                callback_url: str = "") -> Order:
    """ثبت سفارش از ویترین یک فروشگاه. rows: [{product, quantity}]، bundles: [{bundle, quantity}]"""
    if store.status != Store.Status.ACTIVE:
        raise ValidationError({"store": "این فروشگاه در حال حاضر فعال نیست."})
    bundles = bundles or []
    if not rows and not bundles:
        raise ValidationError({"items": "سبد خرید خالی است."})
    expire_unpaid_orders(store)
    if Order.objects.filter(customer=customer, store=store, status=Order.Status.AWAITING_PAYMENT).count() >= 5:
        raise ValidationError({"items": "چند سفارش پرداخت‌نشده دارید؛ ابتدا آن‌ها را پرداخت یا لغو کنید (در «سفارش‌های من»)."})

    # ── اقلام درخواستی (کالاهای تکی + اجزای بسته‌ها) ──
    singles = {pk: min(MAX_QTY, q) for pk, q in _qty_map(rows, "product").items()}
    bundle_qty = {pk: min(MAX_QTY, q) for pk, q in _qty_map(bundles, "bundle").items()}
    if not singles and not bundle_qty:
        raise ValidationError({"items": "سبد خرید خالی است."})
    bundle_objs = {
        b.pk: b for b in ShopBundle.objects.filter(pk__in=bundle_qty, store=store, is_active=True).prefetch_related("items")
    }
    if set(bundle_qty) - set(bundle_objs):
        raise ValidationError({"items": "برخی بسته‌های پیشنهادی دیگر موجود نیستند؛ سبد خرید را به‌روز کنید."})

    need: dict[int, int] = dict(singles)
    for bid, bq in bundle_qty.items():
        for it in bundle_objs[bid].items.all():
            need[it.product_id] = need.get(it.product_id, 0) + it.quantity * bq

    products = ShopProduct.objects.select_for_update().filter(
        pk__in=need, store=store, is_active=True, is_available=True, status=ShopProduct.Status.APPROVED
    )
    found = {p.pk: p for p in products}
    if set(need) - set(found):
        raise ValidationError({"items": "برخی کالاها دیگر موجود نیستند؛ سبد خرید را به‌روز کنید."})
    # کالای اصلی انبار (مثلا برنج به کیلو) که بستهٔ فروش دارد مستقیم فروخته نمی‌شود؛ بستهٔ فروش از موجودی آن کم می‌کند
    if ShopProduct.objects.filter(pk__in=need, pack_products__isnull=False).exists():
        raise ValidationError({"items": "برخی کالاها دیگر موجود نیستند؛ سبد خرید را به‌روز کنید."})
    to_consume = _approved_requests_for(customer, found, need)
    owner_map = {o.pk: o for o in ShopProduct.objects.select_for_update().filter(pk__in={p.base_product_id for p in found.values() if p.base_product_id})}

    def owner_of(p):
        return owner_map[p.base_product_id] if p.base_product_id else p

    def factor_of(p):
        return max(1, p.base_qty) if p.base_product_id else 1

    # ── موجودی و سقف خرید هر کاربر ──
    bought = dict(
        OrderItem.objects.filter(order__customer=customer, product__in=found)
        .exclude(order__status=Order.Status.CANCELED)
        .values_list("product").annotate(n=Sum("quantity"))
    )
    used: dict[int, int] = {}
    for pid, qty in need.items():
        p = found[pid]
        owner, fac = owner_of(p), factor_of(p)
        if owner.stock is not None:
            avail = owner.stock // fac
            used[owner.pk] = used.get(owner.pk, 0) + qty * fac
            if avail < qty or used[owner.pk] > owner.stock:
                raise ValidationError({"items": f"«{p.name}» ناموجود است." if avail <= 0 else
                                       f"از «{p.name}» بیش از {avail} عدد موجود نیست."})
        if p.per_user_limit is not None:
            left = max(0, p.per_user_limit - (bought.get(pid) or 0))
            if qty > left:
                raise ValidationError({"items": f"سقف خرید «{p.name}» برای هر کاربر {p.per_user_limit} عدد است"
                                                + (f" و شما {left} عدد دیگر می‌توانید بخرید." if left else " و سهمیه شما تکمیل شده است.")})

    # ── تحویل و نشانی ──
    phone = normalize_mobile(data.get("customer_phone") or customer.mobile)
    delivery = data.get("delivery") or Order.Delivery.PICKUP
    if delivery not in Order.Delivery.values:
        raise ValidationError({"delivery": "نحوه تحویل نامعتبر است."})
    address = str(data.get("address") or "").strip()[:300]
    lat, lng = _coord(data.get("lat"), -90, 90), _coord(data.get("lng"), -180, 180)
    if delivery == Order.Delivery.DELIVERY:
        if data.get("address_id"):
            try:
                saved = UserAddress.objects.filter(pk=int(data["address_id"]), user=customer).first()
            except (TypeError, ValueError):
                saved = None
            if not saved:
                raise ValidationError({"address": "نشانی انتخاب‌شده یافت نشد."})
            address, lat, lng = saved.address, saved.lat, saved.lng
            phone = normalize_mobile(saved.receiver_phone) if saved.receiver_phone else phone
        if not address:
            raise ValidationError({"address": "برای ارسال به نشانی، نشانی را وارد یا انتخاب کنید."})
        if store.is_featured and (lat is None or lng is None or lat == "" or lng == ""):
            raise ValidationError({"address": "موقعیت نشانی روی نقشه را مشخص کنید تا پیک بتواند پیدا کند."})
    else:
        address, lat, lng = "", None, None

    method = data.get("payment_method") or Order.Payment.CASH
    if method not in Order.Payment.values:
        raise ValidationError({"payment_method": "روش پرداخت نامعتبر است."})
    if store.is_featured:
        # فروشگاه ویژه با پرداخت اینترنتی یا کیف پول و ارسال با پیک می‌فروشد
        if method not in (Order.Payment.ONLINE, Order.Payment.WALLET):
            raise ValidationError({"payment_method": "خرید از فروشگاه ویژه با پرداخت اینترنتی یا کیف پول انجام می‌شود."})
        if delivery != Order.Delivery.DELIVERY:
            raise ValidationError({"delivery": "سفارش‌های فروشگاه ویژه فقط با پیک ارسال می‌شود."})

    slot = (None, None, None)
    if store.is_featured and delivery == Order.Delivery.DELIVERY and delivery_mod.enabled(store):
        # ظرفیت بازه زیر قفل ردیف تنظیمات بررسی می‌شود تا دو سفارش همزمان ظرفیت را رد نکنند
        inventory.get_settings(store)
        from .erp import StoreSettings

        StoreSettings.objects.select_for_update().get(store=store)
        slot = delivery_mod.claim(store, data.get("delivery_date"), data.get("delivery_start"))

    order = Order.objects.create(
        delivery_date=slot[0], delivery_start=slot[1], delivery_end=slot[2],
        code=tracking_code("S"), store=store, customer=customer,
        customer_name=str(data.get("customer_name") or customer.full_name or "مشتری").strip()[:120], customer_phone=phone,
        delivery=delivery, address=address, lat=lat, lng=lng, note=str(data.get("note") or "").strip()[:1000],
        payment_method=method,
        status=Order.Status.AWAITING_PAYMENT if method == Order.Payment.ONLINE else Order.Status.NEW,
    )

    # ── اقلام سفارش و محاسبه مبلغ ──
    gross, discount = 0, 0
    for pid, qty in singles.items():
        p = found[pid]
        OrderItem.objects.create(order=order, product=p, name=p.name, unit_display=p.get_unit_display(),
                                 price=p.price, list_price=max(p.old_price or 0, p.price), cost_price=owner_of(p).cost_price * factor_of(p),
                                 quantity=qty)
        gross += p.price * qty
    for bid, bq in bundle_qty.items():
        b = bundle_objs[bid]
        unit_sum = 0
        for it in b.items.all():
            p = found[it.product_id]
            OrderItem.objects.create(order=order, product=p, name=p.name, unit_display=p.get_unit_display(),
                                     price=p.price, list_price=max(p.old_price or 0, p.price), cost_price=owner_of(p).cost_price * factor_of(p),
                                     bundle_name=b.title, quantity=it.quantity * bq)
            unit_sum += p.price * it.quantity
        gross += unit_sum * bq
        discount += max(0, unit_sum - b.price) * bq
    goods = gross - discount
    coupon, coupon_discount = None, 0
    if str(data.get("coupon") or "").strip():
        coupon, coupon_discount = coupons.apply(store, data["coupon"], customer, goods, lock=True, ignore_order=order)
        goods -= coupon_discount
    tax = fee = 0
    if store.is_featured:
        # مالیات، هزینه ارسال و شماره فاکتور فقط برای فروشگاه ویژه (طبق تنظیمات مالی خودش)
        fin = inventory.get_settings(store)
        tax = round(goods * fin.vat_percent / 100)
        if delivery == Order.Delivery.DELIVERY:
            fee = delivery_mod.fee_for(fin, goods)
        order.invoice_no = inventory.next_invoice_no(store)
    order.discount, order.tax, order.delivery_fee = discount, tax, fee
    order.coupon, order.coupon_code, order.coupon_discount = coupon, coupon.code if coupon else "", coupon_discount
    order.total = goods + tax + fee
    if method == Order.Payment.ONLINE and order.total < 1_000:
        raise ValidationError({"items": "مبلغ سفارش برای پرداخت اینترنتی بسیار کم است."})
    order.save(update_fields=["discount", "tax", "delivery_fee", "total", "invoice_no", "coupon", "coupon_code", "coupon_discount"])

    for pid, qty in need.items():
        p = found[pid]
        owner = owner_of(p)
        if owner.stock is not None:
            inventory.record(owner.pk, -qty * factor_of(p), inventory.Kind.SALE, ref=order.code, note=f"سفارش {order.code}")
    OrderEvent.objects.create(order=order, status=order.status, actor=customer, note="سفارش ثبت شد.")
    for pr in to_consume:
        pr.status, pr.order = PurchaseRequest.Status.ORDERED, order
        pr.save(update_fields=["status", "order", "updated_at"])

    # ── پرداخت ──
    order.payment_url = ""
    if method == Order.Payment.WALLET:
        wallet.debit(customer, order.total, WalletTx.Kind.ORDER, f"پرداخت سفارش {order.code}", order=order)
        order.payment_status = Order.PaymentStatus.PAID
        order.save(update_fields=["payment_status"])
        _notify_store(order)
    elif method != Order.Payment.ONLINE:
        _notify_store(order)
    # پرداخت اینترنتی: درخواست درگاه بعد از ثبت قطعی سفارش و بیرون از تراکنش انجام می‌شود (start_online_payment)
    return order


def start_online_payment(order: Order, callback_url: str) -> str:
    """درخواست پرداخت به درگاه برای سفارش «در انتظار پرداخت»؛ نشانی پرداخت را برمی‌گرداند.

    اگر درگاه در دسترس نباشد، سفارش همین‌جا لغو و موجودی آزاد می‌شود تا چیزی بی‌دلیل معلق نماند.
    """
    from . import payments

    sep = "&" if "?" in callback_url else "?"
    try:
        _, url = payments.start(
            order.customer, order.total, "order", f"{callback_url}{sep}order={order.code}", order=order,
            description=f"سفارش {order.code} — {order.store.name}", store=order.store,
        )
    except ValidationError:
        release_unpaid_order(order, "درگاه پرداخت در دسترس نبود")
        raise
    return url


def _notify_store(order: Order) -> None:
    """سفارش جدید: برای فروشگاه ویژه به واحد فروش (و مدیر)، وگرنه به مالک."""
    from . import staff

    staff.notify_units(
        order.store, ["sales"], f"سفارش جدید {order.code}",
        f"{order.customer_name} — {order.total:,} ریال ({order.items.count()} قلم)؛ منتظر تایید واحد فروش", "/panel/orders",
    )


@transaction.atomic
def mark_order_paid(order: Order, paid_amount: int = 0) -> None:
    order = Order.objects.select_for_update().get(pk=order.pk)
    if order.payment_status in (Order.PaymentStatus.PAID, Order.PaymentStatus.REFUNDED):
        # پرداخت دوم برای سفارشی که قبلا پرداخت شده؛ پول مشتری نمی‌سوزد و به کیف پولش برمی‌گردد
        if paid_amount:
            wallet.credit(order.customer, paid_amount, WalletTx.Kind.REFUND, f"پرداخت تکراری سفارش {order.code}", order=order)
        return
    if order.status == Order.Status.CANCELED:
        # پرداخت بعد از لغو (مثلا پس از انقضای مهلت) به کیف پول برمی‌گردد تا پول مشتری نسوزد
        order.payment_status = Order.PaymentStatus.PAID
        order.save(update_fields=["payment_status"])
        _refund(order, "پرداخت پس از لغو سفارش")
        return
    order.payment_status = Order.PaymentStatus.PAID
    if order.status == Order.Status.AWAITING_PAYMENT:
        order.status = Order.Status.NEW
    order.save(update_fields=["payment_status", "status", "updated_at"])
    OrderEvent.objects.create(order=order, status=order.status, note="پرداخت اینترنتی انجام شد.")
    _notify_store(order)


def _restore_stock(order: Order) -> None:
    """فقط همان مقداری که هنگام ثبت سفارش از انبار کسر شده برمی‌گردد (دفتر انبار مرجع است)."""
    # درخواست‌های خرید مصرف‌شده در این سفارش دوباره قابل استفاده می‌شوند
    PurchaseRequest.objects.filter(order=order, status=PurchaseRequest.Status.ORDERED).update(status=PurchaseRequest.Status.APPROVED, order=None)
    from .erp import StockMovement

    K = StockMovement.Kind
    rows = StockMovement.objects.filter(ref=order.code, kind__in=(K.SALE, K.SALE_CANCEL)).values_list("product_id", "kind", "qty")
    left: dict[int, int] = {}
    for pid, kind, qty in rows:
        left[pid] = left.get(pid, 0) + (-qty if kind == K.SALE else -qty)
    for it in order.items.select_related("product", "product__base_product"):
        p = it.product
        if not p:
            continue
        owner, fac = p.stock_owner, p.stock_factor          # بستهٔ فروش: موجودی به کالای اصلی برمی‌گردد (تعداد × واحد هر بسته)
        give = min(it.quantity * fac, left.get(owner.pk, 0))
        if give > 0:
            left[owner.pk] -= give
            inventory.record(owner.pk, give, inventory.Kind.SALE_CANCEL, ref=order.code,
                             unit_cost=(it.cost_price // fac) or None, note=f"لغو سفارش {order.code}")


def _refund(order: Order, note: str) -> None:
    if order.payment_status == Order.PaymentStatus.PAID and order.total:
        wallet.credit(order.customer, order.total, WalletTx.Kind.REFUND, f"{note} — سفارش {order.code}", order=order)
        order.payment_status = Order.PaymentStatus.REFUNDED
        order.save(update_fields=["payment_status"])


@transaction.atomic
def release_unpaid_order(order: Order, note: str) -> None:
    """لغو سفارش اینترنتیِ پرداخت‌نشده و آزادکردن موجودی."""
    order = Order.objects.select_for_update().get(pk=order.pk)
    if order.status != Order.Status.AWAITING_PAYMENT:
        return
    order.status = Order.Status.CANCELED
    order.closed_at = timezone.now()
    order.save(update_fields=["status", "closed_at", "updated_at"])
    _restore_stock(order)
    OrderEvent.objects.create(order=order, status=order.status, note=note)


# وضعیت‌هایی که فروشنده از هر وضعیت می‌تواند به آن‌ها برود
STORE_TRANSITIONS = {
    Order.Status.NEW: {Order.Status.CONFIRMED, Order.Status.CANCELED},
    Order.Status.CONFIRMED: {Order.Status.PREPARING, Order.Status.READY, Order.Status.CANCELED},
    Order.Status.PREPARING: {Order.Status.READY, Order.Status.CANCELED},
    Order.Status.READY: {Order.Status.OUT_FOR_DELIVERY, Order.Status.DELIVERED, Order.Status.CANCELED},
    Order.Status.OUT_FOR_DELIVERY: {Order.Status.DELIVERED, Order.Status.READY, Order.Status.CANCELED},
}


@transaction.atomic
def change_order_status(order: Order, actor: User, status: str, note: str = "", as_customer: bool = False) -> Order:
    note = str(note or "").strip()[:300]
    if status not in Order.Status.values:
        raise ValidationError({"status": "وضعیت نامعتبر است."})
    order = Order.objects.select_for_update().get(pk=order.pk)
    from . import staff as _staff

    # مدیر یا کارمند فروشگاه که خودش هم مشتری همین سفارش است (مثلا هنگام آزمایش)، در پنل به‌عنوان فروشنده عمل می‌کند؛
    # فقط وقتی از «سفارش‌های من» لغو می‌کند (as_customer) مشتری حساب می‌شود
    is_customer = order.customer_id == actor.pk and (as_customer or _staff.unit_of(actor, order.store) is None)
    if is_customer:
        # مشتری فقط تا پیش از آماده‌سازی می‌تواند سفارش خود را لغو کند
        if status != Order.Status.CANCELED or order.status not in (
            Order.Status.AWAITING_PAYMENT, Order.Status.NEW, Order.Status.CONFIRMED
        ):
            raise ValidationError({"status": "در این مرحله امکان لغو توسط شما وجود ندارد."})
    elif status not in STORE_TRANSITIONS.get(order.status, set()):
        raise ValidationError({"status": "تغییر وضعیت از این مرحله مجاز نیست."})
    else:
        from . import staff

        staff.check_transition(actor, order, status)     # فروشگاه ویژه: هر مرحله با واحد خودش

    if (status == Order.Status.DELIVERED and not is_customer and order.status == Order.Status.READY
            and order.delivery == Order.Delivery.DELIVERY and order.courier_id):
        raise ValidationError({"status": "سفارشی که پیک دارد باید اول «در مسیر» شود و بعد تحویل داده شود."})
    order.status = status
    if status == Order.Status.CONFIRMED and not is_customer:
        order.approved_by, order.approved_at = actor, timezone.now()
    if note:
        order.store_note = note
    if status in (Order.Status.DELIVERED, Order.Status.CANCELED):
        order.closed_at = timezone.now()
    if status == Order.Status.DELIVERED:
        order.delivered_at = timezone.now()
        if order.courier_id:
            order.courier_fee = order.courier.fee_per_delivery
    if status == Order.Status.DELIVERED and order.payment_method == Order.Payment.CASH:
        order.payment_status = Order.PaymentStatus.PAID    # پول نقد هنگام تحویل دریافت شد
    order.save()
    if status == Order.Status.CANCELED:
        _restore_stock(order)
        _refund(order, "لغو سفارش")
    OrderEvent.objects.create(order=order, status=status, actor=actor, note=note)
    if status == Order.Status.CANCELED and order.courier_id:
        notify([order.courier.user], f"سفارش {order.code} لغو شد", "نیازی به تحویل نیست.", "/courier")

    from . import staff

    if is_customer:
        staff.notify_units(order.store, ["sales", "warehouse"], f"سفارش {order.code}: {order.get_status_display()}", note, "/panel/orders")
    else:
        notify([order.customer], f"سفارش {order.code}: {order.get_status_display()}", note, "/orders")
        if status == Order.Status.CONFIRMED:
            # تایید واحد فروش → فاکتور و سفارش برای آماده‌سازی به انبار می‌رود
            staff.notify_units(order.store, ["warehouse"], f"سفارش {order.code} برای آماده‌سازی",
                               f"{order.items.count()} قلم؛ فاکتور انبار را ببینید و بسته را آماده کنید.", "/panel/erp/workbench")
        elif status == Order.Status.READY:
            staff.notify_units(order.store, ["sales"], f"سفارش {order.code} آماده تحویل به پیک شد", "", "/panel/orders", include_manager=False)
        elif status == Order.Status.DELIVERED:
            staff.notify_units(order.store, ["accounting"], f"سفارش {order.code} تحویل شد",
                               "برای بررسی مالی فاکتور آماده است.", "/panel/erp/finance-review", include_manager=False)
    return order
