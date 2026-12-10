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
        "windows": [{"id": w.pk, "weekday": w.weekday, "start": w.start.strftime("%H:%M"), "end": w.end.strftime("%H:%M"),
                     "capacity": w.capacity, "is_active": w.is_active} for w in DeliveryWindow.objects.filter(store=store)],
        "closures": [{"id": c.pk, "date": c.date.isoformat(), "note": c.note} for c in DeliveryClosure.objects.filter(store=store)],
        "weekdays": delivery.WEEKDAY_FA,
    }


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def schedule_overview(request):
    """تنظیمات بازه‌ها + برنامه‌ی ارسال چند روز آینده (هر بازه با سفارش‌هایش) برای فروش و انبار."""
    store = staff.require(request, "delivery.read")
    days = max(1, min(14, int(request.query_params.get("days") or 3)))
    return Response({"config": _config(store), "board": delivery.board(store, days),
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
    with transaction.atomic():
        fin = inventory.get_settings(store)
        fin.slot_lead_minutes, fin.slot_days_ahead = lead, ahead
        fin.save(update_fields=["slot_lead_minutes", "slot_days_ahead", "updated_at"])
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
    if not store or not delivery.enabled(store):
        return Response({"enabled": False, "days": []})
    return Response({"enabled": True, "days": delivery.slots(store)})
