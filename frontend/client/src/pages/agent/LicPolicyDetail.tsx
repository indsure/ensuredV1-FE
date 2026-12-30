import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { MessageCircle, Pencil, Plus, Trash2 } from "lucide-react";

import { useAgent } from "@/context/AgentContext";
import { useLanguage } from "@/i18n/LanguageContext";
import { BackLink } from "@/components/agent/BackLink";
import { InlineErrorState } from "@/components/agent/InlineErrorState";
import { OlderFacts } from "@/components/agent/LicOlderFacts";
import CustomerTagCard from "@/components/agent/CustomerTagCard";
import LicPaysCard from "@/components/agent/LicPaysCard";
import { useLicDelete } from "@/components/agent/useLicDelete";
import { toast } from "@/hooks/use-toast";
import { licErrorText, startTypedBond } from "@/lib/licBonds";
import {
  dayText, fetchLicPolicy, inr, monthText, niceName, payerName, reminderHref, setLicPolicyCustomer,
  type LicPolicyDetail as Detail,
} from "@/lib/lic";
import { fieldApplies, relevant } from "@shared/licBenefits";
import { autoStart } from "@shared/licAutoStart";
import { getLicPlan } from "@shared/licPlans";

// One LIC policy, opened from My Policies or Policies > LIC (founder, 2026-11-28). Laid out like
// the policy details form. What comes from LIC's own sheets is read-only (the place to change it
// is the next sheet); the details the agent typed or imported (2026-12-17) have their own card
// with an Edit button. A policy on no sheet shows only those. Delete (2026-12-24) removes all of it.

const STATUS_CHIP: Record<string, string> = {
  past_grace: "bg-red-50 text-red-800 border-red-200",
  part_paid: "bg-violet-50 text-violet-800 border-violet-200",
  in_grace: "bg-amber-50 text-amber-900 border-amber-200",
  due: "bg-sky-50 text-sky-900 border-sky-200",
  paid: "bg-teal-50 text-teal-800 border-teal-200",
};

const LIST = "/agent/policies?type=lic";

