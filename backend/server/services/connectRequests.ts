/**
 * Consumer advisor requests (agent_connect_requests) and the lead the admin app
 * pushes into an advisor's list (agent_leads, via pushed_lead_id).
 *
 * "Worked" is the admin app's own rule (shared/advisorPrompt pushedLeadWorked):
 * status moved, a follow-up set, or the notes changed. A worked lead stays with
 * the advisor.
 */
import { pushedLeadWorked } from "../../../shared/advisorPrompt";

type Queryable = { query: (text: string, values?: unknown[]) => Promise<any> };

/** Pushed leads from this consumer's requests that the advisor has not worked. */
export async function unworkedPushedLeadIds(
  db: Queryable,
  userId: string,
  opts: { openOnly: boolean },
): Promise<{ unworked: string[]; pushed: number }> {
  const r = await db.query(
    `SELECT r.topic, r.message, l.id AS lead_id, l.status, l.notes, l.next_follow_up
       FROM agent_connect_requests r
       JOIN agent_leads l ON l.id = r.pushed_lead_id
      WHERE r.user_id = $1 ${opts.openOnly ? "AND r.status <> 'closed'" : ""}`,
    [userId]
  );
  const rows: any[] = r?.rows ?? [];
  return {
    unworked: rows.filter((row) => !pushedLeadWorked(row, row)).map((row) => row.lead_id),
    pushed: rows.length,
  };
}

/** Removes the given leads. Returns how many went. */
export async function deleteLeads(db: Queryable, leadIds: string[]): Promise<number> {
  if (leadIds.length === 0) return 0;
  const r = await db.query("DELETE FROM agent_leads WHERE id = ANY($1::uuid[])", [leadIds]);
  return r?.rowCount ?? 0;
}
