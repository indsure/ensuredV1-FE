/**
 * Which broker each policy was sold through, and the advisor's own list of brokers
 * (docs/plans/2026-12-16-broker-commission-earnings.md, sections 5 and 21). All manual: the
 * advisor picks or types every value; nothing is read off a document or suggested.
 *
 * NEVER PUT AN OLDER VERSION OF THIS FILE BACK. Since migration 053 the brokers table also holds
 * brokers an advisor added for themselves (brokers.agent_id), which only that advisor may see.
 * Every read of the table here says so (SEEN_BY); a version without it shows them to everybody.
 *
 * Every advisor query carries the agent id verified from the JWT. Functions take a `db`, so they
 * are tested against a fake one. Changes to the four broker columns on clients are logged by the
 * database triggers of migration 050, whoever makes them; this file only sets
 * indsure.bulk_id / indsure.actor_* inside a transaction when a change is a bulk one.
 */
import type { Db, SaveResult } from "./policyValueStore";
import { isId, type RunTx } from "./bookStore";

export type SoldVia = "broker" | "direct" | "other";

export interface BrokerChoice {
  sold_via: SoldVia | null; // null = Not set
  broker_id: string | null;
  broker_other_name: string | null;
  broker_ref: string | null;
}

/** The shared list (agent_id null) and the advisor's own brokers, never another advisor's. */
const SEEN_BY = (param: string) => `(agent_id IS NULL OR agent_id = ${param}::uuid)`;
/** Names are the same broker whatever the capitals and spaces (the unique index of 053). */
const NAME_KEY = "lower(regexp_replace(name, '\\s', '', 'g'))";
export const nameKey = (name: string) => name.replace(/\s/g, "").toLowerCase();
const MY_BROKERS_MAX = 200;

export const NOT_SET: BrokerChoice = { sold_via: null, broker_id: null, broker_other_name: null, broker_ref: null };
export const BULK_MAX = 500;

const bad = (error: string, message: string, status = 400): SaveResult => ({ status, body: { error, message } });
const notFound = (what = "Policy") => bad("NOT_FOUND", `${what} not found`, 404);
export const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
};

/** A phone number as typed, kept as digits. Null when empty; undefined when it is not a number to call. */
export function readPhone(v: unknown): string | null | undefined {
  const raw = clean(v, 40);
  if (!raw) return null;
  const digits = raw.replace(/[^\d+]/g, "");
  return digits.replace(/\D/g, "").length < 10 || digits.length > 16 ? undefined : digits;
}
export const BAD_PHONE = "That phone number looks wrong. Type all 10 digits.";

export type ReadChoice =
  | { sent: false }
  | { sent: true; ok: true; value: BrokerChoice }
  | { sent: true; ok: false; message: string };

/**
 * Reads "sold through" from a JSON body or a multipart form (where everything is a string).
 * Not sent at all (today's portal on indsure.in) = { sent: false }: the caller writes exactly
 * what it wrote before. "later" or empty = Not set.
 */
export function readBrokerChoice(input: any): ReadChoice {
  if (!input || typeof input !== "object" || input.sold_via === undefined) return { sent: false };
  const via = input.sold_via === null ? "" : String(input.sold_via).trim().toLowerCase();
  if (via === "" || via === "later") return { sent: true, ok: true, value: NOT_SET };
  const ref = clean(input.broker_ref, 60);
  if (via === "direct") return { sent: true, ok: true, value: { sold_via: "direct", broker_id: null, broker_other_name: null, broker_ref: ref } };
  if (via === "broker") {
    if (!isId(input.broker_id)) return { sent: true, ok: false, message: "Pick the broker from the list." };
    return { sent: true, ok: true, value: { sold_via: "broker", broker_id: input.broker_id.toLowerCase(), broker_other_name: null, broker_ref: ref } };
  }
  if (via === "other") {
    const name = clean(input.broker_other_name, 120);
    if (!name) return { sent: true, ok: false, message: "Type the broker's name." };
    return { sent: true, ok: true, value: { sold_via: "other", broker_id: null, broker_other_name: name, broker_ref: ref } };
  }
  return { sent: true, ok: false, message: "Pick who this policy was sold through." };
}

/** A broker can be picked only while active. `keep` = the broker the policy already has.
 *  Without the advisor's id only shared brokers pass, so a caller that forgets it leaks nothing. */
