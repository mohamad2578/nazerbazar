"""API سفارش‌ها (کارتابل فروشگاه و «سفارش‌های من»)، کیف پول، پرداخت (بازگشت از درگاه)، نشانی‌های مشتری و فاکتور.

نکته‌ها: سفارش «در انتظار پرداخت» در کارتابل فروشگاه دیده نمی‌شود. مسئولان نظارتی (اتحادیه/اتاق/صمت/استانداری) نشانی، مختصات و
تلفن مشتری را نمی‌بینند (`OrderSerializer.to_representation`). منطق ثبت و تغییر وضعیت در `order_services.py` است.
"""
from django.db.models import Count, Q, Sum
from django.utils import timezone
from django.http import HttpResponseRedirect
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from apps.accounts.models import Role, User
from apps.core.scoping import store_of
from apps.core.utils import normalize_mobile
from apps.core.views import ScopedModelViewSet
from apps.orgs.models import Store

from . import order_services, payments, staff, wallet
from .commerce import UserAddress, WalletTx
from .orders import Order


def order_unit(user, order) -> str | None:
    """واحدِ کاربر در فروشگاهِ این سفارش، فقط برای فروشگاه ویژه (وگرنه None)."""
    from . import staff

    return staff.unit_of(user, order.store) if order.store.is_featured else None


class OrderItemSerializer(serializers.Serializer):
    product = serializers.IntegerField(source="product_id", read_only=True)
    name = serializers.CharField(read_only=True)
    unit_display = serializers.CharField(read_only=True)
    price = serializers.IntegerField(read_only=True)
    list_price = serializers.SerializerMethodField()
    bundle_name = serializers.CharField(read_only=True)
    quantity = serializers.IntegerField(read_only=True)
    line_total = serializers.IntegerField(read_only=True)

    def get_list_price(self, it):
        return max(it.list_price, it.price)


class OrderSerializer(serializers.ModelSerializer):
    items = OrderItemSerializer(many=True, read_only=True)
    status_display = serializers.CharField(source="get_status_display", read_only=True)
    delivery_display = serializers.CharField(source="get_delivery_display", read_only=True)
    payment_method_display = serializers.CharField(source="get_payment_method_display", read_only=True)
    payment_status_display = serializers.CharField(source="get_payment_status_display", read_only=True)
    store_name = serializers.CharField(source="store.name", read_only=True)
    store_phone = serializers.CharField(source="store.phone", read_only=True)
    store_address = serializers.CharField(source="store.address", read_only=True)
    events = serializers.SerializerMethodField()
    list_total = serializers.SerializerMethodField()
    savings = serializers.SerializerMethodField()
    payment_url = serializers.SerializerMethodField()
    courier_name = serializers.SerializerMethodField()
    courier_mobile = serializers.CharField(source="courier.user.mobile", read_only=True, default="")

    class Meta:
        model = Order
        fields = [
            "id", "code", "store", "store_name", "store_phone", "store_address", "customer_name", "customer_phone",
            "delivery", "delivery_display", "address", "lat", "lng", "note", "total", "discount", "tax", "delivery_fee",
            "coupon_code", "coupon_discount", "invoice_no", "list_total",
            "savings", "payment_method", "payment_method_display", "payment_status", "payment_status_display",
            "status", "status_display", "store_note", "created_at", "items", "events", "payment_url",
            "courier", "courier_name", "courier_mobile", "assigned_at", "picked_at", "delivered_at",
            "approved_at", "finance_checked_at", "finance_note",
            "delivery_date", "delivery_start", "delivery_end", "schedule_note",
        ]

    def to_representation(self, instance):
        data = super().to_representation(instance)
        # مسئولان نظارتی (اتحادیه، اتاق اصناف، صمت، استانداری) نشانی دقیق، مختصات و تلفن مشتری را نمی‌بینند
        user = getattr(self.context.get("request"), "user", None)
        if user and user.is_authenticated and user.role in ("governorate", "samt", "chamber", "union"):
            for k in ("address", "lat", "lng"):
                data[k] = "" if k == "address" else None
            phone = data.get("customer_phone") or ""
            data["customer_phone"] = phone[:4] + "***" + phone[-2:] if len(phone) > 6 else ""
            data["courier_mobile"] = ""
        elif user and user.is_authenticated and user.role == "store" and order_unit(user, instance) == "warehouse":
            # واحد انبار فقط اقلام و تعداد را می‌بیند، نه قیمت‌ها و مبالغ
            for k in ("total", "discount", "tax", "delivery_fee", "coupon_discount", "list_total", "savings"):
                data[k] = None
            for it in data.get("items", []):
                it["price"] = it["list_price"] = it["line_total"] = None
        if user and user.is_authenticated and instance.customer_id == user.pk and not store_of(user):
            data.pop("finance_note", None)
            data.pop("finance_checked_at", None)
        return data

    UNIT_FA = {"manager": "مدیر فروشگاه", "sales": "واحد فروش", "warehouse": "واحد انبار", "accounting": "واحد مالی", "purchasing": "واحد خرید"}

    def _actor_label(self, o, actor) -> str:
        if actor is None:
            return "سامانه"
        if o.courier_id and o.courier.user_id == actor.pk:
            return "پیک"
        unit = staff.unit_of(actor, o.store) if o.store.is_featured else ("manager" if o.store.owner_id == actor.pk else None)
        if unit:
            return self.UNIT_FA.get(unit, "فروشگاه")
        return "مشتری" if actor.pk == o.customer_id else "سامانه"

    def get_events(self, o):
        out = []
        # نام و واحدِ انجام‌دهنده فقط برای کارکنان فروشگاه و فقط در جزئیات یک سفارش (برای پیگیری)
        user = getattr(self.context.get("request"), "user", None)
        view = self.context.get("view")
        who = bool(user and user.is_authenticated and user.role == "store" and getattr(view, "action", None) in ("retrieve", "transition"))
        for e in o.events.all():
            row = {"status": e.status, "status_display": e.get_status_display(), "note": e.note, "created_at": e.created_at}
            if who:
                row["actor_label"] = self._actor_label(o, e.actor)
                row["actor_name"] = (e.actor.full_name if e.actor and e.actor_id != o.customer_id else "") or ""
            out.append(row)
        return out

    def get_list_total(self, o):
        """جمع قیمت مصرف‌کننده پیش از هر تخفیف."""
        return sum(max(i.list_price, i.price) * i.quantity for i in o.items.all())

    def get_savings(self, o):
        """مجموع تخفیف: اختلاف قیمت مصرف‌کننده با قیمت فروش + تخفیف بسته‌ها."""
        # صرفه‌جویی مشتری از قیمت کالاها است؛ مالیات و هزینه ارسال جزو تخفیف حساب نمی‌شود
        return self.get_list_total(o) - (o.total - o.tax - o.delivery_fee)

    def get_payment_url(self, o):
        return getattr(o, "payment_url", "")

    def get_courier_name(self, o):
        return (o.courier.user.full_name or o.courier.user.mobile) if o.courier_id else ""


