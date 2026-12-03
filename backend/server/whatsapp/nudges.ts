// ============================================================================
// WhatsApp plug-in, 2026-12-03: the bot talks first (docs/plans/2026-12-03-wa-nudges.md).
// Read-only routes:
//   GET /api/internal/wa/brief-extras  one advisor: renewals in the next 30 days (IST dates,
//                                      renewed / lost ones left out), last week's numbers,
//                                      when the last brief went out, when they last wrote.
//   GET /api/internal/wa/nudge/views   every advisor due a "report was just opened" nudge.
// Nothing here writes. Nudges are logged by the bot through /api/internal/wa/messages with
// wa_message_id = 'nudge:<clientId>:<IST date>' (a UNIQUE column), which is what the
// 7-day "not nudged before" check below reads.
// ============================================================================

type App = { get(path: string, h: (req: any, res: any) => unknown): unknown };
type Db = { query(text: string, params?: unknown[]): Promise<{ rows: any[] }> };
type Deps = {
  pool: Db;
  log: { error(msg: string, meta?: any): void };
  scopedAgent: (req: any, res: any) => Promise<string | null>;
};

/** Today's date in India, as SQL. CURRENT_DATE is the database's (UTC) date. */
const TODAY_IST = "(now() AT TIME ZONE 'Asia/Kolkata')::date";

/** Who may get anything unprompted: the same rule as the morning brief (linked, allowlisted,
 *  paid, latest of MORNING OFF / ON is ON). */
export const ELIGIBLE_SQL = `
  SELECT l.agent_id, l.wa_number, COALESCE(a.full_name, a.name) AS name
    FROM whatsapp_link l
    JOIN wa_allowlist w ON w.agent_id = l.agent_id
    JOIN agents a ON a.id = l.agent_id
   WHERE l.status = 'active' AND COALESCE(a.plan, 'free') <> 'free'
     AND COALESCE((SELECT m.intent FROM wa_message m
                    WHERE m.agent_id = l.agent_id AND m.direction = 'out' AND m.intent IN ('morning_off', 'morning_on')
                    ORDER BY m.created_at DESC LIMIT 1), 'morning_on') = 'morning_on'`;

