"""گزارش‌ساز: گزارش دلخواه با انتخاب منبع داده، ستون‌ها، شرط‌ها، گروه‌بندی و جمع، مرتب‌سازی و مقایسهٔ دو بازه.

فقط فیلدهای فهرست‌شدهٔ هر منبع قابل انتخاب‌اند؛ هیچ کوئری آزاد اجرا نمی‌شود. حساسیت فیلدها مثل مرکز گزارش‌هاست
(sens="cost": فقط مدیر، خرید و حسابداری؛ sens="money": برای واحد انبار پنهان). مبلغ‌ها در دیتابیس ریالی‌اند و در خروجی API
مثل بقیهٔ گزارش‌ها ریال می‌آیند (نمایش و CSV به تومان تبدیل می‌شود)؛ ولی مقدار شرط‌ها را کاربر به **تومان** می‌نویسد.
"""
import json
from collections import defaultdict
from datetime import date, datetime, timedelta

from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

import re

from . import erp_reports, staff
from .erp import Expense, PurchaseInvoice, PurchaseItem, StockMovement, SupplierPayment
from .orders import Order, OrderItem

MAX_SRC_ROWS = 50000
MAX_OUT_ROWS = 20000
PREVIEW_ROWS = 500


def F(key, label, type="text", sens=None):
    return {"key": key, "label": label, "type": type, "sens": sens}


_ST = {"ok": "موجود", "low": "کمبود", "out": "ناموجود", "unlimited": "نامحدود"}


def _d(dt):
    if dt is None:
        return None
    if isinstance(dt, datetime):
        dt = timezone.localtime(dt).date() if timezone.is_aware(dt) else dt.date()
    return dt.isoformat()


# ───────────────────────────── منبع‌ها (هر کدام ردیف‌های تخت می‌دهد) ─────────────────────────────

def _sales_items(store, s, e):
    qs = (OrderItem.objects.filter(order__in=erp_reports._delivered(store, s, e))
          .select_related("order__courier__user", "product__category", "product__stock_group").order_by("order__delivered_at", "id"))
    if qs.count() > MAX_SRC_ROWS:
        raise ValidationError({"detail": "بازه خیلی بزرگ است؛ بازهٔ کوتاه‌تری انتخاب کنید."})
    for it in qs:
        p, o = it.product, it.order
        line, cost = it.price * it.quantity, it.cost_price * it.quantity
        yield {"date": _d(o.delivered_at), "order": o.code, "customer": o.customer_name, "product": it.name,
               "payment": o.get_payment_method_display(), "list_price": it.list_price or None,
               "discount_pct": round((it.list_price - it.price) / it.list_price * 100, 1) if it.list_price and it.list_price > it.price else 0,
               "courier": (o.courier.user.full_name or o.courier.user.mobile) if o.courier_id else "",
               "category": p.category.name if p and p.category else "", "stock_group": p.stock_group.name if p and p.stock_group else "",
               "brand": p.brand if p else "", "unit": it.unit_display, "qty": it.quantity, "unit_price": it.price, "line_total": line,
               "delivery": o.get_delivery_display(), "bundle": it.bundle_name, "cost": cost, "profit": line - cost,
               "margin": round((line - cost) / line * 100, 1) if line else None}


def _orders(store, s, e):
    from django.db.models import Count

    qs = (Order.objects.filter(store=store, created_at__date__gte=s, created_at__date__lte=e).select_related("courier__user")
          .annotate(n_items=Count("items")).order_by("created_at", "id"))
    if qs.count() > MAX_SRC_ROWS:
        raise ValidationError({"detail": "بازه خیلی بزرگ است؛ بازهٔ کوتاه‌تری انتخاب کنید."})
    for o in qs:
        yield {"date": _d(o.created_at), "code": o.code, "customer": o.customer_name, "status": o.get_status_display(),
               "payment": o.get_payment_method_display(), "paid": o.get_payment_status_display(), "delivery": o.get_delivery_display(),
               "courier": (o.courier.user.full_name or o.courier.user.mobile) if o.courier_id else "", "coupon": o.coupon_code,
               "delivered": _d(o.delivered_at), "total": o.total, "discount": o.discount, "coupon_discount": o.coupon_discount,
               "delivery_fee": o.delivery_fee, "courier_fee": o.courier_fee, "items": o.n_items}