class OrderViewSet(ScopedModelViewSet):
    """کارتابل سفارش‌های فروشگاه (و مشاهده برای سطوح نظارتی)."""
    union_section = "orders"

    queryset = Order.objects.select_related("store", "courier__user").prefetch_related("items", "events__actor")
    serializer_class = OrderSerializer
    read_roles = ("governorate", "samt", "chamber", "union", "store")
    write_roles = ("store",)
    http_method_names = ["get", "post", "head", "options"]
    filterset_fields = ["status", "store", "delivery", "payment_status", "payment_method", "courier", "delivery_date"]
    search_fields = ["code", "customer_name", "customer_phone", "invoice_no"]

    def get_queryset(self):
        # سفارش پرداخت‌نشده‌ی اینترنتی هنوز سفارش فروشگاه نیست
        qs = super().get_queryset()
        u = self.request.user
        store = store_of(u)
        # «پیگیری سفارش» (?track=1): مدیر، فروش و مالی سفارش پرداخت‌نشده را هم می‌بینند تا به مشتری پاسخ بدهند
        tracking = self.request.query_params.get("track") == "1" and store and staff.unit_of(u, store) in (staff.MANAGER, "sales", "accounting")
        if not tracking:
            qs = qs.exclude(status=Order.Status.AWAITING_PAYMENT)
        if store and store.is_featured:
            unit = staff.unit_of(u, store)
            if unit == "purchasing" or unit is None:
                return qs.none()
            if unit == "warehouse":     # انبار فقط سفارش‌های تاییدشده‌ی واحد فروش را می‌بیند
                qs = qs.exclude(status=Order.Status.NEW)
        return qs

    def create(self, request, *args, **kwargs):
        raise ValidationError({"detail": "ثبت سفارش از صفحه فروشگاه در سایت عمومی انجام می‌شود."})

    @action(detail=True, methods=["post"])
    def transition(self, request, pk=None):
        """تغییر وضعیت سفارش توسط فروشگاه (`order_services.change_order_status`)؛ فقط انتقال‌های مجاز."""
        order = self.get_object()
        order_services.change_order_status(
            order, request.user, request.data.get("status", ""), str(request.data.get("note") or "").strip()
        )
        order.refresh_from_db()
        return Response(self.get_serializer(order).data)

    @action(detail=True)
    def invoice(self, request, pk=None):
        """داده فاکتور رسمی یک سفارش برای فروشنده (مشخصات فروشنده/خریدار، اقلام، مالیات و ارسال)."""
        order = self.get_object()
        if order.store.is_featured and staff.unit_of(request.user, order.store) not in (staff.MANAGER, "sales", "accounting"):
            raise PermissionDenied("فاکتور فروش برای واحد شما در دسترس نیست؛ برگه‌ی انبار را ببینید.")
        return Response(invoice_payload(order))

    @action(detail=True)
    def documents(self, request, pk=None):
        """سه سند هر خرید: ?kind=customer|finance|warehouse — هر واحد فقط سند مربوط به خودش را می‌گیرد."""
        from . import order_documents

        return Response(order_documents.build(self.get_object(), request.user, request.query_params.get("kind", "customer")))

    @action(detail=True, methods=["post"], url_path="finance-review")
    def finance_review(self, request, pk=None):
        """بررسی و تایید فاکتور توسط واحد مالی؛ {note, checked: bool}"""
        from . import order_documents

        order = self.get_object()
        order_documents.finance_review(order, request.user, bool(request.data.get("checked", True)), str(request.data.get("note") or ""))
        order.refresh_from_db()
        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=["post"])
    def schedule(self, request, pk=None):
        """تعیین یا تغییر زمان ارسال یک سفارش؛ فقط سرپرست واحد فروش یا مدیر فروشگاه: {delivery_date, delivery_start, delivery_end, note}"""
        from . import delivery

        order = self.get_object()
        if not order.store.is_featured or not (staff.unit_of(request.user, order.store) == staff.MANAGER
                                                or (staff.unit_of(request.user, order.store) == "sales" and staff.is_head(request.user))):
            raise PermissionDenied("زمان ارسال را فقط سرپرست واحد فروش یا مدیر فروشگاه تعیین می‌کند.")
        d = request.data
        delivery.schedule_order(order, by=request.user, date_value=d.get("delivery_date"), start_value=d.get("delivery_start"),
                                end_value=d.get("delivery_end"), note=str(d.get("note") or "").strip())
        order.refresh_from_db()
        return Response(self.get_serializer(order).data)

    @action(detail=False)
    def summary(self, request):
        """شمارنده‌ها و فروش تحویل‌شده برای نشان‌های کارتابل سفارش."""
        qs = self.get_queryset()
        agg = qs.aggregate(
            count=Count("pk"),
            new=Count("pk", filter=Q(status=Order.Status.NEW)),
            open=Count("pk", filter=Q(status__in=Order.OPEN_STATUSES)),
            delivered=Count("pk", filter=Q(status=Order.Status.DELIVERED)),
            revenue=Sum("total", filter=Q(status=Order.Status.DELIVERED)),
        )
        agg["revenue"] = agg["revenue"] or 0
        store = store_of(request.user)
        if store and store.is_featured and staff.unit_of(request.user, store) == "warehouse":
            agg["revenue"] = None       # انبار مبلغ فروش را نمی‌بیند
        return Response(agg)


