import { useLocation } from "wouter";
import { Link } from "wouter";
import { Home, Calculator, Scale, FileText, Upload } from "lucide-react";
import { useAnalysis } from "@/hooks/use-analysis";
import { useEffect, useState } from "react";
import { useLanguage } from "@/i18n/LanguageContext";

const mobileNavItems = [
  { href: "/", label: "site.m_home", icon: Home },
  { href: "/calculator", label: "site.m_calculator", icon: Calculator },
  { href: "/compare", label: "site.m_compare", icon: Scale },
  { href: "/blog", label: "site.m_blog", icon: FileText },
];

export function MobileNav() {
  const [location] = useLocation();
  const { currentJobId } = useAnalysis();
  const { t } = useLanguage();
  const [hasActiveJob, setHasActiveJob] = useState(false);

  useEffect(() => {
    const jobId = currentJobId || sessionStorage.getItem("IndSure_current_job");
    setHasActiveJob(!!jobId && !jobId.startsWith("legacy-"));
  }, [currentJobId]);

  // Fix 2: Hide D2C chrome on agent/admin routes
  // MUST BE AFTER ALL HOOKS
  // /corporate (the beta-only corporate portal) has its own menu; two would stack on a phone.
  if (location.startsWith('/agent') || location.startsWith('/admin') || location.startsWith('/corporate')) {
    return null;
  }

  // Advisor landing pages (/a/<slug>) are ad + referral destinations, not part
  // of the D2C site: this bar would sit on top of the lead form on a phone and
  // hand the visitor a way off the page before they submit.
  if (location.startsWith('/a/')) {
    return null;
  }

  // A client's LIC page, from a link their advisor sent: one page to read, not our website.
  if (location.startsWith('/shared/lic/')) {
    return null;
  }

  // Same for /start, the reel campaign page: this bar would sit over its CTA
  // on a phone and offer four ways off the page before the visitor signs up.
  if (location === '/start') {
    return null;
  }

  // The auth pages, for the same reason as /start. Logging in or signing up is
  // a single-purpose screen, and on a phone this bar sits directly over the
  // form card while offering four ways to leave before the person is in. On
  // /login in particular everybody arriving is already a customer: the last
  // thing that screen needs is a link to the blog.
  const p = location;
  if (p === '/login' || p === '/signup' || p === '/forgot-password' || p === '/reset-password') {
    return null;
  }

  // The signed-in consumer portfolio (/app) is the product, not the marketing
  // site: a bar offering Home / Calculator / Compare / Blog is a way *out* of
  // the app, and on a phone it covers the portfolio's own actions.
  const path = location;
  if (path === '/app' || path.startsWith('/app/')) {
    return null;
  }

  const isActive = (href: string) => {
    if (href === "/") {
      return location === "/";
    }
    return location.startsWith(href);
  };

  // Don't show on processing or report pages
  if (location === "/processing" || location === "/report") {
    return null;
  }

  return (
    <>
      {/* The bar is fixed, so without a matching spacer the last 64px of every
          page - on most pages the footer's closing links - sits permanently
          underneath it with no way to scroll clear. */}
      <div
        aria-hidden="true"
        className="md:hidden h-16 pb-[env(safe-area-inset-bottom)]"
      />
    <nav
      className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-white dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700 shadow-lg pb-[env(safe-area-inset-bottom)]"
      role="navigation"
      aria-label={t("site.m_nav")}
    >
      <div className="flex items-center justify-around h-16 px-2">
        {mobileNavItems.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center justify-center flex-1 h-full min-w-0 px-2 transition-colors ${
                active
                  ? "text-[#1A3A52] dark:text-[#4A9B9E]"
                  : "text-gray-500 dark:text-gray-400"
              }`}
              aria-current={active ? "page" : undefined}
              aria-label={t(item.label)}
            >
              <div className="relative">
                <Icon className="w-5 h-5 mb-1" />
                {active && (
                  <div className="absolute -top-1 -right-1 w-2 h-2 bg-[#3CBBA0] rounded-full" />
                )}
              </div>
              <span className="text-xs font-medium truncate w-full text-center">
                {t(item.label)}
              </span>
            </Link>
          );
        })}
        {hasActiveJob && (
          <Link
            href="/processing"
            className="flex flex-col items-center justify-center flex-1 h-full min-w-0 px-2 text-[#3CBBA0] animate-pulse"
            aria-label={t("site.m_progress")}
          >
            <Upload className="w-5 h-5 mb-1" />
            <span className="text-xs font-medium">{t("site.m_analyzing")}</span>
          </Link>
        )}
      </div>
    </nav>
    </>
  );
}

