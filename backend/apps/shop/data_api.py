"""API ورود و خروج اطلاعات فروشگاه (فقط مدیر فروشگاه)."""
from django.http import HttpResponse
from django.utils import timezone
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from . import data_exchange, staff

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _manager_store(request):
    store = staff.active_store(request.user)
    if staff.unit_of(request.user, store) != staff.MANAGER:
        raise PermissionDenied("ورود و خروج کل اطلاعات فقط با مدیر فروشگاه است.")
    return store


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def export_all(request):
    """یک فایل اکسل با همه‌ی اطلاعات فروشگاه (چند برگه)."""
    store = _manager_store(request)
    data = data_exchange.build_export(store)
    out = HttpResponse(data, content_type=XLSX)
    out["Content-Disposition"] = f'attachment; filename="store-{store.pk}-{timezone.localdate()}.xlsx"'
    return out


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def template(request, kind):
    _manager_store(request)
    if kind not in ("products", "suppliers"):
        raise ValidationError({"detail": "نوع نامعتبر است."})
    out = HttpResponse(data_exchange.build_template(kind), content_type=XLSX)
    out["Content-Disposition"] = f'attachment; filename="template-{kind}.xlsx"'
    return out


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser])
def import_file(request, kind):
    """ورود از اکسل: file + (apply=1 برای ذخیره؛ بدون آن فقط بررسی)."""
    store = _manager_store(request)
    if kind not in ("products", "suppliers"):
        raise ValidationError({"detail": "نوع نامعتبر است."})
    f = request.FILES.get("file")
    if not f:
        raise ValidationError({"file": "فایل را انتخاب کنید."})
    if f.size > data_exchange.MAX_IMPORT_BYTES:
        raise ValidationError({"file": "حجم فایل بیش از ۳ مگابایت است."})
    marker = "نام کالا" if kind == "products" else "نام تامین‌کننده"
    try:
        head, rows = data_exchange.read_table(f.name, f.read(), marker)
    except ValueError as e:
        raise ValidationError({"file": str(e)})
    except Exception:
        raise ValidationError({"file": "فایل خوانده نشد؛ مطمئن شوید فایل اکسل (xlsx) سالم است."})
    apply = request.data.get("apply") in ("1", "true", "True", 1, True)
    fn = data_exchange.import_products if kind == "products" else data_exchange.import_suppliers
    return Response(fn(store, head, rows, request.user, apply))