def invoice_payload(order: Order) -> dict:
    """داده کامل فاکتور فروش: مشخصات فروشنده، خریدار، اقلام و جمع‌ها (برای چاپ در مرورگر)."""
    from .inventory import get_settings

    st = order.store
    fin = get_settings(st) if st.is_featured else None
    data = OrderSerializer(order).data
    data["seller"] = {
        "name": st.name, "address": st.address, "phone": st.phone, "photo": st.photo.url if st.photo else None,
        "economic_code": fin.economic_code if fin else "", "national_id": fin.national_id if fin else "",
        "postal_code": fin.postal_code if fin else "", "footer": fin.invoice_footer if fin else "",
        "vat_percent": fin.vat_percent if fin else 0,
    }
    data["buyer"] = {"name": order.customer_name, "phone": order.customer_phone, "address": order.address}
    return data


def _callback_url(request) -> str:
    return request.build_absolute_uri("/api/public/payments/callback/")


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def place_order(request, pk):
    """ثبت سفارش توسط مشتری از ویترین فروشگاه."""
    store = get_object_or_404(Store, pk=pk)
    order = order_services.place_order(
        request.user, store, request.data.get("items") or [], request.data,
        bundles=request.data.get("bundles") or [], callback_url=_callback_url(request),
    )
    if order.payment_method == Order.Payment.ONLINE:
        order.payment_url = order_services.start_online_payment(order, _callback_url(request))
    return Response(OrderSerializer(order).data, status=201)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def my_orders(request):
    """۵۰ سفارش اخیر مشتری (همه فروشگاه‌ها) همراه اقلام، تخفیف، پرداخت و وضعیت پیک."""
    qs = Order.objects.filter(customer=request.user).select_related("store", "courier__user").prefetch_related("items", "events")
    rows = OrderSerializer(qs[:50], many=True).data
    for r in rows:
        r.pop("finance_note", None), r.pop("finance_checked_at", None)
    return Response(rows)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def cancel_my_order(request, code):
    """لغو سفارش توسط مشتری (فقط تا پیش از آماده‌سازی)؛ موجودی برمی‌گردد و پول پرداخت‌شده به کیف پول بازمی‌گردد."""
    order = get_object_or_404(Order, code=code.upper(), customer=request.user)
    order_services.change_order_status(order, request.user, Order.Status.CANCELED, "لغو توسط مشتری", as_customer=True)
    order.refresh_from_db()
    return Response(OrderSerializer(order).data)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def my_order_invoice(request, code):
    """داده فاکتور یک سفارش برای چاپ توسط مشتری (فقط سفارش خودش)."""
    order = get_object_or_404(Order, code=code.upper(), customer=request.user)
    data = invoice_payload(order)
    data.pop("finance_note", None), data.pop("finance_checked_at", None)
    return Response(data)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def pay_my_order(request, code):
    """ادامه پرداخت اینترنتی سفارشی که پرداختش کامل نشده است."""
    order = get_object_or_404(Order, code=code.upper(), customer=request.user)
    if order.status != Order.Status.AWAITING_PAYMENT:
        raise ValidationError({"detail": "این سفارش در انتظار پرداخت نیست."})
    if order.created_at < timezone.now() - order_services.UNPAID_TTL:
        order_services.release_unpaid_order(order, "مهلت پرداخت تمام شد")
        raise ValidationError({"detail": "مهلت پرداخت این سفارش تمام شده است؛ سفارش را دوباره ثبت کنید."})
    _, url = payments.start(request.user, order.total, "order", f"{_callback_url(request)}?order={order.code}",
                            order=order, description=f"سفارش {order.code}", store=order.store)
    order.payment_url = url
    return Response(OrderSerializer(order).data)


