/**
 * Motor add-on detection. Deterministic, zero AI, zero network.
 *
 * Reads the plain text of a motor policy schedule and reports which add-on
 * covers it actually carries, with the line from the document as proof of each
 * one. Runs on the same text the data-entry extraction already has in hand, so
 * it costs nothing per policy.
 *
 * Built against two real policies on 2026-09-08 (see
 * docs/plans/2026-09-08-motor-addon-checklist.md). Everything unusual in here
 * exists because one of those two documents required it. In particular:
 *
 *  - Royal Sundaram declares "DepreciationWaiverPremium" as one CamelCase token
 *    and prices it as "Depreciation Waiver". ICICI Lombard declares nothing at
 *    all. The string "zero dep" appears in NEITHER document, so the obvious
 *    alias would have reported "no zero depreciation" on a car carrying
 *    UNLIMITED zero-dep worth Rs 4,394.
 *  - Neither channel below is present in both documents, which is why there are
 *    three of them and why none may be dropped as redundant.
 */

/**
 * Where the scan is stored inside `clients.extracted_data`. Not an entry in
 * EXTRACTION_FIELDS on purpose: the review form renders every field as a text
 * input, which would stringify this object and destroy it on the next save.
 * It survives an agent's edits because the save endpoint merges (see
 * mergeExtractedData in backend/server/services/extractionFields.ts).
 */
export const ADD_ON_FINDINGS_KEY = "add_on_findings";

export type VehicleClass = "car" | "bike";

export type AddOnState =
  /** Found with proof: a priced line, or the insurer's own opted list. */
  | "present"
  /** The policy has no add-on premium at all, proven by arithmetic. */
  | "absent_proven"
  /** Nothing found in this document. NOT the same as "the customer has none". */
  | "not_found"
  /** Something is there but does not prove a purchase. A human should look. */
  | "check_manually";

export interface AddOnCatalogEntry {
  id: string;
  label: string;
  /** Anchored phrases. Never a bare single word: see PROTECTED_FIELDS. */
  aliases: string[];
}

export interface PricedLine {
  name: string;
  /** IRDAI registration number printed beside the add-on, when the insurer prints one. */
  uin: string | null;
  amount: number;
}

export interface AddOnFinding {
  id: string;
  label: string;
  state: AddOnState;
  /** The exact text this finding rests on. Null only when nothing was found. */
  evidence: string | null;
  amount: number | null;
}

export interface AddOnScan {
  /** Bumped when the shape changes, so old rows in extracted_data stay readable. */
  version: 1;
  vehicleClass: VehicleClass;
  scannedAt: string;
  declaredListFound: boolean;
  pricedLines: PricedLine[];
  /** Own-damage premium arithmetic. `headroom` is what was spent on add-ons. */
  arithmetic: { basicOd: number; totalOd: number; headroom: number } | null;
  /** Whether the named lines account for the whole headroom. */
  reconciliation: { named: number; ncb: number; unexplained: number } | null;
  findings: AddOnFinding[];
  present: number;
  applicable: number;
  /** Declared tokens that matched nothing we know. Grows the catalog. */
  unrecognisedDeclared: string[];
  /** Covers on the policy that are real but outside the scored catalog. Shown
   *  on the card, never counted in the score. Optional: rows scanned before
   *  this field existed simply have none. */
  otherCovers?: AddOnFinding[];
  /** The add-on premium total the insurer prints (Tata's "Total Add on
   *  Premium (C)"), when it prints one. */
  addOnTotal?: number | null;
  /** The text came from OCR. Absence is never proven from it. */
  readFromScan?: boolean;
}

/* ── Catalog ──────────────────────────────────────────────────────────────
   Deliberately NOT flagged "recommended": which add-ons deserve that word is
   a founder decision and becomes a public claim the moment an agent forwards
   a report. Until it is made, this is a list of what we can detect, and the
   card counts found over detectable. */

const SHARED: AddOnCatalogEntry[] = [
  {
    id: "zero_depreciation",
    label: "Zero depreciation",
    aliases: [
      "zero depreciation", "nil depreciation", "depreciation waiver",
      "depreciation reimbursement", "bumper to bumper", "parts depreciation",
      "zero dep cover", "depreciation cover", "depreciation protect",
    ],
  },
  { id: "consumables", label: "Consumables", aliases: ["consumable"] },
  {
    id: "roadside_assistance",
    label: "Roadside assistance",
    aliases: ["roadside assistance", "road side assistance", "emergency assistance", "breakdown assistance"],
  },
  {
    id: "return_to_invoice",
    label: "Return to invoice",
    aliases: ["return to invoice", "invoice price cover", "invoice protection", "return to invoice cover", "invoice value protect"],
  },
  {
    id: "ncb_protect",
    label: "NCB protect",
    aliases: ["no claim bonus protect", "ncb protect", "ncb protection", "ncb secure", "bonus protect", "no claim bonus protection"],
  },
  {
    id: "engine_protect",
    label: "Engine protection",
    aliases: [
      "engine protect", "engine protection", "engine secure", "engine guard",
      // The perils these covers are sold against, as insurers word them.
      // "hydrostatic" alone would be a bare word; the phrase is not.
      "hydrostatic lock", "water ingression", "engine and gear box", "engine gearbox",
    ],
  },
];

