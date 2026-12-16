/**
 * Earnings > Overview: the three cards, where the money came from, money to come, by month,
 * how late, by broker, and the money list with "Mark as received" for many at once (Undo after).
 * Filters pick whole policies. The period picks what was EARNED; money to come and money owed are
 * as of today, whatever the period (plan 18.11 finding 3).
 */
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { intlLocale } from "@/i18n";
import { useLanguage } from "@/i18n/LanguageContext";
import {
  brokerLabel, day, lineWho, newKey, PAY_MODES, receiveBulk, rupees, statusText, STATUS_TONE, undoReceiveBulk,
  type EarnCtx, type PayMode,
} from "@/lib/earnings";
import { typeLabel } from "@/lib/insuranceTypes";
import { financialYearStart } from "@shared/commissionBase";
import {
  matches, periodRange, stillToCome, summarise, TYPE_GROUPS,
  type Filters, type Line, type PeriodKey, type PolicyCommission, type TypeGroup,
} from "@shared/commission";

const PAGE = 25;
const PERIODS: PeriodKey[] = ["this_fy", "this_month", "last_month", "last_fy", "all", "custom"];
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The filters as they were in the page address, so a link or Back opens the same view. */
function readUrl(today: string) {
  const q = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  const period = (PERIODS as string[]).includes(q.get("period") ?? "") ? (q.get("period") as PeriodKey) : "this_fy";
  const date = (k: string) => { const v = q.get(k); return v && ISO.test(v) ? v : null; };
  const text = (k: string) => { const v = q.get(k); return v && v.length <= 64 ? v : null; };
  const type = text("type");
  return {
    period,
    from: date("from") ?? financialYearStart(today),
    to: date("to") ?? today,
    f: { broker: text("broker"), partner: text("partner"), type: (TYPE_GROUPS as string[]).includes(type ?? "") ? (type as TypeGroup) : null } as Filters,
  };
}
type ListTab = "in" | "out" | "late";

const select = "h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900";
const card = "rounded-xl border border-slate-200 bg-white p-5";
const small = "text-sm font-semibold uppercase tracking-wide text-slate-500";

