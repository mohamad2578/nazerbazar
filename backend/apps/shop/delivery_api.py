"""API زمان‌بندی ارسال: بازه‌های هفتگی و تعطیلی‌ها (سرپرست فروش)، برنامه‌ی روزانه (فروش و انبار) و بازه‌های قابل انتخاب مشتری."""
from django.db import transaction
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from apps.orgs.models import Store

from . import delivery, inventory, staff
from .erp import DeliveryClosure, DeliveryWindow


def _can_manage(user, store) -> bool:
    unit = staff.unit_of(user, store)
    return unit == staff.MANAGER or (unit == "sales" and staff.is_head(user))


def _config(store) -> dict:
    fin = inventory.get_settings(store)
    return {
        "lead_minutes": fin.slot_lead_minutes, "days_ahead": fin.slot_days_ahead,
        "open_time": fin.open_time.strftime("%H:%M") if fin.open_time else "", "close_time": fin.close_time.strftime("%H:%M") if fin.close_time else "",
        "slot_mode": fin.slot_mode, "delivery_fee": fin.delivery_fee, "free_delivery_over": fin.free_delivery_over, "delivery_tiers": fin.delivery_tiers or [],
        "open_delivery": fin.open_delivery, "asap_minutes": fin.asap_minutes,
        "windows": [{"id": w.pk, "weekday": w.weekday, "start": w.start.strftime("%H:%M"), "end": w.end.strftime("%H:%M"),
                     "capacity": w.capacity, "is_active": w.is_active, "outside_hours": not delivery.in_hours(fin, w.start, w.end)}
                    for w in DeliveryWindow.objects.filter(store=store)],
        "closures": [{"id": c.pk, "date": c.date.isoformat(), "note": c.note} for c in DeliveryClosure.objects.filter(store=store)],
        "weekdays": delivery.WEEKDAY_FA,
    }


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def schedule_overview(request):
    """تنظیمات بازه‌ها + برنامه‌ی ارسال چند روز آینده (هر بازه با سفارش‌هایش) برای فروش و انبار."""
    store = staff.require(request, "delivery.read")
    days = max(1, min(14, int(request.query_params.get("days") or 3)))
    money = staff.unit_of(request.user, store) in (staff.MANAGER, "sales", "accounting")
    return Response({"config": _config(store), "board": delivery.board(store, days, show_money=money),
                     "can_manage": _can_manage(request.user, store), "enabled": delivery.enabled(store)})


