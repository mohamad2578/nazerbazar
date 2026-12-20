"""API کالا و نرخ (پنل اتحادیه/صمت/اتاق اصناف)، پنل قیمت فروشگاه، و API عمومی سایت (فهرست کالا، صفحه کالا/فروشگاه، نقشه، آمار).

صفحه عمومی کالای خدماتی به‌جای فهرست فروشگاه‌ها، نرخ‌نامه (`ServiceTariff`) را برمی‌گرداند.
"""
from django.db import transaction
from django.db.models import Avg, Count, Min, OuterRef, Prefetch, Q, Subquery
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from apps.accounts.models import Role
from apps.core.permissions import role_permission
from apps.core.utils import haversine_km
from apps.core.views import ScopedModelViewSet
from apps.orgs.models import Store, stores_in_county

from . import services
from .models import Category, OfficialPrice, Product, Review, ServiceTariff, StoreOffer


class CategorySerializer(serializers.ModelSerializer):
    class Meta:
        model = Category
        fields = ["id", "name", "icon", "order"]


class ProductSerializer(serializers.ModelSerializer):
    union_name = serializers.CharField(source="union.name", read_only=True)
    category_name = serializers.CharField(source="category.name", read_only=True, default="")
    commodity_name = serializers.CharField(source="commodity.name", read_only=True, default="")
    unit_display = serializers.CharField(source="get_unit_display", read_only=True)
    min_allowed_price = serializers.IntegerField(read_only=True)
    initial_price = serializers.IntegerField(write_only=True, required=False, min_value=1)
    offers_count = serializers.IntegerField(read_only=True, default=0)
    stale_count = serializers.IntegerField(read_only=True, default=0)
    pending_price = serializers.SerializerMethodField()
    tariff_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = Product
        fields = [
            "id", "union", "union_name", "category", "category_name", "commodity", "commodity_name", "name",
            "unit", "unit_display", "unit_amount", "description", "image", "current_price", "max_discount_percent",
            "min_allowed_price", "price_changed_at", "is_active", "initial_price", "offers_count", "stale_count",
            "pending_price", "is_service", "tariff_count",
        ]
        read_only_fields = ["current_price", "price_changed_at"]
        extra_kwargs = {"union": {"required": False}}

    def get_pending_price(self, p):
        """نرخی که اتحادیه ثبت کرده و منتظر تایید اتاق اصناف است."""
        rec = p.price_history.filter(status=OfficialPrice.Status.PENDING).order_by("-created_at").first()
        if not rec:
            return None
        return {"id": rec.pk, "price": rec.price, "created_at": rec.created_at, "note": rec.note}


class OfficialPriceSerializer(serializers.ModelSerializer):
    set_by_name = serializers.CharField(source="set_by.full_name", read_only=True, default="")
    set_by_role = serializers.CharField(source="set_by.get_role_display", read_only=True, default="")
    reviewed_by_name = serializers.CharField(source="reviewed_by.full_name", read_only=True, default="")
    status_display = serializers.CharField(source="get_status_display", read_only=True)

    class Meta:
        model = OfficialPrice
        fields = ["id", "price", "previous_price", "max_discount_percent", "note", "set_by_name", "set_by_role",
                  "created_at", "status", "status_display", "review_note", "reviewed_at", "reviewed_by_name"]


class TariffSerializer(serializers.ModelSerializer):
    class Meta:
        model = ServiceTariff
        fields = ["id", "order", "title", "price"]


class CategoryViewSet(viewsets.ModelViewSet):
    """دسته‌بندی کالاها؛ خواندن برای همه، تغییر فقط مدیر کل."""
    queryset = Category.objects.all()
    serializer_class = CategorySerializer
    pagination_class = None

    def get_permissions(self):
        return [AllowAny()] if self.request.method == "GET" else [role_permission("admin")()]


