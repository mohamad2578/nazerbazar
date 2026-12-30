"""API انبارداری و حسابداری فروشگاه ویژه (فقط برای مالک فروشگاهی که «ویژه» است)."""
import csv
from datetime import date

from django.conf import settings
from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response

from . import erp_reports, inventory, staff
from .data_exchange import _t
from .erp import StockGroup, Expense, PurchaseInvoice, PurchaseItem, StockMovement, StoreSettings, Supplier, SupplierPayment
from .models import ShopProduct


def featured_store(request, perm: str | None = None):
    """فروشگاه ویژه‌ی فعالِ کاربر (مدیر یا عضو یک واحد)؛ با `perm` قابلیت واحد هم بررسی می‌شود. وگرنه ۴۰۳."""
    return staff.require(request, perm) if perm else staff.active_store(request.user)


class FeaturedOwner(BasePermission):
    """فقط مدیر فروشگاه ویژه (مالک)."""

    def has_permission(self, request, view):
        try:
            store = staff.active_store(request.user)
        except PermissionDenied:
            return False
        return staff.unit_of(request.user, store) == staff.MANAGER


def _hide_cost(request) -> bool:
    return not staff.can_see_cost(request.user)


MAX_MONEY = 10**13          # ۱ هزار میلیارد تومان؛ بالاتر از این قطعا خطای ورودی است
MAX_QTY = 10**8


def _int(v, field: str, default: int | None = 0, minimum: int = 0, maximum: int = MAX_MONEY) -> int:
    if v in (None, ""):
        if default is None:
            raise ValidationError({field: "این فیلد الزامی است."})
        return default
    try:
        n = int(v)
    except (TypeError, ValueError):
        raise ValidationError({field: "عدد صحیح وارد کنید."})
    if n < minimum or n > maximum:
        raise ValidationError({field: "مقدار نامعتبر است."})
    return n


def _date(v, field: str = "date") -> date:
    try:
        return date.fromisoformat(str(v)[:10]) if v else date.today()
    except ValueError:
        raise ValidationError({field: "تاریخ نامعتبر است."})


# ───────────────────────── تنظیمات مالی ─────────────────────────


class SettingsSerializer(serializers.ModelSerializer):
    own_gateway = serializers.BooleanField(read_only=True)
    store_name = serializers.CharField(source="store.name", read_only=True)
    store_address = serializers.CharField(source="store.address", read_only=True)
    store_phone = serializers.CharField(source="store.phone", read_only=True)
    next_invoice = serializers.SerializerMethodField()

    class Meta:
        model = StoreSettings
        fields = [
            "vat_percent", "delivery_fee", "free_delivery_over", "economic_code", "national_id", "postal_code",
            "invoice_prefix", "invoice_footer", "gateway_provider", "gateway_merchant", "gateway_sandbox",
            "gateway_active", "own_gateway", "store_name", "store_address", "store_phone", "next_invoice",
        ]

    def get_next_invoice(self, s):
        return f"{s.invoice_prefix or 'F'}{s.invoice_seq + 1:06d}"

    def validate(self, a):
        vat = a.get("vat_percent", getattr(self.instance, "vat_percent", 0))
        if vat > 30:
            raise serializers.ValidationError({"vat_percent": "درصد مالیات باید بین ۰ تا ۳۰ باشد."})
        provider = a.get("gateway_provider", getattr(self.instance, "gateway_provider", ""))
        merchant = a.get("gateway_merchant", getattr(self.instance, "gateway_merchant", ""))
        active = a.get("gateway_active", getattr(self.instance, "gateway_active", False))
        if active and not (provider and merchant.strip()):
            raise serializers.ValidationError({"gateway_merchant": "برای فعال‌سازی درگاه، نوع درگاه و کد پذیرنده را وارد کنید."})
        sandbox = a.get("gateway_sandbox", getattr(self.instance, "gateway_sandbox", False))
        if active and not (settings.DEBUG or settings.PAYMENT_ALLOW_MOCK) and (
            sandbox or (provider == "zibal" and merchant.strip().lower() == "zibal")
        ):
            raise serializers.ValidationError({"gateway_merchant": "کد آزمایشی یا حالت sandbox روی سامانه واقعی پذیرفته نمی‌شود؛ کد پذیرنده واقعی را وارد کنید."})
        return a