export default function LicPolicyDetail() {
  const { policyNo = "" } = useParams<{ policyNo: string }>();
  const [, navigate] = useLocation();
  const { t, locale } = useLanguage();
  const { agent } = useAgent();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await fetchLicPolicy(policyNo));
    } catch (e: any) {
      setError(e?.message || t("lic.load_failed"));
    }
  }, [policyNo, t]);
  useEffect(() => { void load(); }, [load]);
  const del = useLicDelete({ onGone: () => navigate(LIST) });

  const p = data?.policy ?? null;
  const pay = data?.payments ?? [];
  const bond = data?.bond ?? null;
  // Not on the newest due list: its newest older sheet, with no paid / unpaid status.
  const old = data?.older ?? null;
  const holder = p?.holderName ?? old?.holderName ?? pay[0]?.holderName ?? bond?.holderName ?? "";
  const planNo = p?.planNo ?? old?.planNo ?? pay[0]?.planNo ?? bond?.planNo ?? null;
  const plan = planNo != null ? getLicPlan(planNo) : undefined;
  const chosenTerm = p?.chosenTerm ?? pay[0]?.term ?? null;
  const commenced = p?.doc ?? old?.commenced ?? pay[0]?.riskDate ?? null;
  // "(LA)" is the life assured, "(PR)" the proposer who pays: LIC's own markers for a child's policy.
  const la = holder.match(/^(.+?)\s*\(LA\)/i)?.[1];
  const proposer = /\(PR?\)?\s*$/i.test(holder) ? payerName(holder) : niceName(holder.replace(/\((LA|PR?)\)/gi, " "));

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-10">
      <BackLink to={LIST} label={t("lic.back_to_list")} />

      {error ? (
        <InlineErrorState message={error} onRetry={load} />
      ) : !data ? (
        <div className="h-64 animate-pulse rounded-2xl bg-slate-100" />
      ) : (
        <>
          <header className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-black uppercase tracking-widest text-amber-700">{t("lic.detail_eyebrow")}</p>
              <h1 className="mt-1 text-3xl font-bold text-slate-900 font-['Playfair_Display']">{proposer || t("lic.policy_no", { no: policyNo })}</h1>
              <p className="mt-1 text-base text-slate-600">
                {t("lic.policy_no", { no: policyNo })}{plan ? ` · ${plan.name}` : ""}
              </p>
            </div>
            {p && p.status !== "paid" && (
              <a
                href={reminderHref(p, locale, agent?.name ?? null)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#0F766E] px-5 text-sm font-bold text-white hover:bg-[#0B5F59]"
              >
                <MessageCircle className="h-4 w-4" />
                {t("lic.remind")}
              </a>
            )}
          </header>

          {p && (
            <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
              <span className={`inline-flex items-center rounded-full border px-3 py-1 text-sm font-bold ${STATUS_CHIP[p.status]}`}>
                {t(`lic.status_${p.status}`)}
              </span>
              {p.status !== "paid" && <span className="text-lg font-bold tabular-nums text-slate-900">{inr(p.stillDue, locale)}</span>}
              <span className="text-sm text-slate-700">
                {p.status === "paid" ? t("lic.note_paid")
                  : p.status === "in_grace" ? t("lic.note_in_grace", { date: dayText(p.graceEnds, locale) })
                  : p.status === "due" ? t("lic.note_due", { date: dayText(p.dueDate, locale) })
                  : p.status === "part_paid" ? t("lic.note_part_paid", { paid: inr(p.paidAmount, locale), left: inr(p.stillDue, locale) })
                  : p.flag === "MT" || p.flag === "LP" ? t("lic.note_grace_ended", { date: dayText(p.graceEnds, locale) })
                  : t("lic.note_past_grace", { date: dayText(p.graceEnds, locale) })}
              </span>
              {p.flag === "LP" && <span className="text-sm font-semibold text-violet-800">{t("lic.flag_lp")}</span>}
              {p.flag === "MT" && <span className="text-sm font-semibold text-violet-800">{t("lic.flag_mt")}</span>}
            </section>
          )}

          {!p && old && (
            <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
              <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-sm font-bold text-slate-700">
                {t(`lic.last_on_${old.lastSheet.kind}`, { month: monthText(old.lastSheet.period, locale), batch: old.lastSheet.batch ?? 1 })}
              </span>
              <OlderFacts b={old} />
              <p className="mt-2 text-sm text-slate-600">{t("lic.older_one")}</p>
            </section>
          )}

          {/* Linking to a customer writes Customers, which is paid (limited Free plan), as on PolicyDetail. */}
          {!agent?.limitedFree && (
            <CustomerTagCard
              clientId=""
              customerId={data.customerId ?? null}
              hint={{ name: proposer }}
              link={(id) => setLicPolicyCustomer(policyNo, id)}
              onChanged={() => void load()}
            />
          )}

          {/* A plan whose income follows from the sum assured: the client's page opens without a form first. */}
          {!bond?.benefitKind && autoStart(data) && (
            <section className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-teal-200 bg-teal-50 p-5">
              <Link href={`/agent/lic/policy/${policyNo}/statement`} className="inline-flex min-h-12 items-center rounded-xl bg-[#0F766E] px-5 text-base font-bold text-white hover:bg-[#0B5F59]">{t("lic_sheet.open")}</Link>
              <p className="min-w-[14rem] flex-1 text-base text-slate-800">{t("lic_sheet.auto_open_sub")}</p>
            </section>
          )}

          {bond && <LicPaysCard bond={bond} today={data.today} />}

          <BondDetails bond={bond} policyNo={policyNo} />

          {(p || old || pay.length > 0) && (<>
          <section aria-labelledby="lic-details" className="rounded-2xl border border-slate-100 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-4">
              <h2 id="lic-details" className="text-lg font-bold text-slate-900">{t("lic.detail_title")}</h2>
              <span className="text-xs font-bold uppercase tracking-widest text-slate-500">{t("lic.detail_source")}</span>
            </div>
            <p className="mt-4 text-sm text-slate-600">{t("lic.detail_note")}</p>
            <dl className="mt-5 grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-2">
              <Field label={t("lic.d_proposer")} value={proposer} />
              <Field label={t("lic.d_life_assured")} value={la ? niceName(la) : proposer} />
              <Field label={t("lic.d_insurer")} value="Life Insurance Corporation of India (LIC)" />
              <Field label={t("lic.d_policy_no")} value={policyNo} />
              <Field label={t("lic.d_plan")} value={planNo != null ? (plan ? `${plan.name} (${planNo})` : `LIC plan ${planNo}`) : null} />
              <Field label={t("lic.d_plan_type")} value={plan ? t(`lic_plans.cat.${plan.category}`) : null} />
              <Field label={t("lic.d_premium")} value={p ? inr(p.instPrem, locale) : old ? inr(old.instPrem, locale) : pay[0] ? inr(pay[0].premium, locale) : null} />
              <Field label={t("lic.d_frequency")} value={p ? t(`lic.mode_${p.mode}`) : old?.mode ? t(`lic.mode_${old.mode}`) : null} />
              <Field label={t("lic.d_term")} value={chosenTerm != null ? t("lic.term_years", { count: chosenTerm }) : null} empty={t("lic.d_term_unknown")} />
              <Field label={t("lic.d_commenced")} value={commenced ? dayText(commenced, locale) : null} />
              <Field label={t("lic.d_next_due")} value={p && p.status !== "paid" ? dayText(p.dueDate, locale) : null} />
              <Field label={t("lic.d_unpaid_since")} value={p && p.status !== "paid" ? monthText(p.fup, locale, true) : null} />
              <Field label={t("lic.d_owed")} value={p && p.dueCount > 1 ? t("lic.premiums_owed", { count: p.dueCount }) : p ? "1" : null} />
              <Field label={t("lic.d_est_comm")} value={p ? inr(p.estComm, locale) : null} />
              {plan?.details && <Field label={t("lic.d_maturity")} value={plan.details.maturity} wide />}
            </dl>
          </section>

          <section aria-labelledby="lic-payments" className="rounded-2xl border border-slate-100 bg-white p-6 shadow-sm">
            <h2 id="lic-payments" className="text-lg font-bold text-slate-900">{t("lic.payments_title")}</h2>
            {pay.length === 0 ? (
              <p className="mt-3 text-sm text-slate-600">{t("lic.payments_none")}</p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100">
                {pay.map((x) => (
                  <li key={`${x.dueDate}-${x.adjDate}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <div className="text-sm font-bold text-slate-900">{t("lic.pay_for", { date: dayText(x.dueDate, locale) })}</div>
                      <div className="text-sm text-slate-600">
                        {t("lic.pay_meta", { date: dayText(x.adjDate, locale), batch: x.batch ?? 1, month: monthText(x.period, locale) })}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-base font-bold tabular-nums text-slate-900">{inr(x.premium, locale)}</div>
                      <div className="text-sm text-slate-600">{t("lic.pay_comm", { amount: inr(x.commission, locale) })}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          </>)}

          <button
            type="button"
            onClick={() => del.ask({ policyNo, holderName: holder, onSheet: !!(p || old || pay.length) })}
            disabled={del.busyNo !== null}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-red-200 bg-white px-5 text-sm font-bold text-red-700 hover:bg-red-50 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" aria-hidden />
            {del.busyNo !== null ? t("policy_detail.deleting") : t("policies.delete_policy")}
          </button>
        </>
      )}

      {del.dialog}
    </div>
  );
}

/** The details the agent typed or imported, or the way to add them. */
function BondDetails({ bond, policyNo }: { bond: NonNullable<Detail["bond"]> | null; policyNo: string }) {
  const { t, locale } = useLanguage();
  const [, navigate] = useLocation();
  const [busy, setBusy] = useState(false);

  async function addDetails() {
    setBusy(true);
    try {
      const b = await startTypedBond(policyNo);
      navigate(`/agent/lic/check/${b.id}`);
    } catch (e) {
      toast({ title: licErrorText(t, e, "lic_add.start_failed"), variant: "destructive" });
      setBusy(false);
    }
  }

  if (!bond) {
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-slate-300 bg-white p-5">
        <div>
          <h2 className="text-lg font-bold text-slate-900">{t("lic_photo.add_details_title")}</h2>
          <p className="mt-1 text-sm text-slate-600">{t("lic_add.add_details_sub")}</p>
        </div>
        <button type="button" onClick={addDetails} disabled={busy}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#0F766E] px-4 text-sm font-bold text-[#0F766E] hover:bg-teal-50 disabled:opacity-50">
          <Plus className="h-4 w-4" />{t("lic_add.add_details_button")}
        </button>
      </section>
    );
  }
  const money = (n: number | null) => (n != null ? inr(n, locale) : null);
  const day = (d: string | null) => (d ? dayText(d, locale) : null);
  const date = bond.confirmedAt ? dayText(bond.confirmedAt, locale) : "";
  // Only the boxes this kind of policy has: a pension has no sum assured, term or maturity date.
  const b = relevant(bond);
  const kind = b.benefitKind ?? null;
  const once = b.mode === "S" && !!kind;
  const premiumLabel = once ? (kind === "pension" ? "lic_pays.f_purchasePrice" : "lic_pays.f_singlePremium") : "lic_photo.f_premium";
  const years = (n: number | null | undefined) => (n != null ? t("lic.term_years", { count: n }) : null);
  return (
    <section aria-labelledby="lic-bond" className="rounded-2xl border border-slate-100 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-4">
        <h2 id="lic-bond" className="text-lg font-bold text-slate-900">{t("lic_add.bond_title")}</h2>
        <Link href={`/agent/lic/check/${bond.id}`} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3 text-sm font-bold text-[#0F766E] hover:bg-teal-50">
          <Pencil className="h-4 w-4" />{t("lic_photo.edit")}
        </Link>
      </div>
      <p className="mt-4 text-sm text-slate-600">
        {bond.source === "excel" ? t("lic_add.bond_source_excel", { date })
          : bond.source === "photo" ? t("lic_photo.bond_source_photo", { date })
          : t("lic_photo.bond_source_typed", { date })}
      </p>
      <dl className="mt-5 grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-2">
        {fieldApplies(kind, "sumAssured") && <Field label={t("lic_photo.f_sumAssured")} value={money(bond.sumAssured)} empty={t("lic_photo.not_given")} />}
        {fieldApplies(kind, "maturity") && <Field label={t(kind === "cover_only" ? "lic_pays.f_coverEnds" : "lic_photo.f_maturity")} value={day(bond.maturity)} empty={t("lic_photo.not_given")} />}
        <Field label={t("lic_photo.f_commencement")} value={day(bond.commencement)} empty={t("lic_photo.not_given")} />
        <Field label={t(premiumLabel)} value={money(bond.premium)} empty={t("lic_photo.not_given")} />
        <Field label={t("lic_photo.f_mode")} value={bond.mode ? t(`lic.mode_${bond.mode}`) : null} empty={t("lic_photo.not_given")} />
        {fieldApplies(kind, "term") && <Field label={t("lic_photo.f_term")} value={years(bond.term)} empty={t("lic_photo.not_given")} />}
        {!once && <Field label={t("lic_photo.f_payingTerm")} value={years(bond.payingTerm)} empty={t("lic_photo.not_given")} />}
        {kind === "pension" && <Field label={t("lic_pays.f_defermentYears")} value={years(b.defermentYears)} empty={t("lic_photo.not_given")} />}
        {b.annuityOption && <Field label={t("lic_pays.f_annuityOption")} value={b.annuityOption} />}
        <Field label={t("lic_photo.f_dob")} value={day(bond.dob)} empty={t("lic_photo.not_given")} />
        <Field label={t("lic_photo.f_nomineeName")} value={bond.nomineeName ? [bond.nomineeName, bond.nomineeRelation].filter(Boolean).join(", ") : null} empty={t("lic_photo.not_given")} />
      </dl>
    </section>
  );
}

function Field({ label, value, empty, wide }: { label: string; value: string | null | undefined; empty?: string; wide?: boolean }) {
  const { t } = useLanguage();
  return (
    <div className={wide ? "md:col-span-2" : ""}>
      <dt className="text-xs font-bold uppercase tracking-widest text-slate-500">{label}</dt>
      <dd className={`mt-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-base ${value ? "text-slate-900" : "text-slate-500"}`}>
        {value || empty || t("lic.d_not_on_sheet")}
      </dd>
    </div>
  );
}
