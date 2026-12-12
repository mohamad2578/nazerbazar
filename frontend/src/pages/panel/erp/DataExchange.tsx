import { useMutation } from "@tanstack/react-query";
import { CheckCircle2, Download, FileSpreadsheet, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Button, Card, cx, PageHeader, useToast } from "../../../components/ui";
import { api, download } from "../../../lib/api";
import { num } from "../../../lib/format";

type Result = {
  ok: boolean; applied?: boolean; created: number; updated: number; rows?: number; notes?: string[];
  errors: { row: number; msg: string }[]; sample?: { name: string; action: string; price?: number | null }[];
};

const SHEETS = ["کالاها و موجودی", "تامین‌کنندگان و مانده‌ی بدهی", "فاکتورهای خرید و اقلام", "پرداخت به تامین‌کنندگان", "دفتر کامل حرکت انبار", "سفارش‌ها و اقلام آن‌ها",
  "مشتریان", "کدهای تخفیف", "هزینه‌ها", "بازه‌ها و تعطیلی‌های ارسال", "پیک‌ها و تسویه‌ها", "کارکنان واحدها", "تنظیمات مالی و ارسال"];

/** ورود و خروج اطلاعات فروشگاه (فقط مدیر): خروجی کامل اکسل، و ورود دسته‌جمعی کالاها و تامین‌کنندگان از اکسل. */
export default function DataExchange() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const exportAll = async () => {
    setBusy(true);
    try { await download("/erp/data/export/", `store-data-${new Date().toISOString().slice(0, 10)}.xlsx`); toast("فایل آماده شد"); }
    catch (e) { toast((e as Error).message || "دریافت فایل انجام نشد", "danger"); }
    setBusy(false);
  };
  return (
    <div className="space-y-5">
      <PageHeader title="ورود و خروج اطلاعات" subtitle="از همه‌ی اطلاعات فروشگاه یک فایل اکسل بگیرید، یا کالاها و تامین‌کنندگان را دسته‌جمعی از اکسل وارد کنید." />

      <Card className="space-y-3 p-4">
        <h2 className="flex items-center gap-2 font-semibold"><Download className="size-5 text-brand" /> خروجی کامل اطلاعات فروشگاه</h2>
        <p className="text-sm leading-7 text-muted">یک فایل اکسل با چند برگه ساخته می‌شود. همه‌ی مبلغ‌ها در این فایل به <b>تومان</b> است.</p>
        <div className="flex flex-wrap gap-1.5">{SHEETS.map((s) => <span key={s} className="rounded-lg bg-surface-2 px-2.5 py-1 text-xs">{s}</span>)}</div>
        <p className="rounded-xl bg-warn-soft p-2.5 text-xs leading-6 text-warn">این فایل شامل قیمت خرید، اطلاعات مشتریان و کارکنان است. آن را فقط در جای امن نگه دارید و برای دیگران نفرستید. رمز عبور و کلیدهای درگاه پرداخت در فایل نیست.</p>
        <Button loading={busy} icon={<FileSpreadsheet className="size-4" />} onClick={exportAll}>دریافت فایل اکسل کامل</Button>
      </Card>

      <ImportCard kind="products" title="ورود کالاها از اکسل"
        help="کالای جدید ساخته و کالای موجود (با «کد کالا» یا «نام + برند») ویرایش می‌شود. «موجودی اولیه» فقط برای کالای جدید ثبت می‌شود؛ موجودی کالای موجود فقط با خرید یا تعدیل انبار عوض می‌شود. قیمت‌ها به تومان است. می‌توانید برگه‌ی «کالاها» از خروجی کامل را ویرایش و دوباره وارد کنید." />
      <ImportCard kind="suppliers" title="ورود تامین‌کنندگان از اکسل"
        help="تامین‌کننده‌ی جدید ساخته و تامین‌کننده‌ی هم‌نام ویرایش می‌شود (نام، تلفن، نشانی، یادداشت)." />
      <p className="text-xs leading-6 text-muted">سفارش‌ها، فاکتورهای خرید و دفتر انبار از اکسل وارد نمی‌شوند، چون حساب‌های مالی و موجودی را به هم می‌زنند؛ آن‌ها فقط در خروجی هستند.</p>
    </div>
  );
}

