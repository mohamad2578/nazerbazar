import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { BadgePercent, ChevronLeft, ChevronRight, ClipboardList, Flame, PackageCheck, Search, Store as StoreIcon, Truck, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import HeroSlider from "../../components/HeroSlider";
import ProductCard, { type PublicProduct } from "../../components/ProductCard";
import { Button, cx, Empty, ErrorBox } from "../../components/ui";
import { num, toman } from "../../lib/format";
import { ReportFab } from "../../layouts/PublicLayout";
import { api, type Page } from "../../lib/api";
import { useCounty } from "../../lib/prefs";

export default function Home() {
  const [county] = useCounty();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const category = params.get("category") ?? "";
  const ordering = params.get("ordering") ?? "";

  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams(params);
      if (q) p.set("q", q);
      else p.delete("q");
      if (p.toString() !== params.toString()) setParams(p, { replace: true });
    }, 350);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const setParam = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p, { replace: true });
  };

  const cats = useQuery({ queryKey: ["categories"], queryFn: () => api.get<{ id: number; name: string }[]>("/categories/"), staleTime: 3600_000 });
  const list = useInfiniteQuery({
    queryKey: ["products", county?.id, params.get("q"), category, ordering],
    queryFn: ({ pageParam }) =>
      api.get<Page<PublicProduct>>("/public/products/", { county: county?.id, q: params.get("q"), category, ordering, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (last, all) => (last.next ? all.length + 1 : undefined),
  });
  const items = list.data?.pages.flatMap((p) => p.results) ?? [];
  const searching = !!params.get("q") || !!category;

  return (
    <div className="space-y-6 sm:space-y-8">
      {!searching && <HeroSlider />}

      <section aria-label="جستجو">
        <h1 className="sr-only">بررسی و جستجوی قیمت کالاها</h1>
        <div className="relative">
          <Search className="pointer-events-none absolute right-4 top-1/2 size-5 -translate-y-1/2 text-muted" aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="جستجوی کالا: برنج، مرغ، روغن…"
            aria-label="جستجوی کالا"
            className="h-13 w-full rounded-xl border border-line-strong bg-surface pr-12 pl-11 text-[15px] text-ink transition-colors placeholder:text-muted hover:border-muted/50 focus:border-brand focus:outline-none focus:ring-[3px] focus:ring-brand/15"
            type="search"
            enterKeyHint="search"
          />
          {q && (
            <button onClick={() => setQ("")} className="absolute left-2 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-ink" aria-label="پاک کردن">
              <X className="size-5" />
            </button>
          )}
        </div>
      </section>

      {!searching && <FeaturedStrip />}
      {!searching && <PromoButton />}

      {!searching && (
        <nav aria-label="دسترسی سریع" className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4">
          <QuickLink to="/subsidized" icon={<PackageCheck />} title="کالای تنظیم بازار" sub="سهمیه‌ای و یارانه‌ای" />
          <QuickLink to="/discounts" icon={<BadgePercent />} title="تخفیف فروشگاه‌ها" sub="کالاهای حراج‌شده شهر شما" />
          <QuickLink to="/rates" icon={<ClipboardList />} title="نرخ مصوب اتحادیه‌ها" sub="سقف مجاز قیمت هر کالا" />
          <QuickLink to="/suppliers" icon={<Truck />} title="تامین‌کننده هستید؟" sub="فرم ثبت‌نام تامین کالا" />
        </nav>
      )}

      <section aria-labelledby="price-list">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="price-list" className="text-lg font-extrabold">{searching ? "نتایج جستجو" : "نرخ کالاها"}</h2>
            <p className="text-xs text-muted">
              {county ? `قیمت فروشگاه‌های ${county.name} در برابر سقف مجاز اتحادیه` : "قیمت فروشگاه‌ها در برابر سقف مجاز اتحادیه"}
            </p>
          </div>
          <select
            value={ordering}
            onChange={(e) => setParam("ordering", e.target.value)}
            className="select-chevron h-10 appearance-none rounded-lg border border-line-strong bg-surface pr-3 pl-8 text-sm transition-colors hover:border-muted/50"
            aria-label="مرتب‌سازی"
          >
            <option value="">الفبایی</option>
            <option value="price">ارزان‌ترین</option>
            <option value="-price">گران‌ترین</option>
            <option value="recent">آخرین تغییر نرخ</option>
          </select>
        </div>
        <div className="-mx-4 mb-5 flex gap-1.5 overflow-x-auto border-b border-line px-4" role="tablist" aria-label="دسته‌بندی">
          <Chip active={!category} onClick={() => setParam("category", "")}>همه</Chip>
          {cats.data?.map((c) => (
            <Chip key={c.id} active={category === String(c.id)} onClick={() => setParam("category", String(c.id))}>
              {c.name}
            </Chip>
          ))}
        </div>
        {list.isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy>
            {Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton h-[148px] rounded-2xl" />)}
          </div>
        ) : list.error ? (
          <ErrorBox error={list.error} retry={() => list.refetch()} />
        ) : !items.length ? (
          <Empty title="کالایی پیدا نشد" icon={<StoreIcon className="size-6" />}>
            {county ? `در شهرستان ${county.name} برای این جستجو نتیجه‌ای نیست. شهرستان را تغییر دهید.` : "عبارت دیگری را جستجو کنید."}
          </Empty>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((p) => (
              <ProductCard key={p.id} p={p} />
            ))}
          </div>
        )}
        {list.hasNextPage && (
          <div className="mt-6 text-center">
            <Button variant="secondary" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
              نمایش بیشتر
            </Button>
          </div>
        )}
      </section>
      <ReportFab />
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cx(
        "relative h-11 shrink-0 px-3 text-sm font-medium transition-colors after:absolute after:inset-x-2 after:bottom-0 after:h-[3px] after:rounded-t after:transition-transform",
        active ? "text-brand after:scale-x-100 after:bg-brand" : "text-muted after:scale-x-0 after:bg-line-strong hover:text-ink hover:after:scale-x-100",
      )}
    >
      {children}
    </button>
  );
}

