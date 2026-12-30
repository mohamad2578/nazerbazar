"""API مرکز گزارش‌ها: فهرست گزارش‌های مجاز، جدول هر گزارش، و خروجی اکسل (CSV)."""
import csv
from datetime import date, datetime

from django.http import HttpResponse
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .data_exchange import _t
from . import erp_reports, report_builder, report_center, staff
from .erp_api import _SafeWriter

PREVIEW_ROWS = 500


def _store_and_list(request):
    store = staff.active_store(request.user)
    allowed = report_center.visible(request.user, store)
    if not allowed:
        raise PermissionDenied("گزارش‌ها فقط برای مدیر فروشگاه و سرپرست هر واحد است.")
    return store, allowed


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def report_list(request):
    store, allowed = _store_and_list(request)
    groups: dict[str, list] = {}
    for r in allowed:
        groups.setdefault(r.group, []).append({"key": r.key, "title": r.title, "desc": r.desc, "ranged": r.ranged})
    return Response({"unit": staff.unit_of(request.user, store), "groups": [{"title": g, "reports": rs} for g, rs in groups.items()]})


def _cell(v, typ):
    if v is None:
        return ""
    if typ == "money" and isinstance(v, (int, float)):
        return _t(v)                                    # ذخیره به ریال، خروجی به تومان
    if typ == "datetime" and isinstance(v, datetime):
        return timezone.localtime(v).strftime("%Y-%m-%d %H:%M") if timezone.is_aware(v) else v.strftime("%Y-%m-%d %H:%M")
    if isinstance(v, (date, datetime)):
        return v.isoformat()
    return v


def _csv(data, filename):
    out = HttpResponse(content_type="text/csv; charset=utf-8")
    out["Content-Disposition"] = f'attachment; filename="{filename}"'
    out.write("﻿")
    w = _SafeWriter(csv.writer(out))
    w.writerow([c["label"] for c in data["columns"]])
    for r in data["rows"]:
        w.writerow([_cell(r.get(c["key"]), c["type"]) for c in data["columns"]])
    if data["totals"]:
        w.writerow(["جمع"] + [_cell(data["totals"].get(c["key"]), c["type"]) for c in data["columns"][1:]])
    return out


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def builder_meta(request):
    """منبع‌ها و فیلدهای مجاز گزارش‌ساز برای این کاربر، همراه با عملگرهای شرط."""
    store = staff.active_store(request.user)
    sources = report_builder.available(request.user, store)
    if not sources:
        raise PermissionDenied("گزارش‌ساز فقط برای مدیر فروشگاه و سرپرست هر واحد است.")
    return Response({"sources": sources, "ops": {k: [{"key": a, "label": b} for a, b in v] for k, v in report_builder.OPS.items()},
                     "aggs": [{"key": k, "label": v} for k, v in report_builder.AGGS.items()]})


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def builder_run(request):
    """اجرای گزارش دلخواه؛ spec به‌صورت JSON در query. با download=csv فایل اکسل می‌دهد."""
    store = staff.active_store(request.user)
    data = report_builder.run(request.query_params.get("spec") or "{}", request.user, store)
    if request.query_params.get("download") == "csv":
        return _csv(data, f"custom-report-{timezone.localdate()}.csv")
    data["count"] = len(data["rows"])
    data["truncated"] = data["count"] > PREVIEW_ROWS
    data["rows"] = data["rows"][:PREVIEW_ROWS]
    return Response(data)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def report_detail(request, key):
    store, allowed = _store_and_list(request)
    rep = report_center.BY_KEY.get(key)
    if not rep:
        raise NotFound("گزارش یافت نشد.")
    if rep not in allowed:
        raise PermissionDenied("این گزارش مربوط به واحد دیگری است.")
    start, end = erp_reports.parse_range(request.query_params)
    raw = request.query_params.get("days", "60")
    if raw == "all":
        days = 36500                # «همه»: همهٔ تاریخ‌های انقضای ثبت‌شده، هر قدر دور
    else:
        try:
            days = max(1, min(int(raw), 365))
        except ValueError:
            days = 60
    data = report_center.run(rep, request.user, store, start, end, days)
    if request.query_params.get("download") == "csv":
        return _csv(data, f"{key}-{start}-{end}.csv")
    data["count"] = len(data["rows"])
    data["truncated"] = data["count"] > PREVIEW_ROWS
    data["rows"] = data["rows"][:PREVIEW_ROWS]
    return Response(data)
