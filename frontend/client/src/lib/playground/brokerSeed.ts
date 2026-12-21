/**
 * Playground (demo) fakes for "sold through" and the advisor's own brokers (services/brokerRoutes.ts
 * on the server). The names are made up and checked against the IRDAI register: none is a real broker.
 * The feature is always on in the demo. Broker values live on the demo store's policy rows,
 * so the policy page and lists read them through the mock database like any other column.
 */
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

interface DemoBroker { id: string; name: string; reg: string | null; category: string; aliases: string[]; active: boolean; own: boolean }
/** Local shops the advisor added: not on the IRDAI register. */
const OWN_NAMES = ["Verma Insurance Point", "Shree Ganesh Insurance Services"];
const DEMO_BROKERS: DemoBroker[] = [
  "Sahyog Insurance Brokers", "Mitra Insurance Broking", "Shubh Insurance Brokers", "Aakar Insurance Brokers",
  "Abhay Insurance Broking", "Adarsh Insurance Brokers", "Neelkanth Insurance Brokers", "Tara Insurance Broking",
].map((name, i) => ({ id: `demo-broker-${i + 1}`, name, reg: null, category: "Demo broker", aliases: [], active: true, own: false }));
DEMO_BROKERS.push(...OWN_NAMES.map((name, i) => ({ id: `demo-broker-${i + 9}`, name, reg: null, category: "Demo broker", aliases: [], active: true, own: true })));

interface Kept { broker_id: string; starred: boolean; contact_name: string | null; contact_phone: string | null; archived: boolean }
/** Made-up people; the numbers are placeholders, not anyone's phone. */
const firstKept = (): Kept[] => [
  { broker_id: "demo-broker-1", starred: true, contact_name: "Nilesh Shah", contact_phone: "90000 20001", archived: false },
  { broker_id: "demo-broker-2", starred: true, contact_name: "Kavita Rao", contact_phone: "90000 20002", archived: false },
  { broker_id: "demo-broker-3", starred: true, contact_name: null, contact_phone: null, archived: false },
  { broker_id: "demo-broker-9", starred: false, contact_name: "Sanjay Verma", contact_phone: "90000 20003", archived: false },
];
let kept = firstKept();
const keptFor = (id: string): Kept => {
  let k = kept.find((x) => x.broker_id === id);
  if (!k) { k = { broker_id: id, starred: false, contact_name: null, contact_phone: null, archived: false }; kept.push(k); }
  return k;
};
const nameOf = (r: any): string | null => r?.sold_via === "broker" ? DEMO_BROKERS.find((b) => b.id === r.broker_id)?.name ?? null
  : r?.sold_via === "direct" ? "Direct" : r?.broker_other_name ?? null;
type Log = { id: string; client_id: string; action: string; old: any; new: any; bulk: string | null; at: string };
let log: Log[] = [];
let n = 0;

const pick = (r: any) => ({
  sold_via: r?.sold_via ?? null, broker_id: r?.broker_id ?? null,
  broker_other_name: r?.broker_other_name ?? null, broker_ref: r?.broker_ref ?? null,
});

function read(body: any) {
  const via = body?.sold_via;
  if (via === "broker" && DEMO_BROKERS.some((b) => b.id === body.broker_id)) return { sold_via: "broker", broker_id: body.broker_id, broker_other_name: null, broker_ref: body.broker_ref || null };
  if (via === "direct") return { sold_via: "direct", broker_id: null, broker_other_name: null, broker_ref: body.broker_ref || null };
  if (via === "other" && String(body.broker_other_name ?? "").trim()) return { sold_via: "other", broker_id: null, broker_other_name: String(body.broker_other_name).trim(), broker_ref: body.broker_ref || null };
  return null;
}

/* ── The demo book, already tagged ──────────────────────────────────────────
   So a client sees the feature at work, not an empty card: most finished policies carry a broker
   (more often the first three), some were sold direct, a few went through local shops the advisor
   added, and about a dozen are still "Not set" for the banner and the bulk page. Fixed per
   policy, never random, so every visit shows the same book. */

type Tag = ReturnType<typeof pick>;
const broker = (n: number, ref: string | null = null): Tag =>
  ({ sold_via: "broker", broker_id: `demo-broker-${n}`, broker_other_name: null, broker_ref: ref });
const direct = (ref: string | null = null): Tag => ({ sold_via: "direct", broker_id: null, broker_other_name: null, broker_ref: ref });
const REF_PREFIX = ["SIB", "MIB", "SHB", "AKB", "ABI", "ADB", "NKB", "TIB"];

/** The cast the demo tour talks about. Missing = left "Not set". */
const NAMED: Record<string, Tag> = {
  "pol-1": broker(1, "SIB/HL/26/01187"),
  "pol-2": direct(),
  "pol-3": broker(2, "MIB-4471"),
  "pol-4": broker(3, "SHB/26/0932"),
  "pol-6": broker(1),
  "pol-7": broker(9),
  "pol-7b": broker(7, "NKB/MT/7718"),
  "pol-8": direct(),
  "pol-12": broker(8),
  "pol-13": broker(1, "SIB/TL/25/00412"),
  "pol-14": direct(),
};

