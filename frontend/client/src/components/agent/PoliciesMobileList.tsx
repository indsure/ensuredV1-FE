import { ChevronRight } from "lucide-react"
import { format } from "date-fns"
import { useLanguage } from "@/i18n/LanguageContext"
import { dateLocale, tOr, type Locale } from "@/i18n"
import { TYPE_META, typeLabel, getNextPremiumDate, type InsuranceType } from "@/lib/insuranceTypes"
import { ADD_ON_FINDINGS_KEY } from "@shared/motorAddOns"
import { scoreMotorPolicy, motorScoreTone } from "@shared/motorScore"

/**
 * The phone view of the policy book.
 *
 * The desktop table carries eight columns; restacking it into cards produced a
 * 457px block per policy, which is worse than the table it replaced. This is a
 * purpose-built row instead: the four things an agent scans for — who, how bad,
 * with whom, when it renews — in about 90px, with the rest on the detail screen.
 *
 * Presentational only. Filtering, sorting and data loading stay in the page, so
 * both views read from exactly the same state.
 */

type Row = {
  id: string
  name: string | null
  policyholder_name: string | null
  insurer: string | null
  score: number | null
  expiry_date: string | null
  insurance_type: string | null
  extracted_data: any | null
}

function scoreBand(score: number) {
  // The 80 / 60 thresholds the portal already grades on.
  if (score >= 80) return "bg-green-100 text-green-700 border-green-200"
  if (score >= 60) return "bg-amber-100 text-amber-700 border-amber-200"
  return "bg-red-100 text-red-700 border-red-200"
}

/**
 * Motor's own bands. Not the ones above: a comprehensive policy carrying no
 * add-ons scores 18 and is an ordinary purchase, so it reads grey rather than
 * red. Red is for a vehicle the policy does not cover at all.
 */
const MOTOR_BAND = {
  strong: "bg-green-100 text-green-700 border-green-200",
  core: "bg-amber-100 text-amber-700 border-amber-200",
  basic: "bg-slate-100 text-slate-700 border-slate-200",
  third_party: "bg-red-100 text-red-700 border-red-200",
  unscored: "",
} as const

/** Read from the scan on the row, so it matches the table and the detail screen. */
function motorScore(extracted: any) {
  if (!extracted || typeof extracted !== "object") return null
  const s = scoreMotorPolicy(
    extracted[ADD_ON_FINDINGS_KEY] ?? null,
    typeof extracted.coverage_type === "string" ? extracted.coverage_type : null,
  )
  return s.score === null ? null : s
}

function renewalChip(dateStr: string | null, t: (key: string, vars?: Record<string, string | number>) => string, locale: Locale, type?: string | null) {
  if (!dateStr) return null
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return null
  const days = Math.ceil((d.getTime() - Date.now()) / (1000 * 60 * 60 * 24))

  if (days < 0) return { text: type === "life" || type === "term" ? t("common.premium_date_passed_cap") : t("common.overdue_cap"), cls: "bg-red-50 text-red-600" }
  if (days <= 7) return { text: t("common.renews_in", { days }), cls: "bg-red-50 text-red-600" }
  if (days <= 30) return { text: t("common.renews_in", { days }), cls: "bg-amber-50 text-amber-700" }
  return { text: t("common.renews_on", { date: format(d, "d MMM yyyy", { locale: dateLocale(locale) }) }), cls: "bg-slate-100 text-slate-600" }
}

export function PoliciesMobileList({
  rows,
  loading,
  emptyText,
  onOpen,
  soldThrough,
}: {
  rows: Row[]
  loading: boolean
  emptyText: string
  onOpen: (id: string) => void
  /** "Sold through" name for a policy, when the advisor has the feature (migration 050). */
  soldThrough?: (id: string) => string | null
}) {
  const { t, locale } = useLanguage()
  if (loading) {
    return (
      <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="flex flex-col gap-2 p-4">
            <div className="h-4 w-1/2 animate-pulse rounded bg-slate-100" />
            <div className="h-3 w-3/4 animate-pulse rounded bg-slate-100" />
            <div className="h-5 w-28 animate-pulse rounded bg-slate-100" />
          </div>
        ))}
      </div>
    )
  }

  if (rows.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm italic text-slate-400">
        {emptyText}
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      {rows.map((p) => {
        const type = (p.insurance_type || "health") as InsuranceType
        const isHealth = type === "health"
        const motor = type === "motor" ? motorScore(p.extracted_data) : null
        const chip = renewalChip(getNextPremiumDate(p.expiry_date, p.extracted_data, p.insurance_type), t, locale, p.insurance_type)

        return (
          <button
            key={p.id}
            type="button"
            onClick={() => onOpen(p.id)}
            className="flex w-full items-center gap-3 border-b border-slate-100 p-4 text-left last:border-b-0 active:bg-slate-50"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-base font-bold tracking-tight text-slate-900">
                  {p.policyholder_name || p.name || "—"}
                </span>
                {isHealth && p.score !== null && (
                  <span
                    className={`inline-flex min-h-6 min-w-[34px] shrink-0 items-center justify-center rounded-md border text-[13px] font-extrabold ${scoreBand(p.score)}`}
                  >
                    {p.score}
                  </span>
                )}
                {motor && (
                  <span
                    className={`inline-flex min-h-6 min-w-[34px] shrink-0 items-center justify-center rounded-md border text-[13px] font-extrabold ${MOTOR_BAND[motorScoreTone(motor)]}`}
                  >
                    {motor.score}
                  </span>
                )}
              </div>

              <span className="truncate text-[13px] text-slate-500">{p.insurer || "—"}</span>
              {soldThrough?.(p.id) && (
                <span className="truncate text-[13px] text-slate-500">{t("broker.sold_through")}: {soldThrough(p.id)}</span>
              )}

              <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex min-h-[23px] items-center rounded-md bg-slate-100 px-2 text-xs font-bold text-slate-600">
                  {TYPE_META[type]?.emoji} {tOr(t, `common.type_${type}`, typeLabel(p.insurance_type))}
                </span>
                {chip && (
                  <span className={`inline-flex min-h-[23px] items-center rounded-md px-2 text-xs font-bold ${chip.cls}`}>
                    {chip.text}
                  </span>
                )}
              </div>
            </div>

            <ChevronRight className="h-[19px] w-[19px] shrink-0 text-slate-300" />
          </button>
        )
      })}
    </div>
  )
}
