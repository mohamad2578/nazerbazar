"""مرکز گزارش‌ها: فهرست گزارش‌های هر واحد (سرپرست‌ها و مدیر) با پیش‌نمایش جدول و خروجی اکسل (CSV).

هر گزارش یک تابع است که ستون‌ها و ردیف‌ها را برمی‌گرداند؛ نمایش جدول در پنل و خروجی CSV از همین یک منبع ساخته می‌شود تا اعداد یکی باشند.
حساسیت ستون‌ها:
  • sens="cost"  — قیمت خرید/تمام‌شده و سود: فقط مدیر، خرید و حسابداری (قابلیت `cost.view`)
  • sens="money" — هر مبلغ: برای واحد انبار پنهان است
دسترسی: فقط مدیر و «سرپرست» هر واحد؛ گزارش‌های هر واحد در `units` آمده است (مدیر همه را دارد).
"""
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Callable

from django.db.models import Count, F, Max, Min, Sum
from django.utils import timezone

from . import delivery as delivery_mod
from . import erp_analytics, erp_expiry, erp_reports, staff
from .erp import DeliveryWindow, PurchaseInvoice, PurchaseItem, StockMovement, Supplier, SupplierPayment
from .erp_reports import COST, LINE, _delivered
from .models import ShopProduct
from .orders import Order, OrderEvent, OrderItem

MAX_ROWS = 20000


def col(key, label, type="text", sens=None, total=False):
    return {"key": key, "label": label, "type": type, "sens": sens, "total": total}


@dataclass
class Report:
    key: str
    group: str
    title: str
    desc: str
    units: set
    fn: Callable
    ranged: bool = True
    extra: list = field(default_factory=list)


def _name(u):
    return (u.full_name or u.mobile) if u else ""


# ───────────────────────────── فروش ─────────────────────────────

def sales_daily(store, s, e, **_):
    rep = erp_reports.sales_report(store, s, e)
    cols = [col("date", "تاریخ", "date"), col("orders", "تعداد سفارش تحویل‌شده", "int", total=True), col("revenue", "فروش کالا (تومان)", "money", "money", True),
            col("cogs", "بهای تمام‌شده (تومان)", "money", "cost", True), col("profit", "سود ناخالص (تومان)", "money", "cost", True)]
    return cols, [r for r in rep["series"] if r["orders"]]


def sales_by_product(store, s, e, **_):
    items = OrderItem.objects.filter(order__in=_delivered(store, s, e))
    rows = list(items.values("name").annotate(qty=Sum("quantity"), revenue=Sum(LINE), cost=Sum(COST)).order_by("-revenue"))
    for r in rows:
        r["profit"] = r["revenue"] - r["cost"]
        r["margin"] = round(r["profit"] / r["revenue"] * 100, 1) if r["revenue"] else 0
    cols = [col("name", "کالا"), col("qty", "تعداد فروش", "int", total=True), col("revenue", "فروش (تومان)", "money", "money", True),
            col("cost", "بهای تمام‌شده (تومان)", "money", "cost", True), col("profit", "سود (تومان)", "money", "cost", True), col("margin", "حاشیه سود ٪", "pct", "cost")]
    return cols, rows


def sales_by_customer(store, s, e, **_):
    qs = _delivered(store, s, e).values("customer", "customer_name", "customer_phone").annotate(
        orders=Count("pk"), total=Sum("total"), last=Max("delivered_at")).order_by("-total")
    rows = [{"name": r["customer_name"], "phone": r["customer_phone"], "orders": r["orders"], "total": r["total"], "last": r["last"]} for r in qs]
    cols = [col("name", "مشتری"), col("phone", "تلفن"), col("orders", "تعداد سفارش", "int", total=True), col("total", "جمع خرید (تومان)", "money", "money", True),
            col("last", "آخرین تحویل", "datetime")]
    return cols, rows


