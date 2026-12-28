// Pure helpers: formatting, the four separate state axes, FX lookup, report building, CSV.
import { gstRow } from "./gst.js";
import { TODAY, FIELDS, FIELD, isWC } from "./data.js";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const fmtDate = (iso) => {
  if (!iso) return "--";
  const [y, m, d] = String(iso).slice(0, 10).split("-");
  if (!y || !m || !d) return String(iso);
  return `${d}/${m}/${y}`;
};
export const fmtStamp = (iso) => (iso ? `${fmtDate(iso)}, ${String(iso).slice(11, 16)}` : "--");
export const fmtMonth = (ym) => { if (!ym) return "--"; const [y, m] = ym.split("-"); return `${MON[+m - 1]} ${y}`; };
export const isNum = (x) => x !== "" && x != null && !Number.isNaN(Number(x));
export const fmtNum = (n, cur = "INR") => {
  if (!isNum(n)) return "--";
  const x = Math.round(Number(n) * 100) / 100;
  return x.toLocaleString(cur === "INR" ? "en-IN" : "en-US", { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(x) ? 0 : 2 });
};
export const fmtMoney = (n, cur = "INR") => (isNum(n) ? `${Number(n) < 0 ? "-" : ""}${cur === "INR" ? "₹" : cur + " "}${fmtNum(Math.abs(Number(n)), cur)}` : "--");
export const r2 = (x) => Math.round(Number(x) * 100) / 100;
export const nowIso = () => { const d = new Date(); const p = (x) => String(x).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
export const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);

export const fmtValue = (key, v, cur) => {
  const f = FIELD[key];
  if (v === "" || v == null) return "--";
  if (!f) return String(v);
  if (f.type === "date") return fmtDate(v);
  if (f.type === "money") return fmtMoney(v, cur);
  if (f.type === "pct") return `${fmtNum(v)}%`;
  return String(v);
};

// ---- financial years
export const fyRange = (fy) => { const y = +fy.slice(0, 4); return [`${y}-04-01`, `${y + 1}-03-31`]; };
export const fyLabel = (fy) => { const [a, b] = fyRange(fy); return `${fmtDate(a)} to ${fmtDate(b)}`; };
/** The financial year (April to March) a date falls in: "2026-04-01" is 2026-27. */
export const fyOf = (iso) => { const y = +String(iso).slice(0, 4) - (String(iso).slice(5, 7) < "04" ? 1 : 0); return `${y}-${String(y + 1).slice(2)}`; };
export const currentFy = () => fyOf(TODAY);
/** Every year from the oldest policy in the records to next year, so next year's renewals can be planned. */
export function fyOptions(db) {
  let first = Math.min(2025, +currentFy().slice(0, 4) - 1);
  const last = +currentFy().slice(0, 4) + 1;
  for (const t of db?.terms || []) for (const k of ["bookDate", "riskStart", "issueDate"]) { const d = t.values?.[k]; if (/^20\d\d-\d\d/.test(d || "")) first = Math.min(first, +fyOf(d).slice(0, 4)); }
  return Array.from({ length: last - first + 1 }, (_, i) => fyOf(`${first + i}-04-01`));
}

