"""انبارداری، حسابداری و فاکتور فروشگاه ویژه.

همه داده‌ها به یک فروشگاه (store) وابسته‌اند و فقط مالک همان فروشگاه ویژه به آن‌ها دسترسی دارد.
مبلغ‌ها همه به ریال ذخیره می‌شوند.
"""
from django.conf import settings
from django.db import models

from apps.core.models import TimeStamped


class StoreSettings(TimeStamped):
    """تنظیمات مالی، فاکتور و درگاه پرداخت یک فروشگاه ویژه."""

    class Gateway(models.TextChoices):
        NONE = "", "درگاه پیش‌فرض سامانه"
        ZARINPAL = "zarinpal", "زرین‌پال"
        ZIBAL = "zibal", "زیبال"

    store = models.OneToOneField("orgs.Store", on_delete=models.CASCADE, related_name="finance")
    # مالیات و ارسال
    vat_percent = models.PositiveSmallIntegerField("مالیات بر ارزش افزوده (٪)", default=0)
    delivery_fee = models.PositiveBigIntegerField("هزینه ارسال با پیک (ریال)", default=0)
    free_delivery_over = models.PositiveBigIntegerField("ارسال رایگان برای خرید بالاتر از (ریال)", null=True, blank=True)
    # پلکان تخفیف هزینه پیک: [{"from": ریال, "percent": ۱..۹۹}] مرتب صعودی؛ بالاتر از free_delivery_over رایگان است
    delivery_tiers = models.JSONField("پلکان تخفیف هزینه ارسال", default=list, blank=True)
    # مشخصات فاکتور
    economic_code = models.CharField("کد اقتصادی", max_length=20, blank=True)
    national_id = models.CharField("شناسه ملی / کد ملی", max_length=20, blank=True)
    postal_code = models.CharField("کد پستی", max_length=10, blank=True)
    invoice_prefix = models.CharField("پیشوند شماره فاکتور", max_length=8, default="F")
    invoice_footer = models.CharField("پاورقی فاکتور", max_length=300, blank=True)
    invoice_seq = models.PositiveIntegerField(default=0)
    # درگاه پرداخت اختصاصی این فروشگاه (واریز مستقیم به حساب خود فروشگاه)
    gateway_provider = models.CharField("درگاه پرداخت", max_length=10, choices=Gateway.choices, blank=True, default="")
    gateway_merchant = models.CharField("کد پذیرنده درگاه", max_length=64, blank=True)
    gateway_sandbox = models.BooleanField("حالت آزمایشی درگاه", default=False)
    gateway_active = models.BooleanField("درگاه اختصاصی فعال", default=False)
    # زمان‌بندی ارسال: حداقل فاصله‌ی ثبت سفارش تا شروع بازه، و تا چند روز آینده مشتری می‌تواند بازه انتخاب کند
    slot_lead_minutes = models.PositiveSmallIntegerField("حداقل فاصله تا شروع بازه (دقیقه)", default=60)
    slot_days_ahead = models.PositiveSmallIntegerField("تعداد روزهای آینده برای انتخاب", default=3)
    # ساعت فعالیت فروشگاه و شیوه‌ی تعیین زمان تحویل: مشتری خودش بازه را برگزیند، یا سامانه به ترتیب ثبت سفارش و بر پایه‌ی ظرفیت
    # بازه‌ها (مثلا ۲۰ سفارش اول ۱۰ تا ۱۲، ۲۰ سفارش بعد ۱۲ تا ۱۴) زمان را تعیین کند
    open_time = models.TimeField("شروع ساعت فعالیت", null=True, blank=True)
    close_time = models.TimeField("پایان ساعت فعالیت", null=True, blank=True)
    slot_mode = models.CharField("شیوه تعیین زمان تحویل", max_length=8, default="choose",
                                 choices=[("choose", "مشتری انتخاب می‌کند"), ("auto", "خودکار بر اساس ترتیب سفارش")])
    # وقتی فروشگاه «باز» است (داخل ساعت فعالیت): ارسال فوری بدون بازه‌ی مشخص، یا همان بازه‌های روز. بعد از ساعت پایان همیشه بازه‌ی روز کاری بعد است.
    open_delivery = models.CharField("ارسال در ساعت فعالیت", max_length=8, default="asap",
                                     choices=[("asap", "ارسال فوری (در اسرع وقت)"), ("slots", "بازه‌های مشخص همان روز")])
    asap_minutes = models.PositiveSmallIntegerField("زمان تقریبی ارسال فوری (دقیقه)", default=60)

    class Meta:
        verbose_name = "تنظیمات مالی فروشگاه"
        verbose_name_plural = "تنظیمات مالی فروشگاه‌ها"

    @property
    def own_gateway(self) -> bool:
        return bool(self.gateway_active and self.gateway_provider and self.gateway_merchant)


