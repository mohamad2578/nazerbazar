import { useEffect } from "react";
import { useLocation } from "react-router-dom";

const ORIGIN = "https://nazer724.ir";
const BRAND = "ناظر ۷۲۴";
const DEFAULT_TITLE = `${BRAND} | مقایسه قیمت کالاهای اساسی، نرخ مصوب و ثبت تخلف`;
const DEFAULT_DESC = "ناظر ۷۲۴: مقایسه قیمت کالاهای اساسی در فروشگاه‌های مجاز، مشاهده نرخ مصوب اتحادیه‌ها و ثبت گزارش گران‌فروشی و تخلف قیمتی.";

/** عنوان و توضیح صفحه‌های عمومی (عنوان ۳۰ تا ۶۰ نویسه تا در نتایج گوگل بریده نشود) */
const PAGES: Record<string, [string, string]> = {
  "/rates": [`نرخ مصوب اتحادیه‌ها و قیمت رسمی کالاها | ${BRAND}`, "نرخ مصوب اتحادیه‌ها برای کالاهای اساسی و اصناف، همراه با تاریخ آخرین به‌روزرسانی؛ قیمت رسمی را با قیمت فروشگاه‌ها مقایسه کنید."],
  "/discounts": [`تخفیف‌ها و پیشنهادهای ویژه فروشگاه‌ها | ${BRAND}`, "تخفیف و پیشنهاد ویژه فروشگاه‌های مجاز برای کالاهای اساسی و پرمصرف؛ ارزان‌ترین قیمت را پیدا کنید."],
  "/suppliers": [`تامین‌کنندگان کالاهای اساسی | ${BRAND}`, "فهرست تامین‌کنندگان و توزیع‌کنندگان کالاهای اساسی و ثبت‌نام تامین‌کننده در ناظر ۷۲۴."],
  "/news": [`اخبار و اطلاعیه‌های قیمت و اتحادیه‌ها | ${BRAND}`, "آخرین اخبار و اطلاعیه‌های اتحادیه‌ها و نهادهای ناظر درباره قیمت کالاهای اساسی."],
  "/map": [`نقشه فروشگاه‌های مجاز کالاهای اساسی | ${BRAND}`, "فروشگاه‌های مجاز نزدیک خود را روی نقشه پیدا کنید و قیمت کالاها را مقایسه کنید."],
  "/track": [`پیگیری گزارش تخلف و سفارش با کد رهگیری | ${BRAND}`, "با کد رهگیری، وضعیت گزارش تخلف قیمتی یا سفارش خود را پیگیری کنید."],
  "/subsidized": [`کالاهای تخصیصی و یارانه‌ای و سقف قیمت | ${BRAND}`, "کالاهای تخصیصی و یارانه‌ای که فروشگاه‌ها تحویل گرفته‌اند، با سقف قیمت مصرف‌کننده."],
  "/observatory": [`دیده‌بان قیمت کالاهای اساسی و روند تغییر | ${BRAND}`, "روند تغییر قیمت کالاهای اساسی در گذر زمان و مقایسه با نرخ مصوب."],
  "/report": [`ثبت گزارش گران‌فروشی و تخلف قیمتی | ${BRAND}`, "گران‌فروشی یا رعایت‌نشدن نرخ مصوب را گزارش دهید و با کد رهگیری پیگیری کنید."],
  "/login": [`ورود یا ثبت‌نام در ${BRAND}`, "ورود با شماره موبایل به ناظر ۷۲۴."],
};
/** بخش‌های خصوصی که نباید ایندکس شوند */
const PRIVATE = /^\/(panel|courier|account|orders|register-store)(\/|$)/;

function setMeta(sel: string, make: () => HTMLElement, attr: string, value: string) {
  let el = document.head.querySelector<HTMLElement>(sel);
  if (!el) { el = make(); document.head.appendChild(el); }
  el.setAttribute(attr, value);
}

/** عنوان، توضیح، canonical و robots هر صفحه را با مسیر فعلی هماهنگ می‌کند (سایت تک‌صفحه‌ای است و HTML ثابت یکی است) */
export function PageSeo() {
  const { pathname } = useLocation();
  useEffect(() => {
    const path = pathname.replace(/\/+$/, "") || "/";
    const known = PAGES[path];
    const priv = PRIVATE.test(path);
    document.title = priv ? BRAND : known ? known[0] : DEFAULT_TITLE;
    const desc = known ? known[1] : DEFAULT_DESC;
    setMeta('meta[name="description"]', () => Object.assign(document.createElement("meta"), { name: "description" }), "content", desc);
    setMeta('meta[name="robots"]', () => Object.assign(document.createElement("meta"), { name: "robots" }), "content", priv ? "noindex, nofollow" : "index, follow, max-image-preview:large");
    setMeta('link[rel="canonical"]', () => Object.assign(document.createElement("link"), { rel: "canonical" }), "href", ORIGIN + (path === "/" ? "/" : path));
    setMeta('meta[property="og:url"]', () => { const m = document.createElement("meta"); m.setAttribute("property", "og:url"); return m; }, "content", ORIGIN + path);
  }, [pathname]);
  return null;
}
