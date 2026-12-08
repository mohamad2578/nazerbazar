import { useQuery } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
import { useState } from "react";
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader, Segmented, Stat } from "../../../components/ui";
import { api } from "../../../lib/api";
import { date, num, toman } from "../../../lib/format";

type Lot = { product: number; name: string; qty: number; bought: number; expiry_date: string; batch_no: string; brand: string; company: string; purchased_on: string; shelf: string; days_left: number; unit_cost: number | null };

/** مانده‌ی خریدهای منقضی‌شده یا نزدیک به انقضا (برآورد به روش «اول کوتاه‌ترین انقضا خارج می‌شود»). */
export default function Expiry() {
  const [days, setDays] = useState("60");
  const q = useQuery({ queryKey: ["expiry", days], queryFn: () => api.get<{ expired: Lot[]; soon: Lot[] }>("/erp/expiry/", { days }) });
  const d = q.data;
  const loss = (d?.expired ?? []).reduce((s, l) => s + (l.unit_cost ?? 0) * l.qty, 0);
  const hasCost = !!d?.expired.some((l) => l.unit_cost != null);
  return (
    <div className="space-y-4">
      <PageHeader title="تاریخ انقضا" subtitle="تاریخ انقضا را واحد خرید هنگام ثبت فاکتور خرید وارد می‌کند. مانده‌ی هر خرید برآورد می‌شود؛ پیش از انقضا تخفیف بدهید یا ضایعات را در انبار ثبت کنید." />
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
