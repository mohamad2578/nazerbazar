import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarClock, CheckCircle2, CreditCard, HandCoins, Minus, Plus, ShoppingCart, Trash2, Wallet } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, fieldErrors } from "../lib/api";
import { useAuth } from "../lib/auth";
import { num, toman } from "../lib/format";
import type { OrderT } from "../lib/orders";
import AddressBook, { type Address } from "./AddressBook";
import { jalaliLabel } from "./JalaliDate";
import { Badge, Button, cx, Field, Input, Sheet, Textarea, useToast } from "./ui";

/** یک سطر سبد: کالای تکی یا یک بسته پیشنهادی. key یکتاست («p12» / «b3»). */
export type CartLine = {
  key: string; kind: "product" | "bundle"; id: number; name: string; price: number; unit_display: string;
  image: string | null; qty: number; max?: number | null;
};

const PAYMENTS = [
  { value: "online", label: "پرداخت اینترنتی", sub: "درگاه بانکی", icon: CreditCard },
  { value: "wallet", label: "کیف پول", sub: "", icon: Wallet },
  { value: "cash", label: "پرداخت نقدی", sub: "هنگام تحویل", icon: HandCoins },
];

type SlotDay = { date: string; weekday: string; slots: { start: string; end: string; capacity: number; used: number; left: number }[] };
export type Slot = { date: string; start: string };
type SlotData = {
  enabled: boolean; days: SlotDay[]; open_time?: string | null; close_time?: string | null; is_open?: boolean; mode?: "choose" | "auto";
  preview?: { date: string; start: string; end: string } | null; delivery_fee?: number; free_delivery_over?: number | null; delivery_tiers?: { from: number; percent: number }[];
  asap?: boolean; asap_minutes?: number;
};
const useSlotData = (storeId: number, enabled = true) =>
  useQuery({ queryKey: ["delivery-slots", storeId], queryFn: () => api.get<SlotData>(`/public/stores/${storeId}/delivery-slots/`), refetchInterval: 60_000, enabled });
const hhmm = (t?: string | null) => (t ? `${num(Number(t.slice(0, 2)))}:${t.slice(3, 5)}` : "");
/** «امروز» / «فردا» / نام روز، همراه با تاریخ شمسی */
function dayPhrase(iso: string) {
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const diff = Math.round((new Date(`${iso}T00:00:00`).getTime() - d0.getTime()) / 86_400_000);
  const name = diff === 0 ? "امروز" : diff === 1 ? "فردا" : diff === 2 ? "پس‌فردا" : ["یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه", "شنبه"][new Date(`${iso}T00:00:00`).getDay()];
  return `${name} ${jalaliLabel(iso)}`;
}
const slotSentence = (p: { date: string; start: string; end: string }) => `${dayPhrase(p.date)} ساعت ${hhmm(p.start)} الی ${hhmm(p.end)}`;

