/**
 * Every message the bot sends (brief §12). Plain, short, IndSure's voice.
 * House rules: no em dashes, never the words "AI" or "credits" (it is a "policy check").
 * Numbers shown here are ONLY ones the engine stored; this file formats, never computes.
 */

import { customerText } from "./style.js";
import type { ClientSummary, RenewalRow } from "../engine.js";
import { TYPE_LABEL, type PolicyType } from "./pdfInspect.js";
import { b, dayMonth, firstName, planLabel } from "./format.js";

export type Lang = "english" | "hinglish" | "hindi";

export type Links = {
  origin: string; // https://indsure.in
};

export const portalPolicyUrl = (l: Links, clientId: string) => `${l.origin}/agent/policies/${clientId}`;
export const sharedReportUrl = (l: Links, token: string) => `${l.origin}/shared/report/${token}`;

/** wa.me with the customer's number when we have a usable Indian mobile, else the contact
 *  picker. Same rule as the portal's waHref (lib/leads.ts). */
export function waMeLink(phone: string | null | undefined, text: string): string {
  const d = String(phone || "").replace(/\D/g, "");
  const n = /^[6-9]\d{9}$/.test(d) ? "91" + d : /^91[6-9]\d{9}$/.test(d) ? d : /^0[6-9]\d{9}$/.test(d) ? "91" + d.slice(1) : null;
  const q = `?text=${encodeURIComponent(text)}`;
  return n ? `https://wa.me/${n}${q}` : `https://wa.me/${q}`;
}

/** Indian digit grouping for a stored rupee amount. Formatting only. */
export function inr(n: number | string | null | undefined): string | null {
  const v = typeof n === "string" ? Number(n.replace(/,/g, "")) : n;
  if (v == null || !Number.isFinite(v)) return null;
  return "₹" + Math.round(v).toLocaleString("en-IN");
}

const clean = (s: string) => s.replace(/[—–]/g, ", ").replace(/[ \t]+\n/g, "\n").trim();

/* ── T1 to T14 ── */

/** The help menu. `command` is what a reply with that number runs, exactly as if typed. */
export const MENU: { label: string; command: string }[] = [
  { label: "Check a customer's policy", command: "how do i check a policy" },
  { label: "Who to call today", command: "follow ups" },
  { label: "Renewals coming up", command: "renewals" },
  { label: "Add a new lead", command: "add a lead" },
  { label: "Find a customer", command: "find someone" },
  { label: "Policies to switch", command: "which policies should switch" },
  { label: "How my business is doing", command: "how is my book" },
  { label: "How much cover someone needs", command: "calculator" },
  { label: "Compare two plans", command: "compare" },
];

