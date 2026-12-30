import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useDropzone } from "react-dropzone";
import UnlockPdfDialog from "@/components/UnlockPdfDialog";
import { needsPassword } from "@/lib/unlockPdf";
import { supabase } from "@/lib/supabase";
import { apiFetch, apiOk } from "@/lib/api";
import { claimPendingUpload } from "@/lib/pendingUpload";
import { claimPendingCalculation, fetchLatestCalculation, type LatestCalculation } from "@/lib/pendingCalculation";
import { getApiBase } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { ConnectAgentDialog, type ConnectPolicy } from "@/components/app/ConnectAgentDialog";
import { AdvisorUploadDialog, type ReadingState } from "@/components/app/AdvisorUploadDialog";
import { advisorPromptAnsweredHere, saveAdvisorPromptAnswer } from "@/components/app/AdvisorPromptSheet";
import { UploadGuide, markUploadGuideDone, uploadGuideDone } from "@/components/app/UploadGuide";
import { ScoreRing, Meter } from "@/components/app/ScoreRing";
import { PolicyCard } from "@/components/app/PolicyCard";
import type { Policy, Portfolio } from "@/components/app/portfolio-types";
import {
  LOBS, advisorTel, advisorWa, daysUntil, fmtDate, formatINRShort, lobBlurb, lobLabel, lobWhy,
  parseSumInsured, renewalPhrase, scoreClasses, scoreMeaning, scoreVerdict,
} from "@/components/app/portfolio-utils";
import { useLanguage } from "@/i18n/LanguageContext";
import { clearSessionKeys } from "@/lib/clearSessionKeys";
import {
  Upload, FileText, ShieldCheck, LogOut, AlertCircle, Loader2, Lock, Pencil, Bell,
  CalendarClock, PhoneCall, Sparkles, Check, Plus, ArrowRight, MessageCircle,
  ChevronDown, Heart, Zap, TrendingUp, X, UserRound,
} from "lucide-react";

type SortKey = "recent" | "score" | "renewal";