def orders_list(store, s, e, **_):
    qs = Order.objects.filter(store=store, created_at__date__gte=s, created_at__date__lte=e).exclude(status=Order.Status.AWAITING_PAYMENT
                                                                                               ).select_related("courier__user").order_by("-created_at")
    rows = [{"code": o.code, "created": o.created_at, "customer": o.customer_name, "phone": o.customer_phone, "delivery": o.get_delivery_display(),
             "status": o.get_status_display(), "payment": f"{o.get_payment_method_display()} / {o.get_payment_status_display()}", "total": o.total,
             "slot": delivery_mod.slot_label(o) if o.delivery == Order.Delivery.DELIVERY else "", "courier": _name(o.courier.user) if o.courier_id else ""}
            for o in qs[:MAX_ROWS]]
    cols = [col("code", "کد سفارش"), col("created", "ثبت", "datetime"), col("customer", "مشتری"), col("phone", "تلفن"), col("delivery", "نوع تحویل"),
            col("status", "وضعیت"), col("payment", "پرداخت"), col("total", "مبلغ (تومان)", "money", "money", True), col("slot", "زمان تحویل"), col("courier", "پیک")]
    return cols, rows


def orders_by_status(store, s, e, **_):
    qs = Order.objects.filter(store=store, created_at__date__gte=s, created_at__date__lte=e).values("status").annotate(n=Count("pk"), total=Sum("total"))
    label = dict(Order.Status.choices)
    rows = [{"status": label.get(r["status"], r["status"]), "n": r["n"], "total": r["total"] or 0} for r in qs]
    cols = [col("status", "وضعیت"), col("n", "تعداد", "int", total=True), col("total", "جمع مبلغ (تومان)", "money", "money", True)]
    return cols, rows


def cancellations(store, s, e, **_):
    qs = Order.objects.filter(store=store, status=Order.Status.CANCELED, created_at__date__gte=s, created_at__date__lte=e).order_by("-created_at")
    ev = {x.order_id: x for x in OrderEvent.objects.filter(order__in=qs, status=Order.Status.CANCELED).select_related("actor").order_by("created_at")}
    rows = [{"code": o.code, "created": o.created_at, "customer": o.customer_name, "total": o.total,
             "reason": ev[o.pk].note if o.pk in ev else "", "at": ev[o.pk].created_at if o.pk in ev else None, "by": _name(ev[o.pk].actor) if o.pk in ev else ""}
            for o in qs[:MAX_ROWS]]
    cols = [col("code", "کد سفارش"), col("created", "ثبت", "datetime"), col("customer", "مشتری"), col("total", "مبلغ (تومان)", "money", "money", True),
            col("reason", "دلیل لغو"), col("at", "زمان لغو", "datetime"), col("by", "لغوکننده")]
    return cols, rows


def coupons(store, s, e, **_):
    rows = [r for r in erp_analytics.coupon_report(store, s, e)]
    cols = [col("code", "کد تخفیف"), col("uses", "تعداد استفاده", "int", total=True), col("discount", "جمع تخفیف (تومان)", "money", "money", True),
            col("sales", "فروش سفارش‌ها (تومان)", "money", "money", True)]
    return cols, rows


def delivery_plan(store, s, e, **_):
    qs = Order.objects.filter(store=store, delivery=Order.Delivery.DELIVERY, delivery_date__gte=s, delivery_date__lte=e).exclude(
        status__in=(Order.Status.CANCELED, Order.Status.AWAITING_PAYMENT)).values("delivery_date", "delivery_start", "delivery_end").annotate(
        n=Count("pk")).order_by("delivery_date", "delivery_start")
    caps = {(w.weekday, w.start): w.capacity for w in DeliveryWindow.objects.filter(store=store)}
    rows = []
    for r in qs:
        st, en = r["delivery_start"], r["delivery_end"]
        cap = caps.get((r["delivery_date"].weekday(), st)) if st else None
        rows.append({"date": r["delivery_date"], "slot": (f"{st:%H:%M} تا {en:%H:%M}" if st and en else (f"{st:%H:%M}" if st else "در اسرع وقت")),
                     "n": r["n"], "capacity": cap, "fill": round(r["n"] / cap * 100) if cap else None})
    cols = [col("date", "تاریخ", "date"), col("slot", "بازه"), col("n", "تعداد سفارش", "int", total=True), col("capacity", "ظرفیت", "int"), col("fill", "پرشدگی ٪", "pct")]
    return cols, rows


