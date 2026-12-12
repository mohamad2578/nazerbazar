import { useQuery } from "@tanstack/react-query";
import { Package, Plus, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, PageHeader } from "../../../components/ui";
import { api, type Page } from "../../../lib/api";
import { num } from "../../../lib/format";
import { useAuth } from "../../../lib/auth";
import DeleteProductSheet from "../../../components/DeleteProductSheet";
import ExportButton from "../../../components/ExportSheet";
import { ProductForm, type ShopProductT } from "../MyShop";

/** تعریف و ویرایش کالا برای واحد خرید: نام، برند، واحد، دسته، تصویر، کد و قفسه. قیمت فروش را واحد فروش می‌گذارد. */
export default function Products() {
  const [q, setQ] = useState("");
  const { user } = useAuth();
  const canDelete = user?.store?.unit === "manager" || (user?.store?.unit === "purchasing" && !!user?.store?.is_head);
  const [deleting, setDeleting] = useState<ShopProductT | null>(null);
  const [editing, setEditing] = useState<ShopProductT | "new" | null>(null);
  const list = useQuery({ queryKey: ["shop-products", "erp", q], queryFn: () => api.get<Page<ShopProductT>>("/shop-products/", { search: q, page_size: 100 }) });
  const rows = list.data?.results ?? [];
  return (
    <div className="space-y-4">
      <PageHeader title="تعریف کالا" subtitle="کالای جدید را اینجا تعریف کنید؛ بعد در «ثبت خرید» انتخابش کنید. قیمت فروش و قیمت مصرف‌کننده را واحد فروش می‌گذارد و تا آن موقع کالا در سایت پنهان است."
        actions={<div className="flex flex-wrap gap-2"><ExportButton items={[{ name: "inventory", label: "فهرست کالاها و موجودی", hint: "نام، برند، کد، قفسه، موجودی، قیمت‌ها و ارزش موجودی" }]} /><Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>کالای جدید</Button></div>} />
      <div className="relative sm:w-72">
        <Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="جستجوی نام یا برند" className="pr-9" />
      </div>
      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !rows.length ? (
        <Card><Empty title="کالایی تعریف نشده" icon={<Package className="size-7" />}>با «کالای جدید» شروع کنید.</Empty></Card>
      ) : (
        <div className="space-y-2">
          {rows.map((p) => (
            <Card key={p.id} className="cursor-pointer p-3 hover:border-brand/40" onClick={() => setEditing(p)}>
              <div className="flex items-center gap-3">
                {p.image ? <img src={p.image} alt="" className="size-12 shrink-0 rounded-xl bg-surface-2 object-contain" />
                  : <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-surface-2 text-muted"><Package className="size-5" /></span>}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5"><b className="truncate">{p.name}</b>
                    {!p.price ? <Badge tone="warn">منتظر قیمت‌گذاری</Badge> : !p.is_active ? <Badge>پنهان در سایت</Badge> : <Badge tone="ok">در سایت</Badge>}</div>
                  <div className="mt-0.5 text-xs text-muted">{[p.brand, p.category_name, `واحد: ${p.unit_display}`].filter(Boolean).join(" · ")}</div>
                </div>
                <div className="shrink-0 text-center"><div className="text-xl font-bold tabular">{p.stock == null ? "∞" : num(p.stock)}</div><div className="text-[10px] text-muted">موجودی</div></div>
                {canDelete && <button type="button" aria-label="حذف کالا" title="حذف کالا از انبار و فروشگاه" onClick={(e) => { e.stopPropagation(); setDeleting(p); }}
                  className="grid size-9 shrink-0 place-items-center rounded-lg text-danger hover:bg-danger/10"><Trash2 className="size-4" /></button>}
              </div>
            </Card>
          ))}
        </div>
      )}
      {deleting && <DeleteProductSheet id={deleting.id} name={deleting.name} onClose={() => setDeleting(null)} />}
      {editing && <ProductForm product={editing === "new" ? null : editing} featured onClose={() => setEditing(null)} />}
    </div>
  );
}
