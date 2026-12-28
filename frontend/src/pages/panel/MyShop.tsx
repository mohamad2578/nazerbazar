import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Eye, EyeOff, Gift, Info, Package, Pencil, Plus, Search, Store as StoreIcon, Tags, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import ImageUpload from "../../components/ImageUpload";
import { Badge, Button, Card, cx, Empty, ErrorBox, Field, Input, Loading, PageHeader, PriceInput, Segmented, Select, Sheet, Textarea, useToast } from "../../components/ui";
import { api, fieldErrors, type Page } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { unitOf } from "../../lib/units";
import { num, toEn, toman, toRial, toToman } from "../../lib/format";

export type ShopProductT = {
  id: number; store: number; store_name: string; category: number | null; category_name: string;
  name: string; description: string; image: string | null; price: number; old_price: number | null;
  discount_percent: number | null; unit: string; unit_display: string; brand: string;
  is_available: boolean; is_active: boolean; order: number; needs_request?: boolean;
  status: string; status_display: string; review_note: string;
  stock?: number | null; per_user_limit?: number | null; sold_out?: boolean; price_per_kg?: number | null; weight_kg?: string | null;
  variant_group?: string; variant_label?: string;
  base_product?: number | null; base_qty?: number; base_product_name?: string;
};
type Category = { id: number; name: string; is_global?: boolean; product_count?: number | null };

const UNITS = [["piece", "عدد"], ["kg", "کیلوگرم"], ["g", "گرم"], ["pack", "بسته"], ["l", "لیتر"], ["m", "متر"], ["service", "خدمت"]];

