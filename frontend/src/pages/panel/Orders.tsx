import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, CalendarClock, CreditCard, MapPin, Package, Phone, Printer, ShoppingCart, User } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, cx, Empty, Field, Loading, PageHeader, Segmented, Select, Sheet, Stat, Textarea, useToast } from "../../components/ui";
import { api, type Page } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { ago, dateTime, num, telLink, toman, webMapLink } from "../../lib/format";
import { printCustomerReceipt, printFinanceCopy, printPickReceipt, printSalesInvoice, type FinanceDoc, type InvoiceData, type WarehouseDoc } from "../../lib/erp";
import { unitOf, type Unit } from "../../lib/units";
import { ORDER_TONE, PAY_TONE, slotText, STAGE, type OrderT } from "../../lib/orders";
import { ScheduleBox } from "./erp/DeliverySchedule";
import OrderTracker from "../../components/OrderTracker";

/** اقدام بعدی مجاز فروشنده در هر وضعیت */
const NEXT: Record<string, { status: string; label: string }[]> = {
  new: [{ status: "confirmed", label: "تایید سفارش" }, { status: "canceled", label: "رد سفارش" }],
  confirmed: [{ status: "preparing", label: "شروع آماده‌سازی" }, { status: "ready", label: "آماده تحویل" }, { status: "canceled", label: "لغو" }],
  preparing: [{ status: "ready", label: "آماده تحویل" }, { status: "canceled", label: "لغو" }],
  ready: [{ status: "delivered", label: "تحویل شد" }, { status: "canceled", label: "لغو" }],
  out_for_delivery: [{ status: "delivered", label: "تحویل شد" }, { status: "ready", label: "برگشت به فروشگاه" }, { status: "canceled", label: "لغو" }],
};

/** در فروشگاه ویژه هر مرحله با یک واحد است: فروش تایید/لغو می‌کند، انبار آماده‌سازی و تحویل به پیک. */
const STATUS_UNITS: Record<string, Unit[]> = {
  confirmed: ["sales"], canceled: ["sales"], preparing: ["warehouse"], ready: ["warehouse"], out_for_delivery: ["warehouse"], delivered: ["warehouse", "sales"],
};

