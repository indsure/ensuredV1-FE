// IndSure Commercial: what a save changes, and whether the person's role may change it.
//
// The portal hides what a role cannot do, but a screen can be bypassed. Every save is therefore compared with the
// records already kept, change by change, and refused when the role does not have the action behind any one of them.
// Admin may change everything. The list of changes has the same shape as frontend .../corporate/merge.js (diffBook).
type Rec = Record<string, any>;
export type Patch = { set: Rec; drop: string[]; rows: Record<string, { up: Rec[]; del: string[] }> };

const isObj = (x: any): x is Rec => !!x && typeof x === "object" && !Array.isArray(x);
/** Same content, whatever the order of the keys: the database does not keep the order they were sent in. */
export function same(a: any, b: any): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  for (const k of Object.keys(a)) if (!same(a[k], b[k])) return false;
  for (const k of Object.keys(b)) if (b[k] !== undefined && a[k] === undefined) return false;
  return true;
}
export function recordKey(coll: string, x: any): string | null {
  const k = coll === "audit" ? (x?.id ? `${x.id}|${x.at}` : null) : coll === "fx" ? (x?.month && x.cur ? `${x.month}|${x.cur}` : null) : coll === "team" ? x?.code : x?.id;
  return k == null || k === "" ? null : String(k);
}
function byKey(coll: string, list: any[]): Map<string, Rec> | null {
  const m = new Map<string, Rec>();
  for (const x of list) { const k = isObj(x) ? recordKey(coll, x) : null; if (k == null || m.has(k)) return null; m.set(k, x); }
  return m;
}
export function diffBook(base: Rec, next: Rec): Patch {
  const set: Rec = {}, rows: Patch["rows"] = {}, drop = Object.keys(base).filter((k) => base[k] !== undefined && next[k] === undefined);
  for (const k of Object.keys(next)) {
    const a = base[k], b = next[k];
    if (b === undefined) continue;
    const A = Array.isArray(a) ? byKey(k, a) : null, B = Array.isArray(b) ? byKey(k, b) : null;
    if (A && B) {
      const del = [...A.keys()].filter((x) => !B.has(x)), up = [...B].filter(([key, x]) => !A.has(key) || !same(A.get(key), x)).map(([, x]) => x);
      if (up.length || del.length) rows[k] = { up, del };
    } else if (!same(a, b)) set[k] = b;
  }
  return { set, drop, rows };
}
// Keys that mean something to JavaScript itself are never a list of records.
const BAD_KEY = /^(__proto__|constructor|prototype)$/;
export function validPatch(p: any): p is Patch {
  return isObj(p) && isObj(p.set) && Array.isArray(p.drop) && isObj(p.rows)
    && [...Object.keys(p.set), ...Object.keys(p.rows), ...p.drop].every((k) => typeof k === "string" && !BAD_KEY.test(k))
    && Object.entries(p.rows).every(([k, r]: [string, any]) => isObj(r) && Array.isArray(r.up) && Array.isArray(r.del) && r.up.every((x: any) => isObj(x) && recordKey(k, x) != null));
}
/** The book with the changes made. Null when a changed list cannot be told apart record by record. */
export function applyPatch(book: Rec, p: Patch): Rec | null {
  const out: Rec = { ...book, ...p.set };
  for (const k of p.drop) delete out[k];
  for (const [k, { up, del }] of Object.entries(p.rows)) {
    const m = byKey(k, Array.isArray(out[k]) ? out[k] : []);
    if (!m) return null;
    for (const key of del) m.delete(String(key));
    for (const x of up) m.set(recordKey(k, x)!, x);
    out[k] = [...m.values()];
  }
  return out;
}

/** Books from before "net" meant after GST have the two names swapped by whoever opens them first (upgradeBook in the
 *  portal's lib.js). The same swap here, so that save is judged on what else it changes. */
export function premiumNames(old: Rec, next: Rec): Rec {
  if (old.premiumModel === 2 || next.premiumModel !== 2) return old;
  // Names are swapped wherever they stand, as keys and as the "field changed" of an endorsement.
  const swap: Record<string, string> = { '"netPremium"': '"grossPremium"', '"grossPremium"': '"netPremium"', '"netInr"': '"grossInr"', '"grossInr"': '"netInr"', '"net":': '"gross":', '"gross":': '"net":' };
  return JSON.parse(JSON.stringify(old).replace(/"netPremium"|"grossPremium"|"netInr"|"grossInr"|"net":|"gross":/g, (m) => swap[m]));
}

