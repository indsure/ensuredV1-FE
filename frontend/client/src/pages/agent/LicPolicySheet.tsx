import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "wouter";
import { Copy, Download, ExternalLink, Loader2, MessageCircle, Minus, Plus } from "lucide-react";

import { useAgent } from "@/context/AgentContext";
import { useLanguage } from "@/i18n/LanguageContext";
import { getTranslator, loadLocale, type Locale } from "@/i18n";
import { BackLink } from "@/components/agent/BackLink";
import { InlineErrorState } from "@/components/agent/InlineErrorState";
import LicAutoPanel from "@/components/agent/LicAutoPanel";
import LicSheetView from "@/components/LicSheetView";
import { toast } from "@/hooks/use-toast";
import { dayText, fetchLicPolicy, niceName, type LicPolicyDetail } from "@/lib/lic";
import { autoInput, autoStart, autoValues, type AutoTyped } from "@shared/licAutoStart";
import { AlreadySavedError, LicAddError, LicDemoError, licErrorText, patchBond, saveBond, startTypedBond } from "@/lib/licBonds";
import { fetchShareLink, saveShareLink, shareUrl, stopShareLink, type LicShareLink } from "@/lib/licSheet";
import { isPlaygroundMode } from "@/lib/playground/mode";
import { buildPdfBrand, fileStem, myAdvisorIdentity } from "@/lib/pdfBrand";
import { firstNameGuess, licSheet } from "@shared/licIllustration";

// The illustrator for a client's own policy (docs/plans/2026-12-21-lic-pension-illustrator.md,
// section 5): the page itself with a "lives till" slider, a PDF, and a link for the client.

const BTN = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 text-base font-bold disabled:opacity-60";
const PLAIN = `${BTN} border border-slate-300 bg-white text-slate-900 hover:bg-slate-50`;
const STEP = "inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-900 hover:bg-slate-50 disabled:opacity-60";
const MAIN = `${BTN} bg-[#0F766E] text-white hover:bg-[#0B5F59]`;
const KNOWN = ["DEMO", "BAD_NAME", "NEEDS_UPGRADE"];