/** انتخاب بازه‌ی تحویل (روز + ساعت)؛ اگر فروشگاه بازه تعریف نکرده باشد چیزی نشان نمی‌دهد. */
function SlotPicker({ storeId, value, onChange, error }: { storeId: number; value: Slot | null; onChange: (s: Slot | null) => void; error?: string }) {
  const q = useSlotData(storeId);
  const days = q.data?.days ?? [];
  const [day, setDay] = useState<string>("");
  if (!q.data) return null;
  const hours = q.data.open_time && q.data.close_time ? `${hhmm(q.data.open_time)} تا ${hhmm(q.data.close_time)}` : "";
  const closed = !!hours && q.data.is_open === false;
  if (!q.data.enabled) {
    return closed ? <p className="rounded-xl bg-warn-soft p-2.5 text-xs leading-6 text-warn sm:col-span-2">فروشگاه اکنون بسته است (ساعت فعالیت {hours}). سفارش شما ثبت می‌شود و پس از شروع کار فروشگاه پردازش می‌شود.</p> : null;
  }
  const asap = !!q.data.asap;
  const asapCard = (
    <button type="button" onClick={() => onChange(null)} className={cx("mb-2 w-full rounded-xl border p-3 text-right text-sm leading-7", !value ? "border-brand bg-brand-soft text-brand" : "border-line")}>
      <b>ارسال فوری</b> — فروشگاه اکنون باز است و سفارش شما حدود {num(q.data.asap_minutes ?? 60)} دقیقه‌ی دیگر با پیک ارسال می‌شود.
    </button>
  );
  if (asap && q.data.mode === "auto") {
    return (
      <div className="sm:col-span-2">
        <div className="mb-1.5 flex items-center gap-1.5 text-sm font-medium"><CalendarClock className="size-4" /> زمان تحویل</div>
        <div className="rounded-xl border border-brand/40 bg-brand-soft p-3 text-sm leading-7 text-brand">
          <b>ارسال فوری:</b> فروشگاه اکنون باز است و سفارش شما حدود {num(q.data.asap_minutes ?? 60)} دقیقه‌ی دیگر با پیک ارسال می‌شود.
        </div>
      </div>
    );
  }
  if (q.data.mode === "auto") {
    const p = q.data.preview;
    return (
      <div className="sm:col-span-2">
        {closed && <p className="mb-2 rounded-xl bg-warn-soft p-2.5 text-xs leading-6 text-warn">فروشگاه اکنون بسته است (ساعت فعالیت {hours}). سفارش شما ثبت می‌شود و از ساعت شروع کار فروشگاه پردازش خواهد شد.</p>}
        <div className="mb-1.5 flex items-center gap-1.5 text-sm font-medium"><CalendarClock className="size-4" /> زمان تحویل</div>
        {p ? (
          <div className="rounded-xl border border-brand/40 bg-brand-soft p-3 text-sm leading-7 text-brand">
            زمان تحویل بسته‌ی شما <b>{slotSentence(p)}</b> خواهد بود.
            <div className="text-[11px] opacity-80">این زمان بر اساس ترتیب ثبت سفارش‌ها تعیین می‌شود و پس از ثبت سفارش در «سفارش‌های من» هم نمایش داده می‌شود.</div>
          </div>
        ) : <p className="rounded-xl bg-danger-soft p-2.5 text-xs leading-6 text-danger">در حال حاضر ظرفیت ارسال تکمیل است؛ بعداً دوباره تلاش کنید.</p>}
        {error && <p className="mt-1 text-xs text-danger">{error}</p>}
      </div>
    );
  }
  const cur = days.find((d) => d.date === (value?.date ?? day)) ?? days[0];
  return (
    <div className="sm:col-span-2">
      {closed && <p className="mb-2 rounded-xl bg-warn-soft p-2.5 text-xs leading-6 text-warn">فروشگاه اکنون بسته است (ساعت فعالیت {hours}). بازه‌ی تحویل را انتخاب کنید؛ سفارش شما در همان زمان تحویل داده می‌شود.</p>}
      <div className="mb-1.5 flex items-center gap-1.5 text-sm font-medium"><CalendarClock className="size-4" /> زمان تحویل</div>
      {asap && asapCard}
      {asap && !!days.length && <p className="mb-1.5 text-xs text-muted">یا یک بازه‌ی مشخص را انتخاب کنید:</p>}
      {value && <p className="mb-2 rounded-xl bg-brand-soft p-2 text-xs leading-6 text-brand">زمان تحویل بسته‌ی شما {slotSentence({ date: value.date, start: value.start, end: cur?.slots.find((s) => s.start === value.start)?.end ?? "" })} خواهد بود.</p>}
      {!days.length ? (asap ? null : <p className="rounded-xl bg-danger-soft p-2.5 text-xs leading-6 text-danger">در حال حاضر بازه‌ی تحویلی باز نیست؛ بعداً دوباره تلاش کنید.</p>) : (
        <>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {days.map((d) => (
              <button key={d.date} type="button" onClick={() => { setDay(d.date); if (value && value.date !== d.date) onChange(null); }}
                className={cx("shrink-0 rounded-xl border px-3 py-1.5 text-center text-xs", cur?.date === d.date ? "border-brand bg-brand-soft text-brand" : "border-line")}>
                <div className="font-medium">{d.weekday}</div><div className="tabular text-[11px] opacity-80">{jalaliLabel(d.date)}</div>
              </button>
            ))}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {cur?.slots.map((s) => {
              const on = value?.date === cur.date && value.start === s.start;
              return (
                <button key={s.start} type="button" disabled={s.left <= 0} onClick={() => onChange({ date: cur.date, start: s.start })}
                  className={cx("h-12 rounded-xl border text-sm tabular disabled:opacity-40", on ? "border-brand bg-brand-soft text-brand" : "border-line")}>
                  {num(Number(s.start.slice(0, 2)))}:{s.start.slice(3)} تا {num(Number(s.end.slice(0, 2)))}:{s.end.slice(3)}
                  {s.left <= 0 && <span className="mr-1 text-[11px] text-danger">تکمیل</span>}
                </button>
              );
            })}
          </div>
        </>
      )}
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}

/** نوار شناور سبد خرید + فرم نهایی‌سازی سفارش برای ویترین یک فروشگاه. */
export default function ShopCart({
  storeId, storeName, lines, setQty, clear, listTotal, featured,
}: {
  storeId: number;
  storeName: string;
  lines: CartLine[];
  setQty: (key: string, qty: number) => void;
  clear: () => void;
  /** جمع قیمت مصرف‌کننده برای نمایش میزان صرفه‌جویی (اختیاری) */
  listTotal?: number;
  /** فروشگاه ویژه: فقط پرداخت اینترنتی و ارسال با پیک */
  featured?: boolean;
}) {
  const { user } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<OrderT | null>(null);
  const [address, setAddress] = useState<Address | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const slotData = useSlotData(storeId, !!featured && open).data;
  const slotsOn = slotData?.enabled;
  const addressId = address?.id ?? null;
  const [f, setF] = useState({
    customer_name: user ? `${user.first_name} ${user.last_name}`.trim() : "",
    customer_phone: user?.mobile ?? "",
    delivery: featured ? "delivery" : "pickup",
    payment_method: "online",
    note: "",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const wallet = useQuery({ queryKey: ["wallet"], queryFn: () => api.get<{ balance: number }>("/wallet/"), enabled: !!user && open });
  const count = lines.reduce((s, l) => s + l.qty, 0);
  const cartTotal = lines.reduce((s, l) => s + l.price * l.qty, 0);
  // کد تخفیف (فقط فروشگاه ویژه): پیش‌نمایش از سرور؛ اگر سبد عوض شود دوباره باید اعمال شود
  const [couponInput, setCouponInput] = useState("");
  const [coupon, setCoupon] = useState<{ code: string; discount: number; at: number } | null>(null);
  const couponDiscount = coupon && coupon.at === cartTotal ? coupon.discount : 0;
  const total = cartTotal - couponDiscount;
  const cartBody = () => ({
    items: lines.filter((l) => l.kind === "product").map((l) => ({ product: l.id, quantity: l.qty })),
    bundles: lines.filter((l) => l.kind === "bundle").map((l) => ({ bundle: l.id, quantity: l.qty })),
  });
  const check = useMutation({
    mutationFn: () => api.post<{ code: string; discount: number }>(`/public/stores/${storeId}/coupon-check/`, { code: couponInput, ...cartBody() }),
    onSuccess: (r) => { setCoupon({ code: r.code, discount: r.discount, at: cartTotal }); toast(`کد ${r.code} اعمال شد`); },
    onError: (e: Error) => { setCoupon(null); toast(e.message, "danger"); },
  });
  const saving = listTotal && listTotal > total ? listTotal - total : 0;
  const balance = wallet.data?.balance ?? 0;

  const m = useMutation({
    mutationFn: () =>
      api.post<OrderT>(`/public/stores/${storeId}/order/`, {
        ...f,
        address_id: f.delivery === "delivery" ? addressId : undefined,
        delivery_date: slot?.date, delivery_start: slot?.start,
        ...cartBody(),
        coupon: couponDiscount ? coupon?.code : undefined,
      }),
    onSuccess: (r) => {
      clear();
      if (r.payment_url) {
        window.location.href = r.payment_url; // انتقال به درگاه پرداخت
        return;
      }
      setDone(r);
    },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const err = fieldErrors(m.error);
  const needAddress = f.delivery === "delivery" && (!addressId || (!!featured && !address?.lat));
  const autoMode = slotData?.mode === "auto";
  const needSlot = !!featured && !!slotsOn && f.delivery === "delivery" && (slotData?.asap ? false : autoMode ? !slotData?.preview : !slot);
  const feeBase = slotData?.delivery_fee ?? 0;
  const freeOver = slotData?.free_delivery_over ?? null;
  const feeAt = (g: number) => {
    if (freeOver != null && g >= freeOver) return 0;
    let pct = 0;
    for (const t of [...(slotData?.delivery_tiers ?? [])].sort((a, b) => a.from - b.from)) if (g >= t.from) pct = t.percent;
    return Math.round(feeBase * (100 - pct) / 100 / 10) * 10;
  };
  const shipFee = featured && f.delivery === "delivery" && feeBase > 0 ? feeAt(total) : 0;
  // پله‌ی بعدی که با خرید بیشتر به آن می‌رسد (تخفیف بیشتر یا رایگان)
  const nextStep = (() => {
    if (!featured || f.delivery !== "delivery" || feeBase <= 0 || !shipFee) return null;
    const steps = [...(slotData?.delivery_tiers ?? []).map((t) => t.from), ...(freeOver != null ? [freeOver] : [])].filter((v) => v > total).sort((a, b) => a - b);
    return steps.length ? { need: steps[0] - total, fee: feeAt(steps[0]) } : null;
  })();
  const walletShort = f.payment_method === "wallet" && wallet.data && balance < total * 1;

  if (!count && !done) return null;

  return (
    <>
      {!!count && (
        <div className="safe-bottom fixed inset-x-0 bottom-16 z-[640] px-4 lg:bottom-5">
          <button
            onClick={() => setOpen(true)}
            className="mx-auto flex w-full max-w-md items-center justify-between gap-3 rounded-2xl bg-brand px-4 py-3 text-brand-ink shadow-xl transition-transform active:scale-[0.98]"
          >
            <span className="inline-flex items-center gap-2 text-sm font-medium" aria-live="polite">
              <span key={count} className="inline-flex motion-safe:animate-[bump_.35s_ease-out]"><ShoppingCart className="size-5" /></span>
              <span key={`n${count}`} className="inline-block motion-safe:animate-[bump_.35s_ease-out]">{num(count)}</span> قلم در سبد
            </span>
            <span className="text-left">
              <span className="block tabular font-bold">{toman(total)}</span>
              {saving > 0 && <span className="block text-[11px] font-medium text-accent">سود شما {toman(saving)}</span>}
            </span>
          </button>
        </div>
      )}

      <Sheet
        open={open && !done}
        onClose={() => setOpen(false)}
        title={`سفارش از ${storeName}`}
        footer={
          user ? (
            <Button
              className="w-full"
              loading={m.isPending}
              disabled={!count || !f.customer_name || !f.customer_phone || needAddress || needSlot || !!walletShort}
              onClick={() => m.mutate()}
            >
              {f.payment_method === "online" ? "ادامه و پرداخت" : "ثبت سفارش"} ({toman(total)})
            </Button>
          ) : (
            <Link to={`/login?next=/s/${storeId}`} className="inline-flex h-11 w-full items-center justify-center rounded-xl bg-brand text-sm font-medium text-brand-ink">
              برای ثبت سفارش وارد شوید
            </Link>
          )
        }
      >
        <div className="space-y-2">
          {lines.map((l) => (
            <div key={l.key} className="flex items-center gap-3 rounded-xl border border-line p-2.5">
              {l.image ? (
                <img src={l.image} alt="" className="size-12 shrink-0 rounded-lg object-cover" />
              ) : (
                <span className="size-12 shrink-0 rounded-lg bg-surface-2" />
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">
                  {l.kind === "bundle" && <Badge tone="brand" className="ml-1">بسته</Badge>}
                  {l.name}
                </div>
                <div className="text-xs text-muted">{toman(l.price)}{l.unit_display && ` / ${l.unit_display}`}</div>
                {l.max != null && <div className="text-[11px] text-warn">حداکثر {num(l.max)} عدد قابل خرید است (کمتر هم می‌توانید بخرید)</div>}
              </div>
              <div className="flex items-center gap-1.5">
                <button onClick={() => setQty(l.key, l.qty - 1)} className="grid size-8 place-items-center rounded-lg bg-surface-2" aria-label="کمتر">
                  {l.qty === 1 ? <Trash2 className="size-4 text-danger" /> : <Minus className="size-4" />}
                </button>
                <span className="w-6 text-center tabular text-sm">{num(l.qty)}</span>
                <button
                  onClick={() => setQty(l.key, l.qty + 1)}
                  disabled={l.max != null && l.qty >= l.max}
                  className="grid size-8 place-items-center rounded-lg bg-surface-2 disabled:opacity-40"
                  aria-label="بیشتر"
                >
                  <Plus className="size-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 space-y-1 rounded-xl bg-surface-2 px-4 py-3 text-sm">
          {saving > 0 && (
            <div className="flex items-center justify-between text-ok">
              <span>سود شما از این خرید</span>
              <b className="tabular">{toman(saving)}</b>
            </div>
          )}
          {couponDiscount > 0 && (
            <div className="flex items-center justify-between text-ok">
              <span>کد تخفیف {coupon?.code}</span>
              <b className="tabular">−{toman(couponDiscount)}</b>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span>مبلغ قابل پرداخت{featured && " (پیش از مالیات و ارسال)"}</span>
            <b className="tabular text-base">{toman(total)}</b>
          </div>
          {featured && f.delivery === "delivery" && feeBase > 0 && (
            <div className="mt-1 flex items-center justify-between text-xs">
              <span className="text-muted">هزینه ارسال با پیک</span>
              <b className={cx("tabular", shipFee ? "" : "text-ok")}>{shipFee ? toman(shipFee) : "رایگان"}</b>
            </div>
          )}
          {featured && f.delivery === "delivery" && feeBase > 0 && (freeOver != null || !!slotData?.delivery_tiers?.length) && (
            <p className={cx("mt-1 text-[11px] leading-5", shipFee ? "text-brand" : "text-ok")}>
              {!shipFee ? "ارسال این سفارش رایگان است."
                : nextStep ? `با ${toman(nextStep.need)} خرید بیشتر، ${nextStep.fee ? `هزینه پیک می‌شود ${toman(nextStep.fee)}` : "ارسال رایگان می‌شود"}.`
                : null}
            </p>
          )}
        </div>

        {user && featured && (
          <div className="mt-3 flex gap-2">
            <Input value={couponInput} onChange={(e) => setCouponInput(e.target.value.toUpperCase())} placeholder="کد تخفیف دارید؟" dir="ltr" className="text-left font-mono" />
            <Button variant="secondary" loading={check.isPending} disabled={!couponInput.trim()} onClick={() => check.mutate()}>اعمال</Button>
          </div>
        )}

        {user && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Field label="نام و نام خانوادگی" error={err.customer_name}><Input value={f.customer_name} onChange={set("customer_name")} /></Field>
            <Field label="تلفن تماس" error={err.customer_phone}><Input value={f.customer_phone} onChange={set("customer_phone")} inputMode="tel" dir="ltr" className="text-left" /></Field>
            {!featured && <Field label="نحوه تحویل" className="sm:col-span-2">
              <div className="grid grid-cols-2 gap-2">
                {[["pickup", "حضوری از فروشگاه"], ["delivery", "ارسال با پیک"]].map(([v, l]) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setF({ ...f, delivery: v })}
                    className={cx("h-11 rounded-xl border text-sm", f.delivery === v ? "border-brand bg-brand-soft text-brand" : "border-line")}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </Field>}
            {f.delivery === "delivery" && (
              <div className="sm:col-span-2">
                <div className="mb-1.5 text-sm font-medium">نشانی تحویل</div>
                <AddressBook selected={addressId} onSelect={setAddress} />
                {featured && address && !address.lat && (
                  <p className="mt-2 rounded-xl bg-danger-soft p-2.5 text-xs leading-6 text-danger">
                    این نشانی موقعیت نقشه ندارد؛ پیک نمی‌تواند پیدایش کند. نشانی جدید با موقعیت روی نقشه بسازید.
                  </p>
                )}
                {err.address && <p className="mt-1 text-xs text-danger">{err.address}</p>}
              </div>
            )}
            {featured && f.delivery === "delivery" && <SlotPicker storeId={storeId} value={slot} onChange={setSlot} error={err.delivery_slot} />}
            {featured ? (
              <Field label="روش پرداخت" className="sm:col-span-2" error={err.payment_method}>
                <p className="mb-2 text-xs leading-6 text-muted">سفارش‌های طرح ویژه با <b>پیک</b> ارسال می‌شود؛ پرداخت اینترنتی یا از کیف پول است.</p>
                <div className="grid grid-cols-2 gap-2">
                  {PAYMENTS.filter((x) => x.value !== "cash").map(({ value, label, sub, icon: Icon }) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setF({ ...f, payment_method: value })}
                      className={cx("flex flex-col items-center gap-1 rounded-xl border px-1 py-2.5 text-xs", f.payment_method === value ? "border-brand bg-brand-soft text-brand" : "border-line")}
                    >
                      <Icon className="size-5" />
                      <span className="font-medium">{label}</span>
                      <span className="text-[10px] text-muted">{value === "wallet" ? (wallet.data ? toman(balance) : "موجودی…") : sub}</span>
                    </button>
                  ))}
                </div>
                {walletShort && (
                  <p className="mt-2 text-xs text-danger">موجودی کیف پول کافی نیست. از «حساب من» کیف پول را شارژ کنید یا پرداخت اینترنتی را انتخاب کنید.</p>
                )}
              </Field>
            ) : (
            <Field label="روش پرداخت" className="sm:col-span-2" error={err.payment_method}>
              <div className="grid grid-cols-3 gap-2">
                {PAYMENTS.map(({ value, label, sub, icon: Icon }) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setF({ ...f, payment_method: value })}
                    className={cx("flex flex-col items-center gap-1 rounded-xl border px-1 py-2.5 text-xs", f.payment_method === value ? "border-brand bg-brand-soft text-brand" : "border-line")}
                  >
                    <Icon className="size-5" />
                    <span className="font-medium">{label}</span>
                    <span className="text-[10px] text-muted">{value === "wallet" ? (wallet.data ? toman(balance) : "موجودی…") : sub}</span>
                  </button>
                ))}
              </div>
              {walletShort && (
                <p className="mt-2 text-xs text-danger">
                  موجودی کیف پول کافی نیست. از «حساب من» کیف پول را شارژ کنید یا روش دیگری انتخاب کنید.
                </p>
              )}
            </Field>
            )}
            <Field label="توضیحات (اختیاری)" className="sm:col-span-2">
              <Textarea value={f.note} onChange={set("note")} className="min-h-16" />
            </Field>
          </div>
        )}
      </Sheet>

      <Sheet open={!!done} onClose={() => { setDone(null); setOpen(false); }} title="سفارش ثبت شد">
        {done && (
          <div className="py-2 text-center">
            <CheckCircle2 className="mx-auto size-14 text-ok" />
            <p className="mt-3 text-sm text-muted">سفارش شما برای «{storeName}» ثبت شد و فاکتور آن در کارتابل کارشناس فروشگاه قرار گرفت.</p>
            <div className="mt-4 rounded-2xl bg-surface-2 p-4">
              <div className="text-xs text-muted">کد سفارش</div>
              <div className="mt-1 text-2xl font-bold tracking-widest" dir="ltr">{done.code}</div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <Badge tone="warn">در انتظار تایید فروشگاه</Badge>
              <Badge tone={done.payment_status === "paid" ? "ok" : "neutral"}>{done.payment_method_display} · {done.payment_status_display}</Badge>
            </div>
            {done.delivery_date && <p className="mt-3 rounded-xl bg-brand-soft p-3 text-sm leading-7 text-brand">زمان تحویل بسته‌ی شما <b>{slotSentence({ date: done.delivery_date, start: done.delivery_start ?? "", end: done.delivery_end ?? "" })}</b> خواهد بود.</p>}
            {done.savings > 0 && <p className="mt-3 text-sm text-ok">با این خرید {toman(done.savings)} صرفه‌جویی کردید.</p>}
            <Link to="/orders" className="mt-4 block text-sm text-brand underline">مشاهده فاکتور و پیگیری سفارش</Link>
          </div>
        )}
      </Sheet>
    </>
  );
}
