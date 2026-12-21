/* =========================================================
   WHO GETS BROKER TAGGING (and, later, commission and Earnings)

   Plan: docs/plans/2026-12-16-broker-commission-earnings.md, sections 0a and 9.

   One server answers both indsure.in and beta.indsure.in, so the new screens are gated here, on
   the server, not only hidden in the page:
     - COMMISSION_PILOT_AGENT_IDS: comma-separated advisor ids, or "*" for every advisor.
       Unset or empty = off for everyone (today's behaviour).
     - Paid plan only (founder, 2026-12-16: "all paid"). A limited Free advisor is refused.
     - Off until migrations 050 and 053 have run (053 = brokers of an advisor's own), so a server
       that is ahead of the SQL hides these screens instead of failing on them.
   ========================================================= */

import { pool } from "./db";
import { isLimitedFree } from "./entitlement";

export function inPilot(agentId: string, raw: string | undefined = process.env.COMMISSION_PILOT_AGENT_IDS): boolean {
  const list = (raw ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (list.includes("*")) return true;
  return list.includes(agentId.toLowerCase());
}

let ready: { ok: boolean; at: number } | null = null;

/** True once migrations 050 and 053 have run. Remembered for a minute, so this is not a query per request. */
export async function brokerTablesReady(): Promise<boolean> {
  if (ready && Date.now() - ready.at < 60_000) return ready.ok;
  try {
    const r = await pool.query(
      `SELECT to_regclass('public.brokers') IS NOT NULL
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'sold_via')
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'brokers' AND column_name = 'agent_id') AS ok`
    );
    ready = { ok: r.rows[0]?.ok === true, at: Date.now() };
  } catch {
    ready = { ok: false, at: Date.now() };
  }
  return ready.ok;
}

export type BrokerAccess = "on" | "not_in_pilot" | "needs_upgrade" | "not_ready";

export async function brokerAccess(agentId: string): Promise<BrokerAccess> {
  if (!inPilot(agentId)) return "not_in_pilot";
  if (!(await brokerTablesReady())) return "not_ready";
  if (await isLimitedFree(agentId)) return "needs_upgrade";
  return "on";
}

/* ── Commission and Earnings (migration 051) ──────────────────────────────
   Its own switch, so it can be turned off without touching broker tagging:
     - EARNINGS_PILOT_AGENT_IDS: comma-separated advisor ids, or "*". Empty = off.
     - Needs broker tagging on as well, a paid plan, and migration 051. */

let ready051: { ok: boolean; at: number } | null = null;

/** True once migration 051 has run. Remembered for a minute. */
export async function commissionTablesReady(): Promise<boolean> {
  if (ready051 && Date.now() - ready051.at < 60_000) return ready051.ok;
  try {
    const r = await pool.query(
      `SELECT to_regclass('public.commission_payments') IS NOT NULL
          AND to_regclass('public.commission_rates') IS NOT NULL AS ok`
    );
    ready051 = { ok: r.rows[0]?.ok === true, at: Date.now() };
  } catch {
    ready051 = { ok: false, at: Date.now() };
  }
  return ready051.ok;
}

export async function earningsAccess(agentId: string): Promise<BrokerAccess> {
  if (!inPilot(agentId, process.env.EARNINGS_PILOT_AGENT_IDS)) return "not_in_pilot";
  const brokers = await brokerAccess(agentId);
  if (brokers !== "on") return brokers;
  if (!(await commissionTablesReady())) return "not_ready";
  return "on";
}
