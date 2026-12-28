"""بسته‌های پیشنهادی، کیف پول، پرداخت اینترنتی و نشانی‌های تحویل مشتری."""
from django.conf import settings
from django.db import models

from apps.core.models import TimeStamped


class ShopBundle(TimeStamped):
    """بسته پیشنهادی: چند کالای یک فروشگاه که با قیمت یکجا عرضه می‌شود (مثلا برنج + گوشت + مرغ)."""

    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="bundles", verbose_name="فروشگاه")
    title = models.CharField("عنوان بسته", max_length=150)
    description = models.CharField("توضیح", max_length=300, blank=True)
    image = models.ImageField("تصویر", upload_to="bundles/", blank=True)
    price = models.PositiveBigIntegerField("قیمت بسته (ریال)")
    order = models.PositiveSmallIntegerField("الویت نمایش", default=0)
    is_active = models.BooleanField("نمایش", default=True, db_index=True)

    SCOPE = {"store": "store"}

    class Meta:
        verbose_name = "بسته پیشنهادی"
        verbose_name_plural = "بسته‌های پیشنهادی"
        ordering = ["order", "-created_at"]

    def __str__(self):
        return self.title


class ShopBundleItem(models.Model):
    bundle = models.ForeignKey(ShopBundle, on_delete=models.CASCADE, related_name="items")
    product = models.ForeignKey("shop.ShopProduct", on_delete=models.CASCADE, related_name="bundle_items")
    quantity = models.PositiveSmallIntegerField("تعداد", default=1)

    class Meta:
        unique_together = [("bundle", "product")]


class Wallet(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="wallet")
    balance = models.PositiveBigIntegerField("موجودی (ریال)", default=0)

    class Meta:
        verbose_name = "کیف پول"
        verbose_name_plural = "کیف پول‌ها"


class WalletTx(models.Model):
    class Kind(models.TextChoices):
        TOPUP = "topup", "شارژ"
        ORDER = "order", "پرداخت سفارش"
        REFUND = "refund", "بازگشت وجه"
        ADMIN = "admin", "اعتبار هدیه/اصلاح مدیر"
        WITHDRAW = "withdraw", "برداشت (بازگشت به حساب مشتری)"

    wallet = models.ForeignKey(Wallet, on_delete=models.CASCADE, related_name="txs")
    amount = models.BigIntegerField("مبلغ (ریال؛ منفی = برداشت)")
    balance_after = models.PositiveBigIntegerField()
    kind = models.CharField(max_length=10, choices=Kind.choices)
    note = models.CharField(max_length=200, blank=True)
    order = models.ForeignKey("shop.Order", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]


class WalletRefund(TimeStamped):
    """بازگشت پول کیف پول به حساب بانکی مشتری، به درخواست او و با ثبت سرپرست فروش.
    هنگام ثبت، مبلغ فوری از کیف پول کم می‌شود (نگهداری)؛ پس از واریز بانکی «پرداخت‌شده» می‌شود یا با لغو به کیف پول برمی‌گردد."""

    class Status(models.TextChoices):
        PENDING = "pending", "در انتظار واریز"
        PAID = "paid", "واریز شد"
        CANCELED = "canceled", "لغو شد"

    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="wallet_refunds")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="wallet_refunds")
    amount = models.PositiveBigIntegerField("مبلغ (ریال)")
    destination = models.CharField("شماره شبا یا کارت مقصد", max_length=60)
    reason = models.CharField("علت/توضیح", max_length=200, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING, db_index=True)
    tracking_code = models.CharField("کد پیگیری واریز", max_length=60, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    processed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    processed_at = models.DateTimeField(null=True, blank=True)

    SCOPE = {"store": "store"}

    class Meta:
        verbose_name = "بازگشت وجه کیف پول"
        verbose_name_plural = "بازگشت وجه کیف پول"
        ordering = ["-created_at", "-id"]


class Payment(models.Model):
    """یک تراکنش درگاه پرداخت اینترنتی (پرداخت سفارش یا شارژ کیف پول)."""

    class Purpose(models.TextChoices):
        ORDER = "order", "سفارش"
        WALLET = "wallet", "شارژ کیف پول"

    class Status(models.TextChoices):
        PENDING = "pending", "در انتظار پرداخت"
        PAID = "paid", "پرداخت‌شده"
        FAILED = "failed", "ناموفق"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="payments")
    purpose = models.CharField(max_length=10, choices=Purpose.choices)
    order = models.ForeignKey("shop.Order", null=True, blank=True, on_delete=models.PROTECT, related_name="payments")
    amount = models.PositiveBigIntegerField("مبلغ (ریال)")
    store = models.ForeignKey("orgs.Store", null=True, blank=True, on_delete=models.SET_NULL, related_name="payments")
    gateway = models.CharField(max_length=20)
    merchant = models.CharField(max_length=64, blank=True)       # فقط برای درگاه اختصاصی فروشگاه
    sandbox = models.BooleanField(default=False)
    authority = models.CharField(max_length=64, blank=True, db_index=True)
    ref_id = models.CharField(max_length=64, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING, db_index=True)
    detail = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    paid_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]


