// Two people working at once. The book is one set of records, so when someone else saved first their book and this
// one are combined record by record and field by field, starting from the last book both had. Only when both changed
// the very same thing is one kept: the one already saved. What was not kept is listed for the person, never dropped
// in silence. Also here: the list of changes between two books, so a save sends those and not every record.
// backend/server/services/corpBook.ts reads the same list of changes; keep the two in step.
import { FIELD } from "./data.js";
import { fmtDate, fmtNum } from "./lib.js";

const isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
/** Same content, whatever the order of the keys. A key that is missing equals one that is undefined. */
export function same(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObj(a) || !isObj(b)) return a !== a && b !== b;
  for (const k in a) if (!same(a[k], b[k])) return false;
  for (const k in b) if (b[k] !== undefined && a[k] === undefined) return false;
  return true;
}

/** What tells one record of a list from another. */
export const recordKey = (coll, x) => {
  const k = coll === "audit" ? (x?.id ? `${x.id}|${x.at}` : null) : coll === "fx" ? (x?.month && x.cur ? `${x.month}|${x.cur}` : null) : coll === "team" ? x?.code : x?.id;
  return k == null || k === "" ? null : String(k);
};
/** The list by key, or null when a record has no key or two share one. */
function byKey(coll, list) {
  const m = new Map();
  for (const x of list) { const k = isObj(x) ? recordKey(coll, x) : null; if (k == null || m.has(k)) return null; m.set(k, x); }
  return m;
}

// ---------------------------------------------------------------- changes between two books
/** { set: { key: whole value }, drop: [keys gone], rows: { list: { up: [records added or changed], del: [keys] } } } */
export function diffBook(base, next) {
  const set = {}, rows = {}, drop = Object.keys(base).filter((k) => base[k] !== undefined && next[k] === undefined);
  for (const k of Object.keys(next)) {
    const a = base[k], b = next[k];
    if (b === undefined || a === b) continue;
    if (Array.isArray(a) && Array.isArray(b)) {
      const A = byKey(k, a), B = byKey(k, b);
      if (A && B) {
        const del = [...A.keys()].filter((x) => !B.has(x)), up = [];
        for (const [key, x] of B) if (!A.has(key) || !same(A.get(key), x)) up.push(x);
        // Records keep their place and new ones go last. Any other order is sent whole.
        const order = [...[...A.keys()].filter((x) => B.has(x)), ...[...B.keys()].filter((x) => !A.has(x))];
        if ([...B.keys()].every((x, i) => x === order[i])) { if (up.length || del.length) rows[k] = { up, del }; continue; }
      }
    }
    if (!same(a, b)) set[k] = b;
  }
  return { set, drop, rows };
}
export const isEmptyPatch = (p) => !p.drop.length && !Object.keys(p.set).length && !Object.keys(p.rows).length;
export function applyPatch(book, p) {
  const out = { ...book, ...p.set };
  for (const k of p.drop || []) delete out[k];
  for (const [k, { up = [], del = [] }] of Object.entries(p.rows || {})) {
    const m = new Map((out[k] || []).map((x) => [recordKey(k, x), x]));
    for (const key of del) m.delete(key);
    for (const x of up) m.set(recordKey(k, x), x);
    out[k] = [...m.values()];
  }
  return out;
}

// ---------------------------------------------------------------- combining
// Figures that only make sense together are kept or left together.
const GROUPS = {
  values: [["currency", "grossPremium", "gst", "gstPct", "stampDuty", "netPremium", "brokeragePct", "brokerageOnNet"], ["premGstSide", "premGstAmt"], ["brokGstSide", "brokGstAmt"]],
  terms: [["cancelled", "cancellation", "cancellationHistory"], ["outcome", "nextTermId", "lossTo", "lossDetail"], ["instalments", "scheduleHistory"]],
};
const WORDS = { cse: "CSC", rm: "RM", name: "Name", city: "City", state: "State", country: "Country", address: "Address", phone: "Contact number", email: "Email", gst: "GST", source: "Source", referral: "Referral", tags: "Tags", brokerBranch: "Our branch",
  instalments: "Instalment schedule", scheduleHistory: "Instalment schedule", vesselSchedules: "Fleet change", cancelled: "Cancellation", cancellation: "Cancellation", cancellationHistory: "Cancellation", outcome: "Renewal outcome", nextTermId: "Renewal outcome", lossTo: "Renewal outcome", lossDetail: "Renewal outcome",
  versions: "Rates", termIds: "Policy years", customerId: "Customer", insurerId: "Insurer", branchId: "Branch", cover: "Individual or Group", status: "Draft or confirmed", coverProfile: "Policy conditions", balanceThresholdPct: "Reminder level", active: "Switched on or off", role: "Role" };
