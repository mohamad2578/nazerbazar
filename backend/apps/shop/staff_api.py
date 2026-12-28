"""مدیریت اعضای واحدها، میزکار هر واحد و گزارش انقضا (فروشگاه ویژه)."""
from datetime import timedelta

from django.db import transaction
from django.db.models import Count, Q, Sum
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.accounts.models import Role, User
from apps.core.utils import normalize_mobile

from . import erp_analytics, erp_expiry, erp_reports, staff
from .erp import StoreStaff
from .models import ShopProduct
from .orders import Order

UNIT_NAMES = dict(StoreStaff.Unit.choices)


def _row(m: StoreStaff) -> dict:
    u = m.user
    return {"id": m.pk, "user": u.pk, "mobile": u.mobile, "first_name": u.first_name, "last_name": u.last_name,
            "name": u.full_name or u.mobile, "unit": m.unit, "unit_display": UNIT_NAMES[m.unit], "is_head": m.is_head,
            "is_active": m.is_active, "last_login": u.last_login}


def _my_scope(request):
    """(فروشگاه، واحد کاربر) — مدیر همه‌ی واحدها را مدیریت می‌کند و سرپرست فقط واحد خودش را."""
    store = staff.active_store(request.user)
    return store, staff.unit_of(request.user, store)


def _can_manage(request, unit: str) -> bool:
    me = staff.unit_of(request.user)
    return me == staff.MANAGER or (staff.is_head(request.user) and me == unit)


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def staff_list(request):
    """GET: اعضای واحدها (مدیر همه، دیگران فقط واحد خود). POST: افزودن عضو."""
    store, me = _my_scope(request)
    if request.method == "GET":
        qs = StoreStaff.objects.filter(store=store).select_related("user")
        if me != staff.MANAGER:
            qs = qs.filter(unit=me)
        return Response({
            "me": {"unit": me, "is_head": staff.is_head(request.user)},
            "units": [{"unit": k, "label": v} for k, v in UNIT_NAMES.items()],
            "results": [{**_row(m), "can_edit": _can_manage(request, m.unit) and (me == staff.MANAGER or not m.is_head)} for m in qs],
            "can_add": me == staff.MANAGER or staff.is_head(request.user),
        })
    d = request.data
    unit = d.get("unit") or (me if me != staff.MANAGER else "")
    if unit not in UNIT_NAMES:
        raise ValidationError({"unit": "واحد را انتخاب کنید."})
    if not _can_manage(request, unit):
        raise PermissionDenied("فقط مدیر فروشگاه یا سرپرست همان واحد می‌تواند عضو اضافه کند.")
    head = bool(d.get("is_head"))
    if head and me != staff.MANAGER:
        raise PermissionDenied("تعیین سرپرست فقط با مدیر فروشگاه است.")
    mobile = normalize_mobile(str(d.get("mobile") or ""))
    if not mobile:
        raise ValidationError({"mobile": "شماره موبایل نامعتبر است."})
    first, last = str(d.get("first_name") or "").strip()[:60], str(d.get("last_name") or "").strip()[:60]
    password = str(d.get("password") or "").strip()
    if password and len(password) < 8:
        raise ValidationError({"password": "رمز عبور باید حداقل ۸ کاراکتر باشد."})
    with transaction.atomic():
        user = User.objects.filter(mobile=mobile).first()
        if user:
            if user.pk == store.owner_id:
                raise ValidationError({"mobile": "مدیر فروشگاه نیازی به عضویت در واحد ندارد."})
            if user.role not in (Role.CITIZEN, Role.STORE) or user.stores.exists() or hasattr(user, "store_staff"):
                raise ValidationError({"mobile": "این شماره قبلا نقش دیگری دارد (مدیر فروشگاه، عضو واحد یا کاربر سازمانی)."})
            user.role = Role.STORE
            if first and not user.first_name:
                user.first_name = first
            if last and not user.last_name:
                user.last_name = last
            user.save(update_fields=["role", "first_name", "last_name"])
        else:
            user = User.objects.create_user(mobile, password=password or None, first_name=first, last_name=last, role=Role.STORE)
        if head:
            StoreStaff.objects.filter(store=store, unit=unit, is_head=True).update(is_head=False)
        m = StoreStaff.objects.create(store=store, user=user, unit=unit, is_head=head)
    return Response(_row(m), status=201)


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def staff_detail(request, pk):
    store, me = _my_scope(request)
    try:
        m = StoreStaff.objects.select_related("user").get(pk=pk, store=store)
    except StoreStaff.DoesNotExist:
        raise PermissionDenied("عضو یافت نشد.")
    if not _can_manage(request, m.unit):
        raise PermissionDenied("این عضو در حوزه‌ی مدیریت شما نیست.")
    if m.is_head and me != staff.MANAGER:
        raise PermissionDenied("سرپرست را فقط مدیر فروشگاه تغییر می‌دهد.")
    d = {"is_active": False} if request.method == "DELETE" else request.data
    with transaction.atomic():
        u = m.user
        if "first_name" in d or "last_name" in d:
            u.first_name = str(d.get("first_name", u.first_name) or "").strip()[:60]
            u.last_name = str(d.get("last_name", u.last_name) or "").strip()[:60]
            u.save(update_fields=["first_name", "last_name"])
        if "unit" in d and d["unit"] != m.unit:
            if me != staff.MANAGER or d["unit"] not in UNIT_NAMES:
                raise PermissionDenied("انتقال بین واحدها فقط با مدیر فروشگاه است.")
            m.unit, m.is_head = d["unit"], False
        if "is_head" in d and bool(d["is_head"]) != m.is_head:
            if me != staff.MANAGER:
                raise PermissionDenied("تعیین سرپرست فقط با مدیر فروشگاه است.")
            if d["is_head"]:
                StoreStaff.objects.filter(store=store, unit=m.unit, is_head=True).exclude(pk=m.pk).update(is_head=False)
            m.is_head = bool(d["is_head"])
        if "is_active" in d:
            m.is_active = bool(d["is_active"])
            if not m.is_active:
                m.is_head = False
            # کاربری که دیگر عضو نیست و فروشگاهی ندارد، به شهروند برمی‌گردد
            if not u.stores.exists():
                u.role = Role.STORE if m.is_active else Role.CITIZEN
                u.save(update_fields=["role"])
        m.save()
    return Response(_row(m))


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def staff_password(request, pk):
    """تعیین رمز عبور جدید برای یک عضو (مثلا سرپرست) توسط مدیر فروشگاه؛ هر کاربر رمز خودش را با auth/change-password/ عوض می‌کند."""
    store, me = _my_scope(request)
    if me != staff.MANAGER:
        raise PermissionDenied("تعیین رمز برای دیگران فقط با مدیر فروشگاه است؛ رمز خودتان را از «رمز عبور من» عوض کنید.")
    try:
        m = StoreStaff.objects.select_related("user").get(pk=pk, store=store)
    except StoreStaff.DoesNotExist:
        raise PermissionDenied("عضو یافت نشد.")
    password = str(request.data.get("password") or "").strip()
    if len(password) < 8:
        raise ValidationError({"password": "رمز عبور باید حداقل ۸ کاراکتر باشد."})
    m.user.set_password(password)
    m.user.save(update_fields=["password"])
    return Response({"ok": True})