/** بنر «طرح ویژه تخفیف» زیر نوار تازه‌ترین کالاها؛ به صفحه فروشگاه ویژه می‌رود و اگر فروشگاه ویژه‌ای فعال نباشد نمایش داده نمی‌شود. */
function PromoButton() {
  const q = useQuery({
    queryKey: ["featured-store"],
    queryFn: () => api.get<{ id: number; name: string } | null>("/public/featured-store/"),
    staleTime: 300_000,
  });
  if (!q.data) return null;
  return (
    <Link
      to={`/s/${q.data.id}`}
      className="group relative flex items-center gap-4 overflow-hidden rounded-2xl border border-accent/50 bg-accent-soft px-4 py-4 transition-colors hover:border-accent sm:px-6"
    >
      <span className="absolute inset-y-0 right-0 w-1.5 bg-accent" aria-hidden />
      <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-accent text-accent-ink"><Flame className="size-6" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-extrabold text-accent-ink sm:text-lg">طرح ویژه تخفیف</span>
        <span className="block truncate text-xs text-warn sm:text-sm">اقلام اساسی با قیمت ویژه و ارسال با پیک</span>
      </span>
      <span className="hidden h-10 shrink-0 items-center gap-1 rounded-lg bg-accent-ink px-4 text-sm font-medium text-accent-soft transition-transform group-hover:-translate-x-0.5 sm:inline-flex">
        ورود به فروشگاه <ChevronLeft className="size-4" />
      </span>
      <ChevronLeft className="size-5 shrink-0 text-accent-ink sm:hidden" />
    </Link>
  );
}

type StripProduct = {
  id: number; name: string; image: string | null; price: number; old_price: number | null; discount_percent: number | null;
  is_available: boolean; sold_out: boolean; variant_group?: string; variant_label?: string; weight_kg?: string | null;
};
// همان منطق صفحهٔ فروشگاه ویژه: نام کالای چندوزنی بدون برچسب وزن، و قیمت هر کیلو (کمترین بین وزن‌ها)
const stripKg = (p: StripProduct) => Number(p.weight_kg) || parseFloat((p.variant_label ?? "").replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace("٫", ".")) || 0;
const stripBase = (p: StripProduct) => (p.variant_label && p.name.endsWith(p.variant_label) ? p.name.slice(0, -p.variant_label.length).trim() : p.name);

