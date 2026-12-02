/**
 * The family report as a PDF (plan: docs/plans/2026-12-02-family-report.md).
 *
 * Same rules as the audit PDF, whose fonts, palette and letterhead this reuses:
 *  - large print: 11pt body, nothing under 9pt, text at least 5:1 on white;
 *  - ONE flowing <Page>; cards are `wrap={false}` so a policy never splits across pages;
 *  - the advisor's letterhead on top, IndSure only as the footer line;
 *  - English (founder decision D3). Any text the PDF font cannot draw (a Hindi name read off a
 *    policy) is drawn as an image by the browser, so it never prints as empty boxes.
 */
import React from "react";
import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { format } from "date-fns";

import { BRAND_FOOTER, BrandMasthead, C, getPdfLogoSrc, type PdfBrand } from "@/components/PolicyPDFDocument";
import { formatAmount } from "@/lib/customers";
import { licYearlyPremium, payerName, planLabel } from "@/lib/lic";
import { isPdfFontSafe, nameAsImage } from "@/lib/pdfBrand";
import type { FamilyReportData } from "@/lib/familyReportData";
import { joinNames, type PolicyCard, type SharedProblemKey } from "@shared/familyReport";

const s = StyleSheet.create({
  page: { paddingTop: 44, paddingBottom: 62, paddingHorizontal: 46, fontFamily: "Sans", fontSize: 11, color: C.inkSoft, lineHeight: 1.5, backgroundColor: C.paper },
  runFoot: {
    position: "absolute", top: 792, left: 46, right: 46, flexDirection: "row", justifyContent: "space-between",
    borderTopWidth: 0.8, borderTopColor: C.rule, paddingTop: 6,
  },
  micro: { fontSize: 9, color: C.muted },
  masthead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderBottomWidth: 1.4, borderBottomColor: C.teal, paddingBottom: 10, marginBottom: 16 },
  wordmark: { width: 54, height: 41.3 },
  date: { fontSize: 10, color: C.muted },
  eyebrow: { fontSize: 11, fontWeight: 700, color: C.tealDeep },
  title: { fontSize: 22, fontWeight: 700, color: C.ink, lineHeight: 1.25, marginTop: 2 },
  sub: { fontSize: 11, color: C.inkSoft, marginTop: 4, marginBottom: 14 },
  oneLine: { backgroundColor: C.ink, borderRadius: 6, paddingVertical: 12, paddingHorizontal: 14, marginBottom: 16 },
  oneLineLabel: { fontSize: 10, fontWeight: 700, color: "#7FE3D6", marginBottom: 3 },
  oneLineText: { fontSize: 13, fontWeight: 700, color: C.white, lineHeight: 1.4 },
  h2: { fontSize: 14, fontWeight: 700, color: C.ink, marginBottom: 6, marginTop: 6 },
  note: { fontSize: 10, color: C.muted, marginBottom: 8 },
  table: { borderWidth: 1, borderColor: C.rule, borderRadius: 6, marginBottom: 14 },
  tr: { flexDirection: "row", borderTopWidth: 0.8, borderTopColor: C.ruleSoft },
  th: { fontSize: 10, fontWeight: 700, color: C.ink, paddingVertical: 6, paddingHorizontal: 8 },
  td: { fontSize: 11, paddingVertical: 7, paddingHorizontal: 8, color: C.ink },
  li: { flexDirection: "row", marginBottom: 4 },
  liNum: { width: 16, fontSize: 11, fontWeight: 700, color: C.ink },
  /** No flex here: it sits inside a flex:1 View, and a flex Text in a flex View is measured as one
   *  line, so a wrapped item printed over the next one (real family PDF, 2026-12-02). */
  liText: { fontSize: 11, color: C.ink },
  problem: { borderWidth: 1, borderColor: C.rule, borderRadius: 6, padding: 10, marginBottom: 8 },
  problemTitle: { fontSize: 12, fontWeight: 700 },
  card: { borderWidth: 1, borderColor: C.rule, borderRadius: 6, padding: 12, marginBottom: 10 },
  cardHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  holder: { fontSize: 13, fontWeight: 700, color: C.ink },
  meta: { fontSize: 10, color: C.muted, marginTop: 1 },
  badge: { fontSize: 11, fontWeight: 700, paddingVertical: 2, paddingHorizontal: 8, borderRadius: 10, borderWidth: 1 },
  label: { fontSize: 10, fontWeight: 700, marginTop: 8, marginBottom: 2 },
  bullet: { flexDirection: "row", marginBottom: 2 },
  dot: { width: 10, fontSize: 11 },
  bulletText: { flex: 1, fontSize: 11, color: C.ink },
  tiles: { flexDirection: "row", flexWrap: "wrap", marginBottom: 8 },
  tile: { width: "48%", marginRight: "2%", borderWidth: 1, borderColor: C.ruleSoft, borderRadius: 6, padding: 8, marginBottom: 6 },
  tileLabel: { fontSize: 10, color: C.muted },
  tileValue: { fontSize: 14, fontWeight: 700, color: C.ink },
});

