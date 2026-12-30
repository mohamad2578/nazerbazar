import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import DateInput from "../../../components/JalaliDate";
import { Ban, Plus, Printer, Trash2, Truck, Wallet } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, Empty, Field, Input, Loading, PageHeader, PriceInput, Segmented, Select, Sheet, Stat, Textarea, useToast } from "../../../components/ui";
import { api, fieldErrors, type Page } from "../../../lib/api";
import { moneyCompact, printPurchaseInvoice, todayIso, toIntRial, type PurchaseData } from "../../../lib/erp";
import { useAuth } from "../../../lib/auth";
import ExportButton from "../../../components/ExportSheet";
import { inUnits, unitOf } from "../../../lib/units";
import { date, num, toman } from "../../../lib/format";

type Supplier = { id: number; name: string; phone: string; address: string; note: string; is_active: boolean; purchased: number; paid: number; balance: number };
type Purchase = PurchaseData & { supplier: number; created_at: string; voided_at?: string | null; void_reason?: string; original_total?: number };
type Product = { id: number; name: string; cost_price: number };

/** خرید از تامین‌کنندگان: ثبت فاکتور خرید (ورود به انبار و به‌روزرسانی قیمت تمام‌شده)، بدهی و پرداخت‌ها. */
export default function Purchases() {
  const { user } = useAuth();
  const canBuy = inUnits(user, ["purchasing"]);
  const [tab, setTab] = useState<"invoices" | "suppliers">("invoices");
  const [adding, setAdding] = useState(false);
  const sup = useQuery({ queryKey: ["erp-suppliers"], queryFn: () => api.get<Supplier[]>("/erp/suppliers/") });
  const totalDebt = (sup.data ?? []).reduce((s, x) => s + Math.max(0, x.balance), 0);
  return (
    <div className="space-y-4">
      <PageHeader
        title="خرید و تامین‌کنندگان"
        subtitle="با ثبت فاکتور خرید، موجودی انبار زیاد و قیمت تمام‌شده (میانگین موزون، با حمل و تخفیف) به‌روز می‌شود."
        actions={<div className="flex flex-wrap gap-2"><ExportButton items={[
          { name: "purchases", label: "فاکتورهای خرید", hint: "تاریخ، شماره، تامین‌کننده، جمع و پرداختی هر فاکتور", ranged: true },
          { name: "purchase_items", label: "ریز اقلام خرید", hint: "هر کالای خریداری‌شده با برند، بچ، تاریخ تولید و انقضا", ranged: true },
          { name: "suppliers", label: "تامین‌کنندگان و مانده‌ی بدهی" },
        ]} />{canBuy && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>ثبت خرید جدید</Button>}</div>}
      />
      <div className="grid grid-cols-2 gap-3">
        <Stat label="تامین‌کنندگان" value={num(sup.data?.length ?? 0)} icon={<Truck className="size-4" />} />
        <Stat label="مجموع بدهی" value={moneyCompact(totalDebt)} tone={totalDebt ? "warn" : "ok"} icon={<Wallet className="size-4" />} />
      </div>
      <Segmented value={tab} onChange={setTab} options={[{ value: "invoices", label: "فاکتورهای خرید" }, { value: "suppliers", label: "تامین‌کنندگان و بدهی" }]} />
      {tab === "invoices" ? <Invoices /> : <Suppliers canEdit={canBuy} canPay={inUnits(user, ["accounting", "purchasing"])} />}
      {adding && <PurchaseForm suppliers={sup.data ?? []} onClose={() => setAdding(false)} />}
    </div>
  );
}

