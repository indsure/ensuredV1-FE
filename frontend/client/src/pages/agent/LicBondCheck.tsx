import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useParams } from "wouter";

import { useLanguage } from "@/i18n/LanguageContext";
import { BackLink } from "@/components/agent/BackLink";
import { InlineErrorState } from "@/components/agent/InlineErrorState";
import { toast } from "@/hooks/use-toast";
import { dayText, inr, todayLocalIso } from "@/lib/lic";
import {
  AlreadySavedError, BOND_FIELDS, fetchBond, LicAddError, licErrorText, patchBond, removeBond, saveBond,
  type BondField, type LicBond,
} from "@/lib/licBonds";
import {
  BENEFIT_FIELDS, BENEFIT_KINDS, checkBenefits, howPaid, PAYOUT_GAPS, suggestFirstPayout,
  type BenefitField, type BenefitKind, type HowPaid, type LicFacts,
} from "@shared/licBenefits";
import { checkBond } from "@shared/licChecks";
import { getLicPlan, suggestBenefitKind } from "@shared/licPlans";

// Add or edit one LIC policy's details: typed by the agent, or imported from their Excel file
// (plan docs/plans/2026-12-17-lic-hand-entry-excel.md), and what the policy pays (plan docs/plans/
// 2026-12-21-lic-pension-illustrator.md, 4.1).
//
// A new entry is kept as the agent types, so a refresh or Back loses nothing, and becomes the
// policy's details on Save. A policy already SAVED changes only on "Save changes": Home, customer
// pages and family reports read it, and a half-typed amount must not show there. The notes under a
// box (odd sum assured, dates out of order...) are notes, never blocks.

type Field = BondField | BenefitField;
type Kind = "text" | "digits" | "money" | "int" | "percent" | "date" | "select";
interface Box {
  key: Field;
  kind: Kind;
  label?: string;
  help?: string;
  /** For a select: value and shown words. */
  options?: [string, string][];
}

const KIND_OF: Record<Field, Kind> = {
  policyNo: "digits", holderName: "text", planNo: "int", sumAssured: "money", premium: "money", mode: "select",
  commencement: "date", term: "int", payingTerm: "int", maturity: "date", dob: "date", nomineeName: "text", nomineeRelation: "text",
  benefitKind: "select", annuityOption: "text", defermentYears: "int", payoutAmount: "money", payoutEveryMonths: "select",
  payoutStart: "date", payoutUntil: "select", payoutEnd: "date", guaranteedYears: "int", yearlyIncreasePct: "percent",
  secondName: "text", secondShare: "select", deathKind: "select", deathAmount: "money", maturityKind: "select",
  maturityAmount: "money", accruedKind: "select", accruedAmount: "money", accruedAsOf: "date", policyState: "select", stateDate: "date",
};
const ALL_FIELDS: Field[] = [...BOND_FIELDS, ...BENEFIT_FIELDS];
const NUMBERS = new Set<Field>([
  ...ALL_FIELDS.filter((k) => ["money", "int", "percent"].includes(KIND_OF[k])), "payoutEveryMonths", "secondShare",
]);
type Vals = Partial<Record<Field, string>>;

const asText = (v: unknown) => (v === null || v === undefined ? "" : String(v));
/** What a box means: "₹10,00,000" and "3%" are the numbers 1000000 and 3. */
const plain = (k: Field, v: string) => (["money", "percent"].includes(KIND_OF[k]) ? v.replace(/[₹,%\s]/g, "") : v.trim());
const bodyOf = (send: Vals) => {
  const body: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(send)) { const p = plain(k as Field, v!); body[k] = p === "" ? null : p; }
  return body;
};
/** The boxes as the shared rules read them. Text that is not a number yet counts as empty. */
function factsOf(vals: Vals): LicFacts & Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ALL_FIELDS) {
    const v = plain(k, vals[k] ?? "");
    out[k] = v === "" ? null : NUMBERS.has(k) ? (Number.isFinite(Number(v)) ? Number(v) : null) : v;
  }
  return out;
}

/** Changes to saved policies not saved yet, by entry: leaving the page and coming back keeps them. */
const UNSAVED = new Map<string, Vals>();