// ---- which fields apply, and which are needed
const blank = (x) => x === "" || x == null;
/** GST is charged only on INR policies. A blank currency is treated as INR. */
export const gstApplies = (values) => !values?.currency || values.currency === "INR";
/** Sum insured does not apply to Workmen's Compensation. Saved terms carry sumInsuredNA so this works without the type. */
// Motor liability-only and compulsory PA policies print no IDV, so they have no sum insured to record.
const NO_SI_MOTOR = new Set(["Motor Third Party Liability Policy"]);
export const siNotApplicable = (type, values) => isWC(type) || NO_SI_MOTOR.has(type) || !!values?.sumInsuredNA;
/** Why a required field is not needed here, in plain words, or null when it is needed as usual. */
export function notNeededWhy(key, type, values) {
  if (key === "sumInsured" && NO_SI_MOTOR.has(type)) return "Not applicable: a liability-only motor policy has no IDV";
  if (key === "sumInsured" && siNotApplicable(type, values)) return "Not applicable: Workmen's Compensation has no sum insured";
  if (key === "gst" && !gstApplies(values)) return `Not charged: the policy is in ${values.currency}, not INR`;
  return null;
}
export function fieldRequired(f, type, values = {}) {
  if (!f.req) return false;
  if (f.key === "riskEnd" && values.noFixedEnd) return false;
  return !notNeededWhy(f.key, type, values);
}
/** A field limited to some policy types is shown for those types, or anywhere it already holds a value. */
export const fieldShown = (f, type, values = {}) => !f.only || (!!type && f.only(type)) || !blank(values[f.key]);
/** Net premium worked out from gross: gross + GST, where GST is left out (0) on a non-INR policy with no GST entered. */
export function grossPlusGst(values) {
  if (!isNum(values.grossPremium)) return null;
  if (isNum(values.gst)) return r2(+values.grossPremium + +values.gst);
  return gstApplies(values) ? null : r2(+values.grossPremium);
}

// ---- the four state axes, each derived separately
export function missingFields(term, type) {
  const v = term.values || {};
  const miss = FIELDS.filter((f) => fieldRequired(f, type, v) && blank(v[f.key])).map((f) => f.label);
  if (!term.brokerageConfirmed) miss.push("Brokerage confirmation");
  return miss;
}
export function completeness(term) {
  if (term.status === "draft") return { label: "Draft", tone: "warn" };
  return { label: "Complete", tone: "good" };
}
export function coverage(term) {
  if (term.status === "draft") return { label: "Not confirmed", tone: "muted", why: "Coverage is shown once the record is confirmed" };
  if (term.cancelled) return { label: "Cancelled", tone: "bad", why: term.cancellation?.date ? `From ${fmtDate(term.cancellation.date)}` : undefined };
  const { riskStart: s, riskEnd: e } = term.values;
  if (s && !e && term.values.noFixedEnd) return TODAY < s ? { label: "Scheduled", tone: "info", why: `Cover starts ${fmtDate(s)}` } : { label: "Active", tone: "good", why: "Until the voyage or transit completes" };
  if (!s || !e) return { label: "Dates missing", tone: "warn" };
  if (TODAY < s) return { label: "Scheduled", tone: "info", why: `Cover starts ${fmtDate(s)}` };
  if (TODAY > e) return { label: "Expired", tone: "muted", why: `Ended ${fmtDate(e)}` };
  return { label: "Active", tone: "good", why: `Until ${fmtDate(e)}` };
}
/** "1 document", "3 documents". */
export const plural = (n, word, many = word + "s") => `${n} ${+n === 1 ? word : many}`;
export const instTotal = (i) => r2((+i.amount || 0) * (1 + (+i.taxPct || 0) / 100) + (+i.stampDuty || 0));
export function paymentSummary(term) {
  // A cancellation takes its premium off what is due.
  const due = r2((term.instalments.length ? term.instalments.reduce((a, i) => a + instTotal(i), 0) : +term.values.netPremium || 0) - cancelBack(term).net);
  const received = r2(term.receipts.reduce((a, r) => a + (+r.amount || 0), 0));
  const outstanding = r2(due - received);
  let label = "Unpaid", tone = "bad";
  if (received > 0 && outstanding > 0) { label = "Part paid"; tone = "warn"; }
  if (due > 0 && outstanding <= 0) { label = "Paid"; tone = "good"; }
  if (due <= 0 && !received) { label = term.cancelled ? "Nothing due" : "No amount"; tone = "muted"; }
  if (term.cancelled && outstanding < 0) { const paid = !!term.cancellation?.refundPaidOn; label = paid ? "Refunded" : "Refund due"; tone = paid ? "good" : "warn"; }
  return { due, received, outstanding, label, tone };
}
export function instalmentRows(term) {
  const settled = term.cancelled && paymentSummary(term).outstanding <= 0;
  return term.instalments.map((i) => {
    const recs = term.receipts.filter((r) => r.instNo === i.no);
    const total = instTotal(i);
    const got = r2(recs.reduce((a, r) => a + (+r.amount || 0), 0));
    // Instalments falling after a cancellation are no longer asked for.
    const stopped = term.cancelled && !got && (settled || i.due >= (term.cancellation?.date || ""));
    const out = stopped ? 0 : r2(total - got);
    const lastDate = recs.map((r) => r.date).sort().pop() || "";
    let status = "Upcoming", tone = "muted";
    if (stopped) status = "Not due, cancelled";
    else if (out <= 0) { status = lastDate > i.due ? `Paid late (${daysBetween(i.due, lastDate)} days)` : "Paid on time"; tone = lastDate > i.due ? "warn" : "good"; }
    else if (got > 0) { status = i.due < TODAY ? "Part paid, overdue" : "Part paid"; tone = "warn"; }
    else if (i.due < TODAY) { status = `Overdue (${daysBetween(i.due, TODAY)} days)`; tone = "bad"; }
    return { ...i, total, tax: r2((+i.amount || 0) * (+i.taxPct || 0) / 100), got, out, recs, lastDate, status, tone };
  });
}

