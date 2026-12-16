/**
 * Earnings > My rates: the % of premium the advisor gets from each broker (and Direct, and "Any
 * other broker"), per type of insurance, plus the sharing defaults and when money is expected.
 * Rows: brokers with a rate, brokers on the advisor's policies, starred brokers, and any added here.
 * Before saving it says what will happen (shared/commission.ts previewRates); policies typed by hand
 * or with money recorded keep their amounts.
 */
import { useMemo, useState } from "react";
import { Loader2, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/use-toast";
import { intlLocale } from "@/i18n";
import { useLanguage } from "@/i18n/LanguageContext";
import { searchBrokers } from "@/lib/brokers";
import { day, pctInput, saveRates, type EarnCtx, type RatesBody } from "@/lib/earnings";
import { findRate, previewRates, TYPE_GROUPS, typeGroup, type RateRow, type RowKind, type TypeGroup } from "@shared/commission";

const PCT = /^\d{1,3}(\.\d{1,2})?$/;
const okPct = (v: string, min = 0) => !v.trim() || (PCT.test(v.trim()) && Number(v) >= min && Number(v) <= 100);
const key = (kind: RowKind, broker: string | null, g: TypeGroup) => `${kind}|${broker ?? ""}|${g}`;

export default function EarningsRates({ ctx }: { ctx: EarnCtx }) {
  const { t, locale } = useLanguage();
  const { book } = ctx;
  const start = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of book.rates) m.set(key(r.row_kind, r.broker_id, r.type_group), pctInput(r.bp));
    return m;
  }, [book.rates]);
  const [draft, setDraft] = useState<Map<string, string>>(start);
  const [added, setAdded] = useState<string[]>([]);
  const [posp, setPosp] = useState(pctInput(book.settings.posp_bp));
  const [partner, setPartner] = useState(pctInput(book.settings.partner_bp));
  const [payer, setPayer] = useState(book.settings.default_payer);
  const [days, setDays] = useState(String(book.settings.expected_days));
  const [trackFrom, setTrackFrom] = useState(book.settings.track_from ?? "");
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Policies per row, and the broker rows to show.
  const perBroker = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of book.policies) if (p.sold_via === "broker" && p.broker_id) m.set(p.broker_id, (m.get(p.broker_id) ?? 0) + 1);
    return m;
  }, [book.policies]);
  const directCount = book.policies.filter((p) => p.sold_via === "direct").length;
  const otherCount = book.policies.filter((p) => p.sold_via === "other").length;
  const brokerRows = useMemo(() => {
    const ids = new Set<string>([
      ...book.rates.filter((r) => r.row_kind === "broker" && r.broker_id).map((r) => r.broker_id as string),
      ...perBroker.keys(), ...(ctx.brokerList?.pins ?? []), ...added,
    ]);
    return [...ids].sort((a, b) => (perBroker.get(b) ?? 0) - (perBroker.get(a) ?? 0)
      || (ctx.brokerNames.get(a) ?? "").localeCompare(ctx.brokerNames.get(b) ?? ""));
  }, [book.rates, perBroker, ctx.brokerList, ctx.brokerNames, added]);

  const next: RateRow[] = useMemo(() => {
    const out: RateRow[] = [];
    for (const [k, v] of draft) {
      if (!v.trim() || !okPct(v)) continue;
      const [kind, broker, g] = k.split("|") as [RowKind, string, TypeGroup];
      out.push({ row_kind: kind, broker_id: broker || null, type_group: g, bp: Math.round(Number(v) * 100) });
    }
    return out;
  }, [draft]);
  const preview = useMemo(() => previewRates(book, next), [book, next]);

  // Which empty box each policy with no rate is waiting on.
  const needed = useMemo(() => {
    const m = new Map<string, number>();
    const recs = new Map(book.records.map((r) => [r.client_id, r]));
    const shown = new Set(brokerRows);
    for (const p of book.policies) {
      const rec = recs.get(p.id);
      if (!p.sold_via || rec?.frozen_total_paise != null || (rec && rec.basis !== "rate")) continue;
      if (findRate(p, next)) continue;
      const g = typeGroup(p.insurance_type);
      const k = p.sold_via === "direct" ? key("direct", null, g)
        : p.sold_via === "broker" && p.broker_id && shown.has(p.broker_id) ? key("broker", p.broker_id, g)
        : key("any_other", null, g);
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [book.policies, book.records, next, brokerRows]);

  const changed = (() => {
    if (draft.size !== start.size) return true;
    for (const [k, v] of draft) if ((start.get(k) ?? "") !== v) return true;
    return posp !== pctInput(book.settings.posp_bp) || partner !== pctInput(book.settings.partner_bp) || payer !== book.settings.default_payer
      || days !== String(book.settings.expected_days) || (trackFrom || "") !== (book.settings.track_from ?? "");
  })();

  const setCell = (k: string, v: string) => {
    setDraft((d) => { const n = new Map(d); if (v === "") n.delete(k); else n.set(k, v); return n; });
    setError(null);
  };

  function reset() {
    setDraft(start); setAdded([]); setPosp(pctInput(book.settings.posp_bp)); setPartner(pctInput(book.settings.partner_bp));
    setPayer(book.settings.default_payer); setDays(String(book.settings.expected_days)); setTrackFrom(book.settings.track_from ?? ""); setError(null);
  }

  async function save() {
    for (const v of draft.values()) if (!okPct(v)) { setError(t("earn.r_bad_pct")); return; }
    if (!okPct(posp, 0.01) || !okPct(partner, 0.01)) { setError(t("earn.r_bad_share")); return; }
    const d = Number(days);
    if (!/^\d{1,3}$/.test(days.trim()) || d > 365) { setError(t("earn.r_bad_days")); return; }
    const body: RatesBody = {
      rates: [...draft.entries()].filter(([, v]) => v.trim()).map(([k, v]) => {
        const [kind, broker, g] = k.split("|") as [RowKind, string, TypeGroup];
        return { row_kind: kind, broker_id: broker || null, type_group: g, pct: v.trim() };
      }),
      settings: { posp_pct: posp.trim() || null, partner_pct: partner.trim() || null, default_payer: payer, expected_days: d, track_from: trackFrom || null },
    };
    setSaving(true);
    try {
      const r = await saveRates(body);
      if (!trackFrom && r.track_from) setTrackFrom(r.track_from);
      toast({ variant: "success", title: t("earn.r_saved") });
      await ctx.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("earn.save_failed"));
    } finally {
      setSaving(false);
    }
  }

  const results = q.trim().length >= 2 ? searchBrokers(ctx.brokerList?.brokers ?? [], q, 8).filter((b) => !brokerRows.includes(b.id)) : [];

  const row = (kind: RowKind, broker: string | null, name: string, count: number) => (
    <tr key={`${kind}|${broker ?? ""}`} className="align-top">
      <th scope="row" className="px-4 py-3 text-left font-semibold text-slate-900">
        {name}
        <div className="text-sm font-normal text-slate-600">{t("earn.r_policies", { n: count })}</div>
      </th>
      {TYPE_GROUPS.map((g) => {
        const k = key(kind, broker, g);
        const v = draft.get(k) ?? "";
        const bad = !okPct(v);
        const need = needed.get(k) ?? 0;
        return (
          <td key={g} className="px-2 py-3">
            <div className="flex items-center gap-1">
              <Input inputMode="decimal" className={`h-11 w-20 text-right text-base ${bad ? "border-rose-500" : ""}`} value={v}
                aria-label={t("earn.r_cell", { who: name, type: t(`earn.g_${g}`) })} aria-invalid={bad}
                onChange={(e) => setCell(k, e.target.value)} />
              <span className="text-base text-slate-600">%</span>
            </div>
            {!v && need > 0 && <div className="mt-1 text-sm font-semibold text-amber-800">{t("earn.r_needed", { n: need })}</div>}
          </td>
        );
      })}
    </tr>
  );

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="px-5 pt-5">
          <h2 className="text-xl font-bold text-slate-900">{t("earn.r_title")}</h2>
          <p className="mt-1 max-w-3xl text-base text-slate-600">{t("earn.r_desc")}</p>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[860px] text-base">
            <thead className="text-sm text-slate-500">
              <tr>
                <th className="px-4 py-2 text-left font-semibold">{t("broker.sold_through")}</th>
                {TYPE_GROUPS.map((g) => <th key={g} className="px-2 py-2 text-left font-semibold">{t(`earn.g_${g}`)}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {brokerRows.map((id) => row("broker", id, ctx.brokerNames.get(id) ?? t("broker.a_broker"), perBroker.get(id) ?? 0))}
              {row("direct", null, t("broker.direct"), directCount)}
              {row("any_other", null, t("earn.r_any_other"), otherCount)}
            </tbody>
          </table>
        </div>
        <div className="space-y-2 px-5 py-4" data-no-print>
          <label className="block max-w-md text-sm font-semibold text-slate-700">{t("earn.r_add_row")}
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
              <Input className="h-11 pl-9 text-base" value={q} placeholder={t("broker.search_ph")} onChange={(e) => setQ(e.target.value)} />
            </div>
          </label>
          {results.length > 0 && (
            <ul className="max-w-md divide-y divide-slate-100 rounded-lg border border-slate-200">
              {results.map((b) => (
                <li key={b.id}>
                  <button type="button" className="min-h-11 w-full px-3 py-2 text-left text-base hover:bg-slate-50"
                    onClick={() => { setAdded((a) => [...a, b.id]); setQ(""); }}>
                    {b.name}{b.reg && <span className="ml-2 text-sm text-slate-500">{t("broker.irdai_no", { n: b.reg })}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-xl font-bold text-slate-900">{t("earn.r_share_title")}</h2>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <label className="text-base text-slate-800">{t("earn.r_posp_gets")}
            <span className="mt-1 flex items-center gap-2">
              <Input inputMode="decimal" className={`h-11 w-24 text-right text-base ${okPct(posp, 0.01) ? "" : "border-rose-500"}`} value={posp} onChange={(e) => { setPosp(e.target.value); setError(null); }} />
              <span>{t("earn.r_of_it")}</span>
            </span>
          </label>
          <label className="text-base text-slate-800">{t("earn.r_agent_gets")}
            <span className="mt-1 flex items-center gap-2">
              <Input inputMode="decimal" className={`h-11 w-24 text-right text-base ${okPct(partner, 0.01) ? "" : "border-rose-500"}`} value={partner} onChange={(e) => { setPartner(e.target.value); setError(null); }} />
              <span>{t("earn.r_of_it")}</span>
            </span>
          </label>
          <fieldset className="text-base text-slate-800">
            <legend>{t("earn.r_payer")}</legend>
            <div className="mt-1 flex flex-wrap gap-2">
              {(["me", "partner"] as const).map((k) => (
                <label key={k} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 ${payer === k ? "border-[#0F766E] bg-[#F0FDFA] font-semibold" : "border-slate-300 bg-white"}`}>
                  <input type="radio" name="default-payer" className="accent-[#0F766E]" checked={payer === k} onChange={() => setPayer(k)} />
                  {t(k === "me" ? "earn.r_payer_me" : "earn.r_payer_partner")}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="text-base text-slate-800">{t("earn.r_expected")}
            <span className="mt-1 flex items-center gap-2">
              <Input inputMode="numeric" className="h-11 w-24 text-right text-base" value={days} onChange={(e) => { setDays(e.target.value); setError(null); }} />
              <span>{t("earn.r_days_after")}</span>
            </span>
          </label>
          <label className="text-base text-slate-800 md:col-span-2">{t("earn.r_track_from")}
            <span className="mt-1 flex flex-wrap items-center gap-3">
              <input type="date" className="h-11 rounded-lg border border-slate-300 bg-white px-3 text-base" value={trackFrom} onChange={(e) => setTrackFrom(e.target.value)} />
              <span className="text-sm text-slate-600">{trackFrom ? t("earn.r_track_hint", { date: day(trackFrom, intlLocale(locale)) }) : t("earn.r_track_default")}</span>
            </span>
          </label>
        </div>
        <p className="mt-3 text-sm text-slate-600">{t("earn.r_defaults_note")}</p>
      </section>

      <section className="rounded-xl border border-[#99F6E4] bg-[#F0FDFA] p-5 text-base text-slate-800">
        <h2 className="text-lg font-bold text-slate-900">{t("earn.r_preview")}</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>{t("earn.r_pv_follow", { n: preview.followRate, all: preview.total })}</li>
          {preview.byHand > 0 && <li>{t("earn.r_pv_hand", { n: preview.byHand })}</li>}
          {preview.moneyRecorded > 0 && <li>{t("earn.r_pv_money", { n: preview.moneyRecorded })}</li>}
          {preview.noRate > 0 && <li className="font-semibold text-amber-900">{t("earn.r_pv_no_rate", { n: preview.noRate })}</li>}
          {preview.noBroker > 0 && <li>{t("earn.r_pv_no_broker", { n: preview.noBroker })}</li>}
        </ul>
        <p className="mt-2 text-sm text-slate-600">{t("earn.r_pv_restate")}</p>
      </section>

      {error && <p role="alert" className="text-base font-semibold text-rose-700">{error}</p>}
      <div className="flex flex-wrap gap-2" data-no-print>
        <Button className="min-h-12 bg-[#0F766E] px-6 text-base hover:bg-[#115E59]" disabled={saving || !changed} onClick={() => void save()}>
          {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("earn.r_save")}
        </Button>
        <Button variant="outline" className="min-h-12 border-slate-300 bg-white text-base" disabled={!changed} onClick={reset}>{t("common.cancel")}</Button>
      </div>
    </div>
  );
}
