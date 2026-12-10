import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, PageHeader, Sheet, useToast } from "../../../components/ui";
import DateInput, { jalaliLabel } from "../../../components/JalaliDate";
import { api } from "../../../lib/api";
import { useAuth } from "../../../lib/auth";
import { num } from "../../../lib/format";
import { ORDER_TONE, slotText, type OrderT } from "../../../lib/orders";

type Win = { weekday: number; start: string; end: string; capacity: number; is_active: boolean };
type Brief = { id: number; code: string; customer_name: string; status: string; status_display: string; address: string; delivery_date: string | null; delivery_start: string | null; delivery_end: string | null; schedule_note: string };
type Overview = {
  enabled: boolean; can_manage: boolean;
  config: { lead_minutes: number; days_ahead: number; windows: Win[]; closures: { id: number; date: string; note: string }[]; weekdays: string[] };
  board: ({ unscheduled: Brief[]; overdue: Brief[] } & Partial<{ date: string; weekday: string; closed: boolean; closed_note: string; total: number; slots: { start: string; end: string; capacity: number | null; custom: boolean; orders: Brief[] }[] }>)[];
};
// ترتیب نمایش هفته‌ی ایرانی: شنبه تا جمعه (weekday پایتون: دوشنبه=۰ … یکشنبه=۶)
const WEEK_ORDER = [5, 6, 0, 1, 2, 3, 4];

/** زمان ارسال یک سفارش را (فقط سرپرست فروش/مدیر) تعیین یا عوض می‌کند. */
export function ScheduleBox({ order }: { order: OrderT }) {
  const { user } = useAuth();
  const canSet = user?.store?.unit === "manager" || (user?.store?.unit === "sales" && !!user?.store?.is_head);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ date: order.delivery_date ?? "", start: order.delivery_start?.slice(0, 5) ?? "", end: order.delivery_end?.slice(0, 5) ?? "", note: order.schedule_note ?? "" });
  const qc = useQueryClient(); const toast = useToast();
  const m = useMutation({
    mutationFn: () => api.post(`/orders/${order.id}/schedule/`, { delivery_date: f.date, delivery_start: f.start, delivery_end: f.end || null, note: f.note }),
    onSuccess: () => { toast("زمان ارسال ثبت شد و مشتری باخبر شد"); setOpen(false); qc.invalidateQueries({ queryKey: ["orders"] }); qc.invalidateQueries({ queryKey: ["delivery"] }); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  return (
    <div className="mt-3 rounded-xl border border-line p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5"><CalendarClock className="size-4 text-muted" /> زمان ارسال: <b>{slotText(order)}</b></span>
        {canSet && ["new", "confirmed", "preparing", "ready", "out_for_delivery"].includes(order.status) && <Button size="sm" variant="secondary" onClick={() => setOpen(!open)}>{order.delivery_date ? "تغییر زمان" : "تعیین زمان"}</Button>}
      </div>
      {order.schedule_note && <p className="mt-1 text-xs text-muted">{order.schedule_note}</p>}
      {open && (
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <Field label="تاریخ"><DateInput value={f.date} onChange={(v) => setF({ ...f, date: v })} clearable={false} /></Field>
          <Field label="از ساعت"><Input type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} dir="ltr" /></Field>
          <Field label="تا ساعت"><Input type="time" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} dir="ltr" /></Field>
          <Field label="توضیح برای مشتری (اختیاری)" className="sm:col-span-3"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="مثلا: پیک عصر در دسترس است" /></Field>
          <Button className="sm:col-span-3" loading={m.isPending} disabled={!f.date || !f.start} onClick={() => m.mutate()}>ثبت و اطلاع به مشتری</Button>
        </div>
      )}
    </div>
  );
}

function OrderRow({ o, onPick }: { o: Brief; onPick: (o: Brief) => void }) {
  return (
    <button onClick={() => onPick(o)} className="flex w-full items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2 text-right text-sm">
      <span className="min-w-0 truncate"><b dir="ltr">{o.code}</b> · {o.customer_name} <span className="text-xs text-muted">{o.address}</span></span>
      <Badge tone={ORDER_TONE[o.status]}>{o.status_display}</Badge>
    </button>
  );
}

