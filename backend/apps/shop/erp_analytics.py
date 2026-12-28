"""گزارش‌های تحلیلی فروشگاه ویژه: مقایسه دوره‌ها، ساعت/روز پرفروش، دسته‌ها، لغوها، کد تخفیف، تحلیل ABC و کالای راکد،
پیشنهاد خرید، مالیات، سررسید بدهی تامین‌کنندگان و عملکرد پیک‌ها.

تعریف‌ها (علاوه بر تعریف‌های `erp_reports`):
  • ABC: کالاها بر اساس درآمد دوره مرتب می‌شوند؛ A تا ۸۰٪ درآمد تجمعی، B تا ۹۵٪ و بقیه C.
  • کالای راکد: موجودی مثبت و بدون هیچ فروش در ۶۰ روز اخیر.
  • پوشش موجودی (روز) = موجودی ÷ میانگین فروش روزانه ۳۰ روز اخیر.
  • پیشنهاد خرید: کالایی که ناموجود/کم‌موجودی است یا پوشش‌اش کمتر از ۱۴ روز است؛ مقدار پیشنهادی = نیاز ۳۰ روز آینده − موجودی.
  • مالیات پرداختنی = مالیات فروش دریافتی (سفارش‌های تحویل‌شده) − مالیات خرید ثبت‌شده در فاکتورهای خرید.
  • سررسید بدهی: پرداخت‌های هر تامین‌کننده به‌ترتیب روی قدیمی‌ترین فاکتور او تسویه حساب می‌شود (FIFO).
"""
from datetime import date, timedelta
from math import ceil

from django.db.models import Count, F, Sum
from django.db.models.functions import ExtractHour, ExtractIsoWeekDay
from django.utils import timezone

from .commerce import Courier
from .erp import Coupon, PurchaseInvoice, PurchaseItem, StockMovement, Supplier, SupplierPayment
from .erp_reports import COST, LINE, _delivered, _sum, courier_ledger, group_totals, inventory_rows, sales_report
from .models import ShopProduct
from .orders import Order, OrderEvent, OrderItem

WEEKDAYS = {1: "دوشنبه", 2: "سه‌شنبه", 3: "چهارشنبه", 4: "پنجشنبه", 5: "جمعه", 6: "شنبه", 7: "یکشنبه"}


def _pct(cur: int, prev: int):
    return round((cur - prev) / abs(prev) * 100, 1) if prev else None       # مخرج قدرمطلق: سود از منفی به مثبت، رشد مثبت است


def compare(store, start: date, end: date) -> dict:
    """مقایسه دوره جاری با دوره قبل هم‌طول (مثلا ۳۰ روز گذشته در برابر ۳۰ روز ماقبل آن)."""
    days = (end - start).days + 1
    pstart, pend = start - timedelta(days=days), start - timedelta(days=1)
    cur, prev = sales_report(store, start, end)["totals"], sales_report(store, pstart, pend)["totals"]
    keys = ["orders", "revenue", "gross_profit", "net_profit", "avg_order", "expenses", "purchases"]
    return {
        "previous_from": pstart.isoformat(), "previous_to": pend.isoformat(),
        "rows": [{"key": k, "current": cur[k], "previous": prev[k], "change": _pct(cur[k], prev[k])} for k in keys],
    }


def time_patterns(store, start: date, end: date) -> dict:
    orders = _delivered(store, start, end)
    # ساعت/روز بر اساس زمان ثبت سفارش (رفتار خرید مشتری)، فقط سفارش‌های تحویل‌شده
    by_hour = {r["h"]: r["n"] for r in orders.annotate(h=ExtractHour("created_at")).values("h").annotate(n=Count("pk"))}
    by_day = {r["d"]: r for r in orders.annotate(d=ExtractIsoWeekDay("created_at")).values("d").annotate(n=Count("pk"), t=Sum("total"))}
    return {
        "hours": [{"hour": h, "orders": by_hour.get(h, 0)} for h in range(24)],
        "weekdays": [{"day": WEEKDAYS[d], "orders": by_day.get(d, {}).get("n", 0), "total": by_day.get(d, {}).get("t", 0) or 0}
                     for d in (6, 7, 1, 2, 3, 4, 5)],
    }


def by_category(store, start: date, end: date) -> list[dict]:
    items = OrderItem.objects.filter(order__in=_delivered(store, start, end))
    rows = list(items.values(cat=F("product__category__name")).annotate(qty=Sum("quantity"), revenue=Sum(LINE), cost=Sum(COST)).order_by("-revenue"))
    for r in rows:
        r["cat"] = r["cat"] or "بدون دسته"
        r["profit"] = r["revenue"] - r["cost"]
        r["margin"] = round(r["profit"] / r["revenue"] * 100, 1) if r["revenue"] else 0
    return rows


