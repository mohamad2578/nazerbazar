from django.db import models

from apps.core.models import TimeStamped


class Slide(TimeStamped):
    """اسلاید نمایشی صفحه اصلی سایت (بنر تبلیغاتی/اطلاع‌رسانی)."""

    title = models.CharField("عنوان", max_length=150)
    subtitle = models.CharField("زیرعنوان", max_length=300, blank=True)
    image = models.ImageField("تصویر", upload_to="slides/")
    link_url = models.CharField("لینک مقصد", max_length=300, blank=True, help_text="مثلا /p/12 یا یک آدرس خارجی")
    link_label = models.CharField("متن دکمه", max_length=50, blank=True, default="مشاهده")
    order = models.PositiveSmallIntegerField("ترتیب نمایش", default=0)
    is_active = models.BooleanField("فعال", default=True)

    class Meta:
        verbose_name = "اسلاید"
        verbose_name_plural = "اسلایدهای صفحه اصلی"
        ordering = ["order", "-created_at"]

    def __str__(self):
        return self.title

    def save(self, *args, **kwargs):
        # تصویر بزرگ و JPEG سرعت صفحه اصلی را می‌گیرد: هنگام آپلود به WebP و حداکثر ۱۶۰۰ پیکسل عرض تبدیل می‌شود
        if self.image and not getattr(self.image, "_committed", True):
            self.image = optimize_image(self.image)
        super().save(*args, **kwargs)


def optimize_image(f, max_side: int = 1600, quality: int = 80, square: bool = False):
    """فایل تصویر آپلودشده را کوچک و WebP می‌کند؛ اگر خوانده نشد همان فایل اصلی برمی‌گردد."""
    import os
    from io import BytesIO

    from django.core.files.base import ContentFile
    from PIL import Image, ImageOps

    try:
        img = ImageOps.exif_transpose(Image.open(f))
        img.thumbnail((max_side, max_side))
        if square:
            # عکس کالا: روی بوم مربع سفید با کمی حاشیه، تا همهٔ کالاها در ویترین یک‌شکل دیده شوند (شفافیت هم سفید می‌شود)
            img = img.convert("RGBA")
            side = max(img.size)
            canvas = Image.new("RGB", (side, side), (255, 255, 255))
            canvas.paste(img, ((side - img.width) // 2, (side - img.height) // 2), img)
            img = canvas
        if img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGB")
        buf = BytesIO()
        img.save(buf, "WEBP", quality=quality, method=6)
    except Exception:
        return f
    name = os.path.splitext(os.path.basename(f.name))[0] + ".webp"
    return ContentFile(buf.getvalue(), name=name)
