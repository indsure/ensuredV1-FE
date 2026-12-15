import type { EngineResult } from "@/lib/health-engine-logic";
import { formatINRFull as formatINR, formatLakhs } from "@/lib/format";
import { useLanguage } from "@/i18n/LanguageContext";

/**
 * The calculator result's shared pieces in the "across the desk" look: the tower that shows how
 * the total was built, and the price cards. Used by the advisor's result and the public report,
 * so the two can never draw the same calculation differently.
 */

export const BAND = "#134E4A";

type LedgerRow = { label: string; amount: number };

/** Lightest first: the first block (today's hospital bill) is the base the rest sit on. */
const BLOCKS = ["#F0FDFA", "#99F6E4", "#5EEAD4", "#2DD4BF", "#CCFBF1", "#14B8A6"];
const STRIPES = "repeating-linear-gradient(135deg, rgba(255,255,255,0.85) 0 4px, rgba(19,78,74,0.0) 4px 9px)";

/**
 * A tower is drawn only when it can be drawn to scale truthfully: rows present, the first one
 * positive (it is the anchor bill), a positive total, and the rows summing to that total. Old
 * public reports carry a three-line fallback that never summed, and some have no breakdown at
 * all; those get the plain list instead of a picture that does not add up.
 */
export function canDrawTower(ledger: LedgerRow[] | undefined | null, total: number | undefined | null): boolean {
  if (!ledger?.length || !total || total <= 0) return false;
  if (!(ledger[0].amount > 0)) return false;
  const sum = ledger.reduce((s, r) => s + r.amount, 0);
  return Math.abs(sum - total) <= 1;
}

/** Positive rows stack bottom-up in ledger order. Every minus row together is one striped part
 *  at the top, so the solid part ends exactly at the total. */
export function towerParts(ledger: LedgerRow[], total: number) {
  const positives = ledger.filter((r) => r.amount > 0);
  const top = positives.reduce((s, r) => s + r.amount, 0);
  let at = 0;
  let k = 0;
  const colourOf = new Map<LedgerRow, string>();
  const blocks = positives.map((r) => {
    const colour = BLOCKS[k++ % BLOCKS.length];
    colourOf.set(r, colour);
    const b = { row: r, colour, bottom: (at / top) * 100, height: (r.amount / top) * 100 };
    at += r.amount;
    return b;
  });
  const struck = top - total;
  return {
    blocks,
    colourOf,
    struckPct: struck > 0 ? (struck / top) * 100 : 0,
    totalPct: (total / top) * 100,
  };
}

const signed = (i: number, amount: number) =>
  `${i === 0 ? "" : amount < 0 ? "− " : "+ "}${formatINR(Math.abs(amount))}`;

/** The tower and its key, for the dark band. The key is the readable part; the tower is a
 *  picture of it, hidden from screen readers. */
export function CoverTower({ ledger, total }: { ledger: LedgerRow[]; total: number }) {
  const { t } = useLanguage();
  const { blocks, colourOf, struckPct, totalPct } = towerParts(ledger, total);
  const keyRows = ledger.map((r, i) => ({ r, i })).reverse();
  return (
    <div className="flex gap-5 sm:gap-7 items-stretch min-w-0">
      <div aria-hidden="true" className="relative w-[84px] sm:w-[120px] flex-shrink-0 min-h-[300px] rounded-[10px] overflow-hidden bg-white/10">
        {blocks.map((b, k) => (
          <span
            key={k}
            className="absolute inset-x-0 border-t-2 border-[#134E4A] first:border-t-0"
            style={{ bottom: `${b.bottom}%`, height: `${b.height}%`, backgroundColor: b.colour }}
          />
        ))}
        {struckPct > 0 && (
          <>
            <span className="absolute inset-x-0 top-0" style={{ height: `${struckPct}%`, backgroundImage: STRIPES, backgroundColor: "rgba(19,78,74,0.55)" }} />
            <span className="absolute inset-x-0 border-t-2 border-dashed border-white" style={{ bottom: `${totalPct}%` }} />
          </>
        )}
      </div>
      <div className="min-w-0 flex-1 flex flex-col justify-between gap-3">
        <h2 className="sr-only">{t("cover_look.how_h")}</h2>
        <ul className="flex flex-col gap-3">
          {keyRows.map(({ r, i }) => (
            <li key={i} className="flex gap-3 items-start min-w-0">
              <span
                aria-hidden="true"
                className="mt-1 h-[18px] w-[22px] flex-shrink-0 rounded-[4px]"
                style={r.amount < 0 ? { backgroundImage: STRIPES, backgroundColor: "rgba(255,255,255,0.25)", outline: "1.5px solid rgba(255,255,255,0.7)" } : { backgroundColor: colourOf.get(r) }}
              />
              <span className="min-w-0">
                <span className="block text-[18px] font-bold leading-tight text-white tabular-nums">{signed(i, r.amount)}</span>
                <span className="block text-[15px] leading-snug text-[#CCFBF1] break-words">{r.label}</span>
              </span>
            </li>
          ))}
        </ul>
        {struckPct > 0 && <p className="text-[15px] leading-snug text-[#CCFBF1]">{t("cover_look.strike_note")}</p>}
      </div>
    </div>
  );
}

