import { date, dateTime, toEn, webMapLink } from "./format";
import type { OrderT } from "./orders";

const fa = new Intl.NumberFormat("fa-IR");
const ONES = ["", "یک", "دو", "سه", "چهار", "پنج", "شش", "هفت", "هشت", "نه", "ده", "یازده", "دوازده", "سیزده", "چهارده", "پانزده", "شانزده", "هفده", "هجده", "نوزده"];
const TENS = ["", "", "بیست", "سی", "چهل", "پنجاه", "شصت", "هفتاد", "هشتاد", "نود"];
const HUNDREDS = ["", "صد", "دویست", "سیصد", "چهارصد", "پانصد", "ششصد", "هفتصد", "هشتصد", "نهصد"];
const SCALES = ["", "هزار", "میلیون", "میلیارد", "تریلیون"];

function triple(n: number): string {
  const parts: string[] = [];
  if (n >= 100) parts.push(HUNDREDS[Math.floor(n / 100)]);
  const r = n % 100;
  if (r >= 20) parts.push(TENS[Math.floor(r / 10)] + (r % 10 ? " و " + ONES[r % 10] : ""));
  else if (r) parts.push(ONES[r]);
  return parts.join(" و ");
}

/** عدد را به حروف فارسی می‌نویسد (۱٬۲۵۰٬۰۰۰ ← «یک میلیون و دویست و پنجاه هزار»). */
export function toWords(n: number): string {
  n = Math.round(Math.abs(n));
  if (n === 0) return "صفر";
  const groups: string[] = [];
  let i = 0;
  while (n > 0 && i < SCALES.length) {
    const t = n % 1000;
    if (t) groups.unshift(triple(t) + (SCALES[i] ? " " + SCALES[i] : ""));
    n = Math.floor(n / 1000);
    i++;
  }
  return groups.join(" و ");
}

/** مبلغ ریالی را به «… تومان» با حروف تبدیل می‌کند. */
export const rialWords = (rial: number) => `${toWords(Math.round(rial / 10))} تومان`;