// ---------------------------------------------------------------- which action each change needs
const GST = ["premGstSide", "premGstAmt", "brokGstSide", "brokGstAmt"];
const MONEY_LISTS = ["memberChanges", "cdBalance"];
const TERM_NEEDS: Record<string, string[]> = {
  sources: ["endorse"], endorsements: ["endorse"], members: ["endorse"], memberChanges: ["endorse", "receipt"], cdBalance: ["endorse", "receipt"],
  outcome: ["renew", "editDraft", "markLost"], nextTermId: ["renew", "editDraft"], lossTo: ["markLost"], lossDetail: ["markLost"],
  instalments: ["schedule"], scheduleHistory: ["schedule"], vesselSchedules: ["fleet"], cargoDecls: ["declare"], charterDecls: ["declare"], coverProfile: ["declare"],
  cancelled: ["endorse"], cancellation: ["endorse"], cancellationHistory: ["endorse"],
  // A confirmed year never goes back to a draft, where it could be changed without an endorsement.
  status: ["admin"], policyId: ["admin"], termNo: ["admin"], prevTermId: ["admin"], docId: ["admin"],
};
const SAY: Record<string, string> = {
  createCustomer: "add customers", editCustomer: "change customers", newBusiness: "add policies", editDraft: "change policy details", addBranch: "add insurers or branches", addDoc: "add or delete documents",
  endorse: "record endorsements, cancellations or members", renew: "renew policies", markLost: "mark renewals lost", fleet: "change a fleet", declare: "record declarations", schedule: "set up instalments",
  receipt: "record payments", finalize: "lock reports or delete payments", settings: "change lists, rates or settings", deletePolicy: "delete policies", admin: "replace or remove earlier records",
};
const changedKeys = (a: Rec, b: Rec) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !same(a[k], b[k]));