/** برنامه‌ی ارسال: بازه‌های هر روز با سفارش‌هایشان، سفارش‌های بی‌زمان، و (برای سرپرست فروش) تنظیم بازه‌ها و روزهای تعطیل. */
export default function DeliverySchedule() {
  const [days, setDays] = useState(3);
  const q = useQuery({ queryKey: ["delivery", days], queryFn: () => api.get<Overview>("/erp/delivery/", { days }) });
  const [picked, setPicked] = useState<Brief | null>(null);
  const [cfg, setCfg] = useState(false);
  const d = q.data;
  return (
    <div className="space-y-4">
      <PageHeader title="زمان‌بندی ارسال" subtitle="سفارش‌هایی که خارج از ساعت کاری ثبت می‌شوند، در بازه‌ی انتخابی مشتری یا زمانی که شما تعیین می‌کنید ارسال می‌شوند." actions={d?.can_manage ? <Button variant="secondary" onClick={() => setCfg(true)}>تنظیم بازه‌ها</Button> : undefined} />
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : d && (
        <>
          {!d.enabled && <Card className="p-3 text-sm text-muted">هنوز بازه‌ای تعریف نشده؛ مشتری زمان انتخاب نمی‌کند و سفارش‌ها «در اسرع وقت» ارسال می‌شوند. {d.can_manage && "از «تنظیم بازه‌ها» شروع کنید."}</Card>}
          {d.board[0].overdue.length > 0 && <Card className="space-y-2 p-3"><h3 className="text-sm font-semibold text-danger">گذشته‌ی ارسال‌نشده ({num(d.board[0].overdue.length)})</h3>{d.board[0].overdue.map((o) => <OrderRow key={o.id} o={o} onPick={setPicked} />)}</Card>}
          {d.board[0].unscheduled.length > 0 && <Card className="space-y-2 p-3"><h3 className="text-sm font-semibold text-warn">بدون زمان ارسال — در اسرع وقت ({num(d.board[0].unscheduled.length)})</h3>{d.board[0].unscheduled.map((o) => <OrderRow key={o.id} o={o} onPick={setPicked} />)}</Card>}
          {d.board.slice(1).map((day) => (
            <Card key={day.date} className="space-y-2 p-3">
              <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">{day.weekday} {jalaliLabel(day.date!)}</h3>
                {day.closed ? <Badge tone="danger">تعطیل{day.closed_note && `: ${day.closed_note}`}</Badge> : <Badge>{num(day.total ?? 0)} سفارش</Badge>}</div>
              {!day.slots?.length && <p className="text-xs text-muted">بازه‌ای برای این روز تعریف نشده.</p>}
              {day.slots?.map((s) => (
                <div key={s.start} className="rounded-xl border border-line p-2">
                  <div className="mb-1 flex items-center justify-between text-xs"><b className="tabular">{s.start}{s.end && `–${s.end}`}{s.custom && " (زمان دستی)"}</b>
                    <span className={s.capacity != null && s.orders.length > s.capacity ? "text-danger" : "text-muted"}>{num(s.orders.length)}{s.capacity != null && ` از ${num(s.capacity)}`}</span></div>
                  <div className="space-y-1">{s.orders.map((o) => <OrderRow key={o.id} o={o} onPick={setPicked} />)}</div>
                </div>
              ))}
            </Card>
          ))}
          <Button variant="ghost" onClick={() => setDays(days + 4)}>نمایش روزهای بیشتر</Button>
          {cfg && <ConfigSheet o={d} onClose={() => setCfg(false)} />}
        </>
      )}
      {picked && <PickedSheet id={picked.id} onClose={() => setPicked(null)} />}
    </div>
  );
}

function PickedSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const q = useQuery({ queryKey: ["order", id], queryFn: () => api.get<OrderT>(`/orders/${id}/`) });
  return <Sheet open onClose={onClose} title="زمان ارسال سفارش">{q.data ? <><p className="mb-2 text-sm"><b dir="ltr">{q.data.code}</b> · {q.data.customer_name}</p><p className="mb-2 text-xs text-muted">{q.data.address}</p><ScheduleBox order={q.data} /></> : <Loading />}</Sheet>;
}

