"""فروشگاه اینترنتی: محصولات هر فروشگاه (قیمت آزاد، تایید صمت؛ در فروشگاه ویژه بدون تایید)، کارتابل تایید «سایر کالاها»،
بسته‌های پیشنهادی، تخفیف‌های ویژه و API عمومی ویترین.

موجودی دقیق و قیمت تمام‌شده فقط برای مالک و مدیر کل در پاسخ می‌آید (`ShopProductSerializer.to_representation`)؛ مشتری فقط `sold_out` می‌بیند.
تغییر موجودی در فروشگاه ویژه همیشه از دفتر انبار (`inventory.py`) می‌گذرد.
"""
import json
from decimal import Decimal

from django.db import transaction
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from apps.accounts.models import Role, notify
from apps.core.permissions import role_permission
from apps.core.scoping import store_of
from apps.core.views import ScopedModelViewSet
from apps.orgs.models import Store, stores_in_county

from . import inventory
from .commerce import ShopBundle, ShopBundleItem
from .models import ShopCategory, ShopProduct
from .orders import Order, OrderItem

# کارشناسانی که نرخ سایر کالاها (کالاهای غیراساسی) را تایید می‌کنند
SHOP_REVIEWER_ROLES = (Role.SAMT, Role.ADMIN)

# تغییر هر یک از این فیلدها محصول را دوباره به صف تایید می‌برد
REVIEWABLE_FIELDS = ("name", "price", "old_price", "unit", "brand", "description")


class ShopCategorySerializer(serializers.ModelSerializer):
    is_global = serializers.SerializerMethodField()
    product_count = serializers.SerializerMethodField()

    class Meta:
        model = ShopCategory
        fields = ["id", "name", "icon", "order", "is_global", "product_count"]

    def get_is_global(self, c):
        return c.store_id is None

    def get_product_count(self, c):
        counts = self.context.get("counts")
        return counts.get(c.pk, 0) if counts is not None else None

    def validate_name(self, v):
        v = " ".join(v.split())
        if not v:
            raise serializers.ValidationError("نام دسته را بنویسید.")
        store = self.context.get("store")
        qs = ShopCategory.objects.filter(name__iexact=v)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        # نام نباید با دسته‌ی مشترک یا دسته‌ی دیگر همین فروشگاه یکی باشد
        if qs.filter(store__isnull=True).exists() or (store and qs.filter(store=store).exists()):
            raise serializers.ValidationError("دسته‌ای با این نام وجود دارد.")
        return v