const PROBLEM: Record<SharedProblemKey, [string, string]> = {
  room_rent: ["Room rent is capped", "A bigger room can cut the whole hospital bill, not just the room charge."],
  co_payment: ["Co-payment applies", "The family pays a share of claims."],
  co_payment_seniors: ["Co-payment for older members", "Older members pay a share of every claim."],
  sub_limits: ["Limits on some illnesses", "Some treatments pay only up to a fixed amount."],
  modern_not_covered: ["Modern treatments not covered", "Newer treatments such as robotic surgery are not paid for."],
};

const NOT_ON_FILE: Record<string, string> = { health: "Health", term: "Term life", life: "Life savings or LIC", motor: "Motor" };
/** The same labels mid-sentence ("Ask about term life and motor"). */
const ASK_NAME: Record<string, string> = { health: "health", term: "term life", life: "life savings or LIC", motor: "motor" };
const TYPE: Record<string, string> = { health: "Health", motor: "Motor", life: "Life", term: "Term", travel: "Travel", property: "Property", fire: "Fire", marine: "Marine", contractor_all_risk: "Contractor all risk", other: "Other" };

const day = (iso: string) => format(new Date(`${iso.slice(0, 10)}T00:00:00`), "d MMM yyyy");

/** Text when the PDF font can draw it, else the browser draws it as an image. */
function Safe({ text, style, pt = 11, weight = 400, maxW = 500 }: { text: string; style?: any; pt?: number; weight?: number; maxW?: number }) {
  if (isPdfFontSafe(text.replace(/₹/g, ""))) return <Text style={style}>{text}</Text>;
  try {
    const img = nameAsImage(text, pt, maxW, weight);
    if (img) return <Image src={img.src} style={{ width: img.width, height: img.height }} />;
  } catch {
    /* fall through to plain text: better a gap than a failed download */
  }
  return <Text style={style}>{text}</Text>;
}

const advice = (c: PolicyCard) =>
  c.advice === "switch" ? { text: "Switch", color: C.red } : c.advice === "keep" ? { text: "Keep", color: C.tealDeep } : null;