// ---- FX: latest version for a month, demo rates only
export function fxRate(db, month, cur) {
  if (cur === "INR") return { rate: 1, version: 0, month, note: "INR" };
  const row = db.fx.find((x) => x.month === month && x.cur === cur);
  if (!row || !row.versions.length) return null;
  const v = row.versions[row.versions.length - 1];
  return { rate: v.rate, version: row.versions.length, month, note: v.note };
}

// ---- brokerage presets
export function activePreset(db, insurerId, policyType) {
  const p = db.presets.find((x) => x.insurerId === insurerId && x.policyType === policyType);
  if (!p) return null;
  const confirmed = p.versions.filter((v) => v.status === "confirmed");
  if (!confirmed.length) return null;
  const v = confirmed[confirmed.length - 1];
  return { presetId: p.id, version: v.v, pct: v.pct };
}

// ---- lookups
export const insurerOf = (db, id) => db.insurers.find((i) => i.id === id);
export const branchOf = (db, insId, brId) => insurerOf(db, insId)?.branches.find((b) => b.id === brId);
export const teamName = (db, code) => { const t = db.team.find((x) => x.code === code); return t ? `${t.name} (${t.code})` : code ? `${code} (not in team list)` : "--"; };
export const latestTerm = (db, p) => db.terms.find((t) => t.id === p.termIds[p.termIds.length - 1]);

// ---- reports
export const DATE_BASES = [
  { key: "bookDate", label: "Business booked date" },
  { key: "riskStart", label: "Risk start date" },
  { key: "issueDate", label: "Policy issue date" },
];
export const GROUPINGS = [
  { key: "none", label: "No grouping" },
  { key: "date", label: "Date Wise" }, { key: "insurer", label: "Insurer Wise" }, { key: "rm", label: "RM Wise" },
  { key: "cse", label: "CSC Wise" }, { key: "policy", label: "Policy Wise (policy type)" }, { key: "branch", label: "Branch Wise (insurer branch)" },
  { key: "month", label: "Month Wise" }, { key: "ref", label: "Ref Wise (source / referral)" }, { key: "client", label: "Client Wise" }, { key: "location", label: "Location Wise (customer city)" },
];