class Supplier(TimeStamped):
    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="suppliers")
    name = models.CharField("نام تامین‌کننده", max_length=150)
    phone = models.CharField("تلفن", max_length=20, blank=True)
    address = models.CharField("نشانی", max_length=300, blank=True)
    note = models.CharField("یادداشت", max_length=300, blank=True)
    is_active = models.BooleanField("فعال", default=True)

    class Meta:
        verbose_name = "تامین‌کننده"
        verbose_name_plural = "تامین‌کنندگان"
        ordering = ["name"]

    def __str__(self):
        return self.name


class StockGroup(models.Model):
    """گروه انبار (مثلا «گوشت» یا «مرغ»): حد سفارش برای مجموع موجودی کالاهای عضو است، نه هر کالا جدا.
    موجودی هر کالا به کیلو (واحد خودش) است و مجموع اعضا با حد سفارش گروه سنجیده می‌شود."""

    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="stock_groups")
    name = models.CharField("نام گروه", max_length=60)
    min_stock = models.PositiveIntegerField("حد سفارش مجدد گروه", default=0, help_text="با رسیدن مجموع موجودی اعضا به این عدد هشدار کمبود داده می‌شود")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "گروه انبار"
        verbose_name_plural = "گروه‌های انبار"
        ordering = ["name"]
        constraints = [models.UniqueConstraint(fields=["store", "name"], name="uniq_stockgroup_store_name")]

    def __str__(self):
        return self.name


class StockMovement(models.Model):
    """دفتر حرکت کالا؛ هر تغییر موجودی یک ردیف دارد و موجودی پس از آن (balance_after) ثبت می‌شود."""

    class Kind(models.TextChoices):
        OPENING = "opening", "موجودی اولیه"
        PURCHASE = "purchase", "خرید از تامین‌کننده"
        SALE = "sale", "فروش"
        SALE_CANCEL = "sale_cancel", "بازگشت از لغو سفارش"
        ADJUST = "adjust", "تعدیل / انبارگردانی"
        DAMAGE = "damage", "ضایعات / خرابی"
        SUPPLIER_RETURN = "supplier_return", "برگشت به تامین‌کننده"

    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="stock_movements")
    product = models.ForeignKey("shop.ShopProduct", on_delete=models.CASCADE, related_name="movements")
    kind = models.CharField(max_length=16, choices=Kind.choices, db_index=True)
    qty = models.IntegerField("تعداد (منفی = خروج)")
    unit_cost = models.PositiveBigIntegerField("قیمت تمام‌شده واحد (ریال)", default=0)
    balance_after = models.IntegerField()
    ref = models.CharField("مرجع", max_length=40, blank=True)
    note = models.CharField(max_length=200, blank=True)
    by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        verbose_name = "حرکت انبار"
        verbose_name_plural = "حرکات انبار"
        ordering = ["-created_at", "-id"]
        indexes = [models.Index(fields=["store", "created_at"]), models.Index(fields=["product", "created_at"])]


class PurchaseInvoice(TimeStamped):
    """فاکتور خرید از تامین‌کننده؛ با ثبت، موجودی انبار زیاد و قیمت تمام‌شده (میانگین موزون) به‌روز می‌شود."""

    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="purchase_invoices")
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="invoices")
    number = models.CharField("شماره فاکتور تامین‌کننده", max_length=40, blank=True)
    date = models.DateField("تاریخ فاکتور")
    note = models.CharField(max_length=300, blank=True)
    discount = models.PositiveBigIntegerField("تخفیف (ریال)", default=0)
    tax = models.PositiveBigIntegerField("مالیات (ریال)", default=0)
    shipping = models.PositiveBigIntegerField("هزینه حمل (ریال)", default=0)
    total = models.PositiveBigIntegerField("جمع کل (ریال)", default=0)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    # ابطال: موجودی برمی‌گردد و جمع‌ها صفر می‌شود (گزارش‌ها خودکار درست می‌شوند)؛ مبلغ اصلی برای سابقه نگه داشته می‌شود
    voided_at = models.DateTimeField("زمان ابطال", null=True, blank=True)
    voided_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    void_reason = models.CharField("دلیل ابطال", max_length=200, blank=True)
    original_total = models.PositiveBigIntegerField("جمع کل پیش از ابطال (ریال)", default=0)

    class Meta:
        verbose_name = "فاکتور خرید"
        verbose_name_plural = "فاکتورهای خرید"
        ordering = ["-date", "-id"]


