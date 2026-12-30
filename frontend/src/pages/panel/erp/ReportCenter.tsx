import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BarChart3, Download, FileText, Printer, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import DateInput from "../../../components/JalaliDate";
import { Button, Card, cx, Empty, ErrorBox, Loading, PageHeader, useToast } from "../../../components/ui";
import { api, download } from "../../../lib/api";
import { dateTime, date as fmtDate, num, toman } from "../../../lib/format";

type Col = { key: string; label: string; type: "text" | "int" | "money" | "pct" | "date" | "datetime"; sens: string | null; total: boolean };
type Rep = { key: string; title: string; desc: string; ranged: boolean; from: string; to: string; columns: Col[]; rows: Record<string, unknown>[]; totals: Record<string, number>; count: number; truncated: boolean };
type ListT = { unit: string; groups: { title: string; reports: { key: string; title: string; desc: string; ranged: boolean }[] }[] };

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const ago = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
const PRESETS = [{ label: "امروز", days: 0 }, { label: "۷ روز", days: 6 }, { label: "۳۰ روز", days: 29 }, { label: "۹۰ روز", days: 89 }, { label: "۱ سال", days: 364 }];

function cell(v: unknown, c: Col): string {
  if (v == null || v === "") return "—";
  switch (c.type) {
    case "money": return typeof v === "number" ? toman(v, false) : String(v);
    case "int": return typeof v === "number" ? num(v) : String(v);
    case "pct": return typeof v === "number" ? `${num(v, 1)}٪` : String(v);
    case "date": return fmtDate(String(v));
    case "datetime": return dateTime(String(v));
    default: return String(v);
  }
}

