import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BadgeCheck, ChevronLeft, Clock, Info, List, LocateFixed, Map as MapIcon, Phone, ShieldAlert, ShoppingBag, Star } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import Directions from "../../components/Directions";
import { ProductThumb } from "../../components/ProductCard";
import { Card, cx, Empty, ErrorBox, Loading, Segmented } from "../../components/ui";
import { api } from "../../lib/api";
import { ago, km, num, telLink, toman } from "../../lib/format";
import { useGeo } from "../../lib/prefs";
import { trackProduct } from "../../lib/track";

const MapView = lazy(() => import("../../components/MapView"));

export type Offer = {
  id: number;
  price: number;
  discount_percent: number;
  confirmed_at: string;
  distance_km: number | null;
  shop_products: number;
  store: {
    id: number; name: string; address: string; phone: string; lat: string | null; lng: string | null;
    working_hours: string; is_verified: boolean; rating_avg: string; rating_count: number; photo: string | null;
  };
};

type Detail = {
  id: number; name: string; unit_display: string; image: string | null; union_name: string; union_phone: string;
  county_name: string; description: string; official_price: number; min_allowed_price: number; max_discount_percent: number;
  price_changed_at: string | null; offers: Offer[]; offers_count: number; min_price: number | null; avg_price: number | null;
  history: { price: number; created_at: string }[];
  is_service?: boolean;
  tariffs?: { id: number; order: number; title: string; price: number }[];
};

