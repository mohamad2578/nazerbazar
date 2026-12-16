"""نقشه‌ی سایت پویا برای موتورهای جستجو: صفحه‌های ثابت + فروشگاه‌های فعال + اخبار منتشرشده + کالاهای دارای قیمت.

سایت SPA است و خزنده‌ها فهرست آدرس‌ها را از اینجا می‌گیرند؛ آدرس پایه همیشه همان دامنه‌ی اصلی (بدون www) است.
"""
from django.db.models import Q
from django.http import HttpResponse
from django.views.decorators.cache import cache_page
from django.views.decorators.http import require_GET
from xml.sax.saxutils import escape

BASE = "https://nazer724.ir"
STATIC = [("/", "daily", "1.0"), ("/rates", "daily", "0.9"), ("/discounts", "daily", "0.7"), ("/suppliers", "weekly", "0.6"),
          ("/news", "daily", "0.7"), ("/map", "weekly", "0.6"), ("/track", "weekly", "0.6"), ("/subsidized", "weekly", "0.6"),
          ("/observatory", "weekly", "0.6"), ("/report", "monthly", "0.5")]
LIMIT = 5000    # سقف هر نوع آدرس؛ نقشه‌ی سایت استاندارد تا ۵۰٬۰۰۰ آدرس را می‌پذیرد


def _url(path, freq, prio, last=None):
    lm = f"<lastmod>{last.date().isoformat()}</lastmod>" if last else ""
    return f"<url><loc>{escape(BASE + path)}</loc>{lm}<changefreq>{freq}</changefreq><priority>{prio}</priority></url>"


@require_GET
@cache_page(3600)
def sitemap(request):
    from apps.market.models import Product
    from apps.news.models import NewsItem
    from apps.orgs.models import Store

    rows = [_url(p, f, pr) for p, f, pr in STATIC]
    for s in Store.objects.filter(status=Store.Status.ACTIVE).order_by("-id")[:LIMIT]:
        rows.append(_url(f"/s/{s.pk}", "weekly", "0.5", getattr(s, "updated_at", None)))
    for n in NewsItem.objects.filter(is_published=True)[:LIMIT]:
        rows.append(_url(f"/news/{n.pk}", "monthly", "0.5", n.published_at))
    products = Product.objects.filter(Q(current_price__gt=0) | Q(is_service=True, tariffs__isnull=False),
                                      is_active=True, union__is_active=True).distinct().order_by("-id")[:LIMIT]
    for p in products:
        rows.append(_url(f"/p/{p.pk}", "daily", "0.6", getattr(p, "updated_at", None)))
    xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + "\n".join(rows) + "\n</urlset>\n"
    return HttpResponse(xml, content_type="application/xml; charset=utf-8")