def couriers(store, s, e, **_):
    rows = erp_analytics.courier_performance(store, s, e)
    cols = [col("name", "پیک"), col("deliveries", "تحویل موفق", "int", total=True), col("failed", "تحویل ناموفق", "int", total=True), col("success_rate", "نرخ موفقیت ٪", "pct"),
            col("avg_delivery_min", "میانگین مدت تحویل (دقیقه)", "int"), col("avg_pickup_wait_min", "میانگین انتظار تحویل به پیک (دقیقه)", "int"),
            col("sales", "جمع فروش تحویلی (تومان)", "money", "money", True), col("fees", "کارمزد (تومان)", "money", "money", True),
            col("cash_on_hand", "نقد دردست (تومان)", "money", "money", True), col("fee_due", "کارمزد معوق (تومان)", "money", "money", True)]
    return cols, rows


# ───────────────────────────── خرید ─────────────────────────────

def purchase_invoices(store, s, e, **_):
    qs = PurchaseInvoice.objects.filter(store=store, date__gte=s, date__lte=e).select_related("supplier").annotate(n=Count("items")).order_by("-date", "-id")
    paid = dict(SupplierPayment.objects.filter(invoice__in=qs).values_list("invoice").annotate(t=Sum("amount")))
    rows = [{"date": i.date, "number": i.number, "supplier": i.supplier.name, "n": i.n, "total": i.total, "paid": paid.get(i.pk, 0) or 0,
             "left": max(0, i.total - (paid.get(i.pk, 0) or 0)), "status": "باطل‌شده" if i.voided_at else ""} for i in qs[:MAX_ROWS]]
    cols = [col("date", "تاریخ", "date"), col("number", "شماره فاکتور"), col("supplier", "تامین‌کننده"), col("n", "تعداد اقلام", "int"),
            col("total", "جمع (تومان)", "money", "cost", True), col("paid", "پرداخت‌شده (تومان)", "money", "cost", True), col("left", "مانده (تومان)", "money", "cost", True),
            col("status", "وضعیت")]
    return cols, rows


def purchase_by_supplier(store, s, e, **_):
    qs = PurchaseInvoice.objects.filter(store=store, date__gte=s, date__lte=e, voided_at__isnull=True).values("supplier", "supplier__name").annotate(n=Count("pk"), total=Sum("total")).order_by("-total")
    bal = erp_reports.supplier_balances(store)
    rows = [{"name": r["supplier__name"], "n": r["n"], "total": r["total"], "balance": bal.get(r["supplier"], {}).get("balance", 0)} for r in qs]
    cols = [col("name", "تامین‌کننده"), col("n", "تعداد فاکتور", "int", total=True), col("total", "جمع خرید در بازه (تومان)", "money", "cost", True),
            col("balance", "مانده بدهی کل تا امروز (تومان)", "money", "cost", True)]
    return cols, rows


