import type { Me } from "./auth";

export type Unit = "manager" | "purchasing" | "warehouse" | "sales" | "accounting";
export const UNIT_LABEL: Record<Unit, string> = {
  manager: "مدیر فروشگاه", purchasing: "واحد خرید و تامین", warehouse: "واحد انبار", sales: "واحد فروش", accounting: "واحد حسابداری و مالی",
};

/** واحد کاربر در فروشگاهش: «manager» برای مالک، وگرنه واحد عضو؛ null اگر فروشگاهی ندارد. */
export const unitOf = (u: Me | null): Unit | null => (u?.store?.unit as Unit | undefined) ?? (u?.role === "store" ? "manager" : null);
export const isStaff = (u: Me | null) => { const x = unitOf(u); return !!x && x !== "manager"; };
/** مدیر همه‌چیز را دارد؛ هر واحد فقط کارهای خودش را. */
export const inUnits = (u: Me | null, units: Unit[]) => { const x = unitOf(u); return x === "manager" || (!!x && units.includes(x)); };
export const canSeeCost = (u: Me | null) => inUnits(u, ["purchasing", "accounting"]);
