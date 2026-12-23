import type { ReactNode } from "react";

import type { TranslateVars } from "@/i18n";
import { barSpans, licSheetWords } from "@/lib/licSheet";
import { planLabel } from "@/lib/lic";
import type { LicSheet } from "@shared/licIllustration";

// One LIC policy on one page, in large type, for a client to read: the advisor's page and the
// client's link both draw this. The PDF is LicSheetPDF.tsx. Words: lib/licSheet.ts.
// No LIC logo and nothing that urges anyone to buy (plan, 5.4).

interface Props {
  sheet: LicSheet;
  t: (key: string, vars?: TranslateVars) => string;
  locale: string;
  advisor: string | null;
  /** The advisor's slider. The client's page has none. */
  slider?: ReactNode;
}

export default function LicSheetView({ sheet: s, t, locale, advisor, slider }: Props) {
  const w = licSheetWords(t, locale, s, advisor);
  const bar = barSpans(s.bar);
  const last = s.rows[s.rows.length - 1];
  const tone = (n: number) => (n < 0 ? "text-red-800" : "text-teal-800");
  const unitHead = t(s.bar.by === "age" ? "lic_sheet.t_age" : "lic_sheet.t_year");
  return (
    <article className="space-y-8 rounded-3xl border border-slate-100 bg-white px-5 py-7 shadow-sm sm:px-9 sm:py-9">
      <header>
        <p className="text-sm font-bold text-slate-600">{t("lic_sheet.kicker")} · {planLabel(s.planNo)}</p>
        <h1 className="mt-2 font-sans text-2xl font-bold leading-snug tracking-tight text-slate-900 sm:text-3xl">{w.headline}</h1>
        {w.rises && <p className="mt-2 text-lg text-slate-700">{w.rises}</p>}
        <p className="mt-2 text-base text-slate-600">{t("lic_sheet.as_on", { date: w.day(s.asOf) })}{w.next ? ` · ${w.next}` : ""}</p>
      </header>

      <section>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-5 border-y border-slate-200 py-6 sm:grid-cols-3">
          {w.figures.map((f) => (
            <div key={f.key}>
              <dt className="text-base text-slate-700">{f.label}</dt>
              <dd className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{f.value}</dd>
              {f.note && <dd className="mt-0.5 text-base text-slate-600">{f.note}</dd>}
            </div>
          ))}
        </dl>
        <div className="mt-6 rounded-2xl bg-teal-50 px-5 py-5">
          <p className="text-lg font-bold text-slate-900">{w.net.label}</p>
          <p className={`mt-1 text-3xl font-bold tabular-nums sm:text-4xl ${tone(s.net)}`}>{w.net.value}</p>
          <p className="mt-2 text-base tabular-nums text-slate-700">{w.net.sum}</p>
        </div>
      </section>

      {bar && (
        <section aria-labelledby="lic-sheet-bar">
          <h2 id="lic-sheet-bar" className="text-xl font-bold text-slate-900">{t("lic_sheet.bar_title")}</h2>
          <div className="relative mt-4 space-y-3 pt-7">
            <div className="absolute bottom-0 top-0 z-10 w-0.5 bg-slate-900" style={{ left: `${bar.now}%` }}>
              <span className={`absolute top-0 whitespace-nowrap px-1.5 text-base font-bold leading-5 text-slate-900 ${bar.now > 60 ? "right-0" : "left-0"}`}>
                {t("lic_sheet.bar_today")}
              </span>
            </div>
            <div className="h-8 rounded-lg bg-slate-100">
              <div className="h-8 min-w-3 rounded-lg bg-amber-500" style={{ width: `${bar.paid}%` }} />
            </div>
            <div className="h-8 rounded-lg bg-slate-100">
              <div className="h-8 rounded-lg bg-[#0F766E]" style={{ marginLeft: `${bar.pays}%`, width: `${100 - bar.pays}%` }} />
            </div>
          </div>
          <div className="mt-2 flex justify-between text-base font-semibold tabular-nums text-slate-700">
            <span>{w.unit(s.bar.from)}</span><span>{w.unit(s.bar.to)}</span>
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-base text-slate-800">
            <li className="flex items-center gap-2"><span aria-hidden className="h-4 w-4 rounded bg-amber-500" />{t("lic_sheet.bar_in")}: {s.single ? `${t("lic_sheet.bar_once")}, ${w.unit(s.bar.from)}` : `${w.unit(s.bar.from)} - ${w.unit(s.bar.paidTill)}`}</li>
            <li className="flex items-center gap-2"><span aria-hidden className="h-4 w-4 rounded bg-[#0F766E]" />{t("lic_sheet.bar_out")}: {w.unit(s.bar.paysFrom)} - {w.unit(s.bar.to)}</li>
          </ul>
        </section>
      )}

      {w.noFuture && <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-base text-amber-950">{w.noFuture}</p>}

      {last && w.till && (
        <section aria-labelledby="lic-sheet-till" className="space-y-4">
          <h2 id="lic-sheet-till" aria-live="polite" className="text-xl font-bold lining-nums text-slate-900">{w.till}</h2>
          {slider}
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div><dt className="text-base text-slate-700">{t("lic_sheet.t_received")}</dt><dd className="text-2xl font-bold tabular-nums text-slate-900">{w.money(last.received)}</dd></div>
            <div><dt className="text-base text-slate-700">{t("lic_sheet.t_death")}</dt><dd className="text-2xl font-bold tabular-nums text-slate-900">{w.money(last.death)}</dd></div>
            <div><dt className="text-base text-slate-700">{t("lic_sheet.t_net")}</dt><dd className={`text-2xl font-bold tabular-nums ${tone(last.net)}`}>{w.signed(last.net)}</dd></div>
          </dl>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t("lic_sheet.t_title")}>
            <table className="w-full text-left text-base tabular-nums">
              <caption className="pb-2 text-left text-lg font-bold text-slate-900">{t("lic_sheet.t_title")}</caption>
              <thead>
                <tr className="border-b-2 border-slate-300 align-bottom text-slate-700">
                  <th scope="col" className="py-2 pr-3 font-semibold">{unitHead}</th>
                  {w.showPaid && <th scope="col" className="px-2 py-2 text-right font-semibold">{t("lic_sheet.t_paid")}</th>}
                  <th scope="col" className="px-2 py-2 text-right font-semibold">{t("lic_sheet.t_received")}</th>
                  {/* The same in every row and shown just above, so a phone leaves it out to fit the last column. */}
                  <th scope="col" className="hidden px-2 py-2 text-right font-semibold sm:table-cell">{t("lic_sheet.t_death")}</th>
                  <th scope="col" className="py-2 pl-2 text-right font-semibold">{t("lic_sheet.t_net")}</th>
                </tr>
              </thead>
              <tbody>
                {s.rows.map((r) => (
                  <tr key={`${r.age}-${r.year}`} className="border-b border-slate-200 text-slate-900">
                    <th scope="row" className="py-3 pr-3 font-bold">{r.age ?? r.year}</th>
                    {w.showPaid && <td className="px-2 py-3 text-right">{w.money(r.paidIn)}</td>}
                    <td className="px-2 py-3 text-right">{w.money(r.received)}</td>
                    <td className="hidden px-2 py-3 text-right sm:table-cell">{w.money(r.death)}</td>
                    <td className={`whitespace-nowrap py-3 pl-2 text-right font-bold ${tone(r.net)}`}>{w.signed(r.net)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <footer className="border-t border-slate-200 pt-5">
        <ul className="list-disc space-y-1.5 pl-5 text-base text-slate-700">{w.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        <p className="mt-4 text-base font-bold text-slate-900">{w.by}</p>
      </footer>
    </article>
  );
}