export const ADD_ON_CATALOG: Record<VehicleClass, AddOnCatalogEntry[]> = {
  car: [
    ...SHARED,
    { id: "key_replacement", label: "Key replacement", aliases: ["key replacement", "key loss", "lost key", "key protect", "key lock protect", "key and lock"] },
    { id: "tyre_protect", label: "Tyre protection", aliases: ["tyre protect", "tyre secure", "tyre damage", "tyre cover"] },
    { id: "personal_belongings", label: "Loss of personal belongings", aliases: ["personal belongings", "loss of baggage"] },
  ],
  bike: [
    ...SHARED,
    { id: "pillion_cover", label: "Pillion rider cover", aliases: ["pillion rider cover", "pillion cover", "cover for pillion rider", "unnamed pillion"] },
    { id: "helmet_cover", label: "Helmet cover", aliases: ["helmet cover", "helmet protect"] },
    { id: "accessories_cover", label: "Accessories cover", aliases: ["accessories cover", "cover for accessories"] },
  ],
};

/* Real add-ons that sit OUTSIDE the scored catalog. Recognising them matters
   for two reasons. The card can show the agent what the customer actually
   bought, and a declared list made only of these is still a list we READ: a
   real Tata AIG policy opted "Repair of Glass, Rubber & Plastic Parts,
   Emergency Medical Expenses, Misfuelling", none of which is in the catalog,
   so the scan concluded it could not read the list and published nine "Not
   found" rows and no score for a policy that plainly holds none of the nine.
   Never scored: which covers count toward the number is the catalog's job. */
export const OTHER_COVERS: AddOnCatalogEntry[] = [
  {
    id: "glass_rubber_plastic",
    label: "Repair of glass, rubber and plastic parts",
    aliases: ["repair of glass", "rubber plastic parts", "glass rubber plastic"],
  },
  { id: "emergency_medical", label: "Emergency medical expenses", aliases: ["emergency medical expenses"] },
  { id: "emergency_transport", label: "Emergency transport and hotel expenses", aliases: ["emergency transport"] },
  { id: "misfuelling", label: "Misfuelling", aliases: ["misfuelling", "misfueling", "wrong fuel"] },
  // HDFC ERGO, electric car.
  { id: "battery_cover", label: "Battery and charger cover", aliases: ["battery charger"] },
  { id: "electric_motor", label: "Electric motor cover", aliases: ["electric motor cover"] },
  // Royal Sundaram and Tata AIG, electric car.
  { id: "ev_protect", label: "EV Protect", aliases: ["ev protect"] },
  { id: "electric_surge", label: "Electric surge cover", aliases: ["electric surge"] },
  // ICICI Lombard's own names, shown as printed.
  { id: "il_smart_assist", label: "IL Smart Assist", aliases: ["il smart assist"] },
  { id: "smart_saver", label: "Smart Saver", aliases: ["smart saver"] },
];

/* ── Normalisation ────────────────────────────────────────────────────────
   Squashing every non-alphanumeric character makes "DepreciationWaiverPremium",
   "Depreciation Waiver" and "depreciation-waiver" the same string, so a single
   alias covers a declared list, a premium table and a wording, across insurers
   that each write it differently. */
const squash = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

const toNumber = (s: string): number => Number(String(s).replace(/[^0-9.-]/g, ""));

/* Regions that describe the VEHICLE rather than its cover. Masked before any
   matching runs, because every one of these produced a false tick on a real
   document:
     "Engine No. REVTRN05..."                 -> Engine protection
     "GST Invoice No. VPC17908..."            -> Return to invoice
     "ACTIVA 125 DISC OBD2B Solo With Pillion" -> Pillion rider cover
     "Additional Accessories (Rs) 0.00"        -> Accessories cover  */
/* ── The insurer's own list of opted covers ───────────────────────────────

   HEADINGS. Insurers head this list differently, and matching one spelling
   silently costs whole policies. Royal Sundaram writes "Add-on Covers Opted",
   Acko writes "Addons Selected", and Go Digit writes "Optional Cover" with an
   "Optional Coverage Details" column beside it, never saying "add-on" at all.
   A real Digit Innova carrying four covers was read as carrying none. */
const DECLARED_LIST_HEADING =
  /(?:add[\s-]?ons?\s+(?:covers?\s+)?(?:that\s+you\s+have\s+)?(?:opted|selected|chosen|availed|included)|optional\s+cover(?:s|age)?(?:\s+details)?)/i;

/* WHERE IT STOPS. The page-break form catches schedules whose list is the last
   thing on the page. Tata AIG follows its list with "7. PUC Certificate Number"
   and then the NCB declaration; without those two the window ran 1,200
   characters into anti-money-laundering prose. */
const DECLARED_LIST_END =
  /what'?s\s+not\s+covered|exclusions?\b|premium\s+break|total\s+premium|your\s+vehicle\b|nominee\s+details|who.{0,2}s\s+your\s+nominee|did\s+you\s+love|--\s*\d+\s+of\s+\d+\s*--|\bpuc\b|declaration\s+for\s+no\s+claim/i;

/* HOW FAR WE READ. The old code took 600 characters and then kept only the
   first 300 whenever no terminator matched. Digit's four cover lines carry a
   UIN each and run to 347 characters, so the fourth, Parts Depreciation
   Protect, fell outside the window. It was not merely missed: the enumeration
   rule treats what the list does not name as not bought, so a cover the
   customer had paid for was published as "Not on this policy". Truncation was
   being converted into proof of absence. */
