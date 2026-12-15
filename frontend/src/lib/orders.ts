import { jalaliLabel } from "../components/JalaliDate";
import { dateTime, toEn, webMapLink } from "./format";

export type OrderItemT = {
  name: string; unit_display: string; price: number; list_price: number; bundle_name: string; quantity: number; line_total: number;
};

export type OrderT = {
  id: number; code: string; store: number; store_name: string; store_phone: string; store_address: string;
  customer_name: string; customer_phone: string; delivery: string; delivery_display: string; address: string;
  lat: string | null; lng: string | null; note: string; total: number; discount: number; tax: number; delivery_fee: number; coupon_code: string; coupon_discount: number; invoice_no: string;
  list_total: number; savings: number;
  payment_method: string; payment_method_display: string; payment_status: string; payment_status_display: string;
  status: string; status_display: string; store_note: string; created_at: string; payment_url?: string;
  courier: number | null; courier_name: string; courier_mobile: string; assigned_at: string | null; delivered_at: string | null;
  approved_at?: string | null; finance_checked_at?: string | null; finance_note?: string;
  delivery_date?: string | null; delivery_start?: string | null; delivery_end?: string | null; schedule_note?: string;
  items: OrderItemT[];
  events: { status_display: string; note: string; created_at: string }[];
};

/** وضعیت فعلی سفارش به زبان ساده: عنوان کوتاه + اینکه توپ دست کیست */
export function stageInfo(o: OrderT): { title: string; detail: string } {
  const delivery = o.delivery === "delivery";
  switch (o.status) {
    case "awaiting_payment": return { title: "پرداخت انجام نشده", detail: "مشتری هنوز پرداخت اینترنتی را کامل نکرده است؛ سفارش به فروشگاه نرسیده." };
    case "new": return { title: "منتظر تایید واحد فروش", detail: "سفارش ثبت شده ولی هنوز واحد فروش آن را تایید نکرده است؛ بعد از تایید برای انبار می‌رود." };
    case "confirmed": return { title: "تایید شده — منتظر انبار", detail: "واحد فروش تایید کرده است. انبار هنوز آماده‌سازی را شروع نکرده است." };
    case "preparing": return { title: "انبار در حال آماده‌سازی", detail: "انبار شروع به جمع‌آوری اقلام کرده است؛ هنوز بسته آماده نیست." };
    case "ready": return { title: delivery ? "بسته آماده است — منتظر تحویل به پیک" : "بسته آماده است — منتظر مراجعه‌ی مشتری", detail: delivery ? (o.courier_name ? `بسته آماده است و پیک (${o.courier_name}) تعیین شده؛ هنوز تحویل پیک نشده است.` : "بسته آماده است ولی هنوز پیکی برایش تعیین نشده است.") : "مشتری باید برای دریافت به فروشگاه بیاید." };
    case "out_for_delivery": return { title: "بسته در دست پیک است", detail: `پیک${o.courier_name ? ` (${o.courier_name})` : ""} بسته را تحویل گرفته و در مسیر مشتری است.` };
    case "delivered": return { title: "به مشتری تحویل شد", detail: o.delivered_at ? `تحویل نهایی: ${new Date(o.delivered_at).toLocaleString("fa-IR")}` : "سفارش با موفقیت تحویل شده است." };
    case "canceled": return { title: "سفارش لغو شده است", detail: "این سفارش لغو شده و ادامه ندارد." };
    default: return { title: o.status_display, detail: "" };
  }
}

export const ORDER_TONE: Record<string, "neutral" | "brand" | "ok" | "warn" | "danger"> = {
  awaiting_payment: "warn", new: "warn", confirmed: "brand", preparing: "brand", ready: "ok", out_for_delivery: "brand", delivered: "neutral", canceled: "danger",
};

/** رنگ هر مرحله‌ی سفارش در برنامه‌ی ارسال: نوار و زمینه‌ی رنگی تا سرپرست با یک نگاه بفهمد کار هر سفارش کجاست. (کلاس‌ها کامل نوشته شده‌اند تا Tailwind حذفشان نکند) */
export const STAGE: Record<string, { label: string; row: string; dot: string }> = {
  awaiting_payment: { label: "منتظر پرداخت", row: "border-r-slate-400 bg-slate-400/10", dot: "bg-slate-400" },
  new: { label: "جدید — منتظر تایید", row: "border-r-amber-500 bg-amber-500/15", dot: "bg-amber-500" },
  confirmed: { label: "تایید شده — نوبت انبار", row: "border-r-sky-500 bg-sky-500/15", dot: "bg-sky-500" },
  preparing: { label: "در حال آماده‌سازی", row: "border-r-violet-500 bg-violet-500/15", dot: "bg-violet-500" },
  ready: { label: "آماده — منتظر پیک", row: "border-r-emerald-500 bg-emerald-500/15", dot: "bg-emerald-500" },
  out_for_delivery: { label: "در مسیر مشتری", row: "border-r-fuchsia-500 bg-fuchsia-500/15", dot: "bg-fuchsia-500" },
  delivered: { label: "تحویل شده", row: "border-r-stone-400 bg-stone-400/10", dot: "bg-stone-400" },
  canceled: { label: "لغو شده", row: "border-r-red-500 bg-red-500/10", dot: "bg-red-500" },
};

