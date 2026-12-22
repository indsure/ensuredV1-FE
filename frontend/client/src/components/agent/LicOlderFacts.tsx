import { useLanguage } from "@/i18n/LanguageContext";
import { dayText, inr, monthText, type LicOlderPolicy } from "@/lib/lic";

/** What the agent's older sheets say about a policy: printed facts only, never "paid" or "overdue" today. */
export function OlderFacts({ b }: { b: LicOlderPolicy }) {
  const { t, locale } = useLanguage();
  return (
    <ul className="mt-2 space-y-1 text-sm text-slate-700">
      {b.lastDue && (
        <li>{t("lic.older_due", { month: monthText(b.lastDue.period, locale), amount: inr(b.lastDue.totalPrem, locale), since: monthText(b.lastDue.fup, locale) })}</li>
      )}
      {b.lastPaid && (
        <li>{t("lic.older_paid", { amount: inr(b.lastPaid.premium, locale), due: dayText(b.lastPaid.dueDate, locale), date: dayText(b.lastPaid.adjDate, locale) })}</li>
      )}
      {b.sheetCount > 1 && <li>{t("lic.older_sheets", { count: b.sheetCount })}</li>}
    </ul>
  );
}
