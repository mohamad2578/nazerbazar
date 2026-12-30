"""آزمون‌های واحدهای فروشگاه ویژه: مدیر، خرید، انبار، فروش، حسابداری؛ سه قیمت، سه سند و اعلان‌ها."""
import json
from datetime import timedelta

from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import Notification, Role, User
from apps.orgs.models import Store

from .tests import Base


class StaffUnitTests(Base):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        from apps.shop.erp import StoreStaff
        from apps.shop.models import ShopProduct

        cls.owner = User.objects.create_user("09127770000", role=Role.STORE)
        cls.fs = Store.objects.create(owner=cls.owner, name="ویژه", address="همدان", status=Store.Status.ACTIVE, is_featured=True)
        cls.rice = ShopProduct.objects.create(store=cls.fs, name="برنج", price=1_000_000, old_price=1_200_000, status="approved",
                                              stock=50, cost_price=600_000, shelf="A1")
        cls.buyer = User.objects.create_user("09127771111", first_name="علی", last_name="رضایی")
        cls.u = {}
        for unit, mobile in (("purchasing", "09127772001"), ("warehouse", "09127772002"), ("sales", "09127772003"),
                             ("accounting", "09127772004")):
            user = User.objects.create_user(mobile, role=Role.STORE, first_name=unit)
            StoreStaff.objects.create(store=cls.fs, user=user, unit=unit, is_head=True)
            cls.u[unit] = user
        emp = User.objects.create_user("09127779103", role=Role.STORE, first_name="emp")
        StoreStaff.objects.create(store=cls.fs, user=emp, unit="warehouse")
        cls.wh_emp = emp

    def c(self, user):
        return self.client_for(user)

    def order(self):
        from apps.shop.commerce import Payment

        body = {"items": [{"product": self.rice.pk, "quantity": 2}], "delivery": "delivery", "address": "x", "lat": "34.8",
                "lng": "48.5", "payment_method": "online"}
        r = self.client_for(self.buyer).post(f"/api/public/stores/{self.fs.pk}/order/", body, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        pay = Payment.objects.filter(order_id=r.data["id"]).latest("id")
        APIClient().get(f"/api/public/payments/callback/?Authority={pay.authority}&Status=OK")
        return r.data

    # ── ورود و هویت ──
    def test_me_reports_unit(self):
        me = self.c(self.u["sales"]).get("/api/auth/me/")
        self.assertEqual(me.status_code, 200)
        self.assertEqual(me.data["store"]["unit"], "sales")
        self.assertTrue(me.data["store"]["is_head"])
        self.assertEqual(self.c(self.owner).get("/api/auth/me/").data["store"]["unit"], "manager")

    # ── قیمت خرید فقط برای مدیر، خرید و حسابداری ──
    def test_cost_visibility(self):
        for unit, sees in (("purchasing", True), ("accounting", True), ("warehouse", False), ("sales", False)):
            r = self.c(self.u[unit]).get("/api/erp/inventory/")
            self.assertEqual(r.status_code, 200, unit)
            row = r.data["results"][0]
            self.assertEqual(row["cost_price"] is not None, sees, unit)
        self.assertIsNotNone(self.c(self.owner).get("/api/erp/inventory/").data["results"][0]["cost_price"])
        # فیلد cost_price در API کالا هم برای فروش/انبار حذف می‌شود
        for unit, sees in (("sales", False), ("purchasing", True)):
            r = self.c(self.u[unit]).get("/api/shop-products/")
            self.assertEqual(r.status_code, 200, (unit, r.data))
            items = r.data["results"] if isinstance(r.data, dict) else r.data
            self.assertEqual("cost_price" in items[0], sees, unit)

    def test_units_cannot_cross(self):
        # خرید به مالی/فروش/سفارش دسترسی ندارد
        p = self.c(self.u["purchasing"])
        for url in ("/api/erp/dashboard/", "/api/erp/expenses/", "/api/erp/customers/", "/api/erp/coupons/", "/api/orders/"):
            r = p.get(url)
            self.assertIn(r.status_code, (200, 403), url)
        self.assertEqual(p.get("/api/erp/dashboard/").status_code, 403)
        self.assertEqual(p.get("/api/erp/customers/").status_code, 403)
        self.assertEqual(p.get("/api/orders/").data["count"], 0)
        # انبار به خرید فاکتور ثبت نمی‌کند و مالی را نمی‌بیند
        w = self.c(self.u["warehouse"])
        self.assertEqual(w.post("/api/erp/purchases/", {}, format="json").status_code, 403)
        self.assertEqual(w.get("/api/erp/dashboard/").status_code, 403)
        self.assertEqual(w.get("/api/erp/settings/").status_code, 403)
        # فروش به هزینه‌ها و خرید دسترسی ندارد
        s = self.c(self.u["sales"])
        self.assertEqual(s.get("/api/erp/expenses/").status_code, 403)
        self.assertEqual(s.get("/api/erp/purchases/").status_code, 403)
        # حسابداری به مشتریان و کد تخفیف ندارد، به گزارش دارد
        a = self.c(self.u["accounting"])
        self.assertEqual(a.get("/api/erp/customers/").status_code, 403)
        self.assertEqual(a.get("/api/erp/dashboard/").status_code, 200)
        self.assertEqual(a.get("/api/erp/expenses/").status_code, 200)

    # ── سه قیمت ──
    def test_pricing_belongs_to_sales(self):
        p = self.c(self.u["purchasing"])
        r = p.patch(f"/api/erp/inventory/{self.rice.pk}/", {"price": 2_000_000}, format="json")
        self.assertEqual(r.status_code, 403)
        r = self.c(self.u["sales"]).patch(f"/api/erp/inventory/{self.rice.pk}/", {"price": 1_100_000, "old_price": 1_300_000}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.rice.refresh_from_db()
        self.assertEqual((self.rice.price, self.rice.old_price), (1_100_000, 1_300_000))
        # فروش قیمت خرید را نمی‌تواند عوض کند، خرید می‌تواند
        self.assertEqual(self.c(self.u["sales"]).patch(f"/api/erp/inventory/{self.rice.pk}/", {"cost_price": 1}, format="json").status_code, 403)
        self.assertEqual(p.patch(f"/api/erp/inventory/{self.rice.pk}/", {"cost_price": 650_000}, format="json").status_code, 200)

    def test_purchasing_creates_hidden_unpriced_product(self):
        r = self.c(self.u["purchasing"]).post("/api/shop-products/", {"name": "شکر", "price": 0, "brand": "نمونه", "unit": "kg"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        from apps.shop.models import ShopProduct

        p = ShopProduct.objects.get(pk=r.data["id"])
        self.assertFalse(p.is_active)
        self.assertEqual(p.price, 0)
        # خرید نمی‌تواند قیمت بگذارد
        r = self.c(self.u["purchasing"]).post("/api/shop-products/", {"name": "قند", "price": 5000}, format="json")
        self.assertEqual(r.status_code, 403)       # قیمت فروش را واحد خرید نمی‌تواند بگذارد

    def test_purchasing_creates_product_from_multipart_form(self):
        """فرم وب multipart می‌فرستد؛ چک‌باکس‌های ارسال‌نشده نباید به‌عنوان تغییر ممنوع یا False ذخیره شوند."""
        from apps.shop.models import ShopProduct

        r = self.c(self.u["purchasing"]).post("/api/shop-products/", {"name": "عدس", "unit": "kg", "price": "0", "stock": "0"}, format="multipart")
        self.assertEqual(r.status_code, 201, r.data)
        p = ShopProduct.objects.get(pk=r.data["id"])
        self.assertEqual(p.stock, 0)
        self.assertTrue(p.is_available)
        self.assertFalse(p.is_active)
        # ویرایش نام توسط خرید، موجود/نمایش را به False برنمی‌گرداند
        ShopProduct.objects.filter(pk=p.pk).update(is_active=True, price=50_000)
        r = self.c(self.u["purchasing"]).patch(f"/api/shop-products/{p.pk}/", {"name": "عدس درجه یک"}, format="multipart")
        self.assertEqual(r.status_code, 200, r.data)
        p.refresh_from_db()
        self.assertTrue(p.is_active)
        self.assertTrue(p.is_available)

    # ── فاکتور خرید با جزئیات ──
    def test_purchase_details_and_expiry(self):
        today = timezone.localdate()
        body = {"supplier": self._supplier(), "date": today.isoformat(), "items": [
            {"product": self.rice.pk, "qty": 20, "unit_cost": 650_000, "brand": "گلستان", "company": "شرکت الف", "pack_label": "کارتن",
             "pack_size": 10, "batch_no": "B7", "production_date": (today - timedelta(days=30)).isoformat(),
             "expiry_date": (today + timedelta(days=10)).isoformat()}]}
        r = self.c(self.u["purchasing"]).post("/api/erp/purchases/", body, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        item = r.data["items"][0]
        self.assertEqual((item["brand"], item["company"], item["pack_label"], item["batch_no"]), ("گلستان", "شرکت الف", "کارتن", "B7"))
        self.rice.refresh_from_db()
        self.assertEqual(self.rice.stock, 70)
        ex = self.c(self.u["warehouse"]).get("/api/erp/expiry/?days=30")
        self.assertEqual(ex.status_code, 200)
        self.assertEqual(len(ex.data["soon"]), 1)
        self.assertEqual(ex.data["soon"][0]["batch_no"], "B7")
        self.assertIsNone(ex.data["soon"][0]["unit_cost"])       # انبار قیمت خرید نمی‌بیند
        # تاریخ انقضا قبل از تولید
        body["items"][0]["expiry_date"] = (today - timedelta(days=60)).isoformat()
        self.assertEqual(self.c(self.u["purchasing"]).post("/api/erp/purchases/", body, format="json").status_code, 400)
        # پرداخت به تامین‌کننده و تسویه فاکتور: واحد خرید و مالی؛ انبار و فروش نه
        sup = body["supplier"]
        self.assertEqual(self.c(self.u["warehouse"]).post(f"/api/erp/suppliers/{sup}/pay/", {"amount": 1000}, format="json").status_code, 403)
        self.assertEqual(self.c(self.u["sales"]).post(f"/api/erp/suppliers/{sup}/pay/", {"amount": 1000}, format="json").status_code, 403)
        self.assertEqual(self.c(self.u["purchasing"]).post(f"/api/erp/suppliers/{sup}/pay/", {"amount": 1000}, format="json").status_code, 201)
        self.assertEqual(self.c(self.u["accounting"]).post(f"/api/erp/suppliers/{sup}/pay/", {"amount": 1000}, format="json").status_code, 201)

    def test_purchasing_sets_expiry_on_lines_and_stock(self):
        today = timezone.localdate()
        self._buy()
        self.rice.refresh_from_db()
        pur, wh = self.c(self.u["purchasing"]), self.c(self.u["warehouse"])
        m = pur.get("/api/erp/expiry/manage/")
        self.assertEqual(m.status_code, 200, m.data)
        self.assertTrue(m.data["lines"])
        self.assertEqual(wh.get("/api/erp/expiry/manage/").status_code, 403)          # انبار اجازه‌ی ثبت ندارد
        lid = m.data["lines"][0]["id"]
        self.assertEqual(wh.patch(f"/api/erp/expiry/lines/{lid}/", {"expiry_date": today.isoformat()}, format="json").status_code, 403)
        r = pur.patch(f"/api/erp/expiry/lines/{lid}/", {"expiry_date": (today + timedelta(days=5)).isoformat(), "batch_no": "Z9"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        ex = wh.get("/api/erp/expiry/?days=30").data
        self.assertEqual(ex["soon"][0]["batch_no"], "Z9")
        # موجودی بدون فاکتور
        r = pur.post("/api/erp/expiry/lots/", {"product": self.rice.pk, "qty": 3, "expiry_date": (today - timedelta(days=1)).isoformat()}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(wh.post("/api/erp/expiry/lots/", {"product": self.rice.pk, "qty": 3, "expiry_date": today.isoformat()}, format="json").status_code, 403)
        self.assertEqual(len(wh.get("/api/erp/expiry/?days=30").data["expired"]), 1)
        self.assertEqual(pur.delete(f"/api/erp/expiry/lots/{r.data['id']}/").status_code, 204)

    def _buy(self, qty=20, cost=650_000):
        body = {"supplier": self._supplier(), "date": timezone.localdate().isoformat(), "number": "T1",
                "items": [{"product": self.rice.pk, "qty": qty, "unit_cost": cost}]}
        r = self.c(self.u["purchasing"]).post("/api/erp/purchases/", body, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        return r.data

    def test_void_purchase_restores_stock_cost_and_totals(self):
        before_cost = self.rice.cost_price
        inv = self._buy()
        self.rice.refresh_from_db()
        self.assertEqual(self.rice.stock, 70)
        url = f"/api/erp/purchases/{inv['id']}/void/"
        # فقط سرپرست خرید یا مدیر، و با دلیل
        emp = User.objects.create_user("09127779104", role=Role.STORE)
        from apps.shop.erp import StoreStaff
        StoreStaff.objects.create(store=self.fs, user=emp, unit="purchasing")
        self.assertEqual(self.c(emp).post(url, {"reason": "x"}, format="json").status_code, 403)
        self.assertEqual(self.c(self.u["sales"]).post(url, {"reason": "x"}, format="json").status_code, 403)
        self.assertEqual(self.c(self.u["purchasing"]).post(url, {}, format="json").status_code, 400)
        r = self.c(self.u["purchasing"]).post(url, {"reason": "تعداد اشتباه"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["total"], 0)
        self.assertEqual(r.data["original_total"], 20 * 650_000)
        self.rice.refresh_from_db()
        self.assertEqual(self.rice.stock, 50)
        self.assertEqual(self.rice.cost_price, before_cost)
        # دوباره باطل نمی‌شود
        self.assertEqual(self.c(self.u["purchasing"]).post(url, {"reason": "x"}, format="json").status_code, 400)

    def test_void_purchase_blocked_when_goods_sold(self):
        inv = self._buy(qty=5)
        self.rice.refresh_from_db()
        from apps.shop.models import ShopProduct
        ShopProduct.objects.filter(pk=self.rice.pk).update(stock=2)       # بخشی فروخته شده
        r = self.c(self.u["purchasing"]).post(f"/api/erp/purchases/{inv['id']}/void/", {"reason": "x"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_sales_notified_of_unpriced_product_and_zero_stock_alert(self):
        from apps.shop.models import ShopProduct
        n0 = Notification.objects.filter(user=self.u["sales"]).count()
        r = self.c(self.u["purchasing"]).post("/api/shop-products/", {"name": "نخود", "price": 0, "unit": "kg"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(Notification.objects.filter(user=self.u["sales"]).count(), n0 + 1)
        # صفر شدن موجودی کالایی که حد سفارش ندارد هم هشدار می‌دهد
        ShopProduct.objects.filter(pk=self.rice.pk).update(stock=2, min_stock=0)
        n1 = Notification.objects.filter(user=self.u["purchasing"]).count()
        from apps.shop import inventory
        inventory.record(self.rice.pk, -2, inventory.Kind.SALE, ref="T")
        self.assertEqual(Notification.objects.filter(user=self.u["purchasing"]).count(), n1 + 1)

    def test_below_cost_flag_for_sales(self):
        r = self.c(self.u["sales"]).patch(f"/api/erp/inventory/{self.rice.pk}/", {"price": 500_000}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(r.data["below_cost"])
        self.assertNotIn("cost_price", r.data)
        r = self.c(self.u["sales"]).patch(f"/api/erp/inventory/{self.rice.pk}/", {"price": 900_000}, format="json")
        self.assertFalse(r.data["below_cost"])

    def _supplier(self):
        r = self.c(self.u["purchasing"]).post("/api/erp/suppliers/", {"name": "تامین‌کننده"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        return r.data["id"]

    # ── گردش سفارش بین واحدها ──
    def test_order_flow_and_notifications(self):
        o = self.order()
        # اعلان سفارش جدید برای واحد فروش و مدیر؛ نه انبار
        titles = lambda u: list(Notification.objects.filter(user=u).values_list("title", flat=True))
        self.assertTrue(any(o["code"] in t for t in titles(self.u["sales"])))
        self.assertTrue(any(o["code"] in t for t in titles(self.owner)))
        self.assertFalse(any(o["code"] in t for t in titles(self.u["warehouse"])))
        # انبار سفارش «جدید» را نمی‌بیند و نمی‌تواند تایید کند
        w = self.c(self.u["warehouse"])
        self.assertEqual(w.get("/api/orders/").data["count"], 0)
        self.assertEqual(w.post(f"/api/orders/{o['id']}/transition/", {"status": "confirmed"}).status_code, 404)
        # فروش تایید می‌کند → اعلان انبار
        s = self.c(self.u["sales"])
        self.assertEqual(s.post(f"/api/orders/{o['id']}/transition/", {"status": "confirmed"}).status_code, 200)
        self.assertTrue(any(o["code"] in t for t in titles(self.u["warehouse"])))
        self.assertTrue(any(o["code"] in t for t in titles(self.wh_emp)))
        # فروش آماده‌سازی نمی‌کند؛ انبار می‌کند
        self.assertEqual(s.post(f"/api/orders/{o['id']}/transition/", {"status": "preparing"}).status_code, 403)
        self.assertEqual(w.post(f"/api/orders/{o['id']}/transition/", {"status": "preparing"}).status_code, 200)
        # انبار قیمت‌ها را نمی‌بیند
        r = w.get(f"/api/orders/{o['id']}/")
        self.assertIsNone(r.data["total"])
        self.assertIsNone(r.data["items"][0]["price"])
        self.assertEqual(w.post(f"/api/orders/{o['id']}/transition/", {"status": "ready"}).status_code, 200)
        # انبار سفارش را لغو نمی‌کند؛ کارمند فروش هم نه، سرپرست آری
        self.assertEqual(w.post(f"/api/orders/{o['id']}/transition/", {"status": "canceled"}).status_code, 403)
        self.assertEqual(w.post(f"/api/orders/{o['id']}/transition/", {"status": "out_for_delivery"}).status_code, 200)
        self.assertEqual(w.post(f"/api/orders/{o['id']}/transition/", {"status": "delivered"}).status_code, 200)
        self.assertTrue(any(o["code"] in t for t in titles(self.u["accounting"])))
        # ثبت تاییدکننده
        from apps.shop.orders import Order

        self.assertEqual(Order.objects.get(pk=o["id"]).approved_by_id, self.u["sales"].pk)

    def test_cancel_head_only(self):
        from apps.shop.erp import StoreStaff

        emp = User.objects.create_user("09127774444", role=Role.STORE)
        StoreStaff.objects.create(store=self.fs, user=emp, unit="sales")
        o = self.order()
        self.assertEqual(self.c(emp).post(f"/api/orders/{o['id']}/transition/", {"status": "canceled"}).status_code, 403)
        self.assertEqual(self.c(self.u["sales"]).post(f"/api/orders/{o['id']}/transition/", {"status": "canceled"}).status_code, 200)

    # ── سه سند ──
    def test_three_documents(self):
        o = self.order()
        url = f"/api/orders/{o['id']}/documents/"
        # برگ انبار: بدون قیمت، با قفسه
        self.c(self.u["sales"]).post(f"/api/orders/{o['id']}/transition/", {"status": "confirmed"})
        w = self.c(self.u["warehouse"]).get(url + "?kind=warehouse")
        self.assertEqual(w.status_code, 200, w.data)
        self.assertEqual(w.data["items"][0]["shelf"], "A1")
        self.assertNotIn("price", w.data["items"][0])
        self.assertNotIn("total", w.data)
        self.assertEqual(self.c(self.u["warehouse"]).get(url + "?kind=finance").status_code, 403)
        self.assertEqual(self.c(self.u["purchasing"]).get(url + "?kind=warehouse").status_code, 404)
        # نسخه مالی: حسابداری قیمت خرید و سود می‌بیند، فروش نه
        a = self.c(self.u["accounting"]).get(url + "?kind=finance")
        self.assertEqual(a.status_code, 200, a.data)
        self.assertEqual(a.data["items"][0]["cost_price"], 600_000)
        self.assertEqual(a.data["totals"]["customer_saving"], 400_000)        # (۱٫۲م − ۱م) × ۲
        self.assertIn("gross_profit", a.data["totals"])
        s = self.c(self.u["sales"]).get(url + "?kind=finance")
        self.assertEqual(s.status_code, 200)
        self.assertNotIn("cost_price", s.data["items"][0])
        self.assertNotIn("gross_profit", s.data["totals"])
        # فاکتور مشتری
        self.assertEqual(self.c(self.u["sales"]).get(url + "?kind=customer").status_code, 200)

    def test_finance_review(self):
        o = self.order()
        a = self.c(self.u["accounting"])
        r = a.post(f"/api/orders/{o['id']}/finance-review/", {"note": "ok"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertIsNotNone(r.data["finance_checked_at"])
        self.assertEqual(self.c(self.u["sales"]).post(f"/api/orders/{o['id']}/finance-review/", {}, format="json").status_code, 403)
        lst = a.get("/api/erp/finance-review/?checked=1")
        self.assertEqual(len(lst.data["results"]), 1)

    # ── مدیریت اعضا ──
    def test_staff_management(self):
        m = self.c(self.owner)
        r = m.post("/api/erp/staff/", {"mobile": "09127775555", "first_name": "نو", "unit": "sales"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        new = User.objects.get(mobile="09127775555")
        self.assertEqual(new.role, Role.STORE)
        self.assertEqual(self.c(new).get("/api/auth/me/").data["store"]["unit"], "sales")
        # سرپرست فروش در واحد خودش اضافه می‌کند، نه در واحد دیگر و نه سرپرست
        s = self.c(self.u["sales"])
        self.assertEqual(s.post("/api/erp/staff/", {"mobile": "09127776666", "unit": "sales"}, format="json").status_code, 201)
        self.assertEqual(s.post("/api/erp/staff/", {"mobile": "09127776667", "unit": "warehouse"}, format="json").status_code, 403)
        self.assertEqual(s.post("/api/erp/staff/", {"mobile": "09127776668", "unit": "sales", "is_head": True}, format="json").status_code, 403)
        # کارمند نمی‌تواند عضو اضافه کند
        self.assertEqual(self.c(new).post("/api/erp/staff/", {"mobile": "09127776669", "unit": "sales"}, format="json").status_code, 403)
        # سرپرست دوم: قبلی تنزل می‌یابد
        r = m.post("/api/erp/staff/", {"mobile": "09127777777", "unit": "sales", "is_head": True}, format="json")
        self.assertEqual(r.status_code, 201)
        from apps.shop.erp import StoreStaff

        self.assertEqual(StoreStaff.objects.filter(store=self.fs, unit="sales", is_head=True, is_active=True).count(), 1)
        # غیرفعال‌کردن: دسترسی قطع و نقش به شهروند برمی‌گردد
        mid = StoreStaff.objects.get(user=new).pk
        self.assertEqual(self.c(User.objects.get(pk=self.u["sales"].pk)).delete(f"/api/erp/staff/{mid}/").status_code, 403)        # سرپرست قبلی دیگر سرپرست نیست
        self.assertEqual(m.delete(f"/api/erp/staff/{mid}/").status_code, 200)
        new.refresh_from_db()
        self.assertEqual(new.role, Role.CITIZEN)
        self.assertEqual(self.c(new).get("/api/erp/inventory/").status_code, 403)
        # مدیر و کاربر سازمانی و عضو جای دیگر را نمی‌شود اضافه کرد
        self.assertEqual(m.post("/api/erp/staff/", {"mobile": self.owner.mobile, "unit": "sales"}, format="json").status_code, 400)

    def test_non_member_denied(self):
        for url in ("/api/erp/workbench/", "/api/erp/staff/", "/api/erp/inventory/"):
            self.assertEqual(self.c(self.buyer).get(url).status_code, 403, url)

    def test_warehouse_adjust_head_only(self):
        body = {"mode": "delta", "value": -1, "kind": "adjust", "note": "x"}
        self.assertEqual(self.c(self.wh_emp).post(f"/api/erp/inventory/{self.rice.pk}/adjust/", body, format="json").status_code, 403)
        self.assertEqual(self.c(self.wh_emp).post(f"/api/erp/inventory/{self.rice.pk}/adjust/", {**body, "kind": "damage"}, format="json").status_code, 200)
        self.assertEqual(self.c(self.u["warehouse"]).post(f"/api/erp/inventory/{self.rice.pk}/adjust/", body, format="json").status_code, 200)

    def test_workbench_per_unit(self):
        self.order()
        s = self.c(self.u["sales"]).get("/api/erp/workbench/")
        self.assertEqual(s.status_code, 200)
        self.assertEqual(s.data["sales"]["new_orders"], 1)
        self.assertNotIn("accounting", s.data)
        self.assertNotIn("purchasing", s.data)
        a = self.c(self.u["accounting"]).get("/api/erp/workbench/")
        self.assertIn("accounting", a.data)
        self.assertNotIn("sales", a.data)
        m = self.c(self.owner).get("/api/erp/workbench/")
        for k in ("sales", "warehouse", "purchasing", "accounting"):
            self.assertIn(k, m.data)

    # ── پنهان‌بودن کالا در سایت به موجودی انبار ربطی ندارد ──
    def test_hidden_product_stays_in_inventory(self):
        self.rice.is_active = False
        self.rice.save()
        rows = self.c(self.u["warehouse"]).get("/api/erp/inventory/").data["results"]
        row = next(r for r in rows if r["id"] == self.rice.pk)
        self.assertEqual(row["stock"], 50)
        self.assertFalse(row["is_active"])
        self.rice.refresh_from_db()
        self.assertEqual(self.rice.stock, 50)

    def test_sales_prices_and_publishes_unpriced_product(self):
        r = self.c(self.u["purchasing"]).post("/api/shop-products/", {"name": "شکر", "price": 0, "unit": "kg"}, format="json")
        pid = r.data["id"]
        s = self.c(self.u["sales"])
        self.assertEqual(s.patch(f"/api/erp/inventory/{pid}/", {"is_active": True}, format="json").status_code, 400)
        ok = s.patch(f"/api/erp/inventory/{pid}/", {"price": 90_000, "old_price": 100_000, "is_active": True}, format="json")
        self.assertEqual(ok.status_code, 200, ok.data)
        from apps.shop.models import ShopProduct

        self.assertTrue(ShopProduct.objects.get(pk=pid).is_active)

    # ── زمان‌بندی ارسال، حذف کالا از انبار و رمز عبور سرپرستان ──
    def _windows(self, **kw):
        wd = [{"weekday": d, "start": "09:00", "end": "11:00", "capacity": 1, "is_active": True} for d in range(7)]
        wd += [{"weekday": d, "start": "15:00", "end": "17:00", "capacity": 2, "is_active": True} for d in range(7)]
        body = {"lead_minutes": 0, "days_ahead": 2, "windows": wd, **kw}
        return self.c(self.u["sales"]).put("/api/erp/delivery/config/", body, format="json")

    def test_delivery_fee_tiers(self):
        from apps.shop import delivery, inventory

        tiers = [{"from": 2_000_000, "percent": 50}, {"from": 4_000_000, "percent": 70}]
        r = self._windows(delivery_fee=400_000, free_delivery_over=6_000_000, delivery_tiers=tiers)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["delivery_tiers"], tiers)
        fin = inventory.get_settings(self.fs)
        got = [delivery.fee_for(fin, g) for g in (1_000_000, 1_999_990, 2_000_000, 3_999_990, 4_000_000, 5_999_990, 6_000_000, 9_000_000)]
        self.assertEqual(got, [400_000, 400_000, 200_000, 200_000, 120_000, 120_000, 0, 0])
        # پله‌ها باید صعودی باشند و زیر سقف رایگان
        for bad in ([{"from": 2_000_000, "percent": 50}, {"from": 4_000_000, "percent": 40}],   # درصد باید با مبلغ بالا برود
                    [{"from": 7_000_000, "percent": 50}], [{"from": 1_000_000, "percent": 100}], [{"from": "x", "percent": 5}]):
            self.assertEqual(self._windows(delivery_fee=400_000, free_delivery_over=6_000_000, delivery_tiers=bad).status_code, 400, bad)
        # بدون پله همان رفتار قبلی
        self._windows(delivery_fee=400_000, free_delivery_over=6_000_000, delivery_tiers=[])
        self.assertEqual([delivery.fee_for(inventory.get_settings(self.fs), g) for g in (1_000_000, 6_000_000)], [400_000, 0])

    def test_per_user_limit_is_a_maximum_not_a_minimum(self):
        from apps.accounts.models import User

        self.rice.per_user_limit = 2
        self.rice.stock = 50
        self.rice.save(update_fields=["per_user_limit", "stock"])

        def buy(user, qty):
            body = {"items": [{"product": self.rice.pk, "quantity": qty}], "delivery": "delivery", "address": "x", "lat": "34.8", "lng": "48.5", "payment_method": "online"}
            return self.client_for(user).post(f"/api/public/stores/{self.fs.pk}/order/", body, format="json")

        r = buy(self.buyer, 1)
        self.assertEqual(r.status_code, 201, r.data)                 # کمتر از سقف: مجاز
        self.assertEqual(buy(self.buyer, 1).status_code, 201)        # جمع شد ۲
        self.assertEqual(buy(self.buyer, 1).status_code, 400)        # بیش از سقف
        other = User.objects.create_user("09125559991")
        self.assertEqual(buy(other, 2).status_code, 201)             # دقیقا سقف: مجاز
        self.assertEqual(buy(User.objects.create_user("09125559992"), 3).status_code, 400)

    def test_inventory_summary_is_the_same_for_every_unit_and_filter(self):
        got = []
        for unit in ("warehouse", "sales", "purchasing"):
            for qs in ("", "?status=low", "?q=zzzz"):
                r = self.c(self.u[unit]).get("/api/erp/inventory/" + qs)
                self.assertEqual(r.status_code, 200)
                got.append((r.data["summary"]["items"], r.data["summary"]["sale_value"]))
        self.assertEqual(len(set(got)), 1, got)

    def test_sitemap_lists_public_pages(self):
        r = self.client.get("/sitemap.xml")
        self.assertEqual(r.status_code, 200)
        self.assertIn("application/xml", r["Content-Type"])
        body = r.content.decode()
        self.assertIn("<loc>https://nazer724.ir/</loc>", body)
        self.assertIn("<loc>https://nazer724.ir/rates</loc>", body)
        self.assertNotIn("/panel", body)

    def test_slide_upload_becomes_small_webp(self):
        from io import BytesIO

        from django.core.files.uploadedfile import SimpleUploadedFile
        from PIL import Image

        from apps.cms.models import Slide

        buf = BytesIO()
        Image.new("RGB", (3000, 1200), (200, 30, 30)).save(buf, "JPEG")
        s = Slide.objects.create(title="t", image=SimpleUploadedFile("big.jpg", buf.getvalue(), content_type="image/jpeg"))
        self.assertTrue(s.image.name.endswith(".webp"), s.image.name)
        with s.image.open("rb") as fh:
            img = Image.open(fh)
            self.assertEqual(img.format, "WEBP")
            self.assertLessEqual(max(img.size), 1600)
        s.image.storage.delete(s.image.name)

    def test_wallet_refund_flow(self):
        from apps.shop import wallet
        from apps.shop.commerce import WalletRefund, WalletTx

        wallet.credit(self.buyer, 50_000_000, WalletTx.Kind.ADMIN, "شارژ آزمایشی")           # ۵ میلیون تومان
        sales, acct = self.c(self.u["sales"]), self.c(self.u["accounting"])
        body = {"mobile": self.buyer.mobile, "amount": 3_000_000, "destination": "IR062960000000100324200001", "reason": "درخواست مشتری"}
        # فقط سرپرست فروش/مدیر؛ حسابداری و کارمند نه
        self.assertEqual(acct.post("/api/wallet-refunds/create/", body, format="json").status_code, 403)
        self.assertEqual(self.c(self.wh_emp).post("/api/wallet-refunds/create/", body, format="json").status_code, 403)
        self.assertEqual(sales.get("/api/wallet-refunds/lookup/", {"mobile": self.buyer.mobile}).data["balance"], 50_000_000)
        # اعتبارسنجی: مبلغ بیش از موجودی، کمتر از حداقل، شبا نامعتبر
        self.assertEqual(sales.post("/api/wallet-refunds/create/", {**body, "amount": 9_000_000}, format="json").status_code, 400)
        self.assertEqual(sales.post("/api/wallet-refunds/create/", {**body, "amount": 500}, format="json").status_code, 400)
        self.assertEqual(sales.post("/api/wallet-refunds/create/", {**body, "destination": "12"}, format="json").status_code, 400)
        self.assertEqual(wallet.get_wallet(self.buyer).balance, 50_000_000)
        r = sales.post("/api/wallet-refunds/create/", body, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(wallet.get_wallet(self.buyer).balance, 20_000_000)             # فوری کم شد
        rid = r.data["id"]
        # حسابداری فهرست را می‌بیند ولی تغییر نمی‌دهد
        lst = acct.get("/api/wallet-refunds/")
        self.assertEqual((lst.status_code, lst.data["can_write"], len(lst.data["results"])), (200, False, 1))
        self.assertEqual(acct.post(f"/api/wallet-refunds/{rid}/pay/", {"tracking_code": "1"}, format="json").status_code, 403)
        # واریز بدون کد پیگیری رد می‌شود؛ با کد ثبت می‌شود و دوباره قابل تغییر نیست
        self.assertEqual(sales.post(f"/api/wallet-refunds/{rid}/pay/", {}, format="json").status_code, 400)
        self.assertEqual(sales.post(f"/api/wallet-refunds/{rid}/pay/", {"tracking_code": "TRK123"}, format="json").status_code, 200)
        self.assertEqual(sales.post(f"/api/wallet-refunds/{rid}/cancel/", format="json").status_code, 400)
        self.assertEqual(WalletRefund.objects.get(pk=rid).status, "paid")
        # لغو: مبلغ به کیف پول برمی‌گردد
        r2 = sales.post("/api/wallet-refunds/create/", {**body, "amount": 1_000_000}, format="json")
        self.assertEqual(wallet.get_wallet(self.buyer).balance, 10_000_000)
        self.assertEqual(sales.post(f"/api/wallet-refunds/{r2.data['id']}/cancel/", format="json").status_code, 200)
        self.assertEqual(wallet.get_wallet(self.buyer).balance, 20_000_000)
        kinds = list(WalletTx.objects.filter(wallet__user=self.buyer).values_list("kind", flat=True))
        self.assertEqual(sorted(kinds), sorted(["admin", "withdraw", "withdraw", "refund"]))

    def test_wallet_refund_full_balance_zeroes_wallet_even_below_minimum(self):
        from apps.shop import wallet
        from apps.shop.commerce import WalletTx

        sales = self.c(self.u["sales"])
        body = {"mobile": self.buyer.mobile, "destination": "IR062960000000100324200001", "full": True}
        self.assertEqual(sales.post("/api/wallet-refunds/create/", body, format="json").status_code, 400)       # موجودی ندارد
        wallet.credit(self.buyer, 30_000, WalletTx.Kind.ADMIN, "کمتر از حداقل")                                  # ۳٬۰۰۰ تومان
        self.assertEqual(sales.post("/api/wallet-refunds/create/", {**body, "full": False, "amount": 3_000}, format="json").status_code, 400)
        r = sales.post("/api/wallet-refunds/create/", body, format="json")
        self.assertEqual((r.status_code, r.data["amount"]), (201, 30_000), r.data)
        self.assertEqual(wallet.get_wallet(self.buyer).balance, 0)

    def test_product_image_becomes_square_white_webp(self):
        from io import BytesIO

        from django.core.files.uploadedfile import SimpleUploadedFile
        from PIL import Image

        buf = BytesIO()
        Image.new("RGB", (1200, 400), (10, 120, 30)).save(buf, "JPEG")
        self.rice.image = SimpleUploadedFile("wide.jpg", buf.getvalue(), content_type="image/jpeg")
        self.rice.save()
        self.assertTrue(self.rice.image.name.endswith(".webp"), self.rice.image.name)
        with self.rice.image.open("rb") as fh:
            img = Image.open(fh)
            self.assertEqual(img.format, "WEBP")
            self.assertEqual(img.size[0], img.size[1])            # مربع
            self.assertLessEqual(img.size[0], 1000)
            self.assertGreater(min(img.convert("RGB").getpixel((5, 5))), 240)   # گوشه‌ها سفید (حاشیهٔ بوم)
        self.rice.image.storage.delete(self.rice.image.name)

    def _slot_order(self, day, start, user=None):
        body = {"items": [{"product": self.rice.pk, "quantity": 1}], "delivery": "delivery", "address": "x", "lat": "34.8",
                "lng": "48.5", "payment_method": "online", "delivery_date": day, "delivery_start": start}
        return self.client_for(user or self.buyer).post(f"/api/public/stores/{self.fs.pk}/order/", body, format="json")

    def test_slots_capacity_and_required(self):
        # بدون بازه تعریف‌شده، زمان‌بندی خاموش است و سفارش مثل قبل ثبت می‌شود
        self.assertFalse(self.client_for(self.buyer).get(f"/api/public/stores/{self.fs.pk}/delivery-slots/").data["enabled"])
        self.assertEqual(self.c(self.u["warehouse"]).put("/api/erp/delivery/config/", {}, format="json").status_code, 403)
        self.assertEqual(self._windows().status_code, 200)
        r = self.client_for(self.buyer).get(f"/api/public/stores/{self.fs.pk}/delivery-slots/")
        self.assertTrue(r.data["enabled"])
        tomorrow = r.data["days"][-1]
        day = tomorrow["date"]
        self.assertTrue(any(s["start"] == "09:00" and s["left"] == 1 for s in tomorrow["slots"]))
        # انتخاب بازه الزامی است
        body = {"items": [{"product": self.rice.pk, "quantity": 1}], "delivery": "delivery", "address": "x", "lat": "34.8",
                "lng": "48.5", "payment_method": "online"}
        self.assertEqual(self.client_for(self.buyer).post(f"/api/public/stores/{self.fs.pk}/order/", body, format="json").status_code, 400)
        ok = self._slot_order(day, "09:00")
        self.assertEqual(ok.status_code, 201, ok.data)
        self.assertEqual(ok.data["delivery_start"], "09:00:00")
        # ظرفیت ۱ پر شد
        other = User.objects.create_user("09127771999", first_name="x")
        full = self._slot_order(day, "09:00", other)
        self.assertEqual(full.status_code, 400)
        # بازه‌ی دیگر آزاد است
        self.assertEqual(self._slot_order(day, "15:00", other).status_code, 201)

    def test_auto_slot_mode_hours_and_fee_settings(self):
        from datetime import datetime

        r = self._windows(slot_mode="auto", open_time="08:00", close_time="20:00", delivery_fee=300_000, free_delivery_over=5_000_000, open_delivery="slots")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual((r.data["slot_mode"], r.data["open_time"], r.data["delivery_fee"], r.data["free_delivery_over"]), ("auto", "08:00", 300_000, 5_000_000))
        # فقط سرپرست فروش/مدیر؛ ساعت ناقص یا برعکس رد می‌شود
        bad = self._windows(open_time="20:00", close_time="08:00")
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(self._windows(open_time="08:00").status_code, 400)
        self._windows(slot_mode="auto", open_time="08:00", close_time="20:00", delivery_fee=300_000, free_delivery_over=5_000_000, open_delivery="slots")
        info = self.client_for(self.buyer).get(f"/api/public/stores/{self.fs.pk}/delivery-slots/").data
        self.assertEqual((info["mode"], info["delivery_fee"], info["free_delivery_over"], info["close_time"]), ("auto", 300_000, 5_000_000, "20:00"))
        self.assertIsNotNone(info["preview"])
        # انتخاب خودکار: پیش از پایان کار همان روز، بعد از پایان کار از فردا
        from apps.shop import delivery

        tz = timezone.get_current_timezone()
        morning = timezone.make_aware(datetime(2030, 1, 2, 7, 0), tz)
        night = timezone.make_aware(datetime(2030, 1, 2, 21, 0), tz)
        self.assertEqual(delivery.auto_pick(self.fs, morning)[:2][0].isoformat(), "2030-01-02")
        self.assertEqual(str(delivery.auto_pick(self.fs, morning)[1]), "09:00:00")
        self.assertEqual(delivery.auto_pick(self.fs, night)[0].isoformat(), "2030-01-03")
        # ثبت سفارش بدون انتخاب بازه: به ترتیب ظرفیت‌ها پر می‌شود (۹:۰۰ ظرفیت ۱، ۱۵:۰۰ ظرفیت ۲) و کسی دو بار در یک بازه بیش از ظرفیت نمی‌افتد
        got = []
        for i in range(3):
            u = User.objects.create_user(f"091255{50100 + i}", first_name="x")
            body = {"items": [{"product": self.rice.pk, "quantity": 1}], "delivery": "delivery", "address": "x", "lat": "34.8",
                    "lng": "48.5", "payment_method": "online"}
            r = self.client_for(u).post(f"/api/public/stores/{self.fs.pk}/order/", body, format="json")
            self.assertEqual(r.status_code, 201, r.data)
            got.append((r.data["delivery_date"], r.data["delivery_start"]))
        self.assertEqual(got, sorted(got))
        for slot in set(got):
            self.assertLessEqual(got.count(slot), 1 if slot[1] == "09:00:00" else 2)

    def test_slots_stay_inside_hours_and_open_store_ships_asap(self):
        from datetime import datetime

        from apps.shop import delivery

        # بازه‌ی ۱۵ تا ۱۷ بیرون از ساعت ۸ تا ۱۶ است: ذخیره نمی‌شود و پیام روشن می‌دهد
        bad = self._windows(open_time="08:00", close_time="16:00")
        self.assertEqual(bad.status_code, 400)
        self.assertIn("بیرون از ساعت فعالیت", str(bad.data))
        # با ساعت گسترده‌تر ذخیره می‌شود؛ بعداً ساعت جمع شود، بازه‌ی بیرونی دیگر به مشتری پیشنهاد نمی‌شود
        self.assertEqual(self._windows(open_time="08:00", close_time="18:00", open_delivery="asap", asap_minutes=45).status_code, 200)
        from apps.shop.erp import StoreSettings
        StoreSettings.objects.filter(store=self.fs).update(close_time="12:00")
        tz = timezone.get_current_timezone()
        early = timezone.make_aware(datetime(2030, 1, 2, 6, 0), tz)          # قبل از بازشدن
        noon = timezone.make_aware(datetime(2030, 1, 2, 10, 0), tz)           # فروشگاه باز
        night = timezone.make_aware(datetime(2030, 1, 2, 13, 0), tz)          # بسته
        self.assertTrue(all(s["start"] == "09:00" for d in delivery.slots(self.fs, early) for s in d["slots"]))
        self.assertFalse(delivery.asap_now(self.fs, early))
        self.assertEqual(delivery.auto_pick(self.fs, early)[1].strftime("%H:%M"), "09:00")
        # باز + ارسال فوری: بدون بازه‌ی مشخص (حتی اگر مشتری چیزی بفرستد، در حالت خودکار نادیده است)
        self.assertTrue(delivery.asap_now(self.fs, noon))
        self.assertIsNone(delivery.auto_pick(self.fs, noon))
        info = delivery.info(self.fs, noon)
        self.assertEqual((info["asap"], info["asap_minutes"], info["preview"]), (True, 45, None))
        # بسته: از فردا صبح
        self.assertFalse(delivery.asap_now(self.fs, night))
        self.assertEqual(delivery.auto_pick(self.fs, night)[0].isoformat(), "2030-01-03")
        self.assertFalse(delivery.info(self.fs, night)["asap"])
        # انتخاب «بازه‌های همان روز» در ساعت فعالیت: ارسال فوری خاموش
        StoreSettings.objects.filter(store=self.fs).update(open_delivery="slots")
        self.assertFalse(delivery.asap_now(self.fs, noon))
        self.assertEqual(delivery.auto_pick(self.fs, noon)[0].isoformat(), "2030-01-03")       # امروز بازه‌ی داخل ساعت کاری نمانده
        # بدون ساعت فعالیت، «باز بودن» معنا ندارد و ارسال فوری هیچ‌وقت فعال نمی‌شود
        StoreSettings.objects.filter(store=self.fs).update(open_delivery="asap", open_time=None, close_time=None)
        self.assertFalse(delivery.asap_now(self.fs, noon))
        # ساعت فعالیت با گزینه‌ی نامعتبر
        self.assertEqual(self._windows(open_delivery="x").status_code, 400)

    def test_report_center_all_reports_by_role(self):
        from apps.shop import report_center

        self._buy()
        # یک سفارش برای پر شدن گزارش‌های فروش
        self._windows()
        day = self.client_for(self.buyer).get(f"/api/public/stores/{self.fs.pk}/delivery-slots/").data["days"][-1]["date"]
        self._slot_order(day, "15:00")
        clients = {"manager": self.c(self.owner), **{k: self.c(v) for k, v in self.u.items()}}
        expect = {"manager": {r.key for r in report_center.REPORTS}}
        for unit in self.u:
            expect[unit] = {r.key for r in report_center.REPORTS if unit in r.units}
        for who, cl in clients.items():
            lst = cl.get("/api/erp/report-center/")
            self.assertEqual(lst.status_code, 200, who)
            got = {r["key"] for g in lst.data["groups"] for r in g["reports"]}
            self.assertEqual(got, expect[who], who)
            for key in got:
                r = cl.get(f"/api/erp/report-center/{key}/")
                self.assertEqual(r.status_code, 200, (who, key, getattr(r, "data", "")))
                self.assertTrue(r.data["columns"], (who, key))
                keys = {c["key"] for c in r.data["columns"]}
                if who == "warehouse":                         # انبار هیچ مبلغی نمی‌بیند
                    self.assertFalse([c for c in r.data["columns"] if c["sens"]], (who, key))
                if who == "sales":                             # فروش قیمت خرید/سود نمی‌بیند
                    self.assertFalse([c for c in r.data["columns"] if c["sens"] == "cost"], (who, key))
                csvr = cl.get(f"/api/erp/report-center/{key}/", {"download": "csv"})
                self.assertEqual(csvr.status_code, 200, (who, key))
                self.assertIn("text/csv", csvr["Content-Type"])
            # گزارش واحد دیگر ممنوع
            other = next(iter(set(report_center.BY_KEY) - got), None)
            if other:
                self.assertEqual(cl.get(f"/api/erp/report-center/{other}/").status_code, 403, (who, other))
        # کارمند عادی و خریدار گزارشی ندارند
        self.assertEqual(self.c(self.wh_emp).get("/api/erp/report-center/").status_code, 403)
        self.assertEqual(self.client_for(self.buyer).get("/api/erp/report-center/").status_code, 403)
        pb = clients["purchasing"].get("/api/erp/report-center/purchase_by_product/").data
        self.assertEqual(pb["rows"][0]["name"], self.rice.name)
        self.assertEqual(clients["accounting"].get("/api/erp/report-center/supplier_balances/").status_code, 200)

    def test_store_data_export_and_import(self):
        import io

        from django.core.files.uploadedfile import SimpleUploadedFile
        from openpyxl import Workbook, load_workbook
        from apps.shop.erp import StockMovement
        from apps.shop.models import ShopProduct

        self._buy()
        mgr = self.c(self.owner)
        self.assertEqual(self.c(self.u["purchasing"]).get("/api/erp/data/export/").status_code, 403)
        r = mgr.get("/api/erp/data/export/")
        self.assertEqual(r.status_code, 200)
        wb = load_workbook(io.BytesIO(r.content))
        for name in ("راهنما", "کالاها", "تامین‌کنندگان", "فاکتورهای خرید", "اقلام خرید", "حرکت انبار", "سفارش‌ها", "مشتریان", "کارکنان", "تنظیمات"):
            self.assertIn(name, wb.sheetnames)
        self.assertEqual(wb["کالاها"]["A2"].value, "برنج")
        # قالب و ورود کالاها
        self.assertEqual(mgr.get("/api/erp/data/template/products/").status_code, 200)

        def xlsx(headers, rows, name="x.xlsx"):
            w = Workbook(); ws = w.active; ws.append(headers)
            for row in rows:
                ws.append(row)
            b = io.BytesIO(); w.save(b)
            return SimpleUploadedFile(name, b.getvalue(), content_type="application/octet-stream")

        from apps.shop.data_exchange import PRODUCT_COLS

        rows = [["روغن ویژه", "لادن", "OIL-1", "B2", "عدد", 250000, 300000, 200000, 40, 5, "", ""],
                ["برنج", "", "", "", "", 120000, "", "", "", "", "", ""]]          # دومی: کالای موجود (ویرایش قیمت)
        dry = mgr.post("/api/erp/data/import/products/", {"file": xlsx(PRODUCT_COLS, rows)}, format="multipart")
        self.assertEqual(dry.status_code, 200, dry.data)
        self.assertTrue(dry.data["ok"])
        self.assertEqual((dry.data["created"], dry.data["updated"]), (1, 1))
        self.assertFalse(ShopProduct.objects.filter(sku="OIL-1").exists())              # بررسی، ذخیره نکرد
        ok = mgr.post("/api/erp/data/import/products/", {"file": xlsx(PRODUCT_COLS, rows), "apply": "1"}, format="multipart")
        self.assertTrue(ok.data["applied"], ok.data)
        oil = ShopProduct.objects.get(sku="OIL-1")
        self.assertEqual((oil.price, oil.old_price, oil.cost_price, oil.stock, oil.is_active), (2_500_000, 3_000_000, 2_000_000, 40, True))
        self.assertTrue(StockMovement.objects.filter(product=oil, kind="opening", qty=40).exists())
        self.rice.refresh_from_db()
        self.assertEqual(self.rice.price, 1_200_000)
        self.assertEqual(self.rice.stock, 70)                                            # موجودی کالای موجود دست‌نخورده
        # دوباره ورود = ویرایش، بدون کالای تکراری
        again = mgr.post("/api/erp/data/import/products/", {"file": xlsx(PRODUCT_COLS, rows), "apply": "1"}, format="multipart")
        self.assertEqual((again.data["created"], again.data["updated"]), (0, 2))
        self.assertEqual(ShopProduct.objects.filter(sku="OIL-1").count(), 1)
        # خطا: واحد نامعتبر و قیمت منفی؛ هیچ چیز ذخیره نمی‌شود
        bad = mgr.post("/api/erp/data/import/products/", {"file": xlsx(PRODUCT_COLS, [["کالای بد", "", "BAD", "", "تن", -5, "", "", "", "", "", ""]]), "apply": "1"}, format="multipart")
        self.assertFalse(bad.data["ok"])
        self.assertTrue(bad.data["errors"])
        self.assertFalse(ShopProduct.objects.filter(sku="BAD").exists())
        # رفت‌وبرگشت: خروجی کالاها دوباره قابل ورود است
        rt = SimpleUploadedFile("export.xlsx", r.content)
        back = mgr.post("/api/erp/data/import/products/", {"file": rt}, format="multipart")
        self.assertTrue(back.data["ok"], back.data)
        # تامین‌کنندگان
        sup = mgr.post("/api/erp/data/import/suppliers/", {"file": xlsx(["نام تامین‌کننده", "تلفن", "نشانی", "یادداشت"], [["شرکت تازه", "09120001111", "همدان", ""]]), "apply": "1"}, format="multipart")
        self.assertEqual(sup.data["created"], 1, sup.data)
        self.assertEqual(self.c(self.u["purchasing"]).post("/api/erp/data/import/suppliers/", {"file": xlsx(["نام تامین‌کننده"], [["x"]])}, format="multipart").status_code, 403)

    def test_store_categories_by_manager_and_sales_head(self):
        from apps.shop.models import ShopCategory, ShopProduct

        glob = ShopCategory.objects.create(name="مشترک")
        other_owner = User.objects.create_user("09127779000", role=Role.STORE)
        other = Store.objects.create(owner=other_owner, name="دیگر", address="x", status=Store.Status.ACTIVE, is_featured=True)
        mgr, sales = self.c(self.owner), self.c(self.u["sales"])
        r = sales.post("/api/shop-categories/", {"name": "حبوبات"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        cat = ShopCategory.objects.get(pk=r.data["id"])
        self.assertEqual(cat.store_id, self.fs.pk)
        self.assertEqual(mgr.post("/api/shop-categories/", {"name": "غلات"}, format="json").status_code, 201)
        # نام تکراری (با مشترک یا همین فروشگاه) و نام خالی
        self.assertEqual(mgr.post("/api/shop-categories/", {"name": "مشترک"}, format="json").status_code, 400)
        self.assertEqual(mgr.post("/api/shop-categories/", {"name": "حبوبات"}, format="json").status_code, 400)
        # واحدهای دیگر و کارمند عادی نمی‌سازند
        self.assertEqual(self.c(self.u["purchasing"]).post("/api/shop-categories/", {"name": "x"}, format="json").status_code, 403)
        self.assertEqual(self.c(self.wh_emp).post("/api/shop-categories/", {"name": "x"}, format="json").status_code, 403)
        self.assertEqual(self.client_for(self.buyer).post("/api/shop-categories/", {"name": "x"}, format="json").status_code, 403)
        # دسته‌ی مشترک را فروشگاه نه ویرایش می‌کند نه حذف
        self.assertEqual(mgr.patch(f"/api/shop-categories/{glob.pk}/", {"name": "n"}, format="json").status_code, 404)
        self.assertEqual(mgr.delete(f"/api/shop-categories/{glob.pk}/").status_code, 404)
        # فهرست: مشترک + دسته‌های همین فروشگاه؛ فروشگاه دیگر دسته‌ی ما را نمی‌بیند
        names = {c["name"] for c in sales.get("/api/shop-categories/").data}
        self.assertEqual(names, {"مشترک", "حبوبات", "غلات"})
        self.assertEqual({c["name"] for c in self.c(other_owner).get("/api/shop-categories/").data}, {"مشترک"})
        self.assertEqual({c["name"] for c in APIClient().get("/api/shop-categories/").data}, {"مشترک"})
        # کالا با دسته‌ی فروشگاه دیگر ثبت نمی‌شود، با دسته‌ی خودی و مشترک می‌شود
        theirs = ShopCategory.objects.create(name="دیگران", store=other)
        body = {"name": "نخود", "price": 100000, "unit": "kg"}
        self.assertEqual(mgr.post("/api/shop-products/", {**body, "category": theirs.pk}, format="json").status_code, 400)
        ok = mgr.post("/api/shop-products/", {**body, "category": cat.pk}, format="json")
        self.assertEqual(ok.status_code, 201, ok.data)
        # حذف دسته: کالا می‌ماند و بدون دسته می‌شود
        self.assertEqual(sales.delete(f"/api/shop-categories/{cat.pk}/").status_code, 204)
        self.assertIsNone(ShopProduct.objects.get(pk=ok.data["id"]).category_id)
        rn = sales.patch(f"/api/shop-categories/{ShopCategory.objects.get(name='غلات').pk}/", {"name": "غلات و برنج"}, format="json")
        self.assertEqual(rn.status_code, 200, rn.data)

    def test_bundle_hidden_products_are_explained(self):
        from apps.shop.models import ShopProduct

        mgr = self.c(self.owner)
        hidden = ShopProduct.objects.create(store=self.fs, name="پنهان", price=500_000, status="approved", is_active=False)
        r = mgr.post("/api/shop-bundles/", {"title": "ب", "price": 900_000, "items": [{"product": hidden.pk, "quantity": 1}]}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("پنهان", str(r.data))
        ok = mgr.post("/api/shop-bundles/", {"title": "بسته", "price": 900_000, "items": [{"product": self.rice.pk, "quantity": 1}]}, format="json")
        self.assertEqual(ok.status_code, 201, ok.data)
        self.assertEqual(ok.data["hidden_reason"], "")
        self.assertEqual(len(APIClient().get(f"/api/public/stores/{self.fs.pk}/bundles/").data), 1)
        # بعداً کالا پنهان می‌شود: بسته از سایت می‌رود و دلیلش در پنل نوشته می‌شود
        self.rice.is_active = False
        self.rice.save()
        self.assertEqual(APIClient().get(f"/api/public/stores/{self.fs.pk}/bundles/").data, [])
        self.assertIn(self.rice.name, mgr.get("/api/shop-bundles/").data[0]["hidden_reason"])

    def test_weighted_product_price_per_kg(self):
        from apps.shop.models import ShopProduct

        sales, mgr = self.c(self.u["sales"]), self.c(self.owner)
        # برنج ۱۰ کیلویی: کیلویی ۱۰۰ هزار تومان (۱٬۰۰۰٬۰۰۰ ریال) × ۱۰ کیلو = ۱ میلیون تومان؛ فروش با ۱۰٪ تخفیف
        body = {"name": "برنج محسن ۱۰ کیلویی", "unit": "kg", "price_per_kg": 1_000_000, "weight_kg": "10", "price": 9_000_000}
        r = sales.post("/api/shop-products/", body, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual((r.data["old_price"], r.data["price"], r.data["discount_percent"], r.data["weight_kg"]), (10_000_000, 9_000_000, 10, "10.000"))
        pid = r.data["id"]
        # قیمت فروش بالاتر از قیمت وزنی رد می‌شود
        self.assertEqual(sales.patch(f"/api/shop-products/{pid}/", {"price": 11_000_000}, format="json").status_code, 400)
        # تغییر قیمت هر کیلو، قیمت مصرف‌کننده را دوباره حساب می‌کند
        up = sales.patch(f"/api/shop-products/{pid}/", {"price_per_kg": 1_100_000}, format="json")
        self.assertEqual((up.status_code, up.data["old_price"]), (200, 11_000_000), up.data)
        # وزن اعشاری و گرد شدن به تومان: ۱٫۲۵ × ۸۳٬۳۳۳ ریال
        up = sales.patch(f"/api/shop-products/{pid}/", {"price_per_kg": 833_330, "weight_kg": "1.25", "price": 1_000_000}, format="json")
        self.assertEqual(up.data["old_price"], 1_041_660)
        # فقط یکی از دو فیلد
        self.assertEqual(sales.patch(f"/api/shop-products/{pid}/", {"weight_kg": None}, format="json").status_code, 400)
        self.assertEqual(sales.patch(f"/api/shop-products/{pid}/", {"weight_kg": "0"}, format="json").status_code, 400)
        # واحد خرید قیمت و وزن نمی‌گذارد
        self.assertEqual(self.c(self.u["purchasing"]).patch(f"/api/shop-products/{pid}/", {"weight_kg": "5"}, format="json").status_code, 403)
        # خالی کردن هر دو: به کالای عادی برمی‌گردد
        off = mgr.patch(f"/api/shop-products/{pid}/", {"price_per_kg": None, "weight_kg": None}, format="json")
        self.assertEqual(off.status_code, 200, off.data)
        self.assertIsNone(ShopProduct.objects.get(pk=pid).weight_kg)
        # مشتری مشخصات وزنی را در فهرست عمومی می‌بیند
        sales.patch(f"/api/shop-products/{pid}/", {"price_per_kg": 1_000_000, "weight_kg": "10", "price": 9_000_000}, format="json")
        pub = [p for p in APIClient().get(f"/api/public/stores/{self.fs.pk}/shop/").data if p["id"] == pid][0]
        self.assertEqual((pub["price_per_kg"], pub["weight_kg"]), (1_000_000, "10.000"))
        # قیمت مصرف‌کننده را می‌شود مستقیم فرستاد (قیمت هر کیلو فقط مرجع است)؛ فروش بیشتر از آن رد می‌شود
        ok = sales.patch(f"/api/shop-products/{pid}/", {"price_per_kg": 1_100_000, "weight_kg": "10", "old_price": 10_500_000, "price": 9_000_000}, format="json")
        self.assertEqual(ok.status_code, 200, ok.data)
        self.assertEqual(ShopProduct.objects.get(pk=pid).old_price, 10_500_000)
        bad = sales.patch(f"/api/shop-products/{pid}/", {"price_per_kg": 1_100_000, "weight_kg": "10", "old_price": 10_500_000, "price": 11_000_000}, format="json")
        self.assertEqual(bad.status_code, 400)

    def test_weight_variants_share_a_group_but_stay_separate_products(self):
        """چند وزن یک کالا: هر وزن محصول مستقل (موجودی/سفارش خودش) است و فقط با variant_group در ویترین کنار هم می‌آید."""
        from apps.shop.models import ShopProduct

        mgr = self.c(self.owner)
        ids = []
        for kg, stock in (("1", 10), ("2", 5), ("3", 0)):
            r = mgr.post("/api/shop-products/", {
                "name": f"مرغ منجمد {kg} کیلویی", "unit": "kg", "price_per_kg": 2_000_000, "weight_kg": kg, "price": 2_000_000 * int(kg),
                "stock": stock, "variant_group": "g1", "variant_label": f"{kg} کیلو"}, format="json")
            self.assertEqual(r.status_code, 201, r.data)
            ids.append(r.data["id"])
        rows = ShopProduct.objects.filter(pk__in=ids)
        self.assertEqual({p.variant_group for p in rows}, {"g1"})
        self.assertEqual(sorted(p.stock for p in rows), [0, 5, 10])
        pub = [p for p in APIClient().get(f"/api/public/stores/{self.fs.pk}/shop/").data if p["id"] in ids]
        self.assertEqual(len(pub), 2)                       # وزن ناموجود (۰) تا موجود شدن از فهرست مشتری بیرون است
        self.assertTrue(all(p["variant_group"] == "g1" and p["variant_label"] for p in pub))
        # سرپرست فروش هم می‌تواند وزن جدیدی به گروه اضافه کند
        r = self.c(self.u["sales"]).post("/api/shop-products/", {
            "name": "مرغ منجمد ۵ کیلویی", "unit": "kg", "price_per_kg": 2_000_000, "weight_kg": "5", "price": 10_000_000,
            "variant_group": "g1", "variant_label": "5 کیلو", "stock": 3}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        # موجودی اولیه هنگام ساخت مجاز است و در دفتر انبار ثبت می‌شود؛ ولی بعداً سرپرست فروش نمی‌تواند آن را دست بزند
        self.assertEqual(ShopProduct.objects.get(pk=r.data["id"]).stock, 3)
        self.assertEqual(self.c(self.u["sales"]).patch(f"/api/shop-products/{r.data['id']}/", {"stock": 99}, format="json").status_code, 403)

    def test_sales_pack_draws_stock_and_cost_from_the_base_product(self):
        """بستهٔ فروش (کیسهٔ ۱۰ کیلویی) موجودی ندارد: از کالای اصلی (کیلو) کم می‌شود و قیمت تمام‌شدهٔ هر کیسه = قیمت کیلو × ۱۰."""
        from apps.shop import order_services
        from apps.shop.erp_reports import inventory_rows
        from apps.shop.models import ShopProduct
        from apps.shop.orders import Order

        sales = self.c(self.u["sales"])
        r = sales.post("/api/shop-products/", {"name": "برنج کیسه ۱۰ کیلویی", "unit": "pack", "price": 7_000_000, "old_price": 7_500_000,
                                               "base_product": self.rice.pk, "base_qty": 10, "stock": 999}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        pack = ShopProduct.objects.get(pk=r.data["id"])
        self.assertIsNone(pack.stock)                                   # موجودی اولیه نادیده گرفته شد
        self.assertEqual(r.data["stock"], 5)                            # ۵۰ کیلو ÷ ۱۰
        self.assertNotIn("cost_price", r.data)                          # قیمت خرید برای فروش پنهان است
        self.assertEqual(pack.unit_cost, 6_000_000)                     # قیمت خرید ۶۰۰هزار × ۱۰
        # ثبت‌نام بسته برای کالای فروشگاهی دیگر یا خودش ممکن نیست
        self.assertEqual(sales.patch(f"/api/shop-products/{pack.pk}/", {"base_product": pack.pk}, format="json").status_code, 400)

        def buy(pid, qty):
            return self.client_for(self.buyer).post(f"/api/public/stores/{self.fs.pk}/order/", {
                "items": [{"product": pid, "quantity": qty}], "delivery": "delivery", "address": "x", "lat": "34.8", "lng": "48.5",
                "payment_method": "online"}, format="json")

        pub_ids = {p["id"] for p in APIClient().get(f"/api/public/stores/{self.fs.pk}/shop/").data}
        self.assertIn(pack.pk, pub_ids)
        self.assertNotIn(self.rice.pk, pub_ids)                         # کالای اصلی که بسته دارد مستقیم عرضه نمی‌شود
        self.assertEqual(buy(self.rice.pk, 1).status_code, 400)
        self.assertEqual(buy(pack.pk, 6).status_code, 400)              # فقط ۵ کیسه موجود است
        ok = buy(pack.pk, 2)
        self.assertEqual(ok.status_code, 201, ok.data)
        self.rice.refresh_from_db()
        self.assertEqual(self.rice.stock, 30)                           # ۲ کیسه × ۱۰ کیلو
        item = Order.objects.get(pk=ok.data["id"]).items.get()
        self.assertEqual((item.cost_price, item.quantity), (6_000_000, 2))
        # گزارش انبار: بسته ردیف جدا ندارد و ارزش فقط یک‌بار (روی کالای اصلی) می‌آید؛ سود از قیمت واقعی هر کیسه
        rows = inventory_rows(self.fs)
        self.assertNotIn(pack.pk, [x["id"] for x in rows])
        row = [x for x in rows if x["id"] == self.rice.pk][0]
        self.assertEqual((row["value"], row["sale_value"], row["margin"]), (30 * 600_000, 30 * 700_000, 14.3))
        # لغو سفارش، کیلوها را به کالای اصلی برمی‌گرداند
        order_services.release_unpaid_order(Order.objects.get(pk=ok.data["id"]), "آزمایش")
        self.rice.refresh_from_db()
        self.assertEqual(self.rice.stock, 50)

    def test_pick_receipt_shows_total_but_never_to_warehouse(self):
        self._buy()
        self._windows()
        day = self.client_for(self.buyer).get(f"/api/public/stores/{self.fs.pk}/delivery-slots/").data["days"][-1]["date"]
        oid = self._slot_order(day, "15:00").data["id"]
        from apps.shop.orders import Order
        Order.objects.filter(pk=oid).update(status="preparing")        # پس از تایید فروش؛ پیش از آن انبار سفارش را نمی‌بیند
        for who in ("manager", "sales", "warehouse"):
            cl = self.c(self.owner if who == "manager" else self.u[who])
            d = cl.get(f"/api/orders/{oid}/documents/", {"kind": "warehouse"})
            self.assertEqual(d.status_code, 200, (who, d.data))
            if who == "warehouse":
                self.assertNotIn("money", d.data)
                self.assertFalse({"total", "price", "payment_method_display"} & set(d.data))
                self.assertFalse(any("price" in i or "line_total" in i for i in d.data["items"]))
            else:
                self.assertGreater(d.data["money"]["total"], 0)

    def test_purchasing_exports(self):
        today = timezone.localdate()
        self._buy()
        pur, wh, sales = self.c(self.u["purchasing"]), self.c(self.u["warehouse"]), self.c(self.u["sales"])
        for name in ("inventory", "purchases", "purchase_items", "suppliers", "movements", "expiry"):
            r = pur.get(f"/api/erp/export/{name}/")
            self.assertEqual(r.status_code, 200, name)
            self.assertIn("text/csv", r["Content-Type"])
        body = pur.get("/api/erp/export/purchase_items/").content.decode("utf-8")
        self.assertIn(self.rice.name, body)
        sup = pur.get("/api/erp/export/suppliers/").content.decode("utf-8")
        self.assertIn("13000000", sup.replace(",", ""))                      # جمع خرید و مانده‌ی بدهی
        self.assertEqual(wh.get("/api/erp/export/purchase_items/").status_code, 403)
        self.assertEqual(wh.get("/api/erp/export/expiry/").status_code, 200)
        self.assertEqual(sales.get("/api/erp/export/expiry/").status_code, 403)

    def test_order_tracking_events_actor_and_unpaid_search(self):
        self._windows()
        day = self.client_for(self.buyer).get(f"/api/public/stores/{self.fs.pk}/delivery-slots/").data["days"][-1]["date"]
        oid = self._slot_order(day, "15:00").data["id"]                # آنلاین و پرداخت‌نشده
        sales = self.c(self.u["sales"])
        self.assertEqual(sales.get(f"/api/orders/{oid}/").status_code, 404)           # بدون track دیده نمی‌شود
        d = sales.get(f"/api/orders/{oid}/", {"track": 1})
        self.assertEqual(d.status_code, 200, d.data)
        self.assertEqual(d.data["events"][0]["status"], "awaiting_payment")
        self.assertIn("actor_label", d.data["events"][0])
        self.assertEqual(self.c(self.u["warehouse"]).get(f"/api/orders/{oid}/", {"track": 1}).status_code, 404)
        found = sales.get("/api/orders/", {"search": self.buyer.mobile, "track": 1})
        self.assertTrue(any(r["id"] == oid for r in found.data["results"]))
        # مشتری نام انجام‌دهنده را نمی‌بیند
        mine = self.client_for(self.buyer).get("/api/public/orders/mine/").data
        rows = mine["results"] if isinstance(mine, dict) else mine
        self.assertNotIn("actor_label", rows[0]["events"][0])

    def test_sales_head_reschedules_order_and_closure(self):
        self._windows()
        day = self.client_for(self.buyer).get(f"/api/public/stores/{self.fs.pk}/delivery-slots/").data["days"][-1]["date"]
        o = self._slot_order(day, "15:00")
        self.assertEqual(o.status_code, 201, o.data)
        url = f"/api/orders/{o.data['id']}/schedule/"
        from apps.shop.orders import Order
        Order.objects.filter(pk=o.data["id"]).update(status="new", payment_status="paid")
        emp = User.objects.create_user("09127773010", role=Role.STORE)
        from apps.shop.erp import StoreStaff
        StoreStaff.objects.create(store=self.fs, user=emp, unit="sales")
        body = {"delivery_date": day, "delivery_start": "19:00", "delivery_end": "21:00", "note": "پیک شب"}
        self.assertIn(self.c(self.u["warehouse"]).post(url, body, format="json").status_code, (403, 404))
        self.assertIn(self.c(User.objects.get(pk=emp.pk)).post(url, body, format="json").status_code, (403, 404))
        n0 = Notification.objects.filter(user=self.buyer).count()
        r = self.c(self.u["sales"]).post(url, body, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["delivery_start"], "19:00:00")
        self.assertEqual(Notification.objects.filter(user=self.buyer).count(), n0 + 1)
        # برنامه‌ی ارسال برای فروش و انبار دیده می‌شود، برای خرید نه
        self.assertEqual(self.c(self.u["sales"]).get("/api/erp/delivery/").status_code, 200)
        self.assertEqual(self.c(self.u["purchasing"]).get("/api/erp/delivery/").status_code, 403)
        # روز تعطیل از بازه‌ها حذف می‌شود
        self.assertEqual(self.c(self.u["sales"]).post("/api/erp/delivery/closures/", {"date": day, "note": "تعطیل"}, format="json").status_code, 201)
        days = [d["date"] for d in self.client_for(self.buyer).get(f"/api/public/stores/{self.fs.pk}/delivery-slots/").data["days"]]
        self.assertNotIn(day, days)

    def _tire_form(self, product, **over):
        from io import BytesIO

        from django.core.files.uploadedfile import SimpleUploadedFile
        from PIL import Image

        def img(name):
            buf = BytesIO()
            Image.new("RGB", (60, 40), "white").save(buf, "PNG")
            return SimpleUploadedFile(name, buf.getvalue(), content_type="image/png")

        body = {"product": product.pk, "quantity": 4, "first_name": "محمد", "last_name": "عرب‌زاده", "national_id": "3860466038",
                "mobile": "09187081924", "province": "همدان", "county": "همدان", "postal_code": "6517797819", "address": "بلوار شهید احمدی",
                "car_maker": "ایران خودرو", "car_model": "پژو 206", "plate_1": "26", "plate_letter": "ج", "plate_3": "619", "plate_region": "18",
                "engine_no": "165A0252157", "chassis_no": "NAAR63HMFRDG881413", "vin": "NAAR63HMFRDG81413", "green_card_no": "61375788196",
                "national_front": img("a.png"), "national_back": img("b.png"), "car_front": img("c.png"), "car_back": img("d.png"), **over}
        return self.client_for(self.buyer).post(f"/api/public/stores/{self.fs.pk}/requests/", body, format="multipart")

    def test_tire_request_flow(self):
        from apps.shop.commerce import PurchaseRequest
        from apps.shop.models import ShopProduct

        tire = ShopProduct.objects.create(store=self.fs, name="لاستیک ۲۰۵/۶۰R14", price=16_500_000, status="approved", stock=20, needs_request=True)
        order = lambda qty: self.client_for(self.buyer).post(f"/api/public/stores/{self.fs.pk}/order/", {
            "items": [{"product": tire.pk, "quantity": qty}], "delivery": "delivery", "address": "x", "lat": "34.8", "lng": "48.5",
            "payment_method": "online"}, format="json")
        self.assertEqual(order(1).status_code, 400)                                         # بدون درخواست تاییدشده خرید ممکن نیست
        # اعتبارسنجی فرم
        bad = self._tire_form(tire, national_id="1234567890")
        self.assertEqual(bad.status_code, 400)
        self.assertIn("national_id", bad.data)
        self.assertEqual(self._tire_form(self.rice).status_code, 400)       # کالای بدون درخواست
        r = self._tire_form(tire)
        self.assertEqual(r.status_code, 201, r.data)
        rid = r.data["id"]
        self.assertEqual(self._tire_form(tire).status_code, 400)                              # درخواست باز تکراری
        self.assertTrue(Notification.objects.filter(user=self.u["sales"], title__contains="درخواست خرید جدید").exists())
        # فقط واحد فروش می‌بیند و مدارک را می‌خواند
        sales, wh = self.c(self.u["sales"]), self.c(self.u["warehouse"])
        lst = sales.get("/api/purchase-requests/")
        self.assertEqual((lst.status_code, lst.data["counts"]["pending"], lst.data["results"][0]["national_id"]), (200, 1, "3860466038"))
        self.assertEqual(wh.get("/api/purchase-requests/").status_code, 403)
        self.assertEqual(sales.get(f"/api/purchase-requests/{rid}/doc/national_front/").status_code, 200)
        self.assertEqual(self.c(self.buyer).get(f"/api/purchase-requests/{rid}/doc/national_front/").status_code, 403)
        self.assertEqual(sales.get(f"/api/purchase-requests/{rid}/doc/nope/").status_code, 404)
        self.assertEqual(order(1).status_code, 400)                                         # هنوز تایید نشده
        # رد نیازمند علت است؛ تایید با تعداد کمتر
        self.assertEqual(wh.post(f"/api/purchase-requests/{rid}/approve/", {}, format="json").status_code, 403)
        self.assertEqual(sales.post(f"/api/purchase-requests/{rid}/reject/", {}, format="json").status_code, 400)
        self.assertEqual(sales.post(f"/api/purchase-requests/{rid}/approve/", {"quantity": 9}, format="json").status_code, 400)
        ok = sales.post(f"/api/purchase-requests/{rid}/approve/", {"quantity": 2, "note": "مدارک کامل است"}, format="json")
        self.assertEqual((ok.status_code, ok.data["status"], ok.data["quantity"]), (200, "approved", 2), ok.data)
        self.assertEqual(sales.post(f"/api/purchase-requests/{rid}/reject/", {"note": "x"}, format="json").status_code, 400)   # دوباره بررسی نمی‌شود
        mine = self.c(self.buyer).get(f"/api/my/requests/?store={self.fs.pk}")
        self.assertEqual([(x["status"], x["quantity"]) for x in mine.data], [("approved", 2)])
        # سفارش: بیش از تعداد تاییدشده رد می‌شود؛ تا سقف ثبت می‌شود و درخواست مصرف می‌شود
        self.assertEqual(order(3).status_code, 400)
        placed = order(2)
        self.assertEqual(placed.status_code, 201, placed.data)
        self.assertEqual(PurchaseRequest.objects.get(pk=rid).status, "ordered")
        self.assertEqual(order(1).status_code, 400)                                         # سهمیه مصرف شد
        # لغو سفارش پرداخت‌نشده، درخواست را برمی‌گرداند
        from apps.shop import order_services
        from apps.shop.orders import Order
        order_services.release_unpaid_order(Order.objects.get(pk=placed.data["id"]), "آزمون")
        self.assertEqual(PurchaseRequest.objects.get(pk=rid).status, "approved")

    def test_tire_request_rejected_has_reason_for_customer(self):
        from apps.shop.models import ShopProduct

        tire = ShopProduct.objects.create(store=self.fs, name="لاستیک", price=10_000_000, status="approved", stock=5, needs_request=True)
        rid = self._tire_form(tire).data["id"]
        r = self.c(self.u["sales"]).post(f"/api/purchase-requests/{rid}/reject/", {"note": "تصویر کارت ملی خوانا نیست"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        mine = self.c(self.buyer).get("/api/my/requests/").data[0]
        self.assertEqual((mine["status"], mine["review_note"]), ("rejected", "تصویر کارت ملی خوانا نیست"))
        self.assertTrue(Notification.objects.filter(user=self.buyer, title="درخواست شما رد شد").exists())
        self.assertEqual(self._tire_form(tire).status_code, 201)                              # بعد از رد می‌تواند دوباره ثبت کند

    def test_bag_sold_from_kg_stock_deducts_the_bag_weight(self):
        """برنج ۱۰ کیلویی: موجودی و قیمت خرید به کیلو، فروش به کیسه؛ هر کیسه ۱۰ کیلو کم می‌کند و ارزش‌ها درست حساب می‌شود."""
        from apps.shop import order_services
        from apps.shop.models import ShopProduct
        from apps.shop.orders import Order, OrderItem

        bag = ShopProduct.objects.create(store=self.fs, name="برنج ۱۰ کیلویی", unit="kg", price=3_200_000, old_price=3_670_000, stock=100,
                                         cost_price=290_000, status="approved", base_qty=10)
        self.assertEqual((bag.stock_factor, bag.available_units), (10, 10))
        order = lambda qty: self.client_for(self.buyer).post(f"/api/public/stores/{self.fs.pk}/order/", {
            "items": [{"product": bag.pk, "quantity": qty}], "delivery": "delivery", "address": "x", "lat": "34.8", "lng": "48.5",
            "payment_method": "online"}, format="json")
        r = order(1)
        self.assertEqual(r.status_code, 201, r.data)
        bag.refresh_from_db()
        self.assertEqual(bag.stock, 90)                                              # ده کیلو، نه یک کیلو
        item = OrderItem.objects.get(order_id=r.data["id"])
        self.assertEqual(item.cost_price, 2_900_000)                                 # بهای تمام‌شدهٔ کیسه = کیلو × ۱۰
        self.assertEqual(order(10).status_code, 400)                                 # فقط ۹ کیسه مانده
        # ارزش به قیمت فروش: ۹۰ کیلو = ۹ کیسه × ۳٬۲۰۰٬۰۰۰ (نه ۹۰ × ۳٬۲۰۰٬۰۰۰)
        row = next(x for x in self.c(self.u["sales"]).get("/api/erp/inventory/").data["results"] if x["id"] == bag.pk)
        self.assertEqual((row["sale_value"], row["sale_units"], row["stock_factor"], row["price"]), (28_800_000, 9, 10, 3_200_000))
        # لغو سفارش پرداخت‌نشده: ده کیلو برمی‌گردد
        order_services.release_unpaid_order(Order.objects.get(pk=r.data["id"]), "آزمون")
        bag.refresh_from_db()
        self.assertEqual(bag.stock, 100)
        # ضریب را فقط فروش/مدیر می‌گذارد و با جدا شدن از کالای اصلی به ۱ برمی‌گردد
        r2 = self.c(self.u["sales"]).patch(f"/api/shop-products/{bag.pk}/", {"base_qty": 5}, format="json")
        self.assertEqual(r2.status_code, 200, r2.data)
        bag.refresh_from_db()
        self.assertEqual(bag.stock_factor, 5)

    def test_fix_bag_history_corrects_old_orders_once(self):
        """سفارشی که با ضریب ۱ ثبت شده (۱ کیلو کم شده) پس از اصلاح، ۱۰ کیلو کم می‌شود؛ دوباره اجرا چیزی عوض نمی‌کند و لغو درست برمی‌گرداند."""
        from io import StringIO

        from django.core.management import call_command
        from apps.shop import order_services
        from apps.shop.models import ShopProduct
        from apps.shop.orders import Order

        bag = ShopProduct.objects.create(store=self.fs, name="برنج ۱۰ کیلویی", unit="kg", price=3_200_000, stock=100, cost_price=290_000, status="approved")
        r = self.client_for(self.buyer).post(f"/api/public/stores/{self.fs.pk}/order/", {
            "items": [{"product": bag.pk, "quantity": 2}], "delivery": "delivery", "address": "x", "lat": "34.8", "lng": "48.5", "payment_method": "online"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        bag.refresh_from_db()
        self.assertEqual(bag.stock, 98)                                   # رفتار قدیمی: ضریب ۱
        ShopProduct.objects.filter(pk=bag.pk).update(base_qty=10)         # ضریب بعداً گذاشته شد
        call_command("fix_bag_history", "--store", str(self.fs.pk), stdout=StringIO())
        bag.refresh_from_db()
        self.assertEqual(bag.stock, 98)                                   # بدون --apply تغییری نیست
        call_command("fix_bag_history", "--store", str(self.fs.pk), "--apply", stdout=StringIO())
        bag.refresh_from_db()
        self.assertEqual(bag.stock, 80)                                   # ۲ کیسه × ۱۰
        call_command("fix_bag_history", "--store", str(self.fs.pk), "--apply", stdout=StringIO())
        bag.refresh_from_db()
        self.assertEqual(bag.stock, 80)                                   # اجرای دوباره بی‌اثر
        order_services.release_unpaid_order(Order.objects.get(pk=r.data["id"]), "آزمون")
        bag.refresh_from_db()
        self.assertEqual(bag.stock, 100)

    def test_stock_group_reorder_level_applies_to_the_whole_group(self):
        """حد سفارش «گوشت» برای مجموع اقلام است: تا مجموع بالای حد باشد قلم‌ها «کمبود» نیستند و با رسیدن به حد، همه کمبود می‌شوند."""
        from apps.shop.models import ShopProduct, StockGroup

        a = ShopProduct.objects.create(store=self.fs, name="گوشت ۱ کیلویی", unit="kg", price=1_000_000, stock=30, min_stock=25, status="approved")
        b = ShopProduct.objects.create(store=self.fs, name="گوشت ۲ کیلویی", unit="kg", price=2_000_000, stock=30, min_stock=25, status="approved")
        sales, purch = self.c(self.u["sales"]), self.c(self.u["purchasing"])
        rows = lambda: {x["id"]: x for x in self.c(self.u["sales"]).get("/api/erp/inventory/").data["results"]}
        self.assertEqual(rows()[a.pk]["status"], "ok")                             # بدون گروه: حد خودش (۳۰ > ۲۵)
        self.assertEqual(self.c(self.u["accounting"]).post("/api/erp/stock-groups/", {"name": "x", "min_stock": 1}, format="json").status_code, 403)
        r = sales.post("/api/erp/stock-groups/", {"name": "گوشت", "min_stock": 40}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        gid = r.data["id"]
        self.assertEqual(purch.post("/api/erp/stock-groups/", {"name": "گوشت", "min_stock": 5}, format="json").status_code, 400)   # نام تکراری
        for p in (a, b):
            self.assertEqual(purch.patch(f"/api/erp/inventory/{p.pk}/", {"stock_group": gid}, format="json").status_code, 200)
        got = rows()
        self.assertEqual((got[a.pk]["status"], got[a.pk]["min_stock"], got[a.pk]["group_total"], got[a.pk]["group_name"]), ("ok", 40, 60, "گوشت"))
        ShopProduct.objects.filter(pk=a.pk).update(stock=15)                       # مجموع ۴۵ هنوز بالای ۴۰
        self.assertEqual(rows()[a.pk]["status"], "ok")
        ShopProduct.objects.filter(pk=b.pk).update(stock=25)                       # مجموع ۴۰ = حد
        got = rows()
        self.assertEqual((got[a.pk]["status"], got[b.pk]["status"]), ("low", "low"))
        # گزارش کمبود: اعضای گروه یک ردیف می‌شوند و وزن ناموجودِ یک عضو جدا گزارش نمی‌شود
        ShopProduct.objects.create(store=self.fs, name="گوشت ۳ کیلویی", unit="kg", price=3_000_000, stock=0, status="approved", stock_group_id=gid)
        rep = self.c(self.u["sales"]).get("/api/erp/report-center/low_stock/").data
        names = [r["name"] for r in rep["rows"]]
        self.assertIn("گروه «گوشت»", names)
        self.assertFalse([n for n in names if n.startswith("گوشت ")])
        self.assertEqual(self.c(self.u["sales"]).get("/api/erp/inventory/").data["summary"]["low"], 1 + sum(1 for x in self.c(self.u["sales"]).get("/api/erp/inventory/").data["results"] if not x.get("stock_group") and x["status"] == "low"))
        ShopProduct.objects.filter(name="گوشت ۳ کیلویی").delete()
        grp = purch.get("/api/erp/stock-groups/").data
        self.assertEqual((grp[0]["total"], grp[0]["items"]), (40, 2))
        # هشدار فقط هنگام عبور مجموع گروه از حد سفارش (یک‌بار)
        from apps.accounts.models import Notification
        from apps.shop import inventory

        ShopProduct.objects.filter(pk__in=[a.pk, b.pk]).update(stock=30)
        before = Notification.objects.filter(title__contains="گروه «گوشت»").count()
        inventory.record(a.pk, -25, inventory.Kind.SALE, ref="T1")                  # مجموع ۶۰ → ۳۵ (زیر ۴۰)
        n1 = Notification.objects.filter(title__contains="گروه «گوشت»").count()
        self.assertGreater(n1, before)
        inventory.record(a.pk, -1, inventory.Kind.SALE, ref="T2")                   # دوباره زیر حد؛ اعلان تازه نمی‌آید
        self.assertEqual(Notification.objects.filter(title__contains="گروه «گوشت»").count(), n1)
        ShopProduct.objects.filter(pk=a.pk).update(stock=15)
        ShopProduct.objects.filter(pk=b.pk).update(stock=25)
        # حذف گروه: کالاها به حد سفارش خودشان برمی‌گردند
        self.assertEqual(purch.delete(f"/api/erp/stock-groups/{gid}/").status_code, 204)
        a.refresh_from_db()
        self.assertIsNone(a.stock_group_id)
        self.assertEqual(rows()[a.pk]["status"], "low")                            # ۱۵ ≤ ۲۵

    def test_sold_out_products_leave_the_customer_list_and_return_on_restock(self):
        """ناموجود (موجودی کمتر از واحد هر عدد) از فهرست مشتری بیرون می‌رود؛ با موجود شدن برمی‌گردد. انبار همچنان آن را می‌بیند."""
        from apps.shop.models import ShopProduct

        a = ShopProduct.objects.create(store=self.fs, name="مرغ ۲ کیلویی", unit="kg", price=1_000_000, stock=0, status="approved", is_active=True)
        bag = ShopProduct.objects.create(store=self.fs, name="برنج ۱۰ کیلویی", unit="kg", price=3_000_000, stock=9, base_qty=10, status="approved", is_active=True)
        names = lambda: {x["name"] for x in APIClient().get(f"/api/public/stores/{self.fs.pk}/shop/").data}
        self.assertNotIn("مرغ ۲ کیلویی", names())
        self.assertNotIn("برنج ۱۰ کیلویی", names())                                  # ۹ کیلو کمتر از یک کیسهٔ ۱۰ کیلویی
        ShopProduct.objects.filter(pk=a.pk).update(stock=5)
        ShopProduct.objects.filter(pk=bag.pk).update(stock=10)
        self.assertIn("مرغ ۲ کیلویی", names())
        self.assertIn("برنج ۱۰ کیلویی", names())
        inv = {x["name"] for x in self.c(self.u["sales"]).get("/api/erp/inventory/").data["results"]}
        self.assertTrue({"مرغ ۲ کیلویی", "برنج ۱۰ کیلویی"} <= inv)

    def test_expiry_report_window_is_selectable(self):
        """گزارش انقضا پنجرهٔ روزها را از ?days می‌گیرد؛ تاریخ دورتر از پنجره نمی‌آید و با بزرگ‌کردن پنجره می‌آید."""
        from datetime import timedelta

        from django.utils import timezone

        from apps.shop.models import ShopProduct, StockLot

        p = ShopProduct.objects.create(store=self.fs, name="ماست", unit="piece", price=1_000_000, stock=5, status="approved")
        StockLot.objects.create(store=self.fs, product=p, qty=5, expiry_date=timezone.localdate() + timedelta(days=100))
        get = lambda q="": self.c(self.u["warehouse"]).get(f"/api/erp/report-center/expiry/{q}").data["rows"]
        self.assertEqual(get(), [])
        self.assertEqual(get("?days=30"), [])
        rows = get("?days=180")
        self.assertEqual([(r["name"], r["left"]) for r in rows], [("ماست", 100)])
        far = StockLot.objects.create(store=self.fs, product=p, qty=1, expiry_date=timezone.localdate() + timedelta(days=900))
        self.assertEqual(len(get("?days=365")), 1)
        every = get("?days=all")
        self.assertEqual(sorted(r["left"] for r in every), [100, 900])           # «همه»: هر تاریخ ثبت‌شده
        self.assertTrue(all(r["state"] == "دارای تاریخ انقضا" for r in every))
        csv_all = self.c(self.u["warehouse"]).get("/api/erp/report-center/expiry/?days=all&download=csv")
        self.assertEqual(csv_all.status_code, 200)
        self.assertEqual(csv_all.content.decode("utf-8-sig").count("ماست"), 2)           # خروجی هم همهٔ تاریخ‌ها را دارد
        self.assertEqual(self.c(self.u["warehouse"]).get("/api/erp/report-center/expiry/?days=60&download=csv").content.decode("utf-8-sig").count("ماست"), 0)
        far.delete()

    def test_report_builder_filters_groups_compares_and_respects_access(self):
        from datetime import timedelta as td

        from apps.shop.models import ShopProduct, StockGroup
        from apps.shop.orders import Order, OrderItem

        now = timezone.now()
        meat = StockGroup.objects.create(store=self.fs, name="گوشت")
        beef = ShopProduct.objects.create(store=self.fs, name="گوشت گوساله", unit="kg", price=1_000_000, stock=50, status="approved", stock_group=meat)
        oil = ShopProduct.objects.create(store=self.fs, name="روغن", unit="piece", price=400_000, stock=50, status="approved")

        def sale(prod, qty, price, cost, when, code):
            o = Order.objects.create(code=code, store=self.fs, customer=self.buyer, customer_name="علی", customer_phone="09120000000",
                                     status=Order.Status.DELIVERED, delivered_at=when, total=price * qty)
            OrderItem.objects.create(order=o, product=prod, name=prod.name, price=price, cost_price=cost, quantity=qty)

        sale(beef, 3, 1_000_000, 800_000, now - td(days=2), "B1")
        sale(beef, 1, 1_000_000, 800_000, now - td(days=3), "B2")
        sale(oil, 5, 400_000, 300_000, now - td(days=2), "B3")
        sale(beef, 2, 900_000, 800_000, now - td(days=15), "B4")           # بازهٔ قبل
        today = timezone.localdate()
        base = {"source": "sales_items", "from": (today - td(days=10)).isoformat(), "to": today.isoformat()}
        run = lambda who, spec: self.c(who).get("/api/erp/report-builder/run/", {"spec": json.dumps({**base, **spec})})
        mgr = self.owner

        # شرط: گروه انبار = گوشت و تعداد بیشتر از ۱ (مبلغ شرط به تومان: ۱۰۰٬۰۰۰ تومان = ۱٬۰۰۰٬۰۰۰ ریال)
        r = run(mgr, {"columns": ["product", "qty", "line_total"], "filters": [{"field": "stock_group", "op": "eq", "value": "گوشت"},
                                                                           {"field": "qty", "op": "gt", "value": 1}]})
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual([x["qty"] for x in r.data["rows"]], [3])
        r = run(mgr, {"columns": ["product"], "filters": [{"field": "line_total", "op": "gte", "value": 100_000}]})   # ۱۰۰٬۰۰۰ تومان = ۱٬۰۰۰٬۰۰۰ ریال
        self.assertEqual(len(r.data["rows"]), 3)
        r = run(mgr, {"columns": ["product"], "filters": [{"field": "line_total", "op": "gte", "value": 150_000}]})   # فقط ۲ ردیف (۳ و ۲ میلیون ریال)
        self.assertEqual(len(r.data["rows"]), 2)
        # یا (any)
        r = run(mgr, {"columns": ["product"], "match": "any", "filters": [{"field": "product", "op": "contains", "value": "روغن"}, {"field": "qty", "op": "eq", "value": 3}]})
        self.assertEqual(len(r.data["rows"]), 2)
        # گروه‌بندی به کالا با جمع مبلغ و مقایسه با بازهٔ قبل
        r = run(mgr, {"group_by": [{"field": "product"}], "aggregates": [{"fn": "sum", "field": "line_total"}, {"fn": "sum", "field": "qty"}], "compare": "previous"})
        self.assertEqual(r.status_code, 200, r.data)
        by = {x["g0"]: x for x in r.data["rows"]}
        self.assertEqual(by["گوشت گوساله"]["sum_line_total"], 4_000_000)
        self.assertEqual(by["گوشت گوساله"]["prev_sum_line_total"], 1_800_000)
        self.assertEqual(by["گوشت گوساله"]["chg_sum_line_total"], 122.2)
        self.assertIsNone(by["روغن"]["chg_sum_line_total"])                                  # بازهٔ قبل فروشی نداشته
        self.assertEqual(r.data["totals"]["sum_line_total"], 6_000_000)
        # گروه‌بندی ماهانهٔ شمسی
        r = run(mgr, {"group_by": [{"field": "date", "by": "month"}], "aggregates": [{"fn": "count"}]})
        self.assertTrue(all("/" in x["g0"] for x in r.data["rows"]))
        # CSV: مبلغ‌ها به تومان
        c = self.c(mgr).get("/api/erp/report-builder/run/", {"spec": json.dumps({**base, "columns": ["product", "line_total"], "filters": [{"field": "order", "op": "eq", "value": "b3"}]}), "download": "csv"})
        self.assertEqual(c.status_code, 200)
        self.assertIn("200000", c.content.decode("utf-8-sig"))                              # ۵ × ۴۰۰٬۰۰۰ ریال = ۲٬۰۰۰٬۰۰۰ ریال = ۲۰۰٬۰۰۰ تومان
        self.assertNotIn("2000000", c.content.decode("utf-8-sig"))
        # دسترسی: انبار منبع فروش و مبلغ‌ها را نمی‌بیند؛ فروش ستون سود نمی‌بیند؛ فیلد ممنوع در شرط رد می‌شود
        self.assertEqual(run(self.u["warehouse"], {}).status_code, 403)
        self.assertEqual(run(self.u["sales"], {"columns": ["product", "profit"]}).data["columns"][-1]["key"], "product")
        self.assertEqual(run(self.u["sales"], {"filters": [{"field": "profit", "op": "gt", "value": 1}]}).status_code, 400)
        self.assertEqual(run(self.u["sales"], {"aggregates": [{"fn": "sum", "field": "cost"}]}).status_code, 400)
        meta = self.c(self.u["warehouse"]).get("/api/erp/report-builder/").data
        self.assertEqual({s["key"] for s in meta["sources"]}, {"stock", "movements", "orders"})
        self.assertFalse([f for s in meta["sources"] for f in s["fields"] if f["sens"]])         # انبار هیچ مبلغی نمی‌بیند
        # ورودی خراب
        self.assertEqual(run(mgr, {"filters": [{"field": "qty", "op": "gt", "value": "abc"}]}).status_code, 400)
        self.assertEqual(run(mgr, {"filters": [{"field": "nope", "op": "eq", "value": 1}]}).status_code, 400)
        self.assertEqual(run(mgr, {"source": "stock", "compare": "previous", "aggregates": [{"fn": "count"}]}).status_code, 400)
        self.assertEqual(self.c(mgr).get("/api/erp/report-builder/run/", {"spec": "{bad"}).status_code, 400)
        # موجودی: وضعیت و گروه
        r = run(mgr, {"source": "stock", "columns": ["product", "stock", "stock_group"], "filters": [{"field": "stock_group", "op": "eq", "value": "گوشت"}]})
        self.assertEqual([x["product"] for x in r.data["rows"]], ["گوشت گوساله"])

    def test_report_builder_more_sources_and_operators(self):
        from apps.shop.orders import Order

        now = timezone.now()
        mk = lambda code, st, total: Order.objects.create(code=code, store=self.fs, customer=self.buyer, customer_name="علی", customer_phone="09120000000", status=st, total=total)
        Order.objects.filter(pk=mk("O1", Order.Status.DELIVERED, 5_000_000).pk).update(delivered_at=now)
        mk("O2", Order.Status.CANCELED, 2_000_000)
        mk("O3", Order.Status.NEW, 1_000_000)
        today = timezone.localdate()
        base = {"from": (today - timedelta(days=5)).isoformat(), "to": today.isoformat()}
        run = lambda who, spec: self.c(who).get("/api/erp/report-builder/run/", {"spec": json.dumps({**base, **spec})})
        # سفارش‌ها: همه وضعیت‌ها؛ شرط «یکی از» و «خالی»
        r = run(self.owner, {"source": "orders", "columns": ["code", "status"], "filters": [{"field": "code", "op": "in", "value": "o1، O3"}]})
        self.assertEqual(sorted(x["code"] for x in r.data["rows"]), ["O1", "O3"])
        r = run(self.owner, {"source": "orders", "columns": ["code"], "filters": [{"field": "delivered", "op": "empty"}]})
        self.assertEqual(sorted(x["code"] for x in r.data["rows"]), ["O2", "O3"])
        r = run(self.owner, {"source": "orders", "group_by": [{"field": "status"}], "aggregates": [{"fn": "sum", "field": "total"}, {"fn": "distinct", "field": "customer"}]})
        by = {x["g0"]: x for x in r.data["rows"]}
        self.assertEqual(by["لغو شد"]["sum_total"], 2_000_000)
        self.assertEqual(by["تحویل شد"]["distinct_customer"], 1)
        # مشتریان فقط برای فروش (و مدیر)؛ هزینه‌ها فقط مالی؛ انبار سفارش‌ها را بدون مبلغ می‌بیند
        keys = lambda who: {s["key"] for s in self.c(who).get("/api/erp/report-builder/").data["sources"]}
        self.assertIn("customers", keys(self.u["sales"]))
        self.assertNotIn("customers", keys(self.u["accounting"]))
        self.assertIn("expenses", keys(self.u["accounting"]))
        self.assertNotIn("expenses", keys(self.u["purchasing"]))
        self.assertTrue({"purchase_invoices", "supplier_payments"} <= keys(self.u["purchasing"]))
        wh = self.c(self.u["warehouse"]).get("/api/erp/report-builder/").data["sources"]
        orders_fields = {f["key"] for s in wh if s["key"] == "orders" for f in s["fields"]}
        self.assertIn("code", orders_fields)
        self.assertNotIn("total", orders_fields)
        for src in ("customers", "purchase_invoices", "supplier_payments", "expenses", "orders"):
            self.assertEqual(run(self.owner, {"source": src}).status_code, 200, src)
        # عضو عادی (نه سرپرست) فروش/خرید/انبار هم گزارش‌ساز را دارد؛ عضو عادی مالی ندارد
        from apps.shop.erp import StoreStaff

        for unit, mobile, expect in (("purchasing", "09127778201", 200), ("warehouse", "09127778202", 200), ("sales", "09127778203", 200), ("accounting", "09127778204", 403)):
            member = User.objects.create_user(mobile, role=Role.STORE, first_name=unit)
            StoreStaff.objects.create(store=self.fs, user=member, unit=unit, is_head=False)
            self.assertEqual(self.c(member).get("/api/erp/report-builder/").status_code, expect, unit)
        # شرط نامعتبر برای نوع ستون
        self.assertEqual(run(self.owner, {"source": "orders", "filters": [{"field": "total", "op": "contains", "value": "1"}]}).status_code, 400)

    def test_stock_report_has_consumer_price(self):
        self.rice.price, self.rice.old_price = 3_200_000, 3_670_000
        self.rice.save()
        r = self.c(self.u["sales"]).get("/api/erp/report-center/stock_status/")
        self.assertEqual(r.status_code, 200, r.data)
        keys = [c["key"] for c in r.data["columns"]]
        self.assertIn("consumer_price", keys)
        row = next(x for x in r.data["rows"] if x["name"] == self.rice.name)
        self.assertEqual((row["consumer_price"], row["price"]), (3_670_000, 3_200_000))

    def test_purchasing_head_deletes_product(self):
        from apps.shop.models import ShopProduct
        fresh = self.c(self.u["purchasing"]).post("/api/shop-products/", {"name": "بی‌سابقه", "price": 0, "stock": 0}, format="json").data["id"]
        url = f"/api/erp/inventory/{fresh}/"
        self.assertEqual(self.c(self.u["purchasing"]).delete(url, {}, format="json").status_code, 400)        # دلیل لازم
        self.assertEqual(self.c(self.u["warehouse"]).delete(url, {"reason": "x"}, format="json").status_code, 403)
        r = self.c(self.u["purchasing"]).delete(url, {"reason": "اشتباه تعریف شد"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertFalse(ShopProduct.objects.filter(pk=fresh).exists())
        # کالای دارای سابقه بایگانی می‌شود و موجودی صفر
        self._buy(qty=3)
        r = self.c(self.u["purchasing"]).delete(f"/api/erp/inventory/{self.rice.pk}/", {"reason": "قطع تولید"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(r.data["archived"])
        self.rice.refresh_from_db()
        self.assertEqual(self.rice.stock, 0)
        self.assertFalse(self.rice.is_active)
        rows = self.c(self.u["purchasing"]).get("/api/erp/inventory/").data["results"]
        self.assertNotIn(self.rice.pk, [x["id"] for x in rows])

    def test_password_change(self):
        me = self.c(self.u["sales"])
        self.assertEqual(me.post("/api/auth/change-password/", {"new_password": "short"}, format="json").status_code, 400)
        self.assertEqual(me.post("/api/auth/change-password/", {"new_password": "NewPassw0rd!"}, format="json").status_code, 200)
        u = User.objects.get(pk=self.u["sales"].pk)
        self.assertTrue(u.check_password("NewPassw0rd!"))
        # حالا رمز فعلی الزامی است
        self.assertEqual(self.c(u).post("/api/auth/change-password/", {"new_password": "Another123!"}, format="json").status_code, 400)
        self.assertEqual(self.c(u).post("/api/auth/change-password/", {"current_password": "NewPassw0rd!", "new_password": "Another123!"}, format="json").status_code, 200)
        # مدیر برای سرپرست رمز تعیین می‌کند؛ سرپرست دیگر نمی‌تواند برای دیگران
        from apps.shop.erp import StoreStaff
        m = StoreStaff.objects.get(user=self.u["warehouse"])
        self.assertEqual(self.c(self.u["sales"]).post(f"/api/erp/staff/{m.pk}/password/", {"password": "Zxcvbnm123"}, format="json").status_code, 403)
        self.assertEqual(self.c(self.owner).post(f"/api/erp/staff/{m.pk}/password/", {"password": "Zxcvbnm123"}, format="json").status_code, 200)
        self.assertTrue(User.objects.get(pk=self.u["warehouse"].pk).check_password("Zxcvbnm123"))

    def test_audit_fixes(self):
        from apps.shop.erp import StoreStaff
        from apps.shop.orders import Order
        # ۱) کارمند خرید (غیرسرپرست) موجودی را از فرم کالا تغییر نمی‌دهد
        StoreStaff.objects.filter(user=self.u["purchasing"]).update(is_head=False)
        r = self.c(User.objects.get(pk=self.u["purchasing"].pk)).patch(f"/api/shop-products/{self.rice.pk}/", {"stock": 0}, format="json")
        self.assertEqual(r.status_code, 403, getattr(r, "data", None))
        StoreStaff.objects.filter(user=self.u["purchasing"]).update(is_head=True)
        # ۶) انبار فاکتور فروش (با قیمت) را نمی‌بیند
        self._buy(qty=5)
        o = Order.objects.create(store=self.fs, customer=self.buyer, customer_name="x", customer_phone="09120000000", total=100,
                                 status="confirmed", delivery="delivery", payment_method="online")
        self.assertEqual(self.c(self.u["warehouse"]).get(f"/api/orders/{o.pk}/invoice/").status_code, 403)
        # ۳) کالا با سفارش باز حذف نمی‌شود
        from apps.shop.orders import OrderItem
        OrderItem.objects.create(order=o, product=self.rice, name="n", price=1, quantity=1)
        r = self.c(self.u["purchasing"]).delete(f"/api/erp/inventory/{self.rice.pk}/", {"reason": "x"}, format="json")
        self.assertEqual(r.status_code, 400)
        # ۴) حذف قدیمی کالای ویژه ممنوع است
        self.assertEqual(self.c(self.owner).delete(f"/api/shop-products/{self.rice.pk}/").status_code, 400)

    def test_recheck_pending_payments_completes_paid_order(self):
        """پرداخت معلق (مثلا خطای لحظه‌ای هنگام بازگشت) با بازپرسی از درگاه تکمیل می‌شود."""
        from datetime import timedelta

        from django.utils import timezone

        from apps.shop import payments
        from apps.shop.commerce import Payment
        from apps.shop.orders import Order
        r = self.client_for(self.buyer).post(f"/api/public/stores/{self.fs.pk}/order/", {
            "items": [{"product": self.rice.pk, "quantity": 1}], "delivery": "delivery", "address": "x", "lat": "34.8", "lng": "48.5",
            "payment_method": "online"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        Payment.objects.update(created_at=timezone.now() - timedelta(minutes=20))
        self.assertEqual(payments.recheck_pending(), 1)
        self.assertEqual(Order.objects.get(code=r.data["code"]).payment_status, "paid")
