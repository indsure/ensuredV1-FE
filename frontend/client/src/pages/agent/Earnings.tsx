/**
 * Earnings (migrations 051 and 053): the list (/agent/earnings), "Mark many received" (/received),
 * "Brokers and partners" (/setup) and one partner (/partners/:id). Entirely manual. Shown only when
 * the server says it is on for this advisor. The old Partners and My rates addresses go to /setup.
 *
 * The book is read once per visit (and again after a save); every number on these screens is
 * worked out in the browser by shared/commission.ts, the module the server checks writes with.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Loader2 } from "lucide-react";

import EarningsList from "@/components/agent/earnings/List";
import MarkMany from "@/components/agent/earnings/MarkMany";
import PartnerPage from "@/components/agent/earnings/PartnerPage";
import EarningsSetup from "@/components/agent/earnings/Setup";
import { useLanguage } from "@/i18n/LanguageContext";
import { useBrokerList } from "@/lib/brokers";
import { fetchEarnings, useEarningsFeature, type EarnCtx, type EarningsBook } from "@/lib/earnings";
import { allCommissions } from "@shared/commission";

export default function Earnings() {
  const { t } = useLanguage();
  const on = useEarningsFeature();
  const [location] = useLocation();
  const [, page = "", id = ""] = /^\/agent\/earnings\/?([^/?#]*)\/?([^/?#]*)/.exec(location) ?? [];
  const { list, reload: reloadBrokers } = useBrokerList(on === true);
  const [book, setBook] = useState<EarningsBook | null>(null);
  const [failed, setFailed] = useState(false);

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

  const loading = <p className="text-base text-slate-600"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />{t("earn.loading")}</p>;
  if (on === null) return loading;
  if (!on) return <p className="text-base text-slate-700">{t("broker.off")}</p>;

  return (
    <>
      {failed && (
        <p role="alert" className="mb-4 text-base text-rose-700">
          {t("earn.load_failed")} <button type="button" className="min-h-11 font-semibold underline" onClick={() => void reload()}>{t("broker.retry")}</button>
        </p>
      )}
      {!ctx ? (failed ? null : loading)
        : page === "setup" ? <EarningsSetup ctx={ctx} />
        : page === "received" ? <MarkMany ctx={ctx} />
        : page === "partners" ? <PartnerPage ctx={ctx} partnerId={id} />
        : <EarningsList ctx={ctx} />}
    </>
  );
}