export const faNum = (n: number) => fa.format(Math.round(n));
const t = (rial: number) => `${fa.format(Math.round(rial / 10))}`;
const esc = (s: string) => (s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

export type InvoiceData = OrderT & {
  seller: { name: string; address: string; phone: string; photo: string | null; economic_code: string; national_id: string; postal_code: string; footer: string; vat_percent: number };
  buyer: { name: string; phone: string; address: string };
};

const BASE_CSS = `
 *{box-sizing:border-box} body{font-family:Vazirmatn,Tahoma,sans-serif;margin:0;padding:24px;color:#111;font-size:12.5px;background:#f3f4f6}
 .sheet{max-width:820px;margin:0 auto;background:#fff;padding:28px;border:1px solid #d1d5db}
 .head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:3px solid #0f766e;padding-bottom:14px}
 .brand{display:flex;gap:12px;align-items:center} .brand img{width:62px;height:62px;object-fit:cover;border-radius:10px}
 h1{margin:0;font-size:20px} h2{margin:0;font-size:15px;color:#0f766e}
 .muted{color:#6b7280} .meta{text-align:left;line-height:1.9}
 .meta b{font-size:15px}
 .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:14px 0}
 .box{border:1px solid #d1d5db;border-radius:8px;padding:10px 12px;line-height:1.9}
 .box h3{margin:0 0 4px;font-size:12px;color:#0f766e}
 table{width:100%;border-collapse:collapse;margin-top:6px}
 th{background:#0f766e;color:#fff;font-weight:600} th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:right;vertical-align:top}
 tbody tr:nth-child(even){background:#f8fafc}
 .num{text-align:left;white-space:nowrap;font-variant-numeric:tabular-nums}
 .tot{margin-right:auto;width:340px;margin-top:10px} .tot div{display:flex;justify-content:space-between;padding:4px 8px;border-bottom:1px dashed #cbd5e1}
 .tot .grand{background:#0f766e;color:#fff;font-weight:700;font-size:14px;border:0;border-radius:6px;margin-top:4px;padding:8px}
 .words{margin-top:10px;padding:8px 12px;border:1px dashed #0f766e;border-radius:6px}
 .sign{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:26px} .sign div{border:1px solid #cbd5e1;border-radius:8px;height:86px;padding:8px;color:#6b7280}
 .foot{margin-top:16px;text-align:center;color:#6b7280;font-size:11px}
 .stamp{display:inline-block;border:2px solid #16a34a;color:#16a34a;border-radius:6px;padding:2px 10px;font-weight:700;transform:rotate(-4deg)}
 .stamp.un{border-color:#d97706;color:#d97706}
 button{margin:0 auto 14px;display:block;padding:8px 22px;font-family:inherit;cursor:pointer}
 @media print{body{background:#fff;padding:0}.sheet{border:0;padding:0;max-width:none}button{display:none}}
`;

function open(title: string, body: string, btn = "چاپ فاکتور", extraCss = ""): boolean {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.write(`<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${BASE_CSS}${extraCss}</style></head><body>
<button onclick="window.print()">${esc(btn)}</button><div class="sheet">${body}</div></body></html>`);
  w.document.close();
  return true;
}

/** فاکتور رسمی فروش (شماره ترتیبی، مشخصات فروشنده و خریدار، مالیات، ارسال، مبلغ به حروف). */
export function printSalesInvoice(o: InvoiceData): boolean {
  const s = o.seller;
  const rows = o.items.map((it, i) => `<tr><td>${faNum(i + 1)}</td>
    <td>${esc(it.name)}${it.bundle_name ? `<br><small class="muted">از بسته «${esc(it.bundle_name)}»</small>` : ""}</td>
    <td class="num">${faNum(it.quantity)} ${esc(it.unit_display)}</td>
    <td class="num">${it.list_price > it.price ? `<s class="muted">${t(it.list_price)}</s><br>` : ""}${t(it.price)}</td>
    <td class="num">${it.list_price > it.price ? t((it.list_price - it.price) * it.quantity) : "—"}</td>
    <td class="num">${t(it.line_total)}</td></tr>`).join("");
  const goods = o.total - o.tax - o.delivery_fee;
  const paid = o.payment_status === "paid";
  const mapLink = o.lat && o.lng ? webMapLink(o.lat, o.lng) : "";
  return open(`فاکتور ${o.invoice_no || o.code}`, `
  <div class="head">
    <div class="brand">${s.photo ? `<img src="${s.photo}" alt="">` : ""}<div><h1>${esc(s.name)}</h1>
      <div class="muted">${esc(s.address)}${s.phone ? ` — تلفن: ${esc(s.phone)}` : ""}</div>
      <div class="muted">${[s.economic_code && `کد اقتصادی: ${esc(s.economic_code)}`, s.national_id && `شناسه ملی: ${esc(s.national_id)}`, s.postal_code && `کد پستی: ${esc(s.postal_code)}`].filter(Boolean).join(" · ")}</div></div></div>
    <div class="meta"><h2>صورت‌حساب فروش</h2><div>شماره فاکتور: <b dir="ltr">${esc(o.invoice_no || o.code)}</b></div>
      <div>تاریخ: ${esc(date(o.created_at))}</div><div>کد سفارش: <span dir="ltr">${esc(o.code)}</span></div>
      <div><span class="stamp ${paid ? "" : "un"}">${paid ? "پرداخت‌شده" : "پرداخت‌نشده"}</span></div></div>
  </div>
  <div class="grid">
    <div class="box"><h3>مشخصات خریدار</h3><div>${esc(o.buyer.name)}</div><div class="muted" dir="ltr" style="text-align:right">${esc(o.buyer.phone)}</div>
      ${o.buyer.address ? `<div>${esc(o.buyer.address)}${mapLink ? ` — <a href="${mapLink}">موقعیت روی نقشه</a>` : ""}</div>` : ""}</div>
    <div class="box"><h3>شرایط</h3><div>نحوه تحویل: ${esc(o.delivery_display)}</div><div>روش پرداخت: ${esc(o.payment_method_display)}</div>
      ${o.courier_name ? `<div>پیک: ${esc(o.courier_name)}</div>` : ""}${o.note ? `<div>توضیح مشتری: ${esc(o.note)}</div>` : ""}</div>
  </div>
  <table><thead><tr><th>ردیف</th><th>شرح کالا</th><th>تعداد</th><th>قیمت واحد (تومان)</th><th>تخفیف (تومان)</th><th>مبلغ (تومان)</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="tot">
    <div><span>جمع قیمت کالاها</span><span class="num">${t(o.list_total)}</span></div>
    <div><span>جمع تخفیف‌ها</span><span class="num">${t(o.savings)}</span></div>
    ${o.coupon_discount ? `<div class="muted"><span>— شامل کد تخفیف ${esc(o.coupon_code)}</span><span class="num">${t(o.coupon_discount)}</span></div>` : ""}
    <div><span>مبلغ کالاهای خریداری‌شده</span><span class="num">${t(goods)}</span></div>
    ${o.tax ? `<div><span>مالیات بر ارزش افزوده (${faNum(s.vat_percent)}٪)</span><span class="num">${t(o.tax)}</span></div>` : ""}
    ${o.delivery_fee ? `<div><span>هزینه ارسال</span><span class="num">${t(o.delivery_fee)}</span></div>` : ""}
    <div class="grand"><span>مبلغ قابل پرداخت (تومان)</span><span class="num">${t(o.total)}</span></div>
  </div>
  <div class="words">مبلغ به حروف: <b>${esc(rialWords(o.total))}</b></div>
  <div class="sign"><div>مهر و امضای فروشنده</div><div>امضای خریدار</div></div>
  <div class="foot">${esc(s.footer || "از خرید شما سپاسگزاریم")} — صادرشده از سامانه ناظر ۷۲۴ در ${esc(dateTime(o.created_at))}</div>`);
}

export type InventoryPrintRow = {
  name: string; brand: string; sku: string; shelf: string; unit_display: string; stock: number | null; min_stock: number; status: string;
  cost_price: number | null; value: number | null; price: number; old_price?: number | null; is_active: boolean;
};
const INV_STATUS: Record<string, string> = { ok: "موجود", low: "کمبود", out: "ناموجود", unlimited: "نامحدود" };

/**
 * گزارش قابل چاپ موجودی انبار.
 * «list» لیست کامل با قیمت‌ها و وضعیت؛ «count» برگه‌ی انبارگردانی با ستون خالی برای شمارش دستی و امضا (بدون قیمت).
 * ستون‌های قیمت خرید و ارزش فقط وقتی پر می‌شوند که کاربر اجازه‌ی دیدن قیمت خرید دارد (در غیر این‌صورت null است).
 */
export function printInventory(rows: InventoryPrintRow[], opts: { storeName: string; mode: "list" | "count"; filterLabel?: string }): boolean {
  const count = opts.mode === "count";
  const showCost = !count && rows.some((r) => r.cost_price != null);
  const showPrice = !count;
  const stockText = (r: InventoryPrintRow) => (r.stock == null ? "∞" : faNum(r.stock));
  const body = rows.map((r, i) => `<tr class="${r.status === "out" ? "out" : r.status === "low" ? "low" : ""}">
    <td>${faNum(i + 1)}</td>
    <td><b>${esc(r.name)}</b>${r.brand ? `<br><small class="muted">${esc(r.brand)}</small>` : ""}</td>
    <td>${esc(r.sku || "—")}</td><td>${esc(r.shelf || "—")}</td><td>${esc(r.unit_display)}</td>
    <td class="num"><b>${stockText(r)}</b></td>
    ${count ? `<td class="blank"></td><td class="blank"></td>` : `<td class="num">${faNum(r.min_stock)}</td><td>${INV_STATUS[r.status] ?? ""}</td>`}
    ${showCost ? `<td class="num">${r.cost_price != null ? t(r.cost_price) : "—"}</td><td class="num">${r.value != null ? t(r.value) : "—"}</td>` : ""}
    ${showPrice ? `<td class="num">${r.price ? t(Math.max(r.old_price ?? 0, r.price)) : "—"}</td><td class="num">${r.price ? t(r.price) : "—"}</td>` : ""}
  </tr>`).join("");
  const head = `<tr><th>ردیف</th><th>کالا</th><th>کد</th><th>قفسه</th><th>واحد</th><th>موجودی سیستم</th>
    ${count ? `<th>شمارش واقعی</th><th>اختلاف / توضیح</th>` : `<th>حد سفارش</th><th>وضعیت</th>`}
    ${showCost ? `<th>قیمت خرید (تومان)</th><th>ارزش موجودی (تومان)</th>` : ""}${showPrice ? `<th>قیمت مصرف‌کننده (تومان)</th><th>قیمت فروش (تومان)</th>` : ""}</tr>`;
  const low = rows.filter((r) => r.status === "low").length, out = rows.filter((r) => r.status === "out").length;
  const costValue = rows.reduce((s, r) => s + (r.value ?? 0), 0);
  const saleValue = rows.reduce((s, r) => s + (r.stock ?? 0) * r.price, 0);
  const cols = (count ? 8 : 8 + (showCost ? 2 : 0) + (showPrice ? 2 : 0)) - 1;
  const summary = count ? "" : `<div class="grid3">
    <div class="box"><h3>تعداد کالا</h3><b>${faNum(rows.length)}</b></div>
    <div class="box"><h3>کمبود / ناموجود</h3><b>${faNum(low)} / ${faNum(out)}</b></div>
    ${showCost ? `<div class="box"><h3>ارزش انبار (قیمت خرید)</h3><b>${t(costValue)} تومان</b></div>` : `<div class="box"><h3>ارزش به قیمت فروش</h3><b>${t(saleValue)} تومان</b></div>`}</div>`;
  const css = `.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:14px 0}.grid3 .box b{font-size:15px}
    .sheet{max-width:1000px;overflow-x:auto} table{font-size:11.5px} td:nth-child(2){min-width:150px} td.blank{background:#fff!important} td.blank{min-width:90px;height:30px} tr.out td{background:#fef2f2} tr.low td{background:#fffbeb}
    thead{display:table-header-group} tr{page-break-inside:avoid} @page{size:A4;margin:12mm}`;
  const nowIso = new Date().toISOString();
  return open(count ? "برگه انبارگردانی" : "گزارش موجودی انبار", `
  <div class="head"><div class="brand"><div><h1>${esc(opts.storeName)}</h1><div class="muted">${count ? "برگه شمارش فیزیکی انبار" : "گزارش موجودی انبار"}</div></div></div>
    <div class="meta"><h2>${count ? "انبارگردانی" : "موجودی انبار"}</h2><div>تاریخ: ${esc(date(nowIso))}</div>
      ${opts.filterLabel ? `<div class="muted">فیلتر: ${esc(opts.filterLabel)}</div>` : ""}<div class="muted">${faNum(rows.length)} ردیف</div></div></div>
  ${summary}
  <table><thead>${head}</thead><tbody>${body || `<tr><td colspan="${cols + 1}" style="text-align:center">کالایی برای نمایش نیست</td></tr>`}</tbody></table>
  <div class="sign"><div>${count ? "شمارنده (انباردار)" : "تهیه‌کننده"}</div><div>${count ? "تایید سرپرست انبار / حسابداری" : "تایید مدیر"}</div></div>
  <div class="foot">صادرشده از سامانه ناظر ۷۲۴ در ${esc(dateTime(nowIso))}</div>`, count ? "چاپ برگه انبارگردانی" : "چاپ گزارش", css);
}

export type PurchaseData = {
  id: number; supplier_name: string; number: string; date: string; note: string; discount: number; tax: number; shipping: number; total: number; paid: number;
  items: { product_name: string; qty: number; unit_cost: number; line_total: number; brand?: string; company?: string; pack_label?: string; pack_size?: number; batch_no?: string; expiry_date?: string | null; production_date?: string | null }[];
};

/** فاکتور خرید از تامین‌کننده (برای بایگانی). */
export function printPurchaseInvoice(p: PurchaseData, storeName: string): boolean {
  const rows = p.items.map((it, i) => `<tr><td>${faNum(i + 1)}</td><td>${esc(it.product_name)}</td><td class="num">${faNum(it.qty)}</td>
    <td class="num">${t(it.unit_cost)}</td><td class="num">${t(it.line_total)}</td></tr>`).join("");
  const goods = p.items.reduce((s, i) => s + i.line_total, 0);
  return open(`فاکتور خرید ${p.number || p.id}`, `
  <div class="head"><div class="brand"><div><h1>${esc(storeName)}</h1><div class="muted">خریدار</div></div></div>
    <div class="meta"><h2>فاکتور خرید</h2><div>شماره: <b dir="ltr">${esc(p.number || String(p.id))}</b></div><div>تاریخ: ${esc(date(p.date))}</div></div></div>
  <div class="grid"><div class="box"><h3>تامین‌کننده</h3><div>${esc(p.supplier_name)}</div></div>
    <div class="box"><h3>وضعیت پرداخت</h3><div>پرداخت‌شده: ${t(p.paid)} تومان</div><div>مانده: <b>${t(p.total - p.paid)}</b> تومان</div></div></div>
  <table><thead><tr><th>ردیف</th><th>شرح کالا</th><th>تعداد</th><th>قیمت واحد (تومان)</th><th>مبلغ (تومان)</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="tot"><div><span>جمع کالاها</span><span class="num">${t(goods)}</span></div>
    ${p.discount ? `<div><span>تخفیف</span><span class="num">−${t(p.discount)}</span></div>` : ""}
    ${p.tax ? `<div><span>مالیات</span><span class="num">${t(p.tax)}</span></div>` : ""}
    ${p.shipping ? `<div><span>هزینه حمل</span><span class="num">${t(p.shipping)}</span></div>` : ""}
    <div class="grand"><span>جمع کل (تومان)</span><span class="num">${t(p.total)}</span></div></div>
  <div class="words">مبلغ به حروف: <b>${esc(rialWords(p.total))}</b></div>
  ${p.note ? `<div class="words">توضیح: ${esc(p.note)}</div>` : ""}
  <div class="sign"><div>مهر و امضای تامین‌کننده</div><div>تحویل‌گیرنده انبار</div></div>`);
}

/** تاریخ شمسی امروز به‌صورت ISO میلادی برای فیلدهای تاریخ فرم‌ها (YYYY-MM-DD). */
export const todayIso = () => new Date().toLocaleDateString("en-CA");
export const isoDaysAgo = (d: number) => new Date(Date.now() - d * 86400000).toLocaleDateString("en-CA");
export const toIntRial = (tomanStr: string) => Math.round(Number(toEn(tomanStr).replace(/[,،٬\s]/g, "") || 0) * 10);

/** مبلغ ریالی را برای کارت‌های آماری کوتاه می‌کند: ۵۸۵٬۵۰۰٬۰۰۰ تومان ← «۵۸۵٫۵ میلیون تومان». */
export function moneyCompact(rial: number): string {
  const tm = Math.round(rial / 10);
  const a = Math.abs(tm);
  const f = (x: number) => new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 }).format(x);
  const sign = tm < 0 ? "−" : "";
  if (a >= 1e9) return `${sign}${f(a / 1e9)} میلیارد تومان`;
  if (a >= 1e6) return `${sign}${f(a / 1e6)} میلیون تومان`;
  return `${sign}${fa.format(a)} تومان`;
}