class PurchaseItem(models.Model):
    invoice = models.ForeignKey(PurchaseInvoice, on_delete=models.CASCADE, related_name="items")
    product = models.ForeignKey("shop.ShopProduct", on_delete=models.PROTECT, related_name="purchase_items")
    qty = models.PositiveIntegerField()
    unit_cost = models.PositiveBigIntegerField("قیمت خرید واحد (ریال)")
    # مشخصات تامین (واحد خرید)
    brand = models.CharField("برند", max_length=120, blank=True)
    company = models.CharField("شرکت تولیدکننده / عرضه‌کننده", max_length=150, blank=True)
    pack_label = models.CharField("گروه‌بندی (کارتن، بسته، پالت…)", max_length=30, blank=True)
    pack_size = models.PositiveIntegerField("تعداد در هر گروه", default=1)
    batch_no = models.CharField("شماره بچ / سری ساخت", max_length=40, blank=True)
    production_date = models.DateField("تاریخ تولید", null=True, blank=True)
    expiry_date = models.DateField("تاریخ انقضا", null=True, blank=True)

    @property
    def line_total(self) -> int:
        return self.qty * self.unit_cost


class SupplierPayment(models.Model):
    """پرداخت به تامین‌کننده (تسویه بدهی)."""

    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="supplier_payments")
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="payments")
    invoice = models.ForeignKey(PurchaseInvoice, null=True, blank=True, on_delete=models.SET_NULL, related_name="payments")
    amount = models.PositiveBigIntegerField("مبلغ (ریال)")
    date = models.DateField("تاریخ پرداخت")
    method = models.CharField("روش", max_length=30, blank=True)
    note = models.CharField(max_length=200, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-date", "-id"]


class Expense(models.Model):
    class Category(models.TextChoices):
        RENT = "rent", "اجاره"
        SALARY = "salary", "حقوق و دستمزد"
        PACKAGING = "packaging", "بسته‌بندی"
        TRANSPORT = "transport", "حمل و نقل"
        MARKETING = "marketing", "تبلیغات"
        UTILITY = "utility", "قبوض و انرژی"
        OTHER = "other", "سایر"

    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="expenses")
    category = models.CharField("دسته", max_length=12, choices=Category.choices, default=Category.OTHER)
    amount = models.PositiveBigIntegerField("مبلغ (ریال)")
    date = models.DateField("تاریخ")
    note = models.CharField("شرح", max_length=200, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "هزینه"
        verbose_name_plural = "هزینه‌ها"
        ordering = ["-date", "-id"]


class CourierSettlement(models.Model):
    """تسویه با پیک: تحویل وجه نقد دریافتی به فروشگاه، یا پرداخت کارمزد پیک."""

    class Kind(models.TextChoices):
        CASH_HANDOVER = "cash", "تحویل وجه نقد به فروشگاه"
        FEE_PAYOUT = "fee", "پرداخت کارمزد به پیک"

    courier = models.ForeignKey("shop.Courier", on_delete=models.CASCADE, related_name="settlements")
    kind = models.CharField(max_length=6, choices=Kind.choices)
    amount = models.PositiveBigIntegerField("مبلغ (ریال)")
    note = models.CharField(max_length=200, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at", "-id"]


class Coupon(TimeStamped):
    """کد تخفیف فروشگاه ویژه: درصدی یا مبلغ ثابت، با حداقل خرید، سقف تخفیف، بازه اعتبار و سقف استفاده.

    تخفیف روی «مبلغ کالاها پس از تخفیف بسته‌ها» اعمال می‌شود (پیش از مالیات و هزینه ارسال).
    تعداد استفاده از روی سفارش‌های غیرلغوشده شمرده می‌شود (لغو سفارش، کد را آزاد می‌کند).
    """

    class Kind(models.TextChoices):
        PERCENT = "percent", "درصدی"
        FIXED = "fixed", "مبلغ ثابت"

    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="coupons")
    code = models.CharField("کد", max_length=20)
    title = models.CharField("عنوان داخلی", max_length=100, blank=True)
    kind = models.CharField("نوع", max_length=8, choices=Kind.choices, default=Kind.PERCENT)
    value = models.PositiveBigIntegerField("مقدار (درصد یا ریال)")
    max_discount = models.PositiveBigIntegerField("سقف تخفیف (ریال)", null=True, blank=True)
    min_order = models.PositiveBigIntegerField("حداقل مبلغ خرید (ریال)", default=0)
    starts_on = models.DateField("شروع اعتبار", null=True, blank=True)
    ends_on = models.DateField("پایان اعتبار", null=True, blank=True)
    usage_limit = models.PositiveIntegerField("سقف کل استفاده", null=True, blank=True)
    per_user_limit = models.PositiveSmallIntegerField("سقف استفاده هر مشتری", default=1)
    first_order_only = models.BooleanField("فقط خرید اول مشتری", default=False)
    is_active = models.BooleanField("فعال", default=True)

    class Meta:
        verbose_name = "کد تخفیف"
        verbose_name_plural = "کدهای تخفیف"
        ordering = ["-created_at"]
        constraints = [models.UniqueConstraint(fields=["store", "code"], name="uniq_coupon_code_per_store")]

    def __str__(self):
        return f"{self.code} ({self.store_id})"


class CustomerNote(TimeStamped):
    """یادداشت و برچسب فروشگاه درباره‌ی یک مشتری (مثلا «عمده‌خر»، «تماس گرفته شود»)."""

    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="customer_notes")
    customer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    note = models.CharField("یادداشت", max_length=500, blank=True)
    tags = models.CharField("برچسب‌ها (با ویرگول)", max_length=200, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["store", "customer"], name="uniq_customer_note")]


