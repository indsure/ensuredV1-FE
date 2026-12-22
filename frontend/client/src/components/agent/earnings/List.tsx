/**
 * Earnings (/agent/earnings): three totals, four filters and the policies, newest first. The totals
 * always add up the list below them; money on policies older than the period gets its own line, so
 * nothing owed is ever hidden. A row opens the policy, where everything is typed.
 *
 * Filters live in the address (replace, so Back still leaves the page): coming back from a policy
 * shows the same list.
 */
import { useMemo, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";

import { CustomDateFilter } from "@/components/agent/CustomDateFilter";
import { box, btn, field, Figure, h1, input, link, Pill, Spin, sub } from "@/components/agent/earnings/bits";
import { toast } from "@/hooks/use-toast";
import { intlLocale } from "@/i18n";
import { useLanguage } from "@/i18n/LanguageContext";
import { dayRange, type DayRange } from "@/lib/dateRange";
import { cardHref, day, exportEarnings, nPolicies, rowView, rs, rupees, type EarnCtx } from "@/lib/earnings";
import {
  brokerKey, MONEY_FILTERS, NO_FILTERS, outsidePeriod, PERIODS, periodRange, pickPolicies, totals,
  type Filters, type MoneyFilter, type PeriodKey,
} from "@shared/commission";

const PAGE = 25;

/** The filters as the address says; anything unknown is ignored. */
function read(search: string): { period: PeriodKey; f: Filters; dates: DayRange } {
  const q = new URLSearchParams(search);
  const text = (k: string) => { const v = q.get(k); return v && v.length <= 64 ? v : null; };
  const period = text("period") as PeriodKey, money = text("money") as MoneyFilter;
  return {
    period: PERIODS.includes(period) ? period : "this_fy",
    dates: dayRange(text("from"), text("to")),
    f: { broker: text("broker"), partner: text("partner"), money: MONEY_FILTERS.includes(money) ? money : null },
  };
}

export default function EarningsList({ ctx }: { ctx: EarnCtx }) {
  const { t, locale } = useLanguage();
  const loc = intlLocale(locale);
  const [, go] = useLocation();
  const { period, f, dates } = read(useSearch());
  const custom = period === "custom";
  const { all, book, brokerNames } = ctx;
  const range = custom && dates.ready ? { from: dates.from, to: dates.to } : periodRange(period, book.today);
  const [more, setMore] = useState({ key: "", n: PAGE });
  const [exporting, setExporting] = useState(false);

  const key = `${period}|${f.broker}|${f.partner}|${f.money}${custom ? `|${range.from}|${range.to}` : ""}`;
  const list = useMemo(() => pickPolicies(all, f, range), [all, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const sum = useMemo(() => totals(list), [list]);
  const older = useMemo(() => outsidePeriod(all, f, range, custom), [all, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = more.key === key ? more.n : PAGE;
  const changed = key !== "this_fy|null|null|null";

  function set(next: Partial<Filters> & { period?: PeriodKey; from?: string; to?: string }) {
    const v = { period, from: dates.rawFrom, to: dates.rawTo, ...f, ...next };
    const q = new URLSearchParams();
    if (v.period !== "this_fy") q.set("period", v.period);
    if (v.period === "custom" && v.from) q.set("from", v.from);
    if (v.period === "custom" && v.to) q.set("to", v.to);
    if (v.broker) q.set("broker", v.broker);
    if (v.partner) q.set("partner", v.partner);
    if (v.money) q.set("money", v.money);
    go(`/agent/earnings${q.size ? `?${q}` : ""}`, { replace: true });
  }

  // Only brokers and partners that are on a policy, plus whatever the address asks for.
  const options = useMemo(() => {
    const brokers = new Set<string>(), partners = new Set<string>();
    for (const pc of all) {
      brokers.add(brokerKey(pc.policy));
      for (const x of pc.parts) partners.add(x.share.partner_id);
    }
    if (f.broker) brokers.add(f.broker);
    if (f.partner && f.partner !== "only_me") partners.add(f.partner);
    const name = (k: string) => brokerNames.get(k) ?? t("broker.a_broker");
    return {
      brokers: [...brokers].filter((k) => !["direct", "other", "not_set"].includes(k)).map((k) => [k, name(k)] as const).sort((a, b) => a[1].localeCompare(b[1])),
      direct: brokers.has("direct"), other: brokers.has("other"),
      partners: book.partners.filter((p) => partners.has(p.id)).sort((a, b) => a.name.localeCompare(b.name)),
    };
  }, [all, book.partners, brokerNames, f.broker, f.partner, t]);

  async function download() {
    setExporting(true);
    try {
      await exportEarnings({ all, partners: book.partnerDetails, brokerNames, t });
    } catch {
      toast({ variant: "destructive", title: t("earn.export_failed") });
    } finally {
      setExporting(false);
    }
  }

  const pick = (label: string, value: string, onChange: (v: string) => void, items: (readonly [string, string])[]) => (
    <label className={field}>{label}
      <select className={input} value={value} onChange={(e) => onChange(e.target.value)}>
        {items.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </label>
  );
  const rows = list.slice(0, shown).map((pc) => ({ pc, v: rowView(pc, ctx, t, loc), href: cardHref(pc.policy.id) }));
  const small = `${link} text-[15px]`;
  const since = range.from ? day(range.from, loc) : "";
  const olderText = [
    older.toGet > 0 ? t(custom ? "dates.outside_get" : "earn.older_get", { amt: rupees(older.toGet), day: since }) : null,
    older.owe > 0 ? t(custom ? "dates.outside_owe" : "earn.older_owe", { amt: rupees(older.owe), day: since }) : null,
  ].filter(Boolean).join(" ");

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4 pb-10 lg:gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className={h1}>{t("earn.title")}</h1>
          <p className="mt-1.5 text-base text-slate-600">{t("earn.subtitle")}</p>
        </div>
        <div className="flex w-full gap-2.5 sm:w-auto">
          <Link href="/agent/earnings/setup" className={`${btn} grow`}>{t("earn.setup_title")}</Link>
          <button type="button" className={btn} disabled={exporting} onClick={() => void download()}><Spin on={exporting} />{t("earn.excel")}</button>
        </div>
      </div>

      <section aria-label={t("earn.totals")} className={`${box} overflow-hidden`}>
        <div className="grid grid-cols-2 gap-px bg-slate-200 lg:grid-cols-3">
          <div className="col-span-2 lg:col-span-1"><Figure big title={t("earn.my_share")} value={rupees(sum.myShare)} note={t("earn.on_policies", { n: nPolicies(sum.withCommission, t) })} /></div>
          <Figure title={t("earn.still_to_get")} value={rupees(sum.toGet)}
            note={[nPolicies(sum.toGetPolicies, t), sum.toGetFromPartners > 0 ? t("earn.from_partners", { amt: rupees(sum.toGetFromPartners) }) : null].filter(Boolean).join(". ")} />
          <Figure title={t("earn.i_still_owe")} value={rupees(sum.owe)} note={nPolicies(sum.owePolicies, t)} />
        </div>
        {olderText && (
          <div className="border-t border-slate-200 bg-[#FFF7ED] px-4 py-2 text-[15px] text-[#7C2D12] lg:text-base">
            {olderText}{" "}
            <button type="button" className={`${link} text-[15px] !text-[#7C2D12] lg:text-base`} onClick={() => set({ period: "all", money: older.toGet > 0 ? "to_get" : "owe" })}>{t("earn.show_them")}</button>
          </div>
        )}
      </section>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {pick(t("earn.f_broker"), f.broker ?? "", (v) => set({ broker: v || null }), [
          ["", t("earn.f_all_brokers")], ...options.brokers,
          ...(options.direct ? [["direct", t("broker.direct")] as const] : []),
          ...(options.other ? [["other", t("earn.br_typed")] as const] : []),
          ["not_set", t("earn.no_broker")],
        ])}
        {pick(t("earn.f_partner"), f.partner ?? "", (v) => set({ partner: v || null }), [
          ["", t("earn.f_all_partners")], ["only_me", t("earn.f_only_me")], ...options.partners.map((p) => [p.id, p.name] as const),
        ])}
        {pick(t("earn.f_money"), f.money ?? "", (v) => set({ money: (v || null) as MoneyFilter | null }), [
          ["", t("earn.f_all")], ...MONEY_FILTERS.map((k) => [k, t(`earn.f_${k}`)] as const),
        ])}
        {pick(t("earn.f_period"), period, (v) => set(v === "custom" ? { period: "custom", from: range.from ?? "", to: range.to ?? "" } : { period: v as PeriodKey }),
          PERIODS.map((k) => [k, t(k === "custom" ? "dates.custom" : `earn.p_${k}`)] as const))}
      </div>
      {custom && (
        <div className={`${box} p-4`}>
          <CustomDateFilter range={dates} onChange={(from, to) => set({ from, to })} label={t("dates.start")} />
        </div>
      )}
      {changed && <button type="button" className={`${btn} lg:self-start`} onClick={() => set({ ...NO_FILTERS, period: "this_fy" })}>{t("earn.clear")}</button>}

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h2 className="text-[17px] font-bold text-slate-900 lg:text-lg">{t("earn.list_count", { n: nPolicies(list.length, t) })}</h2>
        <Link href="/agent/earnings/received" className={btn}>{t("earn.many_title")}</Link>
      </div>

      {(sum.noBroker > 0 || sum.noCommission > 0 || older.noStart > 0) && (
        <div className="flex flex-col text-base text-slate-700 lg:flex-row lg:flex-wrap lg:gap-x-6">
          {sum.noBroker > 0 && (
            <span>{t(sum.noBroker === 1 ? "earn.unset_1" : "earn.unset", { n: sum.noBroker })}{" "}
              {f.broker === "not_set"
                ? <Link href="/agent/policies/brokers" className={small}>{t("earn.set_many")}</Link>
                : <button type="button" className={small} onClick={() => set({ ...NO_FILTERS, broker: "not_set" })}>{t("earn.show")}</button>}
            </span>
          )}
          {sum.noCommission > 0 && f.money !== "none" && (
            <span>{t(sum.noCommission === 1 ? "earn.no_com_1" : "earn.no_com", { n: sum.noCommission })}{" "}
              <button type="button" className={small} onClick={() => set({ money: "none" })}>{t("earn.show")}</button>
            </span>
          )}
          {older.noStart > 0 && (
            <span>{t(older.noStart === 1 ? "earn.no_start_1" : "earn.no_start_n", { n: older.noStart })}{" "}
              <button type="button" className={small} onClick={() => set({ period: "all" })}>{t("earn.show_all_time")}</button>
            </span>
          )}
        </div>
      )}

      {list.length === 0 && (
        <p className={`${box} px-4 py-5 text-base text-slate-800`}>{t(all.length ? "earn.no_match" : "earn.no_policies_yet")}</p>
      )}

      {/* Phone and tablet: cards. */}
      <ul className="flex flex-col gap-3 lg:hidden">
        {rows.map(({ pc, v, href }) => (
          <li key={pc.policy.id}>
            <Link href={href} className={`${box} flex flex-col gap-1.5 p-4 text-slate-900 hover:bg-slate-50`}>
              <span className="flex justify-between gap-3 text-lg font-bold">
                <span className="min-w-0 break-words">{pc.policy.label}</span>{v.has && <span className="shrink-0">{rs(v.money.total)}</span>}
              </span>
              <span className={sub}>{[v.typeText, v.premiumText, v.startText].join(" · ")}</span>
              <span className="text-base">{v.brokerText}</span>
              {v.has ? (
                <>
                  <span className="text-base">
                    {!v.partner ? t("earn.not_shared")
                      : t(v.theySold ? "earn.row_they_sold" : "earn.row_shared", {
                        name: v.partner, kind: v.kind, pct: v.theySold ? v.myPct : v.theirPct, amt: rs(v.theySold ? v.money.mine : v.money.partner),
                      })}
                  </span>
                  <span className="mt-1 flex flex-wrap gap-2">
                    {v.in && <Pill tone={v.in.tone}>{v.in.text}</Pill>}
                    {v.out.map((o) => <Pill key={o.key} tone={o.tone}>{o.text}</Pill>)}
                  </span>
                </>
              ) : <span className="text-base font-bold text-[#0F766E] underline">{t(pc.issue === "not_added" ? "earn.add_commission" : `earn.issue_${pc.issue}`)}</span>}
            </Link>
          </li>
        ))}
      </ul>

      {/* Computer: a table that scrolls inside its own box. */}
      {rows.length > 0 && (
        <div className={`${box} hidden overflow-x-auto lg:block`}>
          <table className="w-full min-w-[960px] border-collapse text-left text-base text-slate-900">
            <thead className="border-b border-slate-200 bg-[#F8FAFC] text-[15px] text-slate-600">
              <tr>
                {([["col_policy", "w-[19%]"], ["col_broker", "w-[14%]"], ["col_commission", "w-[13%] text-right"], ["col_shared", "w-[15%]"],
                  ["my_share", "w-[9%] text-right"], ["col_in", "w-[16%]"], ["col_out", "w-[14%]"]] as const)
                  .map(([k, cls]) => <th key={k} scope="col" className={`px-3 py-3 font-semibold ${cls}`}>{t(`earn.${k}`)}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ pc, v, href }) => (
                <tr key={pc.policy.id} className="border-b border-slate-200 align-top last:border-b-0 hover:bg-slate-50">
                  <th scope="row" className="px-3 py-3 font-normal">
                    <Link href={href} className="font-bold text-[#0F766E] underline">{pc.policy.label}</Link>
                    <span className={`block ${sub}`}>{v.typeText}, {v.premiumText}</span>
                    <span className={`block ${sub}`}>{v.startText}</span>
                  </th>
                  <td className="px-3 py-3">{v.brokerText}</td>
                  <td className="px-3 py-3 text-right">
                    {v.has ? <><b>{rs(v.money.total)}</b><span className={`block whitespace-nowrap ${sub}`}>{v.ofPremium}</span></>
                      : <Link href={href} className="font-bold text-[#0F766E] underline">{t(pc.issue === "not_added" ? "earn.add" : `earn.issue_${pc.issue}`)}</Link>}
                  </td>
                  <td className="px-3 py-3">
                    {v.has && (v.partner
                      ? <>{v.partner}<span className={`block ${sub}`}>{v.theySold ? t("earn.cell_they_sold", { kind: v.kind }) : [v.kind, `${v.theirPct}%`, rs(v.money.partner)].filter(Boolean).join(", ")}</span></>
                      : t("earn.not_shared"))}
                  </td>
                  <td className="px-3 py-3 text-right font-bold">{v.has && rs(v.money.mine)}</td>
                  <td className="px-3 py-3">{v.in && <Pill tone={v.in.tone}>{v.in.text}</Pill>}</td>
                  <td className="px-3 py-3"><span className="flex flex-col items-start gap-1">{v.out.map((o) => <Pill key={o.key} tone={o.tone}>{o.text}</Pill>)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.length > shown && (
        <button type="button" className={`${btn} lg:self-start`} onClick={() => setMore({ key, n: shown + PAGE })}>
          {t("earn.show_more", { n: Math.min(PAGE, list.length - shown) })}
        </button>
      )}
      <p className={sub}>{t("earn.lic_note")}</p>
    </div>
  );
}
