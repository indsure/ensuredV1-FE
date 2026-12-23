/**
 * The family report as a PDF (plan: docs/plans/2026-12-02-family-report.md).
 * Look: design C "Action plan" (founder, 2026-12-03): a date, a to-do list with tick boxes to use
 * in the meeting, why we say it, then lines for meeting notes.
 *
 * Same rules as the audit PDF, whose fonts, palette and letterhead this reuses:
 *  - large print: 11pt body, nothing under 9pt, text at least 5:1 on white;
 *  - ONE flowing <Page>; blocks are `wrap={false}` so a card never splits across pages;
 *  - the advisor's letterhead on top, IndSure only as the footer line;
 *  - English (founder decision D3). Any text the PDF font cannot draw (a Hindi name read off a
 *    policy) is drawn as an image by the browser, so it never prints as empty boxes;
 *  - a Text inside a flex:1 View must not be flex itself, or a wrapped line prints over the next.
 */
import React from "react";
import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { differenceInCalendarDays, format } from "date-fns";

import { BRAND_FOOTER, BrandMasthead, C, getPdfLogoSrc, type PdfBrand } from "@/components/PolicyPDFDocument";
import { formatAmount } from "@/lib/customers";
import { getTranslator } from "@/i18n";
import { licMoneyComingIn, licRefFigures, payerName, planLabel } from "@/lib/lic";
import { licPaysWords } from "@/lib/licPays";
import { isPdfFontSafe, nameAsImage } from "@/lib/pdfBrand";
import type { FamilyReportData } from "@/lib/familyReportData";
import { incomingTotals } from "@shared/licBenefits";
import { buildTodo, joinNames, renewingOn, type PolicyCard, type SharedProblemKey, type TodoItem } from "@shared/familyReport";

const ORANGE = "#9A3412";
const ORANGE_DEEP = "#7C2D12";

const s = StyleSheet.create({
  page: { paddingTop: 42, paddingBottom: 62, paddingHorizontal: 50, fontFamily: "Sans", fontSize: 11, color: C.inkSoft, lineHeight: 1.5, backgroundColor: C.paper },
  runFoot: {
    position: "absolute", top: 792, left: 50, right: 50, flexDirection: "row", justifyContent: "space-between",
    borderTopWidth: 0.8, borderTopColor: C.rule, paddingTop: 6,
  },
  micro: { fontSize: 9, color: C.muted },
  masthead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderBottomWidth: 2, borderBottomColor: C.ink, paddingBottom: 10, marginBottom: 18 },
  wordmark: { width: 54, height: 41.3 },
  date: { fontSize: 10, color: C.muted },
  title: { fontFamily: "Serif", fontSize: 26, fontWeight: 700, color: C.ink, lineHeight: 1.2 },
  sub: { fontSize: 12, color: C.inkSoft, marginTop: 4 },
  banner: { flexDirection: "row", alignItems: "center", borderWidth: 1.6, borderColor: ORANGE, borderRadius: 8, paddingVertical: 10, paddingHorizontal: 14, marginTop: 16 },
  cal: { width: 48, alignItems: "center", marginRight: 14 },
  calMon: { fontSize: 9, fontWeight: 700, color: ORANGE },
  calDay: { fontSize: 22, fontWeight: 700, color: ORANGE, lineHeight: 1.1 },
  bannerBig: { fontSize: 13, fontWeight: 700, color: ORANGE_DEEP },
  bannerSmall: { fontSize: 11, color: ORANGE_DEEP },
  h2: { fontSize: 15, fontWeight: 700, color: C.ink, marginTop: 18, marginBottom: 4 },
  row: { flexDirection: "row", paddingVertical: 9, borderBottomWidth: 0.8, borderBottomColor: C.ruleSoft },
  box: { width: 14, height: 14, borderWidth: 1.4, borderColor: C.ink, borderRadius: 2, marginTop: 2, marginRight: 12 },
  todoTitle: { fontSize: 12, fontWeight: 700, color: C.ink },
  todoWhy: { fontSize: 10.5, color: C.inkSoft, marginTop: 1 },
  also: { backgroundColor: "#F5F3EE", borderRadius: 6, padding: 10, marginTop: 10 },
  card: { borderWidth: 1, borderColor: C.rule, borderRadius: 6, padding: 12, marginBottom: 8 },
  cardHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  holder: { fontSize: 13, fontWeight: 700, color: C.ink },
  meta: { fontSize: 10, color: C.muted, marginTop: 1 },
  label: { fontSize: 10, fontWeight: 700, marginTop: 6, marginBottom: 1 },
  bullet: { flexDirection: "row", marginBottom: 1 },
  dot: { width: 10, fontSize: 11 },
  bulletText: { flex: 1, fontSize: 11, color: C.ink },
  calcBox: { backgroundColor: "#F5F3EE", borderRadius: 6, padding: 12, marginTop: 14 },
  figs: { flexDirection: "row", flexWrap: "wrap", marginTop: 6 },
  fig: { marginRight: 22, marginTop: 4 },
  figLabel: { fontSize: 9.5, color: C.muted },
  figValue: { fontSize: 14, fontWeight: 700, color: C.ink },
  noteLine: { borderBottomWidth: 0.8, borderBottomColor: C.rule, height: 24 },
});

