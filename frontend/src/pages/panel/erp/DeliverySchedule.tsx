import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, cx, ErrorBox, Field, Input, Loading, PageHeader, PriceInput, Sheet, useToast } from "../../../components/ui";
import DateInput, { jalaliLabel } from "../../../components/JalaliDate";
import { api } from "../../../lib/api";
import { useAuth } from "../../../lib/auth";
import { num, telLink, toman, toToman } from "../../../lib/format";
import { toIntRial } from "../../../lib/erp";
import { slotText, type OrderT } from "../../../lib/orders";
import { unitOf } from "../../../lib/units";
import { OrderSheet } from "../Orders";

type Win = { weekday: number; start: string; end: string; capacity: number; is_active: boolean; outside_hours?: boolean };
type Brief = { id: number; code: string; customer_name: string; customer_phone: string; items: number | null; total: number | null; payment: string; paid: boolean | null; note: string; status: string; status_display: string; address: string; delivery_date: string | null; delivery_start: string | null; delivery_end: string | null; schedule_note: string };
type Overview = {
  enabled: boolean; can_manage: boolean;
  config: { lead_minutes: number; days_ahead: number; open_time: string; close_time: string; slot_mode: "choose" | "auto"; open_delivery: "asap" | "slots"; asap_minutes: number; delivery_fee: number; free_delivery_over: number | null; delivery_tiers: { from: number; percent: number }[]; windows: Win[]; closures: { id: number; date: string; note: string }[]; weekdays: string[] };
  board: ({ unscheduled: Brief[]; overdue: Brief[] } & Partial<{ date: string; weekday: string; closed: boolean; closed_note: string; total: number; slots: { start: string; end: string; capacity: number | null; custom: boolean; orders: Brief[] }[] }>)[];
};
// ترتیب نمایش هفته‌ی ایرانی: شنبه تا جمعه (weekday پایتون: دوشنبه=۰ … یکشنبه=۶)
const WEEK_ORDER = [5, 6, 0, 1, 2, 3, 4];

const fa = (t: string) => t.replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[+d]);
/** ساعت‌های هر ۳۰ دقیقه از ۰۶:۰۰ تا ۲۳:۳۰ */
const TIMES = Array.from({ length: 36 }, (_, i) => { const m = 6 * 60 + i * 30; return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; });
const addMin = (t: string, mins: number) => { const [h, m] = t.split(":").map(Number); const x = Math.min(23 * 60 + 59, h * 60 + m + mins); return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };
const isoLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** انتخاب ساعت با فهرست کشویی (به‌جای تایپ ساعت) */
function TimeSelect({ value, onChange, className }: { value: string; onChange: (v: string) => void; className?: string }) {
  const opts = value && !TIMES.includes(value) ? [value, ...TIMES] : TIMES;
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={cx("h-11 rounded-xl border border-line bg-surface px-2 text-sm tabular", className)}>
      <option value="">ساعت…</option>
      {opts.map((t) => <option key={t} value={t}>{fa(t)}</option>)}
    </select>
  );
}

/** زمان ارسال یک سفارش را (فقط سرپرست فروش/مدیر) تعیین یا عوض می‌کند. */
export function ScheduleBox({ order }: { order: OrderT }) {
  const { user } = useAuth();
  const canSet = user?.store?.unit === "manager" || (user?.store?.unit === "sales" && !!user?.store?.is_head);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ date: order.delivery_date ?? "", start: order.delivery_start?.slice(0, 5) ?? "", end: order.delivery_end?.slice(0, 5) ?? "", note: order.schedule_note ?? "" });
  const [dur, setDur] = useState(120);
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
        <div className="mt-3 space-y-3">
          <div>
            <div className="mb-1 text-xs text-muted">روز ارسال</div>
            <div className="flex flex-wrap gap-2">
              {[["امروز", 0], ["فردا", 1], ["پس‌فردا", 2]].map(([l, n]) => {
                const d = new Date(); d.setDate(d.getDate() + (n as number)); const v = isoLocal(d);
                return <button key={l as string} type="button" onClick={() => setF({ ...f, date: v })}
                  className={cx("h-10 rounded-xl border px-4 text-sm", f.date === v ? "border-brand bg-brand-soft text-brand" : "border-line")}>{l}</button>;
              })}
              <div className="min-w-40 flex-1"><DateInput value={f.date} onChange={(v) => setF({ ...f, date: v })} clearable={false} placeholder="تاریخ دیگر" /></div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div><div className="mb-1 text-xs text-muted">ساعت تحویل</div><TimeSelect className="w-full" value={f.start} onChange={(v) => setF({ ...f, start: v, end: v ? addMin(v, dur) : "" })} /></div>
            <div><div className="mb-1 text-xs text-muted">مدت بازه</div>
              <select className="h-11 w-full rounded-xl border border-line bg-surface px-2 text-sm" value={dur} onChange={(e) => { const d = Number(e.target.value); setDur(d); if (f.start) setF({ ...f, end: d ? addMin(f.start, d) : "" }); }}>
                <option value={60}>۱ ساعت</option><option value={120}>۲ ساعت</option><option value={180}>۳ ساعت</option><option value={0}>فقط ساعت شروع</option>
              </select></div>
          </div>
          {f.date && f.start && <p className="rounded-lg bg-surface-2 px-3 py-2 text-xs">خلاصه: {jalaliLabel(f.date)} · {fa(f.start)}{f.end && ` تا ${fa(f.end)}`}</p>}
          <Field label="توضیح برای مشتری (اختیاری)"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="مثلا: پیک عصر در دسترس است" /></Field>
          <Button className="w-full" loading={m.isPending} disabled={!f.date || !f.start} onClick={() => m.mutate()}>ثبت و اطلاع به مشتری</Button>
        </div>
      )}
    </div>
  );
}