const DECLARED_LIST_SPAN = 1200;

/* The clear space that must follow the last cover we recognised before the
   list counts as complete. When the last hit sits hard against the end of the
   window, the next line could be another cover we never saw, so such a list
   proves presence only, never absence. */
const DECLARED_LIST_TAIL_MARGIN = 200;

const PROTECTED_FIELDS: RegExp[] = [
  /engine\s*(?:no|number)\.?\s*:?[^\n]{0,40}/gi,
  /chassis\s*(?:no|number)\.?\s*:?[^\n]{0,40}/gi,
  /(?:gst\s*)?invoice\s*(?:no|number|date)\.?\s*:?[^\n]{0,40}/gi,
  /(?:vehicle\s*)?(?:make|model)(?:\s*(?:of the vehicle|description|\/\s*model))?\s*:?[^\n]{0,90}/gi,
  /(?:additional|electrical|electronic|non\s*electrical)[\s/]*(?:\/[\s/]*electronic)?\s*accessories[^\n]{0,25}/gi,
];

function maskVehicleFields(text: string): string {
  let out = text;
  for (const re of PROTECTED_FIELDS) out = out.replace(re, (m) => " ".repeat(m.length));
  return out;
}

/** Two-wheeler unless the document says otherwise. */
export function detectVehicleClass(text: string): VehicleClass {
  return /two[\s-]?wheeler|motor\s?cycle|scooter|moped/i.test(text) ? "bike" : "car";
}

/* ── Premium-table phrasings ──────────────────────────────────────────────
   Royal Sundaram writes "Basic premium on Vehicle", ICICI Lombard writes
   "Basic OD Premium". One regex would have read only one of the two. */
const BASIC_OD = /basic\s*(?:od\s*)?premium(?:\s*on\s*vehicle)?[^0-9-]{0,25}([\d,]+\.?\d*)/i;
/* SBI "Own Damage Basic", HDFC ERGO and Acko "Basic Own Damage". Tried first,
   because it can only mean one thing. */
const BASIC_OD_NAMED = /(?:own\s*damage\s*basic|basic\s*own\s*damage)[^0-9-]{0,25}([\d,]+\.?\d*)/i;
/* "Net ... (a)" is HDFC ERGO and Acko. The letter is required: Universal
   Sompo's "NET OWN DAMAGE PREMIUM (B+C)" is a different sum. */
const TOTAL_OD =
  /(?:total\s*(?:own\s*damage|od)\s*premium\s*\(?\s*a?\s*\)?|net\s*own\s*damage\s*premium\s*\(\s*a\s*\))[^0-9-]{0,25}([\d,]+\.?\d*)/i;

/** The own-damage basic premium, and where it ends in the text. Never the
 *  third-party one: SBI prints "Third Party Basic Premium 3100.00", and taking
 *  that as the own-damage figure could "prove" that nothing was added. */
function readBasicOd(text: string): { amount: number; end: number } | null {
  const named = BASIC_OD_NAMED.exec(text);
  if (named) return { amount: toNumber(named[1]), end: named.index + named[0].length };
  const every = new RegExp(BASIC_OD.source, "gi");
  let m: RegExpExecArray | null;
  while ((m = every.exec(text)) !== null) {
    const before = text.slice(Math.max(0, m.index - 24), m.index);
    if (/(?:third\s*party|liability|\btp)\s*$/i.test(before)) continue;
    return { amount: toNumber(m[1]), end: m.index + m[0].length };
  }
  return null;
}
/* Anchored on the deduction, not the first mention: "No Claim Bonus" also
   appears in boilerplate, and the loose form matched that instead. */
const NCB_DEDUCT = /(?:no\s*claim\s*bonus\s*(?:deduct|deduction|discount)|deduct\s*\d{1,2}\s*%\s*no\s*claim\s*bonus)[^0-9-]{0,15}(-?[\d,]+\.?\d*)/i;

/* The discount as a percentage, when no rupee figure is printed beside it:
   SBI "No Claim Bonus %   20%", HDFC ERGO "No Claim Bonus (35%)". */
