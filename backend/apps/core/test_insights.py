"""آزمون‌های مشتریان (CRM)، کد تخفیف، گزارش‌های تحلیلی، پیشنهاد خرید و انبارگردانی فروشگاه ویژه."""
from datetime import timedelta

from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import Role, User
from apps.orgs.models import Store

from .tests import Base


class InsightsTests(Base):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        from apps.shop.models import ShopProduct

        cls.owner = User.objects.create_user("09125558888", role=Role.STORE)
        cls.fs = Store.objects.create(owner=cls.owner, name="ویژه", address="همدان", status=Store.Status.ACTIVE, is_featured=True)
        cls.rice = ShopProduct.objects.create(store=cls.fs, name="برنج", price=1_000_000, old_price=1_200_000, status="approved", stock=50, cost_price=600_000)
        cls.oil = ShopProduct.objects.create(store=cls.fs, name="روغن", price=500_000, status="approved", stock=5, cost_price=300_000, min_stock=3)
        cls.buyer = User.objects.create_user("09126668888", first_name="علی", last_name="رضایی")
        cls.buyer2 = User.objects.create_user("09126669999", first_name="رضا", last_name="احمدی")

    def setUp(self):
        self.mgr = self.client_for(self.owner)

    # ── کمکی‌ها ──
    def order(self, product=None, qty=1, user=None, **extra):
        body = {"items": [{"product": (product or self.rice).pk, "quantity": qty}], "delivery": "delivery", "address": "همدان",
                "lat": "34.8", "lng": "48.5", "payment_method": "online", **extra}
        return self.client_for(user or self.buyer).post(f"/api/public/stores/{self.fs.pk}/order/", body, format="json")

    def pay(self, order):
        from apps.shop.commerce import Payment

        pay = Payment.objects.filter(order_id=order["id"]).latest("id")
        APIClient().get(f"/api/public/payments/callback/?Authority={pay.authority}&Status=OK")

    def deliver(self, oid):
        for st in ("confirmed", "ready", "delivered"):
            self.assertEqual(self.mgr.post(f"/api/orders/{oid}/transition/", {"status": st}).status_code, 200, st)

    def done(self, user=None, product=None, qty=1, **extra):
        r = self.order(product, qty, user, **extra)
        self.assertEqual(r.status_code, 201, r.data)
        self.pay(r.data)
        self.deliver(r.data["id"])
        return r.data

    def coupon(self, **kw):
        body = {"code": "OFF10", "kind": "percent", "value": 10, **kw}
        r = self.mgr.post("/api/erp/coupons/", body, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        return r.data

    # ── دسترسی ──
    def test_only_featured_owner(self):
        for url in ("/api/erp/customers/", "/api/erp/coupons/", "/api/erp/insights/overview/", "/api/erp/reorder/"):
            self.assertEqual(self.mgr.get(url).status_code, 200, url)
            self.assertEqual(self.client_for(self.stores[0].owner).get(url).status_code, 403, url)
            self.assertEqual(APIClient().get(url).status_code, 401, url)

    # ── کد تخفیف ──
    def test_coupon_percent_with_cap_reduces_total_tax_and_revenue(self):
        self.mgr.patch("/api/erp/settings/", {"vat_percent": 10}, format="json")
        self.coupon(code="save20", value=20, max_discount=150_000)
        r = self.order(coupon=" save20 ", qty=2)                       # کالاها ۲٬۰۰۰٬۰۰۰ → ۲۰٪ = ۴۰۰٬۰۰۰ اما سقف ۱۵۰٬۰۰۰
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual((r.data["coupon_code"], r.data["coupon_discount"]), ("SAVE20", 150_000))
        self.assertEqual(r.data["tax"], 185_000)                       # مالیات روی ۱٬۸۵۰٬۰۰۰
        self.assertEqual(r.data["total"], 1_850_000 + 185_000 + r.data["delivery_fee"])
        self.pay(r.data)
        self.deliver(r.data["id"])
        t = self.mgr.get("/api/erp/reports/sales/").data["totals"]
        self.assertEqual((t["coupon_discount"], t["revenue"]), (150_000, 1_850_000))

    def test_coupon_rules(self):
        self.coupon(code="ONCE", kind="fixed", value=100_000, min_order=800_000)
        self.coupon(code="NEWONLY", value=10, first_order_only=True)
        self.coupon(code="OLD", value=10, ends_on="2020-01-01")
        self.coupon(code="OFF", value=10, is_active=False)
        self.coupon(code="LIM", value=10, usage_limit=1, per_user_limit=5)
        self.assertEqual(self.order(coupon="NOPE").status_code, 400)
        self.assertEqual(self.order(coupon="OLD").status_code, 400)
        self.assertEqual(self.order(coupon="OFF").status_code, 400)
        self.assertEqual(self.order(product=self.oil, coupon="ONCE").status_code, 400)        # کمتر از حداقل خرید
        ok = self.order(coupon="ONCE")
        self.assertEqual((ok.status_code, ok.data["coupon_discount"]), (201, 100_000))
        self.assertEqual(self.order(coupon="ONCE").status_code, 400)                          # سقف هر مشتری ۱
        self.assertEqual(self.order(coupon="NEWONLY").status_code, 400)                       # مشتری قبلا خرید کرده
        r2 = self.order(user=self.buyer2, coupon="NEWONLY")
        self.assertEqual(r2.status_code, 201, r2.data)
        self.assertEqual(self.order(user=self.buyer2, coupon="LIM").status_code, 201)
        self.assertEqual(self.order(user=self.buyer, coupon="LIM").status_code, 400)          # سقف کل
        # لغو سفارش کد را آزاد می‌کند
        self.client_for(self.buyer).post(f"/api/public/orders/{ok.data['code']}/cancel/")
        self.assertEqual(self.order(coupon="ONCE").status_code, 201)

    def test_coupon_preview_and_management(self):
        self.coupon(code="PRE", kind="fixed", value=2_000_000)                                  # بیش از مبلغ سبد → سقف = مبلغ کالا
        r = self.client_for(self.buyer).post(f"/api/public/stores/{self.fs.pk}/coupon-check/",
                                             {"code": "pre", "items": [{"product": self.rice.pk, "quantity": 1}]}, format="json")
        self.assertEqual((r.status_code, r.data["discount"], r.data["goods"]), (200, 1_000_000, 1_000_000))
        self.assertEqual(self.client_for(self.buyer).post(f"/api/public/stores/{self.fs.pk}/coupon-check/", {"code": "x"}, format="json").status_code, 400)
        self.assertEqual(APIClient().post(f"/api/public/stores/{self.fs.pk}/coupon-check/", {}, format="json").status_code, 401)
        # تکراری، درصد نامعتبر، نویسه غیرمجاز
        dup = self.mgr.post("/api/erp/coupons/", {"code": "PRE", "kind": "percent", "value": 5}, format="json")
        self.assertEqual(dup.status_code, 400)
        self.assertEqual(self.mgr.post("/api/erp/coupons/", {"code": "BIG", "kind": "percent", "value": 150}, format="json").status_code, 400)
        self.assertEqual(self.mgr.post("/api/erp/coupons/", {"code": "a b!", "kind": "percent", "value": 5}, format="json").status_code, 400)
        # کدی که کل سبد را صفر کند به درگاه نمی‌رود و با پیام روشن رد می‌شود
        self.assertEqual(self.order(coupon="PRE").status_code, 400)
        used = self.order(qty=3, coupon="PRE")
        self.assertEqual(used.status_code, 201)
        self.pay(used.data)
        cid = [c for c in self.mgr.get("/api/erp/coupons/").data if c["code"] == "PRE"][0]
        self.assertEqual((cid["used"], cid["discount_given"]), (1, 2_000_000))
        self.assertEqual(self.mgr.delete(f"/api/erp/coupons/{cid['id']}/").status_code, 400)  # استفاده‌شده حذف نمی‌شود
        self.assertEqual(self.mgr.patch(f"/api/erp/coupons/{cid['id']}/", {"is_active": False}, format="json").status_code, 200)
        # مالک فروشگاه دیگر کد این فروشگاه را نمی‌بیند
        self.assertEqual(self.client_for(self.stores[0].owner).get("/api/erp/coupons/").status_code, 403)

    def test_coupon_not_available_on_regular_store(self):
        from apps.shop.coupons import apply

        with self.assertRaises(Exception):
            apply(self.stores[0], "X", self.buyer, 1000)

    # ── مشتریان ──
    def test_customer_crm_segments_and_notes(self):
        self.done(user=self.buyer)
        self.done(user=self.buyer, product=self.oil)
        self.done(user=self.buyer2)
        data = self.mgr.get("/api/erp/customers/").data
        self.assertEqual(data["summary"]["customers"], 2)
        self.assertEqual(data["summary"]["repeat_customers"], 1)
        top = data["results"][0]
        self.assertEqual((top["id"], top["delivered"], top["spent"]), (self.buyer.pk, 2, 1_500_000 + 0 + top["spent"] - 1_500_000))
        self.assertEqual(top["segment"], "loyal")
        self.assertEqual([r["segment"] for r in data["results"] if r["id"] == self.buyer2.pk], ["new"])
        # قدیمی‌شدن آخرین خرید → در معرض ریزش و فهرست بازگشت
        from apps.shop.orders import Order

        Order.objects.filter(customer=self.buyer2).update(created_at=timezone.now() - timedelta(days=60))
        self.assertEqual(self.mgr.get("/api/erp/customers/", {"segment": "at_risk"}).data["count"], 1)
        self.assertEqual(len(self.mgr.get("/api/erp/customers/winback/").data["results"]), 1)
        # یادداشت و برچسب
        r = self.mgr.put(f"/api/erp/customers/{self.buyer.pk}/note/", {"note": "عمده‌خر", "tags": ["vip", "تلفنی", ""]}, format="json")
        self.assertEqual(r.status_code, 200)
        d = self.mgr.get(f"/api/erp/customers/{self.buyer.pk}/").data
        self.assertEqual((d["note"], d["tags"], len(d["orders_list"])), ("عمده‌خر", ["vip", "تلفنی"], 2))
        self.assertTrue(d["top_products"])
        self.assertEqual(self.mgr.get("/api/erp/customers/", {"q": "تلفنی"}).data["count"], 1)
        # مشتری‌ای که از این فروشگاه نخریده
        stranger = User.objects.create_user("09120007771")
        self.assertEqual(self.mgr.get(f"/api/erp/customers/{stranger.pk}/").status_code, 404)
        self.assertEqual(self.mgr.put(f"/api/erp/customers/{stranger.pk}/note/", {"note": "x"}, format="json").status_code, 404)
        self.assertEqual(self.mgr.put(f"/api/erp/customers/{self.buyer.pk}/note/", {"tags": "x"}, format="json").status_code, 400)
        csv = self.mgr.get("/api/erp/insights/export/customers/")
        self.assertEqual(csv.status_code, 200)
        self.assertIn("علی", csv.content.decode("utf-8-sig"))

    def test_customers_of_other_store_not_leaked(self):
        self.done(user=self.buyer)
        other = User.objects.create_user("09125557777", role=Role.STORE)
        Store.objects.create(owner=other, name="ویژه ۲", address="همدان", status=Store.Status.ACTIVE, is_featured=True)
        self.assertEqual(self.client_for(other).get("/api/erp/customers/").data["count"], 0)
        self.assertEqual(self.client_for(other).get(f"/api/erp/customers/{self.buyer.pk}/").status_code, 404)

    # ── تحلیل‌ها ──
    def test_overview_products_tax_and_aging(self):
        from apps.shop.erp import Supplier

        self.done(user=self.buyer, qty=2)
        self.done(user=self.buyer2, product=self.oil)
        ov = self.mgr.get("/api/erp/insights/overview/").data
        rows = {r["key"]: r for r in ov["compare"]["rows"]}
        self.assertEqual(rows["orders"]["current"], 2)
        self.assertEqual(rows["orders"]["previous"], 0)
        self.assertIsNone(rows["orders"]["change"])
        self.assertEqual(sum(h["orders"] for h in ov["time"]["hours"]), 2)
        self.assertEqual(sum(d["orders"] for d in ov["time"]["weekdays"]), 2)
        self.assertEqual(ov["cancellations"]["rate"], 0)
        self.assertEqual(ov["customers"], {"active": 2, "new": 2, "returning": 0})
        pa = self.mgr.get("/api/erp/insights/products/").data
        self.assertEqual(pa["items"][0]["name"], "برنج")
        self.assertEqual(pa["items"][0]["abc"], "A")
        self.assertEqual(pa["dead_stock_value"], 0)                       # هر دو کالا فروش رفته
        self.mgr.patch("/api/erp/settings/", {"vat_percent": 9}, format="json")
        sup = Supplier.objects.create(store=self.fs, name="پخش")
        from apps.shop.erp import PurchaseInvoice, SupplierPayment

        old = PurchaseInvoice.objects.create(store=self.fs, supplier=sup, date=timezone.localdate() - timedelta(days=70), total=1000, tax=90)
        PurchaseInvoice.objects.create(store=self.fs, supplier=sup, date=timezone.localdate() - timedelta(days=5), total=500)
        SupplierPayment.objects.create(store=self.fs, supplier=sup, amount=400, date=timezone.localdate())
        ag = self.mgr.get("/api/erp/insights/aging/").data
        self.assertEqual((ag["total"], ag["buckets"]["61-90"], ag["buckets"]["0-30"]), (1100, 600, 500))
        self.assertEqual(ag["suppliers"][0]["oldest_days"], 70)
        tx = self.mgr.get("/api/erp/insights/tax/").data
        self.assertEqual(tx["input_tax"], 90 if old.date >= timezone.localdate() - timedelta(days=29) else 0)

    def test_dead_stock_reorder_and_stocktake(self):
        from apps.shop.models import ShopProduct

        self.done(user=self.buyer, product=self.oil, qty=4)                # روغن: ۵ → ۱ (زیر حد سفارش ۳)
        pa = self.mgr.get("/api/erp/insights/products/").data
        self.assertEqual([d["name"] for d in pa["dead_stock"]], ["برنج"])     # برنج موجودی دارد و نفروخته
        ro = self.mgr.get("/api/erp/reorder/").data
        self.assertEqual([r["name"] for r in ro["results"]], ["روغن"])
        r0 = ro["results"][0]
        self.assertGreater(r0["suggested_qty"], 0)
        self.assertEqual(r0["estimate"], r0["suggested_qty"] * 300_000)
        # انبارگردانی: روغن ۱ → ۶، برنج ۵۰ → ۴۸
        r = self.mgr.post("/api/erp/stocktake/", {"counts": [{"product": self.oil.pk, "counted": 6}, {"product": self.rice.pk, "counted": 48},
                                                              {"product": 999999, "counted": 1}], "note": "شمارش پاییز"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual((r.data["changed"], r.data["shortage_value"], r.data["surplus_value"]), (2, 2 * 600_000, 5 * 300_000))
        self.assertEqual(ShopProduct.objects.get(pk=self.oil.pk).stock, 6)
        mv = self.mgr.get("/api/erp/movements/", {"product": self.rice.pk, "kind": "adjust"}).data["results"]
        self.assertEqual((mv[0]["qty"], mv[0]["note"]), (-2, "شمارش پاییز"))
        # ورودی نامعتبر
        for bad in ({}, {"counts": []}, {"counts": "x"}, {"counts": [1]}, {"counts": [{"product": "a", "counted": 1}]},
                    {"counts": [{"product": self.oil.pk, "counted": -1}]}):
            self.assertEqual(self.mgr.post("/api/erp/stocktake/", bad, format="json").status_code, 400, bad)

    def test_courier_performance(self):
        from apps.shop.commerce import Courier

        cu = User.objects.create_user("09125551111", first_name="پیک")
        Courier.objects.create(store=self.fs, user=cu, fee_per_delivery=20_000)
        res = self.mgr.get("/api/erp/insights/couriers/").data["results"]
        self.assertEqual((len(res), res[0]["deliveries"], res[0]["avg_delivery_min"]), (1, 0, None))

    def test_exports_and_bad_names(self):
        for n in ("customers", "reorder", "products", "aging"):
            self.assertEqual(self.mgr.get(f"/api/erp/insights/export/{n}/").status_code, 200, n)
        self.assertEqual(self.mgr.get("/api/erp/insights/export/zzz/").status_code, 400)
