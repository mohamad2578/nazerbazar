import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight, Download } from "lucide-react";
import { useState, type ReactNode } from "react";
import { BarsChart } from "../../../components/charts";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, PageHeader, Segmented, Stat } from "../../../components/ui";
import { api, download } from "../../../lib/api";
import { isoDaysAgo, moneyCompact, todayIso } from "../../../lib/erp";
import { date, num, toman } from "../../../lib/format";

type Tab = "overview" | "products" | "finance" | "couriers";
type Cmp = { key: string; current: number; previous: number; change: number | null };
type Overview = {
  compare: { previous_from: string; previous_to: string; rows: Cmp[] };
  time: { hours: { hour: number; orders: number }[]; weekdays: { day: string; orders: number; total: number }[] };
  categories: { cat: string; qty: number; revenue: number; profit: number; margin: number }[];
  cancellations: { orders: number; canceled: number; rate: number; lost_revenue: number; reasons: { reason: string; count: number }[] };
  coupons: { id: number; code: string; uses: number; discount: number; sales: number }[];
  customers: { active: number; new: number; returning: number };
};
type ProductsA = {
  items: { name: string; qty: number; revenue: number; cost: number; profit: number; margin: number; share: number; abc: string }[];
  abc_counts: Record<string, number>; dead_stock: { id: number; name: string; stock: number; value: number }[]; dead_stock_value: number;
  low_margin: { name: string; margin: number; revenue: number }[];
};
type Tax = { taxable_sales: number; collected: number; input_tax: number; payable: number };
type Aging = { total: number; buckets: Record<string, number>; suppliers: { id: number; name: string; phone: string; balance: number; oldest_days: number; buckets: Record<string, number> }[] };
type Courier = { id: number; name: string; is_active: boolean; deliveries: number; failed: number; success_rate: number | null; avg_delivery_min: number | null; avg_pickup_wait_min: number | null; fees: number; sales: number; cash_on_hand: number; fee_due: number };

const LABEL: Record<string, string> = { orders: "تعداد سفارش", revenue: "درآمد کالا", gross_profit: "سود ناخالص", net_profit: "سود خالص", avg_order: "میانگین سفارش", expenses: "هزینه‌ها", purchases: "خرید از تامین‌کنندگان" };
const MONEY = new Set(["revenue", "gross_profit", "net_profit", "avg_order", "expenses", "purchases"]);
// برای هزینه و خرید، افزایش بد (قرمز) و کاهش خوب است
const INVERSE = new Set(["expenses", "purchases"]);

const Th = ({ children }: { children: ReactNode }) => <th className="px-3 py-2 text-right font-medium">{children}</th>;
const Table = ({ head, children }: { head: ReactNode[]; children: ReactNode }) => (
  <Card className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm"><thead className="bg-surface-2 text-xs text-muted"><tr>{head.map((h, i) => <Th key={i}>{h}</Th>)}</tr></thead>
    <tbody className="divide-y divide-line">{children}</tbody></table></Card>
);
const Td = ({ children, bold }: { children: ReactNode; bold?: boolean }) => <td className={`px-3 py-2 tabular ${bold ? "font-semibold" : ""}`}>{children}</td>;

/** گزارش‌های تحلیلی: مقایسه با دوره قبل، ساعت و روز پرفروش، دسته‌ها، لغوها، ABC، کالای راکد، مالیات، سررسید بدهی و عملکرد پیک. */
export default function Insights() {
  const [tab, setTab] = useState<Tab>("overview");
  const [preset, setPreset] = useState("30");
  const [from, setFrom] = useState(isoDaysAgo(29));
  const [to, setTo] = useState(todayIso());
  const pick = (v: string) => { setPreset(v); if (v !== "custom") { setFrom(isoDaysAgo(Number(v) - 1)); setTo(todayIso()); } };
  return (
    <div className="space-y-4">
      <PageHeader title="تحلیل و گزارش‌های مدیریتی" subtitle="تصمیم بگیرید چه چیزی بخرید، چه ساعتی پیک بیشتر لازم است و کدام مشتری یا کالا ارزش بیشتری دارد." />
      <Segmented value={tab} onChange={setTab} options={[{ value: "overview", label: "نمای کلی" }, { value: "products", label: "کالاها" }, { value: "finance", label: "مالیات و بدهی" }, { value: "couriers", label: "پیک‌ها" }]} />
      {tab !== "finance" && (<>
        <Segmented value={preset} onChange={pick} options={[{ value: "7", label: "۷ روز" }, { value: "30", label: "۳۰ روز" }, { value: "90", label: "۹۰ روز" }, { value: "custom", label: "بازه دلخواه" }]} />
        {preset === "custom" && <div className="grid gap-3 sm:grid-cols-2"><Field label="از"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} dir="ltr" /></Field><Field label="تا"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} dir="ltr" /></Field></div>}
      </>)}
      {tab === "overview" && <OverviewTab from={from} to={to} />}
      {tab === "products" && <ProductsTab from={from} to={to} />}
      {tab === "finance" && <FinanceTab />}
      {tab === "couriers" && <CouriersTab from={from} to={to} />}
    </div>
  );
}

