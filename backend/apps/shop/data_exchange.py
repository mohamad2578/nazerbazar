"""خروجی کامل اطلاعات فروشگاه (یک فایل اکسل با چند برگه) و ورود دسته‌جمعی کالاها و تامین‌کنندگان از اکسل.

• خروجی فقط برای مدیر فروشگاه است (شامل قیمت خرید، مشتریان و کارکنان). همه‌ی مبلغ‌ها در این فایل «تومان» است.
• ورود فقط «کالاها» و «تامین‌کنندگان» را می‌پذیرد؛ سفارش‌ها، فاکتورها و دفتر انبار حساب‌اند و از اکسل وارد نمی‌شوند.
  ورود دو مرحله دارد: «بررسی» (بدون ذخیره، با فهرست خطاها) و «اعمال» (همه یا هیچ).
• برگه‌ی «کالاها» همان ستون‌های فایل ورود را دارد؛ پس می‌شود از خروجی گرفت، در اکسل ویرایش کرد و دوباره وارد کرد.
"""
import csv
import io
from datetime import date, datetime

from django.db import transaction
from django.utils import timezone
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from . import inventory
from .commerce import Courier
from .erp import (CourierSettlement, Coupon, DeliveryClosure, DeliveryWindow, Expense, PurchaseInvoice, PurchaseItem, StockMovement, StoreStaff,
                  Supplier, SupplierPayment)
from .erp_reports import supplier_balances
from .models import ShopProduct
from .orders import Order, OrderItem

MAX_IMPORT_ROWS = 5000
MAX_IMPORT_BYTES = 3 * 1024 * 1024
UNIT_BY_LABEL = {label: val for val, label in ShopProduct.Unit.choices}
UNIT_BY_LABEL.update({v: v for v, _ in ShopProduct.Unit.choices})


def _t(rial):
    """ریال → تومان برای نمایش در اکسل."""
    if rial is None or rial == "":
        return ""
    return round(rial / 10, 1) if rial % 10 else rial // 10


def _safe(v):
    """جلوگیری از اجرای فرمول اکسل از متن‌های کاربر."""
    if isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + v
    if isinstance(v, datetime):
        return timezone.localtime(v).replace(tzinfo=None) if timezone.is_aware(v) else v
    return v


# ───────────────────────────── ستون‌های برگه‌ی کالاها و تامین‌کنندگان (مشترک بین خروجی و ورود) ─────────────────────────────

PRODUCT_COLS = ["نام کالا", "برند", "کد کالا", "قفسه", "واحد", "قیمت فروش (تومان)", "قیمت مصرف‌کننده (تومان)", "قیمت خرید (تومان)",
                "موجودی اولیه", "حد سفارش", "دسته", "توضیحات"]
SUPPLIER_COLS = ["نام تامین‌کننده", "تلفن", "نشانی", "یادداشت"]