export async function brokerUsable(db: Db, choice: BrokerChoice, keep: string | null = null, agentId: string | null = null): Promise<boolean> {
  if (choice.sold_via !== "broker") return true;
  if (choice.broker_id && choice.broker_id === keep) return true;
  const r = await db.query(`SELECT 1 FROM brokers WHERE id = $1 AND active AND ${SEEN_BY("$2")}`, [choice.broker_id, agentId]);
  return !!r.rows[0];
}

const same = (a: BrokerChoice, b: any) =>
  (a.sold_via ?? null) === (b?.sold_via ?? null) && (a.broker_id ?? null) === (b?.broker_id ?? null)
  && (a.broker_other_name ?? null) === (b?.broker_other_name ?? null) && (a.broker_ref ?? null) === (b?.broker_ref ?? null);

/* ── The broker list ───────────────────────────────────────────────────── */

/**
 * Every shared broker and the caller's own (inactive ones too, so a policy that has one still
 * shows its name), what the caller keeps about them (in my list, contact person, archived), how
 * many of the caller's policies use each, and how many are Not set.
 */
export async function listBrokers(db: Db, agentId: string): Promise<SaveResult> {
  const [brokers, pins, used] = await Promise.all([
    db.query(`SELECT id, name, irdai_reg_no, category, aliases, active, agent_id FROM brokers WHERE ${SEEN_BY("$1")} ORDER BY name`, [agentId]),
    db.query("SELECT broker_id, starred, contact_name, contact_phone, archived_at FROM agent_broker_pins WHERE agent_id = $1", [agentId]),
    db.query(
      `SELECT coalesce(broker_id::text, coalesce(sold_via, 'not_set')) AS k, count(*)::int AS n
         FROM clients WHERE agent_id = $1 AND status = 'done' GROUP BY 1`,
      [agentId]
    ),
  ]);
  const counts: Record<string, number> = {};
  for (const r of used.rows) counts[r.k] = r.n;
  return {
    status: 200,
    body: {
      brokers: brokers.rows.map((b: any) => ({
        id: b.id, name: b.name, reg: b.irdai_reg_no ?? null, category: b.category ?? null,
        aliases: Array.isArray(b.aliases) ? b.aliases : [], active: b.active !== false, own: !!b.agent_id,
      })),
      pins: pins.rows.filter((p: any) => p.starred && !p.archived_at).map((p: any) => p.broker_id),
      kept: pins.rows.map((p: any) => ({
        broker_id: p.broker_id, starred: p.starred === true, contact_name: p.contact_name ?? null,
        contact_phone: p.contact_phone ?? null, archived: !!p.archived_at,
      })),
      used: counts,
    },
  };
}

export async function setPin(db: Db, agentId: string, brokerId: string, on: boolean): Promise<SaveResult> {
  if (!isId(brokerId)) return notFound("Broker");
  if (!on) {
    // The row may hold the contact person, so the star is taken off, never the row.
    await db.query("UPDATE agent_broker_pins SET starred = false WHERE agent_id = $1 AND broker_id = $2", [agentId, brokerId]);
    return { status: 200, body: { ok: true } };
  }
  const ok = await db.query(`SELECT 1 FROM brokers WHERE id = $1 AND active AND ${SEEN_BY("$2")}`, [brokerId, agentId]);
  if (!ok.rows[0]) return notFound("Broker");
  if (await tooMany(db, agentId)) return bad("TOO_MANY", TOO_MANY);
  await db.query(
    `INSERT INTO agent_broker_pins (agent_id, broker_id) VALUES ($1, $2)
     ON CONFLICT (agent_id, broker_id) DO UPDATE SET starred = true, archived_at = NULL`,
    [agentId, brokerId]
  );
  return { status: 200, body: { ok: true } };
}

/* ── My brokers ────────────────────────────────────────────────────────── */

const TOO_MANY = `You can keep up to ${MY_BROKERS_MAX} brokers. Archive one you do not use.`;
async function tooMany(db: Db, agentId: string): Promise<boolean> {
  const n = await db.query("SELECT count(*)::int AS n FROM agent_broker_pins WHERE agent_id = $1 AND archived_at IS NULL", [agentId]);
  return (n.rows[0]?.n ?? 0) >= MY_BROKERS_MAX;
}

type Contact = { name?: string | null; phone?: string | null };
/** The contact person: a field that is not sent stays as it is. */
function readContact(body: any): { ok: true; v: Contact } | { ok: false; r: SaveResult } {
  const v: Contact = {};
  if (body?.contact_name !== undefined) v.name = clean(body.contact_name, 80);
  if (body?.contact_phone !== undefined) {
    const p = readPhone(body.contact_phone);
    if (p === undefined) return { ok: false, r: bad("BAD_PHONE", BAD_PHONE) };
    v.phone = p;
  }
  return { ok: true, v };
}

