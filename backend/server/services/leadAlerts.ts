// The founder gives a lead to an advisor in the admin app; this tells the advisor (migration 057).
// Plan: docs/plans/2026-12-30-advisor-lead-alert.md
//
// Email is sent from here, once a minute. WhatsApp is sent by the bot, which asks whatsapp/leadAlerts.ts.
// Both use dueLeads(), so they cannot disagree about which leads are waiting.
//
// No message says who the person is: it cannot be taken back if they cancel.

import { log } from "../lib/logger";
import { isMailConfigured, sendMail, type MailInput } from "../lib/mailer";
import { pushedLeadWorked } from "../../../shared/advisorPrompt";

type Queryable = { query: (text: string, values?: unknown[]) => Promise<any> };

export interface DueLead {
  requestId: string;
  /** As text: a JavaScript date drops the last digits and would never match the row again. */
  assignedAt: string;
  agentId: string;
  email: string | null;
  name: string | null;
}

const COLUMNS = ["advisor_alerted_for", "advisor_alerted_at", "advisor_alert_claimed_at", "advisor_wa_alerted_for", "advisor_wa_alerted_at"];
let saidMissing = false;

/** Has 057 been run? Asked each time, so it starts working without a restart; said once in the log. */
export async function alertsReady(db: Queryable): Promise<boolean> {
  const r = await db.query(
    `SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'agent_connect_requests' AND column_name = ANY($1::text[])`,
    [COLUMNS],
  );
  const ok = Number(r.rows[0]?.n) === COLUMNS.length;
  if (!ok && !saidMissing) {
    saidMissing = true;
    log.warn("lead_alerts_off", { reason: "migration 057 not run" });
  }
  return ok;
}

const CHANNEL = {
  email: { column: "advisor_alerted_for", hours: 24 },
  // Three days: a lead given out on Saturday night is still announced on Monday morning.
  whatsapp: { column: "advisor_wa_alerted_for", hours: 72 },
} as const;

/** Leads given to an advisor at least 2 minutes ago, not announced on this channel, not started on. */
export async function dueLeads(db: Queryable, channel: keyof typeof CHANNEL, requestId: string | null = null): Promise<DueLead[]> {
  const { column, hours } = CHANNEL[channel];
  const r = await db.query(
    `SELECT r.id, r.assigned_at::text AS assigned_at, r.topic, r.message,
            l.status, l.notes, l.next_follow_up,
            a.id AS agent_id, a.email, COALESCE(NULLIF(trim(a.full_name), ''), NULLIF(trim(a.name), '')) AS name
       FROM agent_connect_requests r
       JOIN agent_leads l ON l.id = r.pushed_lead_id AND l.agent_id = r.assigned_agent_id
       JOIN agents a ON a.id = r.assigned_agent_id
      WHERE r.status <> 'closed'
        AND r.${column} IS DISTINCT FROM r.assigned_at
        AND r.assigned_at <= now() - interval '2 minutes'
        AND r.assigned_at > now() - make_interval(hours => $1)
        AND ($2::uuid IS NULL OR r.id = $2::uuid)
      ORDER BY r.assigned_at`,
    [hours, requestId],
  );
  return r.rows
    .filter((x: any) => !pushedLeadWorked(x, x))
    .map((x: any) => ({ requestId: x.id, assignedAt: x.assigned_at, agentId: x.agent_id, email: x.email || null, name: x.name || null }));
}

export function leadAlertEmail(name: string | null): { subject: string; text: string } {
  const first = (name ?? "").trim().split(/\s+/)[0];
  const link = `${(process.env.PUBLIC_APP_ORIGIN || "https://indsure.in").replace(/\/+$/, "")}/agent/leads`;
  return {
    subject: "You have a new lead from IndSure",
    // English, then Hindi: the server does not know which one the advisor reads.
    text: [
      first ? `Hello ${first},` : "Hello,",
      "",
      "Someone on IndSure asked to talk to an advisor, and we have given the lead to you.",
      "",
      "See their number and what they need help with:",
      link,
      "",
      "Please call them soon.",
      "",
      "If you don't see the lead, the person has cancelled or we have given it to someone else.",
      "",
      "Team IndSure",
      "",
      "----------",
      "",
      first ? `नमस्ते ${first},` : "नमस्ते,",
      "",
      "IndSure पर किसी ने सलाहकार से बात करने के लिए कहा है, और हमने यह लीड आपको दी है।",
      "",
      "उनका नंबर और उन्हें किस बात में मदद चाहिए, यहाँ देखें:",
      link,
      "",
      "कृपया उन्हें जल्दी कॉल करें।",
      "",
      "अगर लीड न दिखे, तो उस व्यक्ति ने अपना अनुरोध वापस ले लिया है या हमने लीड किसी और को दे दी है।",
      "",
      "टीम IndSure",
    ].join("\n"),
  };
}

