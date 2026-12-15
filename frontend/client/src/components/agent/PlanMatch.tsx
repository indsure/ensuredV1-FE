import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { AlertTriangle, ArrowRight, Loader2, Star } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useLanguage } from "@/i18n/LanguageContext";
import type { UserInputs } from "@/lib/health-engine-logic";
import type { Tone } from "@/lib/wordingProfile";
import { useCityCounts } from "@/lib/hospitals";
import { CountsStatus, HospitalCountCell, NameCheckCell, NameCheckForm, useNameCheck } from "@/components/hospitals/hospitalChecks";
import { TONE_STYLE, ToneMark } from "@/components/ToneMark";
import { cityForSearch, insurerSlug } from "@shared/hospitalMatch";

/**
 * Client Plan Match, advisor portal only. The best plan from each of the
 * advisor's insurers for this client's calculator answers, with the wording's
 * own words behind every tick. Matching runs on the server
 * (backend/server/services/planMatch.ts); this only shows it.
 * Never rendered on the client report, the PDF or the public site.
 */

type NeedKey = "abroad" | "room" | "deductible" | "ped" | "parents_copay" | "cover" | "age";
type NeedStatus = "met" | "addon" | "unmet" | "unclear";
interface Need { key: NeedKey; must: boolean; status: NeedStatus; detail: string }
interface Verdict {
  plan_key: string; insurer: string; plan_name: string; variant: string;
  completeness: number; fit: number; needs: Need[]; met: number; addons: number; unclear: number;
}
interface WhyNot {
  plan_key: string; insurer: string; plan_name: string; variant: string; completeness: number;
  kind: "fail" | "same_insurer" | "lower"; need: Need | null; met: number; of: number;
}
interface MatchResponse {
  source: "stars" | "insurers" | "catalog";
  stars: number;
  insurers: string[];
  unmatched: string[];
  needs: { key: NeedKey; must: boolean; why: string }[];
  picks: Verdict[];
  why_not: WhyNot[];
  blocked: { need: NeedKey; closest: Verdict | null; elsewhere: number } | null;
}

/** "TATA AIG General Insurance Company Limited" -> "TATA AIG". */
export function shortInsurer(name: string): string {
  return name
    .replace(/^the\s+/i, "")
    .replace(/\s+(and allied\s+)?(general|health)?\s*(insurance|assurance)\b.*$/i, "")
    .replace(/\s+(health|general)$/i, "")
    .trim() || name;
}

const planLabel = (p: { plan_name: string; variant: string }) => `${p.plan_name}${p.variant ? ` (${p.variant})` : ""}`;

/** A need's status as the same shaped mark compare uses: met is a tick, met only by an add-on
 *  is "!", not met is a cross, not clear from the wording is "?". */
const STATUS_TONE: Record<NeedStatus, Tone> = { met: "good", addon: "limit", unmet: "bad", unclear: "unknown" };

