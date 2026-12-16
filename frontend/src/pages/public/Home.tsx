import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { BadgePercent, ChevronLeft, ClipboardList, Flame, PackageCheck, Search, Store as StoreIcon, Truck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import HeroSlider from "../../components/HeroSlider";
import ProductCard, { type PublicProduct } from "../../components/ProductCard";
import { Button, cx, Empty, ErrorBox } from "../../components/ui";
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
            className="h-13 w-full rounded-xl border border-line-strong bg-surface pr-12 pl-11 text-[15px] text-ink transition-colors placeholder:text-muted/70 hover:border-muted/50 focus:border-brand focus:outline-none focus:ring-[3px] focus:ring-brand/15"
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

      {!searching && <PromoButton />}

      {!searching && (
        <nav aria-label="دسترسی سریع" className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-4">
          <QuickLink to="/subsidized" icon={<PackageCheck />} title="کالای تنظیم بازار" sub="سهمیه‌ای و یارانه‌ای" />
          <QuickLink to="/discounts" icon={<BadgePercent />} title="تخفیفات فروشگاه‌ها" sub="پیشنهادهای ویژه" />
          <QuickLink to="/rates" icon={<ClipboardList />} title="نرخ‌نامه اتحادیه‌ها" sub="حداکثر قیمت هر کالا" />
          <QuickLink to="/suppliers" icon={<Truck />} title="ثبت‌نام تامین‌کنندگان" sub="فرم تامین کالا" />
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

/** بنر «طرح ویژه تخفیف»؛ به صفحه فروشگاه ویژه می‌رود و اگر فروشگاه ویژه‌ای فعال نباشد نمایش داده نمی‌شود. */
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
        <span className="block truncate text-xs text-warn sm:text-sm">اقلام اساسی با قیمت ویژه و ارسال با پیک<span className="hidden sm:inline"> · {q.data.name}</span></span>
      </span>
      <span className="hidden h-10 shrink-0 items-center gap-1 rounded-lg bg-accent-ink px-4 text-sm font-medium text-accent-soft transition-transform group-hover:-translate-x-0.5 sm:inline-flex">
        ورود به فروشگاه <ChevronLeft className="size-4" />
      </span>
      <ChevronLeft className="size-5 shrink-0 text-accent-ink sm:hidden" />
    </Link>
  );
}

function QuickLink({ to, icon, title, sub }: { to: string; icon: React.ReactNode; title: string; sub: string }) {
  return (
    <Link to={to} className="group flex items-center gap-3 bg-surface px-4 py-4 transition-colors hover:bg-brand-soft">
      <span className="shrink-0 text-brand [&>svg]:size-6">{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm font-bold leading-5">{title}</span>
        <span className="mt-0.5 hidden truncate text-xs text-muted sm:block">{sub}</span>
      </span>
    </Link>
  );
}