class Courier(TimeStamped):
    """پیک یک فروشگاه؛ با همان شماره موبایل (کد پیامکی) وارد اپلیکیشن پیک می‌شود."""

    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="couriers", verbose_name="فروشگاه")
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="courier_profile")
    is_active = models.BooleanField("فعال", default=True)
    is_online = models.BooleanField("آنلاین (آماده دریافت سفارش)", default=True)
    fee_per_delivery = models.PositiveBigIntegerField("کارمزد هر تحویل (ریال)", default=0)

    SCOPE = {"store": "store"}

    class Meta:
        verbose_name = "پیک"
        verbose_name_plural = "پیک‌ها"
        ordering = ["-is_active", "user__first_name", "id"]

    def __str__(self):
        return self.user.full_name or self.user.mobile


class UserAddress(TimeStamped):
    """نشانی‌های ذخیره‌شده مشتری برای ارسال با پیک."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="addresses")
    title = models.CharField("عنوان", max_length=60, help_text="مثلا خانه، محل کار")
    address = models.CharField("نشانی", max_length=300)
    receiver_phone = models.CharField("تلفن تحویل‌گیرنده", max_length=15, blank=True)
    lat = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    lng = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    is_default = models.BooleanField("پیش‌فرض", default=False)

    class Meta:
        verbose_name = "نشانی مشتری"
        verbose_name_plural = "نشانی‌های مشتریان"
        ordering = ["-is_default", "-created_at"]


def _doc_path(instance, filename):
    """مدارک هویتی با نام تصادفی ذخیره می‌شوند و فقط از راه API احرازشده خوانده می‌شوند (nginx مسیر request_docs را می‌بندد)."""
    import uuid

    return f"request_docs/{uuid.uuid4().hex}.webp"


class PurchaseRequest(TimeStamped):
    """درخواست خرید کالای نیازمند مدارک (مثل لاستیک): فرم مشتری ← بررسی واحد فروش ← تایید و خرید عادی از سبد."""

    class Status(models.TextChoices):
        PENDING = "pending", "در انتظار بررسی"
        APPROVED = "approved", "تایید شد"
        REJECTED = "rejected", "رد شد"
        ORDERED = "ordered", "سفارش ثبت شد"
        CANCELED = "canceled", "لغو شد"

    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="purchase_requests", verbose_name="فروشگاه")
    product = models.ForeignKey("shop.ShopProduct", on_delete=models.PROTECT, related_name="purchase_requests", verbose_name="کالا")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="purchase_requests", verbose_name="مشتری")
    quantity = models.PositiveSmallIntegerField("تعداد", default=1)
    status = models.CharField("وضعیت", max_length=10, choices=Status.choices, default=Status.PENDING, db_index=True)
    # اطلاعات فردی و تماس
    first_name = models.CharField("نام", max_length=60)
    last_name = models.CharField("نام خانوادگی", max_length=60)
    national_id = models.CharField("کد ملی", max_length=10)
    mobile = models.CharField("موبایل", max_length=11)
    phone = models.CharField("تلفن", max_length=15, blank=True)
    email = models.CharField("ایمیل", max_length=100, blank=True)
    # نشانی تحویل
    province = models.CharField("استان", max_length=60)
    county = models.CharField("شهرستان", max_length=60)
    postal_code = models.CharField("کدپستی", max_length=10)
    address = models.CharField("نشانی", max_length=300)
    # خودرو
    car_maker = models.CharField("خودروساز", max_length=60)
    car_model = models.CharField("خودرو", max_length=60)
    plate_1 = models.CharField("پلاک (دو رقم)", max_length=2)
    plate_letter = models.CharField("پلاک (حرف)", max_length=4)
    plate_3 = models.CharField("پلاک (سه رقم)", max_length=3)
    plate_region = models.CharField("پلاک (ایران)", max_length=2)
    engine_no = models.CharField("شماره موتور", max_length=40)
    chassis_no = models.CharField("شماره شاسی", max_length=40)
    vin = models.CharField("شماره شناسایی خودرو (VIN)", max_length=40)
    green_card_no = models.CharField("شماره برگ سبز", max_length=40)
    # مدارک
    doc_national_front = models.FileField("کارت ملی", upload_to=_doc_path)
    doc_national_back = models.FileField("پشت کارت ملی", upload_to=_doc_path)
    doc_car_front = models.FileField("کارت خودرو", upload_to=_doc_path)
    doc_car_back = models.FileField("پشت کارت خودرو", upload_to=_doc_path)
    # بررسی
    review_note = models.CharField("توضیح واحد فروش", max_length=300, blank=True)
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+", verbose_name="بررسی‌کننده")
    reviewed_at = models.DateTimeField("زمان بررسی", null=True, blank=True)
    order = models.ForeignKey("shop.Order", null=True, blank=True, on_delete=models.SET_NULL, related_name="purchase_requests", verbose_name="سفارش")

    DOC_FIELDS = {"national_front": "doc_national_front", "national_back": "doc_national_back",
                  "car_front": "doc_car_front", "car_back": "doc_car_back"}
    SCOPE = {"store": "store"}

    class Meta:
        verbose_name = "درخواست خرید"
        verbose_name_plural = "درخواست‌های خرید"
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.first_name} {self.last_name} — {self.product_id}"
