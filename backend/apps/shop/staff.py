"""واحدهای فروشگاه ویژه: مدیر + چهار واحد (خرید، انبار، فروش، حسابداری) با سرپرست و کارمند.

«مدیر» همان مالک فروشگاه است و به همه‌چیز دسترسی دارد. هر عضو فقط به کار واحد خودش دسترسی دارد.
دسترسی‌ها در دیکشنری PERMS تعریف شده‌اند تا یک‌جا قابل بازبینی باشند؛ همه‌ی بررسی‌ها از `require`/`can` می‌گذرند.
"""
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import BasePermission

from apps.accounts.models import notify
from apps.core.scoping import store_of

from .erp import StoreStaff

U = StoreStaff.Unit
MANAGER = "manager"
UNITS = [u for u, _ in U.choices]

# هر قابلیت → واحدهایی که دارند (مدیر همیشه دارد)
PERMS: dict[str, set[str]] = {
    # کالا و انبار
    "catalog.read": {U.PURCHASING, U.WAREHOUSE, U.SALES, U.ACCOUNTING},
    "catalog.create": {U.PURCHASING, U.SALES},            # تعریف کالای جدید (خرید بدون قیمت فروش؛ فروش با قیمت)
    "catalog.pricing": {U.SALES},                         # قیمت فروش و قیمت مصرف‌کننده
    "stock.group": {U.PURCHASING, U.WAREHOUSE, U.SALES},   # گروه انبار (یک حد سفارش برای مجموع چند کالا) و اتصال کالا به گروه
    "catalog.details": {U.PURCHASING, U.WAREHOUSE},       # نام، برند، بارکد، قفسه، حد سفارش
    "cost.view": {U.PURCHASING, U.ACCOUNTING},            # دیدن قیمت خرید/تمام‌شده، ارزش موجودی، سود
    "inventory.adjust": {U.WAREHOUSE},                    # ثبت ضایعات/تعدیل (تعدیل فقط سرپرست)
    "movements.read": {U.PURCHASING, U.WAREHOUSE, U.ACCOUNTING},
    # خرید
    "purchase.read": {U.PURCHASING, U.ACCOUNTING},
    "purchase.write": {U.PURCHASING},
    "expiry.write": {U.PURCHASING},                       # ثبت یا اصلاح تاریخ انقضا و بچ
    "supplier.write": {U.PURCHASING},
    "supplier.pay": {U.ACCOUNTING, U.PURCHASING},       # پرداخت به تامین‌کننده و تسویه فاکتور
    # سفارش و فروش
    "orders.read": {U.SALES, U.WAREHOUSE, U.ACCOUNTING},
    "delivery.read": {U.SALES, U.WAREHOUSE},     # برنامه‌ی ارسال روزانه
    "delivery.manage": {U.SALES},                # تعریف بازه‌ها (فقط سرپرست فروش یا مدیر)
    "orders.approve": {U.SALES},
    "orders.cancel": {U.SALES},
    "orders.prepare": {U.WAREHOUSE},
    "orders.deliver": {U.WAREHOUSE, U.SALES},
    "orders.finance": {U.ACCOUNTING},
    "couriers.manage": {U.WAREHOUSE},
    "couriers.settle": {U.ACCOUNTING},
    "wallet.refund.read": {U.SALES, U.ACCOUNTING},       # دیدن درخواست‌های بازگشت وجه کیف پول
    "wallet.refund": {U.SALES},                          # ثبت/واریز/لغو (فقط سرپرست فروش یا مدیر)
    "request.review": {U.SALES},                         # بررسی و تایید درخواست‌های خرید (لاستیک و …)
    "crm": {U.SALES},
    "coupons": {U.SALES},
    # مالی
    "finance": {U.ACCOUNTING},
    "expenses": {U.ACCOUNTING},
    "insights": {U.ACCOUNTING},
    "stocktake": {U.WAREHOUSE, U.PURCHASING},
    "staff.view": {U.PURCHASING, U.WAREHOUSE, U.SALES, U.ACCOUNTING},
}

# وضعیت مقصد سفارش → قابلیت لازم
TRANSITION_PERM = {
    "confirmed": "orders.approve",
    "canceled": "orders.cancel",
    "preparing": "orders.prepare",
    "ready": "orders.prepare",
    "out_for_delivery": "orders.prepare",
    "delivered": "orders.deliver",
}


