/**
 * The LIC page for a client, as a one-page PDF (docs/plans/2026-12-21-lic-pension-illustrator.md,
 * 5.2). Same words and figures as LicSheetView; fonts, palette and letterhead from the audit PDF.
 * English only, like the family report. A name the font cannot draw is drawn as an image, so the
 * sentence that holds it goes through `Safe` too.
 */
import React from "react";
import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";

import { BRAND_FOOTER, BrandMasthead, C, getPdfLogoSrc, type PdfBrand } from "@/components/PolicyPDFDocument";
import { getTranslator } from "@/i18n";
import { planLabel } from "@/lib/lic";
import { barSpans, licSheetWords } from "@/lib/licSheet";
import { isPdfFontSafe, nameAsImage } from "@/lib/pdfBrand";
import type { LicSheet } from "@shared/licIllustration";

const AMBER = "#F59E0B";
const s = StyleSheet.create({
  page: { paddingTop: 36, paddingBottom: 56, paddingHorizontal: 48, fontFamily: "Sans", fontSize: 11, color: C.inkSoft, lineHeight: 1.45, backgroundColor: C.paper },
  masthead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderBottomWidth: 2, borderBottomColor: C.ink, paddingBottom: 9, marginBottom: 14 },
  wordmark: { width: 54, height: 41.3 },
  foot: { position: "absolute", top: 796, left: 48, right: 48, flexDirection: "row", justifyContent: "space-between", borderTopWidth: 0.8, borderTopColor: C.rule, paddingTop: 5 },
  micro: { fontSize: 9, color: C.muted },
  // Not the serif: it has no rupee sign, and its stand-in printed over the first digit.
  title: { fontSize: 16, fontWeight: 700, color: C.ink, lineHeight: 1.35, marginTop: 3, marginBottom: 2 },
  figs: { flexDirection: "row", borderTopWidth: 0.8, borderBottomWidth: 0.8, borderColor: C.rule, paddingVertical: 10, marginTop: 12 },
  fig: { width: "33.33%", paddingRight: 10 },
  label: { fontSize: 10, color: C.inkSoft },
  value: { fontSize: 15, fontWeight: 700, color: C.ink, lineHeight: 1.4 },
  net: { backgroundColor: "#F0FDFA", borderRadius: 6, padding: 12, marginTop: 10 },
  h2: { fontSize: 13, fontWeight: 700, color: C.ink, marginTop: 13, marginBottom: 4 },
  track: { height: 13, backgroundColor: "#F1F5F9", borderRadius: 3, marginBottom: 5 },
  tr: { flexDirection: "row", borderBottomWidth: 0.8, borderBottomColor: C.ruleSoft, paddingVertical: 4 },
  num: { flex: 1, textAlign: "right", fontSize: 11, color: C.ink },
  note: { fontSize: 9.5, color: C.inkSoft, marginBottom: 1.5 },
});

function Safe({ text, style, pt, weight = 400 }: { text: string; style: any; pt: number; weight?: number }) {
  if (!isPdfFontSafe(text.replace(/[₹−]/g, ""))) {
    try {
      const img = nameAsImage(text, pt, 495, weight);
      if (img) return <Image src={img.src} style={{ width: img.width, height: img.height }} />;
    } catch { /* plain text is better than a failed download */ }
  }
  return <Text style={style}>{text}</Text>;
}

