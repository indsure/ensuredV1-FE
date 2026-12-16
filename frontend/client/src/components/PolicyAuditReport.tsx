import { useState, useEffect, useRef } from "react";
import {
    Shield, CheckCircle2, AlertCircle,
    ChevronDown, ChevronUp, FileText, Printer,
    Clock, Zap, Search, AlertTriangle, Activity,
    Hospital, Baby, Pill, Info, Layers
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import {
    ForensicAuditReport,
    getVerdictColor,
    formatINR,
    calculateEffectiveCoverage,
    getNCARLabel,
    getWaitingPeriodStatus,
    RiskLevel,
    computeUnlockDate,
    computeUnlockDateMonths,
    describeRestoration,
    deriveCoverView,
    isScoredUnderOldRules,
    getBenefitStatus,
    personalWaitState,
    roomRentCapCutsClaims
} from "@shared/policy";
import type { WaitingPeriodView, BenefitView, ClauseSource } from "@shared/policy";
import { cn } from "@/lib/utils";
import { CoverageDiagnostic } from "./CoverageDiagnostic";
import { ClauseSourceButton } from "./ClauseSourceButton";
import { Tooltip } from "@/components/ui/tooltip";
import { getZoneForCity } from "@/lib/data/zones";
import { CALCULATOR_CONFIG } from "@/lib/health-engine-logic";
import { pdf } from '@react-pdf/renderer';
import { PolicyPDFDocument, registerPdfFonts, type PdfMeta } from './PolicyPDFDocument';
import { buildPdfBrand, fileStem, type AdvisorIdentity, type PdfBrand } from "@/lib/pdfBrand";
import { apiFetch } from "@/lib/api";
import { LeadCollectionCTA } from "./LeadCollectionCTA";
import { AdvisorQuestionsCard, type AdvisorConnect } from "./app/AdvisorQuestionsCard";
import { advisorQuestions, gapTopics, seriousFindings, type AdvisorFinding } from "@shared/advisorPrompt";
import { ReportHospitals } from "./hospitals/ReportHospitals";
import { insurerSlug } from "@shared/hospitalMatch";
import { useLanguage } from "@/i18n/LanguageContext";
import { tOr } from "@/i18n";
import { formatPolicyDate, policyTermYears, readPremium } from "@/lib/policyFacts";

/** Plain-English names for the other-cover kinds the audit can return. */
const OTHER_COVER_LABEL: Record<string, string> = {
    super_topup: "Super top-up",
    corporate: "Company / corporate policy",
    ayushman: "Ayushman Bharat (PM-JAY)",
};

/** The breakdown categories carry enum names in the JSON; these are the words a
 *  policyholder actually reads. Keys match audit_score.deductions[].category. */
const DEDUCTION_CATEGORY_LABELS: Record<string, string> = {
    CLAIM_REJECTION: "Rules that cut your payout",
    OOP_EXPOSURE: "Out-of-pocket exposure",
    COVERAGE_GAP: "Coverage quality gap",
    NET_COVER: "Net cover penalty",
};

/** Insurer name -> hospital list slug (shared, unit-tested). */
const insurerSlugFor = insurerSlug;

interface PolicyAuditReportProps {
    data: ForensicAuditReport;
    hideNav?: boolean;
    /** Suppress the "Talk to an advisor" lead-capture CTA + its triggers.
     *  Set for signed-in consumers — we promised them zero lead selling/contact. */
    hideLeadCTA?: boolean;
    /** Policy identity for the downloadable PDF. The audit payload carries no
     *  insurer or plan name, so it has to come from the row that owns the report.
     *  Every field is optional and an absent one is omitted from the document,
     *  never printed as a placeholder. */
    pdfMeta?: PdfMeta;
    /** The advisor handing this report over (advisor portal and advisor share
     *  links). Asked for only at download time. Absent = the IndSure document. */
    pdfAdvisor?: (() => Promise<AdvisorIdentity | null>) | null;
    /** Open "The full picture" sections on load. The advisor portal opens them;
     *  share links and the consumer view show them as tap-to-open headings, so
     *  the four answers come first without anything being removed. */
    detailsOpen?: boolean;
    /** The signed-in consumer's own report only. Adds the "Questions to ask your
     *  advisor" card and reports the serious findings to the page, for its one-time
     *  prompt. Never passed on a share link or in the advisor portal: an advisor's
     *  customer is that advisor's, and is never offered another one. */
    advisorConnect?: AdvisorConnect;
}

function getRiskColor(level: "low" | "medium" | "high") {
    switch (level) {
        case "low": return "text-green-600 bg-green-50 border-green-200";
        case "medium": return "text-amber-600 bg-amber-50 border-amber-200";
        case "high": return "text-red-600 bg-red-50 border-red-200";
    }
}

function getRiskBarWidth(level: "low" | "medium" | "high") {
    switch (level) {
        case "low": return "25%";
        case "medium": return "60%";
        case "high": return "90%";
    }
}

function getRiskBarColor(level: "low" | "medium" | "high") {
    switch (level) {
        case "low": return "bg-green-500";
        case "medium": return "bg-amber-500";
        case "high": return "bg-red-500";
    }
}

function getPortingColor(rec: "yes" | "no" | "consider") {
    switch (rec) {
        case "no": return "text-green-700 bg-green-50 border-green-200";
        case "consider": return "text-amber-700 bg-amber-50 border-amber-200";
        case "yes": return "text-red-700 bg-red-50 border-red-200";
    }
}

function getSimulationVerdictColor(verdict: "COVERED" | "PARTIAL" | "EXPOSED") {
    switch (verdict) {
        case "COVERED": return "text-green-600 bg-green-50 border-green-200";
        case "PARTIAL": return "text-amber-600 bg-amber-50 border-amber-200";
        case "EXPOSED": return "text-red-600 bg-red-50 border-red-200";
    }
}

/**
 * What one bad admission costs today, and what the same admission is likely to
 * cost by the time this family actually needs it.
 *
 * The first number is the one the score is measured against, and it is the same
 * figure the cover calculator starts from: age band times a zone multiplier.
 * Recomputed here rather than read from audit_score.rct, so reports analysed
 * before the table was re-anchored show today's answer rather than the one their
 * run happened to store.
 *
 * The second is that number carried forward at the calculator's own inflation
 * rate and horizon, plus its allowance for a second claim in the same year. It
 * is NOT what the score is measured against, deliberately: penalising a policy
 * today for inflation that has not happened yet would mark almost every family
 * in India as failing, and the score would stop being able to tell a well
 * written policy from a predatory one.
 *
 * Deliberately not scaled by how many lives share the policy. One admission
 * costs what it costs. The risk that a SECOND person is admitted is what the
 * multi-incident allowance below is for, and this policy's own restoration
 * decides how big that allowance needs to be, which is something the calculator
 * has to guess at and this report knows.
 *
 * Neutral by construction: no income, no employer cover, no stated appetite for
 * risk. A cover plan run for this family can land higher once those are known,
 * and the panel says so rather than leaving two numbers to contradict each other.
 */
const WORST_CASE_BY_AGE: Array<[number, number]> = [
    [34, 1400000], [44, 1750000], [54, 2500000],
    [64, 3500000], [74, 4500000], [Infinity, 5000000],
];

function coverOutlook(
    ages: unknown,
    zone: string | null | undefined,
    hasRestoration: boolean,
): { today: number; target: number; years: number } | null {
    const parsed = (Array.isArray(ages) ? ages : [])
        .map((a) => parseInt(String(a).replace(/\D/g, ""), 10))
        .filter((n) => Number.isFinite(n) && n > 0 && n < 120);
    if (!parsed.length) return null;

    // The eldest life drives claim cost, the same rule the score uses.
    const eldest = Math.max(...parsed);
    const cost = WORST_CASE_BY_AGE.find(([maxAge]) => eldest <= maxAge)?.[1];
    const z = (zone || "").toUpperCase();
    const mult = z === "A" ? 1.15 : z === "C" ? 1.0 : z === "B" || z === "D" ? 1.05 : null;
    if (!cost || mult === null) return null;

    const today = Math.round((cost * mult) / 50000) * 50000;
    const { medicalInflationRate: rate, medicalInflationHorizon: years } = CALCULATOR_CONFIG;
    const buffer = hasRestoration
        ? CALCULATOR_CONFIG.multiIncidentBufferWithRestoration
        : CALCULATOR_CONFIG.multiIncidentBufferWithoutRestoration;
    const projected = today * Math.pow(1 + rate, years) * (1 + buffer);

    // To the nearest 5 lakh, which is the step policies are actually sold in.
    // A five-year projection does not deserve rupee precision.
    return { today, target: Math.round(projected / 500000) * 500000, years };
}

/** Tile colour by what the state MEANS, so a new state cannot default to green. */
const BENEFIT_TONE: Record<BenefitView["tone"], string> = {
    good: "text-green-600",
    partial: "text-amber-600",
    bad: "text-slate-500",
    unknown: "text-slate-500",
};

/** Badge colour by what the state MEANS, so a new state cannot default to green. */
const WAITING_TONE: Record<WaitingPeriodView["tone"], string> = {
    bad: "bg-red-100 text-red-700",
    unknown: "bg-amber-100 text-amber-700",
    good: "bg-green-100 text-green-700",
};

/**
 * One row of the Waiting Periods table.
 *
 * Every row used to carry its own copy of this markup, including its own
 * red-or-green ternary, which is how one of them came to paint "Served" green
 * for a benefit the policy does not cover. The colour and the words are decided
 * once, by getWaitingPeriodStatus, and only rendered here.
 */
function WaitingPeriodRow({ title, detail, view, source }: { title: string; detail: string; view: WaitingPeriodView; source?: ClauseSource }) {
    return (
        <li className="text-sm border-b border-blue-100 last:border-0 pb-2">
            <div className="flex justify-between items-center">
                <div>
                    <span className="block font-medium">{title}</span>
                    <span className="text-xs text-[var(--color-text-secondary)]">{view.detail ?? detail}</span>
                </div>
                <div className="flex items-center">
                    <span className={cn("text-xs font-bold px-2 py-1 rounded", WAITING_TONE[view.tone])}>{view.label}</span>
                    {view.note ? <span title={view.note} className="ml-1 text-slate-400 cursor-help">ℹ</span> : null}
                </div>
            </div>
            <ClauseSourceButton source={source} />
        </li>
    );
}

/**
 * Which rule a line of text is about. Used to file the model's key failure
 * points and the score deductions under the answer-3 row they describe, so the
 * same clause is read in one place instead of six. Text that matches no row is
 * never dropped: it is listed under "Also flagged".
 */
const RULE_KEYS: Array<[RegExp, string]> = [
    [/room/i, "room"],
    [/co-?pay/i, "copay"],
    [/deductible/i, "deductible"],
    [/pre-?existing|\bped\b/i, "ped"],
    [/specific|surger/i, "specific"],
    [/sub-?limit|cataract|knee|joint|cardiac/i, "sublimit"],
    [/restor/i, "restoration"],
    [/maternity/i, "maternity"],
    [/critical illness/i, "ci"],
    [/\bopd\b/i, "opd"],
];

function ruleKeyOf(text: string | null | undefined): string {
    const s = String(text ?? "");
    for (const [re, key] of RULE_KEYS) if (re.test(s)) return key;
    return "";
}

type RuleTone = "bad" | "limit" | "good";

interface RuleRow {
    key: string;
    tone: RuleTone;
    title: string;
    body?: string | null;
    amount?: string | null;
    source?: ClauseSource;
    severity?: "high" | "medium" | "low";
    more: { label: string; text: string }[];
}

const RULE_BAR: Record<RuleTone, string> = { bad: "bg-red-500", limit: "bg-amber-500", good: "bg-green-500" };
const RULE_AMOUNT: Record<RuleTone, string> = { bad: "text-red-600", limit: "text-amber-700", good: "text-green-700" };

/** Numbered heading for each of the four answers. */
function AnswerHead({ n, id, title }: { n: string; id: string; title: string }) {
    return (
        <div className="flex items-center gap-3 mb-6">
            <span className="w-8 h-8 rounded-full bg-[var(--color-navy-900)] text-white grid place-items-center text-sm font-bold flex-shrink-0" aria-hidden="true">{n}</span>
            <h2 id={id} className="font-serif text-2xl md:text-3xl text-[var(--color-navy-900)]">{title}</h2>
        </div>
    );
}

export function PolicyAuditReport({ data, hideNav = false, hideLeadCTA = false, pdfMeta, pdfAdvisor, detailsOpen = false, advisorConnect }: PolicyAuditReportProps) {
    // Headings and labels are translated. The findings themselves (the model's text,
    // getRiskItems below and the @shared/policy helpers) are read from an English
    // policy and stay English, which the page says in Hindi mode.
    const { t, locale } = useLanguage();
    const [showDeductions, setShowDeductions] = useState(false);
    const [showLeadForm, setShowLeadForm] = useState(false);
    const leadFormRef = useRef<HTMLDivElement>(null);
    const [openBreakdown, setOpenBreakdown] = useState<Record<string, boolean>>({});
    const auditId = useRef(Math.random().toString(36).substr(2, 9).toUpperCase());

    const [downloading, setDownloading] = useState(false);

    const handleDownload = async () => {
        if (downloading) return;
        setDownloading(true);
        try {
            // Fonts are self-hosted and registered lazily: the ~1.9MB of faces is
            // only fetched when someone actually downloads.
            registerPdfFonts();
            // The advisor's letterhead, when an advisor is handing this over. Any
            // failure here prints today's document rather than failing the download.
            let brand: PdfBrand | null = null;
            if (pdfAdvisor) {
                try {
                    brand = await buildPdfBrand(await pdfAdvisor());
                } catch {
                    brand = null;
                }
            }
            const blob = await pdf(<PolicyPDFDocument data={data} meta={pdfMeta} brand={brand} />).toBlob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            const insuredNames = data.identity?.insured_names ?? [];
            a.download = brand
                ? `${fileStem(insuredNames.join(' ') || pdfMeta?.policyholderName, 'policy')}_policy_report.pdf`
                : `indsure_audit_${insuredNames.join('_').replace(/\s+/g, '_').toLowerCase()}.pdf`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            // Give the browser a tick to start the download before revoking.
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (err) {
            console.error('Report download failed:', err);
            alert(t("rpt.pdf_failed"));
        } finally {
            setDownloading(false);
        }
    };

    const toggleBreakdown = (category: string) => {
        setOpenBreakdown(prev => ({ ...prev, [category]: !prev[category] }));
    };

    const getRiskItems = (auditResult: ForensicAuditReport) => {
        // `key` / `advisorKey` are set where the title must not be keyword-matched
        // (it carries the insured's own condition name); see personalWaitState.
        const items: { issue: string; real_world_claim_impact: string; quantified_oop_risk?: string; severity: "high" | "medium" | "low"; source?: ClauseSource; key?: string; advisorKey?: string }[] = [];

        try {
            const ageStr = auditResult.identity?.ages?.[0]?.toString() || "35";
            const age = parseInt(ageStr, 10) || 35;
            const gender = auditResult.identity?.genders?.[0] || "Unknown";
            const city = auditResult.identity?.city || "";
            const policyZone = auditResult.identity?.assumed_zone || "C";
            const actualZone = getZoneForCity(city) || "C";
            const flags = auditResult.identity?.health_flags || [];

            const copay = auditResult.claim_risk_analysis?.co_payment;
            const roomRent = auditResult.claim_risk_analysis?.room_rent;
            const subLimitsWrapper = auditResult.claim_risk_analysis?.sub_limits;
            const deduct = auditResult.claim_risk_analysis?.deductibles;
            const waiting = auditResult.waiting_period_analysis;
            const supp = auditResult.supplementary_coverage;
            const riders = auditResult.coverage_structure?.riders || [];

            const isZoneA = actualZone === "A";
            const isZoneB = actualZone === "B";
            const zoneContext = isZoneA ? "metro hospitals" : (isZoneB ? "major city hospitals" : "local hospitals");

            if (copay?.exists) {
                const isZoneCopay = copay.conditions?.toLowerCase().includes("zone");
                const ZONE_RANK: Record<string, number> = { A: 1, B: 2, C: 3, D: 4 };
                const isLivingInHigherZone = (ZONE_RANK[actualZone] ?? 3) < (ZONE_RANK[policyZone] ?? 3);

                if (isZoneCopay) {
                    if (isLivingInHigherZone) {
                        items.push({
                            issue: "Zone Mismatch — Extra Costs at Home",
                            real_world_claim_impact: `Your policy is registered as Zone ${policyZone}, but your city (${city || "your city"}) is Zone ${actualZone}. Every hospitalisation here triggers a ${copay.percentage || "mandatory"}% co-payment automatically.`,
                            quantified_oop_risk: `${formatINR(copay.oop_on_5L_claim || 100000)} out of pocket on a ₹5L claim.`,
                            severity: "high",
                            source: copay.source,
                        });
                    } else {
                        items.push({
                            issue: "Zone Upgrade Co-payment",
                            real_world_claim_impact: `Your policy is Zone ${policyZone}. You have full coverage in your city, but if you get treated in a more expensive zone (like a Zone A metro hospital), an ${copay.percentage || "mandatory"}% co-payment applies.`,
                            quantified_oop_risk: `${formatINR(copay.oop_on_5L_claim || 100000)} out of pocket on a ₹5L claim if treated outside your zone.`,
                            severity: "low",
                            source: copay.source,
                        });
                    }
                } else {
                    items.push({
                        issue: "Mandatory Co-payment on Every Claim",
                        real_world_claim_impact: `This policy requires you to pay ${copay.percentage || "a portion"}% of every claim bill regardless of hospital.`,
                        quantified_oop_risk: `${formatINR(copay.oop_on_5L_claim || 50000)} out of pocket on a ₹5L claim.`,
                        severity: copay.percentage && copay.percentage > 10 ? "high" : "medium",
                        source: copay.source,
                    });
                }
            }

            // Only when the cap really triggers a deduction. A room category paid in
            // full was flagged as a penalty right above its own "no room rent cap".
            if (roomRentCapCutsClaims(roomRent)) {
                items.push({
                    issue: "Room Rent Capping Penalty",
                    real_world_claim_impact: roomRent.explanation || "Room rent is capped, leading to proportional deductions on all hospital bills.",
                    quantified_oop_risk: "If your room costs more than this limit, the insurer cuts the entire bill proportionally.",
                    severity: roomRent.risk_level || "high",
                    source: roomRent.source,
                });
            }

            if (subLimitsWrapper?.exists && subLimitsWrapper.categories) {
                subLimitsWrapper.categories.forEach(cat => {
                    const proc = cat.procedure.toLowerCase();
                    let shouldShow = true;
                    let customBody = `${formatINR(cat.limit || 0)} limit per claim/year.`;
                    let customRed = cat.gap ? `Gap: ${formatINR(cat.gap)}` : "High out of pocket expected.";

                    if (proc.includes("cataract")) {
                        if (age < 45) shouldShow = false;
                        else {
                            customBody = `${formatINR(cat.limit || 0)} limit per eye. For bilateral surgery the total cap is ${formatINR((cat.limit || 0) * 2)}. Premium IOL lenses cost ₹20,000–₹40,000 more per eye than this limit.`;
                            customRed = cat.gap ? `Gap: ${formatINR(cat.gap)} per eye for premium lenses.` : "Gap expected for premium lenses.";
                        }
                    } else if (proc.includes("joint") || proc.includes("knee")) {
                        if (age < 50) shouldShow = false;
                    } else if (proc.includes("cardiac") || proc.includes("heart")) {
                        if (age < 40) shouldShow = false;
                    }

                    if (shouldShow) {
                        items.push({
                            issue: `${cat.procedure} Sub-limit`,
                            real_world_claim_impact: customBody,
                            quantified_oop_risk: customRed,
                            severity: cat.severity || "medium",
                            source: subLimitsWrapper.source,
                        });
                    }
                });
            }

            if (deduct && deduct.base_deductible && deduct.base_deductible > 0) {
                items.push({
                    issue: "Base Deductible Applied",
                    real_world_claim_impact: `You must pay the first ${formatINR(deduct.base_deductible)} of your hospital bills every year before the insurer pays anything.`,
                    quantified_oop_risk: deduct.per_claim_impact || `Routine claims below ${formatINR(deduct.base_deductible)} won't be paid.`,
                    severity: "medium",
                    source: deduct.source,
                });
            }

            if (waiting) {
                // Stored is_active_today / months_remaining / end_date are snapshots
                // frozen at analysis time and go stale once the unlock date passes.
                // Re-derive everything from the policy inception date against today —
                // the same logic the Waiting Periods table below uses.
                const inception = auditResult.policy_timeline?.policy_inception_date;
                const liveWaiting = (
                    durationMonths: number | null | undefined,
                    storedActive: boolean | null | undefined,
                    storedEnd: string | null | undefined
                ) => {
                    const endDate = computeUnlockDateMonths(inception ?? null, durationMonths ?? null) || storedEnd || null;
                    const active = endDate ? new Date() < new Date(endDate) : !!storedActive;
                    let monthsLeft: number | null = null;
                    if (active && endDate) {
                        const end = new Date(endDate);
                        const now = new Date();
                        monthsLeft =
                            (end.getUTCFullYear() - now.getUTCFullYear()) * 12 +
                            (end.getUTCMonth() - now.getUTCMonth());
                        if (end.getUTCDate() < now.getUTCDate()) monthsLeft -= 1;
                        monthsLeft = Math.max(1, monthsLeft);
                    }
                    return { active, endDate, monthsLeft };
                };

                const ped = waiting.pre_existing_disease;
                // Only assert a hard PED exclusion when a duration is actually stated;
                // otherwise the table already surfaces "Not stated — verify with insurer".
                if (ped && ped.duration_months != null) {
                    const live = liveWaiting(ped.duration_months, ped.is_active_today, ped.end_date);
                    if (live.active) {
                        items.push({
                            issue: "Pre-Existing Diseases Not Covered",
                            real_world_claim_impact: `${live.monthsLeft ?? "Several"} months remaining before pre-existing conditions are covered.`,
                            quantified_oop_risk: `Claims will be rejected until ${live.endDate || "waiting period ends"}.`,
                            severity: "high",
                            source: ped.source,
                        });
                    }
                }
                if (waiting.specific_diseases) {
                    const live = liveWaiting(waiting.specific_diseases.duration_months, waiting.specific_diseases.is_active_today, waiting.specific_diseases.end_date);
                    if (live.active) {
                        const dlist = waiting.specific_diseases.diseases_covered?.join(", ") || "specific surgeries";
                        items.push({
                            issue: "Specific Surgeries Locked",
                            real_world_claim_impact: `Waiting period active for: ${dlist}.`,
                            quantified_oop_risk: `Claims for these conditions before ${live.endDate || "waiting period ends"} will be rejected.`,
                            severity: "medium",
                            source: waiting.specific_diseases.source,
                        });
                    }
                }
                if (waiting.personal_waiting_periods && waiting.personal_waiting_periods?.length > 0) {
                    waiting.personal_waiting_periods.forEach(pw => {
                        const condition = (typeof pw?.condition === "string" && pw.condition.trim()) || t("rpt.pw_unnamed");
                        // A permanent personal exclusion arrives with a null or 0 duration.
                        // It used to read "Several months remaining", or vanish when the
                        // stored is_active_today was false. Shown always, whatever that says.
                        if (personalWaitState(pw) === "no_end_date") {
                            items.push({
                                issue: t("rpt.pw_nodate_t", { condition }),
                                real_world_claim_impact: t("rpt.pw_nodate_b", { condition }),
                                quantified_oop_risk: t("rpt.pw_nodate_r"),
                                severity: "high",
                                key: "personal",
                                advisorKey: "generic",
                            });
                            return;
                        }
                        const live = liveWaiting(pw.duration_months, pw.is_active_today, pw.end_date);
                        if (live.active) {
                            items.push({
                                issue: t("rpt.pw_timed_t", { condition }),
                                real_world_claim_impact: `${live.monthsLeft ?? "Several"} months remaining before this specific condition is covered.`,
                                quantified_oop_risk: `Claims rejected until ${live.endDate || "waiting period ends"}.`,
                                severity: "high",
                                key: "personal",
                                advisorKey: "generic",
                            });
                        }
                    });
                }
            }

            if (gender.toLowerCase() === "female" && age >= 22 && age <= 42) {
                const mat = supp?.maternity;
                if (!mat || mat.covered === false) {
                    items.push({
                        issue: "Maternity Not Covered",
                        real_world_claim_impact: "This policy does not cover delivery or pregnancy-related hospitalisation.",
                        quantified_oop_risk: `Normal delivery costs ₹50,000–₹1,50,000; C-section ₹1,00,000–₹2,50,000 in ${zoneContext}.`,
                        severity: "medium"
                    });
                } else if (waiting?.maternity) {
                    // Re-derive against today rather than trusting the stale stored flag.
                    const matEnd = computeUnlockDateMonths(auditResult.policy_timeline?.policy_inception_date ?? null, waiting.maternity.duration_months ?? null) || waiting.maternity.end_date || null;
                    const matActive = matEnd ? new Date() < new Date(matEnd) : !!waiting.maternity.is_active_today;
                    if (matActive) {
                        items.push({
                            issue: "Maternity Waiting Period Active",
                            real_world_claim_impact: `${waiting.maternity.months_remaining || "Several"} months remaining before maternity claims are payable.`,
                            quantified_oop_risk: `Planned delivery before ${matEnd || "waiting period ends"} will not be covered.`,
                            severity: "medium",
                            source: waiting.maternity.source,
                        });
                    }
                }
            }

            if (age >= 25 && age <= 55) {
                const hasCI = riders.some(r => r.name.toLowerCase().includes("critical") && r.is_material);
                if (!hasCI) {
                    let flagNote = "";
                    if (flags.some(f => f.toLowerCase().includes("triglycerides") || f.toLowerCase().includes("blood pressure")) && age >= 30) {
                        flagNote = " Your declared health profile increases cardiac risk. A CI cover is especially recommended.";
                    }
                    items.push({
                        issue: "No Critical Illness Cover",
                        real_world_claim_impact: `This policy only reimburses hospital bills. A cancer, heart attack, or stroke diagnosis triggers no lump-sum payout — leaving income loss and long-term treatment costs entirely on you. At age ${age}, this is a material gap.${flagNote}`,
                        quantified_oop_risk: `Recommended: standalone CI cover of ₹25–50 Lakhs.`,
                        severity: "medium"
                    });
                }
            }

            // Two different findings shared one headline. "Too low to be useful"
            // was printed over a policy with NO OPD cover at all, which is not a
            // small amount, it is the absence of one. The body text already
            // branched correctly; only the title lied.
            const opd = supp?.opd;
            const opdLimit = Number(opd?.limit_per_year) || 0;
            const opdAbsent = !opd || opd.covered === false;
            if (opdAbsent || (opdLimit > 0 && opdLimit < 5000)) {
                const visits = Math.floor(opdLimit / 800);
                const visitLabel = visits === 1 ? "visit" : "visits";
                items.push({
                    issue: opdAbsent ? "No OPD Cover" : "OPD Cover Too Low to Be Useful",
                    real_world_claim_impact: opdAbsent
                        ? `This policy does not cover OPD. Routine doctor consultations, diagnostics and medicines are entirely out of pocket.`
                        : `Annual OPD limit of ${formatINR(opdLimit)} covers only ${visits} doctor ${visitLabel} at metro rates. Routine consultations and medicines are mostly out of pocket.`,
                    quantified_oop_risk: "Consider a top-up OPD plan or health wallet.",
                    severity: "low"
                });
            }

        } catch (e) {
        }

        const uniqueItems = Array.from(new Map(items.map(item => [item.issue, item])).values());
        const severityWeight = { high: 3, medium: 2, low: 1 };
        return uniqueItems.sort((a, b) => {
            if (severityWeight[a.severity] !== severityWeight[b.severity]) {
                return severityWeight[b.severity] - severityWeight[a.severity];
            }
            return a.issue.localeCompare(b.issue);
        });
    };

    const dynamicRiskItems = data ? getRiskItems(data) : [];

    // The serious rows the report itself shows: risk items plus the model's red
    // flags, high and medium only. The questions card and the page's one-time
    // prompt both count from this, so "{n} points" matches what is on the page.
    const advisorFindings: AdvisorFinding[] = seriousFindings([
        ...dynamicRiskItems.map((it) => ({ issue: it.issue, severity: it.severity, key: it.advisorKey })),
        ...(data?.benefit_evaluation?.structural_red_flags ?? []).map((f) => ({
            issue: f.flag,
            severity: (f.severity === "high" || f.severity === "medium" ? f.severity : "low") as AdvisorFinding["severity"],
        })),
    ]);
    const advisorCount = new Set(advisorFindings.map((f) => f.issue)).size;
    const advisorTopicKey = gapTopics(advisorFindings).join(",");
    const onAdvisorFindings = advisorConnect?.onFindings;
    useEffect(() => {
        onAdvisorFindings?.(advisorCount, advisorTopicKey ? advisorTopicKey.split(",") : []);
    }, [onAdvisorFindings, advisorCount, advisorTopicKey]);

    const renderDeductionsList = (category: string) => {
        const deductions = data.audit_score?.deductions?.filter(d => d.category === category) || [];
        if (deductions?.length === 0) {
            return <div className="text-sm italic text-slate-500">{t("rpt.no_deductions")}</div>;
        }
        // The model can emit the same clause twice inside one category, which reads
        // as a bug even though the points were counted once. Same dedupe key as
        // getRiskItems above.
        const unique = Array.from(new Map(deductions.map(d => [d.reason, d])).values());
        return (
            <ul className="list-disc space-y-1 ml-4 text-sm text-gray-600">
                {unique.map((d, i) => (
                    <li key={i}>{d.reason}, {t("rpt.pts", { n: Math.abs(d.points) })}</li>
                ))}
            </ul>
        );
    };

    const verdict = data.final_verdict?.label ?? "RISKY";
    const score = data.audit_score?.score ?? 0;
    const simulations = data.claim_simulations ?? [];

    // Every cover figure on this page comes from one derivation, so a report stored
    // under an older prompt version cannot render a recomputed headline beside its
    // stored stack and NCAR. See deriveCoverView.
    const coverView = deriveCoverView(data);
    const hasNcar = typeof coverView.ncar === "number";
    const ncar = coverView.ncar ?? 0;
    const effectiveCoverage = coverView.effectiveCover;
    const restorationNote = describeRestoration(data);

    const realTimePolicyAgeDays = (() => {
        if (!data.policy_timeline?.policy_inception_date) return 0;
        const start = new Date(data.policy_timeline.policy_inception_date);
        const diffMs = Math.abs(Date.now() - start.getTime());
        return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    })();

    const dateLocale = locale === "hi" ? "hi-IN" : "en-IN";
    const policyStart = formatPolicyDate(data.policy_timeline?.policy_inception_date, dateLocale);
    const policyEnd = formatPolicyDate(data.policy_timeline?.policy_expiry_date, dateLocale);
    const policyTerm = policyTermYears(data.policy_timeline?.policy_tenure_years);
    const premium = readPremium(data.premium);
    const premiumEvery = (() => {
        if (!premium) return null;
        switch (premium.frequency) {
            case "annual": return t("rpt.prem_annual");
            case "half_yearly": return t("rpt.prem_half");
            case "quarterly": return t("rpt.prem_quarter");
            case "monthly": return t("rpt.prem_month");
            // One payment for a one-year policy is an annual premium; "paid once"
            // read as if no renewal premium would ever fall due.
            case "single": return policyTerm && policyTerm > 1 ? t("rpt.prem_term", { n: policyTerm }) : policyTerm === 1 ? t("rpt.prem_annual") : t("rpt.prem_once");
            default: return null;
        }
    })();

    const portingRec = data.recommendations?.should_port_to_better_policy;
    // Other cover uploaded with this policy. Absent on every pre-feature report.
    const otherCover = data.other_cover ?? [];

    // The insurer for the cashless block. The model's reading comes first. The
    // regex pre-pass (pdfMeta) cannot tell the issuer from a previous insurer in a
    // portability table, so it is dropped when it names that previous insurer.
    const hospInsurer = (() => {
        if (data.identity?.insurer_name) return insurerSlugFor(data.identity.insurer_name);
        const fromMeta = insurerSlugFor(pdfMeta?.insurer);
        const prev = insurerSlugFor(data.identity?.previous_insurer);
        return fromMeta && fromMeta !== prev ? fromMeta : null;
    })();
    // When that block cannot show (insurer or city not in our lists), the policy's
    // own count, if the model read a real number, stays in the network card.
    const [hospBlockShown, setHospBlockShown] = useState(false);
    const rawZoneCount = data.network_limitations?.hospital_count_in_zone;
    const zoneCount =
        typeof rawZoneCount === "number"
            ? rawZoneCount.toLocaleString("en-IN")
            : typeof rawZoneCount === "string" && /\d/.test(rawZoneCount) && rawZoneCount.length <= 20
                ? rawZoneCount.trim()
                : null;
    const coverStack = data.cover_stack;


    // Answer 3. Every finding the old "Coverage overview", "Key failure points"
    // and deduction table carried, filed under the rule it describes.
    const claimRules = (() => {
        const rows: RuleRow[] = [];
        dynamicRiskItems.forEach((it) => rows.push({
            // A personal row's title holds the condition name, which must not pick
            // up another clause's verified quote ("pre-existing ..." took the PED one).
            key: it.key ?? ruleKeyOf(it.issue),
            tone: it.severity === "high" ? "bad" : "limit",
            title: it.issue,
            body: it.real_world_claim_impact,
            amount: it.quantified_oop_risk ?? null,
            source: it.source,
            more: [],
        }));
        (data.benefit_evaluation?.structural_red_flags ?? []).forEach((f) => rows.push({
            key: "redflag",
            tone: f.severity === "low" ? "limit" : "bad",
            title: f.flag,
            body: f.why_it_is_dangerous,
            severity: f.severity,
            more: [],
        }));
        (data.benefit_evaluation?.what_actually_works ?? []).forEach((w) => rows.push({
            // Keyed like the problem rows, so a good clause ("No room rent cap")
            // finds the same verified quote a bad one would.
            key: ruleKeyOf(w.benefit) || ruleKeyOf(w.why_it_matters_in_claim) || "works",
            tone: "good",
            title: w.benefit,
            body: w.why_it_matters_in_claim,
            amount: w.quantified_value ?? null,
            more: [],
        }));
        // A row the model wrote has no quote of its own; give it the verified
        // quote stored on the clause it is about. Only server-verified quotes
        // are ever stored, so nothing unverified can appear this way.
        const quoteByKey: Record<string, ClauseSource | undefined> = {
            room: data.claim_risk_analysis?.room_rent?.source,
            copay: data.claim_risk_analysis?.co_payment?.source,
            sublimit: data.claim_risk_analysis?.sub_limits?.source,
            deductible: data.claim_risk_analysis?.deductibles?.source,
            ped: data.waiting_period_analysis?.pre_existing_disease?.source,
            specific: data.waiting_period_analysis?.specific_diseases?.source,
            maternity: data.waiting_period_analysis?.maternity?.source,
            restoration: data.coverage_structure?.restoration?.source,
        };
        rows.forEach((r) => { if (!r.source && quoteByKey[r.key]) r.source = quoteByKey[r.key]; });
        const rowFor = (text: string) => {
            const k = ruleKeyOf(text);
            return k ? rows.find((r) => r.key === k && r.tone !== "good") ?? null : null;
        };
        const leftover: string[] = [];
        (data.final_verdict?.key_failure_points ?? []).forEach((fp) => {
            const r = rowFor(fp);
            if (r) r.more.push({ label: t("rpt.mi_failure"), text: fp });
            else leftover.push(fp);
        });
        const seen = new Set<string>();
        (data.audit_score?.deductions ?? []).forEach((d) => {
            if (!d?.reason || seen.has(d.reason)) return;
            seen.add(d.reason);
            const r = rowFor(d.reason);
            if (!r) return; // still listed in the deduction table under The full picture
            const cat = tOr(t, `rpt.cat_${d.category}`, DEDUCTION_CATEGORY_LABELS[d.category] ?? d.category);
            r.more.push({ label: t("rpt.mi_score"), text: `${cat}: ${d.reason}, ${t("rpt.pts", { n: Math.abs(d.points) })}` });
        });
        const order: Record<RuleTone, number> = { bad: 0, limit: 1, good: 2 };
        rows.sort((a, b) => order[a.tone] - order[b.tone]);
        return { rows, leftover };
    })();

    const [scoreOpen, setScoreOpen] = useState(detailsOpen);
    const [policyOpen, setPolicyOpen] = useState(detailsOpen);


    return (
        <div className={`font-sans text-[var(--color-navy-900)] ${!hideNav ? 'min-h-screen bg-[var(--color-cream-main)] pb-20' : 'bg-transparent'}`}>
            {!hideNav && <Header />}

            <main className={`max-w-5xl mx-auto ${!hideNav ? 'pt-32 px-6 print:pt-10 print:px-8' : 'pt-4 px-2'}`}>

                {/* TOP BAR */}
                <div className="flex justify-between items-center mb-8 print:hidden">
                    <div className="text-sm text-[var(--color-text-secondary)] font-mono">
                        {t("rpt.audit_id", { id: auditId.current })}
                    </div>
                    <Button variant="ghost" size="sm" onClick={handleDownload} disabled={downloading} className="hover:bg-[var(--color-cream-dark)]">
                        <Printer className="w-4 h-4 mr-2" /> {downloading ? t("rpt.preparing") : t("rpt.download")}
                    </Button>
                </div>

                {(data as any).__corrected_on && (
                    <p className="mb-8 rounded-lg border border-[var(--color-border-light)] bg-white px-4 py-3 text-sm text-[var(--color-text-secondary)]">
                        {t("book.corrected_note", { date: String((data as any).__corrected_on).split("-").reverse().join("-") })}
                    </p>
                )}
                {locale === "hi" && (
                    <p className="mb-8 rounded-lg border border-[var(--color-border-light)] bg-white px-4 py-3 text-sm text-[var(--color-text-secondary)] print:hidden">
                        {t("rpt.english_note")}
                    </p>
                )}

                {/* ANSWER 1. Is this policy good enough?
                    Verdict and score side by side, then the policy's facts in a full
                    3 x 2 grid, then what is good and what we could not read, together.
                    Nothing from the old header is gone: policy age is the line under
                    "Covered since", NCAR and its label are in the score working under
                    The full picture, and the coverage-stress check is in the link row. */}
                <section aria-labelledby="ans-1" className="mb-16">
                    <AnswerHead n="1" id="ans-1" title={t("rpt.q1")} />

                    <div className="flex flex-wrap items-center gap-3 mb-6">
                        <span className={cn(
                            "inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-bold uppercase tracking-widest border",
                            verdict === "SAFE" ? "bg-green-50 text-green-700 border-green-200" :
                                verdict === "BORDERLINE" ? "bg-amber-50 text-amber-700 border-amber-200" :
                                    "bg-red-50 text-red-700 border-red-200"
                        )}>
                            {verdict === "SAFE" && <CheckCircle2 className="w-4 h-4" />}
                            {verdict === "BORDERLINE" && <AlertTriangle className="w-4 h-4" />}
                            {verdict === "RISKY" && <AlertCircle className="w-4 h-4" />}
                            {t("rpt.verdict", {
                                label: verdict === "SAFE" ? t("rpt.v_safe") :
                                    verdict === "BORDERLINE" ? t("rpt.v_borderline") :
                                        t("rpt.v_risky"),
                            })}
                        </span>
                        <span className="inline-flex items-baseline gap-1.5 rounded-full border border-[var(--color-border-light)] bg-white px-4 py-1">
                            <span className={cn(
                                "font-serif text-2xl leading-none",
                                verdict === "SAFE" ? "text-[var(--color-green-primary)]" : verdict === "RISKY" ? "text-red-600" : "text-amber-600"
                            )}>{score}</span>
                            <span className="text-sm text-slate-500">/ 100</span>
                            {data.audit_score?.bucket_label && (
                                <span className="text-sm font-semibold text-[var(--color-navy-900)]">· {data.audit_score.bucket_label}</span>
                            )}
                        </span>
                    </div>
                    {isScoredUnderOldRules(data) && (
                        <p className="-mt-3 mb-6 text-sm text-amber-800">
                            {t("rpt.old_rules", { when: data.engine?.scored_at ? ` (${data.engine.scored_at})` : "" })}
                        </p>
                    )}

                    <div className="mb-8 max-w-4xl">
                        <h1 className="text-3xl md:text-4xl font-serif text-[var(--color-navy-900)] mb-4 leading-tight">
                            {data.final_verdict?.summary}
                        </h1>
                        <p className="text-lg text-[var(--color-text-secondary)] font-medium">
                            {data.final_verdict?.will_this_policy_protect_in_real_claim}
                        </p>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-6 border-t border-[var(--color-border-light)] pt-6">
                        <div>
                            <div className="text-sm text-[var(--color-text-secondary)] uppercase tracking-wider mb-1">{t("rpt.insured")}</div>
                            <div className="font-semibold text-lg">{data.identity?.insured_names?.join(", ")}</div>
                        </div>
                        <div>
                            <div className="text-sm text-[var(--color-text-secondary)] uppercase tracking-wider mb-1">{t("rpt.cover_per_stay")}</div>
                            <div className="font-semibold text-lg font-mono text-[var(--color-green-primary)]">
                                {formatINR(effectiveCoverage)}
                            </div>
                            {hasNcar && (
                                <div className="text-sm text-[var(--color-text-secondary)]">{t("rpt.ncar_short", { pct: Math.round(ncar * 100) })}</div>
                            )}
                        </div>
                        {premium && (
                            <div>
                                <div className="text-sm text-[var(--color-text-secondary)] uppercase tracking-wider mb-1">{t("rpt.premium")}</div>
                                {/* Exact, never abbreviated: this is the figure on the schedule. */}
                                <div className="font-semibold text-lg font-mono">₹{premium.amount.toLocaleString("en-IN")}</div>
                                {(premiumEvery || premium.gst_included != null) && (
                                    <div className="text-sm text-[var(--color-text-secondary)]">
                                        {[
                                            premiumEvery,
                                            premium.gst_included === true ? t("rpt.prem_gst_in") : premium.gst_included === false ? t("rpt.prem_gst_out") : null,
                                        ].filter(Boolean).join(", ")}
                                    </div>
                                )}
                            </div>
                        )}
                        {/* Each date is shown only when the policy states it: a missing
                            row reads as missing data, a dash would read as a value. */}
                        {policyStart && (
                            <div>
                                <div className="text-sm text-[var(--color-text-secondary)] uppercase tracking-wider mb-1">{t("rpt.covered_since")}</div>
                                <div className="font-semibold text-lg">{policyStart}</div>
                                <div className="text-sm text-[var(--color-text-secondary)]">
                                    {realTimePolicyAgeDays > 365
                                        ? t("rpt.years", { n: (realTimePolicyAgeDays / 365).toFixed(1) })
                                        : t("rpt.days", { n: realTimePolicyAgeDays })}
                                </div>
                            </div>
                        )}
                        {policyEnd && (
                            <div>
                                <div className="text-sm text-[var(--color-text-secondary)] uppercase tracking-wider mb-1">{t("rpt.policy_end")}</div>
                                <div className="font-semibold text-lg">{policyEnd}</div>
                            </div>
                        )}
                        {policyTerm != null && (
                            <div>
                                <div className="text-sm text-[var(--color-text-secondary)] uppercase tracking-wider mb-1">{t("rpt.policy_term")}</div>
                                <div className="font-semibold text-lg">
                                    {policyTerm === 1 ? t("rpt.term_one") : t("rpt.term_many", { n: policyTerm })}
                                </div>
                            </div>
                        )}
                        {!policyStart && (
                            <div>
                                <div className="text-sm text-[var(--color-text-secondary)] uppercase tracking-wider mb-1">{t("rpt.policy_age")}</div>
                                <div className="font-semibold text-lg">
                                    {realTimePolicyAgeDays > 365
                                        ? t("rpt.years", { n: (realTimePolicyAgeDays / 365).toFixed(1) })
                                        : t("rpt.days", { n: realTimePolicyAgeDays })}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* What is good and what we could not read, side by side in one stack. */}
                    <div className="mt-6 space-y-3">
                        {restorationNote && (
                            <div className={cn(
                                "flex items-start gap-3 rounded-lg px-4 py-3",
                                data.coverage_structure?.restoration?.same_illness_covered === true ? "bg-green-50" : "bg-white border border-[var(--color-border-light)]"
                            )}>
                                <CheckCircle2 className={cn(
                                    "w-5 h-5 mt-0.5 flex-shrink-0",
                                    data.coverage_structure?.restoration?.same_illness_covered === true ? "text-green-600" : "text-slate-400"
                                )} aria-hidden="true" />
                                <div className="min-w-0">
                                    <p className="text-sm text-[var(--color-navy-900)]">{restorationNote}</p>
                                    <ClauseSourceButton source={data.coverage_structure?.restoration?.source} />
                                </div>
                            </div>
                        )}
                        {(() => {
                            // What we could not read, said plainly; shown only when something is missing.
                            const scheduleOnly = data.data_quality?.wording_source === "schedule_only";
                            const missing = (data.data_quality?.missing_critical_fields ?? [])
                                .filter((f): f is string => typeof f === "string" && f.trim() !== "")
                                .map((f) => f.replace(/_/g, " ").trim())
                                .slice(0, 4);
                            if (!scheduleOnly && missing.length === 0) return null;
                            return (
                                <div className="flex items-start gap-3 rounded-lg bg-[#FFFBEB] px-4 py-3">
                                    <AlertTriangle className="w-5 h-5 mt-0.5 flex-shrink-0 text-[#B45309]" aria-hidden="true" />
                                    <div className="min-w-0">
                                        {scheduleOnly && (
                                            <p className="text-sm text-[var(--color-navy-900)]">{t("rpt.dq_schedule_only")}</p>
                                        )}
                                        {missing.length > 0 && (
                                            <p className={`text-sm text-[var(--color-navy-900)]${scheduleOnly ? " mt-2" : ""}`}>
                                                <span className="font-semibold">{t("rpt.dq_missing")}</span> {missing.join(", ")}
                                            </p>
                                        )}
                                    </div>
                                </div>
                            );
                        })()}
                        {/* A number that changed under the reader's feet has to say so.
                            Older reports counted a restoration tranche inside this
                            figure; they are re-derived on read, not rewritten. */}
                        {coverView.restated && (
                            <p className="text-sm text-[var(--color-text-secondary)]">{t("rpt.restated")}</p>
                        )}
                    </div>

                    <div className="mt-6 flex flex-wrap items-center gap-x-8 gap-y-2">
                        <a
                            href="#score-detail"
                            onClick={() => setScoreOpen(true)}
                            className="inline-flex min-h-[44px] items-center text-sm font-semibold text-[var(--color-teal-700)] underline underline-offset-2"
                        >
                            {t("rpt.score_how_link")} ↓
                        </a>
                        <CoverageDiagnostic report={data} effectiveCoverage={effectiveCoverage || 0} />
                    </div>
                </section>

                {/* ANSWER 2. What would a claim cost? Simulations, cover reach, other cover. */}
                <section aria-labelledby="ans-2" className="mb-16">
                    <AnswerHead n="2" id="ans-2" title={t("rpt.q2")} />
                {/* 4. CLAIM SIMULATIONS */}
                {simulations?.length > 0 && (
                    <section className="mb-16">
                        <div className="flex items-center gap-3 mb-6">
                            <Activity className="w-6 h-6 text-[var(--color-teal-600)]" />
                            <h3 className="font-serif text-2xl text-[var(--color-navy-900)]">{t("rpt.simulations")}</h3>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            {simulations.map((sim, i) => (
                                <div key={i} className="bg-white border border-[var(--color-border-light)] rounded-lg p-6 shadow-sm">
                                    <div className="flex justify-between items-center mb-4">
                                        <div className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)]">
                                            {sim.scenario}
                                        </div>
                                        <span className={cn(
                                            "text-xs font-bold uppercase px-2 py-0.5 rounded border",
                                            getSimulationVerdictColor(sim.verdict)
                                        )}>{tOr(t, `rpt.sim_${sim.verdict}`, sim.verdict)}</span>
                                    </div>
                                    <div className="space-y-3">
                                        <div className="flex justify-between">
                                            <span className="text-sm">{t("rpt.total_bill")}</span>
                                            <span className="font-mono font-bold text-slate-600">{'₹' + (sim.total_bill || 0)?.toLocaleString('en-IN')}</span>
                                        </div>
                                        <div className="flex justify-between">
                                            <span className="text-sm">{t("rpt.insurer_pays")}</span>
                                            <span className="font-mono font-bold text-green-600">{'₹' + (sim.insurer_pays || 0)?.toLocaleString('en-IN')}</span>
                                        </div>
                                        <div className="flex justify-between">
                                            <span className="text-sm">{t("rpt.you_pay")}</span>
                                            <span className="font-mono font-bold text-amber-600">{'₹' + ((sim.total_bill || 0) - (sim.insurer_pays || 0))?.toLocaleString('en-IN')}</span>
                                        </div>
                                        <div className="h-px bg-slate-200 my-2" />
                                        <div className="flex justify-between text-xs text-[var(--color-text-secondary)]">
                                            <span>{t("rpt.oop_ratio")}</span>
                                            <span className="font-mono">{((sim.oop_ratio || 0) * 100).toFixed(1)}%</span>
                                        </div>
                                        {sim.explanation && (
                                            <p className="text-xs text-slate-500 mt-2 leading-relaxed border-t border-slate-100 pt-2">
                                                {sim.explanation}
                                            </p>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </section>
                )}
                {/* 2b. COVER AGAINST ONE SERIOUS ADMISSION, today and in five years.
                    One bar instead of two boxes of sentences: the policy's cover is
                    the fill, today's cost and the five-year cost are markers, so the
                    gap is visible before anything is read. Every sentence the two
                    boxes carried is still here, under the figures. The first marker
                    is what the score is measured against; the second is shown, not
                    scored. Other cover the family uploaded is drawn on the same bar,
                    so it is never stated twice. */}
                {(() => {
                    const outlook = coverOutlook(
                        data.identity?.ages,
                        data.identity?.assumed_zone,
                        data.coverage_structure?.restoration?.exists === true,
                    );
                    const held = coverView.effectiveCover;
                    if (!outlook || typeof held !== "number" || held <= 0) return null;

                    const pctToday = Math.round((held / outlook.today) * 100);
                    const pctTarget = Math.round((held / outlook.target) * 100);
                    const shortToday = outlook.today - held;
                    const shortLater = outlook.target - held;
                    const combined =
                        otherCover.length > 0 && typeof coverView.stack?.combined === "number" && coverView.stack.combined > held
                            ? coverView.stack.combined
                            : null;
                    const max = Math.max(outlook.target, outlook.today, held, combined ?? 0);
                    const pct = (v: number) => Math.min(100, (v / max) * 100);
                    // Labels near the right edge hang left of their marker so they stay inside the card.
                    const anchorAt = (v: number) => (pct(v) > 80 ? "-translate-x-full" : pct(v) < 12 ? "" : "-translate-x-1/2");
                    const toneOf = (short: number, share: number) =>
                        short <= 0 ? "text-green-700" : share < 50 ? "text-red-600" : "text-amber-700";

                    return (
                        <section className="mb-16" aria-labelledby="cover-reach">
                            <div className="bg-white border border-[var(--color-border-light)] rounded-lg p-5 md:p-7 shadow-sm">
                                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                                    <h3 id="cover-reach" className="font-serif text-2xl text-[var(--color-navy-900)]">{t("rpt.how_far")}</h3>
                                    <span className="text-sm text-[var(--color-text-secondary)]">{t("rpt.reach_cover", { amount: formatINR(held) })}</span>
                                </div>

                                {/* The bar. Labels sit above (today) and below (five years) so they never collide. */}
                                <div className="relative mt-12 mb-14" aria-hidden="true">
                                    <div className="relative h-4 w-full rounded-full bg-[var(--color-cream-dark)] overflow-hidden">
                                        {combined !== null && (
                                            <div className="absolute inset-y-0 left-0 rounded-full bg-[var(--color-teal-200)]" style={{ width: `${pct(combined)}%` }} />
                                        )}
                                        <div className="absolute inset-y-0 left-0 rounded-full bg-[var(--color-teal-600)]" style={{ width: `${pct(held)}%` }} />
                                    </div>
                                    <div className="absolute -top-2 h-8 w-0.5 bg-[var(--color-navy-900)]" style={{ left: `${pct(outlook.today)}%` }} />
                                    <div className={cn("absolute -top-9 whitespace-nowrap text-sm font-semibold text-[var(--color-navy-900)]", anchorAt(outlook.today))} style={{ left: `${pct(outlook.today)}%` }}>
                                        {t("rpt.reach_today_mk")} {formatINR(outlook.today)}
                                    </div>
                                    <div className="absolute -top-2 h-8 w-0.5 bg-slate-400" style={{ left: `calc(${pct(outlook.target)}% - 2px)` }} />
                                    <div className={cn("absolute top-8 whitespace-nowrap text-sm font-semibold text-[var(--color-text-secondary)]", anchorAt(outlook.target))} style={{ left: `${pct(outlook.target)}%` }}>
                                        {t("rpt.reach_later_mk", { n: outlook.years })} {formatINR(outlook.target)}
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                    <div>
                                        <div className="text-sm font-bold uppercase tracking-wider text-[var(--color-text-muted)]">{t("rpt.admission_today")}</div>
                                        <div className={cn("mt-1 text-xl font-bold", toneOf(shortToday, pctToday))}>
                                            {shortToday > 0 ? t("rpt.reach_short", { amount: formatINR(shortToday) }) : t("rpt.reach_met")}
                                        </div>
                                        <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
                                            {t("rpt.covers_pct", { held: formatINR(held), pct: pctToday })}{" "}
                                            {shortToday > 0
                                                ? t("rpt.leaves_short", { short: formatINR(shortToday) })
                                                : t("rpt.met_in_full")}
                                        </p>
                                    </div>
                                    <div>
                                        <div className="text-sm font-bold uppercase tracking-wider text-[var(--color-text-muted)]">{t("rpt.admission_later", { n: outlook.years })}</div>
                                        <div className={cn("mt-1 text-xl font-bold", toneOf(shortLater, pctTarget))}>
                                            {shortLater > 0 ? t("rpt.reach_short", { amount: formatINR(shortLater) }) : t("rpt.reach_met")}
                                        </div>
                                        <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
                                            {t("rpt.later_d", { pct: pctTarget, rate: Math.round(CALCULATOR_CONFIG.medicalInflationRate * 100) })}
                                        </p>
                                    </div>
                                </div>

                                {combined !== null && (
                                    <p className="mt-5 text-sm text-[var(--color-navy-900)]">
                                        {t("rpt.reach_with_other", { amount: formatINR(combined) })}
                                    </p>
                                )}

                                <p className="mt-5 pt-4 border-t border-[var(--color-border-light)] text-sm text-[var(--color-text-muted)]">
                                    {t("rpt.how_far_d")} {t("rpt.assume_nothing")}
                                </p>
                            </div>
                        </section>
                    );
                })()}
                {/* 3b. OTHER COVER HELD + TOTAL STACK.
                       Only rendered when other cover was uploaded with the policy —
                       every report produced before this feature simply has none. */}
                {(otherCover.length > 0 || (coverStack?.where_the_stack_still_breaks?.length ?? 0) > 0) && (
                    <section className="mb-16">
                        <div className="flex items-center gap-3 mb-2">
                            <Layers className="w-6 h-6 text-[var(--color-teal-600)]" />
                            <h3 className="font-serif text-2xl text-[var(--color-navy-900)]">{t("rpt.other_cover")}</h3>
                        </div>
                        <p className="text-sm text-[var(--color-text-muted)] mb-6">
                            {t("rpt.other_cover_d")}
                        </p>

                        {/* Total across the stack — deliberately styled as a fact panel,
                            not a score, so it never reads as a competing verdict. */}
                        {coverView.stack && (
                            <div className="bg-white border border-[var(--color-border-light)] rounded-lg p-6 shadow-sm mb-6">
                                <div className="flex flex-wrap items-end justify-between gap-4">
                                    <div>
                                        <div className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)]">
                                            {t("rpt.usable_all")}
                                        </div>
                                        <div className="mt-1 text-3xl font-bold text-[var(--color-navy-900)]">
                                            {formatINR(coverView.stack.combined)}
                                        </div>
                                        {typeof coverView.stack.required === "number" && (
                                            <div className="mt-1 text-sm text-[var(--color-text-muted)]">
                                                {t("rpt.against", { amount: formatINR(coverView.stack.required) })}
                                                {typeof coverView.stack.ratio === "number" && `, ${Math.round(coverView.stack.ratio * 100)}%`}
                                            </div>
                                        )}
                                    </div>
                                    {coverView.stack.verdict !== "unclear" && (
                                        <span className={cn(
                                            "text-xs font-bold uppercase px-3 py-1 rounded border",
                                            coverView.stack.verdict === "ADEQUATE"
                                                ? "border-green-300 bg-green-50 text-green-700"
                                                : coverView.stack.verdict === "THIN"
                                                ? "border-amber-300 bg-amber-50 text-amber-700"
                                                : "border-red-300 bg-red-50 text-red-700"
                                        )}>{tOr(t, `rpt.stack_${coverView.stack.verdict}`, coverView.stack.verdict)}</span>
                                    )}
                                </div>

                                {coverView.stack.remarks && (
                                    <p className="mt-4 text-sm text-[var(--color-navy-900)]">{coverView.stack.remarks}</p>
                                )}

                                {(coverView.stack.counted.length > 0 || coverView.stack.excluded.length > 0) && (
                                    <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                                        {coverView.stack.counted.length > 0 && (
                                            <div>
                                                <div className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)] mb-1">
                                                    {t("rpt.counted")}
                                                </div>
                                                <ul className="space-y-1">
                                                    {coverView.stack.counted.map((c, i) => (
                                                        <li key={i} className="text-sm text-[var(--color-navy-900)]">• {c}</li>
                                                    ))}
                                                </ul>
                                            </div>
                                        )}
                                        {coverView.stack.excluded.length > 0 && (
                                            <div>
                                                <div className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)] mb-1">
                                                    {t("rpt.not_counted")}
                                                </div>
                                                <ul className="space-y-1">
                                                    {coverView.stack.excluded.map((c, i) => (
                                                        <li key={i} className="text-sm text-slate-600">• {c}</li>
                                                    ))}
                                                </ul>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {coverStack?.where_the_stack_still_breaks && coverStack.where_the_stack_still_breaks.length > 0 && (
                                    <div className="mt-4 border-t border-[var(--color-border-light)] pt-4">
                                        <div className="text-xs font-bold uppercase tracking-wider text-red-700 mb-1">
                                            {t("rpt.still_breaks")}
                                        </div>
                                        <ul className="space-y-1">
                                            {coverStack.where_the_stack_still_breaks.map((c, i) => (
                                                <li key={i} className="text-sm text-[var(--color-navy-900)]">• {c}</li>
                                            ))}
                                        </ul>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            {otherCover.map((cover, i) => (
                                <div key={i} className="bg-white border border-[var(--color-border-light)] rounded-lg p-6 shadow-sm">
                                    <div className="flex justify-between items-start gap-3 mb-4">
                                        <div className="min-w-0">
                                            <div className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)]">
                                                {tOr(t, `rpt.oc_${cover.kind}`, OTHER_COVER_LABEL[cover.kind] ?? cover.kind)}
                                            </div>
                                            <div className="mt-1 font-semibold text-[var(--color-navy-900)] break-words">
                                                {[cover.insurer, cover.plan_name].filter(Boolean).join(" · ") || t("rpt.details_not_stated")}
                                            </div>
                                        </div>
                                        {/* A cover can be usable today and still be left out of the
                                            total (employer cover ends with the job) — the card must
                                            say so, or only the "Not counted" list would reveal it. */}
                                        {cover.usable_today === false ? (
                                            <span className="flex-shrink-0 text-xs font-bold uppercase px-2 py-0.5 rounded border border-amber-300 bg-amber-50 text-amber-700">
                                                {t("rpt.not_usable")}
                                            </span>
                                        ) : cover.counted_in_total === false ? (
                                            <span className="flex-shrink-0 text-xs font-bold uppercase px-2 py-0.5 rounded border border-slate-300 bg-slate-50 text-slate-600">
                                                {t("rpt.not_in_total")}
                                            </span>
                                        ) : null}
                                    </div>

                                    <div className="space-y-2">
                                        {typeof cover.sum_insured === "number" && (
                                            <div className="flex justify-between">
                                                <span className="text-sm">{t("rpt.sum_insured")}</span>
                                                <span className="font-mono font-bold text-slate-600">{formatINR(cover.sum_insured)}</span>
                                            </div>
                                        )}
                                        {/* A group policy has no deductible; the model returns 0
                                            rather than null, and "Deductible ₹0" reads as a finding. */}
                                        {typeof cover.deductible === "number" && cover.deductible > 0 && (
                                            <div className="flex justify-between">
                                                <span className="text-sm">{t("rpt.deductible")}</span>
                                                <span className="font-mono font-bold text-slate-600">{formatINR(cover.deductible)}</span>
                                            </div>
                                        )}
                                    </div>

                                    {cover.own_limits && cover.own_limits.length > 0 && (
                                        <div className="mt-4">
                                            <div className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)] mb-1">
                                                {t("rpt.own_limits")}
                                            </div>
                                            <ul className="space-y-1">
                                                {cover.own_limits.map((l, j) => (
                                                    <li key={j} className="text-sm text-[var(--color-navy-900)]">• {l}</li>
                                                ))}
                                            </ul>
                                        </div>
                                    )}

                                    {cover.dependency_risk && (
                                        <div className="mt-4 rounded border border-amber-200 bg-amber-50 p-3">
                                            <div className="text-xs font-bold uppercase tracking-wider text-amber-800 mb-1">
                                                {t("rpt.take_away")}
                                            </div>
                                            <p className="text-sm text-amber-900">{cover.dependency_risk}</p>
                                        </div>
                                    )}

                                    {cover.what_it_does_not_solve && (
                                        <p className="mt-3 text-sm text-slate-600">
                                            <span className="font-semibold">{t("rpt.does_not_fix")} </span>
                                            {cover.what_it_does_not_solve}
                                        </p>
                                    )}
                                </div>
                            ))}
                        </div>
                    </section>
                )}
                </section>

                {/* ANSWER 3. What could cut a claim? */}
                <section aria-labelledby="ans-3" className="mb-16">
                    <AnswerHead n="3" id="ans-3" title={t("rpt.q3")} />

                    {claimRules.rows.length === 0 ? (
                        <p className="text-sm text-slate-500 italic">{t("rpt.no_cost_risks")}</p>
                    ) : (
                        <ul className="space-y-3">
                            {claimRules.rows.map((r, i) => (
                                <li key={i} className="rounded-lg border border-[var(--color-border-light)] bg-white">
                                    <div className="grid grid-cols-[4px_minmax(0,1fr)] md:grid-cols-[4px_minmax(0,1fr)_minmax(0,13rem)] gap-x-4 gap-y-1 p-4">
                                        <span className={cn("row-span-2 md:row-span-1 rounded-full self-stretch", RULE_BAR[r.tone])} aria-hidden="true" />
                                        <div className="min-w-0">
                                            <div className="font-semibold text-[var(--color-navy-900)]">
                                                {r.title}
                                                {r.severity && (
                                                    <span className={cn("ml-2 align-middle text-xs font-bold uppercase px-2 py-0.5 rounded border", getRiskColor(r.severity))}>
                                                        {tOr(t, `rpt.sev_${r.severity}`, r.severity)}
                                                    </span>
                                                )}
                                            </div>
                                            {r.body && <p className="mt-1 text-sm text-[var(--color-text-secondary)] leading-relaxed">{r.body}</p>}
                                            <ClauseSourceButton source={r.source} />
                                            {r.more.length > 0 && (
                                                <details className="group mt-2">
                                                    <summary className="inline-flex min-h-[44px] cursor-pointer list-none items-center gap-1.5 rounded-full border border-[var(--color-border-medium)] bg-white px-3 text-sm font-medium text-[var(--color-navy-900)] [&::-webkit-details-marker]:hidden">
                                                        {t("rpt.more_on_this")}
                                                        <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />
                                                    </summary>
                                                    <dl className="mt-2 space-y-2 rounded-lg bg-[var(--color-cream-100)] px-4 py-3">
                                                        {r.more.map((m, j) => (
                                                            <div key={j} className="grid gap-0.5 md:grid-cols-[10rem_minmax(0,1fr)] md:gap-3">
                                                                <dt className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-secondary)] pt-0.5">{m.label}</dt>
                                                                <dd className="text-sm text-[var(--color-navy-900)]">{m.text}</dd>
                                                            </div>
                                                        ))}
                                                    </dl>
                                                </details>
                                            )}
                                        </div>
                                        {r.amount && (
                                            <span className={cn("col-start-2 md:col-start-auto text-sm font-semibold md:text-right", RULE_AMOUNT[r.tone])}>{r.amount}</span>
                                        )}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                    {claimRules.leftover.length > 0 && (
                        <div className="mt-6 rounded-lg border border-[var(--color-border-light)] bg-white p-5">
                            <h3 className="text-sm font-bold uppercase tracking-wider text-[var(--color-text-secondary)] mb-3">{t("rpt.also_flagged")}</h3>
                            <ul className="space-y-2">
                                {claimRules.leftover.map((fp, i) => (
                                    <li key={i} className="text-sm text-[var(--color-navy-900)] flex items-start gap-2">
                                        <AlertTriangle className="w-4 h-4 text-red-400 mt-0.5 flex-shrink-0" aria-hidden="true" />
                                        <span>{fp}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                </section>

                {/* ANSWER 4. What should we do? */}
                <section aria-labelledby="ans-4" className="mb-16">
                    <AnswerHead n="4" id="ans-4" title={t("rpt.q4")} />
                {/* 7. RECOMMENDATIONS */}
                {data.recommendations && (
                    <section className="mb-16">
                        <div className="flex items-center gap-3 mb-6">
                            <Zap className="w-6 h-6 text-amber-500" />
                            <h3 className="font-serif text-2xl text-[var(--color-navy-900)]">{t("rpt.recs")}</h3>
                        </div>

                        {data.recommendations.critical_actions?.length > 0 && (
                            <div className="border border-red-100 bg-red-50/30 p-6 rounded-lg mb-6">
                                <div className="text-sm font-bold uppercase tracking-wider text-red-700 mb-4 flex items-center gap-2">
                                    <AlertCircle className="w-4 h-4" /> {t("rpt.critical")}
                                </div>
                                <ul className="space-y-4">
                                    {data.recommendations.critical_actions.map((action, i) => (
                                        <li key={i} className="border-l-2 border-red-300 pl-3">
                                            <span className="font-medium block text-sm">{action.action}</span>
                                            <span className="text-xs text-slate-600">{action.reason}</span>
                                            {action.oop_risk_if_ignored && (
                                                <span className="text-xs text-red-500 font-mono block mt-0.5">
                                                    {t("rpt.risk_ignored", { risk: action.oop_risk_if_ignored })}
                                                </span>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}

                        {portingRec && (
                            <div className={cn(
                                "border p-6 rounded-lg mb-6",
                                portingRec.recommendation === "yes" ? "bg-red-50 border-red-200" :
                                    portingRec.recommendation === "consider" ? "bg-amber-50 border-amber-200" :
                                        "bg-green-50 border-green-200"
                            )}>
                                <div className="flex items-center gap-2 mb-3">
                                    <div className="text-sm font-bold uppercase tracking-wider text-[var(--color-navy-900)]">{t("rpt.port_q")}</div>
                                    <span className={cn(
                                        "text-xs font-bold px-2 py-0.5 rounded-full",
                                        portingRec.recommendation === "yes" ? "bg-red-100 text-red-700" :
                                            portingRec.recommendation === "consider" ? "bg-amber-100 text-amber-700" :
                                                "bg-green-100 text-green-700"
                                    )}>
                                        {portingRec.recommendation === "yes" ? t("rpt.badge_yes") :
                                            portingRec.recommendation === "consider" ? t("rpt.badge_consider") :
                                                t("rpt.badge_no")}
                                    </span>
                                </div>
                                <p className="text-sm">{portingRec.reason}</p>
                                {portingRec.what_to_look_for?.length > 0 && (
                                    <ul className="mt-3 space-y-1">
                                        {portingRec.what_to_look_for.map((item, i) => (
                                            <li key={i} className="text-xs flex items-start gap-2">
                                                <CheckCircle2 className="w-3 h-3 mt-0.5 flex-shrink-0" />
                                                <span>{item}</span>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                                {portingRec.recommendation === "consider" && !hideLeadCTA && (
                                    <>
                                        <div className="h-px bg-amber-200/50 my-4" />
                                        <Button 
                                            variant="outline" 
                                            className="w-full border-amber-400 text-amber-700 hover:bg-amber-50 hover:text-amber-800" 
                                            onClick={() => {
                                                setShowLeadForm(true);
                                                setTimeout(() => {
                                                    leadFormRef.current?.scrollIntoView({ 
                                                        behavior: 'smooth', 
                                                        block: 'start' 
                                                    });
                                                }, 100);
                                            }}
                                        >
                                            {t("rpt.talk_cta")}
                                        </Button>
                                    </>
                                )}
                                {portingRec.recommendation === "yes" && !hideLeadCTA && (
                                    <>
                                        <div className="h-px bg-red-200/50 my-4" />
                                        <Button 
                                            className="w-full bg-red-600 text-white hover:bg-red-700" 
                                            onClick={() => {
                                                setShowLeadForm(true);
                                                setTimeout(() => {
                                                    leadFormRef.current?.scrollIntoView({ 
                                                        behavior: 'smooth', 
                                                        block: 'start' 
                                                    });
                                                }, 100);
                                            }}
                                        >
                                            {t("rpt.better_cta")}
                                        </Button>
                                    </>
                                )}
                            </div>
                        )}

                        {(data.recommendations.medium_priority?.length > 0 || data.recommendations.low_priority?.length > 0) && (
                            <div className="bg-white border border-[var(--color-border-light)] p-6 rounded-lg">
                                <div className="text-sm font-bold uppercase tracking-wider text-slate-600 mb-4 flex items-center gap-2">
                                    <Info className="w-4 h-4" /> {t("rpt.other_recs")}
                                </div>
                                <ul className="space-y-3">
                                    {[...data.recommendations.medium_priority ?? [], ...data.recommendations.low_priority ?? []].map((item, i) => (
                                        <li key={i} className="text-sm border-l-2 border-slate-300 pl-3">
                                            <span className="font-medium block">{item.action}</span>
                                            <span className="text-xs text-slate-500">{item.reason}</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </section>
                )}
                {advisorConnect && advisorFindings.length > 0 && (
                    <AdvisorQuestionsCard
                        questions={advisorQuestions(advisorFindings)}
                        connect={advisorConnect}
                    />
                )}
                {/* 7.5 LEAD COLLECTION CTA */}
                {!hideLeadCTA && showLeadForm && portingRec && (
                    <section ref={leadFormRef} className="mb-16 scroll-mt-24">
                        <LeadCollectionCTA 
                            policyData={{
                                insured_names: data.identity?.insured_names,
                                city: data.identity?.city ?? undefined,
                            }}
                            isOpen={showLeadForm}
                            onClose={() => setShowLeadForm(false)}
                            variant={portingRec.recommendation === "yes" ? "yes" : "consider"}
                        />
                    </section>
                )}
                </section>

                {/* THE FULL PICTURE. Everything else, unchanged, one tap away. */}
                <section aria-labelledby="ans-full" className="mb-16">
                    <AnswerHead n="+" id="ans-full" title={t("rpt.q_full")} />

                    <details
                        id="score-detail"
                        open={scoreOpen}
                        onToggle={(e) => setScoreOpen((e.currentTarget as HTMLDetailsElement).open)}
                        className="group mb-4 rounded-lg border border-[var(--color-border-light)] bg-white scroll-mt-24"
                    >
                        <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 [&::-webkit-details-marker]:hidden">
                            <span>
                                <span className="block font-serif text-xl text-[var(--color-navy-900)]">{t("rpt.full_score")}</span>
                                <span className="block text-sm text-[var(--color-text-secondary)]">{t("rpt.full_score_d")}</span>
                            </span>
                            <ChevronDown className="h-5 w-5 flex-shrink-0 text-slate-500 transition-transform group-open:rotate-180" aria-hidden="true" />
                        </summary>
                        <div className="px-3 pb-4 md:px-5">
                {/* 2. SCORECARD + SCORE BREAKDOWN */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-8 mb-16">

                    <div className="md:col-span-4 bg-white border border-[var(--color-border-light)] rounded-xl p-8 flex flex-col justify-center items-center text-center shadow-sm relative overflow-hidden">
                        <div className={cn(
                            "absolute inset-0 opacity-5",
                            verdict === "SAFE" ? "bg-green-500" :
                                verdict === "RISKY" ? "bg-red-500" : "bg-amber-500"
                        )} />
                        <span className="text-xs font-bold uppercase tracking-widest text-[var(--color-text-muted)] mb-2">{t("rpt.audit_score")}</span>
                        <div className={cn(
                            "text-8xl font-serif leading-none mb-2",
                            verdict === "SAFE" ? "text-[var(--color-green-primary)]" :
                                verdict === "RISKY" ? "text-red-600" : "text-amber-600"
                        )}>
                            {score}<span className="text-3xl text-slate-400"> / 100</span>
                        </div>
                        {data.audit_score?.bucket_label && (
                            <div className="text-sm font-medium text-[var(--color-text-secondary)] mb-3">
                                {data.audit_score.bucket_label}
                            </div>
                        )}
                        {hasNcar && (
                        <div className="text-xs text-[var(--color-text-secondary)] mb-3">
                            NCAR: <span className="font-mono font-bold">{ncar.toFixed(2)}×</span>
                            {", "}<span className="italic">{getNCARLabel(ncar)}</span>
                            <div className="text-xs text-slate-500 mt-1">
                                {t("rpt.ncar_meaning", { x: ncar.toFixed(2) })}
                            </div>
                        </div>
                        )}
                        {/* A score is only meaningful against the rules that produced it.
                            These rules have changed twice, and a stored report goes on
                            displaying its original number for ever, so a reader comparing
                            two reports can be comparing two different questions without
                            being told. Say it on the score itself, where the number is. */}
                        {isScoredUnderOldRules(data) && (
                            <div className="mb-3 mx-auto max-w-[220px] rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                                {t("rpt.old_rules", { when: data.engine?.scored_at ? ` (${data.engine.scored_at})` : "" })}
                            </div>
                        )}
                        <div className="text-xs text-[var(--color-text-secondary)] max-w-[220px] leading-relaxed mx-auto space-y-1">
                            <p>{(data.audit_score?.deductions?.length ?? 0) === 1 ? t("rpt.clauses_one") : t("rpt.clauses_many", { n: data.audit_score?.deductions?.length ?? 0 })}</p>
                            <p>{t("rpt.clauses_read")}</p>
                            <p>{t("rpt.server_wins")}</p>
                            {data.audit_score?.raw_score && data.audit_score.raw_score !== score && (
                                <p className="text-xs text-slate-400 mt-2">
                                    {t("rpt.raw_score", { raw: data.audit_score.raw_score, score })}
                                </p>
                            )}
                        </div>
                    </div>

                    {data.audit_score?.breakdown && (
                        <div className="md:col-span-8 bg-white border border-[var(--color-border-light)] rounded-xl p-8 shadow-sm">
                            <h3 className="font-serif text-lg text-[var(--color-navy-900)] mb-6">{t("rpt.cost_title")}</h3>
                            <div className="space-y-5">

                                <div className="group cursor-pointer" onClick={() => toggleBreakdown('CLAIM_REJECTION')}>
                                    <div className="flex justify-between text-sm mb-2">
                                        <span className="font-medium">
                                            {t("rpt.cat_CLAIM_REJECTION")}
                                            <span title={t("rpt.tip_rejection")} className="ml-1 text-slate-400 cursor-help">ℹ</span>
                                        </span>
                                        <span className="text-xs font-mono text-slate-500 flex items-center gap-1 transition-colors group-hover:text-[var(--color-navy-900)]">
                                            {t("rpt.pts_of", { n: Math.abs((data.audit_score.breakdown.claim_rejection_risk ?? 0)), max: 30 })}
                                            <ChevronDown className={cn("w-4 h-4 transition-transform text-slate-400 group-hover:text-[var(--color-navy-900)]", openBreakdown['CLAIM_REJECTION'] && "rotate-180")} />
                                        </span>
                                    </div>
                                    <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                                        <div className="h-full bg-red-400 rounded-full transition-all" style={{ width: `${((data.audit_score.breakdown.claim_rejection_risk ?? 0) / 30) * 100}%` }} />
                                    </div>
                                    {openBreakdown['CLAIM_REJECTION'] && (
                                        <div className="overflow-hidden">
                                            <div className="mt-3 bg-slate-50 pl-4 pr-3 py-3 rounded">
                                                {renderDeductionsList('CLAIM_REJECTION')}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                <div className="group cursor-pointer" onClick={() => toggleBreakdown('OOP_EXPOSURE')}>
                                    <div className="flex justify-between text-sm mb-2">
                                        <span className="font-medium">
                                            {t("rpt.cat_OOP_EXPOSURE")}
                                            <span title={t("rpt.tip_oop")} className="ml-1 text-slate-400 cursor-help">ℹ</span>
                                        </span>
                                        <span className="text-xs font-mono text-slate-500 flex items-center gap-1 transition-colors group-hover:text-[var(--color-navy-900)]">
                                            {t("rpt.pts_of", { n: Math.abs((data.audit_score.breakdown.oop_exposure ?? 0)), max: 30 })}
                                            <ChevronDown className={cn("w-4 h-4 transition-transform text-slate-400 group-hover:text-[var(--color-navy-900)]", openBreakdown['OOP_EXPOSURE'] && "rotate-180")} />
                                        </span>
                                    </div>
                                    <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                                        <div className="h-full bg-amber-400 rounded-full transition-all" style={{ width: `${((data.audit_score.breakdown.oop_exposure ?? 0) / 30) * 100}%` }} />
                                    </div>
                                    {openBreakdown['OOP_EXPOSURE'] && (
                                        <div className="overflow-hidden">
                                            <div className="mt-3 bg-slate-50 pl-4 pr-3 py-3 rounded">
                                                {renderDeductionsList('OOP_EXPOSURE')}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                <div className="group cursor-pointer" onClick={() => toggleBreakdown('COVERAGE_GAP')}>
                                    <div className="flex justify-between text-sm mb-2">
                                        <span className="font-medium">
                                            {t("rpt.cat_COVERAGE_GAP")}
                                            <span title={t("rpt.tip_gap")} className="ml-1 text-slate-400 cursor-help">ℹ</span>
                                        </span>
                                        <span className="text-xs font-mono text-slate-500 flex items-center gap-1 transition-colors group-hover:text-[var(--color-navy-900)]">
                                            {t("rpt.pts_of", { n: Math.abs((data.audit_score.breakdown.coverage_quality_gap ?? 0)), max: 20 })}
                                            <ChevronDown className={cn("w-4 h-4 transition-transform text-slate-400 group-hover:text-[var(--color-navy-900)]", openBreakdown['COVERAGE_GAP'] && "rotate-180")} />
                                        </span>
                                    </div>
                                    <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                                        <div className="h-full bg-blue-400 rounded-full transition-all" style={{ width: `${((data.audit_score.breakdown.coverage_quality_gap ?? 0) / 20) * 100}%` }} />
                                    </div>
                                    {openBreakdown['COVERAGE_GAP'] && (
                                        <div className="overflow-hidden">
                                            <div className="mt-3 bg-slate-50 pl-4 pr-3 py-3 rounded">
                                                {renderDeductionsList('COVERAGE_GAP')}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                <div className="group cursor-pointer" onClick={() => toggleBreakdown('NET_COVER')}>
                                    <div className="flex justify-between text-sm mb-2">
                                        <span className="font-medium">
                                            {t("rpt.cat_NET_COVER")}
                                            <span title={t("rpt.tip_net")} className="ml-1 text-slate-400 cursor-help">ℹ</span>
                                        </span>
                                        <span className="text-xs font-mono text-slate-500 flex items-center gap-1 transition-colors group-hover:text-[var(--color-navy-900)]">
                                            {t("rpt.pts_of", { n: Math.abs((data.audit_score.breakdown.net_cover_penalty ?? 0)), max: 60 })}
                                            <ChevronDown className={cn("w-4 h-4 transition-transform text-slate-400 group-hover:text-[var(--color-navy-900)]", openBreakdown['NET_COVER'] && "rotate-180")} />
                                        </span>
                                    </div>
                                    <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                                        <div className="h-full bg-slate-400 rounded-full transition-all" style={{ width: `${Math.min(Math.abs((data.audit_score.breakdown.net_cover_penalty ?? 0)) / 60 * 100, 100)}%` }} />
                                    </div>
                                    {openBreakdown['NET_COVER'] && (
                                        <div className="overflow-hidden">
                                            <div className="mt-3 bg-slate-50 pl-4 pr-3 py-3 rounded">
                                                {renderDeductionsList('NET_COVER')}
                                            </div>
                                        </div>
                                    )}
                                </div>

                            </div>
                            <p className="mt-6 pt-4 border-t border-[var(--color-border-light)] text-xs text-[var(--color-text-muted)] leading-relaxed">
                                {t("rpt.overlap_note")}
                            </p>
                        </div>
                    )}
                </div>
                {/* 8. SCORE DEDUCTIONS */}
                {data.audit_score?.deductions?.length > 0 && (
                    <section className="mb-16">
                        <button onClick={() => setShowDeductions(!showDeductions)} className="flex items-center gap-3 mb-4 w-full text-left group">
                            <FileText className="w-5 h-5 text-slate-400" />
                            <span className="font-serif text-lg text-slate-500 group-hover:text-[var(--color-navy-900)] transition-colors">
                                {t("rpt.deductions_btn", { n: data.audit_score.deductions?.length ?? 0 })}
                            </span>
                            {showDeductions ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                        </button>

                        {showDeductions && (
                            <div className="overflow-hidden">
                                <div className="bg-white border border-[var(--color-border-light)] rounded-lg overflow-hidden">
                                    <table className="table-cards w-full text-sm">
                                        <thead>
                                            <tr className="bg-slate-50 text-left text-xs uppercase tracking-wider text-slate-500">
                                                <th className="px-4 py-3">{t("rpt.th_category")}</th>
                                                <th className="px-4 py-3">{t("rpt.th_severity")}</th>
                                                <th className="px-4 py-3">{t("rpt.th_points")}</th>
                                                <th className="px-4 py-3">{t("rpt.th_reason")}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {data.audit_score.deductions.map((entry, i) => (
                                                <tr key={i} className="border-t border-slate-100 hover:bg-slate-50/50">
                                                    <td className="px-4 py-3" data-label={t("rpt.th_category")} data-cell="title">
                                                        <span className="text-xs bg-slate-100 px-2 py-0.5 rounded">{tOr(t, `rpt.cat_${entry.category}`, DEDUCTION_CATEGORY_LABELS[entry.category] ?? entry.category)}</span>
                                                    </td>
                                                    <td className="px-4 py-3" data-label={t("rpt.th_severity")}>
                                                        <span className={cn("text-xs font-bold uppercase px-2 py-0.5 rounded border", getRiskColor(entry.severity))}>
                                                            {tOr(t, `rpt.sev_${entry.severity}`, entry.severity)}
                                                        </span>
                                                    </td>
                                                    <td className="px-4 py-3 font-mono font-bold text-red-600" data-label={t("rpt.th_points")}>{entry.points}</td>
                                                    <td className="px-4 py-3 text-slate-600 text-xs leading-relaxed" data-label={t("rpt.th_reason")} data-cell="stack">{entry.reason}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}
                    </section>
                )}
                        </div>
                    </details>


                    <details
                        id="policy-detail"
                        open={policyOpen}
                        onToggle={(e) => setPolicyOpen((e.currentTarget as HTMLDetailsElement).open)}
                        className="group mb-4 rounded-lg border border-[var(--color-border-light)] bg-white scroll-mt-24"
                    >
                        <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 [&::-webkit-details-marker]:hidden">
                            <span>
                                <span className="block font-serif text-xl text-[var(--color-navy-900)]">{t("rpt.full_details")}</span>
                                <span className="block text-sm text-[var(--color-text-secondary)]">{t("rpt.full_details_d")}</span>
                            </span>
                            <ChevronDown className="h-5 w-5 flex-shrink-0 text-slate-500 transition-transform group-open:rotate-180" aria-hidden="true" />
                        </summary>
                        <div className="px-3 pb-4 md:px-5">
                {/* 6. EXTRACTED POLICY DETAILS */}
                <section className="mb-16">
                    <div className="flex items-center gap-3 mb-6">
                        <Activity className="w-6 h-6 text-[var(--color-teal-600)]" />
                        <h3 className="font-serif text-2xl text-[var(--color-navy-900)]">{t("rpt.extracted")}</h3>
                    </div>

                    <div className="space-y-4">

                        {/* A. FINANCIAL LIMITS */}
                        <div className="bg-white border border-[var(--color-border-light)] rounded-lg overflow-hidden">
                            <div className="p-4 bg-[var(--color-cream-light)] border-b border-[var(--color-border-light)] flex justify-between items-center">
                                <span className="font-bold text-sm uppercase tracking-wider text-[var(--color-navy-900)]">{t("rpt.fin_limits")}</span>
                                <Shield className="w-4 h-4 text-[var(--color-text-muted)]" />
                            </div>
                            <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-8">
                                <div>
                                    <div className="flex justify-between mb-1">
                                        <span className="text-sm font-medium">{t("rpt.room_rent")}</span>
                                        <span className={cn("text-xs font-bold uppercase", data.claim_risk_analysis?.room_rent?.risk_level === "low" ? "text-green-600" : "text-red-600")}>
                                            {data.claim_risk_analysis?.room_rent?.limit_value || t("rpt.no_limit")}
                                        </span>
                                    </div>
                                    <p className="text-xs text-[var(--color-text-secondary)]">
                                        {data.claim_risk_analysis?.room_rent?.limit_type === "none"
                                            ? t("rpt.no_room_cap")
                                            : t("rpt.limit_type", { type: data.claim_risk_analysis?.room_rent?.limit_type ?? t("rpt.unknown") })}
                                    </p>
                                    {data.claim_risk_analysis?.room_rent?.explanation && (
                                        <p className="text-xs text-slate-400 mt-1 italic">{data.claim_risk_analysis.room_rent.explanation}</p>
                                    )}
                                    <ClauseSourceButton source={data.claim_risk_analysis?.room_rent?.source} />
                                </div>
                                <div>
                                    <div className="flex justify-between mb-1">
                                        <span className="text-sm font-medium">{t("rpt.copay")}</span>
                                        <span className={cn("text-xs font-bold uppercase", data.claim_risk_analysis?.co_payment?.risk_level === "low" ? "text-green-600" : "text-red-600")}>
                                            {data.claim_risk_analysis?.co_payment?.exists
                                                ? `${data.claim_risk_analysis.co_payment.percentage ?? 0}%`
                                                : "0%"}
                                        </span>
                                    </div>
                                    <p className="text-xs text-[var(--color-text-secondary)]">
                                        {data.claim_risk_analysis?.co_payment?.exists
                                            ? t("rpt.applies_to", { what: data.claim_risk_analysis?.co_payment?.applies_to ?? t("rpt.unknown") })
                                            : t("rpt.no_copay")}
                                    </p>
                                    {data.claim_risk_analysis?.co_payment?.oop_on_5L_claim != null && (
                                        <p className="text-xs text-red-500 font-mono mt-1">
                                            {t("rpt.oop_5l", { amount: formatINR(data.claim_risk_analysis.co_payment.oop_on_5L_claim) })}
                                        </p>
                                    )}
                                    <ClauseSourceButton source={data.claim_risk_analysis?.co_payment?.source} />
                                </div>
                            </div>
                        </div>

                        {/* B. SUPPLEMENTARY BENEFITS */}
                        <div className="bg-white border border-[var(--color-border-light)] rounded-lg overflow-hidden">
                            <div className="p-4 bg-[var(--color-cream-light)] border-b border-[var(--color-border-light)] flex justify-between items-center">
                                <span className="font-bold text-sm uppercase tracking-wider text-[var(--color-navy-900)]">{t("rpt.supp")}</span>
                                <Pill className="w-4 h-4 text-[var(--color-text-muted)]" />
                            </div>
                            {/* Every tile used to be a bare `covered` boolean rendered as one
                                of two words, which discarded the utility grading and the remark
                                sitting beside it in the same object. A policy whose only
                                outpatient benefit was a video consultation read OPD Cover:
                                Covered, in green, next to the model's own note that physical
                                OPD, diagnostics and pharmacy were all excluded. */}
                            <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
                                {(() => {
                                    const supp = data.supplementary_coverage;
                                    return [
                                        { label: t("rpt.b_opd"), view: getBenefitStatus({ ...supp?.opd, utility: supp?.opd?.utility }) },
                                        { label: t("rpt.b_modern"), view: getBenefitStatus({ ...supp?.modern_treatments }) },
                                        { label: t("rpt.b_consumables"), view: getBenefitStatus({ ...supp?.consumables, coverageType: supp?.consumables?.coverage_type }) },
                                        { label: t("rpt.b_ambulance"), view: getBenefitStatus({ ...supp?.ambulance }) },
                                        { label: t("rpt.b_daycare"), view: getBenefitStatus({ ...supp?.day_care_procedures }) },
                                        { label: t("rpt.b_maternity"), view: getBenefitStatus({ ...supp?.maternity, utility: supp?.maternity?.utility }) },
                                    ].map((item, i) => (
                                        <div key={i} className="p-3 bg-slate-50 rounded text-center">
                                            <div className="text-xs uppercase text-[var(--color-text-muted)] mb-1">{item.label}</div>
                                            <div className={cn("font-bold", BENEFIT_TONE[item.view.tone])}>
                                                {item.view.label}
                                            </div>
                                            {item.view.detail && (
                                                <p className="mt-1 text-sm leading-snug text-[var(--color-text-secondary)]">
                                                    {item.view.detail}
                                                </p>
                                            )}
                                        </div>
                                    ));
                                })()}
                            </div>
                        </div>

                        {/* C. WAITING PERIODS */}
                        <div className="bg-white border border-blue-100 rounded-lg overflow-hidden">
                            <div className="p-4 bg-blue-50/50 border-b border-blue-100 flex justify-between items-center">
                                <span className="font-bold text-sm uppercase tracking-wider text-[var(--color-navy-900)]">{t("rpt.waiting")}</span>
                                <Clock className="w-4 h-4 text-blue-500" />
                            </div>
                            <div className="p-6">
                                <ul className="space-y-3">

                                    {(() => {
                                        const wp = data.waiting_period_analysis?.initial_waiting_period;
                                        if (!wp) return null;
                                        const endDate = computeUnlockDate(data.policy_timeline?.policy_inception_date, wp.duration_days);
                                        const view = getWaitingPeriodStatus({
                                            duration: wp.duration_days,
                                            isActive: endDate ? new Date() < new Date(endDate) : !!wp.is_active_today,
                                            endDate,
                                        });
                                        return <WaitingPeriodRow title={t("rpt.wp_initial")} detail={t("rpt.n_days", { n: wp.duration_days ?? "" })} view={view} source={wp.source} />;
                                    })()}

                                    {(() => {
                                        const wp = data.waiting_period_analysis?.pre_existing_disease;
                                        if (!wp) return null;
                                        const endDate = computeUnlockDateMonths(data.policy_timeline?.policy_inception_date, wp.duration_months);
                                        let view = getWaitingPeriodStatus({
                                            duration: wp.duration_months,
                                            isActive: endDate ? new Date() < new Date(endDate) : wp.is_active_today ?? false,
                                            monthsRemaining: wp.months_remaining,
                                            endDate,
                                        });
                                        // Derived from the specific-illness period rather than stated in its own
                                        // right. The number is usable, but it is not a reading, so it must not
                                        // be shown with the confidence of one.
                                        if (wp.stated === false && view.status !== "not_stated") {
                                            view = {
                                                ...view,
                                                label: `≈ ${view.label}`,
                                                tone: "unknown",
                                                note: t("rpt.ped_estimated"),
                                            };
                                        }
                                        const detail = `${t("rpt.n_months", { n: wp.duration_months ?? "" })}${wp.stated === false ? t("rpt.est_from_specific") : ""}`;
                                        return <WaitingPeriodRow title={t("rpt.wp_ped")} detail={detail} view={view} source={wp.source} />;
                                    })()}

                                    {(() => {
                                        const wp = data.waiting_period_analysis?.specific_diseases;
                                        if (!wp) return null;
                                        const endDate = computeUnlockDateMonths(data.policy_timeline?.policy_inception_date, wp.duration_months);
                                        const view = getWaitingPeriodStatus({
                                            duration: wp.duration_months,
                                            isActive: endDate ? new Date() < new Date(endDate) : !!wp.is_active_today,
                                            endDate,
                                        });
                                        const named = wp.diseases_covered?.length
                                            ? `: ${wp.diseases_covered.slice(0, 3).join(", ")}${wp.diseases_covered.length > 3 ? "…" : ""}`
                                            : "";
                                        return <WaitingPeriodRow title={t("rpt.wp_specific")} detail={`${t("rpt.n_months", { n: wp.duration_months ?? "" })}${named}`} view={view} source={wp.source} />;
                                    })()}

                                    {data.waiting_period_analysis?.personal_waiting_periods?.map((wp, i) => {
                                        const condition = (typeof wp?.condition === "string" && wp.condition.trim()) || t("rpt.pw_unnamed");
                                        // null / 0 is how a permanent personal exclusion arrives. It read
                                        // "Not stated" for null and a green "No waiting period" for 0.
                                        if (personalWaitState(wp) === "no_end_date") {
                                            const view: WaitingPeriodView = {
                                                status: "no_end_date",
                                                label: t("rpt.pw_nodate_label"),
                                                tone: "bad",
                                                note: t("rpt.pw_nodate_b", { condition }),
                                                detail: t("rpt.pw_nodate_d"),
                                            };
                                            return <WaitingPeriodRow key={i} title={condition} detail="" view={view} />;
                                        }
                                        const months = typeof wp.duration_months === "number" && wp.duration_months > 0 ? wp.duration_months : null;
                                        const endDate =
                                            computeUnlockDateMonths(data.policy_timeline?.policy_inception_date, months) ||
                                            (typeof wp.end_date === "string" ? wp.end_date : null);
                                        const view = getWaitingPeriodStatus({
                                            // A timed row with no duration still has a date or months left to
                                            // count from. getWaitingPeriodStatus reads the duration only to rule
                                            // out "not stated" and "none", which personalWaitState already did.
                                            duration: months ?? 1,
                                            isActive: endDate ? new Date() < new Date(endDate) : !!wp.is_active_today,
                                            monthsRemaining: wp.months_remaining,
                                            endDate,
                                        });
                                        return <WaitingPeriodRow key={i} title={condition} detail={months ? t("rpt.n_months", { n: months }) : ""} view={view} />;
                                    })}

                                    {data.waiting_period_analysis?.maternity?.relevant && (() => {
                                        const wp = data.waiting_period_analysis.maternity;
                                        // `relevant` is an audience filter: it says maternity matters to this
                                        // family, not that the policy carries a maternity waiting period. Reading
                                        // it as the second is what put a green tick beside Maternity on a policy
                                        // that does not cover maternity at all.
                                        const endDate = computeUnlockDateMonths(data.policy_timeline?.policy_inception_date, wp.duration_months);
                                        const view = getWaitingPeriodStatus({
                                            duration: wp.duration_months,
                                            covered: data.supplementary_coverage?.maternity?.covered,
                                            isActive: endDate ? new Date() < new Date(endDate) : wp.is_active_today ?? false,
                                            monthsRemaining: wp.months_remaining,
                                            endDate,
                                        });
                                        return <WaitingPeriodRow title={t("rpt.wp_maternity")} detail={t("rpt.n_months", { n: wp.duration_months ?? "" })} view={view} source={wp.source} />;
                                    })()}
                                </ul>
                            </div>
                        </div>

                        {/* D. NETWORK */}
                        <div className="bg-white border border-[var(--color-border-light)] rounded-lg overflow-hidden">
                            <div className="p-4 bg-[var(--color-cream-light)] border-b border-[var(--color-border-light)] flex justify-between items-center">
                                <span className="font-bold text-sm uppercase tracking-wider text-[var(--color-navy-900)]">{t("rpt.network")}</span>
                                <Hospital className="w-4 h-4 text-[var(--color-text-muted)]" />
                            </div>
                            <div className="p-6">
                                {/* Where can you go cashless? The policy's insurer + city, from the lists we hold. */}
                                <ReportHospitals insurerSlug={hospInsurer} city={data.identity?.city} onShown={setHospBlockShown} inCard />
                                {!hospBlockShown && zoneCount && (
                                    <div className="mb-4">
                                        <div className="text-[14px] text-[var(--color-text-secondary)] mb-1">{t("rpt_hosp.zone")}</div>
                                        <div className="text-2xl font-bold text-[var(--color-navy-900)]">{zoneCount}</div>
                                    </div>
                                )}
                                {data.network_limitations?.major_hospitals_included?.length > 0 && (
                                    <div className="mb-4">
                                        <div className="text-xs text-[var(--color-text-secondary)] uppercase tracking-wider mb-2">{t("rpt.chains")}</div>
                                        <div className="flex gap-2 flex-wrap">
                                            {data.network_limitations.major_hospitals_included.map((h, i) => (
                                                <span key={i} className="px-2 py-1 bg-blue-50 text-blue-700 text-xs rounded border border-blue-100">{h}</span>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                <div className="flex items-center gap-2 mt-2">
                                    <span className={cn(
                                        "text-xs font-bold px-2 py-1 rounded border",
                                        data.network_limitations?.reimbursement_allowed
                                            ? "bg-green-50 text-green-700 border-green-200"
                                            : "bg-slate-50 text-slate-500 border-slate-200"
                                    )}>
                                        {data.network_limitations?.reimbursement_allowed ? t("rpt.reimb") : t("rpt.cashless_only")}
                                    </span>
                                </div>
                            </div>
                        </div>

                    </div>
                </section>
                        </div>
                    </details>

                </section>

            </main>

            {!hideNav && <Footer />}
        </div>
    );
}