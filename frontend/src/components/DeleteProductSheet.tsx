import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api";
import { Button, Field, Input, Sheet, useToast } from "./ui";

/** حذف کالا از انبار و فروشگاه اینترنتی (یک کالای واحد است). کالای بی‌سابقه پاک می‌شود؛ کالای دارای سابقه از انبار و سایت بیرون می‌رود و سابقه‌اش در گزارش‌ها می‌ماند. */
export default function DeleteProductSheet({ id, name, onClose }: { id: number; name: string; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast();
  const [reason, setReason] = useState("");
  const del = useMutation({
    mutationFn: () => api.del<{ archived: boolean }>(`/erp/inventory/${id}/`, { reason }),
    onSuccess: (r) => {
      toast(r.archived ? "کالا از انبار و فروشگاه خارج شد (سابقه‌اش در گزارش‌ها می‌ماند)" : "کالا حذف شد");
      for (const k of ["erp-inventory", "shop-products", "workbench", "erp-suppliers", "shop-products-erp"]) qc.invalidateQueries({ queryKey: [k] });
      onClose();
    },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  return (
    <Sheet open onClose={onClose} title="حذف کالا"
      footer={<Button variant="danger" className="w-full" loading={del.isPending} disabled={!reason.trim()} onClick={() => del.mutate()}>تایید حذف</Button>}>
      <p className="mb-3 text-sm leading-7">«<b>{name}</b>» از <b>انبار و فروشگاه اینترنتی</b> حذف می‌شود.</p>
      <ul className="mb-3 list-disc space-y-1 pr-5 text-xs leading-6 text-muted">
        <li>کالایی که هیچ خرید، فروش یا حرکت انبار نداشته، کاملاً پاک می‌شود.</li>
        <li>کالایی که سابقه دارد، با ثبت صفر شدن موجودی از انبار و سایت بیرون می‌رود و در گزارش‌های قبلی می‌ماند.</li>
        <li>اگر کالا در سفارش باز یا در یک «بسته پیشنهادی» باشد، حذف نمی‌شود و علتش را می‌گوید.</li>
      </ul>
      <Field label="دلیل حذف (الزامی)"><Input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
    </Sheet>
  );
}
