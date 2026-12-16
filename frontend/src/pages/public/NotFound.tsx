import { Link } from "react-router-dom";
import { useEffect } from "react";

/** صفحه‌ی ۴۰۴ واقعی: سرور هم برای این آدرس‌ها کد ۴۰۴ برمی‌گرداند؛ اینجا فقط برای کاربر توضیح می‌دهیم و ایندکسش را می‌بندیم. */
export default function NotFound() {
  useEffect(() => {
    document.title = "صفحه پیدا نشد | ناظر ۷۲۴";
    const m = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (m) m.content = "noindex, nofollow";
  }, []);
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <div className="text-6xl font-bold text-brand tabular">۴۰۴</div>
      <h1 className="mt-3 text-xl font-bold">صفحه‌ای که دنبالش بودید پیدا نشد</h1>
      <p className="mt-2 text-sm leading-7 text-muted">ممکن است نشانی را اشتباه وارد کرده باشید یا صفحه جابه‌جا شده باشد.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2 text-sm">
        <Link to="/" className="rounded-xl bg-brand px-4 py-2 text-brand-ink">صفحه اصلی</Link>
        <Link to="/rates" className="rounded-xl border border-line px-4 py-2">نرخ مصوب</Link>
        <Link to="/map" className="rounded-xl border border-line px-4 py-2">نقشه فروشگاه‌ها</Link>
      </div>
    </div>
  );
}
