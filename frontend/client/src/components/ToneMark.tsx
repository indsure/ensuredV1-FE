import type { Tone } from "@/lib/wordingProfile";

/**
 * The marks used by compare and the calculator's plan picks. A tone is a shape as well as a
 * colour (tick, !, cross, ?), so it reads without colour vision and in a black-and-white print.
 * Explicit hex on purpose: the shadcn colour tokens are not defined in this Tailwind theme.
 */
export const TONE_STYLE: Record<Tone, { fill: string; bg: string; fg: string }> = {
  good: { fill: "#15803D", bg: "#F0FDF4", fg: "#14532D" },
  limit: { fill: "#B45309", bg: "#FFF7ED", fg: "#7C2D12" },
  bad: { fill: "#B91C1C", bg: "#FEF2F2", fg: "#7F1D1D" },
  unknown: { fill: "#64748B", bg: "#F1F5F9", fg: "#334155" },
};

/** A plan's letter colour (A navy, B teal, C indigo, D plum). Kept clear of the tone colours
 *  so a plan's colour never reads as a verdict. */
export const PLAN_COLOURS = ["#0B1120", "#0F766E", "#4338CA", "#9D174D"];
export const planColour = (i: number) => PLAN_COLOURS[i % PLAN_COLOURS.length];
export const planLetter = (i: number) => String.fromCharCode(65 + i);

export function ToneMark({ tone, size = 28 }: { tone: Tone; size?: number }) {
  const icon = Math.round(size * 0.55);
  return (
    <span
      aria-hidden="true"
      className="inline-grid place-items-center rounded-full flex-shrink-0"
      style={{ width: size, height: size, backgroundColor: TONE_STYLE[tone].fill }}
    >
      <svg width={icon} height={icon} viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
        {tone === "good" && <path d="M5 12.5l4.5 4.5L19 7.5" />}
        {tone === "limit" && <><path d="M12 6v8" /><path d="M12 18.5v.01" /></>}
        {tone === "bad" && <><path d="M7 7l10 10" /><path d="M17 7L7 17" /></>}
        {tone === "unknown" && <><path d="M9.2 9a2.9 2.9 0 1 1 4 2.7c-.8.4-1.2 1-1.2 1.9" /><path d="M12 18v.01" /></>}
      </svg>
    </span>
  );
}

/** "Same in every plan": a grey equals sign, never a green tick ("Maternity: Not covered" with
 *  a tick read as good). */
export function SameMark({ size = 24 }: { size?: number }) {
  return (
    <span aria-hidden="true" className="inline-grid place-items-center rounded-full flex-shrink-0 bg-[#E2E8F0]" style={{ width: size, height: size }}>
      <svg width={Math.round(size * 0.6)} height={Math.round(size * 0.6)} viewBox="0 0 24 24" fill="none" stroke="#475569" strokeWidth={3} strokeLinecap="round">
        <path d="M6 9.5h12" /><path d="M6 14.5h12" />
      </svg>
    </span>
  );
}

/** The plan's letter in its colour. */
export function PlanBadge({ i, size = 28 }: { i: number; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-grid place-items-center flex-shrink-0 text-white font-serif font-bold"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), backgroundColor: planColour(i), fontSize: Math.round(size * 0.52) }}
    >
      {planLetter(i)}
    </span>
  );
}

/** A plan's marks as a ring, its count of good marks in the middle. Pure CSS (conic gradient),
 *  so it renders the same on the server. */
export function MarkRing({ marks, good, size = 104, label }: { marks: Tone[]; good: number; size?: number; label: string }) {
  const n = marks.length;
  const seg = 360 / Math.max(n, 1);
  const gap = n > 1 ? Math.min(4, seg * 0.12) : 0;
  const stops = marks
    .map((m, k) => {
      const a = k * seg;
      return `${TONE_STYLE[m].fill} ${a}deg ${a + seg - gap}deg, #FFFFFF ${a + seg - gap}deg ${a + seg}deg`;
    })
    .join(", ");
  const inner = Math.round(size * 0.68);
  return (
    <span
      aria-hidden="true"
      className="relative inline-grid place-items-center rounded-full flex-shrink-0"
      style={{ width: size, height: size, background: `conic-gradient(from -${gap / 2}deg, ${stops})` }}
    >
      <span className="grid place-items-center rounded-full bg-white text-center leading-none" style={{ width: inner, height: inner }}>
        <span>
          <span className="block font-serif font-bold text-[#0F172A]" style={{ fontSize: Math.round(size * 0.3) }}>{good}</span>
          <span className="block text-[14px] font-semibold text-[#475569] mt-0.5">{label}</span>
        </span>
      </span>
    </span>
  );
}
