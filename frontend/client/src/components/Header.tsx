import { useState, useEffect } from "react";
import { Link, useLocation } from "wouter";
import {
  Menu, X, ChevronDown, Building2, ScanSearch, Calculator,
  Scale, Hospital, ArrowRight, LogIn,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { motion, AnimatePresence } from "motion/react";
import { useStaticFirstPaint } from "@/lib/staticFirstPaint";
import { useLanguage, LanguageToggle } from "@/i18n/LanguageContext";
import { COMMERCIAL_ON } from "@/lib/commercial";
import { ProfessionalsMenu } from "@/components/ProfessionalsMenu";

/* ============================================================
   SITE HEADER

   The nav used to be absolutely centred on the container while the
   right-hand cluster was 290px wide, which left a 309px void after
   the logo and only 71px before "For advisors". It measured as
   perfectly centred and read as shoved to the right.

   It is now anchored to the logo and left to flow, so the two
   groups balance against the edges of the page instead of against
   an invisible midpoint.
   ============================================================ */

const navLinks = [
  // Labels are translation keys; they are turned into words where rendered.
  { label: "site.nav_how", href: "/how-it-works" },
  { label: "site.nav_why", href: "/why-indsure" },
  { label: "site.nav_pricing", href: "/pricing" },
  { label: "site.nav_blog", href: "/blog" },
];

/* Each tool carries its own colour and a line saying what it does.
   The audit's note that two of these labels were vague was really a
   symptom of a menu of four bare nouns. */
const toolsItems = [
  {
    label: "site.tool_check",
    href: "/policychecker",
    desc: "site.tool_check_desc",
    icon: ScanSearch,
    accent: "var(--lob-health)",
    wash: "var(--lob-health-wash)",
  },
  {
    label: "site.tool_calc",
    href: "/calculator",
    desc: "site.tool_calc_desc",
    icon: Calculator,
    accent: "var(--lob-life)",
    wash: "var(--lob-life-wash)",
  },
  {
    label: "site.tool_compare",
    href: "/compare",
    desc: "site.tool_compare_desc",
    icon: Scale,
    accent: "var(--lob-motor)",
    wash: "var(--lob-motor-wash)",
  },
  {
    label: "site.tool_hospital",
    href: "/find-provider",
    desc: "site.tool_hospital_desc",
    icon: Hospital,
    accent: "var(--lob-travel)",
    wash: "var(--lob-travel-wash)",
  },
];

export function Header() {
  const [location] = useLocation();
  const { t } = useLanguage();
  const [isScrolled, setIsScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // Prerendered first paint shows the header in place; see lib/staticFirstPaint.
  const staticPaint = useStaticFirstPaint();

  // Hooks MUST come before any conditional return
  useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > 20);
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location]);

  /* An open menu that scrolls the page behind it loses the visitor's
     place the moment they close it. */
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [mobileMenuOpen]);

  // Agent / Admin pages manage their own nav — render nothing here
  // /corporate (the beta-only corporate portal) carries its own navigation too.
  if (location.startsWith("/agent") || location.startsWith("/admin") || location.startsWith("/corporate")) {
    return null;
  }

  // /start is the reel campaign landing page. Site nav on it is five ways for
  // a cold visitor to not sign up, so it carries its own logo and one CTA.
  if (location === "/start") {
    return null;
  }

  const toolsActive = toolsItems.some((t) => location === t.href);

  return (
    <motion.header
      initial={staticPaint ? false : { opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      className={`fixed top-0 left-0 right-0 z-50 border-b transition-[padding,background-color,border-color,box-shadow] duration-300 ${
        isScrolled
          ? "py-2.5 border-[var(--color-border-light)] bg-[color-mix(in_srgb,var(--color-cream-main)_88%,transparent)] backdrop-blur-md shadow-[0_1px_20px_-8px_rgba(15,23,42,0.18)]"
          : "py-4 border-transparent bg-[var(--color-cream-main)]"
      }`}
    >
      <div className="container-editorial flex items-center justify-between gap-6 lg:gap-3 xl:gap-6">

        {/* ─── LEFT: Logo + Nav ─── */}
        <div className="flex items-center gap-8 lg:gap-4 xl:gap-11 min-w-0">
          <Link href="/" aria-label={t("site.home_aria")} className="shrink-0">
            <img
              src="/logo.png" width={784} height={599}
              alt="IndSure"
              className={`w-auto transition-[height,transform] duration-300 hover:scale-[1.04] ${isScrolled ? "h-9" : "h-11"}`}
            />
          </Link>

          <nav className="hidden lg:flex items-center xl:gap-1" aria-label={t("site.main_nav")}>
            {navLinks.slice(0, 2).map((item) => (
              <NavLink key={item.href} {...item} active={location === item.href} />
            ))}

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  className={`group relative flex items-center gap-1 whitespace-nowrap rounded-lg px-3 lg:px-2 xl:px-3 py-2 text-[15px] font-medium outline-none transition-colors ${
                    toolsActive
                      ? "text-[var(--color-teal-600)]"
                      : "text-[var(--color-text-secondary)] hover:text-[var(--color-navy-900)]"
                  }`}
                >
                  {t("site.tools")}
                  <ChevronDown className="h-3.5 w-3.5 transition-transform duration-200 group-data-[state=open]:rotate-180" />
                  {toolsActive ? <ActiveRule /> : null}
                </button>
              </DropdownMenuTrigger>

              <DropdownMenuContent
                align="start"
                sideOffset={14}
                className="w-[340px] rounded-2xl border border-[var(--color-border-light)] bg-white p-2 shadow-[0_24px_60px_-20px_rgba(15,23,42,0.28)]"
              >
                {toolsItems.map((item) => (
                  <DropdownMenuItem key={item.href} asChild className="p-0 focus:bg-transparent data-[highlighted]:bg-transparent">
                    <Link
                      href={item.href}
                      className="group flex w-full cursor-pointer items-start gap-3 rounded-xl p-3 transition-colors hover:bg-[var(--color-cream-main)]"
                    >
                      <span
                        className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-transform duration-200 group-hover:scale-110"
                        style={{ backgroundColor: item.wash, color: item.accent }}
                      >
                        <item.icon className="h-[18px] w-[18px]" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-semibold text-[var(--color-navy-900)]">
                          {t(item.label)}
                        </span>
                        <span className="block text-sm leading-snug text-[var(--color-text-secondary)]">
                          {t(item.desc)}
                        </span>
                      </span>
                    </Link>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {navLinks.slice(2).map((item) => (
              <NavLink key={item.href} {...item} active={location === item.href} />
            ))}
          </nav>
        </div>

        {/* ─── RIGHT: advisor path, then the consumer CTAs ─── */}
        <div className="hidden lg:flex items-center gap-3 shrink-0">
          {/* Wide screens only: at 1024px the bar is already full. The footer
              and the phone menu carry the toggle for everything narrower. */}
          <div className="hidden xl:block"><LanguageToggle /></div>
          {/* Advisors are a different audience, not a fifth nav item. The
              divider is what says so.

              This is an <a>, not a button with an onClick: a button is
              invisible to a crawler, and /agent's only other internal link is
              in the footer. */}
          {COMMERCIAL_ON ? <ProfessionalsMenu /> : (
            <Link
              href="/agent"
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-[15px] font-medium text-[var(--color-text-secondary)] outline-none transition-colors hover:text-[var(--color-teal-600)]"
            >
              <Building2 className="h-4 w-4" aria-hidden="true" />
              {t("site.advisor_portal")}
            </Link>
          )}

          <span className="h-5 w-px bg-[var(--color-border-medium)]" aria-hidden="true" />

          {/* Log in used to be a grey text link beside a filled CTA, so the
             one control an existing customer came for read as the least
             important thing in the bar. It is a button now. */}
          <Link
            href="/login"
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[var(--color-border-medium)] bg-white px-3.5 text-[15px] font-semibold text-[var(--color-navy-900)] transition-colors hover:border-[var(--color-teal-600)] hover:text-[var(--color-teal-600)]"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            {t("site.log_in")}
          </Link>

          <Link
            href="/signup"
            className="group inline-flex h-10 items-center gap-1.5 rounded-lg bg-[var(--color-cta)] px-4 text-[15px] font-semibold text-white transition-all duration-200 hover:bg-[#0F766E] hover:shadow-[0_8px_20px_-6px_rgba(13,148,136,0.65)]"
          >
            {t("site.get_started")}
            <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
          </Link>
        </div>

        {/* ─── MOBILE: LOG IN, THEN THE MENU ─── */}
        {/* Log in was reachable on a phone only by opening the hamburger and
           scrolling past four marketing links and a sign-up CTA. Someone who
           already has an account should not have to hunt for the door. The four
           auth pages render no Header at all, so this cannot point at the
           screen the visitor is already on. */}
        <div className="flex items-center gap-2 lg:hidden">
          <Link
            href="/login"
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--color-border-medium)] bg-white px-3 text-[15px] font-semibold text-[var(--color-navy-900)] transition-colors hover:border-[var(--color-teal-600)] hover:text-[var(--color-teal-600)]"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            {t("site.log_in")}
          </Link>
          <button
            className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--color-navy-900)] transition-colors hover:bg-[var(--color-cream-dark)]"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            aria-label={mobileMenuOpen ? t("site.close_menu") : t("site.open_menu")}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-nav"
          >
            {mobileMenuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </div>
      </div>

      {/* ─── MOBILE NAV ─── */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="lg:hidden overflow-hidden border-t border-[var(--color-border-light)] bg-[var(--color-cream-main)] shadow-xl"
            id="mobile-nav"
          >
            <div className="container-editorial max-h-[calc(100vh-5rem)] space-y-1 overflow-y-auto overscroll-contain py-5">
              <div className="flex items-center justify-between px-3 pb-3">
                <span className="text-[13px] font-bold uppercase tracking-[0.14em] text-[var(--color-text-secondary)]">{t("site.language")}</span>
                <LanguageToggle />
              </div>
              {navLinks.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`block rounded-lg px-3 py-3 text-base font-semibold transition-colors hover:bg-[var(--color-cream-dark)] ${
                    location === item.href
                      ? "text-[var(--color-teal-600)]"
                      : "text-[var(--color-navy-900)]"
                  }`}
                  onClick={() => setMobileMenuOpen(false)}
                >
                  {t(item.label)}
                </Link>
              ))}

              <div className="px-3 pb-1 pt-4">
                <span className="text-[13px] font-bold uppercase tracking-[0.14em] text-[var(--color-text-secondary)]">
                  {t("site.tools")}
                </span>
              </div>

              {toolsItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="flex items-start gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-[var(--color-cream-dark)]"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <span
                    className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
                    style={{ backgroundColor: item.wash, color: item.accent }}
                  >
                    <item.icon className="h-[18px] w-[18px]" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold text-[var(--color-navy-900)]">
                      {t(item.label)}
                    </span>
                    <span className="block text-sm leading-snug text-[var(--color-text-secondary)]">
                      {t(item.desc)}
                    </span>
                  </span>
                </Link>
              ))}

              <div className="my-3 border-t border-[var(--color-border-light)]" />

              <Link
                href="/signup"
                className="block rounded-lg bg-[var(--color-cta)] px-3 py-3.5 text-center text-base font-semibold text-white transition-colors hover:bg-[#0F766E]"
                onClick={() => setMobileMenuOpen(false)}
              >
                {t("site.get_started")}
              </Link>

              {/* No "Log in" here: the bar above the menu now carries one, and
                 the second copy just pushed "For advisors" further down. */}

              {COMMERCIAL_ON ? (
                <>
                  <p className="px-3 pt-4 text-[13px] font-bold uppercase tracking-[0.14em] text-[var(--color-text-secondary)]">{t("site.professionals")}</p>
                  {[["/agent", t("site.advisor_portal"), t("site.pro_advisor_short")], ["/commercial", "IndSure Commercial", t("site.pro_commercial_short")]].map(([href, name, desc]) => (
                    <Link key={href} href={href} className="block rounded-lg px-3 py-2.5 transition-colors hover:bg-[var(--color-cream-dark)]" onClick={() => setMobileMenuOpen(false)}>
                      <span className="block text-base font-semibold text-[var(--color-navy-900)]">{name}</span>
                      <span className="block text-[15px] leading-snug text-[var(--color-text-secondary)]">{desc}</span>
                    </Link>
                  ))}
                </>
              ) : (
                <Link
                  href="/agent"
                  className="flex w-full items-center justify-center gap-2 rounded-lg px-3 py-3 text-base font-semibold text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-cream-dark)]"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <Building2 className="h-4 w-4" aria-hidden="true" />
                  {t("site.advisor_portal")}
                </Link>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.header>
  );
}

/* The active page gets a short teal rule under it rather than only a
   colour change, which was the sole indicator before and failed for
   anyone who cannot separate teal from slate. */
function ActiveRule() {
  return (
    <motion.span
      layoutId="nav-active-rule"
      className="absolute inset-x-3 -bottom-0.5 h-[2px] rounded-full bg-[var(--color-teal-600)]"
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      aria-hidden="true"
    />
  );
}

function NavLink({ label, href, active }: { label: string; href: string; active: boolean }) {
  const { t } = useLanguage();
  return (
    <Link
      href={href}
      className={`relative whitespace-nowrap rounded-lg px-3 lg:px-2 xl:px-3 py-2 text-[15px] font-medium transition-colors ${
        active
          ? "text-[var(--color-teal-600)]"
          : "text-[var(--color-text-secondary)] hover:text-[var(--color-navy-900)]"
      }`}
      aria-current={active ? "page" : undefined}
    >
      {t(label)}
      {active ? <ActiveRule /> : null}
    </Link>
  );
}