@api_view(["GET", "PATCH"])
@permission_classes([IsAuthenticated, FeaturedOwner])
def settings_view(request):
    s = inventory.get_settings(featured_store(request))
    if request.method == "PATCH":
        ser = SettingsSerializer(s, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
    return Response(SettingsSerializer(s).data)


# ───────────────────────── داشبورد و گزارش‌ها ─────────────────────────


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("finance")])
def dashboard_view(request):
    return Response(erp_reports.dashboard(featured_store(request)))


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("finance")])
def sales_report_view(request):
    start, end = erp_reports.parse_range(request.query_params)
    return Response(erp_reports.sales_report(featured_store(request), start, end))


# ───────────────────────── موجودی انبار ─────────────────────────


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("catalog.read")])
def inventory_list(request):
    store = featured_store(request)
    rows = erp_reports.inventory_rows(store, request.query_params.get("q", ""), request.query_params.get("status", ""))
    # کارت‌های بالای صفحه همیشه کل انبار را نشان می‌دهند، نه فقط نتیجه‌ی فیلتر یا جستجو؛ وگرنه هر واحد با فیلتر خودش عدد دیگری می‌بیند
    allr = erp_reports.inventory_rows(store) if (request.query_params.get("q") or request.query_params.get("status")) else rows
    summary = {"items": len(allr), "sale_value": sum(r["sale_value"] for r in allr),
               "low": sum(1 for r in erp_reports.collapse_groups(allr) if r["status"] == "low"), "out": sum(1 for r in erp_reports.collapse_groups(allr) if r["status"] == "out")}
    if _hide_cost(request):     # قیمت خرید/تمام‌شده فقط برای مدیر، خرید و حسابداری
        for r in rows:
            r["cost_price"] = r["value"] = r["margin"] = None
        return Response({"results": rows, "can_see_cost": False, "summary": {**summary, "cost_value": None}})
    return Response({"can_see_cost": True, "results": rows, "summary": {**summary, "cost_value": sum(r["value"] for r in allr)}})


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated, staff.perm_class("catalog.details", "catalog.pricing", "stock.group")])
def inventory_update(request, pk):
    """ویرایش مشخصات کالا. کد/قفسه/حد سفارش: خرید و انبار؛ قیمت فروش و مصرف‌کننده: فقط فروش؛ قیمت تمام‌شده: خرید و حسابداری."""
    store = featured_store(request)
    with transaction.atomic():
        p = get_object_or_404(ShopProduct.objects.select_for_update(), pk=pk, store=store, archived_at__isnull=True)
        if request.method == "DELETE":
            return _delete_product(request, store, p)
        return _update_product(request, store, p)


def _update_product(request, store, p):
    d = request.data
    me = request.user
    if "stock_group" in d and not staff.can(me, "stock.group", store):
        raise PermissionDenied("ویرایش گروه انبار در حوزهٔ واحد شما نیست.")
    if "stock_group" in d:
        gid = d["stock_group"]
        if gid in (None, "", 0, "0"):
            p.stock_group = None
        else:
            try:
                p.stock_group = StockGroup.objects.get(pk=int(gid), store=store)
            except (StockGroup.DoesNotExist, TypeError, ValueError):
                raise ValidationError({"stock_group": "گروه انبار نامعتبر است."})
    for f, perm in (("sku", "catalog.details"), ("shelf", "catalog.details"), ("min_stock", "catalog.details"),
                    ("cost_price", "cost.view"), ("price", "catalog.pricing"), ("old_price", "catalog.pricing"), ("is_active", "catalog.pricing")):
        if f in d and not staff.can(me, perm, store):
            raise PermissionDenied("ویرایش این فیلد در حوزه‌ی واحد شما نیست.")
    if "price" in d:
        p.price = _int(d["price"], "price", default=None, minimum=1)
    if "old_price" in d:
        p.old_price = _int(d["old_price"], "old_price", default=0) or None
    if "is_active" in d:
        if d["is_active"] and not p.price:
            raise ValidationError({"price": "برای نمایش در سایت، اول قیمت فروش را وارد کنید."})
        p.is_active = bool(d["is_active"])
    if "sku" in d:
        p.sku = str(d["sku"]).strip()[:40]
    if "shelf" in d:
        p.shelf = str(d["shelf"]).strip()[:40]
    if "min_stock" in d:
        p.min_stock = _int(d["min_stock"], "min_stock", maximum=MAX_QTY)
    if "cost_price" in d:
        p.cost_price = _int(d["cost_price"], "cost_price")
    sent = [f for f in ("sku", "shelf", "min_stock", "cost_price", "price", "old_price", "is_active", "stock_group") if f in d]
    p.save(update_fields=[*sent, "updated_at"])
    # قیمت خرید از فروش پنهان است؛ فقط یک پرچم برمی‌گردد تا فروش بداند قیمتش زیر قیمت تمام‌شده است
    return Response({"ok": True, "below_cost": bool(p.cost_price and p.price and p.price < p.cost_price)})


