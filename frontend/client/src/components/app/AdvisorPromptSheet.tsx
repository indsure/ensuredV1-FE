import { useEffect, useState } from "react";
import { X, PhoneCall, CheckCircle2 } from "lucide-react";
import { apiFetch, apiOk } from "@/lib/api";
import { useLanguage } from "@/i18n/LanguageContext";

/**
 * The one-time "talk to an advisor?" question on a consumer's report.
 *
 * A sheet at the bottom of the page, not a blocking dialog: the report stays
 * readable behind it. Three plain answers of equal weight, and X for "later".
 * No "are you sure?" on any of them. Whether to show it at all is the server's
 * call (GET /api/me/advisor-prompt, rule in shared/advisorPrompt.ts).
 * Plan: docs/plans/2026-12-14-consumer-advisor-connect.md
 */
const ANSWERED_KEY = "indsure_advisor_prompt_answered";

/** Answered in this tab. Cleared on sign-out with the other indsure_ keys. */
export function advisorPromptAnsweredHere(): boolean {
  try { return window.sessionStorage.getItem(ANSWERED_KEY) === "1"; } catch { return false; }
}

export function saveAdvisorPromptAnswer(answer: "has_advisor" | "no" | "later") {
  // Kept for this tab too: the question can be answered on the portfolio a moment
  // before the report opens and asks the server, which may not have saved it yet.
  try { window.sessionStorage.setItem(ANSWERED_KEY, "1"); } catch { /* storage blocked */ }
  // Best effort: a failed save only means the question may be asked again,
  // which is why a failure is swallowed rather than shown.
  void apiOk(apiFetch("/api/me/advisor-prompt", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answer }),
  })).catch(() => {});
}

export function AdvisorPromptSheet({
  open,
  findings,
  onYes,
  onDone,
}: {
  open: boolean;
  /** Serious findings on this report. 0 gives the plain wording. */
  findings: number;
  /** "Yes, call me": the page opens the request form. */
  onYes: () => void;
  /** The sheet is finished (answered or closed). */
  onDone: () => void;
}) {
  const { t } = useLanguage();
  const [stage, setStage] = useState<"ask" | "has_advisor">("ask");

  useEffect(() => { if (open) setStage("ask"); }, [open]);

  // Escape closes it like X does.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!open) return null;

  function close() {
    if (stage === "ask") saveAdvisorPromptAnswer("later");
    onDone();
  }

  const btn = "w-full sm:flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-base font-bold transition-colors active:scale-[0.98]";

  return (
    <div
      role="region"
      aria-label={t("advprompt.aria")}
      className="fixed inset-x-0 bottom-0 z-[55] px-3 pb-3 sm:px-6 sm:pb-6 pointer-events-none"
    >
      <div className="pointer-events-auto max-w-2xl mx-auto rounded-2xl bg-white border border-[var(--color-border-light)] shadow-2xl p-5 sm:p-6 relative animate-in slide-in-from-bottom-4 fade-in duration-300">
        <button
          type="button"
          onClick={close}
          aria-label={t("advprompt.close")}
          className="absolute top-3 right-3 p-2 rounded-full hover:bg-[var(--color-cream-main)] transition-colors"
        >
          <X className="w-5 h-5 text-[var(--color-text-secondary)]" />
        </button>

        {stage === "ask" ? (
          <>
            <h2 className="font-serif text-xl sm:text-2xl font-bold text-[var(--color-navy-900)] pr-10">
              {findings === 1 ? t("advprompt.h_gaps_1") : findings > 1 ? t("advprompt.h_gaps", { n: findings }) : t("advprompt.h_plain")}
            </h2>
            <p className="mt-2 text-base text-[var(--color-text-secondary)] leading-relaxed">
              {t("advprompt.d")}
            </p>
            <div className="mt-5 flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() => { onYes(); }}
                className={`${btn} bg-[var(--color-cta)] text-white hover:bg-[var(--color-cta-hover)]`}
              >
                <PhoneCall className="w-4 h-4" aria-hidden="true" /> {t("advprompt.yes")}
              </button>
              <button
                type="button"
                onClick={() => { saveAdvisorPromptAnswer("has_advisor"); setStage("has_advisor"); }}
                className={`${btn} border-2 border-[var(--color-border-medium)] text-[var(--color-navy-900)] hover:border-[var(--color-teal-600)]`}
              >
                {t("advprompt.has")}
              </button>
              <button
                type="button"
                onClick={() => { saveAdvisorPromptAnswer("no"); onDone(); }}
                className={`${btn} border-2 border-[var(--color-border-medium)] text-[var(--color-navy-900)] hover:border-[var(--color-teal-600)]`}
              >
                {t("advprompt.no")}
              </button>
            </div>
          </>
        ) : (
          <>
            <h2 className="font-serif text-xl sm:text-2xl font-bold text-[var(--color-navy-900)] pr-10 flex items-center gap-2">
              <CheckCircle2 className="w-6 h-6 text-[var(--color-teal-600)]" aria-hidden="true" /> {t("advprompt.has_h")}
            </h2>
            <p className="mt-2 text-base text-[var(--color-text-secondary)] leading-relaxed">{t("advprompt.has_d")}</p>
            <div className="mt-5">
              <button
                type="button"
                onClick={onDone}
                className={`${btn} sm:flex-none sm:px-8 bg-[var(--color-navy-900)] text-white hover:opacity-90`}
              >
                {t("advprompt.ok")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