export default function EarningsOverview({ ctx }: { ctx: EarnCtx }) {
  const { t, locale } = useLanguage();
  const loc = intlLocale(locale);
  const [, go] = useLocation();
  const { book, all, brokerNames, partnerNames } = ctx;
  const [start] = useState(() => readUrl(book.today));
  const [period, setPeriod] = useState<PeriodKey>(start.period);
  const [from, setFrom] = useState(start.from);
  const [to, setTo] = useState(start.to);
  const [f, setF] = useState<Filters>(start.f);
  const [listTab, setListTab] = useState<ListTab>("in");
  const [shown, setShown] = useState(PAGE);
  const [ticked, setTicked] = useState<Map<string, number>>(new Map());
  const [paidOn, setPaidOn] = useState(book.today);
  const [mode, setMode] = useState<PayMode>("bank");
  const [saving, setSaving] = useState(false);
  const [last, setLast] = useState<{ bulkId: string; n: number; total: number } | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [issuesOpen, setIssuesOpen] = useState(false);

  // Custom dates in either order.
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  const range = periodRange(period, book.today, lo, hi);

  // Keep the filters in the page address (replace, so Back still leaves the page).
  useEffect(() => {
    const q = new URLSearchParams();
    if (period !== "this_fy") q.set("period", period);
    if (period === "custom") { q.set("from", lo); q.set("to", hi); }
    if (f.broker) q.set("broker", f.broker);
    if (f.partner) q.set("partner", f.partner);
    if (f.type) q.set("type", f.type);
    const next = `${window.location.pathname}${q.toString() ? `?${q}` : ""}`;
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(window.history.state, "", next);
  }, [period, lo, hi, f.broker, f.partner, f.type]);
  const s = useMemo(() => summarise(all, f, range), [all, f, range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const firstRun = book.rates.length === 0 && book.records.length === 0;

  // Filter choices: only what the advisor's book has.
  const brokerChoices = useMemo(() => {
    const m = new Map<string, string>();
    for (const pc of all) {
      const p = pc.policy;
      if (p.sold_via === "broker" && p.broker_id) m.set(p.broker_id, brokerNames.get(p.broker_id) ?? t("broker.a_broker"));
    }
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [all, brokerNames, t]);
  const activePartners = book.partners.filter((p) => !p.archived || all.some((pc) => pc.parts.some((x) => x.share.partner_id === p.id)));

  /** The period's dates, e.g. "1 Apr 2026 to 31 Mar 2027"; empty for All time. */
  const periodDates = (k: PeriodKey) => {
    const r = periodRange(k, book.today, lo, hi);
    return k !== "all" && r.from && r.to ? t("earn.p_dates", { from: day(r.from, loc), to: day(r.to, loc) }) : "";
  };
  const periodLabel = (k: PeriodKey) => [t(`earn.p_${k}`), periodDates(k)].filter(Boolean).join(", ");
  const brokerKeyName = (k: string) =>
    k === "direct" ? t("broker.direct") : k === "other" ? t("earn.other_brokers") : k === "not_set" ? t("broker.not_set") : brokerNames.get(k) ?? t("broker.a_broker");

  /* ── The money list ── */
  type Row = { pc: PolicyCommission; l: Line; id: string };
  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const pc of all) {
      if (pc.issue || !matches(pc, f)) continue;
      for (const l of pc.lines) {
        const open = l.balance > 0 && l.status !== "written_off" && l.status !== "not_payable";
        if (!open) continue;
        if (listTab === "in" && l.direction !== "in") continue;
        if (listTab === "out" && l.direction !== "out") continue;
        if (listTab === "late" && l.status !== "late") continue;
        out.push({ pc, l, id: `${pc.policy.id}|${l.key}` });
      }
    }
    return out.sort((a, b) => b.l.daysLate - a.l.daysLate || (a.l.expected ?? "9").localeCompare(b.l.expected ?? "9"));
  }, [all, f, listTab]);
  const counts = useMemo(() => {
    const c = { in: 0, out: 0, late: 0 };
    for (const pc of all) {
      if (pc.issue || !matches(pc, f)) continue;
      for (const l of pc.lines) {
        if (!(l.balance > 0 && l.status !== "written_off" && l.status !== "not_payable")) continue;
        c[l.direction]++;
        if (l.status === "late") c.late++;
      }
    }
    return c;
  }, [all, f]);
  const tickedTotal = [...ticked.values()].reduce((a, b) => a + b, 0);

  function toggle(r: Row) {
    setTicked((m) => { const n = new Map(m); if (n.has(r.id)) n.delete(r.id); else n.set(r.id, r.l.balance); return n; });
  }
  async function markReceived() {
    if (!ticked.size) return;
    if (!paidOn || paidOn > book.today) { toast({ variant: "destructive", title: t("earn.pay_date_bad") }); return; }
    setSaving(true);
    try {
      const items = [...ticked.keys()].map((k) => { const [client_id, line] = k.split("|"); return { client_id, line }; });
      const r = await receiveBulk({ items, paid_on: paidOn, mode, bulk_id: newKey() });
      setLast({ bulkId: r.bulk_id, n: r.recorded, total: r.total_paise });
      setTicked(new Map());
      await ctx.reload();
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : t("earn.save_failed") });
    } finally {
      setSaving(false);
    }
  }
  async function undo() {
    if (!last) return;
    setUndoing(true);
    try {
      const r = await undoReceiveBulk(last.bulkId);
      toast({ variant: "success", title: t("earn.bulk_undone", { n: r.removed }) });
      setLast(null);
      await ctx.reload();
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : t("earn.save_failed") });
    } finally {
      setUndoing(false);
    }
  }

  const issues = all.filter((pc) => pc.issue && matches(pc, f));
  const issueCount = (k: string) => issues.filter((pc) => pc.issue === k).length;
  const lateTotal = s.howLate.d30 + s.howLate.d60 + s.howLate.d90 + s.howLate.over;
  const maxMonth = Math.max(1, ...s.byMonth.map((m) => m.amount));
  const maxBroker = Math.max(1, ...s.byBroker.map((m) => m.amount));
  const passOn = s.toGive.all - s.toGive.notPayable;

  if (firstRun) {
    return (
      <div className="space-y-4">
        <section className={`${card} border-[#99F6E4] bg-[#F0FDFA]`}>
          <h2 className="text-xl font-bold text-slate-900">{t("earn.first_title")}</h2>
          <p className="mt-2 max-w-2xl text-base text-slate-700">{t("earn.first_body")}</p>
          <Button asChild className="mt-4 min-h-12 bg-[#0F766E] px-6 text-base hover:bg-[#115E59]">
            <Link href="/agent/earnings/rates">{t("earn.first_go")}</Link>
          </Button>
        </section>
        <p className="text-sm text-slate-600">{t("earn.lic_note")}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Filters */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-no-print>
        <div>
          <label className="text-sm font-semibold text-slate-700">{t("earn.f_period")}
            <select className={`${select} mt-1`} value={period} onChange={(e) => setPeriod(e.target.value as PeriodKey)}>
              {PERIODS.map((k) => <option key={k} value={k}>{t(`earn.p_${k}`)}</option>)}
            </select>
          </label>
          {period === "custom" ? (
            <div className="mt-1 grid grid-cols-2 gap-2">
              <label className="text-sm text-slate-700">{t("earn.p_from")}
                <input type="date" className={select} value={from} max={book.today} onChange={(e) => e.target.value && setFrom(e.target.value)} />
              </label>
              <label className="text-sm text-slate-700">{t("earn.p_to")}
                <input type="date" className={select} value={to} onChange={(e) => e.target.value && setTo(e.target.value)} />
              </label>
            </div>
          ) : periodDates(period) && <span className="mt-1 block text-sm text-slate-600">{periodDates(period)}</span>}
        </div>
        <label className="text-sm font-semibold text-slate-700">{t("earn.f_broker")}
          <select className={`${select} mt-1`} value={f.broker ?? ""} onChange={(e) => setF({ ...f, broker: e.target.value || null })}>
            <option value="">{t("earn.f_all_brokers")}</option>
            {brokerChoices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            <option value="direct">{t("broker.direct")}</option>
            <option value="other">{t("earn.other_brokers")}</option>
          </select>
        </label>
        <label className="text-sm font-semibold text-slate-700">{t("earn.f_partner")}
          <select className={`${select} mt-1`} value={f.partner ?? ""} onChange={(e) => setF({ ...f, partner: e.target.value || null })}>
            <option value="">{t("earn.f_all_partners")}</option>
            <option value="none">{t("earn.f_sold_alone")}</option>
            <option value="posp">{t("earn.f_any_posp")}</option>
            <option value="agent">{t("earn.f_any_agent")}</option>
            {activePartners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="text-sm font-semibold text-slate-700">{t("earn.f_type")}
          <select className={`${select} mt-1`} value={f.type ?? ""} onChange={(e) => setF({ ...f, type: (e.target.value || null) as TypeGroup | null })}>
            <option value="">{t("earn.f_all_types")}</option>
            {TYPE_GROUPS.map((g) => <option key={g} value={g}>{t(`earn.g_${g}`)}</option>)}
          </select>
        </label>
      </section>
      <p className="hidden text-base font-semibold text-slate-800 print:block">{periodLabel(period)}</p>

      {/* Policies that cannot be worked out yet */}
      {issues.length > 0 && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-base text-amber-950">
          <p className="font-semibold">{t("earn.issues_title", { n: issues.length })}</p>
          <ul className="mt-2 space-y-1">
            {issueCount("needs_broker") > 0 && (
              <li>{t("earn.issue_n_broker", { n: issueCount("needs_broker") })}{" "}
                <Link href="/agent/policies/brokers" className="font-semibold text-[#0F766E] underline">{t("earn.issue_go_broker")}</Link></li>
            )}
            {issueCount("needs_rate") > 0 && (
              <li>{t("earn.issue_n_rate", { n: issueCount("needs_rate") })}{" "}
                <Link href="/agent/earnings/rates" className="font-semibold text-[#0F766E] underline">{t("earn.issue_go_rate")}</Link></li>
            )}
            {issueCount("needs_premium") > 0 && <li>{t("earn.issue_n_premium", { n: issueCount("needs_premium") })}</li>}
            {issueCount("needs_date") > 0 && <li>{t("earn.issue_n_date", { n: issueCount("needs_date") })}</li>}
            {issueCount("needs_look") > 0 && <li>{t("earn.issue_n_look", { n: issueCount("needs_look") })}</li>}
          </ul>
          <button type="button" className="mt-2 min-h-11 font-semibold text-[#0F766E] underline" aria-expanded={issuesOpen}
            onClick={() => setIssuesOpen((o) => !o)} data-no-print>
            {issuesOpen ? t("earn.issues_hide") : t("earn.issues_show")}
          </button>
          {issuesOpen && (
            <ul className="mt-2 divide-y divide-amber-200 rounded-lg border border-amber-200 bg-white">
              {issues.slice(0, 100).map((pc) => (
                <li key={pc.policy.id}>
                  <Link href={`/agent/policies/${pc.policy.id}`} className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-3 py-2 hover:bg-amber-50">
                    <span className="font-semibold text-slate-900">{pc.policy.label}<span className="ml-2 text-sm font-normal text-slate-600">{typeLabel(pc.policy.insurance_type)} · {brokerLabel(pc.policy, brokerNames, t)}</span></span>
                    <span className="text-sm text-amber-900">{t(`earn.issue_${pc.issue}`)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* The three cards */}
      <section className="grid gap-4 md:grid-cols-3">
        <div className={card}>
          <div className={small}>{t("earn.c_earned")}</div>
          <div className="mt-2 text-3xl font-bold text-slate-900">{rupees(s.earned.total)}</div>
          <div className="mt-1 text-base text-slate-600">{t("earn.c_earned_sub", { n: s.earned.policies })}</div>
        </div>
        <div className={card}>
          <div className={small}>{t("earn.c_to_come")}</div>
          <div className="mt-2 text-3xl font-bold text-slate-900">{rupees(stillToCome(s))}</div>
          <div className={`mt-1 text-base ${s.toCome.late ? "font-semibold text-rose-700" : "text-slate-600"}`}>
            {s.toCome.late ? t("earn.c_to_come_late", { amt: rupees(s.toCome.late) }) : t("earn.c_none_late")}
          </div>
        </div>
        <div className={card}>
          <div className={small}>{t("earn.c_owe")}</div>
          <div className="mt-2 text-3xl font-bold text-slate-900">{rupees(s.toGive.owe)}</div>
          <div className="mt-1 text-base text-slate-600">{t("earn.c_owe_sub", { n: s.toGive.partners })}</div>
        </div>
        <p className="text-base text-slate-600 md:col-span-3">{t("earn.cards_note")}</p>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className={card}>
          <h2 className="text-lg font-bold text-slate-900">{t("earn.from_title")}</h2>
          <dl className="mt-3 space-y-2 text-base">
            {([["own", "earn.from_own"], ["posp", "earn.from_posp"], ["agent", "earn.from_agent"], ["both", "earn.from_both"]] as const)
              .filter(([k]) => k !== "both" || s.earned.both !== 0)
              .map(([k, label]) => (
                <div key={k} className="flex justify-between gap-3"><dt className="text-slate-700">{t(label)}</dt><dd className="font-semibold text-slate-900">{rupees(s.earned[k])}</dd></div>
              ))}
          </dl>
        </div>
        <div className={card}>
          <h2 className="text-lg font-bold text-slate-900">{t("earn.money_title", { amt: rupees(s.toCome.all) })}</h2>
          <dl className="mt-3 space-y-2 text-base">
            {([["received", "earn.m_received"], ["notDue", "earn.m_not_due"], ["part", "earn.m_part"], ["late", "earn.m_late"],
              ["writtenOff", "earn.m_written_off"], ["beforeTracking", "earn.m_before"]] as const)
              .filter(([k]) => k === "received" || k === "notDue" || k === "late" || s.toCome[k] !== 0)
              .map(([k, label]) => (
                <div key={k} className="flex justify-between gap-3"><dt className="text-slate-700">{t(label)}</dt>
                  <dd className={`font-semibold ${k === "late" && s.toCome.late ? "text-rose-700" : "text-slate-900"}`}>{rupees(s.toCome[k])}</dd></div>
              ))}
          </dl>
          {passOn > 0 && (
            <p className="mt-3 border-t border-slate-100 pt-3 text-base text-slate-700">
              {t("earn.pass_on", { all: rupees(passOn), paid: rupees(s.toGive.paid), owe: rupees(s.toGive.owe) })}
            </p>
          )}
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-3">
        <div className={`${card} lg:col-span-1`}>
          <h2 className="text-lg font-bold text-slate-900">{t("earn.by_month")}</h2>
          {s.byMonth.length === 0 ? <p className="mt-3 text-base text-slate-600">{t("earn.nothing_yet")}</p> : (
            <ul className="mt-3 space-y-2">
              {s.byMonth.map((m) => (
                <li key={m.month}>
                  <div className="flex justify-between text-sm text-slate-700">
                    <span>{new Date(`${m.month}-01T00:00:00`).toLocaleDateString(loc, { month: "short", year: "numeric" })}</span>
                    <span className="font-semibold text-slate-900">{rupees(m.amount)}</span>
                  </div>
                  <div className="mt-1 h-2.5 rounded bg-slate-100"><div className="h-2.5 rounded bg-[#0F766E]" style={{ width: `${Math.max(0, (m.amount / maxMonth) * 100)}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className={card}>
          <h2 className="text-lg font-bold text-slate-900">{t("earn.how_late", { amt: rupees(lateTotal) })}</h2>
          <dl className="mt-3 space-y-2 text-base">
            {([["d30", "earn.late_30"], ["d60", "earn.late_60"], ["d90", "earn.late_90"], ["over", "earn.late_over"]] as const).map(([k, label]) => (
              <div key={k} className="flex justify-between gap-3"><dt className="text-slate-700">{t(label)}</dt><dd className="font-semibold text-slate-900">{rupees(s.howLate[k])}</dd></div>
            ))}
          </dl>
        </div>
        <div className={card}>
          <h2 className="text-lg font-bold text-slate-900">{t("earn.by_broker")}</h2>
          {s.byBroker.length === 0 ? <p className="mt-3 text-base text-slate-600">{t("earn.nothing_yet")}</p> : (
            <ul className="mt-3 space-y-2">
              {s.byBroker.slice(0, 8).map((b) => (
                <li key={b.key}>
                  <div className="flex justify-between gap-3 text-sm text-slate-700"><span className="truncate">{brokerKeyName(b.key)}</span><span className="font-semibold text-slate-900">{rupees(b.amount)}</span></div>
                  <div className="mt-1 h-2.5 rounded bg-slate-100"><div className="h-2.5 rounded bg-[#14B8A6]" style={{ width: `${Math.max(0, (b.amount / maxBroker) * 100)}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* The money list */}
      <section className={`${card} p-0`}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 pt-4">
          <h2 className="text-lg font-bold text-slate-900">{t("earn.list_title")}</h2>
          <div role="tablist" className="flex flex-wrap gap-1" data-no-print>
            {([["in", "earn.list_in", counts.in], ["out", "earn.list_out", counts.out], ["late", "earn.list_late", counts.late]] as const).map(([k, label, n]) => (
              <button key={k} type="button" role="tab" aria-selected={listTab === k}
                className={`min-h-11 rounded-t-lg px-4 text-base font-semibold ${listTab === k ? "bg-[#F0FDFA] text-[#0F766E]" : "text-slate-600 hover:text-slate-900"}`}
                onClick={() => { setListTab(k); setShown(PAGE); setTicked(new Map()); }}>
                {t(label, { n })}
              </button>
            ))}
          </div>
        </div>

        {last && (
          <div role="status" className="mx-5 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#134E4A] px-4 py-3 text-white">
            <span className="text-base font-semibold">{t("earn.bulk_done", { n: last.n, amt: rupees(last.total) })}</span>
            <button type="button" className="min-h-11 rounded-lg border border-[#5EEAD4] px-5 text-base font-bold" disabled={undoing} onClick={() => void undo()}>
              {undoing && <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />}{t("broker.undo")}
            </button>
          </div>
        )}

        {ticked.size > 0 && (
          <div className="mx-5 mt-4 flex flex-wrap items-end gap-3 rounded-xl border border-[#99F6E4] bg-[#F0FDFA] p-3" data-no-print>
            <span className="min-h-11 py-2 text-base font-semibold text-slate-900">{t("earn.ticked", { n: ticked.size, amt: rupees(tickedTotal) })}</span>
            <label className="text-sm font-semibold text-slate-700">{t("earn.pay_date")}
              <input type="date" className="mt-1 block h-11 rounded-lg border border-slate-300 bg-white px-3 text-base" max={book.today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
            </label>
            <label className="text-sm font-semibold text-slate-700">{t("earn.pay_how")}
              <select className="mt-1 block h-11 rounded-lg border border-slate-300 bg-white px-3 text-base" value={mode} onChange={(e) => setMode(e.target.value as PayMode)}>
                {PAY_MODES.map((m) => <option key={m} value={m}>{t(`earn.mode_${m}`)}</option>)}
              </select>
            </label>
            <Button className="min-h-11 bg-[#0F766E] px-5 text-base hover:bg-[#115E59]" disabled={saving} onClick={() => void markReceived()}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("earn.mark_received")}
            </Button>
            <Button variant="outline" className="min-h-11 border-slate-300 bg-white text-base" onClick={() => setTicked(new Map())}>{t("earn.clear")}</Button>
          </div>
        )}

        {rows.length === 0 ? (
          <p className="px-5 py-6 text-base text-slate-600">{t(`earn.list_empty_${listTab}`)}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-base">
              <thead className="text-sm text-slate-500">
                <tr>
                  {listTab !== "out" && <th className="w-12 px-5 py-3 font-semibold" data-no-print><span className="sr-only">{t("earn.tick")}</span></th>}
                  <th className="px-3 py-3 font-semibold">{t("earn.th_policy")}</th>
                  <th className="px-3 py-3 font-semibold">{t("earn.th_broker")}</th>
                  <th className="px-3 py-3 font-semibold">{t(listTab === "out" ? "earn.th_to" : "earn.th_from")}</th>
                  <th className="px-3 py-3 text-right font-semibold">{t("earn.th_left")}</th>
                  <th className="px-3 py-3 font-semibold">{t("earn.th_expected")}</th>
                  <th className="px-5 py-3 font-semibold">{t("earn.th_status")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.slice(0, shown).map((r) => {
                  const p = r.pc.policy;
                  const canTick = r.l.direction === "in";
                  return (
                    <tr key={r.id} className="cursor-pointer hover:bg-slate-50" onClick={() => go(`/agent/policies/${p.id}`)}>
                      {listTab !== "out" && (
                        <td className="px-5 py-3" data-no-print onClick={(e) => e.stopPropagation()}>
                          {canTick && (
                            <input type="checkbox" className="h-5 w-5 accent-[#0F766E]" aria-label={t("earn.tick_one", { name: p.label })}
                              checked={ticked.has(r.id)} onChange={() => toggle(r)} />
                          )}
                        </td>
                      )}
                      <td className="px-3 py-3">
                        <Link href={`/agent/policies/${p.id}`} className="font-semibold text-slate-900 hover:underline" onClick={(e) => e.stopPropagation()}>{p.label}</Link>
                        <div className="text-sm text-slate-600">{typeLabel(p.insurance_type)}{p.premium_paise != null ? ` · ${t("earn.premium_of", { amt: rupees(p.premium_paise) })}` : ""}</div>
                      </td>
                      <td className="px-3 py-3 text-slate-700">{brokerLabel(p, brokerNames, t)}</td>
                      <td className="px-3 py-3 text-slate-700">{lineWho(r.l, p, partnerNames, brokerNames, t)}</td>
                      <td className="px-3 py-3 text-right">
                        <span className="font-semibold text-slate-900">{rupees(r.l.balance)}</span>
                        {r.l.paid > 0 && <div className="text-sm text-slate-600">{t(r.l.direction === "in" ? "earn.came_in" : "earn.paid_so_far", { amt: rupees(r.l.paid) })}</div>}
                      </td>
                      <td className="px-3 py-3 text-slate-700">{day(r.l.expected, loc) || t("earn.no_date")}</td>
                      <td className="px-5 py-3"><span className={`inline-block rounded-full border px-2.5 py-0.5 text-sm font-semibold ${STATUS_TONE[r.l.status]}`}>{statusText(r.l, t)}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-sm text-slate-600">
          <span>{t("earn.showing", { n: Math.min(shown, rows.length), of: rows.length })} {t("earn.lic_note")}</span>
          {shown < rows.length && (
            <Button variant="outline" className="min-h-11 border-slate-300 bg-white text-base" onClick={() => setShown((n) => n + PAGE)} data-no-print>
              {t("earn.show_more")}
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
