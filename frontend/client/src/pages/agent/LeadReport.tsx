import { useCallback, useEffect, useState } from "react";
import { useParams } from "wouter";
import { Loader2 } from "lucide-react";

import { BackLink } from "@/components/agent/BackLink";
import { InlineErrorState } from "@/components/agent/InlineErrorState";
import { PolicyAuditReport } from "@/components/PolicyAuditReport";
import ScanNotice from "@/components/ScanNotice";
import SharedPolicySummary from "@/components/SharedPolicySummary";
import { useAgent } from "@/context/AgentContext";
import { useLanguage } from "@/i18n/LanguageContext";
import { fetchLeadReport, type LeadSharedReport } from "@/lib/leadRequests";
import { fetchLead } from "@/lib/leads";
import { validateForensicAuditReport } from "@shared/policy";

/**
 * The report a person sent along when they asked for an advisor (/agent/leads/:id/report).
 * Read live every time, so it stops opening the moment they cancel. No download: a saved file could
 * not be taken back. hideLeadCTA keeps IndSure's own "get a call" form off the advisor's screen.
 * Plan: docs/plans/2026-12-30-advisor-gets-report.md
 */
export default function LeadReport() {
  const { id } = useParams<{ id: string }>();
  const { agent } = useAgent();
  const { t } = useLanguage();
  const [report, setReport] = useState<LeadSharedReport | null>(null);
  const [name, setName] = useState("");
  const [state, setState] = useState<"loading" | "ready" | "gone" | "error">("loading");

  const load = useCallback(async () => {
    if (!id || !agent?.agentId) return;
    setState("loading");
    try {
      const [r, lead] = await Promise.all([fetchLeadReport(id), fetchLead(agent.agentId, id).catch(() => null)]);
      setReport(r);
      setName(lead?.name ?? "");
      setState(!r || (r.kind === "audit" && !validateForensicAuditReport(r.report_data)) ? "gone" : "ready");
    } catch {
      setState("error");
    }
  }, [id, agent?.agentId]);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="space-y-5 pb-8">
      <BackLink to={`/agent/leads/${id}`} label={t("lead_req.back")} />
      {state === "loading" && (
        <p className="flex items-center justify-center gap-2 py-16 text-base text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> {t("lead_req.loading")}
        </p>
      )}
      {state === "error" && <InlineErrorState message={t("lead_req.load_failed")} onRetry={load} />}
      {state === "gone" && <p className="rounded-2xl border border-slate-100 bg-white p-8 text-center text-base text-slate-600">{t("lead_req.ended")}</p>}
      {state === "ready" && report && (
        <>
          {name && (
            <div>
              <h1 className="font-['Playfair_Display'] text-3xl font-bold text-slate-900">{t("lead_req.page_title", { name })}</h1>
              <p className="mt-2 text-sm text-slate-500">{t("lead_req.care", { name: name.trim().split(/\s+/)[0] })}</p>
            </div>
          )}
          {report.from_scan && <ScanNotice />}
          {report.kind === "audit" ? (
            <PolicyAuditReport data={report.report_data} hideNav hideLeadCTA hideDownload />
          ) : (
            <SharedPolicySummary
              insuranceType={report.insurance_type}
              fields={report.fields}
              addOns={report.add_ons}
              insurer={report.insurer}
              policyName={report.policy_name}
              policyholderName={report.policyholder_name}
              createdAt={report.created_at}
              byHand={report.by_hand}
            />
          )}
        </>
      )}
    </div>
  );
}