class ShopProductSerializer(serializers.ModelSerializer):
    unit_display = serializers.CharField(source="get_unit_display", read_only=True)
    category_name = serializers.CharField(source="category.name", read_only=True, default="")
    store_name = serializers.CharField(source="store.name", read_only=True)
    discount_percent = serializers.IntegerField(read_only=True)
    status_display = serializers.CharField(source="get_status_display", read_only=True)
    union_name = serializers.CharField(source="store.union.name", read_only=True, default="")
    sold_out = serializers.BooleanField(read_only=True)
    my_bought = serializers.SerializerMethodField()
    max_qty = serializers.SerializerMethodField()
    base_product_name = serializers.CharField(source="base_product.name", read_only=True, default="")

    class Meta:
        model = ShopProduct
        fields = [
            "id", "store", "store_name", "union_name", "category", "category_name", "name", "description", "image",
            "price", "old_price", "discount_percent", "unit", "unit_display", "brand",
            "is_available", "is_active", "order", "created_at",
            "status", "status_display", "reviewed_at", "review_note", "is_special",
            "stock", "per_user_limit", "sold_out", "max_qty", "sku", "min_stock", "shelf", "cost_price", "price_per_kg", "weight_kg",
            "variant_group", "variant_label", "base_product", "base_qty", "base_product_name", "needs_request", "my_bought",
        ]
        # قیمت تمام‌شده فقط از فاکتور خرید به‌روز می‌شود
        read_only_fields = ["store", "status", "reviewed_at", "review_note", "cost_price"]

    def _bought(self, obj) -> int:
        """تعدادی که همین کاربر پیش‌تر از این کالا خریده (سفارش‌های غیرلغوشده)؛ فقط برای کالای دارای سقف و یک‌بار به ازای هر درخواست."""
        if obj.per_user_limit is None:
            return 0
        ctx = self.context
        if "_bought_by_me" not in ctx:
            from django.db.models import Sum

            user = getattr(ctx.get("request"), "user", None)
            ctx["_bought_by_me"] = dict(
                OrderItem.objects.filter(order__customer=user).exclude(order__status=Order.Status.CANCELED)
                .values_list("product").annotate(n=Sum("quantity"))
            ) if user and user.is_authenticated else {}
        return int(ctx["_bought_by_me"].get(obj.pk) or 0)

    def get_my_bought(self, obj):
        return self._bought(obj)

    def get_max_qty(self, obj):
        """بیشترین تعدادی که مشتری می‌تواند در سبد بگذارد: کمینهٔ موجودی قابل فروش و سهمیهٔ باقی‌ماندهٔ او از سقف خرید (None = بدون سقف)."""
        left = None if obj.per_user_limit is None else max(0, obj.per_user_limit - self._bought(obj))
        caps = [c for c in (obj.available_units, left) if c is not None]
        return max(0, min(caps)) if caps else None

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if instance.base_product_id:
            # بستهٔ فروش موجودی و قیمت تمام‌شدهٔ خودش را ندارد؛ از کالای اصلی انبار حساب می‌شود
            data["stock"] = instance.available_units
            data["cost_price"] = instance.unit_cost
        # موجودی دقیق انبار فقط برای صاحب فروشگاه و مسئولان است؛ مشتری فقط «ناموجود» را می‌بیند
        user = getattr(self.context.get("request"), "user", None)
        # (مسئولان سطح‌های بالاتر فقط مشخصات عمومی و وضعیت تایید را می‌بینند، نه موجودی و قیمت تمام‌شده)
        from . import staff as units

        is_admin = bool(user and user.is_authenticated and user.role == Role.ADMIN)
        member = bool(user and user.is_authenticated and units.unit_of(user, instance.store))
        if not (is_admin or member):
            for k in ("stock", "cost_price", "min_stock", "shelf"):
                data.pop(k, None)
        elif not is_admin and not units.can(user, "cost.view", instance.store):
            data.pop("cost_price", None)        # قیمت خرید فقط برای مدیر، واحد خرید و حسابداری
        return data

    def validate_price(self, v):
        request = self.context.get("request")
        if v == 0 and request and self._unit(request) == "purchasing":
            return v        # واحد خرید کالا را بدون قیمت تعریف می‌کند؛ قیمت فروش را واحد فروش می‌گذارد
        if v < 1000:
            raise serializers.ValidationError("قیمت باید دست‌کم ۱۰۰ تومان باشد.")
        return v

    @staticmethod
    def _unit(request):
        from . import staff as units

        user = request.user
        return units.unit_of(user) if user and user.is_authenticated else None

    def validate_weight_kg(self, v):
        if v is not None and not 0 < v <= 100000:
            raise serializers.ValidationError("وزن باید بیشتر از صفر باشد.")
        return v

    def validate_price_per_kg(self, v):
        if v is not None and v < 100:
            raise serializers.ValidationError("قیمت هر کیلو نامعتبر است.")
        return v

    def validate_per_user_limit(self, v):
        if v is not None and v < 1:
            raise serializers.ValidationError("سقف خرید باید دست‌کم ۱ باشد (یا خالی بگذارید).")
        return v

    def validate_base_qty(self, v):
        if v < 1 or v > 100000:
            raise serializers.ValidationError("تعداد واحد انبار در هر عدد باید عددی صحیح و دست‌کم ۱ باشد.")
        return v

    def validate_base_product(self, base):
        if base is None:
            return base
        store = self.context.get("store") or getattr(self.instance, "store", None)
        if store is not None and base.store_id != store.pk:
            raise serializers.ValidationError("کالای اصلی باید از همین فروشگاه باشد.")
        if self.instance and base.pk == self.instance.pk:
            raise serializers.ValidationError("کالا نمی‌تواند بستهٔ فروش خودش باشد.")
        if base.base_product_id:
            raise serializers.ValidationError("کالای اصلی خودش بستهٔ فروش یک کالای دیگر است؛ همان کالای اصلی انبار را انتخاب کنید.")
        return base

    def validate(self, attrs):
        base = attrs["base_product"] if "base_product" in attrs else getattr(self.instance, "base_product", None)
        # جدا کردن کالا از کالای اصلی: ضریب قبلی نباید روی موجودی خودش بنشیند
        if "base_product" in attrs and attrs["base_product"] is None and self.instance and self.instance.base_product_id and "base_qty" not in attrs:
            attrs["base_qty"] = 1
        if (attrs.get("base_qty") or 1) > 1 and self.instance and self.instance.pack_products.exists():
            raise serializers.ValidationError({"base_qty": "این کالا کالای اصلی بستهٔ فروش است و ضریب واحد ندارد."})
        if base and self.instance and self.instance.pack_products.exists():
            raise serializers.ValidationError({"base_product": "این کالا خودش کالای اصلی چند بستهٔ فروش است و نمی‌تواند بستهٔ فروش شود."})
        if base and self.instance and (self.instance.stock or 0) > 0 and not self.instance.base_product_id:
            raise serializers.ValidationError({"base_product": "این کالا موجودی دارد؛ ابتدا در «موجودی انبار» موجودی‌اش را صفر کنید (یا بستهٔ جدید بسازید)."})
        # کالای وزنی: قیمت مصرف‌کننده = قیمت هر کیلو × وزن (گرد‌شده به تومان)؛ قیمت فروش نباید از آن بیشتر باشد
        ppk = attrs["price_per_kg"] if "price_per_kg" in attrs else getattr(self.instance, "price_per_kg", None)
        wt = attrs["weight_kg"] if "weight_kg" in attrs else getattr(self.instance, "weight_kg", None)
        if bool(ppk) != bool(wt):
            raise serializers.ValidationError({"weight_kg": "قیمت هر کیلو و وزن را با هم وارد کنید (یا هر دو را خالی بگذارید)."})
        if ppk and wt:
            from decimal import ROUND_HALF_UP

            # قیمت مصرف‌کننده: اگر کاربر مستقیم فرستاده همان؛ وگرنه قیمت هر کیلو × وزن (گرد‌شده به تومان)
            explicit = attrs.get("old_price")
            list_price = explicit if explicit else int((Decimal(ppk) * wt / 10).to_integral_value(ROUND_HALF_UP)) * 10
            sale = attrs.get("price", getattr(self.instance, "price", None))
            if sale and sale > list_price:
                raise serializers.ValidationError({"price": "قیمت فروش نمی‌تواند از قیمت مصرف‌کننده بیشتر باشد؛ برای تخفیف، قیمت فروش را کمتر بگذارید."})
            attrs["old_price"] = list_price
            if not explicit:
                self._computed = {"old_price"}        # از قیمت وزنی محاسبه شده؛ نه از کلاینت
        price = attrs.get("price", getattr(self.instance, "price", None))
        if price == 0 and attrs.get("is_active", getattr(self.instance, "is_active", False)):
            raise serializers.ValidationError({"price": "کالا تا وقتی واحد فروش قیمت نگذاشته فعال نمی‌شود."})
        special = attrs.get("is_special", getattr(self.instance, "is_special", False))
        if special:
            price = attrs.get("price", getattr(self.instance, "price", None))
            old = attrs.get("old_price", getattr(self.instance, "old_price", None))
            if not old or not price or old <= price:
                raise serializers.ValidationError(
                    {"old_price": "برای تخفیف ویژه، قیمت اصلی باید از قیمت با تخفیف بیشتر باشد."})
        return attrs


