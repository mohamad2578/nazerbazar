import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardList, Download, History, Package, Plus, Printer, Search, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, PageHeader, PriceInput, Segmented, Select, Sheet, Stat, Textarea, useToast } from "../../../components/ui";
import { api, download, fieldErrors, type Page } from "../../../lib/api";
import { useAuth } from "../../../lib/auth";
import { canSeeCost, inUnits } from "../../../lib/units";
import { ProductForm } from "../MyShop";
import { moneyCompact, printInventory, toIntRial } from "../../../lib/erp";
import { dateTime, num, toman, toToman } from "../../../lib/format";

type Row = {
  id: number; name: string; brand: string; sku: string; shelf: string; image: string | null; unit_display: string; stock: number | null;
  min_stock: number; cost_price: number | null; price: number; old_price: number | null; is_active: boolean; value: number | null; sale_value: number; status: string; sold_30d: number; margin: number | null;
};
type Move = { id: number; kind: string; kind_display: string; qty: number; unit_cost: number; balance_after: number; ref: string; note: string; by_name: string; created_at: string; product_name: string };

const STATUS: Record<string, { label: string; tone: "ok" | "warn" | "danger" | "neutral" }> = {
  ok: { label: "موجود", tone: "ok" }, low: { label: "کمبود", tone: "warn" }, out: { label: "ناموجود", tone: "danger" }, unlimited: { label: "نامحدود", tone: "neutral" },
};