export default function Orders() {
  const { user } = useAuth();
  const unit = unitOf(user);
  const featured = !!user!.store?.is_featured;
  const hidePrices = featured && unit === "warehouse";
  // کارکنان فروش و انبار مستقیم «کارهای منتظر خودشان» را می‌بینند: فروش = سفارش جدید، انبار = تاییدشده
  const work = featured && (unit === "sales" || unit === "warehouse");
  const [status, setStatus] = useState(unit === "sales" ? "new" : unit === "warehouse" ? "confirmed" : "");
  const [sel, setSel] = useState<OrderT | null>(null);
  const qc = useQueryClient();
  const toast = useToast();
  const quick = useMutation({
    mutationFn: ({ id, st }: { id: number; st: string }) => api.post(`/orders/${id}/transition/`, { status: st }),
    onSuccess: (_r, v) => {
      toast(v.st === "confirmed" ? "تایید شد و برای انبار ارسال شد" : "ثبت شد");
      qc.invalidateQueries({ queryKey: ["orders"] }); qc.invalidateQueries({ queryKey: ["orders-summary"] }); qc.invalidateQueries({ queryKey: ["workbench"] });
    },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  /** یک‌کلیک: اقدام اصلی واحد برای این وضعیت (بقیه‌ی کارها در جزئیات سفارش) */
  const nextStep = (o: OrderT): { status: string; label: string } | null => {
    if (!work) return null;
    if (unit === "sales" && o.status === "new") return { status: "confirmed", label: "تایید و ارسال به انبار" };
    if (unit === "warehouse" && o.status === "confirmed") return { status: "preparing", label: "شروع آماده‌سازی" };
    if (unit === "warehouse" && o.status === "preparing") return { status: "ready", label: "بسته آماده شد" };
    return null;
  };
  const q = useQuery({
    queryKey: ["orders", status],
    queryFn: () => api.get<Page<OrderT>>("/orders/", { status: status || undefined, page_size: 100 }),
    refetchInterval: 60_000,
  });
  const sum = useQuery({ queryKey: ["orders-summary"], queryFn: () => api.get("/orders/summary/") });
  const rows = q.data?.results ?? [];
  const isStore = user!.role === "store";
  const canAct = (isStore && (!featured || unit === "manager" || unit === "sales" || unit === "warehouse")) || user!.role === "admin";

  return (
    <div className="space-y-4">
      <PageHeader
        title={unit === "warehouse" ? "سفارش‌های انبار" : unit === "sales" ? "سفارش‌های فروش" : isStore ? "سفارش‌های فروشگاه" : "سفارش‌های فروشگاه‌ها"}
        subtitle={unit === "warehouse" ? "سفارش‌های تاییدشده را آماده کنید و به پیک بسپارید." : unit === "sales" ? "سفارش‌های تازه را بررسی و تایید کنید تا به انبار برود." : isStore ? "سفارش‌هایی که مشتریان از ویترین اینترنتی شما ثبت کرده‌اند." : undefined}
      />
      {sum.data && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {unit !== "warehouse" && <Stat label="منتظر تایید" value={num(sum.data.new)} tone={sum.data.new ? "warn" : "ok"} icon={<ShoppingCart className="size-4" />} />}
          <Stat label="در جریان" value={num(sum.data.open)} icon={<Package className="size-4" />} />
          <Stat label="تحویل‌شده" value={num(sum.data.delivered)} tone="ok" />
          {!hidePrices && <Stat label="فروش تحویل‌شده" value={toman(sum.data.revenue)} />}
        </div>
      )}
      <Segmented value={status} onChange={setStatus} options={[
        { value: "", label: "همه" }, ...(unit === "warehouse" ? [] : [{ value: "new", label: "منتظر تایید" }]), { value: "confirmed", label: unit === "warehouse" ? "برای آماده‌سازی" : "تاییدشده" },
        { value: "preparing", label: "در حال آماده‌سازی" }, { value: "ready", label: "آماده تحویل" }, { value: "out_for_delivery", label: "در مسیر" },
        { value: "delivered", label: "تحویل‌شده" }, { value: "canceled", label: "لغوشده" },
      ]} />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        {["new", "confirmed", "preparing", "ready", "out_for_delivery", "delivered", "canceled"].map((k) => <span key={k} className="inline-flex items-center gap-1.5"><span className={cx("size-2.5 rounded-full", STAGE[k].dot)} />{STAGE[k].label}</span>)}
      </div>

      {q.isLoading ? <Loading /> : !rows.length ? (
        <Card><Empty title="سفارشی در این وضعیت نیست" icon={<ShoppingCart className="size-7" />}>
          {isStore ? "به‌محض ثبت سفارش توسط مشتری، اینجا نمایش داده می‌شود و اعلان دریافت می‌کنید." : undefined}
        </Empty></Card>
      ) : (
        <div className="grid gap-2.5 xl:grid-cols-2">
          {rows.map((o) => {
            const st = STAGE[o.status] ?? STAGE.delivered;
            return (
              <div key={o.id} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setSel(o)} className={cx("flex cursor-pointer flex-col gap-2 rounded-2xl border border-line border-r-4 p-3.5 shadow-card transition hover:brightness-95", st.row)} onClick={() => setSel(o)}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="font-bold tabular" dir="ltr">{o.code}</span>
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold"><span className={cx("size-2.5 rounded-full", st.dot)} />{o.status_display}</span>
                  </div>
                  {!hidePrices && <div className="shrink-0 font-bold tabular">{toman(o.total)}</div>}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span className="inline-flex items-center gap-1 font-medium"><User className="size-3.5 text-muted" />{o.customer_name || "—"}</span>
                  <span className="text-muted">{num(o.items.length)} قلم</span>
                  <span className="text-muted">{o.delivery_display}</span>
                  {o.courier_name && <span className="inline-flex items-center gap-1 text-muted"><Bike className="size-3.5" />{o.courier_name}</span>}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-xs text-muted">
                  <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
                    {o.delivery === "delivery" && <span className="inline-flex items-center gap-1"><CalendarClock className="size-3.5" />{slotText(o)}</span>}
                    <span>{ago(o.created_at)}</span>
                  </span>
                  {!hidePrices && <Badge tone={PAY_TONE[o.payment_status]}>{o.payment_method_display} · {o.payment_status_display}</Badge>}
                </div>
                {nextStep(o) && (
                  <Button className="w-full" loading={quick.isPending && quick.variables?.id === o.id}
                    onClick={(e) => { e.stopPropagation(); quick.mutate({ id: o.id, st: nextStep(o)!.status }); }}>{nextStep(o)!.label}</Button>
                )}
                {unit === "warehouse" && o.status === "ready" && <p className="text-xs text-brand">برای سپردن به پیک روی سفارش بزنید.</p>}
              </div>
            );
          })}
        </div>
      )}
      {sel && <OrderSheet order={sel} canAct={canAct} unit={featured ? unit : null} isHead={!!user!.store?.is_head} onClose={() => setSel(null)} />}
    </div>
  );
}

