"""عکس کالاهای فروشگاه ویژهٔ موجود را مربع سفید و WebP سبک می‌کند (عکس‌های جدید هنگام آپلود خودکار تبدیل می‌شوند).
فایل قدیمی پاک نمی‌شود مگر با --delete-old. با --dry-run فقط تعداد را می‌شمارد."""
from django.core.management.base import BaseCommand

from apps.cms.models import optimize_image
from apps.shop.models import ShopProduct


class Command(BaseCommand):
    help = "یکسان‌سازی و کم‌حجم کردن عکس کالاهای فروشگاه"

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true")
        parser.add_argument("--delete-old", action="store_true")

    def handle(self, *args, **opts):
        done = 0
        for p in ShopProduct.objects.exclude(image=""):
            if p.image.name.lower().endswith(".webp"):
                continue
            if opts["dry_run"]:
                done += 1
                continue
            try:
                p.image.open("rb")
                new = optimize_image(p.image, max_side=1000, quality=82, square=True)
            except Exception as e:                      # فایل گم‌شده یا خراب
                self.stderr.write(f"رد شد: {p.pk} ({e})")
                continue
            if new is p.image:
                continue
            old = p.image.name
            p.image = new
            p.save()
            if opts["delete_old"]:
                p.image.storage.delete(old)
            done += 1
            self.stdout.write(f"کالا {p.pk}: {old} → {p.image.name}")
        self.stdout.write(self.style.SUCCESS(f"{done} عکس {'یافت شد' if opts['dry_run'] else 'بهینه شد'}"))
