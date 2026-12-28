"""کالاهای «کیسه‌ای» را پیدا و اصلاح می‌کند: موجودی و قیمت خرید به کیلو، فروش به کیسهٔ ۱۰ کیلویی.

پیش از این، هر کیسهٔ فروخته‌شده ۱ واحد (۱ کیلو) از موجودی کم می‌کرد. حالا هر کالا «ضریب واحد» دارد (base_qty): کیسهٔ ۱۰ کیلویی = ۱۰.
این دستور فقط فهرست می‌کند (پیش‌فرض)؛ برای اعمال باید شناسه‌ها را خودتان بدهید:

    python manage.py fix_bag_stock --store 116                       # فقط فهرست
    python manage.py fix_bag_stock --store 116 --apply --ids 5,9,12  # اعمال روی همین‌ها

موجودی عوض نمی‌شود (فرض بر این است که کیلو است). اگر موجودی یک کالا در واقع «تعداد کیسه» است، آن را در فهرست نبرید.
"""
import re
from decimal import Decimal

from django.core.management.base import BaseCommand, CommandError

from apps.orgs.models import Store
from apps.shop.models import ShopProduct

_FA = str.maketrans("۰۱۲۳۴۵۶۷۸۹٫", "0123456789.")


def _weight(p: ShopProduct) -> Decimal | None:
    if p.weight_kg and p.weight_kg > 0:
        return p.weight_kg
    m = re.search(r"(\d+(?:\.\d+)?)\s*کیلو", (p.name or "").translate(_FA))
    return Decimal(m.group(1)) if m else None


class Command(BaseCommand):
    help = "فهرست و اصلاح ضریب واحد کالاهای کیلویی که با کیسه فروخته می‌شوند"

    def add_arguments(self, parser):
        parser.add_argument("--store", type=int, help="شناسهٔ فروشگاه ویژه (اگر یکی است لازم نیست)")
        parser.add_argument("--apply", action="store_true")
        parser.add_argument("--ids", help="شناسهٔ کالاها، با ویرگول")

    def handle(self, *args, **opts):
        qs = Store.objects.filter(is_featured=True)
        if opts["store"]:
            qs = qs.filter(pk=opts["store"])
        stores = list(qs[:2])
        if len(stores) != 1:
            raise CommandError("فروشگاه ویژه مشخص نیست؛ با --store شناسه را بدهید.")
        store = stores[0]
        cands = []
        for p in ShopProduct.objects.filter(store=store, unit="kg", archived_at__isnull=True, base_product__isnull=True, base_qty=1).order_by("name"):
            if p.pack_products.exists():
                continue
            w = _weight(p)
            if w and w >= 2 and w == w.to_integral_value():
                cands.append((p, int(w)))
        if not opts["apply"]:
            self.stdout.write(f"{len(cands)} کالای نامزد (واحد کیلو، وزن عدد صحیح ≥ ۲، ضریب ۱):")
            for p, w in cands:
                self.stdout.write(f"  id={p.pk:<5} موجودی={p.stock!s:<7} قیمت فروش={p.price // 10:>10,} تومان  ضریب پیشنهادی={w:<3} {p.name}")
            self.stdout.write("برای اعمال:  --apply --ids <شناسه‌ها با ویرگول>")
            return
        ids = {int(x) for x in (opts["ids"] or "").split(",") if x.strip().isdigit()}
        if not ids:
            raise CommandError("برای اعمال، --ids لازم است (برای جلوگیری از تغییر ناخواسته).")
        done = 0
        for p, w in cands:
            if p.pk in ids:
                ShopProduct.objects.filter(pk=p.pk).update(base_qty=w)
                done += 1
                self.stdout.write(f"  id={p.pk}: هر عدد {w} کیلو از موجودی کم می‌کند — {p.name}")
        miss = ids - {p.pk for p, _ in cands}
        if miss:
            self.stdout.write(f"نامزد نبودند و رد شدند: {sorted(miss)}")
        self.stdout.write(f"{done} کالا اصلاح شد.")
