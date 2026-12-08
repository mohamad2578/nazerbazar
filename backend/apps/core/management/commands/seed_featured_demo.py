"""داده‌ی نمایشی برای دیدن پنل «فروشگاه ویژه»: تامین‌کننده، فاکتور خرید، هزینه، پیک، مشتری، ۹۰ روز سفارش و کد تخفیف.

فقط برای کامپیوتر خودتان (توسعه/دمو) است و روی سرور واقعی اجرا نکنید: کاربران و سفارش‌های ساختگی می‌سازد.
پیش‌نیاز:  python manage.py seed_featured_store --mobile 09xxxxxxxxx
اجرا:      python manage.py seed_featured_demo --yes
اجرای دوباره، داده‌ی نمایشی قبلی (مشتریان 0910000xxxx و سفارش‌هایشان) را پاک و دوباره می‌سازد.
"""
import random
from datetime import timedelta

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import Role, User
from apps.core.utils import tracking_code
from apps.orgs.models import Store
from apps.shop import inventory
from apps.shop.commerce import Courier
from apps.shop.erp import Coupon, Expense, StockMovement, Supplier
from apps.shop.models import ShopProduct
from apps.shop.orders import Order, OrderEvent, OrderItem

NAMES = [
    "علی رضایی", "مریم احمدی", "حسین کریمی", "زهرا موسوی", "محمد صادقی", "فاطمه نوری", "رضا حیدری", "سارا جعفری", "امیر قاسمی",
    "نرگس فراهانی", "مهدی اکبری", "الهام رحیمی", "کاوه شریفی", "پروین عباسی", "بهزاد نظری", "لیلا مرادی", "سعید طاهری", "آزاده کاظمی",
]
DEMO_PREFIX = "0910000"


