import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api, fieldErrors } from "../lib/api";
import { Button, Field, Input, Sheet, useToast } from "./ui";

/** تغییر رمز عبور خودِ کاربر. اگر قبلا فقط با پیامک وارد می‌شده، رمز فعلی را خالی بگذارد. */
export function ChangePasswordSheet({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ current_password: "", new_password: "", again: "" });
  const m = useMutation({
    mutationFn: () => api.post("/auth/change-password/", { current_password: f.current_password, new_password: f.new_password }),
    onSuccess: () => { toast("رمز عبور تغییر کرد"); onClose(); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const err = fieldErrors(m.error);
  const mismatch = !!f.again && f.again !== f.new_password;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Sheet open onClose={onClose} title="رمز عبور من"
      footer={<Button className="w-full" loading={m.isPending} disabled={f.new_password.length < 8 || f.new_password !== f.again} onClick={() => m.mutate()}>ذخیره رمز جدید</Button>}>
      <div className="space-y-3">
        <Field label="رمز فعلی" hint="اگر تا حالا فقط با کد پیامکی وارد می‌شدید، خالی بگذارید" error={err.current_password}>
          <Input type="password" dir="ltr" autoComplete="current-password" value={f.current_password} onChange={set("current_password")} />
        </Field>
        <Field label="رمز جدید" hint="حداقل ۸ کاراکتر" error={err.new_password}>
          <Input type="password" dir="ltr" autoComplete="new-password" value={f.new_password} onChange={set("new_password")} />
        </Field>
        <Field label="تکرار رمز جدید" error={mismatch ? "با رمز جدید یکی نیست" : undefined}>
          <Input type="password" dir="ltr" autoComplete="new-password" value={f.again} onChange={set("again")} />
        </Field>
      </div>
    </Sheet>
  );
}

/** تعیین رمز برای یک عضو توسط مدیر فروشگاه. */
export function SetMemberPasswordSheet({ memberId, name, onClose, endpoint }: { memberId: number; name: string; onClose: () => void; endpoint?: string }) {
  const toast = useToast();
  const [password, setPassword] = useState("");
  const m = useMutation({
    mutationFn: () => api.post(endpoint ?? `/erp/staff/${memberId}/password/`, { password }),
    onSuccess: () => { toast(`رمز «${name}» تغییر کرد`); onClose(); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const err = fieldErrors(m.error);
  return (
    <Sheet open onClose={onClose} title={`تعیین رمز — ${name}`}
      footer={<Button className="w-full" loading={m.isPending} disabled={password.length < 8} onClick={() => m.mutate()}>ذخیره رمز</Button>}>
      <Field label="رمز جدید" hint="حداقل ۸ کاراکتر؛ آن را به خود فرد بدهید. ورود با کد پیامکی هم فعال می‌ماند." error={err.password}>
        <Input type="text" dir="ltr" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
    </Sheet>
  );
}