def _delete_product(request, store, p):
    """حذف کالا: فقط سرپرست خرید، سرپرست فروش یا مدیر. کالای بی‌سابقه پاک می‌شود؛ کالای دارای سابقه (خرید، سفارش، حرکت انبار)
    پس از صفر شدن موجودی (با ثبت در دفتر انبار) از انبار و فرم‌ها بیرون می‌رود و سابقه‌اش در گزارش‌ها می‌ماند."""
    me = staff.unit_of(request.user, store)
    if not (me == staff.MANAGER or (me in (staff.U.PURCHASING, staff.U.SALES) and staff.is_head(request.user))):
        raise PermissionDenied("حذف کالا فقط با سرپرست واحد خرید، سرپرست فروش یا مدیر فروشگاه است.")
    reason = str(request.data.get("reason") or "").strip()
    if not reason:
        raise ValidationError({"reason": "دلیل حذف را بنویسید."})
    if p.bundle_items.exists():
        raise ValidationError({"detail": "این کالا در یک «بسته پیشنهادی» است؛ اول آن را از بسته بردارید."})
    from .orders import Order, OrderItem

    if OrderItem.objects.filter(product=p, order__status__in=Order.OPEN_STATUSES).exists():
        raise ValidationError({"detail": "این کالا در سفارش‌های باز است؛ بعد از تحویل یا لغو آن سفارش‌ها حذفش کنید."})
    has_history = p.purchase_items.exists() or p.order_items.exists() or p.movements.exists()
    with transaction.atomic():
        if not has_history:
            p.delete()
            return Response({"deleted": True, "archived": False})
        if p.stock:
            inventory.adjust(p, set_to=0, kind=StockMovement.Kind.ADJUST, note=f"حذف کالا از انبار: {reason}"[:200], by=request.user)
        ShopProduct.objects.filter(pk=p.pk).update(archived_at=timezone.now(), is_active=False, is_available=False)
    return Response({"deleted": True, "archived": True})


@api_view(["POST"])
@permission_classes([IsAuthenticated, staff.perm_class("inventory.adjust")])
def inventory_adjust(request, pk):
    """تعدیل موجودی: {mode: set|delta, value, kind: adjust|damage|supplier_return|opening, note}
    کارمند انبار فقط ضایعات ثبت می‌کند؛ تعدیل و انبارگردانی با سرپرست انبار یا مدیر است."""
    p = get_object_or_404(ShopProduct, pk=pk, store=featured_store(request), archived_at__isnull=True)
    d = request.data
    if (d.get("kind") or "adjust") != "damage" and staff.unit_of(request.user) != staff.MANAGER and not staff.is_head(request.user):
        raise PermissionDenied("تعدیل موجودی فقط با سرپرست انبار یا مدیر فروشگاه است؛ کارمند انبار فقط ضایعات ثبت می‌کند.")
    value = _int(d.get("value"), "value", default=None, minimum=-MAX_QTY, maximum=MAX_QTY)
    kind = d.get("kind") or StockMovement.Kind.ADJUST
    note = (d.get("note") or "").strip()
    if kind in (StockMovement.Kind.DAMAGE, StockMovement.Kind.SUPPLIER_RETURN) and not note:
        raise ValidationError({"note": "برای ضایعات یا برگشت به تامین‌کننده، دلیل را بنویسید."})
    if d.get("mode") == "set":
        mv = inventory.adjust(p, set_to=value, kind=kind, note=note, by=request.user)
    else:
        mv = inventory.adjust(p, delta=value, kind=kind, note=note, by=request.user)
    p.refresh_from_db()
    return Response({"stock": p.stock, "movement": mv.pk if mv else None})