def _sheets(store) -> list[tuple[str, list[str], list[list], str]]:
    """(نام برگه، سرستون‌ها، ردیف‌ها، توضیح)"""
    out = []
    prods = ShopProduct.objects.filter(store=store, archived_at__isnull=True).select_related("category").order_by("name")
    out.append(("کالاها", PRODUCT_COLS + ["نمایش در سایت", "موجودی فعلی"],
                [[p.name, p.brand, p.sku, p.shelf, p.get_unit_display(), _t(p.price), _t(p.old_price), _t(p.cost_price),
                  "" if p.stock is None else p.stock, p.min_stock or "", p.category.name if p.category else "", p.description,
                  "بله" if p.is_active else "خیر", "نامحدود" if p.stock is None else p.stock] for p in prods],
                "فهرست کالاها؛ ستون‌های اول همان قالب فایل ورود است"))
    bal = supplier_balances(store)
    sups = Supplier.objects.filter(store=store).order_by("name")
    out.append(("تامین‌کنندگان", SUPPLIER_COLS + ["فعال", "جمع خرید (تومان)", "جمع پرداخت (تومان)", "مانده بدهی (تومان)"],
                [[s.name, s.phone, s.address, s.note, "بله" if s.is_active else "خیر", _t(bal.get(s.pk, {}).get("purchased", 0)),
                  _t(bal.get(s.pk, {}).get("paid", 0)), _t(bal.get(s.pk, {}).get("balance", 0))] for s in sups], "تامین‌کنندگان و مانده‌ی حساب"))
    inv = PurchaseInvoice.objects.filter(store=store).select_related("supplier").order_by("-date", "-id")
    out.append(("فاکتورهای خرید", ["تاریخ", "شماره", "تامین‌کننده", "تخفیف (تومان)", "مالیات (تومان)", "حمل (تومان)", "جمع کل (تومان)", "وضعیت", "یادداشت"],
                [[i.date, i.number, i.supplier.name, _t(i.discount), _t(i.tax), _t(i.shipping), _t(i.total), "باطل‌شده" if i.voided_at else "", i.note] for i in inv],
                "فاکتورهای خرید از تامین‌کنندگان"))
    items = PurchaseItem.objects.filter(invoice__store=store).select_related("invoice__supplier", "product").order_by("-invoice__date", "invoice_id", "id")
    out.append(("اقلام خرید", ["تاریخ", "شماره فاکتور", "تامین‌کننده", "کالا", "برند", "تعداد", "قیمت واحد (تومان)", "جمع ردیف (تومان)", "شماره بچ", "تاریخ تولید", "تاریخ انقضا"],
                [[i.invoice.date, i.invoice.number, i.invoice.supplier.name, i.product.name, i.brand, i.qty, _t(i.unit_cost), _t(i.line_total), i.batch_no,
                  i.production_date or "", i.expiry_date or ""] for i in items], "ریز اقلام هر فاکتور خرید"))
    pays = SupplierPayment.objects.filter(store=store).select_related("supplier", "invoice")
    out.append(("پرداخت به تامین‌کننده", ["تاریخ", "تامین‌کننده", "فاکتور", "مبلغ (تومان)", "روش", "یادداشت"],
                [[p.date, p.supplier.name, p.invoice.number if p.invoice else "", _t(p.amount), p.method, p.note] for p in pays], "پرداخت‌ها و تسویه‌ها"))
    mv = StockMovement.objects.filter(store=store).select_related("product", "by").order_by("-created_at")
    out.append(("حرکت انبار", ["زمان", "کالا", "نوع", "تعداد", "موجودی پس از حرکت", "قیمت تمام‌شده واحد (تومان)", "مرجع", "توضیح", "ثبت‌کننده"],
                [[m.created_at, m.product.name, m.get_kind_display(), m.qty, m.balance_after, _t(m.unit_cost), m.ref, m.note,
                  (m.by.full_name or m.by.mobile) if m.by else ""] for m in mv], "دفتر کامل ورود و خروج کالا"))
    orders = Order.objects.filter(store=store).select_related("courier__user").order_by("-created_at")
    out.append(("سفارش‌ها", ["کد", "ثبت", "مشتری", "تلفن", "نحوه تحویل", "نشانی", "وضعیت", "پرداخت", "وضعیت پرداخت", "تخفیف بسته‌ها (تومان)", "تخفیف کد (تومان)", "کد تخفیف",
                             "مالیات (تومان)", "هزینه ارسال (تومان)", "جمع کل (تومان)", "تاریخ تحویل برنامه‌ریزی‌شده", "ساعت شروع", "ساعت پایان", "پیک", "تحویل شد در", "شماره فاکتور"],
                [[o.code, o.created_at, o.customer_name, o.customer_phone, o.get_delivery_display(), o.address, o.get_status_display(), o.get_payment_method_display(),
                  o.get_payment_status_display(), _t(o.discount), _t(o.coupon_discount), o.coupon_code, _t(o.tax), _t(o.delivery_fee), _t(o.total),
                  o.delivery_date or "", o.delivery_start.strftime("%H:%M") if o.delivery_start else "", o.delivery_end.strftime("%H:%M") if o.delivery_end else "",
                  (o.courier.user.full_name or o.courier.user.mobile) if o.courier_id else "", o.delivered_at or "", o.invoice_no] for o in orders],
                "همه‌ی سفارش‌ها (بدون سفارش‌های پرداخت‌نشده‌ی رهاشده هم شامل می‌شود)"))
    oi = OrderItem.objects.filter(order__store=store).select_related("order").order_by("-order__created_at", "id")
    out.append(("اقلام سفارش", ["کد سفارش", "کالا", "بسته", "تعداد", "واحد", "قیمت واحد (تومان)", "جمع ردیف (تومان)", "قیمت تمام‌شده واحد (تومان)"],
                [[i.order.code, i.name, i.bundle_name, i.quantity, i.unit_display, _t(i.price), _t(i.price * i.quantity), _t(i.cost_price)] for i in oi], "اقلام هر سفارش"))
    cust = {}
    for o in Order.objects.filter(store=store).exclude(status__in=(Order.Status.CANCELED, Order.Status.AWAITING_PAYMENT)).order_by("created_at"):
        c = cust.setdefault(o.customer_id, {"name": o.customer_name, "phone": o.customer_phone, "n": 0, "total": 0, "first": o.created_at, "last": o.created_at})
        c["n"] += 1
        c["total"] += o.total
        c["last"] = o.created_at
        c["name"], c["phone"] = o.customer_name, o.customer_phone
    out.append(("مشتریان", ["نام", "تلفن", "تعداد سفارش", "جمع خرید (تومان)", "اولین سفارش", "آخرین سفارش"],
                [[c["name"], c["phone"], c["n"], _t(c["total"]), c["first"], c["last"]] for c in sorted(cust.values(), key=lambda c: -c["total"])],
                "مشتریانی که سفارش ثبت‌شده‌ی غیرلغوشده دارند"))
    cps = Coupon.objects.filter(store=store).order_by("-created_at")
    out.append(("کدهای تخفیف", ["کد", "عنوان", "نوع", "مقدار", "سقف تخفیف (تومان)", "حداقل خرید (تومان)", "شروع", "پایان", "سقف کل استفاده", "سقف هر مشتری", "فقط خرید اول", "فعال"],
                [[c.code, c.title, c.get_kind_display(), c.value if c.kind == "percent" else _t(c.value), _t(c.max_discount), _t(c.min_order), c.starts_on or "", c.ends_on or "",
                  c.usage_limit or "", c.per_user_limit, "بله" if c.first_order_only else "", "بله" if c.is_active else "خیر"] for c in cps], "کدهای تخفیف فروشگاه"))
    exps = Expense.objects.filter(store=store).order_by("-date", "-id")
    out.append(("هزینه‌ها", ["تاریخ", "دسته", "مبلغ (تومان)", "شرح"], [[e.date, e.get_category_display(), _t(e.amount), e.note] for e in exps], "هزینه‌های ثبت‌شده"))
    wd = ["دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه", "شنبه", "یکشنبه"]
    out.append(("بازه‌های ارسال", ["روز", "شروع", "پایان", "ظرفیت", "فعال"],
                [[wd[w.weekday], w.start.strftime("%H:%M"), w.end.strftime("%H:%M"), w.capacity, "بله" if w.is_active else "خیر"] for w in DeliveryWindow.objects.filter(store=store)],
                "بازه‌های هفتگی ارسال"))
    out.append(("تعطیلی‌های ارسال", ["تاریخ", "توضیح"], [[c.date, c.note] for c in DeliveryClosure.objects.filter(store=store)], "روزهای بدون ارسال"))
    cours = Courier.objects.filter(store=store).select_related("user")
    out.append(("پیک‌ها", ["نام", "موبایل", "کارمزد هر تحویل (تومان)", "فعال"],
                [[c.user.full_name, c.user.mobile, _t(c.fee_per_delivery), "بله" if c.is_active else "خیر"] for c in cours], "پیک‌های فروشگاه"))
    out.append(("تسویه پیک‌ها", ["تاریخ", "پیک", "نوع", "مبلغ (تومان)", "یادداشت"],
                [[s.created_at, (s.courier.user.full_name or s.courier.user.mobile), s.get_kind_display(), _t(s.amount), s.note]
                 for s in CourierSettlement.objects.filter(courier__store=store).select_related("courier__user").order_by("-created_at")], "تسویه نقد و کارمزد پیک‌ها"))
    st = StoreStaff.objects.filter(store=store).select_related("user")
    out.append(("کارکنان", ["نام", "موبایل", "واحد", "سرپرست", "فعال"],
                [[m.user.full_name, m.user.mobile, m.get_unit_display(), "بله" if m.is_head else "", "بله" if m.is_active else "خیر"] for m in st], "اعضای واحدها (بدون رمز)"))
    fin = inventory.get_settings(store)
    out.append(("تنظیمات", ["مورد", "مقدار"],
                [["مالیات (٪)", fin.vat_percent], ["هزینه ارسال (تومان)", _t(fin.delivery_fee)], ["ارسال رایگان بالای (تومان)", _t(fin.free_delivery_over)],
                 ["شروع ساعت فعالیت", fin.open_time.strftime("%H:%M") if fin.open_time else ""], ["پایان ساعت فعالیت", fin.close_time.strftime("%H:%M") if fin.close_time else ""],
                 ["شیوه زمان تحویل", fin.get_slot_mode_display() if hasattr(fin, "get_slot_mode_display") else fin.slot_mode],
                 ["پیشوند فاکتور", fin.invoice_prefix], ["کد اقتصادی", fin.economic_code], ["شناسه ملی", fin.national_id], ["کد پستی", fin.postal_code]],
                "تنظیمات مالی و ارسال (کلیدهای درگاه پرداخت در فایل نیست)"))
    return out


