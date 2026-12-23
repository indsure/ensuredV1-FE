import type { ReactNode } from "react";
import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { DEMO_URL, openCalendly } from "@/lib/calendly";
import { useCommercialCopy } from "./copy";

/* The pieces that introduce IndSure Commercial on /agent, /advisors/pricing, /advisors/features and /commercial.
   Firms and insurers in the panels are made up. */

const buttonLook = {
  primary: "bg-[var(--color-cta)] text-white hover:bg-[var(--color-cta-hover)]",
  outline: "border border-[var(--color-border-medium)] bg-white text-[var(--color-text-main)] hover:border-[var(--color-teal-600)] hover:text-[var(--color-teal-700)]",
  white: "bg-white text-[var(--color-navy-900)] hover:bg-slate-200",
  ghost: "border border-white/45 text-white hover:border-white",
};
type Look = keyof typeof buttonLook;

export const buttonClass = (look: Look) =>
  `inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-lg px-6 text-center text-base font-semibold transition-colors sm:w-auto ${buttonLook[look]}`;

export function DemoLink({ look }: { look: Look }) {
  const c = useCommercialCopy();
  return (
    <a href={DEMO_URL} target="_blank" rel="noopener noreferrer" onClick={openCalendly} className={buttonClass(look)}>
      {c.demo}
    </a>
  );
}

export function Buttons({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`flex flex-col gap-3 sm:flex-row sm:flex-wrap ${className}`}>{children}</div>;
}

const chipLook = { green: "bg-green-100 text-green-800", amber: "bg-amber-100 text-amber-800", red: "bg-red-100 text-red-800" };
export function Chip({ tone, children }: { tone: keyof typeof chipLook; children: ReactNode }) {
  return <span className={`inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-sm font-semibold ${chipLook[tone]}`}>{children}</span>;
}

/* The portal is in English only, so its panel is too, in both site languages. */
const menu: [string, string[]][] = [
  ["Operations", ["Today", "Customers", "Bulk upload", "Policy register", "Renewals due"]],
  ["Accounts", ["Business report", "Brokerage received", "Locked reports"]],
];
const policies: { who: string; what: string; ends: string; premium: string; paid: "Paid" | "Part paid" | "Unpaid" }[] = [
  { who: "Konkan Bulk Carriers Pvt Ltd", what: "Marine Hull & Machinery", ends: "31/03/2027", premium: "USD 33,984", paid: "Paid" },
  { who: "Konkan Bulk Carriers Pvt Ltd", what: "Protection & Indemnity", ends: "19/02/2027", premium: "USD 56,640", paid: "Part paid" },
  { who: "Konkan Bulk Carriers Pvt Ltd", what: "Group Mediclaim Policy", ends: "14/11/2027", premium: "₹7,55,200", paid: "Unpaid" },
  { who: "Deccan Agro Exports LLP", what: "Marine Cargo, open policy", ends: "31/05/2027", premium: "₹59,000", paid: "Paid" },
  { who: "Deccan Agro Exports LLP", what: "Standard Fire and Special Perils", ends: "30/06/2027", premium: "₹1,32,750", paid: "Paid" },
  { who: "Deccan Agro Exports LLP", what: "Group Personal Accident Policy", ends: "30/06/2027", premium: "₹48,380", paid: "Unpaid" },
];
const paidTone = { Paid: "green", "Part paid": "amber", Unpaid: "red" } as const;