export default function LicBondCheck() {
  const { id = "" } = useParams<{ id: string }>();
  const { t, locale } = useLanguage();
  const [, navigate] = useLocation();
  const [bond, setBond] = useState<LicBond | null>(null);
  const [vals, setVals] = useState<Vals>({});
  const [how, setHow] = useState<HowPaid | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<"idle" | "pending" | "saved" | "failed">("idle");
  /** Saved policy only: boxes changed but not saved, and whether they were kept from an earlier visit. */
  const [unsaved, setUnsaved] = useState<{ count: number; kept: boolean }>({ count: 0, kept: false });
  const [badFields, setBadFields] = useState<string[]>([]);
  const [confirmReplace, setConfirmReplace] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = useRef<Vals>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = useRef<LicBond | null>(null);
  /** The boxes on screen now. The rest depend on an answer the agent has since changed. */
  const shown = useRef<Set<Field>>(new Set(ALL_FIELDS));

  const adopt = useCallback((b: LicBond) => {
    setBond(b);
    current.current = b;
    const v: Vals = {};
    for (const k of ALL_FIELDS) v[k] = asText((b as unknown as Record<string, unknown>)[k]);
    if (b.status === "saved" && UNSAVED.has(b.id)) {
      dirty.current = { ...UNSAVED.get(b.id) };
      setUnsaved({ count: Object.keys(dirty.current).length, kept: true });
    }
    // Keep what the agent is typing right now over the server's copy.
    const all = { ...v, ...dirty.current };
    setVals(all);
    setHow(howPaid(factsOf(all)));
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try { adopt(await fetchBond(id)); } catch (e) { setError(licErrorText(t, e, "lic_photo.load_failed")); }
  }, [id, t, adopt]);
  useEffect(() => { void load(); }, [load]);

  /**
   * A value the server refused in a box that is no longer on screen (the answer above it was
   * changed) would block saving with nothing marked. Empty it; true when that was the whole problem.
   */
  const emptyHidden = useCallback((e: unknown): boolean => {
    const refused = (e instanceof LicAddError ? e.fields ?? [] : []) as Field[];
    const hidden = refused.filter((k) => !shown.current.has(k));
    if (!hidden.length) return false;
    const blank: Vals = Object.fromEntries(hidden.map((k) => [k, ""]));
    Object.assign(dirty.current, blank);
    setVals((x) => ({ ...x, ...blank }));
    return hidden.length === refused.length;
  }, []);

  /** New entries only: send what was typed since the last time. */
  const flush = useCallback(async () => {
    const send = dirty.current;
    const target = current.current;
    if (!Object.keys(send).length || !target || target.status === "saved") return;
    dirty.current = {};
    setSaving("pending");
    try {
      const b = await patchBond(target.id, bodyOf(send));
      setBadFields([]);
      setBond(b);
      current.current = b;
      setSaving("saved");
    } catch (e) {
      dirty.current = { ...send, ...dirty.current };
      if (emptyHidden(e)) return flush();
      setSaving("failed");
      setBadFields(e instanceof LicAddError && e.fields?.length ? e.fields : Object.keys(send));
      toast({ title: licErrorText(t, e, "lic_photo.change_failed"), variant: "destructive" });
    }
  }, [t, emptyHidden]);

  function change(next: Vals) {
    setVals((x) => ({ ...x, ...next }));
    const b = current.current;
    Object.assign(dirty.current, next);
    if (b?.status === "saved") {
      for (const k of Object.keys(next) as Field[]) {
        if (asText((b as unknown as Record<string, unknown>)[k]) === plain(k, next[k]!)) delete dirty.current[k];
      }
      const count = Object.keys(dirty.current).length;
      if (count) UNSAVED.set(b.id, { ...dirty.current }); else UNSAVED.delete(b.id);
      setUnsaved({ count, kept: false });
      setBadFields((x) => x.filter((k) => !(k in next)));
      return;
    }
    setSaving("pending");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush(); }, 800);
  }

  // Leaving the page (Back, a link) within the typing pause: a new entry's last change is sent
  // anyway. A saved policy's changes stay in UNSAVED until the agent saves or undoes them.
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    const b = current.current;
    const send = dirty.current;
    if (b && b.status !== "saved" && Object.keys(send).length) void patchBond(b.id, bodyOf(send)).catch(() => {});
    dirty.current = {};
  }, []);
  // Closing the tab would lose them, so the browser asks first.
  useEffect(() => {
    if (!unsaved.count) return;
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unsaved.count]);

  /** Saved policy: every changed box in one go, or none of them. */
  async function saveChanges(): Promise<void> {
    if (!bond) return;
    setBusy(true);
    try {
      const b = await patchBond(bond.id, bodyOf(dirty.current));
      dirty.current = {};
      UNSAVED.delete(bond.id);
      toast({ title: t("lic_photo.saved_toast") });
      navigate(`/agent/lic/policy/${b.policyNo}`);
    } catch (e) {
      if (emptyHidden(e)) return saveChanges();
      setBadFields(e instanceof LicAddError && e.fields?.length ? e.fields : []);
      toast({ title: licErrorText(t, e, "lic_photo.change_failed"), variant: "destructive" });
      setBusy(false);
    }
  }
  function undoChanges() {
    if (!bond) return;
    UNSAVED.delete(bond.id);
    dirty.current = {};
    setBadFields([]);
    setUnsaved({ count: 0, kept: false });
    adopt(bond);
  }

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
      UNSAVED.delete(bond.id);
      toast({ title: bond.status === "saved" ? t("lic_photo.removed_saved") : t("lic_photo.discarded") });
      navigate("/agent/lic");
    } catch (e) {
      toast({ title: licErrorText(t, e, "lic_photo.remove_failed"), variant: "destructive" });
      setBusy(false);
    }
  }

  // Notes wait for a pause in typing, so "10" on the way to "100000" is not called unusual.
  const [settled, setSettled] = useState<Vals>({});
  useEffect(() => {
    const w = setTimeout(() => setSettled(vals), 700);
    return () => clearTimeout(w);
  }, [vals]);
  const notes = useMemo(() => {
    const f = factsOf(settled);
    const out: Partial<Record<Field, string>> = {};
    for (const [k, c] of Object.entries(checkBond(f as Parameters<typeof checkBond>[0]))) out[k as Field] = t(`lic_add.check_${c}`);
    for (const [k, c] of Object.entries(checkBenefits(f, todayLocalIso()))) out[k as Field] = t(`lic_pays.check_${c}`);
    return out;
  }, [settled, t]);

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

  const facts = factsOf(vals);
  const kind = bond.benefitsReady ? facts.benefitKind ?? null : null;
  const suggested = !kind ? suggestBenefitKind(facts.planNo as number | null) : null;
  const pension = kind === "pension";
  /** The box that says how long the whole term is: "regular" means premiums are paid for all of it. */
  const whole: Field = pension ? "defermentYears" : "term";
  const wholeYears = (v: string | undefined) => (Number(v) > 0 ? v! : "");

  function chooseHow(x: HowPaid) {
    setHow(x);
    const next: Vals = {};
    if (x === "single") next.mode = "S";
    else if (vals.mode === "S") next.mode = "";
    if (x === "regular") next.payingTerm = wholeYears(vals[whole]);
    if (x === "limited" && how === "regular") next.payingTerm = "";
    if (Object.keys(next).length) change(next);
  }
  function chooseKind(k: BenefitKind | "") {
    change({ benefitKind: k });
    // Regular means a different term on a pension, so the answer is worked out again.
    setHow(howPaid(factsOf({ ...vals, benefitKind: k })));
  }
  function set(k: Field, v: string) {
    if (k === "mode" && v === "S") setHow("single");
    change(how === "regular" && k === whole ? { [k]: v, payingTerm: wholeYears(v) } : { [k]: v });
  }

  /** What the sheet says for this field, if anything (for "Use this" and "matches" notes). */
  const sheetSays = (k: Field): { value: string; shown: string } | null => {
    if (!sheet) return null;
    if (k === "holderName" && sheet.holderName) return { value: sheet.holderName, shown: sheet.holderName };
    if (k === "planNo" && sheet.planNo) return { value: String(sheet.planNo), shown: String(sheet.planNo) };
    if (k === "mode" && sheet.mode) return { value: sheet.mode, shown: t(`lic.mode_${sheet.mode}`) };
    if (k === "premium" && sheet.premium) return { value: String(sheet.premium), shown: inr(sheet.premium, locale) };
    if (k === "commencement" && sheet.commencement) return { value: sheet.commencement, shown: dayText(sheet.commencement, locale) };
    return null;
  };

  const modes = (xs: string[]): [string, string][] => xs.map((x) => [x, t(`lic.mode_${x}`)]);
  const opts = (prefix: string, xs: readonly string[]): [string, string][] => xs.map((x) => [x, t(`lic_pays.${prefix}${x}`)]);
  const old = (key: BondField): Box => ({ key, kind: KIND_OF[key], ...(key === "mode" ? { options: modes(["Y", "H", "Q", "M", "S"]) } : {}) });
  const box = (key: BenefitField, extra: Partial<Box> = {}): Box => ({ key, kind: KIND_OF[key], label: `lic_pays.f_${key}`, ...extra });

  const first = [old("policyNo"), old("holderName"), old("planNo")];
  // "What does this policy pay?" not answered (or cannot be saved yet): the form as it always was.
  const rest = BOND_FIELDS.filter((k) => !["policyNo", "holderName", "planNo"].includes(k)).map(old);
  const paysOut = kind === "pension" || kind === "income" || kind === "money_back";
  const start = suggestFirstPayout(facts);

  const paidBoxes: Box[] = [
    { ...old("commencement") },
    how === "single" && pension ? { ...old("premium"), label: "lic_pays.f_purchasePrice", help: "lic_pays.h_purchasePrice" }
      : how === "single" ? { ...old("premium"), label: "lic_pays.f_singlePremium" } : old("premium"),
    ...(how === "single" ? [] : how ? [{ ...old("mode"), options: modes(["Y", "H", "Q", "M"]) }] : [old("mode")]),
    ...(how === "limited" || !how ? [old("payingTerm")] : []),
  ];
  const coverBoxes: Box[] = [
    old("sumAssured"), old("term"), kind === "cover_only" ? { ...old("maturity"), label: "lic_pays.f_coverEnds" } : old("maturity"),
    ...(kind === "cover_only" ? [] : [box("maturityKind", { options: opts("death_", ["exact", "at_least"]) })]),
    ...(kind !== "cover_only" && vals.maturityKind ? [box("maturityAmount")] : []),
  ];
  const payBoxes: Box[] = [
    ...(pension ? [box("defermentYears", { help: "lic_pays.h_defermentYears" })] : []),
    box("payoutAmount", { help: "lic_pays.h_payoutAmount" }),
    box("payoutEveryMonths", { options: opts("every_", PAYOUT_GAPS.map(String)) }),
    box("payoutStart"),
    box("payoutUntil", { options: opts("until_", ["life", "date"]) }),
    ...(vals.payoutUntil === "date" ? [box("payoutEnd")] : []),
    ...(pension ? [
      box("guaranteedYears", { help: "lic_pays.h_guaranteedYears" }),
      box("yearlyIncreasePct", { help: "lic_pays.h_yearlyIncreasePct" }),
      box("secondName", { help: "lic_pays.h_secondName" }),
      ...(vals.secondName || vals.secondShare ? [box("secondShare", { options: opts("share_", ["100", "50"]) })] : []),
    ] : []),
    ...(kind !== "money_back" ? [box("annuityOption", { help: "lic_pays.h_annuityOption" })] : []),
  ];
  const deathBoxes: Box[] = [
    box("deathKind", { options: opts("death_", ["exact", "at_least", "none"]), ...(pension ? { help: "lic_pays.h_deathKind_pension" } : {}) }),
    ...(vals.deathKind === "exact" || vals.deathKind === "at_least" ? [box("deathAmount")] : []),
  ];
  const accruedBoxes: Box[] = [
    box("accruedKind", { options: opts("accrued_", ["additions", "bonus", "income_left"]) }),
    ...(vals.accruedKind ? [box("accruedAmount"), box("accruedAsOf")] : []),
  ];
  const stateBoxes: Box[] = [
    box("policyState", { options: opts("state_", ["paid_up", "surrendered", "claimed"]) }),
    ...(vals.policyState ? [box("stateDate")] : []),
  ];

  const people = [old("dob"), old("nomineeName"), old("nomineeRelation")];
  shown.current = new Set<Field>([
    "benefitKind",
    ...[...first, ...(!kind ? rest : [
      ...paidBoxes, ...(pension ? [] : coverBoxes), ...(paysOut ? payBoxes : []), ...deathBoxes,
      ...(kind === "cover_only" ? [] : accruedBoxes), ...stateBoxes, ...people,
    ])].map((b) => b.key),
  ]);

  const boxRow = (f: Box) => {
    const mark = m[f.key] ?? {};
    const v = vals[f.key] ?? "";
    const s = sheetSays(f.key);
    const bad = badFields.includes(f.key);
    const required = f.key === "policyNo" || (f.key === "holderName" && nameNeeded);
    const amount = f.kind === "money" ? Number(plain(f.key, v)) : 0;
    let note: { text: string; tone: "green" | "red" | "grey" } | null = null;
    if (bad) note = { text: t("lic_photo.mark_invalid"), tone: "red" };
    else if (s && v !== "" && String(v) === s.value) note = { text: t("lic_photo.mark_matches_sheet"), tone: "green" };
    else if (mark.from === "excel" && v !== "") note = { text: t("lic_add.mark_excel"), tone: "grey" };
    else if (mark.from === "agent" && v !== "" && bond.source === "excel") note = { text: t("lic_add.mark_changed"), tone: "grey" };
    else if (required && v === "") note = { text: t("lic_photo.mark_fill"), tone: "red" };
    const tone = { green: "text-teal-800", red: "text-red-700", grey: "text-slate-600" };
    const blank = f.key === "policyState" ? t("lic_pays.state_running") : t("lic_photo.choose");
    return (
      <li key={f.key} className="py-4">
        <label htmlFor={`f-${f.key}`} className="text-sm font-bold text-slate-900">
          {t(f.label ?? `lic_photo.f_${f.key}`)}{required ? " *" : ""}
        </label>
        {f.help && <p id={`h-${f.key}`} className="mt-0.5 max-w-xl text-sm text-slate-600">{t(f.help)}</p>}
        <div className="md:max-w-md">
          {f.kind === "select" ? (
            <select id={`f-${f.key}`} value={v} onChange={(e) => set(f.key, e.target.value)} aria-describedby={f.help ? `h-${f.key}` : undefined}
              className={`mt-1.5 block min-h-[48px] w-full rounded-xl border bg-white px-3 text-base ${bad ? "border-red-400" : "border-slate-300"}`}>
              <option value="">{blank}</option>
              {f.options?.map(([x, words]) => <option key={x} value={x}>{words}</option>)}
            </select>
          ) : (
            <input id={`f-${f.key}`} value={v} onChange={(e) => set(f.key, e.target.value.trimStart())}
              type={f.kind === "date" ? "date" : "text"}
              inputMode={f.kind === "digits" || f.kind === "int" ? "numeric" : f.kind === "money" || f.kind === "percent" ? "decimal" : undefined}
              autoComplete="off"
              aria-invalid={bad || undefined}
              aria-describedby={f.help ? `h-${f.key}` : undefined}
              className={`mt-1.5 block min-h-[48px] w-full rounded-xl border bg-white px-3 text-base tabular-nums ${bad ? "border-red-400" : "border-slate-300"}`} />
          )}
        </div>
        {/* The amount as money, so a missing or extra zero is easy to see. */}
        {amount >= 1000 && <p className="mt-1 text-sm tabular-nums text-slate-700">{inr(amount, locale)}</p>}
        {note && <p className={`mt-1.5 text-sm font-semibold ${tone[note.tone]}`}>{note.text}</p>}
        {notes[f.key] && <p className="mt-1 text-sm text-amber-900">{notes[f.key]}</p>}
        {f.key === "planNo" && plan && <p className="mt-1 text-sm text-slate-700">{plan.name}</p>}
        {f.key === "holderName" && !nameNeeded && v === "" && (
          <p className="mt-1 text-sm text-slate-700">{t("lic_add.name_from_sheet")}</p>
        )}
        {f.key === "payoutStart" && start && v !== start && (
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-700">
            {t("lic_pays.h_payoutStart_suggest", { date: dayText(start, locale) })}
            <button type="button" onClick={() => set("payoutStart", start)}
              className="min-h-[44px] rounded-lg px-2 font-bold text-[#0F766E] underline">{t("lic_photo.use_sheet")}</button>
          </p>
        )}
        {s && String(v) !== s.value && (
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-700">
            {t("lic_photo.sheet_says", { value: s.shown })}
            <button type="button" onClick={() => set(f.key, s.value)}
              className="min-h-[44px] rounded-lg px-2 font-bold text-[#0F766E] underline">{t("lic_photo.use_sheet")}</button>
          </p>
        )}
      </li>
    );
  };
  const section = (title: string | null, boxes: Box[], top?: ReactNode) => (
    <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
      {title && <h2 className="text-lg font-bold text-slate-900">{t(title)}</h2>}
      {top}
      <ul className="divide-y divide-slate-100">{boxes.map(boxRow)}</ul>
    </section>
  );

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-24">
      <BackLink to={isSaved && bond.policyNo ? `/agent/lic/policy/${bond.policyNo}` : "/agent/lic"} label={t("lic_photo.back")} />
      <header>
        <p className="text-xs font-black uppercase tracking-widest text-amber-700">{eyebrow}</p>
        <h1 className="mt-1 text-3xl font-bold text-slate-900 font-['Playfair_Display']">{isSaved ? t("lic_photo.edit_title") : t("lic_add.add_title")}</h1>
        <p className="mt-2 max-w-2xl text-base text-slate-700">{isSaved ? t("lic_add.edit_sub") : t("lic_add.typed_sub")}</p>
        {!isSaved && (
          <p className="mt-2 text-sm text-slate-600" aria-live="polite">
            {saving === "pending" ? t("lic_photo.saving") : saving === "failed" ? t("lic_photo.save_change_failed") : t("lic_add.autosave", { days: 7 })}
          </p>
        )}
        {isSaved && unsaved.kept && unsaved.count > 0 && (
          <p role="status" className="mt-3 max-w-2xl rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-950">{t("lic_pays.unsaved_kept")}</p>
        )}
      </header>

      {section(null, first)}

      {bond.benefitsReady && (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
          <Choice name="pays" legend={t("lic_pays.q_pays")} sub={t("lic_pays.q_pays_sub")} value={kind ?? ""} onChange={(k) => chooseKind(k as BenefitKind)}
            options={BENEFIT_KINDS.map((k) => ({
              value: k, label: t(`lic_pays.kind_${k}`), sub: t(`lic_pays.kind_${k}_sub`),
              badge: suggested === k ? t("lic_pays.q_suggested") : undefined,
            }))} />
          {kind && (
            <button type="button" onClick={() => chooseKind("")} className="mt-3 min-h-[44px] rounded-lg px-2 text-sm font-bold text-[#0F766E] underline">{t("lic_pays.q_clear")}</button>
          )}
        </section>
      )}

      {!kind ? section(null, rest) : (
        <>
          {section("lic_pays.sec_paid", paidBoxes, (
            <div className="mt-3">
              <Choice name="paid" legend={t("lic_pays.q_paid")} value={how ?? ""} onChange={(x) => chooseHow(x as HowPaid)}
                options={(["single", "limited", "regular"] as const).map((x) => ({
                  value: x, label: t(x === "regular" && pension ? "lic_pays.paid_regular_pension" : `lic_pays.paid_${x}`),
                }))} />
            </div>
          ))}
          {!pension && section("lic_pays.sec_maturity", coverBoxes)}
          {paysOut && section("lic_pays.sec_pays", payBoxes)}
          {section("lic_pays.sec_death", deathBoxes)}
          {kind !== "cover_only" && section("lic_pays.sec_accrued", accruedBoxes)}
          {section("lic_pays.sec_state", stateBoxes)}
          {section("lic_pays.sec_people", people)}
        </>
      )}

      {confirmReplace !== null && (
        <section role="alertdialog" aria-labelledby="replace-q" className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <p id="replace-q" className="text-base font-bold text-amber-950">
            {confirmReplace ? t("lic_photo.replace_q", { date: dayText(confirmReplace, locale) }) : t("lic_add.replace_q_nodate")}
          </p>
          <p className="mt-2 text-base text-amber-950">{t("lic_sheet.ends_link")}</p>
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
          {isSaved && unsaved.count > 0 && (
            <>
              <button type="button" onClick={saveChanges} disabled={!canSave || busy}
                className="min-h-[48px] flex-1 rounded-xl bg-[#0F766E] px-6 text-base font-bold text-white hover:bg-[#0B5F59] disabled:cursor-not-allowed disabled:bg-slate-300 md:flex-none">
                {busy ? "…" : t("lic_pays.save_changes")}
              </button>
              <button type="button" onClick={undoChanges} disabled={busy}
                className="min-h-[48px] rounded-xl border border-slate-300 px-5 text-base font-bold text-slate-700 hover:bg-slate-50">{t("lic_pays.undo_changes")}</button>
            </>
          )}
          {isSaved && unsaved.count === 0 && bond.policyNo && (
            <button type="button" onClick={() => navigate(`/agent/lic/policy/${bond.policyNo}`)}
              className="min-h-[48px] flex-1 rounded-xl bg-[#0F766E] px-6 text-base font-bold text-white md:flex-none">{t("lic_photo.done")}</button>
          )}
          {confirmDiscard ? (
            <>
              <span className="text-sm text-slate-800">{!isSaved ? t("lic_photo.discard_q") : sheet ? t("lic_photo.remove_saved_q") : t("lic_add.remove_saved_nosheet_q")}{isSaved ? ` ${t("lic_sheet.ends_link")}` : ""}</span>
              <button type="button" onClick={discard} disabled={busy} className="min-h-[44px] rounded-xl bg-red-600 px-4 text-sm font-bold text-white">{t("lic_photo.yes_remove")}</button>
              <button type="button" onClick={() => setConfirmDiscard(false)} className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-sm font-bold text-slate-700">{t("common.cancel")}</button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirmDiscard(true)} className="min-h-[44px] rounded-xl px-4 text-sm font-bold text-slate-700 hover:bg-red-50 hover:text-red-700">
              {isSaved ? t("lic_photo.remove_saved") : t("lic_photo.discard")}
            </button>
          )}
          {isSaved && canSave && <p className="w-full text-sm text-slate-600" aria-live="polite">{unsaved.count > 0 ? t("lic_pays.unsaved") : t("lic_pays.all_saved")}</p>}
          {!canSave && (!isSaved || unsaved.count > 0) && <p className="w-full text-sm text-slate-600">{nameNeeded ? t("lic_add.save_needs") : t("lic_add.save_needs_no")}</p>}
        </div>
      </div>
    </div>
  );
}

