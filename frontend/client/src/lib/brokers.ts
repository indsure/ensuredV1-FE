/**
 * "Sold through": which broker each policy was sold through, and the advisor's own list of brokers
 * (migrations 050 and 053, services/brokerRoutes.ts).
 * All manual: the advisor picks or types every value. Nothing is read off a document or suggested.
 *
 * Shown only when the server says so (GET /api/agent/features): pilot list, paid plan, migration
 * run. The four broker columns are read in their own query, never added to a list's main select,
 * so a list still loads if this code ever reaches a database without them.
 */
import { useEffect, useState } from "react";
import { apiFetch, apiJson } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { isPlaygroundMode } from "@/lib/playground/mode";

export type SoldVia = "broker" | "direct" | "other";

export interface BrokerTag {
  sold_via: SoldVia | null;
  broker_id: string | null;
  broker_other_name: string | null;
  broker_ref: string | null;
}

export interface Broker {
  id: string;
  name: string;
  reg: string | null;
  category: string | null;
  aliases: string[];
  active: boolean;
  /** Added by this advisor, seen by nobody else. */
  own?: boolean;
}

/** What the advisor keeps about a broker: in my list, who to call, archived. */
export interface KeptBroker {
  broker_id: string;
  starred: boolean;
  contact_name: string | null;
  contact_phone: string | null;
  archived: boolean;
}

export interface BrokerList {
  brokers: Broker[];
  pins: string[];
  kept?: KeptBroker[];
  /** Policies per broker id, plus "direct", "other" and "not_set". */
  used: Record<string, number>;
}

export const NOT_SET: BrokerTag = { sold_via: null, broker_id: null, broker_other_name: null, broker_ref: null };

const send = <T = any>(path: string, method: string, body?: unknown) =>
  apiJson<T>(apiFetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
const enc = encodeURIComponent;

/* ── Is it on for me? ── */

export interface Features { brokers: boolean; earnings: boolean }
const OFF: Features = { brokers: false, earnings: false };
let featureAsk: Promise<Features> | null = null;
let featureAt = 0;
let featureWho = "";

/** Whose answers the caches hold: another advisor signing in on the same tab, or the demo,
 *  must never be shown the last one's answer, stars or counts. */
async function who(): Promise<string> {
  if (isPlaygroundMode()) return "demo";
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user.id ?? "signed-out";
  } catch {
    return "signed-out";
  }
}

/** Broker tagging (050) and Earnings (051), from one request. */
export async function fetchFeatures(): Promise<Features> {
  const me = await who();
  // Asked again after 5 minutes, so switching the pilot on shows without a reload.
  if (!featureAsk || me !== featureWho || Date.now() - featureAt > 300_000) {
    featureAt = Date.now();
    featureWho = me;
    featureAsk = send<{ brokers?: boolean; earnings?: boolean }>("/api/agent/features", "GET")
      .then((r) => ({ brokers: r?.brokers === true, earnings: r?.brokers === true && r?.earnings === true }))
      .catch(() => {
        // Off on any failure (an older server has no such route). Asked again a minute later,
        // not on every page.
        featureAt = Date.now() - 240_000;
        return OFF;
      });
  }
  return featureAsk;
}

export const fetchBrokerFeature = async () => (await fetchFeatures()).brokers;

export function useBrokerFeature(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    void fetchBrokerFeature().then((v) => { if (live) setOn(v); });
    return () => { live = false; };
  }, []);
  return on;
}

/* ── The broker list ── */

let listAsk: Promise<BrokerList> | null = null;
let listWho = "";

export async function fetchBrokerList(fresh = false): Promise<BrokerList> {
  const me = await who();
  if (!listAsk || fresh || me !== listWho) {
    listWho = me;
    listAsk = send<BrokerList>("/api/agent/brokers", "GET").catch((e) => {
      listAsk = null;
      throw e;
    });
  }
  return listAsk;
}