def _style(ws, headers, widths=None):
    ws.sheet_view.rightToLeft = True
    head_fill = PatternFill("solid", fgColor="0F766E")
    for i, h in enumerate(headers, 1):
        c = ws.cell(row=1, column=i)
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = head_fill
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        ws.column_dimensions[get_column_letter(i)].width = (widths[i - 1] if widths else min(max(len(h) + 4, 12), 32))
    ws.freeze_panes = "A2"
    ws.row_dimensions[1].height = 30


def build_export(store) -> bytes:
    wb = Workbook()
    guide = wb.active
    guide.title = "راهنما"
    guide.sheet_view.rightToLeft = True
    sheets = _sheets(store)
    guide.append(["خروجی کامل اطلاعات فروشگاه"])
    guide.append([f"فروشگاه: {store.name}"])
    guide.append([f"زمان خروجی: {timezone.localtime():%Y-%m-%d %H:%M}"])
    guide.append(["همه‌ی مبلغ‌ها در این فایل به «تومان» است."])
    guide.append(["این فایل شامل قیمت خرید، مشتریان و کارکنان است؛ در نگهداری آن دقت کنید."])
    guide.append(["برگه‌ی «کالاها» و «تامین‌کنندگان» را می‌شود ویرایش و از بخش «ورود و خروج اطلاعات» دوباره وارد کرد."])
    guide.append([])
    guide.append(["برگه", "تعداد ردیف", "توضیح"])
    for name, _h, rows, desc in sheets:
        guide.append([name, len(rows), desc])
    guide["A1"].font = Font(bold=True, size=14)
    for c in guide[8]:
        c.font = Font(bold=True)
    guide.column_dimensions["A"].width = 28
    guide.column_dimensions["B"].width = 14
    guide.column_dimensions["C"].width = 70
    for name, headers, rows, _d in sheets:
        ws = wb.create_sheet(name[:31])
        ws.append(headers)
        for r in rows:
            ws.append([_safe(v) for v in r])
        _style(ws, headers)
    bio = io.BytesIO()
    wb.save(bio)
    return bio.getvalue()