/** رنگ هر مرحله‌ی سفارش در برنامه‌ی ارسال: نوار و زمینه‌ی رنگی تا سرپرست با یک نگاه بفهمد کار هر سفارش کجاست. (کلاس‌ها کامل نوشته شده‌اند تا Tailwind حذفشان نکند) */
const STAGE: Record<string, { label: string; row: string; dot: string }> = {
  awaiting_payment: { label: "منتظر پرداخت", row: "border-r-slate-400 bg-slate-400/10", dot: "bg-slate-400" },
  new: { label: "جدید — منتظر تایید", row: "border-r-amber-500 bg-amber-500/15", dot: "bg-amber-500" },
  confirmed: { label: "تایید شده — نوبت انبار", row: "border-r-sky-500 bg-sky-500/15", dot: "bg-sky-500" },
  preparing: { label: "در حال آماده‌سازی", row: "border-r-violet-500 bg-violet-500/15", dot: "bg-violet-500" },
  ready: { label: "آماده — منتظر پیک", row: "border-r-emerald-500 bg-emerald-500/15", dot: "bg-emerald-500" },
  out_for_delivery: { label: "در مسیر مشتری", row: "border-r-fuchsia-500 bg-fuchsia-500/15", dot: "bg-fuchsia-500" },
  delivered: { label: "تحویل شده", row: "border-r-stone-400 bg-stone-400/10", dot: "bg-stone-400" },
  canceled: { label: "لغو شده", row: "border-r-red-500 bg-red-500/10", dot: "bg-red-500" },
};

/** راهنمای رنگ‌ها بالای برنامه‌ی ارسال */
function StageLegend() {
  return (
    <Card className="flex flex-wrap items-center gap-x-4 gap-y-1.5 p-3 text-xs">
      <span className="font-semibold">رنگ سفارش‌ها:</span>
      {["new", "confirmed", "preparing", "ready", "out_for_delivery", "delivered", "canceled", "awaiting_payment"].map((k) => (
        <span key={k} className="inline-flex items-center gap-1.5"><span className={cx("size-3 rounded-full", STAGE[k].dot)} />{STAGE[k].label}</span>
      ))}
    </Card>
  );
}

/** یک سفارش در برنامه‌ی ارسال: خریدار، تلفن، نشانی، اقلام، مبلغ و وضعیت پرداخت */
function OrderRow({ o, onPick }: { o: Brief; onPick: (o: Brief) => void }) {
  const st = STAGE[o.status] ?? STAGE.delivered;
  return (
    <div role="button" tabIndex={0} onClick={() => onPick(o)} onKeyDown={(e) => e.key === "Enter" && onPick(o)}
      className={cx("w-full cursor-pointer rounded-lg border-r-4 p-2.5 text-right text-sm hover:brightness-95", st.row)}>
      <div className="flex items-center justify-between gap-2">
        <b dir="ltr" className="text-xs">{o.code}</b>
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold"><span className={cx("size-2.5 rounded-full", st.dot)} />{o.status_display}</span>
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
        <span className="font-medium">{o.customer_name || "—"}</span>
        {o.customer_phone && <a href={telLink(o.customer_phone)} onClick={(e) => e.stopPropagation()} dir="ltr" className="text-xs tabular text-brand">{o.customer_phone}</a>}
      </div>
      {o.address && <div className="mt-0.5 line-clamp-2 text-xs leading-5 text-muted">{o.address}</div>}
      <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
        {o.items ? <span className="rounded-md bg-surface px-1.5 py-0.5 tabular">{num(o.items)} قلم کالا</span> : null}
        {o.total != null && <span className="rounded-md bg-surface px-1.5 py-0.5 font-semibold tabular">{toman(o.total, false)} تومان</span>}
        {o.payment && <span className={cx("rounded-md px-1.5 py-0.5", o.paid ? "bg-ok/10 text-ok" : "bg-warn/15 text-warn")}>{o.payment}{o.paid ? " · پرداخت‌شده" : " · پرداخت‌نشده"}</span>}
        {o.note && <span className="rounded-md bg-surface px-1.5 py-0.5 text-muted" title={o.note}>توضیح مشتری دارد</span>}
      </div>
    </div>
  );
}

