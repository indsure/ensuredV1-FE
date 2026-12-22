/* ============================================================
   PUBLIC-SITE ELEMENT KIT
   ------------------------------------------------------------
   The marketing pages were nine separate inventions of the same
   four things: a section, a section heading, a coloured chip and
   a stat. Each page picked its own padding, its own eyebrow
   treatment and its own grey. This is that vocabulary, once.

   Two rules hold across everything here:

   1. Colour means a line of business. Teal is health, cyan is
      life, amber is motor, blue is travel, pink is home, violet
      is business. Colour is never decoration alone.
   2. Nothing is smaller than 14px, and no muted text sits below
      4.5:1. The audience is 40+ on a mid-range Android in
      daylight.
   ============================================================ */

import { Link } from "wouter";
import type { LucideIcon } from "lucide-react";
import { Reveal } from "@/components/motion";

/* ─────────────────── LINE OF BUSINESS ─────────────────── */

export type Lob =
  | "health" | "life" | "motor" | "home" | "travel" | "business" | "general";

export const LOB: Record<Lob, { accent: string; wash: string; label: string }> = {
  health:   { accent: "var(--lob-health)",   wash: "var(--lob-health-wash)",   label: "Health" },
  life:     { accent: "var(--lob-life)",     wash: "var(--lob-life-wash)",     label: "Term life" },
  motor:    { accent: "var(--lob-motor)",    wash: "var(--lob-motor-wash)",    label: "Motor" },
  home:     { accent: "var(--lob-home)",     wash: "var(--lob-home-wash)",     label: "Home" },
  travel:   { accent: "var(--lob-travel)",   wash: "var(--lob-travel-wash)",   label: "Travel" },
  business: { accent: "var(--lob-business)", wash: "var(--lob-business-wash)", label: "Business" },
  general:  { accent: "var(--lob-general)",  wash: "var(--lob-general-wash)",  label: "General" },
};

/* ─────────────────── SECTION ─────────────────── */

export type Surface = "cream" | "white" | "mint" | "sand" | "ink";

const SURFACE: Record<Surface, string> = {
  cream: "var(--surface-cream)",
  white: "var(--surface-white)",
  mint: "var(--surface-mint)",
  sand: "var(--surface-sand)",
  ink: "var(--surface-ink)",
};

/**
 * One section of a page. `surface` is what gives a page its
 * rhythm: alternate them so a visitor can see where one idea ends
 * and the next begins. Never run two identical surfaces in a row.
 */
export function Section({
  children,
  surface = "cream",
  className = "",
  id,
  bordered = false,
  size = "base",
}: {
  children: React.ReactNode;
  surface?: Surface;
  className?: string;
  id?: string;
  /** Hairline above the section. Use between two pale surfaces. */
  bordered?: boolean;
  size?: "tight" | "base" | "loose";
}) {
  const pad =
    size === "tight" ? "py-12 sm:py-16" :
    size === "loose" ? "py-20 sm:py-28 lg:py-32" :
    "py-16 sm:py-20 lg:py-24";

  const ink = surface === "ink";

  return (
    <section
      id={id}
      className={`${pad} ${bordered ? "border-t border-[var(--color-border-light)]" : ""} ${ink ? "on-ink" : ""} ${className}`}
      style={{ backgroundColor: SURFACE[surface], scrollMarginTop: "6rem" }}
    >
      {children}
    </section>
  );
}

/* ─────────────────── EYEBROW ─────────────────── */

/**
 * The small label above a heading. 13px rather than the 10-11px
 * the site used to use, and it carries its line-of-business colour
 * rather than always being grey.
 */
