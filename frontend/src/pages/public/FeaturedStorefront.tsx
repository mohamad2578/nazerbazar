import { useQuery } from "@tanstack/react-query";
import { Flame, Gift, Minus, Package, Plus, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import ShopCart, { type CartLine } from "../../components/ShopCart";
import { ApprovedNote, RequestAction, requestState, useMyRequests } from "../../components/TireRequest";
import { Badge, Button, Card, cx, Input, Loading, Sheet } from "../../components/ui";
import { api } from "../../lib/api";
import { num, toman } from "../../lib/format";

export type Product = {
  id: number; name: string; description: string; image: string | null; price: number; old_price: number | null;
  discount_percent: number | null; unit_display: string; brand: string; is_available: boolean; sold_out: boolean;
  per_user_limit: number | null; max_qty?: number | null; needs_request?: boolean; my_bought?: number; price_per_kg?: number | null; weight_kg?: string | null;
  variant_group?: string; variant_label?: string; category?: number | null; category_name?: string;
};
type Bundle = {
  id: number; title: string; description: string; image: string | null; price: number; items_total: number; list_total: number;
  sold_out: boolean;
  items: { product: number; quantity: number; name: string; image: string | null; unit_display: string }[];
};

/** نام پایه‌ی گروه وزن‌ها: نام محصول بدون برچسب وزن («مرغ منجمد ۲ کیلویی» ← «مرغ منجمد») */
export const kgOf = (p: Product) => Number(p.weight_kg) || parseFloat((p.variant_label ?? "").replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace("٫", ".")) || 0;
export const labelOf = (p: Product) => (p.weight_kg && Number(p.weight_kg) > 0 ? `${num(Number(p.weight_kg), 3)} کیلویی` : p.variant_label || p.name);
export const baseName = (p: Product) => (p.variant_label && p.name.endsWith(p.variant_label) ? p.name.slice(0, -p.variant_label.length).trim() : p.name);

const listPrice = (p: Product) => Math.max(p.old_price ?? 0, p.price);

/** ویترین «فروشگاه ویژه»: کالاهای با تخفیف، بسته‌های پیشنهادی و سبد خرید. */
export default function FeaturedStorefront({ storeId, storeName }: { storeId: number; storeName: string }) {
  const products = useQuery({ queryKey: ["featured-products", storeId], queryFn: () => api.get<Product[]>(`/public/stores/${storeId}/shop/`) });
  const myReq = useMyRequests(storeId, true);
  const bundles = useQuery({ queryKey: ["featured-bundles", storeId], queryFn: () => api.get<Bundle[]>(`/public/stores/${storeId}/bundles/`) });
  // سبد خرید با رفتن به صفحه دیگر یا برگشتن از درگاه از بین نرود (فقط در همین نشست مرورگر)
  const cartKey = `nb.cart.${storeId}`;
  const [cart, setCart] = useState<Record<string, number>>(() => {
    try {
      const v = JSON.parse(sessionStorage.getItem(cartKey) || "{}");
      return v && typeof v === "object" ? v : {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(cartKey, JSON.stringify(cart));
    } catch {
      /* حالت خصوصی مرورگر */
    }
  }, [cart, cartKey]);

  const items = products.data ?? [];
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  // لینک از صفحهٔ اصلی (?p=شناسه‌ی کالا): کالای گروهی پنجرهٔ وزن‌ها را باز می‌کند، کالای تکی به کارتش می‌رود و چشمک می‌زند
  const [sp, setSp] = useSearchParams();
  const [flash, setFlash] = useState<number | null>(null);
  useEffect(() => {
    const id = Number(sp.get("p"));
    if (!id || !products.data) return;
    const target = products.data.find((x) => x.id === id);
    const next = new URLSearchParams(sp); next.delete("p"); setSp(next, { replace: true });
    if (!target) return;
    if (target.variant_group) { setOpenGroup(target.variant_group); return; }
    setFlash(id);
    setTimeout(() => document.getElementById(`shop-p-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 150);
    setTimeout(() => setFlash(null), 3500);
  }, [sp, products.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const [search, setSearch] = useState("");
  const [cat, setCat] = useState<number | "none" | null>(null);
  const cats = useMemo(() => {
    const m = new Map<number, string>();
    let none = false;
    for (const p of items) { if (p.category) m.set(p.category, p.category_name || "بدون نام"); else none = true; }
    return { list: [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], "fa")), none };
  }, [items]);
  const needle = search.trim().toLowerCase();
  const shown = useMemo(() => items.filter((p) => (cat == null || (cat === "none" ? !p.category : p.category === cat)) && (!needle || p.name.toLowerCase().includes(needle) || (p.brand ?? "").toLowerCase().includes(needle))), [items, cat, needle]);
  // محصولات با «گروه وزن» یکسان در یک کارت می‌آیند؛ هر وزن ردیف جدا (قیمت و موجودی خودش) با دکمهٔ افزودن به سبد دارد
  const cards = useMemo(() => {
    const map = new Map<string, Product[]>();
    const order: (Product | string)[] = [];
    for (const p of shown) {
      if (!p.variant_group) { order.push(p); continue; }
      if (!map.has(p.variant_group)) { map.set(p.variant_group, []); order.push(p.variant_group); }
      map.get(p.variant_group)!.push(p);
    }
    return order.map((o) => {
      if (typeof o !== "string") return { p: o, variants: [o] };
      const vs = map.get(o)!.sort((a, b) => kgOf(a) - kgOf(b));
      return { p: vs.find((v) => !v.sold_out && v.is_available) ?? vs[0], variants: vs };
    });
  }, [shown]);
  const packs = bundles.data ?? [];

  const lines = useMemo<CartLine[]>(() => {
    const out: CartLine[] = [];
    for (const [key, qty] of Object.entries(cart)) {
      const id = Number(key.slice(1));
      if (key[0] === "p") {
        const p = items.find((x) => x.id === id);
        if (p) out.push({ key, kind: "product", id, name: p.name, price: p.price, unit_display: p.unit_display, image: p.image, qty, max: capWith(p, p.needs_request ? requestState(myReq.data, p.id).approved : null) });
      } else {
        const b = packs.find((x) => x.id === id);
        if (b) out.push({ key, kind: "bundle", id, name: b.title, price: b.price, unit_display: "", image: b.image, qty });
      }
    }
    return out;
  }, [cart, items, packs, myReq.data]);

  const listTotal = lines.reduce((s, l) => {
    if (l.kind === "product") return s + listPrice(items.find((p) => p.id === l.id)!) * l.qty;
    return s + (packs.find((b) => b.id === l.id)?.list_total ?? l.price) * l.qty;
  }, 0);

  const setQty = (key: string, qty: number) =>
    setCart((c) => {
      const next = { ...c };
      if (qty <= 0) delete next[key];
      else next[key] = qty;
      return next;
    });

  if (products.isLoading) return <Loading />;
  return (
    <div className="space-y-6">
      {!!packs.length && (
        <section>
          <div className="mb-3 flex items-center gap-2">
            <Gift className="size-5 text-accent" />
            <h2 className="font-semibold">بسته‌های پیشنهادی</h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {packs.map((b) => {
              const off = b.list_total > b.price ? Math.round(((b.list_total - b.price) / b.list_total) * 100) : 0;
              const qty = cart[`b${b.id}`] ?? 0;
              return (
                <Card key={b.id} className={cx("overflow-hidden border-accent/40", b.sold_out && "opacity-70")}>
                  <div className="bg-gradient-to-l from-accent/15 to-transparent p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate font-bold">{b.title}</h3>
                        {b.description && <p className="mt-0.5 text-xs text-muted">{b.description}</p>}
                      </div>
                      {off > 0 && <Badge tone="ok">{num(off)}٪ تخفیف</Badge>}
                    </div>
                    <ul className="mt-3 space-y-1.5">
                      {b.items.map((it) => (
                        <li key={it.product} className="flex items-center gap-2 text-sm">
                          {it.image
                            ? <img src={it.image} alt="" className="size-8 shrink-0 rounded-lg object-cover" />
                            : <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-muted"><Package className="size-4" /></span>}
                          <span className="min-w-0 flex-1">{it.name}</span>
                          <span className="text-xs text-muted tabular">× {num(it.quantity)}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-3 flex items-end justify-between gap-2">
                      <div>
                        {b.list_total > b.price && <div className="text-xs text-muted line-through tabular">{toman(b.list_total)}</div>}
                        <div className="text-lg font-bold tabular">{toman(b.price)}</div>
                      </div>
                      {b.sold_out ? <Badge tone="warn">ناموجود</Badge> : <Stepper qty={qty} onChange={(q) => setQty(`b${b.id}`, q)} />}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        </section>
      )}

      <section id="featured-shop" className="scroll-mt-20">
        <div className="mb-3 flex items-center gap-2">
          <Flame className="size-5 text-danger" />
          <h2 className="font-semibold">کالاهای طرح ویژه</h2>
        </div>
        {items.length > 0 && (
          <div className="mb-3 space-y-2">
            <div className="relative">
              <Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="جستجوی کالا در این فروشگاه…" className="pr-9" aria-label="جستجوی کالا" />
            </div>
            {(cats.list.length > 0) && (
              <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label="دسته‌بندی">
                {[{ k: null as number | "none" | null, n: "همه" }, ...cats.list.map(([id, n]) => ({ k: id as number | "none" | null, n })), ...(cats.none ? [{ k: "none" as const, n: "سایر" }] : [])].map((c) => (
                  <button key={String(c.k)} role="tab" aria-selected={cat === c.k} onClick={() => setCat(c.k)}
                    className={cx("h-9 shrink-0 rounded-full border px-4 text-sm transition-colors", cat === c.k ? "border-brand bg-brand text-brand-ink" : "border-line bg-surface hover:bg-surface-2")}>{c.n}</button>
                ))}
              </div>
            )}
          </div>
        )}
        {!items.length ? (
          <Card><p className="p-6 text-center text-sm text-muted">هنوز کالایی ثبت نشده است.</p></Card>
        ) : !cards.length ? (
          <Card><p className="p-6 text-center text-sm text-muted">کالایی با این جستجو یا دسته‌بندی پیدا نشد.</p></Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {cards.map(({ p, variants }) => {
              if (variants.length > 1) {
                const gimg = variants.find((v) => v.image)?.image;
                const live = variants.filter((v) => !v.sold_out && v.is_available);
                const from = Math.min(...(live.length ? live : variants).map((v) => v.price));
                const maxOff = Math.max(0, ...(live.length ? live : variants).map((v) => v.discount_percent ?? 0));
                const perKgs = (live.length ? live : variants).map((v) => (kgOf(v) > 0 ? Math.round(v.price / kgOf(v)) : 0)).filter((x) => x > 0);
                const perKg = perKgs.length ? Math.min(...perKgs) : 0;
                const inCart = variants.reduce((s, v) => s + (cart[`p${v.id}`] ?? 0), 0);
                return (
                  <Card key={p.variant_group} className={cx("flex gap-3 p-3", !live.length && "opacity-70")}>
                    <Link to={`/s/${storeId}/shop/p/${p.id}`} className="relative size-24 shrink-0 overflow-hidden rounded-xl bg-white sm:size-28" aria-label={baseName(p)}>
                      {gimg ? <img src={gimg} alt="" loading="lazy" decoding="async" className="size-full object-contain p-1.5" /> : <span className="grid size-full place-items-center text-muted"><Package className="size-8" /></span>}
                      {maxOff > 0 && <span className="absolute right-1 top-1 rounded-full bg-danger px-2.5 py-1 text-xs font-extrabold text-white shadow-sm">تا {num(maxOff)}٪</span>}
                      {!live.length && <div className="absolute inset-0 grid place-items-center bg-surface/75 text-xs font-bold text-muted">ناموجود</div>}
                    </Link>
                    <div className="flex min-w-0 flex-1 flex-col">
                      <Link to={`/s/${storeId}/shop/p/${p.id}`} className="line-clamp-2 text-sm font-semibold leading-5 hover:text-brand">{baseName(p)}</Link>
                      <div className="mt-0.5 text-[11px] text-muted">{num(variants.length)} وزن مختلف</div>
                      <div className="mt-1.5">
                        {perKg > 0 && <div className="text-[11px] text-muted">قیمت هر کیلو</div>}
                        <div className="font-bold tabular text-ok">{toman(perKg > 0 ? perKg : from)}</div>
                      </div>
                      <div className="mt-auto pt-2">
                        <button onClick={() => setOpenGroup(p.variant_group!)} className="inline-flex h-9 w-full items-center justify-center gap-1 rounded-xl bg-brand text-sm text-brand-ink">
                          {inCart ? <>انتخاب وزن · {num(inCart)} در سبد</> : <><Plus className="size-4" /> انتخاب وزن</>}
                        </button>
                      </div>
                    </div>
                  </Card>
                );
              }
              const out = p.sold_out || !p.is_available;
              const qty = cart[`p${p.id}`] ?? 0;
              const rs = p.needs_request ? requestState(myReq.data, p.id) : null;
              const cap = capWith(p, rs ? rs.approved : null);
              const reached = cap != null && qty >= cap;
              return (
                <Card key={p.id} id={`shop-p-${p.id}`} className={cx("flex scroll-mt-24 gap-3 p-3 transition-shadow", out && "opacity-70", flash === p.id && "ring-2 ring-accent")}>
                  <Link to={`/s/${storeId}/shop/p/${p.id}`} className="relative size-24 shrink-0 overflow-hidden rounded-xl bg-white sm:size-28" aria-label={p.name}>
                    {p.image
                      ? <img src={p.image} alt="" loading="lazy" decoding="async" className="size-full object-contain p-1.5" />
                      : <span className="grid size-full place-items-center text-muted"><Package className="size-8" /></span>}
                    {p.discount_percent ? <span className="absolute right-1 top-1 rounded-full bg-danger px-2.5 py-1 text-xs font-extrabold text-white shadow-sm">{num(p.discount_percent)}٪</span> : null}
                    {out && <div className="absolute inset-0 grid place-items-center bg-surface/75 text-xs font-bold text-muted">ناموجود</div>}
                  </Link>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <Link to={`/s/${storeId}/shop/p/${p.id}`} className="line-clamp-2 text-sm font-semibold leading-5 hover:text-brand">{p.name}</Link>
                    
                    <div className="mt-0.5 truncate text-[11px] text-muted">{[p.brand, p.weight_kg && p.price_per_kg ? `بسته ${num(Number(p.weight_kg), 3)} کیلویی · کیلویی ${toman(p.price_per_kg)}` : `هر ${p.unit_display}`].filter(Boolean).join(" · ")}</div>
                    <div className="mt-1.5">
                      {p.old_price && p.old_price > p.price && (
                        <div className="text-[11px] text-muted">قیمت مصرف‌کننده: <s className="tabular">{toman(p.old_price, false)}</s></div>
                      )}
                      <div className="font-bold tabular text-ok">{toman(p.price)}</div>
                    </div>
                    {capNote(p) && <div className="mt-0.5 text-[10px] text-warn">{capNote(p)}</div>}
                    <div className="mt-auto pt-2">
                      {rs && rs.approved > 0 && !out ? <ApprovedNote qty={rs.approved} /> : null}
                      {out ? (
                        <div className="grid h-9 place-items-center rounded-xl bg-surface-2 text-xs text-muted">ناموجود</div>
                      ) : rs && !rs.approved ? (
                        <RequestAction storeId={storeId} productId={p.id} productName={p.name} state={rs} compact />
                      ) : qty ? (
                        <Stepper qty={qty} max={reached ? qty : undefined} onChange={(q) => setQty(`p${p.id}`, q)} full />
                      ) : (
                        <button onClick={() => setQty(`p${p.id}`, 1)} className="inline-flex h-9 w-full items-center justify-center gap-1 rounded-xl bg-brand text-sm text-brand-ink">
                          <Plus className="size-4" /> افزودن به سبد
                        </button>
                      )}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {(() => {
        const vs = openGroup ? cards.find((c) => c.p.variant_group === openGroup)?.variants : undefined;
        if (!vs) return null;
        const gimg = vs.find((v) => v.image)?.image;
        const inCart = vs.reduce((s, v) => s + (cart[`p${v.id}`] ?? 0), 0);
        return (
          <Sheet open onClose={() => setOpenGroup(null)} title={baseName(vs[0])}
            footer={<Button className="w-full" onClick={() => setOpenGroup(null)}>{inCart ? `تایید و بستن · ${num(inCart)} مورد در سبد` : "بستن"}</Button>}>
            <div className="mb-3 flex items-center gap-3">
              <div className="size-16 shrink-0 overflow-hidden rounded-xl bg-surface-2">
                {gimg ? <img src={gimg} alt="" className="size-full object-contain p-1.5" /> : <span className="grid size-full place-items-center text-muted"><Package className="size-7" /></span>}
              </div>
              <p className="text-xs leading-6 text-muted">وزن مورد نظر را انتخاب کنید؛ می‌توانید چند وزن را هم‌زمان بخرید.</p>
            </div>
            <ul className="divide-y divide-line rounded-xl border border-line">
              {vs.map((v) => {
                const vout = v.sold_out || !v.is_available;
                const vq = cart[`p${v.id}`] ?? 0;
                const vrs = v.needs_request ? requestState(myReq.data, v.id) : null;
                const vcap = capWith(v, vrs ? vrs.approved : null);
                const vreached = vcap != null && vq >= vcap;
                return (
                  <li key={v.id} className={cx("flex items-center gap-3 px-3 py-2.5", vout && "opacity-60")}>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-sm font-bold">{labelOf(v)}</span>
                        {v.discount_percent ? <span className="rounded-full bg-danger px-2.5 py-0.5 text-xs font-extrabold text-white">{num(v.discount_percent)}٪</span> : null}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
                        <span className="whitespace-nowrap font-bold tabular text-ok">{toman(v.price)}</span>
                        {v.old_price && v.old_price > v.price && <s className="whitespace-nowrap text-[11px] text-muted tabular">{toman(v.old_price, false)}</s>}
                      </div>
                      {kgOf(v) > 0 && <div className="mt-0.5 text-[11px] text-muted">قیمت هر کیلو: <b className="tabular text-text">{toman(Math.round(v.price / kgOf(v)))}</b></div>}
                      {capNote(v) && <div className="text-[10px] text-warn">{capNote(v)}</div>}
                    </div>
                    <div className="w-28 shrink-0 sm:w-32">
                      {vout ? <div className="grid h-9 place-items-center rounded-lg bg-surface-2 text-xs text-muted">ناموجود</div>
                        : vrs && !vrs.approved ? <RequestAction storeId={storeId} productId={v.id} productName={v.name} state={vrs} compact />
                        : vq ? <Stepper qty={vq} max={vreached ? vq : undefined} onChange={(q) => setQty(`p${v.id}`, q)} full />
                        : <button onClick={() => setQty(`p${v.id}`, 1)} className="inline-flex h-9 w-full items-center justify-center gap-1 rounded-lg bg-brand text-sm text-brand-ink transition-colors hover:bg-brand-strong"><Plus className="size-4" /> افزودن</button>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Sheet>
        );
      })()}

      <ShopCart featured storeId={storeId} storeName={storeName} lines={lines} setQty={setQty} clear={() => setCart({})} listTotal={listTotal} />
      {!!lines.length && <div className="h-16" />}
    </div>
  );
}

/** سقف تعداد در سبد: کمینهٔ موجودی انبار و سقف هر کاربر (سرور محاسبه می‌کند). */
export const capOf = (p: Pick<Product, "max_qty" | "per_user_limit">): number | null => p.max_qty !== undefined ? p.max_qty : p.per_user_limit;
/** سقف نهایی: برای کالای نیازمند درخواست، کمینهٔ سقف معمول و تعداد تاییدشده. */
export const capWith = (p: Pick<Product, "max_qty" | "per_user_limit">, approved: number | null): number | null => {
  const c = capOf(p);
  return approved == null ? c : c == null ? approved : Math.min(c, approved);
};
export const capNote = (p: Pick<Product, "max_qty" | "per_user_limit"> & { my_bought?: number }): string => {
  const cap = capOf(p);
  if (cap == null) return "";
  if (p.per_user_limit != null && (p.my_bought ?? 0) > 0) {        // مشتری پیش‌تر از همین کالا خریده؛ سهمیهٔ باقی‌مانده را نشان بده
    const left = Math.max(0, p.per_user_limit - (p.my_bought ?? 0));
    return left > 0 ? `سقف ${num(p.per_user_limit)} عدد؛ شما ${num(p.my_bought ?? 0)} عدد خریده‌اید و ${num(left)} عدد دیگر می‌توانید بخرید` : `سقف خرید (${num(p.per_user_limit)} عدد) برای شما تکمیل شده است`;
  }
  // موجودی انبار به مشتری نشان داده نمی‌شود؛ فقط سقف هر نفر. (اگر موجودی سقف را تعیین کند، دکمهٔ «+» بی‌صدا قفل می‌شود.)
  return p.per_user_limit != null && cap === p.per_user_limit ? `حداکثر ${num(cap)} عدد برای هر نفر` : "";
};

export function Stepper({ qty, onChange, max, full }: { qty: number; onChange: (q: number) => void; max?: number; full?: boolean }) {
  return (
    <div className={cx("flex items-center justify-between gap-2 rounded-xl bg-brand-soft p-1", full ? "w-full" : "w-28")}>
      <button onClick={() => onChange(qty + 1)} disabled={max != null && qty >= max} className="grid size-8 place-items-center rounded-lg bg-brand text-brand-ink disabled:opacity-40" aria-label="بیشتر">
        <Plus className="size-4" />
      </button>
      <span className="tabular font-semibold text-brand">{num(qty)}</span>
      <button onClick={() => onChange(qty - 1)} className="grid size-8 place-items-center rounded-lg bg-surface text-ink" aria-label="کمتر">
        <Minus className="size-4" />
      </button>
    </div>
  );
}
