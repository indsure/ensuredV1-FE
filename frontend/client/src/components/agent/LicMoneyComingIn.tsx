import { useLanguage } from "@/i18n/LanguageContext";
import { licMoneyComingIn, payerName, planLabel, type LicPolicyRef } from "@/lib/lic";
import { licPaysWords } from "@/lib/licPays";
import { incomingTotals } from "@shared/licBenefits";

// Pensions, yearly income and money back still to come from a customer's or family's LIC policies
// (docs/plans/2026-12-21-lic-pension-illustrator.md, 4.4). The PDF prints the same lines.

export default function LicMoneyComingIn({ lic, today, note, titleClass }: {
  lic: LicPolicyRef[];
  today: string;
  /** Whose typing the figures come from: the customer page speaks to the agent, the report to the family. */
  note: "coming_note" | "coming_note_mine";
  titleClass: string;
}) {
  const { t, locale } = useLanguage();
  const list = licMoneyComingIn(lic, today);
  if (list.length === 0) return null;
  const w = licPaysWords(t, locale);
  const total = incomingTotals(list.map((x) => x.pays));
  const left = list.some((x) => x.pays.perYear == null);
  return (
    <section>
      <h2 className={titleClass}>{t("lic_pays.coming_title")}</h2>
      {(total.now > 0 || total.later > 0) && (
        <dl className="mt-3 flex flex-wrap gap-x-10 gap-y-3">
          {([["coming_now", total.now], ["coming_later", total.later]] as const).filter(([, n]) => n > 0).map(([k, n]) => (
            <div key={k}>
              <dt className="text-sm font-semibold text-slate-600">{t(`lic_pays.${k}`)}</dt>
              <dd className="text-2xl font-extrabold tabular-nums text-[#0F766E]">{t("lic_pays.coming_a_year", { amount: w.money(n) })}</dd>
            </div>
          ))}
        </dl>
      )}
      <ul className="mt-3 divide-y divide-slate-200 border-t border-slate-200">
        {list.map(({ policy: p, pays }) => {
          const death = w.onDeath(pays.death, pays.afterBoth);
          const share = p.saved ? w.shareNote(p.saved) : null;
          return (
            <li key={p.policyNo} className="flex flex-wrap items-start justify-between gap-2 py-4">
              <div>
                <p className="text-lg font-bold text-slate-900">{payerName(p.holderName)}</p>
                <p className="text-base text-slate-600">{planLabel(p.planNo)} · {p.policyNo}</p>
              </div>
              <div className="text-base text-slate-700 sm:text-right">
                <p className="font-bold text-slate-900">{w.line(pays)}</p>
                <p>{w.when(pays)}</p>
                {death && <p>{t("lic_pays.death_line", { amount: death })}</p>}
                {pays.guaranteedTill && <p className="max-w-md text-sm text-slate-600">{t("lic_pays.guaranteed_till", { date: w.day(pays.guaranteedTill) })}</p>}
                {share && <p className="max-w-md text-sm text-slate-600">{share}</p>}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-1 text-sm text-slate-600">{t(`lic_pays.${note}`)}{left ? ` ${t("lic_pays.coming_rare")}` : ""}</p>
    </section>
  );
}
