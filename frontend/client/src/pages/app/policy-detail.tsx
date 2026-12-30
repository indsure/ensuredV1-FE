import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { apiFetch } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { getApiBase } from "@/lib/queryClient";
import { PolicyAuditReport } from "@/components/PolicyAuditReport";
import { ConnectAgentDialog } from "@/components/app/ConnectAgentDialog";
import { AdvisorPromptSheet, advisorPromptAnsweredHere, saveAdvisorPromptAnswer } from "@/components/app/AdvisorPromptSheet";
import PolicyFactsheet from "@/components/app/PolicyFactsheet";
import ScanNotice, { isReadFromScan } from "@/components/ScanNotice";
import { isDataEntryType } from "@/lib/insuranceTypes";
import { validateForensicAuditReport } from "@shared/policy";
import { ArrowLeft, AlertCircle, Loader2, ShieldCheck, Download, PhoneCall } from "lucide-react";
import { useLanguage } from "@/i18n/LanguageContext";
import { useToast } from "@/hooks/use-toast";

type PolicyRow = {
  id: string;
  insurance_type: string;
  status: string;
  insurer: string | null;
  policy_name: string | null;
  nickname: string | null;
  filename: string | null;
  pdf_url: string | null;
  report_data: any | null;
  /** The OCR lane's output. Present for every data-entry type, never for health. */
  extracted_data: Record<string, any> | null;
  error_message: string | null;
  /* Identity for the downloaded PDF. The endpoint already returns these (it
     SELECTs *); the type simply never named them, so the page could not pass
     them on. */
  policyholder_name: string | null;
  created_at: string | null;
};