/** Lookup maps for one pass over the book, so a report over thousands of policies does not search the lists per row. */
export function indexBook(db) {
  const by = (list, k = "id") => new Map((list || []).map((x) => [x[k], x]));
  const insurers = by(db.insurers), team = by(db.team, "code");
  const draftAfter = new Map();
  for (const t of db.terms) if (t.status === "draft" && t.prevTermId) draftAfter.set(t.prevTermId, t);
  return {
    policies: by(db.policies), customers: by(db.customers), terms: by(db.terms), insurers, team, draftAfter,
    branch: (insId, brId) => insurers.get(insId)?.branches.find((b) => b.id === brId),
    teamName: (code) => { const t = team.get(code); return t ? `${t.name} (${t.code})` : code ? `${code} (not in team list)` : "--"; },
  };
}

/** What a cancellation takes back, in the policy's currency. All zero for a policy that is not cancelled. */
export function cancelBack(t) {
  const c = t?.cancelled ? t.cancellation || {} : {};
  const gross = +c.premiumBack || 0, gst = +c.gstBack || 0;
  return { gross, gst, net: r2(gross + gst), brokerage: +c.brokerageBack || 0 };
}

export function businessRows(db, f) {
  const [from, to] = f.useRange && f.from && f.to ? [f.from, f.to] : fyRange(f.fy);
  const ix = indexBook(db);
  const rows = [];
  let drafts = 0;
  const inside = (d) => !!d && d >= from && d <= to;
  const passes = (p, c, v) => (f.vertical === "ALL" || c.vertical === f.vertical) && (!f.insurer || p.insurerId === f.insurer) && (!f.dept || p.dept === f.dept) && (!f.cse || c.cse === f.cse) && (!f.rm || c.rm === f.rm) && (!f.teamCodes || f.teamCodes.includes(c.cse) || f.teamCodes.includes(c.rm)) && (!f.currency || v.currency === f.currency);
  const money = (cur, date) => { const fx = date ? fxRate(db, date.slice(0, 7), cur) : null; return { fx, inr: (x) => (fx && isNum(x) ? r2(+x * fx.rate) : null) }; };
  const rowOf = (t, p, c) => {
    const v = t.values, basisDate = v[f.basis] || "", month = basisDate.slice(0, 7);
    const ins = ix.insurers.get(p.insurerId), br = ix.branch(p.insurerId, p.branchId);
    const { fx, inr: toInr } = money(v.currency, basisDate);
    const brokerage = brokerageOf(v);
    return {
      termId: t.id, policyId: p.id, controlNo: p.controlNo, policyNo: v.policyNo, custCode: c.code, customer: c.name, vertical: c.vertical,
      dept: p.dept, type: p.type, insurer: ins?.name || "--", branch: br ? `${br.name}, ${br.city}` : "--", cse: ix.teamName(c.cse), rm: c.rm ? ix.teamName(c.rm) : "Not assigned",
      nr: t.nr, basisDate, month, proposalDate: v.proposalDate, issueDate: v.issueDate, riskStart: v.riskStart, riskEnd: v.riskEnd, bookDate: v.bookDate,
      currency: v.currency, sumInsured: +v.sumInsured || 0, grossPremium: +v.grossPremium || 0, gst: +v.gst || 0, stampDuty: +v.stampDuty || 0, netPremium: +v.netPremium || 0,
      brokeragePct: +v.brokeragePct || 0, brokerage, presetNote: t.brokerageSnap ? `Preset v${t.brokerageSnap.version}` : "Entered manually",
      fxMonth: month, fxRate: fx ? fx.rate : null, fxVersion: fx ? fx.version : null,
      grossInr: toInr(v.grossPremium), gstInr: toInr(v.gst), netInr: toInr(v.netPremium), brokerageInr: toInr(brokerage), siInr: toInr(v.sumInsured), ...gstRow(v, toInr),
      ref: c.source === "Referral" ? c.referral || "Referral" : "Direct business", location: c.city,
    };
  };
  // A later change to the money (a fleet change, a cancellation) is its own row, in the month it takes effect.
  const change = (base, key, nr, date, m) => {
    const { fx, inr } = money(base.currency, date), month = date.slice(0, 7), net = r2(m.gross + m.gst);
    return { ...base, rowKey: `${base.termId}:${key}`, nr, basisDate: date, month, fxMonth: month, fxRate: fx ? fx.rate : null, fxVersion: fx ? fx.version : null,
      sumInsured: 0, grossPremium: m.gross, gst: m.gst, stampDuty: 0, netPremium: net, brokerage: m.brokerage, presetNote: "Insurer's figure",
      grossInr: inr(m.gross), gstInr: inr(m.gst), netInr: inr(net), brokerageInr: inr(m.brokerage), siInr: 0, ...gstRow({}) };
  };
  for (const t of db.terms) {
    const p = ix.policies.get(t.policyId), c = ix.customers.get(p?.customerId);
    if (!p || !c) continue;
    const v = t.values, basisDate = v[f.basis];
    if (t.status === "draft") { if (!basisDate || inside(basisDate)) drafts++; continue; }
    if (!passes(p, c, v)) continue;
    let base = null;
    const row = () => (base ||= rowOf(t, p, c));
    if (inside(basisDate) && (!f.nr || t.nr === f.nr)) rows.push(row());
    if (f.nr && !["Fleet change", "Cancellation"].includes(f.nr)) continue;
    if (f.nr !== "Cancellation") for (const s of t.vesselSchedules || []) {
      const ch = s.change;
      if (ch && inside(ch.effDate) && (+ch.premiumAdj || +ch.brokerageAdj)) rows.push(change(row(), s.version, "Fleet change", ch.effDate, { gross: +ch.premiumAdj || 0, gst: 0, brokerage: +ch.brokerageAdj || 0 }));
    }
    const back = cancelBack(t);
    if (f.nr !== "Fleet change" && t.cancelled && inside(t.cancellation?.date) && (back.net || back.brokerage)) rows.push(change(row(), "cancel", "Cancellation", t.cancellation.date, { gross: -back.gross, gst: -back.gst, brokerage: -back.brokerage }));
  }
  rows.sort((a, b) => a.basisDate.localeCompare(b.basisDate) || a.controlNo.localeCompare(b.controlNo));
  return { rows, drafts, from, to };
}
export const groupKey = (g, r) => ({ none: "All records", date: fmtDate(r.basisDate), insurer: r.insurer, rm: r.rm, cse: r.cse, policy: r.type, branch: r.branch, month: fmtMonth(r.month), ref: r.ref, client: `${r.customer} (${r.custCode})`, location: r.location }[g]);
export function totals(rows) {
  const t = { count: rows.length, grossInr: 0, gstInr: 0, netInr: 0, brokerageInr: 0, siInr: 0, noRate: 0, native: {} };
  for (const r of rows) {
    const n = (t.native[r.currency] ||= { count: 0, gross: 0, gst: 0, net: 0, brokerage: 0, si: 0 });
    n.count++; n.gross += r.grossPremium; n.gst += r.gst; n.net += r.netPremium; n.brokerage += r.brokerage; n.si += r.sumInsured;
    if (r.fxRate == null) { t.noRate++; continue; }
    t.grossInr += r.grossInr; t.gstInr += r.gstInr; t.netInr += r.netInr; t.brokerageInr += r.brokerageInr; t.siInr += r.siInr;
  }
  ["grossInr", "gstInr", "netInr", "brokerageInr", "siInr"].forEach((k) => (t[k] = r2(t[k])));
  Object.values(t.native).forEach((n) => ["gross", "gst", "net", "brokerage", "si"].forEach((k) => (n[k] = r2(n[k]))));
  return t;
}
export function groupRows(rows, g) {
  const m = new Map();
  rows.forEach((r) => { const k = groupKey(g, r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); });
  return [...m.entries()].map(([key, rs]) => ({ key, rows: rs, totals: totals(rs) }));
}

