#!/usr/bin/env node
/**
 * Rebuilds the hospital network data from a folder of insurer list text files
 * (one <insurer>.txt each). The lists are 25 MB and only this script reads them,
 * so they live outside the repo:
 *
 *   node backend/scripts/build-hospital-networks.mjs <folder with the .txt lists>
 *
 * Writes backend/server/data/insurance_networks/hospitals.json, which is what
 * filter_engine.ts serves. The older insurance_hospital_networks.json had
 * three problems this script fixes:
 *
 *  1. Rows were cut in the wrong place, so a hospital's name could be another
 *     hospital's address, or a page header ("Last updated on 08/12/2025").
 *     Each list ends every entry with ",City,State ,PINCODE", so we cut there.
 *  2. One city had many spellings (Gurgaon, Gurugram, 1gurgaon, Roadgurgaon),
 *     so a search found only part of the city. Cities are folded to one name.
 *  3. A hospital on ten networks was ten rows, and the page added them up.
 *     Here a hospital is one row that lists every insurer it takes.
 *
 * Re-run after replacing one of the lists with a newer one.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "server", "data", "insurance_networks");
const RAW_DIR = process.argv[2] && path.resolve(process.argv[2]);
// Stop before writing: with no lists, every insurer is skipped and hospitals.json would come out empty.
if (!RAW_DIR || !fs.existsSync(path.join(RAW_DIR, "star_health.txt"))) {
  console.error("Give the folder that holds the insurer list .txt files, for example star_health.txt.");
  process.exit(1);
}
const OUT = path.join(DATA_DIR, "hospitals.json");

/** Display names. A slug missing here is skipped, so a new list must be added on purpose. */
const INSURERS = {
  aditya_birla: "Aditya Birla Health",
  bajaj_allianz: "Bajaj Allianz",
  care_health: "Care Health",
  galaxy_health: "Galaxy Health",
  hdfc_ergo: "HDFC ERGO",
  icici_lombard: "ICICI Lombard",
  kotak_general: "Kotak General",
  magma_hdi: "Magma HDI",
  manipal_cigna: "ManipalCigna",
  niva_bupa: "Niva Bupa",
  reliance: "Reliance General",
  star_health: "Star Health",
  tata_aig: "Tata AIG",
  universal_sompo: "Universal Sompo",
  zuno: "Zuno",
  // new_india: the only list we hold is dated 2018 and has names with no
  // address, city or pincode, so it cannot be searched. Left out on purpose.
};

const STATES = [
  "Andaman & Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar",
  "Chandigarh", "Chhattisgarh", "Dadra & Nagar Haveli and Daman & Diu", "Delhi", "Goa",
  "Gujarat", "Haryana", "Himachal Pradesh", "Jammu & Kashmir", "Jharkhand", "Karnataka",
  "Kerala", "Ladakh", "Lakshadweep", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya",
  "Mizoram", "Nagaland", "Odisha", "Puducherry", "Punjab", "Rajasthan", "Sikkim",
  "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
];
const key = (s) => String(s || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
const STATE_BY_KEY = new Map(STATES.map((s) => [key(s), s]));
const STATE_ALIASES = {
  orissa: "Odisha", pondicherry: "Puducherry", uttaranchal: "Uttarakhand",
  chattisgarh: "Chhattisgarh", chhatisgarh: "Chhattisgarh", telengana: "Telangana",
  newdelhi: "Delhi", nctofdelhi: "Delhi", delhincr: "Delhi",
  jammuandkashmir: "Jammu & Kashmir", jammukashmir: "Jammu & Kashmir",
  andamanandnicobar: "Andaman & Nicobar Islands", andamannicobarislands: "Andaman & Nicobar Islands",
  dadraandnagarhaveli: "Dadra & Nagar Haveli and Daman & Diu", damananddiu: "Dadra & Nagar Haveli and Daman & Diu",
  dadranagarhaveli: "Dadra & Nagar Haveli and Daman & Diu",
};
function canonState(raw) {
  const k = key(raw);
  if (!k) return null;
  return STATE_BY_KEY.get(k) ?? STATE_ALIASES[k] ?? null;
}

/** Renamed cities, folded to the name people use today. */
const CITY_ALIASES = {
  bangalore: "Bengaluru", bengaluru: "Bengaluru", bangaloreurban: "Bengaluru", bengaluruurban: "Bengaluru",
  gurgaon: "Gurugram", gurugram: "Gurugram", gurugaon: "Gurugram", gurugaram: "Gurugram", gurgaonnew: "Gurugram",
  bombay: "Mumbai", greatermumbai: "Mumbai", greatermumbaimcorp: "Mumbai", mumbaisuburban: "Mumbai",
  navimumbai: "Navi Mumbai", calcutta: "Kolkata", madras: "Chennai", poona: "Pune",
  // Lists split Delhi between "Delhi" and "New Delhi" at random; one name
  // keeps a Delhi search from missing half the city.
  newdelhi: "Delhi", delhi: "Delhi", trivandrum: "Thiruvananthapuram", cochin: "Kochi", ernakulam: "Kochi",
  baroda: "Vadodara", vizag: "Visakhapatnam", vishakhapatnam: "Visakhapatnam",
  mysore: "Mysuru", mangalore: "Mangaluru", belgaum: "Belagavi", hubli: "Hubballi",
  allahabad: "Prayagraj", gulbarga: "Kalaburagi", trichy: "Tiruchirappalli", tiruchirapalli: "Tiruchirappalli",
};

function titleCase(s) {
  return s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\s+/g, " ").trim();
}