def cancellations(store, start: date, end: date) -> dict:
    qs = Order.objects.filter(store=store, created_at__date__gte=start, created_at__date__lte=end)
    total = qs.count()
    canceled = qs.filter(status=Order.Status.CANCELED)
    n = canceled.count()
    reasons = {}
    for note in OrderEvent.objects.filter(order__in=canceled, status=Order.Status.CANCELED).values_list("note", flat=True):
        reasons[note or "بدون دلیل"] = reasons.get(note or "بدون دلیل", 0) + 1
    return {
        "orders": total, "canceled": n, "rate": round(n / total * 100, 1) if total else 0,
        "lost_revenue": _sum(canceled, "total"),
        "reasons": sorted(({"reason": k, "count": v} for k, v in reasons.items()), key=lambda r: -r["count"])[:8],
    }


def coupon_report(store, start: date, end: date) -> list[dict]:
    rows = []
    qs = Order.objects.filter(store=store, coupon__isnull=False, created_at__date__gte=start, created_at__date__lte=end).exclude(
        status__in=(Order.Status.CANCELED, Order.Status.AWAITING_PAYMENT))
    agg = {r["coupon"]: r for r in qs.values("coupon").annotate(uses=Count("pk"), discount=Sum("coupon_discount"), sales=Sum("total"))}
    for c in Coupon.objects.filter(store=store).order_by("-is_active", "-created_at"):
        a = agg.get(c.pk, {})
        rows.append({"id": c.pk, "code": c.code, "uses": a.get("uses", 0), "discount": a.get("discount", 0) or 0, "sales": a.get("sales", 0) or 0})
    return rows


def overview(store, start: date, end: date) -> dict:
    from .erp_crm import new_vs_returning

    return {
        "from": start.isoformat(), "to": end.isoformat(), "compare": compare(store, start, end),
        "time": time_patterns(store, start, end), "categories": by_category(store, start, end),
        "cancellations": cancellations(store, start, end), "coupons": coupon_report(store, start, end),
        "customers": new_vs_returning(store, start, end),
    }


def products_analysis(store, start: date, end: date) -> dict:
    items = OrderItem.objects.filter(order__in=_delivered(store, start, end))
    rows = list(items.values("product", "name").annotate(qty=Sum("quantity"), revenue=Sum(LINE), cost=Sum(COST)).order_by("-revenue"))
    total = sum(r["revenue"] for r in rows)
    cum = 0
    for r in rows:
        r["profit"] = r["revenue"] - r["cost"]
        r["margin"] = round(r["profit"] / r["revenue"] * 100, 1) if r["revenue"] else 0
        before = cum / total if total else 0           # سهم تجمعی پیش از این کالا
        cum += r["revenue"]
        r["share"] = round(r["revenue"] / total * 100, 1) if total else 0
        r["abc"] = "A" if before < 0.8 else ("B" if before < 0.95 else "C")
    since = timezone.now() - timedelta(days=60)
    sold_recent = set(
        StockMovement.objects.filter(store=store, kind=StockMovement.Kind.SALE, created_at__gte=since).values_list("product", flat=True)
    )
    dead = []
    for r in inventory_rows(store):
        if (r["stock"] or 0) > 0 and r["id"] not in sold_recent:
            dead.append({"id": r["id"], "name": r["name"], "stock": r["stock"], "value": r["value"], "cost_price": r["cost_price"]})
    dead.sort(key=lambda r: -r["value"])
    low_margin = [r for r in rows if r["margin"] < 10][:10]
    return {
        "items": rows[:100], "abc_counts": {k: sum(1 for r in rows if r["abc"] == k) for k in "ABC"},
        "dead_stock": dead[:50], "dead_stock_value": sum(r["value"] for r in dead), "low_margin": low_margin,
    }


def reorder_suggestions(store, cover_days: int = 30) -> list[dict]:
    since = timezone.now() - timedelta(days=30)
    sold = {pid: abs(q) for pid, q in StockMovement.objects.filter(store=store, kind=StockMovement.Kind.SALE, created_at__gte=since)
            .values_list("product").annotate(n=Sum("qty"))}
    last_supplier = {}
    for pid, sid, sname in (PurchaseItem.objects.filter(invoice__store=store, invoice__voided_at__isnull=True).order_by("invoice__date", "invoice_id")
                            .values_list("product", "invoice__supplier", "invoice__supplier__name")):
        last_supplier[pid] = (sid, sname)
    out = []
    groups = group_totals(store)
    for p in ShopProduct.objects.filter(store=store, stock__isnull=False, archived_at__isnull=True).order_by("name"):
        grp = groups.get(p.stock_group_id) if p.stock_group_id else None
        daily = sold.get(p.pk, 0) / 30
        cover = round(p.stock / daily, 1) if daily else None
        need = ceil(daily * cover_days)
        if grp:        # کالای عضو گروه: کمبود یعنی مجموع گروه به حد سفارش گروه رسیده
            low = p.stock <= 0 or bool(grp["min_stock"] and grp["total"] <= grp["min_stock"])
            min_stock = grp["min_stock"]
        else:
            low = p.stock <= 0 or (p.min_stock and p.stock <= p.min_stock)
            min_stock = p.min_stock
        if not (low or (cover is not None and cover < 14)):
            continue
        qty = max(need - p.stock, 0 if grp else (min_stock or 0) * 2 - p.stock, 0)
        if qty <= 0:
            continue
        sid, sname = last_supplier.get(p.pk, (None, ""))
        out.append({
            "id": p.pk, "name": p.name, "stock": p.stock, "min_stock": min_stock, "group_name": grp["name"] if grp else "", "sold_30d": sold.get(p.pk, 0), "cover_days": cover,
            "suggested_qty": qty, "unit_cost": p.cost_price, "estimate": qty * p.cost_price, "supplier": sid, "supplier_name": sname,
            "urgency": "out" if p.stock <= 0 else ("low" if low else "soon"),
        })
    out.sort(key=lambda r: ({"out": 0, "low": 1, "soon": 2}[r["urgency"]], r["cover_days"] if r["cover_days"] is not None else 999))
    return out


