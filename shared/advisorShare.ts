/**
 * What a person agrees to when they ask for an advisor, and what happens to the report.
 * Plan: docs/plans/2026-12-30-advisor-gets-report.md
 *
 * Pressing the button on the form is the consent, so the sentence above it has to be the whole truth,
 * and we store which sentence was on screen. The form prints these texts from here (not from the
 * translation files), so the stored id always names the words the person read.
 *
 * NEVER edit a text in place once it has been live: add a new version and point WORDING_VERSION at
 * it. Old ids must stay readable, because rows in advisor_report_shares name them.
 */

export const WORDING_VERSION = "2026-12-30";

export type ConsentVariant =
  | "health" // a health report that is ready
  | "health_reading" // a health policy still being read
  | "other" // a motor, life or other policy: a summary, not a report
  | "other_reading"
  | "declined" // a report was offered and the person chose not to send it
  | "none"; // no policy to send

export type ConsentLang = "en" | "hi";

const TEXTS: Record<ConsentVariant, Record<ConsentLang, string>> = {
  health: {
    en: "We'll share your name, phone, account email, city and this policy report with a licensed advisor, who will call you. If we change your advisor, the new one can see them too. The report can include the names, ages and health details of everyone on the policy.",
    hi: "हम आपका नाम, फ़ोन, खाते का ईमेल, शहर और यह पॉलिसी रिपोर्ट एक लाइसेंसधारी सलाहकार को देंगे, जो आपको कॉल करेंगे। अगर हम आपका सलाहकार बदलते हैं, तो नए सलाहकार भी इन्हें देख सकेंगे। रिपोर्ट में पॉलिसी में शामिल सभी लोगों के नाम, उम्र और सेहत की जानकारी हो सकती है।",
  },
  health_reading: {
    en: "We'll share your name, phone, account email, city and this policy report, as soon as it is ready, with a licensed advisor, who will call you. It may reach the advisor before you have read it. If we change your advisor, the new one can see them too. The report can include the names, ages and health details of everyone on the policy.",
    hi: "हम आपका नाम, फ़ोन, खाते का ईमेल, शहर और तैयार होते ही यह पॉलिसी रिपोर्ट एक लाइसेंसधारी सलाहकार को देंगे, जो आपको कॉल करेंगे। हो सकता है कि आपके पढ़ने से पहले ही रिपोर्ट सलाहकार तक पहुंच जाए। अगर हम आपका सलाहकार बदलते हैं, तो नए सलाहकार भी इन्हें देख सकेंगे। रिपोर्ट में पॉलिसी में शामिल सभी लोगों के नाम, उम्र और सेहत की जानकारी हो सकती है।",
  },
  other: {
    en: "We'll share your name, phone, account email, city and a summary of this policy with a licensed advisor, who will call you. If we change your advisor, the new one can see them too.",
    hi: "हम आपका नाम, फ़ोन, खाते का ईमेल, शहर और इस पॉलिसी का सारांश एक लाइसेंसधारी सलाहकार को देंगे, जो आपको कॉल करेंगे। अगर हम आपका सलाहकार बदलते हैं, तो नए सलाहकार भी इन्हें देख सकेंगे।",
  },
  other_reading: {
    en: "We'll share your name, phone, account email, city and a summary of this policy, as soon as it is ready, with a licensed advisor, who will call you. It may reach the advisor before you have read it. If we change your advisor, the new one can see them too.",
    hi: "हम आपका नाम, फ़ोन, खाते का ईमेल, शहर और तैयार होते ही इस पॉलिसी का सारांश एक लाइसेंसधारी सलाहकार को देंगे, जो आपको कॉल करेंगे। हो सकता है कि आपके पढ़ने से पहले ही सारांश सलाहकार तक पहुंच जाए। अगर हम आपका सलाहकार बदलते हैं, तो नए सलाहकार भी इन्हें देख सकेंगे।",
  },
  declined: {
    en: "We'll share your name, phone, account email and city with a licensed advisor, who will call you. If we change your advisor, the new one can see them too. Your report will not be sent.",
    hi: "हम आपका नाम, फ़ोन, खाते का ईमेल और शहर एक लाइसेंसधारी सलाहकार को देंगे, जो आपको कॉल करेंगे। अगर हम आपका सलाहकार बदलते हैं, तो नए सलाहकार भी इन्हें देख सकेंगे। आपकी रिपोर्ट नहीं भेजी जाएगी।",
  },
  none: {
    en: "We'll share your name, phone, account email and city with a licensed advisor, who will call you. If we change your advisor, the new one can see them too.",
    hi: "हम आपका नाम, फ़ोन, खाते का ईमेल और शहर एक लाइसेंसधारी सलाहकार को देंगे, जो आपको कॉल करेंगे। अगर हम आपका सलाहकार बदलते हैं, तो नए सलाहकार भी इन्हें देख सकेंगे।",
  },
};

export const wordingId = (variant: ConsentVariant, lang: ConsentLang) => `${WORDING_VERSION}.${variant}.${lang}`;

/** Every sentence that has been on the form, by the id stored with the choice. */
export const CONSENT_WORDINGS: Record<string, { variant: ConsentVariant; lang: ConsentLang; text: string }> =
  Object.fromEntries(
    (Object.keys(TEXTS) as ConsentVariant[]).flatMap((variant) =>
      (["en", "hi"] as const).map((lang) => [wordingId(variant, lang), { variant, lang, text: TEXTS[variant][lang] }]),
    ),
  );

export function wordingOf(id: unknown) {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(CONSENT_WORDINGS, id) ? CONSENT_WORDINGS[id] : null;
}

/** The variants that send something, and whether they are about a health policy. */
export const sendsReport = (v: ConsentVariant) => v !== "declined" && v !== "none";
export const isHealthVariant = (v: ConsentVariant) => v === "health" || v === "health_reading";

/** How long the advisor can open it if nobody cancels or closes the request (founder, 2026-12-30). */
export const SHARE_DAYS = 90;

/** What the advisor's lead says about the report. null: say nothing. */
export type LeadReportState = "shared" | "reading" | "failed" | "declined" | "ended" | null;

export function leadReportState(row: {
  request_status: string | null;
  /** null when the request has no choice recorded (older requests). */
  shared: boolean | null;
  wording_id: string | null;
  policy_id: string | null;
  ended_at: unknown;
  expired: boolean | null;
  policy_status: string | null;
  /** The policy finished and has something to show. */
  readable: boolean;
}): LeadReportState {
  if (row.shared === null || row.shared === undefined) return null;
  if (!row.shared) return wordingOf(row.wording_id)?.variant === "declined" ? "declined" : null;
  if (row.request_status === "closed" || row.ended_at || row.expired || !row.policy_id) return "ended";
  if (row.policy_status === "done") return row.readable ? "shared" : "failed";
  return row.policy_status === "error" ? "failed" : "reading";
}