def _purchase_invoices(store, s, e):
    from django.db.models import Sum

    qs = (PurchaseInvoice.objects.filter(store=store, date__gte=s, date__lte=e).select_related("supplier")
          .annotate(paid_sum=Sum("payments__amount")).order_by("date", "id"))
    for i in qs:
        paid = i.paid_sum or 0
        yield {"date": _d(i.date), "number": i.number, "supplier": i.supplier.name, "status": "باطل‌شده" if i.voided_at else "فعال",
               "discount": i.discount, "tax": i.tax, "shipping": i.shipping, "total": i.total, "paid": paid, "left": i.total - paid if not i.voided_at else 0}


def _supplier_payments(store, s, e):
    for p in SupplierPayment.objects.filter(store=store, date__gte=s, date__lte=e).select_related("supplier", "invoice").order_by("date", "id"):
        yield {"date": _d(p.date), "supplier": p.supplier.name, "invoice": p.invoice.number if p.invoice else "", "method": p.method, "amount": p.amount, "note": p.note}


def _expenses(store, s, e):
    for x in Expense.objects.filter(store=store, date__gte=s, date__lte=e).select_related("created_by").order_by("date", "id"):
        yield {"date": _d(x.date), "category": x.get_category_display(), "amount": x.amount, "note": x.note,
               "by": (x.created_by.full_name or x.created_by.mobile) if x.created_by else ""}


def _customers(store, s, e):
    from . import erp_crm

    for r in erp_crm.customer_rows(store):
        yield {"customer": r["name"], "phone": r["phone"], "segment": erp_crm.SEGMENTS.get(r["segment"], r["segment"]), "orders": r["orders"],
               "delivered": r["delivered"], "canceled": r["canceled"], "spent": r["spent"], "avg_order": r["avg_order"],
               "first_order": r["first_order"][:10], "last_order": r["last_order"][:10], "days_since_last": r["days_since_last"]}


def _stock(store, s, e):
    from .models import ShopProduct

    cats = dict(ShopProduct.objects.filter(store=store).values_list("pk", "category__name"))
    for r in erp_reports.inventory_rows(store):
        yield {"product": r["name"], "category": cats.get(r["id"]) or "", "stock_group": r.get("group_name") or "", "brand": r["brand"],
               "sku": r["sku"], "shelf": r["shelf"], "unit": r["unit_display"], "stock": r["stock"], "min_stock": r["min_stock"],
               "status": _ST.get(r["status"], r["status"]), "sold_30d": r["sold_30d"], "published": "بله" if r["is_active"] else "فقط انبار",
               "price": r["price"], "consumer_price": r["consumer_price"], "sale_value": r["sale_value"],
               "cost_price": r["cost_price"], "value": r["value"], "margin": r["margin"]}


def _purchase_items(store, s, e):
    qs = (PurchaseItem.objects.filter(invoice__store=store, invoice__voided_at__isnull=True, invoice__date__gte=s, invoice__date__lte=e)
          .select_related("invoice__supplier", "product__category", "product__stock_group").order_by("invoice__date", "id"))
    if qs.count() > MAX_SRC_ROWS:
        raise ValidationError({"detail": "بازه خیلی بزرگ است؛ بازهٔ کوتاه‌تری انتخاب کنید."})
    for it in qs:
        p = it.product
        yield {"date": _d(it.invoice.date), "invoice": it.invoice.number, "supplier": it.invoice.supplier.name, "product": p.name,
               "category": p.category.name if p.category else "", "stock_group": p.stock_group.name if p.stock_group else "",
               "brand": it.brand, "company": it.company, "qty": it.qty, "unit_cost": it.unit_cost, "line_total": it.qty * it.unit_cost,
               "batch": it.batch_no, "expiry": _d(it.expiry_date), "production": _d(it.production_date), "pack": it.pack_label}


