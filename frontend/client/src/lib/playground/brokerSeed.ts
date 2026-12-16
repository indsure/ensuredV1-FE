/**
 * Playground (demo) fakes for "sold through" (services/brokerRoutes.ts on the server).
 * The broker names are made up and checked against the IRDAI register: none is a real broker.
 * The feature is always on in the demo. Broker values live on the demo store's policy rows,
 * so the policy page and lists read them through the mock database like any other column.
 */
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const DEMO_BROKERS = [
  "Sahyog Insurance Brokers", "Mitra Insurance Broking", "Shubh Insurance Brokers", "Aakar Insurance Brokers",
  "Abhay Insurance Broking", "Adarsh Insurance Brokers", "Neelkanth Insurance Brokers", "Tara Insurance Broking",
].map((name, i) => ({ id: `demo-broker-${i + 1}`, name, reg: null, category: "Demo broker", aliases: [], active: true }));

let pins = new Set(["demo-broker-1", "demo-broker-2", "demo-broker-3"]);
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

function write(row: any, next: any, bulk: string | null) {
  const old = pick(row);
  const action = !old.sold_via ? "set" : !next.sold_via ? "remove" : "change";
  Object.assign(row, next);
  log.unshift({ id: String(++n), client_id: row.id, action, old, new: { ...next }, bulk, at: new Date().toISOString() });
}

export function playgroundBrokerApi(url: string, init: any, store: () => any): Response | null {
  if (!/\/api\/agent\/(features|brokers|broker-pins|broker-bulk|policies\/[^/]+\/(broker|history))/.test(url)) return null;
  const st = store();
  const method = (init?.method ?? "GET").toUpperCase();
  let body: any = {};
  try { body = JSON.parse(init?.body ?? "{}"); } catch { /* ignore */ }
  const at = (re: RegExp) => { const m = url.match(re); return m ? decodeURIComponent(m[1]) : null; };
  const rows: any[] = st.clients ?? [];
  const missing = json({ error: "NOT_FOUND", message: "Not found" }, 404);

  if (url.includes("/api/agent/features")) return json({ brokers: true });

  if (url.includes("/api/agent/brokers/not-set")) {
    return json({
      rows: rows.filter((r) => !r.sold_via).map((r) => ({
        id: r.id, policyholder_name: r.policyholder_name ?? r.name ?? null, insurer: r.insurer ?? null,
        insurance_type: r.insurance_type ?? null, expiry_date: r.expiry_date ?? null,
        policy_number: r.policy_identifier || r.extracted_data?.policy_number || null,
      })),
    });
  }
  if (url.includes("/api/agent/brokers")) {
    const used: Record<string, number> = {};
    for (const r of rows) {
      const k = r.broker_id ?? r.sold_via ?? "not_set";
      used[k] = (used[k] ?? 0) + 1;
    }
    return json({ brokers: DEMO_BROKERS, pins: [...pins], used });
  }

  const pin = at(/\/api\/agent\/broker-pins\/([^/?]+)/);
  if (pin) {
    if (method === "DELETE") pins.delete(pin);
    else if (DEMO_BROKERS.some((b) => b.id === pin)) pins.add(pin);
    else return missing;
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