export type WarehouseDoc = {
  code: string; invoice_no: string; created_at: string; approved_at: string | null; status_display: string; delivery_display: string;
  customer_name: string; customer_phone: string; address: string; note: string; store_name: string; total_qty: number;
  items: { name: string; quantity: number; unit_display: string; sku: string; shelf: string; brand: string; bundle_name: string; stock: number | null; expiry_date?: string | null; batch_no?: string }[];
  money?: { total: number; payment_method_display: string; payment_status: string; payment_status_display: string };
};

/** برگ آماده‌سازی انبار: بدون هیچ قیمتی؛ با محل قفسه، کد کالا و نزدیک‌ترین انقضا برای برداشتن بسته. */
export function printWarehouseSlip(d: WarehouseDoc): boolean {
  const rows = d.items.map((it, i) => `<tr><td>${faNum(i + 1)}</td><td>${esc(it.name)}${it.brand ? `<br><small class="muted">${esc(it.brand)}</small>` : ""}${it.bundle_name ? `<br><small class="muted">از بسته «${esc(it.bundle_name)}»</small>` : ""}</td>
    <td class="num"><b>${faNum(it.quantity)}</b> ${esc(it.unit_display)}</td><td>${esc(it.shelf || "—")}</td><td dir="ltr">${esc(it.sku || "—")}</td>
    <td>${it.expiry_date ? esc(date(it.expiry_date)) : "—"}${it.batch_no ? `<br><small class="muted" dir="ltr">${esc(it.batch_no)}</small>` : ""}</td><td>☐</td></tr>`).join("");
  return open(`برگ انبار ${d.code}`, `
  <div class="head"><div class="brand"><div><h1>${esc(d.store_name)}</h1><div class="muted">واحد انبار</div></div></div>
    <div class="meta"><h2>برگ آماده‌سازی سفارش</h2><div>کد سفارش: <b dir="ltr">${esc(d.code)}</b></div>
      <div>ثبت: ${esc(dateTime(d.created_at))}</div>${d.approved_at ? `<div>تایید فروش: ${esc(dateTime(d.approved_at))}</div>` : ""}</div></div>
  <div class="grid"><div class="box"><h3>گیرنده</h3><div>${esc(d.customer_name)}</div><div class="muted" dir="ltr" style="text-align:right">${esc(d.customer_phone)}</div>
      <div>${esc(d.delivery_display)}${d.address ? ` — ${esc(d.address)}` : ""}</div></div>
    <div class="box"><h3>خلاصه</h3><div>تعداد اقلام: <b>${faNum(d.items.length)}</b> — جمع تعداد: <b>${faNum(d.total_qty)}</b></div>${d.note ? `<div>توضیح مشتری: ${esc(d.note)}</div>` : ""}</div></div>
  <table><thead><tr><th>ردیف</th><th>کالا</th><th>تعداد</th><th>قفسه</th><th>کد کالا</th><th>انقضا / بچ</th><th>برداشت</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="sign"><div>آماده‌کننده بسته (انبار)</div><div>تحویل به پیک</div></div>`);
}