class ShopCategoryViewSet(viewsets.ModelViewSet):
    """دسته‌های محصولات فروشگاهی.

    خواندن: دسته‌های مشترک + (برای مدیر و اعضای فروشگاه) دسته‌های اختصاصی فروشگاه خودشان؛ با ‎?store=<id>‎ دسته‌های یک فروشگاه.
    تغییر: مدیر کل → دسته‌های مشترک؛ مدیر فروشگاه و سرپرست فروش → فقط دسته‌های اختصاصی فروشگاه خودشان.
    """
    queryset = ShopCategory.objects.all()
    serializer_class = ShopCategorySerializer
    pagination_class = None

    def get_permissions(self):
        return [AllowAny()] if self.request.method in ("GET", "HEAD", "OPTIONS") else [IsAuthenticated()]

    def _manage_store(self):
        """فروشگاهی که کاربر در آن دسته می‌سازد؛ برای مدیر کل None (دسته مشترک)."""
        from . import staff

        u = self.request.user
        if u.role == Role.ADMIN:
            return None
        store = store_of(u)
        if not store or u.role != Role.STORE:
            raise PermissionDenied("تعریف دسته فقط با مدیر فروشگاه یا سرپرست فروش است.")
        unit = staff.unit_of(u, store)
        if unit != staff.MANAGER and not (unit == "sales" and staff.is_head(u)):
            raise PermissionDenied("تعریف دسته فقط با مدیر فروشگاه یا سرپرست فروش است.")
        return store

    def get_queryset(self):
        qs = ShopCategory.objects.all()
        u = self.request.user
        if self.request.method == "GET":
            if u.is_authenticated and u.role == Role.ADMIN:
                return qs
            ids = []
            if (sid := self.request.query_params.get("store", "")).isdigit():
                ids.append(int(sid))
            if u.is_authenticated and (mine := store_of(u)):
                ids.append(mine.pk)
            return qs.filter(Q(store__isnull=True) | Q(store_id__in=ids))
        store = self._manage_store()
        return qs.filter(store=store) if store else qs.filter(store__isnull=True)

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        if self.request.method not in ("GET", "HEAD", "OPTIONS"):
            ctx["store"] = self._manage_store()
        return ctx

    def list(self, request, *args, **kwargs):
        rows = list(self.filter_queryset(self.get_queryset()))
        counts = dict(ShopProduct.objects.filter(category__in=rows, archived_at__isnull=True).values_list("category").annotate(n=Count("pk")))
        return Response(ShopCategorySerializer(rows, many=True, context={**self.get_serializer_context(), "counts": counts}).data)

    def perform_create(self, serializer):
        serializer.save(store=self._manage_store())


