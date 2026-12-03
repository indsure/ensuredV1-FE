/**
 * Reply text for the 2026-11-30 additions (extras.ts holds the parsers). Every figure comes from
 * the portal's own routes; nothing here recomputes what the portal computes.
 */

import { getLicPlan } from "../shared/licPlans.js";
import { b } from "./format.js";
import { inr } from "./templates.js";
import { POLICY_TYPES, TYPE_LABEL, type PolicyType } from "./pdfInspect.js";
import { licTotalsLines, monthName, type LicTotals } from "./extras.js";

type Links = { origin: string };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const amt = (n: number) => inr(Math.round(n)) ?? `₹${Math.round(n)}`;
/** "2026-12-03" -> "3 Dec". */
export const dm = (iso: string | null | undefined) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : "";
};
const firstWord = (n: string | null | undefined) => (n ?? "").trim().split(/\s+/)[0] ?? "";

/* ── LIC sheet arrives as a PDF ── */

/** Which LIC sheet this is, from its header, or null. The commission test needs the summary
 *  line too: health wordings mention "agency commission" in their disclosures (critic 8). */
export function licSheetKind(textRaw: string): "due" | "commission" | null {
  const t = textRaw.replace(/\s+/g, " ");
  if (/Premium Due List For The Agent/i.test(t)) return "due";
  if (/Agency Commission/i.test(t) && /Summary of Premium and Commission of\s+\d{1,2}\/\d{4}|Batch\s*:\s*\d+(?:st|nd|rd|th)\s+of\s+\d{1,2}\/\d{4}/i.test(t)) return "commission";
  return null;
}

const licUrl = (l: Links) => `${l.origin}/agent/lic`;
const SHEET = { due: "Premium Due list", commission: "Commission sheet" } as const;

export function licSavedReply(
  l: Links,
  r: { upload: { kind: "due" | "commission"; period: string; batch: number | null; rowCount: number }; totals?: LicTotals; thisSheet?: { paidOnList: { count: number; amount: number } } },
): string {
  const u = r.upload;
  const batch = u.kind === "commission" && u.batch ? ` (batch ${u.batch})` : "";
  const lines = [`✅ Saved your LIC ${SHEET[u.kind]} for ${monthName(u.period)}${batch}: ${u.rowCount} ${u.rowCount === 1 ? "policy" : "policies"}.`];
  if (u.kind === "commission" && r.thisSheet) {
    const n = r.thisSheet.paidOnList.count;
    lines.push(`This sheet paid ${n} ${n === 1 ? "policy" : "policies"} on your due list.`);
  }
  if (r.totals) lines.push("", "Your due list now:", ...licTotalsLines(r.totals));
  else lines.push("Send your Premium Due list too, then I can tell you who has paid and who hasn't.");
  lines.push("", `Full list: ${licUrl(l)}`, "Reply LIC DUE any time to see who still has to pay.");
  return lines.join("\n");
}

/** The portal's refusal, in chat words (its own messages say "Choose ... and upload", portal UI). */
export function licRefusedReply(error: string, message: string): string {
  switch (error) {
    case "ALREADY_UPLOADED": return "You've already saved this LIC sheet, so I didn't save it again.";
    case "TOTALS_MISMATCH": return "Some rows of this LIC sheet could not be read, so I didn't save it. Please download it again from the LIC agent portal and send it.";
    case "NO_TEXT": return "This LIC sheet is a photo or scan, so I can't read it. Please send the PDF from the LIC agent portal.";
    case "NO_ROWS": return "I couldn't read any policies from this LIC sheet, so I didn't save it. Please send the PDF from the LIC agent portal.";
    case "TOO_BIG": return "This file is over 10 MB. LIC sheets are much smaller, so please check it is the right file.";
    default:
      return message && !/choose/i.test(message)
        ? `I couldn't save this LIC sheet: ${message.replace(/\.$/, "")}.`
        : "I couldn't save this LIC sheet. Please try again, or upload it in the portal under Policies > LIC.";
  }
}

type DueRow = { policyNo: string; holderName: string; planNo: number | null; mode: string; status: string; stillDue: number; dueDate: string; graceEnds: string };
const MODE: Record<string, string> = { Y: "yearly", H: "half-yearly", Q: "quarterly", M: "monthly", S: "single" };

export function licDueReply(
  l: Links,
  ov: { dueList: { period: string } | null; latestCommission: { period: string; batch: number | null } | null; rows: DueRow[]; totals: LicTotals | null },
): string {
  if (!ov.dueList || !ov.totals) {
    return "No LIC Premium Due list saved yet. Send me the Premium Due PDF from the LIC agent portal, then the Commission sheet, and I'll tell you who still has to pay.";
  }
  const lines = [`📋 LIC premium due, ${monthName(ov.dueList.period)}:`, ...licTotalsLines(ov.totals)];
  if (!ov.latestCommission) lines.push("No Commission sheet saved yet, so nothing is marked paid. Send it when LIC gives it.");
  const late = ov.rows.filter((r) => r.status === "past_grace").sort((a, c) => c.stillDue - a.stillDue).slice(0, 5);
  if (late.length) {
    lines.push("", "Past grace, call these first:");
    for (const r of late) lines.push(`• ${b(r.holderName)}, ${r.policyNo}: ${amt(r.stillDue)}, grace ended ${dm(r.graceEnds)}`);
  }
  lines.push("", `Full list: ${licUrl(l)}`);
  return lines.join("\n");
}

const LIC_STATUS: Record<string, string> = { paid: "paid", part_paid: "part paid", due: "due", in_grace: "in grace period", past_grace: "past grace period" };

