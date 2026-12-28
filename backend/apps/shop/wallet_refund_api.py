"""بازگشت پول کیف پول مشتری به حساب بانکی‌اش (واحد فروش).

گردش: سرپرست فروش با موبایل مشتری موجودی را می‌بیند ← «ثبت بازگشت وجه» (مبلغ همان لحظه از کیف پول کم و نگه‌داری می‌شود)
← پس از واریز بانکی «واریز شد» با کد پیگیری، یا «لغو» که مبلغ را به کیف پول برمی‌گرداند. همه‌چیز در تاریخچهٔ کیف پول مشتری ثبت می‌شود.
"""
from django.db import transaction
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.accounts.models import User, notify
from apps.core.utils import normalize_mobile

from . import staff, wallet
from .commerce import WalletRefund, WalletTx

MIN_RIAL = 10_000 * 10      # حداقل ۱۰٬۰۰۰ تومان


def _write_store(request):
    """فقط مدیر یا سرپرست واحد فروش اجازهٔ ثبت و تغییر دارند."""
    store = staff.require(request, "wallet.refund")
    if staff.unit_of(request.user, store) != staff.MANAGER and not staff.is_head(request.user):
        raise PermissionDenied("بازگشت وجه کیف پول فقط توسط سرپرست فروش یا مدیر انجام می‌شود.")
    return store


def _row(r: WalletRefund):
    return {
        "id": r.pk, "mobile": r.user.mobile, "name": r.user.full_name, "amount": r.amount, "destination": r.destination,
        "reason": r.reason, "status": r.status, "status_display": r.get_status_display(), "tracking_code": r.tracking_code,
        "created_at": r.created_at, "created_by": r.created_by.full_name if r.created_by else "",
        "processed_by": r.processed_by.full_name if r.processed_by else "", "processed_at": r.processed_at,
    }


def _amount_rial(raw) -> int:
    try:
        v = int(raw) * 10
    except (TypeError, ValueError):
        raise ValidationError({"amount": "مبلغ را به تومان وارد کنید."})
    if v < MIN_RIAL:
        raise ValidationError({"amount": "حداقل مبلغ بازگشت وجه ۱۰٬۰۰۰ تومان است."})
    return v


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def refund_list(request):
    """درخواست‌های بازگشت وجه این فروشگاه (واحد فروش و حسابداری)؛ ?status=pending|paid|canceled"""
    store = staff.require(request, "wallet.refund.read")
    qs = WalletRefund.objects.filter(store=store).select_related("user", "created_by", "processed_by")
    if (s := request.query_params.get("status")) in WalletRefund.Status.values:
        qs = qs.filter(status=s)
    can_write = staff.can(request.user, "wallet.refund", store) and (staff.unit_of(request.user, store) == staff.MANAGER or staff.is_head(request.user))
    return Response({"can_write": can_write, "pending_total": sum(r.amount for r in WalletRefund.objects.filter(store=store, status="pending")),
                     "results": [_row(r) for r in qs[:200]]})


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def refund_lookup(request):
    """موجودی کیف پول مشتری با شمارهٔ موبایل."""
    _write_store(request)
    mobile = normalize_mobile(request.query_params.get("mobile", ""))
    user = User.objects.filter(mobile=mobile).first() if mobile else None
    if not user:
        raise ValidationError({"mobile": "کاربری با این شماره پیدا نشد."})
    return Response({"mobile": user.mobile, "name": user.full_name, "balance": wallet.get_wallet(user).balance})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@transaction.atomic
def refund_create(request):
    """ثبت بازگشت وجه: مبلغ (تومان)، مقصد (شبا/کارت)، علت. مبلغ فوری از کیف پول مشتری کم می‌شود."""
    store = _write_store(request)
    mobile = normalize_mobile(request.data.get("mobile", ""))
    user = User.objects.filter(mobile=mobile).first() if mobile else None
    if not user:
        raise ValidationError({"mobile": "کاربری با این شماره پیدا نشد."})
    if request.data.get("full") in (True, "true", "1", 1):
        # برداشت کل موجودی (صفر کردن کیف پول): حداقل مبلغ برای آن اعمال نمی‌شود
        amount = wallet.get_wallet(user, lock=True).balance
        if amount <= 0:
            raise ValidationError({"amount": "کیف پول این مشتری موجودی ندارد."})
    else:
        amount = _amount_rial(request.data.get("amount"))
    dest = str(request.data.get("destination") or "").replace(" ", "").replace("-", "").strip()
    if not dest.isalnum() or len(dest) < 16:
        raise ValidationError({"destination": "شمارهٔ شبا (IR…) یا ۱۶ رقم کارت را درست وارد کنید."})
    reason = str(request.data.get("reason") or "").strip()[:200]
    r = WalletRefund.objects.create(store=store, user=user, amount=amount, destination=dest[:60], reason=reason, created_by=request.user)
    wallet.debit(user, amount, WalletTx.Kind.WITHDRAW, f"بازگشت وجه به حساب شما (درخواست {r.pk})")
    notify([user], "بازگشت وجه کیف پول ثبت شد", "مبلغ از کیف پول کم شد و پس از واریز بانکی به حساب شما می‌نشیند.", "/account")
    r = WalletRefund.objects.select_related("user", "created_by", "processed_by").get(pk=r.pk)
    return Response(_row(r), status=201)


def _get_pending(request, pk):
    store = _write_store(request)
    r = WalletRefund.objects.select_for_update().filter(store=store, pk=pk).first()
    if not r:
        raise ValidationError({"detail": "درخواست پیدا نشد."})
    if r.status != WalletRefund.Status.PENDING:
        raise ValidationError({"detail": "این درخواست قبلا رسیدگی شده است."})
    return r


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@transaction.atomic
def refund_pay(request, pk):
    """ثبت واریز بانکی با کد پیگیری."""
    r = _get_pending(request, pk)
    code = str(request.data.get("tracking_code") or "").strip()[:60]
    if not code:
        raise ValidationError({"tracking_code": "کد پیگیری واریز را وارد کنید."})
    r.status, r.tracking_code, r.processed_by, r.processed_at = WalletRefund.Status.PAID, code, request.user, timezone.now()
    r.save(update_fields=["status", "tracking_code", "processed_by", "processed_at", "updated_at"])
    notify([r.user], "بازگشت وجه واریز شد", f"کد پیگیری: {code}", "/account")
    return Response(_row(WalletRefund.objects.select_related("user", "created_by", "processed_by").get(pk=r.pk)))


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@transaction.atomic
def refund_cancel(request, pk):
    """لغو: مبلغ به کیف پول مشتری برمی‌گردد."""
    r = _get_pending(request, pk)
    wallet.credit(r.user, r.amount, WalletTx.Kind.REFUND, f"لغو بازگشت وجه (درخواست {r.pk})؛ مبلغ به کیف پول برگشت")
    r.status, r.processed_by, r.processed_at = WalletRefund.Status.CANCELED, request.user, timezone.now()
    r.save(update_fields=["status", "processed_by", "processed_at", "updated_at"])
    notify([r.user], "بازگشت وجه لغو شد", "مبلغ به کیف پول شما برگشت.", "/account")
    return Response(_row(WalletRefund.objects.select_related("user", "created_by", "processed_by").get(pk=r.pk)))