export function PlanMatch({ inputs, minSiLakhs }: { inputs: Partial<UserInputs>; minSiLakhs: number }) {
  const { t } = useLanguage();
  const [, setLocation] = useLocation();
  const [data, setData] = useState<MatchResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [showWhy, setShowWhy] = useState(false);

  useEffect(() => {
    let alive = true;
    setData(null);
    setFailed(false);
    (async () => {
      try {
        const res = await apiFetch("/api/agent/plan-match", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answers: inputs, min_si_lakhs: minSiLakhs }),
        });
        if (!res.ok) throw new Error("match");
        const json = await res.json();
        if (alive) setData(json);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => { alive = false; };
  }, [inputs, minSiLakhs]);

  // Cashless hospitals in the client's city, per pick, and one check of the
  // hospital the family uses against every pick's list.
  const city = cityForSearch(inputs.city);
  const counts = useCityCounts(city); // shared, cached: the pick boxes reuse it
  const pickKey = (data?.picks ?? []).map((p) => p.insurer).join("|");
  const held = useMemo(() => {
    const out: string[] = [];
    for (const p of data?.picks ?? []) { const s = insurerSlug(p.insurer); if (s && !out.includes(s)) out.push(s); }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickKey]);
  const { check, run } = useNameCheck(city, held);
  const [familyHospital, setFamilyHospital] = useState("");

  const needLabel = (k: NeedKey) => t(`pmatch.need_${k}`);

  const verdictText = (v: Verdict) => {
    const n = v.needs.length;
    const head = v.met === n && v.addons === 0
      ? t("pmatch.verdict_all", { n })
      : v.met === n
        ? t("pmatch.verdict_addon", { n, a: v.addons })
        : t("pmatch.verdict_partial", { met: v.met, n });
    return v.unclear > 0 ? `${head} · ${t("pmatch.verdict_confirm", { u: v.unclear })}` : head;
  };
  const verdictCls = (v: Verdict) =>
    v.met === v.needs.length && v.addons === 0 && v.unclear === 0
      ? "bg-[#DCFCE7] text-[#14532D]"
      : v.met === v.needs.length
        ? "bg-[#FFEDD5] text-[#7C2D12]"
        : "bg-[#E2E8F0] text-[#1E293B]";

  return (
    <section className="space-y-5" aria-labelledby="pmatch-title">
      {data && data.needs.length > 0 && (
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-[17px] font-bold text-[#0F172A] mr-1">{t("pmatch.needs_h")}</span>
          {data.needs.map((n) => (
            <span key={n.key} className="inline-flex flex-wrap items-center gap-2 rounded-full border border-[#E2E8F0] bg-white py-1.5 pl-1.5 pr-4 text-[15px] font-semibold text-[#0F172A]">
              <span className={`rounded-full px-2.5 py-0.5 text-[14px] font-bold ${n.must ? "bg-[#CCFBF1] text-[#134E4A]" : "bg-[#E2E8F0] text-[#334155]"}`}>
                {n.must ? t("pmatch.must") : t("pmatch.counts")}
              </span>
              {needLabel(n.key)}
              <span className="font-normal text-[#475569]">({n.why})</span>
            </span>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-3xl">
          <h2 id="pmatch-title" className="font-serif text-[28px] sm:text-[32px] font-bold leading-tight text-[#0F172A]">{t("pmatch.title")}</h2>
          <p className="mt-1 text-[16px] text-[#475569]">{t("pmatch.sub")}</p>
        </div>
        {data && (
          <span className="rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-3 py-1 text-[14px] font-bold text-[#134E4A]">
            {data.source === "stars"
              ? t("pmatch.pool_stars", { n: data.stars })
              : data.source === "insurers"
                ? data.insurers.map(shortInsurer).join(" · ")
                : t("pmatch.pool_catalog")}
          </span>
        )}
      </div>

      {failed ? (
        <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[15px] text-red-800">{t("pmatch.failed")}</p>
      ) : !data ? (
        <p className="flex items-center gap-2 text-[15px] text-[#475569]"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t("pmatch.loading")}</p>
      ) : (
        <>
          {data.source === "catalog" && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-[#E2E8F0] bg-white px-5 py-4">
              <div className="min-w-0">
                <p className="text-[16px] font-bold text-[#0F172A]">{t("pmatch.no_insurers_title")}</p>
                <p className="text-[15px] text-[#475569]">{t("pmatch.no_insurers_body")}</p>
              </div>
              <button
                type="button"
                onClick={() => setLocation("/agent/profile")}
                className="min-h-[48px] rounded-xl bg-[#0F766E] px-4 text-[15px] font-bold text-white hover:bg-[#115E59]"
              >
                {t("pmatch.no_insurers_cta")}
              </button>
            </div>
          )}
          {data.source === "stars" && (
            <p className="flex items-center gap-1.5 text-[15px] text-[#475569]">
              <Star className="h-4 w-4 fill-amber-500 text-amber-500" aria-hidden="true" /> {t("pmatch.stars_hint")}
            </p>
          )}
          {data.unmatched.length > 0 && (
            <p className="text-[15px] text-[#475569]">{t("pmatch.unmatched", { names: data.unmatched.join(", ") })}</p>
          )}

          {data.blocked && (
            <div className="rounded-[20px] border border-amber-200 bg-amber-50 px-5 py-4 text-[15px] text-amber-900">
              <p className="flex items-center gap-1.5 font-bold">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" /> {t("pmatch.blocked_title", { need: needLabel(data.blocked.need) })}
              </p>
              {data.blocked.closest && (
                <p className="mt-1">{t("pmatch.blocked_closest", { plan: `${planLabel(data.blocked.closest)}, ${shortInsurer(data.blocked.closest.insurer)}` })}</p>
              )}
              {data.blocked.elsewhere > 0 && <p className="mt-1">{t("pmatch.blocked_elsewhere", { n: data.blocked.elsewhere })}</p>}
            </div>
          )}

          {data.picks.length > 0 && city && counts.state === "ok" && held.length > 0 && (
            <div className="rounded-[20px] border border-[#E2E8F0] bg-white px-5 py-4">
              <NameCheckForm
                title={t("hosp_cmp.family_h")}
                help={t("hosp_cmp.family_help", { city: counts.city })}
                value={familyHospital}
                onChange={setFamilyHospital}
                onRun={() => void run(familyHospital)}
                check={check}
                insurers={data.picks.map((p) => p.insurer)}
                city={counts.city}
              />
            </div>
          )}
          {/* Still loading, a city the lists do not know, or a failed call: said once here. */}
          {data.picks.length > 0 && city && held.length > 0 && counts.state !== "ok" && <CountsStatus city={city} canEditCity={false} />}

          {/* Three across only from xl: beside the portal sidebar a 1024px screen
              leaves each card too narrow for the hospital lines. */}
          {data.picks.length > 0 && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {data.picks.map((p, i) => (
                <article
                  key={p.plan_key}
                  className={`flex flex-col gap-3 rounded-[20px] bg-white p-5 min-w-0 ${i === 0 ? "border-2 border-[#0F766E]" : "border border-[#E2E8F0]"}`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="inline-grid h-8 w-8 flex-shrink-0 place-items-center rounded-full bg-[#0B1120] font-serif text-[15px] font-bold text-white" aria-label={`#${i + 1}`}>{i + 1}</span>
                    <span className="min-w-0 truncate text-[15px] font-semibold text-[#475569]">{shortInsurer(p.insurer)}</span>
                  </div>
                  <h3 className="font-serif text-[22px] font-bold leading-snug text-[#0F172A] break-words">{planLabel(p)}</h3>
                  <span className={`self-start rounded-full px-3 py-1 text-[14px] font-bold ${verdictCls(p)}`}>{verdictText(p)}</span>
                  <ul className="divide-y divide-[#E2E8F0] border-y border-[#E2E8F0]">
                    {p.needs.map((n) => {
                      const tone = STATUS_TONE[n.status];
                      return (
                        <li key={n.key} className="flex items-start gap-3 py-2.5 min-w-0">
                          <span className="mt-0.5"><ToneMark tone={tone} size={26} /></span>
                          <span className="min-w-0">
                            <span className="block text-[15px] text-[#475569]">{needLabel(n.key)}</span>
                            <span className="block text-[16px] font-bold break-words" style={{ color: TONE_STYLE[tone].fg }}>
                              {n.status === "addon" ? `${t("pmatch.addon")}: ` : ""}{n.detail}
                            </span>
                            {n.status === "unclear" && <span className="block text-[14px] text-[#475569]">{t("pmatch.confirm")}</span>}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  {/* Cashless hospitals in the client's city on this pick's list, and the
                      family hospital check. Nothing without a city the lists know, except
                      "no list" for an insurer we hold none for, which is true anywhere. */}
                  {city && (counts.state === "ok" || !insurerSlug(p.insurer)) && (
                    <div className="space-y-2">
                      <p className="text-[14px] font-bold text-[#475569]">{t("hosp_cmp.sec", { city: counts.state === "ok" ? counts.city : city })}</p>
                      <HospitalCountCell insurer={p.insurer} label={shortInsurer(p.insurer)} city={city} />
                      <NameCheckCell check={check} insurer={p.insurer} />
                    </div>
                  )}
                  <p className="mt-auto pt-1 text-[15px] text-[#475569]">
                    {t("pmatch.completeness")} <b className="tabular-nums text-[#0F172A]">{p.completeness}</b>
                  </p>
                </article>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {data.picks.length >= 2 && (
              <button
                type="button"
                onClick={() => setLocation(`/agent/compare?keys=${data.picks.map((p) => encodeURIComponent(p.plan_key)).join(",")}&minSI=${minSiLakhs}`)}
                className="min-h-[48px] inline-flex items-center gap-2 rounded-xl bg-[#0F766E] px-5 text-[16px] font-bold text-white hover:bg-[#115E59]"
              >
                {t("pmatch.compare")} <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            {data.why_not.length > 0 && (
              <button
                type="button"
                aria-expanded={showWhy}
                onClick={() => setShowWhy((s) => !s)}
                className="min-h-[48px] rounded-xl border-[1.5px] border-[#CBD5E1] bg-white px-4 text-[15px] font-bold text-[#0F172A] hover:border-[#0F766E] hover:text-[#0F766E]"
              >
                {showWhy ? t("pmatch.hide") : t("pmatch.why_not", { n: data.why_not.length })}
              </button>
            )}
          </div>

          {showWhy && (
            <ul className="divide-y divide-[#E2E8F0] rounded-[20px] border border-[#E2E8F0] bg-white">
              {data.why_not.map((w) => (
                <li key={w.plan_key} className="grid grid-cols-[minmax(0,1.3fr)_52px] gap-x-3 gap-y-1 px-4 py-3 text-[15px] sm:grid-cols-[minmax(0,1.3fr)_52px_minmax(0,2fr)]">
                  <span className="min-w-0 font-bold text-[#0F172A]">
                    {planLabel(w)}
                    <span className="block text-[14px] font-semibold text-[#475569]">{shortInsurer(w.insurer)}</span>
                  </span>
                  <span className="text-right text-[14px] tabular-nums text-[#475569]">{w.completeness}</span>
                  <span className="col-span-2 min-w-0 text-[#334155] sm:col-span-1">
                    {w.kind === "fail" && w.need
                      ? <><b className="text-[#991B1B]">{t("pmatch.kind_fail", { need: needLabel(w.need.key) })}</b> <span className="text-[#475569]">{w.need.detail}</span></>
                      : w.kind === "same_insurer"
                        ? <><b className="text-[#9A3412]">{t("pmatch.kind_same", { need: w.need ? needLabel(w.need.key) : "" })}</b> {w.need ? <span className="text-[#475569]">{w.need.detail}</span> : null}</>
                        : t("pmatch.kind_lower", { met: w.met, of: w.of })}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <p className="text-[15px] text-[#475569]">{t("pmatch.foot")}</p>
        </>
      )}
    </section>
  );
}