class ProductViewSet(ScopedModelViewSet):
    """تعریف و مدیریت کالا و نرخ‌گذاری.

    اتحادیه فقط کالاهای خودش را می‌سازد و ویرایش می‌کند؛ اداره صمت، اتاق اصناف و
    مدیر کل می‌توانند کالا را برای هر اتحادیه در حوزه خود تعریف کنند و اتحادیهٔ
    یک کالا را هم تغییر دهند.
    """
    union_section = "products"

    serializer_class = ProductSerializer
    read_roles = ("governorate", "samt", "chamber", "union")
    write_roles = ("union", "samt", "chamber")
    filterset_fields = ["union", "category", "commodity", "is_active", "union__chamber"]
    search_fields = ["name"]
    ordering_fields = ["name", "current_price", "price_changed_at"]

    queryset = Product.objects.select_related("union", "category", "commodity")

    def get_queryset(self):
        from django.db.models import F

        return super().get_queryset().annotate(
            offers_count=Count("offers", distinct=True),
            stale_count=Count("offers", filter=Q(offers__confirmed_at__lt=F("price_changed_at")), distinct=True),
            tariff_count=Count("tariffs", distinct=True),
        )

    def perform_create(self, serializer):
        u = self.request.user
        initial = serializer.validated_data.pop("initial_price", None)
        extra = {"union": u.union} if u.role == Role.UNION else {}
        if not extra and not serializer.validated_data.get("union"):
            raise ValidationError({"union": "اتحادیه را انتخاب کنید."})
        with transaction.atomic():
            product = self._save_in_scope(serializer, **extra)
            if initial:
                services.set_official_price(product, initial, u)

    def perform_update(self, serializer):
        serializer.validated_data.pop("initial_price", None)
        # اتحادیه نمی‌تواند کالای خود را به اتحادیه دیگری منتقل کند
        if self.request.user.role == Role.UNION:
            serializer.validated_data.pop("union", None)
        self._save_in_scope(serializer)

    def perform_destroy(self, instance):
        # کالای دارای سابقه حذف نمی‌شود، غیرفعال می‌شود
        instance.is_active = False
        instance.save(update_fields=["is_active"])

    @action(detail=True, methods=["post"])
    def set_price(self, request, pk=None):
        """تعیین حداکثر قیمت کالا. نرخ اتحادیه «در انتظار تایید اتاق اصناف» می‌ماند؛ صمت و بالاتر بی‌درنگ اعمال می‌شود (`services.set_official_price`)."""
        product = self.get_object()
        if product.is_service:
            raise ValidationError({"detail": "این کالا خدماتی است؛ نرخ‌نامه خدمات را ویرایش کنید."})
        if request.user.role not in (Role.UNION, Role.SAMT, Role.CHAMBER, Role.GOVERNORATE, Role.ADMIN):
            raise ValidationError({"detail": "شما مجاز به تعیین نرخ نیستید."})
        try:
            price = int(request.data.get("price"))
        except (TypeError, ValueError):
            raise ValidationError({"price": "نرخ را به ریال وارد کنید."})
        record = services.set_official_price(
            product, price, request.user, request.data.get("max_discount_percent"), request.data.get("note", "")
        )
        product.refresh_from_db()
        data = ProductSerializer(product, context={"request": request}).data
        data["submitted_status"] = record.status
        return Response(data)

    @action(detail=True, methods=["get", "put"])
    def tariffs(self, request, pk=None):
        """نرخ‌نامه خدمات یک کالای خدماتی.

        GET فهرست ردیف‌ها؛ PUT کل نرخ‌نامه را با فهرست ارسالی [{title, price}] جایگزین می‌کند
        (قیمت‌ها به ریال). ردیف‌ها به ترتیب ارسال شماره‌گذاری می‌شوند.
        """
        product = self.get_object()
        if request.method == "GET":
            return Response(TariffSerializer(product.tariffs.all(), many=True).data)
        if not product.is_service:
            raise ValidationError({"detail": "این کالا «خدماتی» نیست؛ ابتدا گزینه کالای خدماتی را در ویرایش کالا فعال کنید."})
        items = request.data if isinstance(request.data, list) else request.data.get("items", [])
        rows = []
        for i, it in enumerate(items, 1):
            title = str(it.get("title", "")).strip()
            try:
                price = int(it.get("price"))
            except (TypeError, ValueError):
                price = 0
            if not title or price < 1:
                raise ValidationError({"detail": f"ردیف {i}: شرح خدمت و تعرفه (ریال) را درست وارد کنید."})
            rows.append(ServiceTariff(product=product, order=i, title=title[:300], price=price))
        with transaction.atomic():
            product.tariffs.all().delete()
            ServiceTariff.objects.bulk_create(rows)
            Product.objects.filter(pk=product.pk).update(price_changed_at=timezone.now())
        return Response(TariffSerializer(product.tariffs.all(), many=True).data)

    @action(detail=True)
    def history(self, request, pk=None):
        """تاریخچه نرخ‌های کالا. فقط مدیر کل و صمت می‌بینند چه کسی و چه ساعتی تغییر داده؛ بقیه فقط قیمت و تاریخ."""
        product = self.get_object()
        rows = OfficialPriceSerializer(product.price_history.all()[:100], many=True).data
        if request.user.role not in ("admin", "samt"):
            # بقیه نقش‌ها فقط قیمت و تاریخ را می‌بینند، نه اینکه چه کسی و در چه ساعتی تغییر داده
            for r in rows:
                r["set_by_name"] = r["set_by_role"] = r["reviewed_by_name"] = ""
                r["created_at"] = (r["created_at"] or "")[:10]
                r["reviewed_at"] = None
        return Response(rows)

    @action(detail=True)
    def offers(self, request, pk=None):
        """قیمت‌های اعلام‌شده فروشگاه‌ها برای این کالا (از ارزان به گران) همراه وضعیت «به‌روزنشده»."""
        product = self.get_object()
        qs = product.offers.select_related("store")
        return Response([
            {"store": o.store_id, "store_name": o.store.name, "price": o.price, "is_available": o.is_available,
             "confirmed_at": o.confirmed_at, "is_stale": o.is_stale, "store_status": o.store.status}
            for o in qs.order_by("price")
        ])


