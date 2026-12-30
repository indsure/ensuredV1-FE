import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, PhoneCall } from "lucide-react";
import { useLanguage } from "@/i18n/LanguageContext";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { saveAdvisorPromptAnswer } from "@/components/app/AdvisorPromptSheet";

/**
 * "Free call with an advisor?", asked right after a policy is uploaded, while it
 * is being read. The same one-time question as AdvisorPromptSheet on the report,
 * with the same answers and the same server rule (shared/advisorPrompt.ts), so
 * nobody is asked in both places. The page holds the move to the report until
 * this is closed.
 *
 * A tap outside does nothing: a stray tap must not count as "ask me later".
 */
export type ReadingState = "reading" | "ready" | "failed";

export function AdvisorUploadDialog({ open, reading, onYes, onDone }: {
  open: boolean;
  reading: ReadingState;
  /** "Yes, call me": the page opens the request form. */
  onYes: () => void;
  /** Answered or closed. */
  onDone: () => void;
}) {
  const { t } = useLanguage();
  const [stage, setStage] = useState<"ask" | "has_advisor">("ask");
  useEffect(() => { if (open) setStage("ask"); }, [open]);

  function close() {
    if (stage === "ask") saveAdvisorPromptAnswer("later");
    onDone();
  }

  const btn = "w-full inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 py-3 text-base font-bold transition-colors active:scale-[0.98]";
  const outline = `${btn} border-2 border-[var(--color-border-medium)] text-[var(--color-navy-900)] hover:border-[var(--color-teal-600)]`;

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) close(); }}>
      <DialogContent className="sm:max-w-md rounded-2xl" blocking>
        <div>
          <p role="status" className={`mb-4 mr-6 flex items-center gap-2 text-sm font-semibold ${reading === "failed" ? "text-red-700" : "text-[var(--color-teal-600)]"}`}>
            {reading === "reading" ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
              : reading === "ready" ? <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              : <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />}
            {t(`advupload.${reading}`)}
          </p>
          {stage === "ask" ? (
            <>
              <DialogTitle className="mb-0 font-serif text-2xl font-bold leading-tight text-[var(--color-navy-900)]">{t("advupload.h")}</DialogTitle>
              <DialogDescription className="mt-3 mb-0 text-base leading-relaxed text-[var(--color-text-secondary)]">{t("advupload.d")}</DialogDescription>
              <div className="mt-6 flex flex-col gap-2.5">
                <button type="button" onClick={onYes} className={`${btn} bg-[var(--color-cta)] text-white hover:bg-[var(--color-cta-hover)]`}>
                  <PhoneCall className="h-4 w-4" aria-hidden="true" /> {t("advprompt.yes")}
                </button>
                <button type="button" onClick={() => { saveAdvisorPromptAnswer("has_advisor"); setStage("has_advisor"); }} className={outline}>
                  {t("advprompt.has")}
                </button>
                <button type="button" onClick={() => { saveAdvisorPromptAnswer("no"); onDone(); }} className={outline}>
                  {t("advprompt.no")}
                </button>
              </div>
            </>
          ) : (
            <>
              <DialogTitle className="mb-0 font-serif text-2xl font-bold leading-tight text-[var(--color-navy-900)]">{t("advprompt.has_h")}</DialogTitle>
              <DialogDescription className="mt-3 mb-0 text-base leading-relaxed text-[var(--color-text-secondary)]">{t("advupload.has_d")}</DialogDescription>
              <button type="button" onClick={onDone} className={`mt-6 ${btn} bg-[var(--color-navy-900)] text-white hover:opacity-90`}>
                {t("advprompt.ok")}
              </button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