const NCB_PERCENT = /(?:no\s*claim\s*bonus|ncb\s*discount)\s*%?\s*\(?\s*(\d{1,2})\s*%/i;

const OD_BLOCK_START = /a\s*-\s*own\s*damage|own\s*damage\s*(?:premium\s*)?\(\s*a\s*\)/i;
const OD_BLOCK_END = /total\s*(?:own\s*damage|od)\s*premium|net\s*own\s*damage\s*premium\s*\(\s*a\s*\)/i;

/* SBI General answers "Opted (Yes/No)" beside each add-on:
     "ADD ON DETAILS ... Opted (Yes/No)  Key Replacement   Yes  ..."
   The answer is matched in the case it is printed in and must end its cell, so
   the "No" in "No Claim Bonus Protection   Yes" is not taken for one. */
const OPTED_TABLE = /(add[\s-]?on\s+details)\b[\s\S]{0,200}?opted\s*\(\s*yes\s*\/\s*no\s*\)/i;
const OPTED_TABLE_END = /consolidated\s+stamp\s+duty|depreciation,\s*wear|premium\s+break|total\s+premium|nominee\s+details|\n|--\s*\d+\s+of\s+\d+\s*--/i;
const OPTED_ROW = /([A-Za-z][\s\S]{2,160}?)\s+(Yes|No)(?=\s{2,}|\s*$)/g;

/* A premium row with no registration number beside it (SBI, Acko):
     "Depreciation Reimbursement   1000.00". Only names we know are kept. */
const PLAIN_PRICED = /([A-Za-z][A-Za-z &\/(),.'-]{2,70}?)\s+([\d,]+\.\d{2})(?!\d|\s*%)/g;

/* ICICI Lombard prints one column of names, then one column of amounts:
     "Basic OD Premium Zero Depreciation (ZD -) ... Sub Total  5000 2000 ... 9000"
   It is only believed when the amounts add up to the last one. */
const PRICED_COLUMN = /basic\s*od\s*premium\s+([A-Za-z][\s\S]{3,600}?)\s+sub\s*-?\s*total\s+((?:[\d,]+(?:\.\d+)?\s+){3,20})/i;
const UIN = /\(?\s*(IRDAN[A-Z0-9/]+)[^)]*\)/g;

/* Tata AIG prices add-ons in a section of their own, not inside the own-damage
   block, and tags each with its own cover code rather than a UIN:
     "(Add) Misfuelling (TA24)  ₹ 85 ... Total Add on Premium (C)  ₹ 285" */
const ADDON_SECTION_START = /add[\s-]?on\s+covers\s*\(add\)/i;
const ADDON_SECTION_END = /total\s+add[\s-]?on\s+premium[^₹\d]{0,12}₹?\s*([\d,]+(?:\.\d+)?)/i;
/* The code is printed "(TA24)" or "(TA 24)", and the cover's own limits can sit
   between it and the price: "(TA 10) Any One Accident : 5000 Any One Year :
   10000  ₹ 100". A scan read as a table puts a bar after the rupee sign. */
const ADDON_SECTION_LINE = /\(add\)\s*([^()₹]+?)\s*\(([A-Z]{1,4}\s?\d{1,4})\)[^₹(]{0,120}₹[\s|]*(-?[\d,]+(?:\.\d+)?)/gi;
/* Tata prices roadside assistance after that total, under "Others" or after tax. */
const TATA_ROADSIDE = /(road\s*side\s*assistance)\s*\(\s*TA\s?\d{1,4}\s*\)\s*(?:\(\s*incl\.?\s*gst\s*\))?[\s|]*₹[\s|]*([\d,]+(?:\.\d+)?)/i;

/* Zuno numbers its add-ons and prints their sum:
     "Premium for Add-ons  1 ) Depreciation Protect  ₹ 3000.00 ... Subtotal (additions)  ₹ 4000.00" */
const NUMBERED_SECTION = /(premium\s+for\s+add[\s-]?ons)\b([\s\S]{0,1800}?)sub\s*-?\s*total\s*\(\s*additions\s*\)[\s|]*₹?[\s|]*([\d,]+(?:\.\d+)?)/i;
const NUMBERED_ROW = /\d{1,2}\s*\)\s*([A-Za-z][A-Za-z &\/'-]{2,60}?)[\s|]*₹[\s|]*([\d,]+(?:\.\d+)?)/g;

/* A list row that ends in the add-on's own registration number (Go Digit):
     "Digit Private Car Key & Lock Protect  Cover Only 1 Claims ...  IRDAN158.../A0068V..."
   The list can run over a page break, with the page's footer and header in
   between, so the rows are followed further than the plain list. */
const LIST_ROW_WITH_UIN = /([A-Za-z][^\n]{3,140}?)\s*IRDAN[A-Z0-9]+\/A[A-Z0-9]+/g;
const LIST_WITH_UIN_SPAN = 5000;

/* A premium row read from a scan as a table: "Smart Saver | 100 |". */
const TABLE_PRICED = /(?:^|[\n|])[ \t]*([A-Za-z][^|\n]{2,70}?)[ \t]*\|[ \t|]*₹?[ \t|]*([\d,]+(?:\.\d+)?)[ \t]*(?=[|\n]|$)/g;

/* The insurer's own add-on total, printed as a premium-table row with no
   add-on section around it. Universal Sompo:
     "Add: TOTAL ADD-ON PREMIUM (C) | 0"
   Its own-damage rows are "OWN DAMAGE PREMIUM (A)" and "NET OWN DAMAGE
   PREMIUM (B+C)", neither of which TOTAL_OD reads, so without this row the
   policy proved nothing and could not be scored. */
const STATED_ADDON_TOTAL = /total\s*add[\s-]*on\s*premium\s*(?:\(\s*[a-z]\s*\))?[^₹\d\n]{0,12}₹?\s*([\d,]+(?:\.\d+)?)/i;

export function detectMotorAddOns(policyText: string, opts: { fromScan?: boolean } = {}): AddOnScan | null {
  if (!policyText || policyText.trim().length < 200) return null;

  const vehicleClass = detectVehicleClass(policyText);
  const catalog = ADD_ON_CATALOG[vehicleClass];
  const normalised = catalog.map((c) => ({ entry: c, keys: c.aliases.map(squash) }));
  /* EVERY cover a chunk of text names, not the first.
     Returning one was a silent discard. Whether a schedule's opted list arrives
     as four lines or as one flattened run depends on nothing but how the PDF
     extractor handles the table, and in the flattened case a single token holds
     all four covers. Keeping only the first meant the other three were dropped,
     and the enumeration rule then published them as "Not on this policy" -
     covers named in the very text we were reading. Presence must never be lost
     to tokenisation. */
  const matchEntries = (s: string): AddOnCatalogEntry[] => {
    const q = squash(s);
    if (!q) return [];
    return normalised.filter((n) => n.keys.some((k) => q.includes(k))).map((n) => n.entry);
  };
  const otherNormalised = OTHER_COVERS.map((c) => ({ entry: c, keys: c.aliases.map(squash) }));
  const matchOther = (s: string): AddOnCatalogEntry[] => {
    const q = squash(s);
    if (!q) return [];
    return otherNormalised.filter((n) => n.keys.some((k) => q.includes(k))).map((n) => n.entry);
  };

  const masked = maskVehicleFields(policyText);

  /* Channel 1: the insurer's own "Add-on Covers Opted" list.
     The PDF text stream flattens the table, so the value runs on into whatever
     label follows it. No terminator is needed: only tokens matching a catalog
     alias count, and the rest are reported for review. */
  const declared = new Map<string, string>();
  const declaredOther = new Map<string, string>();
  const unrecognisedDeclared: string[] = [];
  /* Insurers head this list differently, and matching only one spelling was
     silently costing us whole policies. Royal Sundaram writes "Add-on Covers
     Opted"; Acko writes "Addons Selected" and follows it with prose instead of
     a comma list. An Acko policy that genuinely holds Consumables therefore
     reported every add-on as not found, and the scorer then published 100 out
     of 100 off the one word it could read. */
  const label = DECLARED_LIST_HEADING.exec(masked);
  /* Whether we can see where the list ENDS. Recognising a cover is positive
     evidence and survives anything; proving the REST absent does not, because
     that claim is only as good as our certainty that we read the whole list.
     See DECLARED_LIST_TAIL_MARGIN for the real document that forced this. */
  let declaredListBounded = false;
  if (label) {
    const from = label.index + label[0].length;
    /* Stop at the next section instead of reading a fixed span into whatever
       follows. Acko puts "What's not covered" directly after the add-on list,
       and without a terminator every exclusion in it arrives as an
       unrecognised add-on. Splitting on runs of whitespace as well as commas is
       what reads a column layout once the PDF is flattened. */
    const rest = masked.slice(from, from + DECLARED_LIST_SPAN);
    const stop = DECLARED_LIST_END.exec(rest);
    const window = stop ? rest.slice(0, stop.index) : rest;
    /* Split KEEPING the separators, so every token's offset in the window is
       exact. The offset is the whole point: it is how we tell "the list ended"
       from "our window ended". */
    let cursor = 0;
    let lastHitEnd = 0;
    for (const piece of window.split(/([,\n]|\s{3,})/)) {
      const t = piece.trim();
      // The separators come back as pieces of their own; a bare comma is not
      // an unrecognised cover.
      if (/[a-z0-9]/i.test(t)) {
        const hits = matchEntries(t);
        const others = matchOther(t);
        if (hits.length || others.length) {
          for (const hit of hits) declared.set(hit.id, t.slice(0, 70));
          for (const o of others) if (!declaredOther.has(o.id)) declaredOther.set(o.id, t.slice(0, 70));
          lastHitEnd = cursor + piece.length;
        } else {
          unrecognisedDeclared.push(t.slice(0, 50));
        }
      }
      cursor += piece.length;
    }
    /* Three ways to know the list is whole: a terminator was found, the
       document ended inside our span, or there is clear space after the last
       cover we recognised. Otherwise it may have been cut off mid-list and
       absence cannot be claimed from it. */
    declaredListBounded =
      !!stop ||
      masked.length <= from + DECLARED_LIST_SPAN ||
      window.length - lastHitEnd >= DECLARED_LIST_TAIL_MARGIN;

    /* Rows that carry a registration number are followed over the page break.
       A real Go Digit policy listed four covers on page 1 and two on page 2,
       and the two were published as "Not on this policy". A row we cannot name,
       or no sight of the end, means the list proves nothing absent. */
    LIST_ROW_WITH_UIN.lastIndex = 0;
    if (LIST_ROW_WITH_UIN.test(window)) {
      const far = masked.slice(from, from + LIST_WITH_UIN_SPAN);
      const end = DECLARED_LIST_END.exec(far);
      const rows = end ? far.slice(0, end.index) : far;
      let unknownRow = false;
      LIST_ROW_WITH_UIN.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = LIST_ROW_WITH_UIN.exec(rows)) !== null) {
        const name = m[1].replace(/^[\s\S]*\bUIN\b[\s:|]*/, "").trim();
        const hits = matchEntries(name);
        const others = matchOther(name);
        for (const hit of hits) if (!declared.has(hit.id)) declared.set(hit.id, name.slice(0, 70));
        for (const o of others) if (!declaredOther.has(o.id)) declaredOther.set(o.id, name.slice(0, 70));
        if (!hits.length && !others.length) unknownRow = true;
      }
      declaredListBounded = !!end && !unknownRow;
    }
  }

  /* Channel 1b: a table that answers Yes or No beside each add-on. "Yes" on a
     cover we do not know is still a cover the customer bought, so it is shown
     under its printed name, and the list then proves nothing absent: the name
     we did not recognise could be one of ours in other words. */
  const refused = new Map<string, string>();
  const listedOther: string[] = [];
  let optedHeading = "";
  let optedProves = false;
  const opted = OPTED_TABLE.exec(masked);
  if (opted) {
    optedHeading = opted[1].trim().replace(/\s+/g, " ");
    const rest = masked.slice(opted.index + opted[0].length).slice(0, DECLARED_LIST_SPAN);
    const stop = OPTED_TABLE_END.exec(rest);
    const rows = stop ? rest.slice(0, stop.index) : rest;
    let known = 0;
    OPTED_ROW.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = OPTED_ROW.exec(rows)) !== null) {
      const name = m[1].trim().split(/\s{2,}/)[0].slice(0, 70);
      const hits = matchEntries(name);
      const others = matchOther(name);
      if (m[2] === "No") {
        for (const hit of hits) refused.set(hit.id, name);
        continue;
      }
      for (const hit of hits) declared.set(hit.id, name);
      for (const o of others) if (!declaredOther.has(o.id)) declaredOther.set(o.id, name);
      if (hits.length + others.length) known++;
      else listedOther.push(name);
    }
    optedProves = !!stop && known > 0 && listedOther.length === 0;
  }

  /* Channel 2: priced lines. Scoped to the own-damage block, or the product's
     own UIN in the page footer masquerades as an add-on line. */
  const start = OD_BLOCK_START.exec(masked);
  const pricedLines: PricedLine[] = [];
  if (start) {
    const endRe = new RegExp(OD_BLOCK_END.source, "i");
    const after = masked.slice(start.index);
    const endHit = endRe.exec(after.slice(1));
    const block = after.slice(0, endHit ? endHit.index + 1 : 1200);

    UIN.lastIndex = 0;
    let m: RegExpExecArray | null;
    // Parked just past the previous line's amount, so a name lookback cannot
    // swallow it and read "128.7 Roadside Assistance Cover".
    let cursor = 0;
    while ((m = UIN.exec(block)) !== null) {
      const name = block
        .slice(Math.max(cursor, m.index - 70), m.index)
        // [\s\S] rather than the `s` flag: this module is compiled by the
        // frontend too, and its target predates dotAll.
        .replace(/^[\s\S]*?ADD:/, "")
        // HDFC ERGO sets the liability column between the rows, so the lookback
        // holds "Net Liability Premium (b)   3350  Tyre Secure For ...".
        .replace(/^[\s\S]*\d\s{2,}(?=[A-Za-z])/, "")
        .replace(/^[\s\d.,)-]+/, "")
        .replace(/[(\s]+$/, "")
        .trim();
      const afterUin = m.index + m[0].length;
      const rest = block.slice(afterUin, afterUin + 60);
      const skip = /^\s*(?:\([^)]*\)\s*)*/.exec(rest)?.[0].length ?? 0;
      const amount = /^\s*(-?[\d,]+(?:\.\d+)?)/.exec(rest.slice(skip));
      cursor = amount ? afterUin + skip + amount[0].length : afterUin;
      if (amount && name) {
        pricedLines.push({ name, uin: m[1], amount: toNumber(amount[1]) });
      }
    }
  }

  /* Channel 2b: an add-on section of its own (Tata AIG). Bounded by the
     insurer's own total, so nothing past it is read as a cover. */
  let addOnTotal: number | null = null;
  const sectionStart = ADDON_SECTION_START.exec(masked);
  if (sectionStart) {
    const after = masked.slice(sectionStart.index);
    const endHit = ADDON_SECTION_END.exec(after);
    if (endHit) {
      addOnTotal = toNumber(endHit[1]);
      const section = after.slice(0, endHit.index);
      ADDON_SECTION_LINE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = ADDON_SECTION_LINE.exec(section)) !== null) {
        const name = m[1].replace(/\s+/g, " ").trim();
        // A cover code (TA24), not an IRDAI UIN, so it is not stored as one.
        if (name) pricedLines.push({ name, uin: null, amount: toNumber(m[3]) });
      }
      const roadside = TATA_ROADSIDE.exec(masked);
      if (roadside) pricedLines.push({ name: roadside[1].replace(/\s+/g, " "), uin: null, amount: toNumber(roadside[2]) });
    }
  }

  /* Channel 2b, numbered (Zuno). When the rows add up to the printed sum the
     list is whole, so what it leaves out was not bought. */
  let numberedHeading = "";
  const numbered = NUMBERED_SECTION.exec(masked);
  if (numbered) {
    let sum = 0;
    let unknownRow = false;
    NUMBERED_ROW.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = NUMBERED_ROW.exec(numbered[2])) !== null) {
      const name = m[1].replace(/\s+/g, " ").trim();
      const amount = toNumber(m[2]);
      sum += amount;
      pricedLines.push({ name, uin: null, amount });
      if (!matchEntries(name).length && !matchOther(name).length) { unknownRow = true; listedOther.push(name); }
    }
    addOnTotal = toNumber(numbered[3]);
    if (sum > 0 && !unknownRow && Math.abs(sum - addOnTotal) < 1) numberedHeading = numbered[1].replace(/\s+/g, " ");
  }

  /* Channel 3: arithmetic. Total own-damage premium minus basic own-damage
     premium is what was spent on add-ons. Zero is a PROOF that none exist,
     which is a different and much stronger statement than "not found". */
  const basic = readBasicOd(masked);
  const totalM = TOTAL_OD.exec(masked);
  const round = (n: number) => Math.round(n * 100) / 100;
  const arithmetic =
    basic && totalM
      ? {
          basicOd: basic.amount,
          totalOd: toNumber(totalM[1]),
          headroom: round(toNumber(totalM[1]) - basic.amount),
        }
      : null;

  /* Channel 2c: priced rows with no registration number, between the basic
     premium and the total. A cover already priced above is not added again. */
  const premiumRows = basic
    ? masked.slice(basic.end, totalM && totalM.index > basic.end ? Math.min(totalM.index, basic.end + 900) : basic.end + 900)
    : "";
  if (premiumRows) {
    const pricedIds = new Set(pricedLines.flatMap((p) => [...matchEntries(p.name), ...matchOther(p.name)].map((e) => e.id)));
    PLAIN_PRICED.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = PLAIN_PRICED.exec(premiumRows)) !== null) {
      const name = (m[1].trim().split(/\s{2,}/).pop() ?? "").trim();
      const ids = [...matchEntries(name), ...matchOther(name)].map((e) => e.id);
      if (!ids.length || ids.some((id) => pricedIds.has(id))) continue;
      ids.forEach((id) => pricedIds.add(id));
      pricedLines.push({ name, uin: null, amount: toNumber(m[2]) });
    }
    TABLE_PRICED.lastIndex = 0;
    while ((m = TABLE_PRICED.exec(premiumRows)) !== null) {
      const ids = [...matchEntries(m[1]), ...matchOther(m[1])].map((e) => e.id);
      if (!ids.length || ids.some((id) => pricedIds.has(id))) continue;
      ids.forEach((id) => pricedIds.add(id));
      pricedLines.push({ name: m[1].trim(), uin: null, amount: toNumber(m[2]) });
    }
  }

  /* Channel 2d: names in one column, amounts in the next. The text does not
     say where one name ends, so a cover is ticked without a price. */
  const inColumn = new Map<string, string>();
  const column = PRICED_COLUMN.exec(masked);
  if (column) {
    const amounts = column[2].trim().split(/\s+/).map(toNumber);
    const total = amounts.pop() ?? 0;
    const addsUp = Math.abs(amounts.reduce((a, b) => a + b, 0) - total) < 1;
    if (addsUp && amounts.every((a) => a > 0)) {
      const names = squash(column[1]);
      for (const { entry, keys } of [...normalised, ...otherNormalised]) {
        const at = keys.findIndex((k) => names.includes(k));
        if (at >= 0) inColumn.set(entry.id, entry.aliases[at]);
      }
    }
  }

  /* Completeness. If the named lines plus the no-claim-bonus deduction do not
     account for the headroom, the catalog has a hole, and the card can say so
     instead of quietly showing a short list. */
  let reconciliation: AddOnScan["reconciliation"] = null;
  if (arithmetic && arithmetic.headroom !== 0) {
    const named = round(pricedLines.reduce((t, p) => t + p.amount, 0));
    const ncbM = NCB_DEDUCT.exec(policyText);
    const ncbPct = NCB_PERCENT.exec(premiumRows);
    const ncb = ncbM
      ? -Math.abs(toNumber(ncbM[1]))
      : ncbPct
      ? -round((arithmetic.basicOd * Number(ncbPct[1])) / 100)
      : 0;
    reconciliation = { named, ncb, unexplained: round(arithmetic.headroom - named - ncb) };
  }

  /* OCR text proves nothing absent. One misread digit in the premium table
     turns a real headroom into zero, and a dropped line shortens a declared
     list, and either would publish "Not on this policy" for a cover the
     customer paid for. Presence still counts: a cover OCR read by name is
     there. */
  const fromScan = !!opts.fromScan;
  if (addOnTotal === null) {
    const stated = STATED_ADDON_TOTAL.exec(masked);
    if (stated) addOnTotal = toNumber(stated[1]);
  }
  /* A printed add-on total of zero is the same proof as a zero headroom, with
     the same limit (an add-on bundled at zero rupees leaves no trace), so it
     is only taken when no priced add-on line was read either. */
  const statedZero = addOnTotal === 0 && pricedLines.length === 0;
  const nothingPriced = !pricedLines.some((p) => p.amount > 0) && inColumn.size === 0;
  const provenEmpty = !fromScan && ((arithmetic !== null && arithmetic.headroom === 0 && nothingPriced) || statedZero);

  /* A declared list is an ENUMERATION, not a hint.
     When the insurer prints its own heading ("Add-on Covers Opted", "Addons
     Selected") and we recognised at least one cover under it, the covers that
     are NOT in that list were not bought. That is the insurer's own statement
     about its own policy, and it is the same standard of proof the arithmetic
     channel uses.

     Reading it as merely "not found" is what let a real Acko policy holding one
     add-on publish 100 out of 100: Acko prints no own-damage premium table, so
     `provenEmpty` was false, and eight covers the insurer had implicitly ruled
     out were filed as unreadable and dropped out of the score's denominator.

     The guard is `declared.size > 0`. A heading that matched but yielded
     nothing we recognised means we did not actually read the list, and proving
     absence from a list we could not parse would be a fabrication. */
  const declaredHeading = numberedHeading || (label ? label[0].trim().replace(/\s+/g, " ") : optedHeading);
  /* Bounded is the third condition and it is not optional. A heading that
     matched but yielded nothing we recognised means we never read the list; a
     list whose end we could not see means we may have read only part of it.
     Absence may be claimed from neither. */
  /* A list made only of known covers outside the catalog was still READ: every
     name in it was recognised, so what it leaves out was not bought. */
  const declaredListProves =
    !fromScan &&
    (opted ? optedProves : numbered ? numberedHeading !== "" : !!label && declared.size + declaredOther.size > 0 && declaredListBounded);

  /* Outside-catalog covers, from the declared list or a priced line. A priced
     line wins for evidence because it carries the amount; a cover priced at
     zero is still shown when the insurer lists it as opted (Tata includes glass
     repair at ₹0), and dropped when nothing but a zero line names it. */
  const otherCovers: AddOnFinding[] = [];
  for (const entry of OTHER_COVERS) {
    const priced = pricedLines.find((p) => matchOther(p.name).some((e) => e.id === entry.id)) ?? null;
    const declaredAs = declaredOther.get(entry.id) ?? null;
    const paid = !!priced && priced.amount > 0;
    const columnAs = inColumn.get(entry.id) ?? null;
    if (!paid && !declaredAs && !columnAs) continue;
    otherCovers.push({
      id: entry.id,
      label: entry.label,
      state: "present",
      evidence: priced
        ? priced.uin ? `${priced.name} (${priced.uin})` : priced.name
        : declaredAs
        ? `Listed by the insurer as opted: "${declaredAs}"`
        : `Priced in the own damage table: "${columnAs}"`,
      amount: priced ? priced.amount : null,
    });
  }
  listedOther.forEach((name, i) =>
    otherCovers.push({
      id: `listed_${i + 1}`,
      label: name,
      state: "present",
      evidence: `Listed by the insurer as opted: "${name}"`,
      amount: null,
    }),
  );

  const findings: AddOnFinding[] = catalog.map((entry) => {
    const declaredAs = declared.get(entry.id) ?? null;
    /* A priced line counts for every cover it names. The rupee figure does
       not: one amount sits beside one line, so when a line names two covers
       there is no honest way to split it and the tick carries no price rather
       than the same figure printed twice. */
    const pricedHit = pricedLines.find((p) => matchEntries(p.name).some((e) => e.id === entry.id)) ?? null;
    const priced =
      pricedHit && matchEntries(pricedHit.name).length > 1
        ? { ...pricedHit, amount: null as number | null }
        : pricedHit;

    // A cover priced at or below zero was not bought at that price: it is a
    // bundled freebie or a discount scheme, never a paid tick on its own.
    if (priced && typeof priced.amount === "number" && priced.amount > 0) {
      return {
        id: entry.id,
        label: entry.label,
        state: "present",
        evidence: priced.uin ? `${priced.name} (${priced.uin})` : priced.name,
        amount: priced.amount,
      };
    }
    if (declaredAs) {
      return {
        id: entry.id,
        label: entry.label,
        state: "present",
        evidence: `Listed by the insurer as opted: "${declaredAs}"`,
        amount: priced?.amount ?? null,
      };
    }
    if (inColumn.has(entry.id)) {
      return {
        id: entry.id,
        label: entry.label,
        state: "present",
        evidence: `Priced in the own damage table: "${inColumn.get(entry.id)}"`,
        amount: null,
      };
    }
    if (!fromScan && refused.has(entry.id)) {
      return {
        id: entry.id,
        label: entry.label,
        state: "absent_proven",
        evidence: `The insurer prints "No" beside "${refused.get(entry.id)}"`,
        amount: null,
      };
    }
    if (priced) {
      return {
        id: entry.id,
        label: entry.label,
        state: "check_manually",
        evidence: `${priced.name} appears at ${priced.amount}, which does not show it was bought`,
        amount: priced.amount,
      };
    }
    /* Absence needs a proof, from one of two channels.

       Arithmetic: only a ZERO headroom proves it. A fully reconciled non-zero
       headroom does NOT, because an add-on bundled at zero rupees leaves no
       trace in the arithmetic (the Royal Sundaram document carries one:
       "Smart Use ... 0").

       Declared list: the insurer enumerated what was opted and this is not in
       it. */
    if (provenEmpty) {
      return {
        id: entry.id,
        label: entry.label,
        state: "absent_proven",
        evidence:
          arithmetic && arithmetic.headroom === 0
            ? `Own damage premium is ${arithmetic.totalOd} against a basic of ${arithmetic.basicOd}, so no add-on premium was paid`
            : "The insurer prints a total add-on premium of 0, so no add-on premium was paid",
        amount: null,
      };
    }
    if (declaredListProves) {
      return {
        id: entry.id,
        label: entry.label,
        state: "absent_proven",
        evidence: `Not in the list the insurer prints under "${declaredHeading}"`,
        amount: null,
      };
    }
    return { id: entry.id, label: entry.label, state: "not_found", evidence: null, amount: null };
  });

  return {
    version: 1,
    vehicleClass,
    scannedAt: new Date().toISOString().slice(0, 10),
    declaredListFound: !!label || !!opted || numberedHeading !== "",
    pricedLines,
    arithmetic,
    reconciliation,
    findings,
    present: findings.filter((f) => f.state === "present").length,
    applicable: catalog.length,
    unrecognisedDeclared,
    otherCovers,
    addOnTotal,
    ...(fromScan ? { readFromScan: true } : {}),
  };
}
