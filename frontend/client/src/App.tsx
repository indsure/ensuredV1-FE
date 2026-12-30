import { lazy, Suspense, useEffect } from "react";
import { Switch, Route, Redirect, useLocation } from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { Toaster } from "@/components/ui/toaster";
import { Skeleton } from "@/components/ui/skeleton";
import { MobileNav } from "@/components/MobileNav";
import { AnalysisProvider } from "@/hooks/use-analysis";
import { ThemeProvider } from "@/hooks/use-theme";
import { usePageTransition } from "@/hooks/use-page-transition";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Mixpanel } from "@/components/Mixpanel";
import { TooltipProvider } from "@/components/ui/tooltip";
import { exitPlayground, isPlaygroundMode, isRealAuthPage, playgroundFlagSet } from "@/lib/playground/mode";

// ARCHIVED: import { AuthProvider } from "@/hooks/use-auth";
const AuthProvider = ({ children }: { children: React.ReactNode }) => <>{children}</>;

/* ===================== ADD (Sach AI) ===================== */
// Lazy: the widget pulls in the whole clause library, which no page needs to paint.
const SachAIChat = lazy(() => import("@/components/SachAIChat"));
/* ========================================================= */

// --- Agent Auth ---
const AgentLanding = lazy(() => import("@/pages/agent/Landing"));
const PlaygroundEntry = lazy(() => import("@/pages/agent/PlaygroundEntry"));
/* IndSure Commercial, the portal for commercial brokers. In the build unless it is
 * switched off, see scripts/corporate-portal.mjs. The check sits around the import itself: hiding only the
 * <Route> would still emit the chunk, because Rollup keeps an import() it cannot prove unused. */
const CorporatePortal = import.meta.env.VITE_CORPORATE_PORTAL === "on"
  ? lazy(() => import("@/pages/corporate/Portal"))
  : null;
/* /commercial explains the portal, and has a switch of its own: the portal can be open while this is held back. */
const Commercial = import.meta.env.VITE_COMMERCIAL_PAGES === "on"
  ? lazy(() => import("@/pages/commercial"))
  : null;
const AgentLoginNew = lazy(() => import("@/pages/agent/LoginNew"));
const AgentForgotPassword = lazy(() => import("@/pages/agent/ForgotPassword"));
const AgentResetPassword = lazy(() => import("@/pages/agent/ResetPassword"));
const AgentSignupFlow = lazy(() => import("@/pages/agent/SignupFlow"));

// --- Agent App ---
// Declared in one module so the post-login preloader can warm the very same
// chunks this Switch renders. See pages/agent/lazyRoutes.ts.
import {
  DashboardNew,
  LeadRenewals,
  AgentUploads,
  PoliciesNew,
  PolicyValues,
  LifePolicies,
  AgentCalculator,
  AgentCompare,
  AgentCatalogCompare,
  RiderDirectory,
  AgentHospitals,
  LicPlanDirectory,
  LicPolicies,
  LicPolicyDetail,
  LicPolicySheet,
  LicBondCheck,
  AddPolicy,
  SetBrokers,
  Earnings,
  PolicyDetail,
  CustomersNew,
  CustomerDetail,
  CustomerReport,
  LeadsNew,
  LeadDetail,
  LeadReport,
  Claims,
  ClaimDetail,
  MyQueue,
  SettingsNew,
  AgentPlan,
  MyProfile,
  AgentMyPage,
  AgentTeam,
  AgentTeamMember,
  AgentHelp,
} from "@/pages/agent/lazyRoutes";
const JoinTeam = lazy(() => import("@/pages/agent/JoinTeam"));
// Lazy: it brings AgentLayout (sidebar, playground tour) that public pages never use.
const AgentProtectedRoute = lazy(() => import("@/components/agent/ProtectedRoute"));
const PaidOnly = lazy(() => import("@/components/agent/PaidOnly").then((m) => ({ default: m.PaidOnly })));
const CrmReadOnly = lazy(() => import("@/components/agent/PaidOnly").then((m) => ({ default: m.CrmReadOnly })));
// Not in lazyRoutes' background preload: only demo visitors should ever download the bot.
const WhatsAppDemo = lazy(() => import("@/pages/agent/WhatsAppDemo"));

// --- Advisor landing pages (public, per-agent lead capture) ---
const AdvisorPage = lazy(() => import("@/pages/advisor-page"));

