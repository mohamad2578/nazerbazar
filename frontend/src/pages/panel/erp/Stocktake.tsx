import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheck, Download, ShoppingBasket } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, PageHeader, Segmented, Stat, useToast } from "../../../components/ui";
import { api, download } from "../../../lib/api";
import { moneyCompact } from "../../../lib/erp";
import { num, toman } from "../../../lib/format";

type Sug = { id: number; name: string; stock: number; min_stock: number; sold_30d: number; cover_days: number | null; suggested_qty: number; unit_cost: number; estimate: number; supplier_name: string; urgency: "out" | "low" | "soon" };
type Row = { id: number; name: string; sku: string; shelf: string; stock: number | null; cost_price: number };

const URG: Record<string, { label: string; tone: "danger" | "warn" | "neutral" }> = { out: { label: "ناموجود", tone: "danger" }, low: { label: "زیر حد سفارش", tone: "warn" }, soon: { label: "به‌زودی تمام می‌شود", tone: "neutral" } };

/** پیشنهاد خرید (بر اساس سرعت فروش) و انبارگردانی (شمارش فیزیکی و ثبت اختلاف در دفتر انبار). */
export default function Stocktake() {
  const [tab, setTab] = useState<"reorder" | "count">("reorder");
  return (
    <div className="space-y-4">
      <PageHeader title="پیشنهاد خرید و انبارگردانی" subtitle="بدانید چه چیزی را چقدر سفارش دهید؛ موجودی واقعی قفسه را با سیستم یکی کنید." />
      <Segmented value={tab} onChange={setTab} options={[{ value: "reorder", label: "پیشنهاد خرید" }, { value: "count", label: "انبارگردانی" }]} />
      {tab === "reorder" ? <Reorder /> : <Count />}
    </div>
  );
}