class MyShopProductViewSet(ScopedModelViewSet):
    """مدیریت محصولات فروشگاه اینترنتی توسط خود فروشگاه (و نظارت سطوح بالاتر)."""

    queryset = ShopProduct.objects.select_related("store", "category", "base_product").filter(archived_at__isnull=True)
    serializer_class = ShopProductSerializer
    read_roles = ("governorate", "samt", "chamber", "union", "store")
    write_roles = ("store",)
    filterset_fields = ["category", "is_active", "is_available", "store", "is_special"]
    search_fields = ["name", "brand", "description"]

    def _my_store(self) -> Store:
        store = store_of(self.request.user)
        if not store:
            raise ValidationError({"detail": "ابتدا فروشگاه خود را ثبت کنید."})
        if store.status != Store.Status.ACTIVE:
            raise ValidationError({"detail": "فروشگاه شما هنوز فعال نشده است."})
        return store

    # فیلدهایی که هر واحد در فروشگاه ویژه می‌تواند بنویسد (مدیر: همه). خرید قیمت نمی‌گذارد و فروش موجودی/قفسه را دست نمی‌زند.
    UNIT_FIELDS = {
        "purchasing": {"category", "name", "description", "image", "unit", "brand", "sku", "min_stock", "shelf", "stock", "per_user_limit"},
        "sales": {"category", "name", "description", "image", "unit", "price", "old_price", "is_available", "is_active", "is_special",
                  "order", "per_user_limit", "price_per_kg", "weight_kg", "variant_group", "variant_label", "base_product", "base_qty", "needs_request"},
    }

    @staticmethod
    def _check_category(store, serializer):
        cat = serializer.validated_data.get("category")
        if cat is not None and cat.store_id not in (None, store.pk):
            raise ValidationError({"category": "این دسته مربوط به فروشگاه دیگری است."})

    @staticmethod
    def _check_base(store, serializer):
        base = serializer.validated_data.get("base_product")
        if base is not None and (base.store_id != store.pk or base.archived_at is not None or not store.is_featured):
            raise ValidationError({"base_product": "کالای اصلی باید از انبار همین فروشگاه ویژه باشد."})

    def _check_unit_fields(self, store, serializer, creating: bool):
        from . import staff

        if not store.is_featured:
            return
        # فرم‌های multipart: DRF چک‌باکس‌های ارسال‌نشده را False می‌کند؛ فیلدی که کلاینت نفرستاده نباید ذخیره یا بررسی شود
        data = self.request.data
        computed = getattr(serializer, "_computed", set())
        for key in [k for k in serializer.validated_data if k not in data and k not in computed]:
            serializer.validated_data.pop(key)
        unit = staff.unit_of(self.request.user, store)
        if unit == staff.MANAGER:
            return
        allowed = self.UNIT_FIELDS.get(unit)
        if not allowed:
            raise PermissionDenied("ثبت و ویرایش کالا با واحد خرید، واحد فروش یا مدیر فروشگاه است.")
        if unit == "sales" and creating:
            allowed = allowed | {"stock"}        # موجودی اولیه هنگام تعریف کالای تازه (در دفتر انبار «موجودی اولیه» ثبت می‌شود)؛ بعداً فقط با فاکتور خرید و انبارگردانی عوض می‌شود
        extra = set(serializer.validated_data) - allowed - computed
        if unit == "purchasing" and creating and serializer.validated_data.get("price") == 0:
            extra.discard("price")        # «بدون قیمت» یعنی قیمت‌گذاری با واحد فروش
        if extra:
            raise PermissionDenied("ویرایش این فیلدها در حوزه‌ی واحد شما نیست: " + "، ".join(sorted(extra)))
        if unit == "purchasing" and creating:
            serializer.validated_data["is_active"] = False        # تا قیمت‌گذاری واحد فروش پنهان می‌ماند
            serializer.validated_data.setdefault("price", 0)

    def perform_destroy(self, instance):
        from . import staff

        if instance.store.is_featured and staff.unit_of(self.request.user, instance.store) != staff.MANAGER:
            raise PermissionDenied("حذف کالا فقط با مدیر فروشگاه است.")
        if instance.store.is_featured:
            raise ValidationError({"detail": "حذف کالای فروشگاه ویژه از صفحه «موجودی انبار» (با ثبت دلیل) انجام می‌شود تا سابقه‌ی انبار از بین نرود."})
        super().perform_destroy(instance)

    def perform_create(self, serializer):
        store = self._my_store()
        self._check_category(store, serializer)
        self._check_base(store, serializer)
        self._check_unit_fields(store, serializer, True)
        # فروشگاه ویژه بدون تایید صمت عرضه می‌کند
        status = ShopProduct.Status.APPROVED if store.is_featured else ShopProduct.Status.PENDING
        # در فروشگاه ویژه موجودی اولیه به‌صورت «موجودی اولیه» در دفتر انبار ثبت می‌شود
        opening = serializer.validated_data.pop("stock", None) if store.is_featured else None
        if serializer.validated_data.get("base_product"):
            opening = None        # بستهٔ فروش موجودی خودش را ندارد
        elif store.is_featured and opening == 0:
            serializer.validated_data["stock"] = 0        # «۰» یعنی ناموجود، نه نامحدود
        product = self._save_in_scope(serializer, store=store, status=status)
        if opening:
            inventory.record(product.pk, opening, inventory.Kind.OPENING, note="موجودی اولیه", by=self.request.user)
            product.refresh_from_db()
        if not store.is_featured:
            self._notify_reviewers(product, "محصول جدید در انتظار تایید")
        elif not product.price:
            from . import staff

            staff.notify_units(store, ["sales"], "کالای جدید برای قیمت‌گذاری", f"«{product.name}» تعریف شد؛ قیمت‌گذاری و انتشار در سایت با شماست.",
                               "/panel/erp/inventory?status=unpriced", include_manager=False)

    def perform_update(self, serializer):
        serializer.validated_data.pop("store", None)
        self._check_category(serializer.instance.store, serializer)
        self._check_base(serializer.instance.store, serializer)
        self._check_unit_fields(serializer.instance.store, serializer, False)
        if serializer.instance.base_product_id or serializer.validated_data.get("base_product"):
            serializer.validated_data.pop("stock", None)        # بستهٔ فروش موجودی جدا ندارد
        # ویرایش نام یا قیمت، محصول را دوباره به صف تایید کارشناس صمت می‌برد
        instance = serializer.instance
        changed = any(
            f in serializer.validated_data and serializer.validated_data[f] != getattr(instance, f)
            for f in REVIEWABLE_FIELDS
        )
        reviewed = changed and not instance.store.is_featured
        new_stock = None
        if instance.store.is_featured and "stock" in serializer.validated_data:
            # تغییر موجودی در فروشگاه ویژه فقط از طریق دفتر انبار (تعدیل) انجام می‌شود
            from . import staff

            if staff.unit_of(self.request.user, instance.store) != staff.MANAGER and not staff.is_head(self.request.user):
                raise PermissionDenied("تغییر موجودی با سرپرست واحد یا مدیر فروشگاه است.")
            wanted = serializer.validated_data.pop("stock")
            if wanted is not None and wanted != instance.stock:
                new_stock = wanted
        extra = {"status": ShopProduct.Status.PENDING, "reviewed_at": None, "review_note": ""} if reviewed else {}
        product = self._save_in_scope(serializer, **extra)
        if new_stock is not None:
            kind = inventory.Kind.OPENING if instance.stock is None else inventory.Kind.ADJUST
            inventory.adjust(product, set_to=new_stock, kind=kind, note="ویرایش موجودی از فرم کالا", by=self.request.user)
            product.refresh_from_db()
        if reviewed:
            self._notify_reviewers(product, "تغییر قیمت/مشخصات محصول در انتظار تایید")

    def _notify_reviewers(self, product: ShopProduct, title: str) -> None:
        from apps.accounts.models import User

        union = product.store.union or product.store.covered_unions.first()
        if not union:
            return
        province = union.chamber.county.province_id
        reviewers = User.objects.filter(role=Role.SAMT, province_id=province)
        notify(reviewers, title,
               f"«{product.name}» از فروشگاه {product.store.name} — {product.price // 10:,} تومان",
               "/panel/other-prices")



