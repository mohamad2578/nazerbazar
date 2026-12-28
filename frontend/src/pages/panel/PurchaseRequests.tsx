import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ClipboardList, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Card, Empty, Field, Input, Loading, PageHeader, Sheet, useToast } from "../../components/ui";
import { api, BASE, fieldErrors, tokens } from "../../lib/api";
import { dateTime, num, toman } from "../../lib/format";

type Req = {
  id: number; product: number; product_name: string; product_price: number; quantity: number; status: "pending" | "approved" | "rejected" | "ordered" | "canceled";
  status_display: string; review_note: string; created_at: string; name: string; national_id: string; mobile: string; phone: string; email: string;
  province: string; county: string; postal_code: string; address: string; car_maker: string; car_model: string; plate: string;
  engine_no: string; chassis_no: string; vin: string; green_card_no: string; docs: string[]; reviewed_by: string; reviewed_at: string | null; order_code: string;
};
type ListT = { counts: Record<string, number>; results: Req[] };
const TABS: { v: string; label: string }[] = [{ v: "pending", label: "در انتظار بررسی" }, { v: "approved", label: "تاییدشده" }, { v: "ordered", label: "سفارش‌شده" }, { v: "rejected", label: "ردشده" }, { v: "", label: "همه" }];
const TONE: Record<string, "warn" | "ok" | "danger" | "neutral" | "brand"> = { pending: "warn", approved: "ok", ordered: "brand", rejected: "danger", canceled: "neutral" };
const DOC_LABEL: Record<string, string> = { national_front: "کارت ملی", national_back: "پشت کارت ملی", car_front: "کارت خودرو", car_back: "پشت کارت خودرو" };

/** مدارک با توکن گرفته می‌شود (آدرس عمومی ندارند). */
function DocImage({ id, kind }: { id: number; kind: string }) {
  const [url, setUrl] = useState<string>("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let revoked = "";
    const t = tokens.get();
    fetch(`${BASE}/purchase-requests/${id}/doc/${kind}/`, { headers: t ? { Authorization: `Bearer ${t.access}` } : {} })
      .then((r) => (r.ok ? r.blob() : Promise.reject()))
      .then((b) => { revoked = URL.createObjectURL(b); setUrl(revoked); })
      .catch(() => setUrl(""));
    return () => { if (revoked) URL.revokeObjectURL(revoked); };
  }, [id, kind]);
  return (
    <>
      <button type="button" onClick={() => url && setOpen(true)} className="group relative block aspect-[4/3] overflow-hidden rounded-xl border border-line bg-surface-2">
        {url ? <img src={url} alt={DOC_LABEL[kind]} className="size-full object-cover" /> : <span className="grid size-full place-items-center text-xs text-muted">در حال بارگذاری…</span>}
        <span className="absolute inset-x-0 bottom-0 bg-ink/70 px-2 py-1 text-[11px] font-semibold text-white">{DOC_LABEL[kind]}</span>
      </button>
      {open && (
        <Sheet open onClose={() => setOpen(false)} title={DOC_LABEL[kind]} wide>
          <img src={url} alt={DOC_LABEL[kind]} className="mx-auto max-h-[75vh] w-auto rounded-lg" />
        </Sheet>
      )}
    </>
  );
}

const Row = ({ k, v, ltr }: { k: string; v: string; ltr?: boolean }) => (
  <div className="flex items-baseline justify-between gap-3 border-b border-line/60 py-1.5 last:border-0">
    <span className="shrink-0 text-xs text-muted">{k}</span>
    <span className={ltr ? "tabular text-left font-medium" : "text-left font-medium"} dir={ltr ? "ltr" : undefined}>{v || "—"}</span>
  </div>
);

export default function PurchaseRequests() {
  const [tab, setTab] = useState("pending");
  const [sel, setSel] = useState<Req | null>(null);
  const q = useQuery({ queryKey: ["purchase-requests", tab], queryFn: () => api.get<ListT>("/purchase-requests/", { status: tab || undefined }) });
  const rows = q.data?.results ?? [];
  const c = q.data?.counts ?? {};
  return (
    <div className="space-y-5">
      <PageHeader title="درخواست‌های خرید" subtitle="درخواست‌های کالاهای نیازمند مدارک (مثل لاستیک). مدارک را بررسی و تایید یا رد کنید؛ بعد از تایید مشتری می‌تواند بخرد." />
      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button key={t.v} onClick={() => setTab(t.v)} className={"rounded-full border px-4 py-2 text-sm " + (tab === t.v ? "border-brand bg-brand text-brand-ink" : "border-line bg-surface")}>
            {t.label}{t.v && c[t.v] ? <b className="mr-1.5 tabular">{num(c[t.v])}</b> : null}
          </button>
        ))}
      </div>
      {q.isLoading ? <Loading /> : !rows.length ? <Empty title="درخواستی نیست" icon={<ClipboardList className="size-6" />} /> : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id}>
              <Card className="flex flex-wrap items-center gap-3 p-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="text-sm">{r.product_name}</b><Badge tone={TONE[r.status]}>{r.status_display}</Badge>
                    <span className="text-xs text-muted">{num(r.quantity)} عدد</span>
                  </div>
                  <div className="mt-1 text-xs text-muted">{r.name} · <span dir="ltr">{r.mobile}</span> · {r.car_maker} {r.car_model} · {dateTime(r.created_at)}</div>
                </div>
                <Button size="sm" variant={r.status === "pending" ? "primary" : "secondary"} onClick={() => setSel(r)}>{r.status === "pending" ? "بررسی مدارک" : "جزئیات"}</Button>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {sel && <Review req={sel} onClose={() => setSel(null)} />}
    </div>
  );
}

