import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Phone, Search, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, PageHeader, Select, Sheet, Stat, Textarea, useToast } from "../../../components/ui";
import { api, download } from "../../../lib/api";
import { moneyCompact } from "../../../lib/erp";
import { date, dateTime, num, toman } from "../../../lib/format";

type Row = {
  id: number; name: string; phone: string; orders: number; delivered: number; spent: number; avg_order: number; first_order: string; last_order: string;
  days_since_last: number; canceled: number; segment: string; note: string; tags: string[];
};
type Resp = {
  summary: { customers: number; new_in_period: number; repeat_customers: number; repeat_rate: number; lifetime_value: number; segments: Record<string, number> };
  count: number; results: Row[]; segments: Record<string, string>;
};
type Detail = Row & { since: string | null; orders_list: { code: string; status: string; status_display: string; total: number; payment_method: string; created_at: string; coupon_code: string }[]; top_products: { name: string; qty: number; n: number }[]; addresses: string[] };

const TONE: Record<string, "ok" | "warn" | "danger" | "brand" | "neutral"> = { vip: "brand", loyal: "ok", new: "ok", active: "neutral", at_risk: "warn", lost: "danger" };
const SEG_HINT: Record<string, string> = {
  vip: "۵ خرید تحویل‌شده یا بیشتر و خرید در ۶۰ روز اخیر", loyal: "۲ خرید یا بیشتر و خرید در ۶۰ روز اخیر", new: "یک خرید در ۳۰ روز اخیر",
  active: "خرید اخیر، بدون بخش خاص", at_risk: "آخرین خرید ۴۵ تا ۹۰ روز پیش؛ یادآوری یا کد تخفیف بفرستید", lost: "بیش از ۹۰ روز خرید نکرده",
};

/** مشتریان فروشگاه ویژه (CRM): بخش‌بندی، ارزش خرید، یادداشت و برچسب، فهرست مشتریان نیازمند یادآوری. */
export default function Customers() {
  const [q, setQ] = useState("");
  const [seg, setSeg] = useState("");
  const [sort, setSort] = useState("spent");
  const [sel, setSel] = useState<number | null>(null);
  const list = useQuery({ queryKey: ["erp-customers", q, seg, sort], queryFn: () => api.get<Resp>("/erp/customers/", { q, segment: seg, sort, limit: 100 }) });
  const sm = list.data?.summary;
  const names = list.data?.segments ?? {};
  return (
    <div className="space-y-4">
      <PageHeader title="مشتریان" subtitle="چه کسانی از شما می‌خرند، چقدر و آخرین بار کی؛ مشتریان در حال ریزش را زودتر پیدا کنید."
        actions={<Button size="sm" variant="secondary" icon={<Download className="size-4" />} onClick={() => download(`/erp/insights/export/customers/?segment=${seg}&q=${encodeURIComponent(q)}&sort=${sort}`, "customers.csv")}>خروجی اکسل</Button>} />
      {sm && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="کل مشتریان" value={num(sm.customers)} sub={`${num(sm.new_in_period)} مشتری جدید در ۳۰ روز`} />
          <Stat label="مشتری وفادار (خرید مجدد)" value={`${num(sm.repeat_rate, 1)}٪`} sub={`${num(sm.repeat_customers)} نفر`} tone="ok" />
          <Stat label="ارزش هر مشتری (میانگین)" value={moneyCompact(sm.lifetime_value)} />
          <Stat label="در معرض ریزش / ازدست‌رفته" value={`${num(sm.segments.at_risk)} / ${num(sm.segments.lost)}`} tone={sm.segments.at_risk ? "warn" : "ok"} />
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        <button onClick={() => setSeg("")} className={`rounded-full border px-3 py-1 text-xs ${seg === "" ? "border-brand bg-brand-soft text-brand" : "border-line text-muted"}`}>همه</button>
        {Object.entries(names).map(([k, l]) => (
          <button key={k} onClick={() => setSeg(k)} title={SEG_HINT[k]} className={`rounded-full border px-3 py-1 text-xs ${seg === k ? "border-brand bg-brand-soft text-brand" : "border-line text-muted"}`}>
            {l} {sm ? `(${num(sm.segments[k] ?? 0)})` : ""}
          </button>
        ))}
      </div>
      {seg && <p className="text-xs text-muted">{SEG_HINT[seg]}</p>}
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative sm:w-72">
          <Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="نام، موبایل یا برچسب" className="pr-9" />
        </div>
        <Select value={sort} onChange={(e) => setSort(e.target.value)} className="sm:mr-auto sm:w-48">
          <option value="spent">بیشترین خرید</option><option value="orders">بیشترین سفارش</option><option value="last">آخرین خرید</option><option value="first">جدیدترین مشتری</option>
        </Select>
      </div>
      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !list.data?.results.length ? (
        <Card><Empty title="مشتری‌ای پیدا نشد" icon={<Users className="size-7" />}>بعد از اولین سفارش، مشتریان اینجا ظاهر می‌شوند.</Empty></Card>
      ) : (
        <div className="space-y-2">
          {list.data.results.map((r) => (
            <Card key={r.id} className="cursor-pointer p-3 hover:border-brand/40" onClick={() => setSel(r.id)}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2"><b className="truncate">{r.name || "—"}</b><Badge tone={TONE[r.segment]}>{names[r.segment]}</Badge>
                    {r.tags.map((t) => <Badge key={t}>{t}</Badge>)}</div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted">
                    <span dir="ltr">{r.phone}</span><span>{num(r.orders)} سفارش</span><span>آخرین خرید {num(r.days_since_last)} روز پیش</span>
                    {r.canceled > 0 && <span className="text-danger">{num(r.canceled)} لغو</span>}
                  </div>
                </div>
                <div className="shrink-0 text-left"><b className="tabular">{toman(r.spent)}</b><div className="text-xs text-muted">میانگین {moneyCompact(r.avg_order)}</div></div>
              </div>
            </Card>
          ))}
          {list.data.count > list.data.results.length && <p className="text-center text-xs text-muted">{num(list.data.count - list.data.results.length)} مشتری دیگر؛ با جستجو یا اکسل ببینید.</p>}
        </div>
      )}
      {sel != null && <CustomerSheet id={sel} onClose={() => setSel(null)} />}
    </div>
  );
}

function CustomerSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const d = useQuery({ queryKey: ["erp-customer", id], queryFn: () => api.get<Detail>(`/erp/customers/${id}/`) });
  const [note, setNote] = useState("");
  const [tags, setTags] = useState("");
  useEffect(() => { if (d.data) { setNote(d.data.note); setTags(d.data.tags.join("، ")); } }, [d.data]);
  const save = useMutation({
    mutationFn: () => api.put(`/erp/customers/${id}/note/`, { note, tags: tags.split(/[،,]/).map((t) => t.trim()).filter(Boolean) }),
    onSuccess: () => { toast("ذخیره شد"); qc.invalidateQueries({ queryKey: ["erp-customers"] }); qc.invalidateQueries({ queryKey: ["erp-customer", id] }); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const c = d.data;
  return (
    <Sheet open onClose={onClose} title={c?.name || "مشتری"} wide footer={<Button className="w-full" loading={save.isPending} onClick={() => save.mutate()}>ذخیره یادداشت و برچسب</Button>}>
      {d.isLoading ? <Loading /> : d.error ? <ErrorBox error={d.error} /> : c && (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <a href={`tel:${c.phone}`} className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5" dir="ltr"><Phone className="size-4" />{c.phone}</a>
            <Badge tone={TONE[c.segment]}>{{ vip: "مشتری ویژه", loyal: "وفادار", new: "جدید", active: "فعال", at_risk: "در معرض ریزش", lost: "ازدست‌رفته" }[c.segment]}</Badge>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Stat label="جمع خرید" value={toman(c.spent)} /><Stat label="میانگین سفارش" value={toman(c.avg_order)} />
            <Stat label="سفارش (تحویل‌شده)" value={`${num(c.orders)} (${num(c.delivered)})`} /><Stat label="اولین / آخرین خرید" value={`${date(c.first_order)} / ${date(c.last_order)}`} />
          </div>
          <Field label="برچسب‌ها (با ویرگول جدا کنید)"><Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="مثلا عمده‌خر، تلفنی" /></Field>
          <Field label="یادداشت"><Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="مثلا ترجیح می‌دهد عصرها تحویل بگیرد" /></Field>
          {c.top_products.length > 0 && (
            <div><div className="mb-1.5 font-semibold">پرخریدترین کالاها</div>
              <div className="flex flex-wrap gap-1.5">{c.top_products.map((p) => <Badge key={p.name}>{p.name} × {num(p.qty)}</Badge>)}</div></div>
          )}
          {c.addresses.length > 0 && <div><div className="mb-1.5 font-semibold">نشانی‌های اخیر</div><ul className="list-disc space-y-0.5 pr-5 text-muted">{c.addresses.map((a) => <li key={a}>{a}</li>)}</ul></div>}
          <div>
            <div className="mb-1.5 font-semibold">سفارش‌های اخیر</div>
            <div className="divide-y divide-line rounded-xl border border-line">
              {c.orders_list.map((o) => (
                <div key={o.code} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div><span className="font-mono text-xs" dir="ltr">{o.code}</span>{o.coupon_code && <Badge className="mr-2">{o.coupon_code}</Badge>}
                    <div className="text-xs text-muted">{dateTime(o.created_at)} · {o.status_display}</div></div>
                  <b className="tabular">{toman(o.total)}</b>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Sheet>
  );
}
