// ============================================================================
// WhatsApp plug-in, 2026-12-30: "you have a new lead" (docs/plans/2026-12-30-advisor-lead-alert.md).
//   GET  /api/internal/wa/lead-alerts        advisors to message now, with the leads that are waiting
//   POST /api/internal/wa/lead-alerts/sent   one advisor's leads were announced: do not list them again
// Who gets one: the same advisors as the morning brief (ELIGIBLE_SQL), at most once in 30 minutes.
// Which leads: services/leadAlerts.ts dueLeads(), the same rule the email uses.
// Neither route returns anything about the person who asked.
// ============================================================================

import { alertsReady, dueLeads } from "../services/leadAlerts";
import { ELIGIBLE_SQL } from "./nudges";

type Handler = (req: any, res: any) => unknown;
type App = { get(path: string, h: Handler): unknown; post(path: string, h: Handler): unknown };
type Deps = {
  pool: { query(text: string, params?: unknown[]): Promise<{ rows: any[] }> };
  log: { error(msg: string, meta?: any): void };
  scopedAgent: (req: any, res: any) => Promise<string | null>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** assigned_at::text as Postgres writes it. Not Date.parse, which may refuse this form. */
const PG_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2})?$/;

export function registerWaLeadAlerts(app: App, { pool, log, scopedAgent }: Deps) {
  app.get("/api/internal/wa/lead-alerts", async (_req, res) => {
    try {
      if (!(await alertsReady(pool))) return res.json({ alerts: [] });
      const due = await dueLeads(pool, "whatsapp");
      if (due.length === 0) return res.json({ alerts: [] });
      const who = await pool.query(
        `WITH e AS (${ELIGIBLE_SQL})
         SELECT e.agent_id, e.wa_number FROM e
          WHERE e.agent_id = ANY($1::uuid[])
            AND NOT EXISTS (SELECT 1 FROM wa_message m
                             WHERE m.agent_id = e.agent_id AND m.direction = 'out' AND m.intent = 'lead_alert'
                               AND m.created_at > now() - interval '30 minutes')`,
        [[...new Set(due.map((d) => d.agentId))]],
      );
      res.json({
        alerts: who.rows.map((w: any) => ({
          agentId: w.agent_id,
          waNumber: w.wa_number,
          leads: due.filter((d) => d.agentId === w.agent_id).map((d) => ({ requestId: d.requestId, assignedAt: d.assignedAt })),
        })),
      });
    } catch (err: any) {
      log.error("wa lead alerts failed", { error: err?.message });
      res.status(500).json({ error: "Internal server error" });
    }
  });

  app.post("/api/internal/wa/lead-alerts/sent", async (req, res) => {
    const agentId = await scopedAgent(req, res);
    if (!agentId) return;
    try {
      const leads: any[] = Array.isArray(req.body?.leads) ? req.body.leads.slice(0, 200) : [];
      if (!leads.length || leads.some((l) => !UUID.test(String(l?.requestId)) || !PG_TIME.test(String(l?.assignedAt)))) {
        return res.status(400).json({ error: "bad leads" });
      }
      // Only the assignment that was announced: a lead moved in the meantime stays due.
      const r = await pool.query(
        `UPDATE agent_connect_requests r
            SET advisor_wa_alerted_for = r.assigned_at, advisor_wa_alerted_at = now()
           FROM unnest($2::uuid[], $3::text[]) AS x(id, assigned_at)
          WHERE r.id = x.id AND r.assigned_agent_id = $1 AND r.assigned_at = x.assigned_at::timestamptz
          RETURNING r.id`,
        [agentId, leads.map((l) => l.requestId), leads.map((l) => l.assignedAt)],
      );
      res.json({ marked: r.rows.length });
    } catch (err: any) {
      log.error("wa lead alerts mark failed", { error: err?.message });
      res.status(500).json({ error: "Internal server error" });
    }
  });
}
