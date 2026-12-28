import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ClipboardList, Clock, ImagePlus, XCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, fieldErrors } from "../lib/api";
import { useAuth } from "../lib/auth";
import { num } from "../lib/format";
import { useGeoTree } from "./CountyPicker";
import { Button, cx, Field, Input, Select, Sheet, useToast } from "./ui";

export type MyRequest = { id: number; product: number; product_name: string; quantity: number; status: "pending" | "approved" | "rejected" | "ordered" | "canceled"; status_display: string; review_note: string };

/** درخواست‌های خرید خود مشتری در این فروشگاه (برای وضعیت روی کالاهای نیازمند درخواست). */
export function useMyRequests(storeId: number | string, enabled: boolean) {
  const { user } = useAuth();
  return useQuery({ queryKey: ["my-requests", String(storeId)], queryFn: () => api.get<MyRequest[]>("/my/requests/", { store: storeId }), enabled: !!user && enabled });
}

/** وضعیت یک کالا برای مشتری: تعداد تاییدشدهٔ مصرف‌نشده، در حال بررسی بودن، یا آخرین رد. */
export function requestState(list: MyRequest[] | undefined, productId: number) {
  const mine = (list ?? []).filter((r) => r.product === productId);
  const approved = mine.filter((r) => r.status === "approved").reduce((s, r) => s + r.quantity, 0);
  const pending = mine.find((r) => r.status === "pending");
  const rejected = !approved && !pending ? mine.find((r) => r.status === "rejected") : undefined;
  return { approved, pending, rejected };
}

/** به‌جای «افزودن به سبد» برای کالای نیازمند درخواست: ثبت درخواست، وضعیت بررسی یا علت رد. */
export function RequestAction({ storeId, productId, productName, state, compact }: {
  storeId: number | string; productId: number; productName: string; state: ReturnType<typeof requestState>; compact?: boolean;
}) {
  const { user } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const h = compact ? "h-9" : "h-10";
  if (state.pending) {
    return <div className={cx("flex items-center justify-center gap-1.5 rounded-xl bg-warn-soft px-2 text-xs font-bold text-warn", h)}><Clock className="size-4 shrink-0" />در حال بررسی توسط واحد فروش</div>;
  }
  return (
    <>
      {state.rejected && (
        <div className="mb-1.5 flex items-start gap-1.5 rounded-lg bg-danger-soft p-2 text-[11px] leading-5 text-danger">
          <XCircle className="mt-0.5 size-3.5 shrink-0" /><span>درخواست قبلی رد شد{state.rejected.review_note ? `: ${state.rejected.review_note}` : "."}</span>
        </div>
      )}
      <button onClick={() => (user ? setOpen(true) : nav("/login"))}
        className={cx("inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-accent px-2 text-sm font-bold text-accent-ink transition-[filter,transform] hover:brightness-95 active:scale-[0.98]", h)}>
        <ClipboardList className="size-4" /> {state.rejected ? "ثبت درخواست مجدد" : "ثبت درخواست"}
      </button>
      {open && <RequestForm storeId={storeId} productId={productId} productName={productName} onClose={() => setOpen(false)} />}
    </>
  );
}

/** پیام کوچک بالای سبد وقتی درخواست تایید شده: فقط همین تعداد قابل خرید است. */
export const ApprovedNote = ({ qty }: { qty: number }) => (
  <div className="mb-1.5 flex items-center gap-1.5 rounded-lg bg-ok-soft p-2 text-[11px] font-bold text-ok"><CheckCircle2 className="size-3.5 shrink-0" />درخواست تایید شد؛ تا {num(qty)} عدد قابل خرید است</div>
);

type Doc = "national_front" | "national_back" | "car_front" | "car_back";
const DOCS: { key: Doc; label: string }[] = [
  { key: "national_front", label: "کارت ملی" }, { key: "national_back", label: "پشت کارت ملی" },
  { key: "car_front", label: "کارت خودرو" }, { key: "car_back", label: "پشت کارت خودرو" },
];
const MAKERS = ["ایران خودرو", "سایپا", "مدیران خودرو", "کرمان موتور", "بهمن موتور", "پارس خودرو", "سایر"];