@api_view(["GET"])
@permission_classes([AllowAny])
def payment_callback(request):
    """بازگشت کاربر از درگاه؛ پرداخت را تایید می‌کند و کاربر را به برنامه برمی‌گرداند."""
    q = request.query_params
    # زرین‌پال: Authority و Status=OK ؛ زیبال: trackId و success=1
    authority = q.get("Authority") or q.get("trackId") or ""
    ok = q.get("Status", "").upper() == "OK" or q.get("success") == "1"
    payment = payments.verify(authority, ok) if authority else None
    paid = bool(payment and payment.status == "paid")
    if payment and payment.purpose == "wallet":
        return HttpResponseRedirect(f"/account?wallet={'ok' if paid else 'fail'}")
    code = payment.order.code if payment and payment.order_id else request.query_params.get("order", "")
    return HttpResponseRedirect(f"/orders?pay={'ok' if paid else 'fail'}&code={code}")


# ───────────────────────── کیف پول ─────────────────────────


def _tx(t):
    return {"id": t.pk, "amount": t.amount, "balance_after": t.balance_after, "kind": t.kind,
            "kind_display": t.get_kind_display(), "note": t.note, "created_at": t.created_at}


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def my_wallet(request):
    """موجودی کیف پول (ریال) و ۵۰ تراکنش اخیر."""
    w = wallet.get_wallet(request.user)
    return Response({"balance": w.balance, "txs": [_tx(t) for t in w.txs.all()[:50]]})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def wallet_topup(request):
    """شارژ کیف پول از درگاه اینترنتی؛ amount به تومان."""
    try:
        amount = int(request.data.get("amount")) * 10
    except (TypeError, ValueError):
        raise ValidationError({"amount": "مبلغ را به تومان وارد کنید."})
    if not 10_000 <= amount <= 500_000_000:
        raise ValidationError({"amount": "مبلغ شارژ باید بین ۱٬۰۰۰ تا ۵۰٬۰۰۰٬۰۰۰ تومان باشد."})
    _, url = payments.start(request.user, amount, "wallet", _callback_url(request), description="شارژ کیف پول ناظر ۷۲۴")
    return Response({"payment_url": url})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def wallet_admin_credit(request):
    """افزایش (یا با مبلغ منفی کاهش) اعتبار کیف پول یک کاربر توسط مدیر کل؛ amount به تومان."""
    if request.user.role != Role.ADMIN:
        raise PermissionDenied("این عملیات فقط برای مدیر کل سامانه مجاز است.")
    user = User.objects.filter(mobile=normalize_mobile(request.data.get("mobile", ""))).first()
    if not user:
        raise ValidationError({"mobile": "کاربری با این شماره پیدا نشد."})
    try:
        amount = int(request.data.get("amount")) * 10
    except (TypeError, ValueError):
        raise ValidationError({"amount": "مبلغ را به تومان وارد کنید."})
    if abs(amount) > 10**13:
        raise ValidationError({"amount": "مبلغ بیش از حد مجاز است."})
    note = (request.data.get("note") or "اعتبار از طرف مدیر").strip()
    if amount > 0:
        w = wallet.credit(user, amount, WalletTx.Kind.ADMIN, note)
    elif amount < 0:
        w = wallet.debit(user, -amount, WalletTx.Kind.ADMIN, note)
    else:
        raise ValidationError({"amount": "مبلغ نمی‌تواند صفر باشد."})
    return Response({"mobile": user.mobile, "balance": w.balance})