function Reorder() {
  const q = useQuery({ queryKey: ["erp-reorder"], queryFn: () => api.get<{ results: Sug[]; estimate: number }>("/erp/reorder/") });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const rows = q.data!.results;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Stat label="کالای نیازمند خرید" value={num(rows.length)} tone={rows.length ? "warn" : "ok"} icon={<ShoppingBasket className="size-4" />} />
        <Stat label="برآورد هزینه خرید" value={moneyCompact(q.data!.estimate)} sub="به قیمت تمام‌شده فعلی" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">مقدار پیشنهادی = نیاز ۳۰ روز آینده (بر اساس فروش ۳۰ روز گذشته) منهای موجودی. کالاهای بدون سابقه فروش فقط با حد سفارش مجدد سنجیده می‌شوند.</p>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" icon={<Download className="size-4" />} onClick={() => download("/erp/insights/export/reorder/", "reorder.csv")}>اکسل</Button>
          <Link to="/panel/erp/purchases"><Button size="sm">ثبت فاکتور خرید</Button></Link>
        </div>
      </div>
      {!rows.length ? <Card><Empty title="فعلا خریدی لازم نیست" icon={<ShoppingBasket className="size-7" />}>موجودی همه کالاها بالاتر از حد سفارش و پوشش ۱۴ روز است.</Empty></Card> : (
        <div className="space-y-2">
          {rows.map((r) => (
            <Card key={r.id} className="p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2"><b>{r.name}</b><Badge tone={URG[r.urgency].tone}>{URG[r.urgency].label}</Badge></div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted">
                    <span>موجودی {num(r.stock)}</span><span>فروش ۳۰ روز {num(r.sold_30d)}</span>
                    <span>پوشش {r.cover_days == null ? "نامشخص" : `${num(r.cover_days)} روز`}</span>{r.supplier_name && <span>تامین‌کننده قبلی: {r.supplier_name}</span>}
                  </div>
                </div>
                <div className="shrink-0 text-left"><b className="tabular text-brand">{num(r.suggested_qty)} عدد</b><div className="text-xs text-muted">≈ {toman(r.estimate)}</div></div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function Count() {
  const qc = useQueryClient();
  const toast = useToast();
  const [note, setNote] = useState("");
  const [counts, setCounts] = useState<Record<number, string>>({});
  const list = useQuery({ queryKey: ["erp-inventory", "", ""], queryFn: () => api.get<{ results: Row[] }>("/erp/inventory/", { q: "", status: "" }) });
  const rows = (list.data?.results ?? []).filter((r) => r.stock != null);
  const changed = rows.filter((r) => counts[r.id] !== undefined && counts[r.id] !== "" && Number(counts[r.id]) !== r.stock);
  const diffValue = changed.reduce((s, r) => s + (Number(counts[r.id]) - (r.stock ?? 0)) * r.cost_price, 0);
  const submit = useMutation({
    mutationFn: () => api.post<{ changed: number; shortage_value: number; surplus_value: number }>("/erp/stocktake/", {
      note: note || "انبارگردانی", counts: changed.map((r) => ({ product: r.id, counted: Number(counts[r.id]) })),
    }),
    onSuccess: (r) => {
      toast(`${num(r.changed)} کالا اصلاح شد (کسری ${toman(r.shortage_value)}، اضافی ${toman(r.surplus_value)})`);
      setCounts({}); setNote("");
      for (const k of ["erp-inventory", "erp-reorder", "erp-dash", "erp-movements"]) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  if (list.isLoading) return <Loading />;
  if (list.error) return <ErrorBox error={list.error} />;
  if (!rows.length) return <Card><Empty title="کالایی با موجودی ثبت‌شده نیست" icon={<ClipboardCheck className="size-7" />}>کالاهای «نامحدود» انبارگردانی نمی‌شوند.</Empty></Card>;
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">تعداد شمارش‌شده‌ی هر کالا را بنویسید (خالی = بدون تغییر). فقط ردیف‌هایی که با سیستم اختلاف دارند ثبت و در دفتر انبار با نوع «تعدیل» نوشته می‌شوند.</p>
      <Card className="divide-y divide-line">
        {rows.map((r) => {
          const v = counts[r.id];
          const diff = v !== undefined && v !== "" ? Number(v) - (r.stock ?? 0) : 0;
          return (
            <div key={r.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0"><div className="truncate text-sm font-medium">{r.name}</div><div className="text-xs text-muted">{[r.shelf && `قفسه ${r.shelf}`, r.sku].filter(Boolean).join(" · ")}</div></div>
              <div className="flex shrink-0 items-center gap-3"><span className="text-xs text-muted">سیستم: <b className="tabular text-ink">{num(r.stock ?? 0)}</b></span>
                <Input value={v ?? ""} onChange={(e) => setCounts({ ...counts, [r.id]: e.target.value.replace(/[^0-9۰-۹]/g, "").replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))) })}
                  inputMode="numeric" dir="ltr" placeholder="شمارش" className="w-24 text-left" />
                <span className={`w-12 text-xs tabular ${diff < 0 ? "text-danger" : diff > 0 ? "text-ok" : "text-muted"}`} dir="ltr">{diff ? (diff > 0 ? "+" : "") + num(diff) : ""}</span></div>
            </div>
          );
        })}
      </Card>
      <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="توضیح (مثلا انبارگردانی پایان آبان)" />
      <div className="sticky bottom-20 rounded-xl border border-line bg-surface p-3 shadow-lg lg:bottom-4">
        <div className="mb-2 flex items-center justify-between text-sm"><span>{num(changed.length)} کالا با اختلاف</span>
          <span className={diffValue < 0 ? "text-danger" : "text-ok"}>{diffValue < 0 ? "کسری" : "اضافی"} {toman(Math.abs(diffValue))}</span></div>
        <Button className="w-full" disabled={!changed.length} loading={submit.isPending} onClick={() => confirm(`${num(changed.length)} کالا اصلاح شود؟ این کار برگشت‌پذیر نیست (فقط با تعدیل جدید).`) && submit.mutate()}>ثبت انبارگردانی</Button>
      </div>
    </div>
  );
}