def purchase_by_product(store, s, e, **_):
    items = PurchaseItem.objects.filter(invoice__store=store, invoice__date__gte=s, invoice__date__lte=e, invoice__voided_at__isnull=True)
    rows = []
    for r in items.values("product", "product__name").annotate(qty=Sum("qty"), n=Count("invoice", distinct=True)).order_by("product__name"):
        its = list(items.filter(product=r["product"]).order_by("invoice__date", "id").values_list("qty", "unit_cost"))
        spend = sum(q * c for q, c in its)
        rows.append({"name": r["product__name"], "qty": r["qty"], "n": r["n"], "spend": spend, "avg": round(spend / r["qty"]) if r["qty"] else 0, "last": its[-1][1]})
    rows.sort(key=lambda r: -r["spend"])
    cols = [col("name", "کالا"), col("qty", "تعداد خریداری‌شده", "int", total=True), col("n", "تعداد فاکتور", "int"), col("spend", "جمع هزینه (تومان)", "money", "cost", True),
            col("avg", "میانگین قیمت واحد (تومان)", "money", "cost"), col("last", "آخرین قیمت واحد (تومان)", "money", "cost")]
    return cols, rows


def cost_changes(store, s, e, **_):
    items = PurchaseItem.objects.filter(invoice__store=store, invoice__date__gte=s, invoice__date__lte=e, invoice__voided_at__isnull=True).order_by("invoice__date", "id")
    by = {}
    for it in items.select_related("product"):
        by.setdefault(it.product_id, {"name": it.product.name, "costs": []})["costs"].append(it.unit_cost)
    rows = []
    for v in by.values():
        c = v["costs"]
        rows.append({"name": v["name"], "first": c[0], "last": c[-1], "min": min(c), "max": max(c), "n": len(c),
                     "change": round((c[-1] - c[0]) / c[0] * 100, 1) if c[0] else None})
    rows.sort(key=lambda r: -(abs(r["change"]) if r["change"] is not None else 0))
    cols = [col("name", "کالا"), col("n", "تعداد خرید", "int"), col("first", "اولین قیمت (تومان)", "money", "cost"), col("last", "آخرین قیمت (تومان)", "money", "cost"),
            col("min", "کمترین (تومان)", "money", "cost"), col("max", "بیشترین (تومان)", "money", "cost"), col("change", "تغییر ٪", "pct", "cost")]
    return cols, rows


def supplier_balances(store, **_):
    bal = erp_reports.supplier_balances(store)
    rows = [{"name": s.name, "phone": s.phone, **bal.get(s.pk, {"purchased": 0, "paid": 0, "balance": 0})} for s in Supplier.objects.filter(store=store).order_by("name")]
    cols = [col("name", "تامین‌کننده"), col("phone", "تلفن"), col("purchased", "جمع خرید (تومان)", "money", "cost", True), col("paid", "جمع پرداخت (تومان)", "money", "cost", True),
            col("balance", "مانده بدهی (تومان)", "money", "cost", True)]
    return cols, rows


def reorder(store, **_):
    lab = {"out": "ناموجود", "low": "کمبود", "soon": "رو به اتمام"}
    rows = [{**r, "urgency": lab.get(r["urgency"], r["urgency"])} for r in erp_analytics.reorder_suggestions(store)]
    cols = [col("name", "کالا"), col("urgency", "وضعیت"), col("stock", "موجودی", "int"), col("min_stock", "حد سفارش", "int"), col("sold_30d", "فروش ۳۰ روز", "int"),
            col("cover_days", "روز پوشش"), col("suggested_qty", "تعداد پیشنهادی خرید", "int", total=True), col("supplier_name", "آخرین تامین‌کننده"),
            col("estimate", "برآورد هزینه (تومان)", "money", "cost", True)]
    return cols, rows


# ───────────────────────────── انبار ─────────────────────────────

_ST = {"ok": "موجود", "low": "کمبود", "out": "ناموجود", "unlimited": "نامحدود"}


def _stock_cols():
    return [col("name", "کالا"), col("brand", "برند"), col("sku", "کد کالا"), col("shelf", "قفسه"), col("unit_display", "واحد"), col("stock", "موجودی", "int"),
            col("min_stock", "حد سفارش", "int"), col("status", "وضعیت"), col("cost_price", "قیمت تمام‌شده (تومان)", "money", "cost"),
            col("value", "ارزش موجودی (تومان)", "money", "cost", True), col("consumer_price", "قیمت مصرف‌کننده (تومان)", "money", "money"), col("price", "قیمت فروش (تومان)", "money", "money"),
            col("sale_value", "ارزش به قیمت فروش (تومان)", "money", "money", True)]