export function licPolicyReply(
  l: Links, policyNo: string,
  v: { policy: DueRow | null; payments: { dueDate: string; adjDate: string | null; premium: number }[] } | null,
): string {
  if (!v) return `LIC policy ${policyNo} is not in your LIC sheets. Send me the Premium Due list or Commission sheet it is on.`;
  const p = v.policy;
  const lines: string[] = [];
  if (p) {
    const plan = p.planNo != null ? getLicPlan(p.planNo) : undefined;
    lines.push(`📘 ${b(p.holderName)} · LIC ${policyNo}`);
    if (p.planNo != null) lines.push(`Plan ${p.planNo}${plan ? `, ${plan.name}` : ""} · ${MODE[p.mode] ?? p.mode} premium`);
    lines.push(`This month: ${LIC_STATUS[p.status] ?? p.status}${p.status !== "paid" ? `, ${amt(p.stillDue)} still to pay, grace ends ${dm(p.graceEnds)}` : ""}.`);
  } else {
    lines.push(`📘 LIC ${policyNo}: not on your latest due list.`);
  }
  if (v.payments.length) {
    lines.push("", "Payments on your Commission sheets:");
    for (const x of v.payments.slice(0, 4)) lines.push(`• Due ${dm(x.dueDate)}: ${amt(x.premium)}${x.adjDate ? `, adjusted ${dm(x.adjDate)}` : ""}`);
  }
  lines.push("", `Details: ${l.origin}/agent/lic/policy/${policyNo}`);
  return lines.join("\n");
}

/* ── Birthdays: day and month only, never the year or an age (critic 12) ── */

const REL: Record<string, string> = { spouse: "spouse", son: "son", daughter: "daughter", father: "father", mother: "mother", brother: "brother", sister: "sister" };

export function birthdaysReply(r: { days: number; birthdays: { name: string; holder: string | null; relation: string | null; date: string; days: number }[] }): string {
  const span = r.days === 30 ? "the next 30 days" : "the next 7 days";
  if (!r.birthdays.length) return `🎂 No customer birthdays in ${span}. Birthdays show up once a customer's date of birth is saved.`;
  const lines = [`🎂 Birthdays in ${span}:`];
  for (const x of r.birthdays.slice(0, 15)) {
    const when = x.days === 0 ? "Today" : x.days === 1 ? "Tomorrow" : dm(x.date);
    const whose = x.holder ? ` (${firstWord(x.holder)}'s ${REL[x.relation || ""] ?? "family"})` : "";
    lines.push(`• ${when}: ${b(x.name)}${whose}`);
  }
  if (r.birthdays.length > 15) lines.push(`And ${r.birthdays.length - 15} more on the portal Home page.`);
  // The draft is for a customer by name; a floater member is not one, so suggest a customer.
  const own = r.birthdays.find((x) => !x.holder);
  if (own) lines.push("", `Send a wish: birthday message for ${firstWord(own.name)}`);
  return lines.join("\n");
}

/* ── Family ── */

export function familyReply(l: Links, name: string, f: { family: string | null; members: { id: string; name: string; phone: string | null; relation: string | null; self: boolean }[] }): string {
  if (!f.members.length) return `${b(name)} isn't in a family yet. You can group family members on the customer's page in the portal.`;
  const lines = [`👪 ${b(f.family || `${firstWord(name)}'s family`)} (${f.members.length}):`];
  for (const m of f.members) {
    const rel = m.relation && m.relation !== "other" ? (m.relation === "self" ? "main member" : REL[m.relation] ?? m.relation) : null;
    lines.push(`• ${b(m.name)}${rel ? `, ${rel}` : ""}${m.phone ? ` · ${m.phone}` : ""}`);
  }
  const me = f.members.find((m) => m.self);
  if (me) lines.push("", `${l.origin}/agent/customers/${me.id}`);
  return lines.join("\n");
}

/* ── A lead's existing policies (shown under the lead in a lookup) ── */

export function leadPolicyLines(rows: { insurance_type: string | null; insurer: string | null; policy_name: string | null; premium: number | string | null; due_date: string | null }[]): string[] {
  if (!rows.length) return [];
  return ["   Policies they have now:", ...rows.slice(0, 5).map((p) => {
    const kind = p.insurance_type ? p.insurance_type[0].toUpperCase() + p.insurance_type.slice(1) : "Policy";
    const bits = [kind, p.insurer || p.policy_name, inr(p.premium), p.due_date ? `due ${dm(p.due_date)}` : null].filter(Boolean);
    return `   - ${bits.join(", ")}`;
  })];
}

/* ── Calculator: the report's plan picks ── */

export function planPickLines(r: { blocked: boolean; picks: { insurer: string; plan_name: string; variant: string | null; met: number; needs: number }[] }): string {
  if (!r.picks.length) return r.blocked ? "No plan in your list meets every must-have for this family. The full report shows the closest ones." : "";
  return [
    "🏆 Plans that fit this family best:",
    ...r.picks.slice(0, 3).map((p, i) => `${i + 1}) ${b(`${p.insurer} ${p.plan_name}${p.variant ? ` ${p.variant}` : ""}`)}${p.needs ? `, meets ${p.met} of ${p.needs} needs` : ""}`),
    "Why each one fits is in the full report. Please confirm premiums with the insurer.",
  ].join("\n");
}

/* ── Change type / retry ── */

export const typeName = (t: string | null | undefined): string => {
  const k = (t || "health") as PolicyType;
  return POLICY_TYPES.includes(k) ? TYPE_LABEL[k] : String(t);
};
