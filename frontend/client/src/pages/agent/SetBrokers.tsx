/**
 * "Set the broker on old policies" (/agent/policies/brokers, migration 050). Lists only policies
 * with no broker yet, grouped by insurer. The advisor ticks the ones sold through the same broker,
 * picks it once, and saves. Nothing is ticked or picked for them. After a save, Undo puts every
 * policy back that has not been changed since.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { Loader2 } from "lucide-react";

import { BackLink } from "@/components/agent/BackLink";
import BrokerPicker, { checkPicked, type PickerValue } from "@/components/agent/BrokerPicker";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { intlLocale, tOr } from "@/i18n";
import { useLanguage } from "@/i18n/LanguageContext";
import { typeLabel } from "@/lib/insuranceTypes";
import {
  brokerName, bulkSetBroker, fetchNotSet, undoBulkBroker, useBrokerFeature, useBrokerList, type NotSetPolicy,
} from "@/lib/brokers";

const FIRST = 10;

export default function SetBrokers() {
  const { t, locale } = useLanguage();
  const on = useBrokerFeature();
  const { list, reload } = useBrokerList(on);
  const [rows, setRows] = useState<NotSetPolicy[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [sold, setSold] = useState<PickerValue>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [last, setLast] = useState<{ bulkId: string; n: number; name: string; skipped: number } | null>(null);
  const [undoing, setUndoing] = useState(false);

  async function load() {
    try {
      setRows(await fetchNotSet());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  useEffect(() => { if (on) void load(); }, [on]);

  const groups = useMemo(() => {
    const m = new Map<string, NotSetPolicy[]>();
    for (const r of rows ?? []) {
      const k = r.insurer?.trim() || "";
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  }, [rows]);

  const when = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString(intlLocale(locale), { day: "numeric", month: "short", year: "numeric" }) : "");

  function toggle(id: string) {
    setTicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    setError(null);
  }
  function toggleGroup(items: NotSetPolicy[], all: boolean) {
    setTicked((s) => { const n = new Set(s); for (const r of items) { if (all) n.add(r.id); else n.delete(r.id); } return n; });
    setError(null);
  }

  async function save() {
    const picked = checkPicked(sold, t);
    if (!picked.ok || picked.tag === "later") { setError(picked.ok ? t("broker.pick_first") : picked.message); return; }
    if (!ticked.size) { setError(t("broker.tick_first")); return; }
    setSaving(true);
    try {
      const r = await bulkSetBroker([...ticked], picked.tag);
      setLast({ bulkId: r.bulk_id, n: r.updated, name: brokerName(picked.tag, list, t) ?? "", skipped: r.skipped });
      setTicked(new Set());
      reload();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("broker.save_failed"));
    } finally {
      setSaving(false);
    }
  }

  async function undo() {
    if (!last) return;
    setUndoing(true);
    try {
      const r = await undoBulkBroker(last.bulkId);
      toast({ variant: "success", title: t("broker.undone", { n: r.undone }), description: r.kept ? t("broker.undo_kept", { n: r.kept }) : undefined });
      setLast(null);
      reload();
      await load();
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : t("broker.save_failed") });
    } finally {
      setUndoing(false);
    }
  }

  const back = <BackLink to="/agent/policies" label={t("broker.back")} />;
  if (!on) {
    return <div className="space-y-6 pb-8">{back}<p className="text-base text-slate-700">{t("broker.off")}</p></div>;
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-8">
      {back}
      <div>
        <h1 className="font-['Playfair_Display'] text-3xl font-bold text-slate-900">{t("broker.set_title")}</h1>
        {rows && rows.length > 0 && <p className="mt-1 text-base text-slate-600">{t("broker.set_desc", { n: rows.length })}</p>}
      </div>

      {last && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#134E4A] px-4 py-3 text-white">
          <span className="text-base font-semibold">
            {t("broker.set_done", { n: last.n, name: last.name })}
            {last.skipped > 0 && <span className="block text-sm font-normal">{t("broker.set_skipped", { n: last.skipped })}</span>}
          </span>
          <button type="button" className="min-h-11 rounded-lg border border-[#5EEAD4] px-5 text-base font-bold" disabled={undoing} onClick={() => void undo()}>
            {undoing && <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />}{t("broker.undo")}
          </button>
        </div>
      )}

      {failed && <p role="alert" className="text-base text-rose-700">{t("broker.list_failed")} <button type="button" className="font-semibold underline" onClick={() => void load()}>{t("broker.retry")}</button></p>}
      {!rows && !failed && <p className="text-base text-slate-600"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />{t("broker.loading")}</p>}
      {rows && rows.length === 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-base text-slate-700">
          {t("broker.set_none")} <Link href="/agent/policies" className="font-semibold text-[#0F766E] underline">{t("broker.back")}</Link>
        </div>
      )}

      {rows && rows.length > 0 && (
        <>
          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <span id="set-sold-label" className="block text-base font-semibold text-slate-800">{t("broker.sold_through")}</span>
            <BrokerPicker labelId="set-sold-label" value={sold} list={list} onPinsChanged={reload} onChange={(v) => { setSold(v); setError(null); }} />
            <div className="flex flex-wrap items-center gap-3">
              <Button className="min-h-12 bg-[#0F766E] px-6 text-base hover:bg-[#115E59]" disabled={saving} onClick={() => void save()}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("broker.set_save", { n: ticked.size })}
              </Button>
              <span className="text-base font-semibold text-slate-700">{t("broker.set_ticked", { n: ticked.size })}</span>
            </div>
            {error && <p role="alert" className="text-base font-semibold text-rose-700">{error}</p>}
          </section>

          {groups.map(([insurer, items]) => {
            const allOn = items.every((r) => ticked.has(r.id));
            const shown = open.has(insurer) ? items : items.slice(0, FIRST);
            return (
              <section key={insurer || "_none"} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xl font-bold text-slate-900">
                    {insurer || t("broker.set_no_insurer")} <span className="text-base font-normal text-slate-600">{t("broker.set_count", { n: items.length })}</span>
                  </h2>
                  <label className="flex min-h-11 cursor-pointer items-center gap-2 text-base font-semibold text-slate-800">
                    <input type="checkbox" className="h-5 w-5 accent-[#0F766E]" checked={allOn} onChange={() => toggleGroup(items, !allOn)} />
                    {allOn ? t("broker.set_untick_all") : t("broker.set_tick_all", { n: items.length })}
                  </label>
                </div>
                <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
                  {shown.map((r) => (
                    <li key={r.id}>
                      <label className="flex min-h-14 cursor-pointer items-start gap-3 px-4 py-3 hover:bg-slate-50">
                        <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-[#0F766E]" checked={ticked.has(r.id)} onChange={() => toggle(r.id)}
                          aria-label={t("broker.tick_one", { name: r.policyholder_name || r.policy_number || "" })} />
                        <span className="min-w-0">
                          <span className="block text-base font-semibold text-slate-900">{r.policyholder_name || "-"}</span>
                          <span className="block text-sm text-slate-600">
                            {[tOr(t, `common.type_${r.insurance_type}`, typeLabel(r.insurance_type)), r.policy_number, r.expiry_date ? `${t("broker.col_renews")} ${when(r.expiry_date)}` : null]
                              .filter(Boolean).join(" · ")}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                {items.length > FIRST && !open.has(insurer) && (
                  <button type="button" className="min-h-11 text-base font-semibold text-[#0F766E] underline-offset-2 hover:underline"
                    onClick={() => setOpen((s) => new Set(s).add(insurer))}>
                    {t("broker.show_more", { n: items.length - FIRST })}
                  </button>
                )}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