# ───────────────────────── پنل فروشگاه ─────────────────────────


# نقش‌هایی که می‌توانند بدون ورود با حساب فروشگاه، به جای آن قیمت ثبت کنند
ACT_AS_STORE_ROLES = ("admin", "samt", "union")


def _my_store(request) -> Store:
    """فروشگاهی که قیمت‌ها برایش خوانده/ثبت می‌شود.

    فروشگاه خودِ کاربر؛ یا برای مدیر کل و اداره صمت، فروشگاهی که با ?store=<id> انتخاب شده،
    به شرط اینکه در حوزه دسترسی آن‌ها باشد (صمت فقط استان خودش).
    """
    from apps.core.scoping import scoped

    user = request.user
    target = request.query_params.get("store")
    if target:
        if user.role not in ACT_AS_STORE_ROLES:
            raise PermissionDenied("قیمت‌دهی به جای فروشگاه فقط برای مدیر کل، اداره صمت و مدیر اتحادیه مجاز است.")
        store = scoped(Store.objects.select_related("union"), user, Store.SCOPE).filter(pk=target).distinct().first()
        if not store:
            raise NotFound("فروشگاه یافت نشد یا خارج از حوزه دسترسی شماست.")
        return store
    store = user.stores.select_related("union").first()
    if not store:
        raise ValidationError({"detail": "ابتدا فروشگاه خود را ثبت کنید."})
    return store


