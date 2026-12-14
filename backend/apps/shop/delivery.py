"""زمان‌بندی ارسال فروشگاه ویژه.

روش رایج فروشگاه‌های اینترنتی (دیجی‌کالا، اسنپ‌مارکت، فروشگاه‌های زنجیره‌ای): مشتری هنگام خرید «بازه‌ی تحویل» (مثلا ۹ تا ۱۱) را
انتخاب می‌کند، هر بازه ظرفیت مشخص دارد و پر که شد بسته می‌شود، سفارشی که نزدیک شروع بازه ثبت شود به بازه‌ی بعدی می‌رود
(حداقل فاصله‌ی ثبت تا شروع بازه)، روزهای تعطیل بسته‌اند و اپراتور می‌تواند زمان یک سفارش را جابه‌جا کند.

- سرپرست فروش بازه‌های هفتگی، ظرفیت و روزهای تعطیل را تعریف می‌کند (`DeliveryWindow`, `DeliveryClosure`).
- اگر هیچ بازه‌ی فعالی تعریف نشده باشد، زمان‌بندی خاموش است و سفارش «در اسرع وقت» ارسال می‌شود (رفتار قبلی).
- سفارش لغوشده ظرفیت را آزاد می‌کند. تغییر زمان توسط سرپرست فروش ظرفیت را بررسی نمی‌کند (تصمیم انسانی)؛ فقط در برنامه‌ی روزانه می‌شود دید.
"""
from datetime import date as date_cls, datetime, time as time_cls, timedelta

from django.core.exceptions import ValidationError
from django.db.models import Count
from django.utils import timezone

from .erp import DeliveryClosure, DeliveryWindow
from .orders import Order

# نام روز با شماره‌ی weekday پایتون (۰=دوشنبه)
WEEKDAY_FA = ["دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه", "شنبه", "یکشنبه"]


def enabled(store) -> bool:
    return DeliveryWindow.objects.filter(store=store, is_active=True).exists()


def parse_time(v) -> time_cls | None:
    if isinstance(v, time_cls):
        return v
    try:
        h, m = str(v)[:5].split(":")
        return time_cls(int(h), int(m))
    except (TypeError, ValueError):
        return None


def parse_date(v) -> date_cls | None:
    if isinstance(v, date_cls):
        return v
    try:
        return datetime.strptime(str(v)[:10], "%Y-%m-%d").date()
    except (TypeError, ValueError):
        return None


def _used(store, d: date_cls, start: time_cls) -> int:
    return Order.objects.filter(store=store, delivery_date=d, delivery_start=start).exclude(status=Order.Status.CANCELED).count()


def _settings(store):
    from . import inventory

    return inventory.get_settings(store)


def is_open(fin, now) -> bool:
    """آیا فروشگاه همین الان (طبق ساعت فعالیت) باز است؟ بدون ساعت تعریف‌شده همیشه باز است."""
    t = now.time()
    if fin.open_time and fin.close_time:
        return fin.open_time <= t < fin.close_time if fin.open_time < fin.close_time else (t >= fin.open_time or t < fin.close_time)
    if fin.close_time:
        return t < fin.close_time
    if fin.open_time:
        return t >= fin.open_time
    return True


def in_hours(fin, start: time_cls, end: time_cls) -> bool:
    """آیا بازه‌ی ارسال کاملاً داخل ساعت فعالیت فروشگاه است؟ (بدون ساعت تعریف‌شده، همه‌ی بازه‌ها مجازند.)"""
    if fin.open_time and start < fin.open_time:
        return False
    if fin.close_time and end > fin.close_time:
        return False
    return True


def asap_now(store, now=None) -> bool:
    """فروشگاه باز است و تنظیم «ارسال در ساعت فعالیت» روی «ارسال فوری» است؛ پس سفارش بازه‌ی مشخص نمی‌گیرد."""
    now = now or timezone.localtime()
    fin = _settings(store)
    return fin.open_delivery == "asap" and bool(fin.open_time and fin.close_time) and is_open(fin, now)      # بدون ساعت فعالیت، «باز بودن» معنا ندارد


def slots(store, now=None) -> list[dict]:
    """روزهای قابل انتخاب مشتری با بازه‌ها و ظرفیت باقی‌مانده (فقط بازه‌های داخل ساعت فعالیت)."""
    now = now or timezone.localtime()
    fin = _settings(store)
    lead = timedelta(minutes=fin.slot_lead_minutes)
    windows = list(DeliveryWindow.objects.filter(store=store, is_active=True))
    closed = set(DeliveryClosure.objects.filter(store=store, date__gte=now.date()).values_list("date", flat=True))
    days = []
    for i in range(0, fin.slot_days_ahead + 1):
        d = now.date() + timedelta(days=i)
        if d in closed:
            continue
        rows = []
        for w in windows:
            if w.weekday != d.weekday() or not in_hours(fin, w.start, w.end):
                continue
            begin = timezone.make_aware(datetime.combine(d, w.start))
            if begin < now + lead:
                continue
            used = _used(store, d, w.start)
            rows.append({"start": w.start.strftime("%H:%M"), "end": w.end.strftime("%H:%M"), "capacity": w.capacity,
                         "used": used, "left": max(0, w.capacity - used)})
        if rows:
            days.append({"date": d.isoformat(), "weekday": WEEKDAY_FA[d.weekday()], "slots": rows})
    return days


