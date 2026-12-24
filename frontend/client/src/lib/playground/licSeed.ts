// LIC Premium Due + Commission sheets for the demo (founder, 2026-11-30: "LIC needs an entry
// in the playground"). Two invented sheets, run through the server's own matcher so the tiles,
// chips and policy pages add up exactly as they do for a real advisor.
//
// Every name and policy number here is made up. Never copy rows from a real LIC sheet: the
// repo is public. Dates are worked out from today, so the mix of paid, in grace and past grace
// never goes stale.

import { matchDueList, todayIST, type LicMode, type MatchDueRow, type MatchPaidRow } from "../../../../../backend/server/services/lic/match";
import { olderPolicies, previousDuePeriods } from "../../../../../backend/server/services/lic/allPolicies";

type Ym = string; // YYYY-MM

function ymAdd(ym: Ym, n: number): Ym {
  const [y, m] = ym.split("-").map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

function dayAdd(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function lastDay(ym: Ym): number {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** The instalment date LIC uses: the start date's day in that month, clamped to month end. */
function onDay(ym: Ym, day: number): string {
  return `${ym}-${String(Math.min(day, lastDay(ym))).padStart(2, "0")}`;
}

/**
 * One pension typed in by the advisor (2026-12-21), so the demo shows what a policy pays. Invented,
 * like everything here; the dates move with today, so it has always paid twice and pays again soon.
 */
function savedPension(today: string) {
  const start = dayAdd(today, 40);
  const on = (year: number) => `${year}${start.slice(4).replace("-02-29", "-02-28")}`;
  const next = Number(start.slice(0, 4));
  return {
    id: "demo-pension-1", policyNo: "515027746", holderName: "VIKRAM SINGH", planNo: 857,
    term: null, payingTerm: null, sumAssured: null, mode: "S" as LicMode, premium: 1000000,
    commencement: on(next - 3), maturity: null, dob: "1968-01-25", nomineeName: "RITU SINGH", nomineeRelation: "Wife",
    source: "typed" as const, confirmedAt: `${dayAdd(today, -20)}T10:30:00.000Z`,
    benefitKind: "pension" as const, annuityOption: null, defermentYears: 0, payoutAmount: 65000, payoutEveryMonths: 12,
    payoutStart: on(next - 2), payoutUntil: "life" as const, payoutEnd: null, guaranteedYears: null, yearlyIncreasePct: null,
    secondName: null, secondShare: null, deathKind: "exact" as const, deathAmount: 1000000,
    maturityKind: null, maturityAmount: null, accruedKind: null, accruedAmount: null, accruedAsOf: null,
    policyState: null, stateDate: null,
  };
}
const PENSION_CUSTOMER = "cust-3";

interface DemoPolicy {
  policyNo: string;
  holderName: string;
  startYear: number;
  /** Day of the month the policy started, which is the day every premium falls due. */
  day: number;
  planNo: number;
  licTerm: number;
  chosenTerm: number;
  mode: LicMode;
  /** First unpaid premium, in months before this month's list (0 = this month). */
  fupBack: number;
  instPrem: number;
  dueCount: number;
  /** Premiums on the list that the commission sheet shows as paid. */
  paidOnList: number;
  flag?: string | null;
  /** Older premiums, paid in earlier commission sheets: months back from this month's list. */
  history?: number[];
  customerId?: string;
}

/** Last month's Premium due list. */
const OLDER_DUE_ID = 9200;

const STATE = {
  built: false,
  period: "" as Ym,
  dueRows: [] as MatchDueRow[],
  olderDue: [] as MatchDueRow[],
  paidRows: [] as (MatchPaidRow & { holderName: string; cbo: string; uploadId: number })[],
  uploads: [] as any[],
  links: new Map<string, string>(),
  /** The typed pension was deleted (it is built fresh for every answer, so it needs a flag). */
  pensionGone: false,
};

function build(): void {
  if (STATE.built) return;
  STATE.built = true;
  const today = todayIST();
  const P: Ym = today.slice(0, 7);
  const dToday = Number(today.slice(8, 10));
  STATE.period = P;

  // A premium falling due a few days ago (in grace whatever the date) and one still to come
  // this month, when the month has days left.
  const graceDay = dToday > 6 ? dToday - 5 : 1;
  const graceBack = dToday > 6 ? 0 : 1;
  const soonDay = Math.min(lastDay(P), dToday + 6);

  const policies: DemoPolicy[] = [
    // Past grace: three quarterly premiums missed, needs revival.
    { policyNo: "513720864", holderName: "RAMESH CHANDRA YADAV", startYear: 2017, day: 12, planNo: 836, licTerm: 21, chosenTerm: 21, mode: "Q", fupBack: 6, instPrem: 6215, dueCount: 3, paidOnList: 0 },
    // Past grace: monthly, two months behind.
    { policyNo: "513881402", holderName: "KAVITA RAJENDRA PAWAR", startYear: 2021, day: 3, planNo: 936, licTerm: 16, chosenTerm: 16, mode: "M", fupBack: 2, instPrem: 2840, dueCount: 3, paidOnList: 0, history: [3, 4], customerId: "cust-2" },
    // Past grace: yearly premium from last month, grace over.
    { policyNo: "514006719", holderName: "MOHAN LAL GUPTA", startYear: 2012, day: 2, planNo: 815, licTerm: 21, chosenTerm: 21, mode: "Y", fupBack: 2, instPrem: 24380, dueCount: 1, paidOnList: 0 },
    // Part paid: monthly, one of two paid.
    { policyNo: "514117230", holderName: "SUNITA ARVIND JAIN", startYear: 2022, day: 8, planNo: 945, licTerm: 64, chosenTerm: 25, mode: "M", fupBack: 1, instPrem: 3125, dueCount: 2, paidOnList: 1, history: [2, 3] },
    // In grace: due a few days ago.
    { policyNo: "514230957", holderName: "SURESH AGARWAL", startYear: 2016, day: graceDay, planNo: 914, licTerm: 20, chosenTerm: 20, mode: "H", fupBack: graceBack, instPrem: 11460, dueCount: 1, paidOnList: 0, customerId: "cust-1" },
    { policyNo: "514392118", holderName: "(LA) AARAV MEHTA (PR) PRAKASH MEHTA", startYear: 2019, day: graceDay, planNo: 932, licTerm: 25, chosenTerm: 25, mode: "Y", fupBack: graceBack, instPrem: 18750, dueCount: 1, paidOnList: 0, customerId: "cust-5" },
    // Due later this month.
    { policyNo: "514455063", holderName: "DEEPAK SINGH THAKUR", startYear: 2023, day: soonDay, planNo: 736, licTerm: 21, chosenTerm: 21, mode: "Q", fupBack: 0, instPrem: 7930, dueCount: 1, paidOnList: 0, history: [3] },
    { policyNo: "514560341", holderName: "VIKRAM SINGH", startYear: 2008, day: soonDay, planNo: 149, licTerm: 42, chosenTerm: 25, mode: "Y", fupBack: 0, instPrem: 15620, dueCount: 1, paidOnList: 0, flag: "LP", customerId: "cust-3" },
    // Paid, as per the commission sheet.
    { policyNo: "514618892", holderName: "ANJALI VERMA", startYear: 2020, day: 4, planNo: 945, licTerm: 68, chosenTerm: 20, mode: "Y", fupBack: 0, instPrem: 31200, dueCount: 1, paidOnList: 1 },
    { policyNo: "514702275", holderName: "HARISH KUMAR SONI", startYear: 2018, day: 1, planNo: 914, licTerm: 15, chosenTerm: 15, mode: "H", fupBack: 0, instPrem: 9875, dueCount: 1, paidOnList: 1 },
    { policyNo: "514839610", holderName: "POOJA NITIN DESHMUKH", startYear: 2024, day: 2, planNo: 733, licTerm: 20, chosenTerm: 20, mode: "M", fupBack: 0, instPrem: 2210, dueCount: 1, paidOnList: 1, history: [1, 2] },
    { policyNo: "514901437", holderName: "GOPAL KRISHNA RAO", startYear: 2015, day: 1, planNo: 845, licTerm: 55, chosenTerm: 25, mode: "Q", fupBack: 0, instPrem: 12340, dueCount: 1, paidOnList: 1, history: [3] },
  ];

  const step: Record<LicMode, number> = { M: 1, Q: 3, H: 6, Y: 12, S: 12 };
  const dueUploadId = 9001;
  const cmUploadId = 9002;
  /** One commission sheet per earlier month that has a payment in it. */
  const oldSheet = (back: number) => 9100 + back;

  for (const p of policies) {
    const fup = ymAdd(P, -p.fupBack);
    const doc = `${p.startYear}-${fup.slice(5, 7)}-${String(p.day).padStart(2, "0")}`;
    const totalPrem = p.instPrem * p.dueCount;
    STATE.dueRows.push({
      policyNo: p.policyNo, holderName: p.holderName, doc, planNo: p.planNo, licTerm: p.licTerm,
      mode: p.mode, fup, flag: p.flag ?? null, instPrem: p.instPrem, dueCount: p.dueCount, totalPrem,
      estComm: Math.round(totalPrem * 0.05 * 100) / 100,
    });
    const pay = (ym: Ym, uploadId: number, adjOffset: number) => {
      const dueDate = onDay(ym, p.day);
      STATE.paidRows.push({
        policyNo: p.policyNo, planNo: p.planNo, term: p.chosenTerm, dueDate,
        riskDate: `${p.startYear}-${dueDate.slice(5)}`, adjDate: dayAdd(dueDate, adjOffset),
        premium: p.instPrem, commission: Math.round(p.instPrem * 0.05 * 100) / 100,
        holderName: p.holderName, cbo: "0", uploadId,
      });
    };
    for (let i = 0; i < p.paidOnList; i++) pay(ymAdd(fup, i * step[p.mode]), cmUploadId, -2);
    for (const back of p.history ?? []) pay(ymAdd(P, -back), oldSheet(back), -3);
    if (p.customerId) STATE.links.set(p.policyNo, p.customerId);
  }
  STATE.links.set(savedPension(today).policyNo, PENSION_CUSTOMER);

  const created = (daysAgo: number) => `${dayAdd(today, -daysAgo)}T10:30:00.000Z`;
  const cmRows = STATE.paidRows.filter((r) => r.uploadId === cmUploadId);
  const sum = (rows: { premium: number; commission: number }[], k: "premium" | "commission") =>
    Math.round(rows.reduce((s, r) => s + r[k], 0) * 100) / 100;
  const cmComm = sum(cmRows, "commission");
  STATE.uploads = [
    {
      id: cmUploadId, kind: "commission", period: P, batch: 1, agentCode: "0012345X", rowCount: cmRows.length,
      totals: { premium: sum(cmRows, "premium"), commission: cmComm, tds: Math.round(cmComm * 0.02), net: Math.round(cmComm * 0.98), processedOn: dayAdd(today, -1) },
      createdAt: created(1),
    },
    {
      id: dueUploadId, kind: "due", period: P, batch: null, agentCode: "0012345X", rowCount: STATE.dueRows.length,
      totals: { grandTotal: STATE.dueRows.reduce((s, r) => s + r.totalPrem, 0) },
      createdAt: created(Math.min(dToday - 1, 20) > 0 ? Math.min(dToday - 1, 20) : 0),
    },
  ];
  // Last month's due list: most of the same policies, and three that are not on this month's list.
  const lastYm = ymAdd(P, -1);
  const lastMonth: MatchDueRow[] = [
    ...STATE.dueRows.filter((r) => r.fup <= lastYm).map((r) => ({ ...r, dueCount: Math.max(1, r.dueCount - 1), totalPrem: r.instPrem * Math.max(1, r.dueCount - 1) })),
    ...([
      ["912340071", "SURESH NAIR", 936, 25, "Y", 24500, "12"],
      ["912340072", "KAVITA DESHMUKH", 945, 68, "H", 9850, "08"],
      ["912340073", "IMRAN QURESHI", 914, 20, "Q", 5120, "21"],
    ] as const).map(([policyNo, holderName, planNo, licTerm, mode, instPrem, day]) => ({
      policyNo, holderName, planNo, licTerm, mode, instPrem, doc: `2019-${lastYm.slice(5, 7)}-${day}`, fup: lastYm, flag: null,
      dueCount: 1, totalPrem: instPrem, estComm: Math.round(instPrem * 0.05 * 100) / 100,
    })),
  ];
  STATE.olderDue = lastMonth;
  STATE.uploads.push({
    id: OLDER_DUE_ID, kind: "due", period: lastYm, batch: null, agentCode: "0012345X", rowCount: lastMonth.length,
    totals: { grandTotal: lastMonth.reduce((n, r) => n + r.totalPrem, 0) }, createdAt: `${onDay(lastYm, 3)}T10:30:00.000Z`,
  });
  const backs = [...new Set(policies.flatMap((p) => p.history ?? []))].sort((a, b) => a - b);
  for (const back of backs) {
    const ym = ymAdd(P, -back);
    STATE.uploads.push({
      id: oldSheet(back), kind: "commission", period: ym, batch: 2, agentCode: "0012345X",
      rowCount: STATE.paidRows.filter((r) => r.uploadId === oldSheet(back)).length,
      totals: { processedOn: onDay(ym, 26) },
      createdAt: `${onDay(ym, 27)}T10:30:00.000Z`,
    });
  }
}

function dueListMeta() {
  const u = STATE.uploads.find((x) => x.kind === "due");
  return u ? { id: u.id, period: u.period, agentCode: u.agentCode, rowCount: u.rowCount, createdAt: u.createdAt } : null;
}

function matched() {
  const live = new Set(STATE.uploads.map((u) => u.id));
  const paid = STATE.paidRows.filter((r) => live.has(r.uploadId));
  const meta = dueListMeta();
  const due = !meta ? [] : meta.id === OLDER_DUE_ID ? STATE.olderDue : STATE.dueRows;
  return matchDueList(due, meta?.period ?? STATE.period, paid, todayIST());
}

/** Every row with the sheet it is on, for the same "older sheets" rules the server uses. */
function sheetRows() {
  const on = (id: number) => STATE.uploads.find((u) => u.id === id);
  const ref = (u: { id: number; period: string; batch: number | null; createdAt: string }) => ({ uploadId: u.id, period: u.period, batch: u.batch, createdAt: u.createdAt });
  const newest = STATE.uploads.find((u) => u.kind === "due" && u.id !== OLDER_DUE_ID);
  const old = on(OLDER_DUE_ID);
  return {
    due: [...(newest ? STATE.dueRows.map((r) => ({ ...r, ...ref(newest) })) : []), ...(old ? STATE.olderDue.map((r) => ({ ...r, ...ref(old) })) : [])],
    paid: STATE.paidRows.flatMap((r) => { const u = on(r.uploadId); return u ? [{ ...r, ...ref(u) }] : []; }),
  };
}
function olderList() {
  const s = sheetRows();
  return olderPolicies(s.due, s.paid, dueListMeta()?.id ?? null).map((p) => ({ ...p, customerId: STATE.links.get(p.policyNo) ?? null }));
}

/** The sheets with how many of their rows were deleted, as the server answers. */
function uploadList() {
  const s = sheetRows();
  const all = [...s.due, ...s.paid];
  return STATE.uploads.map((u) => ({ ...u, deletedRows: Math.max(0, u.rowCount - all.filter((r) => r.uploadId === u.id).length) }));
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** Answers /api/lic/* in the demo, or null when the URL is not an LIC route. */
export function playgroundLicApi(url: string, init?: any): Response | null {
  const path = url.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0];
  if (!path.startsWith("/api/lic/")) return null;
  build();
  const method = String(init?.method || "GET").toUpperCase();
  const today = todayIST();
  const live = new Set(STATE.uploads.map((u) => u.id));
  const pension = savedPension(today);
  const pensionCustomer = STATE.links.get(pension.policyNo) ?? null;
  // The list answers leave these out, as the server's do.
  const { id: _id, dob: _dob, nomineeName: _n, nomineeRelation: _r, annuityOption: _o, accruedKind: _k, accruedAmount: _a, accruedAsOf: _s, ...pensionFacts } = pension;

  if (path === "/api/lic/overview") {
    const due = dueListMeta();
    const latestCommission = STATE.uploads.find((u) => u.kind === "commission") ?? null;
    if (!due) return json({ dueList: null, latestCommission, uploads: uploadList(), rows: [], totals: null, older: olderList(), today });
    const m = matched();
    const before = previousDuePeriods(sheetRows().due, due.id);
    const rows = m.rows.map((r) => ({ ...r, customerId: STATE.links.get(r.policyNo) ?? null, previousPeriod: before.get(r.policyNo) ?? null }));
    return json({ dueList: due, latestCommission, uploads: uploadList(), rows, totals: m.totals, older: olderList(), today });
  }

  if (path === "/api/lic/policy-index") {
    const current = new Map(matched().rows.map((r) => [r.policyNo, r]));
    const seen = new Map<string, { policyNo: string; holderName: string; planNo: number }>();
    for (const r of [...STATE.dueRows, ...(live.has(OLDER_DUE_ID) ? STATE.olderDue : []), ...STATE.paidRows.filter((p) => live.has(p.uploadId))]) {
      if (!seen.has(r.policyNo)) seen.set(r.policyNo, { policyNo: r.policyNo, holderName: r.holderName, planNo: r.planNo });
    }
    return json({
      today,
      policies: [
        ...[...seen.values()].map((p) => ({
          ...p, customerId: STATE.links.get(p.policyNo) ?? null, current: current.get(p.policyNo) ?? null,
        })),
        ...(STATE.pensionGone ? [] : [{ policyNo: pension.policyNo, holderName: pension.holderName, planNo: pension.planNo, customerId: pensionCustomer, current: null, saved: pensionFacts, savedOnly: true }]),
      ],
    });
  }

  const link = path.match(/^\/api\/lic\/policies\/(\d{6,12})\/customer$/);
  if (link && method === "PUT") {
    let body: any = {};
    try { body = JSON.parse(String(init?.body ?? "{}")); } catch { /* empty */ }
    if (body.customerId) STATE.links.set(link[1], String(body.customerId));
    else STATE.links.delete(link[1]);
    return json({ ok: true, customerId: body.customerId ?? null });
  }

  const one = path.match(/^\/api\/lic\/policies\/(\d{6,12})$/);
  if (one && method === "DELETE") {
    const no = one[1];
    const others = <T extends { policyNo: string }>(rows: T[]) => rows.filter((r) => r.policyNo !== no);
    const total = () => STATE.dueRows.length + STATE.olderDue.length + STATE.paidRows.length + (STATE.pensionGone ? 0 : 1);
    const had = total();
    STATE.dueRows = others(STATE.dueRows);
    STATE.olderDue = others(STATE.olderDue);
    STATE.paidRows = others(STATE.paidRows);
    if (no === pension.policyNo) STATE.pensionGone = true;
    STATE.links.delete(no);
    return total() < had ? json({ ok: true }) : json({ error: "LIC_POLICY_NOT_FOUND", message: "This policy is not in your LIC list." }, 404);
  }
  if (one) {
    const no = one[1];
    if (no === pension.policyNo && !STATE.pensionGone) {
      return json({ policy: null, dueList: dueListMeta(), payments: [], customerId: pensionCustomer, today, bond: pension });
    }
    const policy = matched().rows.find((r) => r.policyNo === no) ?? null;
    const payments = STATE.paidRows
      .filter((p) => p.policyNo === no && live.has(p.uploadId))
      .map((p) => {
        const u = STATE.uploads.find((x) => x.id === p.uploadId);
        const { uploadId: _u, ...rest } = p;
        return { ...rest, period: u?.period ?? STATE.period, batch: u?.batch ?? null };
      })
      .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
    const older = policy ? null : olderList().find((p) => p.policyNo === no) ?? null;
    if (!policy && !older && payments.length === 0) return json({ error: "NOT_FOUND", message: "This policy is not in your LIC sheets." }, 404);
    return json({ policy, dueList: dueListMeta(), payments, customerId: STATE.links.get(no) ?? null, older, today });
  }

  const del = path.match(/^\/api\/lic\/uploads\/(\d+)$/);
  if (del && method === "DELETE") {
    STATE.uploads = STATE.uploads.filter((u) => u.id !== Number(del[1]));
    return json({ ok: true });
  }

  if (path === "/api/lic/uploads") {
    return json({ error: "DEMO", message: "Uploading LIC sheets is not part of the demo. Sign up free to upload your own." }, 400);
  }

  // Policies typed by hand or imported from Excel: the demo shows the screens but keeps none.
  if (path === "/api/lic/saved-policies") return json({ today, policies: STATE.pensionGone ? [] : [{ ...pensionFacts, customerId: pensionCustomer, onAnySheet: false }] });
  if (path === "/api/lic/saved-details") return json({ saved: STATE.pensionGone ? [] : [pension] });
  if (path === "/api/lic/bonds/drafts") return json({ drafts: [], keepDays: 7 });
  if (path === "/api/lic/bonds/imports") return json({ imports: [] });
  if (path.startsWith("/api/lic/bonds")) {
    return json({ error: "DEMO", message: "Adding LIC policies is not saved in the demo. Sign up free to add your own." }, 400);
  }

  return json({ error: "not_found" }, 404);
}
