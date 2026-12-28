"""یک لاستیکِ آزمایشی (نیازمند درخواست) در فروشگاه ویژه می‌سازد تا گردش «ثبت درخواست ← تایید ← خرید» را بتوان امتحان کرد.
چند بار اجرا هم بی‌خطر است (همان کالا را به‌روز می‌کند). پس از امتحان با --remove پاک می‌شود (اگر درخواست یا سفارشی نداشته باشد)."""
from django.core.management.base import BaseCommand, CommandError

from apps.orgs.models import Store
from apps.shop.models import ShopCategory, ShopProduct

NAME = "لاستیک مارشال ۲۰۵/۶۰R14 (آزمایشی)"


class Command(BaseCommand):
    help = "ساخت یا حذف لاستیک آزمایشی در فروشگاه ویژه"

    def add_arguments(self, parser):
        parser.add_argument("--store", type=int, help="شناسهٔ فروشگاه ویژه (پیش‌فرض: تنها فروشگاه ویژهٔ فعال)")
        parser.add_argument("--remove", action="store_true", help="حذف لاستیک آزمایشی")

    def handle(self, *args, **opts):
        qs = Store.objects.filter(is_featured=True)
        if opts["store"]:
            qs = qs.filter(pk=opts["store"])
        stores = list(qs[:2])
        if len(stores) != 1:
            raise CommandError("فروشگاه ویژه مشخص نیست؛ با --store شناسه را بدهید.")
        store = stores[0]
        existing = ShopProduct.objects.filter(store=store, name=NAME).first()
        if opts["remove"]:
            if not existing:
                self.stdout.write("لاستیک آزمایشی وجود ندارد.")
                return
            if existing.purchase_requests.exists() or existing.order_items.exists():
                existing.is_active = False
                existing.save(update_fields=["is_active"])
                self.stdout.write("درخواست یا سفارش دارد؛ فقط از ویترین پنهان شد.")
            else:
                existing.delete()
                self.stdout.write("حذف شد.")
            return
        cat = (ShopCategory.objects.filter(name="غیرخوراکی", store__isnull=True).first()
               or ShopCategory.objects.filter(name="غیرخوراکی", store=store).first()
               or ShopCategory.objects.create(name="غیرخوراکی", store=store))
        p, created = ShopProduct.objects.update_or_create(
            store=store, name=NAME,
            defaults=dict(category=cat, brand="مارشال", price=165_000_000, old_price=180_000_000, unit="piece", stock=20, per_user_limit=None,
                          status=ShopProduct.Status.APPROVED, is_active=True, is_available=True, needs_request=True,
                          description="کالای آزمایشی برای امتحان فرم درخواست خرید لاستیک؛ پس از امتحان پاک می‌شود.", archived_at=None),
        )
        self.stdout.write(f"{'ساخته شد' if created else 'به‌روز شد'}: {p.name} — {p.price // 10:,} تومان، موجودی {p.stock} (شناسه {p.pk}, فروشگاه {store.pk})")