class MovementSerializer(serializers.ModelSerializer):
    product_name = serializers.CharField(source="product.name", read_only=True)
    kind_display = serializers.CharField(source="get_kind_display", read_only=True)
    by_name = serializers.SerializerMethodField()

    class Meta:
        model = StockMovement
        fields = ["id", "product", "product_name", "kind", "kind_display", "qty", "unit_cost", "balance_after", "ref", "note",
                  "by_name", "created_at"]

    def get_by_name(self, m):
        return (m.by.full_name or m.by.mobile) if m.by_id else ""

    def to_representation(self, m):
        data = super().to_representation(m)
        if self.context.get("hide_cost"):
            data["unit_cost"] = None
        return data


class MovementViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    """دفتر حرکت کالا (ورود و خروج انبار) با فیلتر کالا، نوع و بازه تاریخ."""

    serializer_class = MovementSerializer
    permission_classes = [IsAuthenticated, staff.perm_class("movements.read")]

    def get_serializer_context(self):
        return {**super().get_serializer_context(), "hide_cost": _hide_cost(self.request)}

    def get_queryset(self):
        qs = StockMovement.objects.filter(store=featured_store(self.request)).select_related("product", "by")
        q = self.request.query_params
        if q.get("product"):
            qs = qs.filter(product_id=_int(q["product"], "product", maximum=2**31 - 1))
        if q.get("kind"):
            qs = qs.filter(kind=q["kind"])
        if q.get("from"):
            qs = qs.filter(created_at__date__gte=_date(q["from"], "from"))
        if q.get("to"):
            qs = qs.filter(created_at__date__lte=_date(q["to"], "to"))
        return qs


# ───────────────────────── تامین‌کنندگان و فاکتور خرید ─────────────────────────


class SupplierSerializer(serializers.ModelSerializer):
    class Meta:
        model = Supplier
        fields = ["id", "name", "phone", "address", "note", "is_active"]


class _ReadWritePerm(BasePermission):
    """خواندن با قابلیت‌های read_perms و نوشتن با write_perms که ویوست روی خودش می‌گذارد."""

    def has_permission(self, request, view):
        try:
            store = staff.active_store(request.user)
        except PermissionDenied:
            return False
        perms = view.read_perms if request.method in ("GET", "HEAD", "OPTIONS") else view.write_perms
        return any(staff.can(request.user, p, store) for p in perms)


class SupplierViewSet(viewsets.ModelViewSet):
    serializer_class = SupplierSerializer
    permission_classes = [IsAuthenticated, _ReadWritePerm]
    read_perms = ("purchase.read",)
    write_perms = ("supplier.write",)
    pagination_class = None
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        return Supplier.objects.filter(store=featured_store(self.request))

    def perform_create(self, serializer):
        serializer.save(store=featured_store(self.request))

    def list(self, request, *args, **kwargs):
        bal = erp_reports.supplier_balances(featured_store(request))
        data = SupplierSerializer(self.get_queryset(), many=True).data
        for r in data:
            r.update(bal.get(r["id"], {"purchased": 0, "paid": 0, "balance": 0}))
        return Response(data)

    @action(detail=True, methods=["post"], permission_classes=[IsAuthenticated, staff.perm_class("supplier.pay")])
    def pay(self, request, pk=None):
        """پرداخت به تامین‌کننده (تسویه بدهی)؛ amount به ریال. واحد خرید و واحد مالی."""
        store = featured_store(request)
        sup = self.get_object()
        d = request.data
        inv = (PurchaseInvoice.objects.filter(pk=_int(d.get("invoice"), "invoice", maximum=2**31 - 1), store=store, supplier=sup).first()
               if d.get("invoice") else None)
        if d.get("invoice") and inv is None:
            raise ValidationError({"invoice": "فاکتور انتخاب‌شده برای این تامین‌کننده یافت نشد."})
        pay = inventory.pay_supplier(store, sup, _int(d.get("amount"), "amount", default=None, minimum=1), date=_date(d.get("date")),
                                     invoice=inv, method=d.get("method") or "", note=d.get("note") or "")
        return Response({"id": pay.pk, **erp_reports.supplier_balances(store)[sup.pk]}, status=201)

    @action(detail=True)
    def ledger(self, request, pk=None):
        """صورت‌حساب تامین‌کننده: فاکتورها و پرداخت‌ها به ترتیب تاریخ."""
        sup = self.get_object()
        rows = [{"type": "invoice", "id": i.pk, "date": i.date, "amount": i.total, "label": f"فاکتور خرید {i.number or i.pk}"}
                for i in sup.invoices.all()]
        rows += [{"type": "payment", "id": p.pk, "date": p.date, "amount": -p.amount, "label": f"پرداخت {p.method or ''} {p.note}".strip()}
                 for p in sup.payments.all()]
        rows.sort(key=lambda r: (r["date"], r["id"]))
        bal = 0
        for r in rows:
            bal += r["amount"]
            r["balance"] = bal
        return Response({"rows": rows[::-1], "balance": bal})


