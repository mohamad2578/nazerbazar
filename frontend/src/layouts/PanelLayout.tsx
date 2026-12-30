import { useQuery } from "@tanstack/react-query";
import {
  Activity, AlertTriangle, History, MessageSquareText, SlidersHorizontal, BadgePercent, BarChart3, Bell, Boxes, Building2, ClipboardCheck, ClipboardList, DatabaseBackup, FileSpreadsheet, GalleryHorizontal, Globe2, Home, KeyRound, Landmark, LogOut, Map, Menu, MessageSquareWarning,
  Banknote, Bike, Search, Calculator, CalendarClock, LineChart, ShieldCheck, UsersRound, LayoutDashboard, Newspaper, Package, PackageSearch, Settings2, ShoppingBag, ShoppingCart, Store, Tags, Ticket, Truck, Users, UserRound, X,
} from "lucide-react";
import { useState, type ComponentType } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { ChangePasswordSheet } from "../components/ChangePassword";
import { cx } from "../components/ui";
import { api } from "../lib/api";
import { useAuth, type Role } from "../lib/auth";
import { useAccess } from "../lib/settings";
import { isStaff, unitOf, type Unit } from "../lib/units";
import { num } from "../lib/format";
import { Logo } from "./PublicLayout";

type Item = {
  to: string; label: string; short?: string; icon: ComponentType<{ className?: string }>; roles: Role[]; end?: boolean; mobile?: boolean;
  /** کلید بخش در تنظیمات «بخش‌های در دسترس اتحادیه» */
  section?: string;
  /** کلید(های) گزارش در تنظیمات «گزارش‌های اداره صمت»؛ اگر هیچ‌کدام مجاز نباشد منو پنهان می‌شود */
  reports?: string[];
  /** فقط برای مالک فروشگاه ویژه (انبار و حسابداری) */
  featured?: boolean;
  /** واحدهایی از فروشگاه ویژه که این منو را می‌بینند (مدیر همیشه می‌بیند). بدون این فیلد: فقط مدیر. */
  units?: Unit[];
};

const ALL_UNITS: Unit[] = ["purchasing", "warehouse", "sales", "accounting"];

const G: Role[] = ["governorate", "samt"];
const GC: Role[] = ["governorate", "samt", "chamber"];
const M: Role[] = ["governorate", "samt", "chamber", "union"];
// بررسی و بارگذاری حداکثر قیمت
const REVIEW: Role[] = ["chamber", "samt", "governorate"];
const LOAD: Role[] = ["samt", "governorate"];