def build_template(kind: str) -> bytes:
    wb = Workbook()
    ws = wb.active
    if kind == "products":
        ws.title = "کالاها"
        ws.append(PRODUCT_COLS)
        ws.append(["برنج ایرانی ۱۰ کیلویی", "ذوالفقار", "R-10", "A1", "عدد", 1900000, 2200000, 1500000, 50, 10, "برنج", "نمونه — این ردیف را پاک کنید"])
        _style(ws, PRODUCT_COLS, [30, 16, 12, 10, 12, 18, 20, 18, 14, 12, 16, 30])
    elif kind == "suppliers":
        ws.title = "تامین‌کنندگان"
        ws.append(SUPPLIER_COLS)
        ws.append(["شرکت نمونه", "09120000000", "همدان", "نمونه — این ردیف را پاک کنید"])
        _style(ws, SUPPLIER_COLS, [30, 16, 40, 30])
    else:
        raise ValueError(kind)
    bio = io.BytesIO()
    wb.save(bio)
    return bio.getvalue()


# ───────────────────────────── ورود ─────────────────────────────

def _norm(s) -> str:
    return " ".join(str(s or "").replace("‌", " ").replace("ي", "ی").replace("ك", "ک").split()).strip()


def read_table(filename: str, data: bytes, marker: str) -> tuple[list[str], list[list]]:
    """سرستون‌ها و ردیف‌های فایل اکسل (.xlsx) یا CSV؛ در اکسل، برگه‌ای انتخاب می‌شود که ستون `marker` را دارد (وگرنه برگه‌ی اول)."""
    name = (filename or "").lower()
    if name.endswith(".xlsx"):
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        first = None
        for sh in wb.worksheets:
            rows = [list(r) for r in sh.iter_rows(values_only=True)]
            if not rows:
                continue
            head = [_norm(h) for h in rows[0]]
            if first is None:
                first = (head, rows[1:])
            if _norm(marker) in head:
                return head, rows[1:]
        return first or ([], [])
    if name.endswith(".csv"):
        text = data.decode("utf-8-sig", errors="replace")
        rows = list(csv.reader(io.StringIO(text)))
        if not rows:
            return [], []
        return [_norm(h) for h in rows[0]], rows[1:]
    raise ValueError("فقط فایل اکسل (xlsx) یا CSV پذیرفته می‌شود.")


