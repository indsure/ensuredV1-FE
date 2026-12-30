import { Link } from "wouter";

import { useLanguage } from "@/i18n/LanguageContext";
import type { LicSavedBond } from "@/lib/lic";
import { licPaysWords } from "@/lib/licPays";
import { fillAuto, licStatement, relevant, type LicFactKey } from "@shared/licBenefits";
import { licSheet } from "@shared/licIllustration";

// "What this policy pays" on one LIC policy's page: paid in, received so far, next payment, on
// death (docs/plans/2026-12-21-lic-pension-illustrator.md, 4.4). Every figure is worked out in
// shared/licBenefits.ts from what the agent typed; a missing detail is named, never guessed.

/** The label of a missing box, as the form shows it for this policy. */
function boxLabel(k: LicFactKey, bond: LicSavedBond): string {
  if (k === "premium" && bond.mode === "S") return bond.benefitKind === "pension" ? "lic_pays.f_purchasePrice" : "lic_pays.f_singlePremium";
  if (k === "maturity" && bond.benefitKind === "cover_only") return "lic_pays.f_coverEnds";
  if (k === "stateDate") return "lic_pays.f_stateDate_full";
  const old: LicFactKey[] = ["premium", "mode", "term", "payingTerm", "sumAssured", "commencement", "maturity"];
  return old.includes(k) ? `lic_photo.f_${k}` : `lic_pays.f_${k}`;
}

