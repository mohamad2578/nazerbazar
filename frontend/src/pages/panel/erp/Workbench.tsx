import { useQuery } from "@tanstack/react-query";
import { Bell, BellOff, Boxes, Calculator, PackageCheck, ShoppingCart, Truck } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Card, ErrorBox, Loading, PageHeader, Stat } from "../../../components/ui";
import { api } from "../../../lib/api";
import { useAuth } from "../../../lib/auth";
import { moneyCompact } from "../../../lib/erp";
import { num } from "../../../lib/format";
import { UNIT_LABEL, unitOf } from "../../../lib/units";

type Bench = {
  unit: string; unit_display: string; is_head: boolean; store_name: string;
  sales?: { new_orders: number; open_orders: number; today_orders: number; today_revenue: number; need_pricing: number; no_consumer_price: number };
  warehouse?: { to_prepare: number; preparing: number; ready: number; on_road: number; low_stock: number; out_of_stock: number; expired: number; expiring_soon: number };
  purchasing?: { low_stock: number; out_of_stock: number; reorder_items: number; expired: number; expiring_soon: number; payables: number };
  accounting?: { unchecked_invoices: number; unchecked_amount: number; payables: number; cash_with_couriers: number; month_revenue: number | null; month_profit: number | null };
};

/** بوق کوتاه با WebAudio برای سفارش تازه (بدون فایل صوتی). */
function beep() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.2); g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.2 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.2 + 0.18);
      o.start(ctx.currentTime + i * 0.2); o.stop(ctx.currentTime + i * 0.2 + 0.2);
    });
    setTimeout(() => ctx.close(), 800);
  } catch { /* مرورگر اجازه صدا نداد */ }
}

function Section({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-muted">{icon}{title}</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{children}</div>
    </section>
  );
}

const L = ({ to, children }: { to: string; children: ReactNode }) => <Link to={to} className="block rounded-2xl transition hover:ring-2 hover:ring-brand/30">{children}</Link>;

