import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { format } from "date-fns";
import { FileText, Loader2 } from "lucide-react";

import { formatINRShort, parseSumInsured } from "@/components/app/portfolio-utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { dateLocale } from "@/i18n";
import { useLanguage } from "@/i18n/LanguageContext";
import { advisorFindingsOf, getRiskItems } from "@/lib/advisorFindings";
import { fetchLeadReport, type LeadRequest, type LeadSharedReport } from "@/lib/leadRequests";
import type { Lead } from "@/lib/leads";
import { gapTopics } from "@shared/advisorPrompt";
import { validateForensicAuditReport } from "@shared/policy";

/** On the page of a lead who asked through IndSure: what they said, and the report they sent along. */
export function LeadRequestCard({ lead, request }: { lead: Lead; request: LeadRequest }) {
  const { t, locale } = useLanguage();
  const [, setLocation] = useLocation();
  // undefined: loading. null: it ended between the two calls.
  const [report, setReport] = useState<LeadSharedReport | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  // `request` is a new object after every refresh, so Refresh asks for the report again too.
  useEffect(() => {
    if (request.report !== "shared") return;
    let cancelled = false;
    setReport(undefined);
    setFailed(false);
    fetchLeadReport(lead.id)
      .then((r) => { if (!cancelled) setReport(r); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [lead.id, request]);

  const state = request.report === "shared" && report === null ? "ended" : request.report;
  const first = lead.name.trim().split(/\s+/)[0];
  // Topic names only, worked out the same way as on the report itself.
  const topics = report?.kind === "audit" && validateForensicAuditReport(report.report_data)
    ? gapTopics(advisorFindingsOf(report.report_data, getRiskItems(report.report_data, t)))
    : [];
  const cover = report ? parseSumInsured(report.sum_insured == null ? null : String(report.sum_insured)) : null;
  const facts: Array<[string, string]> = !report ? [] : ([
    ["policy", [report.insurer, report.policy_name].filter(Boolean).join(", ")],
    ["cover", cover ? formatINRShort(cover) : ""],
    ["score", report.score != null ? t("lead_req.score_of", { n: report.score }) : ""],
    ["renews", report.renewal_date ? format(new Date(report.renewal_date), "d MMM yyyy", { locale: dateLocale(locale) }) : ""],
  ] as Array<[string, string]>).filter(([, v]) => v);

  return (
    <Card className="border-slate-100 shadow-sm">
      <CardContent className="space-y-6 p-6">
        <section aria-labelledby="lr-what">
          <h2 id="lr-what" className="text-lg font-bold text-slate-900">{t("lead_req.what_h")}</h2>
          <p className="mt-2 whitespace-pre-line break-words text-base text-slate-700">
            {request.message ? `“${request.message}”` : t("lead_req.no_message")}
          </p>
          <p className="mt-1 text-sm text-slate-500">
            {t("lead_req.asked", { when: format(new Date(request.asked_at), "d MMM, h:mm a", { locale: dateLocale(locale) }) })}
          </p>
        </section>

        {state && (
          <section aria-labelledby="lr-report" className="border-t border-slate-100 pt-6">
            <h2 id="lr-report" className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <FileText className="h-5 w-5 text-[#0D9488]" aria-hidden="true" />
              {t(report?.kind === "data_entry" ? "lead_req.summary_h" : "lead_req.report_h")}
            </h2>
            {state !== "shared" ? (
              <p className="mt-2 text-base text-slate-600">{t(`lead_req.${state}`, { name: first })}</p>
            ) : failed ? (
              <p role="alert" className="mt-2 text-base text-red-700">{t("lead_req.load_failed")}</p>
            ) : !report ? (
              <p className="mt-2 flex items-center gap-2 text-base text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t("lead_req.loading")}
              </p>
            ) : (
              <>
                <dl className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {facts.map(([k, v]) => (
                    <div key={k} className="min-w-0">
                      <dt className="text-sm text-slate-500">{t(`lead_req.${k}`)}</dt>
                      <dd className="break-words text-base font-bold text-slate-900">{v}</dd>
                    </div>
                  ))}
                </dl>
                {topics.length > 0 && (
                  <div className="mt-5">
                    <h3 className="text-sm font-bold text-slate-700">{t("lead_req.topics")}</h3>
                    <ul className="mt-2 flex flex-wrap gap-2">
                      {topics.map((k) => (
                        <li key={k} className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-sm font-semibold text-amber-900">
                          {t(`advquestions.topic_${k}`)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <Button onClick={() => setLocation(`/agent/leads/${lead.id}/report`)} className="mt-5 min-h-11 w-full bg-[#0D9488] text-base text-white hover:bg-[#0f766e] sm:w-auto">
                  <FileText className="mr-2 h-4 w-4" aria-hidden="true" /> {t(report.kind === "data_entry" ? "lead_req.view_summary" : "lead_req.view_report")}
                </Button>
                <p className="mt-3 text-sm text-slate-500">{t("lead_req.care", { name: first })}</p>
              </>
            )}
          </section>
        )}
      </CardContent>
    </Card>
  );
}