/** موجودی انبار: ارزش‌گذاری به قیمت تمام‌شده، هشدار کمبود، تعدیل/انبارگردانی و دفتر حرکت کالا. */
export default function Inventory() {
  const { user } = useAuth();
  const seeCost = canSeeCost(user);
  const canPrice = inUnits(user, ["sales"]);
  const [q, setQ] = useState("");
  const [sp] = useSearchParams();
  const [status, setStatus] = useState(sp.get("status") ?? "");
  const [sel, setSel] = useState<Row | null>(null);
  const canDefine = inUnits(user, ["purchasing"]);
  const [newProduct, setNewProduct] = useState(false);
  const qc = useQueryClient();
  const clientOnly = status === "unpriced" || status === "unpublished";
  const list = useQuery({
    queryKey: ["erp-inventory", q, clientOnly ? "" : status],
    queryFn: () => api.get<{ results: Row[]; summary: { items: number; cost_value: number | null; sale_value: number; low: number; out: number } }>("/erp/inventory/", { q, status: clientOnly ? "" : status }),
  });
  const rows = (list.data?.results ?? []).filter((r) => status === "unpriced" ? (!r.price || !r.old_price) : status === "unpublished" ? !r.is_active : true);
  const sm = list.data?.summary;
  const toast = useToast();
  const doPrint = (mode: "list" | "count") => {
    const label = [{ "": "", low: "کمبود", out: "ناموجود", ok: "موجود", unpriced: "نیازمند قیمت‌گذاری", unpublished: "منتشرنشده در سایت" }[status] ?? "", q && `جستجو: ${q}`].filter(Boolean).join(" — ");
    printInventory(rows, { storeName: user?.store?.name ?? "", mode, filterLabel: label }) || toast("اجازه باز شدن پنجره جدید را بدهید", "danger");
  };
  return (
    <div className="space-y-4">
      <PageHeader
        title="موجودی انبار"
        subtitle="موجودی هر کالا، قیمت تمام‌شده، حد سفارش مجدد و تاریخچه کامل ورود و خروج."
        actions={<div className="flex flex-wrap gap-2">
          {canDefine && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setNewProduct(true)}>کالای جدید</Button>}
          <Button size="sm" variant="secondary" icon={<Printer className="size-4" />} onClick={() => doPrint("list")}>چاپ گزارش</Button>
          <Button size="sm" variant="secondary" icon={<ClipboardList className="size-4" />} onClick={() => doPrint("count")}>برگه انبارگردانی</Button>
          <Button size="sm" variant="secondary" icon={<Download className="size-4" />} onClick={() => download("/erp/export/inventory/", "inventory.csv")}>خروجی اکسل</Button>
        </div>}
      />
      {newProduct && <ProductForm product={null} featured onClose={() => { setNewProduct(false); qc.invalidateQueries({ queryKey: ["erp-inventory"] }); }} />}
      {sm && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="تعداد کالا" value={num(sm.items)} />
          {seeCost && sm.cost_value != null && <Stat label="ارزش انبار (تمام‌شده)" value={moneyCompact(sm.cost_value)} />}
          <Stat label="ارزش به قیمت فروش" value={moneyCompact(sm.sale_value)} tone="ok" />
          <Stat label="کمبود / ناموجود" value={`${num(sm.low)} / ${num(sm.out)}`} tone={sm.low + sm.out ? "warn" : "ok"} />
        </div>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Segmented value={status} onChange={setStatus} options={[{ value: "", label: "همه" }, { value: "low", label: "کمبود" }, { value: "out", label: "ناموجود" }, { value: "ok", label: "موجود" }, { value: "unpublished", label: "منتشرنشده در سایت" }, ...(canPrice ? [{ value: "unpriced", label: "نیازمند قیمت‌گذاری" }] : [])]} />
        <div className="relative sm:mr-auto sm:w-64">
          <Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="جستجوی نام، برند یا کد کالا" className="pr-9" />
        </div>
      </div>
      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !rows.length ? (
        <Card><Empty title="کالایی پیدا نشد" icon={<Package className="size-7" />}>{status || q ? "فیلتر یا جستجو را تغییر دهید." : "با «کالای جدید» کالا تعریف کنید و با «ثبت خرید» موجودی بدهید."}</Empty></Card>
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <Card key={r.id} className="cursor-pointer p-3 hover:border-brand/40" onClick={() => setSel(r)}>
              <div className="flex items-center gap-3">
                {r.image ? <img src={r.image} alt="" className="size-14 shrink-0 rounded-xl bg-surface-2 object-contain" />
                  : <span className="grid size-14 shrink-0 place-items-center rounded-xl bg-surface-2 text-muted"><Package className="size-6" /></span>}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-medium">{r.name}</span>
                    <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                    {r.is_active ? <Badge tone="ok">منتشر در سایت</Badge> : <Badge>فقط انبار · منتشر نشده</Badge>}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-muted">{[r.sku && `کد ${r.sku}`, r.shelf && `قفسه ${r.shelf}`, r.brand].filter(Boolean).join(" · ") || "—"}</div>
                </div>
                <div className={`w-20 shrink-0 rounded-xl px-2 py-2 text-center ${r.status === "out" ? "bg-danger/10 text-danger" : r.status === "low" ? "bg-warn/15 text-warn" : "bg-surface-2 text-ink"}`}>
                  <div className="text-[10px] opacity-70">موجودی</div>
                  <div className="text-2xl font-bold leading-8 tabular">{r.stock == null ? "∞" : num(r.stock)}</div>
                  <div className="truncate text-[10px] opacity-70">{r.unit_display}</div>
                </div>
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-line pt-2.5 text-xs sm:grid-cols-4">
                {seeCost && r.cost_price != null && <Cell label="قیمت خرید" value={toman(r.cost_price, false)} />}
                {r.old_price ? <Cell label="قیمت مصرف‌کننده" value={toman(r.old_price, false)} /> : null}
                <Cell label="قیمت فروش" value={r.price ? toman(r.price, false) : "بدون قیمت"} />
                <Cell label="فروش ۳۰ روز" value={num(r.sold_30d)} />
                {seeCost && r.margin != null && <Cell label="حاشیه سود" value={`${num(r.margin, 1)}٪`} tone={r.margin < 0 ? "text-danger" : "text-ok"} />}
              </div>
            </Card>
          ))}
        </div>
      )}
      {sel && <ProductSheet row={sel} onClose={() => setSel(null)} />}
    </div>
  );
}

function Cell({ label, value, tone = "text-ink" }: { label: string; value: string; tone?: string }) {
  return <div className="min-w-0"><div className="text-[11px] text-muted">{label}</div><div className={`truncate font-semibold tabular ${tone}`}>{value}</div></div>;
}

