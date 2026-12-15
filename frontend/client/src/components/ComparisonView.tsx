import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { type ComparisonResult, type ComparisonRow, type Tone, sideName } from "@/lib/wordingProfile";
import {
  SECTIONS, KEY_ROWS, FIT, INFO_KEYS,
  allRows, isBlank, isSameRow, toneOf, plainDisplay, coverRupees, hasPercentOfCover,
} from "@/lib/compareInsights";
import { MarkRing, PlanBadge, SameMark, TONE_STYLE, ToneMark, PLAN_COLOURS } from "@/components/ToneMark";
import { useLanguage } from "@/i18n/LanguageContext";
import { tOr } from "@/i18n";

// Per-side palette (up to 4). accent = the plan's letter colour, light = on-dark text, tint = soft
// bg. Kept clear of the tone colours (green/amber/red/grey) so a plan never reads as a verdict.
export const SIDE_PALETTE = [
  { accent: PLAN_COLOURS[0], light: "#CBD5E1", tint: "#F1F5F9" }, // navy
  { accent: PLAN_COLOURS[1], light: "#5EEAD4", tint: "#F0FDFA" }, // teal
  { accent: PLAN_COLOURS[2], light: "#A5B4FC", tint: "#EEF2FF" }, // indigo
  { accent: PLAN_COLOURS[3], light: "#F9A8D4", tint: "#FDF2F8" }, // plum
];
// Back-compat exports (the 2-up upload page's two slots).
export const TEAL = SIDE_PALETTE[0].accent;
export const AMBER = SIDE_PALETTE[1].accent;

const BAND = "#134E4A";
const NO_TONE = { bg: "#F8FAFC", fg: "#0F172A" };
const COVER_OPTIONS = [300000, 500000, 1000000, 1500000, 2500000, 5000000, 10000000];
const SAME_SHOWN = 5;

type Tip = { title: string; body: string; x: number; y: number; below: boolean };
type FitKey = keyof typeof FIT;

/** Extra rows a page can add under the comparison (the advisor portal adds hospitals).
 *  One cell per plan, in the plans' order. */
export interface ComparisonExtraRow { key: string; label: React.ReactNode; cells: React.ReactNode[] }
export interface ComparisonExtra { id: string; title: string; head: React.ReactNode; rows: ComparisonExtraRow[]; foot?: React.ReactNode }

/**
 * The comparison, "across the desk": a band with the plans on its edge, then one card per
 * question with every plan's answer on it, so an advisor can turn the screen to the client and
 * go through it one question at a time.
 *
 * Every row of the result lands in exactly one place: a key row that differs is a question
 * card (or a lead card when a "what matters" chip pulls it up), a row that is the same in every
 * plan is in the "same" card, and every other row is under "More details". The ring on each
 * plan, its "N of M" and the "Question k of M" all count the same rows. No plan is called best:
 * the only numbers are counts of the marks on screen, which a reader can check by looking.
 */