export type FinanceDoc = {
  code: string; invoice_no: string; created_at: string; customer_name: string; payment_method_display: string; payment_status_display: string; status_display: string;
  approved_at: string | null; finance_checked_at: string | null; finance_note: string; can_see_cost: boolean;
  totals: { consumer_total: number; goods: number; customer_saving: number; discount: number; coupon_discount: number; tax: number; delivery_fee: number; total: number; cogs?: number; gross_profit?: number };
  items: { name: string; quantity: number; consumer_price: number; sale_price: number; line_total: number; cost_price?: number; line_cost?: number; line_profit?: number }[];
};

/** نسخه مالی فاکتور: قیمت مصرف‌کننده، فروش و (برای مالی) قیمت خرید و سود ناخالص. */
export function printFinanceCopy(d: FinanceDoc, storeName: string): boolean {
  const cost = d.can_see_cost;
  const rows = d.items.map((it, i) => `<tr><td>${faNum(i + 1)}</td><td>${esc(it.name)}</td><td class="num">${faNum(it.quantity)}</td>
    <td class="num">${t(it.consumer_price)}</td><td class="num">${t(it.sale_price)}</td><td class="num">${t(it.line_total)}</td>
    ${cost ? `<td class="num">${t(it.cost_price ?? 0)}</td><td class="num">${t(it.line_profit ?? 0)}</td>` : ""}</tr>`).join("");
  const x = d.totals;
  return open(`نسخه مالی ${d.code}`, `
  <div class="head"><div class="brand"><div><h1>${esc(storeName)}</h1><div class="muted">واحد حسابداری و مالی</div></div></div>
    <div class="meta"><h2>نسخه مالی فاکتور فروش</h2><div>شماره: <b dir="ltr">${esc(d.invoice_no || d.code)}</b></div><div>تاریخ: ${esc(date(d.created_at))}</div>
      <div><span class="stamp ${d.finance_checked_at ? "" : "un"}">${d.finance_checked_at ? "بررسی مالی شد" : "در انتظار بررسی مالی"}</span></div></div></div>
  <div class="grid"><div class="box"><h3>مشتری</h3><div>${esc(d.customer_name)}</div></div>
    <div class="box"><h3>پرداخت</h3><div>${esc(d.payment_method_display)} — ${esc(d.payment_status_display)}</div><div>وضعیت سفارش: ${esc(d.status_display)}</div></div></div>
  <table><thead><tr><th>ردیف</th><th>کالا</th><th>تعداد</th><th>قیمت مصرف‌کننده</th><th>قیمت فروش</th><th>مبلغ فروش</th>${cost ? "<th>قیمت خرید</th><th>سود ناخالص</th>" : ""}</tr></thead><tbody>${rows}</tbody></table>
  <div class="tot">
    <div><span>جمع به قیمت مصرف‌کننده</span><span class="num">${t(x.consumer_total)}</span></div>
    <div><span>صرفه‌جویی مشتری</span><span class="num">${t(x.customer_saving)}</span></div>
    ${x.discount || x.coupon_discount ? `<div><span>تخفیف بسته/کد</span><span class="num">${t(x.discount + x.coupon_discount)}</span></div>` : ""}
    ${x.tax ? `<div><span>مالیات</span><span class="num">${t(x.tax)}</span></div>` : ""}${x.delivery_fee ? `<div><span>ارسال</span><span class="num">${t(x.delivery_fee)}</span></div>` : ""}
    ${cost && x.cogs !== undefined ? `<div><span>بهای تمام‌شده کالا</span><span class="num">${t(x.cogs)}</span></div><div><span>سود ناخالص</span><span class="num">${t(x.gross_profit ?? 0)}</span></div>` : ""}
    <div class="grand"><span>مبلغ فاکتور (تومان)</span><span class="num">${t(x.total)}</span></div></div>
  ${d.finance_note ? `<div class="words">یادداشت مالی: ${esc(d.finance_note)}</div>` : ""}
  <div class="sign"><div>مهر واحد فروش</div><div>مهر واحد مالی</div></div>`);
}


