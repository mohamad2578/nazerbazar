"""سه سند هر خرید اینترنتی در فروشگاه ویژه + بررسی مالی.

هر خرید سه سند دارد: «فاکتور مشتری»، «نسخه مالی» (برای واحد حسابداری) و «برگ آماده‌سازی انبار».
قیمت خرید/سود فقط در نسخه‌ی مالی و فقط برای کسی که `cost.view` دارد دیده می‌شود؛ برگ انبار هیچ قیمتی ندارد.
"""
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from . import staff
from .orders import Order


def _lots(product) -> dict:
    """نزدیک‌ترین تاریخ انقضا و بچ کالا بین خریدهایی که هنوز در انبار مانده‌اند (فرض: فروش به ترتیب قدیمی‌ترین انقضا)."""
    from .erp_expiry import product_lots

    lots = product_lots(product)
    return lots[0] if lots else {}


def build(order: Order, user, kind: str) -> dict:
    from .order_api import invoice_payload

    store = order.store
    if not store.is_featured:
        if staff.unit_of(user, store) != staff.MANAGER:
            raise PermissionDenied("دسترسی ندارید.")
        return {"kind": "customer", **invoice_payload(order)}
    unit = staff.unit_of(user, store)
    if unit is None:
        raise PermissionDenied("دسترسی ندارید.")
    allowed = {"customer": {"manager", "sales", "accounting"}, "finance": {"manager", "sales", "accounting"},
               "warehouse": {"manager", "sales", "warehouse"}}
    if kind not in allowed:
        raise ValidationError({"kind": "نوع سند نامعتبر است."})
    if unit not in allowed[kind]:
        raise PermissionDenied("این سند مربوط به واحد دیگری است.")

    if kind == "customer":
        return {"kind": "customer", **invoice_payload(order)}

    items = list(order.items.select_related("product"))
    if kind == "warehouse":
        doc = {
            "kind": "warehouse", "code": order.code, "invoice_no": order.invoice_no, "created_at": order.created_at,
            "approved_at": order.approved_at, "status": order.status, "status_display": order.get_status_display(),
            "delivery": order.delivery, "delivery_display": order.get_delivery_display(),
            "customer_name": order.customer_name, "customer_phone": order.customer_phone, "address": order.address,
            "note": order.note, "store_name": store.name,
            "delivery_date": order.delivery_date, "delivery_start": order.delivery_start, "delivery_end": order.delivery_end,
            "schedule_note": order.schedule_note,
            "items": [{
                "name": it.name, "quantity": it.quantity, "unit_display": it.unit_display,
                "sku": it.product.sku if it.product else "", "shelf": it.product.shelf if it.product else "",
                "brand": it.product.brand if it.product else "", "bundle_name": it.bundle_name,
                "stock": it.product.available_units if it.product else None, **{k: v for k, v in (_lots(it.product.stock_owner) if it.product else {}).items()
                                                                        if k in ("expiry_date", "batch_no")},
            } for it in items],
            "total_qty": sum(it.quantity for it in items),
        }
        if unit != "warehouse":        # انبار هیچ مبلغی نمی‌بیند؛ مدیر و فروش جمع مبلغ سفارش را روی فیش اقلام (برای پیک/تحویل) می‌بینند
            doc["money"] = {"total": order.total, "payment_method_display": order.get_payment_method_display(),
                            "payment_status": order.payment_status, "payment_status_display": order.get_payment_status_display()}
        return doc

    show_cost = staff.can_see_cost(user)
    goods = sum(it.price * it.quantity for it in items)
    consumer = sum(max(it.list_price, it.price) * it.quantity for it in items)
    data = {
        "kind": "finance", "code": order.code, "invoice_no": order.invoice_no, "created_at": order.created_at,
        "customer_name": order.customer_name, "customer_phone": order.customer_phone,
        "payment_method_display": order.get_payment_method_display(), "payment_status": order.payment_status,
        "payment_status_display": order.get_payment_status_display(), "status": order.status, "status_display": order.get_status_display(),
        "approved_at": order.approved_at, "finance_checked_at": order.finance_checked_at, "finance_note": order.finance_note,
        "totals": {"consumer_total": consumer, "goods": goods, "customer_saving": consumer - goods, "discount": order.discount,
                   "coupon_discount": order.coupon_discount, "tax": order.tax, "delivery_fee": order.delivery_fee, "total": order.total},
        "items": [{"name": it.name, "quantity": it.quantity, "consumer_price": max(it.list_price, it.price), "sale_price": it.price,
                   "line_total": it.price * it.quantity,
                   **({"cost_price": it.cost_price, "line_cost": it.cost_price * it.quantity,
                       "line_profit": (it.price - it.cost_price) * it.quantity} if show_cost else {})} for it in items],
        "can_see_cost": show_cost,
    }
    if show_cost:
        cogs = sum(it.cost_price * it.quantity for it in items)
        revenue = goods - order.discount - order.coupon_discount
        data["totals"].update({"cogs": cogs, "gross_profit": revenue - cogs})
    return data


def finance_review(order: Order, user, checked: bool, note: str = "") -> None:
    """بررسی/لغو بررسی مالی فاکتور؛ فقط واحد حسابداری و مدیر، فقط برای فروشگاه ویژه."""
    if not order.store.is_featured or not staff.can(user, "orders.finance", order.store):
        raise PermissionDenied("بررسی مالی فاکتور با واحد حسابداری است.")
    if order.status in (Order.Status.AWAITING_PAYMENT, Order.Status.CANCELED) and checked:
        raise ValidationError({"detail": "سفارش لغوشده یا پرداخت‌نشده بررسی مالی نمی‌شود."})
    if checked:
        order.finance_checked_by, order.finance_checked_at = user, timezone.now()
    else:
        order.finance_checked_by = order.finance_checked_at = None
    order.finance_note = note.strip()[:300]
    order.save(update_fields=["finance_checked_by", "finance_checked_at", "finance_note", "updated_at"])