function OverviewTab({ from, to }: { from: string; to: string }) {
  const q = useQuery({ queryKey: ["erp-ins-overview", from, to], queryFn: () => api.get<Overview>("/erp/insights/overview/", { from, to }) });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data!;
  const peak = [...d.time.hours].sort((a, b) => b.orders - a.orders)[0];
  const hours = d.time.hours.map((h) => ({ ...h, label: String(h.hour) }));
  return (
    <div className="space-y-4">
      <Card className="overflow-hidden">
        <div className="border-b border-line bg-surface-2 px-4 py-2.5 text-sm font-semibold">مقایسه با دوره قبل <span className="font-normal text-muted">({date(d.compare.previous_from)} تا {date(d.compare.previous_to)})</span></div>
        <div className="divide-y divide-line text-sm">
          {d.compare.rows.map((r) => {
            const money = MONEY.has(r.key);
            const f = (v: number) => (money ? toman(v) : num(v));
            const good = r.change == null ? null : INVERSE.has(r.key) ? r.change <= 0 : r.change >= 0;
            return (
              <div key={r.key} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span>{LABEL[r.key]}</span>
                <span className="flex items-center gap-3"><span className="text-xs text-muted tabular">{f(r.previous)}</span><b className="tabular">{f(r.current)}</b>
                  <span className={`inline-flex w-16 items-center justify-end gap-0.5 text-xs ${good == null ? "text-muted" : good ? "text-ok" : "text-danger"}`}>
                    {r.change == null ? "—" : <>{r.change >= 0 ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}{num(Math.abs(r.change), 1)}٪</>}</span></span>
              </div>
            );
          })}
        </div>
      </Card>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="مشتری فعال در بازه" value={num(d.customers.active)} />
        <Stat label="مشتری جدید / مجدد" value={`${num(d.customers.new)} / ${num(d.customers.returning)}`} tone="ok" />
        <Stat label="نرخ لغو سفارش" value={`${num(d.cancellations.rate, 1)}٪`} sub={`${num(d.cancellations.canceled)} از ${num(d.cancellations.orders)}`} tone={d.cancellations.rate > 10 ? "warn" : "ok"} />
        <Stat label="فروش ازدست‌رفته (لغو)" value={moneyCompact(d.cancellations.lost_revenue)} tone={d.cancellations.lost_revenue ? "warn" : "ok"} />
      </div>
      <Card className="p-4">
        <div className="mb-1 text-sm font-semibold">سفارش‌ها در ساعت‌های شبانه‌روز</div>
        {peak && peak.orders > 0 && <p className="mb-2 text-xs text-muted">شلوغ‌ترین ساعت: {num(peak.hour)} تا {num(peak.hour + 1)} ({num(peak.orders)} سفارش) — همین ساعت‌ها پیک و نیروی آماده‌سازی بیشتری بگذارید.</p>}
        <BarsChart data={hours} x="label" series={[{ key: "orders", label: "سفارش" }]} height={200} />
      </Card>
      <Card className="p-4">
        <div className="mb-2 text-sm font-semibold">سفارش‌ها در روزهای هفته</div>
        <BarsChart data={d.time.weekdays} x="day" series={[{ key: "orders", label: "سفارش" }]} height={200} />
      </Card>
      <div>
        <div className="mb-2 text-sm font-semibold">فروش و سود به تفکیک دسته</div>
        {!d.categories.length ? <Card><Empty title="در این بازه فروشی نبوده" /></Card> : (
          <Table head={["دسته", "تعداد", "درآمد", "سود", "حاشیه"]}>
            {d.categories.map((c) => <tr key={c.cat}><Td bold>{c.cat}</Td><Td>{num(c.qty)}</Td><Td>{toman(c.revenue)}</Td><Td>{toman(c.profit)}</Td><Td>{num(c.margin, 1)}٪</Td></tr>)}
          </Table>
        )}
      </div>
      {d.cancellations.reasons.length > 0 && (
        <div><div className="mb-2 text-sm font-semibold">دلیل لغو سفارش‌ها</div>
          <Card className="divide-y divide-line text-sm">{d.cancellations.reasons.map((r) => <div key={r.reason} className="flex justify-between px-4 py-2"><span>{r.reason}</span><b className="tabular">{num(r.count)}</b></div>)}</Card></div>
      )}
      {d.coupons.length > 0 && (
        <div><div className="mb-2 text-sm font-semibold">عملکرد کدهای تخفیف</div>
          <Table head={["کد", "استفاده", "تخفیف داده‌شده", "فروش با کد"]}>
            {d.coupons.map((c) => <tr key={c.id}><Td bold><span dir="ltr" className="font-mono">{c.code}</span></Td><Td>{num(c.uses)}</Td><Td>{toman(c.discount)}</Td><Td>{toman(c.sales)}</Td></tr>)}
          </Table></div>
      )}
    </div>
  );
}