export const NAV: Item[] = [
  { to: "/panel", label: "داشبورد", icon: Home, roles: [...M, "store"], end: true, mobile: true },
  { to: "/panel/erp/workbench", label: "میزکار واحد من", short: "میزکار", icon: LayoutDashboard, roles: ["store"], featured: true, units: ALL_UNITS, mobile: true },
  { to: "/panel/prices", label: "قیمت‌های من", short: "قیمت‌ها", icon: Tags, roles: ["store"], mobile: true },
  { to: "/panel/stores", label: "فروشگاه‌ها", icon: Store, roles: M, mobile: true, section: "stores" },
  { to: "/panel/products", label: "حداکثر قیمت کالاهای اساسی", short: "کالای اساسی", icon: Package, roles: M, mobile: true, section: "products" },
  { to: "/panel/other-prices", label: "حداکثر قیمت سایر کالاها", short: "سایر کالاها", icon: PackageSearch, roles: M, mobile: true, section: "other_prices" },
  { to: "/panel/price-approvals", label: "تایید نرخ‌ها", icon: ClipboardCheck, roles: REVIEW, mobile: true },
  { to: "/panel/price-upload", label: "بارگذاری نرخ‌ها", icon: FileSpreadsheet, roles: LOAD },
  { to: "/panel/price-log", label: "سابقه حداکثر قیمت‌ها", icon: History, roles: ["samt"] },
  { to: "/panel/orders", label: "سفارش‌ها", icon: ShoppingCart, roles: [...M, "store"], mobile: true, section: "orders", units: ["sales", "warehouse", "accounting"] },
  { to: "/panel/erp", label: "داشبورد مالی و انبار", short: "مالی", icon: Calculator, units: ["accounting"], roles: ["store"], featured: true, end: true, mobile: true },
  { to: "/panel/erp/inventory", label: "موجودی انبار", short: "انبار", icon: Boxes, units: ["purchasing", "warehouse", "sales", "accounting"], roles: ["store"], featured: true },
  { to: "/panel/erp/products", label: "تعریف کالا", short: "کالاها", icon: Package, roles: ["store"], featured: true, units: ["purchasing"], mobile: true },
  { to: "/panel/erp/purchases", label: "خرید و تامین‌کنندگان", icon: Truck, units: ["purchasing", "accounting"], roles: ["store"], featured: true },
  { to: "/panel/erp/stocktake", label: "پیشنهاد خرید و انبارگردانی", icon: ClipboardCheck, units: ["purchasing", "warehouse"], roles: ["store"], featured: true },
  { to: "/panel/erp/customers", label: "مشتریان", short: "مشتریان", icon: UserRound, units: ["sales"], roles: ["store"], featured: true },
  { to: "/panel/erp/coupons", label: "کد تخفیف", icon: Ticket, units: ["sales"], roles: ["store"], featured: true },
  { to: "/panel/erp/insights", label: "تحلیل و گزارش‌های مدیریتی", icon: LineChart, units: ["accounting"], roles: ["store"], featured: true },
  { to: "/panel/erp/expenses", label: "هزینه‌ها", icon: ClipboardList, units: ["accounting"], roles: ["store"], featured: true },
  { to: "/panel/erp/reports", label: "گزارش سود و فروش", icon: BarChart3, units: ["accounting"], roles: ["store"], featured: true },
  { to: "/panel/erp/invoices", label: "فاکتورهای فروش", icon: FileSpreadsheet, units: ["sales", "accounting"], roles: ["store"], featured: true },
  { to: "/panel/erp/finance-review", label: "بررسی مالی فاکتورها", icon: ShieldCheck, roles: ["store"], featured: true, units: ["accounting"] },
  { to: "/panel/erp/expiry", label: "تاریخ انقضا", icon: CalendarClock, roles: ["store"], featured: true, units: ["purchasing", "warehouse", "accounting"] },
  { to: "/panel/erp/data", label: "ورود و خروج اطلاعات", short: "اطلاعات", icon: DatabaseBackup, roles: ["store"], featured: true, units: [] },
  { to: "/panel/erp/report-center", label: "گزارش‌ها و خروجی", short: "گزارش‌ها", icon: BarChart3, roles: ["store"], featured: true, units: ["sales", "purchasing", "warehouse", "accounting"] },
  { to: "/panel/erp/report-builder", label: "گزارش‌ساز", short: "گزارش‌ساز", icon: SlidersHorizontal, roles: ["store"], featured: true, units: ["sales", "purchasing", "warehouse"] },
  { to: "/panel/erp/track", label: "پیگیری سفارش", short: "پیگیری", icon: Search, roles: ["store"], featured: true, units: ["sales", "accounting"], mobile: true },
  { to: "/panel/erp/delivery", label: "زمان‌بندی ارسال", short: "ارسال", icon: CalendarClock, roles: ["store"], featured: true, units: ["sales", "warehouse"] },
  { to: "/panel/erp/staff", label: "واحدها و کارکنان", icon: UsersRound, roles: ["store"], featured: true, units: ALL_UNITS },
  { to: "/panel/erp/settings", label: "تنظیمات مالی و درگاه", icon: SlidersHorizontal, roles: ["store"], featured: true },
  { to: "/panel/purchase-requests", label: "درخواست‌های خرید", short: "درخواست‌ها", icon: ClipboardList, units: ["sales"], roles: ["store"], featured: true },
  { to: "/panel/wallet-refunds", label: "بازگشت وجه کیف پول", short: "بازگشت وجه", icon: Banknote, units: ["sales", "accounting"], roles: ["store"] },
  { to: "/panel/couriers", label: "مدیریت پیک", short: "پیک‌ها", icon: Bike, units: ["warehouse", "accounting"], roles: ["store"], mobile: true },
  { to: "/panel/my-shop", label: "فروشگاه اینترنتی من", icon: ShoppingBag, units: ["sales"], roles: ["store"], mobile: true },
  { to: "/panel/specials", label: "تخفیفات ویژه", short: "تخفیفات", icon: BadgePercent, units: ["sales"], roles: ["store"], mobile: true },
  { to: "/panel/complaints", label: "شکایات", icon: MessageSquareWarning, roles: [...M, "store"], mobile: true, section: "complaints" },
  { to: "/panel/quotas", label: "سهمیه‌ها", icon: Truck, roles: ["union", "store"], section: "quotas" },
  { to: "/panel/allocations", label: "تخصیص و توزیع", icon: Boxes, roles: M, section: "quotas" },
  { to: "/panel/alerts", label: "هشدارها", icon: AlertTriangle, roles: M, section: "alerts" },
  { to: "/panel/reports", label: "گزارش‌های تحلیلی", icon: BarChart3, roles: M, section: "reports", reports: ["prices", "complaints", "unions", "counties", "basket", "distribution"] },
  { to: "/panel/observatory", label: "رصدخانه کالای اساسی", icon: Globe2, roles: M, section: "observatory" },
  { to: "/panel/org/provinces", label: "استان‌ها", icon: Map, roles: [] },
  { to: "/panel/org/counties", label: "شهرستان‌ها", icon: Map, roles: G },
  { to: "/panel/org/chambers", label: "اتاق‌های اصناف", icon: Landmark, roles: G },
  { to: "/panel/org/unions", label: "اتحادیه‌ها", icon: Building2, roles: GC },
  { to: "/panel/visits", label: "آمار بازدید", icon: Activity, roles: ["samt", "governorate"], reports: ["visits"] },
  { to: "/panel/news", label: "اخبار", icon: Newspaper, roles: ["samt"] },
  { to: "/panel/supplier-list", label: "تامین‌کنندگان", icon: Truck, roles: ["samt", "governorate"] },
  { to: "/panel/org/users", label: "کاربران سازمانی", icon: Users, roles: GC },
  { to: "/panel/org/commodities", label: "کالاهای اساسی و سبد", icon: ClipboardList, roles: [] },
  { to: "/panel/org/categories", label: "دسته‌بندی‌ها", icon: Settings2, roles: [] },
  { to: "/panel/slides", label: "اسلایدهای صفحه اصلی", icon: GalleryHorizontal, roles: [] },
  { to: "/panel/backup", label: "پشتیبان‌گیری و بازیابی", icon: DatabaseBackup, roles: [] },
  { to: "/panel/settings", label: "تنظیمات سامانه", icon: SlidersHorizontal, roles: [] },
  { to: "/panel/sms-log", label: "پیامک‌ها", icon: MessageSquareText, roles: [] },
  { to: "/panel/profile", label: "مشخصات فروشگاه", icon: Settings2, roles: ["store"] },
];

