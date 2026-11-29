"""منطق کد تخفیف فروشگاه ویژه: اعتبارسنجی و محاسبه تخفیف.

`apply(store, code, customer, goods, lock=False)` → (Coupon, مبلغ تخفیف). همه خطاها `ValidationError` با پیام فارسی‌اند.
در ثبت سفارش با `lock=True` ردیف کد قفل می‌شود (و `ignore_order` خودِ سفارش در حال ثبت را از «خرید قبلی» کنار می‌گذارد) تا سقف استفاده با درخواست‌های همزمان رد نشود.
"""
from django.core.exceptions import ValidationError
from django.utils import timezone

from .erp import Coupon
from .orders import Order


def normalize(code) -> str:
    return "".join(str(code or "").split()).upper()[:20]


def used_count(coupon: Coupon, customer=None) -> int:
    qs = Order.objects.filter(coupon=coupon).exclude(status=Order.Status.CANCELED)
    if customer is not None:
        qs = qs.filter(customer=customer)
    return qs.count()


def discount_for(coupon: Coupon, goods: int) -> int:
    if coupon.kind == Coupon.Kind.PERCENT:
        d = goods * min(coupon.value, 100) // 100
        if coupon.max_discount:
            d = min(d, coupon.max_discount)
    else:
        d = coupon.value
    return max(0, min(d, goods))


def apply(store, code, customer, goods: int, lock: bool = False, ignore_order=None) -> tuple[Coupon, int]:
    code = normalize(code)
    if not code:
        raise ValidationError({"coupon": "کد تخفیف را وارد کنید."})
    if not store.is_featured:
        raise ValidationError({"coupon": "کد تخفیف برای این فروشگاه فعال نیست."})
    qs = Coupon.objects.select_for_update() if lock else Coupon.objects
    c = qs.filter(store=store, code=code).first()
    if not c or not c.is_active:
        raise ValidationError({"coupon": "کد تخفیف نامعتبر است."})
    today = timezone.localdate()
    if c.starts_on and today < c.starts_on:
        raise ValidationError({"coupon": "زمان استفاده از این کد هنوز نرسیده است."})
    if c.ends_on and today > c.ends_on:
        raise ValidationError({"coupon": "مهلت استفاده از این کد تمام شده است."})
    if goods < c.min_order:
        raise ValidationError({"coupon": f"حداقل مبلغ خرید برای این کد {c.min_order // 10:,} تومان است."})
    if c.usage_limit is not None and used_count(c) >= c.usage_limit:
        raise ValidationError({"coupon": "ظرفیت استفاده از این کد تکمیل شده است."})
    if c.per_user_limit and used_count(c, customer) >= c.per_user_limit:
        raise ValidationError({"coupon": "شما قبلا از این کد استفاده کرده‌اید."})
    earlier = Order.objects.filter(store=store, customer=customer).exclude(status=Order.Status.CANCELED)
    if ignore_order is not None:                    # خود سفارشِ در حال ثبت «خرید قبلی» حساب نمی‌شود
        earlier = earlier.exclude(pk=ignore_order.pk)
    if c.first_order_only and earlier.exists():
        raise ValidationError({"coupon": "این کد فقط برای خرید اول است."})
    d = discount_for(c, goods)
    if d <= 0:
        raise ValidationError({"coupon": "این کد برای سبد شما تخفیفی ندارد."})
    return c, d


def cart_goods(store, rows, bundles) -> int:
    """مبلغ کالاهای سبد (پس از تخفیف بسته‌ها) برای پیش‌نمایش کد؛ ثبت واقعی سفارش دوباره همه چیز را کنترل می‌کند."""
    from .commerce import ShopBundle
    from .models import ShopProduct
    from .order_services import _qty_map

    singles, bundle_qty = _qty_map(rows or [], "product"), _qty_map(bundles or [], "bundle")
    total = 0
    prods = {p.pk: p for p in ShopProduct.objects.filter(store=store, is_active=True, is_available=True,
                                                         status=ShopProduct.Status.APPROVED)}
    for pid, q in singles.items():
        if pid in prods:
            total += prods[pid].price * q
    for b in ShopBundle.objects.filter(pk__in=bundle_qty, store=store, is_active=True):
        total += b.price * bundle_qty[b.pk]
    return total