def _movements(store, s, e):
    qs = (StockMovement.objects.filter(store=store, created_at__date__gte=s, created_at__date__lte=e)
          .select_related("product__category", "product__stock_group", "by").order_by("created_at", "id"))
    if qs.count() > MAX_SRC_ROWS:
        raise ValidationError({"detail": "بازه خیلی بزرگ است؛ بازهٔ کوتاه‌تری انتخاب کنید."})
    for m in qs:
        p = m.product
        yield {"date": _d(m.created_at), "product": p.name, "category": p.category.name if p.category else "",
               "stock_group": p.stock_group.name if p.stock_group else "", "kind": m.get_kind_display(), "qty": m.qty,
               "unit_cost": m.unit_cost, "value": abs(m.qty) * m.unit_cost, "balance": m.balance_after, "ref": m.ref, "note": m.note,
               "by": (m.by.full_name or m.by.mobile) if m.by else ""}


S, W, P, A = "sales", "warehouse", "purchasing", "accounting"

SOURCES = {
    "sales_items": {"title": "اقلام فروش", "desc": "هر قلم از سفارش‌های تحویل‌شده؛ بازهٔ تاریخ بر پایهٔ زمان تحویل", "units": {S, A}, "ranged": True, "loader": _sales_items,
        "fields": [F("date", "تاریخ تحویل", "date"), F("order", "کد سفارش"), F("customer", "مشتری"), F("product", "کالا"), F("category", "دستهٔ کالا"),
                   F("stock_group", "گروه انبار"), F("brand", "برند"), F("unit", "واحد"), F("qty", "تعداد", "int"),
                   F("unit_price", "قیمت فروش واحد (تومان)", "money", "money"), F("line_total", "مبلغ فروش (تومان)", "money", "money"),
                   F("delivery", "نحوهٔ تحویل"), F("payment", "روش پرداخت"), F("courier", "پیک"), F("bundle", "بستهٔ پیشنهادی"),
                   F("list_price", "قیمت مصرف‌کنندهٔ واحد (تومان)", "money", "money"), F("discount_pct", "درصد تخفیف قلم ٪", "pct", "money"),
                   F("cost", "بهای تمام‌شده (تومان)", "money", "cost"), F("profit", "سود (تومان)", "money", "cost"), F("margin", "حاشیهٔ سود ٪", "pct", "cost")]},
    "orders": {"title": "سفارش‌ها", "desc": "همهٔ سفارش‌ها با هر وضعیت (لغوشده و در انتظار هم)؛ بازهٔ تاریخ بر پایهٔ زمان ثبت", "units": {S, W, A}, "ranged": True, "loader": _orders,
        "fields": [F("date", "تاریخ ثبت", "date"), F("code", "کد سفارش"), F("customer", "مشتری"), F("status", "وضعیت"), F("payment", "روش پرداخت"), F("paid", "وضعیت پرداخت"),
                   F("delivery", "نحوهٔ تحویل"), F("courier", "پیک"), F("coupon", "کد تخفیف"), F("delivered", "تاریخ تحویل", "date"), F("items", "تعداد اقلام", "int"),
                   F("total", "مبلغ کل (تومان)", "money", "money"), F("discount", "تخفیف بسته‌ها (تومان)", "money", "money"), F("coupon_discount", "تخفیف کد (تومان)", "money", "money"),
                   F("delivery_fee", "هزینهٔ ارسال (تومان)", "money", "money"), F("courier_fee", "کارمزد پیک (تومان)", "money", "money")]},
    "customers": {"title": "مشتریان", "desc": "هر مشتری با تعداد و مبلغ سفارش‌ها و دسته‌بندی (بازهٔ تاریخ ندارد)", "units": {S}, "ranged": False, "loader": _customers,
        "fields": [F("customer", "نام"), F("phone", "موبایل"), F("segment", "دسته"), F("orders", "تعداد سفارش", "int"), F("delivered", "تحویل‌شده", "int"), F("canceled", "لغوشده", "int"),
                   F("spent", "جمع خرید (تومان)", "money", "money"), F("avg_order", "میانگین سفارش (تومان)", "money", "money"),
                   F("first_order", "اولین سفارش", "date"), F("last_order", "آخرین سفارش", "date"), F("days_since_last", "روز از آخرین سفارش", "int")]},
    "purchase_invoices": {"title": "فاکتورهای خرید", "desc": "هر فاکتور با جمع، پرداخت‌شده و مانده", "units": {P, A}, "ranged": True, "loader": _purchase_invoices,
        "fields": [F("date", "تاریخ", "date"), F("number", "شمارهٔ فاکتور"), F("supplier", "تامین‌کننده"), F("status", "وضعیت"),
                   F("discount", "تخفیف (تومان)", "money", "cost"), F("tax", "مالیات (تومان)", "money", "cost"), F("shipping", "حمل (تومان)", "money", "cost"),
                   F("total", "جمع کل (تومان)", "money", "cost"), F("paid", "پرداخت‌شده (تومان)", "money", "cost"), F("left", "مانده (تومان)", "money", "cost")]},
    "supplier_payments": {"title": "پرداخت به تامین‌کنندگان", "desc": "هر پرداخت ثبت‌شده به تامین‌کننده", "units": {P, A}, "ranged": True, "loader": _supplier_payments,
        "fields": [F("date", "تاریخ", "date"), F("supplier", "تامین‌کننده"), F("invoice", "شمارهٔ فاکتور"), F("method", "روش"), F("amount", "مبلغ (تومان)", "money", "cost"), F("note", "توضیح")]},
    "expenses": {"title": "هزینه‌ها", "desc": "هزینه‌های ثبت‌شدهٔ فروشگاه", "units": {A}, "ranged": True, "loader": _expenses,
        "fields": [F("date", "تاریخ", "date"), F("category", "دسته"), F("amount", "مبلغ (تومان)", "money", "cost"), F("note", "شرح"), F("by", "ثبت‌کننده")]},
    "stock": {"title": "موجودی کالاها", "desc": "وضعیت فعلی انبار (بازهٔ تاریخ ندارد)", "units": {W, P, S, A}, "ranged": False, "loader": _stock,
        "fields": [F("product", "کالا"), F("category", "دستهٔ کالا"), F("stock_group", "گروه انبار"), F("brand", "برند"), F("sku", "کد کالا"), F("shelf", "قفسه"),
                   F("unit", "واحد"), F("stock", "موجودی", "int"), F("min_stock", "حد سفارش", "int"), F("status", "وضعیت"), F("sold_30d", "فروش ۳۰ روز", "int"),
                   F("published", "نمایش در سایت"), F("price", "قیمت فروش (تومان)", "money", "money"), F("consumer_price", "قیمت مصرف‌کننده (تومان)", "money", "money"),
                   F("sale_value", "ارزش به قیمت فروش (تومان)", "money", "money"), F("cost_price", "قیمت تمام‌شده (تومان)", "money", "cost"),
                   F("value", "ارزش موجودی (تومان)", "money", "cost"), F("margin", "حاشیهٔ سود ٪", "pct", "cost")]},
    "purchase_items": {"title": "اقلام خرید", "desc": "هر قلم از فاکتورهای خرید (باطل‌شده‌ها نیست)", "units": {P, A}, "ranged": True, "loader": _purchase_items,
        "fields": [F("date", "تاریخ فاکتور", "date"), F("invoice", "شمارهٔ فاکتور"), F("supplier", "تامین‌کننده"), F("product", "کالا"), F("category", "دستهٔ کالا"),
                   F("stock_group", "گروه انبار"), F("brand", "برند"), F("company", "شرکت"), F("qty", "تعداد", "int"),
                   F("unit_cost", "قیمت خرید واحد (تومان)", "money", "cost"), F("line_total", "جمع ردیف (تومان)", "money", "cost"),
                   F("batch", "شمارهٔ بچ"), F("production", "تاریخ تولید", "date"), F("expiry", "تاریخ انقضا", "date"), F("pack", "گروه‌بندی بسته")]},
    "movements": {"title": "حرکت انبار", "desc": "هر ورود، خروج و تعدیل موجودی", "units": {W, P, A}, "ranged": True, "loader": _movements,
        "fields": [F("date", "تاریخ", "date"), F("product", "کالا"), F("category", "دستهٔ کالا"), F("stock_group", "گروه انبار"), F("kind", "نوع حرکت"),
                   F("qty", "تعداد (منفی = کسر)", "int"), F("unit_cost", "قیمت تمام‌شده واحد (تومان)", "money", "cost"), F("value", "ارزش (تومان)", "money", "cost"),
                   F("balance", "موجودی پس از حرکت", "int"), F("ref", "مرجع"), F("note", "توضیح"), F("by", "ثبت‌کننده")]},
}