export const T = {
  welcome: () =>
    "✅ You're connected. I'm your IndSure assistant. Send me a customer's policy PDF, or just tell me what you need. Say HI any time to see what I can do.",
  received: () => "Got it, thank you. Reading this PDF now.",
  checkingNow: () => "Checking it now, usually about a minute.",
  stillWorking: () => "Still reading this one. Longer policies take a bit more time.",
  takingLong: (url: string) =>
    `This is taking longer than usual. I'll message you when it's ready. You can also check it in the portal: ${url}`,
  notPdf: () => "I can only read PDF files. Could you send me the insurer's original PDF?",
  tooLarge: () => "This file is over 25MB, which is too big to read. The insurer's original PDF is usually much smaller.",
  filedAsOther: () => "I couldn't tell what kind of policy this is, so I'll read it as Other. You can change the type later in the portal.",
  nonHealth: (type: PolicyType, customer: string | null) =>
    `Saved ${type === "other" ? "this policy under Other" : `${TYPE_LABEL[type]} policy`}${customer ? ` for ${customer}` : ""} to your book. Scores are for health policies only right now, so this one has its key details filled in, no score. This used data entry, not a policy check.`,
  couldNotRead: (reason: string, fix: string) =>
    `I couldn't read this policy: ${reason}. ${fix}. It's waiting in Needs Attention in the portal.`,
  /** After a failed check: what the advisor can reply. A "not a health policy" answer would only
   *  fail again as health, so that one points at the type instead. Its own line (i18n is per line). */
  retryHint: (error: string) =>
    /does not appear to be a readable health/i.test(error)
      ? "\nIf it is another kind of policy, tell me, for example: this is a motor policy."
      : "\nReply RETRY to try again.",
  outOfChecks: (url: string) => `You've used all your policy checks for now. Message the IndSure team to get more: ${url}`,
  outOfDataEntry: (url: string) =>
    `You've used all your data entry for now, so I couldn't save this policy. Message the IndSure team to get more: ${url}`,
  notInReport: (url: string) =>
    `The report doesn't cover that. Here it is in full: ${url}. For exact coverage questions, it's best to check with the insurer.`,
  // A numbered menu: replying with a number runs that choice (bot.ts menu()), so nobody has
  // to remember a command. Nine at most, the everyday jobs first. MORE lists everything.
  help: () =>
    [
      "📋 Reply with a number, or just tell me what you need:",
      ...MENU.map((m, i) => `${i + 1}) ${m.label}`),
      "I can also update leads, policies and claims (I ask before saving). Reply MORE for everything.",
    ].join("\n"),
  more: () =>
    [
      "📋 Here's everything I can do. Just type it the way you'd say it, for example:",
      "",
      "*Policies*",
      "• Send a policy PDF and I'll check it",
      "• Then ask: \"Is there a co-pay?\"",
      "• \"Share the report with Ramesh\"",
      "• \"Send me Ramesh's policy PDF\"",
      "• \"Premium is 14,500\" to fix a detail",
      "• \"This is a motor policy\" to change its type · RETRY after a failed check",
      "• \"Find P/123456/2026\" to find a policy by its number",
      "",
      "*LIC*",
      "• Send your LIC Premium Due list or Commission sheet PDF and I'll save it",
      "• \"LIC due\" · \"LIC policy 912345678\" · \"LIC plan 936\"",
      "",
      "*Customers and leads*",
      "• \"Find Sunita\"",
      "• \"New lead Ramesh 98123 45678 health\"",
      "• \"Ramesh won\" · \"Follow up Ramesh Friday\"",
      "• \"Change Amit's phone to 98123 45678\"",
      "• \"Who should I call today?\" · \"Renewals\"",
      "• \"Who opened my report?\"",
      "• \"Diwali message for Ramesh in Hindi\"",
      "• \"Birthdays\" · \"Sunita's family\"",
      "• \"Critical illness riders\" · \"Riders from Care\"",
      "",
      "*Claims*",
      "• \"Open a claim for Sunita\"",
      "• \"Sunita's claim submitted\"",
      "• A photo with the words: final bill for Sunita's claim",
      "• \"Claim status of Sunita\"",
      "",
      "*Life policies*",
      "• \"Ramesh paid premium 25,000 on 5 Oct 2026\"",
      "• \"Surrender value Ramesh\"",
      "",
      "*Your work*",
      "• \"How is my business?\" · \"My page details\" · \"My team\"",
      "• \"How many checks do I have?\" · \"Morning off\"",
      "• Type HINDI, HINGLISH or ENGLISH to change my language",
      "",
      "Made a mistake? Reply UNDO within 15 minutes.",
    ].join("\n"),
  /** Menu choice 1: there is nothing to run, so say how. */
  howToCheck: () =>
    "📄 Send me the customer's policy PDF right here, the one the insurer emailed.\n" +
    "Health policies get a full check and a report. Motor, life, term and travel are saved with their details.\n" +
    "Tip: write the customer's name and number with the PDF, for example: Ramesh Kumar 98123 45678",
  /** Menu choice 5. */
  howToFind: () => "Type a name or a phone number, for example: find Ramesh, or find 98123 45678",
  unknownNumber: () => "This number is for IndSure advisors. To get started, visit indsure.in/agent.",

  /* Extras the brief's flows need, in the same voice. */
  linkBad: () => "That code didn't work. Open Connect WhatsApp in the IndSure portal, get a new code, and send LINK followed by the code.",
  linkExpired: () => "That code has expired. Get a new one from Connect WhatsApp in the IndSure portal.",
  linkWrongNumber: () => "That code was made for a different number. Enter this WhatsApp number in the portal and try again.",
  saveContact: () => "Save the contact below so this chat shows as IndSure AI Assistant, not a number.",
  linkNotBeta: () => "Your number is connected, but WhatsApp is only open to a few advisors right now. We'll let you know when it opens up.",
  unlinked: () => "Done. This WhatsApp number is no longer connected to your IndSure account.",
  cancelled: () => "No problem, I've stopped. I'm here whenever you need me.",
  locked: () => T.couldNotRead("the PDF is password-protected", "Remove the password and send it again").replace(" It's waiting in Needs Attention in the portal.", " No policy check was used."),
  hindiPolicy: () => "This policy is written in Hindi. I can only read English policies for now, so no policy check was used.",
  pickType: () =>
    "What kind of policy is this? Reply with a number:\n1) Health\n2) Motor\n3) Life\n4) Term\n5) Travel\n6) Property\n7) Fire\n8) Marine\n9) Contractor all risk\n10) Other",
  notAPolicy: () =>
    "This doesn't look like an insurance policy to me, so I haven't saved it and nothing was used.\nIf it is a policy, tell me what kind and I'll save it.\n" + T.pickType(),
  /** dataEntry: a non-health file, read again with data entry rather than a policy check. */
  duplicate: (url: string, dataEntry = false) =>
    dataEntry
      ? `You've already sent this exact file. Here it is: ${url}\nRead it again? It uses 1 data entry. Reply YES or NO.`
      : `You've already checked this exact file. Here's the report: ${url}\nRun a fresh check? It uses 1 policy check. Reply YES or NO.`,
  dupAsk: (dataEntry = false) =>
    dataEntry
      ? "Reply YES to read it again (it uses 1 data entry), or NO to keep the saved copy."
      : "Reply YES to run a fresh check (it uses 1 policy check), or NO to keep the existing report.",
  dupNo: () => "Okay, no new check. Ask me anything about it, or reply SHARE.",
  whoseIsIt: () => "Whose policy is this? Reply with the customer's name or phone number, or SKIP to leave it unassigned.",
  pickCustomer: (names: string[]) =>
    `I found more than one customer. Which one?\n${names.map((n, i) => `${i + 1}) ${n}`).join("\n")}\nReply with the number, or SKIP.`,
  filedUnder: (name: string) => `Saved under ${name}.`,
  noCustomerMatch: (q: string) => `I couldn't find a customer called "${q}" in your book, so the policy is saved as unassigned. You can file it in the portal.`,
  leftUnassigned: () => "Okay, left unassigned. You can file it under a customer in the portal.",
  noReport: () => "Which customer's policy? Reply with their name, or send me the policy PDF.",
  whichPolicy: (rows: { name: string; label: string }[]) =>
    `I found a few. Which one?\n${rows.map((r, i) => `${i + 1}) ${r.name}, ${r.label}`).join("\n")}\nReply with the number.`,
  noSuchCustomer: (q: string) => `I couldn't find a checked policy for "${q}". Send me the PDF and I'll check it.`,
  pickLang: () => "Which language for the message?\n1) English\n2) Hinglish\n3) Hindi",
  queued: (n: number) => `Got it. This one is in line behind ${n} other ${n === 1 ? "policy" : "policies"}. I'll send each report as it's ready.`,
  queueStoppedNoChecks: (waiting: number, url: string) =>
    `You've run out of policy checks, so I've stopped here. ${waiting} ${waiting === 1 ? "file is" : "files are"} still waiting and ${waiting === 1 ? "was" : "were"} not checked. Message the IndSure team to get more: ${url}`,
  gaveUp: (url: string) =>
    `Sorry, I couldn't finish this policy. You can see it in the portal: ${url}`,
  didNotCatch: () => `Sorry, I didn't get that. Try saying it another way, or pick a number below.\n\n${T.help()}`,
  resendFile: () => "Sorry, I no longer have that file. Could you send the PDF again?",
  resendBoth: () => "Sorry, I no longer have those files. Could you send the base policy and the super top-up again?",

  /* Base policy + super top-up: one check for both. Every line here is in i18n.ts. */
  topUpAsk: (person: string | null) =>
    [
      `Does ${person ? b(person) : "this customer"} also have a super top-up policy? Send that PDF now and I'll check both together for 1 policy check.`,
      "Or reply NO to check this one alone.",
    ].join("\n"),
  baseAsk: (person: string | null) =>
    [
      person ? `This looks like a super top-up for ${b(person)}.` : "This looks like a super top-up.",
      "Send the base health policy too and I'll check both together for 1 policy check.",
      "Or reply ALONE to check the top-up by itself.",
    ].join("\n"),
  sendTopUpNow: () => "Okay, send the super top-up PDF now. Or reply NO to check this one alone.",
  sendBaseNow: () => "Okay, send the base health policy PDF now. Or reply ALONE to check the top-up by itself.",
  /** Two held PDFs. Names are what was read off each PDF, shown as read; the advisor decides. */
  pairAsk: (person: string | null, baseName: string | null, topName: string | null, differ: boolean, separate: number) =>
    [
      person ? `Is this the super top-up for ${b(person)}?` : "Is this the super top-up for the first policy?",
      !baseName || !topName
        ? "I couldn't read the names on both, so I can't confirm it's the same person."
        : differ
          ? `These may be different people: the base policy names ${b(baseName)}, the super top-up names ${b(topName)}.`
          : `The base policy names ${b(baseName)}, the super top-up names ${b(topName)}.`,
      `Reply YES to check them together as one cover (1 policy check), or NO to check them separately (${checks(separate)}).`,
    ].join("\n"),
  manyAsk: (labels: string[], separate: number) =>
    [
      `You've sent ${labels.length} health policies:`,
      ...labels.map((l, i) => `${i + 1}) ${l}`),
      "To check a base policy with its super top-up, reply with both numbers, base first, like 1+2.",
      `Or reply NO to check each one separately (${checks(separate)}).`,
    ].join("\n"),
  scanTopUp: (separate: number) =>
    [
      "The super top-up is a scanned copy, and a scanned top-up can't be read together with a base policy.",
      `Reply NO to check them separately (${checks(separate)}), or send the insurer's original PDF of the top-up.`,
    ].join("\n"),
  pairing: () => "Okay, checking them together as one cover. It uses 1 policy check.",
  restSeparate: (n: number) => `The other ${n === 1 ? "policy" : `${n} policies`} will be checked separately.`,
  alreadyChecked: (label: string, url: string) => `${label} was already checked, so I didn't check it again: ${url}`,
  answerFirst: (label: string) =>
    `I can't tell what kind of policy this PDF is. Please answer about ${label} first, then send this one again. No policy check was used.`,
  lapsed: (label: string) =>
    `I didn't hear back about ${label}, so I didn't check it and no policy check was used. Send it again when you're ready.`,
  heldDropped: (label: string) => `I've set aside ${label} without checking it. No policy check was used. Send it again when you're ready.`,
  genericError: () => "Sorry, something went wrong on my side. Please try again in a minute.",
  stillChecking: () => "I'm still checking a policy. I'll send the report as soon as it's ready.",
};

