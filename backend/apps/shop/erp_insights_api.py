"""API مشتریان (CRM)، کد تخفیف، گزارش‌های تحلیلی، پیشنهاد خرید و انبارگردانی فروشگاه ویژه.

همه مسیرها فقط برای مالک فروشگاه ویژه‌اند (`FeaturedOwner`)؛ استثنا: `coupon_check` که مشتری برای پیش‌نمایش کد صدا می‌زند.
"""
import csv

from django.db import IntegrityError
from django.db.models import Sum
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from rest_framework import serializers, viewsets
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.orgs.models import Store

from .data_exchange import _t
from . import coupons, erp_analytics, erp_crm, erp_reports
from .erp import Coupon, CustomerNote
from . import staff
from .erp_api import MAX_QTY, _hide_cost, _int, _SafeWriter, featured_store
from .orders import Order

PERM = [IsAuthenticated]


# ───────────────────────── مشتریان ─────────────────────────


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("crm")])
def customers_list(request):
    """فهرست مشتریان فروشگاه با بخش‌بندی؛ ?q= ?segment= ?sort=spent|orders|last|first ?limit= ?offset="""
    store = featured_store(request)
    start, end = erp_reports.parse_range(request.query_params)
    rows = erp_crm.customer_rows(store)
    summary = erp_crm.summary(rows, start, end)
    rows = erp_crm.filtered(rows, request.query_params)
    limit = _int(request.query_params.get("limit"), "limit", default=50, minimum=1, maximum=200)
    offset = _int(request.query_params.get("offset"), "offset", default=0, maximum=10**6)
    return Response({"summary": summary, "count": len(rows), "results": rows[offset:offset + limit],
                     "segments": erp_crm.SEGMENTS})


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("crm")])
def customer_detail(request, pk):
    data = erp_crm.customer_detail(featured_store(request), pk)
    if not data:
        raise NotFound("مشتری یافت نشد.")
    return Response(data)


@api_view(["PUT"])
@permission_classes([IsAuthenticated, staff.perm_class("crm")])
def customer_note(request, pk):
    """یادداشت و برچسب‌ها (حداکثر ۸ برچسب) برای مشتری‌ای که از این فروشگاه خرید کرده است."""
    store = featured_store(request)
    if not Order.objects.filter(store=store, customer_id=pk).exists():
        raise NotFound("مشتری یافت نشد.")
    d = request.data if isinstance(request.data, dict) else {}
    note = str(d.get("note") or "").strip()[:500]
    tags = d.get("tags") or []
    if not isinstance(tags, list):
        raise ValidationError({"tags": "فهرست برچسب‌ها نامعتبر است."})
    tags = [str(t).strip().replace(",", "")[:20] for t in tags if str(t).strip()][:8]
    CustomerNote.objects.update_or_create(store=store, customer_id=pk, defaults={"note": note, "tags": ",".join(tags)})
    return Response({"ok": True})


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("crm")])
def winback_list(request):
    """مشتریانی که مدتی خرید نکرده‌اند (پیش‌فرض ۴۵ روز) برای یادآوری و ارسال کد تخفیف."""
    days = _int(request.query_params.get("days"), "days", default=45, minimum=1, maximum=720)
    return Response({"days": days, "results": erp_crm.win_back_list(featured_store(request), days)})


# ───────────────────────── کد تخفیف ─────────────────────────