const PROBLEM: Record<SharedProblemKey, [string, string]> = {
  room_rent: ["Room rent is capped", "A bigger room can cut the whole hospital bill, not just the room charge."],
  co_payment: ["Co-payment applies", "The family pays a share of claims."],
  co_payment_seniors: ["Co-payment for older members", "Older members pay a share of every claim."],
  sub_limits: ["Limits on some illnesses", "Some treatments pay only up to a fixed amount."],
  modern_not_covered: ["Modern treatments not covered", "Newer treatments such as robotic surgery are not paid for."],
};

/** The same labels mid-sentence ("Ask about term life and motor"). */
const ASK_NAME: Record<string, string> = { health: "health", term: "term life", life: "life savings or LIC", motor: "motor" };
const TYPE: Record<string, string> = { health: "Health", motor: "Motor", life: "Life", term: "Term", travel: "Travel", property: "Property", fire: "Fire", marine: "Marine", contractor_all_risk: "Contractor all risk", other: "Other" };

/** The LIC sentences the web report uses, always in English here (D3). */
const tEn = getTranslator("en");
const licWords = licPaysWords(tEn, "en");

const day = (iso: string) => format(new Date(`${iso.slice(0, 10)}T00:00:00`), "d MMM yyyy");
const names = (xs: string[]) => joinNames(xs);

/** Text when the PDF font can draw it, else the browser draws it as an image. */
function Safe({ text, style, pt = 11, weight = 400, maxW = 490 }: { text: string; style?: any; pt?: number; weight?: number; maxW?: number }) {
  if (isPdfFontSafe(text.replace(/₹/g, ""))) return <Text style={style}>{text}</Text>;
  try {
    const img = nameAsImage(text, pt, maxW, weight);
    if (img) return <Image src={img.src} style={{ width: img.width, height: img.height }} />;
  } catch {
    /* fall through to plain text: better a gap than a failed download */
  }
  return <Text style={style}>{text}</Text>;
}

function todoText(x: TodoItem): [string, string] {
  if (x.kind === "switch") {
    const title = x.renews ? `Before ${day(x.renews)}: compare better plans for ${names(x.holders)}` : `Compare better plans for ${names(x.holders)}`;
    const why = x.reason ? `${PROBLEM[x.reason][0]}. ${PROBLEM[x.reason][1]}` : "Their policies scored under 70 out of 100.";
    return [title, why];
  }
  if (x.kind === "ask") return [`Ask about ${names(x.types.map((k) => ASK_NAME[k]))}`, "Nothing of this kind is on file with your advisor."];
  return ["Nothing urgent", "Check again before the next renewal."];
}

