import { useQuery } from "@tanstack/react-query";
import { FileText, Printer, Search } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, cx, Empty, Input, Loading, PageHeader, Select, useToast } from "../../../components/ui";
import { api, type Page } from "../../../lib/api";
import { printSalesInvoice, type InvoiceData } from "../../../lib/erp";
import { date, num, toman } from "../../../lib/format";
import { PAY_TONE, STAGE, type OrderT } from "../../../lib/orders";

/** بایگانی فاکتورهای فروش: جستجو بر اساس شماره فاکتور، نام یا موبایل مشتری و چاپ فاکتور رسمی. */
export default function Invoices() {
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const q = useQuery({
    queryKey: ["erp-invoices", search, status],
    queryFn: () => api.get<Page<OrderT>>("/orders/", { search, status, page_size: 60 }),
  });
  const print = async (o: OrderT) => {
    setBusy(o.id);
    try {
      const data = await api.get<InvoiceData>(`/orders/${o.id}/invoice/`);
      if (!printSalesInvoice(data)) toast("اجازه باز شدن پنجره جدید را بدهید", "danger");
    } catch (e) {
      toast((e as Error).message, "danger");
    } finally {
      setBusy(null);
    }
  };
  const rows = q.data?.results ?? [];
  const live = rows.filter((o) => o.status !== "canceled");
  const sum = live.reduce((t, o) => t + o.total, 0);
  const PrintBtn = ({ o }: { o: OrderT }) => <Button size="sm" variant="secondary" loading={busy === o.id} icon={<Printer className="size-4" />} onClick={() => print(o)}>چاپ</Button>;
  const PayBadge = ({ o }: { o: OrderT }) => <Badge tone={PAY_TONE[o.payment_status]}>{o.payment_status_display}</Badge>;
  return (
    <div className="space-y-4">
      <PageHeader title="فاکتورهای فروش" subtitle="هر سفارش یک فاکتور با شماره ترتیبی دارد؛ فاکتور رسمی (با مالیات و مبلغ به حروف) را چاپ یا PDF کنید." />
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative sm:w-80">
          <Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="شماره فاکتور، نام یا موبایل مشتری" className="pr-9" />
        </div>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="sm:w-48">
          <option value="">همه وضعیت‌ها</option><option value="delivered">تحویل‌شده</option><option value="out_for_delivery">در مسیر</option>
          <option value="ready">آماده تحویل</option><option value="canceled">لغوشده</option>
        </Select>
        {!!rows.length && <div className="text-xs text-muted sm:mr-auto sm:self-center">{num(rows.length)} فاکتور · جمع غیرلغوشده‌ها: <b className="tabular text-ink">{toman(sum)}</b></div>}
      </div>
      {q.isLoading ? <Loading /> : !rows.length ? <Card><Empty title="فاکتوری پیدا نشد" icon={<FileText className="size-7" />} /></Card> : (
        <>
          {/* رایانه: جدول هم‌تراز */}
          <Card className="hidden overflow-hidden md:block">
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-xs text-muted">
                <tr>{["شماره فاکتور", "مشتری", "تاریخ", "روش پرداخت", "پرداخت", "وضعیت", "مبلغ", ""].map((h) => <th key={h} className="px-3 py-2.5 text-right font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((o) => {
                  const st = STAGE[o.status] ?? STAGE.delivered;
                  return (
                    <tr key={o.id} className={cx("hover:bg-surface-2/60", o.status === "canceled" && "opacity-60")}>
                      <td className="px-3 py-2.5 font-bold tabular" dir="ltr"><span className="block text-right">{o.invoice_no || o.code}</span></td>
                      <td className="px-3 py-2.5">{o.customer_name || "—"}</td>
                      <td className="px-3 py-2.5 text-muted tabular">{date(o.created_at)}</td>
                      <td className="px-3 py-2.5 text-muted">{o.payment_method_display}</td>
                      <td className="px-3 py-2.5"><PayBadge o={o} /></td>
                      <td className="px-3 py-2.5"><span className="inline-flex items-center gap-1.5 text-xs font-semibold"><span className={cx("size-2.5 rounded-full", st.dot)} />{o.status_display}</span></td>
                      <td className={cx("px-3 py-2.5 font-bold tabular", o.status === "canceled" && "line-through")}>{toman(o.total)}</td>
                      <td className="px-3 py-2.5 text-left"><PrintBtn o={o} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
          {/* موبایل: کارت */}
          <div className="space-y-2 md:hidden">
            {rows.map((o) => {
              const st = STAGE[o.status] ?? STAGE.delivered;
              return (
                <div key={o.id} className={cx("rounded-2xl border border-line border-r-4 p-3", st.row, o.status === "canceled" && "opacity-70")}>
                  <div className="flex items-center justify-between gap-2">
                    <b dir="ltr" className="tabular">{o.invoice_no || o.code}</b>
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold"><span className={cx("size-2.5 rounded-full", st.dot)} />{o.status_display}</span>
                  </div>
                  <div className="mt-1 text-sm">{o.customer_name || "—"}</div>
                  <div className="mt-0.5 text-xs text-muted">{date(o.created_at)} · {o.payment_method_display}</div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2"><b className={cx("tabular", o.status === "canceled" && "line-through")}>{toman(o.total)}</b><PayBadge o={o} /></span>
                    <PrintBtn o={o} />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