/** The first thing in these changes the role may not do, as a sentence for the person. Null when all of it is allowed. */
export function refusal(book: Rec, p: Patch, role: { key: string; actions: string[] } | null): string | null {
  if (role?.key === "admin") return null;
  const has = new Set(role?.actions || []);
  let no: string | null = null;
  // Any one of these actions is enough.
  const need = (...any: string[]) => { if (!no && !any.some((a) => has.has(a))) no = `Your role cannot ${SAY[any[0]] || "make this change"}.`; };
  const list = (k: string): Rec[] => (Array.isArray(book[k]) ? book[k] : []);

  const change = (k: string) => {
    const r = p.rows[k]; if (!r) return { added: [] as Rec[], removed: [] as Rec[], edited: [] as { was: Rec; now: Rec; keys: string[] }[] };
    const was = byKey(k, list(k)) || new Map<string, Rec>();
    const added: Rec[] = [], edited: { was: Rec; now: Rec; keys: string[] }[] = [];
    for (const x of r.up) { const o = was.get(recordKey(k, x)!); if (!o) added.push(x); else { const keys = changedKeys(o, x); if (keys.length) edited.push({ was: o, now: x, keys }); } }
    return { added, edited, removed: r.del.map((id) => was.get(String(id))).filter(Boolean) as Rec[] };
  };

  const pol = change("policies"), terms = change("terms"), cust = change("customers"), docs = change("documents");
  const newPols = new Set(pol.added.map((x) => x.id)), gonePols = new Set(pol.removed.map((x) => x.id)), goneCusts = new Set(cust.removed.map((x) => x.id));
  const oldTerms = new Map<string, Rec[]>();
  if (pol.removed.length) for (const t of list("terms")) if (gonePols.has(t.policyId)) { if (!oldTerms.has(t.policyId)) oldTerms.set(t.policyId, []); oldTerms.get(t.policyId)!.push(t); }

  if (cust.added.length) need("createCustomer", "newBusiness");
  if (cust.removed.length) need("editCustomer");
  for (const { keys } of cust.edited) {
    // Adding a policy may give the customer its CSC and RM; Settings moves customers between people and branches.
    if (keys.every((k) => k === "cse" || k === "rm")) need("editCustomer", "newBusiness", "settings");
    else if (keys.every((k) => k === "brokerBranch")) need("editCustomer", "settings");
    else need("editCustomer");
  }

  if (pol.added.length) need("newBusiness");
  for (const x of pol.removed) (oldTerms.get(x.id) || []).every((t) => t.status === "draft") ? need("deletePolicy", "editDraft") : need("deletePolicy");
  for (const { keys } of pol.edited) for (const k of keys) {
    if (k === "termIds") need("renew", "editDraft"); else if (k === "cover") need("editCustomer", "deletePolicy");
    else if (k === "customerId") need("deletePolicy"); else if (k === "insurerId" || k === "branchId") need("settings");
    else need("editDraft");
  }

  for (const t of terms.added) {
    if (newPols.has(t.policyId)) continue;
    need("renew");
    if (t.status !== "draft") need("editDraft");
  }
  for (const t of terms.removed) { if (gonePols.has(t.policyId)) continue; t.status === "draft" ? need("renew", "editDraft") : need("deletePolicy"); }
  for (const { was, now, keys } of terms.edited) {
    if (was.status === "draft") { need("editDraft", "renew"); if (now.status !== "draft") need("editDraft"); continue; }
    for (const k of keys) {
      if (k === "values") {
        for (const v of changedKeys(was.values || {}, now.values || {})) GST.includes(v) ? need("editDraft", "receipt") : v === "brokerageOnNet" ? need("editDraft") : need("endorse");
      } else if (k === "receipts") {
        const before = new Map((was.receipts || []).map((x: Rec) => [x.id, x])), after = new Set((now.receipts || []).map((x: Rec) => x.id));
        if ((now.receipts || []).some((x: Rec) => !before.has(x.id))) need("receipt");
        if ((was.receipts || []).some((x: Rec) => !after.has(x.id)) || (now.receipts || []).some((x: Rec) => before.has(x.id) && !same(before.get(x.id), x))) need("finalize");
      } else if (k === "cancellation" && was.cancellation && now.cancellation && changedKeys(was.cancellation, now.cancellation).every((c) => c === "refundPaidOn")) need("receipt", "endorse");
      else if (MONEY_LISTS.includes(k) && !(k in was) && !has.has("endorse")) need("receipt", "endorse");
      // Opening the CD account starts an empty member list beside it.
      else if (k === "members" && !(was.members || []).length && !(now.members || []).length) need("endorse", "receipt");
      else if (TERM_NEEDS[k]) need(...TERM_NEEDS[k]);
      else need("editDraft");
    }
  }

  const WITH_WORK = ["addDoc", "newBusiness", "renew", "endorse", "fleet", "receipt", "editDraft"];
  if (docs.added.length) need(...WITH_WORK);
  for (const x of docs.removed) {
    if (x.policyId && gonePols.has(x.policyId)) continue;
    if (!x.policyId && goneCusts.has(x.customerId)) continue;
    need("addDoc");
  }
  for (const { keys } of docs.edited) {
    // The text of a document moves to its own place on the first save that finds it there.
    const real = keys.filter((k) => k !== "lines" && k !== "hasText");
    if (!real.length) continue;
    if (real.includes("customerId")) need("editCustomer", "deletePolicy"); else need("addDoc", "renew", "editDraft", "newBusiness");
  }

  const ins = change("insurers");
  if (ins.added.length) need("addBranch", "settings");
  if (ins.removed.length) need("settings");
  for (const { was, now, keys } of ins.edited) {
    const kept = (was.branches || []).every((b: Rec) => (now.branches || []).some((x: Rec) => same(x, b)));
    keys.every((k) => k === "branches") && kept ? need("addBranch", "settings") : need("settings");
  }
  const team = change("team");
  for (const x of team.added) x.role === "CSC" ? need("addBranch", "settings") : need("settings");
  if (team.removed.length) need("settings");
  // The role once called CSE is renamed by whoever opens the records first.
  for (const { was, now, keys } of team.edited) if (!(keys.length === 1 && was.role === "CSE" && now.role === "CSC")) need("settings");

  const rem = change("remittances");
  if (rem.added.length) need("receipt");
  if (rem.removed.length) need("finalize");
  for (const { keys } of rem.edited) keys.every((k) => k === "insurerId") ? need("settings") : need("finalize");
  const snap = change("snapshots");
  if (snap.added.length) need("finalize");
  if (snap.removed.length || snap.edited.length) need("admin");
  if (p.rows.inbox) need("newBusiness", "editDraft");

  // The history only grows. A customer merge points its lines at the customer that stays.
  const audit = change("audit");
  if (audit.removed.length || audit.edited.some((x) => x.keys.some((k) => k !== "customerId"))) need("admin");
  if (audit.edited.length) need("editCustomer");

  const DONE = new Set(["customers", "policies", "terms", "documents", "insurers", "team", "remittances", "snapshots", "inbox", "audit"]);
  const FREE = new Set(["seq", "version", "premiumModel", "ocrLog"]);
  for (const k of [...Object.keys(p.rows), ...Object.keys(p.set), ...p.drop]) {
    if (FREE.has(k) && !p.drop.includes(k)) continue;
    if (p.rows[k] && DONE.has(k)) continue;
    // A list started for the first time by the work itself: payments, drafts.
    if (k in p.set && book[k] === undefined && Array.isArray(p.set[k])) { if (!p.set[k].length) continue; need(...(k === "remittances" ? ["receipt"] : k === "inbox" ? ["newBusiness"] : k === "snapshots" ? ["finalize"] : ["settings"])); continue; }
    // History sent whole is fine as long as it only grew.
    if (k === "audit" && Array.isArray(p.set.audit) && list("audit").every((x, i) => same(x, p.set.audit[i]))) continue;
    // Any other whole list of records replaced at once is only ever a restore.
    if (DONE.has(k)) need("admin"); else need("settings");
  }
  return no;
}
