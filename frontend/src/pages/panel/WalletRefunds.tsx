import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, Search } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, Empty, Field, Input, Loading, PageHeader, PriceInput, Sheet, useToast } from "../../components/ui";
import { api, fieldErrors } from "../../lib/api";
import { dateTime, toman, toRial } from "../../lib/format";

type Refund = {
  id: number; mobile: string; name: string; amount: number; destination: string; reason: string; status: "pending" | "paid" | "canceled";
  status_display: string; tracking_code: string; created_at: string; created_by: string; processed_by: string; processed_at: string | null;
};
type ListT = { can_write: boolean; pending_total: number; results: Refund[] };
type Lookup = { mobile: string; name: string; balance: number };

const TONE = { pending: "warn", paid: "ok", canceled: "neutral" } as const;
const FILTERS = [["pending", "در انتظار واریز"], ["paid", "واریز شد"], ["canceled", "لغو شد"], ["", "همه"]] as const;

/** بازگشت پول کیف پول مشتری به حساب بانکی (واحد فروش؛ سرپرست ثبت و واریز می‌کند، حسابداری فقط می‌بیند). */
export default function WalletRefunds() {
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState<string>("pending");
  const [adding, setAdding] = useState(false);
  const [paying, setPaying] = useState<Refund | null>(null);
  const list = useQuery({ queryKey: ["wallet-refunds", status], queryFn: () => api.get<ListT>("/wallet-refunds/", status ? { status } : undefined) });
  const refresh = () => qc.invalidateQueries({ queryKey: ["wallet-refunds"] });
  const cancel = useMutation({
    mutationFn: (r: Refund) => api.post(`/wallet-refunds/${r.id}/cancel/`, {}),
    onSuccess: () => { toast("لغو شد و مبلغ به کیف پول مشتری برگشت"); refresh(); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const d = list.data;
  return (
    <div className="space-y-4">
      <PageHeader title="بازگشت وجه کیف پول" subtitle="پول کیف پول مشتری را به حساب بانکی‌اش برگردانید"
        actions={d?.can_write ? <Button icon={<Banknote className="size-4" />} onClick={() => setAdding(true)}>ثبت بازگشت وجه</Button> : undefined} />
      {d && d.pending_total > 0 && (
        <Card className="flex items-center justify-between gap-3 border-warn/40 bg-warn-soft p-3 text-sm">
          <span className="text-warn">مبلغ در انتظار واریز بانکی</span>
          <b className="tabular text-warn">{toman(d.pending_total)}</b>
        </Card>
      )}
      <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4" role="tablist">
        {FILTERS.map(([k, n]) => (
          <button key={k} role="tab" aria-selected={status === k} onClick={() => setStatus(k)}
            className={`h-9 shrink-0 rounded-full border px-4 text-sm ${status === k ? "border-brand bg-brand text-brand-ink" : "border-line bg-surface"}`}>{n}</button>
        ))}
      </div>
      {list.isLoading ? <Loading /> : !d?.results.length ? (
        <Empty title="درخواستی نیست" icon={<Banknote className="size-6" />}>{d?.can_write ? "با «ثبت بازگشت وجه» برای یک مشتری شروع کنید." : "هنوز درخواستی ثبت نشده است."}</Empty>
      ) : (
        <ul className="space-y-2.5">
          {d.results.map((r) => (
            <li key={r.id}>
              <Card className="space-y-2 p-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-bold">{r.name || r.mobile}</div>
                    <div className="text-xs text-muted tabular" dir="ltr">{r.mobile}</div>
                  </div>
                  <div className="text-left">
                    <div className="font-extrabold tabular">{toman(r.amount)}</div>
                    <Badge tone={TONE[r.status]}>{r.status_display}</Badge>
                  </div>
                </div>
                <dl className="grid gap-x-4 gap-y-1 text-xs text-muted sm:grid-cols-2">
                  <div>مقصد: <span className="tabular text-ink" dir="ltr">{r.destination}</span></div>
                  {r.reason && <div>علت: <span className="text-ink">{r.reason}</span></div>}
                  <div>ثبت: {dateTime(r.created_at)}{r.created_by ? ` · ${r.created_by}` : ""}</div>
                  {r.processed_at && <div>رسیدگی: {dateTime(r.processed_at)}{r.processed_by ? ` · ${r.processed_by}` : ""}</div>}
                  {r.tracking_code && <div>کد پیگیری: <span className="tabular text-ink">{r.tracking_code}</span></div>}
                </dl>
                {d.can_write && r.status === "pending" && (
                  <div className="flex gap-2 pt-1">
                    <Button size="sm" onClick={() => setPaying(r)}>ثبت واریز</Button>
                    <Button size="sm" variant="ghost" className="text-danger" loading={cancel.isPending && cancel.variables?.id === r.id}
                      onClick={() => confirm(`درخواست ${toman(r.amount)} لغو شود و مبلغ به کیف پول «${r.name || r.mobile}» برگردد؟`) && cancel.mutate(r)}>لغو و بازگشت به کیف پول</Button>
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
      {adding && <NewRefund onClose={() => setAdding(false)} onDone={() => { setAdding(false); setStatus("pending"); refresh(); }} />}
      {paying && <PaySheet refund={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); refresh(); }} />}
    </div>
  );
}

function NewRefund({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [mobile, setMobile] = useState("");
  const [found, setFound] = useState<Lookup | null>(null);
  const [amount, setAmount] = useState("");
  const [full, setFull] = useState(false);
  const [dest, setDest] = useState("");
  const [reason, setReason] = useState("");
  const look = useMutation({
    mutationFn: () => api.get<Lookup>("/wallet-refunds/lookup/", { mobile }),
    onSuccess: (r) => { setFound(r); setAmount(String(Math.round(r.balance / 10))); setFull(true); },
  });
  const save = useMutation({
    mutationFn: () => api.post("/wallet-refunds/create/", { mobile: found!.mobile, amount: Math.round(toRial(amount) / 10), full, destination: dest, reason }),
    onSuccess: () => { toast("ثبت شد؛ مبلغ از کیف پول مشتری کم شد"); onDone(); },
  });
  const le = fieldErrors(look.error), se = fieldErrors(save.error);
  const rial = toRial(amount || "0");
  const over = !!found && rial > found.balance;
  return (
    <Sheet open onClose={onClose} title="ثبت بازگشت وجه کیف پول"
      footer={<Button className="w-full" loading={save.isPending} disabled={!found || !(rial > 0) || over || !dest} onClick={() => save.mutate()}>ثبت و کم کردن از کیف پول</Button>}>
      <div className="space-y-4">
        <Field label="موبایل مشتری" error={le.mobile}>
          <div className="flex gap-2">
            <Input value={mobile} onChange={(e) => { setMobile(e.target.value); setFound(null); }} dir="ltr" inputMode="numeric" className="text-left" placeholder="09…" />
            <Button variant="secondary" icon={<Search className="size-4" />} loading={look.isPending} disabled={mobile.length < 10} onClick={() => look.mutate()}>جستجو</Button>
          </div>
        </Field>
        {found && (
          <>
            <Card className="flex items-center justify-between gap-3 bg-brand-soft/40 p-3 text-sm">
              <span>{found.name || found.mobile}</span>
              <span>موجودی کیف پول: <b className="tabular">{toman(found.balance)}</b></span>
            </Card>
            <Field label="مبلغ بازگشت" error={se.amount || (over ? "مبلغ از موجودی کیف پول بیشتر است." : undefined)} hint={full ? "کل موجودی برداشت می‌شود و کیف پول صفر می‌شود." : "حداقل ۱۰٬۰۰۰ تومان؛ برای برداشت کمتر از آن «برداشت کل موجودی» را بزنید."}>
              <div className="flex gap-2">
                <PriceInput value={amount} onChange={(v) => { setAmount(v); setFull(false); }} onFocus={(e) => e.target.select()} />
                <Button type="button" variant={full ? "primary" : "secondary"} disabled={!found.balance} onClick={() => { setAmount(String(Math.round(found.balance / 10))); setFull(true); }}>برداشت کل موجودی</Button>
              </div>
            </Field>
            <Field label="شمارهٔ شبا یا کارت مقصد" error={se.destination} hint="حسابی که باید به نام خود مشتری باشد">
              <Input value={dest} onChange={(e) => setDest(e.target.value)} dir="ltr" className="text-left" placeholder="IR…" />
            </Field>
            <Field label="علت (اختیاری)" error={se.reason}><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></Field>
            <p className="rounded-xl bg-surface-2 p-3 text-xs leading-6 text-muted">با ثبت، مبلغ همین حالا از کیف پول مشتری کم می‌شود. بعد از واریز بانکی «ثبت واریز» را بزنید؛ اگر منصرف شدید «لغو» مبلغ را برمی‌گرداند.</p>
          </>
        )}
        {save.error && !Object.keys(se).length && <p className="text-sm text-danger">{(save.error as Error).message}</p>}
      </div>
    </Sheet>
  );
}

function PaySheet({ refund, onClose, onDone }: { refund: Refund; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [code, setCode] = useState("");
  const m = useMutation({
    mutationFn: () => api.post(`/wallet-refunds/${refund.id}/pay/`, { tracking_code: code }),
    onSuccess: () => { toast("واریز ثبت شد"); onDone(); },
  });
  const err = fieldErrors(m.error);
  return (
    <Sheet open onClose={onClose} title="ثبت واریز بانکی" footer={<Button className="w-full" loading={m.isPending} disabled={!code.trim()} onClick={() => m.mutate()}>ثبت واریز</Button>}>
      <div className="space-y-3">
        <p className="text-sm leading-7">مبلغ <b className="tabular">{toman(refund.amount)}</b> را به حساب زیر واریز کرده‌اید؟</p>
        <p className="rounded-xl bg-surface-2 p-3 text-sm tabular" dir="ltr">{refund.destination}</p>
        <Field label="کد پیگیری واریز" error={err.tracking_code}><Input value={code} onChange={(e) => setCode(e.target.value)} dir="ltr" className="text-left" /></Field>
        {m.error && !Object.keys(err).length && <p className="text-sm text-danger">{(m.error as Error).message}</p>}
        <p className="text-xs text-muted">پس از ثبت، مشتری اعلان واریز دریافت می‌کند و این درخواست دیگر قابل تغییر نیست.</p>
      </div>
    </Sheet>
  );
}