const NOISE = [
  /^--- PAGE \d+ ---$/,
  /^Last updated on /i,
  /as per the discretion of the Insurer\.?$/i,
  /^\$A\$\d+/,
];

/**
 * Split "Name Address" with no line break between them. The address starts at
 * the first word that looks like one (a number, "No", "Plot", "Opp" ...) after
 * at least two words of name; failing that, right after the last word that
 * usually ends a hospital name.
 */
const ADDR_START = /^(\d|no\.?$|plot|door|d\.?no|h\.?no|shop|survey|sy\.?$|s\.?no|opp|near|beside|behind|nh-?\d|flat|block|sector|sec-?\d|ward|khasra|gat|cts|ts\.?no)/i;
const NAME_END = /^(hospitals?|clinic|centre|center|home|institute|nethralaya|netralaya|healthcare|ltd\.?|limited|hospital\)|llp)$/i;
function splitNameAddress(text) {
  const words = text.split(" ");
  for (let i = 2; i < words.length; i++) if (ADDR_START.test(words[i])) return [words.slice(0, i).join(" "), words.slice(i).join(" ")];
  for (let i = Math.min(words.length - 2, 14); i >= 1; i--) if (NAME_END.test(words[i])) return [words.slice(0, i + 1).join(" "), words.slice(i + 1).join(" ")];
  return [text, ""];
}

/**
 * The trailer can wrap ("...,Tiruvallur,Tamil" / "Nadu ,600116") and can be
 * followed on the same line by the next entry, so it is found in the whole
 * text, not line by line. City and state hold no digits or commas; the
 * pincode must be followed by a space or the end.
 */
const TRAILER_G = /,([^,\d]{1,45}),([^,\d]{1,45}),[ \t]*(\d{1,6})(?=\s|$)/g;

