/**
 * Earnings (/agent/earnings, migration 051): what the advisor earned, what came in, what is still
 * to come and what they owe partners. Three tabs: Overview, Partners (and one partner), My rates.
 * Entirely manual. Shown only when the server says it is on for this advisor.
 *
 * The book is read once per visit (and again after a save); every number on these screens is
 * worked out in the browser by shared/commission.ts, the module the server checks writes with.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { Download, Loader2, Printer } from "lucide-react";

import EarningsOverview from "@/components/agent/earnings/Overview";
import EarningsPartners from "@/components/agent/earnings/Partners";
import EarningsRates from "@/components/agent/earnings/Rates";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { useLanguage } from "@/i18n/LanguageContext";
import { useBrokerList } from "@/lib/brokers";
import { exportEarnings, fetchEarnings, useEarningsFeature, type EarnCtx, type EarningsBook } from "@/lib/earnings";
import { typeLabel } from "@/lib/insuranceTypes";
import { allCommissions } from "@shared/commission";

const TABS = [
  { key: "overview", href: "/agent/earnings", label: "earn.tab_overview" },
  { key: "partners", href: "/agent/earnings/partners", label: "earn.tab_partners" },
  { key: "rates", href: "/agent/earnings/rates", label: "earn.tab_rates" },
] as const;

// Only while an Earnings screen is open: printing leaves out the menu, filters and buttons.
const PRINT_CSS = `@media print {
  aside, header, nav, [data-no-print] { display: none !important; }
  main { padding: 0 !important; margin: 0 !important; }
  body { background: #fff !important; }
}`;

export default function Earnings() {
  const { t } = useLanguage();
  const on = useEarningsFeature();
  const [location] = useLocation();
  const tab = location.startsWith("/agent/earnings/partners") ? "partners" : location.startsWith("/agent/earnings/rates") ? "rates" : "overview";
  const partnerId = /^\/agent\/earnings\/partners\/([^/?#]+)/.exec(location)?.[1] ?? null;
  const { list, reload: reloadBrokers } = useBrokerList(on === true);
  const [book, setBook] = useState<EarningsBook | null>(null);
  const [failed, setFailed] = useState(false);
  const [exporting, setExporting] = useState(false);

  const reload = useCallback(async () => {
    try {
      setBook(await fetchEarnings());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { if (on) void reload(); }, [on, reload]);

  const all = useMemo(() => (book ? allCommissions(book) : []), [book]);
  const brokerNames = useMemo(() => new Map((list?.brokers ?? []).map((b) => [b.id, b.name])), [list]);
  const partnerNames = useMemo(() => new Map((book?.partners ?? []).map((p) => [p.id, p.name])), [book]);
  const ctx: EarnCtx | null = book ? { book, all, brokerNames, partnerNames, brokerList: list, reloadBrokers, reload } : null;

  async function download() {
    if (!book) return;
    setExporting(true);
    try {
      await exportEarnings({ all, partners: book.partnerDetails, brokerNames, typeName: typeLabel, t });
    } catch {
      toast({ variant: "destructive", title: t("earn.export_failed") });
    } finally {
      setExporting(false);
    }
  }

  if (on === null) return <p className="text-base text-slate-600"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />{t("earn.loading")}</p>;
  if (!on) return <p className="text-base text-slate-700">{t("broker.off")}</p>;

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-10">
      <style>{PRINT_CSS}</style>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-['Playfair_Display'] text-3xl font-bold text-slate-900">{t("earn.title")}</h1>
          <p className="mt-1 text-base text-slate-600">{t("earn.subtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-2" data-no-print>
          <Button variant="outline" className="min-h-11 border-slate-300 bg-white text-base" disabled={!book || exporting} onClick={() => void download()}>
            {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}{t("earn.download")}
          </Button>
          <Button variant="outline" className="min-h-11 border-slate-300 bg-white text-base" disabled={!book} onClick={() => window.print()}>
            <Printer className="mr-2 h-4 w-4" />{t("earn.print")}
          </Button>
        </div>
      </div>

      <nav aria-label={t("earn.title")} className="flex gap-1 overflow-x-auto border-b border-slate-200" data-no-print>
        {TABS.map((x) => (
          <Link key={x.key} href={x.href}
            aria-current={tab === x.key ? "page" : undefined}
            className={`min-h-11 whitespace-nowrap border-b-2 px-4 py-2.5 text-base font-semibold ${tab === x.key ? "border-[#0F766E] text-[#0F766E]" : "border-transparent text-slate-600 hover:text-slate-900"}`}>
            {t(x.label)}
          </Link>
        ))}
      </nav>

      {failed && (
        <p role="alert" className="text-base text-rose-700">
          {t("earn.load_failed")} <button type="button" className="font-semibold underline" onClick={() => void reload()}>{t("broker.retry")}</button>
        </p>
      )}
      {!book && !failed && <p className="text-base text-slate-600"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />{t("earn.loading")}</p>}

      {ctx && tab === "overview" && <EarningsOverview ctx={ctx} />}
      {ctx && tab === "partners" && <EarningsPartners ctx={ctx} partnerId={partnerId} />}
      {ctx && tab === "rates" && <EarningsRates ctx={ctx} />}
    </div>
  );
}
