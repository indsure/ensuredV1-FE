/**
 * After a policy is read: store the customer details read from it, and file the policy under
 * an existing customer when the match is certain. Plan: docs/plans/2026-11-30-customer-details-and-families.md
 *
 * Certain means (same mobile or same email) AND the same name, or the same name AND the same
 * date of birth. A shared phone alone is never enough: families share one number, and a son's
 * policy carrying his father's mobile must not be filed under the father.
 *
 * It never creates a customer (the advisor confirms that with one tap), never writes to
 * `customers`, never touches a policy that already has a customer, and never touches one the
 * advisor tagged or untagged by hand (`customer_locked`).
 *
 * Runs before migration 044 too: every failure is logged and swallowed, because a missing
 * column must never cost the advisor the policy they just uploaded.
 */
import { pool } from "../lib/db";
import type { HolderDetails } from "../../../shared/holderDetails";
import { phoneKey, sameName } from "../../../shared/personNames";

type CustomerRow = { id: string; name: string; phone: string | null; email: string | null; dob: string | null };

/** Pure: the one customer this policy certainly belongs to, or null. */
export function certainCustomer(
  customers: CustomerRow[],
  holderName: string | null,
  holder: HolderDetails | null,
): string | null {
  if (!holderName) return null;
  const mobile = holder?.mobile ?? null;
  const email = holder?.email?.toLowerCase() ?? null;
  const dob = holder?.dob ?? null;
  const hits = customers.filter((c) => {
    if (!sameName(c.name, holderName)) return false;
    if (mobile && phoneKey(c.phone) === mobile) return true;
    if (email && (c.email ?? "").trim().toLowerCase() === email) return true;
    if (dob && c.dob && String(c.dob).slice(0, 10) === dob) return true;
    return false;
  });
  return hits.length === 1 ? hits[0].id : null;
}

export async function saveHolderAndLink(opts: {
  clientId: string;
  agentId: string;
  holder: HolderDetails | null | undefined;
  /** The policyholder name as stored on the policy (the fallback when holder.name is empty). */
  holderName: string | null | undefined;
}): Promise<void> {
  const { clientId, agentId } = opts;
  const holder = opts.holder ?? null;
  try {
    if (holder) {
      // Advisor-typed phone / email win: only an empty box is filled.
      await pool.query(
        `UPDATE clients SET
           holder_details = $3,
           client_phone = COALESCE(NULLIF(client_phone, ''), $4),
           client_email = COALESCE(NULLIF(client_email, ''), $5)
         WHERE id = $1 AND agent_id = $2`,
        [clientId, agentId, JSON.stringify(holder), holder.mobile, holder.email],
      );
    }

    const row = await pool.query(
      `SELECT customer_id, customer_locked FROM clients WHERE id = $1 AND agent_id = $2`,
      [clientId, agentId],
    );
    const c = row.rows[0];
    if (!c || c.customer_id || c.customer_locked || !holder) return;

    const customers = await pool.query(
      `SELECT id, name, phone, email, left(dob::text, 10) AS dob FROM customers WHERE agent_id = $1`,
      [agentId],
    );
    const id = certainCustomer(customers.rows, holder.name || opts.holderName || null, holder);
    if (!id) return;
    await pool.query(
      `UPDATE clients SET customer_id = $3
        WHERE id = $1 AND agent_id = $2 AND customer_id IS NULL AND customer_locked = false`,
      [clientId, agentId, id],
    );
  } catch (err: any) {
    console.warn(`[customerLink] client ${clientId}: ${err?.message ?? err}`);
  }
}