def unit_of(user, store=None) -> str | None:
    """«manager» برای مالک، نام واحد برای عضو فعال، وگرنه None."""
    if not getattr(user, "is_authenticated", False):
        return None
    store = store or store_of(user)
    if not store:
        return None
    if store.owner_id == user.pk:
        return MANAGER
    staff = getattr(user, "store_staff", None)
    if staff and staff.is_active and staff.store_id == store.pk:
        return staff.unit
    return None


def is_head(user) -> bool:
    staff = getattr(user, "store_staff", None)
    return bool(staff and staff.is_active and staff.is_head)


def can(user, perm: str, store=None) -> bool:
    unit = unit_of(user, store)
    return unit == MANAGER or (unit is not None and unit in PERMS.get(perm, ()))


def active_store(user):
    """فروشگاه ویژه‌ی فعالِ کاربر (مدیر یا عضو)، وگرنه ۴۰۳."""
    store = store_of(user)
    if not store or not store.is_featured or store.status != "active" or unit_of(user, store) is None:
        raise PermissionDenied("این بخش فقط برای مدیر و کارکنان فروشگاه ویژه است.")
    return store


def require(request, perm: str):
    """فروشگاه ویژه را برمی‌گرداند اگر کاربر قابلیت `perm` را دارد؛ وگرنه ۴۰۳."""
    store = active_store(request.user)
    if not can(request.user, perm, store):
        raise PermissionDenied("این بخش مربوط به واحد دیگری است.")
    return store


def perm_class(*perms: str):
    """کلاس permission برای DRF؛ کاربر باید حداقل یکی از قابلیت‌ها را داشته باشد."""

    class _P(BasePermission):
        def has_permission(self, request, view):
            try:
                store = active_store(request.user)
            except PermissionDenied:
                return False
            return any(can(request.user, p, store) for p in perms)

    _P.__name__ = "Unit_" + "_".join(p.replace(".", "_") for p in perms)
    return _P


def can_see_cost(user) -> bool:
    return can(user, "cost.view")


def members(store, units=None, include_manager: bool = True):
    """کاربران فعال واحدهای داده‌شده (و مدیر) برای اطلاع‌رسانی."""
    qs = StoreStaff.objects.filter(store=store, is_active=True).select_related("user")
    if units:
        qs = qs.filter(unit__in=units)
    users = [m.user for m in qs]
    if include_manager:
        users.append(store.owner)
    return users


def notify_units(store, units, title: str, body: str = "", url: str = "", include_manager: bool = True) -> None:
    if not store.is_featured:
        notify([store.owner], title, body, url)
        return
    notify(members(store, units, include_manager), title, body, url)


def check_transition(user, order, status: str) -> None:
    """در فروشگاه ویژه، تغییر وضعیت سفارش فقط توسط واحد مربوط مجاز است (لغو: سرپرست فروش یا مدیر)."""
    store = order.store
    if not store.is_featured:
        return
    perm = TRANSITION_PERM.get(status)
    if perm is None or not can(user, perm, store):
        raise PermissionDenied("این تغییر وضعیت در حوزه‌ی واحد شما نیست.")
    if status == "canceled" and unit_of(user, store) != MANAGER and not is_head(user):
        raise PermissionDenied("لغو سفارش فقط با سرپرست واحد فروش یا مدیر فروشگاه است.")


def gate(request, read: tuple[str, ...], write: tuple[str, ...], settle: tuple[str, ...] | None = None, action: str = "") -> None:
    """برای ویوست‌های قدیمی (پیک، بسته‌ها): در فروشگاه ویژه خواندن/نوشتن را به قابلیت‌های واحدها گره می‌زند.
    فروشگاه عادی (غیرویژه) فقط مالک دارد و تغییری نمی‌کند."""
    store = store_of(request.user)
    if not store or not store.is_featured:
        return
    unit = unit_of(request.user, store)
    if unit is None:
        raise PermissionDenied("دسترسی ندارید.")
    perms = (settle if settle and action == "settle" else write) if request.method not in ("GET", "HEAD", "OPTIONS") else read
    if not any(can(request.user, p, store) for p in perms):
        raise PermissionDenied("این بخش مربوط به واحد دیگری است.")