/** میزکار هر واحد: شمارنده‌ی کارهای معوق؛ هر ۳۰ ثانیه تازه می‌شود و با رسیدن کار جدید بوق می‌زند. */
export default function Workbench() {
  const { user } = useAuth();
  const me = unitOf(user);
  const [sound, setSound] = useState(() => localStorage.getItem("nb_bench_sound") !== "0");
  const q = useQuery({ queryKey: ["workbench"], queryFn: () => api.get<Bench>("/erp/workbench/"), refetchInterval: 30_000 });
  const d = q.data;
  const watch = (d?.sales?.new_orders ?? 0) + (d?.warehouse?.to_prepare ?? 0);
  const prev = useRef<number | null>(null);
  useEffect(() => {
    if (!d) return;
    if (prev.current !== null && watch > prev.current && sound) beep();
    prev.current = watch;
  }, [watch, d, sound]);
  const toggle = () => { const v = !sound; setSound(v); localStorage.setItem("nb_bench_sound", v ? "1" : "0"); if (v) beep(); };

  return (
    <div className="space-y-6">
      <PageHeader
        title={`میزکار — ${me ? UNIT_LABEL[me] : ""}`}
        subtitle={d ? `${d.store_name}${d.is_head ? " · سرپرست واحد" : ""}` : undefined}
        actions={
          <button onClick={toggle} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs text-muted" title="صدای اعلان سفارش جدید">
            {sound ? <Bell className="size-4 text-brand" /> : <BellOff className="size-4" />} {sound ? "صدا روشن" : "صدا خاموش"}
          </button>
        }
      />
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : d && (
        <>
          {d.sales && (
            <Section title="فروش" icon={<ShoppingCart className="size-4" />}>
              <L to="/panel/orders"><Stat label="سفارش در انتظار تایید" value={num(d.sales.new_orders)} tone={d.sales.new_orders ? "warn" : "ok"} sub="تایید → ارسال به انبار" /></L>
              <L to="/panel/orders"><Stat label="سفارش در جریان" value={num(d.sales.open_orders)} /></L>
              <Stat label="سفارش‌های امروز" value={num(d.sales.today_orders)} sub={moneyCompact(d.sales.today_revenue)} />
              <L to="/panel/erp/inventory?status=unpriced"><Stat label="کالای منتظر قیمت‌گذاری" value={num(d.sales.need_pricing)} tone={d.sales.need_pricing ? "warn" : "ok"} sub={`${num(d.sales.no_consumer_price)} کالا بدون قیمت مصرف‌کننده`} /></L>
            </Section>
          )}
          {d.warehouse && (
            <Section title="انبار" icon={<PackageCheck className="size-4" />}>
              <L to="/panel/orders"><Stat label="آماده‌سازی نشده" value={num(d.warehouse.to_prepare)} tone={d.warehouse.to_prepare ? "warn" : "ok"} sub="تاییدشده توسط فروش" /></L>
              <L to="/panel/orders"><Stat label="در حال آماده‌سازی" value={num(d.warehouse.preparing)} /></L>
              <L to="/panel/couriers"><Stat label="آماده تحویل به پیک" value={num(d.warehouse.ready)} tone={d.warehouse.ready ? "warn" : "ok"} /></L>
              <Stat label="در مسیر" value={num(d.warehouse.on_road)} />
              <L to="/panel/erp/inventory"><Stat label="کمبود / ناموجود" value={`${num(d.warehouse.low_stock)} / ${num(d.warehouse.out_of_stock)}`} tone={d.warehouse.low_stock + d.warehouse.out_of_stock ? "warn" : "ok"} /></L>
              <L to="/panel/erp/expiry"><Stat label="منقضی / نزدیک انقضا" value={`${num(d.warehouse.expired)} / ${num(d.warehouse.expiring_soon)}`} tone={d.warehouse.expired ? "danger" : d.warehouse.expiring_soon ? "warn" : "ok"} /></L>
            </Section>
          )}
          {d.purchasing && (
            <Section title="خرید و تامین" icon={<Truck className="size-4" />}>
              <L to="/panel/erp/stocktake"><Stat label="کالای نیازمند خرید" value={num(d.purchasing.reorder_items)} tone={d.purchasing.reorder_items ? "warn" : "ok"} /></L>
              <L to="/panel/erp/inventory"><Stat label="کمبود / ناموجود" value={`${num(d.purchasing.low_stock)} / ${num(d.purchasing.out_of_stock)}`} tone={d.purchasing.low_stock + d.purchasing.out_of_stock ? "warn" : "ok"} /></L>
              <L to="/panel/erp/expiry"><Stat label="منقضی / نزدیک انقضا" value={`${num(d.purchasing.expired)} / ${num(d.purchasing.expiring_soon)}`} tone={d.purchasing.expired ? "danger" : d.purchasing.expiring_soon ? "warn" : "ok"} /></L>
              <L to="/panel/erp/purchases"><Stat label="بدهی به تامین‌کنندگان" value={moneyCompact(d.purchasing.payables)} /></L>
            </Section>
          )}
          {d.accounting && (
            <Section title="حسابداری و مالی" icon={<Calculator className="size-4" />}>
              <L to="/panel/erp/finance-review"><Stat label="فاکتور در انتظار بررسی" value={num(d.accounting.unchecked_invoices)} tone={d.accounting.unchecked_invoices ? "warn" : "ok"} sub={moneyCompact(d.accounting.unchecked_amount)} /></L>
              <Stat label="فروش این ماه (تحویل‌شده)" value={d.accounting.month_revenue != null ? moneyCompact(d.accounting.month_revenue) : "—"} sub="فقط سفارش‌های تحویل‌شده، بدون مالیات و ارسال" />
              <Stat label="سود خالص این ماه" value={d.accounting.month_profit != null ? moneyCompact(d.accounting.month_profit) : "—"} tone={(d.accounting.month_profit ?? 0) < 0 ? "danger" : "ok"} />
              <L to="/panel/erp/purchases"><Stat label="بدهی به تامین‌کنندگان" value={moneyCompact(d.accounting.payables)} /></L>
              <L to="/panel/couriers"><Stat label="وجه نقد نزد پیک‌ها" value={moneyCompact(d.accounting.cash_with_couriers)} /></L>
            </Section>
          )}
          {d.unit === "manager" && (
            <Card className="p-4 text-sm text-muted"><Boxes className="ml-1 inline size-4" /> شما مدیر فروشگاه هستید و همه‌ی بخش‌ها را می‌بینید. اعضای هر واحد را از «واحدها و کارکنان» تعیین کنید.</Card>
          )}
        </>
      )}
    </div>
  );
}