# ───────────────────────── میزکار هر واحد ─────────────────────────


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def workbench(request):
    """شمارنده‌ها و کارهای معوق هر واحد؛ صفحه‌ی میزکار هر ۳۰ ثانیه آن را می‌خواند و برای سفارش جدید بوق می‌زند."""
    store, unit = _my_scope(request)
    O = Order.Status
    orders = Order.objects.filter(store=store)
    today = timezone.localdate()
    out: dict = {"unit": unit, "unit_display": "مدیر فروشگاه" if unit == staff.MANAGER else UNIT_NAMES[unit],
                 "is_head": staff.is_head(request.user), "store_name": store.name}
    show = (lambda *u: unit == staff.MANAGER or unit in u)
    inv = erp_reports.collapse_groups(erp_reports.inventory_rows(store)) if show("purchasing", "warehouse", "sales", "accounting") else []
    if show("sales"):
        agg = orders.aggregate(
            new=Count("pk", filter=Q(status=O.NEW)), open=Count("pk", filter=Q(status__in=Order.OPEN_STATUSES)),
            today_orders=Count("pk", filter=Q(created_at__date=today) & ~Q(status__in=(O.CANCELED, O.AWAITING_PAYMENT))),
            today_revenue=Sum("total", filter=Q(created_at__date=today) & ~Q(status__in=(O.CANCELED, O.AWAITING_PAYMENT))),
        )
        out["sales"] = {
            "new_orders": agg["new"], "open_orders": agg["open"], "today_orders": agg["today_orders"],
            "today_revenue": agg["today_revenue"] or 0,
            "need_pricing": ShopProduct.objects.filter(store=store, price=0, archived_at__isnull=True).count(),
            "deliver_today": orders.filter(delivery_date=today, status__in=Order.OPEN_STATUSES).count(),
            "unscheduled": orders.filter(delivery_date__isnull=True, delivery=Order.Delivery.DELIVERY,
                                         status__in=(O.NEW, O.CONFIRMED, O.PREPARING, O.READY)).count(),
            "no_consumer_price": ShopProduct.objects.filter(store=store, is_active=True, archived_at__isnull=True).filter(Q(old_price__isnull=True) | Q(old_price=0)).count(),
        }
    if show("warehouse"):
        a = orders.aggregate(
            to_prepare=Count("pk", filter=Q(status=O.CONFIRMED)), preparing=Count("pk", filter=Q(status=O.PREPARING)),
            ready=Count("pk", filter=Q(status=O.READY)), on_road=Count("pk", filter=Q(status=O.OUT_FOR_DELIVERY)),
            deliver_today=Count("pk", filter=Q(delivery_date=today, status__in=(O.CONFIRMED, O.PREPARING, O.READY))),
        )
        ex = erp_expiry.expiry_report(store, 30)
        out["warehouse"] = {**a, "low_stock": sum(1 for r in inv if r["status"] == "low"), "out_of_stock": sum(1 for r in inv if r["status"] == "out"),
                            "expired": len(ex["expired"]), "expiring_soon": len(ex["soon"])}
    if show("purchasing"):
        ex = erp_expiry.expiry_report(store, 60)
        sugg = erp_analytics.reorder_suggestions(store)
        out["purchasing"] = {"low_stock": sum(1 for r in inv if r["status"] == "low"), "out_of_stock": sum(1 for r in inv if r["status"] == "out"),
                             "reorder_items": len(sugg), "expired": len(ex["expired"]), "expiring_soon": len(ex["soon"]),
                             "payables": sum(max(0, b["balance"]) for b in erp_reports.supplier_balances(store).values())}
    if show("accounting"):
        unchecked = orders.filter(finance_checked_at__isnull=True, status__in=(O.DELIVERED,)) | orders.filter(
            finance_checked_at__isnull=True, payment_status=Order.PaymentStatus.PAID).exclude(status__in=(O.CANCELED, O.AWAITING_PAYMENT))
        unchecked = unchecked.distinct()
        d = erp_reports.dashboard(store)
        out["accounting"] = {"unchecked_invoices": unchecked.count(), "unchecked_amount": unchecked.aggregate(v=Sum("total"))["v"] or 0,
                             "payables": d["payables"], "cash_with_couriers": d["cash_with_couriers"],
                             "month_revenue": d["month"].get("revenue"), "month_profit": d["month"].get("net_profit")}
    return Response(out)


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("stocktake", "insights", "purchase.read")])
def expiry_view(request):
    """کالاهای منقضی‌شده و نزدیک به انقضا: ?days=60"""
    try:
        days = max(1, min(int(request.query_params.get("days", 60)), 365))
    except ValueError:
        days = 60
    store = staff.active_store(request.user)
    data = erp_expiry.expiry_report(store, days)
    if not staff.can_see_cost(request.user):
        for r in data["expired"] + data["soon"]:
            r["unit_cost"] = None
    return Response(data)


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("finance")])
def finance_review_list(request):
    """فاکتورهای در انتظار بررسی مالی (?checked=1 برای بررسی‌شده‌ها)."""
    store = staff.active_store(request.user)
    O = Order.Status
    qs = Order.objects.filter(store=store).exclude(status__in=(O.CANCELED, O.AWAITING_PAYMENT)).filter(
        Q(status=O.DELIVERED) | Q(payment_status=Order.PaymentStatus.PAID))
    qs = qs.filter(finance_checked_at__isnull=False) if request.query_params.get("checked") == "1" else qs.filter(finance_checked_at__isnull=True)
    qs = qs.order_by("-created_at")[:200]
    rows = [{"id": o.pk, "code": o.code, "invoice_no": o.invoice_no, "customer_name": o.customer_name, "total": o.total, "status": o.status,
             "status_display": o.get_status_display(), "payment_status_display": o.get_payment_status_display(),
             "payment_method_display": o.get_payment_method_display(), "created_at": o.created_at,
             "finance_checked_at": o.finance_checked_at, "finance_note": o.finance_note} for o in qs]
    return Response({"results": rows})