function ProductSheet({ row, onClose }: { row: Row; onClose: () => void }) {
  const { user } = useAuth();
  const seeCost = canSeeCost(user);
  const canAdjust = inUnits(user, ["warehouse"]);
  const canDetails = inUnits(user, ["purchasing", "warehouse"]);
  const canPrice = inUnits(user, ["sales"]);
  const qc = useQueryClient();
  const toast = useToast();
  const [mode, setMode] = useState<"set" | "delta">("set");
  const [kind, setKind] = useState("adjust");
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [f, setF] = useState({ sku: row.sku, shelf: row.shelf, min_stock: String(row.min_stock), cost_price: String(toToman(row.cost_price ?? 0) ?? 0) });
  const [below, setBelow] = useState(false);
  const [show, setShow] = useState(row.is_active);   // انتشار انتخاب آگاهانه‌ی واحد فروش است؛ قیمت‌گذاری خودکار منتشر نمی‌کند
  const [pr, setPr] = useState({ price: String(toToman(row.price) ?? 0), old_price: String(toToman(row.old_price ?? 0) ?? 0) });
  const moves = useQuery({ queryKey: ["erp-moves", row.id], queryFn: () => api.get<Page<Move>>("/erp/movements/", { product: row.id, page_size: 30 }), enabled: inUnits(user, ["purchasing", "warehouse", "accounting"]) });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["erp-inventory"] });
    qc.invalidateQueries({ queryKey: ["erp-moves"] });
    qc.invalidateQueries({ queryKey: ["erp-dash"] });
  };
  const adj = useMutation({
    mutationFn: () => api.post<{ stock: number }>(`/erp/inventory/${row.id}/adjust/`, { mode: kind === "adjust" || kind === "opening" ? mode : "delta", value: Number(value), kind, note }),
    onSuccess: (r) => { toast(`موجودی جدید: ${num(r.stock)}`); setValue(""); setNote(""); refresh(); },
  });
  const save = useMutation({
    mutationFn: () => api.patch(`/erp/inventory/${row.id}/`, { sku: f.sku, shelf: f.shelf, min_stock: Number(f.min_stock || 0), ...(seeCost ? { cost_price: toIntRial(f.cost_price) } : {}) }),
    onSuccess: () => { toast("ذخیره شد"); refresh(); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const savePrice = useMutation({
    mutationFn: () => api.patch<{ below_cost?: boolean }>(`/erp/inventory/${row.id}/`, { price: toIntRial(pr.price), old_price: toIntRial(pr.old_price), is_active: show }),
    onSuccess: (r) => {
      if (r?.below_cost) { toast("ذخیره شد؛ اما قیمت فروش از قیمت تمام‌شده کمتر است (فروش با ضرر). با مدیر یا واحد خرید هماهنگ کنید.", "danger"); setBelow(true); }
      else { toast("قیمت‌ها ذخیره شد"); setBelow(false); }
      refresh(); qc.invalidateQueries({ queryKey: ["workbench"] }); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const canDelete = !!user && (user.store?.unit === "manager" || (user.store?.unit === "purchasing" && !!user.store?.is_head));
  const [delOpen, setDelOpen] = useState(false);
  const [delReason, setDelReason] = useState("");
  const del = useMutation({
    mutationFn: () => api.del<{ archived: boolean }>(`/erp/inventory/${row.id}/`, { reason: delReason }),
    onSuccess: (r) => { toast(r.archived ? "کالا از انبار خارج شد (سابقه‌اش در گزارش‌ها می‌ماند)" : "کالا حذف شد"); refresh(); qc.invalidateQueries({ queryKey: ["workbench"] }); onClose(); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const err = fieldErrors(adj.error);
  const salePrice = toIntRial(pr.price), consumer = toIntRial(pr.old_price);
  const offPct = consumer > salePrice && salePrice > 0 ? Math.round((1 - salePrice / consumer) * 100) : 0;
  const needNote = kind === "damage" || kind === "supplier_return";
  return (
    <Sheet open onClose={onClose} title={row.name} wide>
      <div className="grid grid-cols-3 gap-2 text-center text-sm">
        <div className="rounded-xl bg-surface-2 p-2"><div className="text-xs text-muted">موجودی</div><b className="text-lg tabular">{row.stock == null ? "نامحدود" : num(row.stock)}</b></div>
        {seeCost && row.cost_price != null && <div className="rounded-xl bg-surface-2 p-2"><div className="text-xs text-muted">قیمت تمام‌شده</div><b className="tabular">{toman(row.cost_price, false)}</b></div>}
        {seeCost && row.value != null && <div className="rounded-xl bg-surface-2 p-2"><div className="text-xs text-muted">ارزش موجودی</div><b className="tabular">{toman(row.value, false)}</b></div>}
        {!seeCost && <div className="rounded-xl bg-surface-2 p-2"><div className="text-xs text-muted">محل قفسه</div><b>{row.shelf || "—"}</b></div>}
      </div>

      {canPrice && (
        <>
          <h3 className="mb-2 mt-5 text-sm font-semibold">قیمت‌گذاری (واحد فروش)</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="قیمت مصرف‌کننده" hint="قیمت مرجع روی بسته؛ مشتری صرفه‌جویی خود را نسبت به آن می‌بیند"><PriceInput value={pr.old_price} onChange={(v) => setPr({ ...pr, old_price: v })} /></Field>
            <Field label="قیمت فروش" hint="قیمتی که مشتری پرداخت می‌کند"><PriceInput value={pr.price} onChange={(v) => setPr({ ...pr, price: v })} /></Field>
          </div>
          {below && <p className="mt-2 rounded-xl bg-danger/10 p-2 text-sm text-danger">هشدار: قیمت فروش پایین‌تر از قیمت تمام‌شده است و هر فروش ضرر دارد.</p>}
          {offPct > 0 && <p className="mt-2 text-sm text-ok">مشتری {num(offPct)}٪ تخفیف می‌گیرد؛ صرفه‌جویی {toman(consumer - salePrice)} در هر عدد.</p>}
          {consumer > 0 && consumer <= salePrice && <p className="mt-2 text-xs text-warn">قیمت مصرف‌کننده باید از قیمت فروش بیشتر باشد تا تخفیف نمایش داده شود.</p>}
          <label className={`mt-3 flex items-start gap-2 rounded-xl border p-3 text-sm ${show ? "border-ok/40 bg-ok/5" : "border-line"}`}>
            <input type="checkbox" className="mt-0.5 size-4" checked={show} onChange={(e) => setShow(e.target.checked)} />
            <span><b>منتشر در فروشگاه اینترنتی</b><span className="mt-0.5 block text-xs text-muted">
              {show ? "مشتری این کالا را در سایت می‌بیند." : "کالا فقط در انبار می‌ماند و در سایت دیده نمی‌شود؛ هر زمان خواستید منتشرش کنید."}</span></span>
          </label>
          <Button className="mt-3" loading={savePrice.isPending} disabled={!salePrice} onClick={() => savePrice.mutate()}>{show ? "ذخیره و انتشار در سایت" : "ذخیره قیمت‌ها"}</Button>
        </>
      )}

      {canAdjust && <>
      <h3 className="mb-2 mt-5 flex items-center gap-1.5 text-sm font-semibold"><SlidersHorizontal className="size-4" /> تعدیل موجودی</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="نوع">
          <Select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="adjust">انبارگردانی / تعدیل</option>
            <option value="opening">موجودی اولیه</option>
            <option value="damage">ضایعات / خرابی (کاهش)</option>
            <option value="supplier_return">برگشت به تامین‌کننده (کاهش)</option>
          </Select>
        </Field>
        {(kind === "adjust" || kind === "opening") && (
          <Field label="روش"><Segmented value={mode} onChange={setMode} options={[{ value: "set", label: "شمارش جدید" }, { value: "delta", label: "افزایش/کاهش" }]} /></Field>
        )}
        <Field label={needNote ? "تعداد کاسته‌شده" : mode === "set" && (kind === "adjust" || kind === "opening") ? "موجودی شمارش‌شده" : "تعداد (منفی = کاهش)"} error={err.value || err.qty}>
          <Input type="number" value={value} onChange={(e) => setValue(e.target.value)} dir="ltr" className="text-left" />
        </Field>
        <Field label={needNote ? "دلیل (الزامی)" : "توضیح (اختیاری)"} error={err.note}><Textarea value={note} onChange={(e) => setNote(e.target.value)} className="min-h-11" /></Field>
      </div>
      {adj.error && !Object.keys(err).length && <p className="mt-2 text-sm text-danger">{(adj.error as Error).message}</p>}
      <Button className="mt-3" loading={adj.isPending} disabled={value === "" || (needNote && !note.trim())} onClick={() => adj.mutate()}>ثبت تعدیل</Button>
      </>}

      {canDetails && <>
      <h3 className="mb-2 mt-6 text-sm font-semibold">مشخصات انبارداری</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="کد کالا / بارکد"><Input value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} dir="ltr" className="text-left" /></Field>
        <Field label="محل قفسه"><Input value={f.shelf} onChange={(e) => setF({ ...f, shelf: e.target.value })} placeholder="مثلا A-3" /></Field>
        <Field label="حد سفارش مجدد" hint="با رسیدن موجودی به این عدد، هشدار کمبود می‌گیرید"><Input type="number" value={f.min_stock} onChange={(e) => setF({ ...f, min_stock: e.target.value })} dir="ltr" className="text-left" /></Field>
        {seeCost && <Field label="قیمت تمام‌شده (دستی)" hint="معمولا خودکار از فاکتور خرید به‌روز می‌شود"><PriceInput value={f.cost_price} onChange={(v) => setF({ ...f, cost_price: v })} /></Field>}
      </div>
      <Button className="mt-3" variant="secondary" loading={save.isPending} onClick={() => save.mutate()}>ذخیره مشخصات</Button>
      </>}

      {inUnits(user, ["purchasing", "warehouse", "accounting"]) && <>
      <h3 className="mb-2 mt-6 flex items-center gap-1.5 text-sm font-semibold"><History className="size-4" /> آخرین حرکت‌ها</h3>
      {moves.isLoading ? <Loading /> : !moves.data?.results.length ? <p className="text-sm text-muted">هنوز حرکتی ثبت نشده.</p> : (
        <div className="divide-y divide-line rounded-xl border border-line text-sm">
          {moves.data.results.map((m) => (
            <div key={m.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0"><div>{m.kind_display} {m.ref && <span className="text-xs text-muted" dir="ltr">{m.ref}</span>}</div>
                <div className="truncate text-[11px] text-muted">{m.note} {m.by_name && `· ${m.by_name}`} · {dateTime(m.created_at)}</div></div>
              <div className="shrink-0 text-left tabular"><b className={m.qty > 0 ? "text-ok" : "text-danger"} dir="ltr">{m.qty > 0 ? "+" : ""}{num(m.qty)}</b><div className="text-[11px] text-muted">مانده {num(m.balance_after)}</div></div>
            </div>
          ))}
        </div>
      )}
      </>}
      {canDelete && <>
      <h3 className="mb-2 mt-6 text-sm font-semibold text-danger">حذف کالا از انبار</h3>
      {!delOpen ? <Button variant="danger" onClick={() => setDelOpen(true)}>حذف کالا…</Button> : (
        <div className="space-y-2 rounded-xl border border-danger/40 p-3">
          <p className="text-xs leading-6 text-muted">کالای بدون سابقه کاملاً پاک می‌شود. کالایی که خرید یا فروش داشته، با ثبت صفر شدن موجودی از انبار و سایت برداشته می‌شود ولی در گزارش‌ها می‌ماند.</p>
          <Field label="دلیل حذف (الزامی)"><Input value={delReason} onChange={(e) => setDelReason(e.target.value)} /></Field>
          <div className="flex gap-2"><Button variant="danger" loading={del.isPending} disabled={!delReason.trim()} onClick={() => del.mutate()}>تایید حذف</Button><Button variant="ghost" onClick={() => setDelOpen(false)}>انصراف</Button></div>
        </div>
      )}
      </>}
    </Sheet>
  );
}