def in_stock_only(qs):
    """کالای ناموجود از فهرست مشتری بیرون می‌رود و با موجود شدن (خرید، انبارگردانی، لغو سفارش) خودکار برمی‌گردد.
    ناموجود یعنی موجودی کمتر از واحد هر عدد (ضریب انبار)؛ موجودی خالی = نامحدود. کالای بستهٔ فروش از موجودی کالای اصلی سنجیده می‌شود."""
    from django.db.models import F, Q

    out = (Q(base_product__isnull=True, stock__isnull=False, stock__lt=F("base_qty"))
           | Q(base_product__isnull=False, base_product__stock__isnull=False, base_product__stock__lt=F("base_qty")))
    return qs.exclude(out)


@api_view(["GET"])
@permission_classes([AllowAny])
def public_shop(request, pk):
    """ویترین فروشگاه اینترنتی یک فروشگاه برای نمایش عمومی."""
    from .order_services import expire_unpaid_orders

    store = get_object_or_404(Store, pk=pk, status=Store.Status.ACTIVE)
    if store.is_featured:
        expire_unpaid_orders(store, limit=50)       # موجودی نگه‌داشته‌شده‌ی سفارش‌های رهاشده آزاد شود
    qs = store.shop_products.filter(
        is_active=True, status=ShopProduct.Status.APPROVED
    ).select_related("category", "store__union", "base_product").exclude(pack_products__isnull=False)   # کالای اصلی انبار که بستهٔ فروش دارد، مستقیم عرضه نمی‌شود
    qs = in_stock_only(qs)
    if (category := request.query_params.get("category", "")).isdigit():
        qs = qs.filter(category_id=int(category))
    if q := request.query_params.get("q"):
        qs = qs.filter(name__icontains=q[:80])
    if request.query_params.get("ordering") == "recent":      # «تازه‌ترین‌ها» برای نوار صفحهٔ اصلی
        qs = qs.filter(is_available=True).order_by("-created_at")
    limit = request.query_params.get("limit", "")
    cap = min(int(limit), 300) if limit.isdigit() and int(limit) > 0 else 300
    return Response(ShopProductSerializer(qs[:cap], many=True, context={"request": request}).data)