function checks(n: number): string {
  return n === 0 ? "no new policy check" : `${n} policy ${n === 1 ? "check" : "checks"}`;
}

/* ── Failure reasons (T8) from the engine's stored error text ── */

export function failureReasonFix(error: string | null | undefined): { reason: string; fix: string } {
  const e = String(error || "").toLowerCase();
  if (/password|encrypt/.test(e)) return { reason: "the PDF is password-protected", fix: "Remove the password and send it again" };
  // The health check's own answer for a document that is not a health policy. Checked before
  // the "readable" scan rule below, which it would otherwise match. No check is charged.
  if (/does not appear to be a readable health/.test(e))
    return {
      // The engine gives this same answer for a health policy it could barely read, so say both.
      reason: "it doesn't look like a health policy, or too little of it could be read",
      fix: "If it is a scan, ask for the insurer's original PDF. No policy check was used",
    };
  if (/scan|blurr|readable|no text|could not find a policy|image/.test(e))
    return { reason: "the scan is too unclear to read", fix: "Ask the customer for the insurer's original PDF" };
  if (/timeout|timed out/.test(e)) return { reason: "it took too long to read", fix: "Try sending it again in a few minutes" };
  // Our own service was busy (rate limit, quota, overload): the file is fine.
  if (/\b(429|503)\b|quota|rate.?limit|overloaded|unavailable|too many requests/.test(e)) return { reason: "our checking service was busy", fix: "Try sending it again in a few minutes" };
  return { reason: "something in the file stopped me", fix: "Try the insurer's original PDF, or upload it in the portal" };
}