function Invoices() {
  const { user } = useAuth();
  const q = useQuery({ queryKey: ["erp-purchases"], queryFn: () => api.get<Page<Purchase>>("/erp/purchases/", { page_size: 50 }) });
  const toast = useToast();
  const [voiding, setVoiding] = useState<Purchase | null>(null);
  const canVoid = unitOf(user) === "manager" || (unitOf(user) === "purchasing" && !!user?.store?.is_head);
  if (q.isLoading) return <Loading />;
  const rows = q.data?.results ?? [];
  if (!rows.length) return <Card><Empty title="هنوز فاکتور خریدی ثبت نشده" icon={<Truck className="size-7" />} /></Card>;
  return (
    <div className="space-y-2">
      {rows.map((p) => (
        <Card key={p.id} className="p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="font-medium">{p.supplier_name} <span className="text-xs text-muted" dir="ltr">{p.number}</span></div>
              <div className="mt-0.5 text-xs text-muted">{date(p.date)} · {num(p.items.length)} قلم: {p.items.map((i) => i.product_name).slice(0, 3).join("، ")}{p.items.length > 3 && "…"}</div>
              {p.items.some((i) => i.expiry_date || i.brand || i.batch_no) && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {p.items.filter((i) => i.expiry_date || i.brand || i.batch_no).slice(0, 4).map((i, k) => (
                    <Badge key={k}>{i.product_name}{i.brand ? ` · ${i.brand}` : ""}{i.pack_label ? ` · ${num(i.qty / (i.pack_size || 1), 1)} ${i.pack_label}` : ""}{i.expiry_date ? ` · انقضا ${date(i.expiry_date)}` : ""}</Badge>
                  ))}
                </div>
              )}
            </div>
            <div className="shrink-0 text-left">
              <b className={`tabular ${p.voided_at ? "text-muted line-through" : ""}`}>{toman(p.voided_at ? p.original_total ?? 0 : p.total)}</b>
              <div className="mt-0.5">{p.voided_at ? <Badge tone="danger">باطل‌شده</Badge> : p.paid >= p.total ? <Badge tone="ok">تسویه</Badge> : <Badge tone="warn">مانده {toman(p.total - p.paid, false)}</Badge>}</div>
            </div>
          </div>
          {p.voided_at ? (
            <p className="mt-2 rounded-xl bg-danger/10 p-2 text-xs text-danger">باطل شد — {p.void_reason}. مبلغ اصلی {toman(p.original_total ?? 0)}؛ موجودی انبار برگردانده شد.</p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" icon={<Printer className="size-4" />}
                onClick={() => printPurchaseInvoice(p, user?.store?.name ?? "") || toast("اجازه باز شدن پنجره جدید را بدهید", "danger")}>چاپ فاکتور</Button>
              {canVoid && <Button size="sm" variant="ghost" icon={<Ban className="size-4" />} onClick={() => setVoiding(p)}>ابطال فاکتور</Button>}
            </div>
          )}
        </Card>
      ))}
      {voiding && <VoidSheet p={voiding} onClose={() => setVoiding(null)} />}
    </div>
  );
}