/** Adds the broker to my list or changes what I keep about it. */
async function keepBroker(tx: Db, agentId: string, brokerId: string, c: Contact, o: { starred?: boolean; archived?: boolean }) {
  await tx.query(
    `INSERT INTO agent_broker_pins (agent_id, broker_id, starred, contact_name, contact_phone, archived_at)
     VALUES ($1, $2, coalesce($3::boolean, false), $5::text, $7::text, CASE WHEN $8::boolean THEN now() END)
     ON CONFLICT (agent_id, broker_id) DO UPDATE SET
       starred = coalesce($3::boolean, agent_broker_pins.starred),
       contact_name = CASE WHEN $4::boolean THEN $5::text ELSE agent_broker_pins.contact_name END,
       contact_phone = CASE WHEN $6::boolean THEN $7::text ELSE agent_broker_pins.contact_phone END,
       archived_at = CASE WHEN $8::boolean IS NULL THEN agent_broker_pins.archived_at
                          WHEN $8::boolean THEN coalesce(agent_broker_pins.archived_at, now()) END`,
    [agentId, brokerId, o.starred ?? null, c.name !== undefined, c.name ?? null, c.phone !== undefined, c.phone ?? null, o.archived ?? null]
  );
}

/**
 * Adds a broker to my list: one picked from the shared list (broker_id), or a name I typed. A name
 * that is already there, shared or mine, whatever the capitals and spaces, gives that broker back
 * and brings it out of the archive; only a new name makes a broker of my own, which no other
 * advisor sees. A shared broker Ops switched off cannot be used, so its name makes my own.
 */
export async function addBroker(runTx: RunTx, agentId: string, body: any): Promise<SaveResult> {
  const c = readContact(body);
  if (!c.ok) return c.r;
  const picked = body?.broker_id ?? null;
  const name = clean(body?.name, 160);
  if (picked !== null) { if (!isId(picked)) return notFound("Broker"); }
  else if (!name) return bad("NAME_REQUIRED", "Type the broker's name.");
  return runTx<SaveResult>(async (tx) => {
    if (await tooMany(tx, agentId)) return bad("TOO_MANY", TOO_MANY);
    const find = () => (picked
      ? tx.query(`SELECT id, name, agent_id FROM brokers WHERE id = $1 AND active AND ${SEEN_BY("$2")}`, [picked, agentId])
      : tx.query(
        `SELECT id, name, agent_id FROM brokers WHERE active AND ${SEEN_BY("$2")} AND ${NAME_KEY} = $1
          ORDER BY (agent_id IS NOT NULL) DESC, name, id LIMIT 1`, [nameKey(name!), agentId]));
    let b = (await find()).rows[0];
    let added = false;
    if (!b && picked) return notFound("Broker");
    if (!b) {
      const ins = await tx.query(
        "INSERT INTO brokers (name, source, agent_id) VALUES ($1, 'advisor', $2) ON CONFLICT DO NOTHING RETURNING id, name, agent_id", [name, agentId]);
      added = !!ins.rows[0];
      b = ins.rows[0] ?? (await find()).rows[0]; // a double tap: the first one made it
      if (!b) return bad("TRY_AGAIN", "Could not add the broker. Please try again.", 409);
    }
    await keepBroker(tx, agentId, b.id, c.v, { starred: true, archived: false });
    return { status: 200, body: { ok: true, id: b.id, name: b.name, own: !!b.agent_id, added } };
  });
}

/** The contact person, archive or bring back, and the name of a broker of my own. */
export async function editBroker(runTx: RunTx, agentId: string, id: string, body: any): Promise<SaveResult> {
  if (!isId(id)) return notFound("Broker");
  const c = readContact(body);
  if (!c.ok) return c.r;
  const rename = body?.name !== undefined ? clean(body.name, 160) : undefined;
  if (rename === null) return bad("NAME_REQUIRED", "Type the broker's name.");
  return runTx<SaveResult>(async (tx) => {
    const b = (await tx.query(`SELECT name, agent_id FROM brokers WHERE id = $1 AND ${SEEN_BY("$2")}`, [id, agentId])).rows[0];
    if (!b) return notFound("Broker");
    if (rename && rename !== b.name) {
      if (b.agent_id !== agentId) return bad("NOT_YOURS", "This broker is on the shared list, so its name cannot be changed here.");
      const taken = await tx.query(
        `SELECT 1 FROM brokers WHERE id <> $1 AND active AND ${SEEN_BY("$2")} AND ${NAME_KEY} = $3`, [id, agentId, nameKey(rename)]);
      if (taken.rows[0]) return bad("NAME_TAKEN", "A broker with this name is already in the list.");
      await tx.query("UPDATE brokers SET name = $3, updated_at = now() WHERE id = $1 AND agent_id = $2", [id, agentId, rename]);
    }
    const archived = typeof body?.archived === "boolean" ? body.archived : undefined;
    await keepBroker(tx, agentId, id, c.v, { archived, starred: archived === false ? true : undefined });
    return { status: 200, body: { ok: true } };
  });
}