const ABC_TONE: Record<string, "ok" | "warn" | "neutral"> = { A: "ok", B: "warn", C: "neutral" };

function ProductsTab({ from, to }: { from: string; to: string }) {
  const q = useQuery({ queryKey: ["erp-ins-products", from, to], queryFn: () => api.get<ProductsA>("/erp/insights/products/", { from, to }) });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data!;
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><Button size="sm" variant="secondary" icon={<Download className="size-4" />} onClick={() => download(`/erp/insights/export/products/?from=${from}&to=${to}`, "products.csv")}>خروجی اکسل</Button></div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="کالاهای رده A (۸۰٪ درآمد)" value={num(d.abc_counts.A)} tone="ok" /><Stat label="رده B" value={num(d.abc_counts.B)} /><Stat label="رده C (کم‌فروش)" value={num(d.abc_counts.C)} />
        <Stat label="ارزش کالای راکد" value={moneyCompact(d.dead_stock_value)} sub="موجودی بدون فروش ۶۰ روز" tone={d.dead_stock_value ? "warn" : "ok"} />
      </div>
      <div>
        <div className="mb-1 text-sm font-semibold">تحلیل ABC و سودآوری کالاها</div>
        <p className="mb-2 text-xs text-muted">رده A کالاهایی‌اند که بیشترین درآمد را می‌سازند؛ همیشه موجود نگهشان دارید. رده C را کمتر انبار کنید.</p>
        {!d.items.length ? <Card><Empty title="در این بازه فروشی نبوده" /></Card> : (
          <Table head={["کالا", "رده", "تعداد", "درآمد", "سود", "حاشیه", "سهم"]}>
            {d.items.map((r) => (
              <tr key={r.name}><Td bold>{r.name}</Td><Td><Badge tone={ABC_TONE[r.abc]}>{r.abc}</Badge></Td><Td>{num(r.qty)}</Td><Td>{toman(r.revenue)}</Td><Td>{toman(r.profit)}</Td>
                <Td><span className={r.margin < 10 ? "text-danger" : ""}>{num(r.margin, 1)}٪</span></Td><Td>{num(r.share, 1)}٪</Td></tr>
            ))}
          </Table>
        )}
      </div>
      {d.low_margin.length > 0 && <Card className="border-warn/40 bg-warn-soft/30 p-4 text-sm"><b>حاشیه سود کمتر از ۱۰٪:</b> {d.low_margin.map((r) => `${r.name} (${num(r.margin, 1)}٪)`).join("، ")} — قیمت فروش یا قیمت خرید را بازنگری کنید.</Card>}
      <div>
        <div className="mb-1 text-sm font-semibold">کالای راکد</div>
        <p className="mb-2 text-xs text-muted">موجودی دارند ولی ۶۰ روز است نفروخته‌اند؛ تخفیف، بسته پیشنهادی یا کد تخفیف برایشان بگذارید.</p>
        {!d.dead_stock.length ? <Card><Empty title="کالای راکدی نداریم" /></Card> : (
          <Table head={["کالا", "موجودی", "ارزش (تمام‌شده)"]}>{d.dead_stock.map((r) => <tr key={r.id}><Td bold>{r.name}</Td><Td>{num(r.stock)}</Td><Td>{toman(r.value)}</Td></tr>)}</Table>
        )}
      </div>
    </div>
  );
}

const AGE: [string, string][] = [["0-30", "۰ تا ۳۰ روز"], ["31-60", "۳۱ تا ۶۰"], ["61-90", "۶۱ تا ۹۰"], ["90+", "بیش از ۹۰"]];