class Command(BaseCommand):
    help = "ساخت داده‌ی نمایشی ۹۰ روزه برای فروشگاه ویژه (فقط توسعه)."

    def add_arguments(self, p):
        p.add_argument("--yes", action="store_true", help="تایید اجرا")
        p.add_argument("--force", action="store_true", help="اجرا حتی وقتی DEBUG خاموش است (توصیه نمی‌شود)")

    @transaction.atomic
    def handle(self, *a, **o):
        if not settings.DEBUG and not o["force"]:
            raise CommandError("این دستور فقط برای توسعه است (DEBUG روشن). روی سرور واقعی اجرا نکنید.")
        if not o["yes"]:
            raise CommandError("برای اجرا --yes بدهید.")
        store = Store.objects.filter(is_featured=True, status=Store.Status.ACTIVE).first()
        if not store:
            raise CommandError("فروشگاه ویژه‌ای نیست؛ اول seed_featured_store را اجرا کنید.")
        rnd = random.Random(724)
        now = timezone.now()

        # پاک‌کردن اجرای قبلی (فقط مشتریان نمایشی)
        demo_users = User.objects.filter(mobile__startswith=DEMO_PREFIX)
        Order.objects.filter(store=store, customer__in=demo_users).delete()
        Coupon.objects.filter(store=store).delete()

        fin = inventory.get_settings(store)
        fin.vat_percent, fin.delivery_fee, fin.free_delivery_over = 9, 300_000, 5_000_000
        fin.economic_code, fin.national_id = fin.economic_code or "411123456789", fin.national_id or "14001234567"
        fin.save()

        products = list(ShopProduct.objects.filter(store=store, is_active=True))
        if not products:
            raise CommandError("کالایی نیست؛ seed_featured_store را اجرا کنید.")

        # تامین‌کننده و خرید (موجودی و قیمت تمام‌شده)
        if not Supplier.objects.filter(store=store).exists():
            s1 = Supplier.objects.create(store=store, name="پخش مرکزی همدان", phone="08138220000")
            s2 = Supplier.objects.create(store=store, name="بازرگانی نوین", phone="08138330000")
            today = timezone.localdate()
            for sup, days_ago, share in ((s1, 80, 1.0), (s2, 45, 0.6), (s1, 15, 0.5)):
                items = [{"product": p.pk, "qty": rnd.randint(150, 350), "unit_cost": round(p.price * rnd.uniform(0.62, 0.8) / 1000) * 1000 or 1000}
                         for p in products if rnd.random() < share]
                if items:
                    goods = sum(i["qty"] * i["unit_cost"] for i in items)
                    inventory.create_purchase(store, sup, items, date=today - timedelta(days=days_ago), number=f"P-{days_ago}",
                                              shipping=2_000_000, tax=round(goods * 0.09), paid=round(goods * rnd.choice([0.0, 0.5, 1.0])))
        for cat, amount, ago, note in (("rent", 60_000_000, 60, "اجاره انبار"), ("rent", 60_000_000, 30, "اجاره انبار"),
                                       ("salary", 80_000_000, 30, "حقوق کارکنان"), ("marketing", 15_000_000, 20, "تبلیغات اینستاگرام"),
                                       ("packaging", 8_000_000, 10, "کیسه و کارتن"), ("utility", 5_000_000, 5, "قبض برق")):
            Expense.objects.get_or_create(store=store, category=cat, amount=amount, date=timezone.localdate() - timedelta(days=ago), note=note)

        # پیک‌ها
        couriers = []
        for i, (mobile, name) in enumerate((("09100009001", "حمید پیک"), ("09100009002", "ناصر پیک"))):
            u, _ = User.objects.get_or_create(mobile=mobile, defaults={"first_name": name.split()[0], "last_name": "پیک", "role": Role.CITIZEN})
            c, _ = Courier.objects.get_or_create(store=store, user=u, defaults={"fee_per_delivery": 250_000 + 50_000 * i})
            couriers.append(c)

        for p in products:                         # موجودی پایه‌ی نمایشی تا فروش‌های ساختگی موجودی را منفی نکنند
            p.refresh_from_db()
            if (p.stock or 0) < 600:
                inventory.adjust(p, set_to=600, note="موجودی اولیه (نمایشی)")
        # کد تخفیف
        today = timezone.localdate()
        welcome = Coupon.objects.create(store=store, code="WELCOME10", title="خوش‌آمد مشتری جدید", kind="percent", value=10,
                                        max_discount=2_000_000, first_order_only=True)
        yalda = Coupon.objects.create(store=store, code="YALDA", title="جشنواره یلدا", kind="fixed", value=3_000_000, min_order=8_000_000,
                                      usage_limit=50, per_user_limit=2, starts_on=today - timedelta(days=30), ends_on=today + timedelta(days=20))
        Coupon.objects.create(store=store, code="OLD2025", title="منقضی", kind="percent", value=15, ends_on=today - timedelta(days=40), is_active=False)

        # مشتریان و سفارش‌ها: هر مشتری یک الگوی رفتاری دارد تا همه بخش‌های CRM پر شوند
        patterns = ["vip", "vip", "loyal", "loyal", "loyal", "new", "new", "at_risk", "at_risk", "lost", "lost", "once", "once", "loyal", "new", "vip", "lost", "at_risk"]
        n_orders = 0
        for i, (name, pat) in enumerate(zip(NAMES, patterns)):
            first, last = name.split(" ", 1)[0], name.split(" ", 1)[1]
            cust, _ = User.objects.get_or_create(mobile=f"{DEMO_PREFIX}{i:04d}", defaults={"first_name": first, "last_name": last})
            if pat == "vip":
                days = sorted(rnd.sample(range(1, 85), 7) + [rnd.randint(1, 8)], reverse=True)
            elif pat == "loyal":
                days = sorted(rnd.sample(range(3, 55), 3), reverse=True)
            elif pat == "new":
                days = [rnd.randint(1, 25)]
            elif pat == "at_risk":
                days = sorted([rnd.randint(70, 88), rnd.randint(46, 66)], reverse=True)
            elif pat == "lost":
                days = [rnd.randint(91, 120)] if pat == "lost" else []
            else:
                days = [rnd.randint(30, 80)]
            days = [min(d, 89) if pat != "lost" else d for d in days]
            for k, d in enumerate(days):
                n_orders += self.make_order(store, cust, products, d, rnd, couriers, welcome if k == 0 and rnd.random() < 0.5 else (yalda if rnd.random() < 0.15 else None))
        # چند سفارش لغو و یکی در انتظار پرداخت
        for _ in range(3):
            self.make_order(store, User.objects.filter(mobile__startswith=DEMO_PREFIX).order_by("?").first(), products, rnd.randint(2, 40), rnd, couriers, None, status="canceled")
        self.make_order(store, User.objects.filter(mobile__startswith=DEMO_PREFIX).first(), products, 0, rnd, couriers, None, status="awaiting_payment")
        # دو کالا را کم‌موجود کنیم تا «پیشنهاد خرید» و هشدار کمبود نمونه داشته باشد
        for p, left in zip(products[:3], (3, 0, 9)):
            ShopProduct.objects.filter(pk=p.pk).update(min_stock=15)
            p.refresh_from_db()
            if (p.stock or 0) != left:
                inventory.adjust(p, set_to=left, note="شمارش انبار (نمایشی)")
        self.seed_units(store, rnd)
        self.stdout.write(self.style.SUCCESS(f"آماده شد: {n_orders} سفارش تحویل‌شده، ۱۸ مشتری، ۲ پیک، ۳ کد تخفیف در «{store.name}»."))
        self.stdout.write("کارکنان نمایشی (رمز demo12345): خرید 09120008001، انبار 09120008002 (کارمند انبار 09120008005)، فروش 09120008003، حسابداری 09120008004")

    def seed_units(self, store, rnd):
        """واحدهای نمایشی: سرپرست هر واحد (+ یک کارمند انبار)، تاریخ انقضا روی چند خرید و دو سفارش منتظر تایید فروش."""
        from apps.shop.erp import PurchaseItem, StoreStaff

        spec = (("09120008001", "purchasing", "علی خریدار", True), ("09120008002", "warehouse", "رضا انباردار", True),
                ("09120008003", "sales", "مریم فروش", True), ("09120008004", "accounting", "زهرا حسابدار", True),
                ("09120008005", "warehouse", "حسین کمک‌انباردار", False))
        for mobile, unit, name, head in spec:
            first, last = name.split(" ", 1)
            u, _ = User.objects.get_or_create(mobile=mobile, defaults={"first_name": first, "last_name": last, "role": Role.STORE})
            u.role = Role.STORE
            u.set_password("demo12345")
            u.save()
            StoreStaff.objects.update_or_create(user=u, defaults={"store": store, "unit": unit, "is_head": head, "is_active": True})
        today = timezone.localdate()
        for k, it in enumerate(PurchaseItem.objects.filter(invoice__store=store).order_by("-invoice__date")[:6]):
            it.brand = it.product.brand or "نمونه"
            it.company = "شرکت صنایع غذایی هگمتانه"
            it.pack_label, it.pack_size, it.batch_no = "کارتن", 12, f"B{240 + k}"
            it.production_date = today - timedelta(days=90)
            it.expiry_date = today + timedelta(days=(-5, 12, 25, 40, 200, 300)[k])
            it.save()
        cust = User.objects.filter(mobile__startswith=DEMO_PREFIX).first()
        for _ in range(2):
            before = set(Order.objects.values_list("pk", flat=True))
            self.make_order(store, cust, list(ShopProduct.objects.filter(store=store, is_active=True, stock__gt=5)), 0, rnd, [], None, status="new")
            Order.objects.exclude(pk__in=before).update(payment_status="paid")

    def make_order(self, store, cust, products, days_ago, rnd, couriers, coupon, status="delivered") -> int:
        fin = inventory.get_settings(store)
        when = timezone.now() - timedelta(days=days_ago, hours=rnd.randint(0, 9), minutes=rnd.randint(0, 59))
        # ساعت سفارش را به نیمروز/عصر متمایل می‌کنیم تا نمودار ساعت پرفروش معنا داشته باشد
        when = when.replace(hour=rnd.choice([10, 11, 12, 13, 17, 18, 19, 19, 20, 21]))
        chosen = rnd.sample(products, k=min(len(products), rnd.randint(1, 3)))
        lines = [(p, rnd.randint(1, 3)) for p in chosen]
        goods = sum(p.price * q for p, q in lines)
        cdisc = 0
        if coupon:
            from apps.shop import coupons

            try:
                _, cdisc = coupons.apply(store, coupon.code, cust, goods)
            except Exception:
                coupon, cdisc = None, 0
        base = goods - cdisc
        tax = round(base * fin.vat_percent / 100)
        fee = 0 if (fin.free_delivery_over and base >= fin.free_delivery_over) else fin.delivery_fee
        courier = rnd.choice(couriers) if status == "delivered" else None
        o = Order.objects.create(
            code=tracking_code("S"), store=store, customer=cust, customer_name=cust.full_name, customer_phone=cust.mobile, delivery="delivery",
            address=f"همدان، خیابان {rnd.choice(['بوعلی', 'شریعتی', 'مدنی', 'امام'])}، پلاک {rnd.randint(1, 200)}", lat="34.79", lng="48.51",
            total=base + tax + fee, tax=tax, delivery_fee=fee, coupon=coupon, coupon_code=coupon.code if coupon else "", coupon_discount=cdisc,
            invoice_no=inventory.next_invoice_no(store), payment_method="online",
            payment_status="paid" if status == "delivered" else "unpaid", status=status, courier=courier,
            courier_fee=courier.fee_per_delivery if courier else 0,
        )
        for p, q in lines:
            OrderItem.objects.create(order=o, product=p, name=p.name, unit_display=p.get_unit_display(), price=p.price,
                                     list_price=max(p.old_price or 0, p.price), cost_price=p.cost_price, quantity=q)
            if p.stock is not None and status != "awaiting_payment":
                mvs = [inventory.record(p.pk, -q, inventory.Kind.SALE, ref=o.code, note=f"سفارش {o.code}", allow_negative=True)]
                if status == "canceled":
                    mvs.append(inventory.record(p.pk, q, inventory.Kind.SALE_CANCEL, ref=o.code, note=f"لغو {o.code}"))
                for mv in mvs:
                    if mv:
                        StockMovement.objects.filter(pk=mv.pk).update(created_at=when)
        fields = {"created_at": when}
        if status == "delivered":
            fields.update(assigned_at=when + timedelta(minutes=20), picked_at=when + timedelta(minutes=rnd.randint(30, 50)),
                          delivered_at=when + timedelta(minutes=rnd.randint(60, 110)), closed_at=when + timedelta(minutes=100))
        Order.objects.filter(pk=o.pk).update(**fields)
        OrderEvent.objects.create(order=o, status=status, note={"canceled": rnd.choice(["لغو توسط مشتری", "ناموجود شدن کالا"]),
                                                                  "awaiting_payment": "سفارش ثبت شد."}.get(status, "تحویل شد."))
        return 1 if status == "delivered" else 0