function VoidSheet({ p, onClose }: { p: Purchase; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const m = useMutation({
    mutationFn: () => api.post(`/erp/purchases/${p.id}/void/`, { reason }),
    onSuccess: () => {
      toast("فاکتور باطل و موجودی برگشت داده شد");
      ["erp-purchases", "erp-suppliers", "erp-inventory", "workbench"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      onClose();
    },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  return (
    <Sheet open onClose={onClose} title={`ابطال فاکتور ${p.supplier_name}`}
      footer={<Button className="w-full" variant="danger" loading={m.isPending} disabled={!reason.trim()} onClick={() => m.mutate()}>ابطال فاکتور و برگشت موجودی</Button>}>
      <div className="space-y-3 text-sm">
        <p className="rounded-xl bg-surface-2 p-3 text-xs leading-6 text-muted">
          موجودی اقلام این فاکتور از انبار کم، قیمت تمام‌شده به حالت قبل برگردانده و مبلغ فاکتور از بدهی تامین‌کننده حذف می‌شود.
          اگر بخشی از کالا فروخته شده باشد ابطال ممکن نیست. پرداخت‌های ثبت‌شده حذف نمی‌شوند و به‌صورت طلب در صورت‌حساب می‌مانند.
          به‌جای ابطال، اگر فقط یک عدد اشتباه است، فاکتور درست را ثبت و این را باطل کنید.
        </p>
        <Field label="دلیل ابطال (الزامی)"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-20" /></Field>
      </div>
    </Sheet>
  );
}

function Suppliers({ canEdit, canPay }: { canEdit: boolean; canPay: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["erp-suppliers"], queryFn: () => api.get<Supplier[]>("/erp/suppliers/") });
  const [editing, setEditing] = useState<Supplier | "new" | null>(null);
  const [paying, setPaying] = useState<Supplier | null>(null);
  const [ledger, setLedger] = useState<Supplier | null>(null);
  if (q.isLoading) return <Loading />;
  return (
    <div className="space-y-2">
      {canEdit && <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>تامین‌کننده جدید</Button>}
      {!q.data?.length ? <Card><Empty title="هنوز تامین‌کننده‌ای ثبت نشده" icon={<Truck className="size-7" />} /></Card> : q.data.map((s) => (
        <Card key={s.id} className="p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0"><div className="font-medium">{s.name}</div><div className="text-xs text-muted" dir="ltr" style={{ textAlign: "right" }}>{s.phone}</div></div>
            <div className="shrink-0 text-left"><div className="text-[11px] text-muted">مانده بدهی</div><b className={`tabular ${s.balance > 0 ? "text-warn" : "text-ok"}`}>{toman(s.balance)}</b></div>
          </div>
          <div className="mt-1 text-xs text-muted">خرید کل {toman(s.purchased, false)} · پرداخت‌شده {toman(s.paid, false)}</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {canPay && <Button size="sm" disabled={s.balance <= 0} onClick={() => setPaying(s)}>پرداخت به تامین‌کننده</Button>}
            <Button size="sm" variant="secondary" onClick={() => setLedger(s)}>صورت‌حساب</Button>
            {canEdit && <Button size="sm" variant="ghost" onClick={() => setEditing(s)}>ویرایش</Button>}
          </div>
        </Card>
      ))}
      {editing && <SupplierForm supplier={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); qc.invalidateQueries({ queryKey: ["erp-suppliers"] }); }} />}
      {paying && (
        <PaySheet supplier={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); toast("پرداخت ثبت شد"); qc.invalidateQueries({ queryKey: ["erp-suppliers"] }); qc.invalidateQueries({ queryKey: ["erp-dash"] }); }} />
      )}
      {ledger && <LedgerSheet supplier={ledger} onClose={() => setLedger(null)} />}
    </div>
  );
}

function SupplierForm({ supplier, onClose, onDone }: { supplier: Supplier | null; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: supplier?.name ?? "", phone: supplier?.phone ?? "", address: supplier?.address ?? "", note: supplier?.note ?? "", is_active: supplier?.is_active ?? true });
  const m = useMutation({ mutationFn: () => (supplier ? api.patch(`/erp/suppliers/${supplier.id}/`, f) : api.post("/erp/suppliers/", f)), onSuccess: onDone });
  const err = fieldErrors(m.error);
  return (
    <Sheet open onClose={onClose} title={supplier ? "ویرایش تامین‌کننده" : "تامین‌کننده جدید"} footer={<Button className="w-full" loading={m.isPending} disabled={!f.name.trim()} onClick={() => m.mutate()}>ذخیره</Button>}>
      <div className="grid gap-4">
        <Field label="نام" error={err.name}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="تلفن"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} dir="ltr" className="text-left" /></Field>
        <Field label="نشانی"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label="یادداشت"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        {supplier && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> فعال (تامین‌کننده‌ی غیرفعال در فاکتور خرید جدید نمایش داده نمی‌شود)</label>}
      </div>
    </Sheet>
  );
}

