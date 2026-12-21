/**
 * "Sold through" on the policy page (migration 050). Shows the broker and the broker's own
 * reference, lets the advisor change it, and lists every change. On a renewal that has no broker
 * yet it offers last year's broker as a one-tap Yes; nothing is copied without that tap.
 * Hidden entirely unless the server says the feature is on for this advisor.
 */
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

import BrokerPicker, { checkPicked, type PickerValue } from "@/components/agent/BrokerPicker";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/use-toast";
import { intlLocale } from "@/i18n";
import { useLanguage } from "@/i18n/LanguageContext";
import { problemText } from "@/lib/api";
import {
  brokerName, fetchPolicyBroker, fetchPolicyHistory, savePolicyBroker, useBrokerFeature, useBrokerList,
  type BrokerTag, type HistoryRow,
} from "@/lib/brokers";

export default function SoldThroughCard({ clientId }: { clientId: string }) {
  const { t, locale } = useLanguage();
  const on = useBrokerFeature();
  const { list, reload } = useBrokerList(on);
  const [tag, setTag] = useState<BrokerTag | null>(null);
  const [lastYear, setLastYear] = useState<BrokerTag | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<PickerValue>(null);
  const [draftRef, setDraftRef] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  async function load() {
    const r = await fetchPolicyBroker(clientId);
    if (!r) { setLoadFailed(true); return; }
    setLoadFailed(false);
    setTag(r.tag);
    setLastYear(r.renewedFrom);
    fetchPolicyHistory(clientId).then(setHistory).catch(() => setHistory(null));
  }

  useEffect(() => {
    if (on) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, clientId]);

  if (!on || loadFailed || !tag) return null;

  function startEdit() {
    setDraft(tag?.sold_via ? tag : null);
    setDraftRef(tag?.broker_ref ?? "");
    setError(null);
    setEditing(true);
  }

  async function save(next: BrokerTag) {
    setSaving(true);
    try {
      const saved = await savePolicyBroker(clientId, next);
      setTag({ sold_via: saved.sold_via, broker_id: saved.broker_id, broker_other_name: saved.broker_other_name, broker_ref: saved.broker_ref });
      setEditing(false);
      if (saved.changed) toast({ variant: "success", title: t("broker.saved") });
      reload();
      fetchPolicyHistory(clientId).then(setHistory).catch(() => {});
    } catch (e) {
      setError(problemText(e, t));
    } finally {
      setSaving(false);
    }
  }

  function saveDraft() {
    const picked = checkPicked(draft, t);
    if (!picked.ok) { setError(picked.message); return; }
    if (picked.tag === "later") return;
    void save({ ...picked.tag, broker_ref: draftRef.trim() || null });
  }

  const name = brokerName(tag, list, t);
  const label = "text-xs font-black uppercase tracking-[0.2em] text-slate-500";
  const when = (iso: string) => new Date(iso).toLocaleDateString(intlLocale(locale), { day: "numeric", month: "short", year: "numeric" });
  const describe = (v: BrokerTag | null) => brokerName(v, list, t) ?? t("broker.not_set");

  return (
    <Card className="border-slate-100 shadow-sm">
      <CardHeader><CardTitle>{t("broker.sold_through")}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {!editing && !tag.sold_via && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-base text-amber-900">
            {lastYear ? (
              <>
                <p>{t("broker.same_as_last_year")} <b>{describe(lastYear)}</b></p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button className="min-h-11 bg-[#0F766E] hover:bg-[#115E59]" disabled={saving}
                    onClick={() => void save({ ...lastYear, broker_ref: null })}>
                    {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("broker.yes_same")}
                  </Button>
                  <Button variant="outline" className="min-h-11 border-slate-300 bg-white" onClick={startEdit}>{t("broker.pick_another")}</Button>
                </div>
              </>
            ) : (
              <>
                <p>{t("broker.add_hint")}</p>
                <Button className="mt-3 min-h-11 bg-[#0F766E] hover:bg-[#115E59]" onClick={startEdit}>{t("broker.add")}</Button>
              </>
            )}
          </div>
        )}

        {!editing && tag.sold_via && (
          <>
            <div className="text-base font-semibold text-slate-900">{name}</div>
            {tag.broker_ref && (
              <div>
                <div className={label}>{t("broker.ref")}</div>
                <div className="mt-1 text-base font-semibold text-slate-900">{tag.broker_ref}</div>
              </div>
            )}
            <Button variant="outline" className="min-h-11 border-slate-300 bg-white" onClick={startEdit}>{t("broker.change")}</Button>
          </>
        )}

        {editing && (
          <div className="space-y-3">
            <BrokerPicker startOpen value={draft} onChange={(v) => { setDraft(v); setError(null); }} list={list} onListChanged={reload} error={error} />
            <label className="block text-sm font-semibold text-slate-700">
              {t("broker.ref")} <span className="font-normal text-slate-600">{t("broker.optional")}</span>
              <Input className="mt-1.5 h-11" maxLength={60} value={draftRef} onChange={(e) => setDraftRef(e.target.value)} />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button className="min-h-11 bg-[#0F766E] hover:bg-[#115E59]" onClick={saveDraft} disabled={saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("broker.save")}
              </Button>
              <Button variant="outline" className="min-h-11 border-slate-300 bg-white" onClick={() => setEditing(false)}>{t("common.cancel")}</Button>
            </div>
          </div>
        )}

        {history && history.length > 0 && (
          <div className="border-t border-slate-100 pt-3">
            <button type="button" className="min-h-11 text-base font-semibold text-[#0F766E] underline-offset-2 hover:underline"
              aria-expanded={historyOpen} onClick={() => setHistoryOpen((o) => !o)}>
              {t("broker.history", { n: history.length })}
            </button>
            {historyOpen && (
              <ul className="mt-2 space-y-2">
                {history.map((h) => (
                  <li key={h.id} className="text-sm text-slate-700">
                    <span className="font-semibold text-slate-900">{when(h.at)}</span>{" "}
                    {t(h.by === "you" ? "broker.by_you" : "broker.by_team")}:{" "}
                    {t("broker.from_to", { from: describe(h.old), to: describe(h.new) })}
                    {h.new?.broker_ref && h.new.broker_ref !== h.old?.broker_ref ? ` (${t("broker.ref")} ${h.new.broker_ref})` : ""}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