export default function ComparisonView({ data, audience = "customer", extra }: {
  data: ComparisonResult;
  audience?: "customer" | "advisor";
  /** Optional rows below the main ones. Public pages pass none. */
  extra?: ComparisonExtra | null;
}) {
  const { t, locale } = useLanguage();
  const advisor = audience === "advisor";
  const n = data.sides.length;
  const names = data.sides.map((s, i) => sideName(s, t("compare_view.plan_n", { n: i + 1 })));

  const [showMore, setShowMore] = useState(advisor);
  const [showAllSame, setShowAllSame] = useState(false);
  const [cover, setCover] = useState(1000000);
  const [fit, setFit] = useState<Set<FitKey>>(new Set());
  const [tip, setTip] = useState<Tip | null>(null);
  const pinned = useRef<HTMLElement | null>(null);

  // A row no plan has any data for tells the buyer nothing.
  const rows = useMemo(() => allRows(data).filter((r) => !r.cells.every((c) => isBlank(c.display))), [data]);
  const byKey = useMemo(() => new Map(rows.map((r) => [r.key, r])), [rows]);
  const showCover = useMemo(() => hasPercentOfCover(data), [data]);

  const label = (key: string, fallback: string) => tOr(t, `compare_view.row.${key}`, fallback);
  const question = (key: string, fallback: string) => tOr(t, `compare_view.q.${key}`, label(key, fallback));
  const help = (key: string) => tOr(t, `compare_view.help.${key}`, "");

  const shown = (key: string, display: string, tone?: Tone) => {
    if (isBlank(display)) return t("compare_view.not_read");
    // The raw "As per Schedule" moves into the tooltip; the answer says where to look.
    if (tone === "unknown") return t("compare_view.in_papers");
    const plain = plainDisplay(display);
    const rs = key === "room_rent" || key === "icu" ? coverRupees(display, cover) : null;
    return rs ? `${plain} · ${rs}` : plain;
  };

  // ── Where each row goes. Three disjoint groups that together hold every row. ──
  const same = rows.filter((r) => !INFO_KEYS.has(r.key) && isSameRow(r));
  const sameKeys = new Set(same.map((r) => r.key));
  const sectionOf = new Map<string, string>();
  SECTIONS.forEach((s) => s.keys.forEach((k) => sectionOf.set(k, s.id)));
  const diffRows = SECTIONS.flatMap((s) => s.keys)
    .map((k) => byKey.get(k))
    .filter((r): r is ComparisonRow => !!r && !sameKeys.has(r.key));
  const moreRows = rows.filter((r) => !KEY_ROWS.has(r.key) && !sameKeys.has(r.key));

  // Rows a chosen chip pulls up to the top, in chip order, each once.
  const fitKeys = (Object.keys(FIT) as FitKey[]).filter((k) => FIT[k].some((rk) => byKey.has(rk)));
  const leadKeys = Array.from(new Set(fitKeys.filter((k) => fit.has(k)).flatMap((k) => FIT[k]))).filter((k) => byKey.has(k));
  const leadSet = new Set(leadKeys);
  const leadRows = leadKeys.map((k) => byKey.get(k)!);
  const gridRows = diffRows.filter((r) => !leadSet.has(r.key));
  const sameShown = same.filter((r) => !leadSet.has(r.key));

  // "Question k of M": k is the position on screen (lead cards first), M every key difference.
  const M = diffRows.length;
  const diffSet = new Set(diffRows.map((r) => r.key));
  const numberOf = new Map<string, number>();
  [...leadRows.filter((r) => diffSet.has(r.key)), ...gridRows].forEach((r, i) => numberOf.set(r.key, i + 1));

  // The ring on each plan: its marks on those same M rows, in reading order. Only when every
  // one of those cells has a tone, so a result saved before tones existed never shows a
  // lopsided count.
  const tallyMarks = data.sides.map((_, i) => diffRows.map((r) => toneOf(r.key, r.cells[i])));
  const tally = M > 0 && tallyMarks.every((m) => m.every((x) => !!x))
    ? tallyMarks.map((m) => ({
        marks: m as Tone[],
        good: m.filter((x) => x === "good").length,
        papers: m.filter((x) => x === "unknown").length,
      }))
    : null;

  // ── Tooltip: hover on a mouse, tap on a phone, focus on a keyboard ──
  function openTip(el: HTMLElement, title: string, body: string) {
    const r = el.getBoundingClientRect();
    const below = r.top < 140;
    // The bubble is centred on x, so keep half its width clear of both screen edges.
    const half = Math.min(150, (window.innerWidth - 24) / 2);
    const x = Math.min(Math.max(12 + half, r.left + r.width / 2), window.innerWidth - 12 - half);
    setTip({ title, body, x, y: below ? r.bottom + 8 : r.top - 8, below });
  }
  function closeTip() {
    pinned.current = null;
    setTip(null);
  }
  useEffect(() => {
    const onDown = (e: Event) => {
      if (pinned.current && !pinned.current.contains(e.target as Node)) closeTip();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeTip();
    const onScroll = () => closeTip();
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);
  const hoverable = typeof window !== "undefined" && window.matchMedia?.("(hover: hover)").matches;
  const tipProps = (title: string, body: string) => ({
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      if (pinned.current === e.currentTarget) return closeTip();
      pinned.current = e.currentTarget;
      openTip(e.currentTarget, title, body);
    },
    onFocus: (e: React.FocusEvent<HTMLElement>) => openTip(e.currentTarget, title, body),
    onBlur: () => !pinned.current && setTip(null),
    onMouseEnter: hoverable ? (e: React.MouseEvent<HTMLElement>) => openTip(e.currentTarget, title, body) : undefined,
    onMouseLeave: hoverable ? () => !pinned.current && setTip(null) : undefined,
  });

  function cellTip(row: ComparisonRow, i: number) {
    const c = row.cells[i];
    const tone = toneOf(row.key, c);
    const parts: string[] = [];
    if (isBlank(c.display) || tone === "unknown") parts.push(t("compare_view.unknown_tip"));
    if (tone === "unknown" && !isBlank(c.display)) parts.push(`"${c.display}"`);
    if (c.note) parts.push(c.note);
    if (c.optional) parts.push(t("compare_view.optional_tip"));
    if (!parts.length) parts.push(plainDisplay(c.display));
    return { title: `${names[i]}: ${label(row.key, row.label)}`, body: parts.join(" ") };
  }

  const addOnChip = (long = false) => (
    <span className="flex-shrink-0 self-start sm:self-center rounded-full border-[1.5px] border-[#B45309] bg-white/70 px-2.5 py-0.5 text-[14px] font-bold text-[#7C2D12] whitespace-nowrap">
      {long ? t("compare_view.add_on_long") : t("compare_view.add_on")}
    </span>
  );

  /** One plan's answer as a line in a question card: letter, mark, answer. */
  function answerLine(row: ComparisonRow, i: number) {
    const c = row.cells[i];
    const tone = toneOf(row.key, c);
    const tp = cellTip(row, i);
    const st = tone ? TONE_STYLE[tone] : NO_TONE;
    const text = shown(row.key, c.display, tone);
    return (
      <button
        key={i}
        type="button"
        {...tipProps(tp.title, tp.body)}
        aria-label={`${names[i]}: ${text}${tone ? `. ${t(`compare_view.legend_${tone}`)}` : ""}${c.optional ? `. ${t("compare_view.add_on_long")}` : ""}`}
        className="min-h-[52px] w-full text-left flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1.5 rounded-xl px-3 py-2.5 cursor-help focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0F766E]"
        style={{ backgroundColor: st.bg, color: st.fg }}
      >
        <PlanBadge i={i} size={28} />
        {tone && <ToneMark tone={tone} size={28} />}
        <span className="min-w-0 flex-1 break-words text-[17px] leading-snug font-semibold">{text}</span>
        {c.optional && addOnChip()}
      </button>
    );
  }

  /** One plan's answer as a big tile in a lead card. */
  function answerTile(row: ComparisonRow, i: number) {
    const c = row.cells[i];
    const tone = toneOf(row.key, c);
    const tp = cellTip(row, i);
    const st = tone ? TONE_STYLE[tone] : NO_TONE;
    const text = shown(row.key, c.display, tone);
    return (
      <button
        key={i}
        type="button"
        {...tipProps(tp.title, tp.body)}
        aria-label={`${names[i]}: ${text}${tone ? `. ${t(`compare_view.legend_${tone}`)}` : ""}${c.optional ? `. ${t("compare_view.add_on_long")}` : ""}`}
        className="min-h-[56px] w-full text-left flex flex-col gap-3 rounded-2xl p-4 cursor-help focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0F766E]"
        style={{ backgroundColor: st.bg, color: st.fg }}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <PlanBadge i={i} size={26} />
          <span className="min-w-0 truncate text-[15px] font-semibold text-[#0F172A]">{names[i]}</span>
        </span>
        {tone && <ToneMark tone={tone} size={40} />}
        <span className="break-words text-[20px] leading-snug font-bold">{text}</span>
        {c.optional && addOnChip(true)}
      </button>
    );
  }

  const sectionName = (key: string) => {
    const s = sectionOf.get(key);
    return s ? t(`compare_view.sec_${s}`) : t("compare_view.sec_more");
  };

  function questionCard(row: ComparisonRow, numbered: boolean) {
    const k = numberOf.get(row.key);
    const h = help(row.key);
    return (
      <article key={row.key} className="rounded-[20px] border border-[#E2E8F0] bg-white p-5 flex flex-col gap-3 min-w-0">
        <p className="text-[14px] font-semibold text-[#475569]">
          {numbered && k ? `${t("compare_view.q_n", { n: k, total: M })} · ${sectionName(row.key)}` : sectionName(row.key)}
        </p>
        <h3 className="font-serif text-[22px] font-bold leading-snug text-[#0F172A]">{question(row.key, row.label)}</h3>
        {h && <p className="text-[15px] leading-relaxed text-[#475569] -mt-1">{h}</p>}
        <div className="flex flex-col gap-2 pt-1">{row.cells.map((_, i) => answerLine(row, i))}</div>
      </article>
    );
  }

  const ticketCols = n >= 4 ? "sm:grid-cols-2" : n === 3 ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2";
  const leadCols = n >= 4 ? "sm:grid-cols-2" : n === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2";

  return (
    <div className="text-[#0F172A]">
      {/* ── The band ── */}
      <section className="rounded-[28px] px-5 sm:px-8 pt-7 sm:pt-9 pb-24 sm:pb-28 text-white" style={{ backgroundColor: BAND }}>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <div className="min-w-0 max-w-3xl space-y-2">
            <h2 className="font-serif text-[30px] sm:text-[40px] font-bold leading-tight text-white">{t("compare_view.band_h", { count: n })}</h2>
            <p className="text-[16px] sm:text-[18px] leading-relaxed text-[#CCFBF1]">
              {advisor ? t("compare_view.band_sub_advisor") : t("compare_view.band_sub_customer")}
            </p>
          </div>
          {showCover && (
            <label className="inline-flex flex-wrap items-center gap-2 text-[15px] font-semibold text-white">
              {t("compare_view.cover_amount")}
              <select
                value={cover}
                onChange={(e) => setCover(Number(e.target.value))}
                className="h-12 rounded-xl border-0 bg-white px-3 text-[16px] font-semibold text-[#0F172A]"
              >
                {COVER_OPTIONS.map((v) => (
                  <option key={v} value={v}>{v >= 10000000 ? `₹${v / 10000000} ${t("compare_view.crore")}` : `₹${v / 100000} ${t("compare_view.lakh")}`}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      </section>

      {/* ── The plans, on the band's edge ── */}
      <div className={`relative -mt-20 sm:-mt-24 px-3 sm:px-6 grid grid-cols-1 gap-4 ${ticketCols}`}>
        {names.map((nm, i) => (
          <article key={i} className="rounded-[20px] bg-white p-4 sm:p-5 flex items-center gap-4 min-w-0 shadow-[0_1px_2px_rgba(15,23,42,0.06),0_12px_32px_-12px_rgba(15,23,42,0.28)]">
            {tally
              ? <MarkRing marks={tally[i].marks} good={tally[i].good} size={96} label={t("compare_view.ring_of", { total: M })} />
              : <PlanBadge i={i} size={48} />}
            <div className="min-w-0 space-y-1">
              <p className="flex items-center gap-2 min-w-0">
                {tally && <PlanBadge i={i} size={26} />}
                {data.sides[i].insurer && <span className="min-w-0 truncate text-[15px] font-semibold text-[#475569]">{data.sides[i].insurer}</span>}
              </p>
              <h3 className="font-serif text-[22px] font-bold leading-tight text-[#0F172A] break-words">{nm}</h3>
              {tally && <p className="text-[15px] leading-snug text-[#334155]">{t("compare_view.ticket_good", { good: tally[i].good, total: M })}</p>}
              {tally && tally[i].papers > 0 && <p className="text-[15px] leading-snug text-[#334155]">{t("compare_view.ticket_papers", { count: tally[i].papers })}</p>}
              {data.sides[i].sum_insured_options && (
                <p className="text-[15px] leading-snug text-[#475569] break-words">{t("compare_view.ticket_cover", { range: data.sides[i].sum_insured_options })}</p>
              )}
            </div>
          </article>
        ))}
      </div>

      <div className="mt-8 space-y-6">
        {/* ── What matters to this client ── */}
        {fitKeys.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5" role="group" aria-label={advisor ? t("compare_view.fit_h_advisor") : t("compare_view.fit_h_customer")}>
            <span className="text-[17px] font-bold mr-1.5">{advisor ? t("compare_view.fit_h_advisor") : t("compare_view.fit_h_customer")}</span>
            {fitKeys.map((k) => {
              const on = fit.has(k);
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setFit((prev) => { const s = new Set(prev); on ? s.delete(k) : s.add(k); return s; })}
                  className={`min-h-[48px] inline-flex items-center gap-2 rounded-full border-[1.5px] px-5 text-[16px] font-semibold transition-colors ${on ? "border-[#0F766E] bg-[#CCFBF1] text-[#134E4A]" : "border-[#CBD5E1] bg-white text-[#0F172A] hover:border-[#64748B]"}`}
                >
                  {on && <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
                  {t(`compare_view.fit_${k}`)}
                </button>
              );
            })}
          </div>
        )}

        {/* ── Lead cards: what the chips brought up ── */}
        {leadRows.map((row) => {
          const k = numberOf.get(row.key);
          const h = help(row.key);
          return (
            <section key={row.key} className="rounded-[24px] border-2 border-[#0F766E] bg-white p-5 sm:p-6 grid gap-5 lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
              <div className="space-y-2 min-w-0">
                <span className="inline-block rounded-full bg-[#CCFBF1] px-3 py-1 text-[14px] font-bold text-[#134E4A]">
                  {advisor ? t("compare_view.lead_tag_advisor") : t("compare_view.lead_tag_customer")}
                </span>
                <p className="text-[14px] font-semibold text-[#475569]">
                  {k ? `${t("compare_view.q_n", { n: k, total: M })} · ${sectionName(row.key)}` : n === 2 ? t("compare_view.same_both") : t("compare_view.same_h", { count: n })}
                </p>
                <h3 className="font-serif text-[26px] sm:text-[28px] font-bold leading-tight text-[#0F172A]">{question(row.key, row.label)}</h3>
                {h && <p className="text-[16px] leading-relaxed text-[#475569]">{h}</p>}
                <p className="text-[15px] text-[#475569]">{t("compare_view.tap_hint")}</p>
              </div>
              <div className={`grid grid-cols-1 gap-3 ${leadCols}`}>{row.cells.map((_, i) => answerTile(row, i))}</div>
            </section>
          );
        })}

        {/* ── Question by question ── */}
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 pt-2">
          <p className="text-[15px] text-[#475569]">{t("compare_view.tap_hint")}</p>
          <div className="flex flex-wrap gap-2" aria-label={t("compare_view.legend")}>
            {(["good", "limit", "bad", "unknown"] as Tone[]).map((tn) => (
              <span key={tn} className="inline-flex items-center gap-2 rounded-full py-1 pl-1 pr-3 text-[14px] font-semibold" style={{ backgroundColor: TONE_STYLE[tn].bg, color: TONE_STYLE[tn].fg }}>
                <ToneMark tone={tn} size={24} />{t(`compare_view.legend_${tn}`)}
              </span>
            ))}
          </div>
        </div>
        {locale === "hi" && <p className="text-[15px] text-[#475569]">{t("compare_view.engine_english")}</p>}

        {M === 0 && <p className="rounded-[20px] border border-[#E2E8F0] bg-white p-5 text-[17px] text-[#334155]">{t("compare_view.no_diff_b")}</p>}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {gridRows.map((row) => questionCard(row, true))}

          {/* ── Same in every plan ── */}
          {sameShown.length > 0 && (
            <section className="rounded-[20px] border border-[#E2E8F0] bg-[#F8FAFC] p-5 flex flex-col gap-3 min-w-0">
              <h3 className="font-serif text-[22px] font-bold leading-snug text-[#0F172A]">
                {n === 2 ? t("compare_view.same_both") : t("compare_view.same_h", { count: n })}
              </h3>
              <p className="text-[15px] text-[#475569] -mt-1">{t("compare_view.same_note")}</p>
              <ul className="divide-y divide-[#E2E8F0]">
                {(showAllSame ? sameShown : sameShown.slice(0, SAME_SHOWN)).map((r) => (
                  <li key={r.key} className="flex items-start gap-3 py-2.5 text-[16px] min-w-0">
                    <SameMark size={24} />
                    <span className="min-w-0 break-words"><strong className="font-semibold">{label(r.key, r.label)}:</strong> {plainDisplay(r.cells[0].display)}</span>
                  </li>
                ))}
              </ul>
              {sameShown.length > SAME_SHOWN && (
                <button
                  type="button"
                  onClick={() => setShowAllSame((v) => !v)}
                  aria-expanded={showAllSame}
                  className="self-start min-h-[48px] rounded-xl border-[1.5px] border-[#CBD5E1] bg-white px-4 text-[15px] font-semibold text-[#0F172A] hover:border-[#64748B]"
                >
                  {showAllSame ? t("compare_view.same_less") : t("compare_view.same_more", { count: sameShown.length - SAME_SHOWN })}
                </button>
              )}
            </section>
          )}
        </div>

        {/* ── More details: every other row that differs ── */}
        {moreRows.length > 0 && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-serif text-[24px] font-bold text-[#0F172A]">{t("compare_view.sec_more")}</h3>
              <button
                type="button"
                onClick={() => { setShowMore((v) => !v); closeTip(); }}
                aria-expanded={showMore}
                className="min-h-[48px] inline-flex items-center gap-2 rounded-xl border-[1.5px] border-[#CBD5E1] bg-white px-4 text-[15px] font-semibold text-[#0F172A] hover:border-[#64748B]"
              >
                {showMore ? <ChevronUp className="h-5 w-5" aria-hidden="true" /> : <ChevronDown className="h-5 w-5" aria-hidden="true" />}
                {showMore ? t("compare_view.more_hide") : t("compare_view.show_more", { count: moreRows.length })}
              </button>
            </div>
            {showMore && <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{moreRows.map((row) => questionCard(row, false))}</div>}
          </section>
        )}

        {/* ── Extra rows (the advisor's hospitals): their head, then one column per plan ── */}
        {extra && (
          <section aria-label={extra.title} className="rounded-[20px] border border-[#E2E8F0] bg-white p-5 space-y-4 min-w-0">
            {extra.head}
            {extra.rows.map((r) => (
              <div key={r.key} className="border-t border-[#E2E8F0] pt-4 space-y-3 min-w-0">
                <div className="min-w-0">{r.label}</div>
                <div className={`grid grid-cols-1 gap-3 ${n >= 3 ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2"} ${n >= 4 ? "xl:grid-cols-4" : ""}`}>
                  {r.cells.map((c, i) => (
                    <div key={i} className="flex items-start gap-2.5 min-w-0">
                      <PlanBadge i={i} size={26} />
                      <div className="min-w-0 flex-1">{c}</div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
            {extra.foot && <div className="border-t border-[#E2E8F0] pt-3">{extra.foot}</div>}
          </section>
        )}

        <p className="text-[15px] text-[#475569] leading-relaxed">
          {t("compare_view.footer_1")} <span className="font-semibold">{t("compare_view.add_on")}</span> {t("compare_view.footer_2")}
        </p>
      </div>

      {tip && (
        <div
          role="tooltip"
          className="fixed z-50 max-w-[300px] rounded-xl bg-[#0B1120] text-white px-3.5 py-3 text-[15px] leading-relaxed shadow-xl pointer-events-none"
          style={{ left: tip.x, top: tip.y, transform: `translate(-50%, ${tip.below ? "0" : "-100%"})`, maxWidth: "min(300px, calc(100vw - 24px))" }}
        >
          <span className="block font-bold mb-0.5">{tip.title}</span>
          {tip.body}
        </div>
      )}
    </div>
  );
}