function PaySheet({ supplier, onClose, onDone }: { supplier: Supplier; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("");
  const [note, setNote] = useState("");
  const m = useMutation({ mutationFn: () => api.post(`/erp/suppliers/${supplier.id}/pay/`, { amount: toIntRial(amount), date: todayIso(), method, note }), onSuccess: onDone });
  const err = fieldErrors(m.error);
  return (
    <Sheet open onClose={onClose} title={`پرداخت به ${supplier.name}`} footer={<Button className="w-full" loading={m.isPending} disabled={!amount} onClick={() => m.mutate()}>ثبت پرداخت</Button>}>
      <p className="mb-3 text-sm text-muted">مانده بدهی: <b className="text-warn">{toman(supplier.balance)}</b></p>
      <div className="grid gap-4">
        <Field label="مبلغ" error={err.amount}><PriceInput value={amount} onChange={setAmount} /></Field>
        <Field label="روش پرداخت"><Input value={method} onChange={(e) => setMethod(e.target.value)} placeholder="نقد، کارت به کارت، چک…" /></Field>
        <Field label="توضیح"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
      <button className="mt-3 text-xs text-brand" onClick={() => setAmount(String(Math.round(supplier.balance / 10)))}>پرداخت کل مانده</button>
    </Sheet>
  );
}

function LedgerSheet({ supplier, onClose }: { supplier: Supplier; onClose: () => void }) {
  const q = useQuery({ queryKey: ["erp-ledger", supplier.id], queryFn: () => api.get<{ rows: { type: string; date: string; amount: number; label: string; balance: number }[]; balance: number }>(`/erp/suppliers/${supplier.id}/ledger/`) });
  return (
    <Sheet open onClose={onClose} title={`صورت‌حساب ${supplier.name}`} wide>
      {q.isLoading ? <Loading /> : (
        <div className="divide-y divide-line rounded-xl border border-line text-sm">
          {q.data!.rows.map((r, i) => (
            <div key={i} className="flex items-center justify-between gap-2 px-3 py-2.5">
              <div className="min-w-0"><div className="truncate">{r.label}</div><div className="text-[11px] text-muted">{date(r.date)}</div></div>
              <div className="shrink-0 text-left tabular"><b className={r.amount > 0 ? "text-warn" : "text-ok"}>{r.amount > 0 ? "+" : "−"}{toman(Math.abs(r.amount), false)}</b><div className="text-[11px] text-muted">مانده {toman(r.balance, false)}</div></div>
            </div>
          ))}
          {!q.data!.rows.length && <p className="p-4 text-center text-muted">گردشی ثبت نشده.</p>}
        </div>
      )}
    </Sheet>
  );
}

type Line = { perKg: string; product: string; qty: string; packs: string; cost: string; more: boolean; brand: string; company: string; pack_label: string; pack_size: string; batch_no: string; production_date: string; expiry_date: string };
const newLine = (): Line => ({ perKg: "", product: "", qty: "1", packs: "", cost: "", more: false, brand: "", company: "", pack_label: "", pack_size: "1", batch_no: "", production_date: "", expiry_date: "" });
/** اگر «وزن هر عدد» پر شده باشد، تعداد و قیمت به کیلو وارد شده‌اند و به عدد (کیسه/بسته) تبدیل می‌شوند: تعداد ÷ وزن، قیمت × وزن */
const perKgOf = (l: { perKg: string }) => Math.max(0, Number(String(l.perKg).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace("٫", ".")) || 0);
const effQty = (l: Line) => (perKgOf(l) > 0 ? Number(l.qty || 0) / perKgOf(l) : Number(l.qty || 0));
const effCost = (l: Line) => (perKgOf(l) > 0 ? Math.round(toIntRial(l.cost) * perKgOf(l)) : toIntRial(l.cost));
const qtyWhole = (l: Line) => Math.abs(effQty(l) - Math.round(effQty(l))) < 1e-6 && Math.round(effQty(l)) > 0;
const UNITS = [["piece", "عدد"], ["kg", "کیلوگرم"], ["pack", "بسته"], ["l", "لیتر"], ["g", "گرم"], ["m", "متر"]];

/** ثبت خرید در یک صفحه: تامین‌کننده و کالا را همین‌جا می‌شود تعریف کرد؛ جزئیات (برند، انقضا…) و هزینه‌های جانبی فقط در صورت نیاز باز می‌شوند. */
function PurchaseForm({ suppliers, onClose }: { suppliers: Supplier[]; onClose: () => void }) {
  const { user } = useAuth();
  const canMakeProduct = inUnits(user, ["purchasing"]);
  const qc = useQueryClient();
  const toast = useToast();
  const products = useQuery({ queryKey: ["erp-inventory-all"], queryFn: () => api.get<{ results: Product[] }>("/erp/inventory/") });
  const active = suppliers.filter((x) => x.is_active);
  const [f, setF] = useState({ supplier: active[0] ? String(active[0].id) : "", date: todayIso(), number: "", note: "", discount: "", tax: "", shipping: "", paid: "" });
  const [lines, setLines] = useState<Line[]>([newLine()]);
  const [extra, setExtra] = useState(false);
  const [newSup, setNewSup] = useState(false);
  const [newProd, setNewProd] = useState<number | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const goods = lines.reduce((s, l) => s + Number(l.qty || 0) * toIntRial(l.cost), 0);
  const total = goods - toIntRial(f.discount) + toIntRial(f.tax) + toIntRial(f.shipping);
  const bad = (l: Line) => !!(l.expiry_date && l.production_date && l.expiry_date < l.production_date);
  const valid = f.supplier && lines.length && lines.every((l) => l.product && Number(l.qty) > 0 && toIntRial(l.cost) > 0 && !bad(l) && qtyWhole(l));
  const m = useMutation({
    mutationFn: () => api.post("/erp/purchases/", {
      supplier: Number(f.supplier), date: f.date, number: f.number, note: f.note, discount: toIntRial(f.discount), tax: toIntRial(f.tax), shipping: toIntRial(f.shipping),
      paid: toIntRial(f.paid), items: lines.map((l) => ({
        product: Number(l.product), qty: Math.round(effQty(l)), unit_cost: effCost(l), brand: l.brand, company: l.company, pack_label: l.pack_label,
        pack_size: Number(l.pack_size || 1), batch_no: l.batch_no, production_date: l.production_date || null, expiry_date: l.expiry_date || null,
      })),
    }),
    onSuccess: () => {
      toast("خرید ثبت و موجودی انبار به‌روز شد");
      for (const k of ["erp-purchases", "erp-suppliers", "erp-inventory", "erp-dash", "erp-inventory-all", "workbench"]) qc.invalidateQueries({ queryKey: [k] });
      onClose();
    },
  });
  const err = fieldErrors(m.error);
  return (
    <Sheet open onClose={onClose} title="ثبت خرید" wide
      footer={<Button className="w-full" loading={m.isPending} disabled={!valid} onClick={() => m.mutate()}>ثبت خرید و ورود به انبار ({toman(total)})</Button>}>
      <div className="space-y-5">
        <section className="space-y-2">
          <h3 className="text-sm font-semibold"><span className="ml-1.5 inline-grid size-5 place-items-center rounded-full bg-brand text-[11px] text-white">۱</span>از چه کسی خریدید؟</h3>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <Field label="تامین‌کننده" error={err.supplier}>
              <Select value={f.supplier} onChange={set("supplier")}><option value="">— انتخاب کنید —</option>{active.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
            </Field>
            <Button type="button" variant="secondary" icon={<Plus className="size-4" />} onClick={() => setNewSup(true)}>تامین‌کننده جدید</Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="تاریخ خرید"><DateInput value={f.date} onChange={(v) => setF({ ...f, date: v || todayIso() })} clearable={false} /></Field>
            <Field label="شماره فاکتور تامین‌کننده (اختیاری)"><Input value={f.number} onChange={set("number")} dir="ltr" className="text-left" /></Field>
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold"><span className="ml-1.5 inline-grid size-5 place-items-center rounded-full bg-brand text-[11px] text-white">۲</span>چه کالایی و به چه قیمتی؟</h3>
          {lines.map((l, i) => (
            <div key={i} className="space-y-2 rounded-xl border border-line p-2.5">
              <div className="grid grid-cols-2 items-start gap-2 sm:grid-cols-[1fr_6rem_11rem_auto]">
                <div className="col-span-2 flex gap-1.5 sm:col-span-1">
                  <Select value={l.product} onChange={(e) => setLine(i, { product: e.target.value })}>
                    <option value="">— کالا —</option>
                    {products.data?.results.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </Select>
                  {canMakeProduct && <Button type="button" variant="secondary" aria-label="کالای جدید" title="کالای جدید" onClick={() => setNewProd(i)}><Plus className="size-4" /></Button>}
                </div>
                <Input type="number" min={1} value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} dir="ltr" className="text-left" placeholder="تعداد (عدد)" aria-label="تعداد به عدد" />
                <PriceInput value={l.cost} onChange={(v) => setLine(i, { cost: v })} placeholder="قیمت هر عدد" />
                <button type="button" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))} className="grid h-11 place-items-center text-muted hover:text-danger disabled:opacity-30" aria-label="حذف"><Trash2 className="size-4" /></button>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <label htmlFor={`pk${i}`}>اگر تعداد و قیمت را به کیلو وارد می‌کنید، وزن هر عدد فروش (کیسه/بسته) را بنویسید:</label>
                <Input id={`pk${i}`} type="number" min={0} step="any" value={l.perKg} onChange={(e) => setLine(i, { perKg: e.target.value })} dir="ltr" className="!h-9 w-24 text-left" placeholder="مثلا ۱۰" />
                <span>کیلو</span>
              </div>
              {perKgOf(l) > 0 && Number(l.qty) > 0 && (
                qtyWhole(l)
                  ? <p className="rounded-lg bg-brand-soft px-2.5 py-1.5 text-xs">به انبار وارد می‌شود: <b className="tabular">{num(Math.round(effQty(l)))} عدد</b> ({num(perKgOf(l), 3)} کیلویی) با قیمت هر عدد <b className="tabular">{toman(effCost(l))}</b></p>
                  : <p className="rounded-lg bg-danger-soft px-2.5 py-1.5 text-xs text-danger">{num(Number(l.qty))} کیلو بر {num(perKgOf(l), 3)} عدد صحیح نمی‌شود؛ مقدار یا وزن هر عدد را اصلاح کنید.</p>
              )}
              <button type="button" onClick={() => setLine(i, { more: !l.more })} className="text-xs text-brand">{l.more ? "بستن جزئیات" : "+ برند، گروه‌بندی، انقضا و بچ (اختیاری)"}</button>
              {l.more && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Field label="برند"><Input value={l.brand} onChange={(e) => setLine(i, { brand: e.target.value })} /></Field>
                  <Field label="شرکت تولید/عرضه"><Input value={l.company} onChange={(e) => setLine(i, { company: e.target.value })} /></Field>
                  <Field label="گروه‌بندی" hint="کارتن، بسته…"><Input value={l.pack_label} onChange={(e) => setLine(i, { pack_label: e.target.value })} /></Field>
                  <Field label="تعداد در هر گروه" hint="مثلاً ۱۲ عدد در هر کارتن"><Input type="number" min={1} value={l.pack_size}
                    onChange={(e) => setLine(i, { pack_size: e.target.value, ...(l.packs ? { qty: String(Math.round(Number(l.packs) * Number(e.target.value || 1))) } : {}) })} dir="ltr" className="text-left" /></Field>
                  {Number(l.pack_size) > 1 && (
                    <Field label={`تعداد ${l.pack_label || "گروه"} خریداری‌شده`} hint="با پر کردن این، «تعداد» بالا خودکار حساب می‌شود">
                      <Input type="number" min={1} value={l.packs} onChange={(e) => setLine(i, { packs: e.target.value, qty: String(Math.round(Number(e.target.value || 0) * Number(l.pack_size || 1))) })} dir="ltr" className="text-left" />
                    </Field>
                  )}
                  <Field label="شماره بچ"><Input value={l.batch_no} onChange={(e) => setLine(i, { batch_no: e.target.value })} dir="ltr" className="text-left" /></Field>
                  <Field label="تاریخ تولید"><DateInput value={l.production_date} onChange={(v) => setLine(i, { production_date: v })} /></Field>
                  <Field label="تاریخ انقضا" error={bad(l) ? "پیش از تاریخ تولید است" : undefined}><DateInput value={l.expiry_date} onChange={(v) => setLine(i, { expiry_date: v })} /></Field>
                </div>
              )}
              {Number(l.pack_size) > 1 && Number(l.qty) > 0 && (
                <p className="rounded-lg bg-brand-soft px-2.5 py-1.5 text-xs">
                  جمع ورودی به انبار: <b className="tabular">{num(Number(l.qty))} عدد</b>
                  {Number(l.qty) % Number(l.pack_size) === 0 ? ` (${num(Number(l.qty) / Number(l.pack_size))} ${l.pack_label || "گروه"} × ${num(Number(l.pack_size))})` : " — با گروه‌بندی هم‌خوان نیست"}
                  ؛ قیمت را «هر عدد» وارد کنید.
                </p>
              )}
            </div>
          ))}
          {err.items && <p className="text-xs text-danger">{err.items}</p>}
          <Button type="button" size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => setLines([...lines, newLine()])}>کالای دیگر</Button>
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold"><span className="ml-1.5 inline-grid size-5 place-items-center rounded-full bg-brand text-[11px] text-white">۳</span>جمع فاکتور</h3>
          <div className="rounded-xl bg-surface-2 p-3 text-sm">
            <div className="flex justify-between"><span>جمع کالاها</span><b className="tabular">{toman(goods)}</b></div>
            <div className="mt-1 flex justify-between"><span>جمع فاکتور</span><b className="tabular text-brand">{toman(total)}</b></div>
          </div>
          <button type="button" onClick={() => setExtra(!extra)} className="text-xs text-brand">{extra ? "بستن" : "+ تخفیف، مالیات، حمل، پرداخت و توضیح (اختیاری)"}</button>
          {extra && (<>
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="تخفیف"><PriceInput value={f.discount} onChange={(v) => setF({ ...f, discount: v })} /></Field>
              <Field label="مالیات"><PriceInput value={f.tax} onChange={(v) => setF({ ...f, tax: v })} /></Field>
              <Field label="هزینه حمل" hint="در قیمت تمام‌شده تسهیم می‌شود"><PriceInput value={f.shipping} onChange={(v) => setF({ ...f, shipping: v })} /></Field>
              <Field label="پرداخت‌شده هنگام ثبت" error={err.paid}><PriceInput value={f.paid} onChange={(v) => setF({ ...f, paid: v })} /></Field>
            </div>
            <Field label="توضیح"><Textarea value={f.note} onChange={set("note")} className="min-h-14" /></Field>
          </>)}
        </section>
        {m.error && !Object.keys(err).length && <p className="text-sm text-danger">{(m.error as Error).message}</p>}
      </div>
      {newSup && <SupplierForm supplier={null} onClose={() => setNewSup(false)} onDone={async () => {
        setNewSup(false);
        const list = await qc.fetchQuery({ queryKey: ["erp-suppliers"], queryFn: () => api.get<Supplier[]>("/erp/suppliers/"), staleTime: 0 });
        const last = [...list].sort((a, b) => b.id - a.id)[0];
        if (last) setF((p) => ({ ...p, supplier: String(last.id) }));
      }} />}
      {newProd != null && <QuickProduct onClose={() => setNewProd(null)} onDone={async (id) => {
        const i = newProd; setNewProd(null);
        await qc.invalidateQueries({ queryKey: ["erp-inventory-all"] });
        setLine(i, { product: String(id) });
      }} />}
    </Sheet>
  );
}

