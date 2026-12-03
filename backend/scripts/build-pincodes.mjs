#!/usr/bin/env node
/**
 * Builds backend/server/data/insurance_networks/pincodes.json from India
 * Post's "All India Pincode Directory till last month" (data.gov.in, Government
 * Open Data License - India).
 *
 *   node backend/scripts/build-pincodes.mjs <path-to-downloaded.csv> [updated-date YYYY-MM-DD]
 *
 * The CSV has one row per post office: circlename, regionname, divisionname,
 * officename, pincode, officetype, delivery, district, statename, latitude,
 * longitude. We keep only pincodes that have a hospital in hospitals.json, and
 * for each one:
 *   - an area name: the head or sub post office's name ("Malad West S.O" ->
 *     "Malad West"), falling back to a branch office, then the district;
 *   - a centre point: the median of the offices' coordinates inside India,
 *     so one mistyped office cannot drag the pin across the country.
 * Pins are pincode centres, not hospital addresses; the finder says so.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "server", "data", "insurance_networks");
const OUT = path.join(DATA_DIR, "pincodes.json");

const [csvPath, updated = null] = process.argv.slice(2);
if (!csvPath) {
  console.error("usage: node backend/scripts/build-pincodes.mjs <all-india-pincode.csv> [YYYY-MM-DD]");
  process.exit(1);
}

/** Minimal CSV reader: handles quoted fields with commas and doubled quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.length > 1);
}

const text = fs.readFileSync(csvPath, "utf8").replace(/^﻿/, "");
const [header, ...rows] = parseCsv(text);
const col = (name) => {
  const i = header.findIndex((h) => h.trim().toLowerCase() === name);
  if (i < 0) throw new Error(`column "${name}" not found; header is: ${header.join(", ")}`);
  return i;
};
const C = {
  office: col("officename"), pin: col("pincode"), type: col("officetype"), delivery: col("delivery"),
  district: col("district"), lat: col("latitude"), lng: col("longitude"),
};

const wanted = new Set(
  JSON.parse(fs.readFileSync(path.join(DATA_DIR, "hospitals.json"), "utf8")).hospitals.map((h) => h[4]).filter(Boolean),
);

const titleCase = (s) => s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\s+/g, " ").trim();
// The place name is what comes before the post office type, with India
// Post's own words dropped: "Malad West Dely SO" -> "Malad West",
// "Malviya Nagar SO South Delhi" -> "Malviya Nagar", "Indiranagar S.O
// (Bengaluru)" -> "Indiranagar", "Thygarayanagar South NDS.O" -> "Thygarayanagar South".
// The office's own spelling is kept ("J.B. Nagar", "MMTCSTC Colony").
const OFFICE_TYPE = /\s+(?:N?D?S\.?\s?O|H\.?\s?O|B\.?\s?O|G\.?\s?P\.?\s?O|MDG|NSH|NDH)\.?(?=\s|\(|$)/i;
const cleanOffice = (raw) => {
  let s = raw.replace(/\s+/g, " ").trim();
  const m = s.match(OFFICE_TYPE);
  if (m) s = s.slice(0, m.index);
  s = s.replace(/\s*\(.*$/, "").replace(/\s+(?:Dely|Delivery|ND|NDS|Non Delivery)$/i, "").trim();
  if (!s) return null;
  return /[a-z]/.test(s) ? s : titleCase(s); // ALL CAPS names get title case
};
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// Head office first, then the office that delivers mail for the pincode
// (the name people use for the area), then any other post office.
const rank = (o) => (o.type === "HO" ? 0 : o.delivery ? 1 : o.type === "BO" ? 3 : 2);

const byPin = new Map();
for (const r of rows) {
  const pin = (r[C.pin] || "").trim();
  if (!wanted.has(pin)) continue;
  if (!byPin.has(pin)) byPin.set(pin, []);
  const lat = Number(r[C.lat]), lng = Number(r[C.lng]);
  byPin.get(pin).push({
    office: r[C.office] || "",
    type: (r[C.type] || "").trim().toUpperCase(),
    delivery: /^delivery$/i.test((r[C.delivery] || "").trim()),
    district: r[C.district] || "",
    lat: Number.isFinite(lat) && lat > 6 && lat < 38 ? lat : null,
    lng: Number.isFinite(lng) && lng > 68 && lng < 98 ? lng : null,
  });
}

const pins = {};
let withPoint = 0, withArea = 0;
for (const [pin, offices] of [...byPin.entries()].sort()) {
  const ranked = [...offices].sort((a, b) => rank(a) - rank(b) || a.office.localeCompare(b.office));
  const area = ranked.map((o) => cleanOffice(o.office)).find(Boolean) ?? (offices[0]?.district ? titleCase(offices[0].district) : null);
  const pts = offices.filter((o) => o.lat != null && o.lng != null);
  const lat = pts.length ? Math.round(median(pts.map((o) => o.lat)) * 1e5) / 1e5 : null;
  const lng = pts.length ? Math.round(median(pts.map((o) => o.lng)) * 1e5) / 1e5 : null;
  if (lat != null) withPoint++;
  if (area) withArea++;
  pins[pin] = [lat, lng, area];
}

fs.writeFileSync(OUT, JSON.stringify({
  source: "India Post, All India Pincode Directory (data.gov.in, GODL)",
  updated,
  pins,
}));
console.log(`hospital pincodes ${wanted.size}, found in directory ${byPin.size}, with area ${withArea}, with point ${withPoint}`);
console.log(`missing from directory: ${[...wanted].filter((p) => !byPin.has(p)).length}`);
console.log(`wrote ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