const fieldWords = (k) => FIELD[k]?.label || WORDS[k] || String(k).replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
const show = (v) => (v === "" || v == null ? "blank" : typeof v === "boolean" ? (v ? "yes" : "no") : typeof v === "number" ? fmtNum(v) : typeof v === "string" ? (/^\d{4}-\d\d-\d\d$/.test(v) ? fmtDate(v) : v.slice(0, 120)) : "");
const NOUN = { customers: "Customer", policies: "Policy", terms: "Policy", documents: "Document", insurers: "Insurer", team: "Team member", fx: "Exchange rate", presets: "Brokerage rate", remittances: "Brokerage payment", snapshots: "Locked report", inbox: "Draft", brokerBranches: "Our branch", settings: "Settings" };
/** A record in words the person knows it by. */
export function nameRecord(book, coll, x) {
  const ins = (id) => (book.insurers || []).find((i) => i.id === id)?.name || "insurer";
  const pol = (id) => (book.policies || []).find((p) => p.id === id);
  const n = coll === "terms" ? `${x.values?.policyNo || pol(x.policyId)?.controlNo || ""}, year ${x.termNo}` : coll === "policies" ? x.controlNo : coll === "fx" ? `${x.cur} ${x.month}` : coll === "presets" ? `${ins(x.insurerId)}, ${x.policyType}` : x.name || x.ref || x.title || x.fileName || x.id || "";
  return `${NOUN[coll] || fieldWords(coll)} ${n}`.trim();
}

function mergeValue(base, mine, theirs, at) {
  if (same(mine, base)) return theirs;
  if (same(theirs, base) || same(mine, theirs)) return mine;
  if (Array.isArray(mine) && Array.isArray(theirs)) return mergeList(Array.isArray(base) ? base : [], mine, theirs, at);
  if (isObj(mine) && isObj(theirs)) return mergeObject(isObj(base) ? base : {}, mine, theirs, at);
  at.lost(at.key, show(mine));
  return theirs;
}
function mergeObject(base, mine, theirs, at) {
  const out = {}, taken = new Set();
  for (const g of GROUPS[at.key] || []) {
    const mineDid = g.filter((k) => !same(mine[k], base[k])), theyDid = g.filter((k) => !same(theirs[k], base[k]));
    if (!mineDid.length || !theyDid.length || mineDid.every((k) => same(mine[k], theirs[k]))) continue;
    for (const k of g) { taken.add(k); if (theirs[k] !== undefined) out[k] = theirs[k]; }
    const said = new Set();
    for (const k of mineDid) if (!same(mine[k], theirs[k]) && !said.has(fieldWords(k))) { said.add(fieldWords(k)); at.lost(k, show(mine[k])); }
  }
  // Every key either side has. "sources" only says where a value came from, so it follows the value kept.
  for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    if (taken.has(k) || k === "sources") continue;
    const v = mergeValue(base[k], mine[k], theirs[k], { ...at, key: k });
    if (v !== undefined) out[k] = v;
  }
  if (isObj(mine.sources) || isObj(theirs.sources)) {
    const b = base.sources || {}, m = mine.sources || {}, t = theirs.sources || {}, s = {};
    for (const k of new Set([...Object.keys(t), ...Object.keys(m)])) {
      const keepTheirs = same(m[k], b[k]) || (!same(t[k], b[k]) && same(out.values?.[k], theirs.values?.[k]) && !same(out.values?.[k], mine.values?.[k]));
      const v = keepTheirs ? t[k] : m[k];
      if (v !== undefined) s[k] = v;
    }
    out.sources = s;
  }
  return out;
}
function mergeList(base, mine, theirs, at) {
  const all = [...base, ...mine, ...theirs];
  if (all.every((x) => !isObj(x) && !Array.isArray(x))) {
    const b = new Set(base), m = new Set(mine), t = new Set(theirs);
    return [...theirs.filter((x) => m.has(x) || !b.has(x)), ...mine.filter((x) => !t.has(x) && !b.has(x))];
  }
  const coll = at.coll && at.key === at.coll ? at.coll : "", B = byKey(coll, base), M = byKey(coll, mine), T = byKey(coll, theirs);
  if (B && M && T) {
    const out = [];
    const inside = (x) => (coll ? { ...at, key: coll, lost: (k, v) => at.report(coll, x, k, v) } : at);
    for (const [k, t] of T) {
      const b = B.get(k), m = M.get(k);
      if (m) out.push(b && same(m, b) ? t : mergeValue(b, m, t, inside(t)));
      else if (!b) out.push(t);
      else if (!same(t, b)) { out.push(t); if (coll) at.report(coll, t, "", "", "you deleted it, but someone else had just changed it, so it is still there"); }
    }
    for (const [k, m] of M) {
      if (T.has(k)) continue;
      const b = B.get(k);
      if (!b) out.push(m);
      else if (!same(m, b) && coll) at.report(coll, m, "", "", "someone else deleted it, so your change to it was not kept");
    }
    return out;
  }
  // Lists that only grow (rate history, earlier schedules): both additions stay. Numbered ones would clash.
  const numbered = all.some((x) => x?.version != null || x?.v != null || x?.no != null);
  if (!numbered && base.every((x, i) => same(x, mine[i]) && same(x, theirs[i]))) return [...theirs, ...mine.slice(base.length)];
  at.lost(at.key, "");
  return theirs;
}