function parseFile(slug, text) {
  const lines = text.split(/\r?\n/);
  // The insurer's own name sits on the lines before "as per the discretion".
  const discretion = lines.findIndex((l) => /as per the discretion of the Insurer/i.test(l));
  const body = lines
    .slice(discretion + 1)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l && !NOISE.some((re) => re.test(l)))
    .join("\n");
  const listDate = (text.match(/Last updated on (\d{2})\/(\d{2})\/(\d{4})/) || []).slice(1);

  const out = [];
  let from = 0;
  let inlineStart = false; // previous trailer was followed by more text on its line
  TRAILER_G.lastIndex = 0;
  let m;
  while ((m = TRAILER_G.exec(body))) {
    const stateRaw = m[2].replace(/\s+/g, " ").trim();
    // A comma-separated address fragment that happens to end in a number is
    // not a trailer; a real one names a state or carries a full pincode.
    if (!canonState(stateRaw) && !/^\d{6}$/.test(m[3])) { TRAILER_G.lastIndex = m.index + 1; continue; }
    const chunk = body.slice(from, m.index);
    const after = body.slice(TRAILER_G.lastIndex, TRAILER_G.lastIndex + 1);
    const startedInline = inlineStart;
    from = TRAILER_G.lastIndex;
    inlineStart = after === " ";
    const entry = chunk.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!entry.length) continue;
    if (startedInline) {
      // "Dr.Agarwal"S Eye Hospital Bbc Tower Link Road ..." on one line: cut it.
      const [nm, rest] = splitNameAddress(entry[0]);
      entry.splice(0, 1, nm, ...(rest ? [rest] : []));
    }
    const cityRaw = m[1].replace(/\s+/g, " ").trim();
    const pinRaw = m[3];
    // Name: first line, plus the next while a bracket is still open.
    let n = 1;
    let name = entry[0];
    const open = (s) => (s.match(/\(/g) || []).length > (s.match(/\)/g) || []).length;
    if (open(name) && entry.length > 2) {
      // Take the next line only when it closes the bracket and does not look
      // like the start of an address; otherwise the name keeps its first line.
      const joined = name + " " + entry[1];
      if (!open(joined) && !ADDR_START.test(entry[1]) && joined.length <= 110) { name = joined; n = 2; }
    }
    let address = entry.slice(n).join(" ");
    if (entry.length === 1) {
      // Name and address on one line before the trailer, e.g.
      // "Dr Rela Institute & Medical Centre 7 C L C Work Road Chrompet ( City - Chennai )"
      [name, address] = splitNameAddress(entry[0]);
    }
    address = address.replace(/\(\s*City\s*-?\s*[^)]*\)?\s*$/i, "");
    // Tidy what the PDF text left: quotes, a leading ".", a trailing "-",
    // and "Agarwal"S" for "Agarwal's".
    name = name.replace(/""/g, '"').replace(/"S\b/g, "'s").replace(/^["'.\s-]+|["'\s,-]+$/g, "").replace(/\s+/g, " ").trim();
    // Kotak's list glues its row number to the name ("14115Redkar Hospital").
    name = name.replace(/^\d{3,}(?=[A-Z])/, "");
    // A website at the end of an address ("Www Lilavatihospital Com") is not
    // part of the address.
    address = address.replace(/\s*\bwww\b[\s.].*$/i, "");
    address = address.replace(/\s+/g, " ").replace(/^[,\s]+|[,\s]+$/g, "");
    // A few lists print the pincode as 0 or with a digit missing; the address
    // usually still carries the real one.
    let pincode = /^[1-8]\d{5}$/.test(pinRaw) ? pinRaw : null; // India: 1 to 8; 9 is army post
    if (!pincode) pincode = (chunk.match(/\b([1-8]\d{5})\b/) || [])[1] ?? null;
    out.push({ slug, name, address, cityRaw, stateRaw, pincode });
  }
  return { rows: out, listDate: listDate.length ? `${listDate[2]}-${listDate[1]}-${listDate[0]}` : null };
}

function isJunkName(name) {
  if (!name || name.length < 3 || name.length > 120) return true;
  if (/^(last updated|page \d|sr\.? ?no|s\.? ?no\.?|hospital name|name of)/i.test(name)) return true;
  if (/^\d+$/.test(name)) return true;
  if (!/[a-z]/i.test(name)) return true;
  return false;
}

// A missing list would quietly drop that insurer from hospitals.json, so stop before writing.
const missing = Object.keys(INSURERS).filter((slug) => !fs.existsSync(path.join(RAW_DIR, `${slug}.txt`)));
if (missing.length) {
  console.error(`No list for: ${missing.join(", ")}. Nothing was written.`);
  process.exit(1);
}

// ── 1. Parse every list ─────────────────────────────────────────────────────
const all = [];
const insurerMeta = [];
for (const [slug, label] of Object.entries(INSURERS)) {
  const file = path.join(RAW_DIR, `${slug}.txt`);
  const { rows, listDate } = parseFile(slug, fs.readFileSync(file, "utf8"));
  const kept = rows.filter((r) => !isJunkName(r.name));
  insurerMeta.push({ slug, label, listDate, parsed: rows.length, junk: rows.length - kept.length });
  all.push(...kept);
}

