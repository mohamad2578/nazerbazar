"""موجودی کیسه‌های فروخته‌شده پیش از اصلاح ضریب را درست می‌کند.

پیش از اصلاح، هر کیسهٔ ۱۰ کیلویی فقط ۱ کیلو از انبار کم می‌کرد. این دستور برای هر سفارش غیرلغوشده، کسری را
(تعداد × ضریب − مقدار کسرشده در دفتر انبار) پیدا می‌کند و به‌صورت حرکت «فروش» با همان کد سفارش ثبت می‌کند؛
پس اگر سفارش بعداً لغو شود، همین مقدار درست برمی‌گردد. اجرای دوباره چیزی را دوباره کم نمی‌کند.

    python manage.py fix_bag_history --store 116            # فقط گزارش
    python manage.py fix_bag_history --store 116 --apply    # اعمال

فقط کالاهای مستقل با ضریب بیشتر از ۱ (نه بستهٔ فروش) بررسی می‌شوند؛ ضریب را پیش‌تر مایگریشن ۰۰۲۴ یا ویرایش محصول گذاشته است.
"""
from collections import defaultdict

from django.core.management.base import BaseCommand, CommandError
from django.db.models import Sum

from apps.orgs.models import Store
from apps.shop import inventory
from apps.shop.erp import StockMovement
from apps.shop.orders import Order


class Command(BaseCommand):
    help = "اصلاح کسر موجودی سفارش‌های قدیمی کالاهای کیسه‌ای"

    def add_arguments(self, parser):
        parser.add_argument("--store", type=int)
        parser.add_argument("--apply", action="store_true")

    def handle(self, *args, **opts):
        qs = Store.objects.filter(is_featured=True)
        if opts["store"]:
            qs = qs.filter(pk=opts["store"])
        stores = list(qs[:2])
        if len(stores) != 1:
            raise CommandError("فروشگاه ویژه مشخص نیست؛ با --store شناسه را بدهید.")
        store = stores[0]
        K = StockMovement.Kind
        todo = []          # (order, product, کسری)
        for order in Order.objects.filter(store=store).exclude(status=Order.Status.CANCELED).prefetch_related("items__product"):
            need: dict[int, int] = defaultdict(int)
            prods = {}
            for it in order.items.all():
                p = it.product
                if p and not p.base_product_id and p.stock_factor > 1 and p.stock is not None:
                    need[p.pk] += it.quantity * p.stock_factor
                    prods[p.pk] = p
            for pid, want in need.items():
                done = -(StockMovement.objects.filter(ref=order.code, product_id=pid, kind=K.SALE).aggregate(s=Sum("qty"))["s"] or 0)
                if 0 < done < want:                      # done=0: سفارشی که اصلاً از انبار کم نکرده (مثلا قبل از ثبت دفتر) دست نمی‌خورد
                    todo.append((order, prods[pid], want - done))
        per = defaultdict(int)
        for _, p, gap in todo:
            per[p] += gap
        self.stdout.write(f"{len(todo)} سفارش با کسری، روی {len(per)} کالا:")
        for p, gap in sorted(per.items(), key=lambda x: x[0].name):
            self.stdout.write(f"  id={p.pk:<5} موجودی فعلی={p.stock:<8} کسری={gap:<6} موجودی پس از اصلاح={p.stock - gap}  {p.name}")
        if not opts["apply"]:
            self.stdout.write("برای اعمال: --apply")
            return
        for order, p, gap in todo:
            inventory.record(p.pk, -gap, K.SALE, ref=order.code, note=f"اصلاح کسر موجودی سفارش {order.code} (ضریب کیسه)", allow_negative=True)
        self.stdout.write(f"{len(todo)} حرکت ثبت شد.")
