"""درخواست خرید کالاهای نیازمند مدارک (مثل لاستیک) در فروشگاه ویژه.

گردش: مشتری روی کالا «ثبت درخواست» می‌زند و فرم اطلاعات فردی، نشانی، خودرو و مدارک را پر می‌کند ← واحد فروش
(همه‌ی اعضا و مدیر) بررسی می‌کند و تایید یا رد (با توضیح) می‌کند ← پس از تایید مشتری همان کالا را از سبد معمولی می‌خرد
(تعداد تاییدشده سقف است) و درخواست «سفارش ثبت شد» می‌شود. مدارک فقط از راه همین API و برای واحد فروش خوانده می‌شود.
"""
import mimetypes
import re

from django.core.exceptions import ObjectDoesNotExist
from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.accounts.models import notify
from apps.cms.models import optimize_image
from apps.core.utils import normalize_mobile
from apps.orgs.models import Store

from . import staff
from .commerce import PurchaseRequest
from .models import ShopProduct

MAX_QTY = 8
MAX_DOC_BYTES = 8 * 1024 * 1024
OPEN = (PurchaseRequest.Status.PENDING, PurchaseRequest.Status.APPROVED)
_FA = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")


def _digits(v) -> str:
    return re.sub(r"\D", "", str(v or "").translate(_FA))


def _text(data, key, label, maxlen, required=True, errors=None) -> str:
    v = " ".join(str(data.get(key) or "").split())[:maxlen]
    if required and not v:
        errors[key] = f"{label} را وارد کنید."
    return v


def _valid_national_id(code: str) -> bool:
    """کد ملی ۱۰ رقمی با رقم کنترل."""
    if not re.fullmatch(r"\d{10}", code) or len(set(code)) == 1:
        return False
    s = sum(int(code[i]) * (10 - i) for i in range(9)) % 11
    return int(code[9]) == (s if s < 2 else 11 - s)


def _mine(r: PurchaseRequest) -> dict:
    return {"id": r.pk, "product": r.product_id, "product_name": r.product.name, "quantity": r.quantity, "status": r.status,
            "status_display": r.get_status_display(), "review_note": r.review_note, "created_at": r.created_at}


