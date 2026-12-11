import { useQuery } from "@tanstack/react-query";
import { CalendarClock, Phone, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Card, Empty, ErrorBox, Input, Loading, PageHeader } from "../../../components/ui";
import { api, type Page } from "../../../lib/api";
import { ago, num, telLink, toman } from "../../../lib/format";
import { ORDER_TONE, slotText, stageInfo, type OrderT } from "../../../lib/orders";
import { PickedSheet } from "./DeliverySchedule";

/** پیگیری سفارش: وقتی مشتری تماس می‌گیرد، با کد سفارش، نام یا شماره‌ی تلفن پیدایش می‌کنید و وضعیت کامل را می‌بینید. */
export default function OrderTrack() {
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => { const t = setTimeout(() => setTerm(text.trim()), 350); return () => clearTimeout(t); }, [text]);
  const q = useQuery({
    queryKey: ["order-track", term],
    queryFn: () => api.get<Page<OrderT>>("/orders/", { search: term || undefined, track: 1, page_size: 30 }),
    refetchInterval: 30_000,
  });
  const rows = q.data?.results ?? [];
  return (
    <div className="space-y-4">
      <PageHeader title="پیگیری سفارش" subtitle="کد سفارش، نام یا شماره‌ی تلفن مشتری را بنویسید تا وضعیت دقیق سفارش را ببینید: تایید فروش، انبار، پیک و تحویل." />
      <div className="relative">
        <Search className="absolute right-3 top-1/2 size-5 -translate-y-1/2 text-muted" />
        <Input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="مثلا SDQ5LKBMN یا ۰۹۱۲… یا نام مشتری" className="h-12 pr-10 text-base" />
      </div>
      {!term && <p className="text-xs text-muted">آخرین سفارش‌ها نمایش داده می‌شود؛ برای یافتن سفارش مشخص بالا جستجو کنید.</p>}
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : !rows.length ? (
        <Card><Empty title="سفارشی پیدا نشد" icon={<Search className="size-7" />}>کد را کامل و شماره را بدون فاصله بنویسید، یا بخشی از نام مشتری را امتحان کنید.</Empty></Card>
      ) : (
        <div className="space-y-2">
          {rows.map((o) => {
            const st = stageInfo(o);
            return (
              <Card key={o.id} className="cursor-pointer p-3 hover:border-brand/40" onClick={() => setOpen(o.id)}>
                <div className="flex items-center justify-between gap-2">
                  <b dir="ltr" className="text-sm">{o.code}</b>
                  <Badge tone={ORDER_TONE[o.status]}>{o.status_display}</Badge>
                </div>
                <div className="mt-1.5 text-sm font-medium">{st.title}</div>
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                  <span>{o.customer_name}</span>
                  {o.customer_phone && <a href={telLink(o.customer_phone)} onClick={(e) => e.stopPropagation()} dir="ltr" className="inline-flex items-center gap-1 text-brand"><Phone className="size-3" />{o.customer_phone}</a>}
                  <span>{ago(o.created_at)}</span>
                  {o.total != null && <span className="tabular">{toman(o.total)}</span>}
                  {o.delivery === "delivery" && o.delivery_date && <span className="inline-flex items-center gap-1"><CalendarClock className="size-3" />{slotText(o)}</span>}
                  {o.courier_name && <span>پیک: {o.courier_name}</span>}
                </div>
              </Card>
            );
          })}
          {(q.data?.count ?? 0) > rows.length && <p className="text-center text-xs text-muted">{num(q.data!.count)} سفارش پیدا شد؛ جستجو را دقیق‌تر کنید.</p>}
        </div>
      )}
      {open != null && <PickedSheet id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
