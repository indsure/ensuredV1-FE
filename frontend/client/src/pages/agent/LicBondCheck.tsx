import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "wouter";

import { useLanguage } from "@/i18n/LanguageContext";
import { BackLink } from "@/components/agent/BackLink";
import { InlineErrorState } from "@/components/agent/InlineErrorState";
import { toast } from "@/hooks/use-toast";
import { dayText, inr } from "@/lib/lic";
import {
  AlreadySavedError, fetchBond, LicAddError, licErrorText, patchBond, removeBond, saveBond,
  type BondField, type LicBond,
} from "@/lib/licBonds";
import { getLicPlan } from "@shared/licPlans";

// Add or edit one LIC policy's details: typed by the agent, or imported from their Excel file
// (plan docs/plans/2026-12-17-lic-hand-entry-excel.md). Every change is kept as the agent types,
// so a refresh or Back loses nothing; nothing becomes the policy's details until Save. The checks
// under a box (odd sum assured, dates out of order...) are notes, never blocks.

type Kind = "text" | "digits" | "money" | "int" | "date" | "mode";
const FIELDS: { key: BondField; kind: Kind }[] = [
  { key: "policyNo", kind: "digits" },
  { key: "holderName", kind: "text" },
  { key: "planNo", kind: "int" },
  { key: "sumAssured", kind: "money" },
  { key: "premium", kind: "money" },
  { key: "mode", kind: "mode" },
  { key: "commencement", kind: "date" },
  { key: "term", kind: "int" },
  { key: "payingTerm", kind: "int" },
  { key: "maturity", kind: "date" },
  { key: "dob", kind: "date" },
  { key: "nomineeName", kind: "text" },
  { key: "nomineeRelation", kind: "text" },
];

const asText = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const bodyOf = (send: Partial<Record<BondField, string>>) => {
  const body: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(send)) body[k] = v === "" ? null : v!;
  return body;
};

