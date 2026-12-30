/**
 * What a health report flags, worked out in one place.
 *
 * The report page, its questions card, the one-time prompt and the advisor's lead page all count and
 * name findings from here, so they can never disagree.
 */
import {
    type ClauseSource, type ForensicAuditReport,
    computeUnlockDateMonths, formatINR, personalWaitState, roomRentCapCutsClaims,
} from "@shared/policy";
import { seriousFindings, type AdvisorFinding } from "@shared/advisorPrompt";
import { getZoneForCity } from "@/lib/data/zones";

type T = (key: string, vars?: Record<string, string | number>) => string;

export interface RiskItem {
    issue: string;
    real_world_claim_impact: string;
    quantified_oop_risk?: string;
    severity: "high" | "medium" | "low";
    source?: ClauseSource;
    key?: string;
    advisorKey?: string;
}

export function getRiskItems(auditResult: ForensicAuditReport, t: T): RiskItem[] {
    // `key` / `advisorKey` are set where the title must not be keyword-matched
    // (it carries the insured's own condition name); see personalWaitState.
    const items: RiskItem[] = [];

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
                real_world_claim_impact: roomRent.explanation || "Room rent is capped. A costlier room can also cut the charges linked to it, such as doctor, theatre and nursing.",
                quantified_oop_risk: "If your room costs more than this limit, the insurer can also cut the charges linked to the room in the same proportion.",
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
}

/**
 * The serious rows the report itself shows: risk items plus the model's red flags, high and medium
 * only. "{n} points" in the prompt and the topics on the advisor's lead both come from this.
 */
export function advisorFindingsOf(data: ForensicAuditReport, riskItems: RiskItem[]): AdvisorFinding[] {
    return seriousFindings([
        ...riskItems.map((it) => ({ issue: it.issue, severity: it.severity, key: it.advisorKey })),
        ...(data?.benefit_evaluation?.structural_red_flags ?? []).map((f) => ({
            issue: f.flag,
            severity: (f.severity === "high" || f.severity === "medium" ? f.severity : "low") as AdvisorFinding["severity"],
        })),
    ]);
}