export default function LicPolicySheet() {
  const { policyNo = "" } = useParams<{ policyNo: string }>();
  const { t, locale } = useLanguage();
  const { agent } = useAgent();
  const [data, setData] = useState<LicPolicyDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [till, setTill] = useState<number | null>(null);
  const [lang, setLang] = useState<Locale>(locale);
  const [langReady, setLangReady] = useState<Locale>(locale);
  const [link, setLink] = useState<LicShareLink | null>(null);
  const [ready, setReady] = useState(true);
  const [busy, setBusy] = useState<"save" | "stop" | "pdf" | "details" | null>(null);
  const [typed, setTyped] = useState<AutoTyped | null>(null);
  const [asking, setAsking] = useState(false);
  const [advisor, setAdvisor] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const d = await fetchLicPolicy(policyNo);
      // The link's own choices win, so the page opens showing what the client was sent.
      const s = d.bond ? await fetchShareLink(d.bond.id).catch(() => ({ link: null, ready: false })) : { link: null, ready: true };
      setLink(s.link);
      setReady(s.ready);
      setName(s.link?.showName ?? niceName(firstNameGuess(d.bond?.holderName ?? autoStart(d)?.holderName ?? "")));
      setTyped(autoStart(d)?.typed ?? null);
      setTill(s.link?.livesTill ?? null);
      if (s.link) setLang(s.link.lang);
      setData(d);
    } catch (e: any) {
      setError(e?.message || t("lic.load_failed"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [policyNo]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { let live = true; void loadLocale(lang).catch(() => {}).then(() => { if (live) setLangReady(lang); }); return () => { live = false; }; }, [lang]);
  useEffect(() => {
    let live = true;
    myAdvisorIdentity(agent).then((a) => { if (live) setAdvisor(a?.name ?? null); }).catch(() => {});
    return () => { live = false; };
  }, [agent?.agentId]);

  const auto = useMemo(() => (data ? autoStart(data) : null), [data]);

  const back = <BackLink to={`/agent/lic/policy/${policyNo}`} label={t("lic_sheet.back")} />;
  if (error) return <div className="space-y-6">{back}<InlineErrorState message={error} onRetry={load} /></div>;
  if (!data) return <div className="space-y-6">{back}<div className="h-64 animate-pulse rounded-2xl bg-slate-100" /></div>;

  const bond = data.bond ?? null;
  const shown = name.trim() || niceName(firstNameGuess(bond?.holderName ?? auto?.holderName ?? ""));
  const from = auto && typed ? autoInput(auto, typed) : bond;
  const made = from ? licSheet(from, data.today, { name: shown, till }) : null;
  const dirty = !!auto && !!typed && (!bond || bond.benefitKind !== "income" || JSON.stringify(typed) !== JSON.stringify(auto.typed));

  const fail = (e: unknown) => {
    const code = e instanceof LicAddError ? e.code : "";
    toast({ variant: "destructive", title: t(KNOWN.includes(code) ? `lic_sheet.err_${code}` : "lic_sheet.err_other") });
  };
  /** Saves what was typed and gives the saved policy's id: the client's link is drawn from it. */
  async function saveDetails(): Promise<string> {
    if (!auto || !typed || !dirty) return bond!.id;
    if (isPlaygroundMode()) throw new LicDemoError();
    const values = autoValues(auto, typed);
    let id = bond?.id;
    if (id) await patchBond(id, values);
    else {
      const draft = await startTypedBond(policyNo);
      await patchBond(draft.id, values);
      id = (await saveBond(draft.id)).id;
    }
    // Read back, so the page now shows exactly what was saved.
    const d = await fetchLicPolicy(policyNo);
    setData(d);
    setTyped(autoStart(d)?.typed ?? null);
    return id;
  }
  async function saveTyped() {
    setBusy("details");
    try {
      await saveDetails();
      toast({ title: t("lic_sheet.auto_saved") });
    } catch (e) {
      // Saved from another tab meanwhile: show that, never write over it.
      if (e instanceof AlreadySavedError) { toast({ variant: "destructive", title: t("lic_sheet.auto_already") }); void load(); }
      else toast({ variant: "destructive", title: licErrorText(t, e, "lic_sheet.err_other") });
    } finally { setBusy(null); }
  }
  const panel = auto && typed
    ? <LicAutoPanel start={auto} value={typed} onChange={setTyped} dirty={dirty} canSave={!!made?.sheet} saving={busy === "details"} onSave={() => void saveTyped()} />
    : null;
  if (!made?.sheet && panel && made?.reason === "missing") {
    return <div className="space-y-6 pb-10">{back}{panel}<p className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-lg text-slate-700">{t("lic_sheet.auto_wait")}</p></div>;
  }
  if (!made?.sheet) {
    return (
      <div className="space-y-6">
        {back}
        <section className="rounded-2xl border border-slate-200 bg-white p-7">
          <h1 className="text-2xl font-bold text-slate-900">{t("lic_sheet.no_title")}</h1>
          <p className="mt-2 text-lg text-slate-700">{t(made && !made.sheet ? `lic_sheet.no_${made.reason}` : "lic_sheet.no_bond")}</p>
          <Link href={made && !made.sheet && made.reason === "missing" && bond ? `/agent/lic/check/${bond.id}` : `/agent/lic/policy/${policyNo}`} className={`mt-5 ${MAIN}`}>
            {t(made && !made.sheet && made.reason === "missing" ? "lic_add.add_details_button" : "lic_sheet.no_button")}
          </Link>
        </section>
      </div>
    );
  }
  const sheet = made.sheet;
  const value = sheet.till?.value ?? null;
  const changed = !!link && (dirty || link.showName !== name.trim() || link.lang !== lang || link.livesTill !== value);

  async function save() {
    setBusy("save");
    try {
      const had = !!link;
      const l = await saveShareLink(await saveDetails(), { name: name.trim(), livesTill: value, lang });
      setLink(l);
      setName(l.showName);
      toast({ title: t(had ? "lic_sheet.link_updated" : "lic_sheet.link_made") });
    } catch (e) { fail(e); } finally { setBusy(null); }
  }
  async function stop() {
    setBusy("stop");
    try {
      await stopShareLink(bond!.id);
      setLink(null);
      setAsking(false);
      toast({ title: t("lic_sheet.stopped") });
    } catch (e) { fail(e); } finally { setBusy(null); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(shareUrl(link!.id)); toast({ title: t("lic_sheet.copied") }); }
    catch { toast({ variant: "destructive", title: t("lic_sheet.copy_failed") }); }
  }
  async function downloadPdf() {
    setBusy("pdf");
    try {
      const [{ pdf }, { LicSheetPDF }, { registerPdfFonts }] = await Promise.all([
        import("@react-pdf/renderer"), import("@/components/LicSheetPDF"), import("@/components/PolicyPDFDocument"),
      ]);
      registerPdfFonts();
      const brand = await myAdvisorIdentity(agent).then(buildPdfBrand).catch(() => null);
      const url = URL.createObjectURL(await pdf(<LicSheetPDF sheet={sheet} brand={brand} />).toBlob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `${fileStem(sheet.name, "client")}_lic_policy.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      console.error("LIC page download failed:", e);
      toast({ variant: "destructive", title: t("lic_sheet.pdf_failed") });
    } finally { setBusy(null); }
  }

  const tl = sheet.till;
  const step = (d: number) => tl && setTill(Math.min(tl.max, Math.max(tl.min, tl.value + d)));
  const slider = tl && tl.max > tl.min ? (
    <div className="flex items-center gap-3">
      <button type="button" aria-label={t("lic_sheet.less")} onClick={() => step(-1)} disabled={tl.value <= tl.min} className={STEP}><Minus className="h-5 w-5" /></button>
      <span className="text-base font-semibold tabular-nums text-slate-700">{tl.min}</span>
      <input type="range" min={tl.min} max={tl.max} step={1} value={tl.value} onChange={(e) => setTill(Number(e.target.value))}
        aria-label={t(tl.by === "age" ? "lic_sheet.till_slider_age" : "lic_sheet.till_slider_year")} className="h-12 min-w-0 flex-1 cursor-pointer accent-[#0F766E]" />
      <span className="text-base font-semibold tabular-nums text-slate-700">{tl.max}</span>
      <button type="button" aria-label={t("lic_sheet.more")} onClick={() => step(1)} disabled={tl.value >= tl.max} className={STEP}><Plus className="h-5 w-5" /></button>
    </div>
  ) : null;
  const tr = getTranslator(langReady);

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {back}
        <button type="button" onClick={() => void downloadPdf()} disabled={busy !== null} className={PLAIN}>
          {busy === "pdf" ? <Loader2 className="h-5 w-5 animate-spin" /> : <Download className="h-5 w-5" />}
          {t(busy === "pdf" ? "lic_sheet.downloading" : "lic_sheet.download")}
        </button>
      </div>

      {panel}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_360px] xl:items-start">
        <div lang={langReady} className="min-w-0"><LicSheetView sheet={sheet} t={tr} locale={langReady} advisor={advisor} slider={slider} /></div>

        <section aria-labelledby="lic-share" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 xl:sticky xl:top-6">
          <div>
            <h2 id="lic-share" className="text-xl font-bold text-slate-900">{t("lic_sheet.share_title")}</h2>
            <p className="mt-1 text-base text-slate-700">{t("lic_sheet.share_sub")}</p>
          </div>
          <label className="block text-base font-bold text-slate-900">
            {t("lic_sheet.name_label")}
            <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className="mt-1 block min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base font-normal" />
          </label>
          <div role="group" aria-labelledby="lic-share-lang">
            <p id="lic-share-lang" className="text-base font-bold text-slate-900">{t("lic_sheet.lang_label")}</p>
            <div className="mt-1 flex gap-2">
              {(["en", "hi"] as const).map((l) => (
                <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)}
                  className={`${BTN} flex-1 border ${lang === l ? "border-[#0F766E] bg-teal-50 text-teal-900" : "border-slate-300 bg-white text-slate-800"}`}>
                  {l === "en" ? "English" : "हिंदी"}
                </button>
              ))}
            </div>
          </div>

          {!ready ? <p className="text-base text-slate-700">{t("lic_sheet.not_ready")}</p> : (
            <>
              {changed && <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-base text-amber-950">{t("lic_sheet.link_changed")}</p>}
              {(!link || changed) && (
                <button type="button" onClick={() => void save()} disabled={busy !== null || !name.trim()} className={`${MAIN} w-full`}>
                  {busy === "save" && <Loader2 className="h-5 w-5 animate-spin" />}{t(link ? "lic_sheet.link_update" : "lic_sheet.link_make")}
                </button>
              )}
              {link && (
                <div className="space-y-3">
                  <p className="select-all break-all rounded-xl bg-slate-50 px-3 py-2 text-base text-slate-800">{shareUrl(link.id)}</p>
                  {!changed && (
                    <a href={`https://wa.me/?text=${encodeURIComponent(getTranslator(link.lang)("lic_sheet.wa_text", { name: link.showName, url: shareUrl(link.id) }))}`}
                      target="_blank" rel="noopener noreferrer" className={`${MAIN} w-full`}><MessageCircle className="h-5 w-5" />{t("lic_sheet.wa")}</a>
                  )}
                  <button type="button" onClick={() => void copy()} className={`${PLAIN} w-full`}><Copy className="h-5 w-5" />{t("lic_sheet.copy")}</button>
                  <a href={shareUrl(link.id)} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-2 text-base font-bold text-[#0F766E] underline"><ExternalLink className="h-4 w-4" />{t("lic_sheet.open_link")}</a>
                  <p className="text-base text-slate-700">{t("lic_sheet.link_until", { date: dayText(link.expiresOn, locale) })}</p>
                  {asking ? (
                    <div className="rounded-xl border border-red-200 bg-red-50 p-3">
                      <p className="text-base text-red-950">{t("lic_sheet.stop_q")}</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" onClick={() => void stop()} disabled={busy !== null} className={`${BTN} bg-red-700 text-white hover:bg-red-800`}>{t("lic_sheet.stop_yes")}</button>
                        <button type="button" onClick={() => setAsking(false)} className={PLAIN}>{t("lic_sheet.stop_no")}</button>
                      </div>
                    </div>
                  ) : <button type="button" onClick={() => setAsking(true)} className="min-h-11 text-base font-bold text-red-800 underline">{t("lic_sheet.stop")}</button>}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