/** فهرست سفارش‌های یک بازه؛ اگر زیاد باشد فقط چند تای اول و دکمه‌ی «نمایش همه» */
function OrderList({ orders, onPick, limit = 3 }: { orders: Brief[]; onPick: (o: Brief) => void; limit?: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? orders : orders.slice(0, limit);
  return (
    <div className="space-y-1.5">
      {shown.map((o) => <OrderRow key={o.id} o={o} onPick={onPick} />)}
      {orders.length > limit && <button type="button" onClick={() => setAll(!all)} className="w-full rounded-lg py-1.5 text-center text-xs text-brand">{all ? "نمایش کمتر" : `نمایش همه‌ی ${num(orders.length)} سفارش`}</button>}
    </div>
  );
}

/** برنامه‌ی ارسال: بازه‌های هر روز با سفارش‌هایشان، سفارش‌های بی‌زمان، و (برای سرپرست فروش) تنظیم بازه‌ها و روزهای تعطیل. */
export default function DeliverySchedule() {
  const [days, setDays] = useState(3);
  const q = useQuery({ queryKey: ["delivery", days], queryFn: () => api.get<Overview>("/erp/delivery/", { days }) });
  const [picked, setPicked] = useState<Brief | null>(null);
  const [cfg, setCfg] = useState(false);
  const [adv, setAdv] = useState(false);
  const d = q.data;
  return (
    <div className="space-y-4">
      <PageHeader title="زمان‌بندی ارسال" subtitle="سفارش‌هایی که خارج از ساعت کاری ثبت می‌شوند، در بازه‌ی انتخابی مشتری یا زمانی که شما تعیین می‌کنید ارسال می‌شوند." actions={d?.can_manage ? <Button variant="secondary" onClick={() => setCfg(true)}>تنظیمات ارسال</Button> : undefined} />
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : d && (
        <>
          <HoursSummary c={d.config} />
          {!d.enabled && (
            <Card className="space-y-2 border-brand/40 bg-brand-soft/40 p-4">
              <h3 className="font-semibold">هنوز زمان تحویل تعریف نشده</h3>
              <p className="text-sm leading-7 text-muted">تا زمان تحویل تعریف نکنید، مشتری زمانی نمی‌بیند و سفارش‌ها «در اسرع وقت» می‌روند. تعریفش حدود یک دقیقه طول می‌کشد و فقط چند سؤال ساده دارد.</p>
              {d.can_manage ? <Button onClick={() => setCfg(true)}>شروع تنظیم زمان تحویل</Button> : <p className="text-xs text-muted">این تنظیم را مدیر فروشگاه یا سرپرست فروش انجام می‌دهد.</p>}
            </Card>
          )}
          {d.board[0].overdue.length > 0 && <Card className="space-y-2 p-3"><h3 className="text-sm font-semibold text-danger">گذشته‌ی ارسال‌نشده ({num(d.board[0].overdue.length)})</h3><OrderList orders={d.board[0].overdue} onPick={setPicked} limit={5} /></Card>}
          {d.board[0].unscheduled.length > 0 && <Card className="space-y-2 p-3"><h3 className="text-sm font-semibold text-warn">بدون زمان ارسال — در اسرع وقت ({num(d.board[0].unscheduled.length)})</h3><OrderList orders={d.board[0].unscheduled} onPick={setPicked} limit={5} /></Card>}
          <StageLegend />
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {d.board.slice(1).filter((day) => d.enabled || !!day.total || day.closed).map((day, idx) => <DayBlock key={day.date} day={day} today={idx === 0} onPick={setPicked} />)}
          </div>
          <Button variant="ghost" onClick={() => setDays(days + 4)}>نمایش روزهای بیشتر</Button>
          {cfg && <SimpleSetup o={d} onClose={() => setCfg(false)} onAdvanced={() => { setCfg(false); setAdv(true); }} />}
          {adv && <ConfigSheet o={d} onClose={() => setAdv(false)} />}
        </>
      )}
      {picked && <PickedSheet id={picked.id} onClose={() => setPicked(null)} />}
    </div>
  );
}

type DayT = NonNullable<Overview["board"][number]> & { date?: string };

