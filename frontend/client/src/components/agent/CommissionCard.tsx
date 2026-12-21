/**
 * "Commission" on the policy page (migrations 051 and 053): the broker, my commission, the partner's
 * share and the money, in four steps with one Save. Entirely manual. The rules behind the boxes are
 * in shared/commissionCard.ts; the sums are shared/commission.ts, the module the server checks with.
 *
 * What is typed is never lost quietly: a failed save keeps it, a link or the page's Back button asks
 * first, and the browser's own Back keeps it in memory for when the policy is opened again.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Loader2 } from "lucide-react";

import BrokerPicker from "@/components/agent/BrokerPicker";
import {
  btn, btnMain, CallButtons, field, input, link, PartnerForm, PayFields, Pill, Problem, Spin, sub, useAsk, useLeaveGuard, type PayValues,
} from "@/components/agent/earnings/bits";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/hooks/use-toast";
import { intlLocale } from "@/i18n";
import { useLanguage } from "@/i18n/LanguageContext";
import { problemText } from "@/lib/api";
import { brokerName, myBrokers, useBrokerList, type BrokerList } from "@/lib/brokers";
import {
  brokerLabel, day, editPayment, fetchPolicyCommission, firstName, kindName, lineText, lineWho, newKey, payerWord, removeCommission, removePayment, rs, rupees,
  saveCard, typeName, undoWriteOff, type PolicyCommissionData, type Refused,
} from "@/lib/earnings";
import { cardCannotShow, policyCommission, wholeRupees, type Payment } from "@shared/commission";
import {
  bpFromInput, cardSave, inputFromBp, inputFromPaise, openDraft, paiseFromInput, payAmount, preview, savedDraft, withBroker, withPartner, withWay,
  type Draft, type PayBox,
} from "@shared/commissionCard";

/** Typed but not saved, by policy: only in this tab's memory, gone on a refresh. */
const unsaved = new Map<string, { draft: Draft; version: number }>();
const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);
const versionOf = (d: PolicyCommissionData) => d.records[0]?.version ?? 0;

export default function CommissionCard({ clientId }: { clientId: string }) {
  const { t } = useLanguage();
  const { list, reload, failed: brokersFailed } = useBrokerList(true);
  const [data, setData] = useState<PolicyCommissionData | null>(null);
  const [failed, setFailed] = useState(false);
  /** Up by one = the boxes start again from what is saved. */
  const [round, setRound] = useState(0);
  const [saved, setSaved] = useState(false);

  async function load(fresh = false) {
    try {
      setData(await fetchPolicyCommission(clientId));
      setFailed(false);
      if (fresh) setRound((n) => n + 1);
    } catch {
      setFailed(true);
    }
  }
  useEffect(() => { void load(); }, [clientId]); // eslint-disable-line react-hooks/exhaustive-deps

  const broken = failed || (brokersFailed && !list);
  const ready = !!data?.policies[0] && !!list;
  /** Opened from Earnings (cardHref): straight to this card, once it is filled in. */
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ready || window.location.hash !== "#commission") return;
    const go = () => top.current?.scrollIntoView({ block: "start", behavior: "instant" });
    go();
    // Parts of the report above fill in late and push the card down: stay on it for a moment, or
    // until the person touches the page.
    const grows = new ResizeObserver(go);
    grows.observe(document.body);
    const touched = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    const stop = () => { grows.disconnect(); clearTimeout(timer); touched.forEach((e) => window.removeEventListener(e, stop)); };
    const timer = setTimeout(stop, 4000);
    touched.forEach((e) => window.addEventListener(e, stop, { passive: true }));
    return stop;
  }, [ready]);
  return (
    <Card ref={top} id="commission" className="scroll-mt-20 border-slate-100 shadow-sm">
      <CardHeader><CardTitle>{t("earn.card_title")}</CardTitle></CardHeader>
      <CardContent className="flex max-w-[620px] flex-col gap-6">
        {broken && (
          <p role="alert" className="text-base text-rose-700">
            {t("earn.load_failed")} <button type="button" className="min-h-11 font-semibold underline" onClick={() => { reload(); void load(true); }}>{t("broker.retry")}</button>
          </p>
        )}
        {!broken && (!data || !list) && <p className="text-base text-slate-600"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />{t("earn.loading")}</p>}
        {!broken && data?.policies[0] && list && (
          cardCannotShow(data.records[0], data.shares)
            ? <OldEntry key={round} data={data} list={list} onChanged={() => load(true)} />
            : <Form key={round} clientId={clientId} data={data} list={list} saved={saved} reloadBrokers={reload}
                onSaved={async () => { setSaved(true); reload(); await load(true); }}
                onTyped={() => setSaved(false)} onRefresh={(fresh) => load(fresh)} />
        )}
      </CardContent>
    </Card>
  );
}

