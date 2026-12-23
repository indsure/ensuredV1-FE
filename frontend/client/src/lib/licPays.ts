// The sentences for what an LIC policy pays, in one place, so the policy page, the LIC list, the
// customer page, the family report and its PDF always say the same thing. The figures come from
// shared/licBenefits.ts; the words from `lic_pays` in the language files.

import type { TranslateVars } from "@/i18n";
import { dayText, inr } from "@/lib/lic";
import type { BenefitKind, LicFacts, LicIncoming, LicStatement, LicView } from "@shared/licBenefits";

type T = (key: string, vars?: TranslateVars) => string;

export function licPaysWords(t: T, locale: string) {
  const money = (n: number) => inr(n, locale);
  const day = (iso: string) => dayText(iso, locale);

  /** "₹10,000 every year, for life" */
  const line = (x: Pick<LicIncoming, "amount" | "everyMonths" | "forLife" | "until">) => {
    const vars = { amount: money(x.amount), every: t(`lic_pays.every_${x.everyMonths}`) };
    if (x.forLife) return t("lic_pays.line_life", vars);
    if (x.until) return t("lic_pays.line_until", { ...vars, date: day(x.until) });
    return t("lic_pays.line", vars);
  };

  /** "Next on 15 Jun 2027", "Starts on ...", or that the date was not typed. */
  const when = (x: Pick<LicIncoming, "starts" | "date">) =>
    !x.date ? t("lic_pays.when_unknown")
      : x.starts === "later" ? t("lic_pays.when_starts", { date: day(x.date) }) : t("lic_pays.when_next", { date: day(x.date) });

  /** "₹10,00,000", "At least ...", "..., after both have died", or "Nothing". Null when not known. */
  const onDeath = (d: LicStatement["death"], afterBoth: boolean) => {
    if (!d) return null;
    if (d.kind === "none" || d.amount == null) return t("lic_pays.nothing_on_death");
    const amount = d.kind === "at_least" ? t("lic_pays.at_least", { amount: money(d.amount) }) : money(d.amount);
    return afterBoth ? t("lic_pays.after_both", { amount }) : amount;
  };

  /** "Pension", "Yearly income", "Money back": the kinds that pay along the way. Null for the rest. */
  const tag = (kind: BenefitKind | null | undefined) =>
    kind === "pension" || kind === "income" || kind === "money_back" ? t(`lic_pays.tag_${kind}`) : null;

  /** Why a policy has no premium or cover in the totals. Null while it is simply running. */
  const stateNote = (v: LicView) => {
    const d = v.stateDate;
    if (v.state === "ended" && d) {
      const key = v.kind === "pension" ? "lic_pays.note_ended_pension" : v.kind === "cover_only" ? "lic_pays.cover_ended_on" : "lic_add.list_matured";
      return t(key, { date: day(d) });
    }
    if (v.state === "surrendered") return d ? t("lic_pays.note_surrendered_on", { date: day(d) }) : t("lic_pays.note_surrendered");
    if (v.state === "claimed") return d ? t("lic_pays.note_claimed_on", { date: day(d) }) : t("lic_pays.note_claimed");
    if (v.state === "paid_up") return t("lic_pays.note_paid_up");
    return v.nothingDue ? t("lic_pays.note_no_more") : null;
  };

  /** "After the first death, Vijay gets 50% of the pension." */
  const shareNote = (b: LicFacts) =>
    b.benefitKind === "pension" && b.secondShare
      ? t("lic_pays.share_note", { name: b.secondName || t("lic_pays.second_person"), pct: b.secondShare }) : null;

  return { money, day, line, when, onDeath, tag, stateNote, shareNote };
}