def stock_status(store, **_):
    rows = [{**r, "stock": "نامحدود" if r["stock"] is None else r["stock"], "status": _ST[r["status"]]} for r in erp_reports.inventory_rows(store)]
    return _stock_cols(), rows


def low_stock(store, **_):
    rows = [{**r, "status": _ST[r["status"]]} for r in erp_reports.collapse_groups(erp_reports.inventory_rows(store)) if r["status"] in ("low", "out")]
    return _stock_cols(), rows


def movements(store, s, e, **_):
    qs = StockMovement.objects.filter(store=store, created_at__date__gte=s, created_at__date__lte=e).select_related("product", "by").order_by("-created_at")
    rows = [{"at": m.created_at, "product": m.product.name, "kind": m.get_kind_display(), "qty": m.qty, "after": m.balance_after, "unit_cost": m.unit_cost,
             "ref": m.ref, "note": m.note, "by": _name(m.by)} for m in qs[:MAX_ROWS]]
    cols = [col("at", "زمان", "datetime"), col("product", "کالا"), col("kind", "نوع حرکت"), col("qty", "تعداد", "int"), col("after", "موجودی پس از حرکت", "int"),
            col("unit_cost", "قیمت تمام‌شده واحد (تومان)", "money", "cost"), col("ref", "مرجع"), col("note", "توضیح"), col("by", "ثبت‌کننده")]
    return cols, rows


def waste(store, s, e, **_):
    K = StockMovement.Kind
    qs = StockMovement.objects.filter(store=store, kind__in=(K.DAMAGE, K.SUPPLIER_RETURN, K.ADJUST), created_at__date__gte=s, created_at__date__lte=e).select_related("product", "by").order_by("-created_at")
    rows = [{"at": m.created_at, "product": m.product.name, "kind": m.get_kind_display(), "qty": m.qty, "value": abs(m.qty) * m.unit_cost, "note": m.note, "by": _name(m.by)}
            for m in qs[:MAX_ROWS]]
    cols = [col("at", "زمان", "datetime"), col("product", "کالا"), col("kind", "نوع"), col("qty", "تعداد (منفی = کسر)", "int"), col("value", "ارزش (تومان)", "money", "cost", True),
            col("note", "توضیح"), col("by", "ثبت‌کننده")]
    return cols, rows


def dead_stock(store, **_):
    since = timezone.now() - timedelta(days=60)
    sold = set(StockMovement.objects.filter(store=store, kind=StockMovement.Kind.SALE, created_at__gte=since).values_list("product", flat=True))
    last = dict(StockMovement.objects.filter(store=store, kind=StockMovement.Kind.SALE).values_list("product").annotate(m=Max("created_at")))
    rows = [{"name": r["name"], "shelf": r["shelf"], "stock": r["stock"], "last": last.get(r["id"]), "value": r["value"]}
            for r in erp_reports.inventory_rows(store) if (r["stock"] or 0) > 0 and r["id"] not in sold]
    rows.sort(key=lambda r: -r["value"])
    cols = [col("name", "کالا"), col("shelf", "قفسه"), col("stock", "موجودی", "int"), col("last", "آخرین فروش", "datetime"), col("value", "ارزش راکد (تومان)", "money", "cost", True)]
    return cols, rows