/* ── T10 report card ── */

const VERDICT_LABEL: Record<string, string> = {
  // Same wording as the portal report (PolicyAuditReport.tsx), minus its em dash.
  SAFE: "Strong Structural Coverage",
  BORDERLINE: "Good Core Coverage with Areas to Improve",
  RISKY: "Limited Structural Protection, Improvement Recommended",
};

export function verdictLabel(label: string | null | undefined): string | null {
  return label ? VERDICT_LABEL[label] ?? null : null;
}

export function reportCard(c: ClientSummary, l: Links): string {
  // Answer first: who, which plan, the score. Then why, then the one next action.
  const plan = planLabel(c.insurer, c.policyName) || "Health policy";
  const who = c.policyholderName ? `${b(c.policyholderName)} · ` : "";
  const lines = [`📄 ${who}${plan}${c.score != null ? ` · ${c.score}/100` : ""}`];
  const label = verdictLabel(c.report?.verdictLabel);
  const summary = c.report?.verdictSummary?.trim().replace(/\.?$/, ".");
  if (label || summary) lines.push([label ? `${label}.` : "", summary ?? ""].filter(Boolean).join(" "));
  const topUp = (c.companions || []).find((x) => x.kind === "super_topup");
  if (topUp) {
    lines.push(topUp.read
      ? "Checked together with the super top-up. Total cover is in the full report."
      : "I couldn't read the super top-up, so this report is for the base policy only.");
  }
  const watch = (c.report?.whereItMayCost || []).filter((w) => w.issue).slice(0, 2);
  if (watch.length) {
    lines.push("Watch out for: " + watch.map((w) => (w.outOfPocket ? `${w.issue} (${w.outOfPocket})` : `${w.issue}`)).join("; ") + ".");
  }
  lines.push(`Full report: ${portalPolicyUrl(l, c.clientId)}`);
  lines.push(`Reply SHARE to send it to ${firstName(c.policyholderName) || "the customer"}, or ask me anything about it.`);
  return clean(lines.join("\n"));
}