export function OrderSheet({ order: orderProp, canAct, unit, isHead, onClose }: { order: OrderT; canAct: boolean; unit: Unit | null; isHead: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  // جزئیات تازه از سرور (با نام انجام‌دهنده‌ی هر مرحله)؛ تا رسیدن آن، همان ردیف فهرست نمایش داده می‌شود
  const detail = useQuery({ queryKey: ["order-detail", orderProp.id], queryFn: () => api.get<OrderT>(`/orders/${orderProp.id}/`, { track: 1 }), refetchInterval: 30_000 });
  const order = detail.data ?? orderProp;
  const toast = useToast();
  const [note, setNote] = useState("");
  const m = useMutation({
    mutationFn: (status: string) => api.post(`/orders/${order.id}/transition/`, { status, note }),
    onSuccess: () => {
      toast("وضعیت سفارش به‌روز شد");
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["orders-summary"] });
      qc.invalidateQueries({ queryKey: ["delivery"] });
      qc.invalidateQueries({ queryKey: ["workbench"] });
      onClose();
    },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  // فروشگاه ویژه: فقط اقدام‌های واحد خودم؛ لغو فقط سرپرست فروش یا مدیر
  const actions = (NEXT[order.status] ?? []).filter((a) =>
    !unit || unit === "manager" || ((STATUS_UNITS[a.status] ?? []).includes(unit) && (a.status !== "canceled" || isHead)));
  const hidePrices = unit === "warehouse";
  const work = unit === "sales" || unit === "warehouse";
  const ActionsBlock = canAct && actions.length > 0 && (
    <div className={work ? "mb-4 space-y-2" : "mt-5 space-y-3 border-t border-line pt-4"}>
      {!work && (
        <Field label="یادداشت برای مشتری (اختیاری)">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} className="min-h-16" placeholder="مثلا: سفارش شما تا یک ساعت دیگر آماده است." />
        </Field>
      )}
      <div className="flex flex-wrap gap-2">
        {actions.map((a, i) => (
          <Button key={a.status} className={work && i === 0 ? "flex-1" : undefined} variant={a.status === "canceled" ? "danger" : i === 0 || !work ? "primary" : "secondary"}
            loading={m.isPending} onClick={() => (a.status !== "canceled" || confirm("این سفارش لغو شود؟")) && m.mutate(a.status)}>{a.label}</Button>
        ))}
      </div>
    </div>
  );
  const doc = async <T,>(kind: string) => api.get<T>(`/orders/${order.id}/documents/`, { kind });
  const blocked = () => toast("اجازه باز شدن پنجره جدید را بدهید", "danger");

  return (
    <Sheet open onClose={onClose} title={`سفارش ${order.code}`}>
      <div className="flex items-center justify-between">
        <Badge tone={ORDER_TONE[order.status]}>{order.status_display}</Badge>
        <span className="text-xs text-muted">{dateTime(order.created_at)}</span>
      </div>

      <OrderTracker order={order} />

      {work && <div className="mt-4">{ActionsBlock}</div>}

      {order.delivery === "delivery" && <ScheduleBox order={order} />}

      <div className="mt-4 space-y-1.5 rounded-xl bg-surface-2 p-3 text-sm">
        <p className="flex items-center gap-1.5"><User className="size-4 text-muted" /> {order.customer_name}</p>
        <p className="flex items-center gap-1.5">
          <Phone className="size-4 text-muted" />
          <a href={telLink(order.customer_phone)} className="text-brand" dir="ltr">{order.customer_phone}</a>
        </p>
        <p className="flex items-start gap-1.5">
          <MapPin className="mt-0.5 size-4 shrink-0 text-muted" />
          <span>
            {order.delivery_display}{order.address && ` — ${order.address}`}
            {order.lat && order.lng && (
              <a href={webMapLink(order.lat, order.lng)} target="_blank" rel="noreferrer" className="mr-2 text-brand underline">موقعیت روی نقشه برای پیک</a>
            )}
          </span>
        </p>
        <p className="flex items-center gap-1.5">
          <CreditCard className="size-4 text-muted" />
          <span>{order.payment_method_display} — <Badge tone={PAY_TONE[order.payment_status]}>{order.payment_status_display}</Badge></span>
        </p>
        {order.note && <p className="pt-1 text-muted">یادداشت مشتری: {order.note}</p>}
      </div>

      <div className="mt-4 divide-y divide-line rounded-xl border border-line">
        {order.items.map((it, i) => (
          <div key={i} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
            <div className="min-w-0">
              <div className="font-medium leading-6">{it.name}</div>
              <div className="text-xs text-muted">
                {hidePrices ? `${num(it.quantity)} ${it.unit_display}` : `${toman(it.price)} × ${num(it.quantity)} ${it.unit_display}`}
                {it.bundle_name && <span className="text-brand"> · بسته «{it.bundle_name}»</span>}
              </div>
            </div>
            {!hidePrices && <b className="shrink-0 tabular">{toman(it.line_total)}</b>}
          </div>
        ))}
        {!hidePrices && order.savings > 0 && (
          <div className="flex items-center justify-between px-3 py-2 text-sm text-ok">
            <span>تخفیف به مشتری</span>
            <b className="tabular">{toman(order.savings)}</b>
          </div>
        )}
        {!hidePrices && (
          <div className="flex items-center justify-between px-3 py-2.5">
            <span className="text-sm font-medium">مبلغ کل</span>
            <b className="tabular">{toman(order.total)}</b>
          </div>
        )}
      </div>
      {unit ? (
        <div className="mt-3 space-y-2 rounded-xl border border-line p-3">
          <div className="text-xs font-medium text-muted">سه سند این خرید</div>
          <div className="flex flex-wrap gap-2">
            {unit !== "warehouse" && unit !== "purchasing" && (
              <Button size="sm" variant="secondary" icon={<Printer className="size-4" />} onClick={async () => { printSalesInvoice(await doc<InvoiceData>("customer")) || blocked(); }}>فاکتور مشتری</Button>
            )}
            {unit !== "warehouse" && unit !== "purchasing" && (
              <Button size="sm" variant="secondary" icon={<Printer className="size-4" />} onClick={async () => { printCustomerReceipt(await doc<InvoiceData>("customer")) || blocked(); }}>فیش مشتری</Button>
            )}
            {unit !== "warehouse" && (
              <Button size="sm" variant="secondary" icon={<Printer className="size-4" />} onClick={async () => { printFinanceCopy(await doc<FinanceDoc>("finance"), order.store_name) || blocked(); }}>نسخه مالی</Button>
            )}
            {unit !== "accounting" && (
              <Button size="sm" variant="secondary" icon={<Printer className="size-4" />} onClick={async () => { printPickReceipt(await doc<WarehouseDoc>("warehouse")) || blocked(); }}>برگ انبار (فیش)</Button>
            )}
          </div>
          {order.approved_at && <p className="text-xs text-muted">تایید واحد فروش: {dateTime(order.approved_at)}</p>}
          {order.finance_checked_at && <p className="text-xs text-ok">بررسی مالی: {dateTime(order.finance_checked_at)}{order.finance_note && ` — ${order.finance_note}`}</p>}
        </div>
      ) : (
        <Button className="mt-3 w-full" variant="secondary" icon={<Printer className="size-4" />} onClick={async () => { const d = await api.get<InvoiceData>(`/orders/${order.id}/invoice/`); printSalesInvoice(d) || blocked(); }}>
          چاپ فاکتور
        </Button>
      )}
      {!unit && (
        <Button className="mt-2 w-full" variant="secondary" icon={<Printer className="size-4" />} onClick={async () => { const d = await api.get<InvoiceData>(`/orders/${order.id}/invoice/`); printCustomerReceipt(d) || blocked(); }}>
          چاپ فیش (پرینتر رسید)
        </Button>
      )}

      {order.delivery === "delivery" && (canAct || order.courier) && <CourierBox order={order} canAct={canAct && (!unit || unit === "manager" || unit === "warehouse")} onDone={onClose} />}

      {!work && ActionsBlock}

      <details className="mt-5 rounded-xl border border-line p-3 text-sm">
        <summary className="cursor-pointer font-medium">تاریخچه کامل رویدادها ({num(order.events.length)})</summary>
        <ol className="mt-3 space-y-3 border-r-2 border-line pr-4">
          {(order.events as (OrderT["events"][number] & { actor_label?: string; actor_name?: string })[]).map((e, i) => (
            <li key={i} className="relative">
              <span className="absolute -right-[23px] top-1.5 size-3 rounded-full border-2 border-surface bg-brand" />
              <div className="text-sm font-medium">{e.status_display}</div>
              {e.note && <div className="text-sm text-muted">{e.note}</div>}
              <div className="text-[11px] text-muted">{dateTime(e.created_at)}{e.actor_label && ` · ${e.actor_label}`}{e.actor_name && ` (${e.actor_name})`}</div>
            </li>
          ))}
        </ol>
      </details>
    </Sheet>
  );
}