/** The plain list, on the band, for a report whose rows cannot be drawn to scale. */
export function CoverLedgerList({ ledger, total }: { ledger: LedgerRow[]; total: number }) {
  const { t } = useLanguage();
  return (
    <div className="min-w-0">
      <h2 className="text-[15px] font-bold text-[#CCFBF1] mb-2">{t("cover_look.how_h")}</h2>
      <ul className="divide-y divide-white/15 rounded-2xl bg-white/10">
        {ledger.map((r, i) => (
          <li key={i} className="flex items-baseline justify-between gap-4 px-4 py-2.5">
            <span className="text-[15px] text-[#CCFBF1] min-w-0 break-words">{r.label}</span>
            <span className="shrink-0 text-[16px] font-bold text-white tabular-nums">{signed(i, r.amount)}</span>
          </li>
        ))}
        <li className="flex items-baseline justify-between gap-4 px-4 py-3">
          <span className="text-[15px] font-bold text-white">{t("cover_look.total")}</span>
          <span className="shrink-0 text-[17px] font-bold text-white tabular-nums">{formatINR(total)}</span>
        </li>
      </ul>
    </div>
  );
}

function PriceCard({
  eyebrow, title, min, max, desc, saves, monthly, highlight,
}: {
  eyebrow: string; title: string; min: number; max: number; desc: string;
  saves?: number; monthly?: { min: number; max: number }; highlight?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <div className={`rounded-[20px] bg-white p-5 sm:p-6 min-w-0 shadow-[0_1px_2px_rgba(15,23,42,0.06),0_12px_32px_-12px_rgba(15,23,42,0.25)] ${highlight ? "ring-2 ring-[#0F766E]" : "border border-[#E2E8F0]"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[15px] font-semibold text-[#475569]">{eyebrow}</span>
        {saves !== undefined && saves > 0 && (
          <span className="rounded-full bg-[#CCFBF1] px-2.5 py-0.5 text-[14px] font-bold text-[#0F766E]">{t("cover_look.saves", { pct: saves })}</span>
        )}
      </div>
      <p className="mt-1 font-serif text-[26px] sm:text-[28px] font-bold leading-tight text-[#0F172A] break-words">{title}</p>
      <p className="mt-1 text-[20px] sm:text-[22px] font-bold text-[#0F172A] tabular-nums">
        {formatINR(min)} {t("cover_look.to")} {formatINR(max)}{" "}
        <span className="text-[15px] font-medium text-[#475569]">{t("cover_look.a_year")}</span>
      </p>
      {monthly && (
        <p className="text-[15px] text-[#475569] tabular-nums">{t("cover_look.a_month", { min: formatINR(monthly.min), max: formatINR(monthly.max) })}</p>
      )}
      <p className="mt-2 text-[15px] leading-snug text-[#334155]">{desc}</p>
    </div>
  );
}

/**
 * The same cover priced two ways when the engine split it, one way when it did not, and the
 * old three figures for a report saved before the split existed (never an invented split).
 */
export function PriceCards({ result, monthly = false }: { result: EngineResult; monthly?: boolean }) {
  const { t } = useLanguage();
  const plans = result.plans;
  if (!plans) {
    const hasTop = result.superTopUp && result.superTopUp !== "None";
    const p = result.premiumEstimate;
    if (!p) return null;
    return (
      <div className="grid grid-cols-1 gap-4">
        <PriceCard
          eyebrow={hasTop ? t("cover_look.split") : t("cover_look.one")}
          title={hasTop ? `${result.baseCover} + ${result.superTopUp}` : result.totalProtection}
          min={p.annual.min}
          max={p.annual.max}
          monthly={monthly ? p.monthly : undefined}
          desc={hasTop ? t("cover_look.split_desc") : t("cover_look.one_desc")}
        />
      </div>
    );
  }
  const one = (
    <PriceCard
      eyebrow={t("cover_look.one")}
      title={formatLakhs(plans.optimal.totalSI)}
      min={plans.optimal.premiumEstimate.annual.min}
      max={plans.optimal.premiumEstimate.annual.max}
      monthly={monthly ? plans.optimal.premiumEstimate.monthly : undefined}
      desc={t("cover_look.one_desc")}
    />
  );
  if (!plans.hasSplit) return <div className="grid grid-cols-1 gap-4">{one}</div>;
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {one}
      <PriceCard
        eyebrow={t("cover_look.split")}
        title={`${formatLakhs(plans.efficient.baseSI)} + ${formatLakhs(plans.efficient.topUpSI)}`}
        min={plans.efficient.premiumEstimate.annual.min}
        max={plans.efficient.premiumEstimate.annual.max}
        monthly={monthly ? plans.efficient.premiumEstimate.monthly : undefined}
        desc={t("cover_look.split_desc")}
        saves={plans.efficientSavingPct}
      />
    </div>
  );
}

/** Priority tag colours for riders, as text on a tint (never colour alone: the word is there). */
export const PRIORITY_TAG: Record<string, string> = {
  High: "bg-[#FEF2F2] text-[#991B1B]",
  Medium: "bg-[#FFF7ED] text-[#9A3412]",
  Optional: "bg-[#F1F5F9] text-[#334155]",
  Low: "bg-[#F1F5F9] text-[#334155]",
};
