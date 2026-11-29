"""مشتریان فروشگاه ویژه (CRM): فهرست و بخش‌بندی مشتریان، تاریخچه خرید، محصولات پرخرید و یادداشت/برچسب.

تعریف‌ها:
  • سفارش مشتری = سفارش‌هایی که «در انتظار پرداخت» یا «لغو» نیستند.
  • خرج‌کرده (spent) = جمع مبلغ سفارش‌های «تحویل‌شده».
  • بخش‌ها (segment):
      vip     — دست‌کم ۵ سفارش تحویل‌شده و خرید در ۶۰ روز اخیر
      loyal   — ۲ سفارش تحویل‌شده یا بیشتر و خرید در ۶۰ روز اخیر
      new     — فقط یک سفارش و در ۳۰ روز اخیر
      at_risk — آخرین خرید بین ۴۵ تا ۹۰ روز پیش (نیاز به یادآوری/تخفیف)
      lost    — آخرین خرید بیش از ۹۰ روز پیش
      active  — بقیه (خرید اخیر، هنوز در هیچ بخش خاصی نیست)
"""
from django.db.models import Count, Max, Min, Q, Sum
from django.utils import timezone

from apps.accounts.models import User

from .erp import CustomerNote
from .orders import Order, OrderItem

SEGMENTS = {
    "vip": "مشتری ویژه", "loyal": "وفادار", "new": "جدید", "active": "فعال", "at_risk": "در معرض ریزش", "lost": "ازدست‌رفته",
}


def _valid(store):
    return Order.objects.filter(store=store).exclude(status__in=(Order.Status.AWAITING_PAYMENT, Order.Status.CANCELED))


def segment_of(orders: int, delivered: int, days_since_last: int) -> str:
    if days_since_last > 90:
        return "lost"
    if days_since_last > 45:
        return "at_risk"
    if delivered >= 5 and days_since_last <= 60:
        return "vip"
    if delivered >= 2 and days_since_last <= 60:
        return "loyal"
    if orders == 1 and days_since_last <= 30:
        return "new"
    return "active"


def customer_rows(store) -> list[dict]:
    """همه مشتریان فروشگاه با شمارنده‌ها (یک کوئری تجمیعی + یک کوئری برای نام/برچسب)."""
    now = timezone.now()
    agg = (
        _valid(store).values("customer")
        .annotate(
            orders=Count("pk"), delivered=Count("pk", filter=Q(status=Order.Status.DELIVERED)),
            spent=Sum("total", filter=Q(status=Order.Status.DELIVERED)), first=Min("created_at"), last=Max("created_at"),
        )
    )
    canceled = dict(
        Order.objects.filter(store=store, status=Order.Status.CANCELED).values_list("customer").annotate(n=Count("pk"))
    )
    names, phones = {}, {}
    for cid, nm, ph in Order.objects.filter(store=store).order_by("created_at").values_list("customer", "customer_name", "customer_phone"):
        names[cid], phones[cid] = nm, ph
    notes = {n.customer_id: n for n in CustomerNote.objects.filter(store=store)}
    rows = []
    for a in agg:
        cid = a["customer"]
        days = (now - a["last"]).days
        spent = a["spent"] or 0
        note = notes.get(cid)
        rows.append({
            "id": cid, "name": names.get(cid, ""), "phone": phones.get(cid, ""), "orders": a["orders"], "delivered": a["delivered"],
            "spent": spent, "avg_order": round(spent / a["delivered"]) if a["delivered"] else 0,
            "first_order": a["first"].isoformat(), "last_order": a["last"].isoformat(), "days_since_last": days,
            "canceled": canceled.get(cid, 0), "segment": segment_of(a["orders"], a["delivered"], days),
            "note": note.note if note else "", "tags": [t for t in (note.tags if note else "").split(",") if t],
        })
    return rows


def summary(rows: list[dict], start, end) -> dict:
    total = len(rows)
    repeat = sum(1 for r in rows if r["delivered"] >= 2)
    seg = {k: 0 for k in SEGMENTS}
    for r in rows:
        seg[r["segment"]] += 1
    spent = sum(r["spent"] for r in rows)
    new_in = sum(1 for r in rows if start <= timezone.localtime(_parse(r["first_order"])).date() <= end)
    return {
        "customers": total, "new_in_period": new_in, "repeat_customers": repeat,
        "repeat_rate": round(repeat / total * 100, 1) if total else 0,
        "lifetime_value": round(spent / total) if total else 0, "segments": seg,
    }


def _parse(iso: str):
    from datetime import datetime

    return datetime.fromisoformat(iso)


def customer_detail(store, customer_id: int) -> dict | None:
    rows = [r for r in customer_rows(store) if r["id"] == customer_id]
    if not rows:
        return None
    base = _valid(store).filter(customer_id=customer_id)
    orders = list(
        Order.objects.filter(store=store, customer_id=customer_id).order_by("-created_at")[:50]
        .values("code", "status", "total", "payment_method", "created_at", "coupon_code")
    )
    for o in orders:
        o["status_display"] = dict(Order.Status.choices).get(o["status"], o["status"])
        o["created_at"] = o["created_at"].isoformat()
    top = list(
        OrderItem.objects.filter(order__in=base).values("name").annotate(qty=Sum("quantity"), n=Count("order", distinct=True))
        .order_by("-qty")[:10]
    )
    user = User.objects.filter(pk=customer_id).first()
    addresses = list(base.exclude(address="").order_by("-created_at").values_list("address", flat=True).distinct()[:3])
    return {**rows[0], "since": user.date_joined.isoformat() if user else None, "orders_list": orders, "top_products": top,
            "addresses": addresses}


def filtered(rows: list[dict], params) -> list[dict]:
    q = (params.get("q") or "").strip().lower()
    seg = params.get("segment") or ""
    if q:
        rows = [r for r in rows if q in r["name"].lower() or q in r["phone"] or any(q in t.lower() for t in r["tags"])]
    if seg in SEGMENTS:
        rows = [r for r in rows if r["segment"] == seg]
    key = {"spent": "spent", "orders": "orders", "last": "last_order", "first": "first_order"}.get(params.get("sort") or "spent", "spent")
    return sorted(rows, key=lambda r: r[key], reverse=True)


def win_back_list(store, days: int = 45) -> list[dict]:
    """مشتریانی که بیش از `days` روز خرید نکرده‌اند (برای یادآوری و ارسال کد تخفیف)."""
    return [r for r in customer_rows(store) if r["days_since_last"] >= days and r["delivered"] >= 1]


def new_vs_returning(store, start, end) -> dict:
    """در بازه: چند مشتری برای اولین‌بار و چند نفر مجدد خرید کرده‌اند."""
    first = dict(_valid(store).values_list("customer").annotate(f=Min("created_at")))
    active = set(
        _valid(store).filter(created_at__date__gte=start, created_at__date__lte=end).values_list("customer", flat=True)
    )
    new = sum(1 for c in active if start <= timezone.localtime(first[c]).date() <= end)
    return {"active": len(active), "new": new, "returning": len(active) - new}


__all__ = ["SEGMENTS", "customer_rows", "summary", "customer_detail", "filtered", "win_back_list", "new_vs_returning"]