export default function ProductDetail() {
  const { id } = useParams();
  // هر بار باز شدن صفحه یک کالا، یک «کلیک روی کالا» در آمار مدیریت ثبت می‌شود
  useEffect(() => {
    if (id) trackProduct(Number(id), `/p/${id}`);
  }, [id]);
  const nav = useNavigate();
  const geo = useGeo();
  const [view, setView] = useState<"list" | "map">("list");
  const [sort, setSort] = useState<"price" | "distance">("price");
  const q = useQuery({
    queryKey: ["product", id, geo.pos?.lat, geo.pos?.lng, sort],
    queryFn: () => api.get<Detail>(`/public/products/${id}/`, { lat: geo.pos?.lat, lng: geo.pos?.lng, sort }),
  });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const p = q.data!;

  const has = !!p.min_price && !p.is_service;
  const ratio = has ? p.min_price! / p.official_price : 0;
  return (
    <div className="space-y-5">
      <button onClick={() => (window.history.length > 1 ? nav(-1) : nav("/"))} className="inline-flex h-9 items-center gap-1.5 rounded-lg pl-2 pr-1 text-sm text-muted transition-colors hover:text-ink">
        <ArrowRight className="size-4" /> بازگشت
      </button>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* ستون اصلی: فروشگاه‌ها (در RTL سمت راست) */}
        <div className="order-2 min-w-0 space-y-4 lg:order-none">
          {p.is_service && <TariffTable p={p} />}

          {!p.is_service && (<>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-extrabold">فروشگاه‌های عرضه‌کننده <span className="text-sm font-medium text-muted">({num(p.offers_count)})</span></h2>
            <div className="flex items-center gap-2">
              <Segmented
                value={sort}
                onChange={(v) => {
                  if (v === "distance" && !geo.pos) geo.ask();
                  setSort(v);
                }}
                options={[{ value: "price", label: "ارزان‌ترین" }, { value: "distance", label: "نزدیک‌ترین" }]}
              />
              <Segmented value={view} onChange={setView} options={[{ value: "list", label: <List className="size-4" aria-label="فهرست" /> }, { value: "map", label: <MapIcon className="size-4" aria-label="نقشه" /> }]} />
            </div>
          </div>
          {!geo.pos && (
            <button onClick={geo.ask} className="flex w-full items-center gap-2 rounded-lg border border-brand/20 bg-brand-soft px-3 py-2.5 text-sm text-brand transition-colors hover:bg-[#dde5f8]">
              <LocateFixed className="size-4" /> {geo.asking ? "در حال یافتن موقعیت…" : "برای نمایش فاصله فروشگاه‌ها، موقعیت خود را فعال کنید"}
            </button>
          )}

          {!p.offers.length ? (
            <Card>
              <Empty title="هنوز فروشگاهی برای این کالا قیمت ثبت نکرده است">
                اگر این کالا را بالاتر از حداکثر قیمت خریده‌اید، <Link to={`/report?product=${p.id}`} className="text-brand underline">گزارش دهید</Link>.
              </Empty>
            </Card>
          ) : view === "map" ? (
            <Suspense fallback={<Loading />}>
              <MapView
                height="60vh"
                me={geo.pos}
                points={p.offers.map((o, i) => ({
                  id: o.id, lat: o.store.lat ?? 0, lng: o.store.lng ?? 0, title: o.store.name, sub: toman(o.price),
                  label: String(i + 1), highlight: i === 0, href: `/s/${o.store.id}`,
                }))}
              />
            </Suspense>
          ) : (
            <ol className="space-y-3">
              {p.offers.map((o, i) => (
                <OfferRow key={o.id} o={o} rank={i + 1} best={i === 0 && sort === "price"} productId={p.id} />
              ))}
            </ol>
          )}
          </>)}
        </div>

        {/* خلاصه کالا و قیمت (در RTL سمت چپ) */}
        <aside className="order-1 space-y-3 lg:sticky lg:top-24 lg:order-none">
          <Card className="p-5">
            <div className="flex items-center gap-3">
              <ProductThumb src={p.image} name={p.name} size="size-14" />
              <div className="min-w-0">
                <h1 className="text-lg font-extrabold leading-7">{p.name}</h1>
                <p className="text-xs leading-5 text-muted">{p.union_name} · {p.county_name} · هر {p.unit_display}</p>
              </div>
            </div>
            {!p.is_service && (
              <>
                <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-4">
                  <div>
                    <dt className="text-xs text-muted">کمترین قیمت بازار</dt>
                    <dd className="tabular text-xl font-extrabold leading-8">{has ? toman(p.min_price, false) : "—"}<span className="mr-1 text-xs font-medium text-muted">تومان</span></dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">سقف مجاز</dt>
                    <dd className="tabular text-xl font-extrabold leading-8">{toman(p.official_price, false)}<span className="mr-1 text-xs font-medium text-muted">تومان</span></dd>
                  </div>
                </dl>
                <div className="pricebar mt-3" aria-hidden>
                  {has && <i style={{ width: `${Math.min(100, Math.max(4, ratio * 100))}%`, background: ratio > 1 ? "var(--danger)" : undefined }} />}
                </div>
                <dl className="mt-4 space-y-1.5 text-sm">
                  {p.avg_price != null && <Row k="میانگین قیمت فروشگاه‌ها" v={toman(p.avg_price)} />}
                  <Row k="پایین‌ترین قیمت مجاز" v={toman(p.min_allowed_price)} />
                  <Row k="فروشگاه‌های دارای قیمت" v={num(p.offers_count)} />
                </dl>
              </>
            )}
            {p.price_changed_at && <p className="mt-4 border-t border-line pt-3 text-xs text-muted">آخرین تغییر نرخ مصوب: {ago(p.price_changed_at)}</p>}
          </Card>
          <p className="flex items-start gap-2 rounded-xl bg-surface-2 p-3 text-xs leading-6 text-muted">
            <Info className="mt-1 size-4 shrink-0" />
            فروشگاه‌ها مجازند حداکثر {num(p.max_discount_percent)}٪ کمتر از حداکثر قیمت بفروشند. پس از هر تغییر حداکثر قیمت، ۲۴ ساعت فرصت اصلاح قیمت دارند.
          </p>
        </aside>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted">{k}</dt>
      <dd className="tabular font-medium">{v}</dd>
    </div>
  );
}