function Review({ req, onClose }: { req: Req; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [qty, setQty] = useState(String(req.quantity));
  const [note, setNote] = useState("");
  const [mode, setMode] = useState<"" | "reject">("");
  const done = (msg: string) => { toast(msg); qc.invalidateQueries({ queryKey: ["purchase-requests"] }); onClose(); };
  const approve = useMutation({ mutationFn: () => api.post(`/purchase-requests/${req.id}/approve/`, { quantity: qty, note }), onSuccess: () => done("درخواست تایید شد؛ مشتری مطلع شد") });
  const reject = useMutation({ mutationFn: () => api.post(`/purchase-requests/${req.id}/reject/`, { note }), onSuccess: () => done("درخواست رد شد؛ علت برای مشتری فرستاده شد") });
  const pend = req.status === "pending";
  const e = fieldErrors(approve.error ?? reject.error);
  return (
    <Sheet open onClose={onClose} title={`درخواست ${req.name}`} wide
      footer={pend ? (
        mode === "reject"
          ? <div className="flex gap-2"><Button variant="danger" className="flex-1" loading={reject.isPending} disabled={!note.trim()} onClick={() => reject.mutate()}>رد درخواست و اطلاع به مشتری</Button><Button variant="ghost" onClick={() => setMode("")}>بازگشت</Button></div>
          : <div className="flex gap-2"><Button className="flex-1" icon={<CheckCircle2 className="size-4" />} loading={approve.isPending} onClick={() => approve.mutate()}>تایید</Button><Button variant="secondary" icon={<XCircle className="size-4" />} onClick={() => setMode("reject")}>رد</Button></div>
      ) : undefined}>
      <div className="space-y-5 text-sm">
        <div className="rounded-xl bg-brand-soft p-3 text-brand">
          <b>{req.product_name}</b> · {num(req.quantity)} عدد · قیمت هر عدد {toman(req.product_price)}
          <Badge tone={TONE[req.status]} className="mr-2">{req.status_display}</Badge>
          {req.order_code && <div className="mt-1 text-xs">سفارش {req.order_code}</div>}
        </div>
        <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
          <section><h3 className="mb-1 font-bold">اطلاعات فردی</h3><Row k="نام" v={req.name} /><Row k="کد ملی" v={req.national_id} ltr /><Row k="موبایل" v={req.mobile} ltr /><Row k="تلفن" v={req.phone} ltr /><Row k="ایمیل" v={req.email} ltr /></section>
          <section><h3 className="mb-1 font-bold">نشانی</h3><Row k="استان" v={req.province} /><Row k="شهرستان" v={req.county} /><Row k="کدپستی" v={req.postal_code} ltr /><Row k="نشانی" v={req.address} /></section>
          <section className="sm:col-span-2"><h3 className="mb-1 font-bold">خودرو</h3>
            <div className="grid gap-x-6 sm:grid-cols-2">
              <Row k="خودروساز" v={req.car_maker} /><Row k="خودرو" v={req.car_model} /><Row k="پلاک" v={req.plate} /><Row k="برگ سبز" v={req.green_card_no} ltr />
              <Row k="شماره موتور" v={req.engine_no} ltr /><Row k="شماره شاسی" v={req.chassis_no} ltr /><Row k="VIN" v={req.vin} ltr />
            </div>
          </section>
        </div>
        <section>
          <h3 className="mb-2 font-bold">مدارک <span className="text-xs font-normal text-muted">(برای بزرگ‌نمایی لمس کنید)</span></h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{req.docs.map((d) => <DocImage key={d} id={req.id} kind={d} />)}</div>
        </section>
        {pend && mode !== "reject" && (
          <Field label="تعداد تاییدشده" error={e.quantity} hint={`مشتری حداکثر همین تعداد را می‌تواند بخرد (درخواست: ${num(req.quantity)})`}>
            <Input type="number" min={1} max={req.quantity} value={qty} onChange={(x) => setQty(x.target.value)} dir="ltr" className="text-left" />
          </Field>
        )}
        {pend ? (
          <Field label={mode === "reject" ? "علت رد (الزامی؛ مشتری می‌بیند)" : "توضیح برای مشتری (اختیاری)"} error={e.note}>
            <Input value={note} onChange={(x) => setNote(x.target.value)} maxLength={300} placeholder={mode === "reject" ? "مثلاً: تصویر کارت خودرو خوانا نیست" : ""} />
          </Field>
        ) : req.review_note ? <p className="rounded-xl bg-surface-2 p-3 text-xs leading-6">توضیح واحد فروش: {req.review_note}{req.reviewed_by ? ` — ${req.reviewed_by}` : ""}</p> : null}
        {(approve.error || reject.error) && !Object.keys(e).length && <p className="text-sm text-danger">{((approve.error ?? reject.error) as Error).message}</p>}
      </div>
    </Sheet>
  );
}