// ── 2. States: fix spelling; the pincode area decides when they disagree ───
// A pincode's first three digits belong to one postal circle, so a row whose
// state disagrees with most of its area (Hyderabad filed under Karnataka) is
// a misprint in the list.
const statesByPin3 = new Map();
for (const r of all) {
  r.state = canonState(r.stateRaw);
  if (!r.state || !r.pincode) continue;
  const p3 = r.pincode.slice(0, 3);
  if (!statesByPin3.has(p3)) statesByPin3.set(p3, new Map());
  const m = statesByPin3.get(p3);
  m.set(r.state, (m.get(r.state) || 0) + 1);
}
const topOf = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0];
const sumOf = (m) => [...m.values()].reduce((a, b) => a + b, 0);
let stateFilled = 0, stateFixed = 0;
for (const r of all) {
  const m = r.pincode && statesByPin3.get(r.pincode.slice(0, 3));
  if (!m) continue;
  const [top, topN] = topOf(m);
  const total = sumOf(m);
  if (!r.state) { r.state = top; stateFilled++; continue; }
  if (r.state !== top && topN / total >= 0.8 && (m.get(r.state) || 0) / total < 0.1) { r.state = top; stateFixed++; }
}

// ── 3. Cities: one name per city ────────────────────────────────────────────
// a) strip junk and fold known renames
for (const r of all) {
  const c = String(r.cityRaw || "").replace(/[()]/g, " ").replace(/\bstate\b.*$/i, "").replace(/^\d+/, "").trim();
  r.city = CITY_ALIASES[key(c)] ?? (c ? titleCase(c) : null);
}
// b) the same letters spelled differently -> the most used spelling
const spellings = new Map();
for (const r of all) {
  if (!r.city) continue;
  const k = key(r.city);
  if (!spellings.has(k)) spellings.set(k, new Map());
  const m = spellings.get(k);
  m.set(r.city, (m.get(r.city) || 0) + 1);
}
for (const r of all) if (r.city) r.city = topOf(spellings.get(key(r.city)))[0];

// c) per pincode, the city most rows give
const citiesByPin = new Map();
for (const r of all) {
  if (!r.city || !r.pincode) continue;
  if (!citiesByPin.has(r.pincode)) citiesByPin.set(r.pincode, new Map());
  const m = citiesByPin.get(r.pincode);
  m.set(r.city, (m.get(r.city) || 0) + 1);
}
// the state most rows give for each city
const statesByCity = new Map();
for (const r of all) {
  if (!r.city || !r.state) continue;
  if (!statesByCity.has(r.city)) statesByCity.set(r.city, new Map());
  const m = statesByCity.get(r.city);
  m.set(r.state, (m.get(r.state) || 0) + 1);
}
let cityFolded = 0, cityFilled = 0, cityMoved = 0;
for (const r of all) {
  const m = r.pincode && citiesByPin.get(r.pincode);
  if (!m) continue;
  const [top, topN] = topOf(m);
  if (!r.city) { r.city = top; cityFilled++; continue; }
  if (r.city === top) continue;
  const a = key(r.city), b = key(top);
  // "Roadgurgaon" in a Gurugram pincode: the main name with words glued on.
  if (b.length >= 4 && a.includes(b)) { r.city = top; cityFolded++; continue; }
  // A city that belongs to another state, on a pincode that mostly says
  // something else (Ambikapur on Indore's 452001): trust the pincode.
  const cityState = statesByCity.get(r.city) && topOf(statesByCity.get(r.city))[0];
  if (cityState && cityState !== r.state && topN / sumOf(m) >= 0.6) { r.city = top; cityMoved++; }
}
// d) one-letter spelling slips inside a state (Ananthapur / Anantapur,
//    Himatnagar / Himmatnagar): fold the rare one into the common one.
function editDistance1(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}
const cityCount = new Map();
for (const r of all) if (r.city) {
  const k = `${r.state}|${r.city}`;
  cityCount.set(k, (cityCount.get(k) || 0) + 1);
}
const byStateCities = new Map();
for (const [k, n] of cityCount) {
  const [st, c] = k.split("|");
  if (!byStateCities.has(st)) byStateCities.set(st, []);
  byStateCities.get(st).push({ c, n, k: key(c) });
}
const cityFold = new Map();
for (const [st, list] of byStateCities) {
  list.sort((x, y) => y.n - x.n);
  for (let i = 0; i < list.length; i++) {
    const small = list[i];
    if (small.k.length < 6) continue;
    for (let j = 0; j < i; j++) {
      const big = list[j];
      if (big.n >= small.n * 5 && big.k.length >= 6 && editDistance1(small.k, big.k)) {
        cityFold.set(`${st}|${small.c}`, big.c);
        break;
      }
    }
  }
}
let citySpell = 0;
for (const r of all) {
  const to = r.city && cityFold.get(`${r.state}|${r.city}`);
  if (to) { r.city = to; citySpell++; }
}
// e) aliases again, in case a fold landed on an old name
for (const r of all) if (r.city) r.city = CITY_ALIASES[key(r.city)] ?? r.city;