export default function LicPaysCard({ bond, today }: { bond: LicSavedBond; today: string }) {
  const { t, locale } = useLanguage();
  // A server without migration 054 does not send the answer at all: nothing to show or ask yet.
  if (bond.benefitKind === undefined) return null;
  const edit = `/agent/lic/check/${bond.id}`;
  const s = licStatement(bond, today);
  if (!s) {
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-slate-300 bg-white p-5">
        <div className="max-w-2xl">
          <h2 className="text-lg font-bold text-slate-900">{t("lic_pays.card_title")}</h2>
          <p className="mt-1 text-sm text-slate-600">{t("lic_pays.card_ask")}</p>
        </div>
        <Link href={edit} className="inline-flex min-h-[44px] items-center rounded-xl border border-[#0F766E] px-4 text-sm font-bold text-[#0F766E] hover:bg-teal-50">{t("lic_pays.card_ask_button")}</Link>
      </section>
    );
  }

  const w = licPaysWords(t, locale);
  const b = relevant(fillAuto(bond));
  const kind = b.benefitKind!;
  const unknown = t("lic_pays.not_known");
  const note = w.stateNote(s.view);
  const share = w.shareNote(b);
  const maturity = s.maturity?.amount != null
    ? s.maturity.kind === "at_least" ? t("lic_pays.at_least", { amount: w.money(s.maturity.amount) }) : w.money(s.maturity.amount)
    : null;
  const rows: { label: string; value: string; note?: string }[] = [];

  rows.push(s.paidIn?.single || (!s.paidIn && b.mode === "S")
    ? { label: t("lic_pays.r_paid_once"), value: s.paidIn ? w.money(s.paidIn.amount) : unknown }
    : {
        label: t("lic_pays.r_paid_due"), value: s.paidIn ? w.money(s.paidIn.amount) : unknown,
        note: s.paidIn && s.paidIn.count > 0 ? t(s.paidIn.count === 1 ? "lic_pays.r_paid_due_note_one" : "lic_pays.r_paid_due_note", { count: s.paidIn.count, amount: w.money(b.premium!) }) : undefined,
      });
  if (kind === "pension" || kind === "income" || kind === "money_back") {
    rows.push({
      label: t("lic_pays.r_received"), value: s.received ? w.money(s.received.amount) : unknown,
      note: !s.received ? undefined : s.received.count > 0 ? t(s.received.count === 1 ? "lic_pays.r_received_note_one" : "lic_pays.r_received_note", { count: s.received.count }) : s.next ? t("lic_pays.r_received_none") : undefined,
    });
    if (!s.view.closed) {
      rows.push({
        label: t("lic_pays.r_next"),
        value: s.next ? t("lic_pays.r_on", { amount: w.money(s.next.amount), date: w.day(s.next.date) }) : s.received ? t("lic_pays.r_nothing_more") : unknown,
        note: s.next ? w.line({ amount: s.next.amount, everyMonths: b.payoutEveryMonths!, forLife: b.payoutUntil === "life", until: b.payoutEnd ?? null }) : undefined,
      });
    }
  }
  if (!s.view.closed) {
    rows.push({ label: t("lic_pays.r_death"), value: w.onDeath(s.death, s.afterBoth) ?? unknown, note: s.guaranteedTill ? t("lic_pays.guaranteed_till", { date: w.day(s.guaranteedTill) }) : undefined });
    if (kind === "cover_only") rows.push({ label: t("lic_pays.r_cover_ends"), value: s.maturity?.date ? w.day(s.maturity.date) : unknown });
    else if (kind !== "pension") rows.push({ label: t("lic_pays.r_maturity"), value: maturity ?? unknown, note: s.maturity?.date ? w.day(s.maturity.date) : undefined });
  }
  if (s.accrued) {
    rows.push({
      label: t("lic_pays.r_accrued"), value: w.money(s.accrued.amount),
      note: [t(`lic_pays.accrued_${s.accrued.kind}`), s.accrued.asOf ? t("lic_pays.r_as_on", { date: w.day(s.accrued.asOf) }) : null].filter(Boolean).join(", "),
    });
  }

  return (
    <section aria-labelledby="lic-pays" className="rounded-2xl border border-slate-100 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 pb-4">
        <h2 id="lic-pays" className="text-lg font-bold text-slate-900">{t("lic_pays.card_title")}</h2>
        <span className="rounded-full border border-teal-200 bg-teal-50 px-3 py-1 text-sm font-bold text-teal-800">{t(`lic_pays.kind_${kind}`)}</span>
        {note && <span className="text-sm font-semibold text-slate-700">{note}</span>}
      </div>
      {s.askLic && <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-950">{t("lic_pays.ask_lic")}</p>}
      <dl className="mt-5 grid grid-cols-1 gap-x-8 gap-y-6 md:grid-cols-2">
        {rows.map((r) => (
          <div key={r.label}>
            <dt className="text-sm font-semibold text-slate-600">{r.label}</dt>
            <dd className={`mt-0.5 text-xl font-bold tabular-nums ${r.value === unknown ? "text-slate-500" : "text-slate-900"}`}>{r.value}</dd>
            {r.note && <dd className="mt-0.5 text-sm text-slate-600">{r.note}</dd>}
          </div>
        ))}
      </dl>
      {share && <p className="mt-5 text-sm text-slate-700">{share}</p>}
      {s.missing.length > 0 && !s.askLic && (
        <p className="mt-5 text-sm text-slate-700">
          {t("lic_pays.missing", { list: s.missing.map((k) => t(boxLabel(k, bond))).join(", ") })}{" "}
          <Link href={edit} className="inline-flex min-h-[44px] items-center font-bold text-[#0F766E] underline">{t("lic_add.add_details_button")}</Link>
        </p>
      )}
      {bond.policyNo && licSheet(bond, today, { name: "" }).sheet && (
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-teal-50 p-4">
          <Link href={`/agent/lic/policy/${bond.policyNo}/statement`} className="inline-flex min-h-12 items-center rounded-xl bg-[#0F766E] px-5 text-base font-bold text-white hover:bg-[#0B5F59]">{t("lic_sheet.open")}</Link>
          <p className="min-w-[14rem] flex-1 text-base text-slate-800">{t("lic_sheet.open_sub")}</p>
        </div>
      )}
      <p className="mt-5 text-sm text-slate-600">{t("lic_pays.card_sub")}</p>
    </section>
  );
}
