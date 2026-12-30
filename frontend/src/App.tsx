import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Loading } from "./components/ui";
const PanelLayout = lazy(() => import("./layouts/PanelLayout"));
import PublicLayout from "./layouts/PublicLayout";
import { isPanelUser, useAuth, type Role } from "./lib/auth";
import Home from "./pages/public/Home";
import Login from "./pages/public/Login";
import NotFound from "./pages/public/NotFound";
import { PageSeo } from "./lib/seo";
import ProductDetail from "./pages/public/ProductDetail";

const StoreDetail = lazy(() => import("./pages/public/StoreDetail"));
const Report = lazy(() => import("./pages/public/Report"));
const Track = lazy(() => import("./pages/public/Track"));
const Subsidized = lazy(() => import("./pages/public/Subsidized"));
const Observatory = lazy(() => import("./pages/public/Observatory"));
const RegisterStore = lazy(() => import("./pages/public/RegisterStore"));
const Account = lazy(() => import("./pages/public/Account"));
const MapPage = lazy(() => import("./pages/public/MapPage"));
const MyOrders = lazy(() => import("./pages/public/MyOrders"));
const Rates = lazy(() => import("./pages/public/Rates"));
const Suppliers = lazy(() => import("./pages/public/Suppliers"));
const News = lazy(() => import("./pages/public/News"));
const NewsDetail = lazy(() => import("./pages/public/News").then((m) => ({ default: m.NewsDetail })));
const NewsAdmin = lazy(() => import("./pages/panel/News"));
const SupplierList = lazy(() => import("./pages/panel/SupplierList"));
const Visits = lazy(() => import("./pages/panel/Visits"));
const Specials = lazy(() => import("./pages/panel/Specials"));
const SystemSettingsPage = lazy(() => import("./pages/panel/SystemSettings"));
const PriceLog = lazy(() => import("./pages/panel/PriceLog"));
const SmsLog = lazy(() => import("./pages/panel/SmsLog"));
const Discounts = lazy(() => import("./pages/public/Discounts"));

const Dashboard = lazy(() => import("./pages/panel/Dashboard"));
const Stores = lazy(() => import("./pages/panel/Stores"));
const Products = lazy(() => import("./pages/panel/Products"));
const FeaturedShop = lazy(() => import("./pages/public/FeaturedShop"));
const ProductPage = lazy(() => import("./pages/public/ProductPage"));
const Couriers = lazy(() => import("./pages/panel/Couriers"));
const WalletRefunds = lazy(() => import("./pages/panel/WalletRefunds"));
const PurchaseRequests = lazy(() => import("./pages/panel/PurchaseRequests"));
const ErpDashboard = lazy(() => import("./pages/panel/erp/ErpDashboard"));
const ErpInventory = lazy(() => import("./pages/panel/erp/Inventory"));
const ErpPurchases = lazy(() => import("./pages/panel/erp/Purchases"));
const ErpExpenses = lazy(() => import("./pages/panel/erp/Expenses"));
const ErpReports = lazy(() => import("./pages/panel/erp/Reports"));
const ErpInvoices = lazy(() => import("./pages/panel/erp/Invoices"));
const ErpSettings = lazy(() => import("./pages/panel/erp/ErpSettings"));
const ErpCustomers = lazy(() => import("./pages/panel/erp/Customers"));
const ErpCoupons = lazy(() => import("./pages/panel/erp/Coupons"));
const ErpInsights = lazy(() => import("./pages/panel/erp/Insights"));
const ErpStocktake = lazy(() => import("./pages/panel/erp/Stocktake"));
const ErpWorkbench = lazy(() => import("./pages/panel/erp/Workbench"));
const ErpProducts = lazy(() => import("./pages/panel/erp/Products"));
const ErpDelivery = lazy(() => import("./pages/panel/erp/DeliverySchedule"));
const ErpTrack = lazy(() => import("./pages/panel/erp/OrderTrack"));
const ErpReportCenter = lazy(() => import("./pages/panel/erp/ReportCenter"));
const ErpReportBuilder = lazy(() => import("./pages/panel/erp/ReportBuilder"));
const ErpData = lazy(() => import("./pages/panel/erp/DataExchange"));
const ErpStaff = lazy(() => import("./pages/panel/erp/Staff"));
const ErpFinanceReview = lazy(() => import("./pages/panel/erp/FinanceReview"));
const ErpExpiry = lazy(() => import("./pages/panel/erp/Expiry"));
const CourierApp = lazy(() => import("./pages/courier/CourierApp"));
const Prices = lazy(() => import("./pages/panel/Prices"));
const PriceApprovals = lazy(() => import("./pages/panel/PriceApprovals"));
const PriceUpload = lazy(() => import("./pages/panel/PriceUpload"));
const OtherPrices = lazy(() => import("./pages/panel/OtherPrices"));
const Complaints = lazy(() => import("./pages/panel/Complaints"));
const ComplaintDetail = lazy(() => import("./pages/panel/ComplaintDetail"));
const Quotas = lazy(() => import("./pages/panel/Quotas"));
const Allocations = lazy(() => import("./pages/panel/Allocations"));
const Alerts = lazy(() => import("./pages/panel/Alerts"));
const Reports = lazy(() => import("./pages/panel/Reports"));
const CommodityReports = lazy(() => import("./pages/panel/CommodityReports"));
const Org = lazy(() => import("./pages/panel/Org"));
const Slides = lazy(() => import("./pages/panel/Slides"));
const Backup = lazy(() => import("./pages/panel/Backup"));
const StoreProfile = lazy(() => import("./pages/panel/StoreProfile"));
const MyShop = lazy(() => import("./pages/panel/MyShop"));
const Orders = lazy(() => import("./pages/panel/Orders"));
const Notifications = lazy(() => import("./pages/panel/Notifications"));