OPS = {
    "text": [("eq", "برابر باشد با"), ("ne", "برابر نباشد با"), ("contains", "شامل باشد"), ("not_contains", "شامل نباشد"),
             ("in", "یکی از این‌ها باشد (با ویرگول جدا کنید)"), ("empty", "خالی باشد"), ("not_empty", "خالی نباشد")],
    "num": [("eq", "برابر باشد با"), ("ne", "برابر نباشد با"), ("gt", "بیشتر از"), ("gte", "بیشتر یا مساوی"), ("lt", "کمتر از"), ("lte", "کمتر یا مساوی"), ("between", "بین"),
            ("empty", "خالی باشد"), ("not_empty", "خالی نباشد")],
    "date": [("eq", "برابر باشد با"), ("gte", "از تاریخ"), ("lte", "تا تاریخ"), ("between", "بین"), ("empty", "خالی باشد"), ("not_empty", "خالی نباشد")],
}
NO_VALUE = ("empty", "not_empty")
AGGS = {"sum": "جمع", "count": "تعداد ردیف", "distinct": "تعداد یکتا", "avg": "میانگین", "min": "کمترین", "max": "بیشترین"}
NUMERIC = ("int", "money", "pct")


def _optype(t):
    return "num" if t in NUMERIC else t


# ───────────────────────────── تاریخ شمسی برای گروه‌بندی ماهانه ─────────────────────────────