/** Only a broker of my own that is on no policy, a failed or half-read upload included. */
export async function deleteBroker(runTx: RunTx, agentId: string, id: string): Promise<SaveResult> {
  if (!isId(id)) return notFound("Broker");
  return runTx<SaveResult>(async (tx) => {
    // Locked first, so a policy being given this broker at the same moment waits for this to finish.
    const b = (await tx.query("SELECT name FROM brokers WHERE id = $1 AND agent_id = $2 FOR UPDATE", [id, agentId])).rows[0];
    if (!b) return notFound("Broker");
    const n = (await tx.query("SELECT count(*)::int AS n FROM clients WHERE broker_id = $1", [id])).rows[0]?.n ?? 0;
    if (n > 0) {
      return {
        status: 409,
        body: {
          error: "BROKER_IN_USE", policies: n,
          message: `${b.name} is on ${n} ${n === 1 ? "policy" : "policies"}, so it cannot be deleted. Archive it instead.`,
        },
      };
    }
    await tx.query("DELETE FROM brokers WHERE id = $1 AND agent_id = $2", [id, agentId]);
    return { status: 200, body: { ok: true } };
  });
}

/* ── One policy ────────────────────────────────────────────────────────── */

export const BROKER_GONE = "That broker is no longer in the list. Pick another one.";

export async function setPolicyBroker(db: Db, agentId: string, clientId: string, body: any): Promise<SaveResult> {
  if (!isId(clientId)) return notFound();
  const read = readBrokerChoice(body);
  if (!read.sent) return bad("SOLD_VIA_REQUIRED", "Pick who this policy was sold through.");
  if (!read.ok) return bad("BAD_BROKER", read.message);
  const cur = await db.query(
    "SELECT sold_via, broker_id, broker_other_name, broker_ref FROM clients WHERE id = $1 AND agent_id = $2",
    [clientId, agentId]
  );
  if (!cur.rows[0]) return notFound();
  if (same(read.value, cur.rows[0])) return { status: 200, body: { ok: true, changed: false, ...read.value } };
  if (!(await brokerUsable(db, read.value, cur.rows[0].broker_id ?? null, agentId))) {
    return bad("BAD_BROKER", BROKER_GONE);
  }
  const v = read.value;
  await db.query(
    `UPDATE clients SET sold_via = $3, broker_id = $4, broker_other_name = $5, broker_ref = $6
      WHERE id = $1 AND agent_id = $2`,
    [clientId, agentId, v.sold_via, v.broker_id, v.broker_other_name, v.broker_ref]
  );
  return { status: 200, body: { ok: true, changed: true, ...v } };
}

/** The policy's broker history, newest first. Broker changes only: commission and money have
 *  their own history on the commission card (Phase 2 logs to the same table). The page names a broker from
 *  the list, or by the name kept in the row (broker_name) once a broker is deleted. */
export async function policyHistory(db: Db, agentId: string, clientId: string): Promise<SaveResult> {
  if (!isId(clientId)) return notFound();
  const own = await db.query("SELECT 1 FROM clients WHERE id = $1 AND agent_id = $2", [clientId, agentId]);
  if (!own.rows[0]) return notFound();
  const r = await db.query(
    `SELECT id, area, action, old_value, new_value, actor_kind, at FROM policy_change_log
      WHERE agent_id = $1 AND client_id = $2 AND area = 'broker' ORDER BY at DESC, id DESC LIMIT 100`,
    [agentId, clientId]
  );
  return {
    status: 200,
    body: {
      rows: r.rows.map((x: any) => ({
        id: String(x.id), area: x.area, action: x.action, old: x.old_value ?? null, new: x.new_value ?? null,
        by: x.actor_kind === "advisor" ? "you" : x.actor_kind, at: x.at,
      })),
    },
  };
}

/* ── Many policies at once ─────────────────────────────────────────────── */