/** یک روز برنامه‌ی ارسال: سربرگ، بازه‌ها با نوار پر شدن ظرفیت، و سفارش‌های هر بازه */
function DayBlock({ day, today, onPick }: { day: DayT; today: boolean; onPick: (o: Brief) => void }) {
  const empty = !day.slots?.length;
  return (
    <Card className={cx("flex flex-col overflow-hidden", today && "border-brand/60", day.closed && "opacity-75")}>
      <div className={cx("flex items-center justify-between gap-2 px-3 py-2.5", today ? "bg-brand text-brand-ink" : "bg-surface-2")}>
        <div className="font-semibold">{day.weekday}{today && <span className="mr-1.5 text-xs font-normal opacity-90">(امروز)</span>}
          <div className={cx("text-xs font-normal tabular", today ? "opacity-90" : "text-muted")}>{jalaliLabel(day.date!)}</div></div>
        {day.closed ? <Badge tone="danger">تعطیل{day.closed_note && `: ${day.closed_note}`}</Badge>
          : <span className={cx("rounded-full px-2.5 py-1 text-xs tabular", today ? "bg-white/20" : "bg-surface text-muted")}>{num(day.total ?? 0)} سفارش</span>}
      </div>
      <div className="flex-1 space-y-2 p-2.5">
        {empty && <p className="py-3 text-center text-xs text-muted">{day.closed ? "ارسال ندارد" : "بازه‌ای برای این روز تعریف نشده"}</p>}
        {day.slots?.map((s) => {
          const used = s.orders.length;
          const pct = s.capacity ? Math.min(100, Math.round((used / s.capacity) * 100)) : 0;
          const over = s.capacity != null && used > s.capacity;
          return (
            <div key={s.start} className="rounded-xl border border-line p-2.5">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="font-semibold tabular">{s.end ? <>از {fa(s.start)} تا {fa(s.end)}</> : <>ساعت {fa(s.start)}</>}{s.custom && <span className="mr-1.5 text-[11px] font-normal text-muted">(زمان دستی)</span>}</span>
                <span className={cx("text-xs tabular", over ? "font-semibold text-danger" : "text-muted")}>{num(used)}{s.capacity != null && ` از ${num(s.capacity)}`}</span>
              </div>
              {s.capacity != null && <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2"><div className={cx("h-full rounded-full", over ? "bg-danger" : pct >= 100 ? "bg-warn" : "bg-brand")} style={{ width: `${pct}%` }} /></div>}
              {used > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {Object.keys(STAGE).filter((k) => s.orders.some((o) => o.status === k)).map((k) => (
                    <span key={k} className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] tabular", STAGE[k].row.split(" ")[1])} title={STAGE[k].label}>
                      <span className={cx("size-2 rounded-full", STAGE[k].dot)} />{num(s.orders.filter((o) => o.status === k).length)}
                    </span>
                  ))}
                </div>
              )}
              {used > 0 && <div className="mt-2"><OrderList orders={s.orders} onPick={onPick} /></div>}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** جزئیات کامل سفارش (همان پنجره‌ی صفحه‌ی سفارش‌ها) با ادامه‌ی مراحل خرید: تایید، آماده‌سازی، پیک، تحویل و لغو */
export function PickedSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const { user } = useAuth();
  const q = useQuery({ queryKey: ["order", id], queryFn: () => api.get<OrderT>(`/orders/${id}/`, { track: 1 }) });
  if (!q.data) return <Sheet open onClose={onClose} title="سفارش"><Loading /></Sheet>;
  const unit = unitOf(user);
  const featured = !!user!.store?.is_featured;
  const canAct = (user!.role === "store" && (!featured || unit === "manager" || unit === "sales" || unit === "warehouse")) || user!.role === "admin";
  return <OrderSheet order={q.data} canAct={canAct} unit={featured ? unit : null} isHead={!!user!.store?.is_head} onClose={onClose} />;
}

type TierRow = { from: string; percent: string };
const tiersToRows = (t?: { from: number; percent: number }[]): TierRow[] => (t ?? []).map((x) => ({ from: String(toToman(x.from)), percent: String(x.percent) }));
const rowsToTiers = (r: TierRow[]) => r.filter((x) => x.from && Number(x.percent) > 0).map((x) => ({ from: toIntRial(x.from), percent: Number(x.percent) }));

/** پلکان تخفیف هزینه پیک: «از مبلغ … تا پله‌ی بعد … ٪ تخفیف»؛ بالاتر از سقف «ارسال رایگان» هم رایگان است. */
function TierEditor({ rows, onChange, fee, freeOver }: { rows: TierRow[]; onChange: (r: TierRow[]) => void; fee: string; freeOver: string }) {
  const set = (i: number, p: Partial<TierRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const feeN = Number(fee) || 0;
  return (
    <div className="space-y-2 rounded-xl bg-surface-2 p-3">
      <div className="text-sm font-medium">پلکان تخفیف هزینه پیک (اختیاری)</div>
      <p className="text-xs leading-6 text-muted">زیر اولین مبلغ، هزینه پیک کامل گرفته می‌شود. از هر مبلغ به بالا، درصد تخفیف همان پله اعمال می‌شود تا برسد به «ارسال رایگان برای خرید بالاتر از».</p>
      {rows.map((r, i) => (
        <div key={i} className="flex flex-wrap items-end gap-2">
          <div className="min-w-40 flex-1"><Field label={`از مبلغ (تومان)`}><PriceInput value={r.from} onChange={(v) => set(i, { from: v })} /></Field></div>
          <div className="w-28"><Field label="درصد تخفیف"><Input type="number" min={1} max={99} value={r.percent} onChange={(e) => set(i, { percent: e.target.value })} dir="ltr" className="text-left" /></Field></div>
          {feeN > 0 && Number(r.percent) > 0 && <span className="pb-3 text-xs text-muted">هزینه پیک: {toman(Math.round(feeN * (100 - Number(r.percent)) / 100) * 10)}</span>}
          <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} className="mb-1 grid size-9 place-items-center rounded-lg bg-surface text-danger" aria-label="حذف پله">×</button>
        </div>
      ))}
      {rows.length < 4 && <button type="button" onClick={() => onChange([...rows, { from: "", percent: rows.length ? String(Math.min(95, Number(rows[rows.length - 1].percent || 0) + 20)) : "50" }])} className="text-sm text-brand">+ افزودن پله‌ی تخفیف</button>}
      {!freeOver && rows.length > 0 && <p className="text-xs text-warn">برای اینکه بالاترین پله رایگان شود، «ارسال رایگان برای خرید بالاتر از» را هم پر کنید.</p>}
    </div>
  );
}

function ConfigSheet({ o, onClose }: { o: Overview; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [wins, setWins] = useState<Win[]>(o.config.windows.map((w) => ({ ...w })));
  const [lead, setLead] = useState(String(o.config.lead_minutes));
  const [ahead, setAhead] = useState(String(o.config.days_ahead));
  const [hasHours, setHasHours] = useState(!!o.config.open_time);
  const [openT, setOpenT] = useState(o.config.open_time || "08:00"); const [closeT, setCloseT] = useState(o.config.close_time || "20:00");
  const [mode, setMode] = useState(o.config.slot_mode);
  const [openDel, setOpenDel] = useState<"asap" | "slots">(o.config.open_delivery ?? "asap");
  const [asapMin, setAsapMin] = useState(String(o.config.asap_minutes ?? 60));
  const [fee, setFee] = useState(o.config.delivery_fee ? String(toToman(o.config.delivery_fee)) : "");
  const [freeOver, setFreeOver] = useState(o.config.free_delivery_over ? String(toToman(o.config.free_delivery_over)) : "");
  const [tiers, setTiers] = useState<TierRow[]>(tiersToRows(o.config.delivery_tiers));
  const [cDate, setCDate] = useState(""); const [cNote, setCNote] = useState("");
  const [qDays, setQDays] = useState<number[]>([5, 6, 0, 1, 2]); const [qFrom, setQFrom] = useState("09:00"); const [qTo, setQTo] = useState("17:00");
  const [qLen, setQLen] = useState(120); const [qCap, setQCap] = useState(10);
  const gen = () => {
    const made: Win[] = [];
    for (const d of qDays) for (let t = qFrom; t < qTo; ) { const e = addMin(t, qLen); if (e > qTo) break; made.push({ weekday: d, start: t, end: e, capacity: qCap, is_active: true }); if (e === t) break; t = e; }
    if (!made.length) { toast("بازه‌ای ساخته نشد؛ ساعت‌ها را بررسی کن", "danger"); return; }
    setWins([...wins.filter((w) => !qDays.includes(w.weekday)), ...made]);
    toast(`${num(made.length)} بازه ساخته شد؛ برای ثبت نهایی «ذخیره بازه‌ها» را بزن`);
  };
  const save = useMutation({
    mutationFn: () => api.put("/erp/delivery/config/", {
      lead_minutes: Number(lead), days_ahead: Number(ahead), windows: wins, slot_mode: mode,
      open_time: hasHours ? openT : "", close_time: hasHours ? closeT : "", open_delivery: openDel, asap_minutes: Number(asapMin) || 60,
      delivery_fee: toIntRial(fee || "0"), free_delivery_over: freeOver ? toIntRial(freeOver) : null, delivery_tiers: rowsToTiers(tiers),
    }),
    onSuccess: () => { toast("تنظیمات ارسال ذخیره شد"); qc.invalidateQueries({ queryKey: ["delivery"] }); onClose(); },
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
    <Sheet open onClose={onClose} title="تنظیمات ارسال و بازه‌ها" wide
      footer={<Button className="w-full" loading={save.isPending} onClick={() => save.mutate()}>ذخیره تنظیمات</Button>}>
      <div className="mb-3 space-y-3 rounded-xl border border-line p-3">
        <div className="text-sm font-semibold">هزینه ارسال پیک</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="هزینه ارسال" hint="خالی یا صفر = ارسال همیشه رایگان"><PriceInput value={fee} onChange={setFee} /></Field>
          <Field label="ارسال رایگان برای خرید بالاتر از" hint="خالی = همیشه هزینه ارسال گرفته می‌شود"><PriceInput value={freeOver} onChange={setFreeOver} /></Field>
        </div>
        <TierEditor rows={tiers} onChange={setTiers} fee={fee} freeOver={freeOver} />
        <p className="text-xs text-muted">مشتری قبل از ثبت سفارش می‌بیند هزینه ارسال سفارشش چقدر است و با چه مبلغ خرید بیشتر تخفیف یا ارسال رایگان می‌گیرد.</p>
      </div>
      <div className="mb-3 space-y-3 rounded-xl border border-line p-3">
        <div className="text-sm font-semibold">ساعت فعالیت فروشگاه</div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={hasHours} onChange={(e) => setHasHours(e.target.checked)} /> ساعت کاری مشخص دارد</label>
        {hasHours && <div className="flex items-center gap-2 text-sm">از <TimeSelect value={openT} onChange={setOpenT} className="w-28" /> تا <TimeSelect value={closeT} onChange={setCloseT} className="w-28" /></div>}
        <p className="text-xs text-muted">سفارشی که بعد از پایان ساعت فعالیت ثبت شود، به مشتری اعلام می‌شود که فروشگاه بسته است و زمان تحویلش کی خواهد بود؛ در حالت خودکار از روز بعد حساب می‌شود. بازه‌های ارسال باید داخل ساعت فعالیت باشند.</p>
        {hasHours && (
          <div className="space-y-1.5 border-t border-line pt-2">
            <div className="text-sm font-medium">سفارش وسط ساعت کاری</div>
            {([["asap", "ارسال فوری (بدون بازه‌ی مشخص)"], ["slots", "بازه‌ی مشخص همان روز"]] as const).map(([v, l]) => (
              <label key={v} className="flex items-center gap-2 text-sm"><input type="radio" name="opendel2" className="size-4" checked={openDel === v} onChange={() => setOpenDel(v)} /> {l}</label>
            ))}
            {openDel === "asap" && <div className="flex items-center gap-2 text-sm">زمان تقریبی: <Input type="number" min={5} max={1440} value={asapMin} onChange={(e) => setAsapMin(e.target.value)} dir="ltr" className="w-24 text-left" /> دقیقه</div>}
          </div>
        )}
      </div>
      <div className="mb-3 space-y-2 rounded-xl border border-line p-3">
        <div className="text-sm font-semibold">شیوه‌ی تعیین زمان تحویل</div>
        {([["choose", "مشتری بازه را خودش انتخاب می‌کند"], ["auto", "خودکار، به ترتیب ثبت سفارش"]] as const).map(([v, l]) => (
          <label key={v} className="flex items-center gap-2 text-sm"><input type="radio" name="slotmode" className="size-4" checked={mode === v} onChange={() => setMode(v)} /> {l}</label>
        ))}
        {mode === "auto" && <p className="rounded-lg bg-brand-soft p-2 text-xs leading-6 text-brand">سامانه هر سفارش را در اولین بازه‌ی دارای ظرفیت می‌گذارد. مثلا اگر بازه‌ی ۱۰ تا ۱۲ ظرفیت ۲۰ و بازه‌ی ۱۲ تا ۱۴ ظرفیت ۲۰ داشته باشد، ۲۰ سفارش اول ۱۰ تا ۱۲ و سفارش‌های ۲۱ تا ۴۰ ۱۲ تا ۱۴ می‌شوند. زمان دقیق به مشتری نمایش داده می‌شود. ظرفیت هر بازه را در پایین تعیین کنید.</p>}
      </div>
      <p className="mb-3 text-xs leading-6 text-muted">اگر هیچ بازه‌ی فعالی نباشد، مشتری زمانی انتخاب نمی‌کند و سفارش «در اسرع وقت» ارسال می‌شود. ظرفیت = حداکثر تعداد سفارش در آن بازه؛ بعد از پر شدن، بازه برای مشتری بسته می‌شود.</p>
      <div className="rounded-xl border border-brand/40 bg-brand-soft/40 p-3">
        <div className="mb-2 text-sm font-semibold">ساخت سریع بازه‌ها</div>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {WEEK_ORDER.map((d) => <button key={d} type="button" onClick={() => setQDays(qDays.includes(d) ? qDays.filter((x) => x !== d) : [...qDays, d])}
            className={cx("h-9 rounded-lg border px-3 text-xs", qDays.includes(d) ? "border-brand bg-brand text-brand-ink" : "border-line bg-surface")}>{o.config.weekdays[d]}</button>)}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div><div className="mb-1 text-xs text-muted">از ساعت</div><TimeSelect className="w-full" value={qFrom} onChange={setQFrom} /></div>
          <div><div className="mb-1 text-xs text-muted">تا ساعت</div><TimeSelect className="w-full" value={qTo} onChange={setQTo} /></div>
          <div><div className="mb-1 text-xs text-muted">طول هر بازه</div>
            <select className="h-11 w-full rounded-xl border border-line bg-surface px-2 text-sm" value={qLen} onChange={(e) => setQLen(Number(e.target.value))}>
              <option value={60}>۱ ساعت</option><option value={120}>۲ ساعت</option><option value={180}>۳ ساعت</option><option value={240}>۴ ساعت</option></select></div>
          <div><div className="mb-1 text-xs text-muted">ظرفیت هر بازه</div><Input type="number" value={qCap} onChange={(e) => setQCap(Number(e.target.value))} dir="ltr" /></div>
        </div>
        <Button className="mt-2 w-full" variant="secondary" disabled={!qFrom || !qTo || !qDays.length} onClick={gen}>ساخت بازه‌ها برای روزهای انتخاب‌شده</Button>
        <p className="mt-1 text-[11px] text-muted">مثلا شنبه تا چهارشنبه، از ۹ تا ۱۷ با بازه‌های ۲ ساعته. بازه‌های همان روزها جایگزین می‌شوند و بعد می‌توانی هر کدام را پایین ویرایش کنی.</p>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Field label="حداقل فاصله تا شروع بازه (دقیقه)" hint="سفارشی که نزدیک شروع بازه ثبت شود به بازه‌ی بعدی می‌رود"><Input type="number" value={lead} onChange={(e) => setLead(e.target.value)} dir="ltr" /></Field>
        <Field label="تا چند روز آینده قابل انتخاب باشد"><Input type="number" value={ahead} onChange={(e) => setAhead(e.target.value)} dir="ltr" /></Field>
      </div>
      <div className="mt-4 space-y-2">
        {WEEK_ORDER.map((d) => (
          <div key={d} className="rounded-xl border border-line p-2">
            <div className="mb-1 flex items-center justify-between"><b className="text-sm">{o.config.weekdays[d]}</b>
              <span className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => copyAll(d)}>کپی در همه‌ی روزها</Button><Button size="sm" variant="soft" onClick={() => addTo(d)}><Plus className="size-4" /> بازه</Button></span></div>
            {!wins.some((w) => w.weekday === d) && <p className="text-xs text-muted">بدون ارسال</p>}
            {wins.map((w, i) => w.weekday !== d ? null : (
              <div key={i} className="mt-1 flex flex-wrap items-center gap-2">
                <TimeSelect value={w.start} onChange={(v) => set(i, { start: v })} className="w-24" />
                <span className="text-xs">تا</span>
                <TimeSelect value={w.end} onChange={(v) => set(i, { end: v })} className="w-24" />
                <div className="flex items-center gap-1" title="ظرفیت (تعداد سفارش)">
                  <button type="button" onClick={() => set(i, { capacity: Math.max(1, w.capacity - 1) })} className="grid size-8 place-items-center rounded-lg bg-surface-2">−</button>
                  <span className="w-8 text-center tabular text-sm">{num(w.capacity)}</span>
                  <button type="button" onClick={() => set(i, { capacity: w.capacity + 1 })} className="grid size-8 place-items-center rounded-lg bg-surface-2">+</button>
                  <span className="text-[11px] text-muted">سفارش</span>
                </div>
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


function HoursSummary({ c }: { c: Overview["config"] }) {
  return (
    <Card className="flex flex-wrap items-center gap-x-5 gap-y-1 p-3 text-sm">
      <span>ساعت فعالیت: <b>{c.open_time ? `${fa(c.open_time)} تا ${fa(c.close_time)}` : "تعیین نشده"}</b></span>
      <span>زمان تحویل بعد از ساعت کار: <b>{c.slot_mode === "auto" ? "خودکار بر اساس ترتیب سفارش" : "انتخاب مشتری"}</b></span>
      {c.open_time && <span>در ساعت کار: <b>{c.open_delivery === "slots" ? "بازه‌ی مشخص" : `ارسال فوری (حدود ${num(c.asap_minutes)} دقیقه)`}</b></span>}
      {c.windows.some((w) => w.is_active && w.outside_hours) && <span className="w-full rounded-lg bg-warn-soft p-2 text-xs leading-6 text-warn">بعضی بازه‌ها بیرون از ساعت فعالیت‌اند و به مشتری نشان داده نمی‌شوند. از «تنظیم زمان تحویل» اصلاحشان کنید.</span>}
      <span>هزینه ارسال: <b>{c.delivery_fee ? toman(c.delivery_fee) : "رایگان"}</b>{c.delivery_fee > 0 && c.delivery_tiers?.map((t) => <span key={t.from}> · از <b>{toman(t.from)}</b> {fa(String(t.percent))}٪ تخفیف</span>)}{c.delivery_fee > 0 && c.free_delivery_over ? <> · رایگان بالای <b>{toman(c.free_delivery_over)}</b></> : null}</span>
    </Card>
  );
}


type Band = { start: string; end: string; capacity: number };
const sig = (ws: Win[]) => ws.map((w) => `${w.start}|${w.end}|${w.capacity}`).sort().join(",");

/** تنظیم ساده‌ی ارسال: چند سؤال کوتاه به‌جای جدول هفتگی. اگر هر روز برنامه‌ی متفاوتی دارد، «تنظیم پیشرفته» را پیشنهاد می‌دهد. */
function SimpleSetup({ o, onClose, onAdvanced }: { o: Overview; onClose: () => void; onAdvanced: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const c = o.config;
  const wins = c.windows;
  const byDay = new Map<number, Win[]>();
  wins.forEach((w) => byDay.set(w.weekday, [...(byDay.get(w.weekday) ?? []), w]));
  const sigs = new Set([...byDay.values()].map(sig));
  const uniform = wins.every((w) => w.is_active) && sigs.size <= 1;
  const first = [...byDay.values()][0];
  const [days, setDays] = useState<number[]>(first ? [...byDay.keys()] : [5, 6, 0, 1, 2]);
  const [bands, setBands] = useState<Band[]>(first ? first.map((w) => ({ start: w.start, end: w.end, capacity: w.capacity })).sort((a, b) => a.start.localeCompare(b.start))
    : [{ start: "10:00", end: "12:00", capacity: 20 }, { start: "12:00", end: "14:00", capacity: 20 }]);
  const [hasHours, setHasHours] = useState(!!c.open_time);
  const [openT, setOpenT] = useState(c.open_time || "08:00"); const [closeT, setCloseT] = useState(c.close_time || "16:00");
  const [mode, setMode] = useState<"choose" | "auto">(wins.length ? c.slot_mode : "auto");
  const [openDel, setOpenDel] = useState<"asap" | "slots">(c.open_delivery ?? "asap");
  const [asapMin, setAsapMin] = useState(String(c.asap_minutes ?? 60));
  const [fee, setFee] = useState(c.delivery_fee ? String(toToman(c.delivery_fee)) : "");
  const [freeOver, setFreeOver] = useState(c.free_delivery_over ? String(toToman(c.free_delivery_over)) : "");
  const [tiers, setTiers] = useState<TierRow[]>(tiersToRows(c.delivery_tiers));
  const setBand = (i: number, p: Partial<Band>) => setBands(bands.map((b, j) => (j === i ? { ...b, ...p } : b)));
  const addBand = () => { const last = bands[bands.length - 1]; const st = last ? last.end : "10:00"; setBands([...bands, { start: st, end: addMin(st, 120), capacity: last?.capacity ?? 20 }]); };
  const badBand = bands.some((b) => !b.start || !b.end || b.end <= b.start);
  const noBand = uniform && (!bands.length || !days.length);
  // بازه‌ی ارسال باید کاملاً داخل ساعت فعالیت باشد؛ وگرنه مشتری بازه‌ای می‌گیرد که فروشگاه در آن بسته است
  const outside = hasHours && (uniform ? bands : wins.filter((w) => w.is_active)).some((b) => b.start < openT || b.end > closeT);

  const save = useMutation({
    mutationFn: () => api.put("/erp/delivery/config/", {
      lead_minutes: c.lead_minutes, days_ahead: Math.max(c.days_ahead, 3), slot_mode: mode,
      open_time: hasHours ? openT : "", close_time: hasHours ? closeT : "", open_delivery: openDel, asap_minutes: Number(asapMin) || 60,
      delivery_fee: toIntRial(fee || "0"), free_delivery_over: freeOver ? toIntRial(freeOver) : null, delivery_tiers: rowsToTiers(tiers),
      windows: uniform ? days.flatMap((d) => bands.map((b) => ({ weekday: d, ...b, is_active: true }))) : wins,
    }),
    onSuccess: () => { toast("تنظیمات ذخیره شد"); qc.invalidateQueries({ queryKey: ["delivery"] }); onClose(); },
    onError: (e: Error) => toast(e.message, "danger"),
  });

  let from = 1;
  const plan = bands.map((b) => { const r = { b, from, to: from + b.capacity - 1 }; from += b.capacity; return r; });
  const Step = ({ n, title, children }: { n: number; title: string; children: React.ReactNode }) => (
    <section className="rounded-2xl border border-line p-3.5">
      <h3 className="mb-2.5 flex items-center gap-2 text-sm font-semibold"><span className="grid size-6 place-items-center rounded-full bg-brand text-xs text-brand-ink">{num(n)}</span>{title}</h3>
      {children}
    </section>
  );
  return (
    <Sheet open onClose={onClose} title="تنظیم زمان تحویل و هزینه ارسال" wide
      footer={<Button className="w-full" loading={save.isPending} disabled={badBand || noBand || outside || (hasHours && openT >= closeT)} onClick={() => save.mutate()}>ذخیره</Button>}>
      <div className="space-y-3">
        <Step n={1} title="فروشگاه از چه ساعتی تا چه ساعتی سفارش‌ها را می‌گیرد؟">
          <label className="mb-2 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={hasHours} onChange={(e) => setHasHours(e.target.checked)} /> ساعت کاری مشخصی دارم</label>
          {hasHours && <div className="flex flex-wrap items-center gap-2 text-sm">از ساعت <TimeSelect value={openT} onChange={setOpenT} className="w-28" /> تا ساعت <TimeSelect value={closeT} onChange={setCloseT} className="w-28" /></div>}
          <p className="mt-2 text-xs leading-6 text-muted">سفارشی که بعد از ساعت پایان ثبت شود، از فردا حساب می‌شود و به مشتری گفته می‌شود فروشگاه بسته است.</p>
          {outside && <p className="mt-2 rounded-xl bg-danger-soft p-2.5 text-xs leading-6 text-danger">بعضی از بازه‌های ارسال (مرحله‌ی بعد) بیرون از ساعت فعالیت‌اند. ساعت فعالیت را گسترده‌تر کنید یا بازه‌ها را اصلاح کنید.</p>}
          {hasHours && (
            <div className="mt-3 border-t border-line pt-3">
              <div className="mb-2 text-sm font-medium">سفارشی که وسط ساعت کاری ثبت می‌شود چطور ارسال شود؟</div>
              {([["asap", "ارسال فوری (پیشنهادی)", "بدون بازه‌ی مشخص؛ پیک در اسرع وقت می‌برد."], ["slots", "بازه‌ی مشخص همان روز", "مثل بعد از ساعت کاری، یکی از بازه‌های تعریف‌شده به سفارش داده می‌شود."]] as const).map(([v, t, h]) => (
                <label key={v} className={cx("mb-2 flex cursor-pointer items-start gap-2.5 rounded-xl border p-3", openDel === v ? "border-brand bg-brand-soft/50" : "border-line")}>
                  <input type="radio" name="opendel" className="mt-1 size-4" checked={openDel === v} onChange={() => setOpenDel(v)} />
                  <span><b className="text-sm">{t}</b><span className="block text-xs leading-6 text-muted">{h}</span></span>
                </label>
              ))}
              {openDel === "asap" && <Field label="زمان تقریبی ارسال فوری (دقیقه)" hint="به مشتری نمایش داده می‌شود"><Input type="number" min={5} max={1440} value={asapMin} onChange={(e) => setAsapMin(e.target.value)} dir="ltr" className="text-left" /></Field>}
              <p className="text-xs leading-6 text-muted">بعد از ساعت پایان، سفارش‌ها همیشه بازه‌ی روز کاری بعد را می‌گیرند.</p>
            </div>
          )}
        </Step>

        <Step n={2} title="در چه روزهایی ارسال دارید؟">
          {uniform ? (
            <div className="flex flex-wrap gap-1.5">
              {WEEK_ORDER.map((d) => <button key={d} type="button" onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}
                className={cx("h-10 rounded-xl border px-3.5 text-sm", days.includes(d) ? "border-brand bg-brand text-brand-ink" : "border-line bg-surface")}>{c.weekdays[d]}</button>)}
            </div>
          ) : (
            <p className="rounded-xl bg-warn-soft p-2.5 text-xs leading-6 text-warn">برنامه‌ی ارسال روزهای شما با هم فرق دارد (مثلاً هر روز بازه‌ی متفاوتی دارد) و اینجا قابل نمایش ساده نیست. برای تغییر آن‌ها «تنظیم پیشرفته» را بزنید. بقیه‌ی گزینه‌ها همین‌جا ذخیره می‌شود و بازه‌ها دست‌نخورده می‌مانند.</p>
          )}
        </Step>

        {uniform && <Step n={3} title="ارسال در چه بازه‌هایی انجام می‌شود؟">
          <div className="space-y-2">
            {bands.map((b, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 p-2.5">
                <span className="text-sm">از</span><TimeSelect value={b.start} onChange={(v) => setBand(i, { start: v })} className="w-24" />
                <span className="text-sm">تا</span><TimeSelect value={b.end} onChange={(v) => setBand(i, { end: v })} className="w-24" />
                <span className="mr-1 text-sm">حداکثر</span>
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => setBand(i, { capacity: Math.max(1, b.capacity - 5) })} className="grid size-9 place-items-center rounded-lg bg-surface text-lg" aria-label="کمتر">−</button>
                  <span className="w-9 text-center tabular font-semibold">{num(b.capacity)}</span>
                  <button type="button" onClick={() => setBand(i, { capacity: b.capacity + 5 })} className="grid size-9 place-items-center rounded-lg bg-surface text-lg" aria-label="بیشتر">+</button>
                </div>
                <span className="text-sm">سفارش</span>
                {bands.length > 1 && <button type="button" onClick={() => setBands(bands.filter((_, j) => j !== i))} className="mr-auto" aria-label="حذف بازه"><Trash2 className="size-4 text-danger" /></button>}
              </div>
            ))}
          </div>
          <Button variant="soft" className="mt-2" onClick={addBand}><Plus className="size-4" /> افزودن بازه</Button>
          {badBand && <p className="mt-2 text-xs text-danger">ساعت پایان هر بازه باید بعد از ساعت شروعش باشد.</p>}
        </Step>}

        <Step n={uniform ? 4 : 3} title="زمان تحویل چگونه به مشتری داده شود؟">
          {([["auto", "خودکار (پیشنهادی)", "سامانه به ترتیب ثبت سفارش، زمان تحویل را خودش تعیین می‌کند."], ["choose", "مشتری خودش انتخاب کند", "مشتری هنگام خرید یکی از بازه‌های خالی را برمی‌گزیند."]] as const).map(([v, t, h]) => (
            <label key={v} className={cx("mb-2 flex cursor-pointer items-start gap-2.5 rounded-xl border p-3", mode === v ? "border-brand bg-brand-soft/50" : "border-line")}>
              <input type="radio" name="mode" className="mt-1 size-4" checked={mode === v} onChange={() => setMode(v)} />
              <span><b className="text-sm">{t}</b><span className="block text-xs leading-6 text-muted">{h}</span></span>
            </label>
          ))}
          {mode === "auto" && uniform && bands.length > 0 && !badBand && (
            <div className="mt-1 rounded-xl bg-brand-soft p-3 text-xs leading-7 text-brand">
              <b>نتیجه برای مشتری‌ها:</b>
              {plan.map(({ b, from: a, to }, i) => <div key={i}>سفارش {num(a)} تا {num(to)}: ساعت {fa(b.start)} الی {fa(b.end)}</div>)}
              <div className="opacity-80">بعد از پر شدن همه‌ی بازه‌های یک روز، سفارش بعدی به روز کاری بعد می‌رود.</div>
            </div>
          )}
        </Step>

        <Step n={uniform ? 5 : 4} title="هزینه ارسال با پیک چقدر باشد؟">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="هزینه ارسال (تومان)" hint="خالی = ارسال رایگان"><PriceInput value={fee} onChange={setFee} /></Field>
            <Field label="ارسال رایگان برای خرید بالاتر از (تومان)" hint="خالی = همیشه هزینه ارسال گرفته می‌شود"><PriceInput value={freeOver} onChange={setFreeOver} /></Field>
          </div>
          <div className="mt-3">
            <TierEditor rows={tiers} onChange={setTiers} fee={fee} freeOver={freeOver} />
          </div>
        </Step>

        <button type="button" onClick={onAdvanced} className="w-full rounded-xl py-2 text-center text-xs text-muted underline">تنظیم پیشرفته (برنامه‌ی متفاوت برای هر روز، روزهای تعطیل)</button>
      </div>
    </Sheet>
  );
}
