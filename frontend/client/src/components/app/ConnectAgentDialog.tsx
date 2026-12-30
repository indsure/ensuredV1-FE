import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FileText, Loader2, CheckCircle2, PhoneCall } from "lucide-react";
import { useLanguage } from "@/i18n/LanguageContext";
import { CONSENT_WORDINGS, sendsReport, wordingId, type ConsentVariant } from "@shared/advisorShare";

// value is what the server stores and stays English; label is a translation key.
const TOPICS = [
  { value: "renew", label: "connect.t_renew" },
  { value: "new-cover", label: "connect.t_new" },
  { value: "review", label: "connect.t_review" },
  { value: "claim", label: "connect.t_claim" },
  { value: "other", label: "connect.t_other" },
];

/** A policy the person could send along. */
export interface ConnectPolicy {
  id: string;
  insurance_type: string;
  status: string;
  /** Shown so they know which policy is meant. Leave out on that policy's own page. */
  label?: string;
}

const NONE = "none";

/** Which sentence goes above the button. The server refuses one that does not fit the policy. */
function variantFor(policy: ConnectPolicy | undefined, declined: boolean): ConsentVariant {
  if (!policy) return "none";
  if (declined) return "declined";
  const kind = (policy.insurance_type || "health") === "health" ? "health" : "other";
  return policy.status === "done" ? kind : `${kind}_reading`;
}