export function useBrokerList(enabled: boolean): { list: BrokerList | null; reload: () => void; failed: boolean } {
  const [list, setList] = useState<BrokerList | null>(null);
  const [failed, setFailed] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    fetchBrokerList(n > 0)
      .then((l) => { if (live) { setList(l); setFailed(false); } })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [enabled, n]);
  return { list, reload: () => setN((x) => x + 1), failed };
}

/* ── My brokers ── */

export interface MyBroker extends Broker { policies: number; contact: { name: string | null; phone: string | null }; archived: boolean }

/** Brokers the advisor added, uses or keeps a contact for: most used first. Archived ones are
 *  marked, not left out, so a page can offer to bring them back. */
export function myBrokers(list: BrokerList | null): MyBroker[] {
  if (!list) return [];
  const kept = new Map((list.kept ?? []).map((k) => [k.broker_id, k]));
  const pins = new Set(list.pins);
  return list.brokers.flatMap((b) => {
    const k = kept.get(b.id);
    const policies = list.used[b.id] ?? 0;
    if (!b.own && !policies && !pins.has(b.id) && !k?.archived && !k?.contact_name && !k?.contact_phone) return [];
    return [{ ...b, policies, contact: { name: k?.contact_name ?? null, phone: k?.contact_phone ?? null }, archived: k?.archived === true }];
  }).sort((a, b) => b.policies - a.policies || a.name.localeCompare(b.name));
}

export interface BrokerContact { contact_name?: string; contact_phone?: string }
/** One from the shared list (broker_id), or a typed name. A name already there comes back as it is. */
export const addBroker = (b: ({ broker_id: string } | { name: string }) & BrokerContact) =>
  send<{ ok: true; id: string; name: string; own: boolean; added: boolean }>("/api/agent/brokers", "POST", b);
export const editBroker = (id: string, b: BrokerContact & { name?: string; archived?: boolean }) =>
  send(`/api/agent/brokers/${enc(id)}`, "PATCH", b);
/** Only a broker the advisor added, on no policy; the server refuses the rest. */
export const deleteBroker = (id: string) => send(`/api/agent/brokers/${enc(id)}`, "DELETE");

/* ── Searching ── */

// Words nearly every broker's name has, so typing them does not narrow anything.
const FILLER = new Set(["insurance", "insurances", "broker", "brokers", "broking", "brokerage", "services", "service",
  "pvt", "private", "ltd", "limited", "india", "the", "and", "of", "co", "company"]);
const words = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);

/** Every typed word must start a word of the name or of one of its other names; or the IRDAI number matches;
 *  or the typed words run together start a word of the name, words also run together ("policy bazaar"
 *  finds "Policybazaar", "policybazaar" finds "Policy Bazaar", "sura" does not find "Insurance"). */
export function brokerMatches(b: Broker, query: string): boolean {
  const q = words(query);
  if (!q.length) return true;
  if (b.reg && q.length === 1 && b.reg.toLowerCase() === q[0]) return true;
  const meaningful = q.filter((w) => !FILLER.has(w));
  const need = meaningful.length ? meaningful : q;
  const joined = need.join("");
  return [b.name, ...b.aliases].some((name) => {
    const have = words(name);
    if (need.every((w) => have.some((h) => h.startsWith(w)))) return true;
    return joined.length >= 4 && have.some((_, i) => have.slice(i).join("").startsWith(joined));
  });
}

/** Same name, whatever the capitals and spaces: the server's own rule for "already there". */
export const sameName = (a: string, b: string) => a.replace(/\s/g, "").toLowerCase() === b.replace(/\s/g, "").toLowerCase();

export function searchBrokers(list: Broker[], query: string, limit = 40): Broker[] {
  const out: Broker[] = [];
  for (const b of list) {
    if (!b.active) continue;
    if (brokerMatches(b, query)) out.push(b);
    if (out.length >= limit) break;
  }
  return out;
}

/* ── Showing a policy's broker ── */

export function brokerName(tag: BrokerTag | null | undefined, list: BrokerList | null, t: (k: string) => string): string | null {
  if (!tag?.sold_via) return null;
  if (tag.sold_via === "direct") return t("broker.direct");
  if (tag.sold_via === "other") return tag.broker_other_name || t("broker.other");
  return list?.brokers.find((b) => b.id === tag.broker_id)?.name ?? t("broker.a_broker");
}