def _after_close(fin, now) -> bool:
    return bool(fin.close_time and now.time() >= fin.close_time)


def auto_pick(store, now=None) -> tuple[date_cls, time_cls, time_cls] | None:
    """شیوه‌ی خودکار: اولین بازه‌ی دارای ظرفیت که هنوز شروع نشده؛ بعد از پایان ساعت فعالیت امروز، از فردا شروع می‌شود.
    چون هر بازه ظرفیت مشخص دارد، «۲۰ سفارش اول در بازه‌ی اول، ۲۰ سفارش بعدی در بازه‌ی دوم…» خودبه‌خود برقرار است."""
    now = now or timezone.localtime()
    fin = _settings(store)
    if asap_now(store, now):
        return None
    today = now.date().isoformat()
    for day in slots(store, now):
        if day["date"] == today and _after_close(fin, now):
            continue
        for s in day["slots"]:
            if s["left"] > 0:
                return parse_date(day["date"]), parse_time(s["start"]), parse_time(s["end"])
    return None


def fee_for(fin, goods: int) -> int:
    """هزینه پیک برای مبلغ کالاها: زیر اولین پله کامل؛ هر پله درصد تخفیف خودش؛ از سقف ارسال رایگان به بالا صفر."""
    fee = fin.delivery_fee or 0
    if not fee:
        return 0
    if fin.free_delivery_over is not None and goods >= fin.free_delivery_over:
        return 0
    pct = 0
    for t in sorted(fin.delivery_tiers or [], key=lambda x: x["from"]):
        if goods >= t["from"]:
            pct = t["percent"]
    return round(fee * (100 - pct) / 100 / 10) * 10


def info(store, now=None) -> dict:
    """اطلاعات نمایش به مشتری: ساعت کار، شیوه‌ی زمان‌بندی، پیش‌نمایش زمان تحویل و هزینه‌ی ارسال."""
    now = now or timezone.localtime()
    fin = _settings(store)
    t = lambda v: v.strftime("%H:%M") if v else None
    opened = is_open(fin, now)
    asap = enabled(store) and asap_now(store, now)
    preview = None
    if enabled(store) and fin.slot_mode == "auto" and not asap:
        p = auto_pick(store, now)
        if p:
            preview = {"date": p[0].isoformat(), "start": t(p[1]), "end": t(p[2])}
    return {"open_time": t(fin.open_time), "close_time": t(fin.close_time), "is_open": opened, "mode": fin.slot_mode, "preview": preview,
            "asap": asap, "asap_minutes": fin.asap_minutes, "open_delivery": fin.open_delivery,
            "delivery_fee": fin.delivery_fee, "free_delivery_over": fin.free_delivery_over, "delivery_tiers": fin.delivery_tiers or []}


def claim(store, date_value, start_value) -> tuple[date_cls, time_cls, time_cls]:
    """بازه‌ی انتخاب‌شده‌ی مشتری را اعتبارسنجی می‌کند (باید داخل تراکنش و بعد از قفل ردیف تنظیمات صدا زده شود).
    در شیوه‌ی خودکار، انتخاب مشتری نادیده گرفته و اولین بازه‌ی دارای ظرفیت داده می‌شود."""
    if asap_now(store) and (_settings(store).slot_mode == "auto" or not (parse_date(date_value) and parse_time(start_value))):
        return None, None, None                 # فروشگاه باز است و ارسال فوری: بدون بازه‌ی مشخص
    if _settings(store).slot_mode == "auto":
        picked = auto_pick(store)
        if not picked:
            raise ValidationError({"delivery_slot": "در حال حاضر ظرفیت ارسال تکمیل است؛ لطفا بعدا دوباره تلاش کنید."})
        return picked
    d, st = parse_date(date_value), parse_time(start_value)
    if not d or not st:
        raise ValidationError({"delivery_slot": "زمان تحویل را انتخاب کنید."})
    for day in slots(store):
        if day["date"] != d.isoformat():
            continue
        for s in day["slots"]:
            if s["start"] == st.strftime("%H:%M"):
                if s["left"] <= 0:
                    raise ValidationError({"delivery_slot": "ظرفیت این بازه تکمیل شده است؛ بازه‌ی دیگری انتخاب کنید."})
                return d, st, parse_time(s["end"])
    raise ValidationError({"delivery_slot": "این بازه دیگر قابل انتخاب نیست؛ زمان تحویل را دوباره انتخاب کنید."})


def slot_label(o: Order) -> str:
    if not o.delivery_date:
        return "در اسرع وقت"
    when = f"{o.delivery_date.isoformat()}"
    if o.delivery_start:
        when += f" {o.delivery_start.strftime('%H:%M')}"
        if o.delivery_end:
            when += f"–{o.delivery_end.strftime('%H:%M')}"
    return when