export const PAY_TONE: Record<string, "neutral" | "ok" | "warn"> = { paid: "ok", unpaid: "warn", refunded: "neutral" };

const fa = new Intl.NumberFormat("fa-IR");
const t = (rial: number) => `${fa.format(Math.round(rial / 10))} تومان`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

/** فاکتور قابل چاپ سفارش (برای کارشناس فروشگاه و مشتری) در پنجره‌ای جدا باز و چاپ می‌شود. */
export function printInvoice(o: OrderT) {
  const rows = o.items
    .map(
      (it, i) => `<tr><td>${fa.format(i + 1)}</td><td>${esc(it.name)}${it.bundle_name ? `<br><small>بسته: ${esc(it.bundle_name)}</small>` : ""}</td>
      <td>${fa.format(it.quantity)} ${esc(it.unit_display)}</td><td>${it.list_price > it.price ? `<s>${t(it.list_price)}</s><br>` : ""}${t(it.price)}</td>
      <td>${t(it.line_total)}</td></tr>`,
    )
    .join("");
  const map = o.lat && o.lng ? webMapLink(o.lat, o.lng) : "";
  const html = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>فاکتور ${esc(o.code)}</title>
<style>
 body{font-family:Tahoma,"Vazirmatn",sans-serif;margin:24px;color:#111;font-size:13px}
 h1{font-size:18px;margin:0 0 4px} .muted{color:#666} .box{border:1px solid #bbb;border-radius:8px;padding:10px;margin:10px 0}
 table{width:100%;border-collapse:collapse;margin-top:8px} th,td{border:1px solid #bbb;padding:6px 8px;text-align:right;vertical-align:top}
 th{background:#f1f1f1} .tot td{font-weight:bold} .grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
 small{color:#666} @media print{button{display:none}}
</style></head><body>
<button onclick="window.print()" style="margin-bottom:12px;padding:6px 14px">چاپ</button>
<h1>فاکتور سفارش ${esc(o.code)}</h1>
<div class="muted">${esc(o.store_name)} — ${esc(dateTime(o.created_at))}</div>
<div class="box grid">
 <div><b>مشتری:</b> ${esc(o.customer_name)}</div><div><b>تلفن:</b> <span dir="ltr">${esc(o.customer_phone)}</span></div>
 <div><b>نحوه تحویل:</b> ${esc(o.delivery_display)}</div><div><b>پرداخت:</b> ${esc(o.payment_method_display)} (${esc(o.payment_status_display)})</div>
 ${o.address ? `<div style="grid-column:1/-1"><b>نشانی تحویل:</b> ${esc(o.address)}${map ? ` — <a href="${map}">موقعیت روی نقشه</a><br><small dir="ltr">${esc(toEn(o.lat!))}, ${esc(toEn(o.lng!))}</small>` : ""}</div>` : ""}
 ${o.note ? `<div style="grid-column:1/-1"><b>یادداشت مشتری:</b> ${esc(o.note)}</div>` : ""}
</div>
<table><thead><tr><th>#</th><th>شرح کالا</th><th>تعداد</th><th>قیمت واحد</th><th>مبلغ</th></tr></thead><tbody>${rows}
<tr class="tot"><td colspan="4">جمع قیمت مصرف‌کننده</td><td>${t(o.list_total)}</td></tr>
<tr class="tot"><td colspan="4">مجموع تخفیف</td><td>${t(o.savings)}</td></tr>
<tr class="tot"><td colspan="4">مبلغ قابل پرداخت</td><td>${t(o.total)}</td></tr></tbody></table>
<p class="muted">صادرشده از سامانه ناظر ۷۲۴</p></body></html>`;
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.write(html);
  w.document.close();
  return true;
}

/** متن زمان ارسال سفارش: «۱۴۰۵/۰۲/۱۰ ۰۹:۰۰–۱۱:۰۰» یا «در اسرع وقت» */
export function slotText(o: { delivery_date?: string | null; delivery_start?: string | null; delivery_end?: string | null }) {
  if (!o.delivery_date) return "در اسرع وقت";
  const t = (v?: string | null) => (v ? v.slice(0, 5) : "");
  return `${jalaliLabel(o.delivery_date)} ${t(o.delivery_start)}${o.delivery_end ? `–${t(o.delivery_end)}` : ""}`.trim();
}