/** Last year's policy (tagged) and this year's renewal (not yet), for "Same broker as last year?". */
export const DEMO_RENEWAL = { previous: "bulk-pol-0", renewal: "bulk-pol-90" };

function bulkTag(i: number): Tag | null {
  if (`bulk-pol-${i}` === DEMO_RENEWAL.renewal || i % 11 === 4) return null;
  if (i % 7 === 2) return direct();
  if (i % 13 === 6) return broker(9);
  const b = [1, 1, 1, 2, 2, 3, 3, 4, 5, 6, 7, 8][(i * 5) % 12];
  return broker(b, i % 2 === 0 ? `${REF_PREFIX[b - 1]}/26/${String(1000 + i * 37).padStart(5, "0")}` : null);
}

/** The server's rule for a phone number typed in: empty, or at least 10 digits. */
export const badPhone = (v: unknown) => !!String(v ?? "").trim() && String(v).replace(/\D/g, "").length < 10;
export const BAD_PHONE = { error: "BAD_PHONE", message: "That phone number looks wrong. Type all 10 digits." };

/** Tags the demo store's policies and writes the history a real book would have. Called once,
 *  when the store is built. */
export function seedDemoBrokers(clients: any[]): void {
  kept = firstKept();
  const entries: Omit<Log, "id">[] = [];
  for (const row of clients) {
    if (row.status !== "done") continue;
    const m = /^bulk-pol-(\d+)$/.exec(String(row.id));
    const tag = m ? bulkTag(Number(m[1])) : NAMED[row.id] ?? null;
    if (!tag) continue;
    Object.assign(row, tag);
    entries.push({ client_id: row.id, action: "set", old: pick(null), new: { ...tag, broker_name: nameOf(tag) }, bulk: null, at: row.created_at });
  }

  // Suresh Agarwal's floater was first put under the wrong broker, then corrected two days ago.
  const first = entries.find((e) => e.client_id === "pol-1");
  if (first) {
    const wrong = broker(2);
    first.new = { ...wrong, broker_name: nameOf(wrong) };
    entries.push({ client_id: "pol-1", action: "change", old: wrong, new: { ...broker(1, "SIB/HL/26/01187"), broker_name: nameOf(broker(1)) }, bulk: null,
      at: new Date(Date.now() - 2 * 86_400_000).toISOString() });
  }

  const previous = clients.find((r) => r.id === DEMO_RENEWAL.previous);
  const renewal = clients.find((r) => r.id === DEMO_RENEWAL.renewal);
  if (previous?.sold_via && renewal && !renewal.sold_via) renewal.renewed_from = previous.id;

  entries.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  log = entries.map((e, i) => ({ ...e, id: String(entries.length - i) }));
  n = entries.length;
}

function write(row: any, next: any, bulk: string | null) {
  const old = pick(row);
  const action = !old.sold_via ? "set" : !next.sold_via ? "remove" : "change";
  Object.assign(row, next);
  log.unshift({ id: String(++n), client_id: row.id, action, old, new: { ...next, broker_name: nameOf(next) }, bulk, at: new Date().toISOString() });
}

/* For the commission card (earningsSeed.ts), which reads and saves the broker with the rest. */
export const demoBrokerOf = (row: any) => pick(row);
export const demoBrokerLog = (id: string) =>
  log.filter((l) => l.client_id === id).map((l) => ({ id: l.id, area: "broker", action: l.action, old: l.old, new: l.new, by: "you", at: l.at }));
/** False = that broker is not in the list. */
export function saveDemoBroker(row: any, body: any): boolean {
  const next = read(body);
  if (!next) return false;
  if (body.broker_ref === undefined) next.broker_ref = row.broker_ref ?? null;
  if (JSON.stringify(pick(row)) !== JSON.stringify(next)) write(row, next, null);
  return true;
}

