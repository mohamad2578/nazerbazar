import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight, Download, Plus, Play, Printer, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import DateInput from "../../../components/JalaliDate";
import { Button, Card, cx, Empty, ErrorBox, Field, Input, Loading, PageHeader, Segmented, Select, useToast } from "../../../components/ui";
import { api, download } from "../../../lib/api";
import { dateTime, date as fmtDate, num, toman } from "../../../lib/format";

type FType = "text" | "int" | "money" | "pct" | "date";
type Fld = { key: string; label: string; type: FType; sens: string | null };
type Src = { key: string; title: string; desc: string; ranged: boolean; fields: Fld[] };
type Meta = { sources: Src[]; ops: Record<string, { key: string; label: string }[]>; aggs: { key: string; label: string }[] };
type Col = { key: string; label: string; type: FType | "datetime"; sens: string | null; total: boolean };
type Res = { title: string; desc: string; ranged: boolean; from: string; to: string; columns: Col[]; rows: Record<string, unknown>[]; totals: Record<string, number>; count: number; truncated: boolean };
type Flt = { field: string; op: string; value: string; value2: string };
type Grp = { field: string; by: string };
type Agg = { fn: string; field: string };

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const ago = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
const PRESETS = [{ label: "۷ روز", days: 6 }, { label: "۳۰ روز", days: 29 }, { label: "۹۰ روز", days: 89 }, { label: "۱ سال", days: 364 }];
const opType = (t: FType) => (t === "text" ? "text" : t === "date" ? "date" : "num");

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