function Card({ c }: { c: PolicyCard }) {
  const advice = c.advice === "switch" ? { text: "Switch", color: C.red } : c.advice === "keep" ? { text: "Keep", color: C.tealDeep } : null;
  const members = c.members.length > 1 ? `Covers ${joinNames(c.members.map((m) => m.name))}` : null;
  const facts = [
    `Cover ${formatAmount(c.cover)}`,
    c.type === "health" && c.score != null ? `${c.score} out of 100` : null,
    c.renews ? `renews ${day(c.renews)}` : null,
    c.port ? `port: ${c.port.rec === "consider" ? "maybe" : c.port.rec}` : null,
  ].filter(Boolean).join("  ·  ");
  return (
    <View style={s.card} wrap={false}>
      <View style={s.cardHead}>
        <View style={{ flexShrink: 1, paddingRight: 8 }}>
          <Safe text={c.holder} style={s.holder} pt={13} weight={700} maxW={330} />
          {members && <Safe text={members} style={s.meta} pt={10} maxW={330} />}
          <Text style={s.meta}>{[TYPE[c.type] ?? c.type, c.insurer].filter(Boolean).join(" · ")}</Text>
        </View>
        <View style={{ alignItems: "flex-end", maxWidth: 150, flexShrink: 0 }}>
          {advice && <Text style={{ fontSize: 12, fontWeight: 700, color: advice.color }}>{advice.text}</Text>}
          {c.motorVerdict && <Text style={[s.meta, { color: C.ink, textAlign: "right" }]}>{c.motorVerdict}</Text>}
        </View>
      </View>
      <Text style={{ fontSize: 11, color: C.ink, marginTop: 5 }}>{facts}</Text>
      {c.noFindings ? (
        <Text style={[s.meta, { marginTop: 5 }]}>This policy's check has nothing to show here yet.</Text>
      ) : (
        <>
          {c.summary && <Text style={{ fontSize: 11, color: C.inkSoft, marginTop: 4 }}>{c.summary}</Text>}
          {c.pains.length > 0 && (
            <>
              <Text style={[s.label, { color: C.red }]}>What is wrong</Text>
              {c.pains.map((p, i) => (
                <View key={i} style={s.bullet}><Text style={s.dot}>-</Text><Text style={s.bulletText}>{p}</Text></View>
              ))}
            </>
          )}
          {c.actions.length > 0 && (
            <>
              <Text style={[s.label, { color: C.amber }]}>What to do</Text>
              {c.actions.map((p, i) => (
                <View key={i} style={s.bullet}><Text style={s.dot}>-</Text><Text style={s.bulletText}>{p}</Text></View>
              ))}
            </>
          )}
        </>
      )}
    </View>
  );
}