@api_view(["GET"])
@permission_classes([AllowAny])
def public_shop_products(request):
    """جستجوی محصولات فروشگاهی در میان همه فروشگاه‌های فعال (ویترین سراسری)."""
    from apps.core.pagination import Pagination

    qs = ShopProduct.objects.filter(
        is_active=True, is_available=True, status=ShopProduct.Status.APPROVED,
        store__status=Store.Status.ACTIVE,
    ).select_related("store__union", "category", "base_product").exclude(pack_products__isnull=False)
    qs = in_stock_only(qs)
    if (county := request.query_params.get("county", "")).isdigit():
        qs = stores_in_county(qs, int(county), prefix="store__")
    if (category := request.query_params.get("category", "")).isdigit():
        qs = qs.filter(category_id=int(category))
    if q := request.query_params.get("q"):
        qs = qs.filter(name__icontains=q[:80])
    ordering = {"price": "price", "-price": "-price", "recent": "-created_at"}.get(
        request.query_params.get("ordering"), "-created_at"
    )
    paginator = Pagination()
    page = paginator.paginate_queryset(qs.order_by(ordering), request)
    return paginator.get_paginated_response(ShopProductSerializer(page, many=True, context={"request": request}).data)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def my_shop_summary(request):
    """خلاصه وضعیت فروشگاه اینترنتی برای داشبورد فروشگاه."""
    store = store_of(request.user)
    if not store:
        return Response({"total": 0, "available": 0, "hidden": 0})
    qs = store.shop_products.all()
    return Response({
        "total": qs.count(),
        "available": qs.filter(is_active=True, is_available=True,
                               status=ShopProduct.Status.APPROVED).count(),
        "hidden": qs.filter(is_active=False).count(),
        "pending": qs.filter(status=ShopProduct.Status.PENDING).count(),
        "rejected": qs.filter(status=ShopProduct.Status.REJECTED).count(),
    })


class ShopPriceReviewViewSet(ScopedModelViewSet):
    """کارتابل «نرخ سایر کالاها» — بررسی و تایید قیمت کالاهای غیراساسی توسط اداره صمت.

    کالای اساسی حداکثر قیمت اتحادیه/صمت دارد و در apps.market بررسی می‌شود؛ اینجا قیمت را
    خود فروشگاه آزادانه می‌گذارد و فقط پس از تایید کارشناس صمت به مردم نمایش داده می‌شود.
    """
    union_section = "other_prices"

    queryset = ShopProduct.objects.select_related("store__union__chamber__county", "category", "reviewed_by")
    serializer_class = ShopProductSerializer
    read_roles = ("samt", "governorate", "chamber", "union")
    write_roles = ("samt",)
    http_method_names = ["get", "post", "head", "options"]
    filterset_fields = ["status", "store", "category", "store__union", "is_special"]
    search_fields = ["name", "brand", "store__name"]
    ordering_fields = ["created_at", "price"]

    def _review(self, request, approve: bool):
        product = self.get_object()
        note = str(request.data.get("note") or "").strip()[:300]
        if not approve and not note:
            raise ValidationError({"note": "برای رد قیمت، دلیل را بنویسید."})
        if request.user.role not in SHOP_REVIEWER_ROLES:
            raise ValidationError({"detail": "تایید نرخ سایر کالاها بر عهده کارشناس اداره صمت است."})

        with transaction.atomic():
            product.status = ShopProduct.Status.APPROVED if approve else ShopProduct.Status.REJECTED
            product.reviewed_by = request.user
            product.reviewed_at = timezone.now()
            product.review_note = note
            product.save(update_fields=["status", "reviewed_by", "reviewed_at", "review_note", "updated_at"])

        verb = "تایید شد و در صفحه فروشگاه نمایش داده می‌شود" if approve else "رد شد"
        notify([product.store.owner], f"قیمت «{product.name}» {verb}", note, "/panel/my-shop")
        return Response(self.get_serializer(product).data)

    @action(detail=True, methods=["post"])
    def approve(self, request, pk=None):
        """تایید قیمت/محصول «سایر کالاها» توسط کارشناس صمت؛ پس از آن در ویترین عمومی دیده می‌شود و مالک اعلان می‌گیرد."""
        return self._review(request, True)

    @action(detail=True, methods=["post"])
    def reject(self, request, pk=None):
        """رد محصول (با دلیل)؛ مالک اعلان می‌گیرد و می‌تواند اصلاح و دوباره ارسال کند."""
        return self._review(request, False)

    @action(detail=False, methods=["get"])
    def summary(self, request):
        """شمار محصولات در انتظار/تاییدشده/ردشده برای نشان کارتابل."""
        qs = self.filter_queryset(self.get_queryset())
        return Response({
            "pending": qs.filter(status=ShopProduct.Status.PENDING).count(),
            "approved": qs.filter(status=ShopProduct.Status.APPROVED).count(),
            "rejected": qs.filter(status=ShopProduct.Status.REJECTED).count(),
        })


