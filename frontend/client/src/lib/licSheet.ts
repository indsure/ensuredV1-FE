// The words for the LIC page a client sees, in one place: the advisor's page, the client's link and
// the PDF say the same thing. Figures: shared/licIllustration.ts. Server: licShareRoutes.ts.

import type { Locale, TranslateVars } from "@/i18n";
import { apiFetch } from "@/lib/api";
import { monthText } from "@/lib/lic";
import { LicAddError, LicDemoError } from "@/lib/licBonds";
import { licPaysWords } from "@/lib/licPays";
import { isPlaygroundMode } from "@/lib/playground/mode";
import type { LicSheet } from "@shared/licIllustration";

type T = (key: string, vars?: TranslateVars) => string;

export function licSheetWords(t: T, locale: string, s: LicSheet, advisor: string | null) {
  const p = licPaysWords(t, locale);
  const signed = (n: number) => `${n > 0 ? "+ " : n < 0 ? "− " : ""}${p.money(Math.abs(n))}`;
  const least = s.death.kind === "at_least";
  const atLeast = (text: string) => (least ? t("lic_pays.at_least", { amount: text }) : text);
  const death = s.death.kind === "none" ? t("lic_pays.nothing_on_death") : atLeast(p.money(s.death.amount));
  const count = (key: string, n: number) => t(n === 1 ? `${key}_one` : key, { count: n });

  const auto = s.auto ?? null;
  /** Every row is the least it can be: the column heads say so. */
  const floor = least && s.rows.length > 0;
  const month = (iso: string) => monthText(iso, locale, true);

  const vars = { name: s.name, month: monthText(s.bought, locale, true), amount: p.money(s.paidIn), line: p.line(s.pays) };
  const notes = [
    auto ? auto.bonus
      ? t(auto.bonus.paid ? "lic_sheet.note_bonus_lump" : "lic_sheet.note_bonus_kept", { amount: p.money(auto.bonus.amount), month: auto.bonus.paid ? month(auto.bonus.paid) : "" })
      : least ? t("lic_sheet.note_bonus_none") : null : null,
    auto?.premiumsLeft ? t("lic_sheet.note_on_time") : null,
    auto?.ageFromSheet ? t("lic_sheet.note_age") : null,
    t("lic_sheet.note_net"),
    s.afterBoth ? [t("lic_sheet.note_joint"), s.secondShare ? t("lic_sheet.note_joint_share", { pct: s.secondShare }) : ""].filter(Boolean).join(" ") : null,
    s.guaranteedTill ? t("lic_sheet.note_guarantee", { date: p.day(s.guaranteedTill) }) : null,
    s.maturity
      ? s.maturity.amount == null ? t("lic_sheet.note_maturity", { date: p.day(s.maturity.date) })
        : t(s.maturity.kind === "at_least" ? "lic_sheet.note_maturity_least" : "lic_sheet.note_maturity_exact", { date: p.day(s.maturity.date), amount: p.money(s.maturity.amount) })
      : null,
    t("lic_sheet.note_schedule"),
    t("lic_sheet.note_surrender"),
    t("lic_sheet.note_tax"),
  ].filter((x): x is string => !!x);

  return {
    money: p.money, day: p.day, signed,
    headline: auto?.from ? t("lic_sheet.head_later", { ...vars, from: month(auto.from) }) : t(s.single ? "lic_sheet.head_single" : "lic_sheet.head_premiums", vars),
    rises: s.risesPct ? t("lic_sheet.rises", { pct: s.risesPct }) : null,
    next: s.next ? t("lic_sheet.next", { amount: p.money(s.next.amount), date: p.day(s.next.date) }) : null,
    figures: [
      { key: "paid", label: t(s.single ? "lic_sheet.n_paid" : "lic_sheet.n_paid_due"), value: p.money(s.paidIn), note: s.single ? null : count("lic_sheet.n_paid_note", s.paidCount) },
      { key: "received", label: t("lic_sheet.n_received"), value: p.money(s.received), note: s.receivedCount ? count("lic_sheet.n_received_note", s.receivedCount) : t("lic_sheet.n_received_none") },
      { key: "death", label: t("lic_sheet.n_death"), value: s.afterBoth && s.death.kind !== "none" ? t("lic_pays.after_both", { amount: death }) : death, note: null },
    ],
    net: { label: t("lic_sheet.n_net"), value: atLeast(signed(s.net)), sum: `${p.money(s.received)} + ${p.money(s.death.amount)} − ${p.money(s.paidIn)} = ${signed(s.net)}` },
    till: s.till ? t(s.till.by === "age" ? "lic_sheet.till_age" : "lic_sheet.till_year", { name: s.name, v: s.till.value }) : null,
    noFuture: least && !floor ? t("lic_sheet.no_future", { amount: p.money(s.death.amount) }) : null,
    /** Premiums still being paid: the amount paid in changes from row to row. */
    showPaid: s.rows.some((r) => r.paidIn !== s.paidIn),
    deathHead: t(floor ? "lic_sheet.t_death_least" : "lic_sheet.t_death"),
    netHead: t(floor ? "lic_sheet.t_net_least" : "lic_sheet.t_net"),
    unit: (v: number) => (s.bar.by === "age" ? t("lic_sheet.bar_age", { v }) : String(v)),
    notes,
    by: auto ? (advisor ? t("lic_sheet.by_auto", { advisor }) : t("lic_sheet.by_auto_plain")) : advisor ? t("lic_sheet.by", { advisor }) : t("lic_sheet.by_plain"),
  };
}

/** Where each stretch of the bar sits, in percent. Null when there is nothing to draw. */
export function barSpans(b: LicSheet["bar"]) {
  const all = b.to - b.from;
  if (all <= 0) return null;
  const at = (v: number) => Math.min(100, Math.max(0, ((v - b.from) / all) * 100));
  return { paid: at(b.paidTill), pays: at(b.paysFrom), now: at(b.now) };
}

/* ── the link ─────────────────────────────────────────────────────────── */

export interface LicShareLink { id: string; showName: string; livesTill: number | null; lang: Locale; expiresOn: string }

export const shareUrl = (id: string) => `${window.location.origin}/shared/lic/${id}`;

async function call<R>(bondId: string, method: string, body?: unknown): Promise<R> {
  const res = await apiFetch(`/api/lic/bonds/${encodeURIComponent(bondId)}/share`, {
    method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const j = await res.json().catch(() => ({} as any));
  if (!res.ok) throw new LicAddError(String(j?.error ?? "FAILED"), String(j?.message ?? ""), res.status);
  return j as R;
}

export async function fetchShareLink(bondId: string): Promise<{ link: LicShareLink | null; ready: boolean }> {
  if (isPlaygroundMode()) return { link: null, ready: true };
  return call(bondId, "GET");
}
export async function saveShareLink(bondId: string, v: { name: string; livesTill: number | null; lang: Locale }): Promise<LicShareLink> {
  if (isPlaygroundMode()) throw new LicDemoError();
  return (await call<{ link: LicShareLink }>(bondId, "POST", v)).link;
}
export async function stopShareLink(bondId: string): Promise<void> {
  if (isPlaygroundMode()) throw new LicDemoError();
  await call(bondId, "DELETE");
}