/** گزارش‌ساز: منبع داده، ستون‌ها، شرط‌ها، گروه‌بندی و جمع، مقایسهٔ دو بازه؛ خروجی اکسل و چاپ. */
export default function ReportBuilder() {
  const toast = useToast();
  const meta = useQuery({ queryKey: ["report-builder-meta"], queryFn: () => api.get<Meta>("/erp/report-builder/") });
  const [srcKey, setSrcKey] = useState("");
  const [from, setFrom] = useState(ago(29));
  const [to, setTo] = useState(iso(new Date()));
  const [mode, setMode] = useState<"rows" | "group">("rows");
  const [cols, setCols] = useState<string[]>([]);
  const [filters, setFilters] = useState<Flt[]>([]);
  const [match, setMatch] = useState<"all" | "any">("all");
  const [groups, setGroups] = useState<Grp[]>([{ field: "", by: "" }]);
  const [aggs, setAggs] = useState<Agg[]>([{ fn: "count", field: "" }]);
  const [compare, setCompare] = useState("");
  const [limit, setLimit] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  const src = meta.data?.sources.find((s) => s.key === (srcKey || meta.data?.sources[0]?.key));
  const fields = src?.fields ?? [];
  const fld = (k: string) => fields.find((f) => f.key === k);
  const numeric = fields.filter((f) => f.type === "int" || f.type === "money" || f.type === "pct");

  const pickSource = (k: string) => {
    setSrcKey(k); setCols([]); setFilters([]); setGroups([{ field: "", by: "" }]); setAggs([{ fn: "count", field: "" }]); setCompare(""); setSort(null); setResult(null);
  };

  const spec = (withSort = sort) => {
    const s: Record<string, unknown> = { source: src?.key, from, to, match, limit: Number(limit) || 0 };
    s.filters = filters.filter((f) => f.field && (f.value !== "" || f.op === "empty" || f.op === "not_empty")).map((f) => ({ field: f.field, op: f.op, value: f.value, value2: f.value2 }));
    if (mode === "group") {
      s.group_by = groups.filter((g) => g.field).map((g) => ({ field: g.field, by: g.by || undefined }));
      s.aggregates = aggs.filter((a) => a.fn === "count" || a.field).map((a) => ({ fn: a.fn, field: a.field || undefined }));
      if (compare) s.compare = compare;
    } else {
      s.columns = cols.length ? cols : fields.slice(0, 8).map((f) => f.key);
    }
    if (withSort) s.sort = withSort;
    return s;
  };

  const [result, setResult] = useState<Res | null>(null);
  const run = useMutation({
    mutationFn: (sortOverride?: { key: string; dir: "asc" | "desc" } | null) => api.get<Res>("/erp/report-builder/run/", { spec: JSON.stringify(spec(sortOverride === undefined ? sort : sortOverride)) }),
    onSuccess: (r) => setResult(r),
    onError: (e: Error) => toast(e.message || "اجرای گزارش انجام نشد", "danger"),
  });
  const sortBy = (key: string) => {
    const next = { key, dir: sort?.key === key && sort.dir === "desc" ? ("asc" as const) : ("desc" as const) };
    setSort(next);
    run.mutate(next);
  };
  const exportCsv = async () => {
    try { await download(`/erp/report-builder/run/?spec=${encodeURIComponent(JSON.stringify(spec()))}&download=csv`, `custom-report-${iso(new Date())}.csv`); }
    catch (e) { toast((e as Error).message || "دریافت فایل انجام نشد", "danger"); }
  };
  const doPrint = () => {
    if (!result) return;
    const w = window.open("", "_blank");
    if (!w) { toast("اجازه باز شدن پنجره جدید را بدهید", "danger"); return; }
    const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
    const head = result.columns.map((c) => `<th>${esc(c.label)}</th>`).join("");
    const body = result.rows.map((r) => `<tr>${result.columns.map((c) => `<td>${esc(cell(r[c.key], c))}</td>`).join("")}</tr>`).join("");
    const foot = Object.keys(result.totals).length ? `<tr class="t">${result.columns.map((c, i) => `<td>${i === 0 ? "جمع" : c.total ? esc(cell(result.totals[c.key], c)) : ""}</td>`).join("")}</tr>` : "";
    w.document.write(`<html dir="rtl" lang="fa"><head><meta charset="utf-8"><title>${esc(result.title)}</title><style>body{font-family:Tahoma,sans-serif;padding:16px}h1{font-size:18px}table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #999;padding:5px 7px;text-align:right}th{background:#eee}.t td{font-weight:bold;background:#f6f6f6}</style></head><body><h1>${esc(result.title)}</h1>${result.ranged ? `<p>از ${esc(fmtDate(result.from))} تا ${esc(fmtDate(result.to))}</p>` : ""}<table><thead><tr>${head}</tr></thead><tbody>${body}${foot}</tbody></table></body></html>`);
    w.document.close(); w.focus(); w.print();
  };

  const setFlt = (i: number, patch: Partial<Flt>) => setFilters(filters.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const addFilter = () => { const f = fields[0]; if (f) setFilters([...filters, { field: f.key, op: meta.data!.ops[opType(f.type)][0].key, value: "", value2: "" }]); };
  const canRun = !!src && (mode === "rows" || groups.some((g) => g.field) || aggs.some((a) => a.fn === "count" || a.field));
  const dateFields = useMemo(() => new Set(fields.filter((f) => f.type === "date").map((f) => f.key)), [fields]);

  if (meta.isLoading) return <Loading />;
  if (meta.error) return <ErrorBox error={meta.error} />;
  if (!meta.data || !src) return <Card><Empty title="گزارش‌ساز برای شما در دسترس نیست" /></Card>;

  return (
    <div className="space-y-4">
      <Link to="/panel/erp/report-center" className="flex items-center gap-1 text-sm text-brand"><ArrowRight className="size-4" /> همه‌ی گزارش‌ها</Link>
      <PageHeader title="گزارش‌ساز" subtitle="داده را انتخاب کنید، شرط بگذارید، گروه‌بندی و جمع بزنید و دو بازه را با هم مقایسه کنید؛ بعد چاپ یا اکسل بگیرید." />

      <Card className="space-y-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="گزارش از چه داده‌ای ساخته شود؟" hint={src.desc}>
            <Select value={src.key} onChange={(e) => pickSource(e.target.value)}>{meta.data.sources.map((s) => <option key={s.key} value={s.key}>{s.title}</option>)}</Select>
          </Field>
          <Field label="نوع خروجی">
            <Segmented value={mode} onChange={(v) => { setMode(v); setSort(null); setResult(null); }} options={[{ value: "rows", label: "جدول ردیف‌به‌ردیف" }, { value: "group", label: "گروه‌بندی و جمع" }]} />
          </Field>
        </div>

        {src.ranged && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => <button key={p.label} type="button" onClick={() => { setFrom(ago(p.days)); setTo(iso(new Date())); }}
                className={cx("h-9 rounded-xl border px-3 text-sm", from === ago(p.days) && to === iso(new Date()) ? "border-brand bg-brand text-brand-ink" : "border-line bg-surface")}>{p.label}</button>)}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:max-w-md">
              <div><div className="mb-1 text-xs text-muted">از تاریخ</div><DateInput value={from} onChange={(v) => v && setFrom(v)} clearable={false} /></div>
              <div><div className="mb-1 text-xs text-muted">تا تاریخ</div><DateInput value={to} onChange={(v) => v && setTo(v)} clearable={false} /></div>
            </div>
          </div>
        )}

        {mode === "rows" ? (
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-sm font-medium">ستون‌های خروجی</span>
              <button type="button" className="text-xs text-brand" onClick={() => setCols(cols.length === fields.length ? [] : fields.map((f) => f.key))}>{cols.length === fields.length ? "هیچ‌کدام" : "همه"}</button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {fields.map((f) => {
                const on = cols.length ? cols.includes(f.key) : fields.slice(0, 8).some((x) => x.key === f.key);
                return <button key={f.key} type="button" onClick={() => setCols((cols.length ? cols : fields.slice(0, 8).map((x) => x.key)).includes(f.key) ? (cols.length ? cols : fields.slice(0, 8).map((x) => x.key)).filter((k) => k !== f.key) : [...(cols.length ? cols : fields.slice(0, 8).map((x) => x.key)), f.key])}
                  className={cx("h-9 rounded-xl border px-3 text-sm", on ? "border-brand bg-brand text-brand-ink" : "border-line bg-surface")}>{f.label}</button>;
              })}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <div className="mb-1.5 text-sm font-medium">گروه‌بندی بر اساس <span className="text-xs font-normal text-muted">(مثلا هر کالا، هر ماه، هر تامین‌کننده)</span></div>
              <div className="space-y-2">
                {groups.map((g, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2">
                    <Select value={g.field} onChange={(e) => setGroups(groups.map((x, j) => (j === i ? { field: e.target.value, by: dateFields.has(e.target.value) ? "month" : "" } : x)))} className="min-w-44 flex-1">
                      <option value="">— انتخاب کنید —</option>{fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                    </Select>
                    {dateFields.has(g.field) && (
                      <Select value={g.by} onChange={(e) => setGroups(groups.map((x, j) => (j === i ? { ...x, by: e.target.value } : x)))} className="w-32">
                        <option value="">هر روز</option><option value="month">هر ماه (شمسی)</option><option value="year">هر سال (شمسی)</option>
                      </Select>
                    )}
                    {groups.length > 1 && <button type="button" aria-label="حذف" className="grid size-9 place-items-center rounded-lg text-danger hover:bg-danger/10" onClick={() => setGroups(groups.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button>}
                  </div>
                ))}
                {groups.length < 2 && <button type="button" className="text-xs font-medium text-brand" onClick={() => setGroups([...groups, { field: "", by: "" }])}>+ گروه‌بندی دوم</button>}
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-sm font-medium">چه چیزی حساب شود؟</div>
              <div className="space-y-2">
                {aggs.map((a, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2">
                    <Select value={a.fn} onChange={(e) => setAggs(aggs.map((x, j) => (j === i ? { fn: e.target.value, field: e.target.value === "count" ? "" : x.field } : x)))} className="w-36">
                      {meta.data!.aggs.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                    </Select>
                    {a.fn !== "count" && (
                      <Select value={a.field} onChange={(e) => setAggs(aggs.map((x, j) => (j === i ? { ...x, field: e.target.value } : x)))} className="min-w-44 flex-1">
                        <option value="">— ستون —</option>
                        {(a.fn === "distinct" ? fields : a.fn === "min" || a.fn === "max" ? fields.filter((f) => f.type !== "text") : numeric).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                      </Select>
                    )}
                    {aggs.length > 1 && <button type="button" aria-label="حذف" className="grid size-9 place-items-center rounded-lg text-danger hover:bg-danger/10" onClick={() => setAggs(aggs.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button>}
                  </div>
                ))}
                {aggs.length < 6 && <button type="button" className="text-xs font-medium text-brand" onClick={() => setAggs([...aggs, { fn: "sum", field: "" }])}>+ محاسبهٔ دیگر</button>}
              </div>
            </div>
            {src.ranged && (
              <Field label="مقایسه با بازهٔ دیگر" hint="برای هر عدد، مقدار بازهٔ قبل و درصد تغییر هم می‌آید">
                <Select value={compare} onChange={(e) => setCompare(e.target.value)} className="max-w-xs">
                  <option value="">بدون مقایسه</option><option value="previous">بازهٔ قبل (هم‌طول، بلافاصله پیش از این بازه)</option><option value="year">همین بازه در سال قبل</option>
                </Select>
              </Field>
            )}
          </div>
        )}

        <div>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium">شرط‌ها <span className="text-xs font-normal text-muted">(اختیاری)</span></span>
            {filters.length > 1 && <Segmented value={match} onChange={setMatch} options={[{ value: "all", label: "همهٔ شرط‌ها" }, { value: "any", label: "یکی از شرط‌ها" }]} />}
          </div>
          <div className="space-y-2">
            {filters.map((f, i) => {
              const ft = fld(f.field);
              const t = ft ? opType(ft.type) : "text";
              return (
                <div key={i} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-2">
                  <Select value={f.field} onChange={(e) => { const nf = fld(e.target.value)!; setFlt(i, { field: nf.key, op: meta.data!.ops[opType(nf.type)][0].key, value: "", value2: "" }); }} className="min-w-40 flex-1">
                    {fields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                  </Select>
                  <Select value={f.op} onChange={(e) => setFlt(i, { op: e.target.value })} className="w-40">
                    {meta.data!.ops[t].map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                  </Select>
                  {f.op === "empty" || f.op === "not_empty" ? null : t === "date"
                    ? <><div className="w-40"><DateInput value={f.value} onChange={(v) => setFlt(i, { value: v ?? "" })} /></div>{f.op === "between" && <div className="w-40"><DateInput value={f.value2} onChange={(v) => setFlt(i, { value2: v ?? "" })} /></div>}</>
                    : <><Input value={f.value} onChange={(e) => setFlt(i, { value: e.target.value })} inputMode={t === "num" ? "decimal" : undefined} placeholder={ft?.type === "money" ? "مبلغ به تومان" : f.op === "in" ? "مثلا گوشت، مرغ" : "مقدار"} className={f.op === "in" ? "w-56" : "w-40"} />
                      {f.op === "between" && <Input value={f.value2} onChange={(e) => setFlt(i, { value2: e.target.value })} inputMode="decimal" placeholder={ft?.type === "money" ? "تا (تومان)" : "تا"} className="w-40" />}</>}
                  <button type="button" aria-label="حذف شرط" className="grid size-9 place-items-center rounded-lg text-danger hover:bg-danger/10" onClick={() => setFilters(filters.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button>
                </div>
              );
            })}
            {filters.length < 12 && <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={addFilter}>افزودن شرط</Button>}
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <Field label="فقط N ردیف اول" hint="خالی = همه" className="w-36"><Input value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ""))} inputMode="numeric" dir="ltr" className="text-left" /></Field>
          <Button icon={<Play className="size-4" />} disabled={!canRun} loading={run.isPending} onClick={() => run.mutate(sort)}>اجرای گزارش</Button>
          {result && <>
            <Button variant="secondary" icon={<Printer className="size-4" />} onClick={doPrint}>چاپ</Button>
            <Button variant="secondary" icon={<Download className="size-4" />} onClick={exportCsv}>خروجی اکسل</Button>
          </>}
        </div>
      </Card>

      {run.isPending && !result ? <Loading /> : result && (!result.rows.length ? (
        <Card><Empty title="ردیفی با این شرط‌ها پیدا نشد">شرط‌ها یا بازهٔ تاریخ را عوض کنید.</Empty></Card>
      ) : (
        <>
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-surface-2 text-xs text-muted">
                <tr className="text-right">{result.columns.map((c) => (
                  <th key={c.key} className="whitespace-nowrap px-3 py-2.5 font-medium">
                    <button type="button" onClick={() => sortBy(c.key)} className="inline-flex items-center gap-1 hover:text-ink">{c.label}{sort?.key === c.key && <span aria-hidden>{sort.dir === "desc" ? "▼" : "▲"}</span>}</button>
                  </th>))}</tr>
              </thead>
              <tbody className="divide-y divide-line">
                {result.rows.map((r, i) => (
                  <tr key={i} className="hover:bg-surface-2/50">
                    {result.columns.map((c) => <td key={c.key} className={cx("px-3 py-2", c.type !== "text" && "tabular", c.key.startsWith("chg_") && typeof r[c.key] === "number" && ((r[c.key] as number) < 0 ? "text-danger" : "text-ok"))}>{cell(r[c.key], c)}</td>)}
                  </tr>
                ))}
              </tbody>
              {Object.keys(result.totals).length > 0 && (
                <tfoot className="bg-surface-2 font-semibold">
                  <tr>{result.columns.map((c, i) => <td key={c.key} className="px-3 py-2.5 tabular">{i === 0 ? "جمع" : c.total ? cell(result.totals[c.key], c) : ""}</td>)}</tr>
                </tfoot>
              )}
            </table>
          </Card>
          {result.truncated ? <p className="text-xs text-warn">فقط {num(result.rows.length)} ردیف اول از {num(result.count)} ردیف نمایش داده شد؛ فایل اکسل همه‌ی ردیف‌ها را دارد.</p>
            : <p className="text-xs text-muted">{num(result.rows.length)} ردیف. مبلغ‌ها همه به تومان است. برای مرتب‌کردن روی عنوان ستون بزنید.</p>}
        </>
      ))}
    </div>
  );
}