class SpecialOfferSerializer(serializers.ModelSerializer):
    """کارت محصول تخفیف ویژه برای صفحه عمومی، همراه با مشخصات فروشگاه."""

    unit_display = serializers.CharField(source="get_unit_display", read_only=True)
    discount_percent = serializers.IntegerField(read_only=True)
    store = serializers.SerializerMethodField()

    class Meta:
        model = ShopProduct
        fields = ["id", "name", "description", "image", "brand", "price", "old_price", "discount_percent",
                  "unit_display", "is_available", "store"]

    def get_store(self, p):
        s = p.store
        return {"id": s.pk, "name": s.name, "address": s.address, "phone": s.phone,
                "lat": s.lat, "lng": s.lng}


@api_view(["GET"])
@permission_classes([AllowAny])
def public_special_offers(request):
    """«تخفیفات فروشگاه‌ها»: محصولات تخفیف ویژه تاییدشده، بیشترین تخفیف اول."""
    from django.db.models import ExpressionWrapper, F, FloatField

    from apps.core.pagination import Pagination

    qs = (
        ShopProduct.objects.filter(
            is_special=True, is_active=True, status=ShopProduct.Status.APPROVED,
            store__status=Store.Status.ACTIVE, old_price__gt=F("price"),
        )
        .select_related("store", "base_product")
        .annotate(off=ExpressionWrapper((F("old_price") - F("price")) * 1.0 / F("old_price"), output_field=FloatField()))
    )
    qs = in_stock_only(qs)
    if (county := request.query_params.get("county", "")).isdigit():
        qs = stores_in_county(qs, int(county), prefix="store__")
    if q := request.query_params.get("q"):
        qs = qs.filter(name__icontains=q[:80])
    ordering = {"price": "price", "recent": "-created_at"}.get(request.query_params.get("ordering"), "-off")
    paginator = Pagination()
    page = paginator.paginate_queryset(qs.order_by(ordering, "-created_at"), request)
    return paginator.get_paginated_response(SpecialOfferSerializer(page, many=True, context={"request": request}).data)


# ───────────────────────── فروشگاه ویژه و بسته‌های پیشنهادی ─────────────────────────


class BundleItemSerializer(serializers.Serializer):
    product = serializers.IntegerField(source="product_id")
    quantity = serializers.IntegerField(min_value=1, max_value=99, default=1)
    name = serializers.CharField(source="product.name", read_only=True)
    image = serializers.SerializerMethodField()
    price = serializers.IntegerField(source="product.price", read_only=True)
    list_price = serializers.SerializerMethodField()
    unit_display = serializers.CharField(source="product.get_unit_display", read_only=True)

    def get_list_price(self, it):
        return max(it.product.old_price or 0, it.product.price)

    def get_image(self, it):
        return it.product.image.url if it.product.image else None