/** نوار «تازه‌ترین کالاهای فروشگاه ویژه»؛ هر گروه چندوزنی یک کارت است و قیمت از کمترین وزن شروع می‌شود. */
function FeaturedStrip() {
  const store = useQuery({
    queryKey: ["featured-store"],
    queryFn: () => api.get<{ id: number; name: string } | null>("/public/featured-store/"),
    staleTime: 300_000,
  });
  const id = store.data?.id;
  const q = useQuery({
    queryKey: ["featured-strip", id],
    enabled: !!id,
    staleTime: 120_000,
    queryFn: () => api.get<StripProduct[]>(`/public/stores/${id}/shop/`, { ordering: "recent", limit: 60 }),
  });
  const rail = useRef<HTMLUListElement>(null);
  const paused = useRef(false);
  // حرکت خودکار: هر ۳ ثانیه یک کارت به جلو؛ با لمس/ماوس متوقف می‌شود و در آخر به اول برمی‌گردد
  useEffect(() => {
    if (!q.data || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => {
      const el = rail.current;
      if (!el || paused.current || el.scrollWidth <= el.clientWidth + 8) return;
      const step = (el.firstElementChild as HTMLElement | null)?.offsetWidth ?? 160;
      const dir = getComputedStyle(el).direction === "rtl" ? -1 : 1;
      const atEnd = Math.abs(el.scrollLeft) + el.clientWidth >= el.scrollWidth - 6;
      el.scrollTo({ left: atEnd ? 0 : el.scrollLeft + dir * (step + 10), behavior: "smooth" });
    }, 3000);
    return () => clearInterval(t);
  }, [q.data]);
  const nudge = (d: 1 | -1) => {
    const el = rail.current;
    if (!el) return;
    const rtl = getComputedStyle(el).direction === "rtl" ? -1 : 1;
    el.scrollBy({ left: d * rtl * el.clientWidth * 0.7, behavior: "smooth" });
  };
  if (store.isLoading || (id && q.isLoading)) return <div className="skeleton -mx-4 h-56 sm:mx-0 sm:h-72 sm:rounded-2xl" aria-hidden />;
  if (!id) return null;
  if (!q.data) return null;
  const seen = new Set<string>();
  const groups = new Map<string, number>();
  q.data.forEach((p) => { if (p.variant_group) groups.set(p.variant_group, (groups.get(p.variant_group) ?? 0) + 1); });
  const items = q.data.filter((p) => {
    if (p.sold_out) return false;
    if (p.variant_group) { if (seen.has(p.variant_group)) return false; seen.add(p.variant_group); }
    return true;
  }).slice(0, 12);
  if (!items.length) return null;
  const to = `/s/${id}/shop`;
  return (
    <section aria-label="تازه‌ترین کالاهای فروشگاه ویژه" className="-mx-4 overflow-hidden bg-brand sm:mx-0 sm:rounded-2xl">
      <div className="flex items-stretch gap-3 px-3 py-2.5 sm:gap-4 sm:p-4">
        <Link to={to} className="hidden w-44 shrink-0 flex-col items-center justify-center gap-4 px-2 text-center text-brand-ink md:flex">
          <span className="grid size-16 place-items-center rounded-full bg-accent text-accent-ink"><Flame className="size-8" /></span>
          <span className="text-lg font-extrabold leading-7">تازه‌ترین کالاهای<br />فروشگاه ویژه</span>
          <span className="inline-flex h-10 items-center gap-1 rounded-lg bg-surface px-4 text-sm font-bold text-brand">مشاهده همه <ChevronLeft className="size-4" /></span>
        </Link>
        <div className="min-w-0 flex-1">
          <div className="mb-2 flex items-center justify-between px-1 md:hidden">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-brand-ink"><Flame className="size-5 text-accent" />تازه‌ترین کالاهای فروشگاه ویژه</h2>
            <Link to={to} className="text-sm font-bold text-accent">مشاهده همه</Link>
          </div>
          <div className="group/rail relative" onMouseEnter={() => (paused.current = true)} onMouseLeave={() => (paused.current = false)} onTouchStart={() => (paused.current = true)} onTouchEnd={() => setTimeout(() => (paused.current = false), 4000)}>
          <button type="button" aria-label="قبلی" onClick={() => nudge(-1)} className="absolute right-1 top-1/3 z-10 hidden size-10 -translate-y-1/2 place-items-center rounded-full bg-surface text-brand shadow-lg transition-opacity hover:bg-brand-soft md:grid md:opacity-0 md:group-hover/rail:opacity-100"><ChevronRight className="size-5" /></button>
          <button type="button" aria-label="بعدی" onClick={() => nudge(1)} className="absolute left-1 top-1/3 z-10 hidden size-10 -translate-y-1/2 place-items-center rounded-full bg-surface text-brand shadow-lg transition-opacity hover:bg-brand-soft md:grid md:opacity-0 md:group-hover/rail:opacity-100"><ChevronLeft className="size-5" /></button>
          <ul ref={rail} className="flex snap-x gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {items.map((p) => {
              const multi = p.variant_group ? (groups.get(p.variant_group) ?? 1) > 1 : false;
              const live = multi ? q.data!.filter((x) => x.variant_group === p.variant_group && !x.sold_out) : [];
              // کالای چندوزنی: بیشترین تخفیف بین وزن‌ها با «تا» نشان داده می‌شود
              const pct = multi ? Math.max(0, ...live.map((x) => x.discount_percent ?? 0)) : (p.discount_percent ?? 0);
              const min = multi ? Math.min(...live.map((x) => x.price)) : p.price;
              const perKgs = multi ? live.map((x) => (stripKg(x) > 0 ? Math.round(x.price / stripKg(x)) : 0)).filter((x) => x > 0) : [];
              const perKg = perKgs.length ? Math.min(...perKgs) : 0;
              return (
                <li key={p.id} className="w-36 shrink-0 snap-start sm:w-44">
                  <Link to={`/s/${id}/shop/p/${p.id}`} className="relative flex h-full flex-col overflow-hidden rounded-xl bg-surface transition-[box-shadow,transform] duration-150 hover:shadow-lg active:scale-[0.98]">
                    <span className="relative grid h-24 place-items-center bg-white sm:h-40">
                      {p.image ? <img src={p.image} alt={p.name} loading="lazy" className="absolute inset-0 size-full object-contain p-2" /> : <Flame className="size-8 text-muted/40" />}
                    </span>
                    <span className="flex flex-1 flex-col gap-1 p-2 sm:gap-1.5 sm:p-2.5">
                      <span className="line-clamp-2 min-h-9 text-xs font-bold leading-[18px] sm:min-h-10 sm:text-[13px] sm:leading-5">{multi ? stripBase(p) : p.name}</span>
                      <span className="mt-auto flex items-center justify-between gap-1">
                        {pct > 0 ? <span className="rounded-full bg-danger px-2 py-0.5 text-xs font-extrabold text-white">{multi ? "تا " : ""}{num(pct)}٪</span> : <span />}
                        {pct > 0 && !multi && p.old_price ? <span className="text-xs text-muted line-through tabular">{toman(p.old_price, false)}</span> : null}
                      </span>
                      {multi && perKg > 0 && <span className="-mb-1 text-[11px] text-muted">قیمت هر کیلو</span>}
                      <span className="text-sm font-extrabold tabular text-brand">{multi && perKg === 0 ? "از " : ""}{toman(multi && perKg > 0 ? perKg : min)}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
            <li className="w-36 shrink-0 snap-start">
              <Link to={to} className="grid h-full min-h-40 place-items-center sm:min-h-52 rounded-xl bg-surface p-3 text-center transition-colors hover:bg-brand-soft">
                <span className="flex flex-col items-center gap-2 text-sm font-extrabold text-brand">
                  <span className="grid size-12 place-items-center rounded-full bg-brand-soft"><ChevronLeft className="size-6" /></span>
                  مشاهده همه
                </span>
              </Link>
            </li>
          </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

function QuickLink({ to, icon, title, sub }: { to: string; icon: React.ReactNode; title: string; sub: string }) {
  return (
    <Link to={to} className="group flex min-h-14 items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-brand-soft active:bg-brand-soft">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-soft text-brand [&>svg]:size-5">{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm font-bold leading-5">{title}</span>
        <span className="mt-0.5 hidden truncate text-xs text-muted sm:block">{sub}</span>
      </span>
    </Link>
  );
}