/** تعیین پیک برای سفارش ارسالی (سفارش‌ها را گروهی هم می‌شود از صفحه «مدیریت پیک» فرستاد). */
function CourierBox({ order, canAct, onDone }: { order: OrderT; canAct: boolean; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [courier, setCourier] = useState(order.courier ? String(order.courier) : "");
  const list = useQuery({ queryKey: ["couriers"], queryFn: () => api.get<{ id: number; name: string; mobile: string; is_active: boolean }[]>("/couriers/"), enabled: canAct });
  const editable = ["confirmed", "preparing", "ready"].includes(order.status);
  const m = useMutation({
    mutationFn: () => api.post("/orders/assign/", { courier: courier ? Number(courier) : null, orders: [order.id] }),
    onSuccess: () => {
      toast(courier ? "سفارش برای پیک ارسال شد" : "پیک برداشته شد");
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["couriers"] });
      onDone();
    },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  return (
    <div className="mt-4 rounded-xl border border-line p-3 text-sm">
      <div className="flex items-center gap-1.5 font-medium"><Bike className="size-4 text-brand" /> پیک</div>
      {order.courier_name && <p className="mt-1 text-muted">{order.courier_name} <span dir="ltr">({order.courier_mobile})</span>{order.assigned_at && ` — ارسال ${ago(order.assigned_at)}`}</p>}
      {canAct && editable && (
        <div className="mt-2 flex gap-2">
          <Select value={courier} onChange={(e) => setCourier(e.target.value)}>
            <option value="">— بدون پیک —</option>
            {(list.data ?? []).filter((c) => c.is_active).map((c) => <option key={c.id} value={c.id}>{c.name || c.mobile}</option>)}
          </Select>
          <Button loading={m.isPending} disabled={String(order.courier ?? "") === courier} onClick={() => m.mutate()}>سپردن به پیک</Button>
        </div>
      )}
      {canAct && !editable && !order.courier_name && <p className="mt-1 text-xs text-muted">در این وضعیت امکان تعیین پیک نیست.</p>}
    </div>
  );
}