/** One question with large answers to tap. Real radio buttons, so the keyboard and readers work. */
function Choice({ name, legend, sub, value, onChange, options }: {
  name: string; legend: string; sub?: string; value: string; onChange: (v: string) => void;
  options: { value: string; label: string; sub?: string; badge?: string }[];
}) {
  return (
    <fieldset>
      <legend className="text-lg font-bold text-slate-900">{legend}</legend>
      {sub && <p className="mt-1 text-sm text-slate-600">{sub}</p>}
      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
        {options.map((o) => (
          <label key={o.value}
            className={`flex min-h-[56px] cursor-pointer items-start gap-3 rounded-xl border-2 p-3.5 focus-within:ring-2 focus-within:ring-[#0D9488]/40 ${value === o.value ? "border-[#0F766E] bg-teal-50" : "border-slate-200 bg-white hover:border-slate-300"}`}>
            <input type="radio" name={`lic-${name}`} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)}
              className="mt-1 h-5 w-5 shrink-0 accent-[#0F766E]" />
            <span>
              <span className="block text-base font-bold text-slate-900">{o.label}</span>
              {o.sub && <span className="block text-sm text-slate-600">{o.sub}</span>}
              {o.badge && <span className="mt-1 block text-sm font-semibold text-[#0F766E]">{o.badge}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
