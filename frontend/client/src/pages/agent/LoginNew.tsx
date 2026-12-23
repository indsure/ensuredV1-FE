import { useEffect, useState } from 'react';
import { useLocation, useSearch, Link } from 'wouter';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useLanguage, LanguageToggle } from '@/i18n/LanguageContext';
import { COMMERCIAL_ON } from '@/lib/commercial';
import { ShieldCheck, Eye, EyeOff, FolderKanban, MessageCircle, Scale } from 'lucide-react';
import { preloadAgentRoutes } from '@/pages/agent/lazyRoutes';
import type { User } from '@supabase/supabase-js';
import { getAccountKind } from '@/lib/agentAccount';
import FinishAgentSetup from '@/components/agent/FinishAgentSetup';
import { useSEO } from "@/hooks/use-seo";
import { seoFor } from "@/data/seo-pages";

/**
 * Where to land after a successful sign-in.
 *
 * A team invite sends people here mid-flow, and dropping them on the dashboard
 * means re-opening the invite email to finish. `?next=` brings them back.
 *
 * Only same-site absolute paths are honoured. Anything else — a full URL, a
 * protocol-relative `//evil.example`, a backslash variant — is discarded and the
 * dashboard is used instead, so the parameter cannot be used to bounce someone
 * off IndSure with a freshly minted session.
 */
function safeNext(rawSearch: string): string {
  const raw = new URLSearchParams(rawSearch).get('next');
  if (!raw) return '/agent/dashboard';
  const decoded = (() => { try { return decodeURIComponent(raw); } catch { return raw; } })();
  const ok = decoded.startsWith('/')
    && !decoded.startsWith('//')
    && !decoded.startsWith('/\\')
    && !decoded.includes('://');
  return ok ? decoded : '/agent/dashboard';
}

