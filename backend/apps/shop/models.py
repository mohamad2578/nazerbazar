"""فروشگاه اینترنتی فروشگاه‌ها.

این ماژول با «کالاهای اساسی» فرق دارد:
  • کالای اساسی را اتحادیه تعریف و حداکثر قیمت می‌گذارد و فروشگاه فقط مجاز است
    برابر حداکثر قیمت یا حداکثر ۲۰٪ کمتر قیمت بدهد (apps.market).
  • اینجا فروشگاه محصولات خودش را تعریف می‌کند و قیمت را خودش تعیین می‌کند؛
    هیچ سقف/کف نرخی اعمال نمی‌شود. یک ابزار تشویقی برای عضویت فروشندگان است.
"""
from django.conf import settings
from django.db import models

from apps.core.models import TimeStamped


class ShopCategory(TimeStamped):
    """دسته‌بندی محصولات فروشگاه‌های اینترنتی.

    store خالی = دسته‌ی مشترک (فقط مدیر کل سامانه می‌سازد)؛ store پرشده = دسته‌ی اختصاصی همان فروشگاه
    (مدیر فروشگاه و سرپرست فروش می‌سازند و فقط در همان فروشگاه دیده می‌شود).
    """

    name = models.CharField("عنوان", max_length=100)
    icon = models.CharField("آیکن", max_length=40, blank=True)
    order = models.PositiveSmallIntegerField("ترتیب", default=0)
    store = models.ForeignKey("orgs.Store", null=True, blank=True, on_delete=models.CASCADE, related_name="shop_categories",
                              verbose_name="فروشگاه (خالی = مشترک)")

    class Meta:
        verbose_name = "دسته محصولات فروشگاهی"
        verbose_name_plural = "دسته‌های محصولات فروشگاهی"
        ordering = ["order", "name"]
        constraints = [
            models.UniqueConstraint(fields=["name"], condition=models.Q(store__isnull=True), name="uniq_shopcat_global_name"),
            models.UniqueConstraint(fields=["store", "name"], condition=models.Q(store__isnull=False), name="uniq_shopcat_store_name"),
        ]

    def __str__(self):
        return self.name