// --- Public Report ---
const PublicReport = lazy(() => import("@/pages/report/PublicReport"));
const SharedReport = lazy(() => import("@/pages/SharedReport"));
const SharedLicSheet = lazy(() => import("@/pages/SharedLicSheet"));

// --- Admin ---
const AdminPanel = lazy(() => import("@/pages/admin/AdminPanel"));

// --- Compare ---
const PublicCatalogCompare = lazy(() => import("@/pages/compare/catalog-compare"));
const SharedComparison = lazy(() => import("@/pages/compare/SharedComparison"));

// --- Existing D2C Lazy Loads ---
const Home = lazy(() => import("@/pages/home"));
const HowItWorks = lazy(() => import("@/pages/how-it-works"));
const Pricing = lazy(() => import("@/pages/pricing"));
const AdvisorsPricing = lazy(() => import("@/pages/advisors-pricing"));
const AdvisorsGuide = lazy(() => import("@/pages/advisors-guide"));
const Docs = lazy(() => import("@/pages/docs"));
const Start = lazy(() => import("@/pages/start"));
const NotFound = lazy(() => import("@/pages/not-found"));
const Processing = lazy(() => import("@/pages/processing"));
const Report = lazy(() => import("@/pages/report"));
const PolicyChecker = lazy(() => import("@/pages/policychecker"));
const AnalyzePage = lazy(() => import("@/pages/analyze"));
const LifePage = lazy(() => import("@/pages/life"));
const TermPage = lazy(() => import("@/pages/term"));
const VehiclePage = lazy(() => import("@/pages/vehicle"));
const CalculatorPage = lazy(() => import("@/pages/calculator"));
const CalculatorReportPage = lazy(() => import("@/pages/calculator-report"));
const Blog = lazy(() => import("@/pages/blog"));
const BlogPost = lazy(() => import("@/pages/blog/[id]"));
const LearnHub = lazy(() => import("@/pages/learn/index"));
const ClauseDetail = lazy(() => import("@/pages/learn/[slug]"));
const InsuranceHub = lazy(() => import("@/pages/insurance/index"));
const InsurancePageDetail = lazy(() => import("@/pages/insurance/[slug]"));
const Mission = lazy(() => import("@/pages/mission"));
const Vision = lazy(() => import("@/pages/vision"));
const Team = lazy(() => import("@/pages/team"));
const AuthorPage = lazy(() => import("@/pages/author"));
const WhyIndSure = lazy(() => import("@/pages/why-indsure"));
const Help = lazy(() => import("@/pages/help"));
const Account = lazy(() => import("@/pages/account"));
const Hospitals = lazy(() => import("@/pages/hospitals"));
const HospitalDetail = lazy(() => import("@/pages/hospital-detail"));
const PrivacyPolicy = lazy(() => import("@/pages/PrivacyPolicy"));
const TermsOfService = lazy(() => import("@/pages/TermsOfService"));
const CookiePolicy = lazy(() => import("@/pages/CookiePolicy"));
const GrievanceOfficer = lazy(() => import("@/pages/GrievanceOfficer"));
const Refunds = lazy(() => import("@/pages/Refunds"));
const PayStatus = lazy(() => import("@/pages/PayStatus"));
const LoginPublic = lazy(() => import("@/pages/login"));
const SignupPublic = lazy(() => import("@/pages/signup"));
const ForgotPasswordPublic = lazy(() => import("@/pages/forgot-password"));
const ResetPasswordPublic = lazy(() => import("@/pages/reset-password"));

// --- Consumer (D2C individual) portfolio app ---
const PortfolioPage = lazy(() => import("@/pages/app/portfolio"));
const ConsumerPolicyDetail = lazy(() => import("@/pages/app/policy-detail"));
// Lazy for the same reason: it needs the Supabase SDK, which public pages do not.
const UserProtectedRoute = lazy(() => import("@/components/UserProtectedRoute"));

// Loading fallback component
function PageLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="space-y-4 w-full max-w-md px-4">
        <Skeleton variant="rectangular" width="100%" height={200} />
        <Skeleton variant="text" lines={3} />
        <Skeleton variant="rectangular" width="100%" height={40} />
      </div>
    </div>
  );
}

/**
 * Walking from the demo to a real login or signup page (a link inside the demo)
 * ends the demo. A full reload, like the banner's Exit, so no demo data stays in
 * memory (query cache, fetch patch) for the real account that signs in next.
 * A direct load is handled in main.tsx before the first render.
 */
