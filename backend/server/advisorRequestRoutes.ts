// A consumer asks for an advisor, and the advisor opens the one report they sent along (migration 056).
// Plan: docs/plans/2026-12-30-advisor-gets-report.md
//
// The report is never copied to the lead. The advisor's page reads it here, live, and every check runs
// on every open: their lead, their request, still open, still shared, still the person's own policy.
// Anything else answers a plain 404.

import type { Express } from "express";

import { pool } from "./lib/db";
import { log } from "./lib/logger";
import { sendMail } from "./lib/mailer";
import { deleteLeads, unworkedPushedLeadIds } from "./services/connectRequests";
import { shareSafeAddOns, shareSafeReport } from "./services/shareReport";
import { cleanConnectSource } from "../../shared/advisorPrompt";
import {
  SHARE_DAYS, isHealthVariant, leadReportState, sendsReport, wordingOf,
} from "../../shared/advisorShare";
import { shareDetails } from "../../shared/dataEntryShare";
import { ADD_ON_FINDINGS_KEY } from "../../shared/motorAddOns";

type Resolve = (req: any, res: any) => Promise<string | null>;
type Queryable = { query: (text: string, values?: unknown[]) => Promise<any> };
interface Deps {
  requireIndividual: Resolve;
  verifyJwt: Resolve;
  recordAccess: (req: any, agentId: string | null, clientId: string | null, action: string) => Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const clean = (v: unknown, max: number) =>
  (typeof v === "string" ? v.replace(/[\p{Cc}]/gu, "").trim().slice(0, max) : "");

/** Has 056 been run? Asked, not caught: a failed statement would abort the transaction around it. */
async function sharesReady(db: Queryable): Promise<boolean> {
  const r = await db.query("SELECT to_regclass('public.advisor_report_shares') IS NOT NULL AS ok");
  return r.rows[0]?.ok === true;
}

/** The newest choice on a request, with the policy it points at. */
const LATEST_SHARE = `
  LEFT JOIN LATERAL (
    SELECT * FROM advisor_report_shares x WHERE x.request_id = r.id ORDER BY x.created_at DESC, (x.ended_at IS NULL) DESC LIMIT 1
  ) s ON true
  LEFT JOIN individual_policies p ON p.id = s.policy_id AND p.user_id = r.user_id`;

export function registerAdvisorRequestRoutes(app: Express, { requireIndividual, verifyJwt, recordAccess }: Deps): void {
  /* ── Consumer: connect me to an advisor ──────────────────────────────────
     The ONLY place a signed-in consumer is lead-captured. Pressing the button is the consent: the form
     sends the id of the sentence above it (wordingId), and that is stored with the choice. The form
     used before 2026-12-30 sends a ticked box and no wordingId; it still works and sends no report. */
  app.post("/api/me/connect-agent", async (req, res) => {
    const userId = await requireIndividual(req, res);
    if (!userId) return;

    const name = clean(req.body?.name, 80);
    const phone = clean(req.body?.phone, 20);
    const topic = clean(req.body?.topic, 40) || null;
    const message = clean(req.body?.message, 1000) || null;
    const source = cleanConnectSource(req.body?.source);
    const city = clean(req.body?.city, 80) || null;

    if (!name) return res.status(400).json({ error: "Please share your name." });
    if (!/\d{7,}/.test(phone.replace(/\D/g, ""))) {
      return res.status(400).json({ error: "Please share a valid phone number." });
    }
    if (req.body?.consent !== true) {
      return res.status(400).json({ error: "Please send the request from the form, so you can see what is shared." });
    }
    const rawWording = req.body?.wordingId;
    const wording = wordingOf(rawWording);
    if (rawWording != null && !wording) {
      // A page from a newer or older release: never guess what the person agreed to.
      return res.status(409).json({ error: "This page is out of date. Please refresh it and try again." });
    }
    const wantsShare = !!wording && sendsReport(wording.variant);
    const policyId = typeof req.body?.policyId === "string" ? req.body.policyId : null;
    if (wantsShare && (!policyId || !UUID.test(policyId))) return res.status(404).json({ error: "Policy not found" });

    let saved: { id: string; existing: boolean; reportShared: boolean };
    let email: string | null = null;
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      // Holds a second tap until the first is saved, so one person never gets two open requests.
      const prof = await db.query("SELECT email FROM individual_profiles WHERE id = $1 FOR UPDATE", [userId]);
      email = prof.rows[0]?.email ?? null;

      if (wantsShare) {
        const own = await db.query("SELECT insurance_type FROM individual_policies WHERE id = $1 AND user_id = $2", [policyId, userId]);
        if (!own.rows[0]) {
          await db.query("ROLLBACK");
          return res.status(404).json({ error: "Policy not found" });
        }
        // The health sentence says "health details"; the other one does not. They must not be swapped.
        if (((own.rows[0].insurance_type || "health") === "health") !== isHealthVariant(wording!.variant)) {
          await db.query("ROLLBACK");
          return res.status(409).json({ error: "This page is out of date. Please refresh it and try again." });
        }
      }

      const open = await db.query(
        "SELECT id FROM agent_connect_requests WHERE user_id = $1 AND status <> 'closed' ORDER BY created_at DESC",
        [userId]
      );
      const existing = open.rows.length > 0;
      let requestIds: string[] = open.rows.map((r: any) => r.id);
      if (!existing) {
        const ins = await db.query(
          `INSERT INTO agent_connect_requests (user_id, name, phone, email, topic, message, consent, source, city)
           VALUES ($1, $2, $3, $4, $5, $6, true, $7, $8) RETURNING id`,
          [userId, name, phone, email, topic, message, source, city]
        );
        requestIds = [ins.rows[0].id];
      }

      /* An open request keeps its topic and message: the lead's note is compared with them to tell
         whether the advisor has started. Only the report choice can change, and only when the form
         offered one. "New cover" and the old form offer none, so they leave an earlier choice alone. */
      let reportShared = false;
      const offered = !!wording && wording.variant !== "none";
      if (wording && (offered || !existing) && (await sharesReady(db))) {
        await db.query(
          "UPDATE advisor_report_shares SET ended_at = now(), ended_reason = 'replaced' WHERE request_id = ANY($1::uuid[]) AND ended_at IS NULL",
          [requestIds]
        );
        await db.query(
          `INSERT INTO advisor_report_shares (request_id, user_id, policy_id, shared, wording_id, created_at, expires_at)
           SELECT id, $2, $3, $4, $5, clock_timestamp(), CASE WHEN $4 THEN now() + make_interval(days => $6) END
             FROM unnest($1::uuid[]) AS id`,
          [requestIds, userId, wantsShare ? policyId : null, wantsShare, rawWording, SHARE_DAYS]
        );
        reportShared = wantsShare;
      }
      await db.query("COMMIT");
      saved = { id: requestIds[0], existing, reportShared };
    } catch (err: any) {
      await db.query("ROLLBACK").catch(() => {});
      log.error("connect_agent_failed", { message: err?.message });
      return res.status(500).json({ error: "Internal server error" });
    } finally {
      db.release();
    }

    if (saved.existing) return res.json({ ok: true, ...saved });

    // Remember the answer so the report never asks again. Its own try: the request is already saved,
    // and a missing column (migration 048 not run) must not turn it into an error the person retries.
    try {
      await pool.query(
        `UPDATE individual_profiles
            SET advisor_prompt = 'yes', advisor_prompt_at = now(), advisor_prompt_count = advisor_prompt_count + 1
          WHERE id = $1`,
        [userId]
      );
    } catch (e: any) {
      if (e?.code !== "42703") log.error("advisor_prompt_yes_not_saved", { message: e?.message });
    }

    // Best-effort team notification, never blocks the response. Name and phone only: the message can
    // describe the person's cover, and email is not the place for it.
    const notifyTo = process.env.AGENT_CONNECT_NOTIFY_EMAIL;
    if (notifyTo) {
      void sendMail({
        to: notifyTo,
        subject: `New advisor request: ${name}${topic ? ` (${topic})` : ""}`,
        replyTo: email ?? undefined,
        text: [
          "A consumer asked to be connected with an advisor.",
          "",
          `Request ID: ${saved.id}`,
          `Name: ${name}`,
          `Phone: ${phone}`,
          `City: ${city ?? "-"}`,
          `Topic: ${topic ?? "-"}`,
          `From: ${source ?? "-"}`,
          "",
          "Open the admin app to assign an advisor.",
        ].join("\n"),
      });
    }
    return res.json({ ok: true, ...saved });
  });

