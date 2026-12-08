"""محدودسازی داده‌ها بر اساس جایگاه کاربر در سلسله‌مراتب:
استان (استانداری و اداره صمت) -> شهرستان -> اتاق اصناف -> اتحادیه -> فروشگاه
هر مدل مسیر lookup خود تا هر سطح را در دیکشنری SCOPE معرفی می‌کند؛
مقدار می‌تواند یک مسیر یا چند مسیر (tuple، با OR) باشد.
"""
from django.db.models import Q

# اداره صمت مانند استانداری در سطح استان عمل می‌کند (بالادست اتاق اصناف)
ROLE_FIELD = {"governorate": "province_id", "samt": "province_id", "chamber": "chamber_id", "union": "union_id"}
ROLE_LEVEL = {"governorate": "province", "samt": "province", "chamber": "chamber", "union": "union"}


def _any(paths, value) -> Q:
    if isinstance(paths, str):
        paths = (paths,)
    q = Q()
    for p in paths:
        q |= Q(**{p: value})
    return q


def store_of(user):
    """فروشگاه کاربر: فروشگاهی که مالک آن است، یا فروشگاهی که عضو فعال یکی از واحدهای آن است."""
    if not getattr(user, "is_authenticated", False):
        return None
    store = user.stores.first()
    if store:
        return store
    staff = getattr(user, "store_staff", None)
    if staff and staff.is_active:
        return staff.store
    return None


def owner_id_of(user):
    """شناسه‌ی مالک فروشگاهی که کاربر مدیر یا عضو آن است (برای محدودکردن داده‌ها)."""
    store = store_of(user)
    return store.owner_id if store else user.pk


def scope_filter(user, paths: dict) -> Q:
    role = getattr(user, "role", None)
    if role == "admin":
        return Q()
    level = ROLE_LEVEL.get(role)
    if level and level in paths:
        value = getattr(user, ROLE_FIELD[role])
        return _any(paths[level], value) if value else Q(pk__in=[])
    if role == "store" and "store" in paths:
        path = paths["store"]
        owner = owner_id_of(user)
        return Q(owner=owner) if path == "self" else Q(**{f"{path}__owner": owner})
    return Q(pk__in=[])


def scoped(qs, user, paths: dict):
    return qs.filter(scope_filter(user, paths))
