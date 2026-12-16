/* =========================================================
   WHO GETS BROKER TAGGING (and, later, commission and Earnings)

   Plan: docs/plans/2026-12-16-broker-commission-earnings.md, sections 0a and 9.

   One server answers both indsure.in and beta.indsure.in, so the new screens are gated here, on
   the server, not only hidden in the page:
     - COMMISSION_PILOT_AGENT_IDS: comma-separated advisor ids, or "*" for every advisor.
       Unset or empty = off for everyone (today's behaviour).
     - Paid plan only (founder, 2026-12-16: "all paid"). A limited Free advisor is refused.
     - Off until migration 050 has run (the brokers table exists), so deploying the server
       before the SQL changes nothing.
   ========================================================= */

import { pool } from "./db";
import { isLimitedFree } from "./entitlement";

export function inPilot(agentId: string, raw: string | undefined = process.env.COMMISSION_PILOT_AGENT_IDS): boolean {
  const list = (raw ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (list.includes("*")) return true;
  return list.includes(agentId.toLowerCase());
}

let ready: { ok: boolean; at: number } | null = null;

/** True once migration 050 has run. Remembered for a minute, so this is not a query per request. */
export async function brokerTablesReady(): Promise<boolean> {
  if (ready && Date.now() - ready.at < 60_000) return ready.ok;
  try {
    const r = await pool.query(
      `SELECT to_regclass('public.brokers') IS NOT NULL
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'sold_via') AS ok`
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