export function renewalRows(db, f) {
  const [from, to] = f.useRange && f.from && f.to ? [f.from, f.to] : fyRange(f.fy);
  const ix = indexBook(db);
  const out = [];
  for (const t of db.terms) {
    // A cancelled year has no renewal to win or lose.
    if (t.status === "draft" || t.cancelled) continue;
    const v = t.values;
    if (!v.riskEnd || v.riskEnd < from || v.riskEnd > to) continue;
    const p = ix.policies.get(t.policyId), c = ix.customers.get(p?.customerId);
    if (!p || !c) continue;
    if (f.vertical !== "ALL" && c.vertical !== f.vertical) continue;
    if (f.insurer && p.insurerId !== f.insurer) continue;
    if (f.teamCodes && !f.teamCodes.includes(c.cse) && !f.teamCodes.includes(c.rm)) continue;
    if (f.outcome && t.outcome !== f.outcome) continue;
    const next = t.nextTermId ? ix.terms.get(t.nextTermId) : null;
    out.push({
      termId: t.id, policyId: p.id, controlNo: p.controlNo, policyNo: v.policyNo, riskStart: v.riskStart, riskEnd: v.riskEnd, type: p.type, dept: p.dept,
      group: c.vertical, customer: c.name, custCode: c.code, insurer: ix.insurers.get(p.insurerId)?.name, rm: c.rm ? ix.teamName(c.rm) : "Not assigned", cse: ix.teamName(c.cse),
      currency: v.currency, sumInsured: +v.sumInsured || 0, netPremium: +v.netPremium || 0, brokerage: brokerageOf(v),
      renewable: v.renewable || "Not entered", outcome: t.outcome, lossDetail: t.lossDetail, nextPolicyNo: next?.values.policyNo || "", draftInProgress: ix.draftAfter.has(t.id), location: c.city,
    });
  }
  out.sort((a, b) => a.riskEnd.localeCompare(b.riskEnd));
  return out;
}

