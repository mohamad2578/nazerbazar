import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import DateInput from "../../../components/JalaliDate";
import ExportButton from "../../../components/ExportSheet";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, PageHeader, Segmented, Select, Sheet, Stat, useToast } from "../../../components/ui";
import { api, fieldErrors } from "../../../lib/api";
import { useAuth } from "../../../lib/auth";
import { date, num, toman } from "../../../lib/format";
import { inUnits } from "../../../lib/units";

type Lot = { product: number; name: string; qty: number; bought: number; expiry_date: string; batch_no: string; brand: string; company: string; purchased_on: string; shelf: string; days_left: number; unit_cost: number | null };

/** مانده‌ی خریدهای منقضی‌شده یا نزدیک به انقضا (برآورد به روش «اول کوتاه‌ترین انقضا خارج می‌شود»). */
export default function Expiry() {
  const { user } = useAuth();
  const canWrite = inUnits(user, ["purchasing"]);
  const [manage, setManage] = useState(false);
  const [days, setDays] = useState("60");
  const q = useQuery({ queryKey: ["expiry", days], queryFn: () => api.get<{ expired: Lot[]; soon: Lot[] }>("/erp/expiry/", { days }) });
  const d = q.data;
  const loss = (d?.expired ?? []).reduce((s, l) => s + (l.unit_cost ?? 0) * l.qty, 0);
  const hasCost = !!d?.expired.some((l) => l.unit_cost != null);
  return (
    <div className="space-y-4">
      <PageHeader title="تاریخ انقضا" subtitle="تاریخ انقضا را واحد خرید هنگام ثبت فاکتور خرید یا از دکمه‌ی «ثبت تاریخ انقضا» وارد می‌کند. مانده‌ی هر خرید برآورد می‌شود؛ پیش از انقضا تخفیف بدهید یا ضایعات را در انبار ثبت کنید." actions={<div className="flex flex-wrap gap-2"><ExportButton items={[{ name: "expiry", label: "گزارش انقضا", hint: "کالاهای منقضی‌شده و نزدیک به انقضا با تاریخ و بچ" }]} />{canWrite && <Button onClick={() => setManage(true)}><Pencil className="size-4" /> ثبت تاریخ انقضا</Button>}</div>} />
      {manage && <ManageSheet onClose={() => setManage(false)} />}
      <Segmented value={days} onChange={setDays} options={[{ value: "30", label: "۳۰ روز" }, { value: "60", label: "۶۰ روز" }, { value: "120", label: "۱۲۰ روز" }]} />
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : d && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Stat label="منقضی‌شده" value={num(d.expired.length)} tone={d.expired.length ? "danger" : "ok"} />
            <Stat label={`نزدیک انقضا (${days} روز)`} value={num(d.soon.length)} tone={d.soon.length ? "warn" : "ok"} />
            {hasCost && <Stat label="ارزش کالای منقضی (به قیمت خرید)" value={toman(loss)} tone={loss ? "danger" : "ok"} />}
          </div>
          {!d.expired.length && !d.soon.length ? (
            <Card><Empty title="کالایی در آستانه‌ی انقضا نیست" icon={<CalendarClock className="size-7" />}>فقط کالاهایی که هنگام خرید تاریخ انقضا برایشان ثبت شده بررسی می‌شوند.</Empty></Card>
          ) : (
            <div className="space-y-2">
              {[...d.expired.map((l) => ({ l, bad: true })), ...d.soon.map((l) => ({ l, bad: false }))].map(({ l, bad }, i) => (
                <Card key={i} className="p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2"><b>{l.name}</b>{l.brand && <Badge>{l.brand}</Badge>}
                        <Badge tone={bad ? "danger" : "warn"}>{bad ? `${num(-l.days_left)} روز پیش منقضی شد` : `${num(l.days_left)} روز مانده`}</Badge></div>
                      <div className="mt-1 text-xs text-muted">انقضا {date(l.expiry_date)}{l.batch_no && <> · بچ <span dir="ltr">{l.batch_no}</span></>}{l.company && ` · ${l.company}`} · خرید {date(l.purchased_on)}{l.shelf && ` · قفسه ${l.shelf}`}</div>
                    </div>
                    <div className="text-left"><b className="tabular">{num(l.qty)} عدد</b><div className="text-xs text-muted">از {num(l.bought)} خریداری‌شده</div></div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}


type Manage = {
  products: { id: number; name: string; stock: number }[];
  lines: { id: number; product_name: string; qty: number; invoice_date: string; invoice_number: string; batch_no: string }[];
  lots: { id: number; product_name: string; qty: number; expiry_date: string; batch_no: string }[];
};

/** ثبت تاریخ انقضا: برای ردیف‌های خرید بدون تاریخ، و برای موجودیِ بدون فاکتور (موجودی اولیه). */
function ManageSheet({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [tab, setTab] = useState("lines");
  const q = useQuery({ queryKey: ["expiry-manage"], queryFn: () => api.get<Manage>("/erp/expiry/manage/") });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["expiry-manage"] }); qc.invalidateQueries({ queryKey: ["expiry"] }); qc.invalidateQueries({ queryKey: ["workbench"] }); };
  return (
    <Sheet open onClose={onClose} title="ثبت تاریخ انقضا" wide>
      <Segmented value={tab} onChange={setTab} options={[{ value: "lines", label: "خریدهای بدون تاریخ" }, { value: "lots", label: "موجودی بدون فاکتور" }]} />
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : q.data && (tab === "lines" ? (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-muted">ردیف‌هایی از فاکتورهای خرید که کالایشان هنوز موجودی دارد ولی تاریخ انقضا ندارند. تاریخ را بزن و «ذخیره».</p>
          {!q.data.lines.length && <p className="rounded-xl bg-surface-2 p-3 text-sm">همه‌ی خریدهای دارای موجودی تاریخ دارند.</p>}
          {q.data.lines.map((l) => <LineRow key={l.id} l={l} onSaved={() => { toast("ذخیره شد"); refresh(); }} />)}
        </div>
      ) : <LotsTab data={q.data} onChanged={refresh} />)}
    </Sheet>
  );
}

function LineRow({ l, onSaved }: { l: Manage["lines"][number]; onSaved: () => void }) {
  const toast = useToast();
  const [exp, setExp] = useState(""); const [batch, setBatch] = useState(l.batch_no);
  const m = useMutation({ mutationFn: () => api.patch(`/erp/expiry/lines/${l.id}/`, { expiry_date: exp, batch_no: batch }), onSuccess: onSaved, onError: (e: Error) => toast(e.message, "danger") });
  return (
    <div className="rounded-xl border border-line p-3">
      <div className="flex items-center justify-between text-sm"><b>{l.product_name}</b><span className="text-xs text-muted">{num(l.qty)} عدد · خرید {date(l.invoice_date)}{l.invoice_number && ` · فاکتور ${l.invoice_number}`}</span></div>
      <div className="mt-2 grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <Field label="تاریخ انقضا"><DateInput value={exp} onChange={setExp} clearable={false} /></Field>
        <Field label="شماره بچ (اختیاری)"><Input value={batch} onChange={(e) => setBatch(e.target.value)} dir="ltr" /></Field>
        <Button loading={m.isPending} disabled={!exp} onClick={() => m.mutate()}>ذخیره</Button>
      </div>
    </div>
  );
}

function LotsTab({ data, onChanged }: { data: Manage; onChanged: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ product: "", qty: "", expiry_date: "", batch_no: "" });
  const add = useMutation({
    mutationFn: () => api.post("/erp/expiry/lots/", { ...f, product: Number(f.product), qty: Number(f.qty) }),
    onSuccess: () => { toast("ثبت شد"); setF({ product: "", qty: "", expiry_date: "", batch_no: "" }); onChanged(); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const del = useMutation({ mutationFn: (id: number) => api.del(`/erp/expiry/lots/${id}/`), onSuccess: onChanged });
  const err = fieldErrors(add.error);
  const stock = data.products.find((p) => String(p.id) === f.product)?.stock;
  return (
    <div className="mt-3 space-y-3">
      <p className="text-xs text-muted">برای کالایی که موجودی دارد اما فاکتور خرید ندارد (مثلا موجودی اولیه). این کار موجودی و حساب مالی را تغییر نمی‌دهد و فقط تاریخ انقضا را به بخشی از موجودی نسبت می‌دهد.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="کالا" error={err.product}><Select value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })}>
          <option value="">انتخاب کنید…</option>{data.products.map((p) => <option key={p.id} value={p.id}>{p.name} (موجودی {num(p.stock)})</option>)}</Select></Field>
        <Field label={`تعداد دارای این تاریخ${stock != null ? ` (حداکثر ${num(stock)})` : ""}`} error={err.qty}><Input type="number" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} dir="ltr" /></Field>
        <Field label="تاریخ انقضا" error={err.expiry_date}><DateInput value={f.expiry_date} onChange={(v) => setF({ ...f, expiry_date: v })} clearable={false} /></Field>
        <Field label="شماره بچ (اختیاری)"><Input value={f.batch_no} onChange={(e) => setF({ ...f, batch_no: e.target.value })} dir="ltr" /></Field>
      </div>
      <Button loading={add.isPending} disabled={!f.product || !f.qty || !f.expiry_date} onClick={() => add.mutate()}>ثبت تاریخ انقضا</Button>
      {data.lots.length > 0 && <div className="divide-y divide-line rounded-xl border border-line text-sm">
        {data.lots.map((l) => (
          <div key={l.id} className="flex items-center justify-between gap-2 px-3 py-2">
            <span><b>{l.product_name}</b> · {num(l.qty)} عدد · انقضا {date(l.expiry_date)}{l.batch_no && ` · بچ ${l.batch_no}`}</span>
            <button onClick={() => confirm("این ثبت حذف شود؟") && del.mutate(l.id)} aria-label="حذف"><Trash2 className="size-4 text-danger" /></button>
          </div>
        ))}
      </div>}
    </div>
  );
}