export default function LicBondCheck() {
  const { id = "" } = useParams<{ id: string }>();
  const { t, locale } = useLanguage();
  const [, navigate] = useLocation();
  const [bond, setBond] = useState<LicBond | null>(null);
  const [vals, setVals] = useState<Partial<Record<BondField, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<"idle" | "pending" | "saved" | "failed">("idle");
  const [badFields, setBadFields] = useState<string[]>([]);
  const [confirmReplace, setConfirmReplace] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = useRef<Partial<Record<BondField, string>>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bondId = useRef<string | null>(null);

  const adopt = useCallback((b: LicBond) => {
    setBond(b);
    bondId.current = b.id;
    const v: Partial<Record<BondField, string>> = {};
    for (const f of FIELDS) v[f.key] = asText((b as any)[f.key]);
    // Keep what the agent is typing right now over the server's copy.
    setVals({ ...v, ...dirty.current });
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try { adopt(await fetchBond(id)); } catch (e) { setError(licErrorText(t, e, "lic_photo.load_failed")); }
  }, [id, t, adopt]);
  useEffect(() => { void load(); }, [load]);

  const flush = useCallback(async () => {
    const send = dirty.current;
    const target = bondId.current;
    if (!Object.keys(send).length || !target) return;
    dirty.current = {};
    setSaving("pending");
    try {
      const b = await patchBond(target, bodyOf(send));
      setBadFields([]);
      setBond(b);
      setSaving("saved");
    } catch (e) {
      dirty.current = { ...send, ...dirty.current };
      setSaving("failed");
      setBadFields(e instanceof LicAddError && e.fields?.length ? e.fields : Object.keys(send));
      toast({ title: licErrorText(t, e, "lic_photo.change_failed"), variant: "destructive" });
    }
  }, [t]);

  function change(k: BondField, v: string) {
    setVals((x) => ({ ...x, [k]: v }));
    dirty.current[k] = v;
    setSaving("pending");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush(); }, 800);
  }

  // Leaving the page (Back, a link) within the typing pause: send the last change anyway.
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    const send = dirty.current;
    if (bondId.current && Object.keys(send).length) void patchBond(bondId.current, bodyOf(send)).catch(() => {});
    dirty.current = {};
  }, []);

  async function save(replace = false) {
    if (!bond) return;
    setBusy(true);
    try {
      if (timer.current) clearTimeout(timer.current);
      await flush();
      if (Object.keys(dirty.current).length) throw new Error(t("lic_photo.change_failed"));
      const b = await saveBond(bond.id, replace);
      toast({ title: t("lic_photo.saved_toast") });
      navigate(`/agent/lic/policy/${b.policyNo}`);
    } catch (e) {
      if (e instanceof AlreadySavedError) setConfirmReplace(e.confirmedAt);
      else {
        if (e instanceof LicAddError && (e.code === "NEED_NAME" || e.code === "NEED_POLICY_NO")) {
          setBadFields([e.code === "NEED_NAME" ? "holderName" : "policyNo"]);
        }
        toast({ title: licErrorText(t, e, "lic_photo.save_failed"), variant: "destructive" });
      }
    } finally {
      setBusy(false);
    }
  }

  async function discard() {
    if (!bond) return;
    setBusy(true);
    try {
      if (timer.current) clearTimeout(timer.current);
      dirty.current = {};
      await removeBond(bond.id);
      toast({ title: bond.status === "saved" ? t("lic_photo.removed_saved") : t("lic_photo.discarded") });
      navigate("/agent/lic");
    } catch (e) {
      toast({ title: licErrorText(t, e, "lic_photo.remove_failed"), variant: "destructive" });
      setBusy(false);
    }
  }

  if (error) return <div className="space-y-6 pb-10"><BackLink to="/agent/lic" label={t("lic_photo.back")} /><InlineErrorState message={error} onRetry={load} /></div>;
  if (!bond) return <div className="h-64 animate-pulse rounded-2xl bg-slate-100" />;

  const m = bond.marks ?? {};
  const sheet = bond.sheet ?? null;
  const pn = vals.policyNo ?? "";
  const name = (vals.holderName ?? "").trim();
  const isSaved = bond.status === "saved";
  // A policy on the agent's LIC sheet takes its name from the sheet when the box is left empty.
  const nameNeeded = !sheet?.holderName;
  const canSave = /^\d{6,12}$/.test(pn) && (name !== "" || !nameNeeded) && saving !== "failed";
  const plan = vals.planNo ? getLicPlan(Number(vals.planNo)) : undefined;
  const eyebrow = bond.source === "excel" ? t("lic_add.eyebrow_excel") : bond.source === "photo" ? t("lic_photo.eyebrow_photo") : t("lic_photo.eyebrow_typed");

  /** What the sheet says for this field, if anything (for "Use this" and "matches" notes). */
  const sheetSays = (k: BondField): { value: string; shown: string } | null => {
    if (!sheet) return null;
    if (k === "holderName" && sheet.holderName) return { value: sheet.holderName, shown: sheet.holderName };
    if (k === "planNo" && sheet.planNo) return { value: String(sheet.planNo), shown: String(sheet.planNo) };
    if (k === "mode" && sheet.mode) return { value: sheet.mode, shown: t(`lic.mode_${sheet.mode}`) };
    if (k === "premium" && sheet.premium) return { value: String(sheet.premium), shown: inr(sheet.premium, locale) };
    if (k === "commencement" && sheet.commencement) return { value: sheet.commencement, shown: dayText(sheet.commencement, locale) };
    return null;
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-24">
      <BackLink to={isSaved && bond.policyNo ? `/agent/lic/policy/${bond.policyNo}` : "/agent/lic"} label={t("lic_photo.back")} />
      <header>
        <p className="text-xs font-black uppercase tracking-widest text-amber-700">{eyebrow}</p>
        <h1 className="mt-1 text-3xl font-bold text-slate-900 font-['Playfair_Display']">{isSaved ? t("lic_photo.edit_title") : t("lic_add.add_title")}</h1>
        <p className="mt-2 max-w-2xl text-base text-slate-700">{isSaved ? t("lic_add.edit_sub") : t("lic_add.typed_sub")}</p>
        <p className="mt-2 text-sm text-slate-600" aria-live="polite">
          {saving === "pending" ? t("lic_photo.saving") : saving === "failed" ? t("lic_photo.save_change_failed") : isSaved ? t("lic_photo.autosave_saved") : t("lic_add.autosave", { days: 7 })}
        </p>
      </header>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
        <ul className="divide-y divide-slate-100">
          {FIELDS.map((f) => {
            const mark = m[f.key] ?? {};
            const v = vals[f.key] ?? "";
            const s = sheetSays(f.key);
            const problem = bond.problems?.[f.key];
            const bad = badFields.includes(f.key);
            const required = f.key === "policyNo" || (f.key === "holderName" && nameNeeded);
            let note: { text: string; tone: "green" | "red" | "grey" } | null = null;
            if (bad) note = { text: t("lic_photo.mark_invalid"), tone: "red" };
            else if (s && v !== "" && String(v) === s.value) note = { text: t("lic_photo.mark_matches_sheet"), tone: "green" };
            else if (mark.from === "excel" && v !== "") note = { text: t("lic_add.mark_excel"), tone: "grey" };
            else if (mark.from === "agent" && v !== "" && bond.source === "excel") note = { text: t("lic_add.mark_changed"), tone: "grey" };
            else if (required && v === "") note = { text: t("lic_photo.mark_fill"), tone: "red" };
            const tone = { green: "text-teal-800", red: "text-red-700", grey: "text-slate-600" };
            return (
              <li key={f.key} className="py-4">
                <label htmlFor={`f-${f.key}`} className="text-sm font-bold text-slate-900">
                  {t(`lic_photo.f_${f.key}`)}{required ? " *" : ""}
                </label>
                <div className="md:max-w-md">
                  {f.kind === "mode" ? (
                    <select id={`f-${f.key}`} value={v} onChange={(e) => change(f.key, e.target.value)}
                      className="mt-1.5 block min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-3 text-base">
                      <option value="">{t("lic_photo.choose")}</option>
                      {(["Y", "H", "Q", "M", "S"] as const).map((x) => <option key={x} value={x}>{t(`lic.mode_${x}`)}</option>)}
                    </select>
                  ) : (
                    <input id={`f-${f.key}`} value={v} onChange={(e) => change(f.key, e.target.value.trimStart())}
                      type={f.kind === "date" ? "date" : "text"}
                      inputMode={f.kind === "digits" || f.kind === "int" ? "numeric" : f.kind === "money" ? "decimal" : undefined}
                      autoComplete="off"
                      aria-invalid={bad || undefined}
                      className={`mt-1.5 block min-h-[48px] w-full rounded-xl border bg-white px-3 text-base tabular-nums ${bad ? "border-red-400" : "border-slate-300"}`} />
                  )}
                </div>
                {note && <p className={`mt-1.5 text-sm font-semibold ${tone[note.tone]}`}>{note.text}</p>}
                {problem && <p className="mt-1 text-sm text-amber-900">{t(`lic_add.check_${problem}`)}</p>}
                {f.key === "planNo" && plan && <p className="mt-1 text-sm text-slate-700">{plan.name}</p>}
                {f.key === "holderName" && !nameNeeded && v === "" && (
                  <p className="mt-1 text-sm text-slate-700">{t("lic_add.name_from_sheet")}</p>
                )}
                {s && String(v) !== s.value && (
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-700">
                    {t("lic_photo.sheet_says", { value: s.shown })}
                    <button type="button" onClick={() => change(f.key, s.value)}
                      className="min-h-[44px] rounded-lg px-2 font-bold text-[#0F766E] underline">{t("lic_photo.use_sheet")}</button>
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {confirmReplace !== null && (
        <section role="alertdialog" aria-labelledby="replace-q" className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <p id="replace-q" className="text-base font-bold text-amber-950">
            {confirmReplace ? t("lic_photo.replace_q", { date: dayText(confirmReplace, locale) }) : t("lic_add.replace_q_nodate")}
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" onClick={() => { setConfirmReplace(null); void save(true); }} disabled={busy}
              className="min-h-[44px] rounded-xl bg-amber-700 px-5 text-sm font-bold text-white">{t("lic_photo.replace_yes")}</button>
            <button type="button" onClick={() => setConfirmReplace(null)} className="min-h-[44px] rounded-xl border border-amber-300 bg-white px-5 text-sm font-bold text-amber-950">{t("common.cancel")}</button>
          </div>
        </section>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          {!isSaved && (
            <button type="button" onClick={() => save(false)} disabled={!canSave || busy}
              className="min-h-[48px] flex-1 rounded-xl bg-[#0F766E] px-6 text-base font-bold text-white hover:bg-[#0B5F59] disabled:cursor-not-allowed disabled:bg-slate-300 md:flex-none">
              {busy ? "…" : t("lic_photo.save")}
            </button>
          )}
          {isSaved && bond.policyNo && (
            <button type="button" onClick={() => navigate(`/agent/lic/policy/${bond.policyNo}`)}
              className="min-h-[48px] flex-1 rounded-xl bg-[#0F766E] px-6 text-base font-bold text-white md:flex-none">{t("lic_photo.done")}</button>
          )}
          {confirmDiscard ? (
            <>
              <span className="text-sm text-slate-800">{!isSaved ? t("lic_photo.discard_q") : sheet ? t("lic_photo.remove_saved_q") : t("lic_add.remove_saved_nosheet_q")}</span>
              <button type="button" onClick={discard} disabled={busy} className="min-h-[44px] rounded-xl bg-red-600 px-4 text-sm font-bold text-white">{t("lic_photo.yes_remove")}</button>
              <button type="button" onClick={() => setConfirmDiscard(false)} className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-sm font-bold text-slate-700">{t("common.cancel")}</button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirmDiscard(true)} className="min-h-[44px] rounded-xl px-4 text-sm font-bold text-slate-700 hover:bg-red-50 hover:text-red-700">
              {isSaved ? t("lic_photo.remove_saved") : t("lic_photo.discard")}
            </button>
          )}
          {!isSaved && !canSave && <p className="w-full text-sm text-slate-600">{nameNeeded ? t("lic_add.save_needs") : t("lic_add.save_needs_no")}</p>}
        </div>
      </div>
    </div>
  );
}