export function RegisterPanel() {
  const c = useCommercialCopy();
  const cols = "lg:grid lg:grid-cols-[1.75fr_1.75fr_0.8fr_0.9fr_0.75fr] lg:items-center lg:gap-4";
  return (
    <div
      role="img"
      aria-label={c.panelAria}
      className="grid overflow-hidden rounded-2xl border border-[var(--color-border-medium)] bg-[var(--color-cream-main)] shadow-[0_24px_60px_-30px_rgba(15,23,42,0.35)] lg:grid-cols-[208px_1fr]"
    >
      <div className="hidden bg-[var(--color-navy-900)] px-3 py-5 text-sm text-slate-300 lg:block">
        <p className="px-2.5 pb-2 text-[15px] font-bold text-white">IndSure Commercial</p>
        {menu.map(([group, items]) => (
          <div key={group}>
            <p className="px-2.5 pb-1 pt-3 font-semibold text-slate-400">{group}</p>
            {items.map((x) => (
              <p key={x} className={`rounded-lg px-2.5 py-1.5 ${x === "Policy register" ? "bg-teal-900/60 font-semibold text-teal-300" : ""}`}>{x}</p>
            ))}
          </div>
        ))}
      </div>
      <div className="min-w-0 p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4">
          <p className="font-serif text-xl font-bold tracking-tight text-[var(--color-navy-900)] sm:text-2xl">Policy register</p>
          <span className="text-sm text-[var(--color-text-secondary)]">{c.illustrative}</span>
        </div>
        <div className="overflow-hidden rounded-xl border border-[var(--color-border-light)] bg-white text-[15px] text-[var(--color-text-main)]">
          <div className={`hidden border-b border-[var(--color-border-light)] px-4 py-2.5 text-sm font-semibold text-[var(--color-text-secondary)] ${cols}`}>
            <span>Insured</span><span>Policy</span><span>Ends</span><span className="text-right">Net premium</span><span>Payment</span>
          </div>
          {policies.map((p, i) => (
            <div
              key={p.what}
              className={`grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 border-t border-[var(--color-border-light)] px-4 py-3 first:border-t-0 lg:[&:nth-child(2)]:border-t-0 ${cols} ${i > 3 ? "max-lg:hidden" : ""}`}
            >
              <span className="col-span-2 font-semibold lg:col-span-1">{p.who}</span>
              <span>{p.what}</span>
              <span className="text-right tabular-nums lg:order-2">{p.premium}</span>
              <span className="tabular-nums lg:order-1">{p.ends}</span>
              <span className="text-right lg:order-3 lg:text-left"><Chip tone={paidTone[p.paid]}>{p.paid}</Chip></span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function FourPoints() {
  const c = useCommercialCopy();
  return (
    <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4 lg:gap-8">
      {c.four.map(([title, body]) => (
        <div key={title} className="border-t-2 border-[var(--color-navy-900)] pt-3.5">
          <h3 className="font-sans text-lg font-bold tracking-tight text-[var(--color-navy-900)]">{title}</h3>
          <p className="mt-1.5 text-base leading-relaxed text-[var(--color-text-secondary)]">{body}</p>
        </div>
      ))}
    </div>
  );
}

/** Top of /agent: the visitor picks the advisor or the business portal. */
export function TwoDoors() {
  const c = useCommercialCopy();
  const row = "grid grid-cols-[1fr_auto] gap-x-4 px-4 py-3 text-[15px]";
  return (
    <section className="relative mx-auto max-w-[1280px] px-5 pb-14 pt-12 sm:px-10 lg:px-20 lg:pb-20 lg:pt-16">
      <h1 className="max-w-4xl text-balance font-serif text-4xl font-bold leading-[1.07] tracking-[-0.035em] text-[var(--color-navy-900)] sm:text-5xl lg:text-[58px] [html[lang=hi]_&]:leading-[1.3]">
        {c.doorsH}
      </h1>
      <p className="mt-4 max-w-2xl text-lg leading-relaxed text-[var(--color-text-secondary)]">{c.doorsSub}</p>

      <div className="mt-8 grid gap-5 lg:mt-10 lg:grid-cols-2">
        <div className="flex flex-col gap-4 rounded-2xl border border-[var(--color-border-light)] bg-white p-5 sm:p-8">
          <p className="text-[15px] font-semibold text-[var(--color-teal-700)]">{c.advisorFor}</p>
          <h2 className="font-serif text-3xl font-bold tracking-tight text-[var(--color-navy-900)]">{c.advisorName}</h2>
          <p className="text-base leading-relaxed text-[var(--color-text-secondary)]">{c.advisorBody}</p>
          <div className="divide-y divide-[var(--color-border-light)] rounded-xl border border-[var(--color-border-light)]">
            {[["Vikram Singh", c.in3, c.health, "₹42,000"], ["Meena Patel", c.in6, c.health, "₹28,500"]].map(([name, when, kind, amount], i) => (
              <div key={name} className={row}>
                <span className="font-semibold text-[var(--color-navy-900)]">{name}</span>
                <span className={`text-right text-sm ${i === 0 ? "font-semibold text-red-700" : "text-[var(--color-text-secondary)]"}`}>{when}</span>
                <span className="text-sm text-[var(--color-text-secondary)]">{kind}</span>
                <span className="text-right text-sm tabular-nums text-[var(--color-text-secondary)]">{amount}</span>
              </div>
            ))}
          </div>
          <Buttons>
            <Link href="/agent/signup/step1" className={buttonClass("primary")}>{c.startFree}</Link>
            <Link href="/agent/login" className={buttonClass("outline")}>{c.logIn}</Link>
          </Buttons>
          {/* claim-source: Free and Agent tiers on pages/advisors-pricing.tsx, checked 2026-12-23. */}
          <p className="mt-auto text-[15px] text-[var(--color-text-secondary)]">{c.advisorFoot}</p>
        </div>

        <div className="on-ink flex flex-col gap-4 rounded-2xl bg-[var(--color-navy-900)] p-5 sm:p-8">
          <p className="text-[15px] font-semibold text-teal-300">{c.forFirms}</p>
          <h2 className="font-serif text-3xl font-bold tracking-tight text-white">IndSure Commercial</h2>
          <p className="text-base leading-relaxed text-slate-300">{c.firmBody}</p>
          <div className="divide-y divide-slate-700 rounded-xl border border-slate-700">
            {[["Konkan Bulk Carriers Pvt Ltd", c.in12, c.hull, "USD 33,984"], ["Deccan Agro Exports LLP", c.in27, c.cargo, "₹59,000"]].map(([name, when, kind, amount], i) => (
              <div key={name} className={row}>
                <span className="font-semibold text-white">{name}</span>
                <span className={`text-right text-sm ${i === 0 ? "font-semibold text-red-300" : "text-slate-300"}`}>{when}</span>
                <span className="text-sm text-slate-300">{kind}</span>
                <span className="text-right text-sm tabular-nums text-slate-300">{amount}</span>
              </div>
            ))}
          </div>
          <Buttons>
            <DemoLink look="white" />
            <Link href="/corporate" className={buttonClass("ghost")}>{c.signIn}</Link>
          </Buttons>
          <p className="mt-auto text-[15px] text-slate-300">
            {c.firmFoot}{" "}
            <Link href="/commercial" className="inline-flex min-h-11 items-center font-semibold text-teal-300 underline underline-offset-4 sm:min-h-0">{c.firmMore}</Link>
          </p>
        </div>
      </div>
      <p className="mt-3.5 text-sm text-[var(--color-text-secondary)]">{c.doorsNote}</p>
    </section>
  );
}

/** The Commercial section further down /agent. */
export function CommercialSection() {
  const c = useCommercialCopy();
  return (
    <section id="commercial" className="scroll-mt-20 border-t border-[var(--color-border-light)] bg-white py-14 lg:py-20">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-9 px-5 sm:px-10 lg:px-20">
        <div className="max-w-3xl">
          <h2 className="max-w-2xl text-balance font-serif text-3xl font-bold leading-tight tracking-[-0.03em] text-[var(--color-navy-900)] sm:text-4xl">{c.secH}</h2>
          <p className="mt-3 max-w-2xl text-lg leading-relaxed text-[var(--color-text-secondary)]">{c.secSub}</p>
        </div>
        <RegisterPanel />
        <FourPoints />
        <Buttons>
          <Link href="/commercial" className={buttonClass("primary")}>{c.see} <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
          <DemoLink look="outline" />
        </Buttons>
      </div>
    </section>
  );
}

/** The row under the advisor plans, on /agent and /advisors/pricing. */
export function CommercialPlanRow() {
  const c = useCommercialCopy();
  return (
    <div className="on-ink grid gap-6 rounded-2xl bg-[var(--color-navy-900)] p-6 text-left sm:p-8 lg:grid-cols-[1.1fr_1.4fr_auto] lg:items-center lg:gap-10">
      <div>
        <h3 className="font-serif text-2xl font-bold tracking-tight text-white">IndSure Commercial</h3>
        <p className="mt-1.5 text-base leading-relaxed text-slate-300">{c.planBody}</p>
        <p className="mt-3 text-base font-semibold text-white">{c.planPrice}</p>
      </div>
      <ul className="grid gap-x-6 gap-y-2.5 text-[15px] leading-snug text-slate-200 sm:grid-cols-2">
        {c.planPoints.map((p) => <li key={p} className="border-l-2 border-teal-400 pl-3">{p}</li>)}
      </ul>
      <div className="flex flex-col gap-3 sm:flex-row lg:flex-col">
        <DemoLink look="white" />
        <Link href="/commercial" className={buttonClass("ghost")}>{c.what}</Link>
      </div>
    </div>
  );
}

/** The box at the end of /advisors/features. */
export function CommercialFeatureBox() {
  const c = useCommercialCopy();
  return (
    <section className="rounded-2xl border border-[var(--color-border-light)] bg-white p-6 text-left sm:p-8">
      <h2 className="font-sans text-xl font-bold tracking-tight text-[var(--color-navy-900)] sm:text-2xl">{c.featH}</h2>
      <p className="mb-7 mt-2 max-w-2xl text-base leading-relaxed text-[var(--color-text-secondary)]">{c.featSub}</p>
      <FourPoints />
      <Link href="/commercial" className="mt-5 inline-flex min-h-11 items-center gap-2 text-base font-semibold text-[var(--color-teal-700)] underline underline-offset-4">
        {c.featLink}
      </Link>
    </section>
  );
}