function RequireAuth({ children, roles }: { children: ReactNode; roles?: Role[] }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Loading />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (roles && !roles.includes(user.role) && user.role !== "admin") return <Navigate to="/panel" replace />;
  return <>{children}</>;
}

function RequirePanel({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (user && !isPanelUser(user)) return <Navigate to="/account" replace />;
  return <>{children}</>;
}

const MANAGERS: Role[] = ["governorate", "samt", "chamber", "union"];
const REVIEWERS: Role[] = ["chamber", "samt", "governorate"];
const PRICE_LOADERS: Role[] = ["samt", "governorate"];
const OTHER_PRICES: Role[] = ["samt", "governorate", "chamber", "union"];

export default function App() {
  return (
    <Suspense fallback={<Loading />}>
      <PageSeo />
      <Routes>
        <Route element={<PublicLayout />}>
          <Route index element={<Home />} />
          <Route path="p/:id" element={<ProductDetail />} />
          <Route path="s/:id" element={<StoreDetail />} />
          <Route path="s/:id/shop" element={<FeaturedShop />} />
          <Route path="s/:id/shop/p/:pid" element={<ProductPage />} />
          <Route path="map" element={<MapPage />} />
          <Route path="track" element={<Track />} />
          <Route path="subsidized" element={<Subsidized />} />
          <Route path="observatory" element={<Observatory />} />
          <Route path="login" element={<Login />} />
          <Route path="report" element={<RequireAuth><Report /></RequireAuth>} />
          <Route path="register-store" element={<RequireAuth><RegisterStore /></RequireAuth>} />
          <Route path="account" element={<RequireAuth><Account /></RequireAuth>} />
          <Route path="orders" element={<RequireAuth><MyOrders /></RequireAuth>} />
          <Route path="rates" element={<Rates />} />
          <Route path="discounts" element={<Discounts />} />
          <Route path="suppliers" element={<Suppliers />} />
          <Route path="news" element={<News />} />
          <Route path="news/:id" element={<NewsDetail />} />
          <Route path="*" element={<NotFound />} />
        </Route>
        <Route path="courier" element={<RequireAuth><CourierApp /></RequireAuth>} />
        <Route path="panel" element={<RequireAuth><RequirePanel><PanelLayout /></RequirePanel></RequireAuth>}>
          <Route index element={<Dashboard />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="stores" element={<RequireAuth roles={MANAGERS}><Stores /></RequireAuth>} />
          <Route path="products" element={<RequireAuth roles={MANAGERS}><Products /></RequireAuth>} />
          <Route path="prices" element={<RequireAuth roles={["store", "samt", "union"]}><Prices /></RequireAuth>} />
          <Route path="price-approvals" element={<RequireAuth roles={REVIEWERS}><PriceApprovals /></RequireAuth>} />
          <Route path="price-upload" element={<RequireAuth roles={PRICE_LOADERS}><PriceUpload /></RequireAuth>} />
          <Route path="other-prices" element={<RequireAuth roles={OTHER_PRICES}><OtherPrices /></RequireAuth>} />
          <Route path="profile" element={<RequireAuth roles={["store"]}><StoreProfile /></RequireAuth>} />
          <Route path="my-shop" element={<RequireAuth roles={["store"]}><MyShop /></RequireAuth>} />
          <Route path="purchase-requests" element={<RequireAuth roles={["store"]}><PurchaseRequests /></RequireAuth>} />
          <Route path="wallet-refunds" element={<RequireAuth roles={["store"]}><WalletRefunds /></RequireAuth>} />
          <Route path="couriers" element={<RequireAuth roles={["store"]}><Couriers /></RequireAuth>} />
          <Route path="erp" element={<RequireAuth roles={["store"]}><ErpDashboard /></RequireAuth>} />
          <Route path="erp/inventory" element={<RequireAuth roles={["store"]}><ErpInventory /></RequireAuth>} />
          <Route path="erp/purchases" element={<RequireAuth roles={["store"]}><ErpPurchases /></RequireAuth>} />
          <Route path="erp/expenses" element={<RequireAuth roles={["store"]}><ErpExpenses /></RequireAuth>} />
          <Route path="erp/reports" element={<RequireAuth roles={["store"]}><ErpReports /></RequireAuth>} />
          <Route path="erp/invoices" element={<RequireAuth roles={["store"]}><ErpInvoices /></RequireAuth>} />
          <Route path="erp/settings" element={<RequireAuth roles={["store"]}><ErpSettings /></RequireAuth>} />
          <Route path="erp/customers" element={<RequireAuth roles={["store"]}><ErpCustomers /></RequireAuth>} />
          <Route path="erp/coupons" element={<RequireAuth roles={["store"]}><ErpCoupons /></RequireAuth>} />
          <Route path="erp/insights" element={<RequireAuth roles={["store"]}><ErpInsights /></RequireAuth>} />
          <Route path="erp/stocktake" element={<RequireAuth roles={["store"]}><ErpStocktake /></RequireAuth>} />
          <Route path="erp/workbench" element={<RequireAuth roles={["store"]}><ErpWorkbench /></RequireAuth>} />
          <Route path="erp/products" element={<RequireAuth roles={["store"]}><ErpProducts /></RequireAuth>} />
          <Route path="erp/data" element={<RequireAuth roles={["store"]}><ErpData /></RequireAuth>} />
          <Route path="erp/report-center" element={<RequireAuth roles={["store"]}><ErpReportCenter /></RequireAuth>} />
          <Route path="erp/report-builder" element={<RequireAuth roles={["store"]}><ErpReportBuilder /></RequireAuth>} />
          <Route path="erp/track" element={<RequireAuth roles={["store"]}><ErpTrack /></RequireAuth>} />
          <Route path="erp/delivery" element={<RequireAuth roles={["store"]}><ErpDelivery /></RequireAuth>} />
          <Route path="erp/staff" element={<RequireAuth roles={["store"]}><ErpStaff /></RequireAuth>} />
          <Route path="erp/finance-review" element={<RequireAuth roles={["store"]}><ErpFinanceReview /></RequireAuth>} />
          <Route path="erp/expiry" element={<RequireAuth roles={["store"]}><ErpExpiry /></RequireAuth>} />
          <Route path="specials" element={<RequireAuth roles={["store"]}><Specials /></RequireAuth>} />
          <Route path="orders" element={<RequireAuth roles={["store", "union", "chamber", "governorate"]}><Orders /></RequireAuth>} />
          <Route path="complaints" element={<Complaints />} />
          <Route path="complaints/:id" element={<ComplaintDetail />} />
          <Route path="quotas" element={<RequireAuth roles={["union", "store", "chamber", "governorate"]}><Quotas /></RequireAuth>} />
          <Route path="allocations" element={<RequireAuth roles={MANAGERS}><Allocations /></RequireAuth>} />
          <Route path="alerts" element={<RequireAuth roles={MANAGERS}><Alerts /></RequireAuth>} />
          <Route path="reports" element={<RequireAuth roles={MANAGERS}><Reports /></RequireAuth>} />
          <Route path="observatory" element={<RequireAuth roles={["governorate", "chamber", "union"]}><CommodityReports /></RequireAuth>} />
          <Route path="org/:entity" element={<RequireAuth roles={["governorate", "samt", "chamber"]}><Org /></RequireAuth>} />
          <Route path="news" element={<RequireAuth roles={["samt"]}><NewsAdmin /></RequireAuth>} />
          <Route path="visits" element={<RequireAuth roles={["samt", "governorate"]}><Visits /></RequireAuth>} />
          <Route path="supplier-list" element={<RequireAuth roles={["samt", "governorate"]}><SupplierList /></RequireAuth>} />
          <Route path="slides" element={<RequireAuth roles={[]}><Slides /></RequireAuth>} />
          <Route path="backup" element={<RequireAuth roles={[]}><Backup /></RequireAuth>} />
          <Route path="settings" element={<RequireAuth roles={[]}><SystemSettingsPage /></RequireAuth>} />
          <Route path="sms-log" element={<RequireAuth roles={[]}><SmsLog /></RequireAuth>} />
          <Route path="price-log" element={<RequireAuth roles={["samt"]}><PriceLog /></RequireAuth>} />
        </Route>
      </Routes>
    </Suspense>
  );
}