function ConfigSheet({ o, onClose }: { o: Overview; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [wins, setWins] = useState<Win[]>(o.config.windows.map((w) => ({ ...w })));
  const [lead, setLead] = useState(String(o.config.lead_minutes));
  const [ahead, setAhead] = useState(String(o.config.days_ahead));
  const [cDate, setCDate] = useState(""); const [cNote, setCNote] = useState("");
  const save = useMutation({
    mutationFn: () => api.put("/erp/delivery/config/", { lead_minutes: Number(lead), days_ahead: Number(ahead), windows: wins }),
    onSuccess: () => { toast("بازه‌ها ذخیره شد"); qc.invalidateQueries({ queryKey: ["delivery"] }); onClose(); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const addClosure = useMutation({
    mutationFn: () => api.post("/erp/delivery/closures/", { date: cDate, note: cNote }),
    onSuccess: () => { setCDate(""); setCNote(""); qc.invalidateQueries({ queryKey: ["delivery"] }); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const delClosure = useMutation({ mutationFn: (id: number) => api.del(`/erp/delivery/closures/${id}/`), onSuccess: () => qc.invalidateQueries({ queryKey: ["delivery"] }) });
  const set = (i: number, p: Partial<Win>) => setWins(wins.map((w, j) => (j === i ? { ...w, ...p } : w)));
  const addTo = (weekday: number) => setWins([...wins, { weekday, start: "09:00", end: "11:00", capacity: 10, is_active: true }]);
  const copyAll = (from: number) => {
    const src = wins.filter((w) => w.weekday === from);
    setWins([...wins.filter((w) => w.weekday === from || !WEEK_ORDER.includes(w.weekday)), ...WEEK_ORDER.filter((d) => d !== from && d !== 4).flatMap((d) => src.map((w) => ({ ...w, weekday: d })))]);
  };
  return (
    <Sheet open onClose={onClose} title="تنظیم بازه‌های ارسال" wide
      footer={<Button className="w-full" loading={save.isPending} onClick={() => save.mutate()}>ذخیره بازه‌ها</Button>}>
      <p className="mb-3 text-xs leading-6 text-muted">اگر هیچ بازه‌ی فعالی نباشد، مشتری زمانی انتخاب نمی‌کند و سفارش «در اسرع وقت» ارسال می‌شود. ظرفیت = حداکثر تعداد سفارش در آن بازه؛ بعد از پر شدن، بازه برای مشتری بسته می‌شود.</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="حداقل فاصله تا شروع بازه (دقیقه)" hint="سفارشی که نزدیک شروع بازه ثبت شود به بازه‌ی بعدی می‌رود"><Input type="number" value={lead} onChange={(e) => setLead(e.target.value)} dir="ltr" /></Field>
        <Field label="تا چند روز آینده قابل انتخاب باشد"><Input type="number" value={ahead} onChange={(e) => setAhead(e.target.value)} dir="ltr" /></Field>
      </div>
      <div className="mt-4 space-y-3">
        {WEEK_ORDER.map((d) => (
          <div key={d} className="rounded-xl border border-line p-2">
            <div className="mb-1 flex items-center justify-between"><b className="text-sm">{o.config.weekdays[d]}</b>
              <span className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => copyAll(d)}>کپی در همه‌ی روزها</Button><Button size="sm" variant="soft" onClick={() => addTo(d)}><Plus className="size-4" /> بازه</Button></span></div>
            {wins.map((w, i) => w.weekday !== d ? null : (
              <div key={i} className="mt-1 flex flex-wrap items-center gap-2">
                <Input type="time" value={w.start} onChange={(e) => set(i, { start: e.target.value })} dir="ltr" className="w-28" />
                <span>تا</span>
                <Input type="time" value={w.end} onChange={(e) => set(i, { end: e.target.value })} dir="ltr" className="w-28" />
                <Input type="number" value={w.capacity} onChange={(e) => set(i, { capacity: Number(e.target.value) })} dir="ltr" className="w-20" aria-label="ظرفیت" />
                <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={w.is_active} onChange={(e) => set(i, { is_active: e.target.checked })} /> فعال</label>
                <button onClick={() => setWins(wins.filter((_, j) => j !== i))} aria-label="حذف بازه"><Trash2 className="size-4 text-danger" /></button>
              </div>
            ))}
          </div>
        ))}
      </div>
      <h3 className="mb-2 mt-5 text-sm font-semibold">روزهای تعطیل ارسال</h3>
      <div className="flex flex-wrap gap-2">{o.config.closures.map((c) => <Badge key={c.id} tone="danger">{jalaliLabel(c.date)}{c.note && ` · ${c.note}`} <button className="mr-1" onClick={() => delClosure.mutate(c.id)} aria-label="حذف">×</button></Badge>)}</div>
      <div className="mt-2 grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <Field label="تاریخ"><DateInput value={cDate} onChange={setCDate} clearable={false} /></Field>
        <Field label="توضیح"><Input value={cNote} onChange={(e) => setCNote(e.target.value)} placeholder="مثلا تعطیل رسمی" /></Field>
        <Button variant="secondary" disabled={!cDate} loading={addClosure.isPending} onClick={() => addClosure.mutate()}>افزودن</Button>
      </div>
    </Sheet>
  );
}
