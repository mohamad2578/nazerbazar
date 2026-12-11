import { CheckCircle2, Circle, Clock, XCircle } from "lucide-react";
import { cx } from "./ui";
import { dateTime, telLink } from "../lib/format";
import { slotText, stageInfo, type OrderT } from "../lib/orders";

type Step = { key: string; label: string };

/** مسیر سفارش: مراحل انجام‌شده با زمان و انجام‌دهنده، مرحله‌ی فعلی، و مراحل پیش‌رو. برای کارکنان فروشگاه (پیگیری تماس مشتری). */
export default function OrderTracker({ order }: { order: OrderT }) {
  const st = stageInfo(order);
  const delivery = order.delivery === "delivery";
  const steps: Step[] = [
    ...(order.payment_method === "online" ? [{ key: "awaiting_payment", label: "پرداخت اینترنتی" }] : []),
    { key: "new", label: "ثبت سفارش" },
    { key: "confirmed", label: "تایید واحد فروش" },
    { key: "preparing", label: "آماده‌سازی در انبار" },
    { key: "ready", label: delivery ? "بسته آماده تحویل به پیک" : "آماده تحویل" },
    ...(delivery ? [{ key: "out_for_delivery", label: "در دست پیک" }] : []),
    { key: "delivered", label: "تحویل به مشتری" },
  ];
  const order_ = steps.map((s) => s.key);
  const events = order.events as { status?: string; created_at: string; actor_label?: string; actor_name?: string; note?: string }[];
  const at = (k: string) => {
    if (k === "awaiting_payment") return events.find((e) => e.status === "new" || e.status === "awaiting_payment");   // پرداخت یعنی رسیدن به «ثبت‌شده»
    return events.find((e) => e.status === k);
  };
  const canceled = order.status === "canceled";
  // اندیس مرحله‌ی فعلی در مسیر؛ برای سفارش لغوشده آخرین مرحله‌ی رسیده
  const reached = canceled ? Math.max(0, ...events.map((e) => order_.indexOf(e.status ?? "")).filter((i) => i >= 0)) : Math.max(order_.indexOf(order.status), order.status === "awaiting_payment" ? 0 : -1);
  const doneAll = order.status === "delivered";

  return (
    <div className="mt-4">
      <div className={cx("rounded-xl border p-3 text-sm", canceled ? "border-danger/40 bg-danger/10 text-danger" : doneAll ? "border-ok/40 bg-ok/10 text-ok" : "border-brand/40 bg-brand-soft text-brand")}>
        <div className="flex items-center gap-1.5 font-semibold">
          {canceled ? <XCircle className="size-4" /> : doneAll ? <CheckCircle2 className="size-4" /> : <Clock className="size-4" />} {st.title}
        </div>
        <div className="mt-0.5 text-xs leading-6 opacity-90">{st.detail}</div>
        {order.courier_name && !canceled && <div className="mt-1 text-xs">پیک: <b>{order.courier_name}</b>{order.courier_mobile && <> · <a href={telLink(order.courier_mobile)} dir="ltr" className="underline">{order.courier_mobile}</a></>}</div>}
        {delivery && order.delivery_date && !canceled && !doneAll && <div className="mt-1 text-xs">زمان تحویل به مشتری: <b>{slotText(order)}</b></div>}
      </div>

      <ol className="mt-3 space-y-0">
        {steps.map((s, i) => {
          const done = i < reached || (i === reached && (doneAll || i < reached));
          const current = !canceled && !doneAll && i === reached;
          const ev = at(s.key);
          const skipped = !ev && i < reached;
          return (
            <li key={s.key} className="relative flex gap-3 pb-3 last:pb-0">
              {i < steps.length - 1 && <span className={cx("absolute right-[11px] top-6 h-[calc(100%-1.25rem)] w-0.5", i < reached ? "bg-brand" : "bg-line")} />}
              <span className="relative z-[1] mt-0.5 shrink-0">
                {done || (doneAll && i === reached) ? <CheckCircle2 className="size-6 text-brand" />
                  : current ? <span className="grid size-6 place-items-center rounded-full bg-brand text-brand-ink"><Clock className="size-3.5" /></span>
                  : <Circle className="size-6 text-line" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className={cx("text-sm", current ? "font-bold text-brand" : done || doneAll && i === reached ? "font-medium" : "text-muted")}>{s.label}{current && <span className="mr-2 rounded-full bg-brand px-2 py-0.5 text-[10px] font-normal text-brand-ink">الان اینجاست</span>}</div>
                {ev && <div className="text-[11px] leading-5 text-muted">{dateTime(ev.created_at)}{ev.actor_label && ` · ${ev.actor_label}`}{ev.actor_name && ` (${ev.actor_name})`}</div>}
                {skipped && <div className="text-[11px] text-muted">بدون ثبت جداگانه</div>}
              </div>
            </li>
          );
        })}
        {canceled && (
          <li className="flex gap-3 pt-1">
            <XCircle className="size-6 shrink-0 text-danger" />
            <div className="text-sm"><b className="text-danger">لغو شد</b>
              {(() => { const e = events.find((x) => x.status === "canceled"); return e ? <div className="text-[11px] text-muted">{dateTime(e.created_at)}{e.actor_label && ` · ${e.actor_label}`}{e.note && ` — ${e.note}`}</div> : null; })()}</div>
          </li>
        )}
      </ol>
    </div>
  );
}