export function OfferRow({ o, rank, best, productId }: { o: Offer; rank: number; best?: boolean; productId: number }) {
  const s = o.store;
  return (
    <li className={cx("rounded-2xl border bg-surface p-4 transition-colors", best ? "border-brand/60 shadow-[0_0_0_3px_var(--brand-soft)]" : "border-line")}>
      <div className="flex items-start gap-3">
        <span className={cx("grid size-8 shrink-0 place-items-center rounded-lg text-sm font-bold tabular", best ? "bg-brand text-brand-ink" : "bg-surface-2 text-muted")}>
          {num(rank)}
        </span>
        <div className="min-w-0 flex-1">
          <Link to={`/s/${s.id}`} className="flex flex-wrap items-center gap-1.5 font-bold hover:text-brand">
            <span className="truncate">{s.name}</span>
            {s.is_verified && <BadgeCheck className="size-4 shrink-0 text-brand" aria-label="احراز شده" />}
          </Link>
          <div className="mt-0.5 line-clamp-1 text-xs text-muted">{s.address}</div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            {s.rating_count > 0 && (
              <span className="inline-flex items-center gap-0.5">
                <Star className="size-3.5 fill-accent text-accent" /> {num(s.rating_avg, 1)} ({num(s.rating_count)})
              </span>
            )}
            {o.distance_km != null && <span>{km(o.distance_km)}</span>}
            {s.working_hours && (
              <span className="inline-flex items-center gap-0.5">
                <Clock className="size-3.5" /> {s.working_hours}
              </span>
            )}
          </div>
        </div>
        <div className="shrink-0 text-left">
          <div className="tabular text-lg font-extrabold leading-7">{toman(o.price, false)} <span className="text-[11px] font-medium text-muted">تومان</span></div>
          {o.discount_percent > 0 && <div className="text-xs font-medium text-ok">{num(o.discount_percent, 1)}٪ زیر نرخ</div>}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <Link
          to={`/s/${s.id}`}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-soft px-3 text-[13px] font-medium text-brand transition-colors hover:bg-[#dbe4f8]"
        >
          <ShoppingBag className="size-4" />
          {o.shop_products > 0 ? `مشاهده فروشگاه (${num(o.shop_products)} محصول)` : "مشاهده فروشگاه"}
          <ChevronLeft className="size-4" />
        </Link>
        <a href={telLink(s.phone)} className={cx("inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong px-3 text-[13px] transition-colors hover:bg-surface-2", !s.phone && "pointer-events-none opacity-40")}>
          <Phone className="size-4" /> تماس
        </a>
        <Directions
          lat={s.lat}
          lng={s.lng}
          name={s.name}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong px-3 text-[13px] transition-colors hover:bg-surface-2"
        />
        <Link to={`/report?store=${s.id}&product=${productId}`} className="mr-auto inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] text-danger transition-colors hover:bg-danger-soft">
          <ShieldAlert className="size-4" /> گزارش تخلف
        </Link>
      </div>
    </li>
  );
}


function TariffTable({ p }: { p: Detail }) {
  const rows = p.tariffs ?? [];
  return (
    <Card className="overflow-hidden">
      <div className="flex items-baseline justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="font-semibold">نرخ‌نامه خدمات</h2>
        <span className="text-xs text-muted">{num(rows.length)} خدمت · قیمت‌ها مصوب اتحادیه است</span>
      </div>
      {!rows.length ? <Empty title="هنوز نرخ‌نامه‌ای ثبت نشده است" /> : (
        <ol className="divide-y divide-line">
          {rows.map((t, i) => (
            <li key={t.id} className="flex items-start gap-3 px-4 py-2.5 text-sm">
              <span className="w-6 shrink-0 pt-0.5 text-center text-xs text-muted tabular">{num(i + 1)}</span>
              <span className="min-w-0 flex-1 leading-6">{t.title}</span>
              <b className="shrink-0 whitespace-nowrap tabular">{toman(t.price)}</b>
            </li>
          ))}
        </ol>
      )}
      <p className="border-t border-line px-4 py-3 text-xs leading-6 text-muted">
        اگر خدمتی را بیشتر از این تعرفه پرداخت کرده‌اید، <Link to={`/report?product=${p.id}`} className="text-brand underline">گزارش دهید</Link>.
      </p>
    </Card>
  );
}
