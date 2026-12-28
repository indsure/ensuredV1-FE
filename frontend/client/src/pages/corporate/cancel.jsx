// Cancelling a policy year. The policy and everything recorded on it stay. What the insurer takes back (premium,
// GST, brokerage) is entered from the insurer's document and counts as a minus in the month the cancellation
// takes effect, so months already reported do not change. A cancellation made by mistake can be undone.
import { useState } from "react";
import { TODAY } from "./data.js";
import { fmtDate, fmtStamp, fmtMoney, isNum, r2, nowIso, paymentSummary, brokerageOf, cancelBack } from "./lib.js";
import { useApp, Card, Btn, Labeled, Select, KV, DateInput, MoneyInput, AskFirst, Modal } from "./ui.jsx";

export const CANCEL_REASONS = ["Customer asked to cancel", "Cancelled by the insurer", "Premium not paid", "Asset sold or business closed", "Replaced by another policy", "Issued by mistake", "Other"];

/** Why this year cannot be cancelled now, in words, or null when it can be. */
export function cancelBlocked(term, terms) {
  if (term.status !== "confirmed") return "Confirm the policy first.";
  if (term.cancelled) return "Already cancelled.";
  if (terms.some((t) => t.prevTermId === term.id && t.status === "draft")) return "A renewal draft is in progress. Delete the draft year first.";
  if (term.outcome === "Renewed" || term.nextTermId) return "This year has already been renewed. Cancel the latest year instead.";
  return null;
}

const most = (term) => {
  const v = term.values, adj = (k) => (term.vesselSchedules || []).reduce((a, s) => a + (+s.change?.[k] || 0), 0);
  return { premiumBack: r2((+v.grossPremium || 0) + adj("premiumAdj")), gstBack: r2(+v.gst || 0), brokerageBack: r2(brokerageOf(v) + adj("brokerageAdj")) };
};