def _doc(f, label, errors, key):
    if not f:
        errors[key] = f"تصویر «{label}» را بارگذاری کنید."
        return None
    if f.size > MAX_DOC_BYTES:
        errors[key] = "حجم تصویر باید کمتر از ۸ مگابایت باشد."
        return None
    if not (getattr(f, "content_type", "") or "").startswith("image/"):
        errors[key] = "فقط فایل تصویر (JPG یا PNG) پذیرفته می‌شود."
        return None
    return f


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def request_create(request, pk):
    """ثبت درخواست خرید توسط مشتری (فرم چندبخشی همراه چهار تصویر مدرک)."""
    store = get_object_or_404(Store, pk=pk, is_featured=True, status=Store.Status.ACTIVE)
    d = request.data
    product = ShopProduct.objects.filter(pk=_digits(d.get("product")) or 0, store=store, needs_request=True, is_active=True,
                                         status=ShopProduct.Status.APPROVED, archived_at__isnull=True).first()
    if not product:
        raise ValidationError({"product": "این کالا درخواست خرید ندارد یا دیگر عرضه نمی‌شود."})
    err: dict = {}
    qty = int(_digits(d.get("quantity")) or 0)
    if not 1 <= qty <= MAX_QTY:
        err["quantity"] = f"تعداد باید بین ۱ تا {MAX_QTY} باشد."
    first = _text(d, "first_name", "نام", 60, errors=err)
    last = _text(d, "last_name", "نام خانوادگی", 60, errors=err)
    nid = _digits(d.get("national_id"))
    if not _valid_national_id(nid):
        err["national_id"] = "کد ملی ۱۰ رقمی را درست وارد کنید."
    mobile = normalize_mobile(d.get("mobile") or request.user.mobile)
    if not re.fullmatch(r"09\d{9}", mobile or ""):
        err["mobile"] = "شماره موبایل را درست وارد کنید."
    phone = _digits(d.get("phone"))[:15]
    email = _text(d, "email", "ایمیل", 100, required=False, errors=err)
    if email and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        err["email"] = "ایمیل معتبر نیست."
    province = _text(d, "province", "استان", 60, errors=err)
    county = _text(d, "county", "شهرستان", 60, errors=err)
    postal = _digits(d.get("postal_code"))
    if not re.fullmatch(r"\d{10}", postal):
        err["postal_code"] = "کدپستی ۱۰ رقمی را بدون خط تیره وارد کنید."
    address = _text(d, "address", "نشانی", 300, errors=err)
    maker = _text(d, "car_maker", "خودروساز", 60, errors=err)
    model = _text(d, "car_model", "خودرو", 60, errors=err)
    p1, p3, preg = _digits(d.get("plate_1")), _digits(d.get("plate_3")), _digits(d.get("plate_region"))
    letter = _text(d, "plate_letter", "حرف پلاک", 4, errors=err)
    if not (len(p1) == 2 and len(p3) == 3 and len(preg) == 2):
        err["plate"] = "پلاک را کامل وارد کنید (دو رقم، حرف، سه رقم، کد ایران)."
    engine = _text(d, "engine_no", "شماره موتور", 40, errors=err)
    chassis = _text(d, "chassis_no", "شماره شاسی", 40, errors=err)
    vin = _text(d, "vin", "شماره شناسایی (VIN)", 40, errors=err)
    green = _text(d, "green_card_no", "شماره برگ سبز", 40, errors=err)
    files = {
        "doc_national_front": _doc(request.FILES.get("national_front"), "کارت ملی", err, "national_front"),
        "doc_national_back": _doc(request.FILES.get("national_back"), "پشت کارت ملی", err, "national_back"),
        "doc_car_front": _doc(request.FILES.get("car_front"), "کارت خودرو", err, "car_front"),
        "doc_car_back": _doc(request.FILES.get("car_back"), "پشت کارت خودرو", err, "car_back"),
    }
    if PurchaseRequest.objects.filter(user=request.user, product=product, status=PurchaseRequest.Status.PENDING).exists():
        err["product"] = "درخواست قبلی شما برای این کالا هنوز در حال بررسی است."
    if PurchaseRequest.objects.filter(user=request.user, store=store, status__in=OPEN).count() >= 10:
        err["product"] = "درخواست‌های بازِ شما زیاد است؛ ابتدا درخواست‌های قبلی را نهایی کنید."
    if err:
        raise ValidationError(err)
    r = PurchaseRequest(
        store=store, product=product, user=request.user, quantity=qty, first_name=first, last_name=last, national_id=nid,
        mobile=mobile, phone=phone, email=email, province=province, county=county, postal_code=postal, address=address,
        car_maker=maker, car_model=model, plate_1=p1, plate_letter=letter, plate_3=p3, plate_region=preg,
        engine_no=engine, chassis_no=chassis, vin=vin, green_card_no=green,
    )
    for field, f in files.items():
        setattr(r, field, optimize_image(f, max_side=1600, quality=78))
    r.save()
    staff.notify_units(store, ["sales"], f"درخواست خرید جدید: {product.name}",
                       f"{first} {last} — {qty} عدد؛ منتظر بررسی مدارک", "/panel/purchase-requests")
    notify([request.user], "درخواست شما ثبت شد", f"درخواست خرید «{product.name}» برای بررسی به واحد فروش رسید.", f"/s/{store.pk}/shop/p/{product.pk}")
    return Response(_mine(r), status=201)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def my_requests(request):
    """درخواست‌های خرید خود مشتری در یک فروشگاه (?store=) برای نمایش وضعیت روی کالا."""
    qs = PurchaseRequest.objects.filter(user=request.user).select_related("product")
    if sid := _digits(request.query_params.get("store")):
        qs = qs.filter(store_id=sid)
    return Response([_mine(r) for r in qs[:100]])


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def cancel_my_request(request, pk):
    r = get_object_or_404(PurchaseRequest, pk=pk, user=request.user)
    if r.status not in OPEN:
        raise ValidationError({"detail": "این درخواست دیگر قابل لغو نیست."})
    r.status = PurchaseRequest.Status.CANCELED
    r.save(update_fields=["status", "updated_at"])
    return Response(_mine(r))


