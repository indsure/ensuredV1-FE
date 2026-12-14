import { MessageCircleQuestion, PhoneCall, CheckCircle2 } from "lucide-react";
import { useLanguage } from "@/i18n/LanguageContext";

/** What the consumer report page passes to PolicyAuditReport. */
export interface AdvisorConnect {
  /** Open the request form. */
  onAsk: () => void;
  /** The report's serious findings: how many, and their topic keys. */
  onFindings?: (count: number, topics: string[]) => void;
  /** A request is already with us: no button, just say so. */
  hasOpenRequest?: boolean;
}

/**
 * "Questions to ask your advisor": shown on a consumer's own report when it has
 * at least one high or medium finding. Useful whether or not the person ever
 * asks us for an advisor: the questions work with their own advisor too.
 */
export function AdvisorQuestionsCard({
  questions,
  connect,
}: {
  questions: Array<{ key: string; issue: string }>;
  connect: AdvisorConnect;
}) {
  const { t } = useLanguage();
  if (questions.length === 0) return null;

  return (
    <section className="mb-16" aria-labelledby="advq-h">
      <div className="rounded-2xl border border-[var(--color-border-light)] bg-white p-6 sm:p-8 shadow-sm">
        <div className="flex items-center gap-3 mb-2">
          <MessageCircleQuestion className="w-6 h-6 text-[var(--color-teal-600)]" aria-hidden="true" />
          <h3 id="advq-h" className="font-serif text-2xl text-[var(--color-navy-900)]">{t("advquestions.title")}</h3>
        </div>
        <p className="text-base text-[var(--color-text-secondary)] mb-5">{t("advquestions.sub")}</p>

        <ol className="space-y-3 mb-6">
          {questions.map((q, i) => (
            <li key={q.key} className="flex items-start gap-3">
              <span className="w-7 h-7 rounded-full bg-[var(--color-navy-900)] text-white grid place-items-center text-sm font-bold flex-shrink-0" aria-hidden="true">
                {i + 1}
              </span>
              <span className="text-base text-[var(--color-navy-900)] leading-relaxed pt-0.5">
                {q.key === "generic" ? t("advquestions.q_generic", { issue: q.issue }) : t(`advquestions.q_${q.key}`)}
              </span>
            </li>
          ))}
        </ol>

        {connect.hasOpenRequest ? (
          <p className="flex items-center gap-2 text-sm font-semibold text-[var(--color-teal-600)]">
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> {t("advquestions.request_open")}
          </p>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <button
              type="button"
              onClick={connect.onAsk}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[var(--color-cta)] text-white font-bold hover:bg-[var(--color-cta-hover)] transition-colors active:scale-[0.98]"
            >
              <PhoneCall className="w-4 h-4" aria-hidden="true" /> {t("advquestions.cta")}
            </button>
            <span className="text-sm text-[var(--color-text-secondary)]">{t("advquestions.free_note")}</span>
          </div>
        )}
      </div>
    </section>
  );
}