// ── 4. One row per hospital, listing every insurer that takes it ───────────
// Lists spell one hospital many ways: "Lilavati Hospital", "Lilavati Hospital
// And Research Centre - Mumbai", "Lilavati Hospital & Research Center". Rows
// are merged when, in the same pincode, the distinctive words of one name are
// all in the other AND the addresses share words. The address test stops
// "Sai Hospital" swallowing "Sai Baba Hospital" next door.
const GENERIC = new Set(("a an and of the at in for by to pvt private ltd limited llp co company inc " +
  "hospital hospitals hosp clinic clinics centre center centres centers institute research society trust " +
  "unit division branch multi speciality specialty specialities specialties multispeciality multispecialty " +
  "superspeciality superspecialty super nursing home medical medicare sciences science care health " +
  "healthcare services service foundation memorial charitable").split(" "));
const tokens = (s) => s.toLowerCase().replace(/&/g, " and ").replace(/"s\b|'s\b/g, "s").split(/[^a-z0-9]+/).filter(Boolean);
function coreWords(name, city, state) {
  const drop = new Set([...tokens(city || ""), ...tokens(state || "")]);
  return [...new Set(tokens(name).filter((w) => !GENERIC.has(w) && !drop.has(w)))];
}
const ADDR_GENERIC = new Set("road rd near opp opposite no plot behind beside main street st nagar the and of floor".split(" "));
const addrWords = (a) => new Set(tokens(a).filter((w) => w.length >= 3 && !ADDR_GENERIC.has(w)));
function overlap(a, b) {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / Math.min(a.size, b.size);
}

// 4a. exact duplicates (same words, same pincode) first
const slugIdx = new Map(insurerMeta.map((m, i) => [m.slug, i]));
const bySig = new Map();
for (const r of all) {
  const core = coreWords(r.name, r.city, r.state);
  const sig = [...tokens(r.name)].sort().join(" ") + "|" + (r.pincode || key(r.city) + key(r.address).slice(0, 24));
  let h = bySig.get(sig);
  if (!h) {
    h = { names: new Map(), address: r.address, city: r.city, state: r.state, pincode: r.pincode, ins: new Set(), core };
    bySig.set(sig, h);
  } else if (r.address.length > h.address.length) {
    h.address = r.address;
  }
  h.names.set(r.name, (h.names.get(r.name) || 0) + 1);
  h.ins.add(slugIdx.get(r.slug));
}
const groups = [...bySig.values()];
for (const g of groups) g.addr = addrWords(g.address);

// 4b. near duplicates, joined with union-find
const parent = groups.map((_, i) => i);
const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
const join = (i, j) => { const a = find(i), b = find(j); if (a !== b) parent[b] = a; };
const sameHospital = (x, y, addrNeed) => {
  if (!x.core.length || !y.core.length) return false;
  const [s, l] = x.core.length <= y.core.length ? [x.core, y.core] : [y.core, x.core];
  if (!s.every((w) => l.includes(w))) return false;
  if (!s.some((w) => w.length >= 4)) return false; // "Sai", "Om": too common to trust
  // A wrong merge would show one hospital as taking another's insurers, so a
  // name that only contains the other ("Mohans" in "Mohans Ortho") needs a
  // much closer address than two names with the same words.
  const need = s.length === l.length ? addrNeed : Math.max(addrNeed, 0.5);
  return overlap(x.addr, y.addr) >= need;
};
const bucket = (keyFn) => {
  const m = new Map();
  groups.forEach((g, i) => { const k = keyFn(g); if (k) { if (!m.has(k)) m.set(k, []); m.get(k).push(i); } });
  return m;
};
let merged = 0;
for (const idxs of bucket((g) => g.pincode).values()) {
  for (let a = 0; a < idxs.length; a++) for (let b = a + 1; b < idxs.length; b++) {
    if (find(idxs[a]) !== find(idxs[b]) && sameHospital(groups[idxs[a]], groups[idxs[b]], 0.25)) { join(idxs[a], idxs[b]); merged++; }
  }
}
// same city, different pincode (a mistyped pincode): identical core words
// and a strongly matching address only, since chains repeat names in a city.
for (const idxs of bucket((g) => g.core.length && `${g.state}|${g.city}|${[...g.core].sort().join(" ")}`).values()) {
  for (let a = 0; a < idxs.length; a++) for (let b = a + 1; b < idxs.length; b++) {
    if (find(idxs[a]) !== find(idxs[b]) && overlap(groups[idxs[a]].addr, groups[idxs[b]].addr) >= 0.6) { join(idxs[a], idxs[b]); merged++; }
  }
}

const roots = new Map();
groups.forEach((g, i) => {
  const r = find(i);
  if (!roots.has(r)) roots.set(r, { names: new Map(), address: "", city: g.city, state: g.state, pincode: g.pincode, ins: new Set(), pins: new Map() });
  const h = roots.get(r);
  for (const [n, c] of g.names) h.names.set(n, (h.names.get(n) || 0) + c * 1);
  for (const k of g.ins) h.ins.add(k);
  if (g.address.length > h.address.length) h.address = g.address;
  if (g.pincode) h.pins.set(g.pincode, (h.pins.get(g.pincode) || 0) + g.ins.size);
});
// Display name: the spelling most lists use; on a tie the shorter, without a
// trailing " - City".
const pickName = (h) => [...h.names.entries()]
  .map(([n, c]) => [n.replace(new RegExp(`\\s*[-,(]\\s*${(h.city || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\)?\\s*-?$`, "i"), "").trim() || n, c])
  .sort((x, y) => y[1] - x[1] || x[0].length - y[0].length)[0][0];

const hospitals = [...roots.values()]
  .map((h) => {
    const pincode = h.pins.size ? topOf(h.pins)[0] : null;
    return [pickName(h), h.address, h.city, h.state, pincode, [...h.ins].sort((a, b) => a - b)];
  })
  .sort((a, b) => (a[3] || "").localeCompare(b[3] || "") || (a[2] || "").localeCompare(b[2] || "") || a[0].localeCompare(b[0]));

for (const m of insurerMeta) {
  const i = slugIdx.get(m.slug);
  m.hospitals = hospitals.filter((h) => h[5].includes(i)).length;
}

if (process.env.MERGE_REPORT) {
  // Every merged hospital with the spellings it absorbed, for a human check.
  const rows = [...roots.values()].filter((h) => h.names.size > 1)
    .map((h) => `${h.city} ${[...h.pins.keys()].join("/")} :: ${[...h.names.keys()].join(" || ")}`);
  fs.writeFileSync(process.env.MERGE_REPORT, rows.join("\n"));
}
console.log(`merged near-duplicates ${merged}, city spelling folds ${citySpell}, cities moved to their pincode ${cityMoved}`);

const payload = {
  builtAt: new Date().toISOString().slice(0, 10),
  insurers: insurerMeta.map(({ slug, label, listDate, hospitals: count }) => ({ slug, label, listDate, hospitals: count })),
  // [name, address, city, state, pincode, insurerIndexes]
  hospitals,
};
fs.writeFileSync(OUT, JSON.stringify(payload));

console.log(`rows parsed ${all.length}, hospitals ${hospitals.length}`);
console.log(`states filled ${stateFilled}, states fixed ${stateFixed}, cities filled ${cityFilled}, cities folded ${cityFolded}, moved ${cityMoved}`);
console.log(`no state ${hospitals.filter((h) => !h[3]).length}, no city ${hospitals.filter((h) => !h[2]).length}`);
console.table(insurerMeta.map(({ slug, listDate, parsed, junk, hospitals: c }) => ({ slug, listDate, parsed, junk, hospitals: c })));
console.log(`wrote ${OUT} (${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB)`);