class ShopBundleSerializer(serializers.ModelSerializer):
    items = BundleItemSerializer(many=True)
    items_total = serializers.SerializerMethodField()
    list_total = serializers.SerializerMethodField()
    discount_percent = serializers.SerializerMethodField()
    sold_out = serializers.SerializerMethodField()
    hidden_reason = serializers.SerializerMethodField()

    class Meta:
        model = ShopBundle
        fields = ["id", "store", "title", "description", "image", "price", "order", "is_active",
                  "items", "items_total", "list_total", "discount_percent", "sold_out", "hidden_reason"]
        read_only_fields = ["store"]

    def get_hidden_reason(self, b):
        """چرا این بسته در سایت دیده نمی‌شود (خالی = نمایش داده می‌شود)."""
        if not b.is_active:
            return "بسته پنهان است."
        bad = [i.product.name for i in b.items.all() if not i.product.is_public]
        if bad:
            return "این کالاها در فروشگاه نمایش داده نمی‌شوند و بسته را هم پنهان کرده‌اند: " + "، ".join(bad)
        return ""

    def get_items_total(self, b):
        return sum(i.product.price * i.quantity for i in b.items.all())

    def get_list_total(self, b):
        return sum(max(i.product.old_price or 0, i.product.price) * i.quantity for i in b.items.all())

    def get_discount_percent(self, b):
        total = self.get_items_total(b)
        return round((total - b.price) / total * 100) if total > b.price else None

    def get_sold_out(self, b):
        return any(i.product.sold_out or not i.product.is_available or (
            i.product.available_units is not None and i.product.available_units < i.quantity) for i in b.items.all())

    def to_internal_value(self, data):
        # در درخواست multipart (همراه تصویر) اقلام به‌صورت رشته JSON می‌آید
        raw = data.get("items") if hasattr(data, "get") else None
        if isinstance(raw, str):
            try:
                data = {**{k: data.get(k) for k in data}, "items": json.loads(raw)}
            except ValueError:
                raise serializers.ValidationError({"items": "فهرست کالاهای بسته نامعتبر است."})
        return super().to_internal_value(data)

    def validate_price(self, v):
        if v < 1000:
            raise serializers.ValidationError("قیمت بسته باید دست‌کم ۱۰۰ تومان باشد.")
        return v

    def _check_items(self, items):
        store = self.context["store"]
        if not items:
            raise serializers.ValidationError({"items": "دست‌کم یک کالا به بسته اضافه کنید."})
        ids = [i["product_id"] for i in items]
        if len(set(ids)) != len(ids):
            raise serializers.ValidationError({"items": "یک کالا را فقط یک بار در بسته بیاورید."})
        found = {p.pk: p for p in ShopProduct.objects.filter(pk__in=ids, store=store)}
        if set(ids) - set(found):
            raise serializers.ValidationError({"items": "همه کالاهای بسته باید از همین فروشگاه باشند."})
        hidden = [p.name for p in found.values() if not p.is_public]
        if hidden:
            # بسته‌ای که کالای پنهان دارد هرگز در سایت دیده نمی‌شود؛ پس همان لحظه‌ی ذخیره هشدار می‌دهیم
            raise serializers.ValidationError({"items": "این کالاها در فروشگاه نمایش داده نمی‌شوند (پنهان یا تاییدنشده)؛ اول آن‌ها را نمایش بدهید: " + "، ".join(hidden)})

    def _set_items(self, bundle, items):
        bundle.items.all().delete()
        ShopBundleItem.objects.bulk_create(
            ShopBundleItem(bundle=bundle, product_id=i["product_id"], quantity=i.get("quantity", 1)) for i in items
        )

    def create(self, validated):
        items = validated.pop("items", [])
        self._check_items(items)
        with transaction.atomic():
            bundle = ShopBundle.objects.create(store=self.context["store"], **validated)
            self._set_items(bundle, items)
        return bundle

    def update(self, instance, validated):
        items = validated.pop("items", None)
        if items is not None:
            self._check_items(items)
        with transaction.atomic():
            for k, v in validated.items():
                setattr(instance, k, v)
            instance.save()
            if items is not None:
                self._set_items(instance, items)
        return instance


class ShopBundleViewSet(ScopedModelViewSet):
    """مدیریت بسته‌های پیشنهادی توسط فروشگاه."""

    queryset = ShopBundle.objects.select_related("store").prefetch_related("items__product")
    serializer_class = ShopBundleSerializer
    read_roles = ("admin", "store")
    write_roles = ("store",)
    pagination_class = None

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        from . import staff

        staff.gate(request, read=("catalog.read",), write=("catalog.pricing",))        # بسته‌های تخفیفی را واحد فروش می‌سازد

    def _store(self):
        store = store_of(self.request.user)
        if not store or store.status != Store.Status.ACTIVE:
            raise ValidationError({"detail": "فروشگاه فعالی برای شما ثبت نشده است."})
        return store

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        if self.request.method in ("POST", "PUT", "PATCH"):
            if self.kwargs.get("pk"):
                ctx["store"] = self.get_object().store
            elif self.request.user.role == Role.STORE:
                ctx["store"] = self._store()
            else:
                raise ValidationError({"detail": "بسته پیشنهادی را فقط مالک فروشگاه می‌سازد."})
        return ctx

    def perform_create(self, serializer):
        serializer.save()


@api_view(["GET"])
@permission_classes([AllowAny])
def public_featured_store(request):
    """فروشگاه ویژه‌ای که دکمه «طرح ویژه تخفیف» صفحه اصلی به آن می‌رود (نبودن = دکمه نمایش داده نشود)."""
    s = Store.objects.filter(is_featured=True, status=Store.Status.ACTIVE).order_by("-created_at").first()
    if not s:
        return Response(None)
    return Response({"id": s.pk, "name": s.name})


@api_view(["GET"])
@permission_classes([AllowAny])
def public_bundles(request, pk):
    """بسته‌های پیشنهادی فعال یک فروشگاه؛ بسته‌ای که یکی از کالاهایش دیگر عمومی نیست نمایش داده نمی‌شود."""
    store = get_object_or_404(Store, pk=pk, status=Store.Status.ACTIVE)
    qs = store.bundles.filter(is_active=True).prefetch_related("items__product")
    # بسته‌ای که یکی از کالاهایش دیگر عرضه نمی‌شود، نمایش داده نمی‌شود
    rows = [b for b in qs if all(i.product.is_public for i in b.items.all())]
    return Response(ShopBundleSerializer(rows, many=True, context={"request": request}).data)