export function FamilyReportPDF({ data, brand }: { data: FamilyReportData; brand: PdfBrand | null }) {
  const { customer, model, stats, calc, lic, people, licToday, familyCustomers } = data;
  const coming = licMoneyComingIn(lic, licToday);
  const comingTotal = incomingTotals(coming.map((x) => x.pays));
  const firstRenewal = stats.nextPremium?.date?.slice(0, 10) ?? null;
  const daysLeft = firstRenewal ? differenceInCalendarDays(new Date(`${firstRenewal}T00:00:00`), new Date()) : null;
  const renewing = renewingOn(model, firstRenewal);
  const todo = buildTodo(model);
  const used = new Set(todo.flatMap((x) => (x.kind === "switch" && x.reason ? [x.reason] : [])));
  const otherShared = model.shared.filter((p) => !used.has(p.key));
  const healthCards = model.cards.filter((c) => c.type === "health");
  const peopleCount = people.length || familyCustomers.length;
  const sub = [
    `${peopleCount} ${peopleCount === 1 ? "person" : "people"}`,
    `${stats.policyCount} ${stats.policyCount === 1 ? "policy" : "policies"}`,
    stats.totalPremium != null ? `${formatAmount(Math.round(stats.totalPremium))} a year on file` : null,
  ].filter(Boolean).join("  ·  ");
  const title = `Plan for ${customer.name}`;

  return (
    <Document title={`${customer.name} family report`} author={brand ? brand.name : "IndSure"} creator={brand ? brand.name : undefined} producer={brand ? brand.name : undefined} subject="Family report">
      <Page size="A4" style={s.page}>
        <View
          style={s.runFoot}
          fixed
          render={(props) => {
            const { pageNumber, totalPages } = props as unknown as { pageNumber: number; totalPages: number };
            return (
              <>
                <Text style={s.micro}>{BRAND_FOOTER}</Text>
                <Text style={s.micro}>Page {pageNumber} of {totalPages}</Text>
              </>
            );
          }}
        />

        <View style={s.masthead}>
          {brand ? <BrandMasthead brand={brand} /> : <Image style={s.wordmark} src={getPdfLogoSrc()} />}
          <Text style={s.date}>{format(new Date(), "d MMM yyyy")}</Text>
        </View>

        {isPdfFontSafe(title) ? <Text style={s.title}>{title}</Text> : <Safe text={title} pt={24} weight={700} />}
        <Safe text={sub} style={s.sub} pt={12} />

        {firstRenewal && (
          <View style={s.banner} wrap={false}>
            <View style={s.cal}>
              <Text style={s.calMon}>{format(new Date(`${firstRenewal}T00:00:00`), "MMM").toUpperCase()}</Text>
              <Text style={s.calDay}>{format(new Date(`${firstRenewal}T00:00:00`), "d")}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.bannerBig}>{daysLeft != null && daysLeft <= 0 ? "Due today" : `${daysLeft} days left`}</Text>
              <Safe
                text={renewing.length ? `${names(renewing)} ${renewing.length === 1 ? "renews" : "renew"} on ${day(firstRenewal)}.` : `Next premium due ${day(firstRenewal)}.`}
                style={s.bannerSmall}
                pt={11}
                maxW={400}
              />
            </View>
          </View>
        )}

        <View wrap={false}>
          <Text style={s.h2}>To do</Text>
          {todo.map((x, i) => {
            const [t, why] = todoText(x);
            return (
              <View key={i} style={s.row}>
                <View style={s.box} />
                <View style={{ flex: 1 }}>
                  <Safe text={t} style={s.todoTitle} pt={12} weight={700} maxW={460} />
                  <Text style={s.todoWhy}>{why}</Text>
                </View>
              </View>
            );
          })}
          {otherShared.length > 0 && (
            <View style={s.also}>
              <Text style={{ fontSize: 10, fontWeight: 700, color: C.muted, marginBottom: 2 }}>Also in more than one policy</Text>
              {otherShared.map((p) => (
                <Safe key={p.key} text={`${PROBLEM[p.key][0]}: ${p.count} of ${p.of} policies (${names(p.holders)}). ${PROBLEM[p.key][1]}`} style={{ fontSize: 10.5, color: C.ink }} pt={10.5} maxW={470} />
              ))}
            </View>
          )}
        </View>

        {model.cards.length > 0 && (
          <View>
            {/* The heading travels with the first card: minPresenceAhead left it stranded at a page foot. */}
            <View wrap={false}>
              <Text style={s.h2}>Why we say this</Text>
              <Card c={model.cards[0]} />
            </View>
            {model.cards.slice(1).map((c) => <Card key={c.id} c={c} />)}
          </View>
        )}

        {lic.length > 0 && (
          <View wrap={false}>
            <Text style={s.h2}>LIC policies</Text>
            {lic.map((p) => {
              const { view, yearly, cover: sum } = licRefFigures(p, licToday);
              const state = view?.state === "paid_up" ? tEn("lic_pays.ask_lic_short") : view && !p.current ? licWords.stateNote(view) : null;
              const due = p.current?.dueDate
                ? (p.current.status !== "paid" && p.current.dueDate < licToday ? `overdue since ${day(p.current.dueDate)}` : p.current.status === "paid" ? `paid for ${day(p.current.dueDate)}` : `next due ${day(p.current.dueDate)}`)
                : null;
              return (
                <View key={p.policyNo} style={[s.card, { paddingVertical: 8 }]}>
                  <Safe text={payerName(p.holderName)} style={s.holder} pt={13} weight={700} maxW={330} />
                  <Text style={s.meta}>{[planLabel(p.planNo), p.policyNo, sum != null ? `sum assured ${formatAmount(sum)}` : null, yearly != null ? `${formatAmount(yearly)} a year` : null, state, due].filter(Boolean).join(" · ")}</Text>
                </View>
              );
            })}
          </View>
        )}

        {coming.length > 0 && (
          <View>
            <View wrap={false}>
              <Text style={s.h2}>{tEn("lic_pays.coming_title")}</Text>
              {(comingTotal.now > 0 || comingTotal.later > 0) && (
                <View style={[s.figs, { marginTop: 0, marginBottom: 8 }]}>
                  {comingTotal.now > 0 && <View style={s.fig}><Text style={s.figLabel}>{tEn("lic_pays.coming_now")}</Text><Text style={[s.figValue, { color: C.tealDeep }]}>{tEn("lic_pays.coming_a_year", { amount: licWords.money(comingTotal.now) })}</Text></View>}
                  {comingTotal.later > 0 && <View style={s.fig}><Text style={s.figLabel}>{tEn("lic_pays.coming_later")}</Text><Text style={[s.figValue, { color: C.tealDeep }]}>{tEn("lic_pays.coming_a_year", { amount: licWords.money(comingTotal.later) })}</Text></View>}
                </View>
              )}
            </View>
            {coming.map(({ policy: p, pays }) => {
              const death = licWords.onDeath(pays.death, pays.afterBoth);
              const share = p.saved ? licWords.shareNote(p.saved) : null;
              return (
                <View key={p.policyNo} style={[s.card, { paddingVertical: 8 }]} wrap={false}>
                  <Safe text={payerName(p.holderName)} style={s.holder} pt={13} weight={700} maxW={330} />
                  <Text style={s.meta}>{[planLabel(p.planNo), p.policyNo].join(" · ")}</Text>
                  <Text style={{ fontSize: 11.5, fontWeight: 700, color: C.ink, marginTop: 3 }}>{licWords.line(pays)}</Text>
                  <Text style={{ fontSize: 10.5 }}>{[licWords.when(pays), death ? tEn("lic_pays.death_line", { amount: death }) : null].filter(Boolean).join(". ")}</Text>
                  {pays.guaranteedTill && <Text style={{ fontSize: 10.5 }}>{tEn("lic_pays.guaranteed_till", { date: licWords.day(pays.guaranteedTill) })}</Text>}
                  {share && <Safe text={share} style={{ fontSize: 10.5 }} pt={10.5} maxW={460} />}
                </View>
              );
            })}
            <Text style={s.micro}>{tEn("lic_pays.coming_note")}{coming.some((x) => x.pays.perYear == null) ? ` ${tEn("lic_pays.coming_rare")}` : ""}</Text>
          </View>
        )}

        <View style={s.calcBox} wrap={false}>
          {calc ? (
            <>
              <Text style={{ fontSize: 11, color: C.ink }}>
                Calculated {day(calc.createdAt)}. Each policy pays only for the people it names, so these covers do not add up into one family pool.
              </Text>
              <View style={s.figs}>
                {calc.floater != null && (
                  <View style={s.fig}><Text style={s.figLabel}>Calculator suggests, family floater</Text><Text style={[s.figValue, { color: C.tealDeep }]}>{formatAmount(calc.floater)}</Text></View>
                )}
                {calc.separate.map((x, i) => (
                  <View key={i} style={s.fig}><Text style={s.figLabel}>Own policy, age {x.age}</Text><Text style={[s.figValue, { color: C.tealDeep }]}>{formatAmount(x.total)}</Text></View>
                ))}
                {healthCards.map((c) => (
                  <View key={c.id} style={s.fig}>
                    <Safe text={`${c.members.length > 1 ? names(c.members.map((m) => m.name)) : c.holder} has`} style={s.figLabel} pt={9.5} maxW={200} />
                    <Text style={s.figValue}>{formatAmount(c.cover)}</Text>
                  </View>
                ))}
              </View>
            </>
          ) : (
            <Text style={{ fontSize: 11, color: C.ink }}>No cover calculation for this family yet.</Text>
          )}
        </View>

        <View wrap={false} style={{ marginTop: 18 }}>
          <Text style={{ fontSize: 11, fontWeight: 700, color: C.muted, marginBottom: 2 }}>Notes from our meeting</Text>
          <View style={s.noteLine} />
          <View style={s.noteLine} />
          <View style={s.noteLine} />
          <View style={s.noteLine} />
        </View>
      </Page>
    </Document>
  );
}