class PurchaseItemSerializer(serializers.ModelSerializer):
    product_name = serializers.CharField(source="product.name", read_only=True)
    line_total = serializers.IntegerField(read_only=True)

    class Meta:
        model = PurchaseItem
        fields = ["id", "product", "product_name", "qty", "unit_cost", "line_total", "brand", "company", "pack_label", "pack_size",
                  "batch_no", "production_date", "expiry_date"]


class PurchaseSerializer(serializers.ModelSerializer):
    items = PurchaseItemSerializer(many=True, read_only=True)
    supplier_name = serializers.CharField(source="supplier.name", read_only=True)
    paid = serializers.SerializerMethodField()

    class Meta:
        model = PurchaseInvoice
        fields = ["id", "supplier", "supplier_name", "number", "date", "note", "discount", "tax", "shipping", "total", "paid", "items",
                  "created_at", "voided_at", "void_reason", "original_total"]

    def get_paid(self, inv):
        return sum(p.amount for p in inv.payments.all())


class PurchaseViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    """فاکتورهای خرید؛ ثبت فاکتور موجودی را زیاد و قیمت تمام‌شده را به‌روز می‌کند (ویرایش ندارد؛ اصلاح با تعدیل انبار)."""

    serializer_class = PurchaseSerializer
    permission_classes = [IsAuthenticated, _ReadWritePerm]
    read_perms = ("purchase.read",)
    write_perms = ("purchase.write",)

    def get_queryset(self):
        qs = PurchaseInvoice.objects.filter(store=featured_store(self.request)).select_related("supplier").prefetch_related(
            "items__product", "payments")
        q = self.request.query_params
        if q.get("supplier"):
            qs = qs.filter(supplier_id=_int(q["supplier"], "supplier", maximum=2**31 - 1))
        if q.get("search"):
            qs = qs.filter(Q(number__icontains=q["search"]) | Q(supplier__name__icontains=q["search"]))
        return qs

    def create(self, request):
        store = featured_store(request)
        d = request.data
        supplier = get_object_or_404(Supplier, pk=_int(d.get("supplier"), "supplier", default=None, maximum=2**31 - 1), store=store)
        raw = d.get("items") or []
        if not isinstance(raw, list) or not all(isinstance(i, dict) for i in raw) or len(raw) > 200:
            raise ValidationError({"items": "فهرست اقلام نامعتبر است."})
        items = [{"product": _int(i.get("product"), "items", default=None),
                  "qty": _int(i.get("qty"), "items", default=None, minimum=1, maximum=MAX_QTY),
                  "unit_cost": _int(i.get("unit_cost"), "items", default=None, minimum=1),
                  "brand": str(i.get("brand") or "").strip(), "company": str(i.get("company") or "").strip(),
                  "pack_label": str(i.get("pack_label") or "").strip(),
                  "pack_size": _int(i.get("pack_size"), "items", default=1, minimum=1, maximum=MAX_QTY),
                  "batch_no": str(i.get("batch_no") or "").strip(),
                  "production_date": _date(i["production_date"], "items") if i.get("production_date") else None,
                  "expiry_date": _date(i["expiry_date"], "items") if i.get("expiry_date") else None} for i in raw]
        inv = inventory.create_purchase(
            store, supplier, items, date=_date(d.get("date")), number=str(d.get("number") or "").strip(),
            note=str(d.get("note") or "").strip(), discount=_int(d.get("discount"), "discount"), tax=_int(d.get("tax"), "tax"),
            shipping=_int(d.get("shipping"), "shipping"), paid=_int(d.get("paid"), "paid"), by=request.user,
        )
        return Response(PurchaseSerializer(self.get_queryset().get(pk=inv.pk)).data, status=201)

    @action(detail=True, methods=["post"], permission_classes=[IsAuthenticated, staff.perm_class("purchase.write")])
    def void(self, request, pk=None):
        """ابطال فاکتور خرید اشتباه (فقط سرپرست واحد خرید یا مدیر)؛ موجودی و قیمت تمام‌شده برمی‌گردد."""
        store = featured_store(request, "purchase.write")
        if not (staff.is_head(request.user) or staff.unit_of(request.user, store) == staff.MANAGER):
            raise PermissionDenied("ابطال فاکتور خرید فقط با سرپرست واحد خرید یا مدیر فروشگاه است.")
        reason = str(request.data.get("reason") or "").strip()
        if not reason:
            raise ValidationError({"reason": "دلیل ابطال را بنویسید."})
        inv = self.get_object()
        inventory.void_purchase(inv, by=request.user, reason=reason)
        return Response(PurchaseSerializer(self.get_queryset().get(pk=inv.pk)).data)


