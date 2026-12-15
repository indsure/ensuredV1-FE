import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { ArrowRight, Pause, Play } from "lucide-react";
import { useInView } from "motion/react";
import { useLanguage } from "@/i18n/LanguageContext";
import { GUIDE_INSURERS } from "@/data/guide-insurers";

/**
 * The insurers we have written plan guides for, drifting slowly past under
 * the policy checker's hero.
 *
 * Names only, never logos: a logo row reads as "partners" or "trusted by",
 * and we are neither, which is why the label also says we sell none of them.
 * The names are plain text so nothing that moves can take focus or a tap;
 * the one link sits still underneath.
 *
 * Motion lives in index.css (.marquee). It starts only after mount and only
 * while on screen (data-run), stops on hover or with the pause button, and
 * under reduced motion the list sits still and wraps (CSS only, so the
 * server HTML and the first client render match).
 */
export function GuideInsurerStrip() {
  const { t } = useLanguage();
  const ref = useRef<HTMLDivElement>(null);
  const onScreen = useInView(ref);
  const [mounted, setMounted] = useState(false);
  const [paused, setPaused] = useState(false);
  useEffect(() => setMounted(true), []);

  const names = (copy: boolean) => (
    <ul className={`marquee-set flex shrink-0 gap-2 pr-2${copy ? " marquee-copy" : ""}`} aria-hidden={copy || undefined}>
      {GUIDE_INSURERS.map((name) => (
        <li
          key={name}
          className="whitespace-nowrap rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-[15px] font-semibold text-[var(--color-navy-900)]"
        >
          {name}
        </li>
      ))}
    </ul>
  );

  return (
    <div data-guide-strip className="w-full min-w-0">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[15px] leading-snug text-[var(--color-text-secondary)]">{t("pcl.guides_from")}</p>
        <button
          type="button"
          onClick={() => setPaused((p) => !p)}
          aria-label={paused ? t("pcl.strip_play") : t("pcl.strip_pause")}
          title={paused ? t("pcl.strip_play") : t("pcl.strip_pause")}
          className="marquee-toggle inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-black/10 bg-white text-[var(--color-navy-900)] hover:border-[var(--color-teal-600)]"
        >
          {paused ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>
      <div
        ref={ref}
        className="marquee mt-2"
        data-run={mounted && onScreen ? "" : undefined}
        data-paused={paused ? "" : undefined}
      >
        <div className="marquee-track">
          {names(false)}
          {names(true)}
        </div>
      </div>
      <Link
        href="/insurance"
        className="mt-1 inline-flex min-h-[44px] items-center gap-1.5 text-[15px] font-semibold text-[var(--color-teal-700)] underline underline-offset-4"
      >
        {t("pcl.guides_link")}
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </div>
  );
}