// ───────────────────────────── فیش حرارتی (پرینتر رسید ۸۰ یا ۵۸ میلی‌متری، مثل میوا) ─────────────────────────────
const RC_CSS = `
 *{box-sizing:border-box} body{font-family:Tahoma,Vazirmatn,sans-serif;margin:0;color:#000;background:#fff;font-size:11px;line-height:1.35}
 .tools{background:#f3f4f6;padding:8px;text-align:center;font-size:12px} .tools button,.tools select{font-family:inherit;padding:5px 12px;margin:2px}
 .rc{margin:0 auto;padding:1mm 0} .c{text-align:center} .b{font-weight:700} .big{font-size:14px} .sm{font-size:9.5px} .mut{color:#333}
 hr{border:0;border-top:1px dashed #000;margin:3px 0} hr.s{border-top:1px solid #000}
 .row{display:flex;justify-content:space-between;gap:4px} .num{direction:ltr;unicode-bidi:embed;white-space:nowrap}
 .th,.it{display:grid;grid-template-columns:1fr auto auto;gap:5px;align-items:start}
 .th{font-weight:700;font-size:9.5px;border-bottom:1px solid #000;padding-bottom:1px}
 .it{padding:1.5px 0} .it .nm{overflow-wrap:anywhere} .it .q{white-space:nowrap;text-align:center;min-width:7mm} .it .t{text-align:left;min-width:14mm}
 .sub{grid-column:1/-1;font-size:9px;color:#333;margin-top:-1px}
 .tot .row{padding:0} .grand{font-size:13px;font-weight:700;border-top:1px solid #000;border-bottom:1px solid #000;padding:2px 0;margin-top:2px}
 .box{border:1px solid #000;padding:2px 4px;margin-top:3px}
 @media print{.tools{display:none}}
`;

