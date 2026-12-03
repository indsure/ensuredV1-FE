// ============================================================================
// WhatsApp plug-in, 2026-11-30 gap list (docs/plans/2026-11-30-wa-bot-gaps.md).
// Read-only routes for the bot: upcoming birthdays, a customer's family, a lead's existing
// policies, and the top plans for a calculator result. Every query is scoped to the advisor
// the bot is acting for (scopedAgent), and nothing here writes.
// ============================================================================

import { floaterBirthdays, type HolderDetails } from "../../../shared/holderDetails";
import { sameName } from "../../../shared/personNames";
import { planMatchFor } from "../services/planRecommend";

type App = { get(path: string, h: (req: any, res: any) => unknown): unknown; post(path: string, h: (req: any, res: any) => unknown): unknown };
type Db = { query(text: string, params?: unknown[]): Promise<{ rows: any[] }> };
type Deps = {
  pool: Db;
  log: { error(msg: string, meta?: any): void; warn(msg: string, meta?: any): void };
  scopedAgent: (req: any, res: any) => Promise<string | null>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Today in India as y/m/d numbers (the portal's Home tile uses the advisor's own clock). */
function todayIST(now = new Date()): { y: number; m: number; d: number } {
  const s = new Date(now.getTime() + 330 * 60_000).toISOString();
  return { y: Number(s.slice(0, 4)), m: Number(s.slice(5, 7)), d: Number(s.slice(8, 10)) };
}

/** Days until the next birthday and its date, the same rule as the portal's upcomingBirthdays
 *  (frontend lib/home.ts): this year's date, or next year's if it has passed. */
export function nextBirthday(dob: string | null | undefined, today: { y: number; m: number; d: number }): { days: number; date: string } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dob ?? "");
  if (!m) return null;
  const t0 = Date.UTC(today.y, today.m - 1, today.d);
  let next = Date.UTC(today.y, Number(m[2]) - 1, Number(m[3]));
  if (next < t0) next = Date.UTC(today.y + 1, Number(m[2]) - 1, Number(m[3]));
  return { days: Math.round((next - t0) / 86_400_000), date: new Date(next).toISOString().slice(0, 10) };
}

export function registerWaMore(app: App, { pool, log, scopedAgent }: Deps) {
  const fail = (res: any, where: string, err: any) => {
    log.error(`wa ${where} failed`, { error: err?.message });
    res.status(500).json({ error: "Internal server error" });
  };

  /** Customers and floater members with a birthday in the next `days` days (7 or 30). */
  app.get("/api/internal/wa/birthdays", async (req, res) => {
    const agentId = await scopedAgent(req, res);
    if (!agentId) return;
    try {
      const days = Number(req.query.days) === 30 ? 30 : 7;
      const cust = await pool.query("SELECT id, name, phone, dob::text AS dob FROM customers WHERE agent_id = $1", [agentId]);
      // Floater members (migration 044). A database without the column simply has none.
      let held: any[] = [];
      try {
        held = (await pool.query(
          `SELECT id, customer_id, client_phone, holder_details FROM clients
            WHERE agent_id = $1 AND status = 'done' AND holder_details IS NOT NULL`,
          [agentId],
        )).rows;
      } catch (e: any) {
        if (e?.code !== "42703") throw e;
      }
      const people = new Map<string, { name: string | null; phone: string | null }>(
        cust.rows.map((c: any) => [c.id, { name: c.name, phone: c.phone }]),
      );
      const today = todayIST();
      const out: { name: string; holder: string | null; relation: string | null; phone: string | null; date: string; days: number }[] = [];
      for (const c of cust.rows) {
        const n = nextBirthday(c.dob, today);
        if (n && n.days <= days && c.name) out.push({ name: c.name, holder: null, relation: null, phone: c.phone ?? null, ...n });
      }
      for (const m of floaterBirthdays(held as { id: string; customer_id: string | null; client_phone: string | null; holder_details: HolderDetails | null }[], people, sameName)) {
        const n = nextBirthday(m.dob, today);
        if (n && n.days <= days) out.push({ name: m.name, holder: m.holder, relation: m.relation ?? null, phone: m.phone, ...n });
      }
      out.sort((a, b) => a.days - b.days || a.name.localeCompare(b.name));
      res.json({ days, birthdays: out });
    } catch (err: any) {
      fail(res, "birthdays", err);
    }
  });

  /** A customer's family: everyone in the same family (migration 044), with their relation. */
  app.get("/api/internal/wa/customers/:id/family", async (req, res) => {
    const agentId = await scopedAgent(req, res);
    if (!agentId) return;
    if (!UUID.test(String(req.params.id))) return res.status(400).json({ error: "BAD_ID" });
    try {
      let rows: any[] = [];
      let family: string | null = null;
      try {
        const me = await pool.query(
          `SELECT c.family_id, f.name AS family_name FROM customers c LEFT JOIN families f ON f.id = c.family_id AND f.agent_id = c.agent_id
            WHERE c.id = $1 AND c.agent_id = $2`,
          [req.params.id, agentId],
        );
        if (!me.rows.length) return res.status(404).json({ error: "NOT_FOUND" });
        const fid = me.rows[0].family_id;
        family = me.rows[0].family_name ?? null;
        if (fid) {
          rows = (await pool.query(
            `SELECT id, name, phone, relation, dob::text AS dob FROM customers
              WHERE agent_id = $1 AND family_id = $2 ORDER BY (relation = 'self') DESC, name`,
            [agentId, fid],
          )).rows;
        }
      } catch (e: any) {
        if (e?.code !== "42703" && e?.code !== "42P01") throw e; // before 044: no families
      }
      res.json({ family, members: rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone, relation: r.relation, self: r.id === req.params.id })) });
    } catch (err: any) {
      fail(res, "family", err);
    }
  });

  /** A lead's existing policies (lead_policies), newest due date first. */
  app.get("/api/internal/wa/leads/:id/policies", async (req, res) => {
    const agentId = await scopedAgent(req, res);
    if (!agentId) return;
    if (!UUID.test(String(req.params.id))) return res.status(400).json({ error: "BAD_ID" });
    try {
      const r = await pool.query(
        `SELECT id, insurance_type, insurer, policy_name, policyholder_name, premium, due_date::text AS due_date, spoken_to
           FROM lead_policies WHERE agent_id = $1 AND lead_id = $2
          ORDER BY due_date NULLS LAST, created_at`,
        [agentId, req.params.id],
      );
      res.json({ policies: r.rows });
    } catch (err: any) {
      fail(res, "lead policies", err);
    }
  });

  /** The calculator report's Plan Match (the same function as POST /api/agent/plan-match), so the
   *  chat shows the same picks the portal report shows. Body: { answers, min_si_lakhs }. */
  app.post("/api/internal/wa/plan-match", async (req, res) => {
    const agentId = await scopedAgent(req, res);
    if (!agentId) return;
    try {
      const lakhs = Number(req.body?.min_si_lakhs ?? 0);
      if (!Number.isFinite(lakhs) || lakhs < 0 || lakhs > 100000) return res.status(400).json({ error: "BAD_AMOUNT" });
      const r: any = await planMatchFor(agentId, req.body?.answers, lakhs);
      res.json({
        source: r.source,
        blocked: !!r.blocked,
        picks: (r.picks || []).map((p: any) => ({ insurer: p.insurer, plan_name: p.plan_name, variant: p.variant, met: p.met, needs: (p.needs || []).length })),
      });
    } catch (err: any) {
      fail(res, "plan match", err);
    }
  });
}