export function LicSheetPDF({ sheet, brand }: { sheet: LicSheet; brand: PdfBrand | null }) {
  const t = getTranslator("en");
  const w = licSheetWords(t, "en", sheet, brand?.name ?? null);
  // The PDF font may lack the minus sign the web page uses; a plain hyphen always prints.
  const m = (x: string) => x.replace(/−/g, "-");
  const bar = barSpans(sheet.bar);
  // A long table or many notes: tighter rows and running notes keep it to one page.
  const dense = sheet.rows.length > 5 || w.notes.length > 5;
  const packed = sheet.rows.length > 8;
  const row = dense ? [s.tr, { paddingVertical: packed ? 0.5 : 1.5 }] : [s.tr];
  const gap = packed ? 6 : dense ? 8 : 12;
  const tone = (n: number) => (n < 0 ? C.red : C.tealDeep);
  const heads = [t(sheet.bar.by === "age" ? "lic_sheet.t_age" : "lic_sheet.t_year"), ...(w.showPaid ? [t("lic_sheet.t_paid")] : []), t("lic_sheet.t_received"), t("lic_sheet.t_death"), t("lic_sheet.t_net")];
  return (
    <Document title={`${sheet.name}: ${t("lic_sheet.kicker")}`} author={brand?.name ?? "IndSure"}>
      <Page size="A4" style={packed ? [s.page, { paddingTop: 26, paddingBottom: 48 }] : s.page}>
        <View style={s.masthead}>
          {brand ? <BrandMasthead brand={brand} /> : <Image style={s.wordmark} src={getPdfLogoSrc()} />}
          <Text style={{ fontSize: 10, color: C.muted }}>{w.day(sheet.asOf)}</Text>
        </View>
        <Text style={{ fontSize: 10.5, fontWeight: 700 }}>{t("lic_sheet.kicker")} · {planLabel(sheet.planNo)}</Text>
        <Safe text={w.headline} style={s.title} pt={14} weight={700} />
        {w.rises && <Text>{w.rises}</Text>}
        {w.next && <Text>{w.next}</Text>}

        <View style={[s.figs, { marginTop: gap, paddingVertical: gap - 2 }]}>
          {w.figures.map((f) => (
            <View key={f.key} style={s.fig}>
              <Text style={s.label}>{f.label}</Text>
              <Text style={s.value}>{f.value}</Text>
              {f.note && <Text style={s.label}>{f.note}</Text>}
            </View>
          ))}
        </View>
        <View style={[s.net, { padding: gap }]}>
          <Text style={{ fontSize: 12, fontWeight: 700, color: C.ink }}>{w.net.label}</Text>
          <Text style={{ fontSize: 21, fontWeight: 700, color: tone(sheet.net), lineHeight: 1.3 }}>{m(w.net.value)}</Text>
          <Text>{m(w.net.sum)}</Text>
        </View>

        {bar && (
          <View wrap={false}>
            <Text style={[s.h2, { marginTop: gap }]}>{t("lic_sheet.bar_title")}</Text>
            <View style={{ position: "relative" }}>
              <View style={s.track}><View style={{ height: 13, borderRadius: 3, backgroundColor: AMBER, width: `${Math.max(bar.paid, 1.5)}%` }} /></View>
              <View style={s.track}><View style={{ height: 13, borderRadius: 3, backgroundColor: C.tealDeep, marginLeft: `${bar.pays}%`, width: `${100 - bar.pays}%` }} /></View>
              <View style={{ position: "absolute", top: -2, left: `${bar.now}%`, width: 1.4, height: 35, backgroundColor: C.ink }} />
            </View>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={s.label}>{w.unit(sheet.bar.from)}</Text>
              <Text style={s.label}>{t("lic_sheet.bar_today")}: {w.unit(sheet.bar.now)}</Text>
              <Text style={s.label}>{w.unit(sheet.bar.to)}</Text>
            </View>
            <Text style={s.label}>
              {t("lic_sheet.bar_in")} (orange): {sheet.single ? `${t("lic_sheet.bar_once")}, ${w.unit(sheet.bar.from)}` : `${w.unit(sheet.bar.from)} - ${w.unit(sheet.bar.paidTill)}`}.  {t("lic_sheet.bar_out")} (green): {w.unit(sheet.bar.paysFrom)} - {w.unit(sheet.bar.to)}.
            </Text>
          </View>
        )}

        {w.noFuture && <Text style={{ marginTop: 12, color: C.ink }}>{w.noFuture}</Text>}
        {w.till && sheet.rows.length > 0 && (
          <View wrap={false}>
            <View style={{ marginTop: gap, marginBottom: 4 }}><Safe text={w.till} style={{ fontSize: 13, fontWeight: 700, color: C.ink }} pt={13} weight={700} /></View>
            <View style={[...row, { borderBottomColor: C.ink }]}>
              {heads.map((h, i) => <Text key={h} style={i === 0 ? { width: 44, fontSize: 10, fontWeight: 700 } : [s.num, { fontSize: 10, fontWeight: 700 }]}>{h}</Text>)}
            </View>
            {sheet.rows.map((r) => (
              <View key={`${r.age}-${r.year}`} style={row}>
                <Text style={{ width: 44, fontWeight: 700, color: C.ink }}>{r.age ?? r.year}</Text>
                {w.showPaid && <Text style={s.num}>{w.money(r.paidIn)}</Text>}
                <Text style={s.num}>{w.money(r.received)}</Text>
                <Text style={s.num}>{w.money(r.death)}</Text>
                <Text style={[s.num, { fontWeight: 700, color: tone(r.net) }]}>{m(w.signed(r.net))}</Text>
              </View>
            ))}
          </View>
        )}

        <View style={{ marginTop: gap }} wrap={false}>
          {dense ? <Text style={packed ? [s.note, { fontSize: 9, lineHeight: 1.3 }] : s.note}>{w.notes.join(" ")}</Text> : w.notes.map((n) => <Text key={n} style={s.note}>• {n}</Text>)}
          <View style={{ marginTop: 5 }}><Safe text={w.by} style={{ fontSize: 10.5, fontWeight: 700, color: C.ink }} pt={10.5} weight={700} /></View>
        </View>
        <View style={s.foot} fixed>
          <Text style={s.micro}>{brand ? BRAND_FOOTER : "IndSure"}</Text>
          <Text style={s.micro} render={({ pageNumber, totalPages }) => (totalPages > 1 ? `${pageNumber} / ${totalPages}` : "")} />
        </View>
      </Page>
    </Document>
  );
}
