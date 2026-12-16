"""تصویر اسلایدهای موجود را کوچک و WebP می‌کند (اسلایدهای جدید هنگام آپلود خودکار تبدیل می‌شوند). ایدمپوتنت: اسلاید WebP را دست نمی‌زند."""
from django.core.management.base import BaseCommand

from apps.cms.models import Slide, optimize_image


class Command(BaseCommand):
    help = "تبدیل تصویر اسلایدهای صفحه اصلی به WebP سبک"

    def handle(self, *args, **opts):
        done = 0
        for s in Slide.objects.exclude(image=""):
            if s.image.name.lower().endswith(".webp"):
                continue
            try:
                s.image.open("rb")
                new = optimize_image(s.image)
            except Exception as e:                      # فایل گم‌شده یا خراب
                self.stderr.write(f"رد شد: {s.pk} ({e})")
                continue
            if new is s.image:
                continue
            old = s.image.name
            s.image = new
            s.save()
            s.image.storage.delete(old)
            done += 1
            self.stdout.write(f"اسلاید {s.pk}: {old} → {s.image.name}")
        self.stdout.write(self.style.SUCCESS(f"{done} اسلاید بهینه شد"))
