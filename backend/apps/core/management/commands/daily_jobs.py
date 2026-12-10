"""کار زمان‌بندی‌شده روزانه (cron): عکس قیمت‌ها و تولید هشدارهای رصدخانه.

نمونه crontab:  10 0 * * *  docker compose exec -T backend python manage.py daily_jobs
"""
from django.core.management.base import BaseCommand

from apps.market.services import take_daily_snapshot
from apps.observatory.services import scan_alerts


class Command(BaseCommand):
    help = "snapshot روزانه قیمت‌ها و اسکن هشدارها"

    def handle(self, *args, **opts):
        import logging

        from apps.shop.order_services import expire_unpaid_orders
        from apps.shop.payments import recheck_pending

        log = logging.getLogger(__name__)

        def step(name, fn, default=0):
            # خطای یک مرحله نباید مراحل دیگر (به‌ویژه پرداخت‌ها) را متوقف کند
            try:
                return fn()
            except Exception as e:  # noqa: BLE001
                log.exception("daily_jobs step %s failed", name)
                self.stderr.write(f"مرحله {name} خطا داد: {type(e).__name__}: {e}")
                return default

        paid = step("payments", recheck_pending)                       # پرداخت معلق دوباره از درگاه پرسیده می‌شود
        released = step("orders", lambda: expire_unpaid_orders(limit=500))   # سفارش اینترنتی رهاشده: لغو و موجودی آزاد می‌شود
        n = step("snapshot", take_daily_snapshot)
        a = step("alerts", scan_alerts)
        self.stdout.write(self.style.SUCCESS(
            f"پرداخت تعیین‌تکلیف‌شده: {paid}، سفارش رهاشده: {released}، snapshot: {n} ردیف، هشدار جدید: {a}"))