// ---- CSV
const esc = (x) => { const s = x == null ? "" : String(x); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
// Brokerage is on gross premium unless the policy is ticked "Brokerage on net premium".
export const brokerageBase = (v) => (v.brokerageOnNet ? +v.netPremium || 0 : +v.grossPremium || 0);
export const brokerageOf = (v) => r2(brokerageBase(v) * (+v.brokeragePct || 0) / 100);

/** An insurer's payment in words, each currency on its own: "USD 480 + ₹1,000". Lines are in their policy's currency. */
export function remittanceText(db, r) {
  const by = {};
  for (const l of r.lines || []) { const cur = db.terms.find((t) => t.id === l.termId)?.values.currency || l.currency || "INR"; by[cur] = r2((by[cur] || 0) + (+l.amount || 0)); }
  return Object.entries(by).map(([cur, x]) => fmtMoney(x, cur)).join(" + ") || "--";
}

// Books saved when "net" meant before GST are converted once: gross + GST = net from then on.
export function upgradeBook(d) {
  if (!d || d.premiumModel === 2) return d;
  const swap = { '"netPremium"': '"grossPremium"', '"grossPremium"': '"netPremium"', '"netInr"': '"grossInr"', '"grossInr"': '"netInr"', '"net":': '"gross":', '"gross":': '"net":' };
  const out = JSON.parse(JSON.stringify(d).replace(/"netPremium"|"grossPremium"|"netInr"|"grossInr"|"net":|"gross":/g, (m) => swap[m]));
  out.premiumModel = 2;
  out.audit = [...(out.audit || []), { id: `A${(out.audit || []).length + 1}`, at: nowIso(), who: "System", action: "Premium terms changed", detail: "Gross premium is now the amount before GST and net premium the final amount paid. Saved figures were moved across; no amount changed." }];
  return out;
}

const showDate = (x) => (typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) ? fmtDate(x) : x);
export function toCsv(labelRows, header, rows) {
  rows = rows.map((r) => r.map(showDate));
  return [...labelRows.map((r) => r.map(esc).join(",")), "", header.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\r\n");
}
