import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { cx } from "./ui";

type Slide = {
  id: number;
  title: string;
  subtitle: string;
  image: string;
  link_url: string;
  link_label: string;
  order: number;
  is_active: boolean;
};

// عنوان خالی یا فقط نقطه یعنی متن روی خود تصویر بنر است؛ پس روی آن متن و سایه نمی‌گذاریم
// بنر «ناظر ۷۲۴» متن و دکمه‌اش روی خود تصویر چاپ شده؛ افکت‌ها با درصد روی جای لوگو، دکمه و چیپ‌ها می‌نشینند.
// فقط برای تصویرِ بی‌متن با لینک و نسبت تقریبی ۲٫۱ فعال می‌شود تا روی بنرهای دیگر جابه‌جا نیفتد.
const fxFits = (s: Slide, r: number) => !hasText(s) && !!s.link_url && r > 2.0 && r < 2.2;
const CHIPS: [number, number][] = [[5.3, 10.3], [16.6, 10], [27.5, 10], [38.5, 10.3]];

function BannerFx() {
  return (
    <div className="pointer-events-none absolute inset-0 z-[22]" aria-hidden>
      <div className="bfx-halo absolute" style={{ left: "3%", top: "20%", width: "32%", height: "70%" }} />
      <div className="bfx-orbit absolute rounded-full" style={{ left: "19.5%", top: "54.85%", width: "28.6%", aspectRatio: "1" }} />
      <div className="bfx-shine absolute rounded-full" style={{ left: "5.6%", top: "24.7%", width: "27.8%", height: "60.3%" }} />
      <div className="absolute" style={{ left: "63.5%", top: "65%", width: "30.6%", height: "12.2%" }}>
        <div className="bfx-ring absolute inset-0 rounded-full" />
        <div className="bfx-pulse bfx-shine absolute inset-0 rounded-full" />
      </div>
      {CHIPS.map(([l, w], i) => (
        <div key={i} className="bfx-chip absolute rounded-full" style={{ left: `${l}%`, top: "88.8%", width: `${w}%`, height: "5.7%", animationDelay: `${(3 - i) * 0.35}s` }} />
      ))}
    </div>
  );
}

const hasText = (s: Slide) => s.title.replace(/[\s.\-_]/g, "").length > 0 || !!s.subtitle.trim();