def tax_report(store, start: date, end: date) -> dict:
    collected = _sum(_delivered(store, start, end), "tax")
    base = _sum(_delivered(store, start, end), "total") - collected - _sum(_delivered(store, start, end), "delivery_fee")
    paid_on_purchases = _sum(PurchaseInvoice.objects.filter(store=store, date__gte=start, date__lte=end), "tax")
    return {"from": start.isoformat(), "to": end.isoformat(), "taxable_sales": base, "collected": collected,
            "input_tax": paid_on_purchases, "payable": collected - paid_on_purchases}


def supplier_aging(store, today: date | None = None) -> dict:
    today = today or timezone.localdate()
    paid = dict(SupplierPayment.objects.filter(store=store).values_list("supplier").annotate(t=Sum("amount")))
    buckets = {"0-30": 0, "31-60": 0, "61-90": 0, "90+": 0}
    suppliers = []
    for s in Supplier.objects.filter(store=store):
        credit = paid.get(s.pk, 0)
        open_inv = []
        for inv in PurchaseInvoice.objects.filter(store=store, supplier=s).order_by("date", "id"):
            use = min(credit, inv.total)
            credit -= use
            if inv.total - use > 0:
                open_inv.append((inv, inv.total - use))
        if not open_inv:
            continue
        row = {"id": s.pk, "name": s.name, "phone": s.phone, "balance": sum(r for _, r in open_inv), "buckets": {k: 0 for k in buckets},
               "oldest_days": (today - open_inv[0][0].date).days}
        for inv, rem in open_inv:
            age = (today - inv.date).days
            k = "0-30" if age <= 30 else "31-60" if age <= 60 else "61-90" if age <= 90 else "90+"
            row["buckets"][k] += rem
            buckets[k] += rem
        suppliers.append(row)
    suppliers.sort(key=lambda r: -r["oldest_days"])
    return {"total": sum(buckets.values()), "buckets": buckets, "suppliers": suppliers}


def courier_performance(store, start: date, end: date) -> list[dict]:
    rows = []
    fails = dict(
        OrderEvent.objects.filter(order__store=store, note__startswith="تحویل ناموفق", created_at__date__gte=start, created_at__date__lte=end)
        .values_list("actor").annotate(n=Count("pk"))
    )
    for c in Courier.objects.filter(store=store).select_related("user"):
        done = _delivered(store, start, end).filter(courier=c)
        times = [(o.delivered_at - o.picked_at).total_seconds() / 60 for o in done.exclude(picked_at=None)]
        waits = [(o.picked_at - o.assigned_at).total_seconds() / 60 for o in done.exclude(picked_at=None).exclude(assigned_at=None)]
        n = done.count()
        failed = fails.get(c.user_id, 0)
        led = courier_ledger(c)
        rows.append({
            "id": c.pk, "name": c.user.full_name or c.user.mobile, "is_active": c.is_active, "deliveries": n, "failed": failed,
            "success_rate": round(n / (n + failed) * 100, 1) if n + failed else None,
            "avg_delivery_min": round(sum(times) / len(times)) if times else None, "avg_pickup_wait_min": round(sum(waits) / len(waits)) if waits else None,
            "fees": _sum(done, "courier_fee"), "sales": _sum(done, "total"), "cash_on_hand": led["cash_on_hand"], "fee_due": led["fee_due"],
        })
    rows.sort(key=lambda r: -r["deliveries"])
    return rows


def stocktake(store, counts: list[dict], by=None, note: str = "") -> dict:
    """انبارگردانی: هر ردیف {product, counted}؛ اختلاف با موجودی سیستم به‌صورت حرکت «تعدیل» ثبت می‌شود."""
    from . import inventory

    changed, shortage, surplus = 0, 0, 0
    for row in counts:
        p = ShopProduct.objects.filter(store=store, pk=row["product"], archived_at__isnull=True).first()
        if not p or p.stock is None:
            continue
        diff = row["counted"] - p.stock
        if diff == 0:
            continue
        inventory.adjust(p, set_to=row["counted"], note=(note or "انبارگردانی")[:200], by=by)
        changed += 1
        if diff < 0:
            shortage += -diff * p.cost_price
        else:
            surplus += diff * p.cost_price
    return {"changed": changed, "shortage_value": shortage, "surplus_value": surplus}