function ImportCard({ kind, title, help }: { kind: "products" | "suppliers"; title: string; help: string }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [res, setRes] = useState<Result | null>(null);
  const send = (apply: boolean) => {
    const fd = new FormData();
    fd.append("file", file!);
    if (apply) fd.append("apply", "1");
    return api.post<Result>(`/erp/data/import/${kind}/`, fd);
  };
  const check = useMutation({ mutationFn: () => send(false), onSuccess: setRes, onError: (e: Error) => { setRes(null); toast(e.message, "danger"); } });
  const apply = useMutation({
    mutationFn: () => send(true),
    onSuccess: (r) => { setRes(r); if (r.applied) toast("اطلاعات ثبت شد"); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const pick = (f: File | null) => { setFile(f); setRes(null); if (f) setTimeout(() => check.mutate(), 0); };
  const reset = () => { setFile(null); setRes(null); if (input.current) input.current.value = ""; };
  return (
    <Card className="space-y-3 p-4">
      <h2 className="flex items-center gap-2 font-semibold"><Upload className="size-5 text-brand" /> {title}</h2>
      <p className="text-sm leading-7 text-muted">{help}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" icon={<Download className="size-4" />} onClick={() => download(`/erp/data/template/${kind}/`, `template-${kind}.xlsx`).catch((e) => toast((e as Error).message, "danger"))}>دریافت قالب نمونه</Button>
        <input ref={input} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => pick(e.target.files?.[0] ?? null)} />
        <Button size="sm" icon={<Upload className="size-4" />} loading={check.isPending} onClick={() => input.current?.click()}>انتخاب فایل و بررسی</Button>
        {file && <span className="text-xs text-muted" dir="ltr">{file.name}</span>}
      </div>
      {res && (
        <div className={cx("rounded-xl border p-3 text-sm", res.ok ? "border-brand/40 bg-brand-soft/40" : "border-danger/40 bg-danger/5")}>
          {res.applied ? (
            <div className="flex items-center gap-2 font-semibold text-ok"><CheckCircle2 className="size-5" /> ثبت شد: {num(res.created)} مورد جدید، {num(res.updated)} مورد ویرایش‌شده.</div>
          ) : res.ok ? (
            <>
              <div className="font-semibold">فایل سالم است: {num(res.created)} مورد جدید و {num(res.updated)} ویرایش ({num(res.rows ?? 0)} ردیف).</div>
              {res.sample && res.sample.length > 0 && <ul className="mt-1.5 space-y-0.5 text-xs text-muted">{res.sample.map((s, i) => <li key={i}>{s.action}: {s.name}</li>)}{(res.rows ?? 0) > res.sample.length && <li>و بقیه…</li>}</ul>}
              <Button className="mt-3" loading={apply.isPending} onClick={() => apply.mutate()}>تایید و ثبت در سامانه</Button>
              <p className="mt-1 text-[11px] text-muted">تا اینجا هیچ چیز ذخیره نشده است.</p>
            </>
          ) : (
            <>
              <div className="font-semibold text-danger">فایل خطا دارد؛ چیزی ذخیره نشد. خطاها را در اکسل اصلاح و دوباره فایل را انتخاب کنید.</div>
              <ul className="mt-1.5 max-h-48 space-y-0.5 overflow-y-auto text-xs">{res.errors.map((e, i) => <li key={i}>{e.row ? `ردیف ${num(e.row)}: ` : ""}{e.msg}</li>)}</ul>
            </>
          )}
          {res.notes && res.notes.length > 0 && <ul className="mt-2 list-disc space-y-0.5 pr-5 text-xs text-warn">{res.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
          {res.applied && <Button variant="ghost" size="sm" className="mt-2" onClick={reset}>ورود فایل دیگر</Button>}
        </div>
      )}
    </Card>
  );
}