function Card({ c }: { c: PolicyCard }) {
  const a = advice(c);
  const members = c.members.length > 1 ? `Covers ${joinNames(c.members.map((m) => m.name))}` : null;
  return (
    <View style={s.card} wrap={false}>
      <View style={s.cardHead}>
        <View style={{ flexShrink: 1, paddingRight: 8 }}>
          <Safe text={c.holder} style={s.holder} pt={13} weight={700} maxW={330} />
          {members && <Safe text={members} style={s.meta} pt={10} maxW={330} />}
          <Text style={s.meta}>{[TYPE[c.type] ?? c.type, c.insurer, c.plan].filter(Boolean).join(" · ")}</Text>
        </View>
        <View style={{ alignItems: "flex-end", maxWidth: 150, flexShrink: 0 }}>
          {a && (
            <Text style={[s.badge, { color: a.color, borderColor: a.color }]}>
              {c.score != null ? `${c.score}  ` : ""}{a.text}
            </Text>
          )}
          {c.motorVerdict && <Text style={[s.meta, { color: C.ink, textAlign: "right" }]}>{c.motorVerdict}</Text>}
        </View>
      </View>
      <Text style={{ fontSize: 11, color: C.ink, marginTop: 6 }}>
        Cover {formatAmount(c.cover)}{c.renews ? `  ·  Renews ${day(c.renews)}` : ""}
        {c.port ? `  ·  Port: ${c.port.rec === "consider" ? "maybe" : c.port.rec}` : ""}
      </Text>
      {c.summary && <Text style={{ fontSize: 11, color: C.inkSoft, fontStyle: "normal", marginTop: 4 }}>"{c.summary}"</Text>}
      {c.noFindings && <Text style={[s.note, { marginTop: 6, marginBottom: 0 }]}>This policy's check has nothing to show here yet.</Text>}
      {c.pains.length > 0 && (
        <>
          <Text style={[s.label, { color: C.red }]}>What is wrong</Text>
          {c.pains.map((p, i) => (
            <View key={i} style={s.bullet}><Text style={s.dot}>-</Text><Text style={s.bulletText}>{p}</Text></View>
          ))}
        </>
      )}
      {(c.actions.length > 0 || c.port?.reason) && (
        <>
          <Text style={[s.label, { color: C.amber }]}>What to do</Text>
          {c.actions.map((p, i) => (
            <View key={i} style={s.bullet}><Text style={s.dot}>-</Text><Text style={s.bulletText}>{p}</Text></View>
          ))}
          {c.port?.reason && <Text style={{ fontSize: 10, color: C.muted, marginTop: 2 }}>{c.port.reason}</Text>}
        </>
      )}
    </View>
  );
}

export function FamilyReportPDF({ data, brand }: { data: FamilyReportData; brand: PdfBrand | null }) {
  const { customer, model, stats, calc, lic, people, licToday } = data;
  const firstRenewal = stats.nextPremium?.date?.slice(0, 10) ?? null;
  const names = (xs: string[]) => joinNames(xs);
  const sameDay = model.switchGroups.length === 1 && model.switchCount > 1 && !!model.switchGroups[0].renews;
  const verdict =
    model.healthScored === 0
      ? "No health policy has a score yet."
      : model.switchCount > 0
        ? `${model.healthScored === 1 ? "This health policy should switch." : `${model.switchCount} of ${model.healthScored} health policies should switch.`}${sameDay ? " They renew on the same day, so they can move together." : ""}`
        : model.healthScored === 1 ? "This health policy looks fine for now." : `None of the ${model.healthScored} health policies needs to switch now.`;
  const actions: string[] = [
    ...model.switchGroups.map((g) =>
      g.renews ? `Before ${day(g.renews)}: compare better plans for ${names(g.holders)}.` : `Compare better plans for ${names(g.holders)}.`),
    ...(model.notOnFile.length ? [`Ask about ${names(model.notOnFile.map((k) => ASK_NAME[k]))}. Nothing of this kind is on file with you.`] : []),
  ];
  if (actions.length === 0) actions.push("Nothing urgent. Check again before the next renewal.");
  const healthCards = model.cards.filter((c) => c.type === "health");
  const subLine = [
    people.length ? names(people) : null,
    `${stats.policyCount} ${stats.policyCount === 1 ? "policy" : "policies"}`,
    firstRenewal ? `first renewal ${day(firstRenewal)}` : null,
  ].filter(Boolean).join(" · ");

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

        <Text style={s.eyebrow}>Family report</Text>
        <Safe text={customer.name} style={s.title} pt={22} weight={700} />
        <Safe text={subLine} style={s.sub} pt={11} />

        <View style={s.oneLine} wrap={false}>
          <Text style={s.oneLineLabel}>In one line</Text>
          <Text style={s.oneLineText}>{verdict}</Text>
        </View>

        {model.cards.length > 0 && (
          <View wrap={false}>
            <Text style={s.h2}>Each policy at a glance</Text>
            <View style={s.table}>
              <View style={[s.tr, { borderTopWidth: 0, backgroundColor: "#F1EEE7" }]}>
                <Text style={[s.th, { width: "30%" }]}>Person</Text>
                <Text style={[s.th, { width: "14%" }]}>Score</Text>
                <Text style={[s.th, { width: "14%" }]}>Advice</Text>
                <Text style={[s.th, { width: "42%" }]}>Biggest problem</Text>
              </View>
              {model.cards.slice(0, 12).map((c) => {
                const a = advice(c);
                return (
                  <View key={c.id} style={s.tr}>
                    <View style={[s.td, { width: "30%" }]}><Safe text={c.holder} style={{ fontSize: 11, fontWeight: 700, color: C.ink }} pt={11} weight={700} maxW={140} /></View>
                    <Text style={[s.td, { width: "14%", fontWeight: 700 }]}>{c.type === "health" && c.score != null ? String(c.score) : TYPE[c.type] ?? "-"}</Text>
                    <Text style={[s.td, { width: "14%", fontWeight: 700, color: a?.color ?? C.ink }]}>{a?.text ?? "-"}</Text>
                    <Text style={[s.td, { width: "42%" }]}>{c.pains[0] ?? c.summary ?? c.motorVerdict ?? "-"}</Text>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        <View wrap={false}>
          <Text style={s.h2}>What to do</Text>
          {actions.map((x, i) => (
            <View key={i} style={s.li}><Text style={s.liNum}>{i + 1}.</Text><View style={{ flex: 1 }}><Safe text={x} style={s.liText} pt={11} maxW={480} /></View></View>
          ))}
        </View>

        {model.shared.length > 0 && (
          <View>
            <View wrap={false}>
              <Text style={s.h2}>The same problem in more than one policy</Text>
              <Text style={s.note}>Fix it once for the whole family. Read from each policy's terms.</Text>
            </View>
            {model.shared.map((p) => (
              <View key={p.key} style={s.problem} wrap={false}>
                <Text style={[s.problemTitle, { color: p.key === "room_rent" ? C.red : C.amber }]}>{PROBLEM[p.key][0]}</Text>
                <Safe text={`${p.count} of ${p.of} policies: ${names(p.holders)}`} style={{ fontSize: 11, color: C.ink }} pt={11} maxW={480} />
                <Text style={{ fontSize: 10, color: C.muted }}>{PROBLEM[p.key][1]}</Text>
              </View>
            ))}
          </View>
        )}

        {model.cards.length > 0 && (
          <View>
            {/* The heading travels with the first card: minPresenceAhead left it stranded at a page foot. */}
            <View wrap={false}>
              <Text style={s.h2}>Each policy</Text>
              <Card c={model.cards[0]} />
            </View>
            {model.cards.slice(1).map((c) => <Card key={c.id} c={c} />)}
          </View>
        )}

        {lic.length > 0 && (
          <View wrap={false}>
            <Text style={s.h2}>LIC policies</Text>
            {lic.map((p) => {
              const yearly = p.current ? licYearlyPremium(p.current) : null;
              return (
                <View key={p.policyNo} style={[s.card, { paddingVertical: 8 }]}>
                  <Safe text={payerName(p.holderName)} style={s.holder} pt={13} weight={700} maxW={330} />
                  <Text style={s.meta}>
                    {[planLabel(p.planNo), p.policyNo, yearly != null ? `${formatAmount(yearly)} a year` : null, p.current?.dueDate ? (p.current.status !== "paid" && p.current.dueDate < licToday ? `overdue since ${day(p.current.dueDate)}` : p.current.status === "paid" ? `paid for ${day(p.current.dueDate)}` : `next due ${day(p.current.dueDate)}`) : null].filter(Boolean).join(" · ")}
                  </Text>
                </View>
              );
            })}
          </View>
        )}

        <View wrap={false}>
          <Text style={s.h2}>Cover next to the calculator</Text>
          {calc ? (
            <>
              <Text style={s.note}>
                Calculated {day(calc.createdAt)}. Each policy pays only for the people it names, so these covers do not add up into one family pool.
              </Text>
              <View style={s.tiles}>
                {calc.floater != null && (
                  <View style={[s.tile, { borderColor: C.teal }]}>
                    <Text style={s.tileLabel}>Calculator suggests, family floater</Text>
                    <Text style={[s.tileValue, { color: C.tealDeep }]}>{formatAmount(calc.floater)}</Text>
                  </View>
                )}
                {calc.separate.map((x, i) => (
                  <View key={i} style={[s.tile, { borderColor: C.teal }]}>
                    <Text style={s.tileLabel}>Own policy, age {x.age}</Text>
                    <Text style={[s.tileValue, { color: C.tealDeep }]}>{formatAmount(x.total)}</Text>
                  </View>
                ))}
                {healthCards.map((c) => (
                  <View key={c.id} style={s.tile}>
                    <Safe text={`${c.members.length > 1 ? names(c.members.map((m) => m.name)) : c.holder} has`} style={s.tileLabel} pt={10} maxW={230} />
                    <Text style={s.tileValue}>{formatAmount(c.cover)}</Text>
                  </View>
                ))}
              </View>
            </>
          ) : (
            <Text style={s.note}>No cover calculation for this customer yet.</Text>
          )}
        </View>

        <View wrap={false}>
          <Text style={s.h2}>Not on file with your advisor</Text>
          <Text style={{ fontSize: 11, color: C.ink }}>
            {model.notOnFile.length
              ? `${names(model.notOnFile.map((k) => NOT_ON_FILE[k]))}. The family may hold these elsewhere.`
              : "Health, term life, life savings and motor all have a policy on file."}
          </Text>
        </View>

        <Text style={[s.micro, { marginTop: 14 }]}>Findings come from each policy check. Premium on file: {stats.totalPremium != null ? `${formatAmount(Math.round(stats.totalPremium))} a year, from ${stats.pricedCount} of ${stats.inForceCount} policies` : "not known"}.</Text>
      </Page>
    </Document>
  );
}
