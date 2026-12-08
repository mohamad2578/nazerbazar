import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cx } from "./ui";

/** تبدیل تاریخ میلادی ⇄ شمسی (الگوریتم استاندارد jalaali). مقدار ذخیره‌شده همیشه ISO میلادی است (YYYY-MM-DD). */
const div = (a: number, b: number) => Math.trunc(a / b);

export function toJalali(gy: number, gm: number, gd: number): [number, number, number] {
  const gdm = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  const gy2 = gm > 2 ? gy + 1 : gy;
  let days = 355666 + 365 * gy + div(gy2 + 3, 4) - div(gy2 + 99, 100) + div(gy2 + 399, 400) + gd + gdm[gm - 1];
  let jy = -1595 + 33 * div(days, 12053);
  days %= 12053;
  jy += 4 * div(days, 1461);
  days %= 1461;
  if (days > 365) { jy += div(days - 1, 365); days = (days - 1) % 365; }
  const jm = days < 186 ? 1 + div(days, 31) : 7 + div(days - 186, 30);
  const jd = 1 + (days < 186 ? days % 31 : (days - 186) % 30);
  return [jy, jm, jd];
}

export function toGregorian(jy: number, jm: number, jd: number): [number, number, number] {
  jy += 1595;
  let days = -355668 + 365 * jy + div(jy, 33) * 8 + div((jy % 33) + 3, 4) + jd + (jm < 7 ? (jm - 1) * 31 : (jm - 7) * 30 + 186);
  let gy = 400 * div(days, 146097);
  days %= 146097;
  if (days > 36524) { gy += 100 * div(--days, 36524); days %= 36524; if (days >= 365) days++; }
  gy += 4 * div(days, 1461);
  days %= 1461;
  if (days > 365) { gy += div(days - 1, 365); days = (days - 1) % 365; }
  let gd = days + 1;
  const feb = (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0 ? 29 : 28;
  const gm_len = [31, feb, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let gm = 0;
  while (gm < 12 && gd > gm_len[gm]) { gd -= gm_len[gm]; gm++; }
  return [gy, gm + 1, gd];
}

const isLeap = (jy: number) => toJalali(...toGregorian(jy, 12, 30)).join() === [jy, 12, 30].join();
const monthLen = (jy: number, jm: number) => (jm <= 6 ? 31 : jm <= 11 ? 30 : isLeap(jy) ? 30 : 29);
const MONTHS = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
const WEEK = ["ش", "ی", "د", "س", "چ", "پ", "ج"];
const fa = (n: number) => new Intl.NumberFormat("fa-IR", { useGrouping: false }).format(n);
const pad = (n: number) => String(n).padStart(2, "0");

export const isoToJalali = (iso: string): [number, number, number] | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m ? toJalali(+m[1], +m[2], +m[3]) : null;
};
export const jalaliToIso = (jy: number, jm: number, jd: number) => { const [y, m, d] = toGregorian(jy, jm, jd); return `${y}-${pad(m)}-${pad(d)}`; };
/** نمایش «۱۴۰۵/۰۳/۱۲» برای یک تاریخ ISO. */
export const jalaliLabel = (iso: string) => { const j = isoToJalali(iso); return j ? `${fa(j[0])}/${new Intl.NumberFormat("fa-IR", { minimumIntegerDigits: 2 }).format(j[1])}/${new Intl.NumberFormat("fa-IR", { minimumIntegerDigits: 2 }).format(j[2])}` : ""; };

/** ورودی تاریخ شمسی با تقویم بازشو؛ مقدار (value/onChange) همان ISO میلادی است تا API و بک‌اند تغییری نکنند. */
export default function DateInput({ value, onChange, placeholder = "انتخاب تاریخ", clearable = true, className }: {
  value: string; onChange: (iso: string) => void; placeholder?: string; clearable?: boolean; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const today = isoToJalali(new Date().toLocaleDateString("en-CA"))!;
  const cur = isoToJalali(value);
  const [view, setView] = useState<[number, number]>([(cur ?? today)[0], (cur ?? today)[1]]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) { const c = isoToJalali(value) ?? today; setView([c[0], c[1]]); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open]);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);
  const [vy, vm] = view;
  // ستون اول شنبه است؛ getDay: یکشنبه=۰ … شنبه=۶
  const [gy, gm, gd] = toGregorian(vy, vm, 1);
  const offset = (new Date(gy, gm - 1, gd).getDay() + 1) % 7;
  const cells: (number | null)[] = [...Array(offset).fill(null), ...Array.from({ length: monthLen(vy, vm) }, (_, i) => i + 1)];
  const step = (d: number) => { let m = vm + d, y = vy; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } setView([y, m]); };
  const pick = (d: number) => { onChange(jalaliToIso(vy, vm, d)); setOpen(false); };
  return (
    <div ref={box} className={cx("relative", className)}>
      <button type="button" onClick={() => setOpen(!open)}
        className="flex h-11 w-full items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 text-sm focus:border-brand focus:outline-none">
        <span className={value ? "tabular" : "text-muted"}>{value ? jalaliLabel(value) : placeholder}</span>
        <span className="flex items-center gap-1">
          {clearable && value && <span role="button" aria-label="پاک کردن" onClick={(e) => { e.stopPropagation(); onChange(""); }} className="text-muted hover:text-danger"><X className="size-4" /></span>}
          <CalendarDays className="size-4 text-muted" />
        </span>
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-1 w-72 rounded-2xl border border-line bg-surface p-3 shadow-2xl" dir="rtl">
          <div className="mb-2 flex items-center justify-between">
            <button type="button" onClick={() => step(1)} className="grid size-8 place-items-center rounded-lg hover:bg-surface-2" aria-label="ماه بعد"><ChevronLeft className="size-4" /></button>
            <div className="text-sm font-semibold">{MONTHS[vm - 1]} {fa(vy)}</div>
            <button type="button" onClick={() => step(-1)} className="grid size-8 place-items-center rounded-lg hover:bg-surface-2" aria-label="ماه قبل"><ChevronRight className="size-4" /></button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-muted">{WEEK.map((w) => <div key={w}>{w}</div>)}</div>
          <div className="mt-1 grid grid-cols-7 gap-1 text-center text-sm">
            {cells.map((d, i) => d == null ? <div key={i} /> : (
              <button key={i} type="button" onClick={() => pick(d)}
                className={cx("grid h-8 place-items-center rounded-lg tabular hover:bg-brand-soft",
                  cur && cur[0] === vy && cur[1] === vm && cur[2] === d && "bg-brand text-white hover:bg-brand",
                  today[0] === vy && today[1] === vm && today[2] === d && "ring-1 ring-brand")}>{fa(d)}</button>
            ))}
          </div>
          <div className="mt-2 flex justify-between text-xs">
            <button type="button" className="text-brand" onClick={() => { onChange(new Date().toLocaleDateString("en-CA")); setOpen(false); }}>امروز</button>
            <div className="flex gap-2">
              <button type="button" className="text-muted" onClick={() => setView([vy - 1, vm])}>سال قبل</button>
              <button type="button" className="text-muted" onClick={() => setView([vy + 1, vm])}>سال بعد</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
