import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Package, Plus, ShoppingCart } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { cx, ErrorBox, Loading } from "../../components/ui";
import { api } from "../../lib/api";
import { num, toman } from "../../lib/format";
import { baseName, capNote, capWith, kgOf, labelOf, type Product, Stepper } from "./FeaturedStorefront";
import { ApprovedNote, RequestAction, requestState, useMyRequests } from "../../components/TireRequest";

/** صفحهٔ کامل یک کالای فروشگاه ویژه: عکس بزرگ، توضیح، وزن‌ها با قیمت هر کیلو و کالاهای مشابه. سبد همان سبد فروشگاه است (sessionStorage). */
export default function ProductPage() {
  const { id, pid } = useParams();
  const storeId = Number(id);
  const cartKey = `nb.cart.${storeId}`;
  const myReq = useMyRequests(storeId, true);
  const q = useQuery({ queryKey: ["featured-products", storeId], queryFn: () => api.get<Product[]>(`/public/stores/${storeId}/shop/`) });
  const [cart, setCart] = useState<Record<string, number>>(() => {
    try { const v = JSON.parse(sessionStorage.getItem(cartKey) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
  });
  useEffect(() => { try { sessionStorage.setItem(cartKey, JSON.stringify(cart)); } catch { /* حالت خصوصی */ } }, [cart, cartKey]);
  useEffect(() => { window.scrollTo(0, 0); }, [pid]);

  const items = q.data ?? [];
  const p = items.find((x) => x.id === Number(pid));
  const variants = useMemo(() => {
    if (!p) return [];
    if (!p.variant_group) return [p];
    return items.filter((x) => x.variant_group === p.variant_group).sort((a, b) => kgOf(a) - kgOf(b));
  }, [items, p]);
  const similar = useMemo(() => {
    if (!p) return [];
    const seen = new Set<string>();
    return items.filter((x) => x.id !== p.id && x.variant_group !== p.variant_group && !x.sold_out && x.is_available && (p.category ? x.category === p.category : true))
      .filter((x) => { if (!x.variant_group) return true; if (seen.has(x.variant_group)) return false; seen.add(x.variant_group); return true; }).slice(0, 8);
  }, [items, p]);
  useEffect(() => { if (p) document.title = `${baseName(p)} | فروشگاه ویژه ناظر ۷۲۴`; }, [p]);

  const setQty = (key: string, qty: number) => setCart((c) => { const n = { ...c }; if (qty <= 0) delete n[key]; else n[key] = qty; return n; });
  const count = Object.values(cart).reduce((s, n) => s + n, 0);

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  if (!p) return (
    <div className="space-y-3 py-10 text-center">
      <p className="text-sm text-muted">این کالا دیگر عرضه نمی‌شود.</p>
      <Link to={`/s/${storeId}/shop`} className="text-sm font-bold text-brand">بازگشت به کالاهای فروشگاه ویژه</Link>
    </div>
  );
  const img = p.image ?? variants.find((v) => v.image)?.image;
  const multi = variants.length > 1;
  return (
    <div className="space-y-5 pb-20">
      <Link to={`/s/${storeId}/shop`} className="inline-flex items-center gap-1 text-sm text-muted hover:text-brand"><ArrowRight className="size-4" /> کالاهای فروشگاه ویژه</Link>
      <div className="grid gap-5 md:grid-cols-2">
        <div className="relative grid aspect-square place-items-center overflow-hidden rounded-2xl border border-line bg-white">
          {img ? <img src={img} alt={baseName(p)} decoding="async" className="size-full object-contain p-4" /> : <Package className="size-16 text-muted/40" />}
          {!multi && p.discount_percent ? <span className="absolute right-3 top-3 rounded-full bg-danger px-3 py-1 text-sm font-extrabold text-white shadow-sm">{num(p.discount_percent)}٪</span> : null}
        </div>
        <div className="space-y-4">
          <div>
            <h1 className="text-xl font-extrabold leading-8">{baseName(p)}</h1>
            <p className="mt-1 text-sm text-muted">{[p.brand, p.category_name].filter(Boolean).join(" · ")}</p>
          </div>
          {p.description && <p className="whitespace-pre-line text-sm leading-7 text-ink/85">{p.description}</p>}
          <ul className="space-y-2">
            {variants.map((v) => {
              const out = v.sold_out || !v.is_available;
              const qty = cart[`p${v.id}`] ?? 0;
              const rs = v.needs_request ? requestState(myReq.data, v.id) : null;
              const cap = capWith(v, rs ? rs.approved : null);
              const reached = cap != null && qty >= cap;
              const kg = kgOf(v);
              return (
                <li key={v.id} className={cx("rounded-xl border border-line bg-surface p-3", out && "opacity-60")}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-bold">{multi ? labelOf(v) : `هر ${v.unit_display}`}</div>
                      {kg > 0 && <div className="text-[11px] text-muted">قیمت هر کیلو: {toman(Math.round(v.price / kg))}</div>}
                      {capNote(v) && <div className="text-[11px] text-warn">{capNote(v)}</div>}
                    </div>
                    <div className="shrink-0 text-left">
                      {v.old_price && v.old_price > v.price && <div className="flex items-center justify-end gap-1.5 text-[11px] text-muted"><s className="tabular">{toman(v.old_price, false)}</s>{v.discount_percent ? <b className="rounded-full bg-danger px-1.5 py-0.5 text-[11px] text-white">{num(v.discount_percent)}٪</b> : null}</div>}
                      <div className="font-extrabold tabular text-ok">{toman(v.price)}</div>
                    </div>
                  </div>
                  <div className="mt-2.5">
                    {rs && rs.approved > 0 && !out ? <ApprovedNote qty={rs.approved} /> : null}
                    {out ? <div className="grid h-10 place-items-center rounded-xl bg-surface-2 text-xs text-muted">ناموجود</div>
                      : rs && !rs.approved ? <RequestAction storeId={storeId} productId={v.id} productName={v.name} state={rs} />
                      : qty ? <Stepper qty={qty} max={reached ? qty : undefined} onChange={(n) => setQty(`p${v.id}`, n)} full />
                      : <button onClick={() => setQty(`p${v.id}`, 1)} className="inline-flex h-10 w-full items-center justify-center gap-1 rounded-xl bg-brand text-sm font-bold text-brand-ink transition-[background-color,transform] hover:bg-brand-strong active:scale-[0.98]"><Plus className="size-4" /> افزودن به سبد</button>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      {similar.length > 0 && (
        <section aria-label="کالاهای مشابه">
          <h2 className="mb-3 text-base font-extrabold">کالاهای مشابه</h2>
          <ul className="-mx-4 flex gap-2.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {similar.map((x) => (
              <li key={x.id} className="w-36 shrink-0 sm:w-44">
                <Link to={`/s/${storeId}/shop/p/${x.id}`} className="flex h-full flex-col overflow-hidden rounded-xl border border-line bg-surface transition-shadow hover:shadow-md">
                  <span className="relative grid h-28 place-items-center bg-white sm:h-36">
                    {x.image ? <img src={x.image} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-contain p-2" /> : <Package className="size-7 text-muted/40" />}
                  </span>
                  <span className="flex flex-1 flex-col gap-1 p-2.5">
                    <span className="line-clamp-2 min-h-9 text-xs font-bold leading-[18px]">{baseName(x)}</span>
                    <span className="mt-auto text-sm font-extrabold tabular text-brand">{x.variant_group ? "از " : ""}{toman(x.price)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {count > 0 && (
        <div className="safe-bottom fixed inset-x-0 bottom-16 z-[640] px-4 lg:bottom-5">
          <Link to={`/s/${storeId}/shop`} className="mx-auto flex w-full max-w-md items-center justify-between gap-3 rounded-2xl bg-brand px-4 py-3 text-brand-ink shadow-xl">
            <span className="inline-flex items-center gap-2 text-sm font-medium"><ShoppingCart className="size-5" /> {num(count)} قلم در سبد</span>
            <span className="text-sm font-bold">مشاهده سبد و ثبت سفارش</span>
          </Link>
        </div>
      )}
    </div>
  );
}