export default function PortfolioPage() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { t, locale } = useLanguage();
  const [data, setData] = useState<Portfolio | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  // Upload lane
  const [selectedType, setSelectedType] = useState<string>("health");
  const [uploading, setUploading] = useState(false);
  const [uploadStage, setUploadStage] = useState<string | null>(null);
  const [paywall, setPaywall] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const followRef = useRef<(jobId: string) => void>(() => {});

  // View state — this is what turns the page from a document into an app.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("all");
  const [sort, setSort] = useState<SortKey>("recent");
  const [addOpen, setAddOpen] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Profile name editing
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");

  const [connectOpen, setConnectOpen] = useState(false);
  const [connectTopic, setConnectTopic] = useState<string>("review");
  const [connectSource, setConnectSource] = useState<string>("portfolio");
  /** The policy the form was opened from, when it was opened from one. */
  const [connectPolicyId, setConnectPolicyId] = useState<string | null>(null);
  /** The policy uploaded in this visit: the one the advisor question after an upload is about. */
  const [uploadedId, setUploadedId] = useState<string | null>(null);

  // First sign-in guide. It waits for the parked-upload check below: someone who
  // uploaded before signing up already has a check running and needs no guide.
  const [guideClosed, setGuideClosed] = useState(uploadGuideDone);
  const [parkedChecked, setParkedChecked] = useState(false);
  const closeGuide = useCallback(() => { markUploadGuideDone(); setGuideClosed(true); }, []);

  // The one-time advisor question, asked as soon as a policy is uploaded. Whether
  // to ask at all is the server's call (shared/advisorPrompt.ts).
  const [mayAsk, setMayAsk] = useState(false);
  const [justUploaded, setJustUploaded] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [reading, setReading] = useState<ReadingState>("reading");
  // A finished report waits here while the question or the request form is open,
  // so nobody is moved to another page halfway through typing.
  const [readyPolicyId, setReadyPolicyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch("/api/me/portfolio");
      if (!res.ok) throw new Error(t("pf.load_failed_status", { status: res.status }));
      setData(await res.json());
      setLoadErr(null);
    } catch (e: any) {
      setLoadErr(e.message || t("pf.load_failed"));
    }
  }, []);

  useEffect(() => {
    document.title = t("pf.doc_title");
    load();
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [load]);

  const loaded = !!data;
  useEffect(() => {
    if (!loaded || advisorPromptAnsweredHere()) return;
    let cancelled = false;
    apiFetch("/api/me/advisor-prompt")
      .then((r) => (r.ok ? r.json() : null))
      .then((p) => { if (!cancelled && p?.show === true) setMayAsk(true); })
      .catch(() => { /* the report page asks instead */ });
    return () => { cancelled = true; };
  }, [loaded]);

  const hasAdvisor = !!data?.advisor;
  useEffect(() => {
    if (!justUploaded || !mayAsk || hasAdvisor || connectOpen) return;
    setMayAsk(false);
    setAskOpen(true);
  }, [justUploaded, mayAsk, hasAdvisor, connectOpen]);

  useEffect(() => {
    if (!readyPolicyId || askOpen || connectOpen) return;
    setLocation(`/app/policy/${readyPolicyId}`);
  }, [readyPolicyId, askOpen, connectOpen, setLocation]);

  // Redeem an upload that was parked before signup and never claimed.
  //
  // /signup and /login already do this, but neither runs when the confirmation
  // email is opened somewhere else, which is the case that loses the file: that
  // link lands here, on /app. The token went with the tab that had it, so the
  // server matches on the account's confirmed address instead.
  //
  // Only when the portfolio is empty, which is exactly the state of someone who
  // just confirmed and has nothing yet, and only once per tab. Anyone with
  // policies already has nothing to redeem and should not pay for the request.
  useEffect(() => {
    if (!data || data.policies.length > 0) return;
    if (sessionStorage.getItem("indsure_claim_attempted")) { setParkedChecked(true); return; }
    try { sessionStorage.setItem("indsure_claim_attempted", "1"); } catch { /* private mode */ }

    let cancelled = false;
    void (async () => {
      const claimed = await claimPendingUpload();
      if (cancelled) return;
      setParkedChecked(true);
      if (claimed.status !== "started") return;
      closeGuide();
      toast({
        variant: "success",
        title: t("pf.found_upload"),
        description: t("pf.found_upload_d"),
      });
      load();
      followRef.current(claimed.jobId);
    })();
    return () => { cancelled = true; };
  }, [data, load, toast, closeGuide]);

  // Ideal cover from the calculator. A calculation held by "Check My Existing
  // Policy" on a calculator report is saved to the account first, whichever way
  // the person arrived (login, signup, a confirmation email, already signed in).
  const [calc, setCalc] = useState<LatestCalculation | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const claimed = await claimPendingCalculation();
      const latest = await fetchLatestCalculation();
      if (cancelled) return;
      setCalc(latest);
      if (claimed && latest) toast({ variant: "success", title: t("pf.need_saved") });
    })();
    return () => { cancelled = true; };
  }, [toast]);

  // Open the add panel automatically for a brand-new account — there's nothing
  // else to do on the page yet.
  useEffect(() => {
    if (data && data.policies.length === 0) setAddOpen(true);
  }, [data?.policies.length]);

  async function signOut() {
    clearSessionKeys();
    await supabase.auth.signOut();
    setLocation("/login");
  }

  async function saveName() {
    const name = nameDraft.trim();
    setEditingName(false);
    setData((d) => (d ? { ...d, fullName: name || null } : d)); // optimistic
    try {
      await apiOk(apiFetch("/api/me/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ full_name: name }),
      }));
    } catch { load(); /* re-sync on failure */ }
  }

  const saveNick = useCallback(async (id: string, nickname: string) => {
    setData((d) =>
      d ? { ...d, policies: d.policies.map((p) => (p.id === id ? { ...p, nickname: nickname || null } : p)) } : d
    ); // optimistic
    try {
      await apiOk(apiFetch(`/api/me/policy/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nickname }),
      }));
    } catch { load(); }
  }, [load]);

  const saveRenewalDate = useCallback(async (id: string, date: string) => {
    setData((d) =>
      d ? { ...d, policies: d.policies.map((p) => (p.id === id ? { ...p, renewal_date: date || null } : p)) } : d
    ); // optimistic
    try {
      await apiOk(apiFetch(`/api/me/policy/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ renewal_date: date }),
      }));
      if (date) toast({ title: t("pf.renewal_saved"), description: t("pf.renewal_saved_d"), variant: "success" });
    } catch { load(); }
  }, [load, toast, t]);

  // Deliberately NOT optimistic. The other mutations here update local state
  // first because a failed rename is a cosmetic glitch. A policy vanishing from
  // the list when the delete actually failed is the app lying about destroying
  // something, so this waits for the server and only then drops the row.
  const deletePolicy = useCallback(async (p: Policy) => {
    setDeletingId(p.id);
    try {
      const res = await apiFetch(`/api/me/policy/${p.id}`, { method: "DELETE" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || t("pf.delete_failed_d"));
      }
      setData((d) => (d ? { ...d, policies: d.policies.filter((x) => x.id !== p.id) } : d));
      toast({
        variant: "success",
        title: t("pf.deleted"),
        description: p.has_pdf ? t("pf.deleted_with_file") : t("pf.deleted_no_file"),
      });
    } catch (e: any) {
      // Re-read rather than guess: the server may have deleted the file and
      // failed on the row, and the user is owed the real state.
      load();
      toast({
        variant: "destructive",
        title: t("pf.delete_failed"),
        description: e.message || t("pf.try_again"),
      });
    } finally {
      setDeletingId(null);
    }
  }, [load, toast, t]);

  async function toggleReminders(next: boolean) {
    setData((d) => (d ? { ...d, renewalRemindersEnabled: next } : d)); // optimistic
    try {
      await apiOk(apiFetch("/api/me/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ renewal_reminders_enabled: next }),
      }));
      toast({
        title: next ? t("pf.rem_on") : t("pf.rem_off"),
        description: next ? t("pf.rem_on_d") : t("pf.rem_off_d"),
        variant: next ? "success" : "default",
      });
    } catch { load(); }
  }

  // Download the original stored file. The endpoint is auth-gated, so we fetch
  // the blob with the bearer token and trigger a client-side save.
  const downloadPolicy = useCallback(async (p: Policy) => {
    setDownloadingId(p.id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`${getApiBase()}/api/me/policy/${p.id}/download`, {
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || t("pf.download_failed_d"));
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = p.filename || "policy.pdf";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      toast({ title: t("pf.download_failed"), description: e.message || t("pf.download_failed_d"), variant: "destructive" });
    } finally {
      setDownloadingId(null);
    }
  }, [toast, t]);

  const openConnect = useCallback((topic: string, policyId: string | null = null) => {
    setConnectTopic(topic);
    setConnectPolicyId(policyId);
    setConnectSource("portfolio");
    setConnectOpen(true);
  }, []);

  // Withdrawing an advisor request: as easy as asking for one. Two taps, so a
  // stray tap does not cancel a call the person is waiting for.
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const cancelRequest = useCallback(async () => {
    setCancelling(true);
    try {
      const res = await apiFetch("/api/me/connect-agent/cancel", { method: "POST" });
      if (!res.ok) throw new Error("cancel failed");
      const body = await res.json().catch(() => ({}));
      toast({
        title: t("advcancel.cancelled"),
        description: [
          body.advisorKept ? t("advcancel.cancelled_kept") : t("advcancel.cancelled_d"),
          body.reportEnded ? t("advcancel.report_ended") : null,
        ].filter(Boolean).join(" "),
      });
      setConfirmCancel(false);
      await load();
    } catch {
      toast({ title: t("advcancel.cancel_failed"), variant: "destructive" });
    } finally {
      setCancelling(false);
    }
  }, [toast, t, load]);

  const cancelControls = (
    <div className="mt-4">
      {confirmCancel ? (
        <div className="flex items-center justify-center gap-3 flex-wrap">
          <span className="text-sm text-[var(--color-white-muted)]">{t("advcancel.confirm_q")}</span>
          <button
            type="button"
            onClick={cancelRequest}
            disabled={cancelling}
            className="px-4 py-2 rounded-xl bg-white text-[var(--color-navy-900)] text-sm font-bold hover:bg-[var(--color-cream-main)] disabled:opacity-50"
          >
            {cancelling ? t("advcancel.cancelling") : t("advcancel.confirm_yes")}
          </button>
          <button
            type="button"
            onClick={() => setConfirmCancel(false)}
            className="px-4 py-2 rounded-xl bg-white/10 text-white text-sm font-bold hover:bg-white/20"
          >
            {t("advcancel.keep")}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirmCancel(true)}
          className="text-sm font-semibold text-[var(--color-white-muted)] underline underline-offset-4 hover:text-white"
        >
          {t("advcancel.cancel")}
        </button>
      )}
    </div>
  );

  const openAdd = useCallback((type?: string) => {
    if (type) setSelectedType(type);
    setAddOpen(true);
    // Wait a frame so the panel is in the DOM before we scroll to it.
    requestAnimationFrame(() =>
      document.getElementById("add-policy")?.scrollIntoView({ behavior: "smooth", block: "center" })
    );
  }, []);

  const pollStatus = useCallback((jobId: string) => {
    const started = Date.now();
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      if (Date.now() - started > 300_000) {
        if (pollRef.current) clearInterval(pollRef.current);
        setUploading(false);
        setUploadStage(null);
        setReading("failed");
        toast({ title: t("pf.timed_out"), description: t("pf.timed_out_d"), variant: "destructive" });
        return;
      }
      try {
        const res = await apiFetch(`/api/me/analyze/status/${jobId}`);
        const s = await res.json();
        if (s.policyId) setUploadedId(s.policyId);
        if (s.status === "completed") {
          if (pollRef.current) clearInterval(pollRef.current);
          setUploading(false);
          setUploadStage(null);
          setAddOpen(false);
          toast({ title: t("pf.decoded"), description: t("pf.decoded_d"), variant: "success" });
          // Straight to the new report: it is what they came for, and the
          // report page is where the one-time advisor question is asked.
          setReading("ready");
          if (s.policyId) setReadyPolicyId(s.policyId);
          else load();
        } else if (s.status === "error") {
          if (pollRef.current) clearInterval(pollRef.current);
          setUploading(false);
          setUploadStage(null);
          setReading("failed");
          toast({ title: t("pf.cant_read"), description: s.error || t("pf.cant_read_d"), variant: "destructive" });
          load();
        } else {
          // Real backend states, not a fake progress bar.
          setUploadStage(s.status === "pending" ? t("pf.stage_queue") : t("pf.stage_reading"));
        }
      } catch { /* transient; keep polling */ }
    }, 3000);
  }, [load, toast, t]);

  /** A check has started: show its progress, and ask the advisor question. */
  const follow = useCallback((jobId: string) => {
    setUploading(true);
    setUploadStage(t("pf.stage_queue"));
    setReading("reading");
    setJustUploaded(true);
    pollStatus(jobId);
  }, [pollStatus, t]);
  followRef.current = follow;

  // Arriving from signup or login having just claimed a pre-signup upload. The
  // analysis is already running, so attach to it immediately — otherwise the
  // first thing someone sees after handing over their details is a row that
  // says "pending" and does not visibly move.
  //
  // The param is stripped straight away so a refresh does not re-attach to a
  // job that has since finished.
  useEffect(() => {
    const jobId = new URLSearchParams(window.location.search).get("job");
    if (!jobId) return;
    window.history.replaceState({}, "", window.location.pathname);
    closeGuide();
    follow(jobId);
    // Once, on arrival. The param is gone after the first run anyway.
  }, [follow, closeGuide]);

  const [locked, setLocked] = useState<{ file: File; done: (f: File | null) => void } | null>(null);
  const onDrop = useCallback(async (files: File[]) => {
    if (!files.length) return;
    let file = files[0];
    if (file.size > 25 * 1024 * 1024) {
      toast({ title: t("pf.too_large"), description: t("pf.too_large_d"), variant: "destructive" });
      return;
    }
    if (await needsPassword(file)) {
      const open = await new Promise<File | null>((done) => setLocked({ file, done }));
      setLocked(null);
      if (!open) return;
      file = open;
    }
    setUploading(true);
    setUploadStage(t("pf.stage_uploading"));
    setPaywall(null);
    setJustUploaded(false);
    closeGuide();
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("type", selectedType);
      const res = await apiFetch("/api/me/analyze", { method: "POST", body: form });
      if (res.status === 403) {
        const body = await res.json().catch(() => ({}));
        // Only NEEDS_UPGRADE is the paywall. An advisor account or a missing profile is
        // a different problem, and showing "upgrade" for it sent people to pay for nothing.
        if ((body as { error?: string }).error !== "NEEDS_UPGRADE") {
          throw new Error((body as { message?: string }).message || t("pf.upload_failed"));
        }
        setUploading(false);
        setUploadStage(null);
        // checkIndividualQuota returns "no_profile", "slot_full" (free plan), or on the
        // Personal plan "paid_health_limit" / "paid_slots_full". The "trial_expired"
        // branch that used to sit here was unreachable and asserted a 30-day trial the
        // server stopped enforcing, contradicting /pricing.
        const reason = (body as { reason?: string }).reason;
        setPaywall(
          reason === "paid_health_limit" ? t("pf.paywall_paid_health")
          : reason === "paid_slots_full" ? t("pf.paywall_paid_slots")
          : reason === "paid_checks_year" ? t("pf.paywall_paid_checks_year")
          : reason === "free_checks_year" ? t("pf.paywall_free_year", { type: lobLabel(t, selectedType) })
          : t("pf.paywall", { type: lobLabel(t, selectedType) }),
        );
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || t("pf.upload_failed_status", { status: res.status }));
      }
      const { jobId, policyId } = await res.json();
      setUploadedId(policyId ?? null);
      load(); // show the pending row immediately
      follow(jobId);
    } catch (e: any) {
      setUploading(false);
      setUploadStage(null);
      toast({ title: t("pf.upload_failed"), description: e.message || t("pf.try_again"), variant: "destructive" });
    }
  }, [selectedType, load, follow, closeGuide, toast, t]);

  const { getRootProps, getInputProps, isDragActive, open: chooseFile } = useDropzone({
    onDrop,
    // The same types the server has always read for advisors.
    accept: { "application/pdf": [".pdf"], "image/*": [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"] },
    multiple: false,
    disabled: uploading,
  });

  /* ── Derived portfolio state ───────────────────────────────────────── */

  const d = useMemo(() => {
    const policies = data?.policies ?? [];
    const live = policies.filter((p) => p.status !== "error");
    const scored = policies.filter((p) => p.score != null);
    const avgScore = scored.length
      ? Math.round(scored.reduce((a, p) => a + (p.score as number), 0) / scored.length)
      : null;

    const coverOf = (types: string[]) =>
      live
        .filter((p) => types.includes(p.insurance_type))
        .reduce((sum, p) => sum + (parseSumInsured(p.sum_insured) ?? 0), 0);

    const expiringSoon = policies
      .map((p) => ({ p, d: daysUntil(p.renewal_date) }))
      .filter((x) => x.d != null && (x.d as number) >= 0 && (x.d as number) <= 30)
      .sort((a, b) => (a.d as number) - (b.d as number)) as { p: Policy; d: number }[];

    const presentTypes = new Set(live.map((p) => p.insurance_type));
    const missingLobs = LOBS.filter((l) => !presentTypes.has(l.type));

    // Fixes, ranked: the weaker the policy, the higher its flaws sit.
    const fixes = policies
      .flatMap((p) =>
        (Array.isArray(p.flaws) ? p.flaws : [])
          .filter((f) => typeof f === "string" && f.trim())
          .map((f) => ({
            id: p.id,
            policy: p.nickname || p.insurer || lobLabel(t, p.insurance_type),
            flaw: f.trim(),
            score: p.score ?? 60,
          }))
      )
      .sort((a, b) => a.score - b.score);

    const undated = live.filter((p) => !p.renewal_date).length;

    return {
      policies, live, avgScore,
      healthCover: coverOf(["health"]),
      lifeCover: coverOf(["term", "life"]),
      expiringSoon, presentTypes, missingLobs, fixes, undated,
    };
  }, [data, t]);

  const visiblePolicies = useMemo(() => {
    const list = d.policies.filter((p) => filter === "all" || p.insurance_type === filter);
    const byRenewal = (p: Policy) => daysUntil(p.renewal_date) ?? Number.MAX_SAFE_INTEGER;
    return [...list].sort((a, b) => {
      if (sort === "score") return (b.score ?? -1) - (a.score ?? -1);
      if (sort === "renewal") return byRenewal(a) - byRenewal(b);
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }, [d.policies, filter, sort]);

  const isEmpty = !!data && data.policies.length === 0;

  // The list is not reloaded while a check runs, so the new policy's state comes from the check itself.
  const connectPolicies: ConnectPolicy[] = (data?.policies ?? []).map((p) => ({
    id: p.id,
    insurance_type: p.insurance_type,
    status: p.id !== uploadedId || !justUploaded ? p.status : reading === "ready" ? "done" : reading === "failed" ? "error" : "processing",
    label: p.nickname || [p.insurer, p.policy_name].filter(Boolean).join(", ") || p.filename || lobLabel(t, p.insurance_type),
  }));
  const firstName = data?.fullName?.trim().split(/\s+/)[0] ?? null;

  // One primary action for the hero, chosen by what's most urgent right now.
  const heroCta = (() => {
    if (isEmpty) return { label: t("pf.cta_first"), onClick: () => openAdd(), icon: Plus };
    if (d.expiringSoon.length) return { label: t("pf.cta_renew"), onClick: () => openConnect("renew"), icon: PhoneCall };
    if (d.fixes.length) return { label: t("pf.cta_fix"), onClick: () => scrollTo("next-steps"), icon: Zap };
    if (d.missingLobs.length) return { label: t("pf.cta_add_type", { type: lobLabel(t, d.missingLobs[0].type).toLowerCase() }), onClick: () => openAdd(d.missingLobs[0].type), icon: Plus };
    return { label: t("pf.cta_another"), onClick: () => openAdd(), icon: Plus };
  })();

  if (!data && !loadErr) return <PortfolioSkeleton />;

  return (
    <div className="min-h-screen bg-[var(--color-cream-main)] text-[var(--color-text-main)] overflow-x-clip">
      <UnlockPdfDialog file={locked?.file ?? null} onUnlocked={(_, f) => locked?.done(f)} onCancel={() => locked?.done(null)} />
      {/* App bar */}
      <header className="sticky top-0 z-30 border-b border-[var(--color-border-light)] bg-[var(--color-cream-main)]/85 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-5 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/logo.png" width={784} height={599} alt="IndSure" className="h-7 sm:h-8 w-auto" />
            <span className="hidden sm:inline text-[var(--color-border-medium)]">/</span>
            <span className="hidden sm:inline text-sm font-semibold text-[var(--color-text-secondary)]">{t("pf.portfolio")}</span>
          </div>
          <div className="flex items-center gap-2 sm:gap-4">
            <button
              onClick={() => (data?.advisor ? scrollTo("advisor-card") : openConnect("review"))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold text-[var(--color-teal-600)] hover:bg-[var(--color-teal-600)]/10 transition-colors"
            >
              {data?.advisor ? <ShieldCheck className="w-4 h-4" /> : <PhoneCall className="w-4 h-4" />}
              <span className="hidden sm:inline">{data?.advisor ? t("pf.your_advisor") : t("pf.talk_advisor")}</span>
            </button>
            <button
              onClick={() => setLocation("/account")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-navy-900)] hover:bg-black/5 transition-colors"
            >
              <UserRound className="w-4 h-4" /> <span className="hidden sm:inline">{t("cflow.ac_link")}</span>
            </button>
            <button
              onClick={signOut}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-navy-900)] hover:bg-black/5 transition-colors"
            >
              <LogOut className="w-4 h-4" /> <span className="hidden sm:inline">{t("pf.sign_out")}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="content-in max-w-5xl mx-auto px-5 sm:px-6 py-6 sm:py-8 space-y-6 sm:space-y-8 pb-28">
        {loadErr && (
          <p className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" /> {loadErr}
          </p>
        )}

        {/* ── Greeting ─────────────────────────────────────────────────── */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            {editingName ? (
              <div className="flex items-center gap-2">
                <input
                  autoFocus
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") saveName(); if (e.key === "Escape") setEditingName(false); }}
                  onBlur={saveName}
                  maxLength={80}
                  placeholder={t("pf.your_name")}
                  className="h-10 px-3 rounded-xl border border-[var(--color-border-medium)] bg-white text-base font-semibold focus:border-[var(--color-teal-600)] outline-none"
                />
                <span className="text-xs text-[var(--color-text-muted)]">{t("pf.enter_save")}</span>
              </div>
            ) : (
              <h1 className="font-serif text-2xl sm:text-3xl font-bold leading-tight text-[var(--color-navy-900)] flex flex-wrap items-center gap-x-2">
                {firstName ? t("pf.hey", { name: firstName }) : t("pf.your_cover")}
                <span className="italic text-[var(--color-teal-600)]">
                  {firstName ? t("pf.heres_cover") : t("pf.decoded_word")}
                </span>
                {data && (
                  <button
                    onClick={() => { setNameDraft(data.fullName ?? ""); setEditingName(true); }}
                    aria-label={firstName ? t("pf.edit_name") : t("pf.add_name")}
                    className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-teal-600)] hover:bg-[var(--color-teal-600)]/10 transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}
              </h1>
            )}
          </div>
          {data && (
            <button
              onClick={() => setLocation("/pricing")}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-teal-600)]/10 px-4 py-2.5 text-[11px] font-mono uppercase tracking-widest text-[var(--color-teal-600)] hover:bg-[var(--color-teal-600)]/20 transition-colors"
            >
              {/* claim-source: Personal is 4 health checks a year and 16 stored
                  policies (pricing.tsx:91-93), not unlimited. */}
              {data.plan === "paid" ? t("pf.plan_paid_pill") : t("pf.plan_free_pill")}
              {data.plan !== "paid" && <ArrowRight className="w-3 h-3" />}
            </button>
          )}
        </div>

        {/* ── Hero: the one place that answers "am I covered?" ─────────── */}
        <section className="relative overflow-hidden rounded-3xl bg-[var(--color-navy-900)] p-6 sm:p-8">
          {/* Soft teal glow, purely decorative */}
          <div
            aria-hidden
            className="pointer-events-none absolute -top-24 -right-16 w-72 h-72 rounded-full blur-3xl"
            style={{ background: "radial-gradient(circle, rgba(45,212,191,0.22), transparent 70%)" }}
          />
          <div className="relative grid grid-cols-1 gap-7 sm:gap-9 sm:grid-cols-[auto_1fr] items-center">
            <div className="flex flex-col items-center sm:items-start gap-4">
              {d.avgScore != null ? (
                <ScoreRing score={d.avgScore} color={ringColor(d.avgScore)} label={t("pf.cover_score")} />
              ) : (
                <div className="w-[168px] h-[168px] rounded-full border-[12px] border-white/10 flex flex-col items-center justify-center text-center px-6">
                  <span className="font-serif text-3xl sm:text-4xl font-bold text-white/40">—</span>
                  <span className="mt-1 text-xs font-mono uppercase tracking-widest text-[var(--color-white-muted)]">
                    {t("pf.no_score")}
                  </span>
                </div>
              )}
            </div>

            <div className="min-w-0">
              <h2 className="font-serif text-2xl sm:text-3xl font-bold text-white leading-tight">
                {d.avgScore != null ? scoreVerdict(d.avgScore, t) : t("pf.find_out")}
              </h2>
              <p className="mt-2 text-sm text-[var(--color-white-muted)] leading-relaxed max-w-lg">
                {d.avgScore != null
                  ? scoreMeaning(d.avgScore, t)
                  : t("pf.find_out_d")}
              </p>

              {/* Completeness — honest second dimension: score says how good your
                  policies are, this says how much of life they actually cover. */}
              <div className="mt-5 max-w-md">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="font-mono uppercase tracking-widest text-[var(--color-white-muted)]">
                    {t("pf.completeness")}
                  </span>
                  <span className="font-semibold text-white">{t("pf.essentials", { n: d.presentTypes.size })}</span>
                </div>
                <Meter value={d.presentTypes.size} max={4} color="var(--color-teal-400)" />
              </div>

              {/* Live stats */}
              <div className="mt-6 grid grid-cols-3 gap-3 sm:gap-4 max-w-lg">
                <HeroStat
                  icon={<Heart className="w-3.5 h-3.5" />}
                  label={t("pf.health_cover")}
                  value={d.healthCover > 0 ? formatINRShort(d.healthCover) : "—"}
                  hint={d.healthCover > 0 ? undefined : t("pf.not_added")}
                  onClick={d.healthCover > 0 ? undefined : () => openAdd("health")}
                />
                <HeroStat
                  icon={<ShieldCheck className="w-3.5 h-3.5" />}
                  label={t("pf.life_cover")}
                  value={d.lifeCover > 0 ? formatINRShort(d.lifeCover) : "—"}
                  hint={d.lifeCover > 0 ? undefined : t("pf.not_added")}
                  onClick={d.lifeCover > 0 ? undefined : () => openAdd("term")}
                />
                <HeroStat
                  icon={<CalendarClock className="w-3.5 h-3.5" />}
                  label={t("pf.next_renewal")}
                  value={d.expiringSoon[0] ? t("pf.days_short", { n: d.expiringSoon[0].d }) : d.live.length ? t("pf.none_due") : "—"}
                  hint={d.expiringSoon[0] ? fmtDate(d.expiringSoon[0].p.renewal_date, locale) : undefined}
                />
              </div>

              <div className="mt-6 flex flex-wrap gap-2.5">
                <button
                  onClick={heroCta.onClick}
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[var(--color-cta)] text-white font-bold hover:bg-[var(--color-cta-hover)] hover:text-[var(--color-navy-900)] transition-colors active:scale-[0.98]"
                >
                  <heroCta.icon className="w-4 h-4" /> {heroCta.label}
                </button>
                {!isEmpty && (
                  <button
                    onClick={() => openAdd()}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white/10 text-white font-bold hover:bg-white/20 transition-colors active:scale-[0.98]"
                  >
                    <Plus className="w-4 h-4" /> {t("pf.add_policy")}
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ── Cover need: ideal (calculator) vs held (health policies) ───── */}
        {calc && <CoverNeedCard calc={calc} healthCover={d.healthCover} onUpload={() => openAdd("health")} />}

        {/* ── Quick actions — scannable, one tap each ──────────────────── */}
        {!isEmpty && (
          <div className="-mx-5 sm:mx-0 px-5 sm:px-0 flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <QuickChip icon={Plus} label={t("pf.add_policy")} onClick={() => openAdd()} />
            <QuickChip
              icon={CalendarClock}
              label={t("pf.q_renewals")}
              count={d.expiringSoon.length}
              tone={d.expiringSoon.length ? "amber" : "plain"}
              onClick={() => scrollTo("renewals")}
            />
            <QuickChip
              icon={Zap}
              label={t("pf.q_fixes")}
              count={d.fixes.length}
              tone={d.fixes.length ? "gold" : "plain"}
              onClick={() => scrollTo("next-steps")}
            />
            <QuickChip icon={FileText} label={t("pf.q_policies")} count={d.policies.length} onClick={() => scrollTo("policies")} />
            <QuickChip icon={MessageCircle} label={t("pf.q_ask")} onClick={() => openConnect("review")} />
          </div>
        )}

        {/* ── Renewals ─────────────────────────────────────────────────── */}
        {d.expiringSoon.length > 0 && (
          <section id="renewals" className="scroll-mt-20 bg-amber-50 rounded-2xl border border-amber-200 p-5 sm:p-6">
            <div className="flex items-start gap-3">
              <div className="shrink-0 w-10 h-10 rounded-xl bg-amber-100 flex items-center justify-center">
                <CalendarClock className="w-5 h-5 text-amber-700" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="font-serif text-lg font-bold text-amber-900">
                  {d.expiringSoon.length === 1 ? t("pf.renew_one") : t("pf.renew_many", { n: d.expiringSoon.length })}
                </h2>
                <p className="text-sm text-amber-800/80">{t("pf.miss_date")}</p>
                <ul className="mt-3 space-y-3">
                  {d.expiringSoon.map(({ p, d: days }) => (
                    <li key={p.id}>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm text-amber-900">
                        <span className="font-semibold">{p.nickname || p.insurer || lobLabel(t, p.insurance_type)}</span>
                        <span className="text-xs">{renewalPhrase(days, t)} · {fmtDate(p.renewal_date, locale)}</span>
                      </div>
                      {/* Countdown: how much of the 30-day window is left. */}
                      <div className="mt-1.5">
                        <Meter value={30 - days} max={30} color="#B45309" track="rgba(180,83,9,0.15)" height={5} />
                      </div>
                    </li>
                  ))}
                </ul>
                <button
                  onClick={() => openConnect("renew")}
                  className="mt-4 inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-600 text-white text-sm font-bold hover:bg-amber-700 transition-colors active:scale-[0.98]"
                >
                  <PhoneCall className="w-4 h-4" /> {t("pf.cta_renew")}
                </button>
              </div>
            </div>
          </section>
        )}

        {/* ── Policies — the main object, now above the upload box ─────── */}
        {!isEmpty && (
          <section id="policies" className="scroll-mt-20 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="font-serif text-xl font-bold text-[var(--color-navy-900)]">{t("pf.your_policies")}</h2>
                <p className="text-sm text-[var(--color-text-muted)]">{t("pf.tap_policy")}</p>
              </div>
              <label className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                <span className="font-mono uppercase tracking-widest">{t("pf.sort")}</span>
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as SortKey)}
                  className="h-9 pl-3 pr-8 rounded-xl border border-[var(--color-border-light)] bg-white text-sm font-semibold text-[var(--color-text-secondary)] outline-none focus:border-[var(--color-teal-600)]"
                >
                  <option value="recent">{t("pf.sort_recent")}</option>
                  <option value="score">{t("pf.sort_score")}</option>
                  <option value="renewal">{t("pf.sort_renewal")}</option>
                </select>
              </label>
            </div>

            {/* Filters */}
            <div className="flex flex-wrap gap-2">
              <FilterChip label={t("pf.all")} count={d.policies.length} active={filter === "all"} onClick={() => setFilter("all")} />
              {LOBS.map((l) => {
                const n = d.policies.filter((p) => p.insurance_type === l.type).length;
                if (!n) return null;
                return (
                  <FilterChip
                    key={l.type}
                    label={lobLabel(t, l.type)}
                    count={n}
                    active={filter === l.type}
                    onClick={() => setFilter(l.type)}
                  />
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:gap-4">
              {visiblePolicies.map((p) => (
                <PolicyCard
                  key={p.id}
                  policy={p}
                  expanded={expandedId === p.id}
                  onToggle={() => setExpandedId((id) => (id === p.id ? null : p.id))}
                  onRename={saveNick}
                  onSetRenewal={saveRenewalDate}
                  onDownload={downloadPolicy}
                  onDelete={deletePolicy}
                  onOpenReport={(id) => setLocation(`/app/policy/${id}`)}
                  onAskAdvisor={(topic) => openConnect(topic, p.id)}
                  downloading={downloadingId === p.id}
                  deleting={deletingId === p.id}
                />
              ))}

              <button
                onClick={() => openAdd()}
                className="rounded-2xl border-2 border-dashed border-[var(--color-border-medium)] p-5 flex items-center justify-center gap-2 text-sm font-semibold text-[var(--color-text-muted)] hover:border-[var(--color-teal-600)] hover:text-[var(--color-teal-600)] hover:bg-white transition-colors"
              >
                <Plus className="w-4 h-4" /> {t("pf.cta_another")}
              </button>
            </div>
          </section>
        )}

        {/* ── Next steps ───────────────────────────────────────────────── */}
        {!isEmpty && (
          <section id="next-steps" className="scroll-mt-20 space-y-4">
            <h2 className="font-serif text-xl font-bold text-[var(--color-navy-900)] flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[var(--color-teal-600)]" /> {t("pf.next_steps")}
            </h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {/* What you're missing */}
              <div className="bg-white rounded-2xl border border-[var(--color-border-light)] shadow-sm p-5 sm:p-6">
                <p className="text-xs font-mono uppercase tracking-widest text-[var(--color-text-muted)]">
                  {t("pf.checklist")}
                </p>
                <div className="mt-3 space-y-3">
                  {LOBS.map((l) => {
                    const have = d.presentTypes.has(l.type);
                    return (
                      <div key={l.type} className="flex items-start gap-2.5">
                        <span
                          className={`shrink-0 mt-0.5 w-5 h-5 rounded-full flex items-center justify-center ${
                            have
                              ? "bg-[var(--color-teal-600)]/15 text-[var(--color-teal-600)]"
                              : "bg-[var(--color-cream-dark)] text-[var(--color-text-muted)] border border-[var(--color-border-light)]"
                          }`}
                        >
                          {have ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                        </span>
                        <div className="min-w-0">
                          <span
                            className={`text-sm font-semibold ${have ? "text-[var(--color-navy-900)]" : "text-[var(--color-text-secondary)]"}`}
                          >
                            {t("pf.type_cover", { type: lobLabel(t, l.type) })}
                            {have && <span className="text-[var(--color-teal-600)] font-normal">{t("pf.added")}</span>}
                          </span>
                          {!have && (
                            <p className="text-xs text-[var(--color-text-muted)] leading-snug">
                              {lobBlurb(t, l.type)}{" "}
                              <button
                                onClick={() => openAdd(l.type)}
                                className="font-semibold text-[var(--color-teal-600)] hover:underline"
                              >
                                {t("pf.add_it")}
                              </button>
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {d.missingLobs.length > 0 && (
                  <p className="mt-4 pt-3 border-t border-[var(--color-border-light)] text-xs text-[var(--color-text-muted)]">
                    {t("pf.dont_have")}{" "}
                    <button onClick={() => openConnect("new-cover")} className="font-semibold text-[var(--color-teal-600)] hover:underline">
                      {t("pf.ask_cost")}
                    </button>
                  </p>
                )}
              </div>

              {/* What to fix, worst policy first */}
              <div className="bg-white rounded-2xl border border-[var(--color-border-light)] shadow-sm p-5 sm:p-6">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-mono uppercase tracking-widest text-[var(--color-text-muted)]">
                    {t("pf.worth_fixing")}
                  </p>
                  {d.fixes.length > 4 && (
                    <span className="text-xs font-semibold text-[var(--color-text-muted)]">{t("pf.n_found", { n: d.fixes.length })}</span>
                  )}
                </div>
                {/* The findings are written by the policy check, in English. */}
                {locale === "hi" && d.fixes.length > 0 && (
                  <p className="mt-2 text-sm text-[var(--color-text-muted)]">{t("pf.findings_english")}</p>
                )}
                {d.fixes.length > 0 ? (
                  <ul className="mt-3 space-y-3">
                    {d.fixes.slice(0, 4).map((f, i) => (
                      <li key={i}>
                        <button
                          onClick={() => { setExpandedId(f.id); scrollTo("policies"); }}
                          className="w-full text-left flex items-start gap-2.5 text-sm group"
                        >
                          <span className={`shrink-0 mt-1.5 w-2 h-2 rounded-full ${scoreClasses(f.score).dot}`} />
                          <span className="text-[var(--color-text-secondary)] leading-snug">
                            <span className="font-semibold text-[var(--color-navy-900)] group-hover:text-[var(--color-teal-600)]">
                              {f.policy}:
                            </span>{" "}
                            {f.flaw}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 text-sm text-[var(--color-text-muted)]">
                    {t("pf.nothing_major")}
                  </p>
                )}

                {d.undated > 0 && (
                  <p className="mt-4 pt-3 border-t border-[var(--color-border-light)] text-xs text-[var(--color-text-muted)]">
                    {d.undated === 1 ? t("pf.undated_one") : t("pf.undated_many", { n: d.undated })}{" "}
                    <button onClick={() => scrollTo("policies")} className="font-semibold text-[var(--color-teal-600)] hover:underline">
                      {d.undated === 1 ? t("pf.set_it") : t("pf.set_them")}
                    </button>
                  </p>
                )}

                {d.fixes.length > 0 && (
                  <button
                    onClick={() => openConnect("review")}
                    className="mt-3 -mx-2 px-2 py-2 inline-flex items-center gap-1.5 text-sm font-bold text-[var(--color-teal-600)] hover:underline"
                  >
                    {t("pf.second_opinion")} <ArrowRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </section>
        )}

        {/* ── Add a policy — collapsible once you have some ─────────────── */}
        <section id="add-policy" className="scroll-mt-20">
          {isEmpty && (
            <div className="mb-4 text-center">
              <h2 className="font-serif text-2xl font-bold text-[var(--color-navy-900)]">
                {t("pf.first_h")}
              </h2>
              <p className="mt-1.5 text-sm text-[var(--color-text-secondary)] max-w-md mx-auto leading-relaxed">
                {t("pf.first_d")}
              </p>
              <p className="mt-3 text-xs text-[var(--color-text-muted)] inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--color-teal-600)]" /> {t("pf.first_private")}
              </p>
            </div>
          )}

          <div
            className={`bg-white rounded-2xl border shadow-sm overflow-hidden ${
              addOpen ? "border-[var(--color-teal-600)]/40" : "border-[var(--color-border-light)]"
            }`}
          >
            {!isEmpty && (
              <button
                onClick={() => setAddOpen((o) => !o)}
                aria-expanded={addOpen}
                className="w-full px-5 sm:px-6 py-4 flex items-center gap-3 text-left"
              >
                <span className="shrink-0 w-10 h-10 rounded-xl bg-[var(--color-teal-600)]/10 flex items-center justify-center">
                  <Upload className="w-5 h-5 text-[var(--color-teal-600)]" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-[var(--color-navy-900)]">{t("pf.add_a_policy")}</span>
                  <span className="block text-sm text-[var(--color-text-muted)]">
                    {t("pf.add_a_policy_d")}
                  </span>
                </span>
                <ChevronDown
                  className={`shrink-0 w-5 h-5 text-[var(--color-text-muted)] transition-transform ${addOpen ? "rotate-180" : ""}`}
                />
              </button>
            )}

            {addOpen && (
              <div className={`px-5 sm:px-6 pb-6 space-y-4 ${isEmpty ? "pt-6" : ""}`}>
                {/* Type picker with slot state */}
                <div id="guide-policy-type" className="flex flex-wrap gap-2">
                  {LOBS.map((l) => {
                    const used = data?.slotsUsedByType?.[l.type] ?? 0;
                    const full = data?.plan !== "paid" && used >= (data?.freeSlotsPerType ?? 1);
                    const active = selectedType === l.type;
                    return (
                      <button
                        key={l.type}
                        onClick={() => setSelectedType(l.type)}
                        aria-pressed={active}
                        className={`px-4 py-2 rounded-full text-sm font-semibold border transition-all active:scale-[0.98] flex items-center gap-1.5 ${
                          active
                            ? "bg-[var(--color-cta)] text-white border-[var(--color-teal-600)] shadow-sm"
                            : "bg-white text-[var(--color-text-secondary)] border-[var(--color-border-light)] hover:border-[var(--color-teal-600)] hover:text-[var(--color-teal-600)]"
                        }`}
                      >
                        {lobLabel(t, l.type)}
                        {full && <Lock className="w-3 h-3 opacity-60" />}
                      </button>
                    );
                  })}
                </div>

                {/* Why this line matters — plain language, changes with the tab */}
                <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                  {lobWhy(t, selectedType)}
                </p>

                <div
                  {...getRootProps()}
                  id="guide-upload-box"
                  className={`rounded-2xl border-2 border-dashed p-8 sm:p-10 text-center cursor-pointer transition-all ${
                    isDragActive
                      ? "border-[var(--color-teal-600)] bg-[var(--color-teal-600)]/5 scale-[1.01]"
                      : "border-[var(--color-border-medium)] bg-[var(--color-cream-main)] hover:border-[var(--color-teal-600)] hover:bg-[var(--color-teal-600)]/5"
                  } ${uploading ? "opacity-70 pointer-events-none" : ""}`}
                >
                  <input {...getInputProps()} />
                  {uploading ? (
                    <>
                      <Loader2 className="w-8 h-8 mx-auto text-[var(--color-teal-600)] animate-spin" />
                      <p className="mt-4 font-serif text-lg font-bold text-[var(--color-navy-900)]">
                        {uploadStage ?? t("pf.working")}
                      </p>
                      <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                        {t("pf.usually_minute")}
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="w-12 h-12 mx-auto rounded-full bg-white border border-[var(--color-border-light)] flex items-center justify-center">
                        <Upload className="w-5 h-5 text-[var(--color-teal-600)]" />
                      </div>
                      <p className="mt-4 font-serif text-lg font-bold text-[var(--color-navy-900)]">
                        {t("pf.drop_a")} <span className="text-[var(--color-teal-600)]">{lobLabel(t, selectedType)}</span>{" "}
                        {t("pf.drop_b")}
                      </p>
                      <p className="mt-1 text-xs text-[var(--color-text-muted)] font-mono uppercase tracking-widest">
                        {t("pf.browse")}
                      </p>
                    </>
                  )}
                </div>

                {paywall && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900 font-medium flex flex-wrap items-center gap-2">
                    <Lock className="w-4 h-4 shrink-0" /> {paywall}
                    <button
                      onClick={() => setLocation("/pricing")}
                      className="ml-auto inline-flex items-center gap-1 font-bold text-amber-900 hover:underline"
                    >
                      {t("pf.see_plans")} <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                    <button onClick={() => setPaywall(null)} aria-label={t("pf.dismiss")} className="p-1 text-amber-700">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* ── Advisor ──────────────────────────────────────────────────── */}
        {data && (
          data.advisor ? (
            <section id="advisor-card" className="scroll-mt-20 bg-[var(--color-navy-900)] rounded-2xl p-6 sm:p-8 text-center">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[var(--color-teal-600)]/20 flex items-center justify-center">
                <ShieldCheck className="w-7 h-7 text-[var(--color-teal-400)]" />
              </div>
              <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-[var(--color-teal-400)]">
                {t("pf.your_advisor")}
              </p>
              <h2 className="mt-1 font-serif text-xl sm:text-2xl font-bold text-white">{data.advisor.name}</h2>
              {data.advisor.city && <p className="mt-1 text-sm text-[var(--color-white-muted)]">{data.advisor.city}</p>}
              <p className="mt-2 text-sm text-[var(--color-white-muted)] max-w-md mx-auto leading-relaxed">
                {t("pf.advisor_looking")}
              </p>
              <div className="mt-5 flex items-center justify-center gap-3 flex-wrap">
                {advisorWa(data.advisor.phone) && (
                  <a
                    href={advisorWa(data.advisor.phone)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[var(--color-cta)] text-white font-bold hover:bg-[var(--color-cta-hover)] hover:text-[var(--color-navy-900)] transition-colors"
                  >
                    <MessageCircle className="w-4 h-4" /> WhatsApp
                  </a>
                )}
                {advisorTel(data.advisor.phone) && (
                  <a
                    href={advisorTel(data.advisor.phone)!}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white/10 text-white font-bold hover:bg-white/20 transition-colors"
                  >
                    <PhoneCall className="w-4 h-4" /> {t("pf.call")}
                  </a>
                )}
              </div>
              {cancelControls}
            </section>
          ) : (
            <section id="advisor-card" className="scroll-mt-20 bg-[var(--color-navy-900)] rounded-2xl p-6 sm:p-8 text-center">
              <h2 className="font-serif text-xl sm:text-2xl font-bold text-white">
                {data.hasOpenAgentRequest ? t("pf.advisor_soon") : t("pf.want_person")}
              </h2>
              <p className="mt-2 text-sm text-[var(--color-white-muted)] max-w-md mx-auto leading-relaxed">
                {data.hasOpenAgentRequest
                  ? t("pf.advisor_soon_d")
                  : t("pf.want_person_d")}
              </p>
              {!data.hasOpenAgentRequest && (
                <button
                  onClick={() => openConnect("review")}
                  className="mt-5 inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[var(--color-cta)] text-white font-bold hover:bg-[var(--color-cta-hover)] hover:text-[var(--color-navy-900)] transition-colors active:scale-[0.98]"
                >
                  <PhoneCall className="w-4 h-4" /> {t("pf.connect_me")}
                </button>
              )}
              {data.hasOpenAgentRequest && cancelControls}
            </section>
          )
        )}

        {/* ── Settings strip — demoted from its old hero-sized card ─────── */}
        {data && (
          <section className="bg-white rounded-2xl border border-[var(--color-border-light)] shadow-sm divide-y divide-[var(--color-border-light)]">
            <div className="p-5 flex items-center justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <div className="shrink-0 w-9 h-9 rounded-xl bg-[var(--color-teal-600)]/10 flex items-center justify-center">
                  <Bell className="w-4 h-4 text-[var(--color-teal-600)]" />
                </div>
                <div className="min-w-0">
                  <p className="font-semibold text-sm text-[var(--color-navy-900)]">{t("pf.reminders")}</p>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    {t("pf.reminders_d")}
                  </p>
                </div>
              </div>
              {/* Real switch, not a button that says "Off". */}
              <button
                role="switch"
                aria-checked={data.renewalRemindersEnabled}
                aria-label={t("pf.reminders")}
                onClick={() => toggleReminders(!data.renewalRemindersEnabled)}
                className={`group/reminders shrink-0 relative before:absolute before:inset-x-0 before:-inset-y-1.5 before:content-[''] w-14 h-8 rounded-full transition-colors ${
                  data.renewalRemindersEnabled ? "bg-[var(--color-teal-600)]" : "bg-[var(--color-border-medium)]"
                }`}
              >
                <span
                  className={`absolute top-1 left-1 w-6 h-6 rounded-full bg-white shadow transition-[width,translate] group-active/reminders:w-7 ${
                    data.renewalRemindersEnabled ? "translate-x-6 group-active/reminders:translate-x-5" : ""
                  }`}
                />
              </button>
            </div>

            <div className="p-5 flex items-center justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <div className="shrink-0 w-9 h-9 rounded-xl bg-[var(--color-gold-500)]/10 flex items-center justify-center">
                  <TrendingUp className="w-4 h-4 text-[var(--color-gold-500)]" />
                </div>
                <div className="min-w-0">
                  <p className="font-semibold text-sm text-[var(--color-navy-900)]">
                    {data.plan === "paid" ? t("pf.plan_paid") : t("pf.plan_free")}
                  </p>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    {data.plan === "paid"
                      // claim-source: pricing.tsx:91-93. Not unlimited.
                      ? t("pf.plan_paid_d")
                      : t("pf.plan_free_d")}
                  </p>
                </div>
              </div>
              {data.plan !== "paid" && (
                <button
                  onClick={() => setLocation("/pricing")}
                  className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[var(--color-border-medium)] text-sm font-bold text-[var(--color-text-secondary)] hover:border-[var(--color-teal-600)] hover:text-[var(--color-teal-600)] transition-colors"
                >
                  {t("pf.see_plans")} <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </section>
        )}

        <p className="flex items-center justify-center gap-2 text-[var(--color-text-muted)] text-xs font-semibold">
          <ShieldCheck className="w-4 h-4 text-[var(--color-teal-600)]" /> {t("pf.private_footer")}
        </p>
      </main>

      {isEmpty && addOpen && parkedChecked && !guideClosed && !uploading && !locked && !connectOpen && (
        <UploadGuide name={firstName} onChooseFile={chooseFile} onClose={closeGuide} />
      )}

      <AdvisorUploadDialog
        open={askOpen}
        reading={reading}
        offerUpgrade={data?.plan !== "paid"}
        onYes={() => {
          setAskOpen(false);
          setConnectTopic("review");
          setConnectPolicyId(uploadedId);
          // Same source as the report's question: the live server stores only the names it knows.
          setConnectSource("report_prompt");
          setConnectOpen(true);
        }}
        onDone={() => setAskOpen(false)}
      />

      <ConnectAgentDialog
        open={connectOpen}
        onOpenChange={setConnectOpen}
        defaultName={data?.fullName ?? null}
        defaultPhone={data?.phone ?? null}
        defaultTopic={connectTopic}
        source={connectSource}
        policyId={connectPolicyId}
        policies={connectPolicies}
        upgradeOffered={connectSource === "report_prompt" && data?.plan !== "paid"}
        onSubmitted={() => { setMayAsk(false); load(); }}
        onClosedWithoutSend={() => { if (connectSource === "report_prompt") saveAdvisorPromptAnswer("later"); }}
      />
    </div>
  );
}

/* ── Small pieces ───────────────────────────────────────────────────── */

const scrollTo = (id: string) =>
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

const ringColor = (s: number) => (s >= 75 ? "var(--color-teal-400)" : s >= 50 ? "#FBBF24" : "#F87171");

/** Ideal health cover from the calculator against the health cover on file, the
 *  consumer twin of the cover-need card on the advisor's customer page. */
function CoverNeedCard({
  calc, healthCover, onUpload,
}: {
  calc: LatestCalculation;
  healthCover: number;
  onUpload: () => void;
}) {
  const { t, locale } = useLanguage();
  const ideal = calc.recommendedCover;
  const gap = ideal - healthCover;
  const hasCover = healthCover > 0;

  return (
    <section className="rounded-2xl border border-[var(--color-border-light)] bg-white p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.05)]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-bold uppercase tracking-[0.14em] text-[var(--color-teal-700)]">
          {t("pf.need_eyebrow")}
        </h2>
        <a
          href={`/calculator/report/${calc.uuid}`}
          className="inline-flex min-h-11 items-center gap-1.5 text-[15px] font-semibold text-[var(--color-teal-700)] hover:text-[var(--color-navy-900)]"
        >
          {t("pf.need_view")} <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </a>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <p className="text-sm text-[var(--color-text-secondary)]">{t("pf.need_ideal")}</p>
          <p className="mt-1 font-serif text-3xl font-bold text-[var(--color-navy-900)]">{formatINRShort(ideal)}</p>
          <p className="mt-0.5 text-sm text-[var(--color-text-secondary)]">
            {t("pf.need_calc_on", { date: fmtDate(calc.createdAt, locale) })}
          </p>
        </div>
        <div>
          <p className="text-sm text-[var(--color-text-secondary)]">{t("pf.need_have")}</p>
          <p className="mt-1 font-serif text-3xl font-bold text-[var(--color-navy-900)]">
            {hasCover ? formatINRShort(healthCover) : t("pf.need_none")}
          </p>
        </div>
        <div>
          <p className="text-sm text-[var(--color-text-secondary)]">{t("pf.need_gap")}</p>
          {!hasCover ? (
            <p className="mt-1 font-serif text-3xl font-bold text-[var(--color-text-secondary)]">{t("pf.need_unknown")}</p>
          ) : gap > 0 ? (
            <p className="mt-1 font-serif text-3xl font-bold text-[#B91C1C]">
              {t("pf.need_short", { amount: formatINRShort(gap) })}
            </p>
          ) : (
            <p className="mt-1 inline-flex items-center gap-1.5 font-serif text-3xl font-bold text-[var(--color-teal-700)]">
              <Check className="h-6 w-6" aria-hidden="true" /> {t("pf.need_covered")}
            </p>
          )}
        </div>
      </div>

      {hasCover ? (
        <div className="mt-5">
          <Meter
            value={Math.min(healthCover, ideal)}
            max={ideal}
            color={gap > 0 ? "#DC2626" : "var(--color-teal-600)"}
            track="rgba(15,23,42,0.08)"
            height={8}
          />
        </div>
      ) : (
        <div className="mt-5 flex flex-col gap-3 rounded-xl bg-[var(--lob-health-wash)] p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[15px] leading-relaxed text-[var(--color-text-main)]">
            {t("pf.need_upload_d", { amount: formatINRShort(ideal) })}
          </p>
          <button
            type="button"
            onClick={onUpload}
            className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-lg bg-[var(--color-cta)] px-5 text-base font-semibold text-white transition-colors hover:bg-[#0F766E]"
          >
            <Upload className="h-4 w-4" aria-hidden="true" /> {t("pf.need_upload")}
          </button>
        </div>
      )}
    </section>
  );
}

function HeroStat({
  icon, label, value, hint, onClick,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint?: string;
  onClick?: () => void;
}) {
  const inner = (
    <>
      <span className="flex items-center gap-1.5 text-xs font-mono uppercase tracking-widest text-[var(--color-white-muted)]">
        {icon} <span className="truncate">{label}</span>
      </span>
      <span className="block mt-1.5 font-serif text-xl sm:text-2xl font-bold text-white leading-none">{value}</span>
      {hint && <span className="block mt-1 text-[11px] text-[var(--color-white-muted)] truncate">{hint}</span>}
    </>
  );
  const base = "text-left rounded-xl bg-white/[0.06] border border-white/10 px-3 py-3 min-w-0";
  return onClick ? (
    <button onClick={onClick} className={`${base} hover:bg-white/[0.12] transition-colors`}>
      {inner}
    </button>
  ) : (
    <div className={base}>{inner}</div>
  );
}

function QuickChip({
  icon: Icon, label, count, tone = "plain", onClick,
}: {
  icon: React.ElementType;
  label: string;
  count?: number;
  tone?: "plain" | "amber" | "gold";
  onClick: () => void;
}) {
  const tones = {
    plain: "bg-white border-[var(--color-border-light)] text-[var(--color-text-secondary)] hover:border-[var(--color-teal-600)] hover:text-[var(--color-teal-600)]",
    amber: "bg-amber-50 border-amber-200 text-amber-800 hover:border-amber-400",
    gold: "bg-[var(--color-gold-500)]/10 border-[var(--color-gold-500)]/25 text-[var(--color-gold-500)] hover:border-[var(--color-gold-500)]/60",
  };
  return (
    <button
      onClick={onClick}
      className={`shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-semibold shadow-sm transition-colors active:scale-[0.98] ${tones[tone]}`}
    >
      <Icon className="w-4 h-4" /> {label}
      {count != null && (
        <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-black/[0.07] text-xs font-bold">
          {count}
        </span>
      )}
    </button>
  );
}

function FilterChip({
  label, count, active, onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`px-4 py-2 rounded-full text-sm font-semibold border transition-all active:scale-[0.98] ${
        active
          ? "bg-[var(--color-navy-900)] text-white border-[var(--color-navy-900)]"
          : "bg-white text-[var(--color-text-secondary)] border-[var(--color-border-light)] hover:border-[var(--color-navy-900)]"
      }`}
    >
      {label} <span className={active ? "text-white/60" : "text-[var(--color-text-muted)]"}>{count}</span>
    </button>
  );
}

/** Shown while the first portfolio fetch is in flight — no more blank page. */
function PortfolioSkeleton() {
  return (
    <div className="min-h-screen bg-[var(--color-cream-main)] animate-pulse">
      <div className="h-16 border-b border-[var(--color-border-light)] bg-white/70" />
      <div className="max-w-5xl mx-auto px-5 sm:px-6 py-8 space-y-6">
        <div className="h-9 w-64 rounded-lg bg-[var(--color-cream-dark)]" />
        <div className="h-72 rounded-3xl bg-[var(--color-cream-dark)]" />
        <div className="flex gap-2.5">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-11 w-32 rounded-xl bg-[var(--color-cream-dark)]" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4">
          {[0, 1].map((i) => (
            <div key={i} className="h-28 rounded-2xl bg-[var(--color-cream-dark)]" />
          ))}
        </div>
      </div>
    </div>
  );
}