export function registerWaNudges(app: App, { pool, log, scopedAgent }: Deps) {
  const fail = (res: any, where: string, err: any) => {
    log.error(`wa ${where} failed`, { error: err?.message });
    res.status(500).json({ error: "Internal server error" });
  };

  app.get("/api/internal/wa/brief-extras", async (req, res) => {
    const agentId = await scopedAgent(req, res);
    if (!agentId) return;
    try {
      const [own, leads, week, seen] = await Promise.all([
        pool.query(
          `SELECT c.id, COALESCE(cu.name, c.policyholder_name) AS name, c.insurer, c.insurance_type,
                  to_char(c.expiry_date::date, 'YYYY-MM-DD') AS due_date,
                  (c.expiry_date::date - ${TODAY_IST}) AS days_left
             FROM clients c LEFT JOIN customers cu ON cu.id = c.customer_id AND cu.agent_id = c.agent_id
            WHERE c.agent_id = $1 AND c.expiry_date IS NOT NULL
              AND c.expiry_date::date BETWEEN ${TODAY_IST} AND ${TODAY_IST} + 30
              AND NOT EXISTS (SELECT 1 FROM policy_renewals pr
                               WHERE pr.agent_id = c.agent_id AND pr.client_id = c.id
                                 AND pr.due_date = c.expiry_date::date AND pr.status IN ('renewed', 'lost'))
            ORDER BY c.expiry_date ASC LIMIT 100`,
          [agentId],
        ),
        pool.query(
          `SELECT lp.id, l.name, lp.insurer, lp.insurance_type,
                  to_char(lp.due_date::date, 'YYYY-MM-DD') AS due_date,
                  (lp.due_date::date - ${TODAY_IST}) AS days_left
             FROM lead_policies lp JOIN agent_leads l ON l.id = lp.lead_id
            WHERE lp.agent_id = $1 AND lp.due_date IS NOT NULL
              AND lp.due_date::date BETWEEN ${TODAY_IST} AND ${TODAY_IST} + 30
            ORDER BY lp.due_date::date ASC LIMIT 100`,
          [agentId],
        ),
        // Last week = the previous Monday 00:00 to Sunday 24:00, India time.
        pool.query(
          `WITH w AS (
             SELECT ((date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') - interval '7 days') AT TIME ZONE 'Asia/Kolkata') AS since,
                    (date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS until)
           SELECT
             (SELECT count(*) FROM clients c, w WHERE c.agent_id = $1 AND c.status = 'done' AND c.created_at >= w.since AND c.created_at < w.until)::int AS checked,
             (SELECT count(*) FROM report_views v JOIN clients c ON c.id = v.client_id, w
               WHERE c.agent_id = $1 AND v.viewed_at >= w.since AND v.viewed_at < w.until)::int AS opened,
             (SELECT count(*) FROM agent_leads x, w WHERE x.agent_id = $1 AND x.created_at >= w.since AND x.created_at < w.until)::int AS leads`,
          [agentId],
        ),
        pool.query(
          `SELECT (SELECT max(created_at) FROM wa_message WHERE agent_id = $1 AND direction = 'out' AND intent = 'morning_brief'
                     AND created_at < (${TODAY_IST}::timestamp AT TIME ZONE 'Asia/Kolkata')) AS last_brief,
                  (SELECT max(created_at) FROM wa_message WHERE agent_id = $1 AND direction = 'in') AS last_inbound`,
          [agentId],
        ),
      ]);
      const row = (r: any, kind: "client" | "lead") => ({
        id: r.id, kind, name: r.name ?? null, insurer: r.insurer ?? null, insuranceType: r.insurance_type ?? null,
        dueDate: r.due_date, daysLeft: Number(r.days_left),
      });
      const renewals = [...own.rows.map((r) => row(r, "client")), ...leads.rows.map((r) => row(r, "lead"))]
        .sort((a, b) => a.daysLeft - b.daysLeft);
      const s = seen.rows[0] ?? {};
      res.json({
        renewals,
        lastWeek: week.rows[0] ?? { checked: 0, opened: 0, leads: 0 },
        lastBriefAt: s.last_brief ? new Date(s.last_brief).toISOString() : null,
        lastInboundAt: s.last_inbound ? new Date(s.last_inbound).toISOString() : null,
      });
    } catch (err) {
      fail(res, "brief extras", err);
    }
  });

  /* Reports opened in the last 30 minutes ("just opened" must be true; older opens are on the
     next brief's "Opened their report" line), one (the latest) per advisor. Left out: views in the
     first 15 minutes after the report was made (usually the advisor checking it), views
     before today's brief went out (the brief already lists them), clients nudged in the last
     7 days, advisors nudged in the last 2 hours, and advisors who have not written to the bot
     for 14 days. */
  app.get("/api/internal/wa/nudge/views", async (_req, res) => {
    try {
      const r = await pool.query(
        `WITH e AS (${ELIGIBLE_SQL}),
         v AS (
           SELECT DISTINCT ON (c.agent_id) c.agent_id, c.id AS client_id,
                  COALESCE(cu.name, c.policyholder_name) AS name, c.insurer, v.viewed_at
             FROM report_views v
             JOIN clients c ON c.id = v.client_id
             LEFT JOIN customers cu ON cu.id = c.customer_id AND cu.agent_id = c.agent_id
             JOIN e ON e.agent_id = c.agent_id
            WHERE v.viewed_at > now() - interval '30 minutes'
              AND v.viewed_at > c.created_at + interval '15 minutes'
              AND v.viewed_at > COALESCE((SELECT max(m.created_at) FROM wa_message m
                                           WHERE m.agent_id = c.agent_id AND m.direction = 'out' AND m.intent = 'morning_brief'
                                             AND m.created_at >= (${TODAY_IST}::timestamp AT TIME ZONE 'Asia/Kolkata')), '-infinity')
              AND NOT EXISTS (SELECT 1 FROM wa_message m
                               WHERE m.agent_id = c.agent_id AND m.wa_message_id LIKE 'nudge:' || c.id::text || ':%'
                                 AND m.created_at > now() - interval '7 days')
            ORDER BY c.agent_id, v.viewed_at DESC)
         SELECT v.agent_id, e.wa_number, v.client_id, v.name, v.insurer
           FROM v JOIN e ON e.agent_id = v.agent_id
          WHERE NOT EXISTS (SELECT 1 FROM wa_message m
                             WHERE m.agent_id = v.agent_id AND m.direction = 'out' AND m.intent = 'nudge_view'
                               AND m.created_at > now() - interval '2 hours')
            AND EXISTS (SELECT 1 FROM wa_message m
                         WHERE m.agent_id = v.agent_id AND m.direction = 'in' AND m.created_at > now() - interval '14 days')
          LIMIT 50`,
      );
      res.json({
        nudges: r.rows.map((x: any) => ({ agentId: x.agent_id, waNumber: x.wa_number, clientId: x.client_id, name: x.name ?? null, insurer: x.insurer ?? null })),
      });
    } catch (err) {
      fail(res, "nudge views", err);
    }
  });
}
