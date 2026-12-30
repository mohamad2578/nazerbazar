import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Crown, KeyRound, Plus, UserCheck, UserX } from "lucide-react";
import { SetMemberPasswordSheet } from "../../../components/ChangePassword";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, PageHeader, Select, Sheet, useToast } from "../../../components/ui";
import { api } from "../../../lib/api";
import { useAuth } from "../../../lib/auth";
import { dateTime } from "../../../lib/format";
import { unitOf } from "../../../lib/units";

type Member = { id: number; mobile: string; name: string; first_name: string; last_name: string; unit: string; unit_display: string; is_head: boolean; is_active: boolean; last_login: string | null; can_edit: boolean };
type Resp = { me: { unit: string; is_head: boolean }; units: { unit: string; label: string }[]; results: Member[]; can_add: boolean };

const ROLE_HELP: Record<string, string> = {
  purchasing: "خرید از تامین‌کنندگان؛ ثبت قیمت خرید، تعداد، برند/شرکت، تاریخ خرید و انقضا و تسویه فاکتورها با تامین‌کننده. قیمت فروش نمی‌گذارد.",
  warehouse: "مدیریت موجودی و قفسه، آماده‌سازی بسته‌ها و تحویل به پیک. قیمت‌ها را نمی‌بیند.",
  sales: "تایید سفارش‌های اینترنتی، تعیین قیمت فروش و قیمت مصرف‌کننده، مشتریان و کد تخفیف. قیمت خرید را نمی‌بیند.",
  accounting: "بررسی فاکتورها، گزارش سود و زیان، هزینه‌ها و تسویه با تامین‌کنندگان و پیک‌ها.",
};

/** مدیر فروشگاه واحدها و سرپرستان را تعیین می‌کند؛ سرپرست هر واحد کارمندان همان واحد را. */
export default function Staff() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [pwd, setPwd] = useState<Member | null>(null);
  const q = useQuery({ queryKey: ["staff"], queryFn: () => api.get<Resp>("/erp/staff/") });
  const manager = unitOf(user) === "manager";
  const done = (msg: string) => { toast(msg); qc.invalidateQueries({ queryKey: ["staff"] }); qc.invalidateQueries({ queryKey: ["workbench"] }); };
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Record<string, unknown> }) => api.patch(`/erp/staff/${id}/`, body),
    onSuccess: () => done("ذخیره شد"), onError: (e: Error) => toast(e.message, "danger"),
  });
  const rows = q.data?.results ?? [];
  const groups = (q.data?.units ?? []).filter((u) => manager || u.unit === q.data?.me.unit);

  return (
    <div className="space-y-5">
      <PageHeader title="واحدها و کارکنان" subtitle="هر واحد یک سرپرست و چند کارمند دارد؛ هر نفر فقط به کار واحد خودش دسترسی دارد. مدیر فروشگاه به همه‌چیز دسترسی دارد."
        actions={q.data?.can_add && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>افزودن عضو</Button>} />
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : (
        <div className="space-y-4">
          {groups.map((g) => {
            const list = rows.filter((m) => m.unit === g.unit);
            return (
              <Card key={g.unit} className="p-4">
                <div className="mb-2 flex flex-wrap items-center gap-2"><h2 className="font-semibold">{g.label}</h2>
                  {!list.some((m) => m.is_head && m.is_active) && <Badge tone="warn">بدون سرپرست</Badge>}</div>
                <p className="mb-3 text-xs text-muted">{ROLE_HELP[g.unit]}</p>
                {!list.length ? <Empty title="هنوز عضوی ندارد" /> : (
                  <div className="divide-y divide-line rounded-xl border border-line">
                    {list.map((m) => (
                      <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <b className="truncate">{m.name}</b>
                            {m.is_head && <Badge tone="brand"><Crown className="ml-1 inline size-3" />سرپرست</Badge>}
                            {!m.is_active && <Badge tone="danger">غیرفعال</Badge>}
                          </div>
                          <div className="text-xs text-muted"><span dir="ltr">{m.mobile}</span> · آخرین ورود: {m.last_login ? dateTime(m.last_login) : "—"}</div>
                        </div>
                        {m.can_edit && (
                          <div className="flex gap-1.5">
                            {manager && <Button size="sm" variant="secondary" icon={<KeyRound className="size-4" />} onClick={() => setPwd(m)}>تعیین رمز</Button>}
                            {manager && m.is_active && !m.is_head && <Button size="sm" variant="secondary" onClick={() => patch.mutate({ id: m.id, body: { is_head: true } })}>سرپرست شود</Button>}
                            {m.is_active
                              ? <Button size="sm" variant="secondary" icon={<UserX className="size-4" />} onClick={() => confirm(`دسترسی «${m.name}» قطع شود؟`) && patch.mutate({ id: m.id, body: { is_active: false } })}>قطع دسترسی</Button>
                              : <Button size="sm" variant="secondary" icon={<UserCheck className="size-4" />} onClick={() => patch.mutate({ id: m.id, body: { is_active: true } })}>فعال‌سازی</Button>}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
      {pwd && <SetMemberPasswordSheet memberId={pwd.id} name={pwd.name} onClose={() => setPwd(null)} />}
      {adding && q.data && <AddSheet data={q.data} manager={manager} onClose={() => setAdding(false)} onDone={() => { setAdding(false); done("عضو اضافه شد"); }} />}
    </div>
  );
}

function AddSheet({ data, manager, onClose, onDone }: { data: Resp; manager: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ mobile: "", first_name: "", last_name: "", unit: manager ? "" : data.me.unit, is_head: false, password: "" });
  const m = useMutation({ mutationFn: () => api.post("/erp/staff/", f), onSuccess: onDone, onError: (e: Error) => toast(e.message, "danger") });
  const set = (k: string, v: string | boolean) => setF((p) => ({ ...p, [k]: v }));
  return (
    <Sheet open onClose={onClose} title="افزودن عضو" footer={<Button className="w-full" loading={m.isPending} disabled={!f.mobile || !f.unit} onClick={() => m.mutate()}>افزودن</Button>}>
      <div className="space-y-3">
        <Field label="واحد">
          <Select value={f.unit} onChange={(e) => set("unit", e.target.value)} disabled={!manager}>
            <option value="">— انتخاب کنید —</option>
            {data.units.map((u) => <option key={u.unit} value={u.unit}>{u.label}</option>)}
          </Select>
        </Field>
        {f.unit && <p className="text-xs text-muted">{ROLE_HELP[f.unit]}</p>}
        <Field label="شماره موبایل" hint="با همین شماره و کد پیامکی وارد می‌شود"><Input dir="ltr" inputMode="tel" value={f.mobile} onChange={(e) => set("mobile", e.target.value)} placeholder="09…" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="نام"><Input value={f.first_name} onChange={(e) => set("first_name", e.target.value)} /></Field>
          <Field label="نام خانوادگی"><Input value={f.last_name} onChange={(e) => set("last_name", e.target.value)} /></Field>
        </div>
        <Field label="رمز عبور (اختیاری)" hint="خالی بماند فقط با کد پیامکی وارد می‌شود"><Input type="password" dir="ltr" value={f.password} onChange={(e) => set("password", e.target.value)} /></Field>
        {manager && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.is_head} onChange={(e) => set("is_head", e.target.checked)} /> سرپرست این واحد باشد (سرپرست قبلی به کارمند تبدیل می‌شود)</label>
        )}
      </div>
    </Sheet>
  );
}
