// What the Leads page says about telling the advisor (migration 057). A plain function, so
// backend/server/tests/leadAlertLine.test.ts can check it: this app has no tests of its own.

export type LeadAlertFields = {
  assigned_at: string | null;
  advisor_alerted_for?: string | null;
  advisor_alerted_at?: string | null;
  advisor_wa_alerted_for?: string | null;
  advisor_wa_alerted_at?: string | null;
};

const when = (s: string) =>
  new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

/** One line for each channel, or none: before 057, or for a lead given out before it. "Sent" counts only
 *  for the present assignment; after a move the old time belongs to the earlier advisor. */
export function leadAlertLines(l: LeadAlertFields, now = Date.now()): string[] {
  if (!l.assigned_at || l.advisor_alerted_for === undefined) return [];
  const lines: string[] = [];

  if (l.advisor_alerted_for === l.assigned_at) {
    if (l.advisor_alerted_at) lines.push(`Emailed ${when(l.advisor_alerted_at)}`);
  } else {
    lines.push(now - Date.parse(l.assigned_at) < 15 * 60_000 ? "Email not sent yet" : "No email sent");
  }

  if (l.advisor_wa_alerted_for === l.assigned_at) {
    if (l.advisor_wa_alerted_at) lines.push(`WhatsApp sent ${when(l.advisor_wa_alerted_at)}`);
  } else {
    lines.push("No WhatsApp message");
  }
  return lines;
}