  /* ── Consumer: withdraw an advisor request ───────────────────────────────
     Withdrawing is as easy as asking. Ends the report share, closes the open request and takes the
     lead back out of the advisor's list if they have not started on it. A lead the advisor has already
     worked stays with them, without the report; the response says so and the page tells the person. */
  app.post("/api/me/connect-agent/cancel", async (req, res) => {
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;
      const open = await pool.query("SELECT id FROM agent_connect_requests WHERE user_id = $1 AND status <> 'closed'", [userId]);
      if (open.rows.length === 0) return res.json({ ok: true, closed: 0, advisorKept: false, reportEnded: false });
      let reportEnded = false;
      if (await sharesReady(pool)) {
        const ended = await pool.query(
          "UPDATE advisor_report_shares SET ended_at = now(), ended_reason = 'cancelled' WHERE user_id = $1 AND ended_at IS NULL RETURNING shared",
          [userId]
        );
        reportEnded = ended.rows.some((r: any) => r.shared);
      }
      const { unworked, pushed } = await unworkedPushedLeadIds(pool, userId, { openOnly: true });
      const removed = await deleteLeads(pool, unworked);
      // A removed lead is no longer anyone's: clear the pointer so the admin app does not try to move
      // or delete a row that is gone.
      await pool.query(
        `UPDATE agent_connect_requests
            SET status = 'closed',
                pushed_lead_id = CASE WHEN pushed_lead_id = ANY($2::uuid[]) THEN NULL ELSE pushed_lead_id END
          WHERE user_id = $1 AND status <> 'closed'`,
        [userId, unworked]
      );
      return res.json({ ok: true, closed: open.rows.length, advisorKept: removed < pushed, reportEnded });
    } catch (err: any) {
      log.error("connect_agent_cancel_failed", { message: err?.message });
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Consumer: which of my policies an advisor can open right now ───────── */
  app.get("/api/me/shared-policies", async (req, res) => {
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;
      if (!(await sharesReady(pool))) return res.json({ policyIds: [] });
      const r = await pool.query(
        `SELECT DISTINCT policy_id FROM advisor_report_shares
          WHERE user_id = $1 AND shared AND ended_at IS NULL AND expires_at > now() AND policy_id IS NOT NULL`,
        [userId]
      );
      return res.json({ policyIds: r.rows.map((x: any) => x.policy_id) });
    } catch (err: any) {
      log.error("shared_policies_failed", { message: err?.message });
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Advisor: which of my leads came from IndSure, and is there a report ──
     No report content: only what the lead card shows. */
  app.get("/api/agent/lead-requests", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;
      const ready = await sharesReady(pool);
      const r = await pool.query(
        `SELECT r.pushed_lead_id AS lead_id, r.message, r.topic, r.created_at AS asked_at, r.status AS request_status
                ${ready ? `, s.shared, s.wording_id, s.policy_id, s.ended_at, (s.expires_at <= now()) AS expired,
                p.status AS policy_status, p.insurance_type, p.filename, p.extracted_data,
                (p.report_data IS NOT NULL) AS has_report, p.insurer, p.policy_name, p.policyholder_name, p.sum_insured,
                p.expiry_date` : ""}
           FROM agent_connect_requests r
           JOIN agent_leads l ON l.id = r.pushed_lead_id AND l.agent_id = $1
           ${ready ? LATEST_SHARE : ""}
          WHERE r.assigned_agent_id = $1`,
        [agentId]
      );
      res.setHeader("Cache-Control", "no-store");
      return res.json({
        requests: r.rows.map((x: any) => ({
          lead_id: x.lead_id,
          message: x.message,
          topic: x.topic,
          asked_at: x.asked_at,
          report: ready ? leadReportState({ ...x, readable: readable(x) }) : null,
        })),
      });
    } catch (err: any) {
      log.error("lead_requests_failed", { message: err?.message });
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Advisor: the report itself ──────────────────────────────────────────
     Columns are named one by one: the stored file, its name and its address never leave this function. */
  app.get("/api/agent/leads/:id/shared-report", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;
      res.setHeader("Cache-Control", "no-store");
      const none = () => res.status(404).json({ error: "REPORT_NOT_AVAILABLE" });
      if (!UUID.test(req.params.id) || !(await sharesReady(pool))) return none();

      const r = await pool.query(
        `SELECT p.id, p.insurance_type, p.filename, p.report_data, p.extracted_data, p.score, p.insurer, p.policy_name,
                p.policyholder_name, p.sum_insured, p.expiry_date, p.renewal_date::text AS renewal_date, p.created_at
           FROM agent_leads l
           JOIN agent_connect_requests r ON r.pushed_lead_id = l.id AND r.assigned_agent_id = l.agent_id AND r.status <> 'closed'
           JOIN advisor_report_shares s ON s.request_id = r.id AND s.ended_at IS NULL AND s.shared AND s.expires_at > now()
           JOIN individual_policies p ON p.id = s.policy_id AND p.user_id = r.user_id AND p.status = 'done'
          WHERE l.id = $1 AND l.agent_id = $2
          LIMIT 1`,
        [req.params.id, agentId]
      );
      const p = r.rows[0];
      if (!p) return none();

      const summary = {
        insurance_type: p.insurance_type || "health",
        insurer: p.insurer, policy_name: p.policy_name, policyholder_name: p.policyholder_name,
        score: p.score, sum_insured: p.sum_insured, renewal_date: p.renewal_date, created_at: p.created_at,
        from_scan: p.report_data?.read_from_scan === true || p.extracted_data?.read_from_scan === true,
      };
      const details = shareDetails(p);
      if (!details && !(summary.insurance_type === "health" && p.report_data)) return none();

      void recordAccess(req, agentId, null, `lead_report_read:${p.id}`);
      if (details) {
        return res.json({
          kind: "data_entry", ...summary,
          insurance_type: details.type, fields: details.fields, by_hand: details.byHand,
          add_ons: shareSafeAddOns(p.extracted_data?.[ADD_ON_FINDINGS_KEY], p.extracted_data),
        });
      }
      return res.json({ kind: "audit", ...summary, report_data: shareSafeReport(p.report_data) });
    } catch (err: any) {
      log.error("lead_shared_report_failed", { message: err?.message });
      return res.status(500).json({ error: "Internal server error" });
    }
  });
}

/** Will the report page have something to show? The same test the report route makes. */
function readable(x: any): boolean {
  if ((x.insurance_type || "health") === "health" && x.has_report) return true;
  return shareDetails({ ...x, report_data: x.has_report ? {} : null }) !== null;
}
