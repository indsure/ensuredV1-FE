/** Pieces the Earnings screens and the policy's commission card share: buttons, pills, forms. */
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { Loader2 } from "lucide-react";

import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { useLanguage } from "@/i18n/LanguageContext";
import { problemText } from "@/lib/api";
import {
  addPartner, editPartner, PAY_MODES, telHref, TONE, waHref,
  type PartnerBody, type PartnerDetail, type PayMode, type Tone,
} from "@/lib/earnings";
import { bpFromInput, inputFromBp } from "@shared/commissionCard";

const focus = "focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]";
export const btn = `inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border border-slate-400 bg-white px-4 text-base font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-60 ${focus}`;
export const btnMain = `inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-[#0F766E] px-5 text-base font-bold text-white hover:bg-[#115E59] disabled:opacity-60 ${focus}`;
export const link = `min-h-11 text-left text-base font-bold text-[#0F766E] underline ${focus}`;
export const field = "flex flex-col gap-1.5 text-[15px] font-semibold text-slate-700";
export const input = `h-12 w-full rounded-lg border border-slate-400 bg-white px-3 text-base font-normal text-slate-900 ${focus}`;
export const box = "rounded-2xl border border-slate-200 bg-white";
export const sub = "text-[15px] text-slate-600";
export const h1 = "font-['Playfair_Display'] text-[28px] font-bold leading-tight text-slate-900 lg:text-4xl";

export const Spin = ({ on }: { on: boolean }) => (on ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null);

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`inline-block rounded-[14px] border px-2.5 py-1 text-[15px] font-semibold leading-tight ${TONE[tone]}`}>{children}</span>;
}

/** The grey block of totals. The first figure is the big one. */
export function Figure({ title, value, note, big }: { title: string; value: string; note?: ReactNode; big?: boolean }) {
  return (
    <div className="h-full bg-white px-4 py-3.5 lg:px-5 lg:py-4">
      <div className="text-[15px] font-semibold text-slate-600 lg:text-base">{title}</div>
      <div className={`font-bold leading-tight text-slate-900 ${big ? "text-[32px]" : "text-[23px]"} lg:text-3xl`}>{value}</div>
      {note && <div className={sub}>{note}</div>}
    </div>
  );
}

export function CallButtons({ phone, name }: { phone: string | null; name: string }) {
  const { t } = useLanguage();
  if (!phone) return null;
  return (
    <>
      <a className={btn} href={telHref(phone)}>{name ? t("earn.call", { name }) : t("earn.call_plain")}</a>
      <a className={`${btn} border-[#0F766E] text-[#115E59]`} href={waHref(phone)} target="_blank" rel="noreferrer">{t("earn.whatsapp")}</a>
    </>
  );
}

export function Problem({ text }: { text: string | null }) {
  return text ? <p role="alert" className="text-base font-semibold text-rose-700">{text}</p> : null;
}

/** `ask(...)` shows a question and answers true or false, so a save can stop and wait for it. */
export function useAsk() {
  const { t } = useLanguage();
  const [q, setQ] = useState<{ title: string; text: string; yes: string; danger?: boolean } | null>(null);
  const answer = useRef<((yes: boolean) => void) | null>(null);
  const done = useCallback((yes: boolean) => {
    answer.current?.(yes);
    answer.current = null;
    setQ(null);
  }, []);
  const ask = useCallback((question: { title: string; text: string; yes: string; danger?: boolean }) => {
    answer.current?.(false);
    return new Promise<boolean>((resolve) => { answer.current = resolve; setQ(question); });
  }, []);
  const dialog = (
    <ConfirmationDialog open={!!q} onOpenChange={(o) => { if (!o) done(false); }} onConfirm={() => done(true)}
      title={q?.title ?? ""} description={q?.text ?? ""} confirmText={q?.yes ?? ""} cancelText={t("common.cancel")}
      variant={q?.danger ? "destructive" : "default"} />
  );
  return { ask, dialog };
}

/**
 * Asks before a link or Back button on the page throws away what was typed. (Browser Back cannot be
 * stopped here: the card keeps the typed values for that, see CommissionCard.)
 */
export function useLeaveGuard(dirty: boolean, ask: ReturnType<typeof useAsk>["ask"], question: () => { title: string; text: string; yes: string }) {
  const q = useRef(question);
  q.current = question;
  useEffect(() => {
    if (!dirty) return;
    let going = false;
    const click = (e: MouseEvent) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>("a[href], [data-leaves]");
      if (!el || going || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (el instanceof HTMLAnchorElement && (el.target === "_blank" || !/^https?:$/.test(el.protocol))) return;
      e.preventDefault();
      e.stopPropagation();
      void ask(q.current()).then((yes) => { if (yes) { going = true; el.click(); } });
    };
    const close = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    document.addEventListener("click", click, true);
    window.addEventListener("beforeunload", close);
    return () => { document.removeEventListener("click", click, true); window.removeEventListener("beforeunload", close); };
  }, [dirty, ask]);
}