/** تعریف سریع کالا هنگام خرید: بدون قیمت فروش؛ تا وقتی واحد فروش قیمت نگذارد برای مشتری نمایش داده نمی‌شود. */
function QuickProduct({ onClose, onDone }: { onClose: () => void; onDone: (id: number) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: "", brand: "", unit: "piece" });
  const m = useMutation({
    mutationFn: () => api.post<{ id: number }>("/shop-products/", { name: f.name.trim(), brand: f.brand.trim(), unit: f.unit, price: 0 }),
    onSuccess: (r) => { toast("کالا تعریف شد؛ قیمت فروش را واحد فروش می‌گذارد"); onDone(r.id); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  return (
    <Sheet open onClose={onClose} title="کالای جدید" footer={<Button className="w-full" loading={m.isPending} disabled={!f.name.trim()} onClick={() => m.mutate()}>تعریف کالا</Button>}>
      <div className="grid gap-4">
        <Field label="نام کالا"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="برند (اختیاری)"><Input value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })} /></Field>
        <Field label="واحد شمارش"><Select value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>{UNITS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        <p className="text-xs leading-6 text-muted">قیمت فروش و قیمت مصرف‌کننده را واحد فروش تعیین می‌کند؛ تا آن موقع کالا در سایت پنهان می‌ماند، ولی در انبار و فاکتور خرید هست.</p>
      </div>
    </Sheet>
  );
}