# ───────────────────────── هزینه‌ها ─────────────────────────


class ExpenseSerializer(serializers.ModelSerializer):
    category_display = serializers.CharField(source="get_category_display", read_only=True)

    class Meta:
        model = Expense
        fields = ["id", "category", "category_display", "amount", "date", "note"]

    def validate_amount(self, v):
        if v <= 0:
            raise serializers.ValidationError("مبلغ باید بیشتر از صفر باشد.")
        return v


class StockGroupSerializer(serializers.ModelSerializer):
    total = serializers.SerializerMethodField()
    items = serializers.SerializerMethodField()

    class Meta:
        model = StockGroup
        fields = ["id", "name", "min_stock", "total", "items"]

    def _agg(self, obj):
        return erp_reports.group_totals(obj.store).get(obj.pk, {"total": 0, "items": 0})

    def get_total(self, obj):
        return self._agg(obj)["total"]

    def get_items(self, obj):
        return obj.products.filter(archived_at__isnull=True).count()

    def validate_name(self, v):
        v = (v or "").strip()
        if not v:
            raise serializers.ValidationError("نام گروه را بنویسید.")
        return v[:60]

    def validate_min_stock(self, v):
        if v > MAX_QTY:
            raise serializers.ValidationError("عدد خیلی بزرگ است.")
        return v


class StockGroupViewSet(viewsets.ModelViewSet):
    """گروه‌های انبار (حد سفارش برای مجموع چند کالا، مثل «گوشت»). خواندن: دیدن کاتالوگ؛ نوشتن: خرید، انبار و فروش."""
    serializer_class = StockGroupSerializer
    pagination_class = None
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_permissions(self):
        perm = "catalog.read" if self.request.method in ("GET", "HEAD", "OPTIONS") else "stock.group"
        return [IsAuthenticated(), staff.perm_class(perm)()]

    def get_queryset(self):
        return StockGroup.objects.filter(store=featured_store(self.request)).select_related("store")

    def _check_unique(self, serializer):
        name = serializer.validated_data.get("name")
        qs = StockGroup.objects.filter(store=featured_store(self.request), name=name)
        if serializer.instance:
            qs = qs.exclude(pk=serializer.instance.pk)
        if name and qs.exists():
            raise ValidationError({"name": "گروهی با این نام وجود دارد."})

    def perform_create(self, serializer):
        self._check_unique(serializer)
        serializer.save(store=featured_store(self.request))

    def perform_update(self, serializer):
        self._check_unique(serializer)
        serializer.save()

    def perform_destroy(self, instance):
        instance.delete()            # کالاها بدون گروه می‌مانند و حد سفارش خودشان دوباره اعمال می‌شود