function RequestForm({ storeId, productId, productName, onClose }: { storeId: number | string; productId: number; productName: string; onClose: () => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const geo = useGeoTree();
  const [f, setF] = useState<Record<string, string>>({
    quantity: "4", first_name: user?.first_name ?? "", last_name: user?.last_name ?? "", national_id: "", mobile: user?.mobile ?? "", phone: "", email: "",
    province: "", county: "", postal_code: "", address: "", car_maker: "", car_model: "", plate_1: "", plate_letter: "", plate_3: "", plate_region: "",
    engine_no: "", chassis_no: "", vin: "", green_card_no: "",
  });
  const [files, setFiles] = useState<Partial<Record<Doc, File>>>({});
  const set = (k: string) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const previews = useMemo(() => Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v ? URL.createObjectURL(v) : ""])), [files]);
  const counties = geo.data?.find((p) => p.name === f.province)?.counties ?? [];
  const save = useMutation({
    mutationFn: () => {
      const body = new FormData();
      body.append("product", String(productId));
      Object.entries(f).forEach(([k, v]) => body.append(k, v));
      DOCS.forEach(({ key }) => files[key] && body.append(key, files[key]!));
      return api.post(`/public/stores/${storeId}/requests/`, body);
    },
    onSuccess: () => { toast("درخواست ثبت شد و برای بررسی به واحد فروش رفت"); qc.invalidateQueries({ queryKey: ["my-requests"] }); onClose(); },
  });
  const err = fieldErrors(save.error);
  const missing = DOCS.some((d) => !files[d.key]);
  const T = (k: string, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <Field label={label} error={err[k]}><Input value={f[k]} onChange={set(k)} {...props} /></Field>
  );
  const ltr = { dir: "ltr" as const, className: "text-left" };
  return (
    <Sheet open onClose={onClose} title={`درخواست خرید: ${productName}`} wide
      footer={<Button className="w-full" loading={save.isPending} disabled={missing} onClick={() => save.mutate()}>{missing ? "هر چهار تصویر مدارک را بارگذاری کنید" : "ثبت و ارسال به واحد فروش"}</Button>}>
      <div className="space-y-5 text-sm">
        <p className="rounded-xl bg-brand-soft p-3 text-xs leading-6 text-brand">اطلاعات و مدارک زیر برای بررسی به واحد فروش می‌رود. پس از تایید، همین کالا را از سبد خرید می‌خرید و پرداخت می‌کنید.</p>
        <fieldset className="space-y-3">
          <legend className="mb-2 font-bold">تعداد</legend>
          <Field label="تعداد مورد نیاز" error={err.quantity} hint="حداکثر ۸ عدد"><Select value={f.quantity} onChange={set("quantity")}>{[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{num(n)}</option>)}</Select></Field>
        </fieldset>
        <fieldset className="space-y-3">
          <legend className="mb-2 font-bold">اطلاعات فردی</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {T("first_name", "نام")}{T("last_name", "نام خانوادگی")}
            {T("national_id", "کد ملی", { inputMode: "numeric", maxLength: 10, ...ltr })}
          </div>
        </fieldset>
        <fieldset className="space-y-3">
          <legend className="mb-2 font-bold">اطلاعات تماس</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {T("mobile", "موبایل", { inputMode: "numeric", ...ltr })}
            {T("phone", "تلفن (اختیاری)", { inputMode: "numeric", placeholder: "081xxxxxxxx", ...ltr })}
            {T("email", "ایمیل (اختیاری)", ltr)}
          </div>
        </fieldset>
        <fieldset className="space-y-3">
          <legend className="mb-2 font-bold">نشانی تحویل</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="استان" error={err.province}>
              <Select value={f.province} onChange={(e) => setF((x) => ({ ...x, province: e.target.value, county: "" }))}>
                <option value="">انتخاب کنید</option>{geo.data?.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
              </Select>
            </Field>
            <Field label="شهرستان" error={err.county}>
              <Select value={f.county} onChange={set("county")} disabled={!f.province}>
                <option value="">{f.province ? "انتخاب کنید" : "ابتدا استان را انتخاب کنید"}</option>{counties.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
              </Select>
            </Field>
            {T("postal_code", "کدپستی (بدون خط تیره)", { inputMode: "numeric", maxLength: 10, ...ltr })}
          </div>
          {T("address", "نشانی کامل")}
        </fieldset>
        <fieldset className="space-y-3">
          <legend className="mb-2 font-bold">اطلاعات خودرو</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="خودروساز" error={err.car_maker}>
              <Select value={f.car_maker} onChange={set("car_maker")}><option value="">انتخاب کنید</option>{MAKERS.map((m) => <option key={m}>{m}</option>)}</Select>
            </Field>
            {T("car_model", "خودرو (مثلاً پژو ۲۰۶)")}
          </div>
          <Field label="پلاک" error={err.plate} hint="از چپ: دو رقم، حرف، سه رقم، کد ایران">
            <div className="flex items-center gap-2" dir="ltr">
              <Input value={f.plate_1} onChange={set("plate_1")} inputMode="numeric" maxLength={2} placeholder="۲۶" className="w-16 text-center" />
              <Input value={f.plate_letter} onChange={set("plate_letter")} maxLength={4} placeholder="ج" className="w-16 text-center" />
              <Input value={f.plate_3} onChange={set("plate_3")} inputMode="numeric" maxLength={3} placeholder="۶۱۹" className="w-20 text-center" />
              <span className="text-xs text-muted">ایران</span>
              <Input value={f.plate_region} onChange={set("plate_region")} inputMode="numeric" maxLength={2} placeholder="۱۸" className="w-16 text-center" />
            </div>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            {T("engine_no", "شماره موتور", ltr)}{T("chassis_no", "شماره شاسی", ltr)}
            {T("vin", "شماره شناسایی خودرو (VIN)", ltr)}{T("green_card_no", "شماره برگ سبز", { inputMode: "numeric", ...ltr })}
          </div>
        </fieldset>
        <fieldset className="space-y-3">
          <legend className="mb-1 font-bold">مدارک</legend>
          <p className="text-xs leading-6 text-muted">تصویر رنگی و خوانا از هر مدرک (JPG یا PNG). مدارک فقط برای بررسی واحد فروش نگه‌داری می‌شود.</p>
          <div className="grid grid-cols-2 gap-3">
            {DOCS.map(({ key, label }) => (
              <label key={key} className={cx("relative grid h-32 cursor-pointer place-items-center overflow-hidden rounded-xl border border-dashed text-center text-xs", files[key] ? "border-ok bg-ok-soft/40" : err[key] ? "border-danger" : "border-line bg-surface-2")}>
                {previews[key] ? <img src={previews[key]} alt={label} className="absolute inset-0 size-full object-cover opacity-80" /> : null}
                <span className="relative flex flex-col items-center gap-1 rounded-lg bg-surface/90 px-2 py-1 font-semibold">
                  <ImagePlus className="size-5 text-muted" />{label}{files[key] ? " ✓" : ""}
                </span>
                {err[key] && <span className="absolute inset-x-1 bottom-1 rounded bg-danger px-1 py-0.5 text-[10px] text-white">{err[key]}</span>}
                <input type="file" accept="image/*" className="sr-only" onChange={(e) => { const file = e.target.files?.[0]; if (file) setFiles((x) => ({ ...x, [key]: file })); }} />
              </label>
            ))}
          </div>
        </fieldset>
        {save.error && !Object.keys(err).length && <p className="text-sm text-danger">{(save.error as Error).message}</p>}
        {err.product && <p className="text-sm text-danger">{err.product}</p>}
      </div>
    </Sheet>
  );
}