/** فروشگاه اینترنتی: محصولات اختصاصی خود فروشگاه، مستقل از کالاهای اساسی و حداکثر قیمت اتحادیه. */
export default function MyShop() {
  const { user } = useAuth();
  const store = user!.store;
  const featured = !!store?.is_featured;
  const nav = useNavigate();
  const goInventory = (name: string) => nav(`/panel/erp/inventory?q=${encodeURIComponent(name)}`);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<ShopProductT | "new" | null>(null);
  const [addTo, setAddTo] = useState<ShopProductT | null>(null);
  const [catsOpen, setCatsOpen] = useState(false);
  const canCats = unitOf(user!) === "manager" || (unitOf(user!) === "sales" && !!store?.is_head);
  const qc = useQueryClient();
  const toast = useToast();

  const q = useQuery({
    queryKey: ["shop-products", search, filter, featured],
    queryFn: () => api.get<Page<ShopProductT>>("/shop-products/", { search, is_active: filter || undefined, is_special: featured ? undefined : false, page_size: 100 }),
  });
  const del = useMutation({
    mutationFn: (id: number) => api.del(`/shop-products/${id}/`),
    onSuccess: () => { toast("حذف شد"); qc.invalidateQueries({ queryKey: ["shop-products"] }); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const toggle = useMutation({
    mutationFn: (p: ShopProductT) => api.patch(`/shop-products/${p.id}/`, { is_active: !p.is_active }),
    onSuccess: (_d, p) => { toast(p.is_active ? "از فروشگاه پنهان شد" : "در فروشگاه نمایش داده می‌شود"); qc.invalidateQueries({ queryKey: ["shop-products"] }); },
    onError: (e: Error) => toast(e.message, "danger"),
  });

  if (store && store.status !== "active")
    return <Card><Empty title="فروشگاه شما هنوز فعال نشده است">پس از تایید اتحادیه، می‌توانید محصولات فروشگاه خود را اضافه کنید.</Empty></Card>;

  const rows = q.data?.results ?? [];
  // وزن‌های یک کالا (گروه وزن یکسان) در یک کارت جمع می‌شوند
  const cards = groupVariants(rows);
  return (
    <div className="space-y-4">
      <PageHeader
        title="فروشگاه اینترنتی من"
        subtitle="محصولات خودتان را با قیمت دلخواه عرضه کنید — مستقل از کالاهای اساسی اتحادیه."
        actions={<>
          {store && <Link to={`/s/${store.id}`} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line px-3 text-sm"><StoreIcon className="size-4" /> نمای عمومی</Link>}
          {canCats && <Button size="sm" variant="secondary" icon={<Tags className="size-4" />} onClick={() => setCatsOpen(true)}>دسته‌بندی‌ها</Button>}
          <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>محصول جدید</Button>
        </>}
      />

      <Card className="flex items-start gap-2 border-brand/30 bg-brand-soft/60 p-3 text-xs leading-6 text-brand">
        <Info className="mt-0.5 size-4 shrink-0" />
        <span>
          {featured
            ? "فروشگاه ویژه: هر محصولی را بدون تایید اداره صمت عرضه می‌کنید. برای هر کالا قیمت مصرف‌کننده، قیمت با تخفیف، موجودی، سقف خرید هر کاربر و الویت نمایش (عدد کمتر = بالاتر) را مشخص کنید."
            : "این بخش با «کالاهای اساسی» فرق دارد: آن‌ها را اتحادیه تعریف می‌کند و قیمتشان باید برابر حداکثر قیمت یا حداکثر ۲۰٪ کمتر باشد. اینجا محصولات خودتان را آزادانه و با قیمت دلخواه ثبت می‌کنید."}
        </span>
      </Card>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Segmented value={filter} onChange={setFilter} options={[
          { value: "", label: `همه (${num(rows.length)})` },
          { value: "true", label: "نمایش‌داده‌شده" },
          { value: "false", label: "پنهان" },
        ]} />
        <div className="relative sm:mr-auto sm:w-64">
          <Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="جستجوی محصول" className="pr-9" />
        </div>
      </div>

      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !rows.length ? (
        <Card>
          <Empty title="هنوز محصولی اضافه نکرده‌اید" icon={<Package className="size-7" />}>
            با «محصول جدید» اولین کالای فروشگاه خود را ثبت کنید؛ بلافاصله در صفحه فروشگاه شما به مشتریان نمایش داده می‌شود.
          </Empty>
        </Card>
      ) : (
        <div className="grid gap-2.5 lg:grid-cols-2">
          {cards.map((g) => {
            if (g.length > 1) return <VariantCard key={g[0].variant_group} g={g} featured={featured} canAdd={featured && unitOf(user!) !== "purchasing"} onEdit={setEditing} onAdd={setAddTo} toggle={toggle} del={del} />;
            const p = g[0];
            const soldOut = !p.is_available || (featured && p.sold_out);
            const dim = !p.is_active || soldOut;
            const wnote = p.base_product ? `از موجودی «${p.base_product_name}» (${num(p.base_qty)} واحد)` : p.weight_kg && p.price_per_kg ? `بسته ${num(Number(p.weight_kg), 3)} کیلویی · هر کیلو ${toman(p.price_per_kg)}` : `هر ${p.unit_display}`;
            return (
              <Card key={p.id} className="flex min-w-0 items-stretch gap-3 p-3">
                <div className={cx("relative size-20 shrink-0 overflow-hidden rounded-xl bg-surface-2 sm:size-24", dim && "opacity-60")}>
                  {p.image
                    ? <img src={p.image} alt="" loading="lazy" className="size-full object-contain p-1.5" />
                    : <span className="grid size-full place-items-center text-muted"><Package className="size-7" /></span>}
                  {p.discount_percent ? <span className="absolute left-1 top-1 rounded-md bg-danger px-1.5 py-0.5 text-[10px] font-bold text-white">{num(p.discount_percent)}٪</span> : null}
                </div>
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex items-start gap-2">
                    <div className="line-clamp-2 min-w-0 flex-1 text-sm font-semibold leading-5" title={p.name}>{p.name}</div>
                    <div className="flex shrink-0 flex-wrap justify-end gap-1">
                      {!p.is_active && <Badge tone="neutral">پنهان</Badge>}
                      {soldOut && <Badge tone="danger">{featured && p.sold_out ? "تمام شد" : "ناموجود"}</Badge>}
                      {!featured && p.status !== "approved" && <Badge tone={p.status === "rejected" ? "danger" : "warn"}>{p.status_display}</Badge>}
                    </div>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-muted">{[p.category_name || "بدون دسته", p.brand, wnote].filter(Boolean).join(" · ")}</div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
                    <span className="font-bold tabular text-ok">{toman(p.price)}</span>
                    {p.old_price && p.old_price > p.price ? <span className="text-xs text-muted line-through tabular">{toman(p.old_price, false)}</span> : null}
                  </div>
                  <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-2">
                    {featured && (
                      <div className="flex flex-wrap gap-1 text-[11px]">
                        <span className="rounded-md bg-surface-2 px-1.5 py-0.5">موجودی: <b className="tabular">{p.stock == null ? "∞" : num(p.stock)}</b></span>
                        <span className="rounded-md bg-surface-2 px-1.5 py-0.5">سقف: <b className="tabular">{p.per_user_limit == null ? "—" : num(p.per_user_limit)}</b></span>
                        <span className="rounded-md bg-surface-2 px-1.5 py-0.5">الویت: <b className="tabular">{num(p.order)}</b></span>
                      </div>
                    )}
                    <div className="mr-auto flex gap-1">
                      <Button size="sm" variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setEditing(p)}>ویرایش</Button>
                      {featured && unitOf(user!) !== "purchasing" ? <Button size="sm" variant="soft" icon={<Plus className="size-4" />} title="افزودن وزن دیگر به همین کالا (یا تبدیل آن به کالای چندوزنی)" onClick={() => setAddTo(p)}>وزن دیگر</Button> : null}
                      <Button size="sm" variant="ghost" aria-label={p.is_active ? "پنهان کردن" : "نمایش"} title={p.is_active ? "پنهان کردن از فروشگاه" : "نمایش در فروشگاه"}
                        icon={p.is_active ? <EyeOff className="size-4" /> : <Eye className="size-4" />} onClick={() => toggle.mutate(p)} />
                      <Button size="sm" variant="ghost" className="text-danger" aria-label="حذف" icon={<Trash2 className="size-4" />} onClick={() => featured ? goInventory(p.name) : confirm(`«${p.name}» حذف شود؟`) && del.mutate(p.id)} />
                    </div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {editing && <ProductForm product={editing === "new" ? null : editing} featured={featured} canCats={canCats} onClose={() => setEditing(null)} />}
      {addTo && <ProductForm product={null} addTo={addTo} featured={featured} canCats={canCats} onClose={() => setAddTo(null)} />}
      {catsOpen && <CategoriesSheet onClose={() => setCatsOpen(false)} />}
      {featured && <BundlesSection products={rows} />}
    </div>
  );
}

const kgOfLabel = (p: ShopProductT) => Number(p.weight_kg) || parseFloat((p.variant_label ?? "").replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace("٫", ".")) || 0;
function groupVariants(rows: ShopProductT[]): ShopProductT[][] {
  const map = new Map<string, ShopProductT[]>();
  const out: ShopProductT[][] = [];
  for (const p of rows) {
    if (!p.variant_group) { out.push([p]); continue; }
    let g = map.get(p.variant_group);
    if (!g) { g = []; map.set(p.variant_group, g); out.push(g); }
    g.push(p);
  }
  out.forEach((g) => g.sort((a, b) => kgOfLabel(a) - kgOfLabel(b)));
  return out;
}
/** برچسب وزن از خود وزن (با اعشار، مثلا ۱٫۱۱۸ کیلویی) ساخته می‌شود؛ برچسب ذخیره‌شده فقط جایگزین است */
const labelOf = (p: ShopProductT) => (p.weight_kg && Number(p.weight_kg) > 0 ? `${num(Number(p.weight_kg), 3)} کیلویی` : p.variant_label || p.name);
const groupTitle = (p: ShopProductT) => (p.variant_label && p.name.endsWith(p.variant_label) ? p.name.slice(0, -p.variant_label.length).trim() : p.name);

/** کارت یک کالای چندوزنی: همهٔ وزن‌ها در یک کارت، هر وزن با موجودی، نمایش/عدم‌نمایش و ویرایش خودش */
function VariantCard({ g, featured, canAdd, onEdit, onAdd, toggle, del }: {
  g: ShopProductT[]; featured: boolean; canAdd: boolean; onEdit: (p: ShopProductT) => void; onAdd: (p: ShopProductT) => void;
  toggle: { mutate: (p: ShopProductT) => void }; del: { mutate: (id: number) => void };
}) {
  const nav = useNavigate();
  const goInventory = (name: string) => nav(`/panel/erp/inventory?q=${encodeURIComponent(name)}`);
  const first = g[0];
  const img = g.find((x) => x.image)?.image;
  const allHidden = g.every((x) => !x.is_active);
  const qc = useQueryClient();
  const toast = useToast();
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState("");
  // عنوان گروه = نام پایه؛ نام و برچسب همهٔ وزن‌ها با هم عوض می‌شود
  const rename = useMutation({
    mutationFn: async (nt: string) => {
      for (const p of g) await api.patch(`/shop-products/${p.id}/`, { name: `${nt} ${labelOf(p)}`, variant_label: labelOf(p) });
    },
    onSuccess: () => { toast("عنوان کالا تغییر کرد"); setRenaming(false); qc.invalidateQueries({ queryKey: ["shop-products"] }); },
    onError: (e: Error) => { toast(e.message, "danger"); qc.invalidateQueries({ queryKey: ["shop-products"] }); },
  });
  return (
    <Card className="flex min-w-0 items-start gap-3 p-3 lg:col-span-2">
      <div className={cx("relative size-20 shrink-0 overflow-hidden rounded-xl bg-surface-2 sm:size-24", allHidden && "opacity-60")}>
        {img ? <img src={img} alt="" loading="lazy" className="size-full object-contain p-1.5" /> : <span className="grid size-full place-items-center text-muted"><Package className="size-7" /></span>}
      </div>
      <div className="min-w-0 flex-1">
        {renaming ? (
          <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); if (title.trim()) rename.mutate(title.trim()); }}>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus maxLength={110} aria-label="عنوان کالا" />
            <Button size="sm" type="submit" loading={rename.isPending} icon={<Check className="size-4" />}>ذخیره</Button>
            <Button size="sm" variant="ghost" type="button" aria-label="انصراف" icon={<X className="size-4" />} onClick={() => setRenaming(false)} />
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <div className="text-sm font-semibold leading-6">{groupTitle(first)}</div>
            <Badge tone="brand">{num(g.length)} وزن</Badge>
            {canAdd && <Button size="sm" variant="ghost" aria-label="ویرایش عنوان" title="ویرایش عنوان کالا" icon={<Pencil className="size-4" />} onClick={() => { setTitle(groupTitle(first)); setRenaming(true); }}>ویرایش عنوان</Button>}
          </div>
        )}
        <div className="text-[11px] text-muted">{[first.category_name || "بدون دسته", first.brand].filter(Boolean).join(" · ")}</div>
        <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
          {g.map((p) => {
            const soldOut = !p.is_available || (featured && p.sold_out);
            return (
              <li key={p.id} className={cx("flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2", (!p.is_active || soldOut) && "bg-surface-2/50")}>
                <div className="w-24 shrink-0 text-sm font-bold">{labelOf(p)}</div>
                <div className="min-w-[9rem] flex-1">
                  <span className="whitespace-nowrap font-bold tabular text-ok">{toman(p.price)}</span>
                  {p.old_price && p.old_price > p.price ? <span className="mr-2 whitespace-nowrap text-xs text-muted line-through tabular">{toman(p.old_price, false)}</span> : null}
                  {p.discount_percent ? <span className="mr-2 rounded-md bg-danger-soft px-1.5 py-0.5 text-[10px] font-bold text-danger">{num(p.discount_percent)}٪</span> : null}
                  <div className="mt-1 flex flex-wrap gap-1 text-[11px]">
                    {p.is_active ? <Badge tone="ok">نمایش داده می‌شود</Badge> : <Badge tone="neutral">پنهان از مشتری</Badge>}
                    {soldOut && <Badge tone="danger">{featured && p.sold_out ? "تمام شد" : "ناموجود"}</Badge>}
                    {featured && <span className="rounded-md bg-surface-2 px-1.5 py-0.5">موجودی: <b className="tabular">{p.stock == null ? "∞" : num(p.stock)}</b></span>}
                    {featured && p.per_user_limit != null && <span className="rounded-md bg-surface-2 px-1.5 py-0.5">سقف: <b className="tabular">{num(p.per_user_limit)}</b></span>}
                  </div>
                </div>
                <div className="flex w-full justify-end gap-1 sm:mr-auto sm:w-auto">
                  <Button size="sm" variant="secondary" icon={<Pencil className="size-4" />} onClick={() => onEdit(p)}>ویرایش</Button>
                  <Button size="sm" variant={p.is_active ? "ghost" : "soft"} title={p.is_active ? "الان برای مشتری نمایش داده می‌شود؛ بزنید تا پنهان شود" : "الان برای مشتری پنهان است؛ بزنید تا نمایش داده شود"}
                    icon={p.is_active ? <EyeOff className="size-4" /> : <Eye className="size-4" />} onClick={() => toggle.mutate(p)}>{p.is_active ? "عدم نمایش" : "نمایش"}</Button>
                  <Button size="sm" variant="ghost" className="text-danger" aria-label="حذف" icon={<Trash2 className="size-4" />} onClick={() => featured ? goInventory(p.name) : confirm(`«${p.name}» حذف شود؟`) && del.mutate(p.id)} />
                </div>
              </li>
            );
          })}
        </ul>
        {canAdd && <div className="mt-2"><Button size="sm" variant="soft" icon={<Plus className="size-4" />} onClick={() => onAdd(first)}>وزن دیگر</Button></div>}
      </div>
    </Card>
  );
}

type VRow = { id: number; weight: string; consumer: string | null; sale: string | null; disc: string | null; stock: string; active: boolean };
let vSeq = 0;
const newKey = () => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function ProductForm({ product, addTo, featured, canCats = false, onClose }: { product: ShopProductT | null; addTo?: ShopProductT; featured: boolean; canCats?: boolean; onClose: () => void }) {
  const [catsOpen, setCatsOpen] = useState(false);
  const { user } = useAuth();
  // فروشگاه ویژه: خرید کالا را بدون قیمت تعریف می‌کند (و مخفی می‌ماند)، فروش قیمت می‌گذارد؛ هر واحد فقط فیلدهای خودش را می‌فرستد
  const unit = featured ? unitOf(user) : null;
  const isPur = unit === "purchasing";
  const isSales = unit === "sales";
  const qc = useQueryClient();
  const toast = useToast();
  const cats = useQuery({ queryKey: ["shop-categories"], queryFn: () => api.get<Category[]>("/shop-categories/"), staleTime: 30_000 });
  // «وزن دیگر»: کالای جدید در همان گروه با همان نام پایه، قیمت هر کیلو و تخفیف
  const seed = addTo ?? null;
  const stripW = (n: string) => n.replace(/\s*[\d۰-۹.٫,]+\s*(کیلوگرم|کیلو|گرم)\s*(ی)?\s*$/, "").trim() || n;
  const seedBase = seed ? (seed.variant_label && seed.name.endsWith(seed.variant_label) ? seed.name.slice(0, -seed.variant_label.length).trim() : seed.variant_group ? seed.name : stripW(seed.name)) : "";
  // کالای قدیمی بدون گروه: با «وزن دیگر» خودش هم وارد گروه می‌شود؛ وزن فعلی‌اش را می‌پرسیم
  const ungrouped = !!seed && !seed.variant_group;
  const guessW = seed?.weight_kg ? String(Number(seed.weight_kg)) : ((seed?.name.match(/([\d۰-۹.٫]+)\s*(?:کیلوگرم|کیلو)/) ?? [])[1] ?? "");
  const [origW, setOrigW] = useState(guessW);
  const [f, setF] = useState({
    name: product?.name ?? seedBase, description: product?.description ?? "", category: product?.category ?? seed?.category ?? "",
    price: product ? String(toToman(product.price)) : "", old_price: product?.old_price ? String(toToman(product.old_price)) : "",
    unit: product?.unit ?? seed?.unit ?? "piece", brand: product?.brand ?? seed?.brand ?? "",
    is_available: product?.is_available ?? true, is_active: product?.is_active ?? true, needs_request: product?.needs_request ?? false,
    stock: product?.stock == null ? "" : String(product.stock), per_user_limit: product?.per_user_limit == null ? "" : String(product.per_user_limit),
    order: String(product?.order ?? 0),
  });
  const [image, setImage] = useState<File | null | undefined>(undefined);
  // «بستهٔ فروش»: موجودی از کالای اصلی انبار (مثلا برنج به کیلو) کم می‌شود؛ هر عدد = چند واحد انبار
  const [baseId, setBaseId] = useState(String(product?.base_product ?? seed?.base_product ?? ""));
  const [baseQty, setBaseQty] = useState(String(product?.base_qty && product.base_product ? product.base_qty : seed?.base_qty && seed.base_product ? seed.base_qty : "10"));
  const bases = useQuery({ queryKey: ["shop-bases"], enabled: featured && !isPur, queryFn: () => api.get<Page<ShopProductT>>("/shop-products/", { page_size: 200 }) });
  const baseOpts = (bases.data?.results ?? []).filter((x) => !x.base_product && x.id !== product?.id && x.id !== seed?.id);
  // کالای وزنی: قیمت هر کیلو × وزن بسته = قیمت مصرف‌کننده؛ قیمت فروش = همان با درصد تخفیف دلخواه
  const hadWeight = !!product?.price_per_kg && !!product?.weight_kg;
  // چند وزن همزمان (فقط در ساخت کالای تازه یا افزودن وزن به گروه): هر وزن یک ردیف با موجودی و نمایش/عدم نمایش خودش
  const [multi, setMulti] = useState(!product);
  const [rows, setRows] = useState<VRow[]>([{ id: ++vSeq, weight: "", consumer: null, sale: null, disc: null, stock: "", active: true }]);
  const [prog, setProg] = useState("");
  const patchRow = (id: number, v: Partial<VRow>) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...v } : x)));
  const [weighted, setWeighted] = useState(hadWeight || !!seed);
  // «قیمت هر کیلو» = قیمت فروش هر کیلو؛ قیمت فروش = قیمت هر کیلو × وزن، و قیمت مصرف‌کننده را بالاتر وارد می‌کنند تا تخفیف مشخص شود
  const [perKg, setPerKg] = useState(hadWeight && Number(product!.weight_kg) > 0 ? String(toToman(Math.round(product!.price / Number(product!.weight_kg)))) : seed?.weight_kg && Number(seed.weight_kg) > 0 && seed.price ? String(toToman(Math.round(seed.price / Number(seed.weight_kg)))) : seed?.price_per_kg ? String(toToman(seed.price_per_kg)) : "");
  const [weight, setWeight] = useState(hadWeight ? String(Number(product!.weight_kg)) : "");
  const [disc, setDisc] = useState(seed?.old_price && seed.price < seed.old_price ? String(Math.round((1 - seed.price / seed.old_price) * 100)) : hadWeight && product!.old_price && product!.price < product!.old_price ? String(Math.round((1 - product!.price / product!.old_price) * 100)) : "0");
  const wNum = Number(toEn(weight).replace(/[,٬،\s]/g, "").replace("٫", ".")) || 0;
  const perKgRial = toRial(perKg || "0");
  // قیمت مصرف‌کننده (اختیاری) مستقیم وارد می‌شود؛ قیمت فروش یا از «قیمت هر کیلو × وزن» می‌آید یا از تخفیف یا مستقیم نوشته می‌شود
  const [consumerIn, setConsumerIn] = useState<string | null>(hadWeight && product!.old_price ? String(toToman(product!.old_price)) : null);
  const [saleInput, setSaleInput] = useState<string | null>(hadWeight && product!.price ? String(toToman(product!.price)) : null);
  const [discIn, setDiscIn] = useState<string | null>(null);
  const dPctIn = Math.min(90, Math.max(0, Number(toEn(disc)) || 0));
  const autoSale = Math.round((perKgRial * wNum) / 10) * 10;
  const hasConsumer = consumerIn != null && consumerIn.trim() !== "";
  const consumerRial = hasConsumer ? toRial(consumerIn!) : 0;
  const discSingle = Math.min(90, Math.max(0, Number(toEn(discIn ?? "")) || 0));
  const saleRial = saleInput != null ? toRial(saleInput || "0") : discIn != null && hasConsumer ? Math.round((consumerRial * (1 - discSingle / 100)) / 10) * 10 : autoSale;
  const listRial = hasConsumer ? consumerRial : saleRial;
  const dPct = listRial > saleRial ? Math.round((1 - saleRial / listRial) * 100) : 0;
  const saleTooHigh = weighted && listRial > 0 && saleRial > listRial;
  const weightOk = saleRial > 0 && wNum > 0;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const kgNum = (w: string) => Number(toEn(w).replace(/[,٬،\s]/g, "").replace("٫", ".")) || 0;
  // هر ردیف: قیمت مصرف‌کننده و قیمت فروش یا خودکار (قیمت هر کیلو × وزن، منهای تخفیف) یا دستی
  // قیمت فروش هر ردیف = قیمت هر کیلو × وزن (یا دستی)؛ قیمت مصرف‌کننده را بالاتر می‌نویسند تا درصد تخفیف مشخص شود
  const rowDisc = (r: VRow) => Math.min(90, Math.max(0, r.disc != null ? Number(toEn(r.disc)) || 0 : dPctIn));
  const rowSale = (r: VRow) => (r.sale != null ? toRial(r.sale || "0") : r.consumer != null && r.disc != null ? Math.round((toRial(r.consumer || "0") * (1 - rowDisc(r) / 100)) / 10) * 10 : Math.round((perKgRial * kgNum(r.weight)) / 10) * 10);
  const rowPrice = (r: VRow) => (r.consumer != null ? toRial(r.consumer || "0") : rowDisc(r) > 0 ? Math.round(rowSale(r) / (1 - rowDisc(r) / 100) / 10) * 10 : rowSale(r));
  // درصد تخفیف نمایشی: اگر قیمت فروش دستی است از روی دو قیمت حساب می‌شود
  const rowDiscShown = (r: VRow) => (r.disc != null ? r.disc : rowPrice(r) > 0 ? String(Math.max(0, Math.round((1 - rowSale(r) / rowPrice(r)) * 100))) : "0");
  const rowOk = (r: VRow) => kgNum(r.weight) > 0 && (!baseId || Number.isInteger(kgNum(r.weight))) && rowPrice(r) > 0 && rowSale(r) > 0 && rowSale(r) <= rowPrice(r);
  const validRows = rows.filter(rowOk);
  const badRows = rows.filter((r) => kgNum(r.weight) > 0 && !rowOk(r)).length;
  const baseQtyN = Math.floor(Number(toEn(baseQty)) || 0);
  // کالای مستقلی که موجودی و قیمت خریدش به کیلو است ولی به کیسه/بسته فروخته می‌شود: هر عدد فروخته‌شده چند واحد انبار کم کند
  const [ownQty, setOwnQty] = useState(String(product && !product.base_product && (product.base_qty ?? 1) > 1 ? product.base_qty : 1));
  const ownQtyN = Math.max(1, Math.floor(Number(toEn(ownQty)) || 1));
  const m = useMutation({
    mutationFn: async () => {
      if (multi && weighted && !product && !isPur) {
        // هر ردیف یک محصول مستقل (موجودی، فاکتور و سفارش خودش) با «گروه وزن» مشترک است
        const group = seed?.variant_group || newKey();
        let done = 0;
        if (ungrouped) {
          // کالای قدیمی را با وزن فعلی‌اش وارد گروه می‌کنیم (نام، قیمت و موجودی‌اش دست نمی‌خورد جز پسوند وزن)
          const ow = kgNum(origW);
          const olabel = `${num(ow, 3)} کیلویی`;
          const ofd = new FormData();
          ofd.set("name", `${f.name.trim()} ${olabel}`);
          ofd.set("variant_group", group);
          ofd.set("variant_label", olabel);
          setProg("گروه‌بندی کالای فعلی…");
          await api.patch(`/shop-products/${seed!.id}/`, ofd);
        }
        for (const r of validRows) {
          const label = `${num(kgNum(r.weight), 3)} کیلویی`;
          const fd = new FormData();
          fd.set("name", `${f.name.trim()} ${label}`);
          fd.set("variant_group", group);
          fd.set("variant_label", label);
          fd.set("description", f.description);
          fd.set("unit", f.unit);
          if (!isSales) fd.set("brand", f.brand);
          fd.set("price_per_kg", String(Math.round(rowSale(r) / kgNum(r.weight))));
          fd.set("weight_kg", String(kgNum(r.weight)));
          fd.set("price", String(rowSale(r)));
          fd.set("old_price", String(rowPrice(r)));
          fd.set("is_available", "true");
          fd.set("is_active", String(r.active));
          if (f.category) fd.set("category", String(f.category));
          if (featured) {
            if (baseId) { fd.set("base_product", baseId); fd.set("base_qty", String(Math.round(kgNum(r.weight)))); }
            else fd.set("stock", r.stock);
            fd.set("per_user_limit", f.per_user_limit);
            fd.set("order", f.order || "0");
          }
          if (image) fd.set("image", image);
          setProg(`ثبت ${num(++done)} از ${num(validRows.length)}…`);
          await api.post("/shop-products/", fd);
        }
        setProg("");
        return null;
      }
      const fd = new FormData();
      fd.set("name", f.name);
      fd.set("description", f.description);
      fd.set("unit", f.unit);
      if (!isSales) fd.set("brand", f.brand);
      if (isPur) {
        if (!product) fd.set("price", "0");
      } else {
        if (weighted) {
          fd.set("price_per_kg", String(wNum > 0 ? Math.round(saleRial / wNum) : perKgRial));
          fd.set("weight_kg", String(wNum));
          fd.set("price", String(saleRial));
          fd.set("old_price", String(listRial));
        } else {
          fd.set("price", String(toRial(f.price || "0")));
          fd.set("old_price", f.old_price ? String(toRial(f.old_price)) : "");
          if (hadWeight) { fd.set("price_per_kg", ""); fd.set("weight_kg", ""); }
        }
        fd.set("is_available", String(f.is_available));
        fd.set("is_active", String(f.is_active));
      }
      if (f.category) fd.set("category", String(f.category));
      if (featured) {
        if (!isSales && !isPur) fd.set("stock", f.stock);
        if (isPur && !product) fd.set("stock", "0"); // کالای تازه تا اولین خرید موجودی ندارد (نه «نامحدود»)
        fd.set("per_user_limit", f.per_user_limit);
        if (!isPur) { fd.set("order", f.order || "0"); fd.set("needs_request", String(f.needs_request)); }
      }
      if (featured && !isPur) {
        if (baseId) { fd.set("base_product", baseId); fd.set("base_qty", String(Math.max(1, baseQtyN))); fd.delete("stock"); }
        else {
          if (product?.base_product) fd.set("base_product", "");
          if (!isPur) fd.set("base_qty", String(ownQtyN));
        }
      }
      if (image !== undefined) fd.set("image", image ?? "");
      // کالای عضو گروه وزن: با عوض شدن وزن، برچسب و پسوند نام هم هم‌تراز شود (اعشار حفظ می‌شود)
      if (product?.variant_group && weighted && wNum > 0) {
        const nl = `${num(wNum, 3)} کیلویی`;
        const old = product.variant_label || "";
        fd.set("variant_label", nl);
        if (old && f.name.trim().endsWith(old)) fd.set("name", `${f.name.trim().slice(0, -old.length).trim()} ${nl}`);
      }
      return product ? api.patch(`/shop-products/${product.id}/`, fd) : api.post("/shop-products/", fd);
    },
    onSuccess: () => { toast("ذخیره شد"); qc.invalidateQueries({ queryKey: ["shop-products"] }); onClose(); },
    onError: (e: Error) => { setProg(""); toast(e.message, "danger"); qc.invalidateQueries({ queryKey: ["shop-products"] }); },
  });
  const err = fieldErrors(m.error);

  return (
    <Sheet
      open
      onClose={onClose}
      title={product ? "ویرایش محصول" : seed ? "افزودن وزن دیگر" : "محصول جدید فروشگاه"}
      footer={<Button className="w-full" loading={m.isPending} disabled={!f.name || (multi && weighted && !product && !isPur ? !validRows.length || badRows > 0 || (ungrouped && !(kgNum(origW) > 0)) : ((!isPur && !weighted && !f.price) || saleTooHigh || (weighted && !isPur && !(saleRial > 0))))} onClick={() => m.mutate()}>{prog || (multi && weighted && !product && !isPur && validRows.length > 1 ? `ذخیره ${num(validRows.length)} وزن` : "ذخیره")}</Button>}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="تصویر محصول" error={err.image} className="sm:col-span-2" hint="عکس واضح، روی زمینهٔ سفید و از روبه‌رو بگیرید؛ خودکار مربع و سبک می‌شود. کالای بدون عکس کمتر دیده و خریده می‌شود.">
          <div className="max-w-56">
            <ImageUpload value={product?.image} onChange={setImage} aspect="4/3" />
          </div>
        </Field>
        <Field label="نام محصول" error={multi && !product ? undefined : err.name} hint={multi && !product && weighted ? "بدون وزن بنویسید؛ وزن هر ردیف خودکار به نام اضافه می‌شود (مثلا «مرغ منجمد ۲ کیلویی»)." : undefined} className="sm:col-span-2"><Input value={f.name} onChange={set("name")} disabled={!!seed && !ungrouped} /></Field>
        {isPur ? (
          <p className="rounded-xl bg-surface-2 p-3 text-xs leading-6 text-muted sm:col-span-2">
            کالا بدون قیمت فروش ثبت می‌شود و تا وقتی واحد فروش «قیمت مصرف‌کننده» و «قیمت فروش» را تعیین نکرده برای مشتری نمایش داده نمی‌شود.
            قیمت خرید را هنگام ثبت فاکتور خرید وارد کنید.
          </p>
        ) : (<>
          {featured && (baseOpts.length > 0 || baseId) && (
            <div className="rounded-xl border border-line p-3 sm:col-span-2">
              <Field label="موجودی این کالا از کدام کالای انبار کم شود؟ (اختیاری)" hint="برای کیسه یا بسته‌ای که از کالای کیلویی انبار فروخته می‌شود (مثلا کیسه ۱۰ کیلویی از «برنج» به کیلو). خالی = موجودی خودش را دارد.">
                <Select value={baseId} onChange={(e) => setBaseId(e.target.value)}>
                  <option value="">— موجودی خودش —</option>
                  {baseOpts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </Select>
              </Field>
              {baseId && (multi && weighted && !product
                ? <p className="mt-2 text-xs leading-6 text-brand">وزن هر ردیف (باید عدد صحیح باشد) همان تعداد واحد انبار است: ردیف ۱۰ کیلویی با هر فروش ۱۰ واحد از انبار کم می‌کند. موجودی و قیمت خرید خودکار از کالای اصلی می‌آید.</p>
                : <Field label="واحد انبار در هر عدد" hint="مثلا ۱۰ یعنی هر کیسه ۱۰ کیلو از انبار کم می‌کند" error={err.base_qty} className="mt-2 max-w-48"><Input type="number" min={1} value={baseQty} onChange={(e) => setBaseQty(e.target.value)} dir="ltr" className="text-left" /></Field>)}
            </div>
          )}
          {featured && !isPur && !baseId && !(multi && weighted && !product) && (
            <div className="rounded-xl border border-line p-3 sm:col-span-2">
              <Field label="هر عدد فروخته‌شده چند واحد از موجودی انبار کم کند؟" hint="اگر موجودی و قیمت خرید این کالا به کیلو است ولی کیسهٔ ۱۰ کیلویی می‌فروشید، ۱۰ بنویسید تا با هر خرید ۱۰ کیلو کم شود. اگر موجودی به تعداد است، ۱ بگذارید." error={err.base_qty} className="max-w-64">
                <Input type="number" min={1} value={ownQty} onChange={(e) => setOwnQty(e.target.value)} dir="ltr" className="text-left" />
              </Field>
              {ownQtyN === 1 && Number(wNum) >= 2 && Number.isInteger(Number(wNum)) && (
                <p className="mt-2 text-xs leading-6 text-warn">وزن این کالا {num(Number(wNum))} کیلو است ولی هر فروش فقط ۱ واحد از انبار کم می‌کند. اگر موجودی به کیلو است، <button type="button" className="font-semibold underline" onClick={() => setOwnQty(String(Number(wNum)))}>ضریب را {num(Number(wNum))} کن</button>.</p>
              )}
              {ownQtyN > 1 && <p className="mt-2 text-xs leading-6 text-brand">با هر فروش {num(ownQtyN)} واحد از موجودی کم می‌شود؛ مشتری حداکثر {num(Math.floor((Number(f.stock) || 0) / ownQtyN))} عدد می‌تواند بخرد.</p>}
            </div>
          )}
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="size-4" checked={weighted} onChange={(e) => { setWeighted(e.target.checked); if (e.target.checked && f.unit === "piece") setF({ ...f, unit: "kg" }); }} /> کالای وزنی است (برنج، شکر، حبوبات…): قیمت از روی قیمت هر کیلو حساب شود</label>
          {weighted && !product && !seed && (
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="size-4" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> این کالا چند وزن مختلف دارد (مثلا ۱، ۲ و ۳ کیلویی): همه را یک‌جا ثبت کن</label>
          )}
          {weighted && multi && !product && (
            <div className="space-y-3 rounded-xl border border-brand/40 bg-brand-soft/30 p-3 sm:col-span-2">
              {ungrouped && (
                <div className="rounded-lg bg-surface p-3 text-sm">
                  <div className="mb-2 leading-6">«{seed!.name}» هنوز عضو گروه وزن‌ها نیست. با ذخیره، همین کالا (با قیمت و موجودی فعلی‌اش) با وزن زیر وارد گروه می‌شود و وزن‌های جدید کنارش می‌آیند.</div>
                  <Field label="وزن کالای فعلی (کیلو)"><Input inputMode="decimal" value={origW} onChange={(e) => setOrigW(e.target.value)} dir="ltr" className="max-w-32 text-left" /></Field>
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="قیمت فروش هر کیلو" hint="قیمت فروش هر ردیف = این قیمت × وزنش (اختیاری). قیمت مصرف‌کننده را در هر ردیف بالاتر بنویسید تا تخفیف مشخص شود" error={err.price_per_kg}><PriceInput value={perKg} onChange={setPerKg} /></Field>
                <Field label="تخفیف پیش‌فرض (٪)" hint="برای ردیف‌هایی که تخفیف جدا ندارند؛ هر ردیف تخفیف خودش را هم دارد"><Input inputMode="numeric" value={disc} onChange={(e) => setDisc(e.target.value)} dir="ltr" className="text-left" /></Field>
              </div>
              <div className="space-y-2.5">
                {rows.map((r, i) => {
                  const w = kgNum(r.weight);
                  const cons = rowPrice(r), sale = rowSale(r);
                  const bad = w > 0 && sale > cons;
                  return (
                    <div key={r.id} className={cx("rounded-xl border border-line bg-surface p-3", !r.active && "bg-surface-2/60")}>
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-muted">وزن {num(i + 1)}{!r.active && " · مخفی از فروشگاه"}</span>
                        <div className="flex items-center gap-1">
                          <button type="button" onClick={() => patchRow(r.id, { active: !r.active })} title={r.active ? "عدم نمایش در فروشگاه" : "نمایش در فروشگاه"} aria-label={r.active ? "عدم نمایش" : "نمایش"}
                            className={cx("inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs transition-colors", r.active ? "text-ok hover:bg-ok-soft" : "bg-surface-2 text-muted hover:bg-line")}>
                            {r.active ? <Eye className="size-4" /> : <EyeOff className="size-4" />}{r.active ? "نمایش" : "عدم نمایش"}
                          </button>
                          {rows.length > 1 && <button type="button" onClick={() => setRows((x) => x.filter((y) => y.id !== r.id))} aria-label="حذف ردیف" className="grid size-8 place-items-center rounded-lg text-danger hover:bg-danger-soft"><Trash2 className="size-4" /></button>}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                        <Field label="وزن (کیلو)"><Input inputMode="decimal" placeholder="مثلا ۲" aria-label="وزن به کیلوگرم" value={r.weight} onChange={(e) => patchRow(r.id, { weight: e.target.value })} dir="ltr" className="min-w-0 text-left" /></Field>
                        {baseId
                          ? <Field label="از انبار کم می‌کند"><div className="flex h-11 items-center rounded-xl bg-surface-2 px-3 text-sm tabular">{w > 0 ? `${num(w)} واحد` : "—"}{w > 0 && !Number.isInteger(w) && <span className="mr-2 text-xs text-danger">عدد صحیح</span>}</div></Field>
                          : <Field label="موجودی"><Input type="number" min={0} placeholder="تعداد" aria-label="موجودی" value={r.stock} onChange={(e) => patchRow(r.id, { stock: e.target.value })} dir="ltr" className="min-w-0 text-left" /></Field>}
                        <Field label="قیمت مصرف‌کننده" className="col-span-2 sm:col-span-1"><PriceInput aria-label="قیمت مصرف‌کننده" onFocus={(e) => e.target.select()} value={r.consumer ?? (w > 0 && cons > 0 ? String(toToman(cons)) : "")} onChange={(v) => patchRow(r.id, { consumer: v })} /></Field>
                        <Field label="تخفیف (٪)"><Input inputMode="numeric" aria-label="تخفیف درصدی" value={rowDiscShown(r)} onChange={(e) => patchRow(r.id, { disc: e.target.value, sale: null })} onFocus={(e) => e.target.select()} dir="ltr" className="min-w-0 text-left" /></Field>
                        <Field label="قیمت فروش" className="col-span-2"><PriceInput aria-label="قیمت فروش" onFocus={(e) => e.target.select()} className={bad ? "border-danger" : "font-bold text-ok"} value={r.sale ?? (w > 0 && sale > 0 ? String(toToman(sale)) : "")} onChange={(v) => patchRow(r.id, { sale: v, disc: null })} /></Field>
                      </div>
                      {bad && <p className="mt-2 text-xs text-danger">قیمت فروش نباید از قیمت مصرف‌کننده بیشتر باشد.</p>}
                    </div>
                  );
                })}
              </div>
              <Button type="button" size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => setRows((x) => [...x, { id: ++vSeq, weight: "", consumer: null, sale: null, disc: null, stock: "", active: true }])}>افزودن ردیف</Button>
              <p className="text-xs leading-6 text-muted">هر وزن یک محصول جداگانه با موجودی و فاکتور خودش است؛ در فروشگاه یک کارت با انتخاب وزن دیده می‌شود. ردیفی که «عدم نمایش» باشد برای مشتری دیده نمی‌شود و بعداً با دکمه‌ی چشم در لیست محصولات دوباره نمایش داده می‌شود.</p>
              {err.name && <p className="text-xs text-danger">{err.name}</p>}
            </div>
          )}
          {weighted && !(multi && !product) && (
            <div className="space-y-3 rounded-xl border border-brand/40 bg-brand-soft/30 p-3 sm:col-span-2">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="قیمت فروش هر کیلو" error={err.price_per_kg} hint="قیمت فروش = قیمت هر کیلو × وزن بسته"><PriceInput value={perKg} onChange={(v) => { setPerKg(v); setSaleInput(null); setDiscIn(null); }} /></Field>
                <Field label="وزن بسته (کیلوگرم)" error={err.weight_kg} hint="مثلا ۱۰ یا ۲٫۵ یا ۱٫۱۱۸"><Input inputMode="decimal" value={weight} onChange={(e) => { setWeight(e.target.value); setSaleInput(null); setDiscIn(null); }} dir="ltr" className="text-left" /></Field>
                <Field label="قیمت مصرف‌کننده" error={err.old_price} hint="بیشتر از قیمت فروش بنویسید تا تخفیف مشخص شود؛ بدون تخفیف خالی بگذارید"><PriceInput onFocus={(e) => e.target.select()} value={consumerIn ?? ""} onChange={(v) => setConsumerIn(v)} /></Field>
                <Field label="تخفیف (٪)" hint="از دو قیمت حساب می‌شود؛ با نوشتن آن، قیمت فروش از قیمت مصرف‌کننده کم می‌شود"><Input inputMode="numeric" value={discIn ?? String(dPct)} onChange={(e) => { setSaleInput(null); setDiscIn(e.target.value); }} dir="ltr" className="text-left" /></Field>
              </div>
              <Field label="قیمت فروش" hint="خودکار از «قیمت هر کیلو × وزن» حساب می‌شود؛ هر عددی بنویسید همان قیمت فروش می‌شود" error={err.price || (saleTooHigh ? "قیمت فروش نباید از قیمت مصرف‌کننده بیشتر باشد." : undefined)}>
                <PriceInput onFocus={(e) => e.target.select()} className="font-bold text-ok" value={saleInput ?? (weightOk ? String(toToman(saleRial)) : "")} onChange={(v) => { setDiscIn(null); setSaleInput(v); }} />
              </Field>
              <dl className="grid grid-cols-2 gap-2 text-center">
                <div className="rounded-xl bg-surface p-2.5"><dt className="text-[11px] text-muted">قیمت مصرف‌کننده{hasConsumer && wNum > 0 ? ` · کیلویی ${toman(Math.round(listRial / wNum), false)}` : ""}</dt><dd className="font-bold tabular">{weightOk && hasConsumer ? toman(listRial) : "—"}</dd></div>
                <div className="rounded-xl bg-surface p-2.5"><dt className="text-[11px] text-muted">قیمت فروش{dPct > 0 ? ` (${num(dPct)}٪ تخفیف)` : ""}{wNum > 0 && saleRial > 0 ? ` · کیلویی ${toman(Math.round(saleRial / wNum), false)}` : ""}</dt><dd className="font-bold tabular text-brand">{weightOk ? toman(saleRial) : "—"}</dd></div>
              </dl>
            </div>
          )}
          {!weighted && <>
          <Field label={featured ? "قیمت فروش" : "قیمت"} error={err.price}><PriceInput value={f.price} onChange={(v) => setF({ ...f, price: v })} /></Field>
          <Field label={featured ? "قیمت مصرف‌کننده" : "قیمت پیش از تخفیف"} hint={featured ? "قیمت مرجع؛ مشتری تفاوتش با قیمت فروش را به‌عنوان تخفیف می‌بیند" : "اختیاری؛ خط‌خورده نمایش داده می‌شود"} error={err.old_price}>
            <PriceInput value={f.old_price} onChange={(v) => setF({ ...f, old_price: v })} />
          </Field>
          </>}
        </>)}
        <Field label="واحد"><Select value={f.unit} onChange={set("unit")}>{UNITS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        <Field label="دسته" hint={canCats ? undefined : "دسته‌ی دلخواه را مدیر فروشگاه یا سرپرست فروش تعریف می‌کند."}>
          <Select value={String(f.category)} onChange={set("category")}>
            <option value="">—</option>
            {cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          {canCats && <button type="button" onClick={() => setCatsOpen(true)} className="mt-1 text-xs text-brand">+ تعریف یا ویرایش دسته‌ها</button>}
        </Field>
        {!isSales && <Field label="برند / تولیدکننده" className="sm:col-span-2"><Input value={f.brand} onChange={set("brand")} /></Field>}
        {featured && (<>
          {isPur ? (
            <p className="rounded-xl bg-surface-2 p-3 text-xs leading-6 text-muted sm:col-span-2">
              {product ? <>موجودی فعلی: <b className="text-text">{product.stock == null ? "نامحدود" : num(product.stock)}</b>. </> : null}
              موجودی با «ثبت خرید» زیاد می‌شود و انبار آن را تنظیم می‌کند؛ اینجا وارد نمی‌شود.
            </p>
          ) : !isSales && !(multi && !product) && !baseId && (
            <Field label="موجودی انبار" hint="خالی = نامحدود. به مشتری نمایش داده نمی‌شود؛ با تمام شدن، خرید بسته می‌شود." error={err.stock}>
              <Input type="number" min={0} value={f.stock} onChange={set("stock")} dir="ltr" className="text-left" />
            </Field>
          )}
          <Field label="سقف خرید هر کاربر" hint="خالی = بدون سقف" error={err.per_user_limit}>
            <Input type="number" min={1} value={f.per_user_limit} onChange={set("per_user_limit")} dir="ltr" className="text-left" />
          </Field>
          {!isPur && (
            <Field label="الویت نمایش" hint="عدد کمتر = بالاتر در صفحه فروشگاه" error={err.order} className="sm:col-span-2">
              <Input type="number" min={0} value={f.order} onChange={set("order")} dir="ltr" className="text-left" />
            </Field>
          )}
        </>)}
        <Field label="توضیحات" className="sm:col-span-2"><Textarea value={f.description} onChange={set("description")} className="min-h-20" /></Field>
        {!isPur && !(multi && !product) && (<>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={f.is_available} onChange={(e) => setF({ ...f, is_available: e.target.checked })} /> موجود است
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> در فروشگاه نمایش داده شود
          </label>
          {featured && (
            <label className="flex items-start gap-2 rounded-xl bg-accent-soft p-3 text-sm sm:col-span-2">
              <input type="checkbox" className="mt-1 size-4" checked={f.needs_request} onChange={(e) => setF({ ...f, needs_request: e.target.checked })} />
              <span><b>نیازمند ثبت درخواست (مثل لاستیک)</b><br /><span className="text-xs leading-6 text-muted">مشتری به‌جای «افزودن به سبد» فرم اطلاعات و مدارک را پر می‌کند؛ بعد از تایید واحد فروش می‌تواند بخرد.</span></span>
            </label>
          )}
        </>)}
      </div>
      {m.error && !Object.keys(err).length && <p className="mt-3 text-sm text-danger">{(m.error as Error).message}</p>}
      {catsOpen && <CategoriesSheet onClose={() => setCatsOpen(false)} />}
    </Sheet>
  );
}

type BundleT = {
  id: number; title: string; description: string; image: string | null; price: number; order: number; is_active: boolean;
  items: { product: number; quantity: number; name: string; price: number }[]; items_total: number; list_total: number; sold_out: boolean; hidden_reason?: string;
};

/** بسته‌های پیشنهادی فروشگاه ویژه: چند کالا با قیمت یکجا (مثلا برنج + گوشت + مرغ). */
function BundlesSection({ products }: { products: ShopProductT[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<BundleT | "new" | null>(null);
  const q = useQuery({ queryKey: ["shop-bundles"], queryFn: () => api.get<BundleT[]>("/shop-bundles/") });
  const del = useMutation({
    mutationFn: (id: number) => api.del(`/shop-bundles/${id}/`),
    onSuccess: () => { toast("حذف شد"); qc.invalidateQueries({ queryKey: ["shop-bundles"] }); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const rows = q.data ?? [];
  return (
    <section className="space-y-3 pt-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold"><Gift className="size-5 text-accent" /> بسته‌های پیشنهادی</h2>
        <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing("new")} disabled={!products.length}>بسته جدید</Button>
      </div>
      {!rows.length ? (
        <Card><Empty title="هنوز بسته‌ای تعریف نشده" icon={<Gift className="size-7" />}>چند کالا را در یک بسته با قیمت ویژه عرضه کنید.</Empty></Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {rows.map((b) => (
            <Card key={b.id} className={cx("p-4", !b.is_active && "opacity-60")}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-medium">{b.title}</div>
                  <div className="mt-0.5 text-xs text-muted">{b.items.map((i) => `${i.name} ×${num(i.quantity)}`).join("، ")}</div>
                </div>
                <div className="flex shrink-0 gap-1">
                  {!b.is_active && <Badge>پنهان</Badge>}
                  {b.sold_out && <Badge tone="danger">ناموجود</Badge>}
                </div>
              </div>
              {b.hidden_reason && (
                <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-warn-soft p-2 text-xs leading-5 text-warn">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> <span>در سایت نمایش داده نمی‌شود. {b.hidden_reason}</span>
                </div>
              )}
              <div className="mt-2 flex items-baseline gap-2">
                <b className="tabular">{toman(b.price)}</b>
                <s className="text-xs text-muted tabular">{toman(b.list_total, false)}</s>
              </div>
              <div className="mt-3 flex gap-2">
                <Button size="sm" variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setEditing(b)}>ویرایش</Button>
                <Button size="sm" variant="ghost" className="text-danger" icon={<Trash2 className="size-4" />} onClick={() => confirm(`بسته «${b.title}» حذف شود؟`) && del.mutate(b.id)} />
              </div>
            </Card>
          ))}
        </div>
      )}
      {editing && <BundleForm bundle={editing === "new" ? null : editing} products={products} onClose={() => setEditing(null)} />}
    </section>
  );
}

function BundleForm({ bundle, products, onClose }: { bundle: BundleT | null; products: ShopProductT[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({
    title: bundle?.title ?? "", description: bundle?.description ?? "", price: bundle ? String(toToman(bundle.price)) : "",
    order: String(bundle?.order ?? 0), is_active: bundle?.is_active ?? true,
  });
  const [qty, setQty] = useState<Record<number, number>>(() => Object.fromEntries((bundle?.items ?? []).map((i) => [i.product, i.quantity])));
  const [image, setImage] = useState<File | null | undefined>(undefined);
  const chosen = products.filter((p) => qty[p.id]);
  const sum = chosen.reduce((s, p) => s + p.price * qty[p.id], 0);
  const m = useMutation({
    mutationFn: () => {
      const items = chosen.map((p) => ({ product: p.id, quantity: qty[p.id] }));
      if (image !== undefined) {
        // با تصویر: multipart؛ اقلام به‌صورت JSON درون فیلد items
        const fd = new FormData();
        for (const [k, v] of Object.entries({ title: f.title, description: f.description, price: toRial(f.price || "0"), order: f.order || "0", is_active: f.is_active })) fd.set(k, String(v));
        fd.set("image", image ?? "");
        fd.set("items", JSON.stringify(items));
        return bundle ? api.patch(`/shop-bundles/${bundle.id}/`, fd) : api.post("/shop-bundles/", fd);
      }
      const body = { title: f.title, description: f.description, price: toRial(f.price || "0"), order: Number(f.order || 0), is_active: f.is_active, items };
      return bundle ? api.patch(`/shop-bundles/${bundle.id}/`, body) : api.post("/shop-bundles/", body);
    },
    onSuccess: () => { toast("بسته ذخیره شد"); qc.invalidateQueries({ queryKey: ["shop-bundles"] }); onClose(); },
    onError: (e: Error) => toast(e.message, "danger"),
  });
  const err = fieldErrors(m.error);
  return (
    <Sheet open onClose={onClose} title={bundle ? "ویرایش بسته" : "بسته پیشنهادی جدید"}
      footer={<Button className="w-full" loading={m.isPending} disabled={!f.title || !f.price || !chosen.length} onClick={() => m.mutate()}>ذخیره بسته</Button>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="عنوان بسته" error={err.title} className="sm:col-span-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="مثلا بسته خانواده" /></Field>
        <Field label="توضیح کوتاه" className="sm:col-span-2"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="کالاهای بسته" error={err.items} className="sm:col-span-2" hint={sum ? `جمع قیمت کالاها: ${toman(sum)}` : "تعداد هر کالای دلخواه را بالای صفر بگذارید"}>
          <div className="max-h-64 divide-y divide-line overflow-y-auto rounded-xl border border-line">
            {products.map((p) => {
              const hidden = !p.is_active || p.status !== "approved";
              return (
              <div key={p.id} className={cx("flex items-center justify-between gap-2 px-3 py-2 text-sm", hidden && "bg-surface-2/60")}>
                <span className="min-w-0 truncate">{p.name} <span className="text-xs text-muted">{toman(p.price)}</span>{hidden && <Badge tone="warn" className="mr-1">پنهان</Badge>}</span>
                <input type="number" min={0} max={99} value={qty[p.id] ?? 0} disabled={hidden && !qty[p.id]} onChange={(e) => setQty({ ...qty, [p.id]: Math.max(0, Number(e.target.value)) })}
                  className="h-9 w-16 rounded-lg border border-line bg-surface text-center tabular disabled:opacity-40" dir="ltr" />
              </div>
              );
            })}
          </div>
        </Field>
        <Field label="قیمت بسته" error={err.price}><PriceInput value={f.price} onChange={(v) => setF({ ...f, price: v })} /></Field>
        <Field label="الویت نمایش" hint="عدد کمتر = بالاتر"><Input type="number" min={0} value={f.order} onChange={(e) => setF({ ...f, order: e.target.value })} dir="ltr" className="text-left" /></Field>
        <Field label="تصویر بسته (اختیاری)" className="sm:col-span-2"><div className="max-w-56"><ImageUpload value={bundle?.image} onChange={setImage} aspect="4/3" /></div></Field>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="size-4" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> در فروشگاه نمایش داده شود
        </label>
      </div>
      {m.error && !Object.keys(err).length && <p className="mt-3 text-sm text-danger">{(m.error as Error).message}</p>}
    </Sheet>
  );
}

/** مدیریت دسته‌های فروشگاه: ساخت، تغییر نام و حذف دسته‌های اختصاصی؛ دسته‌های مشترک فقط خواندنی‌اند. */
function CategoriesSheet({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["shop-categories"], queryFn: () => api.get<Category[]>("/shop-categories/") });
  const [name, setName] = useState("");
  const [editId, setEditId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const done = () => { qc.invalidateQueries({ queryKey: ["shop-categories"] }); qc.invalidateQueries({ queryKey: ["shop-products"] }); };
  const add = useMutation({ mutationFn: () => api.post("/shop-categories/", { name }), onSuccess: () => { setName(""); done(); toast("دسته ساخته شد"); }, onError: (e: Error) => toast(e.message, "danger") });
  const rename = useMutation({ mutationFn: () => api.patch(`/shop-categories/${editId}/`, { name: editName }), onSuccess: () => { setEditId(null); done(); }, onError: (e: Error) => toast(e.message, "danger") });
  const del = useMutation({ mutationFn: (id: number) => api.del(`/shop-categories/${id}/`), onSuccess: () => { done(); toast("حذف شد"); }, onError: (e: Error) => toast(e.message, "danger") });
  const rows = q.data ?? [];
  const mine = rows.filter((c) => !c.is_global);
  const shared = rows.filter((c) => c.is_global);
  return (
    <Sheet open onClose={onClose} title="دسته‌بندی کالاها">
      <div className="space-y-4">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) add.mutate(); }}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="نام دسته‌ی جدید؛ مثلا حبوبات" maxLength={100} />
          <Button type="submit" loading={add.isPending} disabled={!name.trim()} icon={<Plus className="size-4" />}>افزودن</Button>
        </form>
        {q.isLoading ? <Loading /> : (
          <>
            <section>
              <h3 className="mb-1.5 text-xs font-semibold text-muted">دسته‌های فروشگاه شما</h3>
              {!mine.length ? <p className="rounded-xl bg-surface-2 p-3 text-xs text-muted">هنوز دسته‌ای نساخته‌اید. بالا بنویسید و «افزودن» را بزنید.</p> : (
                <ul className="divide-y divide-line rounded-xl border border-line">
                  {mine.map((c) => (
                    <li key={c.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                      {editId === c.id ? (
                        <>
                          <Input value={editName} onChange={(e) => setEditName(e.target.value)} autoFocus maxLength={100} />
                          <Button size="sm" icon={<Check className="size-4" />} loading={rename.isPending} onClick={() => rename.mutate()} aria-label="ذخیره" />
                          <Button size="sm" variant="ghost" icon={<X className="size-4" />} onClick={() => setEditId(null)} aria-label="انصراف" />
                        </>
                      ) : (
                        <>
                          <span className="min-w-0 flex-1 truncate">{c.name} <span className="text-xs text-muted">({num(c.product_count ?? 0)} کالا)</span></span>
                          <Button size="sm" variant="ghost" icon={<Pencil className="size-4" />} onClick={() => { setEditId(c.id); setEditName(c.name); }} aria-label="تغییر نام" />
                          <Button size="sm" variant="ghost" className="text-danger" icon={<Trash2 className="size-4" />} aria-label="حذف"
                            onClick={() => confirm(c.product_count ? `دسته «${c.name}» حذف شود؟ ${num(c.product_count)} کالای آن «بدون دسته» می‌شود (خود کالاها حذف نمی‌شوند).` : `دسته «${c.name}» حذف شود؟`) && del.mutate(c.id)} />
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {!!shared.length && (
              <section>
                <h3 className="mb-1.5 text-xs font-semibold text-muted">دسته‌های مشترک سامانه (قابل استفاده، غیرقابل ویرایش)</h3>
                <div className="flex flex-wrap gap-1.5">{shared.map((c) => <span key={c.id} className="rounded-lg bg-surface-2 px-2.5 py-1 text-xs">{c.name}</span>)}</div>
              </section>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