def expiry(store, days=60, **_):
    rep = erp_expiry.expiry_report(store, days)
    rows = []
    for label, lst in (("منقضی‌شده", rep["expired"]), ("نزدیک به انقضا", rep["soon"])):
        for r in lst:
            # پنجرهٔ بزرگ یا «همه»: فقط تا ۶۰ روز را «نزدیک» می‌نامیم
            state = "دارای تاریخ انقضا" if label == "نزدیک به انقضا" and r["days_left"] > 60 else label
            rows.append({"state": state, "name": r["name"], "shelf": r["shelf"], "qty": r["qty"], "expiry": r["expiry_date"], "left": r["days_left"],
                         "batch": r["batch_no"], "brand": r["brand"], "value": r["qty"] * (r["unit_cost"] or 0)})
    cols = [col("state", "وضعیت"), col("name", "کالا"), col("shelf", "قفسه"), col("qty", "تعداد", "int", total=True), col("expiry", "تاریخ انقضا", "date"), col("left", "روز مانده", "int"),
            col("batch", "شماره بچ"), col("brand", "برند"), col("value", "ارزش (تومان)", "money", "cost", True)]
    return cols, rows


def prep_time(store, s, e, **_):
    orders = Order.objects.filter(store=store, created_at__date__gte=s, created_at__date__lte=e).exclude(status__in=(Order.Status.CANCELED, Order.Status.AWAITING_PAYMENT))
    evs = {}
    for ev in OrderEvent.objects.filter(order__in=orders, status__in=("confirmed", "preparing", "ready")).order_by("created_at").select_related("actor"):
        evs.setdefault(ev.order_id, {}).setdefault(ev.status, ev)
    rows = []
    for o in orders.order_by("-created_at")[:MAX_ROWS]:
        d = evs.get(o.pk, {})
        c, r = d.get("confirmed"), d.get("ready")
        if not r:
            continue
        rows.append({"code": o.code, "confirmed": c.created_at if c else None, "ready": r.created_at, "by": _name(r.actor),
                     "min": round(((r.created_at - c.created_at).total_seconds()) / 60) if c else None})
    cols = [col("code", "کد سفارش"), col("confirmed", "تایید واحد فروش", "datetime"), col("ready", "آماده شد", "datetime"), col("min", "مدت آماده‌سازی (دقیقه)", "int"), col("by", "انجام‌دهنده")]
    return cols, rows


