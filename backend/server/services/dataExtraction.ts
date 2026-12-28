/**
 * Lightweight OCR/data-entry extraction for non-health insurance types.
 * Reuses the same Gemini model as the audit pipeline, but performs ONE cheap
 * call that only reads the flat fields defined in extractionFields.ts.
 * No scoring, no forensic audit.
 */

import { AIService } from "./aiService";
import { holderFromDataEntry, type HolderDetails } from "../../../shared/holderDetails";
import { AI_CONFIG } from "../config/ai_config";
import type { GeminiCallMeta } from "./geminiUsage";
import {
  EXTRACTION_FIELDS,
  buildExtractionPrompt,
  isDataEntryType,
  type FieldType,
} from "./extractionFields";
import { detectMotorAddOns, ADD_ON_FINDINGS_KEY } from "../../../shared/motorAddOns";
import { valuationDateIso } from "../../../shared/policyNumbers";
import { EDITED_KEY } from "./policyValueStore";
import { NO_DETAILS_MESSAGE, parseReply, readField, readsWithCare } from "../../../shared/readValues";
import { labelsNotInText, NOT_PRINTED_KEY } from "../../../shared/readFlags";
import { DOUBTS_KEY, doubtsFromText } from "../../../shared/textCheck";
import { checkFieldSources, coerceLegacy, fillNextPremiumDate } from "./extractionEvidence";

export interface ExtractionResult {
  status: "completed" | "failed";
  data?: Record<string, any>;
  /** Life/term only: the customer's DOB / mobile / email, read but never put in `data`.
   *  Only the advisor data-entry and analyze routes store it (clients.holder_details). */
  holder?: HolderDetails | null;
  error?: string;
}

export async function extractStructuredData(
  policyText: string,
  type: string,
  usageMeta?: Partial<GeminiCallMeta>,
  /** fromScan: the text came from OCR. Labelled on the record, and the add-on
   *  checklist proves nothing absent from it, unless visionPages says Gemini
   *  copied out the add-on and premium pages (see policyDocs/scanVision). */
  opts?: { fromScan?: boolean; visionPages?: number[] }
): Promise<ExtractionResult> {
  if (!policyText.trim()) {
    return { status: "failed", error: "No text extracted from file" };
  }
  if (!isDataEntryType(type)) {
    return { status: "failed", error: `Unsupported data-entry type: ${type}` };
  }

  const fields = EXTRACTION_FIELDS[type];
  const prompt = buildExtractionPrompt(type);

  let rawText: string;
  try {
    rawText = await AIService.generateContent(prompt, policyText, AI_CONFIG.model, {
      feature: "data_entry",
      ...usageMeta,
    });
  } catch (err: any) {
    return { status: "failed", error: err?.message || "AI extraction failed" };
  }

  // Motor, term and life read values through shared/readValues. The other lines
  // keep their previous reading until they are changed on their own.
  const careful = readsWithCare(type);

  let parsed: any;
  if (careful) {
    parsed = parseReply(rawText);
    if (!parsed) return { status: "failed", error: "Invalid AI response format — JSON parse failed" };
  } else {
    const cleaned = rawText.replace(/```json|```/g, "").trim();
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      return { status: "failed", error: "Invalid AI response format — JSON parse failed" };
    }
    if (!parsed || typeof parsed !== "object") {
      return { status: "failed", error: "AI response was not a JSON object" };
    }
  }

  // Keep only known keys, coerce to the declared type, default missing to null.
  // A value we cannot read is null, with the document's own words kept under
  // `_unparsed` for the advisor to correct on the form.
  const data: Record<string, any> = {};
  const unparsed: Record<string, string> = {};
  for (const f of fields) {
    const c = careful
      ? readField(f.key, f.type as FieldType, parsed[f.key])
      : coerceLegacy(parsed[f.key], f.type as FieldType);
    data[f.key] = c.value;
    if (c.unparsed !== null) unparsed[f.key] = c.unparsed;
  }
  if (careful) {
    // Not one detail found is a failed read, so every caller gives the check back.
    if (fields.every((f) => f.type === "json" || data[f.key] === null)) {
      return { status: "failed", error: NO_DETAILS_MESSAGE };
    }
    // From here on the save endpoint notes each field the advisor changes, so a
    // later re-read can keep it (policyValueStore.mergeReread).
    data[EDITED_KEY] = [];
  }
  if (Object.keys(unparsed).length) data._unparsed = unparsed;

  // Life and term: check each source excerpt against the text, and label the
  // next premium date as stated or scheduled. Never a statement about payment.
  if ("field_sources" in data) {
    data.field_sources = checkFieldSources(data, policyText, new Set(fields.map((f) => f.key)));
  }
  fillNextPremiumDate(data, valuationDateIso());

  /* The add-on checklist is read from the same text, in code, with no second
     model call and no extra cost. It is deliberately NOT an extraction field:
     the review form renders every field as a text input, and a text input
     would stringify this object and destroy it on the next save.

     Wrapped because a detector fault must never cost the agent their data
     entry. A missing checklist is a missing card; a thrown error is a policy
     that failed to import. */
  if (type === "motor") {
    try {
      const scan = detectMotorAddOns(policyText, { fromScan: !!opts?.fromScan && !opts?.visionPages?.length });
      if (scan) data[ADD_ON_FINDINGS_KEY] = scan;
    } catch (err: any) {
      console.warn("[add-ons] detection failed, continuing without it:", err?.message);
    }
  }

  // Required, blank, and its label is nowhere in the text: "Not printed in document".
  if (careful) {
    const absent = labelsNotInText(type, data, policyText);
    if (absent.length) data[NOT_PRINTED_KEY] = absent;
    // The second look: which values the document's own text does not bear out.
    const doubts = doubtsFromText(type, data, policyText);
    if (Object.keys(doubts).length) data[DOUBTS_KEY] = doubts;
  }

  if (opts?.fromScan) data.read_from_scan = true;

  // Never stored in `data`: the four keys are not in `fields`, so the loop above dropped them.
  let holder: HolderDetails | null = null;
  if (type === "life" || type === "term") {
    try {
      holder = holderFromDataEntry(parsed, policyText, data);
    } catch (err: any) {
      console.warn("[holder] read failed, continuing without it:", err?.message);
    }
  }

  return { status: "completed", data, holder };
}
