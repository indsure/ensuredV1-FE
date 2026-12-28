import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { ChevronDown } from "lucide-react";
import { useLanguage } from "@/i18n/LanguageContext";

/* "For professionals" in the site header: both portals and both sign-ins. The panel stays in the page while it is
   closed (unlike the Radix Tools menu), so a crawler still finds plain links to /agent and /commercial. */
export function ProfessionalsMenu() {
  const { t } = useLanguage();
  const [location] = useLocation();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => setOpen(false), [location]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const card = "block rounded-xl p-3.5 transition-colors hover:bg-[var(--color-cream-main)]";
  return (
    <div ref={box} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls="professionals-menu"
        onClick={() => setOpen(!open)}
        className="flex min-h-11 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-[15px] font-medium text-[var(--color-text-secondary)] transition-colors hover:text-[var(--color-teal-700)]"
      >
        {t("site.professionals")}
        <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      <div
        id="professionals-menu"
        hidden={!open}
        className="absolute right-0 top-[52px] w-[370px] rounded-2xl border border-[var(--color-border-light)] bg-white p-2 shadow-[0_24px_60px_-20px_rgba(15,23,42,0.28)]"
      >
        <Link href="/agent" className={card} onClick={() => setOpen(false)}>
          <span className="block text-base font-semibold text-[var(--color-navy-900)]">{t("site.advisor_portal")}</span>
          <span className="block text-[15px] leading-snug text-[var(--color-text-secondary)]">{t("site.pro_advisor_desc")}</span>
        </Link>
        <Link href="/commercial" className={card} onClick={() => setOpen(false)}>
          <span className="block text-base font-semibold text-[var(--color-navy-900)]">IndSure Commercial</span>
          <span className="block text-[15px] leading-snug text-[var(--color-text-secondary)]">{t("site.pro_commercial_desc")}</span>
        </Link>
        <p className="mt-1.5 flex items-center gap-4 border-t border-[var(--color-border-light)] px-3.5 pt-1.5 text-[15px] text-[var(--color-text-secondary)]">
          {t("site.pro_sign_in")}
          <Link href="/agent/login" className="inline-flex min-h-11 items-center font-semibold text-[var(--color-teal-700)] hover:underline">{t("site.pro_advisor")}</Link>
          <Link href="/corporate" className="inline-flex min-h-11 items-center font-semibold text-[var(--color-teal-700)] hover:underline">{t("site.pro_commercial")}</Link>
        </p>
      </div>
    </div>
  );
}