/** Date, amount and how: what every payment asks. */
export interface PayValues { date: string; amount: string; mode: PayMode }
export function PayFields({ v, onChange, today, name }: { v: PayValues; onChange: (v: PayValues) => void; today: string; name: string }) {
  const { t } = useLanguage();
  return (
    <div className="grid gap-3 min-[400px]:grid-cols-2" role="group" aria-label={name}>
      <label className={field}>{t("earn.pay_date")}
        <input type="date" className={input} max={today} value={v.date} onChange={(e) => onChange({ ...v, date: e.target.value })} />
      </label>
      <label className={field}>{t("earn.pay_amount")}
        <input className={input} inputMode="decimal" value={v.amount} onChange={(e) => onChange({ ...v, amount: e.target.value })} />
      </label>
      <label className={`${field} min-[400px]:col-span-2`}>{t("earn.pay_how")}
        <ModeSelect value={v.mode} onChange={(mode) => onChange({ ...v, mode })} />
      </label>
    </div>
  );
}

export function ModeSelect({ value, onChange }: { value: PayMode; onChange: (m: PayMode) => void }) {
  const { t } = useLanguage();
  return (
    <select className={input} value={value} onChange={(e) => onChange(e.target.value as PayMode)}>
      {PAY_MODES.map((m) => <option key={m} value={m}>{t(`earn.mode_${m}`)}</option>)}
    </select>
  );
}

/** Add a partner, or change one. Email, code and note are asked only when changing: the add form stays short. */
export function PartnerForm({ start, onDone, onCancel, title, plain }: {
  start?: PartnerDetail; onDone: (id: string, name: string, usualBp: number | null) => void | Promise<void>; onCancel?: () => void; title?: string; plain?: boolean;
}) {
  const { t } = useLanguage();
  const [v, setV] = useState({
    name: start?.name ?? "", kind: start?.kind ?? null as "posp" | "agent" | null, phone: start?.phone ?? "", email: start?.email ?? "",
    code: start?.code ?? "", note: start?.note ?? "", usual: start?.usual_bp == null ? "" : String(start.usual_bp / 100),
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof v) => (e: ChangeEvent<HTMLInputElement>) => { setV({ ...v, [k]: e.target.value }); setError(null); };

  async function save() {
    if (!v.name.trim()) { setError(t("earn.pt_name_needed")); return; }
    if (!v.kind) { setError(t("earn.pt_kind_needed")); return; }
    const usual = v.usual.trim() ? bpFromInput(v.usual) : null;
    if (v.usual.trim() && !usual) { setError(t("earn.pt_usual_bad")); return; }
    const body: PartnerBody = {
      name: v.name, kind: v.kind, phone: v.phone, usual_pct: usual === null ? "" : inputFromBp(usual),
      email: v.email, code: v.code, note: v.note,
    };
    setSaving(true);
    try {
      const id = start ? (await editPartner(start.id, body), start.id) : (await addPartner(body)).id;
      if (!start) setV({ name: "", kind: null, phone: "", email: "", code: "", note: "", usual: "" });
      await onDone(id, v.name.trim(), usual);
    } catch (e) {
      setError(problemText(e, t));
    } finally {
      setSaving(false);
    }
  }

  const kindButton = (k: "posp" | "agent") => (
    <button type="button" aria-pressed={v.kind === k} onClick={() => { setV({ ...v, kind: k }); setError(null); }}
      className={`${btn} ${v.kind === k ? "border-2 border-[#0F766E] bg-[#F0FDFA]" : ""}`}>
      {t(k === "posp" ? "earn.posp" : "earn.partner_agent")}
    </button>
  );
  return (
    <section className={plain ? "flex flex-col gap-3.5" : `${box} flex flex-col gap-3.5 p-4`} aria-label={title ?? t("earn.pt_add_title")}>
      <h2 className="text-[19px] font-bold text-slate-900">{title ?? t("earn.pt_add_title")}</h2>
      <label className={field}>{t("earn.pt_name")}<input className={input} maxLength={120} value={v.name} onChange={set("name")} /></label>
      <label className={field}>{t("earn.pt_phone")}<input className={input} inputMode="tel" maxLength={20} value={v.phone} onChange={set("phone")} /></label>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-[15px] font-semibold text-slate-700">{t("earn.pt_kind")}</legend>
        <div className="grid grid-cols-2 gap-2.5">{kindButton("posp")}{kindButton("agent")}</div>
      </fieldset>
      <label className={field}>{t("earn.pt_usual")}
        <input className={`${input} max-w-24 text-right`} inputMode="decimal" maxLength={6} value={v.usual} onChange={set("usual")} />
      </label>
      <p className={sub}>{t("earn.pt_usual_hint")}</p>
      {start && (
        <>
          <label className={field}>{t("earn.pt_email")}<input className={input} type="email" maxLength={200} value={v.email} onChange={set("email")} /></label>
          <label className={field}>{t("earn.pt_code")}<input className={input} maxLength={40} value={v.code} onChange={set("code")} /></label>
          <label className={field}>{t("earn.pt_note")}<input className={input} maxLength={500} value={v.note} onChange={set("note")} /></label>
        </>
      )}
      <Problem text={error} />
      <div className="flex flex-wrap gap-2.5">
        <button type="button" className={`${btnMain} grow`} disabled={saving} onClick={() => void save()}><Spin on={saving} />{t(start ? "earn.save" : "earn.pt_add")}</button>
        {onCancel && <button type="button" className={btn} onClick={onCancel}>{t("common.cancel")}</button>}
      </div>
    </section>
  );
}
