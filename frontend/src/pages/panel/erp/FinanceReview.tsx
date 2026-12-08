import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Printer, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Field, Loading, PageHeader, Segmented, Sheet, Stat, Textarea, useToast } from "../../../components/ui";
import { api } from "../../../lib/api";
import { printFinanceCopy, type FinanceDoc } from "../../../lib/erp";
import { dateTime, num, toman } from "../../../lib/format";

type Row = { id: number; code: string; invoice_no: string; customer_name: string; total: number; status_display: string; payment_status_display: string; payment_method_display: string; created_at: string; finance_checked_at: string | null; finance_note: string };

/** واحد مالی فاکتورهای فروش را (قیمت مصرف‌کننده، فروش، خرید و سود) بررسی و تایید می‌کند. */
export default function FinanceReview() {
  const [checked, setChecked] = useState("0");
  const [sel, setSel] = useState<Row | null>(null);
  const q = useQuery({ queryKey: ["finance-review", checked], queryFn: () => api.get<{ results: Row[] }>("/erp/finance-review/", { checked }) });
  const rows = q.data?.results ?? [];
  return (
    <div className="space-y-4">
      <PageHeader title="بررسی مالی فاکتورها" subtitle="نسخه‌ی مالی هر خرید اینترنتی را کنترل و تایید کنید؛ فاکتورهای تایید‌نشده در میزکار مالی شمرده می‌شوند." />
      <Segmented value={checked} onChange={setChecked} options={[{ value: "0", label: "در انتظار بررسی" }, { value: "1", label: "بررسی‌شده" }]} />
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : !rows.length ? (
        <Card><Empty title={checked === "0" ? "فاکتوری در انتظار بررسی نیست" : "فاکتور بررسی‌شده‌ای نیست"} icon={<ShieldCheck className="size-7" />} /></Card>
      ) : (
        <div className="space-y-2">
          {rows.map((o) => (
            <Card key={o.id} className="cursor-pointer p-3 hover:border-brand/40" onClick={() => setSel(o)}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-medium" dir="ltr">{o.invoice_no || o.code}</span>
                    <Badge>{o.status_display}</Badge><Badge tone={o.payment_status_display === "پرداخت‌شده" ? "ok" : "warn"}>{o.payment_method_display} · {o.payment_status_display}</Badge>
                    {o.finance_checked_at && <Badge tone="ok"><CheckCircle2 className="ml-1 inline size-3" />بررسی شد</Badge>}</div>
                  <div className="mt-1 text-xs text-muted">{o.customer_name} · {dateTime(o.created_at)}{o.finance_note && ` · ${o.finance_note}`}</div>
                </div>
                <b className="shrink-0 tabular">{toman(o.total)}</b>
              </div>
            </Card>
          ))}
        </div>
      )}
      {sel && <ReviewSheet row={sel} onClose={() => setSel(null)} />}
    </div>
  );
}

function ReviewSheet({ row, onClose }: { row: Row; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [note, setNote] = useState(row.finance_note);
  const doc = useQuery({ queryKey: ["order-doc", row.id, "finance"], queryFn: () => api.get<FinanceDoc>(`/orders/${row.id}/documents/`, { kind: "finance" }) });
  const m = useMutation({
    mutationFn: (checked: boolean) => api.post(`/orders/${row.id}/finance-review/`, { checked, note }),
    onSuccess: (_d, checked) => { toast(checked ? "فاکتور تایید مالی شد" : "تایید مالی برداشته شد"); qc.invalidateQueries({ queryKey: ["finance-review"] }); qc.invalidateQueries({ queryKey: ["workbench"] }); onClose(); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const d = doc.data;
  return (
    <Sheet open onClose={onClose} title={`فاکتور ${row.invoice_no || row.code}`} wide>
      {doc.isLoading ? <Loading /> : doc.error ? <ErrorBox error={doc.error} /> : d && (
        <div className="space-y-4 text-sm">
          <div className="grid grid-cols-2 gap-2">
            <Stat label="مبلغ فاکتور" value={toman(d.totals.total)} />
            <Stat label="سود ناخالص" value={d.totals.gross_profit != null ? toman(d.totals.gross_profit) : "—"} tone={(d.totals.gross_profit ?? 0) < 0 ? "danger" : "ok"} />
            <Stat label="بهای تمام‌شده" value={d.totals.cogs != null ? toman(d.totals.cogs) : "—"} />
            <Stat label="صرفه‌جویی مشتری" value={toman(d.totals.customer_saving)} sub="قیمت مصرف‌کننده − قیمت فروش" tone="ok" />
          </div>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-xs">
              <thead className="bg-surface-2 text-muted"><tr><th className="p-2 text-right">کالا</th><th className="p-2">تعداد</th><th className="p-2">مصرف‌کننده</th><th className="p-2">فروش</th><th className="p-2">خرید</th><th className="p-2">سود</th></tr></thead>
              <tbody>{d.items.map((it, i) => (
                <tr key={i} className="border-t border-line text-center"><td className="p-2 text-right">{it.name}</td><td className="p-2">{num(it.quantity)}</td>
                  <td className="p-2 tabular">{toman(it.consumer_price)}</td><td className="p-2 tabular">{toman(it.sale_price)}</td>
                  <td className="p-2 tabular">{it.cost_price != null ? toman(it.cost_price) : "—"}</td>
                  <td className={`p-2 tabular ${(it.line_profit ?? 0) < 0 ? "text-danger" : ""}`}>{it.line_profit != null ? toman(it.line_profit) : "—"}</td></tr>
              ))}</tbody>
            </table>
          </div>
          <Field label="یادداشت مالی (اختیاری)"><Textarea value={note} onChange={(e) => setNote(e.target.value)} className="min-h-16" /></Field>
          <div className="flex flex-wrap gap-2">
            {!row.finance_checked_at
              ? <Button loading={m.isPending} icon={<CheckCircle2 className="size-4" />} onClick={() => m.mutate(true)}>تایید بررسی مالی</Button>
              : <Button variant="secondary" loading={m.isPending} onClick={() => m.mutate(false)}>برداشتن تایید</Button>}
            <Button variant="secondary" icon={<Printer className="size-4" />} onClick={() => printFinanceCopy(d, "فروشگاه") || toast("اجازه باز شدن پنجره جدید را بدهید", "danger")}>چاپ نسخه مالی</Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
