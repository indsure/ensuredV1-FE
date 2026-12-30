/**
 * The morning brief: Mon-Fri at 9 AM IST, paid plans only (Sach Assistant). Built by rules
 * from the advisor's own book, never the model, so it costs nothing to send. Also what
 * TODAY returns on demand.
 *
 * 2026-12-03 (docs/plans/2026-12-03-wa-nudges.md): a quiet day with something coming up gets
 * a short "nothing due today" brief instead of silence; renewals that just reached 30 or 15
 * days out get a "time to remind" line; Mondays open with last week's numbers; and every
 * brief ends with numbered choices (bot.ts offer()).
 */
import type { LeadRow, ClaimRow } from "./crm.js";
import type { BriefExtras, RenewalRow, UpcomingRenewal } from "../engine.js";
import { b, dayMonth, firstName, shortInsurer, titleName } from "./format.js";

const IST_MS = 5.5 * 3600_000;
const DAY_MS = 86_400_000;

/** Today in IST: date, weekday (0 = Sunday) and minutes past midnight. */
export function istClock(nowMs: number) {
  const d = new Date(nowMs + IST_MS);
  return { iso: d.toISOString().slice(0, 10), weekday: d.getUTCDay(), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

/** Send window: weekdays, 9:00 to 12:00 IST (the later part only catches up after a restart). */
export function inMorningWindow(nowMs: number): boolean {
  const c = istClock(nowMs);
  return c.weekday >= 1 && c.weekday <= 5 && c.minutes >= 9 * 60 && c.minutes < 12 * 60;
}

/** Nudge window: Monday to Saturday, 9:30 to 20:00 IST (after the brief, never at night). */
export function inNudgeWindow(nowMs: number): boolean {
  const c = istClock(nowMs);
  return c.weekday >= 1 && c.weekday <= 6 && c.minutes >= 9 * 60 + 30 && c.minutes < 20 * 60;
}

/** Midnight IST of the previous working day: Monday looks back to Friday. */
export function sincePreviousWorkday(nowMs: number): number {
  const c = istClock(nowMs);
  const back = c.weekday === 1 ? 3 : c.weekday === 0 ? 2 : 1;
  return Date.parse(`${c.iso}T00:00:00Z`) - IST_MS - back * DAY_MS;
}

/** End of today in IST, as epoch ms: how long the brief's and a nudge's numbers stay valid. */
export function endOfIstDay(nowMs: number): number {
  return Date.parse(`${istClock(nowMs).iso}T00:00:00Z`) - IST_MS + DAY_MS;
}

/** Whole IST days from the last brief to today, 1 to 7 (1 when there was none). A renewal
 *  "reached" 30 or 15 days out if it was further than that on the last brief day. Comparing
 *  with the last brief actually sent catches weekends, holidays and missed days. */
export function daysSinceBrief(nowMs: number, lastBriefAt: string | null): number {
  if (!lastBriefAt) return 1;
  const last = Date.parse(lastBriefAt);
  if (isNaN(last)) return 1;
  const days = Math.round((Date.parse(`${istClock(nowMs).iso}T00:00:00Z`) - Date.parse(`${istClock(last).iso}T00:00:00Z`)) / DAY_MS);
  return Math.min(7, Math.max(1, days));
}

export const MILESTONES = [30, 15] as const;

/** Renewals that reached 30 or 15 days out since the last brief. (7 days out is already on
 *  the "Renewals this week" line.) */
export function reachedMilestone(r: UpcomingRenewal, gap: number): number | null {
  for (const m of [...MILESTONES].sort((a, c) => a - c)) {
    if (r.daysLeft <= m && r.daysLeft + gap > m && r.daysLeft > 7) return m;
  }
  return null;
}

export type BriefInput = {
  name: string | null;
  followups: LeadRow[];
  renewals: { leads: RenewalRow[]; customers: RenewalRow[] };
  views: { name: string | null; lastViewed: string }[];
  claims: ClaimRow[];
  sinceMs: number;
  /** Backend whatsapp/nudges.ts. Null when unavailable: the brief is built as before. */
  extras?: BriefExtras | null;
  /** Today in IST is a Monday: open with last week's numbers. */
  monday?: boolean;
  /** Days since the last brief (daysSinceBrief), for the 30 / 15 day reminders. */
  gap?: number;
};

export type BriefOption = { label: string; command: string };
/** `light` = the "Nothing due today" brief. `dueToday` = something to act on today (follow-ups,
 *  renewals this week, reports opened, open claims); a brief without it is only sent to
 *  advisors who still use the bot (bot.ts morningTick). */
export type Brief = { text: string; options: BriefOption[]; light: boolean; dueToday: boolean };

const names = (list: (string | null)[], max = 3) => {
  const clean = list.map((n) => titleName(n)).filter(Boolean) as string[];
  const shown = clean.slice(0, max).join(", ");
  return clean.length > max ? `${shown}, +${clean.length - max}` : shown;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The brief and its numbered choices, or null when there is nothing to say at all. */
export function composeBrief(x: BriefInput): Brief | null {
  const today = x.followups.filter((r) => (r.days ?? 0) >= 0);
  const overdue = x.followups.filter((r) => (r.days ?? 0) < 0);
  type Due = { name: string | null; due: string; days: number; kind: "client" | "lead" };
  const upcoming: Due[] = x.extras
    ? x.extras.renewals.map((r) => ({ name: r.name, due: r.dueDate, days: r.daysLeft, kind: r.kind }))
    : [...x.renewals.leads.map((r) => ({ r, kind: "lead" as const })), ...x.renewals.customers.map((r) => ({ r, kind: "client" as const }))]
        .map(({ r, kind }) => ({ name: r.name, due: String(r.due_date), days: Number(r.days_left), kind }));
  const renew = upcoming.filter((r) => r.days >= 0 && r.days <= 7).sort((a, c) => a.days - c.days);
  const gap = x.gap ?? 1;
  const reached = x.extras
    ? x.extras.renewals.filter((r) => reachedMilestone(r, gap) !== null)
    : [];
  const later = upcoming.filter((r) => r.days > 7 && r.days <= 30).sort((a, c) => a.days - c.days);
  const opened = x.views.filter((v) => Date.parse(v.lastViewed) >= x.sinceMs);
  const queries = x.claims.reduce((n, c) => n + (c.openQueries?.length || 0), 0);

  const lines: string[] = [];
  if (today.length) lines.push(`${b("Follow-ups today:")} ${today.length} (${names(today.map((r) => r.name))})`);
  if (overdue.length) lines.push(`${b("Overdue follow-ups:")} ${overdue.length} (${names(overdue.map((r) => r.name))})`);
  if (renew.length) {
    const first = renew.slice(0, 3).map((r) => `${titleName(r.name) || "Unnamed"} ${dayMonth(r.due)}`).join(", ");
    lines.push(`${b("Renewals this week:")} ${renew.length} (${first}${renew.length > 3 ? `, +${renew.length - 3}` : ""})`);
  }
  if (reached.length) {
    const shown = reached.slice(0, 3).map((r) => `${titleName(r.name) || "Unnamed"} (renews ${dayMonth(r.dueDate)}, ${r.daysLeft} days)`).join(", ");
    lines.push(`${b("Time to remind:")} ${shown}${reached.length > 3 ? `, +${reached.length - 3}` : ""}`);
  }
  if (opened.length) lines.push(`${b("Opened their report:")} ${names(opened.map((v) => v.name))}`);
  if (x.claims.length) {
    lines.push(`${b("Open claims:")} ${x.claims.length}${queries ? ` (${queries} insurer ${queries === 1 ? "query" : "queries"} waiting)` : ""}`);
  }

  const w = x.monday && x.extras ? x.extras.lastWeek : null;
  const weekParts = w
    ? [w.checked ? plural(w.checked, "policy added", "policies added") : null,
       w.opened ? plural(w.opened, "report open", "report opens") : null,
       w.leads ? plural(w.leads, "lead added", "leads added") : null].filter(Boolean)
    : [];
  const weekLine = weekParts.length ? `${b("Last week:")} ${weekParts.join(", ")}` : null;

  const dueToday = !!(today.length || overdue.length || renew.length || opened.length || x.claims.length);
  const light = !lines.length;
  if (light) {
    // A quiet day: say so, but only when there is something worth knowing (a renewal in
    // the next 30 days, or last week's numbers on a Monday). Otherwise stay silent, as before.
    if (later.length) {
      lines.push(`${b("In the next 30 days:")} ${plural(later.length, "renewal", "renewals")}, first ${titleName(later[0].name) || "Unnamed"} on ${dayMonth(later[0].due)}`);
    }
    if (!later.length && !weekLine) return null;
  }

  // Numbered choices, most useful first, four at most. A reminder is offered only where
  // REMIND can find it (customers up to 30 days out, leads up to 7).
  const options: BriefOption[] = [];
  if (today.length || overdue.length) options.push({ label: "Today's follow-ups", command: "follow ups" });
  const remindable = [...renew, ...reached.map((r) => ({ name: r.name, due: r.dueDate, days: r.daysLeft, kind: r.kind })), ...(light ? later : [])]
    .find((r) => r.name && (r.kind === "client" || r.days <= 7));
  if (remindable) {
    const n = titleName(remindable.name)!;
    options.push({ label: `Reminder message for ${n}`, command: `remind ${n}` });
  }
  if (renew.length || reached.length || later.length) options.push({ label: "Renewals due", command: "renewals" });
  if (opened.length && titleName(opened[0].name)) {
    const n = titleName(opened[0].name)!;
    options.push({ label: `Follow-up message for ${n}`, command: `follow up message for ${n}` });
  }
  if (x.claims.length) options.push({ label: "Claims", command: "claims" });
  const chosen = options.slice(0, 4);

  const who = firstName(titleName(x.name));
  const hello = light
    ? (who ? `☀️ Good morning ${who}. Nothing due today.` : "☀️ Good morning. Nothing due today.")
    : (who ? `☀️ Good morning ${who}. Here's your to-do:` : "☀️ Good morning. Here's your to-do:");
  const text = [
    hello,
    "",
    ...(weekLine ? [weekLine, ...(lines.length ? [""] : [])] : []),
    ...lines,
    ...(chosen.length ? ["", "Reply with a number:", ...chosen.map((o, i) => `${i + 1}) ${o.label}`)] : []),
  ].join("\n");
  return { text, options: chosen, light, dueToday };
}

/** The brief as text, or null when there is nothing to say (kept for callers and tests). */
export function morningBrief(x: BriefInput): string | null {
  return composeBrief(x)?.text ?? null;
}

/** "Someone just opened the report for Ramesh Shah": the view may be the advisor's own
 *  (report_views keeps only an IP hash), so it never says the customer opened it. */
export function viewNudge(name: string | null, insurer: string | null): { text: string; option: BriefOption | null } {
  const n = titleName(name);
  const what = n ? `the report for ${n}` : "a report you shared";
  const short = shortInsurer(insurer);
  const ins = short ? ` (${short})` : "";
  return {
    text: `👀 Someone just opened ${what}${ins}. A good moment to call.`,
    option: n ? { label: `Follow-up message for ${n}`, command: `follow up message for ${n}` } : null,
  };
}

/** "You have a new lead" (2026-12-30). Never who: it cannot be taken back if they cancel, so it is a
 *  link to the portal and not a numbered choice (the leads list prints names and numbers). */
export function leadAlertText(count: number, origin: string): string {
  const url = `${origin}/agent/leads`;
  return count === 1
    ? [
        "🔔 You have a new lead from IndSure. Someone asked to talk to an advisor. Please call them soon.",
        "",
        `See their number and what they need: ${url}`,
        "",
        "If you don't see the lead, the person has cancelled or we have given it to someone else.",
      ].join("\n")
    : [
        `🔔 You have ${count} new leads from IndSure. Please call them soon.`,
        "",
        `See their numbers and what they need: ${url}`,
        "",
        "If a lead is missing, the person has cancelled or we have given it to someone else.",
      ].join("\n");
}

export const MORNING = {
  empty: () => "☀️ Nothing on your list right now: no follow-ups, renewals this week or open claims.",
  off: () => "Okay, no more morning briefs, report alerts or lead alerts here. New leads from IndSure still come by email. Send MORNING ON to start them again.",
  on: () => "Done. You'll get your to-do at 9 AM, Monday to Friday, and a note when a report you shared is opened or IndSure gives you a new lead. Send MORNING OFF to stop.",
  paidOnly: (url: string) => `The 9 AM morning brief is part of Sach Assistant, which comes with the paid plan: ${url}`,
};
