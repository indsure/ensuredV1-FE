/**
 * Families: an advisor groups customers who are one household. Never automatic: the portal
 * only SUGGESTS a pair, with the reason, and the advisor taps "Add to family" or "Not family".
 * Plan: docs/plans/2026-11-30-customer-details-and-families.md (section 11 fixes 12, 13).
 *
 * The rules themselves are in shared/familyMatch.ts.
 */
import { supabase } from "@/lib/supabase";
import { assertCrmWritable } from "@/lib/entitlement";
import { familyNameFor, pairKey } from "@shared/familyMatch";
import type { Customer } from "@/lib/customers";

export * from "@shared/familyMatch";

export type Family = { id: string; agent_id: string; name: string; created_at: string };

/* ── Database ─────────────────────────────────────────────────────────── */

export async function fetchFamilies(agentId: string): Promise<Family[]> {
  const { data, error } = await supabase.from("families").select("*").eq("agent_id", agentId);
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function fetchDismissed(agentId: string): Promise<Set<string>> {
  const { data, error } = await supabase.from("family_dismissals").select("customer_a, customer_b").eq("agent_id", agentId);
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((r: any) => pairKey(r.customer_a, r.customer_b)));
}

/** Put `other` in `me`'s family, creating one when neither has a family yet. */
export async function joinFamily(agentId: string, me: Customer, other: Customer): Promise<string> {
  assertCrmWritable();
  let familyId = me.family_id || other.family_id || null;
  if (!familyId) {
    const { data, error } = await supabase
      .from("families")
      .insert({ agent_id: agentId, name: familyNameFor(me) })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    familyId = data.id as string;
  }
  for (const c of [me, other]) {
    if (c.family_id === familyId) continue;
    const { error } = await supabase.from("customers").update({ family_id: familyId }).eq("id", c.id);
    if (error) throw new Error(error.message);
  }
  return familyId;
}

export async function leaveFamily(customerId: string): Promise<void> {
  assertCrmWritable();
  const { error } = await supabase.from("customers").update({ family_id: null }).eq("id", customerId);
  if (error) throw new Error(error.message);
}

export async function dismissPair(agentId: string, x: string, y: string): Promise<void> {
  assertCrmWritable();
  const [customer_a, customer_b] = x < y ? [x, y] : [y, x];
  const { error } = await supabase.from("family_dismissals").insert({ agent_id: agentId, customer_a, customer_b });
  if (error && !/duplicate/i.test(error.message)) throw new Error(error.message);
}