/** پنجره‌ی چاپ فیش: عرض کاغذ (۸۰ یا ۵۸) و «چاپ خودکار» در مرورگر ذخیره می‌شود. */
function openReceipt(title: string, body: string): boolean {
  const w = window.open("", "_blank", "width=420,height=700");
  if (!w) return false;
  w.document.write(`<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style id="pg"></style><style>${RC_CSS}</style></head><body>
<div class="tools">عرض کاغذ: <select id="mm"><option value="80">۸۰ میلی‌متر</option><option value="58">۵۸ میلی‌متر</option></select>
<label><input type="checkbox" id="auto"> چاپ خودکار</label> <button onclick="window.print()">چاپ فیش</button></div>
<div class="rc" id="rc">${body}</div>
<script>
 var K="nb.receipt.mm",A="nb.receipt.auto",mm=localStorage.getItem(K)==="58"?58:80;
 function apply(){document.getElementById("pg").textContent="@page{size:"+mm+"mm auto;margin:0}";document.getElementById("rc").style.width=(mm-6)+"mm";document.getElementById("mm").value=String(mm)}
 apply();
 document.getElementById("mm").onchange=function(e){mm=+e.target.value;localStorage.setItem(K,String(mm));apply()};
 var au=document.getElementById("auto");au.checked=localStorage.getItem(A)==="1";
 au.onchange=function(){localStorage.setItem(A,au.checked?"1":"0")};
 window.onload=function(){if(au.checked)setTimeout(function(){window.print()},300)};
</script></body></html>`);
  w.document.close();
  return true;
}