class ExpenseViewSet(viewsets.ModelViewSet):
    serializer_class = ExpenseSerializer
    permission_classes = [IsAuthenticated, staff.perm_class("expenses")]
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        qs = Expense.objects.filter(store=featured_store(self.request))
        q = self.request.query_params
        if q.get("category"):
            qs = qs.filter(category=q["category"])
        if q.get("from"):
            qs = qs.filter(date__gte=_date(q["from"], "from"))
        if q.get("to"):
            qs = qs.filter(date__lte=_date(q["to"], "to"))
        return qs

    def perform_create(self, serializer):
        serializer.save(store=featured_store(self.request), created_by=self.request.user)

    def list(self, request, *args, **kwargs):
        resp = super().list(request, *args, **kwargs)
        resp.data["total"] = self.filter_queryset(self.get_queryset()).aggregate(v=Sum("amount"))["v"] or 0
        return resp


# ───────────────────────── خروجی CSV ─────────────────────────


class _SafeWriter:
    """سلول متنی که با = + - @ شروع شود در اکسل «فرمول» حساب می‌شود؛ با یک نقل‌قول خنثی‌اش می‌کنیم."""

    def __init__(self, w):
        self.w = w

    @staticmethod
    def _cell(v):
        return "'" + v if isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r") else v

    def writerow(self, row):
        self.w.writerow([self._cell(v) for v in row])


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("finance", "purchase.read", "movements.read", "catalog.read", "stocktake", "insights")])
def export_csv(request, name):
    """خروجی CSV (UTF-8 با BOM برای اکسل): sales | inventory | movements | expenses | purchases | purchase_items | suppliers | expiry"""
    need = {"sales": "finance", "expenses": "expenses", "purchases": "purchase.read", "movements": "movements.read",
            "inventory": "catalog.read", "purchase_items": "purchase.read", "suppliers": "purchase.read"}.get(name)
    if name == "expiry" and not any(staff.can(request.user, p, staff.active_store(request.user)) for p in ("stocktake", "insights", "purchase.read")):
        raise PermissionDenied("دسترسی ندارید.")
    store = featured_store(request, need) if need else featured_store(request)
    start, end = erp_reports.parse_range(request.query_params)
    out = HttpResponse(content_type="text/csv; charset=utf-8")
    out["Content-Disposition"] = f'attachment; filename="{name}-{start}-{end}.csv"'
    out.write("﻿")
    w = _SafeWriter(csv.writer(out))
    if name == "sales":
        rep = erp_reports.sales_report(store, start, end)
        w.writerow(["تاریخ", "تعداد سفارش", "درآمد کالا (تومان)", "بهای تمام‌شده (تومان)", "سود ناخالص (تومان)"])
        for r in rep["series"]:
            w.writerow([r["date"], r["orders"], _t(r["revenue"]), _t(r["cogs"]), _t(r["profit"])])
        w.writerow([])
        w.writerow(["کالا", "تعداد فروش", "درآمد (تومان)", "بهای تمام‌شده (تومان)", "سود (تومان)", "حاشیه سود ٪"])
        for r in rep["by_product"]:
            w.writerow([r["name"], r["qty"], _t(r["revenue"]), _t(r["cost"]), _t(r["profit"]), r["margin"]])
    elif name == "inventory":
        w.writerow(["کالا", "برند", "کد کالا", "قفسه", "موجودی", "حد سفارش", "قیمت تمام‌شده (تومان)", "قیمت فروش (تومان)", "ارزش موجودی - تمام‌شده (تومان)", "وضعیت"])
        hide = _hide_cost(request)
        for r in erp_reports.inventory_rows(store):
            w.writerow([r["name"], r["brand"], r["sku"], r["shelf"], r["stock"] if r["stock"] is not None else "نامحدود", r["min_stock"],
                        "" if hide else _t(r["cost_price"]), _t(r["price"]), "" if hide else _t(r["value"]), r["status"]])
    elif name == "movements":
        w.writerow(["زمان", "کالا", "نوع", "تعداد", "قیمت واحد (تومان)", "موجودی پس از حرکت", "مرجع", "توضیح"])
        for m in StockMovement.objects.filter(store=store, created_at__date__gte=start, created_at__date__lte=end).select_related("product"):
            w.writerow([m.created_at.strftime("%Y-%m-%d %H:%M"), m.product.name, m.get_kind_display(), m.qty,
                        "" if _hide_cost(request) else _t(m.unit_cost), m.balance_after,
                        m.ref, m.note])
    elif name == "expenses":
        w.writerow(["تاریخ", "دسته", "مبلغ (تومان)", "شرح"])
        for e in Expense.objects.filter(store=store, date__gte=start, date__lte=end):
            w.writerow([e.date, e.get_category_display(), _t(e.amount), e.note])
    elif name == "purchases":
        w.writerow(["تاریخ", "شماره", "تامین‌کننده", "جمع (تومان)", "پرداخت‌شده (تومان)"])
        for i in PurchaseInvoice.objects.filter(store=store, date__gte=start, date__lte=end).select_related("supplier").prefetch_related("payments"):
            w.writerow([i.date, i.number, i.supplier.name, _t(i.total), _t(sum(p.amount for p in i.payments.all()))])
    elif name == "purchase_items":
        w.writerow(["تاریخ", "شماره فاکتور", "تامین‌کننده", "کالا", "برند", "شرکت", "تعداد", "قیمت واحد (تومان)", "جمع ردیف (تومان)",
                    "گروه‌بندی", "تعداد در گروه", "شماره بچ", "تاریخ تولید", "تاریخ انقضا", "وضعیت"])
        items = PurchaseItem.objects.filter(invoice__store=store, invoice__date__gte=start, invoice__date__lte=end).select_related("invoice__supplier", "product").order_by("invoice__date", "invoice_id", "id")
        for it in items:
            w.writerow([it.invoice.date, it.invoice.number, it.invoice.supplier.name, it.product.name, it.brand, it.company, it.qty, _t(it.unit_cost), _t(it.line_total),
                        it.pack_label, it.pack_size if it.pack_label else "", it.batch_no, it.production_date or "", it.expiry_date or "",
                        "باطل‌شده" if it.invoice.voided_at else ""])
    elif name == "suppliers":
        from django.db.models import Sum

        w.writerow(["تامین‌کننده", "تلفن", "نشانی", "فعال", "جمع خرید (تومان)", "جمع پرداخت (تومان)", "مانده بدهی (تومان)"])
        bought = dict(PurchaseInvoice.objects.filter(store=store, voided_at__isnull=True).values_list("supplier").annotate(t=Sum("total")))
        paid = dict(SupplierPayment.objects.filter(store=store).values_list("supplier").annotate(t=Sum("amount")))
        for s in Supplier.objects.filter(store=store).order_by("name"):
            b, p = bought.get(s.pk, 0) or 0, paid.get(s.pk, 0) or 0
            w.writerow([s.name, s.phone, s.address, "بله" if s.is_active else "خیر", _t(b), _t(p), _t(b - p)])
    elif name == "expiry":
        from . import erp_expiry

        try:
            days = max(1, min(int(request.query_params.get("days", 60)), 365))
        except ValueError:
            days = 60
        rep = erp_expiry.expiry_report(store, days)
        hide = _hide_cost(request)
        w.writerow(["وضعیت", "کالا", "قفسه", "تعداد", "تاریخ انقضا", "روز مانده", "شماره بچ", "برند", "شرکت", "تاریخ خرید", "قیمت تمام‌شده (تومان)"])
        for label, rows in (("منقضی‌شده", rep["expired"]), ("نزدیک به انقضا", rep["soon"])):
            for r in rows:
                w.writerow([label, r["name"], r["shelf"], r["qty"], r["expiry_date"], r["days_left"], r["batch_no"], r["brand"], r["company"],
                            r["purchased_on"], "" if hide else _t(r["unit_cost"])])
    else:
        raise ValidationError({"detail": "گزارش نامعتبر است."})
    return out