function EndDemoOnRealAuthPage() {
  const [location] = useLocation();
  useEffect(() => {
    if (playgroundFlagSet() && isRealAuthPage(location)) {
      exitPlayground();
      window.location.replace(window.location.href);
    }
  }, [location]);
  return null;
}

// ------------------------------------------------------------
// MAIN APP (WOUTER ONLY)
// ------------------------------------------------------------
function App() {
  usePageTransition();

  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <AuthProvider>
            <AnalysisProvider>
                <TooltipProvider>
                  <Toaster />
                  <Mixpanel />
                  <EndDemoOnRealAuthPage />

                  <Suspense fallback={<PageLoader />}>
                    <Switch>
                      {/* --- Home --- */}
                      <Route path="/" component={Home} />
                      <Route path="/how-it-works" component={HowItWorks} />
                      <Route path="/pricing" component={Pricing} />
                      <Route path="/advisors/pricing" component={AdvisorsPricing} />
                      <Route path="/advisors/features">{() => <AdvisorsGuide view="features" />}</Route>
                      <Route path="/advisors/how-to-use">{() => <AdvisorsGuide view="howto" />}</Route>
                      <Route path="/docs">{() => <Docs />}</Route>
                      <Route path="/docs/:slug">{(params) => <Docs slug={params.slug} />}</Route>
                      <Route path="/start" component={Start} />
                      <Route path="/processing" component={Processing} />

                      {/* --- Report routes --- */}
                      <Route path="/report" component={Report} />
                      <Route path="/report/:token" component={PublicReport} />

                      {/* --- Advisor landing page (public, noindex) --- */}
                      <Route path="/a/:slug" component={AdvisorPage} />
                      
                      {/* PUBLIC ROUTE — do NOT add AgentProtectedRoute here.
                          This is the client-facing shared report view. */}
                      <Route path="/shared/report/:token">
                        {(params) => <SharedReport token={params.token} />}
                      </Route>

                      {/* PUBLIC: one LIC policy, from the link an advisor sent (migration 055). */}
                      <Route path="/shared/lic/:id">
                        {(params) => <SharedLicSheet id={params.id} />}
                      </Route>

                      {/* --- PolicyChecker --- */}
                      <Route path="/policychecker" component={PolicyChecker} />

                      {/* --- Analyze --- */}
                      <Route path="/analyze" component={AnalyzePage} />

                      {/* --- Insurance types --- */}
                      <Route path="/life" component={LifePage} />
                      <Route path="/term" component={TermPage} />
                      <Route path="/vehicle" component={VehiclePage} />

                      {/* --- Calculator --- */}
                      <Route path="/calculator" component={CalculatorPage} />
                      <Route path="/calculator/report" component={CalculatorReportPage} />
                      <Route path="/calculator/report/:uuid" component={CalculatorReportPage} />

                      {/* --- Compare (public catalog compare + shared agent reports) --- */}
                      <Route path="/compare/report/:uuid">
                        {(params) => <SharedComparison uuid={params.uuid} />}
                      </Route>
                      <Route path="/compare" component={PublicCatalogCompare} />

                      {/* --- Agent Auth --- */}
                      {Commercial && <Route path="/commercial" component={Commercial} />}
                      {CorporatePortal && <Route path="/corporate" component={CorporatePortal} />}
                      <Route path="/agent" component={AgentLanding} />
                      {/* The demo is unlisted: the old public URL goes to the advisor landing. The path is a
                          literal (the prerender refresh-404 check reads it) and must equal PLAYGROUND_PATH. */}
                      <Route path="/agent/playground"><Redirect to="/agent" /></Route>
                      <Route path="/hihihaha" component={PlaygroundEntry} />
                      <Route path="/agent/login" component={AgentLoginNew} />
                      <Route path="/agent/forgot-password" component={AgentForgotPassword} />
                      <Route path="/agent/reset-password" component={AgentResetPassword} />
                      {/* Bare /agent/signup did not match ":rest*" and fell to the agent catch-all. */}
                      <Route path="/agent/signup" component={AgentSignupFlow} />
                      <Route path="/agent/signup/:rest*" component={AgentSignupFlow} />
                      {/* Reachable signed-out on purpose: an invited advisor
                          usually has no IndSure account yet. The page itself
                          decides what to ask for. */}
                      <Route path="/agent/join/:token" component={JoinTeam} />

                      {/* --- Agent Protected App --- */}
                      <Route path="/agent/dashboard">
                        {() => <AgentProtectedRoute><DashboardNew /></AgentProtectedRoute>}
                      </Route>
                      {/* Insights and Business now live on Home (2026-11-19). Old links land there. */}
                      <Route path="/agent/insights">{() => <Redirect to="/agent/dashboard" />}</Route>
                      <Route path="/agent/business">{() => <Redirect to="/agent/dashboard" />}</Route>
                      {/* WhatsApp demo phone: the real bot on the demo data. Playground only. */}
                      <Route path="/agent/whatsapp-demo">
                        {() => isPlaygroundMode()
                          ? <AgentProtectedRoute><WhatsAppDemo /></AgentProtectedRoute>
                          : <Redirect to="/agent/dashboard" />}
                      </Route>
                      <Route path="/agent/uploads">
                        {() => <AgentProtectedRoute><AgentUploads /></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/policies">
                        {() => <AgentProtectedRoute><PoliciesNew /></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/life">
                        {() => <AgentProtectedRoute><LifePolicies /></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/values">
                        {() => <AgentProtectedRoute><PaidOnly featureKey="paywall.f_values"><PolicyValues /></PaidOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/policies/add">
                        {() => <AgentProtectedRoute><PaidOnly featureKey="paywall.f_add"><AddPolicy /></PaidOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/policies/brokers">
                        {() => <AgentProtectedRoute><SetBrokers /></AgentProtectedRoute>}
                      </Route>
                      {/* Earnings (migrations 051, 053): the list, setup, mark many and a partner; it checks the server switch itself. */}
                      <Route path="/agent/earnings">
                        {() => <AgentProtectedRoute><Earnings /></AgentProtectedRoute>}
                      </Route>
                      {/* Addresses from before the redesign. Outside the portal layout, so Back does not remember them. */}
                      <Route path="/agent/earnings/partners"><Redirect to="/agent/earnings/setup?tab=partners" replace /></Route>
                      <Route path="/agent/earnings/rates"><Redirect to="/agent/earnings/setup" replace /></Route>
                      {/* Explicit shapes: ":rest*" matches one segment only, so a partner's page 404'd. */}
                      <Route path="/agent/earnings/:tab">
                        {() => <AgentProtectedRoute><Earnings /></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/earnings/partners/:id">
                        {() => <AgentProtectedRoute><Earnings /></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/policies/:id">
                        {() => <AgentProtectedRoute><PolicyDetail /></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/customers">
                        {() => <AgentProtectedRoute><CrmReadOnly><CustomersNew /></CrmReadOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/customers/:id/report">
                        {() => <AgentProtectedRoute><CrmReadOnly><CustomerReport /></CrmReadOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/customers/:id">
                        {() => <AgentProtectedRoute><CrmReadOnly><CustomerDetail /></CrmReadOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/team">
                        {() => <AgentProtectedRoute><PaidOnly featureKey="paywall.f_team"><AgentTeam /></PaidOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/team/:id">
                        {() => <AgentProtectedRoute><PaidOnly featureKey="paywall.f_team"><AgentTeamMember /></PaidOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/claims">
                        {() => <AgentProtectedRoute><PaidOnly featureKey="paywall.f_claims"><Claims /></PaidOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/claims/:id">
                        {() => <AgentProtectedRoute><PaidOnly featureKey="paywall.f_claims"><ClaimDetail /></PaidOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/leads">
                        {() => <AgentProtectedRoute><CrmReadOnly><LeadsNew /></CrmReadOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/leads/:id/report">
                        {() => <AgentProtectedRoute><CrmReadOnly><LeadReport /></CrmReadOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/leads/:id">
                        {() => <AgentProtectedRoute><CrmReadOnly><LeadDetail /></CrmReadOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/renewals">
                        {() => <AgentProtectedRoute><CrmReadOnly><LeadRenewals /></CrmReadOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/my-page">
                        {() => <AgentProtectedRoute><PaidOnly featureKey="paywall.f_my_page"><AgentMyPage /></PaidOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/my-queue">
                        {() => <AgentProtectedRoute><PaidOnly featureKey="paywall.f_queue"><MyQueue /></PaidOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/calculator">
                        {() => <AgentProtectedRoute><PaidOnly featureKey="paywall.f_calculator"><AgentCalculator /></PaidOnly></AgentProtectedRoute>}
                      </Route>
                      {/* Compare defaults to the catalog: instant, and it costs the
                          agent nothing. Uploading two wordings is the paid lane and
                          lives one click deeper, at /agent/compare/quotes.
                          /agent/compare/catalog only redirects, for older links. */}
                      <Route path="/agent/compare/quotes">
                        {() => <AgentProtectedRoute><PaidOnly featureKey="paywall.f_compare_quotes"><AgentCompare /></PaidOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/compare/catalog">
                        {() => <Redirect to="/agent/compare" />}
                      </Route>
                      <Route path="/agent/compare">
                        {() => <AgentProtectedRoute><AgentCatalogCompare /></AgentProtectedRoute>}
                      </Route>
                      {/* The public hospital finder inside the portal (free plan too, as the public page is). */}
                      <Route path="/agent/hospitals">
                        {() => <AgentProtectedRoute><AgentHospitals embedded /></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/riders">
                        {() => <AgentProtectedRoute><PaidOnly featureKey="paywall.f_riders"><RiderDirectory /></PaidOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/lic">
                        {() => <AgentProtectedRoute><LicPolicies /></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/lic/policy/:policyNo">
                        {() => <AgentProtectedRoute><LicPolicyDetail /></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/lic/policy/:policyNo/statement">
                        {() => <AgentProtectedRoute><PaidOnly featureKey="paywall.f_lic_sheet"><LicPolicySheet /></PaidOnly></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/lic/check/:id">
                        {() => <AgentProtectedRoute><LicBondCheck /></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/lic-plans">
                        {() => <AgentProtectedRoute><LicPlanDirectory /></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/settings">
                        {() => <AgentProtectedRoute><SettingsNew /></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/plan">
                        {() => <AgentProtectedRoute><AgentPlan /></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/help">
                        {() => <AgentProtectedRoute><AgentHelp /></AgentProtectedRoute>}
                      </Route>
                      <Route path="/agent/profile">
                        {() => <AgentProtectedRoute><MyProfile /></AgentProtectedRoute>}
                      </Route>

                      {/* --- Agent Catch-all --- */}
                      <Route path="/agent/:rest*">
                        {() => <Redirect to="/agent/dashboard" />}
                      </Route>

                      {/* --- Admin --- */}
                      <Route path="/admin" component={AdminPanel} />

                      {/* --- Company pages --- */}
                      <Route path="/blog" component={Blog} />
                      <Route path="/blog/:id" component={BlogPost} />
                      <Route path="/learn" component={LearnHub} />
                      <Route path="/learn/:slug" component={ClauseDetail} />
                      <Route path="/insurance" component={InsuranceHub} />
                      <Route path="/insurance/:slug" component={InsurancePageDetail} />
                      <Route path="/mission" component={Mission} />
                      <Route path="/vision" component={Vision} />
                      <Route path="/team" component={Team} />
                      <Route path="/author/:slug" component={AuthorPage} />
                      <Route path="/why-indsure" component={WhyIndSure} />

                      {/* --- Support & Account --- */}
                      <Route path="/help" component={Help} />
                      <Route path="/account">
                        {() => <UserProtectedRoute><Account /></UserProtectedRoute>}
                      </Route>

                      {/* --- Consumer (D2C individual) auth + portfolio --- */}
                      <Route path="/login" component={LoginPublic} />
                      <Route path="/signup" component={SignupPublic} />
                      <Route path="/forgot-password" component={ForgotPasswordPublic} />
                      <Route path="/reset-password" component={ResetPasswordPublic} />
                      <Route path="/app">
                        {() => <UserProtectedRoute><PortfolioPage /></UserProtectedRoute>}
                      </Route>
                      <Route path="/app/policy/:id">
                        {(params) => <UserProtectedRoute><ConsumerPolicyDetail id={params.id} /></UserProtectedRoute>}
                      </Route>

                      {/* --- Hospitals --- */}
                      <Route path="/find-provider/h/:id">{(params) => <HospitalDetail id={params.id} />}</Route>
                      <Route path="/find-provider" component={Hospitals} />
                      {/* --- Legal pages --- */}
                      <Route path="/privacy-policy" component={PrivacyPolicy} />
                      <Route path="/terms" component={TermsOfService} />
                      <Route path="/cookie-policy" component={CookiePolicy} />
                      <Route path="/grievance" component={GrievanceOfficer} />
                      <Route path="/refunds" component={Refunds} />
                      <Route path="/pay/status" component={PayStatus} />

                      <Route component={NotFound} />
                    </Switch>
                  </Suspense>

                  <MobileNav />
                  <Suspense fallback={null}>
                    <SachAIChat />
                  </Suspense>
                </TooltipProvider>
            </AnalysisProvider>
          </AuthProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;