def to_jalali(g: date) -> tuple[int, int, int]:
    gy, gm, gd = g.year, g.month, g.day
    gdm = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334]
    gy2 = gy + 1 if gm > 2 else gy
    days = 355666 + (365 * gy) + ((gy2 + 3) // 4) - ((gy2 + 99) // 100) + ((gy2 + 399) // 400) + gd + gdm[gm - 1]
    jy = -1595 + 33 * (days // 12053)
    days %= 12053
    jy += 4 * (days // 1461)
    days %= 1461
    if days > 365:
        jy += (days - 1) // 365
        days = (days - 1) % 365
    jm = 1 + days // 31 if days < 186 else 7 + (days - 186) // 30
    jd = 1 + days % 31 if days < 186 else 1 + (days - 186) % 30
    return jy, jm, jd


def _bucket(v, by):
    if v in (None, ""):
        return ""
    if by == "month":
        y, m, _ = to_jalali(date.fromisoformat(v))
        return f"{y}/{m:02d}"
    if by == "year":
        return str(to_jalali(date.fromisoformat(v))[0])
    return v


# ───────────────────────────── اعتبارسنجی و اجرا ─────────────────────────────

def available(user, store):
    """منبع‌ها و فیلدهای مجاز این کاربر."""
    from . import report_center

    # گزارش‌ساز: مدیر، همهٔ اعضای فروش، خرید و انبار (نه فقط سرپرست)، و سرپرست مالی؛ هر کس فقط منبع و ستون‌های واحد خودش را می‌بیند
    unit = staff.unit_of(user, store)
    if not (unit == staff.MANAGER or unit in (S, W, P) or (unit == A and staff.is_head(user))):
        return []
    out = []
    for key, s in SOURCES.items():
        if unit != staff.MANAGER and unit not in s["units"]:
            continue
        fields = [f for f in s["fields"] if report_center._allowed_col(f, user, store, unit)]
        out.append({"key": key, "title": s["title"], "desc": s["desc"], "ranged": s["ranged"], "fields": fields})
    return out


def _parse_spec(raw) -> dict:
    try:
        spec = json.loads(raw) if isinstance(raw, str) else raw
    except ValueError:
        raise ValidationError({"detail": "تنظیمات گزارش نامعتبر است."})
    if not isinstance(spec, dict):
        raise ValidationError({"detail": "تنظیمات گزارش نامعتبر است."})
    return spec


def _num(x):
    try:
        return float(str(x).replace(",", "").replace("٬", "").strip())
    except ValueError:
        raise ValidationError({"detail": f"«{x}» عدد نیست."})


def _compile_filters(spec, fields):
    out = []
    for f in (spec.get("filters") or [])[:12]:
        fld = fields.get(f.get("field"))
        if not fld:
            raise ValidationError({"detail": "فیلد شرط مجاز نیست."})
        t = _optype(fld["type"])
        op = f.get("op")
        if op not in dict(OPS[t]):
            raise ValidationError({"detail": f"شرط «{dict(OPS[t]).get(op, op)}» برای «{fld['label']}» مجاز نیست."})
        if op in NO_VALUE:
            out.append((fld["key"], t, op, []))
            continue
        vals = [f.get("value")] + ([f.get("value2")] if op == "between" else [])
        if any(v in (None, "") for v in vals):
            raise ValidationError({"detail": f"برای شرط «{fld['label']}» مقدار را وارد کنید."})
        if t == "num":
            vals = [_num(v) * (10 if fld["type"] == "money" else 1) for v in vals]       # مبلغ شرط به تومان است
        elif t == "date":
            try:
                vals = [date.fromisoformat(str(v)[:10]).isoformat() for v in vals]
            except ValueError:
                raise ValidationError({"detail": "تاریخ شرط نامعتبر است."})
        elif op == "in":
            vals = [x.strip().lower() for x in re.split(r"[,،]", str(vals[0])) if x.strip()]
            if not vals:
                raise ValidationError({"detail": f"برای شرط «{fld['label']}» دست‌کم یک مقدار بنویسید."})
        else:
            vals = [str(v).strip().lower() for v in vals]
        out.append((fld["key"], t, op, vals))
    return out


def _test(row, flt):
    key, t, op, vals = flt
    v = row.get(key)
    if op == "empty":
        return v in (None, "")
    if op == "not_empty":
        return v not in (None, "")
    if t == "text":
        s = str(v if v is not None else "").lower()
        if op == "in":
            return s in vals
        return {"eq": s == vals[0], "ne": s != vals[0], "contains": vals[0] in s, "not_contains": vals[0] not in s}[op]
    if v in (None, ""):
        return op == "ne"
    if t == "num":
        v = float(v)
    else:
        v = str(v)
    a = vals[0]
    return {"eq": v == a, "ne": v != a, "gt": v > a, "gte": v >= a, "lt": v < a, "lte": v <= a,
            "between": op == "between" and min(vals) <= v <= max(vals)}[op]


def _filtered(rows, flts, match):
    if not flts:
        return list(rows)
    comb = all if match != "any" else any
    return [r for r in rows if comb(_test(r, f) for f in flts)]


def _agg(fn, vals):
    nums = [v for v in vals if v is not None and v != ""]
    if fn == "count":
        return len(vals)
    if fn == "distinct":
        return len(set(nums))
    if not nums:
        return None
    if fn == "sum":
        return sum(nums)
    if fn == "avg":
        return round(sum(nums) / len(nums), 1)
    if fn == "min":
        return min(nums)
    return max(nums)


def _grouped(rows, groups, aggs):
    """[{کلید‌های گروه…, agg_key: مقدار}]؛ groups = [(field, by)]، aggs = [(field|None, fn, key)]."""
    buckets: dict[tuple, list] = defaultdict(list)
    for r in rows:
        buckets[tuple(_bucket(r.get(g), by) for g, by in groups)].append(r)
    if not groups and not buckets:
        buckets[()] = []
    out = []
    for k, rs in buckets.items():
        row = {f"g{i}": v for i, v in enumerate(k)}
        for fld, fn, key in aggs:
            row[key] = _agg(fn, [r.get(fld) for r in rs] if fld else rs)
        out.append(row)
    return out


def _previous(mode, s, e):
    span = (e - s).days + 1
    if mode == "year":
        return s - timedelta(days=365), e - timedelta(days=365)
    return s - timedelta(days=span), s - timedelta(days=1)


def run(spec_raw, user, store) -> dict:
    spec = _parse_spec(spec_raw)
    avail = {a["key"]: a for a in available(user, store)}
    src_key = spec.get("source")
    if src_key not in avail:
        raise PermissionDenied("این منبع داده برای شما در دسترس نیست.")
    src, meta = SOURCES[src_key], avail[src_key]
    fields = {f["key"]: f for f in meta["fields"]}

    try:
        s = date.fromisoformat(str(spec.get("from") or "")[:10])
        e = date.fromisoformat(str(spec.get("to") or "")[:10])
    except ValueError:
        s = e = timezone.localdate()
    if src["ranged"] and (e < s or (e - s).days > 800):
        raise ValidationError({"detail": "بازهٔ تاریخ نامعتبر است (حداکثر ۸۰۰ روز)."})

    flts = _compile_filters(spec, fields)
    match = spec.get("match") or "all"

    groups = []
    for g in (spec.get("group_by") or [])[:2]:
        key, by = (g.get("field"), g.get("by")) if isinstance(g, dict) else (g, None)
        if key not in fields:
            raise ValidationError({"detail": "فیلد گروه‌بندی مجاز نیست."})
        groups.append((key, by if fields[key]["type"] == "date" and by in ("month", "year") else None))

    aggs = []
    for a in (spec.get("aggregates") or [])[:8]:
        fn, key = a.get("fn"), a.get("field")
        if fn not in AGGS:
            raise ValidationError({"detail": "تابع جمع نامعتبر است."})
        if fn == "count":
            aggs.append((None, "count", "count"))
            continue
        fld = fields.get(key)
        if not fld:
            raise ValidationError({"detail": "فیلد جمع مجاز نیست."})
        if fn in ("min", "max") and fld["type"] == "text":
            raise ValidationError({"detail": f"«{AGGS[fn]}» برای ستون متنی ممکن نیست."})
        if fn in ("sum", "avg") and fld["type"] not in NUMERIC:
            raise ValidationError({"detail": f"«{AGGS[fn]}» فقط برای ستون عددی ممکن است."})
        aggs.append((key, fn, f"{fn}_{key}"))
    if groups and not aggs:
        aggs = [(None, "count", "count")]

    cmp_mode = spec.get("compare") if spec.get("compare") in ("previous", "year") else None
    if cmp_mode and (not src["ranged"] or not aggs):
        raise ValidationError({"detail": "مقایسهٔ دو بازه فقط برای منبع‌های دارای تاریخ و همراه با گروه‌بندی یا جمع ممکن است."})

    rows = _filtered(src["loader"](store, s, e), flts, match)
    cols: list[dict] = []

    if groups or aggs:
        cur = _grouped(rows, groups, aggs)
        prev_map = {}
        if cmp_mode:
            ps, pe = _previous(cmp_mode, s, e)
            prev = _grouped(_filtered(src["loader"](store, ps, pe), flts, match), groups, aggs)
            prev_map = {tuple(r[f"g{i}"] for i in range(len(groups))): r for r in prev}
        for i, (gk, by) in enumerate(groups):
            f = fields[gk]
            label = f["label"] + (" (ماه)" if by == "month" else " (سال)" if by == "year" else "")
            cols.append({"key": f"g{i}", "label": label, "type": "text" if by else f["type"], "sens": f["sens"], "total": False})
        for fld, fn, key in aggs:
            if fn == "count":
                cols.append({"key": key, "label": "تعداد ردیف", "type": "int", "sens": None, "total": True})
                base_t, sens, total = "int", None, True
            else:
                f = fields[fld]
                t = "int" if fn == "distinct" else f["type"]
                cols.append({"key": key, "label": f"{AGGS[fn]} {f['label']}", "type": t, "sens": f["sens"], "total": fn == "sum"})
                base_t, sens, total = t, f["sens"], fn == "sum"
            if cmp_mode and fn in ("sum", "count", "avg", "distinct"):
                lbl = cols[-1]["label"]
                cols.append({"key": f"prev_{key}", "label": f"{lbl} — بازهٔ قبل", "type": base_t, "sens": sens, "total": total})
                cols.append({"key": f"chg_{key}", "label": f"تغییر {lbl} ٪", "type": "pct", "sens": sens, "total": False})
        out_rows = []
        for r in cur:
            gk = tuple(r[f"g{i}"] for i in range(len(groups)))
            row = dict(r)
            if cmp_mode:
                pr = prev_map.get(gk, {})
                for fld, fn, key in aggs:
                    if fn in ("sum", "count", "avg", "distinct"):
                        pv = pr.get(key) or 0
                        cv = r.get(key) or 0
                        row[f"prev_{key}"] = pv
                        row[f"chg_{key}"] = round((cv - pv) / pv * 100, 1) if pv else None
            out_rows.append(row)
        rows = out_rows
        default_sort = (aggs[0][2], "desc") if aggs else None
    else:
        keys = [k for k in (spec.get("columns") or []) if k in fields] or [f["key"] for f in meta["fields"]][:8]
        for k in keys:
            f = fields[k]
            cols.append({"key": k, "label": f["label"], "type": f["type"], "sens": f["sens"], "total": f["type"] in ("money", "int") and k not in ("margin",) and False})
        rows = [{k: r.get(k) for k in keys} for r in rows]
        default_sort = None

    sk = (spec.get("sort") or {}).get("key") if isinstance(spec.get("sort"), dict) else None
    sd = ((spec.get("sort") or {}).get("dir") if isinstance(spec.get("sort"), dict) else None) or "desc"
    if sk in {c["key"] for c in cols}:
        default_sort = (sk, "asc" if sd == "asc" else "desc")
    if default_sort:
        k, d = default_sort
        rows.sort(key=lambda r: (r.get(k) is None, r.get(k) if isinstance(r.get(k), (int, float)) else str(r.get(k) or "")), reverse=(d == "desc"))
        if d == "desc":      # مقدارهای خالی همیشه آخر
            rows.sort(key=lambda r: r.get(k) is None)
    try:
        limit = int(spec.get("limit") or 0)
    except (TypeError, ValueError):
        limit = 0
    if limit > 0:
        rows = rows[:limit]
    rows = rows[:MAX_OUT_ROWS]
    totals = {c["key"]: sum((r.get(c["key"]) or 0) for r in rows if isinstance(r.get(c["key"]), (int, float))) for c in cols if c["total"]}
    return {"key": "builder", "title": spec.get("title") or f"گزارش دلخواه: {src['title']}", "desc": src["desc"], "ranged": src["ranged"],
            "from": s.isoformat(), "to": e.isoformat(), "columns": cols, "rows": rows, "totals": totals}