def _priceable_unions(user, store) -> list[int]:
    """اتحادیه‌هایی که کاربر می‌تواند روی کالاهایشان برای این فروشگاه قیمت بگذارد؛ مدیر اتحادیه فقط کالاهای اتحادیهٔ خودش."""
    ids = store.priceable_union_ids()
    if user.role == "union" and store.owner_id != user.pk:
        return [i for i in ids if i == user.union_id]
    return ids


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def store_catalog(request):
    """کالاهای اتحادیه به همراه قیمت فعلی این فروشگاه"""
    store = _my_store(request)
    offers = {o.product_id: o for o in store.offers.all()}
    now = timezone.now()
    grace = services.grace_period()
    rows = []
    products = (
        Product.objects.filter(union_id__in=_priceable_unions(request.user, store), is_active=True, is_service=False)
        .select_related("category", "union").order_by("union__name", "name")
    )
    for p in products:
        o = offers.get(p.pk)
        stale = bool(o and p.price_changed_at and o.confirmed_at < p.price_changed_at)
        rows.append({
            "product": p.pk, "name": p.name, "unit_display": p.get_unit_display(),
            "category_name": p.category.name if p.category else "", "image": p.image.url if p.image else None,
            "union_name": p.union.name,
            "official_price": p.current_price, "min_allowed_price": p.min_allowed_price,
            "max_discount_percent": p.max_discount_percent, "price_changed_at": p.price_changed_at,
            "offer_price": o.price if o else None, "is_available": o.is_available if o else None,
            "confirmed_at": o.confirmed_at if o else None, "is_stale": stale,
            "deadline": (p.price_changed_at + grace) if stale else None,
            "hidden": False,  # دیگر هیچ کالایی به‌خاطر به‌روز نکردن قیمت پنهان نمی‌شود
        })
    return Response({
        "store": {"id": store.pk, "name": store.name, "status": store.status,
                  "acting_as": store.owner_id != request.user.pk},
        "items": rows,
    })


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def store_save_offers(request):
    """ثبت گروهی قیمت‌ها: [{product, price, is_available}]؛ خطاها به تفکیک کالا برمی‌گردد."""
    store = _my_store(request)
    acting = store.owner_id != request.user.pk
    items = request.data if isinstance(request.data, list) else request.data.get("items", [])
    items = [i for i in items if isinstance(i, dict)] if isinstance(items, list) else []
    saved, errors = [], {}
    for item in items:
        pid = item.get("product")
        product = Product.objects.filter(pk=pid).first()
        if not product:
            errors[str(pid)] = "کالا یافت نشد."
            continue
        if acting and product.union_id not in _priceable_unions(request.user, store):
            errors[str(pid)] = "این کالا متعلق به اتحادیهٔ شما نیست."
            continue
        try:
            with transaction.atomic():
                services.upsert_offer(store, product, item.get("price"), bool(item.get("is_available", True)),
                                      by=request.user if acting else None)
            saved.append(pid)
        except Exception as e:  # noqa: BLE001 - پیام خطای اعتبارسنجی به کاربر نمایش داده می‌شود
            msg = getattr(e, "message_dict", None) or {"price": [str(e)]}
            errors[str(pid)] = " ".join(sum(msg.values(), [])) if isinstance(msg, dict) else str(msg)
    return Response({"saved": saved, "errors": errors}, status=200 if not errors else 207)


@api_view(["DELETE"])
@permission_classes([IsAuthenticated])
def store_remove_offer(request, product_id):
    """فروشگاه قیمت خودش را برای یک کالا حذف می‌کند (کالا از فهرست آن فروشگاه می‌رود)."""
    store = _my_store(request)
    store.offers.filter(product_id=product_id).delete()
    return Response(status=204)


# ───────────────────────── سایت عمومی ─────────────────────────