export function CancelForm({ p, term, onClose }) {
  const { update, log, toast, who } = useApp();
  const cur = term.values.currency || "INR", max = most(term), noGst = !(+term.values.gst > 0);
  const [f, setF] = useState({ date: "", reason: "", ref: "", note: "", premiumBack: "", gstBack: noGst ? "0" : "", brokerageBack: "" });
  const [tried, setTried] = useState(false);
  const [step, setStep] = useState("form");
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const { riskStart, riskEnd } = term.values;
  const amountErr = (k, what) => (!isNum(f[k]) ? `Enter the ${what} taken back, or 0` : +f[k] < 0 ? "Enter it without a minus" : +f[k] > max[k] + 0.01 ? `More than this policy has (${fmtMoney(max[k], cur)})` : null);
  const errs = {
    date: !f.date ? "Enter the date the cancellation takes effect" : riskStart && f.date < riskStart ? `Cannot be before the policy starts (${fmtDate(riskStart)})` : riskEnd && f.date > riskEnd ? `Cannot be after the policy ends (${fmtDate(riskEnd)})` : null,
    reason: !f.reason ? "Choose a reason" : f.reason === "Other" && !f.note.trim() ? "Say why in the note" : null,
    premiumBack: amountErr("premiumBack", "premium"), gstBack: amountErr("gstBack", "GST"), brokerageBack: amountErr("brokerageBack", "brokerage"),
  };
  const ok = !Object.values(errs).some(Boolean);
  const all = () => setF((x) => ({ ...x, premiumBack: String(max.premiumBack), gstBack: String(max.gstBack), brokerageBack: String(max.brokerageBack) }));
  const net = r2((+f.premiumBack || 0) + (+f.gstBack || 0));
  const save = () => {
    update((d) => {
      const t = d.terms.find((x) => x.id === term.id);
      t.cancelled = true;
      t.cancellation = { date: f.date, reason: f.reason, ref: f.ref.trim(), note: f.note.trim(), premiumBack: +f.premiumBack, gstBack: +f.gstBack, brokerageBack: +f.brokerageBack, at: nowIso(), by: who };
      log(d, { customerId: p.customerId, policyId: p.id, termId: t.id, action: "Policy cancelled", detail: `Cancelled from ${fmtDate(f.date)}. ${f.reason}${f.note.trim() ? `: ${f.note.trim()}` : ""}. Taken back: premium ${fmtMoney(+f.premiumBack, cur)}, GST ${fmtMoney(+f.gstBack, cur)}, brokerage ${fmtMoney(+f.brokerageBack, cur)}.${f.ref.trim() ? ` Insurer's reference ${f.ref.trim()}.` : ""}` });
    });
    toast("Policy cancelled");
    onClose();
  };
  return (
    <Modal title={`Cancel ${term.values.policyNo || p.controlNo}`} onClose={onClose} wide>
      {step === "form" ? <>
        <p className="small">Enter the amounts from the insurer's cancellation letter or endorsement. The policy and its papers are kept.</p>
        <div className="formgrid">
          <Labeled label="Cancelled from" htmlFor="cx-date" req error={tried && errs.date} hint="The date cover stops"><DateInput id="cx-date" value={f.date} onChange={(e) => set("date")(e.target.value)} /></Labeled>
          <Labeled label="Reason" htmlFor="cx-reason" req error={tried && errs.reason}><Select id="cx-reason" value={f.reason} onChange={set("reason")} placeholder="Choose" options={CANCEL_REASONS} /></Labeled>
          <Labeled label="Insurer's reference" htmlFor="cx-ref" hint="Optional. The cancellation endorsement number"><input id="cx-ref" value={f.ref} onChange={(e) => set("ref")(e.target.value)} /></Labeled>
          <div className="fld fld-wide row gap-s wrap"><Btn onClick={all}>Everything was taken back</Btn><span className="small muted">Fills in the full premium, GST and brokerage. Use it when the policy is cancelled from the start.</span></div>
          <Labeled label={`Premium taken back, before GST (${cur})`} htmlFor="cx-prem" req error={tried && errs.premiumBack} hint={`This policy: ${fmtMoney(max.premiumBack, cur)}. Enter 0 if none`}><MoneyInput id="cx-prem" value={f.premiumBack} onChange={set("premiumBack")} /></Labeled>
          <Labeled label={`GST taken back (${cur})`} htmlFor="cx-gst" req error={tried && errs.gstBack} hint={`This policy: ${fmtMoney(max.gstBack, cur)}`}><MoneyInput id="cx-gst" value={f.gstBack} onChange={set("gstBack")} /></Labeled>
          <Labeled label={`Brokerage taken back (${cur})`} htmlFor="cx-brok" req error={tried && errs.brokerageBack} hint={`This policy: ${fmtMoney(max.brokerageBack, cur)}. Enter 0 if you keep it all`}><MoneyInput id="cx-brok" value={f.brokerageBack} onChange={set("brokerageBack")} /></Labeled>
          <Labeled label="Note" htmlFor="cx-note" wide><input id="cx-note" value={f.note} onChange={(e) => set("note")(e.target.value)} /></Labeled>
        </div>
        <div className="row gap-s"><Btn onClick={onClose}>Go back</Btn><Btn kind="primary" onClick={() => { setTried(true); if (ok) setStep("check"); }}>Check and continue</Btn></div>
      </> : <>
        <h4>Check before cancelling</h4>
        <KV items={[["Cancelled from", fmtDate(f.date)], ["Reason", `${f.reason}${f.note.trim() ? `: ${f.note.trim()}` : ""}`], ["Premium and GST taken back", fmtMoney(net, cur)], ["Brokerage taken back", fmtMoney(+f.brokerageBack, cur)], ["In reports", `Shown as a minus in the month of ${fmtDate(f.date)}. The original booking does not change.`], ["Renewal", "No renewal reminder is sent for this year."]]} />
        <div className="row gap-s"><Btn onClick={() => setStep("form")}>Back</Btn><Btn kind="danger" onClick={save}>Cancel this policy</Btn></div>
      </>}
    </Modal>
  );
}

/** Shown at the top of a cancelled year: what was cancelled, what is still to settle, and a way to undo it. */
export function CancelledNote({ p, term }) {
  const { update, log, toast, can, who } = useApp();
  const c = term.cancellation || {}, cur = term.values.currency || "INR", back = cancelBack(term), pay = paymentSummary(term);
  const [paidOn, setPaidOn] = useState("");
  const refund = pay.outstanding < 0 ? -pay.outstanding : 0;
  const markPaid = () => {
    if (!paidOn || paidOn > TODAY) return toast(paidOn ? "The refund date cannot be in the future" : "Enter the date the refund was paid", "bad");
    update((d) => {
      const t = d.terms.find((x) => x.id === term.id);
      t.cancellation = { ...t.cancellation, refundPaidOn: paidOn };
      log(d, { customerId: p.customerId, policyId: p.id, termId: t.id, action: "Refund paid", detail: `${fmtMoney(refund, cur)} returned to the customer on ${fmtDate(paidOn)}.` });
    });
    toast("Refund marked as paid");
  };
  const undo = () => {
    update((d) => {
      const t = d.terms.find((x) => x.id === term.id);
      t.cancellationHistory = [...(t.cancellationHistory || []), { ...t.cancellation, undoneAt: nowIso(), undoneBy: who }];
      t.cancelled = false; t.cancellation = null;
      log(d, { customerId: p.customerId, policyId: p.id, termId: t.id, action: "Cancellation undone", detail: `The cancellation from ${fmtDate(c.date)} was removed. The policy counts in full again.` });
    });
    toast("Cancellation undone");
  };
  return (
    <Card title={`Cancelled${c.date ? ` from ${fmtDate(c.date)}` : ""}`} sub={c.at ? `Recorded ${fmtStamp(c.at)} by ${c.by}` : undefined}
      actions={can("endorse") && <AskFirst label="Undo cancellation" question="Put this policy back as it was before it was cancelled?" yes="Undo" onYes={undo} />}>
      <KV items={[["Reason", `${c.reason || "--"}${c.note ? `: ${c.note}` : ""}`], ...(c.ref ? [["Insurer's reference", c.ref]] : []), ["Premium and GST taken back", fmtMoney(back.net, cur)], ["Brokerage taken back", fmtMoney(back.brokerage, cur)],
        ["Customer's account", refund ? (c.refundPaidOn ? `Refund of ${fmtMoney(refund, cur)} paid on ${fmtDate(c.refundPaidOn)}` : `Paid ${fmtMoney(refund, cur)} more than is now due, so a refund is owed`) : pay.outstanding > 0 ? `${fmtMoney(pay.outstanding, cur)} still to be received` : "Settled"]]} />
      {refund > 0 && !c.refundPaidOn && can("receipt") && <div className="row gap-s wrap" style={{ alignItems: "flex-end", marginTop: 10 }}>
        <Labeled label="Refund paid to the customer on" htmlFor="cx-paid"><DateInput id="cx-paid" value={paidOn} max={TODAY} onChange={(e) => setPaidOn(e.target.value)} /></Labeled><Btn onClick={markPaid}>Mark refund as paid</Btn></div>}
    </Card>
  );
}
