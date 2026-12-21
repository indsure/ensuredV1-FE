/**
 * Mark many received (/agent/earnings/received): one payment that covered many policies. Pick who
 * paid, tick, save once; each policy gets what was still open on it. Undo stays until the page is left.
 * Lists all years, so an old due is never missed. Nothing is ticked for the advisor.
 */
import { useMemo, useState } from "react";
import { Link } from "wouter";

import { BackLink } from "@/components/agent/BackLink";
import { box, btn, btnMain, Problem, field, h1, input, ModeSelect, Spin, sub } from "@/components/agent/earnings/bits";
import { toast } from "@/hooks/use-toast";
import { intlLocale } from "@/i18n";
import { useLanguage } from "@/i18n/LanguageContext";
import { problemText } from "@/lib/api";
import { day, newKey, nPolicies, receiveBulk, rupees, typeName, undoReceiveBulk, type EarnCtx, type PayMode } from "@/lib/earnings";
import { brokerKey, type Line, type PolicyCommission } from "@shared/commission";

type Due = { pc: PolicyCommission; line: Line };

export default function MarkMany({ ctx }: { ctx: EarnCtx }) {
  const { t, locale } = useLanguage();
  const loc = intlLocale(locale);
  const { all, book, brokerNames, partnerNames } = ctx;
  const [who, setWho] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [date, setDate] = useState(book.today);
  const [mode, setMode] = useState<PayMode>("bank");
  const [bulkId, setBulkId] = useState(newKey);
  const [saved, setSaved] = useState<{ id: string; n: number; total: number; skipped: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Money still to come, by who pays it: a broker, the insurer, or the partner who sold it. */
  const groups = useMemo(() => {
    const m = new Map<string, { key: string; name: string; rows: Due[] }>();
    for (const pc of all) {
      const line = pc.lines.find((l) => l.direction === "in" && l.left > 0);
      if (!line) continue;
      const k = brokerKey(pc.policy);
      const key = line.from.kind === "partner" ? `partner:${line.from.partner_id}` : k;
      const name = line.from.kind === "partner" ? t("earn.many_partner", { name: partnerNames.get(line.from.partner_id ?? "") ?? t("earn.a_partner") })
        : k === "direct" ? t("broker.direct") : k === "other" ? t("earn.br_typed") : k === "not_set" ? t("earn.no_broker") : brokerNames.get(k) ?? t("broker.a_broker");
      const g = m.get(key) ?? { key, name, rows: [] };
      g.rows.push({ pc, line });
      m.set(key, g);
    }
    for (const g of m.values()) g.rows.sort((a, b) => (a.pc.start ?? "").localeCompare(b.pc.start ?? "") || a.pc.policy.label.localeCompare(b.pc.policy.label));
    return [...m.values()].sort((a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name));
  }, [all, brokerNames, partnerNames, t]);

  const group = groups.find((g) => g.key === who) ?? (who === null ? groups[0] : undefined);
  const rows = group?.rows ?? [];
  const picked = rows.filter((r) => ticked.has(r.pc.policy.id));
  const total = picked.reduce((a, r) => a + r.line.left, 0);
  const allOn = rows.length > 0 && picked.length === rows.length;
  const many = nPolicies(picked.length, t);

  function flip(id: string) {
    setTicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
    setError(null);
  }
  async function save() {
    if (!picked.length) return;
    if (!date || date > book.today) { setError(t("earn.date_bad")); return; }
    setBusy(true);
    setError(null);
    try {
      const r = await receiveBulk({ items: picked.map((x) => ({ client_id: x.pc.policy.id, line: x.line.key })), paid_on: date, mode, bulk_id: bulkId });
      setSaved({ id: r.bulk_id, n: r.recorded, total: r.total_paise, skipped: r.skipped });
      setTicked(new Set());
      setBulkId(newKey());
      await ctx.reload();
      window.scrollTo(0, 0);
    } catch (e) {
      setError(problemText(e, t));
    } finally {
      setBusy(false);
    }
  }
  async function undo() {
    if (!saved) return;
    setBusy(true);
    setError(null);
    try {
      const r = await undoReceiveBulk(saved.id);
      toast({ variant: "success", title: t("earn.undone", { n: nPolicies(r.removed, t) }) });
      setSaved(null);
      await ctx.reload();
    } catch (e) {
      setError(problemText(e, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 pb-10">
      <div><BackLink to="/agent/earnings" label={t("earn.back")} /></div>
      <div>
        <h1 className={h1}>{t("earn.many_title")}</h1>
        <p className="mt-1.5 text-base text-slate-600">{t("earn.many_sub")}</p>
      </div>
      {saved ? (
        <div role="status" className="flex flex-col gap-3 rounded-2xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-4">
          <b className="text-lg text-[#065F46]">{t(saved.n === 1 ? "earn.many_done_1" : "earn.many_done", { n: saved.n, amt: rupees(saved.total) })}</b>
          {saved.skipped > 0 && <span className="text-base text-slate-800">{t("earn.many_skipped", { n: nPolicies(saved.skipped, t) })}</span>}
          <Problem text={error} />
          <div className="flex flex-wrap gap-2.5">
            <button type="button" className={btn} disabled={busy} onClick={() => void undo()}><Spin on={busy} />{t("earn.undo")}</button>
            <button type="button" className={btn} disabled={busy} onClick={() => { setSaved(null); setWho(null); setError(null); }}>{t("earn.many_again")}</button>
            <Link href="/agent/earnings" className={`${btnMain} grow`}>{t("earn.back")}</Link>
          </div>
        </div>
      ) : !group && who === null ? (
        <p className={`${box} p-4 text-base text-slate-800`}>{t("earn.many_none")}</p>
      ) : (
        <>
          <label className={field}>{t("earn.many_who")}
            <select className={input} value={group?.key ?? ""} onChange={(e) => { setWho(e.target.value); setTicked(new Set()); setError(null); }}>
              {!group && <option value="">{t("earn.many_pick")}</option>}
              {groups.map((g) => <option key={g.key} value={g.key}>{g.name}</option>)}
            </select>
          </label>
          {group && (
            <>
              <div className={`${box} overflow-hidden`}>
                {rows.length > 1 && (
                  <label className="flex min-h-12 cursor-pointer items-center gap-3.5 bg-[#F8FAFC] px-4 py-2.5 text-base font-semibold">
                    <input type="checkbox" className="h-6 w-6 shrink-0 accent-[#0F766E]" checked={allOn}
                      onChange={() => { setTicked(allOn ? new Set() : new Set(rows.map((r) => r.pc.policy.id))); setError(null); }} />
                    {t("earn.many_all", { n: rows.length })}
                  </label>
                )}
                {rows.map(({ pc, line }) => (
                  <label key={pc.policy.id} className="flex cursor-pointer items-center gap-3.5 border-t border-slate-200 px-4 py-3.5 first:border-t-0 hover:bg-slate-50">
                    <input type="checkbox" className="h-6 w-6 shrink-0 accent-[#0F766E]" checked={ticked.has(pc.policy.id)} onChange={() => flip(pc.policy.id)} />
                    <span className="flex min-w-0 grow flex-col">
                      <b className="break-words text-[17px]">{pc.policy.label}</b>
                      <span className={sub}>
                        {[typeName(pc.policy.insurance_type, t),
                          line.status === "late" ? t(line.daysLate === 1 ? "earn.day_late" : "earn.days_late", { n: line.daysLate })
                            : pc.start ? t("earn.started", { day: day(pc.start, loc) }) : t("earn.no_start"),
                          line.paid > 0 ? t("earn.already_in", { amt: rupees(line.paid) }) : null].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <b className="shrink-0 text-[17px]">{rupees(line.left)}</b>
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className={field}>{t("earn.pay_date")}<input type="date" className={input} max={book.today} value={date} onChange={(e) => { setDate(e.target.value); setError(null); }} /></label>
                <label className={field}>{t("earn.many_how")}<ModeSelect value={mode} onChange={setMode} /></label>
              </div>
              <Problem text={error} />
              <button type="button" className={btnMain} disabled={busy || !picked.length} onClick={() => void save()}>
                <Spin on={busy} />{picked.length ? t("earn.many_save", { n: many, amt: rupees(total) }) : t("earn.many_tick")}
              </button>
              <p className={sub}>{t("earn.many_hint")}</p>
            </>
          )}
        </>
      )}
    </div>
  );
}