/* ── Reading and saving ── */

const TAG_COLS = "id, sold_via, broker_id, broker_other_name, broker_ref";

/** Every policy's broker, by policy id. Empty (and ok: false) if the columns are not there. */
export async function fetchBrokerTags(agentId: string): Promise<{ ok: boolean; tags: Map<string, BrokerTag> }> {
  try {
    const rows = await fetchAllRows<any>((from, to) =>
      supabase.from("clients").select(TAG_COLS).eq("agent_id", agentId).order("id").range(from, to) as any);
    return { ok: true, tags: new Map(rows.map((r) => [r.id, toTag(r)])) };
  } catch {
    return { ok: false, tags: new Map() };
  }
}

export async function fetchPolicyBroker(id: string): Promise<{ tag: BrokerTag; renewedFrom: BrokerTag | null } | null> {
  try {
    const { data, error } = await supabase.from("clients").select(`${TAG_COLS}, renewed_from`).eq("id", id).maybeSingle();
    if (error || !data) return null;
    let renewedFrom: BrokerTag | null = null;
    const from = (data as any).renewed_from;
    if (from) {
      const old = await supabase.from("clients").select(TAG_COLS).eq("id", from).maybeSingle();
      if (!old.error && old.data && (old.data as any).sold_via) renewedFrom = toTag(old.data);
    }
    return { tag: toTag(data), renewedFrom };
  } catch {
    return null;
  }
}

function toTag(r: any): BrokerTag {
  const via = r?.sold_via;
  return {
    sold_via: via === "broker" || via === "direct" || via === "other" ? via : null,
    broker_id: r?.broker_id ?? null,
    broker_other_name: r?.broker_other_name ?? null,
    broker_ref: r?.broker_ref ?? null,
  };
}

export const savePolicyBroker = (id: string, tag: BrokerTag) =>
  send<BrokerTag & { changed: boolean }>(`/api/agent/policies/${enc(id)}/broker`, "PATCH", tag);

export interface HistoryRow {
  id: string;
  area: string;
  action: "set" | "change" | "remove" | string;
  old: BrokerTag | null;
  /** broker_name: kept in the row, so it still reads after a broker is deleted. */
  new: (BrokerTag & { broker_name?: string | null }) | null;
  by: "you" | "ops" | "system" | string;
  at: string;
}
export const fetchPolicyHistory = async (id: string) =>
  (await send<{ rows?: HistoryRow[] }>(`/api/agent/policies/${enc(id)}/history`, "GET")).rows ?? [];

export interface NotSetPolicy {
  id: string;
  policyholder_name: string | null;
  insurer: string | null;
  insurance_type: string | null;
  expiry_date: string | null;
  policy_number: string | null;
}
export const fetchNotSet = async () => (await send<{ rows?: NotSetPolicy[] }>("/api/agent/brokers/not-set", "GET")).rows ?? [];
export const bulkSetBroker = (ids: string[], tag: BrokerTag) =>
  send<{ bulk_id: string; updated: number; skipped: number }>("/api/agent/broker-bulk", "POST", { ids, ...tag });
export const undoBulkBroker = (bulkId: string) =>
  send<{ undone: number; kept: number }>(`/api/agent/broker-bulk/${enc(bulkId)}/undo`, "POST", {});

/** The form fields /api/agent/analyze reads for "sold through". "later" = Not set. */
export function brokerFormFields(tag: BrokerTag | "later"): Record<string, string> {
  if (tag === "later" || !tag.sold_via) return { sold_via: "later" };
  const out: Record<string, string> = { sold_via: tag.sold_via };
  if (tag.broker_id) out.broker_id = tag.broker_id;
  if (tag.broker_other_name) out.broker_other_name = tag.broker_other_name;
  if (tag.broker_ref) out.broker_ref = tag.broker_ref;
  return out;
}
