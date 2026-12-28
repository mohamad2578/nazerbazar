"""داده، نه ساختار: کالاهای کیلویی که با کیسه/بسته فروخته می‌شوند (موجودی به کیلو، قیمت برای کل کیسه) ضریب واحد انبار می‌گیرند.

پیش از این هر کیسه ۱ واحد (۱ کیلو) از موجودی کم می‌کرد. شرط: واحد کیلو، وزن عدد صحیح ≥ ۲، بدون کالای اصلی و بدون بستهٔ فروش، ضریب هنوز ۱.
موجودی دست نمی‌خورد (موجودی کیلوست). برگشت‌پذیر: ضریب‌ها دوباره ۱ می‌شوند.
"""
import re
from decimal import Decimal

from django.db import migrations

_FA = str.maketrans("۰۱۲۳۴۵۶۷۸۹٫", "0123456789.")


def _weight(p):
    if p.weight_kg and p.weight_kg > 0:
        return p.weight_kg
    m = re.search(r"(\d+(?:\.\d+)?)\s*کیلو", (p.name or "").translate(_FA))
    return Decimal(m.group(1)) if m else None


def forward(apps, schema_editor):
    P = apps.get_model("shop", "ShopProduct")
    packs = set(P.objects.exclude(base_product=None).values_list("base_product_id", flat=True))
    for p in P.objects.filter(unit="kg", archived_at__isnull=True, base_product__isnull=True, base_qty=1, store__is_featured=True):
        if p.pk in packs:
            continue
        w = _weight(p)
        if w and w >= 2 and w == w.to_integral_value():
            P.objects.filter(pk=p.pk).update(base_qty=int(w))


def backward(apps, schema_editor):
    apps.get_model("shop", "ShopProduct").objects.filter(base_product__isnull=True, base_qty__gt=1).update(base_qty=1)


class Migration(migrations.Migration):
    dependencies = [("shop", "0023_purchase_requests")]
    operations = [migrations.RunPython(forward, backward)]
