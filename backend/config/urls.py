"""مسیرهای API (همه زیر `/api/`).

سه گروه: (۱) `router` برای منابع CRUD پنل؛ (۲) مسیرهای تابعی مثل `auth/`، `public/...` (بدون ورود)، `store/...` (پنل فروشگاه)،
`wallet/`, `courier/...`, `erp/...` (انبار و حسابداری فروشگاه ویژه)؛ (۳) `schema/` و `docs/` (مستندات OpenAPI).
ترتیب مهم است: مسیرهای تابعی باید **قبل از** `include(router.urls)` بیایند تا مثلا `orders/assign/` با `orders/<pk>/` اشتباه نشود.
"""
from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.urls import include, path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView
from rest_framework.routers import DefaultRouter
from rest_framework_simplejwt.views import TokenRefreshView

from apps.accounts import api as accounts
from apps.analytics import api as analytics
from apps.cms import api as cms
from apps.news import api as news
from apps.suppliers import api as suppliers
from apps.visits import api as visits
from apps.core import seo, settings_api
from apps.complaints import api as complaints
from apps.core import backup_api
from apps.distribution import api as distribution
from apps.market import api as market
from apps.market import price_api
from apps.observatory import api as observatory
from apps.orgs import api as orgs
from apps.shop import api as shop
from apps.shop import courier_api, delivery_api, wallet_refund_api, request_api, erp_api, expiry_api, report_api, data_api, erp_insights_api as insights, order_api as orders, staff_api

router = DefaultRouter()
router.register("slides", cms.SlideViewSet, basename="slide")
router.register("news", news.NewsAdminViewSet, basename="news")
router.register("suppliers", suppliers.SupplierViewSet, basename="supplier")
router.register("notifications", accounts.NotificationViewSet, basename="notification")
router.register("users", accounts.UserViewSet, basename="user")
router.register("provinces", orgs.ProvinceViewSet, basename="province")
router.register("counties", orgs.CountyViewSet, basename="county")
router.register("chambers", orgs.ChamberViewSet, basename="chamber")
router.register("unions", orgs.UnionViewSet, basename="union")
router.register("stores", orgs.StoreViewSet, basename="store")
router.register("categories", market.CategoryViewSet, basename="category")
router.register("products", market.ProductViewSet, basename="product")
router.register("complaints", complaints.ComplaintViewSet, basename="complaint")
router.register("commodities", observatory.CommodityViewSet, basename="commodity")
router.register("commodity-reports", observatory.CommodityReportViewSet, basename="commodity-report")
router.register("alerts", observatory.AlertViewSet, basename="alert")
router.register("allocations", distribution.AllocationViewSet, basename="allocation")
router.register("shares", distribution.ShareViewSet, basename="share")
router.register("quotas", distribution.QuotaViewSet, basename="quota")
router.register("shop-categories", shop.ShopCategoryViewSet, basename="shop-category")
router.register("shop-products", shop.MyShopProductViewSet, basename="shop-product")
router.register("shop-bundles", shop.ShopBundleViewSet, basename="shop-bundle")
router.register("couriers", courier_api.CourierViewSet, basename="courier")
router.register("erp/stock-groups", erp_api.StockGroupViewSet, basename="erp-stock-group")
router.register("erp/movements", erp_api.MovementViewSet, basename="erp-movement")
router.register("erp/suppliers", erp_api.SupplierViewSet, basename="erp-supplier")
router.register("erp/purchases", erp_api.PurchaseViewSet, basename="erp-purchase")
router.register("erp/expenses", erp_api.ExpenseViewSet, basename="erp-expense")
router.register("erp/coupons", insights.CouponViewSet, basename="erp-coupon")
router.register("other-prices", shop.ShopPriceReviewViewSet, basename="other-price")
router.register("orders", orders.OrderViewSet, basename="order")
router.register("public/geo", orgs.PublicGeoViewSet, basename="public-geo")

