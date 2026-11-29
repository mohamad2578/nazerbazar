import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgePercent, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, PageHeader, PriceInput, Select, Sheet, Stat, useToast } from "../../../components/ui";
import { api, fieldErrors } from "../../../lib/api";
import { toIntRial } from "../../../lib/erp";
import { date, num, toman, toToman } from "../../../lib/format";

type Coupon = {
  id: number; code: string; title: string; kind: "percent" | "fixed"; value: number; max_discount: number | null; min_order: number;
  starts_on: string | null; ends_on: string | null; usage_limit: number | null; per_user_limit: number; first_order_only: boolean; is_active: boolean;
  used: number; discount_given: number;
};

const valueText = (c: Coupon) => (c.kind === "percent" ? `${num(c.value)}٪` : toman(c.value));

/** کدهای تخفیف فروشگاه ویژه: ساخت، فعال/غیرفعال‌کردن و آمار استفاده. مشتری کد را هنگام تسویه سبد وارد می‌کند. */
export default function Coupons() {
  const qc = useQueryClient();
  const toast = useToast();
  const [edit, setEdit] = useState<Coupon | "new" | null>(null);
  const list = useQuery({ queryKey: ["erp-coupons"], queryFn: () => api.get<Coupon[]>("/erp/coupons/") });
  const refresh = () => qc.invalidateQueries({ queryKey: ["erp-coupons"] });
  const toggle = useMutation({
    mutationFn: (c: Coupon) => api.patch(`/erp/coupons/${c.id}/`, { is_active: !c.is_active }),
    onSuccess: refresh, onError: (e: Error) => toast(e.message, "danger"),
  });
  const del = useMutation({
    mutationFn: (id: number) => api.del(`/erp/coupons/${id}/`),
    onSuccess: () => { toast("حذف شد"); refresh(); }, onError: (e: Error) => toast(e.message, "danger"),
  });
  const rows = list.data ?? [];
  const given = rows.reduce((s, c) => s + c.discount_given, 0);
  return (
    <div className="space-y-4">
      <PageHeader title="کد تخفیف" subtitle="برای جذب مشتری جدید، بازگرداندن مشتریان قدیمی و مناسبت‌ها؛ تخفیف از درآمد کالا کسر و در گزارش سود دیده می‌شود."
        actions={<Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEdit("new")}>کد جدید</Button>} />
      <div className="grid grid-cols-2 gap-3">
        <Stat label="کدهای فعال" value={num(rows.filter((c) => c.is_active).length)} /><Stat label="جمع تخفیف داده‌شده" value={toman(given)} tone="warn" />
      </div>
      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !rows.length ? (
        <Card><Empty title="هنوز کدی نساخته‌اید" icon={<BadgePercent className="size-7" />}>مثلا کد «WELCOME» با ۱۰٪ تخفیف برای خرید اول بسازید.</Empty></Card>
      ) : (
        <div className="space-y-2">
          {rows.map((c) => (
            <Card key={c.id} className="p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 cursor-pointer" onClick={() => setEdit(c)}>
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="font-mono text-base" dir="ltr">{c.code}</b>
                    <Badge tone={c.is_active ? "ok" : "neutral"}>{c.is_active ? "فعال" : "غیرفعال"}</Badge>
                    {c.first_order_only && <Badge tone="brand">فقط خرید اول</Badge>}
                  </div>
                  <div className="mt-1 text-sm">{valueText(c)} تخفیف{c.max_discount ? ` (حداکثر ${toman(c.max_discount)})` : ""}{c.min_order ? ` · حداقل خرید ${toman(c.min_order)}` : ""}</div>
                  <div className="mt-0.5 text-xs text-muted">
                    {c.starts_on || c.ends_on ? `${c.starts_on ? date(c.starts_on) : "—"} تا ${c.ends_on ? date(c.ends_on) : "—"} · ` : ""}
                    استفاده: {num(c.used)}{c.usage_limit ? ` از ${num(c.usage_limit)}` : ""} · {toman(c.discount_given)} تخفیف
                  </div>
                  {c.title && <div className="mt-0.5 text-xs text-muted">{c.title}</div>}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={() => toggle.mutate(c)}>{c.is_active ? "غیرفعال" : "فعال‌سازی"}</Button>
                  {c.used === 0 && <button onClick={() => confirm("این کد حذف شود؟") && del.mutate(c.id)} className="text-muted hover:text-danger" aria-label="حذف"><Trash2 className="size-4" /></button>}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      {edit && <CouponForm coupon={edit === "new" ? null : edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); refresh(); }} />}
    </div>
  );
}

function CouponForm({ coupon, onClose, onDone }: { coupon: Coupon | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    code: coupon?.code ?? "", title: coupon?.title ?? "", kind: coupon?.kind ?? "percent",
    value: coupon ? (coupon.kind === "percent" ? String(coupon.value) : String(toToman(coupon.value))) : "",
    max_discount: coupon?.max_discount ? String(toToman(coupon.max_discount)) : "", min_order: coupon?.min_order ? String(toToman(coupon.min_order)) : "",
    starts_on: coupon?.starts_on ?? "", ends_on: coupon?.ends_on ?? "", usage_limit: coupon?.usage_limit ? String(coupon.usage_limit) : "",
    per_user_limit: String(coupon?.per_user_limit ?? 1), first_order_only: coupon?.first_order_only ?? false,
  });
  const m = useMutation({
    mutationFn: () => {
      const body = {
        code: f.code, title: f.title, kind: f.kind, value: f.kind === "percent" ? Number(f.value || 0) : toIntRial(f.value),
        max_discount: f.kind === "percent" && f.max_discount ? toIntRial(f.max_discount) : null, min_order: f.min_order ? toIntRial(f.min_order) : 0,
        starts_on: f.starts_on || null, ends_on: f.ends_on || null, usage_limit: f.usage_limit ? Number(f.usage_limit) : null,
        per_user_limit: Number(f.per_user_limit || 1), first_order_only: f.first_order_only,
      };
      return coupon ? api.patch(`/erp/coupons/${coupon.id}/`, body) : api.post("/erp/coupons/", body);
    },
    onSuccess: () => { toast("ذخیره شد"); onDone(); },
  });
  const err = fieldErrors(m.error);
  return (
    <Sheet open onClose={onClose} title={coupon ? `ویرایش ${coupon.code}` : "کد تخفیف جدید"} footer={<Button className="w-full" loading={m.isPending} disabled={!f.code || !f.value} onClick={() => m.mutate()}>ذخیره</Button>}>
      <div className="grid gap-4">
        <Field label="کد (حرف انگلیسی و عدد)" error={err.code}><Input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} dir="ltr" className="text-left font-mono" placeholder="WELCOME" /></Field>
        <Field label="توضیح داخلی (اختیاری)"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="مثلا جشنواره یلدا" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="نوع تخفیف"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as "percent" | "fixed", value: "" })}><option value="percent">درصدی</option><option value="fixed">مبلغ ثابت</option></Select></Field>
          {f.kind === "percent"
            ? <Field label="درصد" error={err.value}><Input value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} inputMode="numeric" dir="ltr" className="text-left" placeholder="10" /></Field>
            : <Field label="مبلغ (تومان)" error={err.value}><PriceInput value={f.value} onChange={(v) => setF({ ...f, value: v })} /></Field>}
        </div>
        {f.kind === "percent" && <Field label="سقف تخفیف (تومان، اختیاری)" hint="مثلا ۱۰٪ تا حداکثر ۵۰٬۰۰۰ تومان"><PriceInput value={f.max_discount} onChange={(v) => setF({ ...f, max_discount: v })} /></Field>}
        <Field label="حداقل مبلغ خرید (تومان، اختیاری)"><PriceInput value={f.min_order} onChange={(v) => setF({ ...f, min_order: v })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="شروع اعتبار"><Input type="date" value={f.starts_on} onChange={(e) => setF({ ...f, starts_on: e.target.value })} dir="ltr" /></Field>
          <Field label="پایان اعتبار" error={err.ends_on}><Input type="date" value={f.ends_on} onChange={(e) => setF({ ...f, ends_on: e.target.value })} dir="ltr" /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="سقف کل استفاده" hint="خالی = نامحدود"><Input value={f.usage_limit} onChange={(e) => setF({ ...f, usage_limit: e.target.value })} inputMode="numeric" dir="ltr" className="text-left" /></Field>
          <Field label="سقف برای هر مشتری"><Input value={f.per_user_limit} onChange={(e) => setF({ ...f, per_user_limit: e.target.value })} inputMode="numeric" dir="ltr" className="text-left" /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.first_order_only} onChange={(e) => setF({ ...f, first_order_only: e.target.checked })} />فقط برای خرید اولِ مشتری</label>
      </div>
    </Sheet>
  );
}