/* ── T11 share draft ── */


/** The customer-facing text. Like the portal's (PolicyDetail.tsx), it asserts only that a
 *  report exists at the link: no score, no gaps, so it is true for every policy type. */
export function shareDraft(lang: Lang, name: string | null, product: string | null, link: string): string {
  const f = firstName(name);
  if (lang === "hinglish") {
    return `${f ? `Namaste ${f} ji,` : "Namaste,"} aapki ${product ? `${product} ` : ""}policy ki report yahan hai: ${link}`;
  }
  if (lang === "hindi") {
    return `${f ? `नमस्ते ${f} जी,` : "नमस्ते,"} आपकी ${product ? `${product} ` : ""}पॉलिसी की रिपोर्ट यहाँ है: ${link}`;
  }
  return `${f ? `Namaste ${f},` : "Namaste,"} here is the report for your ${product ? `${product} ` : ""}policy: ${link}`;
}

/** `tracksViews`: only a shared report link shows up in the portal's Views column. */
export function shareReply(customer: string | null, draft: string, waLink: string, hasPhone: boolean, tracksViews = true): string {
  const lines = [
    `Here's a message for ${customer || "your customer"}. Tap the link to open it in WhatsApp, check it, and press send:`,
    waLink,
  ];
  if (!hasPhone) lines.push("(I don't have their number, so WhatsApp will ask you to pick the chat.)");
  lines.push("", "The message:", customerText(draft));
  if (tracksViews) lines.push("", "You'll see in the portal when they open the report.");
  return clean(lines.join("\n"));
}

/* ── Renewals ── */

const RENEWALS_CAP = 10;

function renewalLine(r: RenewalRow): string {
  const d = r.days_left;
  const when = d < 0 ? `overdue ${-d}d` : d === 0 ? "due today" : `${d}d left`;
  const what = [r.insurance_type, planLabel(r.insurer, r.policy_name)].filter(Boolean).join(", ");
  return [b(r.name || "Unnamed"), what || null, `${dayMonth(r.due_date)} (${when})`, inr(r.premium)].filter(Boolean).join(" · ");
}

export function renewalsReply(data: { leads: RenewalRow[]; customers: RenewalRow[] }, l: Links): string {
  const overdue = data.leads.filter((r) => r.days_left < 0);
  const week = data.leads.filter((r) => r.days_left >= 0 && r.days_left <= 7);
  const own = data.customers;
  const total = overdue.length + week.length + own.length;
  if (!total) {
    return "🔄 Nothing due. No lead renewals this week, and none of your customers' policies expire in the next 30 days.";
  }
  const out: string[] = [`🔄 ${total} ${total === 1 ? "renewal" : "renewals"} to handle, soonest first:`];
  let budget = RENEWALS_CAP;
  const section = (title: string, rows: RenewalRow[]) => {
    if (!rows.length || budget <= 0) return;
    out.push("", title);
    for (const r of rows.slice(0, budget)) out.push(renewalLine(r));
    budget -= Math.min(rows.length, budget);
  };
  section("Leads, overdue:", overdue);
  section("Leads, due this week:", week);
  section("Your customers, expiring in 30 days:", own);
  if (total > RENEWALS_CAP) out.push(`…and ${total - RENEWALS_CAP} more: ${l.origin}/agent/renewals`);
  out.push("", "Reply REMIND and a name for a ready-to-send reminder, for example: REMIND Ramesh");
  return clean(out.join("\n"));
}