export function Eyebrow({
  children,
  accent = "var(--color-teal-600)",
  icon: Icon,
  className = "",
}: {
  children: React.ReactNode;
  accent?: string;
  icon?: LucideIcon;
  className?: string;
}) {
  return (
    <span
      // 14px, not 13. This eyebrow is the shared one, so a single pixel here is
      // every section heading on every marketing page — six of them on
      // /policychecker alone — sitting under the legibility floor at once.
      className={`inline-flex items-center gap-2 text-sm font-bold uppercase tracking-[0.14em] ${className}`}
      style={{ color: accent }}
    >
      {Icon ? <Icon className="w-4 h-4 shrink-0" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

/* ─────────────────── SECTION HEADING ─────────────────── */

export function SectionHeading({
  eyebrow,
  title,
  sub,
  accent = "var(--color-teal-600)",
  align = "left",
  icon,
  onInk = false,
  className = "",
}: {
  eyebrow?: string;
  title: React.ReactNode;
  sub?: React.ReactNode;
  accent?: string;
  align?: "left" | "center";
  icon?: LucideIcon;
  onInk?: boolean;
  className?: string;
}) {
  const centered = align === "center";

  return (
    <Reveal className={`flex flex-col gap-4 ${centered ? "items-center text-center" : ""} ${className}`}>
      {eyebrow ? (
        <Eyebrow accent={onInk ? "var(--color-teal-400)" : accent} icon={icon}>
          {eyebrow}
        </Eyebrow>
      ) : null}

      <h2
        className={`font-serif font-bold tracking-[-0.025em] leading-[1.1] text-3xl sm:text-4xl lg:text-[2.75rem] ${centered ? "max-w-3xl" : "max-w-2xl"}`}
        style={{ color: onInk ? "#FFFFFF" : "var(--color-navy-900)" }}
      >
        {title}
      </h2>

      <span
        className="rule-accent"
        style={onInk ? undefined : { background: `linear-gradient(90deg, ${accent}, ${accent}55)` }}
      />

      {sub ? (
        <p
          className={`text-base sm:text-lg leading-relaxed ${centered ? "max-w-2xl" : "max-w-xl"}`}
          style={{ color: onInk ? "var(--color-white-muted)" : "var(--color-text-secondary)" }}
        >
          {sub}
        </p>
      ) : null}
    </Reveal>
  );
}

/* ─────────────────── LOB CHIP ─────────────────── */

/* ─────────────────── FEATURE CARD ─────────────────── */

/* ─────────────────── STAT ─────────────────── */

/* ─────────────────── PANEL ─────────────────── */

export const PANEL_SHADOW =
  "0 0 0 1px rgba(15,23,42,0.07), 0 2px 2px -1px rgba(15,23,42,0.02), 0 6px 6px -3px rgba(15,23,42,0.02), 0 14px 14px -7px rgba(15,23,42,0.018), 0 28px 28px -14px rgba(15,23,42,0.018), 0 56px 56px -28px rgba(15,23,42,0.02)";

/* ─────────────────── BUTTONS ─────────────────── */

export function CTA({
  href,
  children,
  variant = "primary",
  className = "",
  onClick,
  icon: Icon,
}: {
  href?: string;
  children: React.ReactNode;
  variant?: "primary" | "secondary" | "ghost-ink";
  className?: string;
  onClick?: () => void;
  icon?: LucideIcon;
}) {
  const base =
    "inline-flex h-[52px] items-center justify-center gap-2 rounded-lg px-6 text-base font-semibold transition-all duration-200";

  const look =
    variant === "primary"
      ? "bg-[var(--color-cta)] text-white hover:bg-[#0F766E] hover:-translate-y-0.5 hover:shadow-[0_10px_24px_-8px_rgba(13,148,136,0.6)]"
      : variant === "secondary"
        ? "bg-white border border-[var(--color-border-medium)] text-[var(--color-text-main)] hover:border-[var(--color-teal-600)] hover:text-[var(--color-teal-600)]"
        : "border border-white/30 text-white hover:bg-white/10 hover:border-white/60";

  const cls = `${base} ${look} ${className}`;
  const inner = (
    <>
      {children}
      {Icon ? <Icon className="h-4 w-4" aria-hidden="true" /> : null}
    </>
  );

  if (href) {
    return <Link href={href} className={cls} onClick={onClick}>{inner}</Link>;
  }
  return <button type="button" className={cls} onClick={onClick}>{inner}</button>;
}