const rrow = (a: string, b: string, cls = "") => `<div class="row ${cls}"><span>${a}</span><span class="num">${b}</span></div>`;
const faDigits = (x: string) => x.replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);

/** فیش رسید مشتری به سبک فروشگاه‌های زنجیره‌ای: سرفیش، یک‌خطی‌های مشخصات، جدول فشرده‌ی اقلام، جمع‌ها و مبلغ نهایی. */
export function printCustomerReceipt(o: InvoiceData): boolean {
  const s = o.seller;
  const items = o.items.map((it) => `<div class="it"><span class="nm">${esc(it.name)}${it.bundle_name ? ` <span class="sm">(بسته)</span>` : ""}</span>
    <span class="q num">${faNum(it.quantity)}</span><span class="t num">${t(it.line_total)}</span>
    ${it.quantity > 1 || it.list_price > it.price ? `<span class="sub">${it.quantity > 1 ? `هر ${esc(it.unit_display)} ${t(it.price)}` : ""}${it.list_price > it.price ? ` · تخفیف ${t((it.list_price - it.price) * it.quantity)}` : ""}</span>` : ""}</div>`).join("");
  const goods = o.total - o.tax - o.delivery_fee;
  const paid = o.payment_status === "paid";
  const slot = o.delivery_date ? `${faDigits(o.delivery_date.slice(5).replace("-", "/"))}${o.delivery_start ? ` ${faDigits(o.delivery_start.slice(0, 5))}${o.delivery_end ? ` تا ${faDigits(o.delivery_end.slice(0, 5))}` : ""}` : ""}` : "";
  return openReceipt(`فیش ${o.code}`, `
  <div class="c b big">${esc(s.name)}</div>
  <div class="c sm mut">${[s.address, s.phone && `تلفن ${s.phone}`].filter(Boolean).map(esc).join(" · ")}</div>
  <hr class="s">
  <div class="row sm"><span>فاکتور <b class="num">${esc(o.invoice_no || o.code)}</b></span><span>${esc(dateTime(o.created_at))}</span></div>
  <div class="sm">مشتری: <b>${esc(o.buyer.name)}</b> <span class="num">${esc(o.buyer.phone)}</span></div>
  ${o.delivery === "delivery" && o.buyer.address ? `<div class="sm">${esc(o.buyer.address)}</div>` : ""}
  <div class="sm">${esc(o.delivery_display)}${slot ? ` ${slot}` : ""} · ${esc(o.payment_method_display)} · <b>${paid ? "پرداخت‌شده" : "پرداخت‌نشده"}</b></div>
  <hr>
  <div class="th"><span>کالا</span><span class="q">تعداد</span><span class="t">مبلغ (تومان)</span></div>
  ${items}
  <hr>
  <div class="tot">
    ${o.savings ? rrow("جمع تخفیف", t(o.savings)) : ""}${o.coupon_discount ? rrow(`کد تخفیف ${esc(o.coupon_code)}`, t(o.coupon_discount)) : ""}
    ${rrow("جمع کالاها", t(goods))}${o.tax ? rrow("مالیات", t(o.tax)) : ""}${o.delivery_fee ? rrow("هزینه ارسال", t(o.delivery_fee)) : ""}
    <div class="row grand"><span>قابل پرداخت (تومان)</span><span class="num">${t(o.total)}</span></div>
  </div>
  ${o.note ? `<div class="sm" style="margin-top:2px">توضیح: ${esc(o.note)}</div>` : ""}
  <div class="c sm mut" style="margin-top:3px">${esc(s.footer || "از خرید شما سپاسگزاریم")}</div>
  <div style="height:5mm"></div>`);
}