export default function PanelLayout() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [pwdOpen, setPwdOpen] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  const role = user!.role;
  const access = useAccess();
  const items = NAV.filter((i) =>
    (role === "admin" || i.roles.includes(role)) &&
    (!i.section || access.unionSection(i.section)) &&
    (!i.reports || i.reports.some(access.samtReport)) &&
    (!i.featured || !!user!.store?.is_featured) &&
    (!isStaff(user) || (!!i.units && i.units.includes(unitOf(user)!))),
  );
  const notif = useQuery({ queryKey: ["notifications-count"], queryFn: () => api.get<{ unread: number }>("/notifications/", { is_read: false, page_size: 1 }), refetchInterval: 60_000 });
  const pendingStores = useQuery({
    queryKey: ["pending-stores"],
    queryFn: () => api.get<{ count: number }>("/stores/", { status: "pending", page_size: 1 }),
    enabled: role === "admin" || (role === "union" && access.unionSection("stores")),
    refetchInterval: 120_000,
  });
  const badges: Record<string, number | undefined> = { "/panel/stores": pendingStores.data?.count };

  const linkCls = (isActive: boolean) =>
    cx(
      "relative flex h-10 items-center gap-3 rounded-lg px-3 text-[13.5px] transition-colors",
      isActive ? "bg-side-2 font-bold text-white before:absolute before:inset-y-2 before:-right-3 before:w-[3px] before:rounded-l before:bg-accent" : "text-white/70 hover:bg-white/8 hover:text-white",
    );
  const footBtn = "flex h-9 w-full items-center gap-3 rounded-lg px-3 text-[13px] text-white/60 transition-colors hover:bg-white/8 hover:text-white";
  const Sidebar = (
    <nav className="flex h-full flex-col" aria-label="منوی پنل">
      <div className="flex h-16 items-center justify-between px-4">
        <Logo small light />
        <button className="grid size-9 place-items-center rounded-lg text-white/70 hover:bg-white/10 lg:hidden" onClick={() => setOpen(false)} aria-label="بستن منو"><X className="size-5" /></button>
      </div>
      <div className="mx-3 mb-3 rounded-lg border border-white/10 bg-white/5 px-3 py-2.5">
        <div className="truncate text-sm font-bold text-white">{user!.first_name ? `${user!.first_name} ${user!.last_name}` : user!.mobile}</div>
        <div className="truncate text-xs text-white/60">{user!.role_display}{user!.scope_name && ` · ${user!.scope_name}`}{user!.store && ` · ${user!.store.name}`}</div>
      </div>
      <div className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-4 [scrollbar-color:rgb(255_255_255/.2)_transparent] [scrollbar-width:thin]">
        {items.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end} onClick={() => setOpen(false)} className={({ isActive }) => linkCls(isActive)}>
            <i.icon className="size-[18px] shrink-0" />
            <span className="flex-1 leading-5">{i.label}</span>
            {!!badges[i.to] && <span className="rounded-md bg-accent px-1.5 text-[11px] font-bold text-accent-ink">{num(badges[i.to])}</span>}
          </NavLink>
        ))}
        {role === "admin" && (
          <a href="/django-admin/" className={linkCls(false)}>
            <Settings2 className="size-[18px]" /> پنل فنی (Django)
          </a>
        )}
      </div>
      <div className="space-y-0.5 border-t border-white/10 p-3">
        <Link to="/" className={footBtn}><Globe2 className="size-[18px]" /> سایت عمومی</Link>
        <button onClick={() => setPwdOpen(true)} className={footBtn}>
          <KeyRound className="size-[18px]" /> رمز عبور من
        </button>
        <button onClick={() => { logout(); nav("/"); }} className={cx(footBtn, "hover:!bg-danger/20 hover:!text-[#ffb4a8]")}>
          <LogOut className="size-[18px]" /> خروج
        </button>
      </div>
    </nav>
  );

  const mobileItems = items.filter((i) => i.mobile).slice(0, 4);
  return (
    <div className="min-h-dvh lg:pr-64">
      <aside className="fixed inset-y-0 right-0 z-[800] hidden w-64 bg-side lg:block">{Sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-[900] lg:hidden">
          <div className="absolute inset-0 bg-ink/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 right-0 w-72 bg-side shadow-xl">{Sidebar}</aside>
        </div>
      )}
      <header className="sticky top-0 z-[700] flex h-14 items-center gap-2 border-b border-line bg-surface/92 px-4 backdrop-blur-md">
        <button className="grid size-10 place-items-center rounded-lg hover:bg-surface-2 lg:hidden" onClick={() => setOpen(true)} aria-label="منو"><Menu className="size-6" /></button>
        <div className="font-bold lg:hidden">پنل {user!.role_display}</div>
        <div className="hidden text-sm text-muted lg:block">پنل {user!.role_display}{user!.store && <> <span className="text-line-strong">/</span> <span className="font-medium text-ink">{user!.store.name}</span></>}</div>
        <Link to="/panel/notifications" className="relative mr-auto grid size-10 place-items-center rounded-lg transition-colors hover:bg-surface-2" aria-label="اعلان‌ها">
          <Bell className="size-5" />
          {!!notif.data?.unread && <span className="absolute right-1.5 top-1.5 grid min-w-4 place-items-center rounded-md bg-danger px-1 text-[10px] font-bold text-white">{num(notif.data.unread)}</span>}
        </Link>
      </header>
      {pwdOpen && <ChangePasswordSheet onClose={() => setPwdOpen(false)} />}
      <main key={loc.pathname} className="page-in mx-auto max-w-6xl px-4 py-6 pb-24 lg:px-6 lg:pb-10">
        <Outlet />
      </main>
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-[600] border-t border-line bg-surface/95 backdrop-blur-md lg:hidden">
        <div className="grid" style={{ gridTemplateColumns: `repeat(${mobileItems.length + 1}, 1fr)` }}>
          {mobileItems.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => cx("relative flex flex-col items-center gap-0.5 py-1.5 text-[11px] font-medium", isActive ? "text-brand before:absolute before:inset-x-5 before:-top-px before:h-[3px] before:rounded-b before:bg-brand" : "text-muted")}>
              <i.icon className="size-5" />
              <span className="max-w-full truncate px-1">{i.short ?? i.label.split(" ")[0]}</span>
              {!!badges[i.to] && <span className="absolute right-1/4 top-1 size-2 rounded-full bg-accent" />}
            </NavLink>
          ))}
          <button onClick={() => setOpen(true)} className="flex flex-col items-center gap-0.5 py-1 text-[11px] text-muted">
            <Menu className="size-5" /> بیشتر
          </button>
        </div>
      </nav>
    </div>
  );
}
