"""تاریخ انقضا و بچ کالاها بر پایه‌ی فاکتورهای خرید.

برای هر کالا مانده‌ی هر خرید (lot) محاسبه می‌شود با فرض «اول کوتاه‌ترین انقضا خارج می‌شود» (FEFO):
موجودی فعلی از آخرین انقضاها پر می‌شود؛ پس هرچه نزدیک‌تر به انقضا باشد زودتر فروخته‌شده فرض می‌شود.
این برآورد است، نه ثبت دقیق هر بسته؛ برای کالاهای بدون تاریخ انقضا چیزی هشدار نمی‌دهد.
"""
from datetime import date, timedelta

from django.utils import timezone

from types import SimpleNamespace

from .erp import PurchaseItem, StockLot
from .models import ShopProduct


def _allocate(items: list, stock: int) -> list[dict]:
    items = sorted(items, key=lambda i: (i.expiry_date or date.max, i.invoice.date, i.pk))
    left, out = stock, []
    for it in reversed(items):
        if left <= 0:
            break
        take = min(it.qty, left)
        left -= take
        out.append({
            "product": it.product_id, "item": it.pk, "qty": take, "bought": it.qty, "expiry_date": it.expiry_date, "batch_no": it.batch_no,
            "brand": it.brand, "company": it.company, "purchased_on": it.invoice.date, "pack_label": it.pack_label, "pack_size": it.pack_size,
        })
    return sorted(out, key=lambda r: (r["expiry_date"] or date.max))


def _lot_items(**flt) -> list:
    """تاریخ‌های انقضای دستی (موجودی بدون فاکتور) را شبیه ردیف خرید درمی‌آورد تا در همان محاسبه بیایند."""
    return [SimpleNamespace(product_id=l.product_id, pk=-l.pk, qty=l.qty, expiry_date=l.expiry_date, batch_no=l.batch_no, brand="", company="",
                            pack_label="", pack_size=1, invoice=SimpleNamespace(date=l.created_at.date()))
            for l in StockLot.objects.filter(**flt)]


def product_lots(product: ShopProduct) -> list[dict]:
    if not product.stock:
        return []
    items = list(PurchaseItem.objects.filter(product=product, invoice__voided_at__isnull=True).select_related("invoice"))
    return _allocate(items + _lot_items(product=product), product.stock)


def expiry_report(store, days: int = 60) -> dict:
    """کالاهای منقضی‌شده و نزدیک به انقضا (مانده‌ی هر خرید)؛ days = پنجره‌ی هشدار."""
    today = timezone.localdate()
    limit = today + timedelta(days=days)
    products = {p.pk: p for p in ShopProduct.objects.filter(store=store, stock__gt=0, archived_at__isnull=True)}
    by_product: dict[int, list] = {}
    for it in PurchaseItem.objects.filter(invoice__store=store, invoice__voided_at__isnull=True, product_id__in=list(products)).select_related("invoice"):
        by_product.setdefault(it.product_id, []).append(it)
    for it in _lot_items(store=store, product_id__in=list(products)):
        by_product.setdefault(it.product_id, []).append(it)
    expired, soon = [], []
    for pid, items in by_product.items():
        if not any(i.expiry_date for i in items):
            continue
        p = products[pid]
        for lot in _allocate(items, p.stock):
            d = lot["expiry_date"]
            if not d or d > limit:
                continue
            row = {**lot, "name": p.name, "shelf": p.shelf, "days_left": (d - today).days, "unit_cost": p.cost_price}
            (expired if d < today else soon).append(row)
    soon.sort(key=lambda r: r["expiry_date"])
    expired.sort(key=lambda r: r["expiry_date"])
    return {"days": days, "expired": expired, "soon": soon}
