/**
 * Consumer advisor requests (agent_connect_requests) and the lead the admin app
 * pushes into an advisor's list (agent_leads, via pushed_lead_id).
 *
 * "Unworked" matches the admin app's rule (admin-app api/leads/[id] advisorWorked)
 * minus the notes check, which needs the note text the admin app composes: the
 * lead is still "new" and the advisor has set no follow-up date. A lead the
 * advisor has started on stays with them.
 */
import { pool } from "../lib/db";

/** Unworked leads pushed from ONE consumer's requests. Bound: $1 = the consumer's id. */
export const DELETE_UNWORKED_PUSHED_LEADS_FOR_USER_SQL = `
  DELETE FROM agent_leads
   WHERE id IN (SELECT pushed_lead_id FROM agent_connect_requests
                 WHERE user_id = $1 AND pushed_lead_id IS NOT NULL)
     AND status = 'new' AND next_follow_up IS NULL`;

/** Removes the given pushed leads if unworked. Returns how many went. */
export async function removeUnworkedPushedLeads(leadIds: string[]): Promise<number> {
  if (leadIds.length === 0) return 0;
  const r = await pool.query(
    `DELETE FROM agent_leads
      WHERE id = ANY($1::uuid[]) AND status = 'new' AND next_follow_up IS NULL`,
    [leadIds]
  );
  return r.rowCount ?? 0;
}