/** Policies with no broker yet, for the "Set the broker on old policies" page. Only finished ones,
 *  the same policies the advisor's lists show (an upload still reading, or one that failed, is left out). */
export async function notSetPolicies(db: Db, agentId: string): Promise<SaveResult> {
  const r = await db.query(
    `SELECT id, policyholder_name, insurer, insurance_type, expiry_date,
            coalesce(nullif(policy_identifier, ''), extracted_data->>'policy_number') AS policy_number
       FROM clients WHERE agent_id = $1 AND status = 'done' AND sold_via IS NULL
      ORDER BY lower(coalesce(insurer, '')), lower(coalesce(policyholder_name, '')), id LIMIT 3000`,
    [agentId]
  );
  return { status: 200, body: { rows: r.rows } };
}

/**
 * Sets one broker on many Not set policies. A policy that already has a broker is left alone
 * (the page offers only Not set ones; a second tab may have set it meanwhile). Logged with one
 * bulk id, so the whole save can be undone.
 */
export async function bulkSetBroker(runTx: RunTx, agentId: string, body: any, newId: () => string): Promise<SaveResult> {
  const ids: unknown[] = Array.isArray(body?.ids) ? body.ids : [];
  if (!ids.length) return bad("NO_POLICIES", "Tick at least one policy.");
  if (ids.length > BULK_MAX) return bad("TOO_MANY", `Up to ${BULK_MAX} policies at a time.`);
  if (!ids.every(isId)) return notFound();
  const read = readBrokerChoice(body);
  if (!read.sent || (read.ok && read.value.sold_via === null)) return bad("SOLD_VIA_REQUIRED", "Pick who these policies were sold through.");
  if (!read.ok) return bad("BAD_BROKER", read.message);
  const v = read.value;
  const bulkId = newId();
  return runTx<SaveResult>(async (tx) => {
    if (!(await brokerUsable(tx, v, null, agentId))) return bad("BAD_BROKER", BROKER_GONE);
    await tx.query("SELECT set_config('indsure.bulk_id', $1, true)", [bulkId]);
    const u = await tx.query(
      `UPDATE clients SET sold_via = $3, broker_id = $4, broker_other_name = $5, broker_ref = $6
        WHERE agent_id = $1 AND id = ANY($2::uuid[]) AND sold_via IS NULL`,
      [agentId, [...new Set(ids as string[])], v.sold_via, v.broker_id, v.broker_other_name, v.broker_ref]
    );
    await tx.query("SELECT set_config('indsure.bulk_id', '', true)", []);
    return { status: 200, body: { ok: true, bulk_id: bulkId, updated: u.rowCount ?? 0, skipped: ids.length - (u.rowCount ?? 0) } };
  });
}

/**
 * Undoes one bulk save: each policy goes back to what it was, but only if it still holds exactly
 * what the bulk save wrote. A policy changed since is left as it is now. Safe to call twice.
 */
export async function undoBulk(runTx: RunTx, agentId: string, bulkId: string): Promise<SaveResult> {
  if (!isId(bulkId)) return notFound("Change");
  return runTx<SaveResult>(async (tx) => {
    const rows = (await tx.query(
      `SELECT client_id, old_value, new_value FROM policy_change_log
        WHERE agent_id = $1 AND bulk_id = $2 AND area = 'broker' AND action IN ('set', 'change') AND client_id IS NOT NULL
        ORDER BY id`,
      [agentId, bulkId]
    )).rows;
    if (!rows.length) return notFound("Change");
    let undone = 0;
    for (const r of rows) {
      const was = r.old_value ?? {};
      const now = r.new_value ?? {};
      const u = await tx.query(
        `UPDATE clients SET sold_via = $3, broker_id = $4, broker_other_name = $5, broker_ref = $6
          WHERE id = $1 AND agent_id = $2
            AND sold_via IS NOT DISTINCT FROM $7 AND broker_id IS NOT DISTINCT FROM $8::uuid
            AND broker_other_name IS NOT DISTINCT FROM $9 AND broker_ref IS NOT DISTINCT FROM $10`,
        [
          r.client_id, agentId,
          was.sold_via ?? null, was.broker_id ?? null, was.broker_other_name ?? null, was.broker_ref ?? null,
          now.sold_via ?? null, now.broker_id ?? null, now.broker_other_name ?? null, now.broker_ref ?? null,
        ]
      );
      undone += u.rowCount ?? 0;
    }
    return { status: 200, body: { ok: true, undone, kept: rows.length - undone } };
  });
}