S, W, P, A = "sales", "warehouse", "purchasing", "accounting"
REPORTS = [
    Report("sales_daily", "فروش", "فروش روزانه", "تعداد سفارش و فروش کالا به تفکیک روز (سفارش‌های تحویل‌شده)", {S, A}, sales_daily),
    Report("sales_by_product", "فروش", "فروش به تفکیک کالا", "تعداد و مبلغ فروش هر کالا", {S, A}, sales_by_product),
    Report("sales_by_customer", "فروش", "فروش به تفکیک مشتری", "مشتریان بر اساس جمع خرید", {S, A}, sales_by_customer),
    Report("orders_list", "فروش", "فهرست سفارش‌ها", "همه‌ی سفارش‌های ثبت‌شده با وضعیت، پرداخت، زمان تحویل و پیک", {S, A}, orders_list),
    Report("orders_by_status", "فروش", "سفارش‌ها به تفکیک وضعیت", "چند سفارش در چه مرحله‌ای است", {S, A}, orders_by_status),
    Report("cancellations", "فروش", "سفارش‌های لغوشده", "لغوها با دلیل و لغوکننده", {S, A}, cancellations),
    Report("coupons", "فروش", "کدهای تخفیف", "تعداد استفاده و مبلغ تخفیف هر کد", {S, A}, coupons),
    Report("delivery_plan", "ارسال", "برنامه‌ی ارسال و پرشدگی بازه‌ها", "تعداد سفارش هر بازه نسبت به ظرفیت", {S, W}, delivery_plan),
    Report("couriers", "ارسال", "عملکرد پیک‌ها", "تحویل‌ها، موفقیت، مدت تحویل و حساب نقد و کارمزد", {S, W, A}, couriers),
    Report("purchase_invoices", "خرید", "فاکتورهای خرید", "فاکتورها با مبلغ، پرداخت و مانده", {P, A}, purchase_invoices),
    Report("purchase_by_supplier", "خرید", "خرید به تفکیک تامین‌کننده", "جمع خرید هر تامین‌کننده و مانده‌ی بدهی", {P, A}, purchase_by_supplier),
    Report("purchase_by_product", "خرید", "خرید به تفکیک کالا", "تعداد، هزینه و میانگین قیمت خرید هر کالا", {P, A}, purchase_by_product),
    Report("cost_changes", "خرید", "تغییر قیمت خرید", "کالاهایی که قیمت خریدشان در بازه تغییر کرده", {P, A}, cost_changes),
    Report("supplier_balances", "خرید", "بدهی تامین‌کنندگان", "مانده‌ی حساب هر تامین‌کننده تا امروز", {P, A}, supplier_balances, ranged=False),
    Report("reorder", "خرید", "پیشنهاد خرید", "کالاهای ناموجود یا رو به اتمام با تعداد پیشنهادی", {P}, reorder, ranged=False),
    Report("stock_status", "انبار", "موجودی کالاها", "موجودی، حد سفارش و وضعیت همه‌ی کالاها", {W, P, S, A}, stock_status, ranged=False),
    Report("low_stock", "انبار", "کمبود و ناموجودی", "کالاهای ناموجود یا زیر حد سفارش", {W, P, S, A}, low_stock, ranged=False),
    Report("movements", "انبار", "دفتر حرکت انبار", "هر ورود و خروج و تعدیل با موجودی پس از آن", {W, P, A}, movements),
    Report("waste", "انبار", "ضایعات و تعدیل‌ها", "ضایعات، برگشت به تامین‌کننده و تعدیل موجودی", {W, P, A}, waste),
    Report("dead_stock", "انبار", "کالای راکد", "کالاهای دارای موجودی که ۶۰ روز فروش نداشته‌اند", {W, P, A}, dead_stock, ranged=False),
    Report("expiry", "انبار", "تاریخ انقضا", "کالاهای منقضی‌شده و نزدیک به انقضا (پنجرهٔ روزها را خودتان انتخاب می‌کنید)", {W, P, A}, expiry, ranged=False),
    Report("prep_time", "انبار", "مدت آماده‌سازی سفارش‌ها", "فاصله‌ی تایید واحد فروش تا آماده‌شدن بسته", {W, S}, prep_time),
]
BY_KEY = {r.key: r for r in REPORTS}


def access(user, store):
    """(unit, اجازه‌ی گزارش‌ها) — فقط مدیر و سرپرست واحدها."""
    unit = staff.unit_of(user, store)
    ok = unit == staff.MANAGER or (unit in (S, W, P, A) and staff.is_head(user))
    return unit, ok


def visible(user, store):
    unit, ok = access(user, store)
    if not ok:
        return []
    return [r for r in REPORTS if unit == staff.MANAGER or unit in r.units]


def _allowed_col(c, user, store, unit):
    if c["sens"] == "cost" and not staff.can_see_cost(user):
        return False
    if c["sens"] == "money" and unit == W:
        return False
    return True


def run(report: Report, user, store, start: date, end: date, days: int = 60) -> dict:
    unit = staff.unit_of(user, store)
    cols, rows = report.fn(store, s=start, e=end, days=days) if report.ranged else report.fn(store, days=days)
    cols = [c for c in cols if _allowed_col(c, user, store, unit)]
    keys = [c["key"] for c in cols]
    clean = [{k: r.get(k) for k in keys} for r in rows]
    totals = {c["key"]: sum((r[c["key"]] or 0) for r in clean if isinstance(r[c["key"]], (int, float))) for c in cols if c["total"]}
    return {"key": report.key, "title": report.title, "desc": report.desc, "ranged": report.ranged, "from": start.isoformat(), "to": end.isoformat(),
            "columns": cols, "rows": clean, "totals": totals}