export default function LoginNew() {
  // Start pulling the workspace down while they are still typing. Waiting until
  // after sign-in wastes the one dead window the flow gives us for free: by the
  // time the password is submitted the portal is already in memory, so the
  // dashboard and every screen in the rail are there on arrival rather than
  // fetching a chunk each on first visit.
  //
  // Deliberately not gated on a successful login. Anyone on the advisor login
  // screen is about to be an advisor, and paying for the odd bounce is worth a
  // workspace that is ready the moment they land.
  useEffect(() => { preloadAgentRoutes() }, []);
  useSEO(seoFor("/agent/login"));

  const [, setLocation] = useLocation();
  const search = useSearch();
  const { t } = useLanguage();
  // Prefilled when an invite sent them here, so the address that has to match
  // the invite is not something they have to remember and retype.
  const [email, setEmail] = useState(() => new URLSearchParams(search).get('email') ?? '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 'finish' = signed in with no advisor and no personal profile (a signup that
  // failed half way); 'personal' = arrived already signed in to a personal account.
  const [mode, setMode] = useState<'form' | 'finish' | 'personal'>('form');
  const [sessionUser, setSessionUser] = useState<User | null>(null);

  // Arriving already signed in: ProtectedRoute sends a login with no advisor
  // profile here, and so does the email-confirmation link. Without this check
  // they saw a blank login form and, after signing in again, the old dead end.
  //
  // Nobody is signed out here. A personal-account user who tapped an advisor
  // link only gets told, with an explicit Sign out. A read error just shows the
  // normal form; signing in re-runs the check.
  useEffect(() => {
    let live = true;
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      const user = session?.user;
      if (!live || !user) return;
      const kind = await getAccountKind(user.id);
      if (!live) return;
      if (kind === 'agent') setLocation(safeNext(search));
      else if (kind === 'unfinished') { setSessionUser(user); setMode('finish'); }
      else if (kind === 'personal') setMode('personal');
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function signOutToForm() {
    await supabase.auth.signOut();
    setSessionUser(null);
    setMode('form');
    setError(null);
    setPassword('');
  }

  async function handleSignIn() {
    if (!email || !password) {
      setError(t('agent_login.error_empty'));
      return;
    }
    setLoading(true);
    setError(null);
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    // Gate the advisor portal to advisor accounts only. Consumer/retail
    // accounts share the same Supabase auth pool, so a valid client login
    // would otherwise land here. Require a matching row in `agents`.
    //
    // A login with NO profile of either kind is a signup that failed after the
    // login was made. It used to get the client-account message too, which was
    // false and left them locked out; it now gets the finish-setup form.
    const user = data.user;
    const kind = user ? await getAccountKind(user.id) : 'unknown';

    if (kind === 'agent') {
      setLocation(safeNext(search));
      return;
    }
    if (kind === 'unfinished' && user) {
      setSessionUser(user);
      setMode('finish');
      setLoading(false);
      return;
    }
    await supabase.auth.signOut();
    setError(kind === 'personal' ? t('agent_login.personal_account') : t('agent_login.check_failed'));
    setLoading(false);
  }

  const benefits = [
    { icon: FolderKanban, t: t('agent_login.benefit_1_t'), d: t('agent_login.benefit_1_d') },
    { icon: MessageCircle, t: t('agent_login.benefit_2_t'), d: t('agent_login.benefit_2_d') },
    { icon: Scale, t: t('agent_login.benefit_3_t'), d: t('agent_login.benefit_3_d') },
  ];

  return (
    <div className="flex flex-col lg:flex-row min-h-screen bg-white">
      {/* LEFT PANEL: BRAND / ADVISOR VALUE (desktop only) */}
      <div className="hidden lg:flex w-[45%] bg-[#0D9488] text-white p-16 flex-col justify-between relative overflow-hidden">
        {/* Decorative elements */}
        <div className="absolute top-0 right-0 w-96 h-96 bg-white/5 rounded-full -mr-20 -mt-20 blur-3xl" />
        <div className="absolute bottom-0 left-0 w-64 h-64 bg-black/10 rounded-full -ml-16 -mb-16 blur-2xl" />

        <div className="relative z-10 flex flex-col">
          <Link href="/" aria-label="IndSure home" className="w-fit">
            <img src="/logo-white.png" width={784} height={599} alt="IndSure" className="h-12 w-auto object-contain cursor-pointer" />
          </Link>

          <div className="mt-14">
            <h2 className="text-4xl xl:text-5xl font-bold leading-[1.15] font-['Playfair_Display'] max-w-md">
              {t('agent_login.left_title')}
            </h2>
            <p className="mt-6 text-white/80 text-lg font-medium max-w-sm leading-relaxed">
              {t('agent_login.left_subtitle')}
            </p>
          </div>

          <div className="mt-12 space-y-6">
            {benefits.map((item, i) => {
              const Icon = item.icon;
              return (
                <div key={i} className="flex gap-4">
                  <div className="shrink-0 h-10 w-10 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center">
                    <Icon className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <h4 className="text-base font-bold text-white">{item.t}</h4>
                    <p className="text-sm text-white/70 font-medium mt-0.5 max-w-xs leading-relaxed">{item.d}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="relative z-10 mt-10 flex items-center gap-2 text-white/70 text-xs font-semibold">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          {t('agent_login.footer')}
        </div>
      </div>

      {/* RIGHT PANEL: LOGIN FORM */}
      <div className="flex-1 flex flex-col justify-center items-center py-16 px-6 sm:px-8 relative">
        {/* Language toggle, top-right */}
        <div className="absolute top-6 right-6">
          <LanguageToggle />
        </div>

        <div className="w-full max-w-md space-y-10">
          {/* Logo — visible on mobile where the left panel is hidden */}
          <Link href="/" aria-label="IndSure home">
            <img src="/logo.png" width={784} height={599} alt="IndSure" className="lg:hidden h-9 w-auto mx-auto cursor-pointer" />
          </Link>

          {mode === 'finish' && sessionUser ? (
            <FinishAgentSetup
              user={sessionUser}
              onDone={(path) => setLocation(path)}
              onUseAnother={() => { void signOutToForm(); }}
            />
          ) : mode === 'personal' ? (
            <div className="space-y-6">
              <div className="space-y-3 text-center">
                <h1 className="text-3xl font-bold text-slate-900 font-['Playfair_Display']">{t('agent_login.personal_title')}</h1>
                <p className="text-base text-slate-600 leading-relaxed">{t('agent_login.personal_account')}</p>
              </div>
              <Button
                onClick={() => setLocation('/app')}
                className="w-full h-12 bg-[#0D9488] hover:bg-[#0f766e] text-white rounded-xl text-base font-bold"
              >
                {t('agent_login.go_personal')}
              </Button>
              <button
                type="button"
                onClick={() => { void signOutToForm(); }}
                className="w-full min-h-11 text-base font-semibold text-slate-600 hover:text-slate-900"
              >
                {t('agent_login.sign_out')}
              </button>
            </div>
          ) : (<>
          <div className="text-center">
            <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 font-['Playfair_Display']">{t('agent_login.welcome_title')}</h1>
            <p className="mt-3 text-slate-500 font-medium">{t('agent_login.welcome_subtitle')}</p>
          </div>

          <div className="space-y-6">
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="login-email" className="text-sm font-semibold text-slate-700 ml-1">
                  {t('agent_login.email_label')}
                </label>
                <Input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="h-12 bg-slate-50 border-slate-200 focus:border-[#0D9488] focus:bg-white transition-all font-medium px-4 rounded-xl"
                  placeholder={t('agent_login.email_placeholder')}
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between items-center px-1">
                  <label htmlFor="login-password" className="text-sm font-semibold text-slate-700">
                    {t('agent_login.password_label')}
                  </label>
                  <button
                    type="button"
                    onClick={() => setLocation('/agent/forgot-password')}
                    className="inline-flex min-h-11 items-center text-sm font-semibold text-[#0D9488] hover:underline"
                  >
                    {t('agent_login.forgot')}
                  </button>
                </div>
                <div className="relative">
                  <Input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSignIn()}
                    className="h-12 bg-slate-50 border-slate-200 focus:border-[#0D9488] focus:bg-white transition-all font-medium px-4 pr-16 rounded-xl"
                    placeholder={t('agent_login.password_placeholder')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute right-1 top-1/2 -translate-y-1/2 flex min-h-11 items-center gap-1 rounded-md px-2 text-xs font-semibold text-slate-400 hover:text-slate-700 transition-colors"
                    aria-label={showPassword ? t('agent_login.hide') : t('agent_login.show')}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    <span className="hidden sm:inline">{showPassword ? t('agent_login.hide') : t('agent_login.show')}</span>
                  </button>
                </div>
              </div>
            </div>

            {error && (
              <div className="bg-red-50 text-red-600 p-4 rounded-xl border border-red-100 text-sm font-medium flex items-center gap-3">
                <span className="shrink-0 w-2 h-2 rounded-full bg-red-600" />
                {error}
              </div>
            )}

            <Button
              onClick={handleSignIn}
              disabled={loading}
              className="w-full h-12 bg-[#0D9488] hover:bg-[#0f766e] text-white rounded-xl text-base font-bold shadow-lg shadow-[#0D9488]/20 transition-all disabled:opacity-50"
            >
              {loading ? t('agent_login.logging_in') : t('agent_login.login_btn')}
            </Button>

            <p className="text-center text-sm text-slate-500">
              {t('agent_login.no_account')}{' '}
              <Link href="/agent/signup/step1">
                <span className="font-semibold text-[#0D9488] hover:underline cursor-pointer">
                  {t('agent_login.create_account')}
                </span>
              </Link>
            </p>

            {COMMERCIAL_ON && (
              <p className="border-t border-slate-200 pt-4 text-center text-[15px] leading-relaxed text-slate-600">
                {t('agent_login.commercial_q')}<br />
                <Link href="/corporate" className="inline-flex min-h-11 items-center font-semibold text-[#0F766E] underline underline-offset-4">
                  {t('agent_login.commercial_link')}
                </Link>
              </p>
            )}
          </div>
          </>)}
        </div>
      </div>
    </div>
  );
}