// Consumer-initiated request to be contacted by a licensed advisor. The ONLY
// place a signed-in consumer is lead-captured. Pressing the button is the
// consent (founder, 2026-12-30), so the box above it says everything that will
// be shared, and the id of that sentence is sent and stored with the request.
// Its text comes from shared/advisorShare.ts, not the translation files.
export function ConnectAgentDialog({
  open,
  onOpenChange,
  defaultName,
  defaultPhone,
  defaultTopic,
  onSubmitted,
  source,
  city,
  policies = [],
  policyId,
  onClosedWithoutSend,
  upgradeOffered = false,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  defaultName?: string | null;
  defaultPhone?: string | null;
  defaultTopic?: string;
  /** Fired once the request is saved, with the policy whose report goes along (null: none). */
  onSubmitted?: (sharedPolicyId: string | null) => void;
  /** Where the request came from (see shared/advisorPrompt CONNECT_SOURCES). */
  source?: string;
  /** City read from the policy, passed to the advisor so the right one calls. */
  city?: string | null;
  /** The person's policies. One is offered as it is; with several they pick. */
  policies?: ConnectPolicy[];
  /** The policy this was opened from: no picking. */
  policyId?: string | null;
  /** Fired when the dialog closes without a request having been sent. */
  onClosedWithoutSend?: () => void;
  /** Opened from the upgrade offer: repeat what happens after the call. */
  upgradeOffered?: boolean;
}) {
  const { t, locale } = useLanguage();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [topic, setTopic] = useState<string>("review");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ asked: ConsentVariant; shared: boolean } | null>(null);
  const [declined, setDeclined] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);

  // Reset each time the dialog opens, prefilling from the profile.
  useEffect(() => {
    if (open) {
      setName(defaultName ?? "");
      setPhone(defaultPhone ?? "");
      setTopic(defaultTopic ?? "review");
      setMessage("");
      setError(null);
      setDone(null);
      setSubmitting(false);
      setDeclined(false);
      setPicked(null);
    }
  }, [open, defaultName, defaultPhone, defaultTopic]);

  // Someone after new cover is not asking about a policy they have. One we could not read has no report.
  const usable = topic === "new-cover" ? [] : policies.filter((p) => p.status !== "error");
  const fixed = policyId ? usable.find((p) => p.id === policyId) : usable.length === 1 ? usable[0] : undefined;
  const mustPick = !policyId && usable.length > 1;
  const noneMeant = mustPick && picked === NONE;
  const policy = mustPick ? usable.find((p) => p.id === picked) : fixed;
  const variant = noneMeant ? "declined" : variantFor(policy, declined);
  const undecided = mustPick && !policy && !noneMeant;
  const wording = wordingId(variant, locale);

  function handleOpenChange(v: boolean) {
    if (!v && !done) onClosedWithoutSend?.();
    onOpenChange(v);
  }

  async function submit() {
    if (!name.trim()) { setError(t("connect.err_name")); return; }
    if (phone.replace(/\D/g, "").length < 7) { setError(t("connect.err_phone")); return; }
    if (undecided) { setError(t("connect.err_policy")); return; }
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch("/api/me/connect-agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          phone,
          topic,
          message,
          consent: true,
          wordingId: wording,
          policyId: sendsReport(variant) ? policy?.id : undefined,
          source,
          city: city ?? undefined,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || t("connect.err_submit"));
      // What the server says it did, never what this form hoped for.
      const shared = body.reportShared === true;
      setDone({ asked: variant, shared });
      onSubmitted?.(shared ? policy?.id ?? null : null);
    } catch (e: any) {
      setError(e.message || t("connect.err_submit"));
    } finally {
      setSubmitting(false);
    }
  }

  const doneNote = !done || !sendsReport(done.asked) ? null
    : !done.shared ? t("connect.done_not_shared")
    : t(done.asked.endsWith("_reading") ? "connect.done_shared_later" : "connect.done_shared");
  const inputCls = "h-11 rounded-xl text-base bg-[var(--color-cream-main)] border-[var(--color-border-light)] focus:border-[var(--color-teal-600)] focus:bg-white";

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md max-h-[92dvh] overflow-y-auto">
        {done ? (
          <div className="py-4 text-center space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-[var(--color-teal-600)]/10 flex items-center justify-center">
              <CheckCircle2 className="w-7 h-7 text-[var(--color-teal-600)]" />
            </div>
            <div className="space-y-1.5">
              <DialogTitle className="font-serif text-xl font-bold text-[var(--color-navy-900)]">{t("connect.done_h")}</DialogTitle>
              <DialogDescription className="text-sm text-[var(--color-text-secondary)] leading-relaxed">
                {name.trim()
                  ? t("connect.done_named", { name: name.trim().split(/\s+/)[0] })
                  : t("connect.done_plain")}
              </DialogDescription>
              {doneNote && <p className="text-sm text-[var(--color-text-secondary)] leading-relaxed">{doneNote}</p>}
              {upgradeOffered && (
                <p className="text-sm font-semibold text-[var(--color-navy-900)] leading-relaxed">{t("advupload.up_done")}</p>
              )}
            </div>
            <Button
              onClick={() => onOpenChange(false)}
              className="w-full h-11 bg-[var(--color-cta)] hover:bg-[var(--color-cta-hover)] text-white rounded-xl font-bold"
            >
              {t("connect.done")}
            </Button>
          </div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="font-serif text-xl font-bold text-[var(--color-navy-900)] flex items-center gap-2">
                <PhoneCall className="w-5 h-5 text-[var(--color-teal-600)]" /> {t("connect.title")}
              </DialogTitle>
              <DialogDescription className="mb-0 text-sm text-[var(--color-text-secondary)]">
                {t("connect.desc")}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 pt-1">
              <div className="space-y-1.5">
                <label htmlFor="ca-name" className="text-sm font-semibold text-[var(--color-navy-900)]">{t("connect.your_name")}</label>
                <Input id="ca-name" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder={t("connect.full_name")} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ca-phone" className="text-sm font-semibold text-[var(--color-navy-900)]">{t("connect.phone")}</label>
                <Input id="ca-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} placeholder={t("connect.phone_ph")} />
              </div>

              <div className="space-y-1.5" role="group" aria-labelledby="ca-need">
                <span id="ca-need" className="text-sm font-semibold text-[var(--color-navy-900)]">{t("connect.need")}</span>
                <div className="flex flex-wrap gap-2">
                  {TOPICS.map((tp) => (
                    <button
                      key={tp.value}
                      type="button"
                      aria-pressed={topic === tp.value}
                      onClick={() => setTopic(tp.value)}
                      className={`min-h-11 px-3.5 py-1.5 rounded-full text-sm font-semibold border transition-all ${
                        topic === tp.value
                          ? "bg-[var(--color-cta)] text-white border-[var(--color-teal-600)]"
                          : "bg-white text-[var(--color-text-secondary)] border-[var(--color-border-light)] hover:border-[var(--color-teal-600)]"
                      }`}
                    >
                      {t(tp.label)}
                    </button>
                  ))}
                </div>
              </div>

              {mustPick && (
                <fieldset className="space-y-1.5">
                  <legend className="mb-1.5 text-sm font-semibold text-[var(--color-navy-900)]">{t("connect.which_policy")}</legend>
                  <div className="max-h-56 overflow-y-auto rounded-xl border border-[var(--color-border-light)] divide-y divide-[var(--color-border-light)]">
                    {[...usable.map((p) => ({ id: p.id, label: p.label ?? "" })), { id: NONE, label: t("connect.none_of_these") }].map((o) => (
                      <label key={o.id} className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm text-[var(--color-navy-900)]">
                        <input
                          type="radio"
                          name="ca-policy"
                          checked={picked === o.id}
                          onChange={() => { setPicked(o.id); setDeclined(false); setError(null); }}
                          className="h-5 w-5 shrink-0 accent-[var(--color-teal-600)]"
                        />
                        <span className="min-w-0 break-words">{o.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              <div className="space-y-1.5">
                <label htmlFor="ca-msg" className="text-sm font-semibold text-[var(--color-navy-900)]">
                  {t("connect.specific")} <span className="font-normal text-[var(--color-text-muted)]">{t("connect.optional")}</span>
                </label>
                <Textarea
                  id="ca-msg"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  rows={2}
                  maxLength={1000}
                  className="rounded-xl text-base bg-[var(--color-cream-main)] border-[var(--color-border-light)] focus:border-[var(--color-teal-600)] focus:bg-white resize-none"
                  placeholder={t("connect.msg_ph")}
                />
              </div>

              {!undecided && (
                <div className="rounded-xl border border-[var(--color-border-light)] bg-[var(--color-cream-main)] p-4 text-sm leading-relaxed text-[var(--color-text-secondary)]">
                  {policy?.label && !mustPick && sendsReport(variant) && (
                    <p className="mb-2 flex items-start gap-2 font-semibold text-[var(--color-navy-900)]">
                      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-teal-600)]" aria-hidden="true" />
                      <span className="min-w-0 break-words">{policy.label}</span>
                    </p>
                  )}
                  <p id="ca-consent" aria-live="polite">{CONSENT_WORDINGS[wording].text}</p>
                  {policy && (
                    <button
                      type="button"
                      onClick={() => setDeclined((v) => !v)}
                      className="mt-1 inline-flex min-h-11 items-center font-semibold text-[var(--color-teal-600)] underline underline-offset-2"
                    >
                      {t(declined ? "connect.send_too" : "connect.dont_send")}
                    </button>
                  )}
                </div>
              )}

              {error && (
                <div role="alert" className="bg-red-50 text-red-600 p-3 rounded-xl border border-red-100 text-sm font-medium">
                  {error}
                </div>
              )}

              <Button
                onClick={submit}
                disabled={submitting}
                aria-describedby={undecided ? undefined : "ca-consent"}
                className="w-full min-h-12 h-auto text-base bg-[var(--color-cta)] hover:bg-[var(--color-cta-hover)] text-white rounded-xl font-bold disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                {submitting
                  ? <><Loader2 className="w-4 h-4 animate-spin" /> {t("connect.sending")}</>
                  : t(sendsReport(variant) ? "connect.btn_share" : "connect.btn_call")}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