def _public_products(params):
    visible = services.visible_offers()
    qs = Product.objects.filter(
        Q(current_price__gt=0) | Q(is_service=True, tariffs__isnull=False), is_active=True, union__is_active=True,
    ).distinct().select_related(
        "union__chamber__county", "category"
    )
    if county := params.get("county"):
        qs = qs.filter(union__chamber__county_id=county)
    if union := params.get("union"):
        qs = qs.filter(union_id=union)
    if cat := params.get("category"):
        qs = qs.filter(category_id=cat)
    if commodity := params.get("commodity"):
        qs = qs.filter(commodity_id=commodity)
    if q := params.get("q"):
        qs = qs.filter(Q(name__icontains=q) | Q(union__name__icontains=q))
    stats = visible.filter(product=OuterRef("pk")).values("product")
    return qs.annotate(
        offers_count=Subquery(stats.annotate(c=Count("pk")).values("c")[:1]),
        min_price=Subquery(stats.annotate(m=Min("price")).values("m")[:1]),
    )


def _product_card(p, request):
    return {
        "id": p.pk, "name": p.name, "unit_display": p.get_unit_display(), "unit_amount": p.unit_amount,
        "image": request.build_absolute_uri(p.image.url) if p.image else None,
        "union": p.union_id, "union_name": p.union.name, "county_name": p.union.chamber.county.name,
        "category": p.category_id, "category_name": p.category.name if p.category else "",
        "official_price": p.current_price, "min_allowed_price": p.min_allowed_price,
        "price_changed_at": p.price_changed_at,
        "offers_count": getattr(p, "offers_count", None) or 0, "min_price": getattr(p, "min_price", None),
        "is_service": p.is_service,
    }


@api_view(["GET"])
@permission_classes([AllowAny])
def public_products(request):
    """فهرست عمومی کالاها با فیلتر شهرستان/اتحادیه/دسته/کالای اساسی/جستجو؛ هر کالا کمترین قیمت و تعداد فروشگاه دارد. صفحه‌بندی‌شده. کالای خدماتی بدون قیمت تکی هم اگر نرخ‌نامه داشته باشد می‌آید."""
    from apps.core.pagination import Pagination

    qs = _public_products(request.query_params)
    ordering = {"price": "current_price", "-price": "-current_price", "recent": "-price_changed_at"}.get(
        request.query_params.get("ordering"), "name"
    )
    paginator = Pagination()
    page = paginator.paginate_queryset(qs.order_by(ordering), request)
    return paginator.get_paginated_response([_product_card(p, request) for p in page])


def _offer_row(o, request, lat=None, lng=None, now=None, shop_counts=None):
    s = o.store
    row = {
        "id": o.pk, "price": o.price, "discount_percent": o.discount_percent, "confirmed_at": o.confirmed_at,
        "store": {
            "id": s.pk, "name": s.name, "address": s.address, "phone": s.phone, "lat": s.lat, "lng": s.lng,
            "working_hours": s.working_hours, "is_verified": s.is_verified,
            "rating_avg": s.rating_avg, "rating_count": s.rating_count,
            "photo": request.build_absolute_uri(s.photo.url) if s.photo else None,
        },
        "distance_km": None,
        # تعداد محصولات ویترین اینترنتی این فروشگاه (۰ یعنی فروشگاه اینترنتی ندارد)
        "shop_products": (shop_counts or {}).get(s.pk, 0),
    }
    if lat and lng and s.lat is not None and s.lng is not None:
        row["distance_km"] = round(haversine_km(lat, lng, s.lat, s.lng), 2)
    return row


def _store_county(s) -> str:
    """نام شهرستان فروشگاه؛ برای فروشگاه فاقد اتحادیه از اتحادیه‌های تحت پوشش گرفته می‌شود."""
    union = s.union or s.covered_unions.first()
    return union.chamber.county.name if union else ""


def _shop_counts(store_ids) -> dict[int, int]:
    """شمار «سایر محصولات» قابل نمایش به عموم، به تفکیک فروشگاه.

    فقط محصولاتی شمرده می‌شوند که کارشناس اداره صمت تاییدشان کرده باشد؛ همان‌هایی که
    در صفحه عمومی فروشگاه دیده می‌شوند.
    """
    from apps.shop.models import ShopProduct

    rows = (
        ShopProduct.objects.filter(
            store_id__in=store_ids, is_active=True, is_available=True,
            status=ShopProduct.Status.APPROVED,
        )
        .values("store_id")
        .annotate(n=Count("pk"))
    )
    return {r["store_id"]: r["n"] for r in rows}


