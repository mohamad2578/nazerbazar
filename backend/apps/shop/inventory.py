"""منطق انبارداری فروشگاه ویژه: ثبت حرکت کالا، فاکتور خرید با میانگین موزون، تعدیل موجودی و تنظیمات مالی.

همه تغییرهای موجودی فقط از `record()` می‌گذرد تا دفتر حرکت کالا همیشه با موجودی واقعی یکی باشد.
کالایی که موجودی (stock) آن خالی است «نامحدود» حساب می‌شود و در دفتر انبار حرکتی ندارد.
"""
from datetime import date as date_cls
from decimal import ROUND_HALF_UP, Decimal

from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from .erp import PurchaseInvoice, PurchaseItem, StockMovement, StoreSettings, Supplier, SupplierPayment
from .models import ShopProduct

Kind = StockMovement.Kind


def get_settings(store) -> StoreSettings:
    s, _ = StoreSettings.objects.get_or_create(store=store)
    return s


def _round(x: Decimal | float) -> int:
    return int(Decimal(x).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


@transaction.atomic
def record(product_id: int, delta: int, kind: str, *, ref: str = "", note: str = "", by=None,
           unit_cost: int | None = None, allow_negative: bool = False) -> StockMovement | None:
    """یک حرکت در انبار ثبت می‌کند و موجودی (و در خرید، قیمت تمام‌شده) را به‌روز می‌کند.

    delta مثبت = ورود و منفی = خروج. برای کالای «نامحدود» در فروش/بازگشت، چیزی ثبت نمی‌شود.
    """
    p = ShopProduct.objects.select_for_update().get(pk=product_id)
    if p.stock is None and kind in (Kind.SALE, Kind.SALE_CANCEL):
        return None
    cur = p.stock or 0
    new = cur + delta
    if new > 2_000_000_000:
        raise ValidationError({"qty": "موجودی از حد مجاز سامانه بیشتر می‌شود."})
    if new < 0 and not allow_negative:
        raise ValidationError({"qty": f"موجودی «{p.name}» کافی نیست (موجودی فعلی {cur})."})

    if kind == Kind.PURCHASE and unit_cost is not None and delta > 0:
        # میانگین موزون: موجودی قبلی با قیمت تمام‌شده قبلی + ورودی جدید
        p.cost_price = unit_cost if cur <= 0 else _round(Decimal(cur * p.cost_price + delta * unit_cost) / (cur + delta))
    move_cost = unit_cost if unit_cost is not None else p.cost_price
    p.stock = new
    p.save(update_fields=["stock", "cost_price", "updated_at"])
    mv = StockMovement.objects.create(
        store_id=p.store_id, product=p, kind=kind, qty=delta, unit_cost=move_cost, balance_after=new,
        ref=ref[:40], note=note[:200], by=by,
    )
    grp = p.stock_group if p.stock_group_id else None
    grp_cross = False
    if grp and delta < 0 and grp.min_stock:
        from django.db.models import Sum

        after = ShopProduct.objects.filter(stock_group=grp, archived_at__isnull=True, stock__isnull=False).aggregate(s=Sum("stock"))["s"] or 0
        grp_cross = after + delta * -1 > grp.min_stock >= after           # مجموع گروه از حد سفارش پایین رفت
        if grp_cross:
            from . import staff

            staff.notify_units(p.store, ["purchasing", "warehouse"], f"کمبود موجودی گروه «{grp.name}»",
                               f"مجموع موجودی گروه به {after} رسید (حد سفارش گروه {grp.min_stock}). خرید جدید ثبت کنید.", "/panel/erp/inventory")
    if delta < 0 and (((p.min_stock and cur > p.min_stock >= new) and not grp) or (new <= 0 < cur)):
        # عبور از حد سفارش مجدد یا صفر شدن موجودی (حتی بدون حد سفارش)؛ فقط یک‌بار هنگام عبور اعلان می‌رود
        from . import staff

        if new <= 0:
            staff.notify_units(p.store, ["purchasing", "warehouse", "sales"], f"ناموجود شد: {p.name}",
                               "موجودی به صفر رسید و خرید مشتری بسته شد. خرید جدید ثبت کنید.", "/panel/erp/inventory")
        else:
            staff.notify_units(p.store, ["purchasing", "warehouse"], f"کمبود موجودی: {p.name}",
                               f"موجودی به {new} رسید (حد سفارش مجدد {p.min_stock}). خرید جدید ثبت کنید.", "/panel/erp/inventory")
    return mv


@transaction.atomic
def adjust(product: ShopProduct, *, set_to: int | None = None, delta: int | None = None, kind: str = Kind.ADJUST,
           note: str = "", by=None) -> StockMovement | None:
    """تعدیل دستی: شمارش جدید (انبارگردانی) یا افزایش/کاهش مشخص؛ ضایعات و برگشت به تامین‌کننده همیشه کاهشی است."""
    if kind not in (Kind.ADJUST, Kind.DAMAGE, Kind.SUPPLIER_RETURN, Kind.OPENING):
        raise ValidationError({"kind": "نوع حرکت نامعتبر است."})
    cur = ShopProduct.objects.select_for_update().get(pk=product.pk).stock or 0
    if set_to is not None:
        if set_to < 0:
            raise ValidationError({"value": "موجودی نمی‌تواند منفی باشد."})
        d = set_to - cur
    elif delta is not None:
        d = delta
    else:
        raise ValidationError({"value": "مقدار را وارد کنید."})
    if kind in (Kind.DAMAGE, Kind.SUPPLIER_RETURN):
        d = -abs(d)
    if d == 0:
        raise ValidationError({"value": "تغییری در موجودی ایجاد نمی‌شود."})
    return record(product.pk, d, kind, note=note, by=by)


def next_invoice_no(store) -> str:
    """شماره فاکتور ترتیبی فروشگاه (مثل F000123)؛ باید داخل تراکنش و با قفل ردیف تنظیمات صدا زده شود."""
    s = StoreSettings.objects.select_for_update().get_or_create(store=store)[0]
    s.invoice_seq += 1
    s.save(update_fields=["invoice_seq", "updated_at"])
    return f"{s.invoice_prefix or 'F'}{s.invoice_seq:06d}"


@transaction.atomic
def create_purchase(store, supplier: Supplier, items: list[dict], *, date: date_cls, number: str = "", note: str = "",
                    discount: int = 0, tax: int = 0, shipping: int = 0, paid: int = 0, by=None) -> PurchaseInvoice:
    """ثبت فاکتور خرید: موجودی هر کالا زیاد و قیمت تمام‌شده با هزینه حمل و تخفیف تسهیم‌شده به‌روز می‌شود."""
    if supplier.store_id != store.pk:
        raise ValidationError({"supplier": "تامین‌کننده متعلق به این فروشگاه نیست."})
    if not items:
        raise ValidationError({"items": "دست‌کم یک کالا به فاکتور اضافه کنید."})
    products = {p.pk: p for p in ShopProduct.objects.filter(store=store, archived_at__isnull=True, pk__in=[i["product"] for i in items])}
    lines = []
    for it in items:
        p = products.get(it["product"])
        qty, cost = int(it["qty"]), int(it["unit_cost"])
        if it.get("expiry_date") and it.get("production_date") and it["expiry_date"] < it["production_date"]:
            raise ValidationError({"items": "تاریخ انقضا نمی‌تواند پیش از تاریخ تولید باشد."})
        if not p:
            raise ValidationError({"items": "کالا یافت نشد یا متعلق به این فروشگاه نیست."})
        if qty <= 0 or cost <= 0:
            raise ValidationError({"items": f"تعداد و قیمت خرید «{p.name}» باید بیشتر از صفر باشد."})
        lines.append((p, qty, cost, it))
    goods = sum(q * c for _, q, c, _i in lines)
    if goods > 10**13 or max(discount, tax, shipping) > 10**13:
        raise ValidationError({"items": "مبلغ فاکتور از حد مجاز بیشتر است؛ تعداد و قیمت‌ها را بررسی کنید."})
    total = goods - discount + tax + shipping
    if total < 0:
        raise ValidationError({"discount": "تخفیف از جمع فاکتور بیشتر است."})
    if paid < 0 or paid > total:
        raise ValidationError({"paid": "مبلغ پرداختی نمی‌تواند از جمع فاکتور بیشتر باشد."})

    inv = PurchaseInvoice.objects.create(
        store=store, supplier=supplier, number=number[:40], date=date, note=note[:300], discount=discount, tax=tax,
        shipping=shipping, total=total, created_by=by,
    )
    extra = shipping - discount        # حمل (+) و تخفیف (−) به نسبت ارزش هر ردیف در قیمت تمام‌شده می‌نشیند
    for p, qty, cost, it in lines:
        PurchaseItem.objects.create(
            invoice=inv, product=p, qty=qty, unit_cost=cost, brand=str(it.get("brand") or p.brand)[:120],
            company=str(it.get("company") or "")[:150], pack_label=str(it.get("pack_label") or "")[:30],
            pack_size=max(1, int(it.get("pack_size") or 1)), batch_no=str(it.get("batch_no") or "")[:40],
            production_date=it.get("production_date"), expiry_date=it.get("expiry_date"),
        )
        share = Decimal(extra) * (qty * cost) / goods if goods else Decimal(0)
        landed = max(1, _round(Decimal(qty * cost + share) / qty))
        record(p.pk, qty, Kind.PURCHASE, ref=f"PI{inv.pk}", unit_cost=landed, by=by,
               note=f"فاکتور خرید {number or inv.pk} — {supplier.name}")
    if paid:
        SupplierPayment.objects.create(store=store, supplier=supplier, invoice=inv, amount=paid, date=date, note="پرداخت هنگام ثبت فاکتور")
    unpriced = [p.name for p, *_ in lines if not p.price or not p.old_price]
    if unpriced:
        from . import staff

        shown = "، ".join(unpriced[:3]) + (f" و {len(unpriced) - 3} کالای دیگر" if len(unpriced) > 3 else "")
        staff.notify_units(store, ["sales"], "کالای آماده‌ی قیمت‌گذاری", f"خرید جدید ثبت شد؛ قیمت‌گذاری و انتشار در سایت: {shown}",
                           "/panel/erp/inventory?status=unpriced", include_manager=False)
    return inv


@transaction.atomic
def void_purchase(inv: PurchaseInvoice, *, by=None, reason: str = "") -> PurchaseInvoice:
    """ابطال فاکتور خرید اشتباه: موجودی هر قلم کم و قیمت تمام‌شده برگردانده می‌شود، جمع‌های فاکتور صفر می‌شود.

    اگر بخشی از کالا فروخته شده و موجودی برای برگشت کافی نیست، ابطال انجام نمی‌شود (اول با تعدیل انبار یا فاکتور اصلاحی روشن کنید).
    پرداخت‌های ثبت‌شده برای این فاکتور حذف نمی‌شوند و به‌صورت «طلب از تامین‌کننده» در صورت‌حساب می‌مانند."""
    inv = PurchaseInvoice.objects.select_for_update().get(pk=inv.pk)
    if inv.voided_at:
        raise ValidationError({"detail": "این فاکتور قبلاً باطل شده است."})
    for it in inv.items.select_related("product"):
        p = ShopProduct.objects.select_for_update().get(pk=it.product_id)
        cur = p.stock or 0
        if cur < it.qty:
            raise ValidationError({"detail": f"«{p.name}» بخشی از این خرید فروخته شده است (موجودی {cur}، خرید {it.qty}). ابطال ممکن نیست."})
    moves: dict[int, list] = {}
    for m in StockMovement.objects.filter(ref=f"PI{inv.pk}", kind=Kind.PURCHASE).order_by("id"):
        moves.setdefault(m.product_id, []).append(m)
    for it in inv.items.select_related("product").order_by("id"):
        mv = moves.get(it.product_id, [None]).pop(0) if moves.get(it.product_id) else None
        landed = mv.unit_cost if mv else it.unit_cost
        p = ShopProduct.objects.select_for_update().get(pk=it.product_id)
        cur = p.stock or 0
        left = cur - it.qty
        if left > 0:        # میانگین موزون را به قبل از این خرید برمی‌گردانیم
            p.cost_price = max(0, _round(Decimal(cur * p.cost_price - it.qty * landed) / left))
            p.save(update_fields=["cost_price", "updated_at"])
        record(p.pk, -it.qty, Kind.SUPPLIER_RETURN, ref=f"PI{inv.pk}", by=by, note=f"ابطال فاکتور خرید {inv.number or inv.pk}"[:200])
    inv.original_total = inv.total
    inv.total = inv.tax = inv.discount = inv.shipping = 0
    inv.voided_at = timezone.now()
    inv.voided_by = by
    inv.void_reason = reason[:200]
    inv.save()
    return inv


@transaction.atomic
def pay_supplier(store, supplier: Supplier, amount: int, *, date: date_cls, invoice: PurchaseInvoice | None = None,
                 method: str = "", note: str = "") -> SupplierPayment:
    if supplier.store_id != store.pk:
        raise ValidationError({"supplier": "تامین‌کننده متعلق به این فروشگاه نیست."})
    if amount <= 0:
        raise ValidationError({"amount": "مبلغ باید بیشتر از صفر باشد."})
    return SupplierPayment.objects.create(store=store, supplier=supplier, invoice=invoice, amount=amount, date=date,
                                          method=method[:30], note=note[:200])