// Consumer report view. Reuses the full PolicyAuditReport renderer, with hideNav
// (no marketing chrome inside the app) and hideLeadCTA (the anonymous lead form
// is not for signed-in consumers). A signed-in consumer is asked once, plainly,
// whether they want a free call from an advisor who uses IndSure; nothing is
// shared unless they send the request, and the form says what goes with it.
// Plans: docs/plans/2026-12-14-consumer-advisor-connect.md, 2026-12-30-advisor-gets-report.md
type PromptState = { show: boolean; hasOpenRequest: boolean; fullName: string | null; phone: string | null };
export default function PolicyDetail({ id }: { id: string }) {
  const { t } = useLanguage();
  const [row, setRow] = useState<PolicyRow | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error" | "notfound">("loading");
  const [downloading, setDownloading] = useState(false);
  const { toast } = useToast();
  const [connectOpen, setConnectOpen] = useState(false);
  const [connectSource, setConnectSource] = useState<string>("report_header");
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [findings, setFindings] = useState(0);
  const [shared, setShared] = useState(false);

  const loadPrompt = useCallback(() => {
    apiFetch("/api/me/advisor-prompt")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setPrompt(d); })
      .catch(() => {});
  }, []);
  useEffect(() => { loadPrompt(); }, [loadPrompt]);

  // Can an advisor open this policy right now? "Private to your account" would be untrue then.
  useEffect(() => {
    let cancelled = false;
    setShared(false);
    apiFetch("/api/me/shared-policies")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled && d?.policyIds?.includes(id)) setShared(true); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [id]);

  function openConnectFrom(source: string) {
    setConnectSource(source);
    setConnectOpen(true);
  }

  async function downloadFile() {
    if (!row) return;
    setDownloading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`${getApiBase()}/api/me/policy/${row.id}/download`, {
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      });
      if (!res.ok) throw new Error("download failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = row.filename || "policy.pdf";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      // Same message as the portfolio list: a silent failure looked like a dead button.
      toast({ title: t("pf.download_failed"), description: t("pf.download_failed_d"), variant: "destructive" });
    } finally {
      setDownloading(false);
    }
  }

  useEffect(() => {
    document.title = t("pf.pd_doc_title");
    let cancelled = false;
    apiFetch(`/api/me/policy/${id}`)
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 404) { setState("notfound"); return; }
        if (!res.ok) { setState("error"); return; }
        const data = await res.json();
        setRow(data);
        setState("ready");
      })
      .catch(() => { if (!cancelled) setState("error"); });
    return () => { cancelled = true; };
  }, [id]);

  const report = row?.report_data;
  const fromScan = isReadFromScan(row?.report_data, row?.extracted_data);
  const hasValidReport = report && validateForensicAuditReport(report);
  /* A data-entry policy has no audit to validate. It is ready when the document
     was read and produced at least one field, and it is shown instead of the
     "report unavailable" message that used to greet the owner of a perfectly
     good motor policy. */
  const factsheet =
    state === "ready" &&
    !hasValidReport &&
    row?.status === "done" &&
    isDataEntryType(row?.insurance_type) &&
    !!row?.extracted_data &&
    Object.keys(row.extracted_data).length > 0;

  // Ask once the report is on screen and the person has had a moment with it.
  const reportShown = state === "ready" && (!!hasValidReport || factsheet);
  useEffect(() => {
    if (!reportShown || !prompt?.show || advisorPromptAnsweredHere()) return;
    const timer = window.setTimeout(() => setSheetOpen(true), 4000);
    return () => window.clearTimeout(timer);
  }, [reportShown, prompt?.show]);

  const advisorConnect = useMemo(() => ({
    onAsk: () => openConnectFrom("report_questions"),
    onFindings: setFindings,
    hasOpenRequest: !!prompt?.hasOpenRequest,
  }), [prompt?.hasOpenRequest]);

  return (
    <div className="min-h-screen bg-[var(--color-cream-main)]">
      {/* App chrome — light bar matching the portfolio shell */}
      <header className="border-b border-[var(--color-border-light)] bg-white/80 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-5xl mx-auto px-6 py-4 flex items-center justify-between">
          <Link href="/app">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-navy-900)] transition-colors cursor-pointer">
              <ArrowLeft className="w-4 h-4" /> {t("pf.pd_back")}
            </span>
          </Link>
          <div className="flex items-center gap-4">
            {row?.pdf_url && (
              <button
                onClick={downloadFile}
                disabled={downloading}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-teal-600)] transition-colors disabled:opacity-50"
              >
                {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                <span className="hidden sm:inline">{t("pf.c_download")}</span>
              </button>
            )}
            <button
              onClick={() => openConnectFrom("report_header")}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--color-teal-600)] hover:text-[var(--color-teal-400)] transition-colors"
            >
              <PhoneCall className="w-4 h-4" /> <span className="hidden sm:inline">{t("pf.talk_advisor")}</span>
            </button>
            <span className="hidden md:inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-text-muted)]">
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--color-teal-600)]" /> {t(shared ? "pf.pd_shared" : "pf.pd_private")}
            </span>
          </div>
        </div>
      </header>

      <ConnectAgentDialog
        open={connectOpen}
        onOpenChange={setConnectOpen}
        defaultTopic="review"
        defaultName={prompt?.fullName ?? null}
        defaultPhone={prompt?.phone ?? null}
        source={connectSource}
        city={(report as any)?.identity?.city ?? null}
        policyId={id}
        policies={row && (reportShown || row.status === "pending" || row.status === "processing") ? [row] : []}
        onSubmitted={(sharedId) => {
          if (sharedId === id) setShared(true);
          setPrompt((p) => (p ? { ...p, show: false, hasOpenRequest: true } : p));
        }}
        onClosedWithoutSend={() => {
          // Only the sheet's "Yes" counts a closed form as "later"; the header
          // button and the card are the person's own idea, not an answer.
          if (connectSource === "report_prompt") saveAdvisorPromptAnswer("later");
        }}
      />

      <AdvisorPromptSheet
        open={sheetOpen}
        findings={findings}
        onYes={() => { setSheetOpen(false); setPrompt((p) => (p ? { ...p, show: false } : p)); openConnectFrom("report_prompt"); }}
        onDone={() => { setSheetOpen(false); setPrompt((p) => (p ? { ...p, show: false } : p)); }}
      />

      {state === "loading" && (
        <div className="max-w-5xl mx-auto px-6 py-14 sm:py-20 lg:py-24 flex flex-col items-center text-center">
          <Loader2 className="w-8 h-8 text-[var(--color-teal-600)] animate-spin" />
          <p className="mt-4 text-sm text-slate-500">{t("pf.pd_loading")}</p>
        </div>
      )}

      {state === "ready" && hasValidReport && (
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6">
          {row?.nickname && (
            <span className="inline-block ml-2 mb-2 py-1 px-3 rounded-full text-[11px] font-mono uppercase tracking-widest text-[var(--color-teal-600)] bg-[var(--color-teal-600)]/10">
              {row.nickname}
            </span>
          )}
          {/* The downloaded PDF needs to say which policy it is about.
              The report payload itself carries no insurer, plan name or
              policyholder: the row wrapping it does, and this page was passing
              none of it, so a customer who downloaded their own audit got an
              anonymous document. The agent report and the shared report both
              pass this; the consumer one was the last surface that did not.

              policy_name only, never a suggested name. Since the provenance
              change, policy_name holds a name actually read from the document,
              and a guess must not be printed as the policy's name in a record
              somebody keeps. */}
          {fromScan && <ScanNotice className="mb-4" />}
          <PolicyAuditReport
            data={report as any}
            hideNav
            hideLeadCTA
            advisorConnect={advisorConnect}
            pdfMeta={{
              insurer: row?.insurer ?? undefined,
              policyName: row?.policy_name ?? undefined,
              policyholderName: row?.policyholder_name ?? undefined,
              sourceFilename: row?.filename ?? undefined,
              generatedAt: row?.created_at ?? undefined,
            }}
          />
        </div>
      )}

      {factsheet && (
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6">
          {row?.nickname && (
            <span className="inline-block ml-2 mb-2 py-1 px-3 rounded-full text-[11px] font-mono uppercase tracking-widest text-[var(--color-teal-600)] bg-[var(--color-teal-600)]/10">
              {row.nickname}
            </span>
          )}
          {fromScan && <ScanNotice className="mb-4" />}
          <PolicyFactsheet insuranceType={row!.insurance_type} data={row!.extracted_data} />
        </div>
      )}

      {((state === "ready" && !hasValidReport && !factsheet) || state === "error" || state === "notfound") && (
        <div className="max-w-2xl mx-auto px-6 py-12 sm:py-16 lg:py-20 text-center">
          <div className="inline-flex p-4 bg-amber-50 rounded-full mb-6 text-amber-600 border border-amber-100">
            <AlertCircle className="w-7 h-7" />
          </div>
          <h2 className="text-2xl font-serif font-bold text-slate-900 mb-3">
            {state === "notfound" ? t("pf.pd_notfound") : t("pf.pd_unavailable")}
          </h2>
          <p className="text-slate-500 mb-8 max-w-md mx-auto">
            {state === "notfound"
              ? t("pf.pd_notfound_d")
              : row?.status === "error"
                ? (row.error_message || t("pf.pd_cant_read"))
                : row?.status === "processing" || row?.status === "pending"
                  ? t("pf.pd_still")
                  : t("pf.pd_missing")}
          </p>
          <Link href="/app">
            <span className="inline-flex items-center gap-1.5 px-6 py-3 rounded-xl bg-[var(--color-cta)] text-white font-bold hover:bg-[var(--color-cta-hover)] transition-colors cursor-pointer">
              <ArrowLeft className="w-4 h-4" /> {t("pf.pd_back")}
            </span>
          </Link>
        </div>
      )}
    </div>
  );
}