@api_view(["PUT"])
@permission_classes([IsAuthenticated])
def schedule_config(request):
    """ذخیره‌ی کامل بازه‌های هفتگی و تنظیمات: {lead_minutes, days_ahead, windows:[{weekday,start,end,capacity,is_active}]}"""
    store = staff.require(request, "delivery.manage")
    if not _can_manage(request.user, store):
        raise PermissionDenied("تعریف بازه‌های ارسال فقط با سرپرست واحد فروش یا مدیر فروشگاه است.")
    d = request.data
    rows = d.get("windows")
    if not isinstance(rows, list) or len(rows) > 80:
        raise ValidationError({"windows": "فهرست بازه‌ها نامعتبر است."})
    clean, seen = [], set()
    for r in rows:
        try:
            wd, cap = int(r.get("weekday")), int(r.get("capacity") or 10)
        except (TypeError, ValueError, AttributeError):
            raise ValidationError({"windows": "روز یا ظرفیت نامعتبر است."})
        st, en = delivery.parse_time(r.get("start")), delivery.parse_time(r.get("end"))
        if not 0 <= wd <= 6 or not st or not en or en <= st or not 1 <= cap <= 1000:
            raise ValidationError({"windows": "هر بازه باید روز، ساعت شروع، ساعت پایان بعد از شروع و ظرفیت ۱ تا ۱۰۰۰ داشته باشد."})
        if (wd, st) in seen:
            raise ValidationError({"windows": "دو بازه در یک روز نمی‌توانند ساعت شروع یکسان داشته باشند."})
        seen.add((wd, st))
        clean.append(DeliveryWindow(store=store, weekday=wd, start=st, end=en, capacity=cap, is_active=bool(r.get("is_active", True))))
    try:
        lead, ahead = int(d.get("lead_minutes", 60)), int(d.get("days_ahead", 3))
    except (TypeError, ValueError):
        raise ValidationError({"lead_minutes": "عدد نامعتبر است."})
    if not 0 <= lead <= 1440 or not 0 <= ahead <= 30:
        raise ValidationError({"lead_minutes": "فاصله تا شروع بازه ۰ تا ۱۴۴۰ دقیقه و روزهای آینده ۰ تا ۳۰ باشد."})
    opens, closes = delivery.parse_time(d.get("open_time")), delivery.parse_time(d.get("close_time"))
    if bool(opens) != bool(closes):
        raise ValidationError({"open_time": "ساعت شروع و پایان فعالیت را با هم وارد کنید (یا هر دو را خالی بگذارید)."})
    if opens and closes and opens >= closes:
        raise ValidationError({"close_time": "پایان ساعت فعالیت باید بعد از شروع باشد."})
    mode = d.get("slot_mode", "choose")
    if mode not in ("choose", "auto"):
        raise ValidationError({"slot_mode": "شیوه‌ی زمان‌بندی نامعتبر است."})
    open_delivery = d.get("open_delivery", "asap")
    if open_delivery not in ("asap", "slots"):
        raise ValidationError({"open_delivery": "شیوه‌ی ارسال در ساعت فعالیت نامعتبر است."})
    try:
        asap_min = int(d.get("asap_minutes") or 60)
    except (TypeError, ValueError):
        raise ValidationError({"asap_minutes": "عدد نامعتبر است."})
    if not 5 <= asap_min <= 1440:
        raise ValidationError({"asap_minutes": "زمان تقریبی ارسال فوری بین ۵ دقیقه تا ۲۴ ساعت باشد."})
    # هر بازه‌ی ارسال باید داخل ساعت فعالیت فروشگاه باشد؛ وگرنه به مشتری بازه‌ای می‌دهیم که فروشگاه در آن بسته است
    if opens and closes:
        probe = type("H", (), {"open_time": opens, "close_time": closes})()
        bad = [w for w in clean if w.is_active and not delivery.in_hours(probe, w.start, w.end)]
        if bad:
            w = bad[0]
            raise ValidationError({"windows": f"بازه‌ی {delivery.WEEKDAY_FA[w.weekday]} {w.start:%H:%M} تا {w.end:%H:%M} بیرون از ساعت فعالیت فروشگاه "
                                              f"({opens:%H:%M} تا {closes:%H:%M}) است" + (f" (و {len(bad) - 1} بازه‌ی دیگر)" if len(bad) > 1 else "") +
                                              ". بازه را اصلاح کنید یا ساعت فعالیت را گسترده‌تر بگذارید."})
    try:
        fee = int(d.get("delivery_fee") or 0)
        free_over = int(d["free_delivery_over"]) if d.get("free_delivery_over") not in (None, "", 0, "0") else None
    except (TypeError, ValueError):
        raise ValidationError({"delivery_fee": "مبلغ نامعتبر است."})
    if not 0 <= fee <= 10_000_000_000 or (free_over is not None and not 0 < free_over <= 10_000_000_000_000):
        raise ValidationError({"delivery_fee": "مبلغ هزینه ارسال یا سقف ارسال رایگان نامعتبر است."})
    raw_tiers = d.get("delivery_tiers") or []
    if not isinstance(raw_tiers, list) or len(raw_tiers) > 5:
        raise ValidationError({"delivery_tiers": "پلکان تخفیف نامعتبر است."})
    tiers = []
    try:
        for t in raw_tiers:
            tiers.append({"from": int(t["from"]), "percent": int(t["percent"])})
    except (TypeError, ValueError, KeyError):
        raise ValidationError({"delivery_tiers": "مبلغ یا درصد پله‌ها نامعتبر است."})
    tiers.sort(key=lambda t: t["from"])
    prev_from, prev_pct = 0, 0
    for t in tiers:
        if not 0 < t["from"] <= 10_000_000_000_000 or not 1 <= t["percent"] <= 99:
            raise ValidationError({"delivery_tiers": "درصد تخفیف هر پله بین ۱ تا ۹۹ و مبلغ آن مثبت باشد (رایگان با «ارسال رایگان از» تعیین می‌شود)."})
        if t["from"] <= prev_from or t["percent"] <= prev_pct:
            raise ValidationError({"delivery_tiers": "پله‌ها باید با بالا رفتن مبلغ، مبلغ و درصد تخفیف بیشتری داشته باشند."})
        prev_from, prev_pct = t["from"], t["percent"]
    if tiers and free_over is not None and tiers[-1]["from"] >= free_over:
        raise ValidationError({"delivery_tiers": "مبلغ پله‌های تخفیف باید کمتر از مبلغ «ارسال رایگان از» باشد."})
    with transaction.atomic():
        fin = inventory.get_settings(store)
        fin.delivery_tiers = tiers
        fin.slot_lead_minutes, fin.slot_days_ahead = lead, ahead
        fin.open_time, fin.close_time, fin.slot_mode = opens, closes, mode
        fin.open_delivery, fin.asap_minutes = open_delivery, asap_min
        fin.delivery_fee, fin.free_delivery_over = fee, free_over
        fin.save(update_fields=["slot_lead_minutes", "slot_days_ahead", "open_time", "close_time", "slot_mode", "open_delivery", "asap_minutes",
                                "delivery_fee", "free_delivery_over", "delivery_tiers", "updated_at"])
        DeliveryWindow.objects.filter(store=store).delete()
        DeliveryWindow.objects.bulk_create(clean)
    return Response(_config(store))


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def closure_add(request):
    store = staff.require(request, "delivery.manage")
    if not _can_manage(request.user, store):
        raise PermissionDenied("فقط سرپرست واحد فروش یا مدیر فروشگاه.")
    day = delivery.parse_date(request.data.get("date"))
    if not day:
        raise ValidationError({"date": "تاریخ را وارد کنید."})
    DeliveryClosure.objects.update_or_create(store=store, date=day, defaults={"note": str(request.data.get("note") or "")[:120]})
    return Response(_config(store), status=201)


@api_view(["DELETE"])
@permission_classes([IsAuthenticated])
def closure_delete(request, pk):
    store = staff.require(request, "delivery.manage")
    if not _can_manage(request.user, store):
        raise PermissionDenied("فقط سرپرست واحد فروش یا مدیر فروشگاه.")
    DeliveryClosure.objects.filter(pk=pk, store=store).delete()
    return Response(_config(store))


@api_view(["GET"])
@permission_classes([AllowAny])
def public_slots(request, pk):
    """بازه‌های قابل انتخاب مشتری برای فروشگاه ویژه؛ enabled=false یعنی زمان‌بندی خاموش و سفارش «در اسرع وقت» ارسال می‌شود."""
    store = Store.objects.filter(pk=pk, status=Store.Status.ACTIVE, is_featured=True).first()
    if not store:
        return Response({"enabled": False, "days": []})
    on = delivery.enabled(store)
    return Response({"enabled": on, "days": delivery.slots(store) if on else [], **delivery.info(store)})