# ───────────────────────────── واحد فروش ─────────────────────────────

def _row(r: PurchaseRequest) -> dict:
    return {
        **_mine(r), "product_price": r.product.price, "name": f"{r.first_name} {r.last_name}", "first_name": r.first_name, "last_name": r.last_name,
        "national_id": r.national_id, "mobile": r.mobile, "phone": r.phone, "email": r.email,
        "province": r.province, "county": r.county, "postal_code": r.postal_code, "address": r.address,
        "car_maker": r.car_maker, "car_model": r.car_model, "plate": f"{r.plate_1} {r.plate_letter} {r.plate_3} ایران {r.plate_region}",
        "engine_no": r.engine_no, "chassis_no": r.chassis_no, "vin": r.vin, "green_card_no": r.green_card_no,
        "docs": list(PurchaseRequest.DOC_FIELDS), "reviewed_by": r.reviewed_by.full_name if r.reviewed_by else "", "reviewed_at": r.reviewed_at,
        "order_code": r.order.code if r.order_id else "",
    }


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def request_list(request):
    """فهرست درخواست‌های خرید فروشگاه (واحد فروش)؛ ?status=pending|approved|rejected|ordered|canceled"""
    store = staff.require(request, "request.review")
    base = PurchaseRequest.objects.filter(store=store)
    counts = {s: base.filter(status=s).count() for s in PurchaseRequest.Status.values}
    qs = base.select_related("product", "reviewed_by", "order")
    if (s := request.query_params.get("status")) in PurchaseRequest.Status.values:
        qs = qs.filter(status=s)
    return Response({"counts": counts, "results": [_row(r) for r in qs[:200]]})


def _decide(request, pk, status):
    store = staff.require(request, "request.review")
    r = get_object_or_404(PurchaseRequest.objects.select_related("product", "reviewed_by", "order"), pk=pk, store=store)
    if r.status != PurchaseRequest.Status.PENDING:
        raise ValidationError({"detail": "این درخواست قبلاً بررسی شده است."})
    note = str(request.data.get("note") or "").strip()[:300]
    if status == PurchaseRequest.Status.REJECTED and not note:
        raise ValidationError({"note": "علت رد را بنویسید تا مشتری بداند چه چیزی را اصلاح کند."})
    if status == PurchaseRequest.Status.APPROVED and (q := _digits(request.data.get("quantity"))):
        if not 1 <= int(q) <= r.quantity:
            raise ValidationError({"quantity": f"تعداد تاییدشده باید بین ۱ تا {r.quantity} باشد."})
        r.quantity = int(q)
    r.status, r.review_note, r.reviewed_by, r.reviewed_at = status, note, request.user, timezone.now()
    r.save()
    link = f"/s/{store.pk}/shop/p/{r.product_id}"
    if status == PurchaseRequest.Status.APPROVED:
        notify([r.user], "درخواست شما تایید شد", f"اکنون می‌توانید {r.quantity} عدد «{r.product.name}» را به سبد اضافه و خرید را تکمیل کنید.", link)
    else:
        notify([r.user], "درخواست شما رد شد", f"«{r.product.name}»: {note}", link)
    return Response(_row(r))


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def request_approve(request, pk):
    return _decide(request, pk, PurchaseRequest.Status.APPROVED)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def request_reject(request, pk):
    return _decide(request, pk, PurchaseRequest.Status.REJECTED)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def request_doc(request, pk, kind):
    """تصویر مدرک؛ فقط برای واحد فروش همین فروشگاه."""
    store = staff.require(request, "request.review")
    field = PurchaseRequest.DOC_FIELDS.get(kind)
    if not field:
        raise Http404
    r = get_object_or_404(PurchaseRequest, pk=pk, store=store)
    f = getattr(r, field)
    try:
        fh = f.open("rb")
    except (ValueError, FileNotFoundError, ObjectDoesNotExist):
        raise Http404
    resp = FileResponse(fh, content_type=mimetypes.guess_type(f.name)[0] or "image/webp")
    resp["Cache-Control"] = "private, no-store"
    return resp