const nextNumber = (list, pick, from) => list.reduce((a, x) => { const m = /(\d+)$/.exec(pick(x) || ""); return m ? Math.max(a, +m[1]) : a; }, from) + 1;
export const nextCustomerCode = (d) => `CUST-${nextNumber(d.customers, (c) => c.code, 1000)}`;
export const nextControlNo = (d) => `CN-${String(nextNumber(d.policies, (p) => p.controlNo, 0)).padStart(4, "0")}`;

/** { book, lost: [{ where, what, yours, why }] }: both people's work in one book, and what of mine had to give way. */
export function mergeBooks(base, mine, theirs) {
  const lost = [];
  const report = (coll, x, key, yours, why) => {
    const e = { where: nameRecord(theirs, coll, x), what: key ? fieldWords(key) : "", yours: yours || "", why: why || "someone else changed it just before you" };
    if (!lost.some((l) => l.where === e.where && l.what === e.what)) lost.push(e);
  };
  const book = {};
  for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    if (k === "seq") { book.seq = Math.max(+mine.seq || 0, +theirs.seq || 0); continue; }
    if (k === "ocrLog") { const old = new Set((theirs.ocrLog || []).map((x) => JSON.stringify(x))), was = base.ocrLog || []; book.ocrLog = [...(theirs.ocrLog || []), ...(mine.ocrLog || []).filter((x) => !was.some((w) => same(w, x)) && !old.has(JSON.stringify(x)))]; continue; }
    const v = mergeValue(base[k], mine[k], theirs[k], { key: k, coll: Array.isArray(theirs[k] || mine[k]) ? k : "", report, lost: (key, yours) => report(isObj(theirs[k]) ? k : "settings", isObj(theirs[k]) ? {} : { name: "" }, key, yours) });
    if (v !== undefined) book[k] = v;
  }
  return { book: repair(book, base, mine, theirs, lost), lost };
}