# ───────────────────────── نشانی‌های مشتری ─────────────────────────


class AddressSerializer(serializers.ModelSerializer):
    class Meta:
        model = UserAddress
        fields = ["id", "title", "address", "receiver_phone", "lat", "lng", "is_default"]

    def validate_receiver_phone(self, v):
        """تلفن تحویل‌گیرنده (اختیاری) باید موبایل معتبر باشد و به 09xxxxxxxxx تبدیل می‌شود."""
        if not v:
            return ""
        try:
            return normalize_mobile(v)
        except Exception:  # noqa: BLE001
            raise serializers.ValidationError("شماره تلفن تحویل‌گیرنده باید موبایل معتبر باشد.")

    def validate_lat(self, v):
        """عرض جغرافیایی بین ‎−۹۰ و ۹۰."""
        if v is not None and not -90 <= v <= 90:
            raise serializers.ValidationError("عرض جغرافیایی نامعتبر است.")
        return v

    def validate_lng(self, v):
        """طول جغرافیایی بین ‎−۱۸۰ و ۱۸۰."""
        if v is not None and not -180 <= v <= 180:
            raise serializers.ValidationError("طول جغرافیایی نامعتبر است.")
        return v


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def my_addresses(request):
    """فهرست (GET) و افزودن (POST) نشانی‌های ذخیره‌شده مشتری؛ حداکثر ۱۰ نشانی، اولی پیش‌فرض می‌شود."""
    qs = UserAddress.objects.filter(user=request.user)
    if request.method == "GET":
        return Response(AddressSerializer(qs, many=True).data)
    if qs.count() >= 10:
        raise ValidationError({"detail": "حداکثر ۱۰ نشانی می‌توانید ذخیره کنید."})
    s = AddressSerializer(data=request.data)
    s.is_valid(raise_exception=True)
    obj = s.save(user=request.user, is_default=s.validated_data.get("is_default") or not qs.exists())
    if obj.is_default:
        qs.exclude(pk=obj.pk).update(is_default=False)
    return Response(AddressSerializer(obj).data, status=201)


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def my_address_detail(request, pk):
    """ویرایش یا حذف یک نشانی مشتری؛ با حذف نشانی پیش‌فرض، نشانی بعدی پیش‌فرض می‌شود."""
    obj = get_object_or_404(UserAddress, pk=pk, user=request.user)
    if request.method == "DELETE":
        was_default = obj.is_default
        obj.delete()
        if was_default:
            nxt = UserAddress.objects.filter(user=request.user).first()
            if nxt:
                UserAddress.objects.filter(pk=nxt.pk).update(is_default=True)
        return Response(status=204)
    s = AddressSerializer(obj, data=request.data, partial=True)
    s.is_valid(raise_exception=True)
    obj = s.save()
    if obj.is_default:
        UserAddress.objects.filter(user=request.user).exclude(pk=obj.pk).update(is_default=False)
    return Response(AddressSerializer(obj).data)