class ShopProduct(TimeStamped):
    """محصول اختصاصی یک فروشگاه (کالای غیراساسی)؛ قیمت آزاد است اما پیش از نمایش
    عمومی باید کارشناس اداره صمت آن را تایید کند."""

    class Status(models.TextChoices):
        PENDING = "pending", "در انتظار تایید صمت"
        APPROVED = "approved", "تاییدشده"
        REJECTED = "rejected", "رد شده"

    class Unit(models.TextChoices):
        PIECE = "piece", "عدد"
        KG = "kg", "کیلوگرم"
        GRAM = "g", "گرم"
        PACK = "pack", "بسته"
        LITER = "l", "لیتر"
        METER = "m", "متر"
        SERVICE = "service", "خدمت"

    store = models.ForeignKey(
        "orgs.Store", on_delete=models.CASCADE, related_name="shop_products", verbose_name="فروشگاه"
    )
    category = models.ForeignKey(
        ShopCategory, null=True, blank=True, on_delete=models.SET_NULL,
        related_name="products", verbose_name="دسته",
    )
    name = models.CharField("نام محصول", max_length=200)
    description = models.TextField("توضیحات", blank=True)
    image = models.ImageField("تصویر", upload_to="shop/%Y/%m/", blank=True)
    price = models.PositiveBigIntegerField("قیمت (ریال)")
    old_price = models.PositiveBigIntegerField(
        "قیمت پیش از تخفیف (ریال)", null=True, blank=True,
        help_text="در صورت تکمیل، به‌صورت خط‌خورده و با درصد تخفیف نمایش داده می‌شود",
    )
    unit = models.CharField("واحد", max_length=10, choices=Unit.choices, default=Unit.PIECE)
    brand = models.CharField("برند/تولیدکننده", max_length=120, blank=True)
    is_available = models.BooleanField("موجود", default=True, db_index=True)
    is_active = models.BooleanField("نمایش در فروشگاه", default=True, db_index=True)
    order = models.PositiveSmallIntegerField("ترتیب نمایش", default=0)
    # «تخفیف ویژه»: محصولی که فروشگاه با قیمت اصلی و درصد تخفیف تعریف کرده و در صفحه
    # عمومی «تخفیفات فروشگاه‌ها» نمایش داده می‌شود (پس از تایید اداره صمت)
    is_special = models.BooleanField("تخفیف ویژه", default=False, db_index=True)
    # موجودی و سقف خرید (فروشگاه ویژه): موجودی به مشتری نمایش داده نمی‌شود؛ فقط وقتی تمام شد خرید بسته می‌شود
    stock = models.PositiveIntegerField("موجودی انبار", null=True, blank=True,
                                        help_text="خالی = نامحدود؛ با هر خرید کم می‌شود و با صفر شدن، خرید بسته می‌شود")
    # «حذف» کالای فروشگاه ویژه: اگر سابقه‌ای (خرید/سفارش/حرکت انبار) دارد پاک نمی‌شود و فقط از انبار و فرم‌ها بیرون می‌رود
    archived_at = models.DateTimeField("زمان حذف از انبار", null=True, blank=True, db_index=True)
    per_user_limit = models.PositiveSmallIntegerField("سقف خرید هر کاربر", null=True, blank=True,
                                                      help_text="خالی = بدون سقف؛ حداکثر تعدادی که هر کاربر می‌تواند بخرد")
    # انبارداری: قیمت تمام‌شده (میانگین موزون خریدها)، کد کالا، حد سفارش مجدد و محل قفسه
    cost_price = models.PositiveBigIntegerField("قیمت تمام‌شده واحد (ریال)", default=0)
    # کالای وزنی (برنج، شکر، حبوبات…): قیمت هر کیلو × وزن بسته = قیمت مصرف‌کننده؛ قیمت فروش همان قیمت با تخفیف است
    price_per_kg = models.PositiveBigIntegerField("قیمت هر کیلوگرم (ریال)", null=True, blank=True)
    weight_kg = models.DecimalField("وزن بسته (کیلوگرم)", max_digits=8, decimal_places=3, null=True, blank=True)
    # گروه وزن‌ها: چند وزن یک کالا (مثلا مرغ منجمد ۱، ۲ و ۳ کیلویی) هر کدام یک محصول مستقل با موجودی/فاکتور/سفارش خودش‌اند؛
    # این دو فیلد فقط برای نمایش در ویترین است (یک کارت با انتخاب وزن). گروه خالی = محصول تکی.
    variant_group = models.CharField("گروه وزن‌ها", max_length=40, blank=True, db_index=True)
    variant_label = models.CharField("برچسب وزن", max_length=40, blank=True)
    # «بستهٔ فروش»: کالایی که موجودی ندارد و از موجودی «کالای اصلی» (مثلا برنج به کیلو) کم می‌شود؛ هر عدد = base_qty واحد انبار.
    # خرید و انبار به کیلو، فروش به کیسهٔ ۱۰ کیلویی: قیمت تمام‌شدهٔ هر کیسه = قیمت تمام‌شدهٔ کیلو × base_qty
    base_product = models.ForeignKey("self", null=True, blank=True, on_delete=models.PROTECT, related_name="pack_products",
                                     verbose_name="کالای اصلی انبار")
    base_qty = models.PositiveIntegerField("واحد انبار در هر عدد", default=1)
    sku = models.CharField("کد کالا / بارکد", max_length=40, blank=True)
    stock_group = models.ForeignKey("shop.StockGroup", null=True, blank=True, on_delete=models.SET_NULL, related_name="products",
                                    verbose_name="گروه انبار")      # حد سفارش به‌جای کالا برای مجموع گروه سنجیده می‌شود
    min_stock = models.PositiveIntegerField("حد سفارش مجدد", default=0, help_text="با رسیدن موجودی به این عدد هشدار کمبود داده می‌شود")
    shelf = models.CharField("محل قفسه", max_length=40, blank=True)
    # کالای نیازمند «درخواست خرید» (مثل لاستیک): مشتری اول فرم و مدارک را ثبت می‌کند، واحد فروش تایید می‌کند و بعد می‌تواند بخرد
    needs_request = models.BooleanField("نیازمند ثبت درخواست", default=False)

    status = models.CharField("وضعیت تایید", max_length=10, choices=Status.choices,
                              default=Status.PENDING, db_index=True)
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True,
                                    on_delete=models.SET_NULL, related_name="+", verbose_name="بررسی‌کننده")
    reviewed_at = models.DateTimeField("زمان بررسی", null=True, blank=True)
    review_note = models.CharField("توضیح بررسی", max_length=300, blank=True)

    SCOPE = {
        "province": ("store__union__chamber__county__province", "store__covered_unions__chamber__county__province"),
        "chamber": ("store__union__chamber", "store__covered_unions__chamber"),
        "union": ("store__union", "store__covered_unions"),
        "store": "store",
    }

    class Meta:
        verbose_name = "محصول فروشگاه"
        verbose_name_plural = "محصولات فروشگاه‌ها"
        ordering = ["order", "-created_at"]
        indexes = [models.Index(fields=["store", "is_active", "is_available", "status"])]

    def save(self, *args, **kwargs):
        # عکس تازه‌آپلودشده: مربع سفید، WebP و حداکثر ۱۰۰۰ پیکسل (سبک‌تر و یک‌شکل در ویترین)
        if self.image and not getattr(self.image, "_committed", True):
            from apps.cms.models import optimize_image

            self.image = optimize_image(self.image, max_side=1000, quality=82, square=True)
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.name} ({self.store.name})"

    @property
    def stock_owner(self) -> "ShopProduct":
        """کالایی که موجودی و قیمت تمام‌شدهٔ این کالا در آن نگه داشته می‌شود (خودش، یا کالای اصلی برای بستهٔ فروش)."""
        return self.base_product if self.base_product_id else self

    @property
    def stock_factor(self) -> int:
        """هر عدد فروخته‌شده چند «واحد انبار» کم می‌کند. بستهٔ فروش: واحدهای کالای اصلی؛ کالای مستقل کیلویی (مثلا برنج ۱۰ کیلویی که
        موجودی و قیمت خریدش به کیلو است ولی قیمت فروشش برای کیسه): همان base_qty خودش (۱ = موجودی به تعداد فروش)."""
        return max(1, self.base_qty)

    @property
    def available_units(self):
        """تعداد قابل فروش (None = نامحدود). برای بستهٔ فروش: موجودی کالای اصلی ÷ واحد هر بسته، رو به پایین."""
        owner = self.stock_owner
        if owner.stock is None:
            return None
        return owner.stock // self.stock_factor

    @property
    def unit_cost(self) -> int:
        """قیمت تمام‌شدهٔ هر عدد قابل فروش (ریال)."""
        return self.stock_owner.cost_price * self.stock_factor

    @property
    def sold_out(self) -> bool:
        av = self.available_units
        return av is not None and av <= 0

    @property
    def is_public(self) -> bool:
        """فقط محصول تاییدشده و فعال به مردم نمایش داده می‌شود."""
        return self.status == self.Status.APPROVED and self.is_active

    @property
    def discount_percent(self):
        if not self.old_price or self.old_price <= self.price:
            return None
        return round((self.old_price - self.price) / self.old_price * 100)


from .commerce import Courier, Payment, PurchaseRequest, ShopBundle, ShopBundleItem, UserAddress, Wallet, WalletRefund, WalletTx  # noqa: E402,F401
from .erp import (  # noqa: E402,F401
    Coupon, CourierSettlement, CustomerNote, DeliveryClosure, DeliveryWindow, Expense, StockGroup, StockLot, PurchaseInvoice, PurchaseItem, StockMovement, StoreSettings, Supplier,
    StoreStaff, SupplierPayment,
)
from .orders import Order, OrderEvent, OrderItem  # noqa: E402,F401  (ثبت مدل‌ها در اپ)