def board(store, days: int = 3, show_money: bool = True) -> list[dict]:
    """برنامه‌ی ارسال روزانه برای سرپرست فروش و انبار: بازه‌ها با سفارش‌های هر بازه، و سفارش‌های بی‌زمان."""
    today = timezone.localdate()
    O = Order.Status
    open_orders = Order.objects.filter(store=store, delivery=Order.Delivery.DELIVERY).exclude(
        status__in=(O.CANCELED, O.AWAITING_PAYMENT, O.DELIVERED))
    windows = DeliveryWindow.objects.filter(store=store, is_active=True)
    closed = {c.date: c.note for c in DeliveryClosure.objects.filter(store=store, date__gte=today)}
    out = []
    for i in range(days):
        d = today + timedelta(days=i)
        day_orders = open_orders.filter(delivery_date=d).annotate(item_count=Count("items")).order_by("delivery_start", "created_at")
        by_start: dict[time_cls | None, list[Order]] = {}
        for o in day_orders:
            by_start.setdefault(o.delivery_start, []).append(o)
        rows = []
        starts = {w.start: w for w in windows if w.weekday == d.weekday()}
        for st in sorted(set(starts) | {k for k in by_start if k}):
            w = starts.get(st)
            end = w.end if w else (by_start[st][0].delivery_end if by_start.get(st) else None)
            rows.append({"start": st.strftime("%H:%M"), "end": end.strftime("%H:%M") if end else "",
                         "capacity": w.capacity if w else None, "custom": w is None,
                         "orders": [_brief(o, show_money) for o in by_start.get(st, [])]})
        out.append({"date": d.isoformat(), "weekday": WEEKDAY_FA[d.weekday()], "closed": d in closed, "closed_note": closed.get(d, ""),
                    "slots": rows, "total": day_orders.count()})
    # سفارش‌های باز بدون زمان (در اسرع وقت) یا با تاریخ گذشته
    late = open_orders.filter(delivery_date__lt=today).annotate(item_count=Count("items")).order_by("delivery_date", "delivery_start")
    free = open_orders.filter(delivery_date__isnull=True).annotate(item_count=Count("items")).order_by("created_at")
    return [{"unscheduled": [_brief(o, show_money) for o in free], "overdue": [_brief(o, show_money) for o in late]}, *out]


def _brief(o: Order, show_money: bool = True) -> dict:
    return {"id": o.pk, "code": o.code, "customer_name": o.customer_name, "customer_phone": o.customer_phone,
            "status": o.status, "status_display": o.get_status_display(), "items": getattr(o, "item_count", None),
            "total": o.total if show_money else None, "payment": o.get_payment_method_display() if show_money else "",
            "paid": o.payment_status == "paid" if show_money else None, "note": (o.note or "")[:120],
            "address": o.address[:200], "delivery_date": o.delivery_date.isoformat() if o.delivery_date else None,
            "delivery_start": o.delivery_start.strftime("%H:%M") if o.delivery_start else None,
            "delivery_end": o.delivery_end.strftime("%H:%M") if o.delivery_end else None, "schedule_note": o.schedule_note}


def schedule_order(order: Order, *, by, date_value, start_value, end_value, note: str = "") -> Order:
    """سرپرست فروش زمان ارسال یک سفارش را تعیین یا عوض می‌کند (ظرفیت بازه را بررسی نمی‌کند)."""
    from apps.accounts.models import notify

    if order.status in (Order.Status.DELIVERED, Order.Status.CANCELED):
        raise ValidationError({"detail": "برای سفارش تحویل‌شده یا لغوشده زمان ارسال قابل تغییر نیست."})
    if order.delivery != Order.Delivery.DELIVERY:
        raise ValidationError({"detail": "این سفارش ارسال با پیک ندارد."})
    d, st, en = parse_date(date_value), parse_time(start_value), parse_time(end_value)
    if not d or not st:
        raise ValidationError({"delivery_date": "تاریخ و ساعت شروع را وارد کنید."})
    if en and en <= st:
        raise ValidationError({"delivery_end": "پایان بازه باید بعد از شروع باشد."})
    if d < timezone.localdate():
        raise ValidationError({"delivery_date": "تاریخ ارسال نمی‌تواند در گذشته باشد."})
    order.delivery_date, order.delivery_start, order.delivery_end = d, st, en
    order.schedule_note, order.scheduled_by = (note or "")[:200], by
    order.save(update_fields=["delivery_date", "delivery_start", "delivery_end", "schedule_note", "scheduled_by", "updated_at"])
    from .orders import OrderEvent

    OrderEvent.objects.create(order=order, status=order.status, actor=by, note=f"زمان ارسال: {slot_label(order)}" + (f" — {note}" if note else ""))
    notify([order.customer], f"زمان ارسال سفارش {order.code}", f"سفارش شما در {slot_label(order)} ارسال می‌شود." + (f" {note}" if note else ""),
           "/orders")
    if order.status in (Order.Status.CONFIRMED, Order.Status.PREPARING, Order.Status.READY):
        from . import staff

        staff.notify_units(order.store, ["warehouse"], f"زمان ارسال سفارش {order.code} تغییر کرد", slot_label(order), "/panel/orders",
                           include_manager=False)
    return order
