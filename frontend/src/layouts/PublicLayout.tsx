import { Home, Newspaper, LayoutDashboard, Map, Search, ShieldAlert, User } from "lucide-react";
import { useEffect, useState } from "react";
import { NavLink, Link, Outlet, useLocation } from "react-router-dom";
import CountyPicker, { useFixDefaultCounty } from "../components/CountyPicker";
import InstallPrompt from "../components/InstallPrompt";
import { cx } from "../components/ui";
import { isPanelUser, useAuth } from "../lib/auth";
import { trackPage } from "../lib/track";

export function Logo({ small, light }: { small?: boolean; light?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2.5" aria-label="ناظر ۷۲۴ — صفحه اصلی">
      <img src="/icon.svg" alt="" width={36} height={36} className={small ? "size-8" : "size-9"} />
      <div className="leading-tight">
        <div className={cx("text-[17px] font-extrabold tracking-tight", light ? "text-white" : "text-ink")}>ناظر ۷۲۴</div>
        {!small && <div className="hidden text-[11px] text-muted sm:block">شفافیت قیمت کالاهای اساسی</div>}
      </div>
    </Link>
  );
}

// ترتیب نوار پایین: نقشه، خانه (وسط)، پیگیری، حساب
// ترتیب از راست به چپ: اخبار، نقشه، خانه، پیگیری، حساب
const NAV = [
  { to: "/news", label: "اخبار", icon: Newspaper },
  { to: "/map", label: "نقشه", icon: Map },
  { to: "/", label: "خانه", icon: Home, end: true },
  { to: "/track", label: "پیگیری", icon: Search },
];