@api_view(["GET"])
@permission_classes([AllowAny])
def public_product_detail(request, pk):
    """صفحه عمومی کالا: فروشگاه‌ها مرتب‌شده (ارزان‌ترین، سپس نزدیک‌ترین، سپس امتیاز)، روند ۳۰ نرخ اخیر و آمار. برای کالای خدماتی به‌جای فروشگاه‌ها، `tariffs` (نرخ‌نامه) برمی‌گردد."""
    p = get_object_or_404(
        Product.objects.select_related("union__chamber__county", "category"), pk=pk, is_active=True
    )
    lat, lng = request.query_params.get("lat"), request.query_params.get("lng")
    offers = list(services.visible_offers().filter(product=p).select_related("store", "product"))
    shop_counts = _shop_counts([o.store_id for o in offers])
    rows = [_offer_row(o, request, lat, lng, shop_counts=shop_counts) for o in offers]
    # مرتب‌سازی: کمترین قیمت، سپس نزدیک‌ترین، سپس امتیاز بالاتر
    rows.sort(key=lambda r: (r["price"], r["distance_km"] if r["distance_km"] is not None else 1e9, -float(r["store"]["rating_avg"])))
    if request.query_params.get("sort") == "distance" and lat:
        rows.sort(key=lambda r: (r["distance_km"] if r["distance_km"] is not None else 1e9, r["price"]))
    history = list(p.price_history.values("price", "created_at")[:30])[::-1]
    card = _product_card(p, request)
    if p.is_service:
        tariffs = list(p.tariffs.values("id", "order", "title", "price"))
        card.update({
            "description": p.description, "union_phone": p.union.phone, "offers": [], "history": [], "offers_count": 0,
            "min_price": None, "avg_price": None, "max_discount_percent": p.max_discount_percent,
            "tariffs": tariffs, "tariff_from": min((t["price"] for t in tariffs), default=None),
        })
        return Response(card)
    card.update({
        "description": p.description, "max_discount_percent": p.max_discount_percent,
        "union_phone": p.union.phone, "offers": rows, "history": history,
        "offers_count": len(rows), "min_price": rows[0]["price"] if rows else None,
        "avg_price": round(sum(r["price"] for r in rows) / len(rows)) if rows else None,
    })
    return Response(card)


class ReviewSerializer(serializers.ModelSerializer):
    user_name = serializers.SerializerMethodField()

    class Meta:
        model = Review
        fields = ["id", "rating", "comment", "user_name", "created_at"]

    def get_user_name(self, r):
        name = r.user.first_name or "کاربر"
        return f"{name} {r.user.last_name[:1]}." if r.user.last_name else name