export function playgroundBrokerApi(url: string, init: any, store: () => any): Response | null {
  if (!/\/api\/agent\/(features|brokers|broker-pins|broker-bulk|policies\/[^/]+\/(broker|history))/.test(url)) return null;
  const st = store();
  const method = (init?.method ?? "GET").toUpperCase();
  let body: any = {};
  try { body = JSON.parse(init?.body ?? "{}"); } catch { /* ignore */ }
  const at = (re: RegExp) => { const m = url.match(re); return m ? decodeURIComponent(m[1]) : null; };
  const rows: any[] = st.clients ?? [];
  // Like the server: counts and the not-set list cover finished policies only.
  const done = rows.filter((r) => r.status === "done");
  const missing = json({ error: "NOT_FOUND", message: "Not found" }, 404);

  if (url.includes("/api/agent/features")) return json({ brokers: true, earnings: true });

  if (url.includes("/api/agent/brokers/not-set")) {
    return json({
      rows: done.filter((r) => !r.sold_via).map((r) => ({
        id: r.id, policyholder_name: r.policyholder_name ?? r.name ?? null, insurer: r.insurer ?? null,
        insurance_type: r.insurance_type ?? null, expiry_date: r.expiry_date ?? null,
        policy_number: r.policy_identifier || r.extracted_data?.policy_number || null,
      })),
    });
  }
  if (url.includes("/api/agent/brokers")) {
    const used: Record<string, number> = {};
    for (const r of done) {
      const k = r.broker_id ?? r.sold_via ?? "not_set";
      used[k] = (used[k] ?? 0) + 1;
    }
    if (method === "GET") {
      return json({ brokers: DEMO_BROKERS, pins: kept.filter((k) => k.starred).map((k) => k.broker_id), kept, used });
    }
    if (badPhone(body.contact_phone)) return json(BAD_PHONE, 400);
    const contact = (k: Kept) => {
      if (body.contact_name !== undefined) k.contact_name = String(body.contact_name).trim() || null;
      if (body.contact_phone !== undefined) k.contact_phone = String(body.contact_phone).trim() || null;
    };
    const same = (x: string) => x.replace(/\s/g, "").toLowerCase();
    if (method === "POST") {
      const typed = String(body.name ?? "").replace(/\s+/g, " ").trim();
      let b = DEMO_BROKERS.find((x) => (body.broker_id ? x.id === body.broker_id : same(x.name) === same(typed)));
      const added = !b;
      if (!b) {
        if (!typed) return json({ error: "NAME_REQUIRED", message: "Type the broker's name." }, 400);
        b = { id: `demo-own-${++n}`, name: typed, reg: null, category: "Demo broker", aliases: [], active: true, own: true };
        DEMO_BROKERS.push(b);
      }
      const k = keptFor(b.id);
      k.starred = true; k.archived = false;
      contact(k);
      return json({ ok: true, id: b.id, name: b.name, own: b.own, added });
    }
    const id = at(/\/api\/agent\/brokers\/([^/?]+)/);
    const b = DEMO_BROKERS.find((x) => x.id === id);
    if (!b) return missing;
    if (method === "DELETE") {
      // Same rule as the server: only one the advisor added, on no policy.
      if (!b.own) return json({ error: "NOT_YOURS", message: "Only a broker you added can be deleted. Archive this one instead." }, 409);
      if (used[b.id]) return json({ error: "BROKER_IN_USE", policies: used[b.id], message: `${b.name} is on ${used[b.id]} ${used[b.id] === 1 ? "policy" : "policies"}, so it cannot be deleted. Archive it instead.` }, 409);
      DEMO_BROKERS.splice(DEMO_BROKERS.indexOf(b), 1);
      kept = kept.filter((k) => k.broker_id !== b.id);
      return json({ ok: true });
    }
    if (body.name !== undefined && b.own && String(body.name).trim()) b.name = String(body.name).replace(/\s+/g, " ").trim();
    const k = keptFor(b.id);
    contact(k);
    if (typeof body.archived === "boolean") k.archived = body.archived;
    return json({ ok: true });
  }

  const pin = at(/\/api\/agent\/broker-pins\/([^/?]+)/);
  if (pin) {
    if (!DEMO_BROKERS.some((b) => b.id === pin)) return missing;
    keptFor(pin).starred = method !== "DELETE";
    return json({ ok: true });
  }

  const undo = at(/\/api\/agent\/broker-bulk\/([^/]+)\/undo/);
  if (undo) {
    const mine = log.filter((l) => l.bulk === undo);
    if (!mine.length) return missing;
    let undone = 0;
    for (const l of mine) {
      const row = rows.find((r) => r.id === l.client_id);
      if (row && JSON.stringify(pick(row)) === JSON.stringify(l.new)) { write(row, l.old, null); undone++; }
    }
    return json({ ok: true, undone, kept: mine.length - undone });
  }
  if (url.includes("/api/agent/broker-bulk")) {
    const next = read(body);
    if (!next) return json({ error: "SOLD_VIA_REQUIRED", message: "Pick who these policies were sold through." }, 400);
    const bulk = `demo-bulk-${++n}`;
    let updated = 0;
    for (const id of body.ids ?? []) {
      const row = rows.find((r) => r.id === id);
      if (row && !row.sold_via) { write(row, next, bulk); updated++; }
    }
    return json({ ok: true, bulk_id: bulk, updated, skipped: (body.ids?.length ?? 0) - updated });
  }

  const one = at(/\/api\/agent\/policies\/([^/]+)\/broker/);
  if (one) {
    const row = rows.find((r) => r.id === one);
    if (!row) return missing;
    const next = read(body);
    if (!next) return json({ error: "BAD_BROKER", message: "Pick who this policy was sold through." }, 400);
    const changed = JSON.stringify(pick(row)) !== JSON.stringify(next);
    if (changed) write(row, next, null);
    return json({ ok: true, changed, ...next });
  }
  const hist = at(/\/api\/agent\/policies\/([^/]+)\/history/);
  if (hist) {
    return json({
      rows: log.filter((l) => l.client_id === hist).map((l) => ({ id: l.id, area: "broker", action: l.action, old: l.old, new: l.new, by: "you", at: l.at })),
    });
  }
  return null;
}

/** Manual add in the demo: keep the picked broker on the new row. */
export function demoManualBroker(body: any): Record<string, unknown> {
  return read(body) ?? {};
}