class CouponSerializer(serializers.ModelSerializer):
    used = serializers.SerializerMethodField()
    discount_given = serializers.SerializerMethodField()

    class Meta:
        model = Coupon
        fields = ["id", "code", "title", "kind", "value", "max_discount", "min_order", "starts_on", "ends_on", "usage_limit",
                  "per_user_limit", "first_order_only", "is_active", "used", "discount_given", "created_at"]
        read_only_fields = ["created_at"]
        extra_kwargs = {"value": {"max_value": 10**13}, "max_discount": {"max_value": 10**13}, "min_order": {"max_value": 10**13},
                        "usage_limit": {"max_value": 10**9}}

    def get_used(self, c):
        return coupons.used_count(c)

    def get_discount_given(self, c):
        return Order.objects.filter(coupon=c).exclude(status__in=(Order.Status.CANCELED, Order.Status.AWAITING_PAYMENT)).aggregate(
            v=Sum("coupon_discount"))["v"] or 0

    def validate_code(self, v):
        v = coupons.normalize(v)
        if len(v) < 3:
            raise serializers.ValidationError("کد باید دست‌کم ۳ نویسه باشد.")
        if not (v.isascii() and v.isalnum()):
            raise serializers.ValidationError("کد فقط از حرف انگلیسی و عدد تشکیل شود (بدون فاصله و نشانه).")
        return v

    def validate(self, a):
        kind = a.get("kind", getattr(self.instance, "kind", Coupon.Kind.PERCENT))
        value = a.get("value", getattr(self.instance, "value", 0))
        if value < 1 or (kind == Coupon.Kind.PERCENT and value > 100):
            raise serializers.ValidationError({"value": "درصد باید بین ۱ تا ۱۰۰ و مبلغ ثابت بیشتر از صفر باشد."})
        s, e = a.get("starts_on", getattr(self.instance, "starts_on", None)), a.get("ends_on", getattr(self.instance, "ends_on", None))
        if s and e and e < s:
            raise serializers.ValidationError({"ends_on": "پایان اعتبار قبل از شروع است."})
        code = a.get("code")
        if code and Coupon.objects.filter(store=self.context["store"], code=code).exclude(pk=getattr(self.instance, "pk", None)).exists():
            raise serializers.ValidationError({"code": "این کد قبلا ثبت شده است."})
        return a


class CouponViewSet(viewsets.ModelViewSet):
    """کدهای تخفیف فروشگاه؛ حذف فقط وقتی هنوز استفاده نشده، وگرنه غیرفعال کنید."""

    serializer_class = CouponSerializer
    permission_classes = [IsAuthenticated, staff.perm_class("coupons")]
    pagination_class = None
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        return Coupon.objects.filter(store=featured_store(self.request))

    def get_serializer_context(self):
        return {**super().get_serializer_context(), "store": featured_store(self.request)}

    def perform_create(self, serializer):
        try:
            serializer.save(store=featured_store(self.request))
        except IntegrityError:
            raise ValidationError({"code": "این کد قبلا ثبت شده است."})

    def perform_destroy(self, instance):
        if Order.objects.filter(coupon=instance).exists():
            raise ValidationError({"detail": "این کد استفاده شده است؛ به‌جای حذف، آن را غیرفعال کنید."})
        instance.delete()


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def coupon_check(request, pk):
    """پیش‌نمایش کد تخفیف برای سبد مشتری: {code, items, bundles} → {code, discount, goods}"""
    store = get_object_or_404(Store, pk=pk, status=Store.Status.ACTIVE)
    d = request.data if isinstance(request.data, dict) else {}
    goods = coupons.cart_goods(store, d.get("items"), d.get("bundles"))
    c, disc = coupons.apply(store, d.get("code"), request.user, goods)
    return Response({"code": c.code, "discount": disc, "goods": goods})


# ───────────────────────── تحلیل‌ها ─────────────────────────


def _range(request):
    return erp_reports.parse_range(request.query_params)


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("insights")])
def insights_overview(request):
    start, end = _range(request)
    return Response(erp_analytics.overview(featured_store(request), start, end))


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("insights")])
def insights_products(request):
    start, end = _range(request)
    return Response(erp_analytics.products_analysis(featured_store(request), start, end))


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("insights")])
def insights_tax(request):
    start, end = _range(request)
    return Response(erp_analytics.tax_report(featured_store(request), start, end))


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("insights")])
def insights_aging(request):
    return Response(erp_analytics.supplier_aging(featured_store(request)))


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("insights")])
def insights_couriers(request):
    start, end = _range(request)
    return Response({"results": erp_analytics.courier_performance(featured_store(request), start, end)})


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("stocktake", "insights")])
def reorder_view(request):
    days = _int(request.query_params.get("days"), "days", default=30, minimum=7, maximum=180)
    rows = erp_analytics.reorder_suggestions(featured_store(request), days)
    if _hide_cost(request):
        for r in rows:
            r["unit_cost"] = r["estimate"] = None
        return Response({"results": rows, "estimate": None})
    return Response({"results": rows, "estimate": sum(r["estimate"] for r in rows)})


