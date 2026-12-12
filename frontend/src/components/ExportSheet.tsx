import { Download } from "lucide-react";
import { useState } from "react";
import { download } from "../lib/api";
import { Button, Sheet, useToast } from "./ui";

export type ExportItem = { label: string; hint?: string; name: string; ranged?: boolean };

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const RANGES = [{ days: 30, label: "۳۰ روز اخیر" }, { days: 90, label: "۳ ماه اخیر" }, { days: 180, label: "۶ ماه اخیر" }, { days: 365, label: "یک سال اخیر" }];

/** دکمه‌ی «خروجی اکسل» با فهرست گزارش‌های قابل دریافت (فایل CSV که مستقیم در اکسل باز می‌شود). */
export default function ExportButton({ items, label = "خروجی اکسل" }: { items: ExportItem[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useToast();
  const get = async (it: ExportItem) => {
    setBusy(it.name);
    try {
      const to = new Date(); const from = new Date(); from.setDate(to.getDate() - days + 1);
      const q = it.ranged ? `?from=${iso(from)}&to=${iso(to)}` : "";
      await download(`/erp/export/${it.name}/${q}`, `${it.name}-${iso(to)}.csv`);
    } catch (e) { toast((e as Error).message || "دریافت فایل انجام نشد", "danger"); }
    setBusy(null);
  };
  return (
    <>
      <Button size="sm" variant="secondary" icon={<Download className="size-4" />} onClick={() => setOpen(true)}>{label}</Button>
      {open && (
        <Sheet open onClose={() => setOpen(false)} title="خروجی اکسل">
          {items.some((i) => i.ranged) && (
            <label className="mb-3 block text-sm">بازه‌ی گزارش‌های تاریخ‌دار
              <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="mt-1 h-11 w-full rounded-xl border border-line bg-surface px-3">
                {RANGES.map((r) => <option key={r.days} value={r.days}>{r.label}</option>)}
              </select>
            </label>
          )}
          <div className="space-y-2">
            {items.map((it) => (
              <button key={it.name} type="button" onClick={() => get(it)} disabled={busy === it.name}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-line p-3 text-right hover:border-brand/40 disabled:opacity-60">
                <span><b className="text-sm">{it.label}</b>{it.hint && <span className="block text-xs text-muted">{it.hint}</span>}</span>
                <Download className="size-4 shrink-0 text-brand" />
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs leading-6 text-muted">فایل با پسوند CSV دانلود می‌شود و با دوبار کلیک در اکسل باز می‌شود (متن فارسی درست نمایش داده می‌شود).</p>
        </Sheet>
      )}
    </>
  );
}