function FinanceTab() {
  const [from, setFrom] = useState(isoDaysAgo(29));
  const [to, setTo] = useState(todayIso());
  const tax = useQuery({ queryKey: ["erp-ins-tax", from, to], queryFn: () => api.get<Tax>("/erp/insights/tax/", { from, to }) });
  const aging = useQuery({ queryKey: ["erp-ins-aging"], queryFn: () => api.get<Aging>("/erp/insights/aging/") });
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-2 text-sm font-semibold">مالیات بر ارزش افزوده</div>
        <div className="mb-3 grid gap-3 sm:grid-cols-2"><Field label="از"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} dir="ltr" /></Field><Field label="تا"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} dir="ltr" /></Field></div>
        {tax.isLoading ? <Loading /> : tax.error ? <ErrorBox error={tax.error} /> : tax.data && (
          <Card className="divide-y divide-line text-sm">
            <Row label="فروش مشمول مالیات (کالاها)" v={toman(tax.data.taxable_sales)} />
            <Row label="مالیات فروش دریافت‌شده از مشتریان" v={toman(tax.data.collected)} />
            <Row label="مالیات خرید (فاکتورهای تامین‌کنندگان)" v={`−${toman(tax.data.input_tax)}`} />
            <Row label="مالیات قابل پرداخت (برآورد)" v={toman(tax.data.payable)} bold />
          </Card>
        )}
        <p className="mt-1 text-xs text-muted">برآورد داخلی برای کمک به حسابدار؛ اظهارنامه رسمی را حسابدار تنظیم کند.</p>
      </div>
      <div>
        <div className="mb-2 flex items-center justify-between"><span className="text-sm font-semibold">سررسید بدهی به تامین‌کنندگان</span>
          <Button size="sm" variant="secondary" icon={<Download className="size-4" />} onClick={() => download("/erp/insights/export/aging/", "aging.csv")}>اکسل</Button></div>
        {aging.isLoading ? <Loading /> : aging.error ? <ErrorBox error={aging.error} /> : aging.data && (<>
          <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label="کل بدهی" value={moneyCompact(aging.data.total)} tone={aging.data.total ? "warn" : "ok"} />
            {AGE.map(([k, l]) => <Stat key={k} label={l} value={moneyCompact(aging.data!.buckets[k] ?? 0)} tone={k === "90+" && aging.data!.buckets[k] ? "danger" : undefined} />)}
          </div>
          {!aging.data.suppliers.length ? <Card><Empty title="بدهی بازی نداریم" /></Card> : (
            <Table head={["تامین‌کننده", "مانده", "قدیمی‌ترین", ...AGE.map(([, l]) => l)]}>
              {aging.data.suppliers.map((s) => (
                <tr key={s.id}><Td bold>{s.name}</Td><Td>{toman(s.balance)}</Td><Td><span className={s.oldest_days > 60 ? "text-danger" : ""}>{num(s.oldest_days)} روز</span></Td>
                  {AGE.map(([k]) => <Td key={k}>{s.buckets[k] ? moneyCompact(s.buckets[k]) : "—"}</Td>)}</tr>
              ))}
            </Table>
          )}
        </>)}
      </div>
    </div>
  );
}

const Row = ({ label, v, bold }: { label: string; v: string; bold?: boolean }) => (
  <div className={`flex items-center justify-between px-4 py-2.5 ${bold ? "bg-surface-2 font-bold" : ""}`}><span>{label}</span><span className="tabular">{v}</span></div>
);

function CouriersTab({ from, to }: { from: string; to: string }) {
  const q = useQuery({ queryKey: ["erp-ins-couriers", from, to], queryFn: () => api.get<{ results: Courier[] }>("/erp/insights/couriers/", { from, to }) });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const rows = q.data?.results ?? [];
  if (!rows.length) return <Card><Empty title="پیکی تعریف نشده">از بخش «مدیریت پیک» پیک اضافه کنید.</Empty></Card>;
  const min = (v: number | null) => (v == null ? "—" : `${num(v)} دقیقه`);
  return (
    <div className="space-y-3">
      <Table head={["پیک", "تحویل", "ناموفق", "موفقیت", "میانگین تحویل", "انتظار تحویل‌گیری", "کارمزد", "وجه نقد دردست", "کارمزد پرداخت‌نشده"]}>
        {rows.map((r) => (
          <tr key={r.id}><Td bold>{r.name}{!r.is_active && <Badge className="mr-1">غیرفعال</Badge>}</Td><Td>{num(r.deliveries)}</Td><Td><span className={r.failed ? "text-danger" : ""}>{num(r.failed)}</span></Td>
            <Td>{r.success_rate == null ? "—" : `${num(r.success_rate, 1)}٪`}</Td><Td>{min(r.avg_delivery_min)}</Td><Td>{min(r.avg_pickup_wait_min)}</Td>
            <Td>{toman(r.fees)}</Td><Td><span className={r.cash_on_hand ? "text-warn" : ""}>{toman(r.cash_on_hand)}</span></Td><Td>{toman(r.fee_due)}</Td></tr>
        ))}
      </Table>
      <p className="text-xs text-muted">میانگین تحویل = از تحویل‌گرفتن سفارش از فروشگاه تا تحویل به مشتری. انتظار تحویل‌گیری = از ارجاع تا رسیدن پیک به فروشگاه.</p>
    </div>
  );
}