function Step({ title, children }: { title: string; children: ReactNode }) {
  return <div className="flex flex-col gap-3"><h3 className="text-[17px] font-bold text-slate-900">{title}</h3>{children}</div>;
}

function Form({ clientId, data, list, saved, reloadBrokers, onSaved, onTyped, onRefresh }: {
  clientId: string; data: PolicyCommissionData; list: BrokerList; saved: boolean; reloadBrokers: () => void;
  onSaved: () => Promise<void>; onTyped: () => void; onRefresh: (fresh: boolean) => Promise<void>;
}) {
  const { t, locale } = useLanguage();
  const loc = intlLocale(locale);
  const { ask, dialog } = useAsk();
  const policy = data.policies[0], rec = data.records[0];

  const usable = (id: string) => { const b = list.brokers.find((x) => x.id === id); return !!b?.active && !myBrokers(list).some((m) => m.id === id && m.archived); };
  const [first] = useState<Draft>(() => openDraft(data, usable));
  const [kept] = useState(() => { const k = unsaved.get(clientId); return k && k.version === versionOf(data) ? k.draft : null; });
  const [v, setV] = useState<Draft>(kept ?? first);
  const [error, setError] = useState<{ text: string; reload?: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [newPartner, setNewPartner] = useState(false);
  const [editingPay, setEditingPay] = useState<string | null>(null);
  /** The same body goes out with the same key, so a retry after a lost reply is never a second save. */
  const sent = useRef<{ body: string; key: string } | null>(null);

  const typed = !same(v, first);
  /** Something in the boxes came from last year's policy and is not saved yet. */
  const [renewal] = useState(() => {
    const was = savedDraft(data);
    return first.pctFrom === "last_year" || first.way !== was.way || (!was.sold && !!first.sold);
  });
  useLeaveGuard(typed, ask, () => ({ title: t("earn.leave_title"), text: t("earn.leave_text"), yes: t("earn.leave_yes") }));

  // Left with the browser's Back button: keep what was typed and say so.
  const now = useRef({ v, typed, version: 0 });
  now.current = { v, typed, version: versionOf(data) };
  const done = useRef(false);
  useEffect(() => {
    unsaved.delete(clientId);
    return () => {
      if (done.current || !now.current.typed) return;
      unsaved.set(clientId, { draft: now.current.v, version: now.current.version });
      toast({ title: t("earn.left_title"), description: t("earn.left_text", { name: policy.label }) });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const put = (next: Partial<Draft> | ((d: Draft) => Draft)) => {
    setV((d) => (typeof next === "function" ? next(d) : { ...d, ...next }));
    setError(null);
    onTyped();
  };

  const brokerNames = useMemo(() => new Map(list.brokers.map((b) => [b.id, b.name])), [list]);
  const partnerNames = useMemo(() => new Map(data.partners.map((p) => [p.id, p.name])), [data.partners]);
  const pc = preview(data, v);
  const theySold = v.way === "they_sold";
  const money = wholeRupees(pc.total, pc.partsTotal, theySold);
  const shared = v.way !== "only_me";
  const partner = data.partnerDetails.find((p) => p.id === v.partner);
  const who = partner ? firstName(partner.name) : t("earn.the_partner");
  const has = pc.issue === null;
  const soldTo = { ...policy, sold_via: v.sold?.sold_via ?? null, broker_id: v.sold?.broker_id ?? null, broker_other_name: v.sold?.broker_other_name ?? null };

  // Money already recorded fixes who is on the other side of it.
  const inPays = data.payments.filter((x) => x.share_id === null);
  const outPays = data.payments.filter((x) => x.share_id !== null);
  const holderNow = rec?.holder_partner_id ?? null;
  const lockAll = outPays.length > 0 || (inPays.length > 0 && !!holderNow);
  const lockSold = lockAll || inPays.length > 0;

  async function save(allowOver = false): Promise<void> {
    const r = cardSave(data, v);
    if ("need" in r) { setError({ text: t(`earn.need_${r.need}`) }); return; }
    if (!r.save) { setError({ text: t("earn.nothing_changed") }); return; }
    if (!allowOver) {
      const moved = r.save.broker && (r.save.broker.sold_via !== data.broker.sold_via || r.save.broker.broker_id !== data.broker.broker_id);
      if (moved && inPays.length && !holderNow && data.broker.sold_via) {
        const amt = rupees(inPays.reduce((a, x) => a + x.amount_paise, 0));
        const yes = await ask({
          title: t("earn.move_title"), yes: t("earn.move_yes"),
          text: t("earn.move_text", { amt, from: brokerLabel(policy, brokerNames, t), to: brokerLabel(soldTo, brokerNames, t) }),
        });
        if (!yes) return;
      }
      if (r.save.commission && policy.premium_paise != null && pc.total > policy.premium_paise
        && !(await ask({ title: t("earn.big_title"), text: t("earn.big_text", { amt: rupees(pc.total), premium: rupees(policy.premium_paise) }), yes: t("earn.yes_right") }))) return;
    }
    const body = JSON.stringify([r.save, allowOver]);
    if (sent.current?.body !== body) sent.current = { body, key: newKey() };
    setSaving(true);
    setError(null);
    try {
      await saveCard(clientId, { ...r.save, save_key: sent.current.key, ...(allowOver ? { allow_over: true } : {}) });
      done.current = true;
      await onSaved();
    } catch (e) {
      const x = e as Refused;
      if (x.confirm) {
        setSaving(false);
        if (await ask({ title: t("earn.sure_title"), text: x.message, yes: t("earn.save_anyway") })) await save(true);
        return;
      }
      setError({ text: x instanceof TypeError ? t("earn.save_offline") : problemText(x, t), reload: x.code === "STALE" });
    } finally {
      setSaving(false);
    }
  }

  /** A payment changed or removed on its own: the boxes keep what is typed, if anything is. */
  async function onPayment(fn: () => Promise<unknown>, done: string) {
    await fn();
    toast({ variant: "success", title: done });
    setEditingPay(null);
    await onRefresh(!typed);
  }

  const pct = v.mode === "pct" ? bpFromInput(v.pct) : null;
  const fixed = rec?.frozen_total_paise != null && rec.basis === "percent" && has && pc.total === rec.frozen_total_paise
    && policy.premium_paise != null && Math.abs(pc.total - Math.floor((policy.premium_paise * (rec.bp ?? 0)) / 10_000)) > 99;

  const way = (id: Draft["way"], off: boolean) => (
    <button key={id} type="button" aria-pressed={v.way === id} disabled={off && v.way !== id} onClick={() => { if (v.way !== id) put((d) => withWay(d, id)); if (id !== "only_me" && !data.partnerDetails.some((p) => !p.archived)) setNewPartner(true); }}
      className={`${btn} justify-start text-left disabled:cursor-not-allowed ${v.way === id ? "border-2 border-[#0F766E] bg-[#F0FDFA]" : ""}`}>
      <span className={`h-[18px] w-[18px] shrink-0 rounded-full border-2 ${v.way === id ? "border-[#0F766E] bg-[#0F766E] shadow-[inset_0_0_0_3px_#fff]" : "border-slate-500"}`} />
      {t(`earn.way_${id}`)}
    </button>
  );

  const moneyRow = (which: "in" | "out") => {
    const l = pc.lines.find((x) => x.direction === which);
    const pays = which === "in" ? inPays : outPays;
    if (!l && !pays.length) return null;
    const box = which === "in" ? v.inPay : v.outPay;
    const set = (b: PayBox | null) => put(which === "in" ? { inPay: b } : { outPay: b });
    const open = !!l && l.left > 0;
    const title = which === "out" ? t("earn.paid_to", { who })
      : theySold || l?.from.kind === "partner" ? t("earn.received_from", { who }) : t(v.sold?.sold_via === "direct" ? "earn.received_insurer" : "earn.received_broker");
    const state = l && (pays.length > 0 || l.status === "late" || l.status === "written_off") ? lineText(l, partner?.name ?? null, { t, loc, today: data.today, from: payerWord(soldTo, t) }) : null;
    const inDone = !!v.inPay || pc.lines.every((x) => x.direction === "out" || x.left === 0);
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-[#F8FAFC] p-3.5">
        <div className="flex items-center justify-between gap-2.5">
          <span className="text-base font-semibold text-slate-900">{title}</span>
          {open && (
            <button type="button" aria-pressed={!!box} onClick={() => set(box ? null : { date: data.today, amount: null, mode: which === "in" ? "bank" : "upi" })}
              className={`min-h-12 min-w-24 shrink-0 rounded-lg border px-3.5 text-base font-bold ${box ? "border-[#0F766E] bg-[#0F766E] text-white" : "border-slate-400 bg-white text-slate-900 hover:bg-slate-50"}`}>
              {box ? t(which === "in" ? "earn.word_received" : "earn.word_paid") : t(pays.length ? "earn.add_payment" : "earn.not_yet")}
            </button>
          )}
        </div>
        {state && <span><Pill tone={state.tone}>{state.text}</Pill></span>}
        {which === "out" && open && (
          <span className={sub}>
            {box ? t("earn.hint_paying", { who, amt: rs(Math.round((paiseFromInput(payAmount(box, l!.left)) ?? 0) / 100)) })
              : t(inDone ? "earn.hint_pay_now" : "earn.hint_wait", { who, amt: rupees(l!.left), from: payerWord(soldTo, t) })}
          </span>
        )}
        {box && open && (
          <PayFields name={title} today={data.today} v={{ date: box.date, amount: payAmount(box, l!.left), mode: box.mode }}
            onChange={(x) => set({ date: x.date, mode: x.mode, amount: x.amount === payAmount(box, l!.left) ? box.amount : x.amount })} />
        )}
        {pays.length > 0 && (
          <ul className="flex flex-col divide-y divide-slate-200 border-t border-slate-200">
            {pays.map((x) => (editingPay === x.id
              ? <li key={x.id} className="py-3"><EditPay x={x} today={data.today} name={title} onCancel={() => setEditingPay(null)}
                  onSave={(b, over) => onPayment(() => editPayment(x.id, { ...b, ...(over ? { allow_over: true } : {}) }), t("earn.pay_saved"))} /></li>
              : (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-x-3 py-2 text-base">
                  <span className="text-slate-700">{day(x.paid_on, loc)} · {t(`earn.mode_${x.mode}`)}{x.reference ? ` · ${x.reference}` : ""}</span>
                  <b className="text-slate-900">{rupees(x.amount_paise)}</b>
                  <span className="flex w-full gap-5">
                    <button type="button" className={link} onClick={() => setEditingPay(x.id)}>{t("earn.edit")}</button>
                    <button type="button" className={`${link} !text-rose-800`} onClick={async () => {
                      if (!(await ask({ title: t("earn.pay_remove_title"), text: t("earn.pay_remove_confirm", { amt: rupees(x.amount_paise) }), yes: t("earn.remove"), danger: true }))) return;
                      try { await onPayment(() => removePayment(x.id), t("earn.pay_removed")); } catch (e) { setError({ text: problemText(e, t) }); }
                    }}>{t("earn.remove")}</button>
                  </span>
                </li>
              )))}
          </ul>
        )}
      </div>
    );
  };

  return (
    <>
      {kept && typed && (
        <div className="rounded-lg border border-[#93C5FD] bg-[#EFF6FF] px-3.5 py-2.5 text-base text-[#1E3A8A]">
          {t("earn.kept")} <button type="button" className={`${link} !text-[#1E3A8A]`} onClick={() => put(() => first)}>{t("earn.kept_clear")}</button>
        </div>
      )}
      {renewal && (
        <p className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-base text-[#78350F]">{t("earn.renewal")}</p>
      )}

      <Step title={t("earn.step1")}>
        <BrokerPicker value={v.sold ? { ...v.sold, broker_ref: null } : null} list={list} onListChanged={reloadBrokers}
          onChange={(x) => { if (x !== "later" && x.sold_via) { const pick = { sold_via: x.sold_via, broker_id: x.broker_id, broker_other_name: x.broker_other_name }; put((d) => withBroker(data, d, pick)); } }} />
        <BrokerCall list={list} id={v.sold?.broker_id ?? null} />
        <label className={field}>{t(v.sold?.sold_via === "direct" ? "earn.ref_direct" : "earn.ref_label")}
          <input className={input} maxLength={60} value={v.ref} onChange={(e) => put({ ref: e.target.value })} />
        </label>
      </Step>

      <Step title={t(theySold ? "earn.step2_full" : v.sold?.sold_via === "direct" ? "earn.step2_direct" : "earn.step2")}>
        {v.mode === "pct" ? (
          <label className={field}>{policy.premium_paise != null ? t("earn.pct_label", { amt: rupees(policy.premium_paise) }) : t("earn.pct_label_none")}
            <span className="flex items-center gap-3">
              <input className={`${input} max-w-[104px] text-right`} inputMode="decimal" maxLength={6} value={v.pct} onChange={(e) => put({ pct: e.target.value, pctFrom: null })} />
              <span className="text-lg text-slate-900" aria-live="polite">% {has && <>{t("earn.is")} <b>{rs(money.total)}</b></>}</span>
            </span>
          </label>
        ) : (
          <label className={field}>{t("earn.amt_label")}
            <span className="flex items-center gap-3">
              <input className={`${input} max-w-[130px] text-right`} inputMode="decimal" maxLength={14} value={v.amt} onChange={(e) => put({ amt: e.target.value })} />
              {has && policy.premium_paise ? <span className="text-lg text-slate-900" aria-live="polite">{t("earn.amt_is", { pct: Number(((pc.total / policy.premium_paise) * 100).toFixed(1)) })}</span> : null}
            </span>
          </label>
        )}
        {v.mode === "pct" && v.pct && v.pctFrom && (
          <p className={sub}>{t(v.pctFrom === "last_year" ? "earn.from_last_year" : v.sold?.sold_via === "direct" ? "earn.from_last_direct" : "earn.from_last", { pct: v.pct, type: typeName(policy.insurance_type, t) })}</p>
        )}
        {fixed && <p className={sub}>{t("earn.fixed", { amt: rupees(rec!.frozen_total_paise!) })}</p>}
        {policy.premium_paise == null ? <p className={sub}>{t("earn.no_premium_hint")}</p> : (
          <button type="button" className={`${link} self-start`} onClick={() => put((d) => (d.mode === "pct"
            ? { ...d, mode: "amt", amt: has ? String(Math.round(pc.total / 100)) : d.amt }
            : { ...d, mode: "pct", pctFrom: null, pct: has ? inputFromBp(Math.min(10_000, Math.round((pc.total / policy.premium_paise!) * 10_000))) : d.pct }))}>
            {t(v.mode === "pct" ? "earn.to_amt" : "earn.to_pct")}
          </button>
        )}
        {!policy.start && (
          <label className={field}>{t("earn.start_label")}
            <input type="date" className={input} value={v.start} onChange={(e) => put({ start: e.target.value })} />
            <span className={`${sub} font-normal`}>{t("earn.start_hint")}</span>
          </label>
        )}
      </Step>

      <Step title={t("earn.step3")}>
        <div className="flex flex-col gap-2">{way("only_me", lockAll)}{way("i_give", lockAll)}{way("they_sold", lockSold)}</div>
        {lockSold && <p className={sub}>{lockAll ? t("earn.locked_partner", { who: partnerNames.get(data.shares[0]?.partner_id ?? "") ?? t("earn.the_partner") }) : t("earn.locked_sold")}</p>}
        {shared && (
          <>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_112px] sm:items-end">
              <label className={field}>{t(theySold ? "earn.who_sold" : "earn.shared_with")}
                <select className={input} value={v.partner} disabled={lockAll} onChange={(e) => { if (e.target.value === "+") setNewPartner(true); else put((d) => withPartner(data, d, e.target.value)); }}>
                  <option value="">{t("earn.pick_partner")}</option>
                  {data.partnerDetails.filter((p) => !p.archived || p.id === v.partner).map((p) => <option key={p.id} value={p.id}>{p.name} ({kindName(p.kind, t)})</option>)}
                  <option value="+">{t("earn.add_new_partner")}</option>
                </select>
              </label>
              <label className={field}>{t(theySold ? "earn.my_share_pct" : "earn.their_share_pct")}
                <input className={`${input} text-right`} inputMode="decimal" maxLength={6} value={v.share} onChange={(e) => put({ share: e.target.value })} />
              </label>
            </div>
            {newPartner && (
              <div className="rounded-xl border-2 border-[#0F766E] p-3.5">
                <PartnerForm plain onCancel={() => setNewPartner(false)} onDone={async (id, _name, usual_bp) => {
                  setNewPartner(false);
                  await onRefresh(false);
                  put((d) => withPartner({ partnerDetails: [{ id, usual_bp, archived: false }] }, d, id));
                }} />
              </div>
            )}
            {has && v.partner && bpFromInput(v.share) !== null && pc.total > 0 && (
              <div>
                <div aria-hidden="true" className="flex h-3.5 overflow-hidden rounded-full bg-[#0F766E]"><div className="bg-[#F59E0B]" style={{ width: `${(pc.partsTotal / pc.total) * 100}%` }} /></div>
                <div className="mt-2 flex justify-between gap-3 text-base text-slate-900" aria-live="polite">
                  <span>{t("earn.gets", { who })} <b>{rs(money.partner)}</b></span><span>{t("earn.i_keep")} <b>{rs(money.mine)}</b></span>
                </div>
              </div>
            )}
          </>
        )}
      </Step>

      <Step title={t("earn.step4")}>
        {!has && !data.payments.length ? <p className={sub}>{t(pc.issue === "needs_premium" ? "earn.no_premium_hint" : "earn.money_after")}</p>
          : has && pc.total === 0 && !data.payments.length ? <p className={sub}>{t("earn.money_none")}</p>
          : <>{moneyRow("in")}{(v.way === "i_give" && v.partner || outPays.length > 0) && moneyRow("out")}</>}
      </Step>

      <div className="flex flex-col gap-2.5">
        {error && <Problem text={error.text} />}
        {error?.reload && <button type="button" className={btn} onClick={() => { done.current = true; void onRefresh(true); }}>{t("earn.show_latest")}</button>}
        <button type="button" className={btnMain} disabled={saving} onClick={() => void save()}><Spin on={saving} />{t("earn.save")}</button>
        <p role="status" className="min-h-[22px] text-base font-semibold text-[#065F46]">{saved && !typed ? t("earn.saved") : ""}</p>
      </div>
      <Foot data={data} brokers={list} partnerNames={partnerNames} loc={loc}>
        {rec && rec.basis !== "rate" && data.payments.length === 0 && (
          <button type="button" className={`${link} !text-rose-800`} onClick={async () => {
            if (!(await ask({ title: t("earn.remove_title"), text: t("earn.remove_text"), yes: t("earn.remove"), danger: true }))) return;
            try { await removeCommission(clientId); done.current = true; toast({ variant: "success", title: t("earn.removed") }); onTyped(); await onRefresh(true); }
            catch (e) { setError({ text: problemText(e, t) }); }
          }}>{t("earn.remove_commission")}</button>
        )}
      </Foot>
      {dialog}
    </>
  );
}

function BrokerCall({ list, id }: { list: BrokerList; id: string | null }) {
  const c = id ? list.kept?.find((k) => k.broker_id === id) : undefined;
  if (!c?.contact_phone) return null;
  return <div className="grid grid-cols-2 gap-2.5"><CallButtons phone={c.contact_phone} name={c.contact_name ? firstName(c.contact_name) : ""} /></div>;
}

function EditPay({ x, today, name, onSave, onCancel }: {
  x: Payment; today: string; name: string; onCancel: () => void;
  onSave: (b: { amount_paise: number; paid_on: string; mode: PayValues["mode"] }, allowOver: boolean) => Promise<void>;
}) {
  const { t } = useLanguage();
  const { ask, dialog } = useAsk();
  const [v, setV] = useState<PayValues>({ date: x.paid_on, amount: inputFromPaise(x.amount_paise), mode: x.mode as PayValues["mode"] });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(over = false): Promise<void> {
    const amount = paiseFromInput(v.amount);
    if (!amount) { setError(t("earn.need_pay_amount")); return; }
    if (!v.date || v.date > today) { setError(t("earn.need_pay_date")); return; }
    setBusy(true);
    setError(null);
    try {
      await onSave({ amount_paise: amount, paid_on: v.date, mode: v.mode }, over);
    } catch (e) {
      const r = e as Refused;
      if (r.confirm && (await ask({ title: t("earn.sure_title"), text: r.message, yes: t("earn.save_anyway") }))) return save(true);
      if (!r.confirm) setError(problemText(r, t));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <PayFields v={v} onChange={(n) => { setV(n); setError(null); }} today={today} name={name} />
      <Problem text={error} />
      <div className="flex gap-2.5">
        <button type="button" className={`${btnMain} grow`} disabled={busy} onClick={() => void save()}><Spin on={busy} />{t("earn.pay_save")}</button>
        <button type="button" className={btn} onClick={onCancel}>{t("common.cancel")}</button>
      </div>
      {dialog}
    </div>
  );
}

/* ── History ── */

function Foot({ data, brokers, partnerNames, loc, children }: {
  data: PolicyCommissionData; brokers: BrokerList; partnerNames: Map<string, string>; loc: string; children?: ReactNode;
}) {
  const { t } = useLanguage();
  const rows = useMemo(() => {
    const who = (id: string | null | undefined) => (id && partnerNames.get(id)) || t("earn.a_partner");
    const share = (x: any): string => {
      const s = x?.shares?.[0];
      if (!s) return t("earn.h_not_shared");
      if (s.kind !== "percent") return t("earn.h_shared_with", { who: who(s.partner) });
      return x.holder === s.partner ? t("earn.h_they_sold", { who: who(s.partner), pct: (10_000 - s.bp) / 100 }) : t("earn.h_shared", { who: who(s.partner), pct: s.bp / 100 });
    };
    const paid = (x: any) => t(x?.direction === "out" ? "earn.h_pay_out" : "earn.h_pay_in", { amt: rupees(x?.amount_paise ?? 0), who: who(x?.partner) });
    const say = (h: PolicyCommissionData["history"][number]): string => {
      const o = h.old, n = h.new;
      switch (`${h.area}_${h.action}`) {
        case "commission_set": return [t("earn.h_set", { amt: rupees(n?.total ?? 0) }), n?.shares?.length ? share(n) : null].filter(Boolean).join(", ");
        case "commission_change": {
          const parts = [o?.total !== n?.total ? t("earn.h_change", { from: rupees(o?.total ?? 0), to: rupees(n?.total ?? 0) }) : null,
            JSON.stringify([o?.holder, o?.shares]) !== JSON.stringify([n?.holder, n?.shares]) ? share(n) : null].filter(Boolean);
          return parts.length ? parts.join(", ") : t("earn.h_other");
        }
        case "commission_remove": return t("earn.h_remove");
        case "payment_add": return paid(n);
        case "payment_change": return t("earn.h_pay_change", { from: rupees(o?.amount_paise ?? 0), to: rupees(n?.amount_paise ?? 0) });
        case "payment_remove": return t("earn.h_pay_remove", { amt: rupees(o?.amount_paise ?? 0) });
        case "line_write_off": return t("earn.h_write_off");
        case "line_undo_write_off": return t("earn.h_undo_write_off");
        default: return "";
      }
    };
    const broker = (h: PolicyCommissionData["broker_history"][number]): string =>
      !h.new?.sold_via ? t("earn.h_broker_off")
        : t("earn.h_broker", { name: h.new.broker_name || brokerName(h.new, brokers, t) || t("broker.a_broker") });
    return [
      ...data.history.map((h) => ({ id: `c${h.id}`, at: h.at, by: h.by, text: say(h) })),
      ...data.broker_history.map((h) => ({ id: `b${h.id}`, at: h.at, by: h.by as string, text: broker(h) })),
    ].filter((h) => h.text).sort((a, b) => b.at.localeCompare(a.at));
  }, [data, brokers, partnerNames, t]);
  return (
    <div className="flex flex-col gap-1 border-t border-slate-200 pt-3 text-base text-slate-700">
      {rows.length > 0 && (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 font-semibold">{t("earn.history", { n: rows.length })}</summary>
          <ul className="flex list-disc flex-col gap-1.5 pb-2 pl-5">
            {rows.map((h) => <li key={h.id}>{day(new Date(h.at).toLocaleDateString("en-CA"), loc)}, {t(h.by === "you" ? "broker.by_you" : "broker.by_team")}: {h.text}</li>)}
          </ul>
        </details>
      )}
      {children}
      <Link href="/agent/earnings" className={`${link} py-2`}>{t("earn.card_all")}</Link>
    </div>
  );
}

/* ── Saved before the redesign, in a way the card cannot show ── */

function OldEntry({ data, list, onChanged }: { data: PolicyCommissionData; list: BrokerList; onChanged: () => Promise<void> }) {
  const { t, locale } = useLanguage();
  const loc = intlLocale(locale);
  const { ask, dialog } = useAsk();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const policy = data.policies[0];
  const partners = new Map(data.partners.map((p) => [p.id, p]));
  const partnerNames = new Map(data.partners.map((p) => [p.id, p.name]));
  const brokerNames = new Map(list.brokers.map((b) => [b.id, b.name]));
  const pc = policyCommission(policy, data, data.records[0], data.shares, data.payments, partners);
  const words = { t, loc, today: data.today, from: payerWord(policy, t) };
  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try { await fn(); await onChanged(); } catch (e) { setError(problemText(e, t)); } finally { setBusy(false); }
  }
  return (
    <>
      <p className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-base text-[#78350F]">{t("earn.old_entry")}</p>
      <p className="text-base text-slate-900">{t("earn.old_sum", { total: rupees(pc.total), mine: rupees(pc.myShare) })}</p>
      {pc.lines.map((l) => (
        <div key={l.key} className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-[#F8FAFC] p-3.5 text-base">
          <span className="font-semibold">{t(l.direction === "in" ? "earn.received_from" : "earn.paid_to", { who: lineWho(l, policy, partnerNames, brokerNames, t) })}</span>
          <span><Pill tone={lineText(l, null, words).tone}>{lineText(l, partnerNames.get(l.from.partner_id ?? "") ?? null, words).text}</Pill></span>
          {l.status === "written_off" && <button type="button" className={btn} disabled={busy} onClick={() => void run(() => undoWriteOff(policy.id, l.key))}>{t("earn.undo_write_off")}</button>}
          {data.payments.filter((x) => (x.share_id ?? "source") === l.key).map((x) => (
            <span key={x.id} className="flex items-center justify-between gap-3">{day(x.paid_on, loc)} <b>{rupees(x.amount_paise)}</b>
              <button type="button" className={`${link} !text-rose-800`} disabled={busy} onClick={async () => {
                if (await ask({ title: t("earn.pay_remove_title"), text: t("earn.pay_remove_confirm", { amt: rupees(x.amount_paise) }), yes: t("earn.remove"), danger: true })) await run(() => removePayment(x.id));
              }}>{t("earn.remove")}</button>
            </span>
          ))}
        </div>
      ))}
      <Problem text={error} />
      {!pc.moneyRecorded && (
        <button type="button" className={btn} disabled={busy} onClick={async () => {
          if (await ask({ title: t("earn.remove_title"), text: t("earn.old_again_text"), yes: t("earn.old_again"), danger: true })) await run(() => removeCommission(policy.id));
        }}><Spin on={busy} />{t("earn.old_again")}</button>
      )}
      <Foot data={data} brokers={list} partnerNames={partnerNames} loc={loc} />
      {dialog}
    </>
  );
}
