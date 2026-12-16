/**
 * "Commission" on the policy page (migration 051): how much this policy pays, how it was worked
 * out, who it is shared with, and the money in and out, each with its payments. The advisor can
 * change any of it for this one policy, record a payment, write off what will not come, and see
 * every change. Entirely manual. Hidden unless the server says Earnings is on for this advisor.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { Loader2, Plus, Trash2 } from "lucide-react";

import { Contact, PartnerForm } from "@/components/agent/earnings/Partners";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/use-toast";
import { intlLocale } from "@/i18n";
import { useLanguage } from "@/i18n/LanguageContext";
import { useBrokerList } from "@/lib/brokers";
import {
  addPayment, brokerLabel, day, fetchPolicyCommission, inputFromPaise, lineWho, newKey, paiseFromInput, PAY_MODES,
  pctInput, pctText, removeCommission, removePayment, rupees, saveCommission, statusText, STATUS_TONE, useEarningsFeature, writeOff,
  type CommissionHistoryRow, type PayMode, type PolicyCommissionData,
} from "@/lib/earnings";
import { typeLabel } from "@/lib/insuranceTypes";
import { policyCommission, typeGroup, type CommissionRecord, type Line, type Share } from "@shared/commission";

type DraftShare = { partner_id: string; kind: "percent" | "amount"; value: string };
interface Draft {
  basis: "rate" | "percent" | "amount";
  pct: string;
  amount: string;
  shares: DraftShare[];
  holder: string | null;
  expected: string;
  earned: string;
  note: string;
}

const label = "block text-sm font-semibold text-slate-700";
const PCT = /^\d{1,3}(\.\d{1,2})?$/;

export default function CommissionCard({ clientId }: { clientId: string }) {
  const { t, locale } = useLanguage();
  const loc = intlLocale(locale);
  const on = useEarningsFeature();
  const { list } = useBrokerList(on === true);
  const [data, setData] = useState<PolicyCommissionData | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [paying, setPaying] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  /** A write-off or a payment removal waiting for the advisor to say yes. */
  const [ask, setAsk] = useState<{ title: string; text: string; yes: string; run: () => void } | null>(null);

  async function load() {
    try {
      setData(await fetchPolicyCommission(clientId));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  useEffect(() => { if (on) void load(); }, [on, clientId]); // eslint-disable-line react-hooks/exhaustive-deps

  const brokerNames = useMemo(() => new Map((list?.brokers ?? []).map((b) => [b.id, b.name])), [list]);
  const partners = useMemo(() => new Map((data?.partners ?? []).map((p) => [p.id, p])), [data]);
  const partnerNames = useMemo(() => new Map((data?.partners ?? []).map((p) => [p.id, p.name])), [data]);
  const policy = data?.policies[0];
  const pc = useMemo(() => (data && policy ? policyCommission(policy, data, data.records[0], data.shares, data.payments, partners) : null),
    [data, policy, partners]);

  if (!on || failed || !data || !policy || !pc) return null;

  const record = data.records[0];
  const details = new Map(data.partnerDetails.map((p) => [p.id, p]));
  const holder = record?.holder_partner_id ? partners.get(record.holder_partner_id) : null;

  async function act(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    try {
      await fn();
      if (done) toast({ variant: "success", title: done });
      await load();
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : t("earn.save_failed") });
      await load();
    } finally {
      setBusy(false);
    }
  }

  const how = (() => {
    const s = pc.source;
    if (!s) return "";
    const prem = policy.premium_paise != null ? rupees(policy.premium_paise) : "";
    if (s.kind === "rate") {
      const who = s.row === "direct" ? t("broker.direct") : s.row === "any_other" ? t("earn.r_any_other") : brokerNames.get(s.broker_id ?? "") ?? t("broker.a_broker");
      return t("earn.how_rate", { pct: pctText(s.bp), premium: prem, who, type: t(`earn.g_${s.group}`) });
    }
    if (s.kind === "hand_percent") return t("earn.how_hand_pct", { pct: pctText(s.bp), premium: prem });
    if (s.kind === "hand_amount") return t("earn.how_hand_amt");
    return t("earn.how_frozen");
  })();

  const chips = pc.parts.length === 0 ? t("earn.chip_alone")
    : pc.via === "posp" ? t("earn.chip_posp") : pc.via === "agent" ? t("earn.chip_agent") : t("earn.chip_both");

  return (
    <Card className="border-slate-100 shadow-sm">
      <CardHeader>
        <CardTitle>{t("earn.card_title")}</CardTitle>
        {!pc.issue && <p className="text-sm font-semibold text-slate-600">{chips}</p>}
      </CardHeader>
      <CardContent className="space-y-4">
        {pc.issue && !editing && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-base text-amber-950">
            <p>{t(`earn.card_issue_${pc.issue}`, {
              broker: brokerLabel(policy, brokerNames, t), type: t(`earn.g_${typeGroup(policy.insurance_type)}`),
            })}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {pc.issue === "needs_rate" && (
                <Button asChild variant="outline" className="min-h-11 border-slate-300 bg-white text-base">
                  <Link href="/agent/earnings/rates">{t("earn.card_go_rates")}</Link>
                </Button>
              )}
              <Button className="min-h-11 bg-[#0F766E] text-base hover:bg-[#115E59]" onClick={() => setEditing(true)}>{t("earn.card_type_it")}</Button>
            </div>
          </div>
        )}

        {!pc.issue && !editing && (
          <>
            <div>
              <div className="text-sm font-semibold uppercase tracking-wide text-slate-500">{t("earn.card_total")}</div>
              <div className="mt-1 text-2xl font-bold text-slate-900">{rupees(pc.total)}</div>
              <div className="text-base text-slate-600">{how}</div>
            </div>
            {pc.parts.map((x) => (
              <div key={x.share.id}>
                <div className="text-base text-slate-800"><b>{x.partner?.name ?? t("earn.a_partner")}</b> {t("earn.card_gets")} <b>{rupees(x.amount)}</b></div>
                <div className="text-sm text-slate-600">{x.share.part_kind === "percent" ? t("earn.card_part_pct", { pct: pctText(x.share.bp ?? 0) }) : t("earn.card_part_amt")}</div>
              </div>
            ))}
            {pc.parts.length > 0 && (
              <div>
                <div className="text-base text-slate-800">{t("earn.card_my_share")} <b>{rupees(pc.myShare)}</b></div>
                <div className="text-sm text-slate-600">{t("earn.card_payer")} {holder ? holder.name : t("earn.card_payer_me")}</div>
              </div>
            )}
            {(record?.earned_on || record?.note) && (
              <div className="text-sm text-slate-600">
                {record.earned_on && <div>{t("earn.card_earned_on", { date: day(record.earned_on, loc) })}</div>}
                {record.note && <div>{record.note}</div>}
              </div>
            )}
            <Button variant="outline" className="min-h-11 border-slate-300 bg-white text-base" onClick={() => setEditing(true)}>{t("earn.card_change")}</Button>
          </>
        )}

        {editing && (
          <Editor data={data} pc={pc} brokerNames={brokerNames} onCancel={() => setEditing(false)}
            onSaved={async () => { setEditing(false); toast({ variant: "success", title: t("earn.saved") }); await load(); }}
            onReload={load} />
        )}

        {!pc.issue && !editing && pc.lines.map((l) => {
          const who = lineWho(l, policy, partnerNames, brokerNames, t);
          const partner = l.from.partner_id ? details.get(l.from.partner_id) : null;
          const off = l.status === "written_off" || l.status === "not_payable";
          const offAt = l.key === "source" ? record?.written_off_at : data.shares.find((s) => s.id === l.key)?.written_off_at;
          return (
            <div key={l.key} className="space-y-2 rounded-lg border border-slate-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-base font-semibold text-slate-900">
                  {t(l.direction === "in" ? "earn.line_in" : "earn.line_out", { who, amt: rupees(l.amount) })}
                </span>
                <span className={`rounded-full border px-2.5 py-0.5 text-sm font-semibold ${STATUS_TONE[l.status]}`}>{statusText(l, t)}</span>
              </div>
              <div className="text-base text-slate-700">
                {l.expected ? t("earn.expected_by", { date: day(l.expected, loc) }) : t("earn.no_date")}
                {" · "}{t(l.direction === "in" ? "earn.came_in" : "earn.paid_so_far", { amt: rupees(l.paid) })}
                {l.balance > 0 && !off && <> {" · "}<b>{t("earn.left_amt", { amt: rupees(l.balance) })}</b></>}
              </div>
              {paying === l.key ? (
                <PaymentForm line={l} today={data.today} onCancel={() => setPaying(null)}
                  onSave={(b) => act(async () => { await addPayment(clientId, b); setPaying(null); }, t("earn.pay_saved"))} />
              ) : (
                <div className="flex flex-wrap gap-2">
                  {partner && <Contact p={partner} />}
                  {l.balance > 0 && !off && (
                    <Button className="min-h-11 bg-[#0F766E] text-base hover:bg-[#115E59]" onClick={() => setPaying(l.key)}>
                      {t(l.direction === "in" ? "earn.pay_record_in" : "earn.pay_record_out", { who })}
                    </Button>
                  )}
                  {l.balance > 0 && !off && (
                    <Button variant="outline" className="min-h-11 border-slate-300 bg-white text-base" disabled={busy}
                      onClick={() => setAsk({
                        title: t(l.direction === "in" ? "earn.wo_in" : "earn.wo_out"), yes: t(l.direction === "in" ? "earn.wo_in" : "earn.wo_out"),
                        text: t(l.direction === "in" ? "earn.wo_confirm_in" : "earn.wo_confirm_out", { amt: rupees(l.balance) }),
                        run: () => void act(() => writeOff(clientId, l.key, false), t("earn.wo_done")),
                      })}>
                      {t(l.direction === "in" ? "earn.wo_in" : "earn.wo_out")}
                    </Button>
                  )}
                  {offAt && (
                    <Button variant="outline" className="min-h-11 border-slate-300 bg-white text-base" disabled={busy}
                      onClick={() => void act(() => writeOff(clientId, l.key, true), t("earn.wo_undone"))}>
                      {t("earn.wo_undo")}
                    </Button>
                  )}
                </div>
              )}
              {data.payments.filter((x) => (x.share_id ?? "source") === l.key).length > 0 && (
                <ul className="divide-y divide-slate-100 border-t border-slate-100 pt-1">
                  {data.payments.filter((x) => (x.share_id ?? "source") === l.key).map((x) => (
                    <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-base">
                      <span className="text-slate-700">{day(x.paid_on, loc)} · {t(`earn.mode_${x.mode}`)}{x.reference ? ` · ${t("earn.ref_is", { ref: x.reference })}` : ""}{x.note ? ` · ${x.note}` : ""}</span>
                      <span className="flex items-center gap-2">
                        <b className="text-slate-900">{rupees(x.amount_paise)}</b>
                        <Button variant="ghost" className="min-h-11 text-base text-rose-700" disabled={busy}
                          onClick={() => setAsk({
                            title: t("earn.remove"), yes: t("earn.remove"), text: t("earn.pay_remove_confirm", { amt: rupees(x.amount_paise) }),
                            run: () => void act(() => removePayment(x.id), t("earn.pay_removed")),
                          })}>
                          <Trash2 className="mr-1 h-4 w-4" />{t("earn.remove")}
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}

        {data.history.length > 0 && !editing && (
          <div className="border-t border-slate-100 pt-3">
            <button type="button" className="min-h-11 text-base font-semibold text-[#0F766E] underline-offset-2 hover:underline"
              aria-expanded={historyOpen} onClick={() => setHistoryOpen((o) => !o)}>
              {t("earn.history", { n: data.history.length })}
            </button>
            {historyOpen && (
              <ul className="mt-2 space-y-2">
                {data.history.map((h) => <li key={h.id} className="text-sm text-slate-700"><HistoryLine h={h} loc={loc} /></li>)}
              </ul>
            )}
          </div>
        )}
        <ConfirmationDialog open={!!ask} onOpenChange={(o) => { if (!o) setAsk(null); }} onConfirm={() => ask?.run()}
          title={ask?.title ?? ""} description={ask?.text ?? ""} confirmText={ask?.yes} cancelText={t("common.cancel")} variant="destructive" />
        <p className="text-sm text-slate-500">
          <Link href="/agent/earnings" className="font-semibold text-[#0F766E] underline">{t("earn.card_all")}</Link>
        </p>
      </CardContent>
    </Card>
  );
}

function HistoryLine({ h, loc }: { h: CommissionHistoryRow; loc: string }) {
  const { t } = useLanguage();
  const when = new Date(h.at).toLocaleDateString(loc, { day: "numeric", month: "short", year: "numeric" });
  const amt = (v: any) => (v && typeof v.amount_paise === "number" ? rupees(v.amount_paise) : v && typeof v.total === "number" ? rupees(v.total) : "");
  const k = `${h.area}_${h.action}`;
  const text: Record<string, string> = {
    commission_set: t("earn.h_set", { amt: amt(h.new) }),
    commission_change: t("earn.h_change", { from: amt(h.old), to: amt(h.new) }),
    commission_remove: t("earn.h_remove"),
    commission_freeze: t("earn.h_freeze", { amt: amt(h.new) }),
    commission_unfreeze: t("earn.h_unfreeze"),
    payment_add: t("earn.h_pay_add", { amt: amt(h.new) }),
    payment_remove: t("earn.h_pay_remove", { amt: amt(h.old) }),
    line_write_off: t("earn.h_write_off"),
    line_undo_write_off: t("earn.h_undo_write_off"),
  };
  return <><span className="font-semibold text-slate-900">{when}</span>{" "}{t(h.by === "you" ? "broker.by_you" : "broker.by_team")}: {text[k] ?? t("earn.h_other")}</>;
}

function PaymentForm({ line, today, onSave, onCancel }: {
  line: Line; today: string; onSave: (b: { line: string; amount_paise: number; paid_on: string; mode: PayMode; reference?: string; note?: string; idem: string }) => Promise<void>; onCancel: () => void;
}) {
  const { t } = useLanguage();
  const [amount, setAmount] = useState(inputFromPaise(line.balance));
  const [date, setDate] = useState(today);
  const [mode, setMode] = useState<PayMode>("upi");
  const [ref, setRef] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [idem] = useState(newKey);

  async function save() {
    const paise = paiseFromInput(amount);
    if (!paise || paise <= 0) { setError(t("earn.pay_amount_bad")); return; }
    if (paise > line.balance) { setError(t("earn.pay_too_much", { amt: rupees(line.balance) })); return; }
    if (!date || date > today) { setError(t("earn.pay_date_bad")); return; }
    setSaving(true);
    try {
      await onSave({ line: line.key, amount_paise: paise, paid_on: date, mode, reference: ref.trim() || undefined, note: note.trim() || undefined, idem });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-[#99F6E4] bg-[#F0FDFA] p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>{t("earn.pay_amount")}
          <Input inputMode="decimal" className="mt-1 h-11 bg-white text-base" value={amount} onChange={(e) => { setAmount(e.target.value); setError(null); }} autoFocus />
        </label>
        <label className={label}>{t("earn.pay_date")}
          <input type="date" className="mt-1 block h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base" max={today} value={date} onChange={(e) => { setDate(e.target.value); setError(null); }} />
        </label>
      </div>
      <fieldset>
        <legend className={label}>{t("earn.pay_how")}</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {PAY_MODES.map((m) => (
            <label key={m} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-base ${mode === m ? "border-[#0F766E] bg-white font-semibold" : "border-slate-300 bg-white"}`}>
              <input type="radio" name={`mode-${line.key}`} className="accent-[#0F766E]" checked={mode === m} onChange={() => setMode(m)} />{t(`earn.mode_${m}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>{t("earn.pay_ref")} <span className="font-normal text-slate-600">{t("broker.optional")}</span>
          <Input className="mt-1 h-11 bg-white text-base" maxLength={80} value={ref} onChange={(e) => setRef(e.target.value)} />
        </label>
        <label className={label}>{t("earn.pay_note")} <span className="font-normal text-slate-600">{t("broker.optional")}</span>
          <Input className="mt-1 h-11 bg-white text-base" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      {error && <p role="alert" className="text-base font-semibold text-rose-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11 bg-[#0F766E] text-base hover:bg-[#115E59]" disabled={saving} onClick={() => void save()}>
          {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("earn.pay_save")}
        </Button>
        <Button variant="outline" className="min-h-11 border-slate-300 bg-white text-base" onClick={onCancel}>{t("common.cancel")}</Button>
      </div>
    </div>
  );
}

function Editor({ data, pc, brokerNames, onCancel, onSaved, onReload }: {
  data: PolicyCommissionData; pc: ReturnType<typeof policyCommission>; brokerNames: Map<string, string>;
  onCancel: () => void; onSaved: () => Promise<void>; onReload: () => Promise<void>;
}) {
  const { t, locale } = useLanguage();
  const loc = intlLocale(locale);
  const policy = data.policies[0];
  const rec = data.records[0];
  const [d, setD] = useState<Draft>(() => ({
    basis: rec?.basis ?? "rate",
    pct: pctInput(rec?.bp),
    amount: rec?.amount_paise != null ? inputFromPaise(rec.amount_paise) : "",
    shares: data.shares.map((s) => ({ partner_id: s.partner_id, kind: s.part_kind, value: s.part_kind === "percent" ? pctInput(s.bp) : inputFromPaise(s.amount_paise ?? 0) })),
    holder: rec?.holder_partner_id ?? null,
    expected: rec?.expected_on ?? "",
    earned: rec?.earned_on ?? "",
    note: rec?.note ?? "",
  }));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [newPartner, setNewPartner] = useState(false);
  const partners = new Map(data.partners.map((p) => [p.id, p]));
  const pickable = data.partners.filter((p) => !p.archived || d.shares.some((s) => s.partner_id === p.id));
  const set = (patch: Partial<Draft>) => { setD((x) => ({ ...x, ...patch })); setError(null); };

  // The result, worked out as the advisor types.
  const preview = useMemo(() => {
    const bp = d.basis === "percent" && PCT.test(d.pct.trim()) ? Math.round(Number(d.pct) * 100) : null;
    const amount = d.basis === "amount" ? paiseFromInput(d.amount) : null;
    const handChanged = d.basis !== (rec?.basis ?? "rate") || bp !== (rec?.bp ?? null) || amount !== (rec?.amount_paise ?? null);
    const next: CommissionRecord = {
      client_id: policy.id, basis: d.basis, bp, amount_paise: amount, holder_partner_id: d.holder,
      earned_on: d.earned || null, expected_on: d.expected || null, written_off_at: rec?.written_off_at ?? null,
      frozen_total_paise: handChanged ? null : rec?.frozen_total_paise ?? null, note: d.note || null, version: rec?.version ?? 1,
    };
    const shares: Share[] = d.shares.filter((s) => s.partner_id).map((s) => {
      const had = data.shares.find((x) => x.partner_id === s.partner_id);
      return {
        id: had?.id ?? `new:${s.partner_id}`, client_id: policy.id, partner_id: s.partner_id, part_kind: s.kind,
        bp: s.kind === "percent" && PCT.test(s.value.trim()) ? Math.round(Number(s.value) * 100) : null,
        amount_paise: s.kind === "amount" ? paiseFromInput(s.value) : null, written_off_at: had?.written_off_at ?? null,
      };
    });
    return policyCommission(policy, data, next, shares, data.payments, partners);
  }, [d]); // eslint-disable-line react-hooks/exhaustive-deps

  function addShare() {
    const first = pickable.find((p) => !d.shares.some((s) => s.partner_id === p.id));
    const bp = first ? (first.kind === "posp" ? data.settings.posp_bp : data.settings.partner_bp) : null;
    const shares = [...d.shares, { partner_id: first?.id ?? "", kind: "percent" as const, value: pctInput(bp) }];
    set({ shares, holder: d.shares.length === 0 && data.settings.default_payer === "partner" && first ? first.id : d.holder });
  }
  function pickPartner(i: number, id: string) {
    const p = partners.get(id);
    const shares = d.shares.map((s, j) => (j !== i ? s : {
      ...s, partner_id: id, value: s.value || pctInput(p ? (p.kind === "posp" ? data.settings.posp_bp : data.settings.partner_bp) : null),
    }));
    set({ shares, holder: d.holder === d.shares[i].partner_id ? id : d.holder });
  }

  async function save() {
    if (d.basis === "percent" && !PCT.test(d.pct.trim())) { setError(t("earn.r_bad_pct")); return; }
    if (d.basis === "amount" && paiseFromInput(d.amount) == null) { setError(t("earn.pay_amount_bad")); return; }
    if (d.shares.some((s) => !s.partner_id)) { setError(t("earn.ed_pick_partner")); return; }
    for (const s of d.shares) {
      if (s.kind === "percent" ? !PCT.test(s.value.trim()) || Number(s.value) <= 0 : !paiseFromInput(s.value)) { setError(t("earn.ed_bad_part")); return; }
    }
    if (preview.issue === "needs_look") { setError(t("earn.ed_too_much")); return; }
    setSaving(true);
    try {
      await saveCommission(policy.id, {
        basis: d.basis,
        pct: d.basis === "percent" ? d.pct.trim() : undefined,
        amount_paise: d.basis === "amount" ? paiseFromInput(d.amount) ?? undefined : undefined,
        holder_partner_id: d.holder && d.shares.some((s) => s.partner_id === d.holder) ? d.holder : null,
        earned_on: d.earned || null,
        expected_on: d.expected || null,
        note: d.note.trim() || null,
        shares: d.shares.map((s) => s.kind === "percent" ? { partner_id: s.partner_id, part_kind: "percent", pct: s.value.trim() } : { partner_id: s.partner_id, part_kind: "amount", amount_paise: paiseFromInput(s.value) ?? 0 }),
        version: rec?.version,
      });
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("earn.save_failed"));
    } finally {
      setSaving(false);
    }
  }

  async function backToRates() {
    setSaving(true);
    try {
      await removeCommission(policy.id);
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("earn.save_failed"));
    } finally {
      setSaving(false);
    }
  }

  const rateNow = (() => {
    const r = pc.source?.kind === "rate" ? pc.source : null;
    return r ? t("earn.ed_rate_is", { pct: pctText(r.bp) }) : t("earn.ed_no_rate", { broker: brokerLabel(policy, brokerNames, t), type: typeLabel(policy.insurance_type) });
  })();

  return (
    <div className="space-y-4 rounded-lg border border-slate-200 p-3">
      {pc.moneyRecorded && <p className="rounded-lg bg-slate-50 p-3 text-base text-slate-700">{t("earn.ed_money_note")}</p>}
      <fieldset>
        <legend className={label}>{t("earn.ed_how")}</legend>
        <div className="mt-1 space-y-2">
          {(["rate", "percent", "amount"] as const).map((b) => (
            <label key={b} className={`flex min-h-11 cursor-pointer flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-base ${d.basis === b ? "border-[#0F766E] bg-[#F0FDFA]" : "border-slate-300"}`}>
              <input type="radio" name="basis" className="accent-[#0F766E]" checked={d.basis === b} onChange={() => set({ basis: b })} />
              <span className="font-semibold">{t(`earn.ed_basis_${b}`)}</span>
              {b === "rate" && <span className="text-sm text-slate-600">{rateNow}</span>}
              {b === "percent" && d.basis === "percent" && (
                <span className="flex items-center gap-1">
                  <Input inputMode="decimal" className="h-11 w-24 text-right text-base" value={d.pct} onChange={(e) => set({ pct: e.target.value })} aria-label={t("earn.ed_basis_percent")} />
                  <span>{t("earn.ed_of_premium", { amt: policy.premium_paise != null ? rupees(policy.premium_paise) : "" })}</span>
                </span>
              )}
              {b === "amount" && d.basis === "amount" && (
                <span className="flex items-center gap-1">₹<Input inputMode="decimal" className="h-11 w-32 text-right text-base" value={d.amount} onChange={(e) => set({ amount: e.target.value })} aria-label={t("earn.ed_basis_amount")} /></span>
              )}
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <div className={label}>{t("earn.ed_partners")}</div>
        <div className="mt-1 space-y-2">
          {d.shares.map((s, i) => (
            <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-slate-200 bg-white p-2">
              <span className="flex items-center gap-2">
              <select className="h-11 min-w-[12rem] rounded-lg border border-slate-300 bg-white px-3 text-base" value={s.partner_id}
                aria-label={t("earn.ed_partner_n", { n: i + 1 })} onChange={(e) => pickPartner(i, e.target.value)}>
                <option value="">{t("earn.ed_pick")}</option>
                {pickable.filter((p) => p.id === s.partner_id || !d.shares.some((x) => x.partner_id === p.id)).map((p) => (
                  <option key={p.id} value={p.id}>{p.name} ({t(p.kind === "posp" ? "earn.posp" : "earn.partner_agent")})</option>
                ))}
              </select>
              <span className="text-base text-slate-700">{t("earn.card_gets")}</span>
              </span>
              <span className="flex items-center gap-2">
              <Input inputMode="decimal" className="h-11 w-24 text-right text-base" value={s.value} aria-label={t("earn.ed_part_n", { n: i + 1 })}
                onChange={(e) => set({ shares: d.shares.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} />
              <select className="h-11 rounded-lg border border-slate-300 bg-white px-2 text-base" value={s.kind} aria-label={t("earn.ed_part_kind")}
                onChange={(e) => set({ shares: d.shares.map((x, j) => (j === i ? { ...x, kind: e.target.value as "percent" | "amount" } : x)) })}>
                <option value="percent">{t("earn.ed_pct_of_it")}</option>
                <option value="amount">{t("earn.ed_rupees")}</option>
              </select>
              </span>
              <Button variant="ghost" className="min-h-11 text-base text-rose-700" onClick={() => set({ shares: d.shares.filter((_, j) => j !== i), holder: d.holder === s.partner_id ? null : d.holder })}>
                <Trash2 className="mr-1 h-4 w-4" />{t("earn.remove")}
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {pickable.length > d.shares.length && d.shares.length < 10 && (
              <Button variant="outline" className="min-h-11 border-slate-300 bg-white text-base" onClick={addShare}><Plus className="mr-1 h-4 w-4" />{t("earn.ed_add_partner")}</Button>
            )}
            {!newPartner && <Button variant="ghost" className="min-h-11 text-base text-[#0F766E]" onClick={() => setNewPartner(true)}>{t("earn.ed_new_partner")}</Button>}
          </div>
          {newPartner && <PartnerForm onCancel={() => setNewPartner(false)} onDone={async () => { setNewPartner(false); await onReload(); }} />}
        </div>
      </div>

      {d.shares.some((s) => s.partner_id) && (
        <fieldset>
          <legend className={label}>{t("earn.ed_payer")}</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {[null, ...d.shares.filter((s) => s.partner_id).map((s) => s.partner_id)].map((id) => (
              <label key={id ?? "me"} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-base ${d.holder === id ? "border-[#0F766E] bg-[#F0FDFA] font-semibold" : "border-slate-300"}`}>
                <input type="radio" name="holder" className="accent-[#0F766E]" checked={d.holder === id} onChange={() => set({ holder: id })} />
                {id ? partners.get(id)?.name : t("earn.card_payer_me")}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>{t("earn.ed_expected")} <span className="font-normal text-slate-600">{t("broker.optional")}</span>
          <input type="date" className="mt-1 block h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base" value={d.expected} onChange={(e) => set({ expected: e.target.value })} />
        </label>
        <label className={label}>{t("earn.ed_earned")} <span className="font-normal text-slate-600">{policy.start ? t("earn.ed_earned_default", { date: day(policy.start, loc) }) : t("earn.ed_earned_needed")}</span>
          <input type="date" className="mt-1 block h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base" value={d.earned} onChange={(e) => set({ earned: e.target.value })} />
        </label>
      </div>
      <label className={label}>{t("earn.pay_note")} <span className="font-normal text-slate-600">{t("broker.optional")}</span>
        <Input className="mt-1 h-11 text-base" maxLength={500} value={d.note} onChange={(e) => set({ note: e.target.value })} />
      </label>

      <div className="rounded-lg bg-slate-50 p-3 text-base text-slate-800" aria-live="polite">
        {preview.issue
          ? <span className="font-semibold text-amber-900">{t(`earn.issue_${preview.issue}`)}</span>
          : <>{t("earn.ed_result", { total: rupees(preview.total), mine: rupees(preview.myShare) })}</>}
      </div>

      {error && <p role="alert" className="text-base font-semibold text-rose-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11 bg-[#0F766E] text-base hover:bg-[#115E59]" disabled={saving} onClick={() => void save()}>
          {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("earn.ed_save")}
        </Button>
        <Button variant="outline" className="min-h-11 border-slate-300 bg-white text-base" onClick={onCancel}>{t("common.cancel")}</Button>
        {rec && !pc.moneyRecorded && (
          <Button variant="ghost" className="min-h-11 text-base text-slate-700" disabled={saving} onClick={() => void backToRates()}>{t("earn.ed_back_to_rates")}</Button>
        )}
      </div>
    </div>
  );
}