@api_view(["POST"])
@permission_classes([IsAuthenticated, staff.perm_class("stocktake")])
def stocktake_view(request):
    """انبارگردانی: {counts: [{product, counted}], note} — اختلاف‌ها به‌صورت حرکت «تعدیل» در دفتر انبار ثبت می‌شود."""
    d = request.data if isinstance(request.data, dict) else {}
    raw = d.get("counts")
    if not isinstance(raw, list) or not raw:
        raise ValidationError({"counts": "فهرست شمارش خالی است."})
    if len(raw) > 500:
        raise ValidationError({"counts": "در هر بار حداکثر ۵۰۰ کالا ثبت کنید."})
    counts = []
    for r in raw:
        if not isinstance(r, dict):
            raise ValidationError({"counts": "ردیف شمارش نامعتبر است."})
        counts.append({"product": _int(r.get("product"), "product", default=None, maximum=2**31 - 1),
                       "counted": _int(r.get("counted"), "counted", default=None, maximum=MAX_QTY)})
    store = featured_store(request)
    if staff.unit_of(request.user, store) != staff.MANAGER and not staff.is_head(request.user):
        raise PermissionDenied("انبارگردانی را فقط سرپرست واحد یا مدیر فروشگاه ثبت می‌کند.")
    res = erp_analytics.stocktake(store, counts, by=request.user, note=str(d.get("note") or ""))
    if not staff.can_see_cost(request.user):
        for k in ("shortage_value", "surplus_value"):
            if k in res:
                res[k] = None
    return Response(res)


@api_view(["GET"])
@permission_classes([IsAuthenticated, staff.perm_class("crm", "insights", "stocktake")])
def export_insights(request, name):
    """خروجی CSV: customers | reorder | products | aging"""
    need = {"customers": "crm", "reorder": "stocktake", "products": "insights", "aging": "insights"}.get(name)
    if name == "reorder" and not staff.can(request.user, "stocktake") and staff.can(request.user, "insights"):
        need = "insights"
    store = featured_store(request, need) if need else featured_store(request)
    start, end = _range(request)
    out = HttpResponse(content_type="text/csv; charset=utf-8")
    out["Content-Disposition"] = f'attachment; filename="{name}-{start}-{end}.csv"'
    out.write("﻿")
    w = _SafeWriter(csv.writer(out))
    if name == "customers":
        w.writerow(["نام", "موبایل", "بخش", "سفارش", "تحویل‌شده", "خرج‌کرده (تومان)", "میانگین سفارش (تومان)", "اولین خرید", "آخرین خرید",
                    "روز از آخرین خرید", "لغو", "برچسب‌ها", "یادداشت"])
        for r in erp_crm.filtered(erp_crm.customer_rows(store), request.query_params):
            w.writerow([r["name"], r["phone"], erp_crm.SEGMENTS[r["segment"]], r["orders"], r["delivered"], _t(r["spent"]), _t(r["avg_order"]),
                        r["first_order"][:10], r["last_order"][:10], r["days_since_last"], r["canceled"], "،".join(r["tags"]), r["note"]])
    elif name == "reorder":
        w.writerow(["کالا", "موجودی", "حد سفارش", "فروش ۳۰ روز", "پوشش (روز)", "مقدار پیشنهادی", "قیمت واحد (تومان)", "برآورد (تومان)", "تامین‌کننده قبلی"])
        for r in erp_analytics.reorder_suggestions(store):
            w.writerow([r["name"], r["stock"], r["min_stock"], r["sold_30d"], r["cover_days"], r["suggested_qty"],
                        "" if _hide_cost(request) else _t(r["unit_cost"]), "" if _hide_cost(request) else _t(r["estimate"]), r["supplier_name"]])
    elif name == "products":
        w.writerow(["کالا", "تعداد", "درآمد (تومان)", "بهای تمام‌شده (تومان)", "سود (تومان)", "حاشیه ٪", "سهم ٪", "ABC"])
        for r in erp_analytics.products_analysis(store, start, end)["items"]:
            w.writerow([r["name"], r["qty"], _t(r["revenue"]), _t(r["cost"]), _t(r["profit"]), r["margin"], r["share"], r["abc"]])
    elif name == "aging":
        w.writerow(["تامین‌کننده", "تلفن", "مانده (تومان)", "۰-۳۰", "۳۱-۶۰", "۶۱-۹۰", "۹۰+", "قدیمی‌ترین (روز)"])
        for r in erp_analytics.supplier_aging(store)["suppliers"]:
            b = r["buckets"]
            w.writerow([r["name"], r["phone"], _t(r["balance"]), _t(b["0-30"]), _t(b["31-60"]), _t(b["61-90"]), _t(b["90+"]), r["oldest_days"]])
    else:
        raise ValidationError({"detail": "گزارش نامعتبر است."})
    return out
