"""ثبت و اصلاح تاریخ انقضا توسط واحد خرید (مدیر هم می‌تواند).

تاریخ انقضا معمولا هنگام ثبت فاکتور خرید وارد می‌شود. این API دو کار دیگر را ممکن می‌کند:
۱) اصلاح تاریخ/بچ یک ردیف فاکتور خرید که بدون تاریخ ثبت شده بود؛
۲) ثبت تاریخ انقضا برای موجودیِ بدون فاکتور (موجودی اولیه) با `StockLot` — این کار موجودی یا حساب مالی را تغییر نمی‌دهد.
"""
from datetime import date

from django.db import transaction
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from . import staff
from .erp import PurchaseItem, StockLot
from .models import ShopProduct


def _d(v, field, required=False):
    if not v:
        if required:
            raise ValidationError({field: "تاریخ را وارد کنید."})
        return None
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        raise ValidationError({field: "تاریخ نامعتبر است."})


def _lot_row(l):
    return {"id": l.pk, "product": l.product_id, "product_name": l.product.name, "qty": l.qty, "expiry_date": l.expiry_date,
            "batch_no": l.batch_no, "production_date": l.production_date}


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def expiry_manage(request):
    """داده‌ی صفحه‌ی ثبت تاریخ انقضا: ردیف‌های خرید بدون تاریخ، تاریخ‌های دستی و کالاهای دارای موجودی."""
    store = staff.require(request, "expiry.write")
    prods = list(ShopProduct.objects.filter(store=store, stock__gt=0, archived_at__isnull=True).order_by("name").values("id", "name", "stock"))
    lines = (PurchaseItem.objects.filter(invoice__store=store, invoice__voided_at__isnull=True, expiry_date__isnull=True,
                                         product__stock__gt=0, product__archived_at__isnull=True)
             .select_related("invoice", "product").order_by("-invoice__date", "-id")[:150])
    lots = StockLot.objects.filter(store=store).select_related("product")
    return Response({
        "products": prods,
        "lines": [{"id": i.pk, "product": i.product_id, "product_name": i.product.name, "qty": i.qty, "invoice_date": i.invoice.date,
                   "invoice_number": i.invoice.number, "batch_no": i.batch_no, "production_date": i.production_date} for i in lines],
        "lots": [_lot_row(l) for l in lots],
    })


@api_view(["PATCH"])
@permission_classes([IsAuthenticated])
def expiry_set_line(request, pk):
    """تعیین یا اصلاح تاریخ انقضا/بچ/تولید یک ردیف فاکتور خرید: {expiry_date, batch_no, production_date}"""
    store = staff.require(request, "expiry.write")
    try:
        it = PurchaseItem.objects.select_related("invoice").get(pk=pk, invoice__store=store, invoice__voided_at__isnull=True)
    except PurchaseItem.DoesNotExist:
        raise ValidationError({"detail": "ردیف خرید یافت نشد یا فاکتور باطل شده است."})
    d = request.data
    exp = _d(d.get("expiry_date"), "expiry_date") if "expiry_date" in d else it.expiry_date
    prod = _d(d.get("production_date"), "production_date") if "production_date" in d else it.production_date
    if exp and prod and exp < prod:
        raise ValidationError({"expiry_date": "تاریخ انقضا پیش از تاریخ تولید است."})
    it.expiry_date, it.production_date = exp, prod
    if "batch_no" in d:
        it.batch_no = str(d.get("batch_no") or "").strip()[:40]
    it.save(update_fields=["expiry_date", "production_date", "batch_no"])
    return Response({"ok": True})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def expiry_lot_add(request):
    """ثبت تاریخ انقضا برای بخشی از موجودیِ بدون فاکتور: {product, qty, expiry_date, batch_no, production_date}"""
    store = staff.require(request, "expiry.write")
    d = request.data
    try:
        p = ShopProduct.objects.get(pk=int(d.get("product")), store=store, archived_at__isnull=True)
        qty = int(d.get("qty"))
    except (TypeError, ValueError, ShopProduct.DoesNotExist):
        raise ValidationError({"product": "کالا یا تعداد نامعتبر است."})
    if qty < 1 or qty > 2_000_000:
        raise ValidationError({"qty": "تعداد باید بیشتر از صفر باشد."})
    exp, prod = _d(d.get("expiry_date"), "expiry_date", True), _d(d.get("production_date"), "production_date")
    if prod and exp < prod:
        raise ValidationError({"expiry_date": "تاریخ انقضا پیش از تاریخ تولید است."})
    with transaction.atomic():
        l = StockLot.objects.create(store=store, product=p, qty=qty, expiry_date=exp, production_date=prod,
                                    batch_no=str(d.get("batch_no") or "").strip()[:40], created_by=request.user)
    return Response(_lot_row(l), status=201)


@api_view(["DELETE"])
@permission_classes([IsAuthenticated])
def expiry_lot_delete(request, pk):
    store = staff.require(request, "expiry.write")
    StockLot.objects.filter(pk=pk, store=store).delete()
    return Response(status=204)