class StoreStaff(TimeStamped):
    """عضو واحدهای فروشگاه ویژه (خرید، انبار، فروش، حسابداری)؛ مدیر فروشگاه همان مالک است و رکورد ندارد.

    هر کاربر حداکثر عضو یک فروشگاه است. هر واحد یک سرپرست (is_head) و چند کارمند دارد.
    """

    class Unit(models.TextChoices):
        PURCHASING = "purchasing", "واحد خرید و تامین"
        WAREHOUSE = "warehouse", "واحد انبار"
        SALES = "sales", "واحد فروش"
        ACCOUNTING = "accounting", "واحد حسابداری و مالی"

    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="staff")
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="store_staff")
    unit = models.CharField("واحد", max_length=12, choices=Unit.choices)
    is_head = models.BooleanField("سرپرست واحد", default=False)
    is_active = models.BooleanField("فعال", default=True)

    class Meta:
        verbose_name = "عضو واحد فروشگاه"
        verbose_name_plural = "اعضای واحدهای فروشگاه"
        ordering = ["unit", "-is_head", "id"]
        constraints = [
            models.UniqueConstraint(fields=["store", "unit"], condition=models.Q(is_head=True, is_active=True),
                                    name="uniq_active_head_per_unit"),
        ]


class StockLot(TimeStamped):
    """تاریخ انقضای موجودیِ بدون فاکتور خرید (موجودی اولیه یا قبل از شروع کار با سامانه). فقط توصیف موجودی است و
    در دفتر انبار حرکتی نمی‌سازد؛ در گزارش انقضا کنار مانده‌ی فاکتورهای خرید حساب می‌شود."""

    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="stock_lots")
    product = models.ForeignKey("shop.ShopProduct", on_delete=models.CASCADE, related_name="stock_lots")
    qty = models.PositiveIntegerField("تعداد")
    expiry_date = models.DateField("تاریخ انقضا")
    batch_no = models.CharField("شماره بچ", max_length=40, blank=True)
    production_date = models.DateField("تاریخ تولید", null=True, blank=True)
    note = models.CharField(max_length=120, blank=True)
    created_by = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["expiry_date", "id"]
        verbose_name = "تاریخ انقضای موجودی"
        verbose_name_plural = "تاریخ انقضای موجودی‌ها"


class DeliveryWindow(TimeStamped):
    """بازه‌ی ارسال هفتگی (مثلا شنبه ۹ تا ۱۱ با ظرفیت ۱۰ سفارش)؛ سرپرست فروش تعریف می‌کند و مشتری هنگام خرید یکی را برمی‌گزیند."""

    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="delivery_windows")
    weekday = models.PositiveSmallIntegerField("روز هفته (۰=دوشنبه … ۶=یکشنبه، مثل پایتون)")
    start = models.TimeField("شروع")
    end = models.TimeField("پایان")
    capacity = models.PositiveSmallIntegerField("ظرفیت (تعداد سفارش)", default=10)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["weekday", "start"]
        verbose_name = "بازه ارسال"
        verbose_name_plural = "بازه‌های ارسال"


class DeliveryClosure(TimeStamped):
    """روز تعطیل ارسال (تعطیلی رسمی، مناسبت یا نبودن پیک)؛ در آن روز بازه‌ای به مشتری نشان داده نمی‌شود."""

    store = models.ForeignKey("orgs.Store", on_delete=models.CASCADE, related_name="delivery_closures")
    date = models.DateField("تاریخ")
    note = models.CharField(max_length=120, blank=True)

    class Meta:
        ordering = ["date"]
        constraints = [models.UniqueConstraint(fields=["store", "date"], name="uniq_delivery_closure_day")]