@api_view(["GET"])
@permission_classes([AllowAny])
def public_store_detail(request, pk):
    """صفحه عمومی فروشگاه: مشخصات، قیمت کالاهای اساسی، نظرات و `is_featured` (فروشگاه ویژه ویترین جدا دارد: `/s/<id>/shop`)."""
    s = get_object_or_404(Store.objects.select_related("union__chamber__county"), pk=pk, status=Store.Status.ACTIVE)
    offers = services.visible_offers().filter(store=s).select_related("product", "store").order_by("product__name")
    return Response({
        "id": s.pk, "name": s.name, "address": s.address, "phone": s.phone, "lat": s.lat, "lng": s.lng,
        "working_hours": s.working_hours, "is_verified": s.is_verified, "rating_avg": s.rating_avg,
        "rating_count": s.rating_count, "union_name": s.union_display, "county_name": _store_county(s),
        "is_featured": s.is_featured,
        "photo": request.build_absolute_uri(s.photo.url) if s.photo else None,
        "offers": [
            {"product": o.product_id, "name": o.product.name, "unit_display": o.product.get_unit_display(),
             "price": o.price, "official_price": o.product.current_price, "discount_percent": o.discount_percent}
            for o in offers
        ],
        "reviews": ReviewSerializer(s.reviews.filter(is_visible=True).select_related("user")[:30], many=True).data,
    })


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def submit_review(request, pk):
    """امتیاز (۱ تا ۵) و نظر شهروند برای فروشگاه؛ هر کاربر یک نظر (به‌روز می‌شود) و مالک نمی‌تواند به فروشگاه خودش نظر بدهد. میانگین امتیاز فروشگاه بازمحاسبه می‌شود."""
    store = get_object_or_404(Store, pk=pk, status=Store.Status.ACTIVE)
    if store.owner_id == request.user.pk:
        raise ValidationError({"detail": "امکان ثبت نظر برای فروشگاه خودتان وجود ندارد."})
    s = ReviewSerializer(data=request.data)
    s.is_valid(raise_exception=True)
    with transaction.atomic():
        Review.objects.update_or_create(store=store, user=request.user, defaults=s.validated_data)
        agg = store.reviews.filter(is_visible=True).aggregate(a=Avg("rating"), c=Count("pk"))
        store.rating_avg, store.rating_count = round(agg["a"] or 0, 2), agg["c"]
        store.save(update_fields=["rating_avg", "rating_count"])
    return Response({"rating_avg": store.rating_avg, "rating_count": store.rating_count})


@api_view(["GET"])
@permission_classes([AllowAny])
def public_stats(request):
    """شمارنده‌های صفحه اصلی (فروشگاه، کالا، اتحادیه، شکایت حل‌شده) و آخرین تغییر نرخ‌ها، قابل فیلتر با شهرستان."""
    from apps.complaints.models import Complaint

    county = request.query_params.get("county")
    stores = Store.objects.filter(status=Store.Status.ACTIVE)
    products = Product.objects.filter(is_active=True, current_price__gt=0)
    if county:
        stores = stores_in_county(stores, county)
        products = products.filter(union__chamber__county_id=county)
    recent = products.filter(price_changed_at__isnull=False).order_by("-price_changed_at").select_related(
        "union__chamber__county", "category"
    )[:8]
    latest_changes = []
    for p in recent:
        last = p.price_history.first()
        card = _product_card(p, request)
        card["previous_price"] = last.previous_price if last else None
        latest_changes.append(card)
    return Response({
        "stores": stores.count(),
        "products": products.count(),
        "unions": products.values("union").distinct().count(),
        "resolved_complaints": Complaint.objects.filter(status=Complaint.Status.RESOLVED).count(),
        "latest_changes": latest_changes,
    })


@api_view(["GET"])
@permission_classes([AllowAny])
def public_map(request):
    """نقشه فروشگاه‌های فعال (برای نمای نقشه در سایت)"""
    qs = (Store.objects.filter(status=Store.Status.ACTIVE, lat__isnull=False)
          .select_related("union").prefetch_related("covered_unions"))
    if county := request.query_params.get("county"):
        qs = stores_in_county(qs, county)
    if union := request.query_params.get("union"):
        # فروشگاه فاقد اتحادیه هم در فهرست اتحادیه‌های تحت پوشش خود دیده می‌شود
        qs = qs.filter(Q(union_id=union) | Q(covered_unions=union)).distinct()
    stores = list(qs[:2000])
    shop_counts = _shop_counts([s.pk for s in stores])
    return Response([
        {"id": s.pk, "name": s.name, "lat": s.lat, "lng": s.lng, "union_name": s.union_display,
         "rating_avg": s.rating_avg, "is_verified": s.is_verified,
         "shop_products": shop_counts.get(s.pk, 0)}
        for s in stores
    ])