// Each side is sound on its own; together a record can point at one the other side removed. Put those back.
function repair(d, base, mine, theirs, lost) {
  const ids = (l) => new Set((l || []).map((x) => x.id));
  const find = (coll, id) => [theirs, mine, base].map((b) => (b[coll] || []).find((x) => x.id === id)).find(Boolean);
  // Both started the renewal of the same year: theirs stands.
  const was = ids(base.terms), theirsHas = ids(theirs.terms);
  for (const t of d.terms.filter((x) => x.prevTermId && !was.has(x.id) && !theirsHas.has(x.id))) {
    if (!d.terms.some((x) => x.id !== t.id && x.prevTermId === t.prevTermId && theirsHas.has(x.id))) continue;
    lost.push({ where: nameRecord(d, "terms", find("terms", t.prevTermId) || t), what: "Renewal", yours: "", why: "someone else had already started this renewal. Your document is still on the policy" });
    d = { ...d, terms: d.terms.filter((x) => x.id !== t.id), documents: d.documents.map((x) => (x.termId === t.id ? { ...x, termId: null } : x)) };
  }
  // A policy with work on it that the other person deleted, or a customer or insurer still in use, comes back.
  const back = (coll, id, why) => { const x = find(coll, id); if (!x) return; d = { ...d, [coll]: [...d[coll], x] }; if (why) lost.push({ where: nameRecord(d, coll, x), what: "", yours: "", why }); };
  const pols = ids(d.policies);
  for (const pid of new Set([...d.terms, ...d.documents].map((t) => t.policyId).filter(Boolean))) if (!pols.has(pid) && find("policies", pid)) {
    back("policies", pid, "it was deleted by one of you while the other was working on it, so it was put back");
    const have = ids(d.terms), docs = ids(d.documents);
    const old = [theirs, mine, base].find((b) => b.policies.some((p) => p.id === pid));
    d = { ...d, terms: [...d.terms, ...old.terms.filter((t) => t.policyId === pid && !have.has(t.id))], documents: [...d.documents, ...old.documents.filter((x) => x.policyId === pid && !docs.has(x.id))] };
  }
  const custs = ids(d.customers);
  for (const cid of new Set(d.policies.map((p) => p.customerId))) if (!custs.has(cid)) back("customers", cid, "it was deleted or merged by one of you while the other used it, so it was put back");
  const inss = ids(d.insurers);
  for (const iid of new Set(d.policies.map((p) => p.insurerId))) if (iid && !inss.has(iid)) back("insurers", iid, "it was deleted or merged by one of you while the other used it, so it was put back");
  for (const p of d.policies) {
    const ins = d.insurers.find((i) => i.id === p.insurerId);
    if (!ins || !p.branchId || ins.branches.some((b) => b.id === p.branchId)) continue;
    const br = [theirs, mine, base].flatMap((b) => b.insurers.flatMap((i) => i.branches)).find((b) => b.id === p.branchId);
    if (br) d = { ...d, insurers: d.insurers.map((i) => (i.id === ins.id ? { ...i, branches: [...i.branches, br] } : i)) };
  }
  // Each policy lists exactly the years there are.
  const years = new Map();
  for (const t of d.terms) { if (!years.has(t.policyId)) years.set(t.policyId, []); years.get(t.policyId).push(t.id); }
  d = { ...d, policies: d.policies.map((p) => { const y = years.get(p.id) || [], keep = p.termIds.filter((x) => y.includes(x)), all = [...keep, ...y.filter((x) => !keep.includes(x))]; return same(all, p.termIds) ? p : { ...p, termIds: all }; }) };
  // Codes are given out by counting, so both may have used the next one. Mine moves on, here and in its history line.
  const renumber = (coll, field, next, link) => {
    const theirsIds = ids(theirs[coll]), used = new Set((theirs[coll] || []).map((x) => x[field]));
    for (const x of d[coll]) {
      if (theirsIds.has(x.id) || !used.has(x[field])) { used.add(x[field]); continue; }
      const old = x[field], now = next(d); used.add(now);
      d = { ...d, [coll]: d[coll].map((y) => (y.id === x.id ? { ...y, [field]: now } : y)), audit: d.audit.map((a) => (a[link] === x.id && String(a.detail || "").includes(old) ? { ...a, detail: a.detail.replace(old, now) } : a)) };
    }
  };
  renumber("customers", "code", nextCustomerCode, "customerId");
  renumber("policies", "controlNo", nextControlNo, "policyId");
  return d;
}

// ---------------------------------------------------------------- ids
let lastSeq = 0;
/** A number no one else will use: the time in fractions of a millisecond with a random start. Two people adding at
 *  the same moment must never give two records the same id, or one would overwrite the other when combined. */
export function freshSeq() {
  lastSeq = Math.max(lastSeq + 1, (Date.now() - 1.7e12) * 4096 + Math.floor(Math.random() * 4096));
  return lastSeq;
}
export const usedSeq = (n) => { if (n > lastSeq && n < Number.MAX_SAFE_INTEGER) lastSeq = n; };