export default function PublicLayout() {
  useFixDefaultCounty();
  const { user } = useAuth();
  const { pathname } = useLocation();
  // ثبت بازدید هر صفحه عمومی برای گزارش «آمار بازدید»
  useEffect(() => {
    trackPage(pathname);
  }, [pathname]);
  const panel = isPanelUser(user);
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-[500] border-b border-line bg-surface/92 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4">
          <Logo />
          <nav className="mr-8 hidden items-stretch gap-1 self-stretch lg:flex" aria-label="ناوبری اصلی">
            {[...NAV, { to: "/subsidized", label: "کالای تنظیم بازار" }, { to: "/register-store", label: "ثبت‌نام فروشگاه" }].map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={"end" in n ? n.end : undefined}
                className={({ isActive }) =>
                  cx(
                    "relative flex items-center px-3 text-sm font-medium transition-colors after:absolute after:inset-x-3 after:bottom-0 after:h-[3px] after:rounded-t after:bg-brand after:transition-transform",
                    isActive ? "text-brand after:scale-x-100" : "text-muted after:scale-x-0 hover:text-ink",
                  )
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="mr-auto flex items-center gap-2">
            <CountyPicker compact />
            <Link
              to={panel ? "/panel" : user ? "/account" : "/login"}
              className="hidden h-10 items-center gap-2 rounded-lg bg-brand px-4 text-sm font-medium text-brand-ink transition-colors hover:bg-brand-strong lg:inline-flex"
            >
              {panel ? <LayoutDashboard className="size-4" /> : <User className="size-4" />}
              {panel ? "پنل من" : user ? "حساب من" : "ورود / ثبت‌نام"}
            </Link>
          </div>
        </div>
      </header>
      <main className="page-in mx-auto w-full max-w-6xl flex-1 px-4 py-6 lg:py-8" key={pathname}>
        <Outlet />
      </main>
      <footer className="mt-10 border-t border-line bg-surface pb-24 lg:pb-0">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 lg:grid-cols-[1.4fr_1fr_1fr_auto]">
          <div className="max-w-sm">
            <Logo />
            <p className="mt-3 text-sm leading-7 text-muted">
              سامانه رصد و مقایسه قیمت کالاهای اساسی. نرخ مصوب اتحادیه‌ها، قیمت فروشگاه‌ها و ثبت تخلف در یک‌جا.
            </p>
          </div>
          <FooterCol title="قیمت‌ها" links={[["/rates", "نرخ‌نامه اتحادیه‌ها"], ["/subsidized", "کالای تنظیم بازار"], ["/discounts", "تخفیفات فروشگاه‌ها"], ["/observatory", "رصدخانه قیمت"]]} />
          <FooterCol title="خدمات" links={[["/track", "پیگیری سفارش"], ["/report", "گزارش تخلف"], ["/register-store", "ثبت‌نام فروشگاه"], ["/suppliers", "ثبت‌نام تامین‌کنندگان"]]} />
          {/* نماد اعتماد الکترونیکی (enamad)؛ کد را از پنل enamad.ir گرفته‌ایم، بدون تغییر نگه دارید */}
          <a
            referrerPolicy="origin"
            target="_blank"
            rel="noopener"
            href="https://trustseal.enamad.ir/?id=8680997&Code=mjebTGM3TAH1TIISCPpEYkZZk6YF8wRG"
            className="justify-self-start lg:justify-self-end"
          >
            <img
              referrerPolicy="origin"
              src="https://trustseal.enamad.ir/logo.aspx?id=8680997&Code=mjebTGM3TAH1TIISCPpEYkZZk6YF8wRG"
              alt="نماد اعتماد الکترونیکی"
              style={{ cursor: "pointer" }}
              className="h-auto max-h-24 w-auto"
            />
          </a>
        </div>
        <div className="border-t border-line">
          <div className="mx-auto max-w-6xl px-4 py-4 text-xs text-muted">کلیه حقوق برای سامانه ناظر ۷۲۴ محفوظ است</div>
        </div>
      </footer>
      <InstallPrompt />
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-[600] border-t border-line bg-surface/95 backdrop-blur-md lg:hidden">
        <div className="mx-auto grid max-w-md grid-cols-5">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cx("relative flex flex-col items-center gap-0.5 py-1.5 text-[11px] font-medium", isActive ? "text-brand before:absolute before:inset-x-5 before:-top-px before:h-[3px] before:rounded-b before:bg-brand" : "text-muted")}>
              <n.icon className="size-5" />
              {n.label}
            </NavLink>
          ))}
          <NavLink
            to={panel ? "/panel" : user ? "/account" : "/login"}
            className={({ isActive }) => cx("relative flex flex-col items-center gap-0.5 py-1.5 text-[11px] font-medium", isActive ? "text-brand before:absolute before:inset-x-5 before:-top-px before:h-[3px] before:rounded-b before:bg-brand" : "text-muted")}
          >
            {panel ? <LayoutDashboard className="size-5" /> : <User className="size-5" />}
            {panel ? "پنل" : "حساب"}
          </NavLink>
        </div>
      </nav>
    </div>
  );
}

export function ReportFab() {
  // با اسکرول به پایین پنهان و با اسکرول به بالا دوباره نمایان می‌شود تا روی محتوا نیفتد
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    const on = () => {
      const y = window.scrollY;
      if (Math.abs(y - last) < 8) return;
      setHidden(y > last && y > 160);
      last = y;
    };
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return (
    <Link
      to="/report"
      tabIndex={hidden ? -1 : 0}
      className={cx(
        "fixed bottom-24 left-4 z-[550] inline-flex h-10 items-center gap-1.5 rounded-full border border-danger/25 bg-white/55 px-3.5 text-[13px] font-bold text-danger shadow-[0_4px_16px_rgba(0,0,0,0.10)] backdrop-blur-md backdrop-saturate-150 transition-[transform,opacity,background-color] duration-200 hover:bg-white/80 active:scale-[0.97] lg:bottom-8",
        hidden && "pointer-events-none translate-y-6 opacity-0",
      )}
    >
      <ShieldAlert className="size-[18px]" /> گزارش تخلف
    </Link>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <h2 className="mb-3 text-sm font-bold">{title}</h2>
      <ul className="space-y-2 text-sm text-muted">
        {links.map(([to, label]) => (
          <li key={to}>
            <Link to={to} className="transition-colors hover:text-brand">{label}</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
