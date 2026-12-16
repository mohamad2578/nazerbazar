import { ChevronLeft, ListChecks, Store } from "lucide-react";
import { Link } from "react-router-dom";
import { num } from "../lib/format";

export type PublicProduct = {
  id: number;
  name: string;
  unit_display: string;
  image: string | null;
  union_name: string;
  county_name: string;
  category_name: string;
  official_price: number;
  min_allowed_price: number;
  price_changed_at: string | null;
  offers_count: number;
  min_price: number | null;
  previous_price?: number | null;
  is_service?: boolean;
};

export function ProductThumb({ src, name, size = "size-14" }: { src?: string | null; name: string; size?: string }) {
  return src ? (
    <img src={src} alt="" loading="lazy" className={`${size} shrink-0 rounded-lg border border-line bg-surface-2 object-cover`} />
  ) : (
    <div className={`${size} grid shrink-0 place-items-center rounded-lg bg-brand-soft text-lg font-bold text-brand`} aria-hidden>{name.slice(0, 1)}</div>
  );
}

const nfa = new Intl.NumberFormat("fa-IR");
const tm = (rial: number) => nfa.format(Math.round(rial / 10));

/** کارت کالا: قیمت واقعی بازار روی «نوار قیمت» نسبت به سقف مجاز (خط زعفرانی) نشان داده می‌شود. */
export default function ProductCard({ p }: { p: PublicProduct }) {
  const has = !!p.min_price && !p.is_service;
  const ratio = has ? p.min_price! / p.official_price : 0;
  const over = has && ratio > 1;
  const below = has && ratio < 1 ? Math.round((1 - ratio) * 100) : 0;
  return (
    <Link
      to={`/p/${p.id}`}
      className="group flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 transition-[border-color,box-shadow] duration-150 hover:border-brand/50 hover:shadow-[0_0_0_3px_var(--brand-soft)]"
    >
      <div className="flex items-center gap-3">
        <ProductThumb src={p.image} name={p.name} size="size-12" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-bold leading-6">{p.name}</div>
          <div className="truncate text-xs text-muted">{p.union_name} · هر {p.unit_display}</div>
        </div>
        <ChevronLeft className="size-4 shrink-0 text-line-strong transition-transform group-hover:-translate-x-0.5 group-hover:text-brand" aria-hidden />
      </div>

      {p.is_service ? (
        <div className="flex items-center gap-1.5 rounded-lg bg-brand-soft px-3 py-2 text-xs text-brand">
          <ListChecks className="size-4 shrink-0" /> نرخ‌نامه خدمات؛ برای دیدن تعرفه‌ها بزنید
        </div>
      ) : (
        <div>
          <div className="flex items-end justify-between gap-2">
            <div>
              <div className="text-[11px] text-muted">{has ? "کمترین قیمت بازار" : "قیمت فروشگاه‌ها"}</div>
              {has ? (
                <div className="tabular text-lg font-extrabold leading-7">
                  {tm(p.min_price!)} <span className="text-[11px] font-medium text-muted">تومان</span>
                </div>
              ) : (
                <div className="text-sm text-muted">هنوز ثبت نشده</div>
              )}
            </div>
            <div className="text-left">
              <div className="text-[11px] text-muted">سقف مجاز</div>
              <div className="tabular text-sm font-bold leading-7">
                {tm(p.official_price)} <span className="text-[11px] font-medium text-muted">تومان</span>
              </div>
            </div>
          </div>
          <div className="pricebar mt-1.5" aria-hidden>
            {has && <i style={{ width: `${Math.min(100, Math.max(4, ratio * 100))}%`, background: over ? "var(--danger)" : undefined }} />}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-muted">
            <span className="inline-flex items-center gap-1"><Store className="size-3.5" aria-hidden /> {has ? `${num(p.offers_count)} فروشگاه` : "بدون پیشنهاد"}</span>
            {over ? <span className="font-medium text-danger">بالاتر از سقف</span> : below > 0 ? <span className="font-medium text-ok">{num(below)}٪ زیر سقف</span> : null}
          </div>
        </div>
      )}
    </Link>
  );
}