def _num(v, field, row, errors, *, allow_blank=True, maximum=10**12):
    if v is None or str(v).strip() == "":
        return None
    try:
        x = float(str(v).replace(",", "").replace("٬", "").replace("،", "").strip().translate(str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")))
    except ValueError:
        errors.append({"row": row, "msg": f"«{field}» عدد نیست: {v}"})
        return None
    if x < 0 or x > maximum:
        errors.append({"row": row, "msg": f"«{field}» خارج از محدوده است."})
        return None
    return x


def _idx(head, name):
    n = _norm(name)
    return head.index(n) if n in head else None


def import_products(store, head, rows, by, apply: bool) -> dict:
    errors, created, updated, notes = [], [], [], []
    if _norm("نام کالا") not in head:
        return {"ok": False, "errors": [{"row": 1, "msg": "ستون «نام کالا» در فایل نیست؛ از قالب نمونه استفاده کنید."}], "created": 0, "updated": 0}
    ix = {c: _idx(head, c) for c in PRODUCT_COLS}
    rows = [r for r in rows if any(str(c or "").strip() for c in r)]
    if len(rows) > MAX_IMPORT_ROWS:
        return {"ok": False, "errors": [{"row": 0, "msg": f"حداکثر {MAX_IMPORT_ROWS} ردیف در هر بار ورود مجاز است."}], "created": 0, "updated": 0}
    get = lambda r, c: (r[ix[c]] if ix[c] is not None and ix[c] < len(r) else None)
    existing = list(ShopProduct.objects.filter(store=store, archived_at__isnull=True))
    by_sku = {p.sku.lower(): p for p in existing if p.sku}
    by_name = {(_norm(p.name).lower(), _norm(p.brand).lower()): p for p in existing}
    from .models import ShopCategory

    cats = {_norm(c.name): c for c in ShopCategory.objects.filter(store__isnull=True)}
    cats.update({_norm(c.name): c for c in ShopCategory.objects.filter(store=store)})      # دسته‌ی اختصاصی فروشگاه جلوتر است
    seen, plan = set(), []
    for i, r in enumerate(rows, start=2):
        name = _norm(get(r, "نام کالا"))
        if not name:
            errors.append({"row": i, "msg": "نام کالا خالی است."})
            continue
        brand, sku = _norm(get(r, "برند")), str(get(r, "کد کالا") or "").strip()[:40]
        unit_raw = _norm(get(r, "واحد"))
        unit = UNIT_BY_LABEL.get(unit_raw) if unit_raw else None
        if unit_raw and not unit:
            errors.append({"row": i, "msg": f"واحد «{unit_raw}» شناخته نشد (عدد، کیلوگرم، گرم، بسته، لیتر، متر، خدمت)."})
            continue
        price, old, cost = (_num(get(r, c), c, i, errors) for c in ("قیمت فروش (تومان)", "قیمت مصرف‌کننده (تومان)", "قیمت خرید (تومان)"))
        stock, minst = _num(get(r, "موجودی اولیه"), "موجودی اولیه", i, errors, maximum=2_000_000_000), _num(get(r, "حد سفارش"), "حد سفارش", i, errors, maximum=2_000_000_000)
        if price and old and old < price:
            errors.append({"row": i, "msg": "قیمت مصرف‌کننده از قیمت فروش کمتر است."})
        key = ("sku", sku.lower()) if sku else ("nb", name.lower(), brand.lower())
        if key in seen:
            errors.append({"row": i, "msg": "این کالا در همین فایل تکراری است."})
            continue
        seen.add(key)
        match = by_sku.get(sku.lower()) if sku else by_name.get((name.lower(), brand.lower()))
        cat_name = _norm(get(r, "دسته"))
        plan.append({"row": i, "name": name, "brand": brand, "sku": sku, "shelf": str(get(r, "قفسه") or "").strip()[:40], "unit": unit, "price": price, "old": old,
                     "cost": cost, "stock": stock, "min": minst, "cat": cats.get(cat_name), "desc": str(get(r, "توضیحات") or "").strip(), "match": match})
        if cat_name and cat_name not in cats:
            notes.append(f"ردیف {i}: دسته‌ی «{cat_name}» وجود ندارد و نادیده گرفته شد.")
    if errors:
        return {"ok": False, "errors": errors[:200], "created": 0, "updated": 0, "notes": notes[:50], "rows": len(rows)}
    n_new = sum(1 for p in plan if not p["match"])
    n_upd = len(plan) - n_new
    existing_stock_ignored = sum(1 for p in plan if p["match"] and p["stock"] is not None)
    if existing_stock_ignored:
        notes.append(f"موجودی {existing_stock_ignored} کالای موجود تغییر نمی‌کند (موجودی فقط با خرید یا تعدیل انبار عوض می‌شود).")
    sample = [{"name": p["name"], "action": "ویرایش" if p["match"] else "کالای جدید", "price": p["price"]} for p in plan[:8]]
    res = {"ok": True, "errors": [], "created": n_new, "updated": n_upd, "rows": len(rows), "notes": notes[:50], "sample": sample, "applied": False}
    if not apply:
        return res
    with transaction.atomic():
        for p in plan:
            m = p["match"]
            if m:
                m = ShopProduct.objects.select_for_update().get(pk=m.pk)
                fields = ["updated_at"]
                for attr, val in (("brand", p["brand"] or None), ("shelf", p["shelf"] or None), ("unit", p["unit"]), ("sku", p["sku"] or None),
                                  ("description", p["desc"] or None), ("category", p["cat"])):
                    if val is not None and val != "":
                        setattr(m, attr, val)
                        fields.append(attr)
                for attr, val in (("price", p["price"]), ("old_price", p["old"]), ("cost_price", p["cost"]), ("min_stock", p["min"])):
                    if val is not None:
                        setattr(m, attr, int(round(val * 10)) if attr != "min_stock" else int(val))
                        fields.append(attr)
                m.save(update_fields=list(dict.fromkeys(fields)))
                continue
            price = int(round((p["price"] or 0) * 10))
            prod = ShopProduct.objects.create(
                store=store, name=p["name"], brand=p["brand"], sku=p["sku"], shelf=p["shelf"], unit=p["unit"] or ShopProduct.Unit.PIECE, price=price,
                old_price=int(round(p["old"] * 10)) if p["old"] else None, cost_price=int(round((p["cost"] or 0) * 10)), min_stock=int(p["min"] or 0),
                category=p["cat"], description=p["desc"], status=ShopProduct.Status.APPROVED, is_active=bool(price), is_available=True,
                stock=0)        # خالی بودن موجودی = ناموجود؛ با خرید یا موجودی اولیه پر می‌شود
            if p["stock"]:
                inventory.record(prod.pk, int(p["stock"]), inventory.Kind.OPENING, note="موجودی اولیه (ورود از اکسل)", by=by)
    res["applied"] = True
    return res


def import_suppliers(store, head, rows, by, apply: bool) -> dict:
    if _norm("نام تامین‌کننده") not in head:
        return {"ok": False, "errors": [{"row": 1, "msg": "ستون «نام تامین‌کننده» در فایل نیست؛ از قالب نمونه استفاده کنید."}], "created": 0, "updated": 0}
    ix = {c: _idx(head, c) for c in SUPPLIER_COLS}
    rows = [r for r in rows if any(str(c or "").strip() for c in r)]
    if len(rows) > MAX_IMPORT_ROWS:
        return {"ok": False, "errors": [{"row": 0, "msg": f"حداکثر {MAX_IMPORT_ROWS} ردیف مجاز است."}], "created": 0, "updated": 0}
    get = lambda r, c: str((r[ix[c]] if ix[c] is not None and ix[c] < len(r) else "") or "").strip()
    existing = {_norm(s.name).lower(): s for s in Supplier.objects.filter(store=store)}
    errors, plan, seen = [], [], set()
    for i, r in enumerate(rows, start=2):
        name = _norm(get(r, "نام تامین‌کننده"))
        if not name:
            errors.append({"row": i, "msg": "نام تامین‌کننده خالی است."})
            continue
        if name.lower() in seen:
            errors.append({"row": i, "msg": "این تامین‌کننده در فایل تکراری است."})
            continue
        seen.add(name.lower())
        plan.append({"name": name[:150], "phone": get(r, "تلفن")[:20], "address": get(r, "نشانی")[:300], "note": get(r, "یادداشت")[:300], "match": existing.get(name.lower())})
    if errors:
        return {"ok": False, "errors": errors[:200], "created": 0, "updated": 0, "rows": len(rows)}
    n_new = sum(1 for p in plan if not p["match"])
    res = {"ok": True, "errors": [], "created": n_new, "updated": len(plan) - n_new, "rows": len(rows), "notes": [], "applied": False,
           "sample": [{"name": p["name"], "action": "ویرایش" if p["match"] else "تامین‌کننده‌ی جدید"} for p in plan[:8]]}
    if not apply:
        return res
    with transaction.atomic():
        for p in plan:
            if p["match"]:
                s = p["match"]
                for a in ("phone", "address", "note"):
                    if p[a]:
                        setattr(s, a, p[a])
                s.save()
            else:
                Supplier.objects.create(store=store, name=p["name"], phone=p["phone"], address=p["address"], note=p["note"])
    res["applied"] = True
    return res