/** The timer's work, with its memory. `send` and `timeoutMs` are replaced in tests. */
export function createLeadAlertJob(
  db: Queryable,
  send: (m: MailInput) => Promise<boolean> = sendMail,
  timeoutMs = 90_000,
) {
  let running = false;
  /** Sent, but the row could not be marked. Only the marking is tried again, never the email. */
  const unmarked = new Map<string, DueLead>();
  const keyOf = (d: DueLead) => `${d.requestId}|${d.assignedAt}`;

  const mark = async (d: DueLead) => {
    await db.query(
      `UPDATE agent_connect_requests SET advisor_alerted_for = $2::timestamptz, advisor_alerted_at = now(),
              advisor_alert_claimed_at = NULL
        WHERE id = $1 AND assigned_at = $2::timestamptz`,
      [d.requestId, d.assignedAt],
    );
    unmarked.delete(keyOf(d));
  };

  /** Returns how many emails were handed over. Never throws. */
  return async function run(): Promise<number> {
    if (running) return 0;
    running = true;
    let sent = 0;
    try {
      if (!(await alertsReady(db))) return 0;
      for (const d of [...unmarked.values()]) await mark(d);

      for (const listed of await dueLeads(db, "email")) {
        // Read again: the person may have cancelled while an earlier email was going out.
        const [d] = await dueLeads(db, "email", listed.requestId);
        if (!d || !d.email || unmarked.has(keyOf(d))) continue;
        // One statement decides who sends, so two servers cannot both do it, and no connection is
        // held while the mail service answers. A claim made for an earlier advisor does not count.
        const claim = await db.query(
          `UPDATE agent_connect_requests SET advisor_alert_claimed_at = now()
            WHERE id = $1 AND assigned_at = $2::timestamptz AND assigned_agent_id = $3 AND status <> 'closed'
              AND advisor_alerted_for IS DISTINCT FROM assigned_at
              AND (advisor_alert_claimed_at IS NULL OR advisor_alert_claimed_at < assigned_at
                   OR advisor_alert_claimed_at < now() - interval '10 minutes')
            RETURNING id`,
          [d.requestId, d.assignedAt, d.agentId],
        );
        if (claim.rows.length === 0) continue;

        let timer: ReturnType<typeof setTimeout> | undefined;
        const ok = await Promise.race([
          send({ to: d.email, ...leadAlertEmail(d.name) }).catch(() => false),
          new Promise<boolean>((r) => { timer = setTimeout(() => r(false), timeoutMs); }),
        ]);
        clearTimeout(timer);
        if (!ok) {
          log.warn("lead_alert_email_not_sent", { requestId: d.requestId }); // the claim lapses, then it is tried again
          continue;
        }
        sent++;
        unmarked.set(keyOf(d), d);
        await mark(d);
      }
    } catch (err: any) {
      log.error("lead_alert_run_failed", { message: err?.message });
    } finally {
      running = false;
    }
    return sent;
  };
}

/** Off unless LEAD_ALERT_EMAILS=on, so a developer's PC with real settings never emails an advisor. */
export function startLeadAlertEmails(db: Queryable): void {
  if (process.env.LEAD_ALERT_EMAILS !== "on") return;
  if (!isMailConfigured()) {
    log.warn("lead_alerts_off", { reason: "mail not set up" });
    return;
  }
  const run = createLeadAlertJob(db);
  setInterval(() => void run(), 60_000).unref();
}