/** مرکز گزارش‌ها: گزارش‌های هر واحد (سرپرست و مدیر) با بازه‌ی تاریخ، جدول، چاپ و خروجی اکسل. */
export default function ReportCenter() {
  const [sp, setSp] = useSearchParams();
  const key = sp.get("r");
  const list = useQuery({ queryKey: ["report-list"], queryFn: () => api.get<ListT>("/erp/report-center/") });
  if (key) return <ReportView rkey={key} onBack={() => setSp({})} />;
  return (
    <div className="space-y-5">
      <PageHeader title="گزارش‌ها" subtitle="هر گزارش را باز کنید، بازه‌ی تاریخ را انتخاب کنید و جدول را ببینید، چاپ کنید یا به اکسل ببرید." actions={<Link to="/panel/erp/report-builder" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand px-4 text-sm font-medium text-brand-ink"><SlidersHorizontal className="size-4" /> گزارش‌ساز (گزارش دلخواه)</Link>} />
      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !list.data?.groups.length ? <Card><Empty title="گزارشی برای شما تعریف نشده" icon={<BarChart3 className="size-7" />} /></Card> : (
        list.data.groups.map((g) => (
          <section key={g.title}>
            <h2 className="mb-2 text-sm font-semibold text-muted">{g.title}</h2>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {g.reports.map((r) => (
                <button key={r.key} type="button" onClick={() => setSp({ r: r.key })}
                  className="flex items-start gap-3 rounded-2xl border border-line bg-surface p-3.5 text-right transition hover:border-brand/50">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand"><FileText className="size-5" /></span>
                  <span className="min-w-0"><b className="block text-sm">{r.title}</b><span className="mt-0.5 block text-xs leading-5 text-muted">{r.desc}</span></span>
                </button>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

function ReportView({ rkey, onBack }: { rkey: string; onBack: () => void }) {
  const toast = useToast();
  const [from, setFrom] = useState(ago(29));
  const [to, setTo] = useState(iso(new Date()));
  // گزارش تاریخ انقضا بازهٔ تاریخ ندارد؛ پنجرهٔ «چند روز آینده» را کاربر تعیین می‌کند
  const windowed = rkey === "expiry";
  const [days, setDays] = useState<number | "all">(60);
  const q = useQuery({ queryKey: ["report", rkey, from, to, windowed ? days : 0], queryFn: () => api.get<Rep>(`/erp/report-center/${rkey}/`, windowed ? { from, to, days } : { from, to }) });
  const d = q.data;
  const exportCsv = async () => {
    try { await download(`/erp/report-center/${rkey}/?from=${from}&to=${to}${windowed ? `&days=${days}` : ""}&download=csv`, `${rkey}-${from}-${to}.csv`); }
    catch (e) { toast((e as Error).message || "دریافت فایل انجام نشد", "danger"); }
  };
  const doPrint = () => {
    if (!d) return;
    const w = window.open("", "_blank");
    if (!w) { toast("اجازه باز شدن پنجره جدید را بدهید", "danger"); return; }
    const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
    const head = d.columns.map((c) => `<th>${esc(c.label)}</th>`).join("");
    const body = d.rows.map((r) => `<tr>${d.columns.map((c) => `<td>${esc(cell(r[c.key], c))}</td>`).join("")}</tr>`).join("");
    const foot = Object.keys(d.totals).length ? `<tr class="t">${d.columns.map((c, i) => `<td>${i === 0 ? "جمع" : c.total ? esc(cell(d.totals[c.key], c)) : ""}</td>`).join("")}</tr>` : "";
    w.document.write(`<html dir="rtl" lang="fa"><head><meta charset="utf-8"><title>${esc(d.title)}</title><style>body{font-family:Tahoma,sans-serif;padding:16px}h1{font-size:18px}table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #999;padding:5px 7px;text-align:right}th{background:#eee}.t td{font-weight:bold;background:#f6f6f6}</style></head><body><h1>${esc(d.title)}</h1>${d.ranged ? `<p>از ${esc(fmtDate(d.from))} تا ${esc(fmtDate(d.to))}</p>` : ""}<table><thead><tr>${head}</tr></thead><tbody>${body}${foot}</tbody></table></body></html>`);
    w.document.close(); w.focus(); w.print();
  };
  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="flex items-center gap-1 text-sm text-brand"><ArrowRight className="size-4" /> همه‌ی گزارش‌ها</button>
      <PageHeader title={d?.title ?? "گزارش"} subtitle={d?.desc}
        actions={<div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon={<Printer className="size-4" />} disabled={!d} onClick={doPrint}>چاپ</Button>
          <Button size="sm" icon={<Download className="size-4" />} disabled={!d} onClick={exportCsv}>خروجی اکسل</Button>
        </div>} />
      {windowed && (
        <Card className="space-y-2 p-3">
          <div className="text-xs text-muted">کالاهایی که تا این مدت منقضی می‌شوند (و منقضی‌شده‌ها). «همه» همهٔ تاریخ‌های ثبت‌شده را نشان می‌دهد.</div>
          <div className="flex flex-wrap gap-1.5">
            {([30, 60, 90, 180, 365, "all"] as const).map((n) => <button key={n} type="button" onClick={() => setDays(n)}
              className={cx("h-9 rounded-xl border px-3 text-sm", days === n ? "border-brand bg-brand text-brand-ink" : "border-line bg-surface")}>{n === "all" ? "همه" : n === 365 ? "۱ سال" : `${num(n)} روز`}</button>)}
          </div>
        </Card>
      )}
      {(d?.ranged ?? true) && (
        <Card className="space-y-3 p-3">
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => <button key={p.label} type="button" onClick={() => { setFrom(ago(p.days)); setTo(iso(new Date())); }}
              className={cx("h-9 rounded-xl border px-3 text-sm", from === ago(p.days) && to === iso(new Date()) ? "border-brand bg-brand text-brand-ink" : "border-line bg-surface")}>{p.label}</button>)}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:max-w-md">
            <div><div className="mb-1 text-xs text-muted">از تاریخ</div><DateInput value={from} onChange={(v) => v && setFrom(v)} clearable={false} /></div>
            <div><div className="mb-1 text-xs text-muted">تا تاریخ</div><DateInput value={to} onChange={(v) => v && setTo(v)} clearable={false} /></div>
          </div>
        </Card>
      )}
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : !d || !d.rows.length ? (
        <Card><Empty title={windowed ? "کالایی در این پنجره منقضی نمی‌شود" : "برای این بازه داده‌ای نیست"} icon={<BarChart3 className="size-7" />}>{windowed ? "پنجرهٔ روزها را بیشتر کنید. فقط کالاهای دارای موجودی و تاریخ انقضای ثبت‌شده (در فاکتور خرید یا ثبت دستی) در این گزارش می‌آیند." : "بازه‌ی تاریخ را بیشتر کنید."}</Empty></Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-surface-2 text-xs text-muted">
              <tr className="text-right">{d.columns.map((c) => <th key={c.key} className="whitespace-nowrap px-3 py-2.5 font-medium">{c.label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line">
              {d.rows.map((r, i) => (
                <tr key={i} className="hover:bg-surface-2/50">
                  {d.columns.map((c) => <td key={c.key} className={cx("px-3 py-2", c.type !== "text" && "tabular")}>{cell(r[c.key], c)}</td>)}
                </tr>
              ))}
            </tbody>
            {Object.keys(d.totals).length > 0 && (
              <tfoot className="bg-surface-2 font-semibold">
                <tr>{d.columns.map((c, i) => <td key={c.key} className="px-3 py-2.5 tabular">{i === 0 ? "جمع" : c.total ? cell(d.totals[c.key], c) : ""}</td>)}</tr>
              </tfoot>
            )}
          </table>
        </Card>
      )}
      {d?.truncated && <p className="text-xs text-warn">فقط {num(d.rows.length)} ردیف اول از {num(d.count)} ردیف نمایش داده شد؛ فایل اکسل همه‌ی ردیف‌ها را دارد.</p>}
      {d && !d.truncated && d.rows.length > 0 && <p className="text-xs text-muted">{num(d.rows.length)} ردیف. مبلغ‌ها همه به تومان است.</p>}
    </div>
  );
}
