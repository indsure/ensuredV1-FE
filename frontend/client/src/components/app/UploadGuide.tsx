import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Upload, X } from "lucide-react";
import { useLanguage } from "@/i18n/LanguageContext";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

/**
 * The first-sign-in guide on a consumer's empty portfolio: a welcome, then the
 * policy type, then the upload box. It looks like the advisor playground's tour
 * (components/agent/PlaygroundTour.tsx) but rings the real controls, so the last
 * step ends with the person's own policy uploaded, not with "done".
 *
 * Closed for this tab once skipped or finished. sessionStorage, so signing out
 * clears it (lib/clearSessionKeys) and the next account on the same computer
 * gets its own guide. Someone who comes back still without a policy sees it again.
 * Plan: docs/plans/2026-12-30-first-upload-guide.md
 */
const DONE_KEY = "indsure_upload_guide_done";

export function uploadGuideDone(): boolean {
  try { return window.sessionStorage.getItem(DONE_KEY) === "1"; } catch { return false; }
}
export function markUploadGuideDone(): void {
  try { window.sessionStorage.setItem(DONE_KEY, "1"); } catch { /* private mode: it may show again */ }
}

const STEPS = [
  { id: "type", target: "guide-policy-type" },
  { id: "upload", target: "guide-upload-box" },
] as const;

type Spot = { top: number; left: number; width: number; height: number };

export function UploadGuide({ name, onChooseFile, onClose }: {
  name: string | null;
  /** Opens the file picker of the page's own upload box. */
  onChooseFile: () => void;
  /** Skipped or closed. Uploading a file ends the guide from the page's side. */
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [step, setStep] = useState<number | null>(null); // null = welcome
  const [spot, setSpot] = useState<Spot | null>(null);
  const [cardTop, setCardTop] = useState<number | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const target = step === null ? null : STEPS[step].target;

  // Bring the control near the top of the screen, leaving room for the card under it.
  useEffect(() => {
    if (!target) return;
    const el = document.getElementById(target);
    if (!el) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - 96), behavior: calm ? "auto" : "smooth" });
    cardRef.current?.focus({ preventScroll: true });
  }, [target]);

  // Follow the control: the page scrolls, and cards above it can load late.
  useEffect(() => {
    if (!target) { setSpot(null); return; }
    const measure = () => {
      const r = document.getElementById(target)?.getBoundingClientRect();
      if (!r || r.bottom <= 0 || r.top >= window.innerHeight) { setSpot(null); setCardTop(null); return; }
      setSpot({ top: r.top, left: r.left, width: r.width, height: r.height });
      const h = cardRef.current?.offsetHeight ?? 260;
      const below = r.bottom + 18;
      const above = r.top - h - 18;
      setCardTop(below + h + 12 <= window.innerHeight ? below : above >= 76 ? above : null);
    };
    measure();
    const id = window.setInterval(measure, 400);
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [target]);

  const primary = "inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--color-cta)] px-5 text-base font-bold text-white hover:bg-[var(--color-cta-hover)] transition-colors";
  const secondary = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 border-[var(--color-border-medium)] px-5 text-base font-bold text-[var(--color-navy-900)] hover:border-[var(--color-teal-600)] transition-colors";

  if (step === null) {
    return (
      <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
        <DialogContent className="sm:max-w-md rounded-2xl" blocking>
          <div>
            <DialogTitle className="mb-0 pr-6 font-serif text-2xl font-bold leading-tight text-[var(--color-navy-900)]">
              {name ? t("upguide.welcome_named", { name }) : t("upguide.welcome")}
            </DialogTitle>
            <DialogDescription className="mt-3 mb-0 text-base leading-relaxed text-[var(--color-text-secondary)]">
              {t("upguide.welcome_d")}
            </DialogDescription>
            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
              <button type="button" onClick={() => setStep(0)} className={primary}>
                {t("upguide.start")} <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button type="button" onClick={onClose} className={secondary}>{t("upguide.skip")}</button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  const s = STEPS[step];
  const last = step === STEPS.length - 1;

  return (
    <>
      {spot && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-[54] rounded-2xl ring-4 ring-[var(--color-teal-400)] motion-safe:animate-pulse"
          style={{ top: spot.top - 6, left: spot.left - 6, width: spot.width + 12, height: spot.height + 12 }}
        />
      )}
      <div
        ref={cardRef}
        tabIndex={-1}
        role="dialog"
        aria-labelledby="upload-guide-h"
        onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
        className="fixed inset-x-3 z-[55] mx-auto max-w-md rounded-2xl bg-white p-5 shadow-2xl ring-1 ring-[var(--color-border-light)] outline-none"
        style={cardTop === null ? { bottom: 16 } : { top: cardTop }}
      >
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-semibold text-[var(--color-teal-600)]">
            {t("upguide.step_of", { n: step + 1, total: STEPS.length })}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("upguide.close")}
            className="-mr-2 -mt-2 flex h-11 w-11 items-center justify-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-cream-main)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <h2 id="upload-guide-h" className="font-serif text-xl font-bold text-[var(--color-navy-900)]">{t(`upguide.${s.id}_t`)}</h2>
        <p className="mt-1.5 text-base leading-relaxed text-[var(--color-text-secondary)]">{t(`upguide.${s.id}_d`)}</p>
        <div className="mt-4 flex gap-2.5">
          {last && (
            <button type="button" onClick={() => setStep(step - 1)} className={secondary}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t("upguide.back")}
            </button>
          )}
          <button type="button" onClick={() => (last ? onChooseFile() : setStep(step + 1))} className={primary}>
            {last
              ? <><Upload className="h-4 w-4" aria-hidden="true" /> {t("upguide.choose")}</>
              : <>{t("upguide.next")} <ArrowRight className="h-4 w-4" aria-hidden="true" /></>}
          </button>
        </div>
      </div>
    </>
  );
}