api = [
    path("auth/otp/request/", accounts.otp_request),
    path("auth/otp/verify/", accounts.otp_verify),
    path("auth/login/", accounts.password_login),
    path("auth/register/", accounts.citizen_register),
    path("auth/me/", accounts.me),
    path("auth/change-password/", accounts.change_password),
    path("auth/token/refresh/", TokenRefreshView.as_view()),
    path("my-store/", orgs.my_store),
    path("store/catalog/", market.store_catalog),
    path("store/offers/", market.store_save_offers),
    path("store/offers/<int:product_id>/", market.store_remove_offer),
    path("public/slides/", cms.public_slides),
    path("public/news/", news.public_news),
    path("public/news/<int:pk>/", news.public_news_detail),
    path("public/suppliers/", suppliers.public_supplier_register),
    path("public/track/", visits.track),
    path("analytics/visits/", visits.visits_report),
    path("public/stats/", market.public_stats),
    path("public/products/", market.public_products),
    path("public/products/<int:pk>/", market.public_product_detail),
    path("public/stores/<int:pk>/", market.public_store_detail),
    path("public/stores/<int:pk>/reviews/", market.submit_review),
    path("public/stores/<int:pk>/shop/", shop.public_shop),
    path("public/shop-products/", shop.public_shop_products),
    path("public/special-offers/", shop.public_special_offers),
    path("store/shop-summary/", shop.my_shop_summary),
    path("public/stores/<int:pk>/order/", orders.place_order),
    path("public/orders/mine/", orders.my_orders),
    path("public/orders/<str:code>/pay/", orders.pay_my_order),
    path("public/payments/callback/", orders.payment_callback),
    path("public/featured-store/", shop.public_featured_store),
    path("public/stores/<int:pk>/bundles/", shop.public_bundles),
    path("courier/me/", courier_api.courier_me),
    path("courier/stats/", courier_api.courier_stats),
    path("courier/online/", courier_api.courier_online),
    path("public/orders/<str:code>/invoice/", orders.my_order_invoice),
    path("erp/delivery/", delivery_api.schedule_overview),
    path("erp/delivery/config/", delivery_api.schedule_config),
    path("erp/delivery/closures/", delivery_api.closure_add),
    path("erp/delivery/closures/<int:pk>/", delivery_api.closure_delete),
    path("public/stores/<int:pk>/delivery-slots/", delivery_api.public_slots),
    path("erp/staff/", staff_api.staff_list),
    path("erp/staff/<int:pk>/", staff_api.staff_detail),
    path("erp/staff/<int:pk>/password/", staff_api.staff_password),
    path("erp/workbench/", staff_api.workbench),
    path("erp/expiry/", staff_api.expiry_view),
    path("erp/expiry/manage/", expiry_api.expiry_manage),
    path("erp/expiry/lines/<int:pk>/", expiry_api.expiry_set_line),
    path("erp/expiry/lots/", expiry_api.expiry_lot_add),
    path("erp/expiry/lots/<int:pk>/", expiry_api.expiry_lot_delete),
    path("erp/finance-review/", staff_api.finance_review_list),
    path("erp/settings/", erp_api.settings_view),
    path("erp/dashboard/", erp_api.dashboard_view),
    path("erp/reports/sales/", erp_api.sales_report_view),
    path("erp/export/<str:name>/", erp_api.export_csv),
    path("erp/data/export/", data_api.export_all),
    path("erp/data/template/<str:kind>/", data_api.template),
    path("erp/data/import/<str:kind>/", data_api.import_file),
    path("erp/report-builder/", report_api.builder_meta),
    path("erp/report-builder/run/", report_api.builder_run),
    path("erp/report-center/", report_api.report_list),
    path("erp/report-center/<str:key>/", report_api.report_detail),
    path("erp/insights/export/<str:name>/", insights.export_insights),
    path("erp/customers/", insights.customers_list),
    path("erp/customers/winback/", insights.winback_list),
    path("erp/customers/<int:pk>/", insights.customer_detail),
    path("erp/customers/<int:pk>/note/", insights.customer_note),
    path("erp/insights/overview/", insights.insights_overview),
    path("erp/insights/products/", insights.insights_products),
    path("erp/insights/tax/", insights.insights_tax),
    path("erp/insights/aging/", insights.insights_aging),
    path("erp/insights/couriers/", insights.insights_couriers),
    path("erp/reorder/", insights.reorder_view),
    path("erp/stocktake/", insights.stocktake_view),
    path("public/stores/<int:pk>/coupon-check/", insights.coupon_check),
    path("erp/inventory/", erp_api.inventory_list),
    path("erp/inventory/<int:pk>/", erp_api.inventory_update),
    path("erp/inventory/<int:pk>/adjust/", erp_api.inventory_adjust),
    path("courier/orders/", courier_api.courier_orders),
    path("courier/orders/<int:pk>/pickup/", courier_api.courier_pickup),
    path("courier/orders/<int:pk>/deliver/", courier_api.courier_deliver),
    path("courier/orders/<int:pk>/fail/", courier_api.courier_fail),
    path("orders/assign/", courier_api.assign_orders),
    path("wallet/", orders.my_wallet),
    path("wallet/topup/", orders.wallet_topup),
    path("wallet/admin-credit/", orders.wallet_admin_credit),
    path("public/stores/<int:pk>/requests/", request_api.request_create),
    path("my/requests/", request_api.my_requests),
    path("my/requests/<int:pk>/cancel/", request_api.cancel_my_request),
    path("purchase-requests/", request_api.request_list),
    path("purchase-requests/<int:pk>/approve/", request_api.request_approve),
    path("purchase-requests/<int:pk>/reject/", request_api.request_reject),
    path("purchase-requests/<int:pk>/doc/<str:kind>/", request_api.request_doc),
    path("wallet-refunds/", wallet_refund_api.refund_list),
    path("wallet-refunds/lookup/", wallet_refund_api.refund_lookup),
    path("wallet-refunds/create/", wallet_refund_api.refund_create),
    path("wallet-refunds/<int:pk>/pay/", wallet_refund_api.refund_pay),
    path("wallet-refunds/<int:pk>/cancel/", wallet_refund_api.refund_cancel),
    path("my-addresses/", orders.my_addresses),
    path("my-addresses/<int:pk>/", orders.my_address_detail),
    path("public/orders/<str:code>/cancel/", orders.cancel_my_order),
    path("public/map/", market.public_map),
    path("public/observatory/", observatory.public_observatory),
    path("public/subsidized/", distribution.public_subsidized),
    path("public/quota/<str:code>/", distribution.public_track_quota),
    path("public/complaints/", complaints.submit),
    path("public/complaints/mine/", complaints.my_complaints),
    path("public/complaints/track/", complaints.track),
    path("prices/pending/", price_api.pending_prices),
    path("prices/<int:pk>/review/", price_api.review_price),
    path("prices/log/", price_api.price_log),
    path("settings/", settings_api.system_settings),
    path("sms-log/", settings_api.sms_log),
    path("prices/bulk-template/", price_api.bulk_template),
    path("prices/bulk-upload/", price_api.bulk_upload),
    path("analytics/overview/", analytics.overview),
    path("analytics/trends/", analytics.trends),
    path("analytics/price-changes/", analytics.price_changes),
    path("analytics/complaints/", analytics.complaints_report),
    path("analytics/unions/", analytics.unions_report),
    path("analytics/counties/", analytics.counties_report),
    path("analytics/basket/", analytics.basket_report),
    path("analytics/distribution/", analytics.distribution_report),
    path("analytics/export/<str:name>/", analytics.export),
    path("backup/status/", backup_api.status),
    path("backup/download/", backup_api.download),
    path("backup/inspect/", backup_api.inspect),
    path("backup/restore/", backup_api.restore),
    path("schema/", SpectacularAPIView.as_view(), name="schema"),
    path("docs/", SpectacularSwaggerView.as_view(url_name="schema")),
    path("", include(router.urls)),
]

urlpatterns = [
    path("django-admin/", admin.site.urls),
    path("sitemap.xml", seo.sitemap),
    path("api/", include(api)),
]

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