/** فیش اقلام برای بسته‌بندی/تحویل به پیک: بدون قیمت؛ هر قلم یک خط با تعداد درشت و قفسه. */
export function printPickReceipt(d: WarehouseDoc): boolean {
  const items = d.items.map((it) => `<div class="it"><span class="nm">☐ ${esc(it.name)}${it.shelf ? ` <span class="sm">[${esc(it.shelf)}]</span>` : ""}</span>
    <span class="q num b big">${faNum(it.quantity)}</span><span class="t sm">${esc(it.unit_display)}</span></div>`).join("");
  return openReceipt(`اقلام ${d.code}`, `
  <div class="c b big">${esc(d.store_name)}</div><div class="c b">برگ اقلام سفارش</div><hr class="s">
  <div class="row sm"><span>کد <b class="num">${esc(d.code)}</b></span><span>${esc(dateTime(d.created_at))}</span></div>
  <div class="sm">گیرنده: <b>${esc(d.customer_name)}</b> <span class="num">${esc(d.customer_phone)}</span></div>
  <div class="sm">${esc(d.delivery_display)}${d.address ? ` — ${esc(d.address)}` : ""}</div><hr>
  ${items}<hr>
  <div class="row b"><span>تعداد اقلام</span><span class="num">${faNum(d.items.length)} (جمع ${faNum(d.total_qty)})</span></div>
  ${d.money ? `<div class="sm">${esc(d.money.payment_method_display)} · <b>${d.money.payment_status === "paid" ? "پرداخت‌شده" : "پرداخت‌نشده"}</b></div>
  <div class="row grand"><span>جمع مبلغ سفارش (تومان)</span><span class="num">${t(d.money.total)}</span></div>` : ""}
  ${d.note ? `<div class="sm" style="margin-top:2px">توضیح مشتری: ${esc(d.note)}</div>` : ""}
  <div style="height:5mm"></div>`);
}