/** اسلایدشوی تبلیغاتی/اطلاع‌رسانی صفحه اصلی؛ داده از /api/public/slides/ (مدیریت از پنل مدیر کل). */
export default function HeroSlider() {
  const q = useQuery({ queryKey: ["slides"], queryFn: () => api.get<Slide[]>("/public/slides/"), staleTime: 300_000 });
  const slides = q.data ?? [];
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchStart = useRef<number | null>(null);
  const total = slides.length;
  // قاب اسلایدر هم‌نسبت با تصویر اولین اسلاید می‌شود (بین ۱.۶ تا ۳.۲) تا تصویر کامل و بدون حاشیه پر شود
  const [ratio, setRatio] = useState(2.2);
  const [fxIds, setFxIds] = useState<number[]>([]);

  const next = () => setIndex((i) => (i + 1) % total);
  const prev = () => setIndex((i) => (i - 1 + total) % total);

  useEffect(() => {
    if (total <= 1 || paused) return;
    const t = setInterval(next, 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total, paused, index]);

  useEffect(() => {
    if (index >= total) setIndex(0);
  }, [total, index]);

  // کالای تبلیغاتی اختیاری است: در نبود اسلاید یا خطا، چیزی نمایش داده نمی‌شود تا صفحه اصلی شلوغ نشود
  // همان ابعاد اسلایدر واقعی، تا با رسیدن داده صفحه نپرد (CLS)
  if (q.isLoading) return <div className="aspect-[16/10] max-h-[22rem] min-h-[13rem] w-full skeleton rounded-2xl sm:aspect-[21/9]" />;
  if (!total) return null;

  return (
    <div
      className="group relative select-none overflow-hidden rounded-2xl border border-line bg-ink"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={(e) => {
        setPaused(true);
        touchStart.current = e.targetTouches[0].clientX;
      }}
      onTouchEnd={(e) => {
        setPaused(false);
        if (touchStart.current == null) return;
        const dx = touchStart.current - e.changedTouches[0].clientX;
        if (dx > 45) next();
        else if (dx < -45) prev();
        touchStart.current = null;
      }}
      role="region"
      aria-roledescription="carousel"
      aria-label="اطلاعیه‌ها و بنرهای صفحه اصلی"
    >
      <div className="relative w-full" style={{ aspectRatio: ratio }}>
        {slides.map((slide, i) => (
          <div key={slide.id} className={cx("absolute inset-0 transition-opacity duration-700", i === index ? "z-10 opacity-100" : "pointer-events-none z-0 opacity-0")} aria-hidden={i !== index} inert={i !== index}>
            {/* هر نسبت/اندازه‌ای از تصویر کامل و بدون کشیدگی دیده می‌شود؛ فضای خالی با نسخهٔ محوشدهٔ خود تصویر پر می‌شود */}
            <img src={slide.image} alt="" aria-hidden loading={i === 0 ? "eager" : "lazy"} fetchPriority={i === 0 ? "high" : "low"} decoding="async" className="absolute inset-0 size-full scale-110 object-cover opacity-80 blur-2xl" onError={(e) => (e.currentTarget.style.display = "none")} />
            <img src={slide.image} alt="" loading={i === 0 ? "eager" : "lazy"} fetchPriority={i === 0 ? "high" : "low"} decoding={i === 0 ? "sync" : "async"} className="relative size-full object-contain" onLoad={(e) => { const nh = e.currentTarget.naturalHeight; if (!nh) return; const r = e.currentTarget.naturalWidth / nh; if (i === 0) setRatio(Math.min(3.2, Math.max(1.6, r))); if (fxFits(slide, r)) setFxIds((a) => (a.includes(slide.id) ? a : [...a, slide.id])); }} onError={(e) => (e.currentTarget.style.display = "none")} />
            {hasText(slide) && <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent sm:bg-gradient-to-l sm:from-black/85 sm:via-black/40 sm:to-transparent" />}
            {i === index && fxIds.includes(slide.id) && Math.abs(ratio - 2.1) < 0.12 && <BannerFx />}
            {slide.link_url && (/^https?:\/\//.test(slide.link_url) ? (
              <a href={slide.link_url} aria-label={slide.title} className="absolute inset-0 z-[25]" tabIndex={i === index ? 0 : -1} />
            ) : (
              <Link to={slide.link_url} aria-label={slide.title} className="absolute inset-0 z-[25]" tabIndex={i === index ? 0 : -1} />
            ))}
            {hasText(slide) && <div className="absolute inset-0 z-20 flex max-w-xl flex-col justify-end p-5 text-white sm:justify-center sm:p-10">
              <h2 className="text-balance text-xl font-extrabold leading-snug sm:text-3xl">{slide.title}</h2>
              {slide.subtitle && <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-white/85 sm:text-sm">{slide.subtitle}</p>}
              {slide.link_url && (
                <div className="mt-4">
                  <span className="inline-flex h-11 items-center gap-2 rounded-lg bg-accent px-5 text-sm font-bold text-accent-ink transition-colors group-hover:bg-[#ffc233]">
                    {slide.link_label || "مشاهده"} <ArrowLeft className="size-4" />
                  </span>
                </div>
              )}
            </div>}
          </div>
        ))}
      </div>

      {total > 1 && (
        <>
          <div className="pointer-events-none absolute inset-x-3 top-1/2 z-30 hidden -translate-y-1/2 justify-between opacity-0 transition-opacity group-hover:opacity-100 sm:flex">
            <button onClick={prev} aria-label="اسلاید قبلی" className="pointer-events-auto grid size-10 place-items-center rounded-lg border border-white/20 bg-black/40 text-white backdrop-blur transition-colors hover:bg-black/60">
              <ChevronRight className="size-5" />
            </button>
            <button onClick={next} aria-label="اسلاید بعدی" className="pointer-events-auto grid size-10 place-items-center rounded-lg border border-white/20 bg-black/40 text-white backdrop-blur transition-colors hover:bg-black/60">
              <ChevronLeft className="size-5" />
            </button>
          </div>
          <div className="absolute inset-x-0 bottom-3 z-30 flex justify-center gap-1.5">
            {slides.map((_, i) => (
              <button key={i} onClick={() => setIndex(i)} aria-label={`اسلاید ${i + 1}`} className="grid h-6 w-6 place-items-center">
                <span className={cx("block h-1.5 rounded-full transition-all", i === index ? "w-6 bg-accent" : "w-1.5 bg-white/55")} />
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
