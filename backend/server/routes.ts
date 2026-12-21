import type { Express } from "express";
import type { Server } from "http";
import multer from "multer";
import fs from "fs";
import crypto from "crypto";
import dns from "dns";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { MASTER_AUDIT_PROMPT, PROMPT_VERSION } from "./promptTemplate";
import { POLICY_EXTRACTION_PROMPT } from "./policyExtractionPrompt";
import { AIService } from "./services/aiService";
import { runAnalysisPipeline, type CompanionDoc, type CompanionKind } from "./services/analysisPipeline";
import { extractStructuredData } from "./services/dataExtraction";
import {
  isDataEntryType,
  deriveSharedColumns,
  isSupportedInsuranceType,
  SUPPORTED_INSURANCE_TYPES,
} from "./services/extractionFields";
import { changeInsuranceType, loadPolicyValueRows, saveExtractedData } from "./services/policyValueStore";
import { extractWordingProfile, hashText } from "./services/wordingCompare";
import { logGeminiUsage, extractUsage, hashActor } from "./services/geminiUsage";
import { buildComparison, compareMany, type WordingProfile } from "./types/wordingProfile";
import { filterHospitalNetwork, getHospital, getHospitalSamples, getNetworkMeta, HOSPITAL_KINDS, isKnownInsurer, isKnownPlace, nearestPincode, searchHospitals, type HospitalKind } from "./data/insurance_networks/filter_engine";
import { saveHolderAndLink } from "./services/customerLink";
import { shareDetails } from "../../shared/dataEntryShare";
import { AGENT_TABLES, INDIVIDUAL_TABLES, ownsStoragePath, selectForTable, type OwnedTable } from "./services/accountData";
import { estimateZipBytes, exportReadme, planExportFiles } from "./services/accountExport";
import { createZipWriter } from "./services/zipStream";
import { companionUrls, listFolder } from "./services/storageWalk";
import { auditShareBody, publicReportBody } from "./services/shareReport";
import { scoreFromExtractedData } from "../../shared/motorScore";
import { ADD_ON_FINDINGS_KEY } from "../../shared/motorAddOns";
import { unworkedPushedLeadIds, deleteLeads } from "./services/connectRequests";
import { shouldShowAdvisorPrompt, isAdvisorPromptAnswer, cleanConnectSource } from "../../shared/advisorPrompt";
import { createClient } from "@supabase/supabase-js";
import nodemailer from "nodemailer";
import { pool } from "./lib/db";
import { ingestPolicyDocument } from "./services/policyDocs/ingest";
import { acquireText } from "./services/policyDocs/textLayer";
import { tesseractOcr } from "./services/policyDocs/ocr";
import { isMotorText, pickVisionPages, transcribePages } from "./services/policyDocs/scanVision";
import { confirmMany, getDocumentRules, resolveFlag, reviewFact, StoreError, type DbTx } from "./services/policyDocStore";
import { isPersonalEmail } from "./lib/personalEmail";
import { sendMail } from "./lib/mailer";
import { registerTeamRoutes } from "./teamRoutes";
import { registerLicRoutes } from "./licRoutes";
import { registerLicBondRoutes } from "./licBondRoutes";
import { mountWhatsapp, whatsappBotAuth } from "./whatsapp"; // WHATSAPP-PLUGIN
import { registerAccountDeletionRoutes } from "./services/accountDeletion";
import { registerPlanRecommendRoutes } from "./services/planRecommend";
import { registerPaymentRoutes } from "./services/payments";
import { log } from "./lib/logger";
import { isLimitedFree, NEEDS_UPGRADE } from "./lib/entitlement";
import { registerBookRoutes } from "./services/bookRoutes";
import { registerBrokerRoutes } from "./services/brokerRoutes";
import { registerCommissionRoutes } from "./services/commissionRoutes";
import { brokerAccess } from "./lib/brokerFeature";
import { brokerUsable, readBrokerChoice, type BrokerChoice } from "./services/brokerStore";

/* ---------- SUPABASE ADMIN CLIENT ---------- */

const SUPABASE_URL = process.env.SUPABASE_URL || "https://khxbabotbvnyjwvqtumt.supabase.co";
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_SERVICE_KEY) {
  throw new Error("SUPABASE_SERVICE_ROLE_KEY is required but was not provided");
}

const supabaseAdmin = createClient(
  SUPABASE_URL,
  SUPABASE_SERVICE_KEY
);

// A second client on the ANON key, used only to verify a password on behalf of
// someone logging in with their mobile number. The service-role client cannot do
// this: it bypasses auth entirely and has no "is this password correct" call, so
// using it would mean trusting the caller's word about who they are.
//
// No session is persisted and nothing is refreshed — this client exists to
// exchange one password for one session and then forget it.
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
const supabaseAuth = SUPABASE_ANON_KEY
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  : null;

/* ---------- DB POOL (shared, see ./lib/db) ---------- */

pool.query("SELECT 1")
  .then(() => log.info("db connected"))
  .catch((err) => console.error("❌ DB connection failed:", err.message));

/* ---------- MULTER ---------- */

const upload = multer({
  dest: "uploads/",
  limits: { fileSize: 25 * 1024 * 1024 },
});

// Supabase Storage bucket where original uploaded policy PDFs are kept,
// so they can be downloaded later (and re-analyzed without re-uploading).
const PDF_BUCKET = "policy-pdfs";

/* The storage object behind a stored pdf_url, but only if it is the caller's own: in
   PDF_BUCKET and under "<accountId>/", which is how every upload path is built. pdf_url is
   a column the account can write (directly or through older routes), and these reads and
   deletes run on the service role, so trusting it let one account read or remove any file
   in storage. Returns null for anything else; callers treat that as "no stored document". */
function ownedStorageObject(pdfUrl: unknown, accountId: string): { bucket: string; path: string } | null {
  if (typeof pdfUrl !== "string") return null;
  const m = pdfUrl.match(/\/storage\/v1\/object\/(?:sign|public)\/(.+?)(?:\?|$)/);
  if (!m) return null;
  const [bucket, ...rest] = m[1].split("/");
  const path = rest.join("/");
  if (bucket !== PDF_BUCKET || !ownsStoragePath(path, accountId)) {
    log.warn("storage_path_refused", { accountId, bucket });
    return null;
  }
  return { bucket, path };
}

/* Every stored file one policy row points at: its PDF and each extra cover,
   ownership-checked like every other read. Used by the policy deletes so a
   file whose name does not follow "<clientId>.<ext>" still goes with the row. */
async function policyFileKeys(agentId: string, clientId: string): Promise<string[]> {
  const r = await pool.query(
    "SELECT pdf_url, report_data->'__companions' AS companions FROM clients WHERE id = $1 AND agent_id = $2",
    [clientId, agentId]
  );
  const row = r.rows[0];
  if (!row) return [];
  const keys = new Set<string>();
  for (const url of [row.pdf_url, ...companionUrls({ __companions: row.companions })]) {
    const owned = ownedStorageObject(url, agentId);
    if (owned) keys.add(owned.path);
  }
  return [...keys];
}

/* The document-rules store needs real transactions (a per-policy lock, then
   inserts). One pooled client per transaction; always released. */
const docDb: DbTx = {
  query: (text, params) => pool.query(text, params as any[]),
  transaction: async (fn) => {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const out = await fn({ query: (t, ps) => c.query(t, ps as any[]) });
      await c.query("COMMIT");
      return out;
    } catch (e) {
      await c.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  },
};

/* Life and term PDFs also go through the deterministic policy-terms reader
   (services/policyDocs). It starts on its own and never waits for, or is fed
   by, the model extraction on the same upload. */
function startPolicyDocumentRead(agentId: string, clientId: string, insuranceType: string, mimetype: string | undefined, filePath: string) {
  if (insuranceType !== "life" && insuranceType !== "term") return;
  if (!(mimetype || "").includes("pdf")) return;
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(fs.readFileSync(filePath));
  } catch {
    return;
  }
  void ingestPolicyDocument(docDb, agentId, clientId, bytes, `${PDF_BUCKET}/${agentId}/${clientId}.pdf`).catch((e: any) =>
    log.warn("policy_document_read_failed", { clientId, message: e?.message })
  );
}

/**
 * Remove `__internal` before a stored report leaves the server.
 *
 * `__internal.policyText` is the entire source document — roughly 55k characters
 * carrying the policyholder's phone, address, DOB, nominee details and medical
 * declaration. It was persisted into report_data and handed out verbatim by the
 * PUBLIC share endpoint, so any recipient of a share link could read all of it.
 * The pipeline no longer attaches it, but every report analysed before that
 * change still has it in the database, so strip on the way out as well.
 *
 * Nothing on the client reads `__internal`, so this is applied to authenticated
 * responses too rather than only the public ones.
 */
/**
 * Record where a plan name came from, and park the guess where it cannot be
 * mistaken for a reading.
 *
 * `clients.policy_name` now holds only names found in the policy document. When
 * the pipeline could not read one, the best guess lands in
 * `policy_name_suggested` instead, is shown to the advisor as a suggestion, and
 * becomes the policy's name only if they accept it. See migration 021.
 */
async function recordPlanProvenance(
  clientId: string,
  metadata: any,
): Promise<void> {
  const verified = !!metadata?.planNameVerified;
  const candidate = metadata?.planName ?? null;
  try {
    await pool.query(
      `UPDATE clients
          SET policy_name_suggested = $1,
              policy_name_source    = $2
        WHERE id = $3`,
      [verified ? null : candidate, metadata?.planSource ?? null, clientId],
    );
  } catch (err: any) {
    // Provenance is a nicety; never fail a completed analysis over it.
    console.error(`[plan provenance ${clientId}]`, err?.message);
  }
}

/** Only a photo in our own public storage is handed to a browser to fetch. */
const OWN_PUBLIC_PHOTO = /^https:\/\/[a-z0-9]+\.supabase\.co\/storage\/v1\/object\/public\//i;

/**
 * The advisor's letterhead for a PDF opened from a share link (founder decision
 * 2026-11-28: advisor name and photo on top, IndSure only in the footer).
 * Name: My Page display name, else the account name. Never the phone, email or
 * slug. A separate query on purpose: any failure here returns null, which prints
 * today's IndSure document, so it can never break a live share link.
 */
async function advisorLetterhead(agentId: unknown): Promise<{ name: string; photo_url: string | null } | null> {
  if (typeof agentId !== "string" || !agentId) return null;
  try {
    const r = await pool.query(
      `SELECT COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(a.full_name), ''), NULLIF(btrim(a.name), '')) AS name,
              p.photo_url AS photo_url
         FROM agents a
         LEFT JOIN agent_pages p ON p.agent_id = a.id
        WHERE a.id = $1
        LIMIT 1`,
      [agentId]
    );
    const row = r.rows[0];
    if (!row?.name) return null;
    const photo = typeof row.photo_url === "string" && OWN_PUBLIC_PHOTO.test(row.photo_url) ? row.photo_url : null;
    return { name: String(row.name).slice(0, 60), photo_url: photo };
  } catch (err: any) {
    console.error("[advisor letterhead]", err?.message);
    return null;
  }
}

/* Owner routes only: it keeps __companions (file names, signed storage links).
   Anything a link holder receives goes through services/shareReport.ts instead. */
function stripInternal<T>(reportData: T): T {
  if (!reportData || typeof reportData !== "object") return reportData;
  const { __internal, ...rest } = reportData as Record<string, unknown>;
  return rest as T;
}

/* ---------- PDF RENDER CONCURRENCY CAP ---------- */

// Headless Chromium is heavy. This unauthenticated endpoint must never be able
// to launch an unbounded number of browsers (memory/CPU DoS). We allow at most
// MAX_CONCURRENT_PDF_RENDERS in flight at once; anything beyond that is rejected
// with 429 BEFORE a browser is launched. The counter is decremented in a
// `finally` on the render path so a thrown/hung render can't leak a slot.
const MAX_CONCURRENT_PDF_RENDERS = 2;
let activePdfRenders = 0;

/* ---------- PER-ROUTE RATE LIMITERS ---------- */

// Strict limiter for the unauthenticated headless-browser PDF endpoint: at most
// 10 renders / 10 minutes / IP, on top of the global limiter.
const pdfRateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many PDF requests. Please wait a few minutes and try again." },
});

// Consumer uploads (/api/me/analyze). Runs AFTER the sign-in check, so it counts per
// account: one IP is often shared by a whole family, an office, or every Jio phone
// behind the same carrier NAT, and a per-IP cap let strangers use up each other's
// uploads. Gemini spend is already capped per account by checkIndividualQuota; this
// only stops one account from hammering the queue. Refusals (quota used, bad file,
// errors) are not counted, so a retry never locks the person out.
const consumerAnalyzeRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  skipFailedRequests: true,
  keyGenerator: (req: any) => (req.authUserId ? `user:${req.authUserId}` : ipKeyGenerator(req.ip || "")),
  message: { error: "You have uploaded a lot in a short time. Please wait 15 minutes and try again." },
});

// The two signup-handoff routes each get their own per-IP counter, so the signup
// steps never eat into the upload allowance. Failed tries still count here on
// purpose: both routes take an upload token, and a free retry is a free guess.
const attachEmailRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many tries. Please wait a few minutes and try again." },
});
const claimUploadRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many tries. Please wait a few minutes and try again." },
});

// Saving a calculation to an account. Its own bucket, so pressing "Check My
// Existing Policy" a few times cannot use up the upload-claim allowance.
const calcClaimRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many tries. Please wait a few minutes and try again." },
});

// Pre-signup uploads. Tighter than the authenticated limiter because there is
// no account behind the request: this endpoint is a writable bucket exposed to
// anyone who finds it, so the cap is per-IP and low. It costs no Gemini spend,
// only storage, and the hourly sweep reclaims whatever is never claimed.
const pendingUploadRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many uploads. Please try again in an hour." },
});

// Anonymous uploads are capped well below the authenticated 25MB: a stranger
// should not be able to park 25MB at a time in the bucket.
const PENDING_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
const PENDING_UPLOAD_TTL_HOURS = 24;
const PENDING_PREFIX = "pending";

// Most pre-signup uploads are never claimed — that is inherent to a funnel, so
// the majority of what this stores is destined for deletion. It is also the
// least-consented data we hold (see migrations/014), which makes the sweep a
// privacy control, not just housekeeping.
//
// Objects are removed BEFORE their rows: remove() on an already-gone object is
// a no-op, so a crash mid-sweep costs a retry next hour rather than orphaning a
// file that no row points at any more.
async function sweepExpiredPendingUploads() {
  try {
    const { rows } = await pool.query(
      `SELECT id, storage_path FROM pending_uploads
        WHERE claimed_by IS NULL AND expires_at < now()
        LIMIT 500`
    );
    if (rows.length === 0) return;

    const paths = rows.map((r: any) => r.storage_path);
    const { error } = await supabaseAdmin.storage.from(PDF_BUCKET).remove(paths);
    if (error) {
      console.error("[pending uploads] object sweep failed:", error.message);
      return; // leave the rows; next run retries the pair together
    }

    await pool.query("DELETE FROM pending_uploads WHERE id = ANY($1::uuid[])", [
      rows.map((r: any) => r.id),
    ]);
    log.info("pending uploads swept", { count: paths.length });
  } catch (err: any) {
    console.error("[pending uploads] sweep error:", err?.message || err);
  }
}

void sweepExpiredPendingUploads();
setInterval(sweepExpiredPendingUploads, 60 * 60 * 1000);

// ── CLAIM DOCUMENT INCINERATION ──────────────────────────────────────────────
// The promise the upload screen makes to the customer, kept by a machine.
//
// Claim documents live 30 days from the first upload, extendable once to 60.
// Past purge_at this destroys the bucket objects and the claim_documents rows,
// then stamps claims.documents_purged_at so the UI can say plainly that the
// files are gone. Same ordering as the sweep above and for the same reason:
// objects first, rows second, so a crash costs a retry rather than an orphan.
//
// The CASE RECORD is never touched — insurer, hospital, ailment, amounts,
// dates, the query rounds and the timeline all survive. Once the files are
// gone those columns describe a case, not a person, and they are what the
// advisor's claims track record is built from.
//
// THE ONE EXCEPTION is outcome proof. A settlement letter is what the advisor
// shows future customers, and it also carries a name, a policy number and an
// amount — so it survives only where the customer agreed on the record
// (claims.proof_consent_at). No consent, and it burns with everything else.
async function incinerateExpiredClaimDocuments() {
  try {
    const { rows: claims } = await pool.query(
      // Two kinds of candidate. The ordinary one is a claim past its deadline
      // that has never been purged. The second exists because CLOSING a claim
      // purges its working documents and stamps documents_purged_at while
      // deliberately leaving the insurer's letter — so a claim closed WITHOUT
      // consent still has a letter that must die at purge_at, and keying only
      // on the stamp would let it live forever.
      `SELECT id, proof_consent_at
         FROM claims
        WHERE purge_at IS NOT NULL
          AND purge_at < now()
          AND (
            documents_purged_at IS NULL
            OR (proof_consent_at IS NULL
                AND EXISTS (SELECT 1 FROM claim_documents d WHERE d.claim_id = claims.id))
          )
        LIMIT 200`
    );
    if (claims.length === 0) return;

    for (const claim of claims) {
      // A claim that consented keeps its outcome proof; everything else on it
      // still goes. Without consent the whole set is in scope.
      const { rows: docs } = await pool.query(
        claim.proof_consent_at
          ? `SELECT id, storage_path FROM claim_documents
              WHERE claim_id = $1 AND category IN ('personal','case')`
          : `SELECT id, storage_path FROM claim_documents WHERE claim_id = $1`,
        [claim.id]
      );

      if (docs.length > 0) {
        const paths = docs.map((d: any) => d.storage_path);
        const { error } = await supabaseAdmin.storage.from(PDF_BUCKET).remove(paths);
        if (error) {
          // Leave the rows and the stamp alone; next run retries the pair
          // together. Never stamp purged while files are still standing.
          console.error(`[claims] object purge failed for ${claim.id}:`, error.message);
          continue;
        }
        await pool.query("DELETE FROM claim_documents WHERE id = ANY($1::uuid[])", [
          docs.map((d: any) => d.id),
        ]);
      }

      await pool.query(
        `UPDATE claims
            SET documents_purged_at = COALESCE(documents_purged_at, now()),
                updated_at = now()
          WHERE id = $1`,
        [claim.id]
      );
      await pool.query(
        `INSERT INTO claim_events (claim_id, agent_id, status, note)
         SELECT id, agent_id, 'documents_purged', $2 FROM claims WHERE id = $1`,
        [
          claim.id,
          claim.proof_consent_at
            ? `${docs.length} document(s) deleted. Settlement proof kept with the customer's permission.`
            : `${docs.length} document(s) deleted.`,
        ]
      );
      log.info("claim documents incinerated", { claim: claim.id, count: docs.length });
    }
  } catch (err: any) {
    console.error("[claims] incineration sweep error:", err?.message || err);
  }
}

// Daily. The deadline is a date, not a minute, so hourly would buy nothing.
void incinerateExpiredClaimDocuments();
setInterval(incinerateExpiredClaimDocuments, 24 * 60 * 60 * 1000);

// ── D2C consumer ("individual") metering knobs ───────────────────────────
// Free plan holds one policy per line of business, and does not expire. That
// cap is enforced at ONE server-side choke point (checkIndividualQuota) —
// never duplicated per lane.
//
// TRIAL_DAYS no longer gates anything: it is kept because the admin consumer
// view and /api/me endpoints still report a trial window off trial_started_at,
// which doubles as the signup date.
const TRIAL_DAYS = 30;
const FREE_SLOTS_PER_TYPE = 1;
// Personal (paid) plan: pricing.pf1 "4 health policy checks a year", pricing.pf2 "room for 12
// more policies across term, life and vehicle" (12 on top of the free plan's one per type).
const PAID_HEALTH_CHECKS_PER_YEAR = 4;
const PAID_OTHER_POLICIES = 12 + 3 * FREE_SLOTS_PER_TYPE;
// Checks RUN in the last 12 months, from individual_check_log (migration 030). The slot
// counts above read the policies a person still has, so deleting one and uploading again
// used to buy another paid read for free, without end. These caps cannot be reset that way.
// Free: one check per type a year (enough to re-check the renewed policy each year).
// Personal: the same 15 other-type checks a year as it has slots.
const FREE_CHECKS_PER_TYPE_PER_YEAR = 1;
const PAID_OTHER_CHECKS_PER_YEAR = PAID_OTHER_POLICIES;

async function checksRunThisYear(userId: string, where: "type" | "not_health", insuranceType: string): Promise<number> {
  const r = await pool.query(
    `SELECT count(*)::int AS c FROM individual_check_log
      WHERE user_id = $1 AND created_at > now() - interval '365 days'
        AND ${where === "type" ? "insurance_type = $2" : "insurance_type <> 'health' AND $2::text IS NOT NULL"}`,
    [userId, insuranceType]
  );
  return r.rows[0]?.c ?? 0;
}

// ── Agent OCR (data-entry) metering ──────────────────────────────────────
// Non-health lanes (motor/life/term/travel/property) run a paid Gemini OCR
// call, so they are metered like credits: a per-agent balance you draw down.
// The balance is refilled monthly by plan + billing cycle in refillOcrAllowance
// (index.ts); here we only lazily seed it on first use and consume on success.
const OCR_MONTHLY_ALLOWANCE: Record<string, number> = { free: 20, agent: 50, agency: 50 };
const OCR_BANK_CAP = 600; // annual-billing carryover ceiling (used by the refill job)

function ocrAllowanceFor(plan: string | null | undefined): number {
  return OCR_MONTHLY_ALLOWANCE[(plan || "free").toLowerCase()] ?? OCR_MONTHLY_ALLOWANCE.free;
}

// Ensure an OCR balance row exists, seeding it from the agent's plan allowance
// on first use, and return the current balance. Free rows are seeded once and
// never refilled ("20 in perpetuity"); paid rows are topped up by the monthly
// job. Lazy seeding avoids backfilling every existing agent.
async function ensureOcrBalance(agentId: string): Promise<number> {
  const existing = await pool.query(
    "SELECT balance FROM agent_ocr_credits WHERE agent_id = $1",
    [agentId]
  );
  if (existing.rows.length > 0) return existing.rows[0].balance ?? 0;

  const planRes = await pool.query("SELECT plan FROM agents WHERE id = $1", [agentId]);
  const seed = ocrAllowanceFor(planRes.rows[0]?.plan);
  const period = new Date().toISOString().slice(0, 7); // 'YYYY-MM'
  await pool.query(
    `INSERT INTO agent_ocr_credits (agent_id, balance, total_used, period)
     VALUES ($1, $2, 0, $3)
     ON CONFLICT (agent_id) DO NOTHING`,
    [agentId, seed, period]
  );
  const again = await pool.query(
    "SELECT balance FROM agent_ocr_credits WHERE agent_id = $1",
    [agentId]
  );
  return again.rows[0]?.balance ?? 0;
}

// Draw down one OCR entry on a successful data-entry extraction. GREATEST
// guards against ever going negative on a race.
async function consumeOcr(agentId: string): Promise<void> {
  await pool.query(
    "UPDATE agent_ocr_credits SET balance = GREATEST(balance - 1, 0), total_used = total_used + 1, updated_at = NOW() WHERE agent_id = $1",
    [agentId]
  );
}

/** Content type for a stored upload, from its extension. Photos of paper
 *  policies (webp, heic) were read as PDFs on a re-run and failed. */
function mimeFromExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case "png": return "image/png";
    case "jpg": case "jpeg": return "image/jpeg";
    case "webp": return "image/webp";
    case "heic": return "image/heic";
    case "heif": return "image/heif";
    case "txt": return "text/plain";
    default: return "application/pdf";
  }
}

// ── Reserve-then-refund metering ─────────────────────────────────────────
// A check is spent when the job is ACCEPTED, not when it finishes. Charging on
// success let a batch of 60 uploads all start on a balance of 1, because every
// one passed the balance check before the first finished. The conditional
// UPDATE is the check and the spend in one statement, so two uploads can never
// both take the last check. A job that fails gives its check back.
type MeterTable = "agent_credits" | "agent_ocr_credits";

/** The extension of an uploaded file name, safe to put in a storage path: lower-case
 *  letters and digits, at most 5, else "pdf". A name like "a.pdf/../x" gives "pdf". */
function safeExt(name: string | null | undefined): string {
  const raw = String(name || "").includes(".") ? String(name).split(".").pop()!.toLowerCase() : "";
  return /^[a-z0-9]{1,5}$/.test(raw) ? raw : "pdf";
}

async function reserveCheck(table: MeterTable, agentId: string): Promise<boolean> {
  const touch = table === "agent_ocr_credits" ? ", updated_at = NOW()" : "";
  const r = await pool.query(
    `UPDATE ${table} SET balance = balance - 1, total_used = total_used + 1${touch}
     WHERE agent_id = $1 AND balance >= 1`,
    [agentId]
  );
  return (r.rowCount ?? 0) > 0;
}

async function refundCheck(table: MeterTable, agentId: string): Promise<void> {
  const touch = table === "agent_ocr_credits" ? ", updated_at = NOW()" : "";
  await pool.query(
    `UPDATE ${table} SET balance = balance + 1, total_used = GREATEST(total_used - 1, 0)${touch}
     WHERE agent_id = $1`,
    [agentId]
  );
}

const NO_OCR_CREDITS_MSG =
  "You've used all the data-entry policies included in your plan for this period. Upgrade or wait for your monthly refill.";

// Strict limiter for mobile-number login. This endpoint checks a password, so
// it is a brute-force target in a way the rest of /api is not.
//
// 20/15min rather than something tighter because Indian mobile carriers route
// large subscriber pools through a handful of NAT gateways — a strict per-IP cap
// locks out real users who share an exit address with strangers. The generic
// failure response matters more than the ceiling here: an attacker learns
// nothing about whether the NUMBER was wrong or the PASSWORD was.
const consumerLoginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "TOO_MANY_ATTEMPTS",
    message: "Too many login attempts. Please wait a few minutes and try again.",
  },
});

// Password-reset requests: 5 / hour / IP. Tighter than login because each one
// sends a real email to a third party — an unbounded endpoint is a way to spam
// someone else's inbox using our verified domain, which costs us the sending
// reputation SES took weeks to earn.
const forgotPasswordRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  // Deliberately still shaped like the success response: a distinct 429 body
  // would let someone probe which addresses trigger a send.
  message: { ok: true },
});

// Strict limiter for public lead capture to stop lead-spam: 5 leads / hour / IP.
const leadsRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many submissions. Please try again later." },
});

/* ---------- TYPES ---------- */

interface AnalysisJob {
  id: string;
  // Owning agent. null/undefined = anonymous public-analyzer job (no client
  // ownership). Set for agent uploads so status/AI routes can enforce that one
  // agent can never read another agent's (or a client's) analysis by jobId.
  agentId?: string | null;
  status: "pending" | "processing" | "completed" | "failed";
  result?: any;
  error?: string;
  createdAt: number;
  completedAt?: number;
  extractionStartedAt?: number;
  extractionEndedAt?: number;
  fetchStartedAt?: number;
  fetchEndedAt?: number;
  aiStartedAt?: number;
  aiEndedAt?: number;
  prompt_version?: string;
}

/* ---------- DB-BACKED JOB STORE ---------- */

// In-memory cache for fast status lookups — DB is source of truth
export const analysisJobs = new Map<string, AnalysisJob>();

/**
 * Analyses run inside this process, so after a restart nothing is still working
 * on a row marked 'processing'. Left alone it stays "processing" for ever and
 * Check Again stays disabled. Call once at boot, before any upload is accepted.
 * A non-batch policy reserved a check when it started, so that check goes back
 * (batch rows were never charged).
 */
export async function sweepInterruptedJobs(): Promise<void> {
  const msg = "The check was interrupted by a server restart. Please use Check Again.";
  const swept = await pool.query(
    `UPDATE clients SET status = 'error', error_message = $1
       WHERE status = 'processing'
     RETURNING agent_id, insurance_type, batch_id`,
    [msg]
  );
  for (const row of swept.rows) {
    if (row.batch_id || !row.agent_id) continue;
    const table: MeterTable = isDataEntryType(String(row.insurance_type || "health").toLowerCase())
      ? "agent_ocr_credits"
      : "agent_credits";
    await refundCheck(table, row.agent_id).catch((e: any) =>
      log.error("check_refund_failed", { agentId: row.agent_id, table, message: e?.message ?? String(e) })
    );
  }
  const consumer = await pool.query(
    "UPDATE individual_policies SET status = 'error', error_message = $1, updated_at = now() WHERE status = 'processing' RETURNING id",
    [msg]
  );
  if (consumer.rows.length) {
    // Their yearly check count gets the check back too.
    await pool
      .query("DELETE FROM individual_check_log WHERE policy_id = ANY($1::uuid[])", [consumer.rows.map((r: any) => r.id)])
      .catch((e: any) => log.error("consumer_check_refund_failed", { message: e?.message }));
  }
  if (swept.rowCount || consumer.rowCount) {
    log.warn("interrupted_jobs_swept", { advisor: swept.rowCount ?? 0, consumer: consumer.rowCount ?? 0 });
  }
}

async function persistJob(job: AnalysisJob): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO analysis_jobs (
        id, status, result, error,
        created_at, completed_at,
        extraction_started_at, extraction_ended_at,
        fetch_started_at, fetch_ended_at,
        ai_started_at, ai_ended_at, prompt_version, agent_id
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status,
        result = EXCLUDED.result,
        error = EXCLUDED.error,
        completed_at = EXCLUDED.completed_at,
        extraction_started_at = EXCLUDED.extraction_started_at,
        extraction_ended_at = EXCLUDED.extraction_ended_at,
        fetch_started_at = EXCLUDED.fetch_started_at,
        fetch_ended_at = EXCLUDED.fetch_ended_at,
        ai_started_at = EXCLUDED.ai_started_at,
        ai_ended_at = EXCLUDED.ai_ended_at,
        prompt_version = EXCLUDED.prompt_version`,
      [
        job.id,
        job.status,
        job.result ? JSON.stringify(job.result) : null,
        job.error || null,
        job.createdAt,
        job.completedAt || null,
        job.extractionStartedAt || null,
        job.extractionEndedAt || null,
        job.fetchStartedAt || null,
        job.fetchEndedAt || null,
        job.aiStartedAt || null,
        job.aiEndedAt || null,
        job.prompt_version || null,
        job.agentId ?? null
      ]
    );
  } catch (err: any) {
    console.error(`[Job ${job.id}] Failed to persist job:`, err.message);
  }
}

async function loadJobFromDB(jobId: string): Promise<AnalysisJob | null> {
  try {
    const res = await pool.query(
      "SELECT * FROM analysis_jobs WHERE id = $1",
      [jobId]
    );
    if (res.rows.length === 0) return null;
    const r = res.rows[0];
    return {
      id: r.id,
      agentId: r.agent_id ?? null,
      status: r.status,
      result: r.result,
      error: r.error,
      createdAt: parseInt(r.created_at),
      completedAt: r.completed_at ? parseInt(r.completed_at) : undefined,
      extractionStartedAt: r.extraction_started_at ? parseInt(r.extraction_started_at) : undefined,
      extractionEndedAt: r.extraction_ended_at ? parseInt(r.extraction_ended_at) : undefined,
      fetchStartedAt: r.fetch_started_at ? parseInt(r.fetch_started_at) : undefined,
      fetchEndedAt: r.fetch_ended_at ? parseInt(r.fetch_ended_at) : undefined,
      aiStartedAt: r.ai_started_at ? parseInt(r.ai_started_at) : undefined,
      aiEndedAt: r.ai_ended_at ? parseInt(r.ai_ended_at) : undefined,
      prompt_version: r.prompt_version || undefined,
    };
  } catch (err: any) {
    console.error(`[Job ${jobId}] Failed to load from DB:`, err.message);
    return null;
  }
}

// Cleanup in-memory cache every hour
setInterval(() => {
  const oneHourAgo = Date.now() - 60 * 60 * 1000;
  Array.from(analysisJobs.entries()).forEach(([id, job]) => {
    if (job.createdAt < oneHourAgo) {
      analysisJobs.delete(id);
    }
  });
}, 5 * 60 * 1000);

/* ---------- PDF / TEXT EXTRACTION HELPERS ---------- */

/**
 * Why a PDF could not be read.
 *
 * The `message` on this error is written for the person who uploaded the file,
 * not for us. It is stored in individual_policies.error_message /
 * clients.error_message and rendered verbatim in the consumer portfolio, the
 * agent upload list and the admin portal, so it has to name the actual problem
 * ("password-protected", "a scan we couldn't read") and say what to do next.
 * Internal detail — the pdf.js exception — goes to the log and to
 * analysis_jobs.error, never into this message.
 *
 * `reason` is the stable, machine-readable half. Nothing keys off it today; it
 * exists so a caller can branch (or a dashboard can group) without parsing prose.
 */
export type PdfFailureReason =
  | "password_protected"
  | "scanned_unreadable"
  | "corrupt";

export class PdfExtractionError extends Error {
  constructor(readonly reason: PdfFailureReason, message: string) {
    super(message);
    this.name = "PdfExtractionError";
  }
}

const PDF_FAILURE_MESSAGE: Record<PdfFailureReason, string> = {
  password_protected:
    "This PDF is locked with a password, so we could not open it. Please remove the password and upload it again, or send it to our team and we will do it for you.",
  scanned_unreadable:
    "This looks like a scanned or photographed copy, and we could not read any text from it. We need the original PDF from your insurer: the one that came by email, where you can select the text. If you only have this copy, send it to our team and we will read it for you.",
  corrupt:
    "This file is damaged or is not a readable PDF. Please download a fresh copy from your insurer and upload it again, or send it to our team.",
};

/**
 * What to put in front of a person when their analysis dies.
 *
 * A PdfExtractionError already carries a message written for them, so it passes
 * through. Everything else is ours — a Gemini 429, a timeout, a TypeError — and
 * means nothing to someone who just uploaded a policy, so it is replaced. The
 * raw error still goes to the log and to analysis_jobs.error, which is where we
 * look when someone reports a failure.
 *
 * Used on the consumer lane only. The agent lane keeps raw errors in
 * clients.error_message on purpose: agents and the admin portal triage from it,
 * and a PdfExtractionError is already readable there without any mapping.
 */
function readableFailure(err: unknown): string {
  if (err instanceof PdfExtractionError) return err.message;
  const raw = typeof err === "string" ? err : (err as any)?.message ?? "";
  if (/does not appear to be a readable/i.test(raw)) {
    return (
      "We could not find a policy in this file. Please check that you uploaded the policy document " +
      "itself, not a receipt or a renewal notice. If it is the right file, send it to our team and " +
      "we will look at it."
    );
  }
  return (
    "We could not read this policy. Please try uploading it again. If it keeps failing, send it to " +
    "our team and we will check it for you."
  );
}

/**
 * Anything shorter than this is a header or a page number, not a policy.
 * Below it the PDF is treated as a scan and rejected, which also stops us
 * paying to analyse an extraction that was never going to score.
 */
const MIN_USABLE_TEXT_CHARS = 200;

/**
 * Longest scanned PDF we will OCR. Tesseract takes about 9 seconds a page on
 * the EC2 box and shares one worker with the life/term document reader, so a
 * 60-page scanned wording would hold that queue for ten minutes. Longer scans
 * are rejected exactly as before.
 */
const OCR_MAX_PAGES = 15;

/**
 * Text layer first; local OCR (Tesseract) only when there is no text layer.
 *
 * DECISION REVERSED 2026-10-28 (founder): PDFs used to be rejected outright
 * when they had no text layer, never OCR'd, because the only OCR on offer was
 * a paid model. A paying advisor's policy was then refused because it had been
 * run through "Microsoft Print To PDF", which turns every page into an image.
 * Tesseract runs on our own server, costs nothing per page and sends no image
 * anywhere, so a scan now gets read instead of refused. What it reads well:
 * names, policy numbers, dates, registration and vehicle details. What it reads
 * badly: dense premium tables. A scan it still cannot read (a blurred phone
 * photo) falls through to the same "scanned copy" rejection as before.
 */
export async function extractTextFromPDF(
  filePath: string,
  source?: TextSource,
  usageMeta?: Partial<import("./services/geminiUsage").GeminiCallMeta>
): Promise<string> {
  const fileData = fs.readFileSync(filePath);
  const data = new Uint8Array(fileData);

  let text = "";
  let pageCount = 0;
  try {
    const loadingTask = pdfjs.getDocument({ data, disableFontFace: true });
    const pdf = await loadingTask.promise;
    pageCount = pdf.numPages;

    for (let i = 1; i <= pdf.numPages; i++) {
      try {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        // Some insurer PDFs have broken font maps that emit NUL characters.
        // Postgres rejects \u0000 inside jsonb ("unsupported Unicode escape
        // sequence"), so one stray NUL fails the whole save. Strip them here,
        // before the length check, so every downstream lane gets clean text.
        const pageText = content.items.map((it: any) => it.str).join(" ").replace(/\u0000/g, "");
        text += pageText + "\n";
      } catch (pageErr: any) {
        console.warn(`[PDF Extraction] Page ${i} failed: ${pageErr.message} — skipping`);
      }
    }
  } catch (error: any) {
    if (error?.name === "PasswordException") {
      throw new PdfExtractionError("password_protected", PDF_FAILURE_MESSAGE.password_protected);
    }
    if (error?.name === "InvalidPDFException") {
      throw new PdfExtractionError("corrupt", PDF_FAILURE_MESSAGE.corrupt);
    }
    // A file pdf.js cannot open at all, for any other reason, is not something
    // we can read either. Reported as damaged rather than as a scan, because
    // "send us the original" is the wrong advice when the file itself is broken.
    console.warn("[PDF Extraction] pdf.js could not open the file:", error?.message?.substring(0, 150));
    throw new PdfExtractionError("corrupt", PDF_FAILURE_MESSAGE.corrupt);
  }

  if (text.trim().length >= MIN_USABLE_TEXT_CHARS) return text;

  if (pageCount > 0 && pageCount <= OCR_MAX_PAGES) {
    const startedAt = Date.now();
    try {
      // Re-read the file: pdf.js may have taken ownership of the first buffer.
      const bytes = new Uint8Array(fs.readFileSync(filePath));
      const doc = await acquireText(bytes, { ocr: tesseractOcr });
      let ocrText = doc.pages.map((p) => p.text).join("\n").replace(/\u0000/g, "");
      // A car or bike scan: Tesseract garbles the add-on and premium tables
      // the add-on card is built from, so those pages (at most three) are
      // copied out by Gemini instead. See services/policyDocs/scanVision.
      if (isMotorText(ocrText)) {
        const want = pickVisionPages(doc.pages);
        const vision = await transcribePages(bytes, want, usageMeta);
        if (vision) {
          ocrText = doc.pages.map((p) => vision.pages.get(p.index) ?? p.text).join("\n").replace(/\u0000/g, "");
          if (source) source.visionPages = [...vision.pages.keys()];
        }
        log.info("pdf_scan_vision", {
          pages: want,
          read: vision ? [...vision.pages.keys()] : [],
          promptTokens: vision?.tokens.promptTokens ?? null,
          outputTokens: vision?.tokens.outputTokens ?? null,
          thoughtsTokens: vision?.tokens.thoughtsTokens ?? null,
        });
      }
      log.info("pdf_ocr_fallback", {
        pages: pageCount,
        chars: ocrText.trim().length,
        seconds: Math.round((Date.now() - startedAt) / 1000),
      });
      if (ocrText.trim().length >= MIN_USABLE_TEXT_CHARS) {
        if (source) source.fromScan = true;
        return ocrText;
      }
    } catch (ocrErr: any) {
      // "empty" is Tesseract finding nothing usable on any page: a real scan
      // we cannot read, which is the rejection below. Anything else is logged.
      if (ocrErr?.code !== "empty") log.warn("pdf_ocr_fallback_failed", { message: ocrErr?.message });
    }
  }

  console.warn(
    `[PDF Extraction] text layer yielded ${text.trim().length} chars (${pageCount} pages), OCR could not read it either`
  );
  throw new PdfExtractionError("scanned_unreadable", PDF_FAILURE_MESSAGE.scanned_unreadable);
}

async function extractTextFromPlain(filePath: string): Promise<string> {
  return fs.readFileSync(filePath, "utf-8").replace(/\u0000/g, "");
}

// The subset of a multer upload that the extraction path actually uses. The
// deferred flow (upload while anonymous, analyse after signup) rehydrates a
// file from storage and has no multer request to borrow, so these functions
// take the four fields they read rather than a whole Express.Multer.File.
// Express.Multer.File satisfies this structurally, so existing callers are
// unaffected.
type PolicyFile = { path: string; originalname: string; size: number; mimetype: string };

/**
 * Transcribe an uploaded image — a photographed policy. This is the only OCR in
 * the app and it exists because an image has no text layer to read instead;
 * PDFs deliberately have no such fallback (see extractTextFromPDF).
 *
 * Metered like every other call: one gemini_usage_log row per attempt, success
 * or failure. Only ever reached from inside an analysis, which is behind the
 * quota check, so it cannot be spent by an account without slots.
 */
async function ocrWithGemini(
  buffer: Buffer,
  mimeType: string,
  apiKey: string,
  usageMeta?: Partial<import("./services/geminiUsage").GeminiCallMeta>
): Promise<string> {
  const genAI = new GoogleGenerativeAI(apiKey);
  const modelName = process.env.GEMINI_MODEL || "gemini-3.5-flash";
  const model = genAI.getGenerativeModel({ model: modelName });
  const startedAt = Date.now();

  try {
    const result = await model.generateContent({
      contents: [
        {
          role: "user",
          parts: [
            {
              text:
                "Transcribe all readable text from this insurance policy document. " +
                "Return plain text only. No formatting. No summaries.",
            },
            {
              inlineData: {
                data: buffer.toString("base64"),
                mimeType,
              },
            },
          ],
        },
      ],
    });

    const response = result.response;
    void logGeminiUsage(
      { feature: "image_ocr", ...usageMeta },
      { model: modelName, tokens: extractUsage(response), status: "ok", latencyMs: Date.now() - startedAt }
    );
    return response.text();
  } catch (err: any) {
    void logGeminiUsage(
      { feature: "image_ocr", ...usageMeta },
      { model: modelName, status: "error", latencyMs: Date.now() - startedAt, errorMessage: err?.message ?? String(err) }
    );
    throw err;
  }
}

async function extractTextFromImage(
  file: PolicyFile,
  apiKey: string,
  usageMeta?: Partial<import("./services/geminiUsage").GeminiCallMeta>
): Promise<string> {
  const buffer = fs.readFileSync(file.path);
  return ocrWithGemini(buffer, file.mimetype || "image/png", apiKey, usageMeta);
}

/**
 * Where the text came from. `fromScan` is set when it was read by OCR (a
 * photo, or a PDF with no text layer) rather than taken from the document's
 * own text. OCR misreads digits, so a policy read this way is labelled on its
 * page, and the add-on card claims nothing absent from it.
 *
 * `visionPages` lists the pages of a scanned car policy that Gemini copied out
 * in place of Tesseract (its add-on and premium pages). Those are read as
 * reliably as a text PDF, so the add-on card may prove covers absent again.
 */
export type TextSource = { fromScan: boolean; visionPages?: number[] };

/** Stored on report_data / extracted_data; read by the policy pages. */
const READ_FROM_SCAN_KEY = "read_from_scan";

async function extractPolicyText(
  file: PolicyFile,
  usageMeta?: Partial<import("./services/geminiUsage").GeminiCallMeta>,
  source?: TextSource
): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY not set");

  if (file.mimetype.includes("pdf")) return extractTextFromPDF(file.path, source, usageMeta);
  if (file.mimetype.startsWith("image/")) {
    if (source) source.fromScan = true;
    return extractTextFromImage(file, apiKey, usageMeta);
  }
  if (file.mimetype === "text/plain") return extractTextFromPlain(file.path);

  throw new Error(`Unsupported file type: ${file.mimetype}`);
}

/* ---------- JWT VERIFICATION HELPER ---------- */

// Cache verified tokens for a short window to avoid a Supabase round-trip on
// every request. Kept short (60s) so revoked/expired tokens stop working almost
// immediately rather than lingering for minutes.
// Key = token string, Value = { userId, expiresAt }
const tokenCache = new Map<string, { userId: string; expiresAt: number }>();
const TOKEN_CACHE_TTL_MS = 60_000; // 60 seconds

// Prune expired entries every 10 minutes so the map doesn't grow unbounded.
setInterval(() => {
  const now = Date.now();
  for (const [token, entry] of tokenCache) {
    if (entry.expiresAt <= now) tokenCache.delete(token);
  }
}, 10 * 60 * 1000);

// Resolve a bearer token to a verified user id (or null). Cached briefly
// (TOKEN_CACHE_TTL_MS). Exported so non-route modules (e.g. index.ts / Sach AI)
// can enforce ownership without duplicating Supabase verification.
export async function getUserIdFromToken(token: string): Promise<string | null> {
  if (!token) return null;
  const now = Date.now();

  const cached = tokenCache.get(token);
  if (cached && cached.expiresAt > now) {
    return cached.userId;
  }

  const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !user) return null;

  tokenCache.set(token, { userId: user.id, expiresAt: now + TOKEN_CACHE_TTL_MS });
  return user.id;
}

const verifyJwt = async (req: any, res: any): Promise<string | null> => {
  // WHATSAPP-PLUGIN: the WhatsApp bot acting for a linked advisor, on exactly two routes
  // (analyze + its status poll), see whatsapp/routes.ts. Bot headers anywhere else are a
  // hard 401. Returns undefined when the plug-in is off. Remove this block to unplug.
  const botAgent = await whatsappBotAuth(req);
  if (botAgent !== undefined) {
    if (!botAgent) {
      res.status(401).json({ error: "Invalid bot credentials" });
      return null;
    }
    return botAgent;
  }
  // /WHATSAPP-PLUGIN

  const authHeader = req.headers["authorization"] as string | undefined;

  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Missing authorization" });
    return null;
  }

  const userId = await getUserIdFromToken(authHeader.slice(7));
  if (!userId) {
    res.status(401).json({ error: "Invalid or expired token" });
    return null;
  }

  return userId;
};

/* Upload routes put this before multer, so a request with no valid sign-in is refused before
   anything is written to disk. Multer used to run first and the 401 paths never deleted the
   file, so anyone could fill the server's small disk 25 MB at a time (the 2026-10-07 outage
   was a full disk). The handler's own verifyJwt is then a token-cache hit. */
const signedInBeforeUpload = async (req: any, res: any, next: () => void) => {
  const userId = await verifyJwt(req, res);
  if (!userId) return;
  req.authUserId = userId; // per-account rate limit key, see consumerAnalyzeRateLimiter
  next();
};

/* ---------- D2C CONSUMER ("INDIVIDUAL") AUTH + QUOTA ---------- */

// Resolve the caller as an INDIVIDUAL (D2C consumer) account. Verifies the
// Supabase JWT, rejects agent accounts, and requires an individual_profiles
// row. Symmetric to verifyJwt: keeps the consumer (/api/me/*) and agent
// (/api/agent/*) surfaces from bleeding into each other.
const requireIndividual = async (req: any, res: any): Promise<string | null> => {
  const authHeader = req.headers["authorization"] as string | undefined;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Missing authorization" });
    return null;
  }
  const userId = await getUserIdFromToken(authHeader.slice(7));
  if (!userId) {
    res.status(401).json({ error: "Invalid or expired token" });
    return null;
  }
  const agentRow = await pool.query("SELECT 1 FROM agents WHERE id = $1", [userId]);
  if (agentRow.rows.length > 0) {
    res.status(403).json({ error: "WRONG_ACCOUNT_TYPE", message: "This is an agent account. Use the agent portal." });
    return null;
  }
  const profRow = await pool.query("SELECT 1 FROM individual_profiles WHERE id = $1", [userId]);
  if (profRow.rows.length === 0) {
    res.status(403).json({ error: "NO_PROFILE", message: "Account not initialised. Call /api/me/bootstrap." });
    return null;
  }
  return userId;
};

// THE single quota choke point. Runs BEFORE any Gemini spend on /api/me/analyze.
// Allow if: paid; OR under the per-type free slot cap. The free plan does not
// expire — it is capped by slots, so "trial_expired" is no longer returned.
async function checkIndividualQuota(
  userId: string,
  insuranceType: string
): Promise<{ allowed: boolean; reason?: string }> {
  const prof = await pool.query(
    "SELECT plan, trial_started_at FROM individual_profiles WHERE id = $1",
    [userId]
  );
  const row = prof.rows[0];
  if (!row) return { allowed: false, reason: "no_profile" };
  if (row.plan === "paid") {
    // Personal plan (founder 2026-10-26, matches pricing.pf1/pf2): 4 health policy checks in any
    // 12 months, and room for 12 more term/life/vehicle policies on top of the free plan's
    // one of each. Was unlimited, which let ₹99 buy unbounded analysis spend.
    if (insuranceType === "health") {
      if ((await checksRunThisYear(userId, "type", "health")) >= PAID_HEALTH_CHECKS_PER_YEAR) {
        return { allowed: false, reason: "paid_health_limit" };
      }
      return { allowed: true };
    }
    const o = await pool.query(
      `SELECT count(*)::int AS c FROM individual_policies
        WHERE user_id = $1 AND insurance_type <> 'health' AND status <> 'error'`,
      [userId]
    );
    if ((o.rows[0]?.c ?? 0) >= PAID_OTHER_POLICIES) return { allowed: false, reason: "paid_slots_full" };
    if ((await checksRunThisYear(userId, "not_health", insuranceType)) >= PAID_OTHER_CHECKS_PER_YEAR) {
      return { allowed: false, reason: "paid_checks_year" };
    }
    return { allowed: true };
  }

  // Free is forever, not a trial — it is limited by slots, not by time. The
  // trial gate used to sit here and returned "trial_expired" on day 31, which
  // locked a free user out of the one-policy-per-type allowance they still
  // had. Slots are now the only thing that meters the free plan.
  //
  // TRIAL_DAYS and trial_started_at are left in place: other endpoints still
  // read them, and the column records signup date regardless.
  const cnt = await pool.query(
    "SELECT count(*)::int AS c FROM individual_policies WHERE user_id = $1 AND insurance_type = $2 AND status <> 'error'",
    [userId, insuranceType]
  );
  // A full slot says so first; the yearly cap only speaks when a slot is free (they deleted).
  if ((cnt.rows[0]?.c ?? 0) < FREE_SLOTS_PER_TYPE &&
      (await checksRunThisYear(userId, "type", insuranceType)) >= FREE_CHECKS_PER_TYPE_PER_YEAR) {
    return { allowed: false, reason: "free_checks_year" };
  }
  if ((cnt.rows[0]?.c ?? 0) >= FREE_SLOTS_PER_TYPE) {
    return { allowed: false, reason: "slot_full" };
  }
  return { allowed: true };
}

// Best-effort parse of the free-form OCR expiry text into a real YYYY-MM-DD.
// Handles the common Indian-policy formats: ISO (2026-08-15), DD/MM/YYYY,
// DD-MM-YYYY, and "15 Aug 2026". Returns null when it can't be sure — the user
// then confirms/sets the renewal date themselves in the portfolio.
function parseExpiryToDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;

  const MONTHS: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  };
  const pad = (n: number) => String(n).padStart(2, "0");
  const valid = (y: number, m: number, d: number) =>
    y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31;

  // ISO: 2026-08-15 (optionally with time)
  let m = s.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (m) {
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    if (valid(y, mo, d)) return `${y}-${pad(mo)}-${pad(d)}`;
  }
  // DD/MM/YYYY or DD-MM-YYYY (Indian day-first convention)
  m = s.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/);
  if (m) {
    let [d, mo, y] = [+m[1], +m[2], +m[3]];
    if (y < 100) y += 2000;
    if (valid(y, mo, d)) return `${y}-${pad(mo)}-${pad(d)}`;
  }
  // "15 Aug 2026" / "15 August 2026" / "Aug 15, 2026"
  m = s.match(/\b(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})\b/);
  if (m) {
    const mo = MONTHS[m[2].slice(0, 3).toLowerCase()];
    const [d, y] = [+m[1], +m[3]];
    if (mo && valid(y, mo, d)) return `${y}-${pad(mo)}-${pad(d)}`;
  }
  m = s.match(/\b([A-Za-z]{3,})\s+(\d{1,2}),?\s+(\d{4})\b/);
  if (m) {
    const mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
    const [d, y] = [+m[2], +m[3]];
    if (mo && valid(y, mo, d)) return `${y}-${pad(mo)}-${pad(d)}`;
  }
  return null;
}

/* ---------- CLIENT-DATA ACCESS AUDIT LOG ---------- */
// Append-only, best-effort record of who viewed/modified which client, when,
// and from where. Fire-and-forget: never throws, never blocks the response.
async function recordAccess(
  req: any,
  agentId: string | null,
  clientId: string | null,
  action: string
): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO access_audit_log
         (agent_id, client_id, action, route, method, ip, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        agentId ?? null,
        clientId ?? null,
        action,
        req.path,
        req.method,
        req.ip ?? null,
        req.headers["user-agent"] ?? null,
      ]
    );
  } catch (err: any) {
    console.error("recordAccess audit insert failed:", err?.message ?? err);
  }
}

/* ---------- ADMIN MIDDLEWARE ---------- */

const isAdmin = async (req: any, res: any, next: any) => {
  const userId = await verifyJwt(req, res);
  if (!userId) return;

  try {
    const agentRes = await pool.query(
      "SELECT is_admin FROM agents WHERE id = $1",
      [userId]
    );
    if (agentRes.rows.length === 0 || !agentRes.rows[0].is_admin) {
      return res.status(403).json({ error: "Forbidden: Admin access required" });
    }
    req.adminUserId = userId;
    next();
  } catch (err: any) {
    console.error("isAdmin check error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
};

/* ================================================================
   ROUTE REGISTRATION
   ================================================================ */

export async function registerRoutes(
  _httpServer: Server,
  app: Express
): Promise<Server> {

  /* ── Public analyze: RETIRED — HARD WALL ─────────────────────────────────
     The anonymous analyzer was a Gemini cost leak: any stranger could upload a
     PDF, burn two AI calls (OCR + pipeline), see a verdict, and leave — we paid,
     captured nothing. D2C analysis now REQUIRES an account and goes through the
     metered /api/me/analyze. This route is kept only to hand old clients an
     explicit signal instead of silently 404-ing. */
  app.post("/api/analyze", (_req, res) => {
    return res.status(401).json({
      error: "AUTH_REQUIRED",
      message: "Please sign in to analyze a policy.",
    });
  });

  /* ── Public: Analysis Status ─────────────────────────────────────────── */

  app.get("/api/analyze/status/:jobId", async (req, res) => {
    const { jobId } = req.params;

    // Check in-memory cache first, fall back to DB
    let job = analysisJobs.get(jobId);
    if (!job) {
      job = await loadJobFromDB(jobId) ?? undefined;
      if (job) analysisJobs.set(jobId, job); // re-cache
    }

    if (!job) {
      return res.status(404).json({
        status: "not_found",
        error: "Job not found. It may have expired or never existed.",
      });
    }

    // This is the PUBLIC (unauthenticated) status endpoint for the anonymous
    // one-off analyzer. It must NEVER serve agent-owned jobs — those carry a
    // client's policy analysis and are only reachable via the authenticated
    // agent route. 404 (don't reveal existence) if the job belongs to an agent.
    if (job.agentId) {
      return res.status(404).json({
        status: "not_found",
        error: "Job not found. It may have expired or never existed.",
      });
    }

    if (job.status === "completed") {
      const durationMs = (job.completedAt || Date.now()) - job.createdAt;
      const extractionMs = (job.extractionEndedAt || 0) - (job.extractionStartedAt || 0);
      const fetchMs = (job.fetchEndedAt || 0) - (job.fetchStartedAt || 0);
      const aiMs = (job.aiEndedAt || 0) - (job.aiStartedAt || 0);
      const overheadMs = durationMs - extractionMs - fetchMs - aiMs;

      return res.json({
        id: job.id,
        status: job.status,
        result: job.result,
        durationMs,
        breakdown: { extractionMs, fetchMs, aiMs, overheadMs },
        error: job.error,
        createdAt: job.createdAt,
        completedAt: job.completedAt,
      });
    }

    res.json({
      id: job.id,
      status: job.status,
      result: job.result,
      error: job.error,
      createdAt: job.createdAt,
      completedAt: job.completedAt,
    });
  });

  /* ── Public: Policy Extraction (archived) ────────────────────────────── */

  app.post(
    "/api/extract-policy",
    (req, res, next) => {
      upload.single("policy_pdf")(req, res, (err: any) => {
        if (err) {
          console.error("MULTER ERROR:", err);
          return res
            .status(400)
            .json({ error: "File upload failed: " + (err.message || "Unknown error") });
        }
        next();
      });
    },
    async (req, res) => {
      // This extraction pipeline is archived. It previously ran a full (billed)
      // OCR pass before returning an error — pure wasted spend. Return 410 Gone
      // immediately without running any extraction. The multer middleware above
      // still consumes the upload; clean up any temp file it wrote.
      try {
        if (req.file?.path && fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
      } catch (cleanupErr: any) {
        console.warn("[extract-policy] temp file cleanup failed:", cleanupErr?.message);
      }
      return res.status(410).json({ error: "gone" });
    }
  );

  /* ── Public: Cashless hospital finder (/find-provider) ─────────────── */

  // Insurers, list dates, and the states and cities that have hospitals. Changes
  // only when hospitals.json is rebuilt, so browsers may keep it for an hour.
  app.get("/api/hospitals/meta", (_req, res) => {
    const meta = getNetworkMeta();
    if (!meta) return res.status(503).json({ error: "Hospital lists are not available right now." });
    res.set("Cache-Control", "public, max-age=3600");
    res.json(meta);
  });

  // Search by insurer + hospital name and/or place. Public and unauthenticated,
  // and rules.md bars rate-limit middleware, so every input is checked against
  // the data and the page size is capped. The work is an in-memory scan of
  // ~47k rows, a few milliseconds.
  app.get("/api/hospitals/search", (req, res) => {
    const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
    // One slug or several, comma-separated: "hdfc_ergo,manipal_cigna".
    const insurers = [...new Set(str(req.query.insurer, 400).split(",").map((x) => x.trim()).filter(Boolean))];
    const q = str(req.query.q, 80);
    const state = str(req.query.state, 60);
    const city = str(req.query.city, 60);
    const pincode = str(req.query.pincode, 6);
    const offset = Number.parseInt(str(req.query.offset, 5) || "0", 10);
    const match = str(req.query.match, 3);
    const sort = str(req.query.sort, 8);
    // Pincodes inside the place already searched: "400064,400080".
    const areas = [...new Set(str(req.query.areas, 7 * 30).split(",").map((x) => x.trim()).filter(Boolean))];

    const kind = str(req.query.kind, 12);
    const wide = str(req.query.wide, 1);
    if (match && match !== "any" && match !== "all") return res.status(400).json({ error: "Bad match." });
    if (kind && !HOSPITAL_KINDS.includes(kind as HospitalKind)) return res.status(400).json({ error: "Bad kind." });
    if (wide && wide !== "1") return res.status(400).json({ error: "Bad wide." });
    if (sort && sort !== "insurers" && sort !== "name") return res.status(400).json({ error: "Bad sort." });
    if (areas.length > 30 || areas.some((x) => !/^[1-9]\d{5}$/.test(x))) return res.status(400).json({ error: "Bad area." });
    if (insurers.length > 15 || insurers.some((x) => !isKnownInsurer(x))) return res.status(400).json({ error: "Unknown insurer." });
    if (state && !isKnownPlace("state", state)) return res.status(400).json({ error: "Unknown state." });
    if (city && !isKnownPlace("city", city)) return res.status(400).json({ error: "Unknown city." });
    if (!/^\d{0,5}$/.test(str(req.query.offset, 6))) return res.status(400).json({ error: "Bad page." });
    if (pincode && !/^[1-9]\d{5}$/.test(pincode)) return res.status(400).json({ error: "A pincode has 6 digits." });
    if (!pincode && !city && !state && q.replace(/[^a-z0-9]/gi, "").length < 3) {
      return res.status(400).json({ error: "Type a hospital name, a pincode, or pick a city." });
    }

    const result = searchHospitals({
      insurers,
      q: q || undefined,
      state: state || undefined,
      city: city || undefined,
      pincode: pincode || undefined,
      areas,
      match: match === "all" ? "all" : "any",
      sort: sort === "name" ? "name" : "insurers",
      kind: (kind || undefined) as HospitalKind | undefined,
      wide: wide === "1",
      offset: Number.isFinite(offset) ? offset : 0,
    });
    if (!result) return res.status(503).json({ error: "Hospital lists are not available right now." });
    res.json(result);
  });

  // "Use my location": the pincode with hospitals nearest to the phone. The
  // point comes in the body, not the URL, so it never lands in access logs,
  // and it is used for this answer only, never stored.
  app.post("/api/hospitals/near", (req, res) => {
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 6 || lat > 38 || lng < 68 || lng > 98) {
      return res.status(400).json({ error: "That location is outside India." });
    }
    const near = nearestPincode(lat, lng);
    if (near === null) return res.status(503).json({ error: "Hospital lists are not available right now." });
    if (!near) return res.status(404).json({ error: "No area found near you." });
    res.json(near);
  });

  // One hospital, for its own page (/find-provider/h/:id), with the insurers
  // whose lists do not include it.
  app.get("/api/hospitals/h/:id", (req, res) => {
    const id = String(req.params.id || "");
    if (!/^[0-9a-z]{7,8}$/.test(id)) return res.status(404).json({ error: "Hospital not found." });
    const found = getHospital(id);
    if (found === null) return res.status(503).json({ error: "Hospital lists are not available right now." });
    if (!found) return res.status(404).json({ error: "Hospital not found." });
    res.set("Cache-Control", "public, max-age=3600");
    res.json(found);
  });

  // Old /find-provider page (still on main / indsure.in) loads sample names per
  // card from here. Remove once main has the new page.
  app.get("/api/hospitals/samples", (req, res) => {
    const city = typeof req.query.city === "string" ? req.query.city.slice(0, 60) : undefined;
    const pincode = typeof req.query.pincode === "string" && /^\d{6}$/.test(req.query.pincode) ? req.query.pincode : undefined;
    const limit = Number.parseInt(String(req.query.limit ?? "10"), 10);
    res.json(getHospitalSamples({ city, pincode, limit: Number.isFinite(limit) ? limit : 10 }));
  });

  /* ── Public: Hospital Network Filter ────────────────────────────────── */

  app.get("/api/hospitals/filter", async (req, res) => {
    try {
      const { state, city, pincode } = req.query;

      const result = filterHospitalNetwork({
        state: state as string | undefined,
        city: city as string | undefined,
        pincode: pincode as string | undefined,
      });

      res.json(result);
    } catch (error: any) {
      console.error("[Hospital Filter] Error:", error);
      res.status(500).json({
        error: "Failed to filter hospital network data",
      });
    }
  });

  /* ── Public: Get Shared Report ───────────────────────────────────────── */

  app.get("/api/public-report/:uuid", async (req, res) => {
    const uuid = req.params.uuid;
    // A malformed id is a link that does not exist, not a server error.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) {
      return res.status(404).json({ error: "Report not found or inactive" });
    }

    try {
      const reportRes = await pool.query(
        `SELECT
          pr.report_data AS recommendation_data,
          pr.is_active,
          c.policyholder_name  AS client_name,
          c.insurer            AS current_insurer,
          c.score              AS current_score,
          c.flaws              AS current_flaws,
          a.full_name          AS agent_name
         FROM public_reports pr
         LEFT JOIN clients c ON pr.client_id = c.id
         LEFT JOIN agents  a ON pr.agent_id  = a.id
         WHERE pr.id = $1`,
        [uuid]
      );

      if (reportRes.rows.length === 0 || !reportRes.rows[0].is_active) {
        return res.status(404).json({ error: "Report not found or inactive" });
      }

      // Anyone with the link reads this: no "__" notes, at any depth (services/shareReport.ts).
      return res.json(publicReportBody(reportRes.rows[0]));
    } catch (err: any) {
      console.error("PUBLIC REPORT ERROR:", err.message, err.stack);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  /* ── Public: PDF Generation ──────────────────────────────────────────── */

  app.get("/api/generate-pdf/test", (req, res) => {
    res.json({ status: "PDF endpoint is registered and working" });
  });

  app.post("/api/generate-pdf", pdfRateLimiter, async (req, res) => {
    // Bound total concurrent headless-browser renders. Reject early (before we
    // ever launch Chromium) so a burst of requests can't exhaust memory/CPU.
    if (activePdfRenders >= MAX_CONCURRENT_PDF_RENDERS) {
      return res.status(429).json({
        error: "PDF service is busy. Please try again in a moment.",
      });
    }

    try {
      let { url } = req.body;

      if (!url) {
        return res.status(400).json({ error: "URL is required" });
      }

      if (!url.startsWith("http://") && !url.startsWith("https://")) {
        // Relative URL: expand against the request host purely to form an
        // absolute URL. The Host header is attacker-controlled, so this does NOT
        // grant trust — the resulting host must still pass the static allowlist
        // below, which is built only from env/hardcoded values.
        const protocol = req.protocol;
        const host = req.get("host");
        url = `${protocol}://${host}${url}`;
      }

      // SSRF guard: only render pages on our own / known hosts, and never reach
      // internal addresses in production. The legitimate use is rendering our
      // own report pages, which are always same-origin or a configured domain.
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(url);
      } catch {
        return res.status(400).json({ error: "Invalid URL" });
      }
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        return res.status(400).json({ error: "Invalid URL protocol" });
      }

      // Allowlist is built ONLY from static/env sources. The client-supplied
      // Host header is deliberately NOT trusted here: trusting it would let any
      // caller set Host to an arbitrary value and defeat the allowlist entirely.
      const allowedHosts = new Set<string>();
      [process.env.PUBLIC_URL, ...(process.env.CORS_ORIGIN || "").split(",")]
        .filter(Boolean)
        .forEach((u) => { try { allowedHosts.add(new URL(u!.trim()).host); } catch { /* ignore */ } });
      ["indsure.in", "www.indsure.in", "beta.indsure.in"].forEach((h) => {
        allowedHosts.add(h);
        allowedHosts.add(`https://${h}`.replace("https://", ""));
      });

      // Reusable private-range test, applied to both the literal hostname and
      // (below) the DNS-resolved IP to defeat DNS rebinding.
      // Cloud metadata, link-local, loopback and RFC1918 ranges are ALWAYS
      // blocked — never depend on NODE_ENV here (this box runs as "development").
      const isPrivateHost = (h: string): boolean => {
        const host = h.toLowerCase();
        return (
          /^(127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0)/.test(host) ||
          /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
          /^(::1|fc00:|fd00:|fe80:)/.test(host) ||
          host === "localhost" ||
          host === "metadata.google.internal"
        );
      };

      const hostname = parsedUrl.hostname.toLowerCase();

      if (isPrivateHost(hostname)) {
        return res.status(400).json({ error: "Target host not allowed" });
      }
      // Only render pages on our own / explicitly-allowed hosts.
      if (!allowedHosts.has(parsedUrl.host)) {
        return res.status(400).json({ error: "Target host not allowed" });
      }

      // Anti-rebinding: resolve the hostname and re-check the actual IP against
      // the private ranges. An allowlisted name that resolves to an internal IP
      // is rejected. Best-effort — DNS failures fall through to the launch (the
      // navigation itself will then simply fail), so the happy path is intact.
      try {
        const resolved = await dns.promises.lookup(hostname, { all: true });
        if (resolved.some((r) => isPrivateHost(r.address))) {
          return res.status(400).json({ error: "Target host not allowed" });
        }
      } catch {
        /* DNS lookup failed — do not block the happy path on resolver hiccups */
      }

      const { chromium } = await import("playwright");

      activePdfRenders++;
      let browser: import("playwright").Browser | null = null;
      try {
        browser = await chromium.launch({
          headless: true,
          args: ["--no-sandbox", "--disable-setuid-sandbox"],
        });

        const page = await browser.newPage();
        await page.setViewportSize({ width: 1200, height: 1600 });
        // Hard navigation timeout: never wait indefinitely on a hung/slow page.
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForLoadState("domcontentloaded");
        await page.waitForTimeout(1000);

        const pdfBuffer = await page.pdf({
          format: "A4",
          printBackground: true,
          margin: { top: "1cm", right: "1cm", bottom: "1cm", left: "1cm" },
          preferCSSPageSize: false,
          scale: 0.8,
          displayHeaderFooter: false,
        });

        res.setHeader("Content-Type", "application/pdf");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="IndSure-report.pdf"`
        );
        res.send(pdfBuffer);
      } finally {
        // Bulletproof cleanup: the browser is ALWAYS closed and the concurrency
        // slot ALWAYS released, even if navigation hung/threw above.
        if (browser) await browser.close().catch(() => { });
        activePdfRenders--;
      }
    } catch (error: any) {
      console.error("[PDF] PDF generation error:", error);
      res.status(500).json({
        error: error.message || "PDF generation failed",
        details:
          process.env.NODE_ENV === "development" ? error.stack : undefined,
      });
    }
  });

  /* ── Calculator: Save & Get Report ──────────────────────────────────── */

  app.post("/api/calculator/save-report", async (req, res) => {
    const { inputs, result_data, customer_id } = req.body;

    // Basic validation
    if (!inputs || !result_data) {
      return res
        .status(400)
        .json({ error: "inputs and result_data are required" });
    }

    // Validate inputs structure (basic check)
    if (typeof inputs !== "object" || typeof result_data !== "object") {
      return res
        .status(400)
        .json({ error: "Invalid data format" });
    }

    // Optional owner stamping: a visitor with no session saves anonymously,
    // exactly as before. The agent portal sends its Supabase token so the
    // report is linked to the agent (and optionally a customer, after an
    // ownership check). Auth failures degrade to an anonymous save rather than
    // rejecting the report.
    //
    // agent_id is a foreign key to agents(id). apiFetch attaches the session of
    // a signed-in CONSUMER too, and stamping that id into agent_id failed the
    // foreign key, so signed-in consumers could not save a calculation at all.
    // Consumers go in user_id (migration 033) instead.
    let agentId: string | null = null;
    let userId: string | null = null;
    let customerId: string | null = null;
    const authHeader = req.headers["authorization"] as string | undefined;
    if (authHeader?.startsWith("Bearer ")) {
      try {
        const { data: { user }, error } = await supabaseAdmin.auth.getUser(authHeader.slice(7));
        if (!error && user) {
          const isAgent = await pool.query("SELECT 1 FROM agents WHERE id = $1", [user.id]);
          if (isAgent.rows.length > 0) {
            agentId = user.id;
          } else {
            const isIndividual = await pool.query("SELECT 1 FROM individual_profiles WHERE id = $1", [user.id]);
            if (isIndividual.rows.length > 0) userId = user.id;
          }
        }
      } catch {
        // anonymous save
      }
    }
    if (agentId && customer_id) {
      const owned = await pool.query(
        "SELECT id FROM customers WHERE id = $1 AND agent_id = $2",
        [customer_id, agentId]
      );
      if (owned.rows.length > 0) customerId = customer_id;
    }

    try {
      // user_id is named only when there is one, so anonymous and advisor
      // saves keep working on a database that has not run 033 yet.
      const insertRes = userId
        ? await pool.query(
            "INSERT INTO calculator_reports (inputs, result_data, user_id) VALUES ($1, $2, $3) RETURNING id",
            [JSON.stringify(inputs), JSON.stringify(result_data), userId]
          )
        : await pool.query(
            "INSERT INTO calculator_reports (inputs, result_data, agent_id, customer_id) VALUES ($1, $2, $3, $4) RETURNING id",
            [JSON.stringify(inputs), JSON.stringify(result_data), agentId, customerId]
          );
      return res.json({ uuid: insertRes.rows[0].id, success: true });
    } catch (err: any) {
      console.error("ERROR saving calculator report:", err);
      
      // Check for specific database errors
      if (err.code === "23505") {
        return res.status(409).json({ error: "Report already exists" });
      }
      
      res.status(500).json({ 
        error: "Failed to save report. Please try again.",
        retryable: true 
      });
    }
  });

  app.get("/api/calculator/report/:uuid", async (req, res) => {
    const { uuid } = req.params;
    
    // Validate UUID format
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(uuid)) {
      return res.status(400).json({ error: "Invalid report ID format" });
    }
    
    try {
      const reportRes = await pool.query(
        "SELECT inputs, result_data, created_at, agent_id FROM calculator_reports WHERE id = $1",
        [uuid]
      );
      
      if (reportRes.rows.length === 0) {
        return res.status(404).json({ 
          error: "Report not found or has expired",
          code: "REPORT_NOT_FOUND"
        });
      }
      
      // agent_id stays server-side; only the advisor's letterhead goes out.
      const { agent_id, ...report } = reportRes.rows[0];
      return res.json({ ...report, advisor: await advisorLetterhead(agent_id) });
    } catch (err: any) {
      console.error("ERROR fetching calculator report:", err);
      res.status(500).json({ 
        error: "Failed to load report. Please try again.",
        retryable: true
      });
    }
  });

  /* ── Calculator: save a calculation to a consumer's account ─────────── */

  // "Check My Existing Policy" on a calculator report sends a signed-out
  // visitor through login, then lands here with the report's id. The portfolio
  // then shows ideal cover against the cover the person holds.
  //
  // An unowned report is adopted in place. A report someone else owns (an
  // advisor made it for this person and shared the link) is COPIED, so the
  // advisor's record is never changed or taken over. The id is a random uuid
  // that only reaches someone through the report link, and the row holds no
  // personal data beyond the calculator answers.
  app.post("/api/me/calculator/claim", calcClaimRateLimiter, async (req, res) => {
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;

      const uuid = String(req.body?.uuid || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) {
        return res.status(400).json({ error: "Invalid report ID format" });
      }

      const found = await pool.query(
        "SELECT id, agent_id, user_id FROM calculator_reports WHERE id = $1",
        [uuid]
      );
      const row = found.rows[0];
      if (!row) return res.status(404).json({ error: "Report not found or has expired", code: "REPORT_NOT_FOUND" });

      if (row.user_id === userId) return res.json({ uuid: row.id });

      if (!row.agent_id && !row.user_id) {
        const adopted = await pool.query(
          "UPDATE calculator_reports SET user_id = $1 WHERE id = $2 AND agent_id IS NULL AND user_id IS NULL RETURNING id",
          [userId, uuid]
        );
        if (adopted.rows.length > 0) return res.json({ uuid: adopted.rows[0].id });
      }

      // Already copied once: pressing the button again must not stack copies.
      const existing = await pool.query(
        `SELECT id FROM calculator_reports
          WHERE user_id = $1
            AND result_data = (SELECT result_data FROM calculator_reports WHERE id = $2)
          ORDER BY created_at DESC LIMIT 1`,
        [userId, uuid]
      );
      if (existing.rows.length > 0) return res.json({ uuid: existing.rows[0].id });

      const copied = await pool.query(
        `INSERT INTO calculator_reports (inputs, result_data, user_id)
         SELECT inputs, result_data, $1 FROM calculator_reports WHERE id = $2
         RETURNING id`,
        [userId, uuid]
      );
      return res.json({ uuid: copied.rows[0].id });
    } catch (err: any) {
      console.error("ERROR claiming calculator report:", err?.message ?? err);
      return res.status(500).json({ error: "Could not save your calculation. Please try again." });
    }
  });

  // The latest calculation on a consumer's account: what the portfolio's cover
  // card compares against. Health-only, like the calculator itself.
  app.get("/api/me/calculator/latest", async (req, res) => {
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;

      const r = await pool.query(
        `SELECT id, created_at, result_data->'coverageBreakdown'->>'finalOptimal' AS final_optimal
           FROM calculator_reports
          WHERE user_id = $1
          ORDER BY created_at DESC
          LIMIT 1`,
        [userId]
      );
      const row = r.rows[0];
      const recommended = row ? Number(row.final_optimal) : NaN;
      if (!row || !Number.isFinite(recommended) || recommended <= 0) return res.json({ report: null });
      return res.json({ report: { uuid: row.id, createdAt: row.created_at, recommendedCover: recommended } });
    } catch (err: any) {
      console.error("ERROR loading latest calculation:", err?.message ?? err);
      return res.status(500).json({ error: "Could not load your calculation." });
    }
  });

  /* ── DPDP: Grievance Redressal ─────────────────────────────────────── */

  app.post("/api/grievance", async (req, res) => {
    try {
      const {
        name,
        email,
        phone,
        requestType,
        details,
        acknowledgement,
        submittedAt,
      } = req.body ?? {};

      if (!name || typeof name !== "string" || !name.trim()) {
        return res.status(400).json({ error: "name is required" });
      }
      if (!email || typeof email !== "string" || !email.trim()) {
        return res.status(400).json({ error: "email is required" });
      }
      if (!requestType || typeof requestType !== "string") {
        return res.status(400).json({ error: "requestType is required" });
      }
      if (!details || typeof details !== "string" || details.trim().length < 20) {
        return res.status(400).json({ error: "details must be at least 20 characters" });
      }

      const acknowledgementBool = Boolean(acknowledgement);
      if (!acknowledgementBool) {
        return res.status(400).json({ error: "acknowledgement must be checked" });
      }

      const insertRes = await pool.query(
        `INSERT INTO grievance_requests (name, email, phone, request_type, details, submitted_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [name.trim(), email.trim(), phone || null, requestType, details.trim(), submittedAt ? new Date(submittedAt) : new Date()]
      );

      /* The fallback was grievance@ensured.in, a domain the company no longer
         owns, and GRIEVANCE_OFFICER_EMAIL is not set in production. Every
         grievance raised on the live site was therefore addressed to a domain
         we do not control. The grievance route is a statutory one under the
         DPDP Act, so losing those is not a missed email, it is a missed legal
         obligation. The fallback is now a domain we own; the env var should
         still be set explicitly to a mailbox a person actually reads, because a
         fallback nobody monitors fails just as quietly.

         The fallback is now the same address the public grievance page
         advertises as the Grievance Officer's, rather than a plausible-looking
         guess at a mailbox. If the page tells a person to write to a given
         address, the form on that page must deliver to the same one, or the two
         halves of the same statutory promise disagree. GRIEVANCE_OFFICER_EMAIL
         still overrides, for when the officer changes. */
      const grievanceOfficerEmail =
        process.env.GRIEVANCE_OFFICER_EMAIL ?? "nikhil@indsure.in";

      /* The request is saved above, so from here nothing may fail the response:
         a mail error used to return 500 after saving, and people submitted the
         same grievance again. Mail goes through the dedicated GRIEVANCE_SMTP_*
         settings when all are set, otherwise through the site's normal mailer
         (lib/mailer), so a missing second set of settings no longer means no
         email at all. The officer is told first: that is the statutory part. */
      const refId = insertRes.rows[0]?.id ?? "-";
      const smtpHost = process.env.GRIEVANCE_SMTP_HOST;
      const smtpPort = process.env.GRIEVANCE_SMTP_PORT ? Number(process.env.GRIEVANCE_SMTP_PORT) : undefined;
      const smtpUser = process.env.GRIEVANCE_SMTP_USER;
      const smtpPass = process.env.GRIEVANCE_SMTP_PASS;
      const fromEmail = process.env.GRIEVANCE_FROM_EMAIL ?? smtpUser ?? grievanceOfficerEmail;
      const dedicated =
        smtpHost && smtpPort && smtpUser && smtpPass
          ? nodemailer.createTransport({
              host: smtpHost,
              port: smtpPort,
              secure: smtpPort === 465,
              auth: { user: smtpUser, pass: smtpPass },
            })
          : null;
      const deliver = async (m: { to: string; subject: string; text: string; replyTo?: string }): Promise<boolean> => {
        if (!dedicated) return sendMail(m);
        try {
          await dedicated.sendMail({ from: fromEmail, ...m });
          return true;
        } catch (mailErr: any) {
          log.error("grievance_mail_failed", { message: mailErr?.message });
          return false;
        }
      };

      const officerSent = grievanceOfficerEmail && grievanceOfficerEmail !== email.trim()
        ? await deliver({
            to: grievanceOfficerEmail,
            subject: `New DPDP grievance request: ${requestType}`,
            replyTo: email.trim(),
            text: [
              "A new grievance request was submitted through IndSure.",
              "",
              `Reference ID: ${refId}`,
              `From: ${name.trim()} <${email.trim()}>`,
              `Phone: ${phone ?? "-"}`,
              `Request type: ${requestType}`,
              "",
              "Details:",
              details.trim(),
            ].join("\n"),
          })
        : true;
      const ackSent = await deliver({
        to: email.trim(),
        subject: process.env.GRIEVANCE_ACK_SUBJECT ?? "Acknowledgement: IndSure DPDP Grievance Request",
        replyTo: grievanceOfficerEmail,
        text: [
          "Thank you for contacting IndSure.",
          "",
          "We have received your DPDP grievance/request and will respond within 30 days as required.",
          "",
          `Reference ID: ${refId}`,
          `Request type: ${requestType}`,
          "",
          "If you have additional information, please reply to this email.",
        ].join("\n"),
      });
      if (!officerSent || !ackSent) {
        // Saved but not mailed: the officer must find it in grievance_requests.
        log.error("grievance_saved_not_mailed", { id: refId, officerSent, ackSent });
      }

      return res.status(200).json({ success: true, id: insertRes.rows[0]?.id });
    } catch (err: any) {
      console.error("Grievance endpoint error:", err);
      return res.status(500).json({ error: "Internal Server Error" });
    }
  });

  /* ── Agent: Create Profile ───────────────────────────────────────────── */

  app.post("/api/agent/create-profile", async (req, res) => {
    try {
      const {
        id, email, full_name, phone, city, experience_years, invite_code, marketing_consent,
        // Agent signup asks "solo advisor or agency". An agency's answer rides
        // in on THIS call rather than a second endpoint, because this is the
        // one that already copes with having no session yet (the
        // email-confirmation path) and already proves the id is a real auth
        // user. A separate unauthenticated endpoint would be a second door to
        // guard for no benefit.
        account_type, agency_name, seats_wanted,
      } = req.body;

      if (!id || !email || !full_name) {
        return res
          .status(400)
          .json({ error: "Missing required fields: id, email, full_name" });
      }

      // Anti-spoofing: a profile may only be created for a real Supabase auth
      // user. If the signup flow already has a session, the bearer token MUST
      // match the id; if there's no session yet (e.g. email-confirmation mode),
      // verify the id corresponds to an existing auth user before inserting.
      const authHeader = req.headers["authorization"] as string | undefined;
      let authEmail: string | undefined;
      let authCreatedAt: string | undefined;
      if (authHeader?.startsWith("Bearer ")) {
        const { data: { user }, error } = await supabaseAdmin.auth.getUser(authHeader.slice(7));
        if (error || !user || user.id !== id) {
          return res.status(403).json({ error: "Token does not match the profile being created" });
        }
        authEmail = user.email ?? undefined;
        authCreatedAt = user.created_at;
      } else {
        const { data, error } = await supabaseAdmin.auth.admin.getUserById(id);
        if (error || !data?.user) {
          return res.status(403).json({ error: "Unknown user id" });
        }
        authEmail = data.user.email ?? undefined;
        authCreatedAt = data.user.created_at;
      }
      // The stored email is the one the auth user signed up with, never a value
      // the request body chose.
      if (authEmail && String(email).trim().toLowerCase() !== authEmail.toLowerCase()) {
        return res.status(403).json({ error: "Email does not match the account being created" });
      }

      // A personal (consumer) login must not quietly gain an agents row: once it
      // exists, requireIndividual and bootstrap refuse the login, which locks
      // the person out of their own portfolio. With the invite code gone, this
      // is the server-side check that stands in for it. An existing advisor row
      // (a retry) is left alone.
      const existingAgent = await pool.query("SELECT 1 FROM agents WHERE id = $1", [id]);
      if (!existingAgent.rowCount) {
        const personal = await pool.query("SELECT 1 FROM individual_profiles WHERE id = $1", [id]);
        if (personal.rowCount) {
          return res.status(409).json({ error: "PERSONAL_ACCOUNT", message: "This email is already used for a personal IndSure account." });
        }
      }

      // Signup is open (founder, 2026-11-02): the invite code is optional. When
      // one comes along (a team invite link, an old shared link) and it is still
      // spendable, it is spent and recorded on the agent for attribution, in the
      // same transaction as the agent row. A code that is stale or used up never
      // costs anyone their signup: the account is created without it.
      const code = String(invite_code || "").trim().toUpperCase();
      let codeSpent = false;
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const ins = await c.query(
          `INSERT INTO agents (id, email, full_name, name, phone, city, location, experience_years, invite_code, consent_given_at, marketing_consent)
           VALUES ($1, $2, $3, $3, $4, $5, $5, $6, NULL, NOW(), $7)
           ON CONFLICT (id) DO NOTHING`,
          [
            id,
            authEmail ?? email,
            full_name,
            phone || null,
            city || null,
            experience_years || 0,
            marketing_consent ?? false,
          ]
        );
        // rowCount 0 = this profile already exists (a retry); any code was
        // spent when it was created, so there is nothing to spend again.
        if (ins.rowCount && code) {
          // A no-limit code is single-use (used_by marks it), a counted code
          // spends one of max_uses, and an expired or switched-off code is skipped.
          const spent = await c.query(
            `UPDATE invite_codes SET
               used_by      = CASE WHEN max_uses IS NULL THEN $2 ELSE used_by END,
               is_active    = CASE WHEN max_uses IS NULL THEN false ELSE is_active END,
               current_uses = CASE WHEN max_uses IS NULL THEN current_uses ELSE COALESCE(current_uses, 0) + 1 END,
               used_at      = NOW()
             WHERE code = $1
               AND is_active = true
               AND (expires_at IS NULL OR expires_at > NOW())
               AND ((max_uses IS NULL AND used_by IS NULL)
                 OR (max_uses IS NOT NULL AND COALESCE(current_uses, 0) < max_uses))`,
            [code, id]
          );
          if (spent.rowCount) {
            await c.query("UPDATE agents SET invite_code = $2 WHERE id = $1", [id, code]);
            codeSpent = true;
          }
        }
        if (ins.rowCount) {
          // Free plan: 3 health policy checks (founder, 2026-11-02). Nothing else in the app
          // grants them; DO NOTHING keeps any seed a database trigger already made.
          await c.query(
            `INSERT INTO agent_credits (agent_id, balance) VALUES ($1, 3) ON CONFLICT (agent_id) DO NOTHING`,
            [id]
          );
          // Invite-era rules keep today's full Free: anyone who joined with a valid code, and
          // any login made before the cutover (a signup that failed and is finished later).
          // In a savepoint so a database without migration 032 still completes the signup.
          const cutoff = Date.parse(process.env.FREE_TIER_CUTOFF || "");
          const predates = !!authCreatedAt && Number.isFinite(cutoff) && Date.parse(authCreatedAt) < cutoff;
          if (codeSpent || predates) {
            await c.query("SAVEPOINT free_access");
            try {
              await c.query("UPDATE agents SET free_full_access = true WHERE id = $1", [id]);
              await c.query("RELEASE SAVEPOINT free_access");
            } catch (e: any) {
              await c.query("ROLLBACK TO SAVEPOINT free_access");
              log.error("free_full_access_not_set", { agentId: id, message: e?.message ?? String(e) });
            }
          }
        }
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        c.release();
      }

      // Agency signup: record the ask. This does NOT create a team and does not
      // grant a seat — the Agency tier has a five-seat minimum and no self-serve
      // billing, so provisioning stays an admin action (migration 018).
      //
      // Deliberately non-fatal: the account is already created above, and
      // losing the agency detail must never cost someone their signup. We log
      // it loudly and let them through; the portal shows nothing is pending, so
      // a dropped request surfaces as "not on a team" rather than a silent lie.
      let enterpriseCaptured = false;
      if (String(account_type || "").toLowerCase() === "agency" && String(agency_name || "").trim()) {
        try {
          const seats = Number(seats_wanted);
          await pool.query(
            `INSERT INTO team_requests (agent_id, agency_name, seats_wanted, contact_phone)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (agent_id) WHERE status = 'pending' DO NOTHING`,
            [
              id,
              String(agency_name).trim().slice(0, 200),
              Number.isInteger(seats) && seats >= 1 ? Math.min(seats, 500) : null,
              phone || null,
            ]
          );
          enterpriseCaptured = true;
        } catch (e: any) {
          log.error("team_request_capture_failed", {
            agentId: id, message: e?.message ?? String(e),
          });
        }
      }

      return res.json({ success: true, enterpriseCaptured });
    } catch (err: any) {
      console.error("Create profile error:", err);
      res.status(500).json({ error: err.message || "Failed to create agent profile" });
    }
  });

  /* ── Agent: Get Own Profile ──────────────────────────────────────────── */

  app.get("/api/agent/me", async (req, res) => {
    try {
      const userId = await verifyJwt(req, res);
      if (!userId) return;

      const result = await pool.query(
        `SELECT id, email, full_name, name, phone, phone AS phone_number, city, location,
                role, status, is_admin, partnered_companies, created_at, NULL AS firm_name
         FROM agents WHERE id = $1`,
        [userId]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({ error: "Agent not found" });
      }

      return res.json(result.rows[0]);
    } catch (err: any) {
      console.error("Get agent me error:", err);
      res.status(500).json({ error: err.message || "Internal server error" });
    }
  });

  /* ── Agent: Update Profile ───────────────────────────────────────────── */

  app.patch("/api/agent/update-profile", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;

    const { full_name, phone_number, city } = req.body;

    try {
      const result = await pool.query(
        `UPDATE agents
         SET full_name = COALESCE($1, full_name),
             phone     = COALESCE($2, phone),
             city      = COALESCE($3, city)
         WHERE id = $4
         RETURNING *`,
        [full_name ?? null, phone_number ?? null, city ?? null, agentId]
      );

      if (result.rowCount === 0) {
        return res.status(404).json({ error: "Agent not found" });
      }

      res.json(result.rows[0]);
    } catch (error: any) {
      console.error("Error updating agent profile:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Retired: the old batch pipeline and switch recommendation ─────────
     No screen calls these any more, but they stayed live: any signed-in user could run
     health audits with no check charged, and trigger-batch-process fetched whatever
     pdf_url it was given from the server. Registered first, so the old handlers below
     never run. Delete them for good once this has been live a while. */
  app.post(
    ["/api/agent/create-batch", "/api/agent/add-client", "/api/agent/trigger-batch-process", "/api/agent/switch-recommendation"],
    (_req, res) => { res.status(410).json({ error: "This feature has been retired." }); },
  );

  /* ── Agent: Create Batch ─────────────────────────────────────────────── */

  app.post("/api/agent/create-batch", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;

      const { total_count } = req.body;
      if (!total_count) {
        return res.status(400).json({ error: "Missing total_count" });
      }

      const result = await pool.query(
        `INSERT INTO batch_uploads (agent_id, total, processed_count, status)
         VALUES ($1, $2, 0, 'pending')
         RETURNING id, agent_id, total, processed_count, status, created_at`,
        [agentId, total_count]
      );

      return res.json(result.rows[0]);
    } catch (err: any) {
      console.error("Create batch error:", err);
      res.status(500).json({ error: err.message || "Failed to create batch" });
    }
  });

  /* ── Agent: Add Client ───────────────────────────────────────────────── */

  app.post("/api/agent/add-client", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;

      const { batch_id, policy_name, pdf_url } = req.body;
      if (!batch_id || !pdf_url) {
        return res.status(400).json({ error: "Missing required fields" });
      }

      // Ensure the batch belongs to the caller before attaching a client to it.
      const batchCheck = await pool.query(
        "SELECT id FROM batch_uploads WHERE id = $1 AND agent_id = $2",
        [batch_id, agentId]
      );
      if (batchCheck.rows.length === 0) {
        return res.status(404).json({ error: "Batch not found" });
      }

      const result = await pool.query(
        `INSERT INTO clients (agent_id, batch_id, policy_name, pdf_url, status)
         VALUES ($1, $2, $3, $4, 'pending')
         RETURNING id`,
        [agentId, batch_id, policy_name || "Unknown Policy", pdf_url]
      );

      return res.json(result.rows[0]);
    } catch (err: any) {
      console.error("Add client error:", err);
      res.status(500).json({ error: err.message || "Failed to add client" });
    }
  });

  /* ── Agent: Trigger Batch Processing ────────────────────────────────── */

  app.post("/api/agent/trigger-batch-process", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;

    const { batchId } = req.body;
    if (!batchId) return res.status(400).json({ error: "batchId is required" });

    res.json({ status: "started", batchId });

    (async () => {
      try {

        // ATOMIC CLAIM: flip pending -> processing in a single statement and take
        // only the rows THIS call actually claimed. If trigger-batch-process is
        // fired twice for the same batch (double-submit, client retry on the
        // fire-and-forget request, remount), the second run's UPDATE matches no
        // 'pending' rows and returns [], so nothing is audited twice. Scoped to
        // the caller's agent_id so a batch id can't be processed cross-agent.
        const clientsRes = await pool.query(
          `UPDATE clients SET status = 'processing'
             WHERE batch_id = $1 AND agent_id = $2 AND status = 'pending'
           RETURNING *`,
          [batchId, agentId]
        );
        const clients = clientsRes.rows;

        for (const client of clients) {
          try {
            let downloadUrl = client.pdf_url;

            if (
              downloadUrl &&
              downloadUrl.includes("/storage/v1/object/sign/")
            ) {
              try {
                const urlParsed = new URL(downloadUrl);
                const pathMatch = urlParsed.pathname.match(
                  /\/object\/sign\/([^?]+)/
                );
                if (pathMatch) {
                  const [bucket, ...rest] = pathMatch[1].split("/");
                  const storagePath = rest.join("/");
                  const { data: freshSign, error: signErr } =
                    await supabaseAdmin.storage
                      .from(bucket)
                      .createSignedUrl(storagePath, 60 * 60);
                  if (!signErr && freshSign?.signedUrl) {
                    downloadUrl = freshSign.signedUrl;
                  }
                }
              } catch (e) {
                console.warn(
                  `[Batch ${batchId}] Could not refresh signed URL, using original.`,
                  e
                );
              }
            }

            const storageRes = await fetch(downloadUrl);
            if (!storageRes.ok)
              throw new Error(`Failed to download PDF: ${storageRes.statusText}`);
            const buffer = await storageRes.arrayBuffer();

            if (!fs.existsSync("uploads"))
              fs.mkdirSync("uploads", { recursive: true });
            const tempFilePath = `uploads/temp-${client.id}.pdf`;
            fs.writeFileSync(tempFilePath, Buffer.from(buffer));
            const batchSource: TextSource = { fromScan: false };
            const policyText = await extractPolicyText({
              path: tempFilePath,
              mimetype: "application/pdf",
            } as any, undefined, batchSource);
            fs.unlinkSync(tempFilePath);

            const analysisResult = await runAnalysisPipeline(policyText, "health", {
              route: "/api/agent/trigger-batch-process",
              sourceType: "agent",
              actorId: agentId,
              clientId: client.id,
            });

            if (analysisResult.status === "completed") {
              const r = analysisResult.result;
              const meta = analysisResult.metadata || {};
              await pool.query(
                `UPDATE clients SET
                  status = 'done',
                  score = $2,
                  flaws = $3,
                  report_data = $4,
                  policyholder_name = $5,
                  insurer = $6,
                  sum_insured = $7,
                  expiry_date = $8
                 WHERE id = $1`,
                [
                  client.id,
                  r.audit_score?.score || 0,
                  JSON.stringify(r.final_verdict?.key_failure_points || []),
                  JSON.stringify(batchSource.fromScan ? { ...r, [READ_FROM_SCAN_KEY]: true } : r),
                  r.identity?.insured_names?.[0] || null,
                  meta.insurer || null,
                  r.coverage_structure?.base_sum_insured || null,
                  r.policy_timeline?.policy_expiry_date || null,
                ]
              );
              await saveHolderAndLink({
                clientId: client.id,
                agentId,
                holder: analysisResult.holder,
                holderName: r.identity?.insured_names?.[0] || null,
              });
            } else {
              await pool.query(
                "UPDATE clients SET status = 'error', error_message = $2 WHERE id = $1",
                [client.id, analysisResult.error]
              );
            }

            await pool.query(
              "UPDATE batch_uploads SET processed_count = processed_count + 1 WHERE id = $1",
              [batchId]
            );
          } catch (clientErr: any) {
            console.error(
              `[Batch ${batchId}] Error processing client ${client.id}:`,
              clientErr
            );
            await pool.query(
              "UPDATE clients SET status = 'error', error_message = $2 WHERE id = $1",
              [client.id, clientErr.message]
            );
          }
        }

        await pool.query(
          "UPDATE batch_uploads SET status = 'done' WHERE id = $1",
          [batchId]
        );

        const batchInfo = await pool.query(
          "SELECT agent_id, total FROM batch_uploads WHERE id = $1",
          [batchId]
        );
        if (batchInfo.rows[0]) {
          await pool.query(
            "INSERT INTO notifications (agent_id, message, type, link) VALUES ($1, $2, $3, $4)",
            [
              batchInfo.rows[0].agent_id,
              `Your ${batchInfo.rows[0].total} policies have been analyzed. View results →`,
              "analysis_complete",
              "/agent/dashboard",
            ]
          );
        }

      } catch (batchErr: any) {
        console.error(`[Batch ${batchId}] Batch processing failed:`, batchErr);
      }
    })();
  });

  /* ── Agent: Switch Recommendation ───────────────────────────────────── */

  app.post("/api/agent/switch-recommendation", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;

    const { client_id } = req.body;
    if (!client_id)
      return res.status(400).json({ error: "client_id is required" });

    try {
      const clientRes = await pool.query(
        "SELECT agent_id, insurer, flaws, score FROM clients WHERE id = $1 AND agent_id = $2",
        [client_id, agentId]
      );

      if (clientRes.rows.length === 0) {
        return res.status(404).json({ error: "Client not found" });
      }

      recordAccess(req, agentId, client_id, "view_client");
      const client = clientRes.rows[0];

      const empanelRes = await pool.query(
        "SELECT insurer_name FROM empanelments WHERE agent_id = $1",
        [client.agent_id]
      );
      const empanelledInsurers = empanelRes.rows.map((r) => r.insurer_name);

      const flaws =
        typeof client.flaws === "string"
          ? JSON.parse(client.flaws)
          : client.flaws || [];

      const systemPrompt = `You are an expert health insurance advisor. Given a client's current policy flaws, recommend the single best alternative policy.
Prioritize: no room rent cap, no co-payment, full restoration.
Available empanelled insurers for this advisor: ${empanelledInsurers.join(", ") || "all major Indian insurers"}.
If no empanelled insurer has a better option, broaden to all major Indian insurers (Star, Care, Niva Bupa, HDFC Ergo, ICICI Lombard).
Return ONLY a JSON object:
{
  "recommended_insurer": string,
  "recommended_plan": string,
  "improvements": string[],
  "premium_delta": string,
  "confidence": "high" | "medium"
}`;

      const userContent = `Current Insurer: ${client.insurer || "Unknown"}
Current Score: ${client.score || 0}/100
Current Flaws: ${JSON.stringify(flaws.slice(0, 5))}`;

      const aiResponse = await AIService.generateContent(
        systemPrompt,
        userContent,
        undefined,
        { feature: "switch_reco", route: "/api/agent/switch-recommendation", sourceType: "agent", actorId: agentId }
      );

      let recommendation: any;
      try {
        const cleaned = aiResponse.replace(/```json|```/g, "").trim();
        recommendation = JSON.parse(cleaned);
      } catch (parseErr) {
        console.error("Failed to parse switch recommendation:", aiResponse);
        return res
          .status(500)
          .json({ error: "Failed to generate recommendation" });
      }

      return res.json(recommendation);
    } catch (err: any) {
      console.error("Switch recommendation error:", err);
      return res.json({
        recommended_insurer: "Niva Bupa",
        recommended_plan: "ReAssure 2.0",
        improvements: [
          "No room rent capping",
          "Unlimited restoration",
          "Zero co-payment",
        ],
        premium_delta: "~₹2,000/yr more",
        confidence: "medium",
      });
    }
  });

  /* ── Agent: Upload a policy onto a LEAD (light, OCR-optional) ─────────────
   * Stores a prospect's existing policy file against an agent_leads row and,
   * if asked, runs the cheap OCR-only data-entry extraction (motor/life/
   * travel/property) to prefill insurer / policy name / holder / premium /
   * due date. No forensic analysis, no credits. Manual add + all edits go
   * straight through supabase-js (RLS); this endpoint is only for the file +
   * OCR step, which needs storage-admin and the extraction pipeline.
   */
  app.post(
    "/api/agent/leads/:leadId/policy",
    signedInBeforeUpload,
    (req, res, next) => {
      upload.single("file")(req, res, (err: any) => {
        if (err) {
          console.error("LEAD POLICY MULTER ERROR:", err);
          return res.status(400).json({ error: "File upload failed: " + (err.message || "Unknown error") });
        }
        next();
      });
    },
    async (req, res) => {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;

      if (await isLimitedFree(agentId)) {
        try { if (req.file?.path) fs.unlinkSync(req.file.path); } catch { /* best effort */ }
        return res.status(403).json(NEEDS_UPGRADE);
      }

      const { leadId } = req.params;
      try {
        const leadRes = await pool.query(
          "SELECT id FROM agent_leads WHERE id = $1 AND agent_id = $2",
          [leadId, agentId]
        );
        if (leadRes.rows.length === 0) return res.status(404).json({ error: "Lead not found" });

        const type = String(req.body.type || "motor").toLowerCase();
        const wantOcr = String(req.body.ocr) === "true";

        // Manual fields (overrides; win over OCR when provided).
        const manual = {
          insurer: req.body.insurer || null,
          policy_name: req.body.policy_name || null,
          policyholder_name: req.body.policyholder_name || null,
          premium: req.body.premium ? Number(req.body.premium) : null,
          due_date: req.body.due_date || null,
        };

        const policyId = crypto.randomUUID();
        let fileUrl: string | null = null;
        let fileName: string | null = null;
        let extracted: any = null;
        let ocrSkipped = false; // OCR asked for but no allowance left
        let ocrFailed = false; // OCR ran but could not read the file
        const ocr: Record<string, any> = {};

        if (req.file) {
          const file = req.file;
          fileName = file.originalname;

          if (wantOcr && isDataEntryType(type)) {
            // OCR here is the same paid Gemini call as the upload lane, so it
            // draws from the agent's OCR allowance. If the balance is spent we
            // skip OCR (rather than 403) so the file + manual fields still save.
            const ocrBalance = await ensureOcrBalance(agentId);
            if (ocrBalance <= 0) {
              ocrSkipped = true;
            } else {
              try {
                const leadSource: TextSource = { fromScan: false };
                const text = await extractPolicyText(file, {
                  feature: "image_ocr",
                  route: "/api/agent/data-entry",
                  sourceType: "agent",
                  actorId: agentId,
                }, leadSource);
                const extraction = await extractStructuredData(text, type, {
                  route: "/api/agent/data-entry",
                  sourceType: "agent",
                  actorId: agentId,
                }, leadSource);
                if (extraction.status !== "completed") ocrFailed = true;
                if (extraction.status === "completed") {
                  await consumeOcr(agentId);
                  extracted = extraction.data;
                  const shared = deriveSharedColumns(type, extraction.data);
                  ocr.insurer = shared.insurer ?? null;
                  ocr.policy_name = shared.policy_name ?? null;
                  ocr.policyholder_name = shared.policyholder_name ?? null;
                  ocr.premium = extraction.data?.premium != null ? Number(extraction.data.premium) : null;
                  ocr.due_date = shared.expiry_date ?? null;
                }
              } catch (ocrErr: any) {
                ocrFailed = true;
                console.warn(`[lead-policy ${policyId}] OCR failed:`, ocrErr?.message);
              }
            }
          }

          try {
            const fileBuffer = fs.readFileSync(file.path);
            const ext = safeExt(file.originalname);
            const storagePath = `${agentId}/lead-policies/${policyId}.${ext}`;
            const { error: upErr } = await supabaseAdmin.storage
              .from(PDF_BUCKET)
              .upload(storagePath, fileBuffer, { contentType: file.mimetype || "application/pdf", upsert: true });
            if (upErr) {
              console.error(`[lead-policy ${policyId}] storage upload failed:`, upErr.message);
            } else {
              const { data: signed } = await supabaseAdmin.storage
                .from(PDF_BUCKET)
                .createSignedUrl(storagePath, 60 * 60 * 24 * 365);
              fileUrl = signed?.signedUrl ?? null;
            }
          } catch (storeErr: any) {
            console.error(`[lead-policy ${policyId}] storage error:`, storeErr?.message);
          } finally {
            if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
          }
        }

        // OCR fills blanks; an explicitly typed manual value always wins.
        const pick = (k: string) => (manual as any)[k] ?? ocr[k] ?? null;
        const ins = await pool.query(
          `INSERT INTO lead_policies (
             id, lead_id, agent_id, insurance_type, insurer, policy_name,
             policyholder_name, premium, due_date, file_url, file_name, extracted_data
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
          [
            policyId, leadId, agentId, type,
            pick("insurer"), pick("policy_name"), pick("policyholder_name"),
            pick("premium"), pick("due_date"), fileUrl, fileName,
            extracted ? JSON.stringify(extracted) : null,
          ]
        );
        // The row is saved either way; these tell the advisor what did not happen.
        return res.json({
          ...ins.rows[0],
          ocr_skipped: ocrSkipped,
          ocr_failed: ocrFailed,
          file_stored: !req.file || !!fileUrl,
        });
      } catch (err: any) {
        console.error("create lead policy error:", err);
        return res.status(500).json({ error: "Could not save the policy" });
      }
    }
  );

  /* ═══════════════════════════════════════════════════════════════════════
   * CLAIMS DESK
   *
   * An advisor tracks a customer's health claim from first consultation to
   * settlement letter. ZERO AI in this lane: no OCR, no extraction, no scoring.
   * Every field is typed. Note that the extraction pipeline is deliberately NOT
   * referenced anywhere below — adding a model call here should require a
   * visible new import, not a quiet flag flip.
   *
   * Retention: documents live 30 days from the FIRST upload, extendable once by
   * 30 more while the claim is open, hard ceiling 60. The daily sweep that
   * actually destroys them lives in index.ts next to the other lifecycle jobs.
   * ═══════════════════════════════════════════════════════════════════════ */

  const CLAIM_RETENTION_DAYS = 30;
  const CLAIM_EXTENSION_DAYS = 30;
  // Extend unlocks this many days before purge_at — i.e. day 25 of the first 30.
  const CLAIM_EXTEND_UNLOCK_DAYS = 5;

  const CLAIM_TERMINAL = ["settled", "rejected"];
  const CLAIM_STATUSES = [
    "opened", "docs_received", "submitted", "under_process",
    "query_raised", "settled", "rejected",
  ];

  // Ownership check. Every claim route starts here, so a claim id from another
  // agent is a 404 rather than a 403 — we do not confirm the row exists.
  async function claimForAgent(claimId: string, agentId: string) {
    const r = await pool.query(
      "SELECT * FROM claims WHERE id = $1 AND agent_id = $2",
      [claimId, agentId]
    );
    return r.rows[0] ?? null;
  }

  async function logClaimEvent(
    claimId: string, agentId: string, status: string, note?: string | null
  ) {
    try {
      await pool.query(
        `INSERT INTO claim_events (claim_id, agent_id, status, note)
         VALUES ($1, $2, $3, $4)`,
        [claimId, agentId, status, note ?? null]
      );
    } catch (e: any) {
      // The timeline is a record, not a gate — never fail the caller for it.
      console.error(`[claims ${claimId}] event log failed:`, e?.message ?? e);
    }
  }

  // Amounts arrive as free text from a phone keyboard: "1,85,000", "₹185000",
  // "185000 ". Number() returns NaN for the first two, and anything wider than
  // the column used to reach Postgres and come back as "numeric field
  // overflow" — which the advisor saw as a bare 500 mid-way through closing a
  // claim. Parse defensively here and let the caller answer 400 in words.
  const CLAIM_AMOUNT_MAX = 999999999999.99; // numeric(14,2)
  function parseMoney(
    raw: unknown
  ): { ok: true; value: number | null } | { ok: false; message: string } {
    if (raw == null || raw === "") return { ok: true, value: null };
    const cleaned = String(raw).replace(/[₹,\s_]/g, "");
    if (cleaned === "") return { ok: true, value: null };
    const n = Number(cleaned);
    if (!Number.isFinite(n)) return { ok: false, message: "Enter the amount in numbers only." };
    if (n < 0) return { ok: false, message: "Amount cannot be negative." };
    if (n > CLAIM_AMOUNT_MAX) return { ok: false, message: "That amount is too large. Check the figure." };
    return { ok: true, value: Math.round(n * 100) / 100 };
  }

  // An insurer cannot pay out more than was asked for, so a settled figure
  // above the claimed one is a typo — usually a digit too many, which is
  // exactly the mistake that matters here because these two numbers are what
  // the advisor's track record is computed from.
  //
  // Checked as a PAIR, not per field: editing the CLAIMED amount downward
  // breaks the relationship just as surely as raising the settled one, so both
  // write paths compare the values the row will actually end up holding.
  function checkAmountPair(
    claimed: unknown,
    settled: unknown
  ): { ok: true } | { ok: false; message: string } {
    if (claimed == null || settled == null) return { ok: true };
    const c = Number(claimed);
    const s = Number(settled);
    if (!Number.isFinite(c) || !Number.isFinite(s)) return { ok: true };
    if (s > c) {
      return {
        ok: false,
        message: `The settled amount cannot be more than the amount claimed (₹${c.toLocaleString("en-IN")}).`,
      };
    }
    return { ok: true };
  }

  // Closing a claim destroys its personal and case documents immediately —
  // the purpose they were collected for has ended, so holding them to the
  // 30-day mark would be keeping identity documents for no reason. The outcome
  // letter is what survives; it is the proof the advisor closes claims.
  //
  // Same ordering as the sweeps: objects first, rows second.
  async function purgeClaimWorkingDocuments(claimId: string, agentId: string) {
    const { rows: docs } = await pool.query(
      `SELECT id, storage_path FROM claim_documents
        WHERE claim_id = $1 AND category IN ('personal','case')`,
      [claimId]
    );
    if (docs.length > 0) {
      const { error } = await supabaseAdmin.storage
        .from(PDF_BUCKET)
        .remove(docs.map((d: any) => d.storage_path));
      if (error) {
        console.error(`[claims ${claimId}] close-purge objects failed:`, error.message);
        return 0; // leave the rows; the daily sweep retries the pair together
      }
      await pool.query("DELETE FROM claim_documents WHERE id = ANY($1::uuid[])", [
        docs.map((d: any) => d.id),
      ]);
    }
    // Only stamp when something was actually destroyed. Stamping a claim that
    // never held a working document would make the UI announce a deletion that
    // never happened, and would hide the piles on a claim that may be reopened.
    if (docs.length > 0) {
      await pool.query(
        "UPDATE claims SET documents_purged_at = COALESCE(documents_purged_at, now()) WHERE id = $1",
        [claimId]
      );
      await logClaimEvent(
        claimId, agentId, "documents_purged",
        `${docs.length} document(s) deleted on closing. The insurer's letter is kept.`
      );
    }
    return docs.length;
  }

  // A claim ends one way or the other. If a settlement letter was uploaded and
  // the claim is then rejected (or the advisor changes his mind mid-dialog),
  // the losing letter is removed rather than left sitting alongside the winner
  // — two contradictory outcomes on one claim is not a record anyone can show.
  async function dropContradictingOutcomeDocs(claimId: string, keepKind: "settled" | "rejected") {
    const losing = keepKind === "settled" ? "Rejection letter" : "Settlement letter";
    const { rows } = await pool.query(
      `SELECT id, storage_path FROM claim_documents
        WHERE claim_id = $1 AND category = 'outcome' AND doc_type = $2`,
      [claimId, losing]
    );
    if (rows.length === 0) return;
    const { error } = await supabaseAdmin.storage
      .from(PDF_BUCKET)
      .remove(rows.map((r: any) => r.storage_path));
    if (error) {
      console.error(`[claims ${claimId}] contradicting outcome remove failed:`, error.message);
      return;
    }
    await pool.query("DELETE FROM claim_documents WHERE id = ANY($1::uuid[])", [
      rows.map((r: any) => r.id),
    ]);
  }

  async function openQueryCount(claimId: string): Promise<number> {
    const r = await pool.query(
      "SELECT count(*)::int AS c FROM claim_queries WHERE claim_id = $1 AND resolved_on IS NULL",
      [claimId]
    );
    return r.rows[0]?.c ?? 0;
  }

  /* ── Agent: list claims ───────────────────────────────────────────────── */
  app.get("/api/agent/claims", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;
    try {
      const result = await pool.query(
        `SELECT c.*,
                cu.name  AS customer_name,
                cu.phone AS customer_phone,
                (SELECT count(*)::int FROM claim_queries q
                   WHERE q.claim_id = c.id AND q.resolved_on IS NULL) AS open_queries,
                (SELECT count(*)::int FROM claim_queries q
                   WHERE q.claim_id = c.id)                            AS total_queries,
                (SELECT count(*)::int FROM claim_documents d
                   WHERE d.claim_id = c.id)                            AS document_count,
                CASE WHEN c.purge_at IS NULL THEN NULL
                     ELSE GREATEST(0, EXTRACT(DAY FROM (c.purge_at - now()))::int)
                END AS days_to_purge
           FROM claims c
           LEFT JOIN customers cu ON cu.id = c.customer_id
          WHERE c.agent_id = $1
          ORDER BY
            -- Needs-attention first: open queries, then nearest purge, then new.
            (SELECT count(*) FROM claim_queries q
               WHERE q.claim_id = c.id AND q.resolved_on IS NULL) DESC,
            c.purge_at ASC NULLS LAST,
            c.created_at DESC`,
        [agentId]
      );
      return res.json(result.rows);
    } catch (err: any) {
      console.error("list claims error:", err);
      return res.status(500).json({ error: "Could not load claims" });
    }
  });

  /* ── Agent: open a claim ──────────────────────────────────────────────── */
  app.post("/api/agent/claims", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;
    if (await isLimitedFree(agentId)) return res.status(403).json(NEEDS_UPGRADE);

    const {
      customer_id, new_customer_name, new_customer_phone,
      claim_type, insurer, tpa, policy_number, hospital, ailment,
      claimed_amount, admitted_on, discharged_on, client_id,
    } = req.body ?? {};

    const type = String(claim_type || "reimbursement").toLowerCase();
    if (type !== "cashless" && type !== "reimbursement") {
      return res.status(400).json({ error: "claim_type must be cashless or reimbursement" });
    }

    try {
      // Resolve the customer: an existing one this agent owns, or create it
      // inline so a walk-in claim never forces a detour through Customers.
      let resolvedCustomerId: string | null = null;
      if (customer_id) {
        const own = await pool.query(
          "SELECT id FROM customers WHERE id = $1 AND agent_id = $2",
          [customer_id, agentId]
        );
        if (own.rows.length === 0) return res.status(404).json({ error: "Customer not found" });
        resolvedCustomerId = customer_id;
      } else if (new_customer_name) {
        const created = await pool.query(
          `INSERT INTO customers (agent_id, name, phone) VALUES ($1, $2, $3) RETURNING id`,
          [agentId, String(new_customer_name).trim(), new_customer_phone || null]
        );
        resolvedCustomerId = created.rows[0].id;
      } else {
        return res.status(400).json({ error: "Pick a customer, or give a name for a new one" });
      }

      const money = parseMoney(claimed_amount);
      if (!money.ok) return res.status(400).json({ error: "BAD_AMOUNT", message: money.message });

      const ins = await pool.query(
        `INSERT INTO claims
           (agent_id, customer_id, claim_type, insurer, tpa, policy_number,
            hospital, ailment, claimed_amount, admitted_on, discharged_on)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING *`,
        [
          agentId, resolvedCustomerId, type,
          insurer || null, tpa || null, policy_number || null,
          hospital || null, ailment || null,
          money.value,
          admitted_on || null, discharged_on || null,
        ]
      );
      const claim = ins.rows[0];
      // Which policy it is on. Best effort: the column arrives with migration 040.
      if (typeof client_id === "string" && /^[0-9a-f-]{36}$/i.test(client_id)) {
        try {
          const linked = await pool.query(
            `UPDATE claims SET client_id = $1 WHERE id = $2 AND agent_id = $3
                AND EXISTS (SELECT 1 FROM clients WHERE id = $1 AND agent_id = $3) RETURNING client_id`,
            [client_id, claim.id, agentId]
          );
          if (linked.rows[0]) claim.client_id = linked.rows[0].client_id;
        } catch (e: any) {
          if (e?.code !== "42703") console.error("claim policy link failed:", e?.message);
        }
      }
      await logClaimEvent(claim.id, agentId, "opened", "Claim opened");
      void recordAccess(req, agentId, claim.id, "claim_open");
      return res.json(claim);
    } catch (err: any) {
      console.error("create claim error:", err);
      return res.status(500).json({ error: "Could not open the claim" });
    }
  });

  /* ── Agent: one claim, with documents, queries and timeline ───────────── */
  app.get("/api/agent/claims/:id", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;
    try {
      const c = await pool.query(
        `SELECT c.*, cu.name AS customer_name, cu.phone AS customer_phone,
                CASE WHEN c.purge_at IS NULL THEN NULL
                     ELSE GREATEST(0, EXTRACT(DAY FROM (c.purge_at - now()))::int)
                END AS days_to_purge,
                (c.purge_at IS NOT NULL
                   AND NOT c.extension_used
                   AND c.status NOT IN ('settled','rejected')
                   AND now() >= c.purge_at - make_interval(days => $3)) AS can_extend
           FROM claims c
           LEFT JOIN customers cu ON cu.id = c.customer_id
          WHERE c.id = $1 AND c.agent_id = $2`,
        [req.params.id, agentId, CLAIM_EXTEND_UNLOCK_DAYS]
      );
      if (c.rows.length === 0) return res.status(404).json({ error: "Claim not found" });

      const [docs, queries, events] = await Promise.all([
        pool.query(
          `SELECT id, claim_id, query_id, category, doc_type, filename,
                  file_size, mime_type, uploaded_at
             FROM claim_documents WHERE claim_id = $1
            ORDER BY uploaded_at ASC`,
          [req.params.id]
        ),
        pool.query(
          "SELECT * FROM claim_queries WHERE claim_id = $1 ORDER BY seq ASC",
          [req.params.id]
        ),
        pool.query(
          "SELECT * FROM claim_events WHERE claim_id = $1 ORDER BY occurred_at ASC",
          [req.params.id]
        ),
      ]);

      void recordAccess(req, agentId, req.params.id, "claim_view");
      // storage_path is deliberately not returned — the browser never needs it,
      // and a URL is minted per document through the route below.
      return res.json({
        ...c.rows[0],
        documents: docs.rows,
        queries: queries.rows,
        events: events.rows,
      });
    } catch (err: any) {
      console.error("get claim error:", err);
      return res.status(500).json({ error: "Could not load the claim" });
    }
  });

  /* ── Agent: edit the typed fields ─────────────────────────────────────────
   * Every accepted change is written to the timeline in words — "Insurer: Tata
   * → Tata AIG" — because on a record whose documents are destroyed on a clock,
   * the history of what the advisor asserted and when IS the audit trail. A
   * silent edit would leave the timeline claiming things the row no longer says.
   */
  app.patch("/api/agent/claims/:id", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;

    const LABELS: Record<string, string> = {
      insurer: "Insurer", tpa: "TPA", policy_number: "Policy number",
      hospital: "Hospital", ailment: "What happened",
      claimed_amount: "Amount claimed", settled_amount: "Amount settled",
      admitted_on: "Admitted on", discharged_on: "Discharged on",
      claim_type: "Type of claim",
    };
    const MONEY = new Set(["claimed_amount", "settled_amount"]);
    const UUID_LIKE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    const sets: string[] = [];
    const vals: any[] = [];
    const wanted: Record<string, any> = {};

    for (const key of Object.keys(LABELS)) {
      if (req.body?.[key] === undefined) continue;
      let value: any = req.body[key] === "" ? null : req.body[key];
      if (MONEY.has(key)) {
        const parsed = parseMoney(req.body[key]);
        if (!parsed.ok) return res.status(400).json({ error: "BAD_AMOUNT", message: parsed.message });
        value = parsed.value;
      }
      if (key === "claim_type" && value && !["cashless", "reimbursement"].includes(String(value))) {
        return res.status(400).json({ error: "claim_type must be cashless or reimbursement" });
      }
      wanted[key] = value;
      vals.push(value);
      sets.push(`${key} = $${vals.length}`);
    }
    const policyId = req.body?.client_id;
    const linkPolicy = policyId === null || policyId === "" || (typeof policyId === "string" && UUID_LIKE.test(policyId));
    if (sets.length === 0 && !linkPolicy) return res.status(400).json({ error: "Nothing to update" });
    if (sets.length === 0) sets.push("updated_at = now()");

    try {
      const before = await claimForAgent(req.params.id, agentId);
      if (!before) return res.status(404).json({ error: "Claim not found" });

      // Compare what the row will HOLD after this edit, so lowering the claimed
      // amount under an existing settled figure is caught too.
      //
      // Only when the edit actually TOUCHES an amount, though. Rows written
      // before this rule existed can already violate it, and refusing to let
      // the advisor correct the hospital name on such a claim — with an error
      // about amounts he did not touch — would trap the row permanently, with
      // no way to reach the very fields that would fix it.
      const touchesMoney = "claimed_amount" in wanted || "settled_amount" in wanted;
      if (touchesMoney) {
        const nextClaimed = "claimed_amount" in wanted ? wanted.claimed_amount : before.claimed_amount;
        const nextSettled = "settled_amount" in wanted ? wanted.settled_amount : before.settled_amount;
        const pair = checkAmountPair(nextClaimed, nextSettled);
        if (!pair.ok) return res.status(400).json({ error: "BAD_AMOUNT", message: pair.message });
      }

      vals.push(req.params.id, agentId);
      const upd = await pool.query(
        `UPDATE claims SET ${sets.filter((x) => !x.startsWith("updated_at")).map((x) => x + ", ").join("")}updated_at = now()
          WHERE id = $${vals.length - 1} AND agent_id = $${vals.length}
          RETURNING *`,
        vals
      );
      if (upd.rows.length === 0) return res.status(404).json({ error: "Claim not found" });
      if (linkPolicy) {
        const l = await pool.query(
          `UPDATE claims SET client_id = $1::uuid WHERE id = $2 AND agent_id = $3
              AND ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM clients WHERE id = $1::uuid AND agent_id = $3)) RETURNING client_id`,
          [policyId || null, req.params.id, agentId]
        );
        if (l.rows[0]) upd.rows[0].client_id = l.rows[0].client_id;
      }

      // Compare loosely: numerics come back from pg as strings, and an
      // unchanged field resubmitted by the form must not fake a change.
      const show = (v: any) => (v == null || v === "" ? "—" : String(v));
      const changes = Object.entries(wanted)
        .filter(([k, v]) => show((before as any)[k]) !== show(v) && Number((before as any)[k]) !== Number(v as any))
        .map(([k, v]) => `${LABELS[k]}: ${show((before as any)[k])} → ${show(v)}`);

      if (changes.length > 0) {
        await logClaimEvent(req.params.id, agentId, "details_edited", changes.join(" · "));
      }
      return res.json(upd.rows[0]);
    } catch (err: any) {
      console.error("update claim error:", err);
      return res.status(500).json({ error: "Could not save the change" });
    }
  });

  /* ── Agent: move the claim ────────────────────────────────────────────────
   * Deliberately permissive about ORDER. A 40+ advisor logging a claim after
   * the fact should not be told he cannot record what already happened, so any
   * of the non-terminal states can be set at any time. Two hard rules remain:
   * settling or rejecting needs proof attached, and query_raised is owned by
   * the queries routes rather than settable by hand.
   */
  app.post("/api/agent/claims/:id/status", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;

    const next = String(req.body?.status || "").toLowerCase();
    const note = req.body?.note || null;
    const settledAmount = req.body?.settled_amount;
    const proofConsent = req.body?.proof_consent === true;

    if (!CLAIM_STATUSES.includes(next)) {
      return res.status(400).json({ error: "Unknown status" });
    }
    if (next === "query_raised") {
      return res.status(400).json({
        error: "Log the query itself so it keeps its own question and dates.",
        use: "POST /api/agent/claims/:id/queries",
      });
    }

    try {
      const claim = await claimForAgent(req.params.id, agentId);
      if (!claim) return res.status(404).json({ error: "Claim not found" });

      const closing = CLAIM_TERMINAL.includes(next);
      const reopening = CLAIM_TERMINAL.includes(claim.status) && !closing;

      const money = parseMoney(settledAmount);
      if (!money.ok) return res.status(400).json({ error: "BAD_AMOUNT", message: money.message });

      if (money.value != null) {
        const pair = checkAmountPair(claim.claimed_amount, money.value);
        if (!pair.ok) return res.status(400).json({ error: "BAD_AMOUNT", message: pair.message });
      }

      if (closing) {
        // Count only proof that will still be here afterwards. Counting every
        // outcome document would let a settlement letter satisfy a REJECTION
        // and then be deleted as contradicting, closing the claim on nothing.
        const losing = next === "settled" ? "Rejection letter" : "Settlement letter";
        const proof = await pool.query(
          `SELECT count(*)::int AS c FROM claim_documents
            WHERE claim_id = $1 AND category = 'outcome' AND doc_type IS DISTINCT FROM $2`,
          [claim.id, losing]
        );
        if ((proof.rows[0]?.c ?? 0) === 0) {
          return res.status(400).json({
            error: "NEEDS_PROOF",
            message: "Attach the insurer's letter before closing the claim.",
          });
        }
        await dropContradictingOutcomeDocs(claim.id, next as "settled" | "rejected");
      }

      /* Reopening clears the purge state and the retention clock.

         Closing sets documents_purged_at, and the upload route refuses every
         non-outcome document while that column is set. Reopening used to leave
         it set, so a reopened claim could never take another paper again: the
         advisor could log the insurer's new query but not attach a single thing
         answering it. Reopening is exactly the moment an advisor is arguing a
         rejection and needs to attach evidence, so that made the reopen feature
         decorative.

         The clock is cleared with it, not merely the flag. retention_started_at
         is what the upload route tests to decide whether to start the 30 days,
         and leaving the old timestamp would hand a document uploaded today a
         purge date set by a claim that closed weeks ago, possibly already past.
         Clearing both means the new documents get a fresh, honest 30 days from
         the first one that lands, which is the promise the screen makes.

         extension_used is deliberately NOT reset: a claim that has already had
         its one extension does not earn another by being closed and reopened,
         or the 60-day ceiling could be walked past indefinitely. */
      const upd = await pool.query(
        `UPDATE claims
            SET status = $1,
                settled_amount = CASE WHEN $7 THEN NULL
                                      ELSE COALESCE($2, settled_amount) END,
                closed_at = CASE WHEN $3 THEN now() ELSE NULL END,
                proof_consent_at = CASE WHEN $4 THEN COALESCE(proof_consent_at, now())
                                        ELSE proof_consent_at END,
                documents_purged_at  = CASE WHEN $7 THEN NULL ELSE documents_purged_at END,
                retention_started_at = CASE WHEN $7 THEN NULL ELSE retention_started_at END,
                purge_at             = CASE WHEN $7 THEN NULL ELSE purge_at END,
                updated_at = now()
          WHERE id = $5 AND agent_id = $6
          RETURNING *`,
        [next, money.value, closing, proofConsent, claim.id, agentId, reopening]
      );

      if (reopening) {
        await logClaimEvent(
          claim.id, agentId, "reopened",
          `Reopened from ${claim.status}. The working documents deleted on closing cannot be recovered, but new ones can be added and start a fresh retention period.`
        );
      } else {
        await logClaimEvent(claim.id, agentId, next, note);
      }

      // Closing ends the purpose the identity and case documents were collected
      // for, so they go now rather than waiting out the 30-day clock. The
      // insurer's letter is deliberately left standing.
      let purged = 0;
      if (closing) purged = await purgeClaimWorkingDocuments(claim.id, agentId);

      void recordAccess(req, agentId, claim.id, `claim_status_${next}`);
      const fresh = await claimForAgent(claim.id, agentId);
      return res.json({ ...(fresh ?? upd.rows[0]), purged_on_close: purged });
    } catch (err: any) {
      console.error("claim status error:", err);
      return res.status(500).json({ error: "Could not update the claim" });
    }
  });

  /* ── Agent: log an insurer query round ────────────────────────────────────
   * No cap. Insurers routinely raise two or three rounds and a messy claim can
   * run to five; each gets its own row, question, dates and reply papers.
   */
  app.post("/api/agent/claims/:id/queries", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;

    const question = String(req.body?.question || "").trim();
    if (!question) return res.status(400).json({ error: "Write down what the insurer asked" });

    try {
      const claim = await claimForAgent(req.params.id, agentId);
      if (!claim) return res.status(404).json({ error: "Claim not found" });

      // seq is max+1 and never reused, so deleting a mis-logged round leaves a
      // gap rather than renumbering history under the advisor's feet.
      const seqRow = await pool.query(
        "SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM claim_queries WHERE claim_id = $1",
        [claim.id]
      );
      const seq = seqRow.rows[0].next;

      const ins = await pool.query(
        `INSERT INTO claim_queries (claim_id, agent_id, seq, question, raised_on, raised_by)
         VALUES ($1,$2,$3,$4,COALESCE($5::date, CURRENT_DATE),$6)
         RETURNING *`,
        [claim.id, agentId, seq, question, req.body?.raised_on || null, req.body?.raised_by || null]
      );

      await pool.query(
        `UPDATE claims SET status = 'query_raised', updated_at = now()
          WHERE id = $1 AND agent_id = $2 AND status NOT IN ('settled','rejected')`,
        [claim.id, agentId]
      );
      await logClaimEvent(claim.id, agentId, "query_raised", `Round ${seq}: ${question}`);
      return res.json(ins.rows[0]);
    } catch (err: any) {
      console.error("create claim query error:", err);
      return res.status(500).json({ error: "Could not save the query" });
    }
  });

  /* ── Agent: edit or resolve a query round ─────────────────────────────── */
  app.patch("/api/agent/claims/:id/queries/:queryId", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;
    try {
      const claim = await claimForAgent(req.params.id, agentId);
      if (!claim) return res.status(404).json({ error: "Claim not found" });

      const sets: string[] = [];
      const vals: any[] = [];
      for (const key of ["question", "raised_on", "raised_by", "resolution_note"]) {
        if (req.body?.[key] !== undefined) {
          vals.push(req.body[key] === "" ? null : req.body[key]);
          sets.push(`${key} = $${vals.length}`);
        }
      }
      // resolve: true stamps today; passing an explicit resolved_on wins.
      if (req.body?.resolved_on !== undefined) {
        vals.push(req.body.resolved_on || null);
        sets.push(`resolved_on = $${vals.length}`);
      } else if (req.body?.resolve === true) {
        sets.push("resolved_on = CURRENT_DATE");
      } else if (req.body?.resolve === false) {
        sets.push("resolved_on = NULL");
      }
      if (sets.length === 0) return res.status(400).json({ error: "Nothing to update" });

      vals.push(req.params.queryId, claim.id);
      const upd = await pool.query(
        `UPDATE claim_queries SET ${sets.join(", ")}
          WHERE id = $${vals.length - 1} AND claim_id = $${vals.length}
          RETURNING *`,
        vals
      );
      if (upd.rows.length === 0) return res.status(404).json({ error: "Query not found" });
      const row = upd.rows[0];

      // The claim leaves query_raised only when the LAST open round closes.
      const stillOpen = await openQueryCount(claim.id);
      // Only a claim waiting on a query moves on. Editing or deleting a round on a
      // claim that is already submitted (or anywhere else) must not change its status.
      if (stillOpen === 0 && claim.status === "query_raised") {
        await pool.query(
          `UPDATE claims SET status = 'under_process', updated_at = now() WHERE id = $1`,
          [claim.id]
        );
      }
      if (row.resolved_on) {
        await logClaimEvent(claim.id, agentId, "query_resolved", `Round ${row.seq} resolved`);
      }
      return res.json({ ...row, open_queries: stillOpen });
    } catch (err: any) {
      console.error("update claim query error:", err);
      return res.status(500).json({ error: "Could not update the query" });
    }
  });

  /* ── Agent: remove a query logged by mistake ──────────────────────────── */
  app.delete("/api/agent/claims/:id/queries/:queryId", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;
    try {
      const claim = await claimForAgent(req.params.id, agentId);
      if (!claim) return res.status(404).json({ error: "Claim not found" });
      await pool.query(
        "DELETE FROM claim_queries WHERE id = $1 AND claim_id = $2",
        [req.params.queryId, claim.id]
      );
      const stillOpen = await openQueryCount(claim.id);
      // Only a claim waiting on a query moves on. Editing or deleting a round on a
      // claim that is already submitted (or anywhere else) must not change its status.
      if (stillOpen === 0 && claim.status === "query_raised") {
        await pool.query(
          `UPDATE claims SET status = 'under_process', updated_at = now() WHERE id = $1`,
          [claim.id]
        );
      }
      return res.json({ ok: true, open_queries: stillOpen });
    } catch (err: any) {
      console.error("delete claim query error:", err);
      return res.status(500).json({ error: "Could not remove the query" });
    }
  });

  /* ── Agent: upload a document ─────────────────────────────────────────────
   * The retention clock starts HERE, on the first file, not at ticket creation:
   * an empty ticket holds nothing worth counting down.
   */
  app.post(
    "/api/agent/claims/:id/documents",
    signedInBeforeUpload,
    (req, res, next) => {
      upload.single("file")(req, res, (err: any) => {
        if (err) {
          console.error("CLAIM DOC MULTER ERROR:", err);
          return res.status(400).json({ error: "File upload failed: " + (err.message || "Unknown error") });
        }
        next();
      });
    },
    async (req, res) => {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;
      if (!req.file) return res.status(400).json({ error: "No file received" });
      if (await isLimitedFree(agentId)) {
        try { if (req.file.path) fs.unlinkSync(req.file.path); } catch { /* best effort */ }
        return res.status(403).json(NEEDS_UPGRADE);
      }

      const category = String(req.body?.category || "").toLowerCase();
      if (!["personal", "case", "outcome"].includes(category)) {
        return res.status(400).json({ error: "category must be personal, case or outcome" });
      }

      const file = req.file;
      try {
        const claim = await claimForAgent(req.params.id, agentId);
        if (!claim) return res.status(404).json({ error: "Claim not found" });
        // A purged claim still accepts OUTCOME proof — closing the claim is what
        // triggered the purge, and the letter is the thing being kept. Only the
        // working documents are refused, since re-collecting identity papers
        // onto a finished claim is exactly what the purge exists to prevent.
        if (claim.documents_purged_at && category !== "outcome") {
          return res.status(409).json({
            error: "PURGED",
            message: "This claim's documents were deleted. Only the insurer's letter can be added now.",
          });
        }

        const docId = crypto.randomUUID();
        const ext = safeExt(file.originalname);
        const storagePath = `${agentId}/claims/${claim.id}/${category}/${docId}.${ext}`;

        const fileBuffer = fs.readFileSync(file.path);
        const { error: upErr } = await supabaseAdmin.storage
          .from(PDF_BUCKET)
          .upload(storagePath, fileBuffer, {
            contentType: file.mimetype || "application/pdf",
            upsert: true,
          });
        if (upErr) {
          console.error(`[claim-doc ${docId}] storage upload failed:`, upErr.message);
          return res.status(502).json({ error: "Could not store the file. Try again." });
        }

        // A query id from the browser must be one of THIS claim's rounds.
        const askedQuery = String(req.body?.query_id || "");
        const queryId = /^[0-9a-f-]{36}$/i.test(askedQuery)
          ? (await pool.query("SELECT id FROM claim_queries WHERE id = $1 AND claim_id = $2", [askedQuery, claim.id])).rows[0]?.id ?? null
          : null;

        const ins = await pool.query(
          `INSERT INTO claim_documents
             (id, claim_id, agent_id, query_id, category, doc_type,
              storage_path, filename, file_size, mime_type)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           RETURNING id, claim_id, query_id, category, doc_type, filename,
                     file_size, mime_type, uploaded_at`,
          [
            docId, claim.id, agentId, queryId, category,
            req.body?.doc_type || null, storagePath, file.originalname,
            file.size ?? null, file.mimetype ?? null,
          ]
        );

        // Start the clock, once, on the first file that lands.
        let clock = null;
        if (!claim.retention_started_at) {
          const started = await pool.query(
            `UPDATE claims
                SET retention_started_at = now(),
                    purge_at = now() + make_interval(days => $2),
                    updated_at = now()
              WHERE id = $1 AND retention_started_at IS NULL
              RETURNING retention_started_at, purge_at`,
            [claim.id, CLAIM_RETENTION_DAYS]
          );
          clock = started.rows[0] ?? null;
        }

        void recordAccess(req, agentId, claim.id, `claim_doc_upload_${category}`);
        return res.json({ ...ins.rows[0], retention: clock });
      } catch (err: any) {
        console.error("claim document upload error:", err);
        return res.status(500).json({ error: "Could not save the document" });
      } finally {
        if (file?.path && fs.existsSync(file.path)) {
          try { fs.unlinkSync(file.path); } catch { /* best effort */ }
        }
      }
    }
  );

  /* ── Agent: open or download a document ──────────────────────────────────
   * Ten minutes, minted on demand, audited every time. The lead-policy route
   * writes a ONE-YEAR url into its row; that is tolerable for a prospect's own
   * policy PDF and not for an Aadhaar scan, and it would outlive the
   * incineration it is supposed to be subject to.
   *
   * ?download=1 asks storage to serve it as an attachment named after the
   * document's label rather than its storage uuid — the advisor is usually
   * pulling these back out to attach to an insurer's portal, and a folder of
   * uuid.pdf files is useless to him at that moment.
   */
  app.get("/api/agent/claims/:id/documents/:docId/url", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;
    try {
      const doc = await pool.query(
        `SELECT d.storage_path, d.filename, d.doc_type
           FROM claim_documents d
           JOIN claims c ON c.id = d.claim_id
          WHERE d.id = $1 AND d.claim_id = $2 AND c.agent_id = $3`,
        [req.params.docId, req.params.id, agentId]
      );
      if (doc.rows.length === 0) return res.status(404).json({ error: "Document not found" });
      const row = doc.rows[0];

      const wantsDownload = String(req.query.download ?? "") === "1";
      // Name the download after the advisor's own label, keeping the real
      // extension so the file still opens in the right app.
      const ext = row.filename?.includes(".") ? `.${row.filename.split(".").pop()}` : "";
      const safeLabel = String(row.doc_type || row.filename || "document")
        .replace(/[\\/:*?"<>|]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80);
      const downloadName = safeLabel.toLowerCase().endsWith(ext.toLowerCase())
        ? safeLabel
        : `${safeLabel}${ext}`;

      const { data: signed, error } = await supabaseAdmin.storage
        .from(PDF_BUCKET)
        .createSignedUrl(row.storage_path, 600, wantsDownload ? { download: downloadName } : undefined);
      if (error || !signed?.signedUrl) {
        return res.status(502).json({ error: "Could not open the file" });
      }
      void recordAccess(req, agentId, req.params.id, wantsDownload ? "claim_doc_download" : "claim_doc_view");
      return res.json({ url: signed.signedUrl, filename: row.filename, expires_in: 600 });
    } catch (err: any) {
      console.error("claim document url error:", err);
      return res.status(500).json({ error: "Could not open the file" });
    }
  });

  /* ── Agent: rename a document ─────────────────────────────────────────────
   * Only the LABEL changes. filename and storage_path are provenance — what
   * the advisor actually received and where it sits — and renaming must never
   * rewrite either, or the record stops matching the file.
   */
  app.patch("/api/agent/claims/:id/documents/:docId", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;

    const label = String(req.body?.doc_type ?? "").trim().slice(0, 120);
    if (!label) return res.status(400).json({ error: "Give the document a name" });

    try {
      const upd = await pool.query(
        `UPDATE claim_documents d
            SET doc_type = $1
           FROM claims c
          WHERE d.id = $2 AND d.claim_id = $3
            AND c.id = d.claim_id AND c.agent_id = $4
          RETURNING d.id, d.claim_id, d.query_id, d.category, d.doc_type,
                    d.filename, d.file_size, d.mime_type, d.uploaded_at`,
        [label, req.params.docId, req.params.id, agentId]
      );
      if (upd.rows.length === 0) return res.status(404).json({ error: "Document not found" });
      return res.json(upd.rows[0]);
    } catch (err: any) {
      console.error("claim document rename error:", err);
      return res.status(500).json({ error: "Could not rename the document" });
    }
  });

  /* ── Agent: delete a document ─────────────────────────────────────────── */
  app.delete("/api/agent/claims/:id/documents/:docId", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;
    try {
      const doc = await pool.query(
        `SELECT d.id, d.storage_path
           FROM claim_documents d
           JOIN claims c ON c.id = d.claim_id
          WHERE d.id = $1 AND d.claim_id = $2 AND c.agent_id = $3`,
        [req.params.docId, req.params.id, agentId]
      );
      if (doc.rows.length === 0) return res.status(404).json({ error: "Document not found" });

      // Object first, row second: a crash between the two costs an orphaned
      // row the sweep will retry, never a file nothing can reach.
      const { error } = await supabaseAdmin.storage
        .from(PDF_BUCKET)
        .remove([doc.rows[0].storage_path]);
      if (error) console.error("claim doc object remove failed:", error.message);

      await pool.query("DELETE FROM claim_documents WHERE id = $1", [doc.rows[0].id]);
      void recordAccess(req, agentId, req.params.id, "claim_doc_delete");
      return res.json({ ok: true });
    } catch (err: any) {
      console.error("claim document delete error:", err);
      return res.status(500).json({ error: "Could not delete the document" });
    }
  });

  /* ── Agent: extend retention by 30 days ───────────────────────────────────
   * Triple-guarded so 60 days is a structural ceiling rather than a policy
   * someone has to remember: inside the unlock window, claim still open, and
   * no extension used yet. All three are checked in the UPDATE's WHERE so two
   * taps in quick succession cannot both win.
   */
  app.post("/api/agent/claims/:id/extend", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;
    try {
      const upd = await pool.query(
        `UPDATE claims
            SET purge_at = purge_at + make_interval(days => $3),
                extension_used = true,
                extension_granted_at = now(),
                updated_at = now()
          WHERE id = $1 AND agent_id = $2
            AND purge_at IS NOT NULL
            AND extension_used = false
            AND documents_purged_at IS NULL
            AND status NOT IN ('settled','rejected')
            AND now() >= purge_at - make_interval(days => $4)
          RETURNING purge_at, extension_used`,
        [req.params.id, agentId, CLAIM_EXTENSION_DAYS, CLAIM_EXTEND_UNLOCK_DAYS]
      );
      if (upd.rows.length === 0) {
        const claim = await claimForAgent(req.params.id, agentId);
        if (!claim) return res.status(404).json({ error: "Claim not found" });
        return res.status(409).json({
          error: "CANNOT_EXTEND",
          message: claim.extension_used
            ? "This claim has already had its one extension."
            : "Extending opens in the last 5 days, and only while the claim is open.",
        });
      }
      await logClaimEvent(req.params.id, agentId, "retention_extended", "Kept 30 more days");
      return res.json(upd.rows[0]);
    } catch (err: any) {
      console.error("claim extend error:", err);
      return res.status(500).json({ error: "Could not extend" });
    }
  });

  /* ── Agent: Create Public Report ─────────────────────────────────────── */

  app.post("/api/agent/public-report", async (req, res) => {
    const callerId = await verifyJwt(req, res);
    if (!callerId) return;

    const { client_id, recommendation_data } = req.body;
    if (!client_id || !recommendation_data) {
      return res
        .status(400)
        .json({ error: "client_id and recommendation_data are required" });
    }

    try {
      const clientRes = await pool.query(
        "SELECT agent_id FROM clients WHERE id = $1 AND agent_id = $2",
        [client_id, callerId]
      );
      if (clientRes.rows.length === 0)
        return res.status(404).json({ error: "Client not found" });
      const agentId = clientRes.rows[0].agent_id;

      const insertRes = await pool.query(
        "INSERT INTO public_reports (client_id, agent_id, report_data, report_type, is_active) VALUES ($1, $2, $3, 'switch', true) RETURNING id",
        [client_id, agentId, JSON.stringify(recommendation_data)]
      );

      return res.json({ uuid: insertRes.rows[0].id });
    } catch (err: any) {
      console.error("ERROR in public-report creation:", err);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  /* ── Agent: Delete Client ────────────────────────────────────────────── */

  app.delete("/api/agent/delete-client/:id", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;

      const { id } = req.params;
      // No page calls this any more, but while it exists it must not leave the
      // policy's files behind. See DELETE /api/agent/policies/:id.
      const keys = await policyFileKeys(agentId, id);
      if (keys.length > 0) {
        const { error } = await supabaseAdmin.storage.from(PDF_BUCKET).remove(keys);
        if (error) return res.status(502).json({ error: "FILE_DELETE_FAILED" });
      }
      const result = await pool.query(
        "DELETE FROM clients WHERE id = $1 AND agent_id = $2",
        [id, agentId]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: "Client not found" });
      }
      recordAccess(req, agentId, id, "delete_client");
      return res.json({ success: true });
    } catch (err: any) {
      console.error("Delete client error:", err);
      res.status(500).json({ error: "Failed to delete client" });
    }
  });

  /* ── Agent: Fetch Client Report ──────────────────────────────────────── */

  app.get("/api/client-report/:id", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;

      const clientId = req.params.id;
      const getClient = await pool.query(
        "SELECT report_data FROM clients WHERE id = $1 AND agent_id = $2",
        [clientId, agentId]
      );

      if (getClient.rows.length === 0 || !getClient.rows[0].report_data) {
        return res
          .status(404)
          .json({ error: "Report not found or not finished processing" });
      }

      recordAccess(req, agentId, clientId, "view_report");
      return res.json({ report_data: stripInternal(getClient.rows[0].report_data) });
    } catch (err: any) {
      console.error("Fetch client report error:", err);
      res.status(500).json({ error: "Failed to fetch report" });
    }
  });

  /* ── Agent: Portfolio Summary ────────────────────────────────────────── */

  app.get("/api/agent/summary/:agentId", async (req, res) => {
    const callerId = await verifyJwt(req, res);
    if (!callerId) return;

    const { agentId } = req.params;
    if (agentId !== callerId) {
      return res.status(403).json({ error: "Forbidden" });
    }

    try {
      const cached = await pool.query(
        "SELECT insights, generated_at FROM agent_summaries WHERE agent_id = $1",
        [agentId]
      );

      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

      if (
        cached.rows.length > 0 &&
        new Date(cached.rows[0].generated_at) > thirtyDaysAgo
      ) {
        return res.json({
          insights: cached.rows[0].insights,
          generated_at: cached.rows[0].generated_at,
          is_cached: true,
        });
      }

      const clientsRes = await pool.query(
        "SELECT flaws FROM clients WHERE agent_id = $1 AND status = 'done'",
        [agentId]
      );

      if (clientsRes.rows.length === 0) {
        return res.json({ insights: [], generated_at: null, empty: true });
      }

      const allFlaws = clientsRes.rows.flatMap((r) => {
        try {
          return typeof r.flaws === "string"
            ? JSON.parse(r.flaws)
            : r.flaws || [];
        } catch {
          return [];
        }
      });

      if (allFlaws.length === 0) {
        return res.json({ insights: [], generated_at: null, empty: true });
      }

      const systemPrompt =
        "You are an insurance portfolio analyst. Given these policy flaws across client policies, generate 4-5 concise actionable insights an insurance advisor should know about their portfolio. Be specific with percentages where possible. Return ONLY a JSON array of strings.";
      const userContent = `Flaws: ${JSON.stringify(allFlaws)}. Number of policies: ${clientsRes.rows.length}`;

      const aiResponse = await AIService.generateContent(
        systemPrompt,
        userContent,
        undefined,
        { feature: "portfolio_insights", route: "/api/agent/portfolio-insights", sourceType: "agent", actorId: agentId }
      );

      let insights: string[] = [];
      try {
        const cleaned = aiResponse.replace(/```json|```/g, "").trim();
        insights = JSON.parse(cleaned);
      } catch (parseErr) {
        console.error(
          "Failed to parse Gemini response for summary:",
          aiResponse
        );
        return res
          .status(500)
          .json({ error: "Failed to process AI insights" });
      }

      await pool.query(
        `INSERT INTO agent_summaries (agent_id, insights, generated_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (agent_id) DO UPDATE SET
           insights = EXCLUDED.insights,
           generated_at = NOW()`,
        [agentId, JSON.stringify(insights)]
      );

      return res.json({
        insights,
        generated_at: new Date(),
        is_cached: false,
      });
    } catch (err: any) {
      console.error("ERROR in /api/agent/summary:", err);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  /* ── Admin: Stats ────────────────────────────────────────────────────── */

  app.get("/api/admin/stats", isAdmin, async (req, res) => {
    try {
      const agentsCount = await pool.query("SELECT COUNT(*) FROM agents");
      const policiesCount = await pool.query(
        "SELECT COUNT(*) FROM clients WHERE status = 'done'"
      );
      const batchesCount = await pool.query(
        "SELECT COUNT(DISTINCT batch_id) FROM clients"
      );
      const reportsCount = await pool.query(
        "SELECT COUNT(*) FROM public_reports"
      );

      res.json({
        totalAgents: parseInt(agentsCount.rows[0].count),
        totalPolicies: parseInt(policiesCount.rows[0].count),
        totalBatches: parseInt(batchesCount.rows[0].count),
        totalReports: parseInt(reportsCount.rows[0].count),
      });
    } catch (err) {
      console.error("Admin stats error:", err);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  /* ── Admin: Gemini usage / cost ledger ──────────────────────────────────
     Aggregated spend so you can account for every Gemini call. Token counts
     are exact (from Gemini usageMetadata); est_cost_usd is exact once the
     GEMINI_PRICE_*_PER_M env rates are set. Duplicates surface calls billed
     more than once for identical input (e.g. a double-processed batch). */
  app.get("/api/admin/gemini-usage", isAdmin, async (req, res) => {
    try {
      const days = Math.min(Math.max(parseInt(String(req.query.days ?? "7"), 10) || 7, 1), 90);
      const since = `NOW() - interval '${days} days'`;

      const [totals, byFeature, byDay, topActors, duplicates, largestInputs] = await Promise.all([
        // Token/cost sums count BILLED statuses only. 'rejected_oversize' rows
        // carry an estimate of input we refused to send — real money was never
        // spent on them, so folding them into spend totals would be a lie.
        pool.query(
          `SELECT COUNT(*)::int AS calls,
                  COUNT(*) FILTER (WHERE status='error')::int AS errors,
                  COUNT(*) FILTER (WHERE status='degraded')::int AS degraded,
                  COUNT(*) FILTER (WHERE status='rejected_oversize')::int AS blocked_oversize,
                  COALESCE(SUM(prompt_tokens) FILTER (WHERE status <> 'rejected_oversize'),0)::bigint AS prompt_tokens,
                  COALESCE(SUM(output_tokens) FILTER (WHERE status <> 'rejected_oversize'),0)::bigint AS output_tokens,
                  COALESCE(SUM(total_tokens)  FILTER (WHERE status <> 'rejected_oversize'),0)::bigint AS total_tokens,
                  COALESCE(SUM(est_cost_usd),0)::numeric AS est_cost_usd,
                  COALESCE(SUM(est_cost_usd) FILTER (WHERE status='degraded'),0)::numeric AS degraded_cost_usd
             FROM gemini_usage_log WHERE created_at >= ${since}`
        ),
        pool.query(
          `SELECT feature,
                  COUNT(*)::int AS calls,
                  COALESCE(SUM(total_tokens),0)::bigint AS total_tokens,
                  COALESCE(SUM(est_cost_usd),0)::numeric AS est_cost_usd
             FROM gemini_usage_log WHERE created_at >= ${since}
            GROUP BY feature ORDER BY est_cost_usd DESC, calls DESC`
        ),
        pool.query(
          `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day,
                  COUNT(*)::int AS calls,
                  COALESCE(SUM(total_tokens),0)::bigint AS total_tokens,
                  COALESCE(SUM(est_cost_usd),0)::numeric AS est_cost_usd
             FROM gemini_usage_log WHERE created_at >= ${since}
            GROUP BY 1 ORDER BY 1 DESC`
        ),
        pool.query(
          `SELECT COALESCE(source_type,'unknown') AS source_type,
                  COALESCE(actor_id,'(none)') AS actor_id,
                  COUNT(*)::int AS calls,
                  COALESCE(SUM(est_cost_usd),0)::numeric AS est_cost_usd
             FROM gemini_usage_log WHERE created_at >= ${since}
            GROUP BY 1,2 ORDER BY calls DESC LIMIT 20`
        ),
        pool.query(
          `SELECT input_hash, feature,
                  COUNT(*)::int AS times,
                  COALESCE(SUM(est_cost_usd),0)::numeric AS wasted_cost_usd
             FROM gemini_usage_log
            WHERE created_at >= ${since} AND input_hash IS NOT NULL AND status='ok'
            GROUP BY input_hash, feature
           HAVING COUNT(*) > 1
            ORDER BY times DESC LIMIT 50`
        ),
        // Biggest inputs in range — the outlier watch. A single oversized
        // document is the cheapest way to burn a day's budget, so it needs to
        // be visible without anyone having to write a query.
        pool.query(
          `SELECT id, created_at, feature, route, status,
                  prompt_tokens, output_tokens, est_cost_usd
             FROM gemini_usage_log
            WHERE created_at >= ${since} AND prompt_tokens IS NOT NULL
            ORDER BY prompt_tokens DESC LIMIT 20`
        ),
      ]);

      res.json({
        rangeDays: days,
        pricingConfigured: !!(process.env.GEMINI_PRICE_INPUT_PER_M || process.env.GEMINI_PRICE_OUTPUT_PER_M),
        totals: totals.rows[0],
        byFeature: byFeature.rows,
        byDay: byDay.rows,
        topActors: topActors.rows,
        duplicates: duplicates.rows,
        largestInputs: largestInputs.rows,
      });
    } catch (err: any) {
      console.error("Gemini usage summary error:", err?.message);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  app.get("/api/admin/gemini-usage/rows", isAdmin, async (req, res) => {
    try {
      const limit = Math.min(Math.max(parseInt(String(req.query.limit ?? "100"), 10) || 100, 1), 500);
      const offset = Math.max(parseInt(String(req.query.offset ?? "0"), 10) || 0, 0);
      const conditions: string[] = [];
      const params: any[] = [];
      if (req.query.feature) { params.push(req.query.feature); conditions.push(`feature = $${params.length}`); }
      if (req.query.status) { params.push(req.query.status); conditions.push(`status = $${params.length}`); }
      const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
      params.push(limit); const limIdx = params.length;
      params.push(offset); const offIdx = params.length;

      const rows = await pool.query(
        `SELECT id, created_at, feature, route, model, source_type, actor_id,
                job_id, client_id, input_hash, prompt_tokens, output_tokens,
                total_tokens, est_cost_usd, status, attempt, latency_ms, error_message
           FROM gemini_usage_log ${where}
          ORDER BY created_at DESC
          LIMIT $${limIdx} OFFSET $${offIdx}`,
        params
      );
      res.json({ rows: rows.rows, limit, offset });
    } catch (err: any) {
      console.error("Gemini usage rows error:", err?.message);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  /* ── Admin: Agents ───────────────────────────────────────────────────── */

  app.get("/api/admin/agents", isAdmin, async (req, res) => {
    try {
      const agentsRes = await pool.query(`
        SELECT
          a.id, a.full_name, a.email, a.city, a.created_at, a.upload_limit,
          -- Both insurer stores, deliberately. They answer different questions
          -- and they can legitimately diverge, so showing one and hiding the
          -- other is how someone concludes they are duplicates and merges them.
          --   empanelments        (below) everything this agent sells, all lines
          --   partnered_companies (here)  health partners the calculator uses
          a.partnered_companies,
          COUNT(c.id)  AS client_count,
          AVG(c.score) AS avg_score
        FROM agents a
        LEFT JOIN clients c ON a.id = c.agent_id
        GROUP BY a.id
        ORDER BY a.created_at DESC
      `);

      const empanelRes = await pool.query(
        "SELECT agent_id, insurer_name FROM empanelments"
      );
      const empanelMap: any = {};
      empanelRes.rows.forEach((r) => {
        if (!empanelMap[r.agent_id]) empanelMap[r.agent_id] = [];
        empanelMap[r.agent_id].push(r.insurer_name);
      });

      const agents = agentsRes.rows.map((a) => ({
        ...a,
        empanelments: empanelMap[a.id] || [],
        partnered_companies: a.partnered_companies || [],
        client_count: parseInt(a.client_count),
        avg_score: a.avg_score ? parseFloat(a.avg_score).toFixed(1) : "0",
      }));

      res.json(agents);
    } catch (err) {
      console.error("Admin agents error:", err);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  app.patch("/api/admin/agents/:id", isAdmin, async (req, res) => {
    const { id } = req.params;
    const { upload_limit } = req.body;
    const limit = Number(upload_limit);
    if (!Number.isInteger(limit) || limit < 0 || limit > 100000) {
      return res.status(400).json({ error: "upload_limit must be a whole number from 0 to 100000" });
    }
    try {
      await pool.query(
        "UPDATE agents SET upload_limit = $1 WHERE id = $2",
        [limit, id]
      );
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  /* ── Admin: Invite Codes ─────────────────────────────────────────────── */

  app.get("/api/admin/invite-codes", isAdmin, async (req, res) => {
    try {
      const codesRes = await pool.query(`
        SELECT ic.*, a.full_name AS used_by_name
        FROM invite_codes ic
        LEFT JOIN agents a ON ic.used_by = a.id
        ORDER BY ic.created_at DESC
      `);
      res.json(codesRes.rows);
    } catch (err) {
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  app.post("/api/admin/invite-codes", isAdmin, async (req, res) => {
    const { code, is_random } = req.body;
    let finalCode = code;

    if (is_random) {
      const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
      let randomPart = "";
      for (let i = 0; i < 4; i++) {
        randomPart += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      finalCode = `INDSURE-${randomPart}`;
    }

    try {
      const insertRes = await pool.query(
        "INSERT INTO invite_codes (code) VALUES ($1) RETURNING *",
        [finalCode]
      );
      res.json(insertRes.rows[0]);
    } catch (err) {
      res
        .status(500)
        .json({ error: "Code already exists or server error" });
    }
  });

  /* ══════════════════════════════════════════════════════════════════════
     NEW AGENT UPLOAD & SHARING ROUTES
     ══════════════════════════════════════════════════════════════════════ */

  /* ── Agent: Compare two policy WORDINGS (wording vs wording) ──────────────
     Upload two product policy-wording PDFs. Text is extracted deterministically
     (free), each wording is normalized into a WordingProfile via one cached
     Gemini call, then a deterministic engine builds the side-by-side + verdict.
     This does NOT touch the per-customer forensic audit pipeline.

     Priced at COMPARE_COST policy checks (one Gemini call per wording). The
     agent portal shows the same number before the run - keep them in step. */
  const COMPARE_COST = 2;

  app.post(
    "/api/agent/compare",
    (req, res, next) => {
      upload.fields([
        { name: "wording_a", maxCount: 1 },
        { name: "wording_b", maxCount: 1 },
      ])(req, res, (err: any) => {
        if (err) {
          console.error("COMPARE MULTER ERROR:", err);
          return res
            .status(400)
            .json({ error: "File upload failed: " + (err.message || "Unknown error") });
        }
        next();
      });
    },
    async (req, res) => {
      const files = req.files as Record<string, Express.Multer.File[]> | undefined;
      const fileA = files?.wording_a?.[0];
      const fileB = files?.wording_b?.[0];
      const cleanup = () => {
        for (const f of [fileA, fileB]) {
          if (f?.path) { try { fs.unlinkSync(f.path); } catch { /* ignore */ } }
        }
      };

      try {
        const agentId = await verifyJwt(req, res);
        if (!agentId) { cleanup(); return; }
        if (await isLimitedFree(agentId)) { cleanup(); return res.status(403).json(NEEDS_UPGRADE); }

        if (!fileA || !fileB) {
          cleanup();
          return res.status(400).json({ error: "Two wording PDFs are required (wording_a and wording_b)." });
        }

        // Metering. Reading two uploaded wordings costs one Gemini call each, so
        // it draws COMPARE_COST policy checks. Checked up front, decremented only
        // on success. Comparing from the catalog stays free - those profiles are
        // already extracted, so /api/compare/from-catalog spends nothing.
        const creditRes = await pool.query(
          "SELECT balance FROM agent_credits WHERE agent_id = $1",
          [agentId]
        );
        const credits = creditRes.rows[0]?.balance ?? 0;
        if (credits < COMPARE_COST) {
          cleanup();
          return res.status(403).json({
            error: "NO_CREDITS",
            message: `Comparing two uploaded policies uses ${COMPARE_COST} policy checks. You have ${credits} left. Comparing from the catalog is free.`,
          });
        }

        // 1. Extract raw text from both (deterministic, no AI cost).
        let textA: string, textB: string;
        try {
          [textA, textB] = await Promise.all([
            extractPolicyText(fileA),
            extractPolicyText(fileB),
          ]);
        } catch (e: any) {
          cleanup();
          return res.status(422).json({ error: "Could not read PDF text: " + (e?.message || "unknown") });
        }

        // 2. Normalize each wording into a comparable profile (1 cached Gemini call each).
        let profileA: WordingProfile, profileB: WordingProfile;
        try {
          const compareMeta = {
            route: "/api/agent/compare",
            sourceType: "agent" as const,
            actorId: agentId,
          };
          [profileA, profileB] = await Promise.all([
            extractWordingProfile(textA, compareMeta),
            extractWordingProfile(textB, compareMeta),
          ]);
        } catch (e: any) {
          cleanup();
          console.error("COMPARE EXTRACTION ERROR:", e?.message);
          return res.status(502).json({ error: "Policy analysis failed. Please try again." });
        }

        // 3. Deterministic side-by-side + verdict.
        const result = buildComparison(profileA, profileB);
        cleanup();

        // Charge only now that both wordings actually parsed. Conditional on the
        // balance so two comparisons running at once cannot drive it negative; if
        // it loses that race the work is already done and paid for, so the agent
        // still gets the result.
        try {
          const spend = await pool.query(
            `UPDATE agent_credits SET balance = balance - $2, total_used = total_used + $2
               WHERE agent_id = $1 AND balance >= $2 RETURNING balance`,
            [agentId, COMPARE_COST]
          );
          if (spend.rowCount === 0) {
            log.warn("compare_not_charged", { agent: agentId, cost: COMPARE_COST });
          }
        } catch (e: any) {
          log.error("compare_charge_failed", { agent: agentId, message: e?.message });
        }

        return res.json({
          result,
          profiles: { a: profileA, b: profileB },
          hashes: { a: hashText(textA), b: hashText(textB) },
        });
      } catch (err: any) {
        cleanup();
        console.error("COMPARE ERROR:", err?.message, err?.stack);
        return res.status(500).json({ error: "Internal Server Error" });
      }
    }
  );

  /* ── Compare: Save & Get shared comparison report ─────────────────────────
     Same share model as the calculator: the agent portal POSTs with its Supabase
     token so the report is stamped to the agent (and optionally a customer after
     an ownership check); the public GET-by-uuid renders the customer-facing share. */

  app.post("/api/compare/save-report", async (req, res) => {
    const { result, profiles, customer_id } = req.body ?? {};
    if (!result || typeof result !== "object" || !result.verdict) {
      return res.status(400).json({ error: "A valid comparison result is required" });
    }

    // Optional agent/customer stamping; auth failure degrades to anonymous save.
    let agentId: string | null = null;
    let customerId: string | null = null;
    const authHeader = req.headers["authorization"] as string | undefined;
    if (authHeader?.startsWith("Bearer ")) {
      try {
        const { data: { user }, error } = await supabaseAdmin.auth.getUser(authHeader.slice(7));
        if (!error && user) agentId = user.id;
      } catch { /* anonymous save */ }
    }
    if (agentId && customer_id) {
      const owned = await pool.query(
        "SELECT id FROM customers WHERE id = $1 AND agent_id = $2",
        [customer_id, agentId]
      );
      if (owned.rows.length > 0) customerId = customer_id;
    }

    const sides = Array.isArray(result?.sides) ? result.sides : [];
    const nameA = sides[0]?.plan_name || sides[0]?.insurer || null;
    const nameB = sides[1]?.plan_name || sides[1]?.insurer || null;

    try {
      const insertRes = await pool.query(
        `INSERT INTO comparison_reports (result, profiles, name_a, name_b, agent_id, customer_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [
          JSON.stringify(result),
          profiles ? JSON.stringify(profiles) : null,
          nameA, nameB, agentId, customerId,
        ]
      );
      return res.json({ uuid: insertRes.rows[0].id, success: true });
    } catch (err: any) {
      console.error("ERROR saving comparison report:", err);
      return res.status(500).json({ error: "Failed to save comparison. Please try again.", retryable: true });
    }
  });

  app.get("/api/compare/report/:uuid", async (req, res) => {
    const { uuid } = req.params;
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(uuid)) {
      return res.status(400).json({ error: "Invalid report ID format" });
    }
    try {
      const reportRes = await pool.query(
        "SELECT result, created_at FROM comparison_reports WHERE id = $1",
        [uuid]
      );
      if (reportRes.rows.length === 0) {
        return res.status(404).json({ error: "Comparison not found", code: "REPORT_NOT_FOUND" });
      }
      return res.json(reportRes.rows[0]);
    } catch (err: any) {
      console.error("ERROR fetching comparison report:", err);
      return res.status(500).json({ error: "Failed to load comparison.", retryable: true });
    }
  });

  /* ── Compare: Catalog (pre-extracted wordings, zero-AI compare) ───────────
     The catalog is the scale answer: each wording is extracted ONCE into a
     stored profile, so comparing any two is pure deterministic math (no AI,
     no per-compare cost). Public read — product data, not user data. */

  // Top plans for a cover amount, ranked by completeness, and the advisor's
  // preferred list (services/planRecommend.ts).
  registerPlanRecommendRoutes(app, getUserIdFromToken);

  app.get("/api/compare/catalog", async (req, res) => {
    // PUBLIC: product data only (no user data), deterministic, ZERO AI cost.
    // Powers the public /compare catalog experience (lead-gen funnel). The
    // global IP rate limiter still applies.
    try {
      // plan_key is what /api/compare/from-catalog expects back. It equals the uin for a
      // product with no named variants and uin:variant for one that has them, so Classic and
      // Elite arrive as two selectable rows rather than one row hiding both.
      const { rows } = await pool.query(
        `SELECT plan_key, uin, variant, insurer, plan_name, product_type,
                sum_insured_options, confidence, status
           FROM policy_catalog
          WHERE is_active = true
            AND product_type = 'comprehensive_health_indemnity'
          ORDER BY insurer, plan_name, variant`
      );
      return res.json({ policies: rows });
    } catch (err: any) {
      console.error("ERROR listing catalog:", err);
      return res.status(500).json({ error: "Failed to load catalog." });
    }
  });

  app.post("/api/compare/from-catalog", async (req, res) => {
    // PUBLIC: deterministic compare of pre-extracted catalog profiles. No AI
    // call, no user data. Bounded to 2..4 plans; global rate limiter applies.
    const body = req.body ?? {};
    // Accept { uins: [...] } (2..4) or legacy { uin_a, uin_b }. Since migration 023 the entries
    // are plan_keys ("UIN" for a product with no variants, "UIN:Elite" for one that has them),
    // but a bare UIN is still honoured and resolves to the base variant. That keeps saved
    // comparison_reports and any un-updated client working.
    const raw: any[] = Array.isArray(body.uins) ? body.uins : [body.uin_a, body.uin_b];
    const keys = [...new Set(raw.filter((u: any) => typeof u === "string" && u.length > 0))];
    if (keys.length < 2) return res.status(400).json({ error: "Pick at least two different policies" });
    if (keys.length > 4) return res.status(400).json({ error: "Compare up to 4 policies at a time" });
    try {
      const { rows } = await pool.query(
        `SELECT plan_key, uin, variant, profile
           FROM policy_catalog
          WHERE is_active = true
            AND (plan_key = ANY($1::text[]) OR (variant = '' AND uin = ANY($1::text[])))`,
        [keys]
      );
      const byKey: Record<string, WordingProfile> = {};
      for (const r of rows) {
        byKey[r.plan_key] = r.profile as WordingProfile;
        // A bare UIN only ever resolves to the variant-less row, never to one of several
        // variants, so a legacy caller can't be silently handed the wrong tier.
        if (r.variant === "") byKey[r.uin] = r.profile as WordingProfile;
      }
      const profiles: WordingProfile[] = [];
      for (const k of keys) {
        if (!byKey[k]) return res.status(404).json({ error: "A selected policy was not found in the catalog" });
        profiles.push(byKey[k]);
      }
      const result = compareMany(profiles);
      return res.json({ result });
    } catch (err: any) {
      console.error("ERROR comparing from catalog:", err);
      return res.status(500).json({ error: "Failed to compare." });
    }
  });

  /* ── Agent: delete a policy, with its stored files ───────────────────── */
  // The browser used to delete the clients row itself, which left the uploaded
  // PDF and any attached covers in storage while the screen said the file was
  // deleted, and wrote nothing to the access log. Objects first, row second,
  // the same order as claim documents.
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  app.delete("/api/agent/policies/:id", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;
    try {
      if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: "Policy not found" });
      const row = await pool.query(
        "SELECT id FROM clients WHERE id = $1 AND agent_id = $2",
        [req.params.id, agentId]
      );
      if (row.rows.length === 0) return res.status(404).json({ error: "Policy not found" });
      const clientId: string = row.rows[0].id;

      // Every object a policy owns sits in the agent's folder as
      // "<clientId>.<ext>" (the policy) or "<clientId>-<kind>.<ext>" (each
      // attached cover); see /api/agent/analyze.
      const { data: objs, error: listErr } = await supabaseAdmin.storage
        .from(PDF_BUCKET)
        .list(agentId, { search: clientId, limit: 100 });
      if (listErr) log.error("policy_delete_list_failed", { agentId, clientId, message: listErr.message });
      const paths = new Set(
        (objs ?? [])
          .map((o) => o.name)
          .filter((n) => n.startsWith(`${clientId}.`) || n.startsWith(`${clientId}-`))
          .map((n) => `${agentId}/${n}`),
      );
      // Plus whatever the row itself points at, which need not follow the
      // <clientId> naming (a batch upload, a carried lead file).
      for (const p of await policyFileKeys(agentId, clientId)) paths.add(p);
      if (listErr && paths.size === 0) {
        return res.status(502).json({ error: "FILE_DELETE_FAILED", message: "Could not check the stored document. Nothing was removed. Please try again." });
      }
      if (paths.size > 0) {
        const { error } = await supabaseAdmin.storage.from(PDF_BUCKET).remove([...paths]);
        if (error) {
          // Stop rather than delete the row: a file with nothing pointing at it
          // is the one thing a deletion must not leave behind.
          log.error("policy_delete_remove_failed", { agentId, clientId, message: error.message });
          return res.status(502).json({ error: "FILE_DELETE_FAILED", message: "Could not delete the stored document. Nothing was removed. Please try again." });
        }
      }

      await pool.query("DELETE FROM clients WHERE id = $1 AND agent_id = $2", [clientId, agentId]);
      void recordAccess(req, agentId, clientId, "policy_delete");
      return res.json({ ok: true, filesRemoved: paths.size });
    } catch (err: any) {
      console.error("policy delete error:", err);
      return res.status(500).json({ error: "Could not delete the policy" });
    }
  });

  /* ── Agent: delete a lead policy, with its stored file ───────────────── */
  // Covers both advisor-uploaded lead policies and files a prospect sent from
  // the advisor page: both are lead_policies rows with a file_url in the bucket.
  app.delete("/api/agent/lead-policies/:id", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;
    try {
      if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: "Policy not found" });
      const row = await pool.query(
        "SELECT id, file_url FROM lead_policies WHERE id = $1 AND agent_id = $2",
        [req.params.id, agentId]
      );
      if (row.rows.length === 0) return res.status(404).json({ error: "Policy not found" });

      const owned = ownedStorageObject(row.rows[0].file_url, agentId);
      if (owned) {
        const { error } = await supabaseAdmin.storage.from(owned.bucket).remove([owned.path]);
        if (error) {
          log.error("lead_policy_delete_remove_failed", { agentId, message: error.message });
          return res.status(502).json({ error: "FILE_DELETE_FAILED", message: "Could not delete the stored document. Nothing was removed. Please try again." });
        }
      }

      await pool.query("DELETE FROM lead_policies WHERE id = $1 AND agent_id = $2", [row.rows[0].id, agentId]);
      void recordAccess(req, agentId, null, "lead_policy_delete");
      return res.json({ ok: true });
    } catch (err: any) {
      console.error("lead policy delete error:", err);
      return res.status(500).json({ error: "Could not delete the policy" });
    }
  });

  /* ── Agent: delete a lead, with every file saved against it ─────────────
     Deleting the agent_leads row cascades to its lead_policies, and the
     browser used to do exactly that, leaving every file the lead's policies
     pointed at in storage. Files first, rows second, refusing on a failed
     removal, as for a single policy. */
  app.delete("/api/agent/leads/:id", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;
    try {
      if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: "Lead not found" });
      const lead = await pool.query("SELECT id FROM agent_leads WHERE id = $1 AND agent_id = $2", [req.params.id, agentId]);
      if (lead.rows.length === 0) return res.status(404).json({ error: "Lead not found" });

      const files = await pool.query(
        "SELECT file_url FROM lead_policies WHERE lead_id = $1 AND agent_id = $2 AND file_url IS NOT NULL",
        [req.params.id, agentId]
      );
      const paths = new Set<string>();
      for (const r of files.rows) {
        const owned = ownedStorageObject(r.file_url, agentId);
        if (owned) paths.add(owned.path);
      }
      if (paths.size > 0) {
        const { error } = await supabaseAdmin.storage.from(PDF_BUCKET).remove([...paths]);
        if (error) {
          log.error("lead_delete_remove_failed", { agentId, message: error.message });
          return res.status(502).json({ error: "FILE_DELETE_FAILED", message: "Could not delete the lead's documents. Nothing was removed. Please try again." });
        }
      }

      await pool.query("DELETE FROM agent_leads WHERE id = $1 AND agent_id = $2", [req.params.id, agentId]);
      void recordAccess(req, agentId, null, "lead_delete");
      return res.json({ ok: true, filesRemoved: paths.size });
    } catch (err: any) {
      console.error("lead delete error:", err);
      return res.status(500).json({ error: "Could not delete the lead" });
    }
  });

  /* ── Agent: Upload & Analyze ─────────────────────────────────────────── */

  app.post(
    "/api/agent/analyze",
    (req, res, next) => {
      // "file" is the policy under audit. The companion fields are OTHER health
      // covers the same insured already holds (health lane only) — read in the
      // same audit so the report reflects their real total protection.
      const analyzeUpload = upload.fields([
        { name: "file", maxCount: 1 },
        { name: "companion_super_topup", maxCount: 1 },
        { name: "companion_corporate", maxCount: 1 },
        { name: "companion_ayushman", maxCount: 1 },
      ]);
      analyzeUpload(req, res, (err: any) => {
        if (err) {
          console.error("MULTER ERROR:", err);
          return res
            .status(400)
            .json({ error: "File upload failed: " + (err.message || "Unknown error") });
        }
        next();
      });
    },
    async (req, res) => {
      // Every file multer wrote to disk for this request, collected up front so
      // the early returns below (bad account, no credits) clean up too instead
      // of leaving temp uploads behind.
      const uploadedFiles = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const tempFiles = Object.values(uploadedFiles).flat();
      const dropTempFiles = () => {
        for (const tmp of tempFiles) {
          try {
            if (tmp?.path && fs.existsSync(tmp.path)) fs.unlinkSync(tmp.path);
          } catch { /* best-effort */ }
        }
      };

      // The check reserved for this upload, if any. giveBack() returns it once,
      // on any path that ends without a finished result.
      let charged: { table: MeterTable; agentId: string } | null = null;
      const giveBack = async () => {
        if (!charged) return;
        const { table, agentId: who } = charged;
        charged = null;
        await refundCheck(table, who).catch((e: any) =>
          log.error("check_refund_failed", { agentId: who, table, message: e?.message ?? String(e) })
        );
      };

      try {
        // Verify agent auth
        const agentId = await verifyJwt(req, res);
        if (!agentId) { dropTempFiles(); return; }

        // Must be a real agent account. Without this, a D2C consumer (who has a
        // valid Supabase token) could reach the free OCR/data-entry lane below
        // and burn Gemini outside their own metered /api/me/analyze quota.
        const agentRow = await pool.query("SELECT 1 FROM agents WHERE id = $1", [agentId]);
        if (agentRow.rows.length === 0) {
          dropTempFiles();
          return res.status(403).json({ error: "WRONG_ACCOUNT_TYPE", message: "This endpoint is for agent accounts." });
        }

        // The client used to be trusted with this string verbatim, and it sent
        // "vehicle" while the rest of the product uses "motor". Whatever lands
        // here is stored on the policy row, meters the per-type allowance, and
        // drives every later filter, so an unrecognised value silently creates
        // a line of business nothing else can read or count.
        //
        // It used to be checked against a hand-written set of four while the
        // upload page offered nine, and anything off that set fell back to
        // health. That fallback is gone, for two reasons. It was wrong about
        // which types exist (see SUPPORTED_INSURANCE_TYPES), and a fallback is
        // the wrong shape for this decision either way: "health" is the
        // expensive lane, so guessing it charges a policy-check credit and
        // returns a forensic verdict on a document the agent never asked us to
        // audit. An unknown type is now a 400 that names what we accept.
        const requestedType = String(req.body.type || "health").toLowerCase();
        if (!isSupportedInsuranceType(requestedType)) {
          dropTempFiles();
          return res.status(400).json({
            error: "UNSUPPORTED_INSURANCE_TYPE",
            message:
              `We do not recognise the policy type "${requestedType}". ` +
              `Please pick one of: ${SUPPORTED_INSURANCE_TYPES.join(", ")}.`,
          });
        }
        const insuranceType = requestedType;
        const isDataEntry = isDataEntryType(insuranceType);

        const file = uploadedFiles.file?.[0];
        if (!file) {
          dropTempFiles();
          return res.status(400).json({ error: "No file uploaded" });
        }

        // "Sold through" (migration 050), chosen on the upload page for the whole batch. Only
        // stored for an advisor the feature is on for, and never a reason to refuse an upload:
        // anything unusable just leaves the policy Not set. indsure.in's portal never sends it,
        // and then the insert below is exactly the one it was before.
        let soldThrough: BrokerChoice | null = null;
        try {
          const picked = readBrokerChoice(req.body);
          if (picked.sent && picked.ok && picked.value.sold_via && (await brokerAccess(agentId)) === "on"
              && (await brokerUsable(pool as any, picked.value, null, agentId))) {
            soldThrough = picked.value;
          }
        } catch (e: any) {
          log.warn("analyze_sold_through_ignored", { message: e?.message });
        }

        // Metering. Health forensic analysis draws from credits; the OCR /
        // data-entry lanes (motor/life/term/travel/property) draw from the
        // separate per-plan OCR allowance. One check is reserved here and
        // given back if the job does not finish (see reserveCheck).
        if (!isDataEntry) {
          if (!(await reserveCheck("agent_credits", agentId))) {
            dropTempFiles();
            return res.status(403).json({ error: "NO_CREDITS", message: "You have no credits remaining. Contact your admin to top up." });
          }
          charged = { table: "agent_credits", agentId };
        } else {
          await ensureOcrBalance(agentId);
          if (!(await reserveCheck("agent_ocr_credits", agentId))) {
            dropTempFiles();
            return res.status(403).json({ error: "NO_OCR_CREDITS", message: NO_OCR_CREDITS_MSG });
          }
          charged = { table: "agent_ocr_credits", agentId };
        }

        // Companion covers — health lane only. On a data-entry type the extra
        // files are ignored (and still cleaned up), so a cheap OCR upload can
        // never smuggle in additional Gemini work.
        const ayushmanDeclared = !isDataEntry && String(req.body.has_ayushman || "") === "true";
        const companionSpecs: { kind: CompanionKind; field: string }[] = [
          { kind: "super_topup", field: "companion_super_topup" },
          { kind: "corporate", field: "companion_corporate" },
          { kind: "ayushman", field: "companion_ayushman" },
        ];
        const companionUploads: { kind: CompanionKind; file: Express.Multer.File }[] = [];
        if (!isDataEntry) {
          for (const spec of companionSpecs) {
            const f = uploadedFiles[spec.field]?.[0];
            if (f) companionUploads.push({ kind: spec.kind, file: f });
          }
        }

        // Parse optional client detail fields
        const policyholder_name = req.body.policyholder_name || null;
        const client_email = req.body.client_email || null;
        const client_phone = req.body.client_phone || null;
        const policy_identifier = req.body.policy_identifier || null;

        // Create job
        const jobId = crypto.randomUUID();
        const job: AnalysisJob = {
          id: jobId,
          agentId,
          status: "pending",
          createdAt: Date.now(),
          prompt_version: PROMPT_VERSION
        };
        
        analysisJobs.set(jobId, job);
        await persistJob(job);

        // Create client record immediately
        const clientResult = soldThrough
          ? await pool.query(
              `INSERT INTO clients (
                agent_id, status, filename, file_size,
                policyholder_name, client_email, client_phone, policy_identifier,
                insurance_type, created_at, sold_via, broker_id, broker_other_name, broker_ref
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), $10, $11, $12, $13)
              RETURNING id, share_token`,
              [
                agentId, 'pending', file.originalname, file.size, policyholder_name, client_email, client_phone,
                policy_identifier, insuranceType,
                soldThrough.sold_via, soldThrough.broker_id, soldThrough.broker_other_name, soldThrough.broker_ref,
              ]
            )
          : await pool.query(
          `INSERT INTO clients (
            agent_id, status, filename, file_size,
            policyholder_name, client_email, client_phone, policy_identifier,
            insurance_type, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
          RETURNING id, share_token`,
          [
            agentId,
            'pending',
            file.originalname,
            file.size,
            policyholder_name,
            client_email,
            client_phone,
            policy_identifier,
            insuranceType
          ]
        );

        const clientId = clientResult.rows[0].id;

        // Store mapping of jobId → clientId. Best-effort: analysis_jobs.policy_id
        // has a legacy FK to the `policies` table, so writing a `clients` id can
        // violate it. Never let that abort the upload — clientId is returned in
        // the response and used by the client to track the job.
        try {
          await pool.query(
            `UPDATE analysis_jobs SET policy_id = $1 WHERE id = $2`,
            [clientId, jobId]
          );
        } catch (mapErr: any) {
          console.warn(`[Job ${jobId}] could not map policy_id → clientId:`, mapErr.message);
        }

        res.json({ clientId, jobId, status: "pending" });

        // Start background processing
        (async () => {
          try {
            job.status = "processing";
            job.extractionStartedAt = Date.now();
            await persistJob(job);

            await pool.query(
              "UPDATE clients SET status = 'processing' WHERE id = $1",
              [clientId]
            );

            startPolicyDocumentRead(agentId, clientId, insuranceType, file.mimetype, file.path);

            const textSource: TextSource = { fromScan: false };
            const uploadedPolicyText = await extractPolicyText(file, {
              feature: "image_ocr",
              route: "/api/agent/analyze",
              sourceType: "agent",
              actorId: agentId,
              jobId,
              clientId,
            }, textSource);
            job.extractionEndedAt = Date.now();
            
            // Persist the original file to storage so it can be downloaded later
            // and re-analyzed without re-uploading. Best-effort — never blocks analysis.
            try {
              const fileBuffer = fs.readFileSync(file.path);
              const ext = safeExt(file.originalname);
              const storagePath = `${agentId}/${clientId}.${ext}`;
              const { error: upErr } = await supabaseAdmin.storage
                .from(PDF_BUCKET)
                .upload(storagePath, fileBuffer, {
                  contentType: file.mimetype || "application/pdf",
                  upsert: true,
                });
              if (upErr) {
                console.error(`[Job ${jobId}] PDF storage upload failed:`, upErr.message);
              } else {
                const { data: signed } = await supabaseAdmin.storage
                  .from(PDF_BUCKET)
                  .createSignedUrl(storagePath, 60 * 60);
                if (signed?.signedUrl) {
                  await pool.query("UPDATE clients SET pdf_url = $1 WHERE id = $2", [signed.signedUrl, clientId]);
                }
              }
            } catch (storeErr: any) {
              console.error(`[Job ${jobId}] PDF storage error:`, storeErr.message);
            }

            // Delete temp file
            if (fs.existsSync(file.path)) {
              fs.unlinkSync(file.path);
            }

            // ── OCR / data-entry lane (no scoring, no credits) ──
            if (isDataEntry) {
              const extraction = await extractStructuredData(uploadedPolicyText, insuranceType, {
                route: "/api/agent/analyze",
                sourceType: "agent",
                actorId: agentId,
                jobId,
                clientId,
              }, textSource);

              if (extraction.status === "completed") {
                job.status = "completed";
                job.result = extraction.data;

                // The OCR entry reserved at upload is now spent for good.
                charged = null;

                const shared = deriveSharedColumns(insuranceType, extraction.data);
                /* Motor now carries a score, so a book of motor policies stops
                   showing an empty column beside the health ones. Null for every
                   other data-entry type, and for a motor policy nothing could be
                   read from: null means "no score", which is the truth. */
                const motorScore = scoreFromExtractedData(insuranceType, extraction.data);
                await pool.query(
                  `UPDATE clients SET
                    status = 'done',
                    insurance_type = $1,
                    extracted_data = $2,
                    insurer = $3,
                    policy_name = $4,
                    expiry_date = $5,
                    sum_insured = $6,
                    policyholder_name = COALESCE(policyholder_name, $7),
                    score = $9
                  WHERE id = $8`,
                  [
                    insuranceType,
                    JSON.stringify(extraction.data),
                    shared.insurer ?? null,
                    shared.policy_name ?? null,
                    shared.expiry_date ?? null,
                    shared.sum_insured ?? null,
                    shared.policyholder_name ?? null,
                    clientId,
                    motorScore,
                  ]
                );
                await saveHolderAndLink({ clientId, agentId, holder: extraction.holder, holderName: shared.policyholder_name ?? null });
              } else {
                job.status = "failed";
                job.error = extraction.error;
                await giveBack();
                await pool.query(
                  "UPDATE clients SET status = 'error', error_message = $1 WHERE id = $2",
                  [extraction.error, clientId]
                );
              }

              job.completedAt = Date.now();
              await persistJob(job);
              return;
            }

            // ── Companion covers (health lane) ──────────────────────────────
            // Read each attached cover and keep a record of what was supplied.
            // A companion that fails to read must never fail the audit — the
            // base policy is still analysable on its own.
            const companions: CompanionDoc[] = [];
            const companionRecords: {
              kind: CompanionKind;
              filename: string | null;
              declaredOnly: boolean;
              read: boolean;
              pdf_url?: string | null;
            }[] = [];

            for (const { kind, file: cFile } of companionUploads) {
              let text = "";
              try {
                text = await extractPolicyText(cFile, {
                  feature: "image_ocr",
                  route: "/api/agent/analyze",
                  sourceType: "agent",
                  actorId: agentId,
                  jobId,
                  clientId,
                });
              } catch (cErr: any) {
                console.warn(`[Job ${jobId}] companion ${kind} extraction failed:`, cErr?.message);
              }

              // Keep the original document alongside the base policy's PDF.
              let companionUrl: string | null = null;
              try {
                const cBuffer = fs.readFileSync(cFile.path);
                const cExt = cFile.originalname.includes(".") ? cFile.originalname.split(".").pop() : "pdf";
                const cPath = `${agentId}/${clientId}-${kind}.${cExt}`;
                const { error: cUpErr } = await supabaseAdmin.storage
                  .from(PDF_BUCKET)
                  .upload(cPath, cBuffer, {
                    contentType: cFile.mimetype || "application/pdf",
                    upsert: true,
                  });
                if (!cUpErr) {
                  const { data: cSigned } = await supabaseAdmin.storage
                    .from(PDF_BUCKET)
                    .createSignedUrl(cPath, 60 * 60);
                  companionUrl = cSigned?.signedUrl ?? null;
                }
              } catch (cStoreErr: any) {
                console.warn(`[Job ${jobId}] companion ${kind} storage failed:`, cStoreErr?.message);
              }

              if (text.trim()) companions.push({ kind, text });
              companionRecords.push({
                kind,
                filename: cFile.originalname,
                declaredOnly: false,
                read: !!text.trim(),
                pdf_url: companionUrl,
              });
            }

            // Ayushman Bharat is usually a card, not a policy document — the
            // agent can simply declare it. Only add the declaration if no
            // Ayushman document was attached above.
            if (ayushmanDeclared && !companionUploads.some((c) => c.kind === "ayushman")) {
              companions.push({ kind: "ayushman", declaredOnly: true });
              companionRecords.push({ kind: "ayushman", filename: null, declaredOnly: true, read: false });
            }

            const result = await runAnalysisPipeline(
              uploadedPolicyText,
              insuranceType,
              {
                route: "/api/agent/analyze",
                sourceType: "agent",
                actorId: agentId,
                jobId,
                clientId,
              },
              companions
            );

            if (result.status === "completed") {
              job.status = "completed";
              job.result = result.result;

              // The check reserved at upload is now spent for good.
              charged = null;

              // Extract metadata from result. The score lives at the report's
              // top-level audit_score; insurer/product come from the pipeline's
              // metadata step (extractPolicyMetadata), not the report body.
              const reportData = result.result;
              // Travels with the report (like __internal) so the policy page can
              // show which extra covers were fed into this audit — no schema change.
              if (companionRecords.length > 0) {
                reportData.__companions = companionRecords;
              }
              if (textSource.fromScan) reportData[READ_FROM_SCAN_KEY] = true;
              const rawScore = reportData?.audit_score?.score ?? reportData?.final_verdict?.audit_score?.score ?? null;
              // clients.score is integer. The engine buckets to 5-point steps, so this
              // round is a no-op; it stays as a guard for any unbucketed path.
              const score = rawScore == null ? null : Math.round(Number(rawScore));
              // The model's reading first. `metadata.insurer` is a regex pre-pass over
              // the whole document, needed BEFORE the model runs so the official
              // wordings can be fetched, but it cannot tell an issuer from a previous
              // insurer: a ported ManipalCigna policy was stored as Care Health
              // because Care appeared on page 7. The model reads in context.
              const insurer = reportData?.identity?.insurer_name || result.metadata?.insurer || null;
              // Only a name the pipeline actually found in the policy document. When it
            // could not read one this is null, and the COALESCE below leaves any
            // existing name (including one an advisor corrected by hand) alone.
            const policyName = result.metadata?.planNameVerified ? (result.metadata?.planName ?? null) : null;
              const expiryDate = reportData?.policy_timeline?.policy_expiry_date || null;
              const sumInsured = reportData?.coverage_structure?.base_sum_insured || null;
              const flaws = reportData?.final_verdict?.key_failure_points || [];
              const insuredName = reportData?.identity?.insured_names?.[0] || null;

              // Update client record with results
              await pool.query(
                `UPDATE clients SET
                  status = 'done',
                  report_data = $1,
                  score = $2,
                  insurer = $3,
                  policy_name = COALESCE($4, policy_name),
                  expiry_date = $5,
                  sum_insured = $6,
                  flaws = $7,
                  policyholder_name = COALESCE(policyholder_name, $8)
                WHERE id = $9`,
                [
                  JSON.stringify(reportData),
                  score,
                  insurer,
                  policyName,
                  expiryDate,
                  sumInsured,
                  JSON.stringify(flaws),
                  insuredName,
                  clientId
                ]
              );

              await recordPlanProvenance(clientId, result.metadata);
              await saveHolderAndLink({ clientId, agentId, holder: result.holder, holderName: insuredName });
            } else {
              job.status = "failed";
              job.error = result.error;
              await giveBack();

              await pool.query(
                "UPDATE clients SET status = 'error', error_message = $1 WHERE id = $2",
                [result.error, clientId]
              );
            }

            job.completedAt = Date.now();
            await persistJob(job);
          } catch (err: any) {
            console.error(`[Job ${jobId}] Processing error:`, err);
            job.status = "failed";
            job.error = err.message || "Unknown error";
            await giveBack();
            await persistJob(job);

            await pool
              .query("UPDATE clients SET status = 'error', error_message = $1 WHERE id = $2", [err.message, clientId])
              .catch((e: any) => console.error(`[Job ${jobId}] could not record the failure:`, e?.message));
          } finally {
            // Guarantee the temp upload is removed even if extraction/storage
            // threw before the success-path unlink above. Guarded by existsSync
            // so the normal-path unlink isn't double-freed.
            dropTempFiles();
          }
        })();
      } catch (err: any) {
        console.error("Agent analyze error:", err);
        // The background worker never started, so its finally-block cleanup
        // will not run — drop the temp uploads here instead.
        dropTempFiles();
        await giveBack();
        res.status(500).json({ error: err.message || "Failed to create analysis job" });
      }
    }
  );

  /* ── Agent: Check Analysis Status ────────────────────────────────────── */
  
  app.get("/api/agent/analyze/status/:jobId", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;

      const { jobId } = req.params;

      // Check in-memory cache first, fall back to DB
      let job = analysisJobs.get(jobId);
      if (!job) {
        job = await loadJobFromDB(jobId) ?? undefined;
        if (job) analysisJobs.set(jobId, job);
      }

      if (!job) {
        return res.status(404).json({
          status: "not_found",
          error: "Job not found",
        });
      }

      // OWNERSHIP: this job must belong to the calling agent. Anonymous jobs
      // (agentId null) are not reachable here; another agent's job 404s (we do
      // not reveal existence). This closes the IDOR where any authenticated
      // agent could read another agent's analysis result by jobId.
      if (!job.agentId || job.agentId !== agentId) {
        return res.status(404).json({ status: "not_found", error: "Job not found" });
      }

      // Get clientId from analysis_jobs
      const jobRecord = await pool.query(
        "SELECT policy_id FROM analysis_jobs WHERE id = $1",
        [jobId]
      );
      
      const clientId = jobRecord.rows[0]?.policy_id;

      if (job.status === "completed") {
        return res.json({
          status: "completed",
          clientId,
          result: job.result
        });
      } else if (job.status === "failed") {
        return res.json({
          status: "error",
          error: job.error,
          clientId
        });
      } else {
        return res.json({
          status: job.status,
          clientId
        });
      }
    } catch (err: any) {
      console.error("Agent analyze status error:", err);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ══════════════════════════════════════════════════════════════════════
     D2C CONSUMER PORTFOLIO  (/api/me/*)
     Individuals (not agents) sign up, analyze their own policies, and keep a
     personal portfolio. Auth via requireIndividual; spend gated by
     checkIndividualQuota. Data lives in individual_profiles / individual_policies.
     ══════════════════════════════════════════════════════════════════════ */

  /* ── Password reset, sent through OUR mail, not Supabase's ────────────────
     Supabase Auth will happily send the recovery email itself, and that is what
     this used to do. The problem is deliverability: the built-in sender is
     rate-limited to a handful of messages an hour and lands in spam often
     enough that "I never got the email" becomes the support burden. We already
     run SES for ap-south-1 with indsure.in DKIM-verified, and every other
     transactional mail we send goes through it.

     So: mint the recovery link with the service role, then deliver it ourselves.
     The link is the ordinary Supabase action link, so /reset-password (which
     just waits for the PASSWORD_RECOVERY event) needs no change.

     Serves agents and consumers from one route — the account type only decides
     where the link lands and how the mail reads. Always answers 200 whether or
     not the address exists; the response must never reveal who has an account. */
  app.post("/api/auth/forgot-password", forgotPasswordRateLimiter, async (req, res) => {
    // Answered before any lookup so every path takes the same shape.
    const ok = () => res.json({ ok: true });
    try {
      const email = String(req.body?.email || "").trim().toLowerCase();
      if (!email || !email.includes("@")) return ok();

      const origin = (process.env.PUBLIC_APP_ORIGIN || "https://indsure.in").replace(/\/+$/, "");
      const agentRow = await pool.query("SELECT 1 FROM agents WHERE lower(email) = $1", [email]);
      const isAgent = agentRow.rows.length > 0;
      const resetPath = isAgent ? "/agent/reset-password" : "/reset-password";

      const { data, error } = await supabaseAdmin.auth.admin.generateLink({
        type: "recovery",
        email,
        options: { redirectTo: `${origin}${resetPath}` },
      });
      // No such user is the common case for a typo — indistinguishable from success.
      if (error || !data?.properties?.hashed_token) return ok();

      // Deliberately NOT data.properties.action_link. That link points at
      // Supabase's /auth/v1/verify, which honours `redirect_to` only if the URL
      // is on the project's allowlist — and it is not. Supabase substitutes the
      // Site URL instead, silently and with a 303, so every reset link landed on
      // the beta homepage with tokens in the fragment and no reset screen. That
      // was true of the old client-side resetPasswordForEmail call too, which is
      // why "forgot password" has never actually worked.
      //
      // Sending the token hash to our own domain removes Supabase's redirect
      // from the path entirely: /reset-password calls verifyOtp() with it and
      // establishes the recovery session itself. Nothing to allowlist, and the
      // link cannot be re-pointed by a dashboard setting changing under us.
      const link = `${origin}${resetPath}?token_hash=${encodeURIComponent(data.properties.hashed_token)}&type=recovery`;
      const sent = await sendMail({
        to: email,
        subject: "Reset your IndSure password",
        text: [
          "Hello,",
          "",
          "Someone asked to reset the password on this IndSure account. Open the link below to choose a new one:",
          "",
          link,
          "",
          "The link can be used once and expires in about an hour.",
          "",
          "If this wasn't you, ignore this email. Nothing has changed and your current password still works.",
          "",
          "Team IndSure",
        ].join("\n"),
        html: `
          <div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#0f2233;max-width:520px">
            <p>Hello,</p>
            <p>Someone asked to reset the password on this IndSure account. Choose a new one here:</p>
            <p style="margin:26px 0">
              <a href="${link}" style="background:#0e7c6b;color:#fff;text-decoration:none;padding:13px 26px;border-radius:10px;font-weight:600;display:inline-block">Set a new password</a>
            </p>
            <p style="color:#5b6b7a;font-size:13px">The link can be used once and expires in about an hour.</p>
            <p style="color:#5b6b7a;font-size:13px">If this wasn't you, ignore this email. Nothing has changed and your current password still works.</p>
            <p style="margin-top:26px">Team IndSure</p>
          </div>`.trim(),
      });
      if (!sent) console.warn("forgot-password: SMTP not configured or send failed");
      return ok();
    } catch (err: any) {
      console.error("forgot-password error:", err?.message);
      return ok();
    }
  });

  /* ── Consumer: log in with a mobile number ────────────────────────────────
     Supabase Auth is email+password, so a mobile login resolves the number to
     the account's email and then performs an ordinary password grant.

     That resolution happens HERE, inside the sign-in, and is deliberately not
     exposed as its own "which account owns this number" endpoint — that would
     be an oracle anyone could use to test whether a given mobile is registered,
     against a user base who never consented to being enumerated.

     Every failure returns the same 401 with the same wording. An unrecognised
     number still runs a password grant against a throwaway address, so a wrong
     number and a wrong password take a similar amount of time to answer rather
     than the unknown-number case returning noticeably faster. */
  app.post("/api/auth/consumer-login", consumerLoginRateLimiter, async (req, res) => {
    try {
      if (!supabaseAuth) {
        console.error("consumer-login: SUPABASE_ANON_KEY is not set on this server");
        return res.status(500).json({ error: "Internal server error" });
      }

      const password = typeof req.body?.password === "string" ? req.body.password : "";
      const raw = typeof req.body?.phone === "string" ? req.body.phone : "";
      // Same normalisation as everywhere else we store a phone: last 10 digits.
      const digits = raw.replace(/\D/g, "").slice(-10);

      const fail = () =>
        res.status(401).json({
          error: "INVALID_CREDENTIALS",
          message: "That mobile number and password don't match an account.",
        });

      if (!password || !/^[6-9][0-9]{9}$/.test(digits)) return fail();

      const row = await pool.query(
        "SELECT email FROM individual_profiles WHERE phone = $1 LIMIT 1",
        [digits]
      );
      const email = (row.rows[0]?.email as string | undefined) || null;

      const { data, error } = await supabaseAuth.auth.signInWithPassword({
        email: email ?? `unknown-${crypto.randomUUID()}@indsure.invalid`,
        password,
      });
      if (error || !data?.session) return fail();

      // The client puts these straight into supabase.auth.setSession(), so the
      // resulting session is indistinguishable from an email login.
      return res.json({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        expires_in: data.session.expires_in,
      });
    } catch (err: any) {
      console.error("consumer-login error:", err?.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Consumer: bootstrap profile (idempotent, called after signup/login) ── */
  app.post("/api/me/bootstrap", async (req, res) => {
    try {
      const authHeader = req.headers["authorization"] as string | undefined;
      if (!authHeader?.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Missing authorization" });
      }
      const userId = await getUserIdFromToken(authHeader.slice(7));
      if (!userId) return res.status(401).json({ error: "Invalid or expired token" });

      // Agent accounts must not become consumer accounts.
      const agentRow = await pool.query("SELECT 1 FROM agents WHERE id = $1", [userId]);
      if (agentRow.rows.length > 0) {
        return res.status(403).json({ error: "WRONG_ACCOUNT_TYPE", message: "This is an agent account." });
      }

      let email: string | null = null;
      let fullName: string | null = null;
      let phone: string | null = null;
      try {
        const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
        email = data?.user?.email ?? null;
        fullName = (data?.user?.user_metadata?.full_name as string) ?? null;
        phone = (data?.user?.user_metadata?.phone as string) ?? null;
      } catch { /* best-effort; profile row still created */ }

      // The signup form also posts name + mobile directly (demographics — there
      // is no OTP and nothing is verified). Body wins over user_metadata; the
      // metadata copy is what covers the confirm-your-email path, where signup
      // has no session and never reaches this endpoint.
      const bodyName = typeof req.body?.full_name === "string" ? req.body.full_name : null;
      if (bodyName) fullName = bodyName;
      if (typeof req.body?.phone === "string") phone = req.body.phone;

      // Same sanitising as PATCH /api/me/profile: strip control chars, cap length.
      fullName = fullName
        ? (fullName.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 80) || null)
        : null;
      // Store the last 10 digits, matching every other phone we keep. Anything
      // that isn't a plausible Indian mobile is dropped rather than stored dirty.
      const phoneDigits = (phone ?? "").replace(/\D/g, "").slice(-10);
      phone = /^[6-9][0-9]{9}$/.test(phoneDigits) ? phoneDigits : null;

      // Personal providers only — reject business/Workspace/custom domains.
      // The signup form blocks this pre-signup; this is the server-side backstop
      // for any client bypass. (Fail-open only if we couldn't read the email.)
      if (email && !isPersonalEmail(email)) {
        return res.status(403).json({
          error: "NON_PERSONAL_EMAIL",
          message: "Please use a personal email. Business/work accounts belong on the agent portal.",
        });
      }

      const marketing = req.body?.marketing_consent === true;

      // Server-side backstop for the two fields the signup form marks required.
      // The form already blocks both; this catches a client bypass, since
      // supabase.auth.signUp runs in the browser and an account can be created
      // without ever touching this API.
      //
      // Applied ONLY when the profile row does not exist yet. This endpoint also
      // runs on every login and on entry to /app, and the accounts created before
      // mobile capture shipped (2026-08-14) have no number — rejecting them here
      // would lock existing users out of their own portfolio for a rule that did
      // not exist when they signed up.
      const existing = await pool.query(
        "SELECT 1 FROM individual_profiles WHERE id = $1",
        [userId]
      );
      const isFirstTime = existing.rows.length === 0;
      if (isFirstTime && (!fullName || !phone)) {
        return res.status(400).json({
          error: "PROFILE_INCOMPLETE",
          message: "A name and a valid 10-digit Indian mobile number are required to create an account.",
        });
      }

      try {
        await pool.query(
          `INSERT INTO individual_profiles (id, email, full_name, phone, marketing_consent)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO UPDATE SET
             email = COALESCE(individual_profiles.email, EXCLUDED.email),
             full_name = COALESCE(individual_profiles.full_name, EXCLUDED.full_name),
             phone = COALESCE(individual_profiles.phone, EXCLUDED.phone),
             updated_at = now()`,
          [userId, email, fullName, phone, marketing]
        );
      } catch (err: any) {
        // Migration 013 makes phone unique so mobile login can resolve to exactly
        // one account. Say so plainly rather than surfacing a 500 — the person
        // typing it almost certainly has an older account on that number.
        if (err?.code === "23505") {
          return res.status(409).json({
            error: "PHONE_IN_USE",
            message: "That mobile number is already on an IndSure account. Log in with it instead, or use a different number.",
          });
        }
        throw err;
      }

      const prof = await pool.query(
        "SELECT plan, trial_started_at FROM individual_profiles WHERE id = $1",
        [userId]
      );
      const p = prof.rows[0];
      const trialEndsAt = new Date(new Date(p.trial_started_at).getTime() + TRIAL_DAYS * 86400_000).toISOString();
      return res.json({ plan: p.plan, trialStartedAt: p.trial_started_at, trialEndsAt });
    } catch (err: any) {
      console.error("Consumer bootstrap error:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Consumer: portfolio list + quota state ──────────────────────────── */
  app.get("/api/me/portfolio", async (req, res) => {
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;

      const prof = await pool.query(
        "SELECT plan, trial_started_at, full_name, phone, renewal_reminders_enabled FROM individual_profiles WHERE id = $1",
        [userId]
      );
      const p = prof.rows[0];
      const policies = await pool.query(
        /* add_ons is the motor add-on scan only, lifted out of extracted_data
           rather than sending the whole blob. It is what the checklist needs and
           nothing else: no registration, engine or chassis number travels with
           it, and the list payload stays small on a portfolio of many policies. */
        `SELECT id, insurance_type, status, filename, insurer, policy_name, nickname, score,
                expiry_date, renewal_date, sum_insured, flaws, created_at, error_message,
                extracted_data -> 'add_on_findings' AS add_ons,
                extracted_data ->> 'coverage_type' AS coverage_type,
                (pdf_url IS NOT NULL) AS has_pdf
           FROM individual_policies
          WHERE user_id = $1
          ORDER BY created_at DESC`,
        [userId]
      );

      // Does the consumer have an advisor request still being worked, and has it
      // been assigned to an agent yet? Drives the /app advisor card: once assigned,
      // we surface that agent's name + contact so the consumer can reach them.
      // Joins agents server-side because the consumer can't read the agents table
      // directly (its RLS restricts rows to the agent themselves).
      const openReq = await pool.query(
        `SELECT r.assigned_agent_id,
                a.full_name AS advisor_name, a.phone AS advisor_phone, a.city AS advisor_city
           FROM agent_connect_requests r
           LEFT JOIN agents a ON a.id = r.assigned_agent_id
          WHERE r.user_id = $1 AND r.status <> 'closed'
          ORDER BY r.created_at DESC
          LIMIT 1`,
        [userId]
      );
      const reqRow = openReq.rows[0];
      const advisor = reqRow && reqRow.assigned_agent_id && reqRow.advisor_name
        ? { name: reqRow.advisor_name, phone: reqRow.advisor_phone ?? null, city: reqRow.advisor_city ?? null }
        : null;

      const slotsUsedByType: Record<string, number> = {};
      for (const row of policies.rows) {
        if (row.status !== "error") {
          slotsUsedByType[row.insurance_type] = (slotsUsedByType[row.insurance_type] ?? 0) + 1;
        }
      }
      const trialEndsAt = new Date(new Date(p.trial_started_at).getTime() + TRIAL_DAYS * 86400_000).toISOString();

      return res.json({
        plan: p.plan,
        trialEndsAt,
        fullName: p.full_name ?? null,
        phone: p.phone ?? null,
        renewalRemindersEnabled: p.renewal_reminders_enabled ?? true,
        hasOpenAgentRequest: openReq.rows.length > 0,
        advisor,
        freeSlotsPerType: FREE_SLOTS_PER_TYPE,
        slotsUsedByType,
        policies: policies.rows,
      });
    } catch (err: any) {
      console.error("Consumer portfolio error:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Consumer: update profile (display name) ─────────────────────────── */
  app.patch("/api/me/profile", async (req, res) => {
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;
      // Trim, strip control chars, cap length. Empty clears the name.
      const raw = typeof req.body?.full_name === "string" ? req.body.full_name : "";
      const fullName = raw.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 80) || null;
      // Partial update: only the fields the client actually sent, so PATCHing
      // just the reminder toggle never clobbers the name or phone. `fullName` is
      // computed above and only used when full_name was actually in the body.
      const sets: string[] = [];
      const vals: any[] = [];
      const out: Record<string, any> = {};

      if (typeof req.body?.full_name === "string") {
        sets.push(`full_name = $${sets.length + 1}`);
        vals.push(fullName);
        out.fullName = fullName;
      }
      if (typeof req.body?.phone === "string") {
        // Login looks the account up by these ten digits, so nothing else is stored.
        const phone = req.body.phone.replace(/\D/g, "").slice(-10);
        if (!/^[6-9][0-9]{9}$/.test(phone)) {
          return res.status(400).json({ error: "BAD_PHONE", message: "Enter a 10 digit mobile number." });
        }
        sets.push(`phone = $${sets.length + 1}`);
        vals.push(phone);
        out.phone = phone;
      }
      if (typeof req.body?.renewal_reminders_enabled === "boolean") {
        sets.push(`renewal_reminders_enabled = $${sets.length + 1}`);
        vals.push(req.body.renewal_reminders_enabled);
        out.renewalRemindersEnabled = req.body.renewal_reminders_enabled;
      }

      if (sets.length === 0) return res.status(400).json({ error: "No updatable fields provided" });

      vals.push(userId);
      await pool.query(
        `UPDATE individual_profiles SET ${sets.join(", ")}, updated_at = now() WHERE id = $${vals.length}`,
        vals
      );
      return res.json(out);
    } catch (err: any) {
      if (err?.code === "23505") {
        return res.status(409).json({ error: "PHONE_TAKEN", message: "Another account already uses this mobile number." });
      }
      console.error("Consumer profile update error:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Consumer: nickname a policy ("Papa's health plan") ──────────────── */
  app.patch("/api/me/policy/:id", async (req, res) => {
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;
      const raw = typeof req.body?.nickname === "string" ? req.body.nickname : "";
      const nickname = raw.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 60) || null;
      // Partial update: nickname (only when sent) and/or a user-confirmed
      // renewal date. renewal_date accepts "YYYY-MM-DD" or "" / null to clear.
      const sets: string[] = [];
      const vals: any[] = [];
      const out: Record<string, any> = {};

      if (typeof req.body?.nickname === "string") {
        sets.push(`nickname = $${sets.length + 1}`);
        vals.push(nickname);
        out.nickname = nickname;
      }
      if ("renewal_date" in (req.body ?? {})) {
        const rd = req.body.renewal_date;
        let renewalDate: string | null = null;
        if (typeof rd === "string" && rd.trim()) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(rd.trim())) {
            return res.status(400).json({ error: "renewal_date must be YYYY-MM-DD" });
          }
          renewalDate = rd.trim();
        }
        sets.push(`renewal_date = $${sets.length + 1}`);
        vals.push(renewalDate);
        out.renewalDate = renewalDate;
        // Let a re-set of the date re-arm the reminder for this cycle.
        sets.push(`reminder_sent_at = NULL`);
      }

      if (sets.length === 0) return res.status(400).json({ error: "No updatable fields provided" });

      vals.push(req.params.id, userId);
      const r = await pool.query(
        `UPDATE individual_policies SET ${sets.join(", ")}, updated_at = now()
          WHERE id = $${vals.length - 1} AND user_id = $${vals.length} RETURNING id`,
        vals
      );
      if (!r.rows[0]) return res.status(404).json({ error: "Not found" });
      return res.json({ id: r.rows[0].id, ...out });
    } catch (err: any) {
      console.error("Consumer policy rename error:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Consumer: single policy (ownership-scoped) ──────────────────────── */
  /* ── Account export ───────────────────────────────────────────────────────
   * Hand a person everything we hold about them, on request, as one JSON file.
   *
   * The privacy policy promises deletion and the product had no control for it;
   * export did not exist at all. Under the DPDP Act both are obligations. This
   * is the read-only half and ships first on purpose: a person who is about to
   * delete an account usually wants their data out before it goes, and nothing
   * here can destroy anything.
   *
   * Built from the same table list the deletion walks (services/accountData.ts),
   * so a table added to one is added to the other. Ledgers, audit rows and job
   * records are deleted but not exported: they are our record of what happened,
   * not the customer's data about themselves, and publishing an access log back
   * to the person it audits is not a data right.
   *
   * The download is a zip: data.json first, then every stored document on the
   * account (services/accountExport.ts decides which and names them), then a
   * short note. It is STREAMED, one file in memory at a time, because a large
   * book of policy PDFs held whole would take the server down. Once the first
   * byte is sent an error can no longer become a 500, so a file that fails to
   * fetch is left out and named in the note instead of cutting the zip short.
   */
  async function buildExport(accountId: string, tables: OwnedTable[]) {
    const data: Record<string, unknown[]> = {};
    for (const t of tables) {
      if (!t.exportable) continue;
      try {
        const r = await pool.query(selectForTable(t), [accountId]);
        data[t.label] = r.rows;
      } catch (err: any) {
        // One unreadable table must not cost the person the rest of their data.
        log.error("export_table_failed", { table: t.table, message: err?.message });
        data[t.label] = [];
      }
    }
    return data;
  }

  /** Every object key under "<accountId>/" in the bucket. Storage lists one
   *  folder at a time, so this walks down. Bounded, so a runaway listing cannot
   *  hold the request open forever. */
  async function listAccountKeys(accountId: string): Promise<Map<string, number | null>> {
    // key -> size in bytes, as storage reports it (null when it does not say).
    const listed = await listFolder(supabaseAdmin.storage as any, PDF_BUCKET, accountId);
    return new Map(listed.map((o) => [o.key, o.size]));
  }

  /* One export per account at a time. A second click while the first is still
     streaming would only fetch every file twice. */
  const exportsRunning = new Set<string>();

  async function sendExportZip(
    req: any, res: any, accountId: string, kind: "agent" | "individual", tables: OwnedTable[],
  ) {
    if (exportsRunning.has(accountId)) {
      return res.status(429).json({ error: "EXPORT_RUNNING", message: "Your download is already being prepared. Please wait for it to finish." });
    }
    exportsRunning.add(accountId);
    let aborted = false;
    res.on("close", () => { if (!res.writableFinished) aborted = true; });
    try {
      const exportedAt = new Date();
      const data = await buildExport(accountId, tables);

      let listed = new Map<string, number | null>();
      try {
        listed = await listAccountKeys(accountId);
      } catch (err: any) {
        // The rows still name most files; carry on with those.
        log.error("export_storage_list_failed", { kind, message: err?.message });
      }
      const plan = planExportFiles({ kind, accountId, bucket: PDF_BUCKET, data, listedKeys: [...listed.keys()] });
      const json = Buffer.from(JSON.stringify({ exported_at: exportedAt.toISOString(), account: kind, data }, null, 2), "utf8");
      const expectedBytes = estimateZipBytes([
        { name: "data.json", size: json.length },
        ...plan.files.map((f) => ({ name: f.zipName, size: listed.get(f.key) })),
      ]);
      if (plan.refused) log.warn("export_files_refused", { kind, accountId, count: plan.refused });

      const stamp = exportedAt.toISOString().slice(0, 10);
      res.status(200);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="indsure-export-${stamp}.zip"`);
      res.setHeader("Cache-Control", "no-store");
      // Tell a proxy in front not to spool the whole zip to its own disk.
      res.setHeader("X-Accel-Buffering", "no");
      // For the page's progress bar. Not Content-Length: it is an estimate, and a
      // wrong Content-Length would make the browser throw the whole download away.
      res.setHeader("X-Export-Bytes", String(expectedBytes));
      res.setHeader("X-Export-Files", String(plan.files.length));
      // The page is on another origin (beta.indsure.in -> api.indsure.in), and a
      // browser hides custom response headers from it unless they are named here.
      res.setHeader("Access-Control-Expose-Headers", "X-Export-Bytes, X-Export-Files, Content-Disposition");
      const zip = createZipWriter(res);

      await zip.addFile("data.json", json, exportedAt);

      const missing: string[] = [];
      const tooLarge: string[] = [];
      for (const f of plan.files) {
        if (aborted) break;
        const { data: blob, error } = await supabaseAdmin.storage.from(PDF_BUCKET).download(f.key);
        if (error || !blob) { missing.push(f.zipName); continue; }
        const buf = new Uint8Array(await blob.arrayBuffer());
        if (!zip.canFit(f.zipName, buf.length)) { tooLarge.push(f.zipName); continue; }
        await zip.addFile(f.zipName, buf, exportedAt);
      }
      if (aborted) return;

      const included = zip.count - 1;
      await zip.addFile("about-this-download.txt", Buffer.from(exportReadme({ exportedAt, included, missing, tooLarge }), "utf8"), exportedAt);
      await zip.finish();
      res.end();
      log.info("account_export_sent", { kind, files: included, missing: missing.length, tooLarge: tooLarge.length });
    } catch (err: any) {
      if (aborted || err?.message === "STREAM_CLOSED") return; // the person left; nothing to tell them
      log.error(`${kind === "agent" ? "agent" : "me"}_export_failed`, { message: err?.message });
      if (!res.headersSent) return res.status(500).json({ error: "Could not build your export. Try again." });
      res.destroy(); // a cut-short zip must not look like a finished one
    } finally {
      exportsRunning.delete(accountId);
    }
  }

  /* The zip is opt-in (?format=zip). This server also answers indsure.in, whose
     pages save whatever comes back under a .json name; sending them a zip made a
     file nobody could open. Anything that does not ask gets the records-only
     JSON it was built for. */
  async function sendExportJson(res: any, accountId: string, kind: "agent" | "individual", tables: OwnedTable[]) {
    try {
      const data = await buildExport(accountId, tables);
      const stamp = new Date().toISOString().slice(0, 10);
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="indsure-export-${stamp}.json"`);
      return res.send(JSON.stringify({ exported_at: new Date().toISOString(), account: kind, data }, null, 2));
    } catch (err: any) {
      log.error(`${kind === "agent" ? "agent" : "me"}_export_failed`, { message: err?.message });
      return res.status(500).json({ error: "Could not build your export. Try again." });
    }
  }

  const wantsZip = (req: any) => req.query?.format === "zip";

  app.get("/api/me/export", async (req, res) => {
    const userId = await requireIndividual(req, res);
    if (!userId) return;
    if (!wantsZip(req)) return sendExportJson(res, userId, "individual", INDIVIDUAL_TABLES);
    return sendExportZip(req, res, userId, "individual", INDIVIDUAL_TABLES);
  });

  app.get("/api/agent/export", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;
    if (!wantsZip(req)) return sendExportJson(res, agentId, "agent", AGENT_TABLES);
    return sendExportZip(req, res, agentId, "agent", AGENT_TABLES);
  });

  app.get("/api/me/policy/:id", async (req, res) => {
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;
      const r = await pool.query(
        "SELECT * FROM individual_policies WHERE id = $1 AND user_id = $2",
        [req.params.id, userId]
      );
      if (!r.rows[0]) return res.status(404).json({ error: "Not found" });
      return res.json(r.rows[0]);
    } catch (err: any) {
      console.error("Consumer policy detail error:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Consumer: download the original stored policy file ──────────────────
     Ownership-scoped. Resolves the storage object behind pdf_url and streams
     it back as an attachment. Mirrors the agent rerun storage-resolution. */
  app.get("/api/me/policy/:id/download", async (req, res) => {
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;
      const r = await pool.query(
        "SELECT pdf_url, filename FROM individual_policies WHERE id = $1 AND user_id = $2",
        [req.params.id, userId]
      );
      const row = r.rows[0];
      if (!row) return res.status(404).json({ error: "Not found" });
      if (!row.pdf_url) {
        return res.status(409).json({
          error: "NO_PDF",
          message: "The original document isn't stored for this policy.",
        });
      }

      const owned = ownedStorageObject(row.pdf_url, userId);
      if (!owned) {
        return res.status(409).json({ error: "NO_PDF", message: "Stored document URL is not recognized." });
      }
      const storagePath = owned.path;

      const { data: blob, error: dlErr } = await supabaseAdmin.storage.from(owned.bucket).download(storagePath);
      if (dlErr || !blob) {
        return res.status(409).json({ error: "NO_PDF", message: "Could not fetch the stored document." });
      }

      const ext = (storagePath.split(".").pop() || "pdf").toLowerCase();
      const contentType =
        ext === "png" ? "image/png"
        : ext === "jpg" || ext === "jpeg" ? "image/jpeg"
        : ext === "txt" ? "text/plain"
        : "application/pdf";
      // Sanitize the download name; fall back to a stable default.
      const safeName = (row.filename || `policy.${ext}`).replace(/[^\w.\-() ]/g, "_").slice(0, 120);

      res.setHeader("Content-Type", contentType);
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
      const buf = Buffer.from(await blob.arrayBuffer());
      return res.send(buf);
    } catch (err: any) {
      console.error("Consumer policy download error:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Consumer: delete one policy, and the file behind it ────────────────
     /start tells the visitor they can delete their policies at any time. This
     is the endpoint that makes that sentence true.

     Order matters. The storage object goes first: if the row went first and the
     object delete then failed, the file would be orphaned in the bucket with
     nothing left pointing at it, which is the one outcome a deletion promise
     cannot survive. Doing it this way, a failure after the object is gone
     leaves a row whose download returns NO_PDF, which the UI already handles
     and the user can retry.

     A missing or unrecognised pdf_url is not an error. Older policies predate
     file storage, and the user asked for the policy gone either way. */
  app.delete("/api/me/policy/:id", async (req, res) => {
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;

      const found = await pool.query(
        "SELECT pdf_url FROM individual_policies WHERE id = $1 AND user_id = $2",
        [req.params.id, userId]
      );
      const row = found.rows[0];
      // Ownership-scoped: another user's id is indistinguishable from a
      // non-existent one, so this leaks nothing about what exists.
      if (!row) return res.status(404).json({ error: "Not found" });

      let fileDeleted = false;
      if (row.pdf_url) {
        const owned = ownedStorageObject(row.pdf_url, userId);
        if (owned) {
          const { error: rmErr } = await supabaseAdmin.storage.from(owned.bucket).remove([owned.path]);
          if (rmErr) {
            // Stop here rather than delete the row. We promised the file goes.
            log.error("consumer_policy_file_delete_failed", {
              policyId: req.params.id, message: rmErr.message,
            });
            return res.status(502).json({
              error: "FILE_DELETE_FAILED",
              message: "Could not delete the stored document. Nothing was removed. Please try again.",
            });
          }
          fileDeleted = true;
        }
      }

      const del = await pool.query(
        "DELETE FROM individual_policies WHERE id = $1 AND user_id = $2 RETURNING id",
        [req.params.id, userId]
      );
      if (!del.rows[0]) return res.status(404).json({ error: "Not found" });

      return res.json({ id: del.rows[0].id, fileDeleted });
    } catch (err: any) {
      console.error("Consumer policy delete error:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Consumer: connect me to an agent (consented lead) ───────────────────
     The ONLY place a signed-in consumer is lead-captured, and only with an
     explicit consent checkbox they tick. Stores the request, then best-effort
     notifies the team; the request survives even if email isn't configured. */
  app.post("/api/me/connect-agent", async (req, res) => {
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;

      const clean = (v: unknown, max: number) =>
        (typeof v === "string" ? v.replace(/[\p{Cc}]/gu, "").trim().slice(0, max) : "");

      const name = clean(req.body?.name, 80);
      const phone = clean(req.body?.phone, 20);
      const topic = clean(req.body?.topic, 40) || null;
      const message = clean(req.body?.message, 1000) || null;
      const consent = req.body?.consent === true;

      if (!name) return res.status(400).json({ error: "Please share your name." });
      if (!/\d{7,}/.test(phone.replace(/\D/g, ""))) {
        return res.status(400).json({ error: "Please share a valid phone number." });
      }
      if (!consent) return res.status(400).json({ error: "Please tick the consent box to be contacted." });

      const source = cleanConnectSource(req.body?.source);
      const city = clean(req.body?.city, 80) || null;

      // One open request per person. The header button, the report prompt and the
      // questions card all lead here; a second tap, or a retry after a slow
      // response, returns the request already on file instead of a duplicate.
      const open = await pool.query(
        "SELECT id FROM agent_connect_requests WHERE user_id = $1 AND status <> 'closed' ORDER BY created_at DESC LIMIT 1",
        [userId]
      );
      if (open.rows[0]) return res.json({ ok: true, id: open.rows[0].id, existing: true });

      // Account email for the record (best-effort).
      const prof = await pool.query("SELECT email FROM individual_profiles WHERE id = $1", [userId]);
      const email = prof.rows[0]?.email ?? null;

      const ins = await pool.query(
        `INSERT INTO agent_connect_requests (user_id, name, phone, email, topic, message, consent, source, city)
         VALUES ($1, $2, $3, $4, $5, $6, true, $7, $8) RETURNING id`,
        [userId, name, phone, email, topic, message, source, city]
      );
      const id = ins.rows[0].id;

      // Remember the answer so the report never asks again. Its own try: the
      // request is already saved, and a missing column (migration 048 not run)
      // must not turn a saved request into an error the person retries.
      try {
        await pool.query(
          `UPDATE individual_profiles
              SET advisor_prompt = 'yes', advisor_prompt_at = now(), advisor_prompt_count = advisor_prompt_count + 1
            WHERE id = $1`,
          [userId]
        );
      } catch (e: any) {
        if (e?.code !== "42703") console.error("Advisor prompt answer (yes) not saved:", e?.message);
      }

      // Best-effort team notification, never blocks the response. Name and phone
      // only: the message can describe the person's cover, and email is not the
      // place for it. The admin app shows the full request.
      const notifyTo = process.env.AGENT_CONNECT_NOTIFY_EMAIL;
      if (notifyTo) {
        void sendMail({
          to: notifyTo,
          subject: `New advisor request: ${name}${topic ? ` (${topic})` : ""}`,
          replyTo: email ?? undefined,
          text: [
            "A consumer asked to be connected with an advisor.",
            "",
            `Request ID: ${id}`,
            `Name: ${name}`,
            `Phone: ${phone}`,
            `City: ${city ?? "-"}`,
            `Topic: ${topic ?? "-"}`,
            `From: ${source ?? "-"}`,
            "",
            "Open the admin app to assign an advisor.",
          ].join("\n"),
        });
      }

      return res.json({ ok: true, id });
    } catch (err: any) {
      console.error("Consumer connect-agent error:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Consumer: the one-time "talk to an advisor" prompt ─────────────────
     GET says whether the report should ask; POST stores the answer. The rule
     itself is shared/advisorPrompt.ts. Until migration 048 has run, GET says
     no, so the prompt stays switched off rather than breaking the report. */
  app.get("/api/me/advisor-prompt", async (req, res) => {
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;
      const open = await pool.query(
        "SELECT 1 FROM agent_connect_requests WHERE user_id = $1 AND status <> 'closed' LIMIT 1",
        [userId]
      );
      const hasOpenRequest = open.rows.length > 0;
      let row: any = null;
      try {
        const r = await pool.query(
          `SELECT full_name, phone, advisor_prompt, advisor_prompt_at, advisor_prompt_count
             FROM individual_profiles WHERE id = $1`,
          [userId]
        );
        row = r.rows[0] ?? null;
      } catch (e: any) {
        if (e?.code !== "42703") throw e;
        const r = await pool.query("SELECT full_name, phone FROM individual_profiles WHERE id = $1", [userId]);
        return res.json({
          show: false, answer: null, hasOpenRequest,
          fullName: r.rows[0]?.full_name ?? null, phone: r.rows[0]?.phone ?? null,
        });
      }
      const show = shouldShowAdvisorPrompt({
        answer: row?.advisor_prompt ?? null,
        answeredAt: row?.advisor_prompt_at ?? null,
        count: row?.advisor_prompt_count ?? 0,
        hasOpenRequest,
      });
      return res.json({
        show,
        answer: row?.advisor_prompt ?? null,
        hasOpenRequest,
        fullName: row?.full_name ?? null,
        phone: row?.phone ?? null,
      });
    } catch (err: any) {
      console.error("Advisor prompt read error:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  app.post("/api/me/advisor-prompt", async (req, res) => {
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;
      const answer = req.body?.answer;
      // "yes" is stored only by a request actually sent (connect-agent above).
      if (!isAdvisorPromptAnswer(answer) || answer === "yes") {
        return res.status(400).json({ error: "Invalid answer" });
      }
      try {
        await pool.query(
          `UPDATE individual_profiles
              SET advisor_prompt = $2, advisor_prompt_at = now(), advisor_prompt_count = advisor_prompt_count + 1
            WHERE id = $1 AND (advisor_prompt IS DISTINCT FROM 'yes')`,
          [userId, answer]
        );
      } catch (e: any) {
        if (e?.code === "42703") return res.json({ ok: false });
        throw e;
      }
      return res.json({ ok: true });
    } catch (err: any) {
      console.error("Advisor prompt save error:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Consumer: withdraw an advisor request ───────────────────────────────
     Withdrawing is as easy as asking. Closes the open request and takes the
     lead back out of the advisor's list if they have not started on it yet
     (still "new", no follow-up date). A lead the advisor has already worked
     stays with them; the response says so, and the page tells the person. */
  app.post("/api/me/connect-agent/cancel", async (req, res) => {
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;
      const open = await pool.query(
        "SELECT id FROM agent_connect_requests WHERE user_id = $1 AND status <> 'closed'",
        [userId]
      );
      if (open.rows.length === 0) return res.json({ ok: true, closed: 0, advisorKept: false });
      const { unworked, pushed } = await unworkedPushedLeadIds(pool, userId, { openOnly: true });
      const removed = await deleteLeads(pool, unworked);
      // A removed lead is no longer anyone's: clear the pointer so the admin app
      // does not try to move or delete a row that is gone.
      await pool.query(
        `UPDATE agent_connect_requests
            SET status = 'closed',
                pushed_lead_id = CASE WHEN pushed_lead_id = ANY($2::uuid[]) THEN NULL ELSE pushed_lead_id END
          WHERE user_id = $1 AND status <> 'closed'`,
        [userId, unworked]
      );
      return res.json({ ok: true, closed: open.rows.length, advisorKept: removed < pushed });
    } catch (err: any) {
      console.error("Connect-agent cancel error:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Consumer: analysis status (reads individual_policies, not job map) ── */
  app.get("/api/me/analyze/status/:jobId", async (req, res) => {
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;
      const r = await pool.query(
        `SELECT id, status, report_data, extracted_data, error_message
           FROM individual_policies WHERE job_id = $1 AND user_id = $2`,
        [req.params.jobId, userId]
      );
      const row = r.rows[0];
      if (!row) return res.status(404).json({ status: "not_found", error: "Job not found" });
      if (row.status === "done") {
        return res.json({ status: "completed", policyId: row.id, result: stripInternal(row.report_data) ?? row.extracted_data });
      }
      if (row.status === "error") {
        return res.json({ status: "error", policyId: row.id, error: row.error_message });
      }
      return res.json({ status: row.status, policyId: row.id });
    } catch (err: any) {
      console.error("Consumer analyze status error:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Consumer: upload & analyze OWN policy (clone of /api/agent/analyze) ── */
  // Starts a consumer analysis for an already-authorised, already-quota-checked
  // user. Split out of POST /api/me/analyze so the deferred flow (upload while
  // anonymous, claim after signup) runs the identical path instead of a copy —
  // the two must never drift, because this is where Gemini spend happens.
  //
  // `file` is multer-shaped: a temp path on disk plus the original metadata.
  // Callers own the quota check; this function does not re-check it.
  async function startIndividualAnalysis(
    userId: string,
    file: PolicyFile,
    insuranceType: string
  ): Promise<{ policyId: string; jobId: string }> {
        const isDataEntry = isDataEntryType(insuranceType);

        const jobId = crypto.randomUUID();
        const job: AnalysisJob = {
          id: jobId,
          agentId: userId, // owner uid (shared uuid namespace); status uses individual_policies
          status: "pending",
          createdAt: Date.now(),
          prompt_version: PROMPT_VERSION,
        };
        analysisJobs.set(jobId, job);
        await persistJob(job);

        const policyResult = await pool.query(
          `INSERT INTO individual_policies (user_id, job_id, status, filename, file_size, insurance_type)
           VALUES ($1, $2, 'pending', $3, $4, $5) RETURNING id`,
          [userId, jobId, file.originalname, file.size, insuranceType]
        );
        const policyId = policyResult.rows[0].id;

        // The check is counted when it starts and given back if it fails, so the
        // yearly caps in checkIndividualQuota count only checks that produced a result.
        const logged = await pool.query(
          "INSERT INTO individual_check_log (user_id, insurance_type, policy_id) VALUES ($1, $2, $3) RETURNING id",
          [userId, insuranceType, policyId]
        );
        const logId = logged.rows[0]?.id;
        const giveBackCheck = () =>
          pool.query("DELETE FROM individual_check_log WHERE id = $1", [logId]).catch((e: any) =>
            log.error("consumer_check_refund_failed", { message: e?.message })
          );

        // ── background processing ──
        (async () => {
          try {
            job.status = "processing";
            job.extractionStartedAt = Date.now();
            await persistJob(job);
            await pool.query("UPDATE individual_policies SET status = 'processing', updated_at = now() WHERE id = $1", [policyId]);

            const textSource: TextSource = { fromScan: false };
            const uploadedPolicyText = await extractPolicyText(file, {
              feature: "image_ocr",
              route: "/api/me/analyze",
              sourceType: "individual",
              actorId: userId,
              jobId,
              clientId: policyId,
            }, textSource);
            job.extractionEndedAt = Date.now();

            // Persist original PDF to storage (best-effort; never blocks analysis).
            try {
              const fileBuffer = fs.readFileSync(file.path);
              const ext = safeExt(file.originalname);
              const storagePath = `${userId}/${policyId}.${ext}`;
              const { error: upErr } = await supabaseAdmin.storage
                .from(PDF_BUCKET)
                .upload(storagePath, fileBuffer, { contentType: file.mimetype || "application/pdf", upsert: true });
              if (upErr) {
                console.error(`[Job ${jobId}] PDF storage upload failed:`, upErr.message);
              } else {
                const { data: signed } = await supabaseAdmin.storage.from(PDF_BUCKET).createSignedUrl(storagePath, 60 * 60);
                if (signed?.signedUrl) {
                  await pool.query("UPDATE individual_policies SET pdf_url = $1 WHERE id = $2", [signed.signedUrl, policyId]);
                }
              }
            } catch (storeErr: any) {
              console.error(`[Job ${jobId}] PDF storage error:`, storeErr.message);
            }

            if (fs.existsSync(file.path)) fs.unlinkSync(file.path);

            // ── OCR / data-entry lane (motor/life/travel/property): no scoring ──
            if (isDataEntry) {
              const extraction = await extractStructuredData(uploadedPolicyText, insuranceType, {
                route: "/api/me/analyze",
                sourceType: "individual",
                actorId: userId,
                jobId,
                clientId: policyId,
              }, textSource);
              if (extraction.status === "completed") {
                job.status = "completed";
                job.result = extraction.data;
                const shared = deriveSharedColumns(insuranceType, extraction.data);
                /* Same helper as the advisor path, so the advisor's copy of a
                   document and the customer's copy cannot score differently. */
                const motorScore = scoreFromExtractedData(insuranceType, extraction.data);
                await pool.query(
                  `UPDATE individual_policies SET
                     status = 'done', insurance_type = $1, extracted_data = $2,
                     insurer = $3, policy_name = $4, expiry_date = $5, sum_insured = $6,
                     policyholder_name = COALESCE(policyholder_name, $7),
                     renewal_date = COALESCE(renewal_date, $8::date),
                     score = $10, updated_at = now()
                   WHERE id = $9`,
                  [
                    insuranceType,
                    JSON.stringify(extraction.data),
                    shared.insurer ?? null,
                    shared.policy_name ?? null,
                    shared.expiry_date ?? null,
                    shared.sum_insured ?? null,
                    shared.policyholder_name ?? null,
                    parseExpiryToDate(shared.expiry_date),
                    policyId,
                    motorScore,
                  ]
                );
              } else {
                job.status = "failed";
                await giveBackCheck();
                job.error = extraction.error;
                await pool.query("UPDATE individual_policies SET status = 'error', error_message = $1, updated_at = now() WHERE id = $2", [readableFailure(extraction.error), policyId]);
              }
              job.completedAt = Date.now();
              await persistJob(job);
              return;
            }

            // ── Health forensic-scoring lane ──
            const result = await runAnalysisPipeline(uploadedPolicyText, insuranceType, {
              route: "/api/me/analyze",
              sourceType: "individual",
              actorId: userId,
              jobId,
              clientId: policyId,
            });

            if (result.status === "completed") {
              job.status = "completed";
              job.result = result.result;
              const reportData = result.result;
              if (textSource.fromScan) reportData[READ_FROM_SCAN_KEY] = true;
              const rawScore = reportData?.audit_score?.score ?? reportData?.final_verdict?.audit_score?.score ?? null;
              const score = rawScore == null ? null : Math.round(Number(rawScore));
              // The model's reading first. `metadata.insurer` is a regex pre-pass over
              // the whole document, needed BEFORE the model runs so the official
              // wordings can be fetched, but it cannot tell an issuer from a previous
              // insurer: a ported ManipalCigna policy was stored as Care Health
              // because Care appeared on page 7. The model reads in context.
              const insurer = reportData?.identity?.insurer_name || result.metadata?.insurer || null;
              // Only a name the pipeline actually found in the policy document. When it
            // could not read one this is null, and the COALESCE below leaves any
            // existing name (including one an advisor corrected by hand) alone.
            const policyName = result.metadata?.planNameVerified ? (result.metadata?.planName ?? null) : null;
              const expiryDate = reportData?.policy_timeline?.policy_expiry_date || null;
              const sumInsured = reportData?.coverage_structure?.base_sum_insured || null;
              const flaws = reportData?.final_verdict?.key_failure_points || [];
              const insuredName = reportData?.identity?.insured_names?.[0] || null;

              await pool.query(
                `UPDATE individual_policies SET
                   status = 'done', report_data = $1, score = $2, insurer = $3,
                   policy_name = COALESCE($4, policy_name), expiry_date = $5, sum_insured = $6, flaws = $7,
                   policyholder_name = COALESCE(policyholder_name, $8),
                   renewal_date = COALESCE(renewal_date, $9::date), updated_at = now()
                 WHERE id = $10`,
                [JSON.stringify(reportData), score, insurer, policyName, expiryDate, sumInsured, JSON.stringify(flaws), insuredName, parseExpiryToDate(expiryDate), policyId]
              );
            } else {
              job.status = "failed";
              await giveBackCheck();
              job.error = result.error;
              await pool.query("UPDATE individual_policies SET status = 'error', error_message = $1, updated_at = now() WHERE id = $2", [readableFailure(result.error), policyId]);
            }
            job.completedAt = Date.now();
            await persistJob(job);
          } catch (err: any) {
            console.error(`[Job ${jobId}] Processing error:`, err);
            job.status = "failed";
            await giveBackCheck();
            // job.error keeps the raw message — analysis_jobs is our ledger, and
            // it is what we read when someone reports a failure. Only the
            // consumer-facing column gets the plain-language version.
            job.error = err.message || "Unknown error";
            await persistJob(job);
            await pool
              .query("UPDATE individual_policies SET status = 'error', error_message = $1, updated_at = now() WHERE id = $2", [readableFailure(err), policyId])
              .catch((e: any) => console.error(`[Job ${jobId}] could not record the failure:`, e?.message));
          } finally {
            try {
              if (file.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
            } catch (cleanupErr: any) {
              console.warn(`[Job ${jobId}] temp file cleanup failed:`, cleanupErr?.message);
            }
          }
        })();
    return { policyId, jobId };
  }

  app.post(
    "/api/me/analyze",
    signedInBeforeUpload,
    consumerAnalyzeRateLimiter,
    (req, res, next) => {
      upload.single("file")(req, res, (err: any) => {
        if (err) {
          console.error("MULTER ERROR:", err);
          return res.status(400).json({ error: "File upload failed: " + (err.message || "Unknown error") });
        }
        next();
      });
    },
    async (req, res) => {
      // Every refusal below happens after multer wrote the file; delete it then, not in 24 h.
      const dropFile = () => {
        try { if (req.file?.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); } catch { /* sweep is the backstop */ }
      };
      try {
        const userId = await requireIndividual(req, res);
        if (!userId) return dropFile();

        // Same contract as the agent lane: an unrecognised type is refused
        // rather than quietly treated as health. Here the stakes are the free
        // per-type allowance — checkIndividualQuota meters by this string, so a
        // guess spends the wrong lane's quota — and the type is copied onto
        // individual_policies, where the portfolio filters read it back.
        const requestedType = String(req.body.type || "health").toLowerCase();
        if (!isSupportedInsuranceType(requestedType)) {
          dropFile();
          return res.status(400).json({
            error: "UNSUPPORTED_INSURANCE_TYPE",
            message:
              `We do not recognise the policy type "${requestedType}". ` +
              `Please pick one of: ${SUPPORTED_INSURANCE_TYPES.join(", ")}.`,
          });
        }
        const insuranceType = requestedType;

        // ── THE quota choke point — before any Gemini spend ──
        const quota = await checkIndividualQuota(userId, insuranceType);
        if (!quota.allowed) {
          dropFile();
          return res.status(403).json({ error: "NEEDS_UPGRADE", reason: quota.reason });
        }

        if (!req.file) return res.status(400).json({ error: "No file uploaded" });
        const file = req.file;
        const { policyId, jobId } = await startIndividualAnalysis(userId, file, insuranceType);
        res.json({ policyId, jobId, status: "pending" });
      } catch (err: any) {
        console.error("Consumer analyze error:", err);
        res.status(500).json({ error: err.message || "Failed to create analysis job" });
      }
    }
  );

  /* ── Consumer: upload BEFORE signup, claim after ─────────────────────── */
  //
  // Two halves of one flow. A visitor with no account uploads a policy, we park
  // it, and they see a "sign up to view your results" screen. Nothing has been
  // read yet. When they come back authenticated they present the token and the
  // normal metered path runs.
  //
  // The split exists so the wall lands after the effort instead of before it —
  // the old funnel asked strangers to create an account before showing them
  // anything at all.
  //
  // INVARIANT: no Gemini call is reachable from the anonymous half. The quota
  // check lives in the claim handler, on the authenticated side, and
  // startIndividualAnalysis is only ever called from there.

  const pendingUpload = multer({
    dest: "uploads/",
    limits: { fileSize: PENDING_UPLOAD_MAX_BYTES },
  });

  // Only the types extractPolicyText can actually read. Validated before the
  // object is stored, so the bucket never accumulates files nothing can open.
  const PENDING_ALLOWED_MIME = (m: string) =>
    m.includes("pdf") || m.startsWith("image/") || m === "text/plain";

  app.post(
    "/api/upload/pending",
    pendingUploadRateLimiter,
    (req, res, next) => {
      pendingUpload.single("file")(req, res, (err: any) => {
        if (err) {
          const tooBig = err?.code === "LIMIT_FILE_SIZE";
          return res.status(400).json({
            error: tooBig ? "FILE_TOO_LARGE" : "UPLOAD_FAILED",
            message: tooBig
              ? "That file is larger than 10 MB. Try a smaller PDF."
              : "We could not read that file. Try uploading it again.",
          });
        }
        next();
      });
    },
    async (req, res) => {
      const file = req.file;
      try {
        if (!file) return res.status(400).json({ error: "NO_FILE", message: "No file uploaded." });

        const mime = file.mimetype || "";
        if (!PENDING_ALLOWED_MIME(mime)) {
          return res.status(400).json({
            error: "UNSUPPORTED_TYPE",
            message: "Upload a PDF, an image, or a text file.",
          });
        }

        // Validated here, at the anonymous half, so a bad type is refused
        // while the visitor is still on the page and can pick again. The claim
        // handler copies this string straight onto the real analysis, so
        // letting it through would only surface the problem after signup.
        // (The temp upload is cleaned up by the `finally` below.)
        const insuranceType = String(req.body.type || "health").toLowerCase();
        if (!isSupportedInsuranceType(insuranceType)) {
          return res.status(400).json({
            error: "UNSUPPORTED_INSURANCE_TYPE",
            message:
              `We do not recognise the policy type "${insuranceType}". ` +
              `Please pick one of: ${SUPPORTED_INSURANCE_TYPES.join(", ")}.`,
          });
        }
        const token = crypto.randomBytes(32).toString("base64url");
        const ext = file.originalname.includes(".")
          ? file.originalname.split(".").pop()!.toLowerCase().replace(/[^a-z0-9]/g, "")
          : "pdf";
        const storagePath = `${PENDING_PREFIX}/${token}.${ext || "pdf"}`;

        const buffer = fs.readFileSync(file.path);
        const { error: upErr } = await supabaseAdmin.storage
          .from(PDF_BUCKET)
          .upload(storagePath, buffer, { contentType: mime || "application/pdf", upsert: false });
        if (upErr) {
          console.error("[pending upload] storage failed:", upErr.message);
          return res.status(500).json({
            error: "STORAGE_FAILED",
            message: "We could not save that file. Please try again.",
          });
        }

        // Hashed, never stored raw — abuse triage only.
        const ipHash = crypto
          .createHash("sha256")
          .update(String(req.ip || ""))
          .digest("hex")
          .slice(0, 32);

        await pool.query(
          `INSERT INTO pending_uploads
             (token, storage_path, filename, file_size, mime_type, insurance_type, ip_hash, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, now() + ($8 || ' hours')::interval)`,
          [token, storagePath, file.originalname, file.size, mime, insuranceType, ipHash, String(PENDING_UPLOAD_TTL_HOURS)]
        );

        res.json({
          token,
          filename: file.originalname,
          insuranceType,
          expiresInHours: PENDING_UPLOAD_TTL_HOURS,
        });
      } catch (err: any) {
        console.error("[pending upload] error:", err);
        res.status(500).json({ error: "UPLOAD_FAILED", message: "Something went wrong. Please try again." });
      } finally {
        try {
          if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
        } catch {
          /* temp file cleanup is best-effort; the hourly sweep catches strays */
        }
      }
    }
  );

  /* ── Associate a held upload with the address signing up for it ──────────
     Called from the signup form, which is the last moment the browser has both
     the token and the address. Unauthenticated by necessity: when email
     confirmation is on there is no session yet, and that is exactly the case
     this exists to survive.

     Presenting the token IS the authority here. Whoever holds it can already
     redeem the upload outright, so letting them name the address that may
     redeem it later grants nothing extra. What it does NOT do is let anyone
     claim by address alone: that path additionally requires a session whose
     email is confirmed (see /api/me/claim-upload).

     Only ever sets the address on an unclaimed, unexpired row, and never
     overwrites one that is already set, so a token cannot be re-pointed at a
     different address after the fact. */
  app.post("/api/pending-upload/attach-email", attachEmailRateLimiter, async (req, res) => {
    try {
      const token = String(req.body?.token || "").trim();
      const email = String(req.body?.email || "").trim().toLowerCase();
      if (!token || !email || !email.includes("@") || email.length > 254) {
        return res.status(400).json({ error: "BAD_REQUEST" });
      }

      await pool.query(
        `UPDATE pending_uploads
            SET signup_email = $1
          WHERE token = $2
            AND claimed_by IS NULL
            AND expires_at > now()
            AND signup_email IS NULL`,
        [email, token]
      );

      // Deliberately always 204, whatever happened. The caller cannot act on the
      // difference, and distinguishing "no such token" from "already attached"
      // would turn this into an oracle for probing tokens.
      return res.status(204).end();
    } catch (err: any) {
      console.error("[pending upload] attach-email error:", err?.message);
      return res.status(204).end();
    }
  });

  // Claim: the authenticated half. This is where the account, the quota and the
  // spend all enter. A token can only be claimed once — claimed_by is set at the
  // end and checked at the start.
  app.post("/api/me/claim-upload", claimUploadRateLimiter, async (req, res) => {
    let tempPath: string | null = null;
    try {
      const userId = await requireIndividual(req, res);
      if (!userId) return;

      const token = String(req.body?.token || "");

      // Two ways in, and the second is why this endpoint exists in this shape.
      //
      // By TOKEN: the browser still holds it, the normal same-tab path.
      //
      // By CONFIRMED EMAIL: the token is gone because the confirmation link was
      // opened in another tab, another browser, or on a phone, and
      // sessionStorage does not follow. Confirming the address is what proves
      // ownership, so it is a sound key. The confirmation is checked here rather
      // than assumed: a session can exist before confirmation depending on
      // project settings, and an unconfirmed account claiming by address would
      // let anyone who knows an address take that person's upload.
      let found;
      if (token) {
        found = await pool.query(
          `SELECT id, storage_path, filename, file_size, mime_type, insurance_type, claimed_by, expires_at
             FROM pending_uploads WHERE token = $1`,
          [token]
        );
      } else {
        const who = await pool.query(
          "SELECT email, email_confirmed_at FROM auth.users WHERE id = $1",
          [userId]
        );
        const email = who.rows[0]?.email;
        const confirmedAt = who.rows[0]?.email_confirmed_at;
        if (!email || !confirmedAt) {
          return res.status(404).json({ error: "UPLOAD_NOT_FOUND", message: "No upload to claim." });
        }
        // Newest first: someone who uploaded twice before finishing signup gets
        // the one they most recently chose, which is the one they are expecting.
        found = await pool.query(
          `SELECT id, storage_path, filename, file_size, mime_type, insurance_type, claimed_by, expires_at
             FROM pending_uploads
            WHERE lower(signup_email) = lower($1)
              AND claimed_by IS NULL
              AND expires_at > now()
            -- id breaks the tie. Two rows can share created_at (it defaults to
            -- now(), which is transaction time), and without this the winner
            -- between them is whatever the planner returns first.
            ORDER BY created_at DESC, id DESC
            LIMIT 1`,
          [email]
        );
      }
      const row = found.rows[0];
      if (!row) {
        return res.status(404).json({ error: "UPLOAD_NOT_FOUND", message: "That upload is no longer available. Please upload your policy again." });
      }
      if (row.claimed_by) {
        return res.status(409).json({ error: "ALREADY_CLAIMED", message: "That upload has already been used." });
      }
      if (new Date(row.expires_at).getTime() < Date.now()) {
        return res.status(410).json({ error: "UPLOAD_EXPIRED", message: "That upload expired. Please upload your policy again." });
      }

      // ── THE quota choke point — same guard as /api/me/analyze, before spend ──
      // Deliberately BEFORE the file is rehydrated: someone out of slots gets the
      // paywall while their upload stays parked, so upgrading and retrying works
      // without a re-upload.
      const quota = await checkIndividualQuota(userId, row.insurance_type);
      if (!quota.allowed) {
        return res.status(403).json({ error: "NEEDS_UPGRADE", reason: quota.reason, token });
      }

      const { data: blob, error: dlErr } = await supabaseAdmin.storage
        .from(PDF_BUCKET)
        .download(row.storage_path);
      if (dlErr || !blob) {
        console.error("[claim upload] download failed:", dlErr?.message);
        return res.status(500).json({ error: "DOWNLOAD_FAILED", message: "We could not open your file. Please upload it again." });
      }

      // startIndividualAnalysis takes a file on disk, so rehydrate to the same
      // uploads/ dir multer uses. Its finally block unlinks this path.
      const ext = row.storage_path.split(".").pop() || "pdf";
      tempPath = `uploads/claim-${crypto.randomUUID()}.${ext}`;
      fs.writeFileSync(tempPath, Buffer.from(await blob.arrayBuffer()));

      const { policyId, jobId } = await startIndividualAnalysis(
        userId,
        {
          path: tempPath,
          originalname: row.filename,
          size: row.file_size,
          mimetype: row.mime_type,
        },
        row.insurance_type
      );
      tempPath = null; // ownership passed to startIndividualAnalysis

      await pool.query(
        // signup_email is cleared here: it existed only to survive the round
        // trip, and a claimed row has no further use for the address.
        "UPDATE pending_uploads SET claimed_by = $1, claimed_at = now(), signup_email = NULL WHERE id = $2",
        [userId, row.id]
      );

      // The holding copy has served its purpose — startIndividualAnalysis writes
      // its own copy under the user's path. Best-effort: the sweep is the backstop.
      supabaseAdmin.storage
        .from(PDF_BUCKET)
        .remove([row.storage_path])
        .catch((e: any) => console.warn("[claim upload] pending object cleanup failed:", e?.message));

      res.json({ policyId, jobId, status: "pending" });
    } catch (err: any) {
      console.error("[claim upload] error:", err);
      res.status(500).json({ error: "CLAIM_FAILED", message: err.message || "Could not start your analysis." });
    } finally {
      try {
        if (tempPath && fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      } catch {
        /* best-effort */
      }
    }
  });

  /* ── Agent: Toggle Share ─────────────────────────────────────────────── */

  /**
   * Set the plan name by hand.
   *
   * The audit lane had no way to correct one: the extractor's answer was final,
   * right or wrong. Now that a name is stored only when it was actually read
   * from the document, the advisor needs a way to fill in the blank, and to
   * accept or overrule a suggestion. Accepting one writes it here, which also
   * clears the suggestion so it stops being offered.
   */
  app.post("/api/agent/clients/:id/plan-name", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;

      const { id } = req.params;
      const raw = typeof req.body?.policy_name === "string" ? req.body.policy_name.trim() : "";
      if (raw.length > 120) {
        return res.status(400).json({ error: "Plan name is too long." });
      }
      // Empty clears it back to "not known", which is a legitimate correction:
      // an advisor who realises the name is wrong should be able to unset it
      // rather than being forced to leave something wrong in place.
      const value = raw.length > 0 ? raw : null;

      const updated = await pool.query(
        `UPDATE clients
            SET policy_name           = $1,
                policy_name_suggested = NULL,
                policy_name_source    = 'agent'
          WHERE id = $2 AND agent_id = $3
        RETURNING id`,
        [value, id, agentId],
      );
      if (updated.rows.length === 0) {
        return res.status(404).json({ error: "Client not found" });
      }

      recordAccess(req, agentId, id, "update_client");
      return res.json({ ok: true, policy_name: value });
    } catch (err: any) {
      console.error("Plan name update error:", err?.message);
      return res.status(500).json({ error: "Could not save the plan name." });
    }
  });

  app.post("/api/agent/clients/:id/share/toggle", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;

      const { id } = req.params;
      const { enabled, regenerate } = req.body;

      // Verify ownership
      const ownerCheck = await pool.query(
        "SELECT id, share_token FROM clients WHERE id = $1 AND agent_id = $2",
        [id, agentId]
      );

      if (ownerCheck.rows.length === 0) {
        return res.status(404).json({ error: "Client not found" });
      }

      let shareToken = ownerCheck.rows[0].share_token;

      // Regenerate token if requested
      if (regenerate) {
        const result = await pool.query(
          "UPDATE clients SET share_token = uuid_generate_v4() WHERE id = $1 RETURNING share_token",
          [id]
        );
        shareToken = result.rows[0].share_token;
      }

      // Update share_enabled
      await pool.query(
        "UPDATE clients SET share_enabled = $1, last_shared_at = NOW() WHERE id = $2",
        [enabled, id]
      );

      const origin = `${req.protocol}://${req.get("host")}`;
      const shareUrl = `${origin}/shared/report/${shareToken}`;

      res.json({
        shareToken,
        shareEnabled: enabled,
        shareUrl
      });
    } catch (err: any) {
      console.error("Toggle share error:", err);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Agent: policy terms read from the document, and their review ─────
     All scoped to the JWT-verified agent inside services/policyDocStore. */

  const storeFail = (res: any, err: any) => {
    if (err instanceof StoreError) return res.status(err.status).json({ error: err.code, message: err.message });
    console.error("Document rules error:", err?.code ?? err?.name ?? "error");
    return res.status(500).json({ error: "Internal server error" });
  };

  app.get("/api/agent/clients/:id/document-rules", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;
      const out = await getDocumentRules(docDb, agentId, req.params.id);
      recordAccess(req, agentId, req.params.id, "read_document_rules");
      res.json(out);
    } catch (err: any) {
      storeFail(res, err);
    }
  });

  app.post("/api/agent/clients/:id/document-rules/review", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;
      const b = req.body ?? {};
      const out = await reviewFact(docDb, agentId, req.params.id, {
        fieldKey: String(b.field_key ?? ""), action: b.action, expectedRevision: Number(b.expected_revision),
        value: b.value, reason: typeof b.reason === "string" ? b.reason : undefined, idempotencyKey: String(b.idempotency_key ?? ""),
      });
      recordAccess(req, agentId, req.params.id, "review_document_rule");
      res.json(out);
    } catch (err: any) {
      storeFail(res, err);
    }
  });

  app.post("/api/agent/clients/:id/document-rules/confirm-many", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;
      const b = req.body ?? {};
      const items = Array.isArray(b.items) ? b.items.map((i: any) => ({ fieldKey: String(i?.field_key ?? ""), expectedRevision: Number(i?.expected_revision) })) : [];
      const out = await confirmMany(docDb, agentId, req.params.id, { items, idempotencyKey: String(b.idempotency_key ?? "") });
      recordAccess(req, agentId, req.params.id, "review_document_rule");
      res.json(out);
    } catch (err: any) {
      storeFail(res, err);
    }
  });

  app.post("/api/agent/clients/:id/document-rules/flags", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;
      const b = req.body ?? {};
      const out = await resolveFlag(docDb, agentId, req.params.id, {
        flagId: String(b.flag_id ?? ""), choice: String(b.choice ?? ""), reason: String(b.reason ?? ""), idempotencyKey: String(b.idempotency_key ?? ""),
      });
      recordAccess(req, agentId, req.params.id, "resolve_document_rule_flag");
      res.json(out);
    } catch (err: any) {
      storeFail(res, err);
    }
  });

  /* Re-read the stored PDF with the current reader (for example after a new
     product adapter or reader version). Awaited, so the advisor sees the result. */
  app.post("/api/agent/clients/:id/document-rules/parse", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;
      const { id } = req.params;
      const c = await pool.query("SELECT pdf_url, insurance_type FROM clients WHERE id = $1 AND agent_id = $2", [id, agentId]);
      if (!c.rows.length) return res.status(404).json({ error: "not_found" });
      const { pdf_url, insurance_type } = c.rows[0];
      if (insurance_type !== "life" && insurance_type !== "term") return res.status(400).json({ error: "not_life_or_term" });
      const owned = ownedStorageObject(pdf_url, agentId);
      if (!owned) return res.status(409).json({ error: "NO_PDF", message: "No stored PDF for this policy." });
      const { bucket, path: storagePath } = owned;
      if (!/\.pdf$/i.test(storagePath)) return res.status(409).json({ error: "NOT_PDF", message: "The stored file is not a PDF." });
      const { data: blob, error: dlErr } = await supabaseAdmin.storage.from(bucket).download(storagePath);
      if (dlErr || !blob) return res.status(409).json({ error: "NO_PDF", message: "Could not fetch the stored document." });
      const out = await ingestPolicyDocument(docDb, agentId, id, new Uint8Array(await blob.arrayBuffer()), `${bucket}/${storagePath}`);
      recordAccess(req, agentId, id, "parse_document_rules");
      res.json(out);
    } catch (err: any) {
      storeFail(res, err);
    }
  });

  /* ── Agent: life and term policies for the surrender-value book ─────
     Scoped to the agent id verified from the JWT. Replaces a direct browser
     read of `clients`, whose row security lives in the live database and is
     not in this repo. Every status is returned so the book can show pending
     and failed rows too. */

  app.get("/api/agent/policy-values", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;
      const rows = await loadPolicyValueRows(pool, agentId);
      res.json({ rows });
    } catch (err: any) {
      console.error("Policy values read error:", err?.message);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Agent: Save edited data-entry fields ───────────────────────────── */

  app.patch("/api/agent/clients/:id/extracted-data", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;
      const { id } = req.params;
      /* Validation, record-by-record evidence merge and the save revision all
         live in services/policyValueStore.ts, where they are tested against a
         two-agent fake database. Every query is scoped to the verified agent. */
      const result = await saveExtractedData(pool, agentId, id, req.body, {
        deriveSharedColumns,
        scoreFromExtractedData,
      });
      if (result.status === 200) recordAccess(req, agentId, id, "update_client");
      res.status(result.status).json(result.body);
    } catch (err: any) {
      console.error("Save extracted-data error:", err);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Agent: Change a policy between life and term ───────────────────
     Same read lane, same document: no re-read, no check used, no model call.
     Rules and the expiry_date re-derivation live in services/policyValueStore.ts. */

  app.patch("/api/agent/clients/:id/insurance-type", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;
      const { id } = req.params;
      const result = await changeInsuranceType(pool, agentId, id, req.body, { deriveSharedColumns });
      if (result.status === 200 && (result.body as any).changed) recordAccess(req, agentId, id, "change_insurance_type");
      res.status(result.status).json(result.body);
    } catch (err: any) {
      console.error("Change insurance type error:", err?.message);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Agent: Re-run analysis from the stored document ────────────────── */
  // Re-processes an existing client row using the PDF persisted in storage at
  // upload time. Health re-runs go through the full pipeline, with the covers
  // attached at upload read again. Either lane reserves its check up front and
  // gives it back if the run fails (see reserveCheck).

  app.post("/api/agent/clients/:id/rerun", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;

      const { id } = req.params;

      const clientRes = await pool.query(
        "SELECT id, status, error_message, pdf_url, filename, insurance_type, report_data->'__companions' AS companions FROM clients WHERE id = $1 AND agent_id = $2",
        [id, agentId]
      );
      if (clientRes.rows.length === 0) {
        return res.status(404).json({ error: "Client not found" });
      }

      recordAccess(req, agentId, id, "rerun_client");
      const client = clientRes.rows[0];

      /* `insurance_type` in the body reads the document again as a different type.
         The new type is stored only when that read succeeds; otherwise the row goes
         back to exactly what it was. Absent, nothing below behaves differently. */
      const storedType = (client.insurance_type || "health").toLowerCase();
      const wanted = req.body?.insurance_type === undefined ? storedType : String(req.body.insurance_type).toLowerCase();
      const retype = wanted !== storedType;
      if (retype && !isSupportedInsuranceType(wanted)) {
        return res.status(400).json({ error: "UNSUPPORTED_INSURANCE_TYPE", message: "Pick one of the listed policy types." });
      }
      if (retype && (client.status === "processing" || client.status === "pending")) {
        return res.status(409).json({ error: "BUSY", message: "This policy is still being read. Try again when it is done." });
      }
      if (retype && !client.pdf_url) {
        // Added by hand: there is no document to read, so only the type changes.
        const changed = await pool.query(
          "UPDATE clients SET insurance_type = $1, share_enabled = false, score = NULL WHERE id = $2 AND agent_id = $3 AND report_data IS NULL",
          [wanted, id, agentId]
        );
        if (!changed.rowCount) return res.status(409).json({ error: "NO_PDF", message: "The original document isn't stored, so it cannot be read as another type. Upload it again." });
        return res.json({ ok: true, clientId: id, status: "done", read: false });
      }

      if (!client.pdf_url) {
        return res.status(409).json({
          error: "NO_PDF",
          message:
            "The original document isn't stored for this policy (it was uploaded before document storage existed). Delete it and re-upload the PDF.",
        });
      }

      const insuranceType = wanted;
      const isDataEntry = isDataEntryType(insuranceType);

      // Health is the only line with an audit. A legacy row can still carry a
      // type nothing reads any more ("vehicle" was stored before the type
      // allowlist). Refuse it here, before the check is reserved and before the
      // paid OCR read, rather than let runAnalysisPipeline refuse it after both.
      if (!isDataEntry && insuranceType !== "health") {
        return res.status(409).json({
          error: "UNSUPPORTED_INSURANCE_TYPE",
          message:
            `This policy is stored as "${insuranceType}", which we no longer recognise. ` +
            "Delete it and upload the document again, picking the policy type.",
        });
      }

      // Resolve the storage object behind pdf_url (signed or public URL).
      const owned = ownedStorageObject(client.pdf_url, agentId);
      if (!owned) {
        return res.status(409).json({ error: "NO_PDF", message: "Stored document URL is not recognized. Delete and re-upload the PDF." });
      }
      const storagePath = owned.path;

      const { data: blob, error: dlErr } = await supabaseAdmin.storage
        .from(owned.bucket)
        .download(storagePath);
      if (dlErr || !blob) {
        return res.status(409).json({ error: "NO_PDF", message: "Could not fetch the stored document. Delete and re-upload the PDF." });
      }

      // Reserved after the document is in hand, so a missing file costs nothing.
      // A re-read re-does the paid OCR call, so it draws an OCR entry too.
      const meter: MeterTable = isDataEntry ? "agent_ocr_credits" : "agent_credits";
      if (isDataEntry) await ensureOcrBalance(agentId);
      if (!(await reserveCheck(meter, agentId))) {
        return isDataEntry
          ? res.status(403).json({ error: "NO_OCR_CREDITS", message: NO_OCR_CREDITS_MSG })
          : res.status(403).json({ error: "NO_CREDITS", message: "You have no credits remaining. Contact your admin to top up." });
      }
      let charged = true;
      const giveBack = async () => {
        if (!charged) return;
        charged = false;
        await refundCheck(meter, agentId).catch((e: any) =>
          log.error("check_refund_failed", { agentId, table: meter, message: e?.message ?? String(e) })
        );
      };

      await pool.query(
        "UPDATE clients SET status = 'processing', error_message = NULL WHERE id = $1",
        [id]
      );
      res.json({ ok: true, clientId: id, status: "processing" });

      // What a failed read writes. A failed change of type puts the row back instead.
      const failRow = (message: string | undefined) =>
        retype
          ? pool.query("UPDATE clients SET status = $1, error_message = $2 WHERE id = $3", [client.status, client.error_message ?? null, id])
          : pool.query("UPDATE clients SET status = 'error', error_message = $1 WHERE id = $2", [message ?? null, id]);

      // Background processing — mirrors the analyze flow with the stored file.
      (async () => {
        const ext = (storagePath.split(".").pop() || "pdf").toLowerCase();
        const mimetype = mimeFromExt(ext);
        const tempPath = `uploads/rerun-${id}-${Date.now()}.${ext}`;
        // Companion temp files, removed in the finally below with the main one.
        const companionTemps: string[] = [];
        try {
          fs.writeFileSync(tempPath, Buffer.from(await blob.arrayBuffer()));

          const fileLike = {
            path: tempPath,
            mimetype,
            originalname: client.filename || `policy.${ext}`,
          } as Express.Multer.File;
          startPolicyDocumentRead(agentId, id, insuranceType, mimetype, tempPath);

          const textSource: TextSource = { fromScan: false };
          const policyText = await extractPolicyText(fileLike, {
            feature: "image_ocr",
            route: "/api/agent/clients/:id/rerun",
            sourceType: "agent",
            actorId: agentId,
            clientId: id,
          }, textSource);

          if (isDataEntry) {
            const extraction = await extractStructuredData(policyText, insuranceType, {
              route: "/api/agent/clients/:id/rerun",
              sourceType: "agent",
              actorId: agentId,
              clientId: id,
            }, textSource);
            if (extraction.status === "completed") {
              // The OCR entry reserved for this re-read is now spent for good.
              charged = false;

              const shared = deriveSharedColumns(insuranceType, extraction.data);
              /* The score has to be rewritten here too, and was not.
                 Re-reading a document is the ONE path that exists to correct a
                 policy read by an older scanner, so it is the path that most
                 needs to write the number. Without this the re-read stored a
                 fresh, correct add-on scan next to a stale `score` column: a
                 real motor policy was re-read after the detector fix, the scan
                 came back 9 of 9 decidable and worth 55, and the column stayed
                 null. Same helper as both upload paths. */
              const motorScore = scoreFromExtractedData(insuranceType, extraction.data);
              await pool.query(
                /* A re-read replaces what the document says, never what the
                   advisor recorded. Evidence (payments, loans, quotes) and the
                   old parameter blob are taken from the row as it is NOW, in
                   SQL, so anything saved while the re-read ran survives, and
                   the save revision moves on so a stale editor cannot
                   overwrite the new reading. */
                `UPDATE clients SET
                  status = 'done',
                  extracted_data = $1::jsonb
                    || jsonb_strip_nulls(jsonb_build_object(
                         'value_evidence', extracted_data->'value_evidence',
                         'policy_parameters', extracted_data->'policy_parameters'))
                    || jsonb_build_object('_rev', COALESCE((extracted_data->>'_rev')::int, 0) + 1),
                  insurer = $2,
                  policy_name = $3,
                  expiry_date = $4,
                  sum_insured = $5,
                  policyholder_name = COALESCE(policyholder_name, $6),
                  score = $8
                WHERE id = $7`,
                [
                  JSON.stringify(extraction.data),
                  shared.insurer ?? null,
                  shared.policy_name ?? null,
                  shared.expiry_date ?? null,
                  shared.sum_insured ?? null,
                  shared.policyholder_name ?? null,
                  id,
                  motorScore,
                ]
              );
              await saveHolderAndLink({ clientId: id, agentId, holder: extraction.holder, holderName: shared.policyholder_name ?? null });
              // The old type's report must not sit behind the new type's fields, and a
              // link the customer already holds must not start showing something else.
              if (retype) {
                await pool.query(
                  "UPDATE clients SET insurance_type = $1, report_data = NULL, flaws = NULL, share_enabled = false WHERE id = $2",
                  [insuranceType, id]
                );
              }
            } else {
              await giveBack();
              await failRow(extraction.error);
            }
            return;
          }

          // The covers attached at upload. A re-run used to read the policy
          // alone, so the verdict got worse and the covers dropped out of the
          // report. They are stored beside the policy as "<id>-<kind>.<ext>".
          const companions: CompanionDoc[] = [];
          const companionRecords: {
            kind: CompanionKind;
            filename: string | null;
            declaredOnly: boolean;
            read: boolean;
            pdf_url?: string | null;
          }[] = [];
          const previous: any[] = Array.isArray(client.companions) ? client.companions : [];
          const { data: objs } = await supabaseAdmin.storage
            .from(PDF_BUCKET)
            .list(agentId, { search: `${id}-`, limit: 20 });
          for (const o of objs ?? []) {
            if (!o.name.startsWith(`${id}-`)) continue;
            const rest = o.name.slice(id.length + 1);
            const dot = rest.lastIndexOf(".");
            const kind = (dot > 0 ? rest.slice(0, dot) : rest) as CompanionKind;
            if (kind !== "super_topup" && kind !== "corporate" && kind !== "ayushman") continue;
            const cExt = dot > 0 ? rest.slice(dot + 1).toLowerCase() : "pdf";
            const cPath = `${agentId}/${o.name}`;
            const before = previous.find((p) => p?.kind === kind);
            let text = "";
            try {
              const { data: cBlob } = await supabaseAdmin.storage.from(PDF_BUCKET).download(cPath);
              if (cBlob) {
                const cTemp = `uploads/rerun-${id}-${kind}-${Date.now()}.${cExt}`;
                companionTemps.push(cTemp);
                fs.writeFileSync(cTemp, Buffer.from(await cBlob.arrayBuffer()));
                text = await extractPolicyText(
                  { path: cTemp, mimetype: mimeFromExt(cExt), originalname: before?.filename || o.name } as Express.Multer.File,
                  { feature: "image_ocr", route: "/api/agent/clients/:id/rerun", sourceType: "agent", actorId: agentId, clientId: id }
                );
              }
            } catch (cErr: any) {
              console.warn(`[Rerun ${id}] companion ${kind} read failed:`, cErr?.message);
            }
            const { data: cSigned } = await supabaseAdmin.storage.from(PDF_BUCKET).createSignedUrl(cPath, 60 * 60);
            if (text.trim()) companions.push({ kind, text });
            companionRecords.push({
              kind,
              filename: before?.filename ?? o.name,
              declaredOnly: false,
              read: !!text.trim(),
              pdf_url: cSigned?.signedUrl ?? null,
            });
          }
          // Ayushman Bharat ticked without a document has no file to find.
          if (
            previous.some((p) => p?.kind === "ayushman" && p?.declaredOnly) &&
            !companionRecords.some((c) => c.kind === "ayushman")
          ) {
            companions.push({ kind: "ayushman", declaredOnly: true });
            companionRecords.push({ kind: "ayushman", filename: null, declaredOnly: true, read: false });
          }

          const result = await runAnalysisPipeline(
            policyText,
            insuranceType,
            {
              route: "/api/agent/clients/:id/rerun",
              sourceType: "agent",
              actorId: agentId,
              clientId: id,
            },
            companions
          );

          if (result.status === "completed") {
            // The check reserved for this run is now spent for good.
            charged = false;

            const reportData = result.result;
            if (companionRecords.length > 0) {
              reportData.__companions = companionRecords;
            }
            if (textSource.fromScan) reportData[READ_FROM_SCAN_KEY] = true;
            const rawScore = reportData?.audit_score?.score ?? reportData?.final_verdict?.audit_score?.score ?? null;
            // clients.score is integer. The engine buckets to 5-point steps, so this
            // round is a no-op; it stays as a guard for any unbucketed path.
            const score = rawScore == null ? null : Math.round(Number(rawScore));
            // The model's reading first. `metadata.insurer` is a regex pre-pass over
            // the whole document, needed BEFORE the model runs so the official
            // wordings can be fetched, but it cannot tell an issuer from a previous
            // insurer: a ported ManipalCigna policy was stored as Care Health
            // because Care appeared on page 7. The model reads in context.
            const insurer = reportData?.identity?.insurer_name || result.metadata?.insurer || null;
            // Only a name the pipeline actually found in the policy document. When it
            // could not read one this is null, and the COALESCE below leaves any
            // existing name (including one an advisor corrected by hand) alone.
            const policyName = result.metadata?.planNameVerified ? (result.metadata?.planName ?? null) : null;
            const expiryDate = reportData?.policy_timeline?.policy_expiry_date || null;
            const sumInsured = reportData?.coverage_structure?.base_sum_insured || null;
            const flaws = reportData?.final_verdict?.key_failure_points || [];
            const insuredName = reportData?.identity?.insured_names?.[0] || null;

            await pool.query(
              `UPDATE clients SET
                status = 'done',
                report_data = $1,
                score = $2,
                insurer = $3,
                policy_name = COALESCE($4, policy_name),
                expiry_date = $5,
                sum_insured = $6,
                flaws = $7,
                policyholder_name = COALESCE(policyholder_name, $8)
              WHERE id = $9`,
              [
                JSON.stringify(reportData),
                score,
                insurer,
                policyName,
                expiryDate,
                sumInsured,
                JSON.stringify(flaws),
                insuredName,
                id,
              ]
            );
            if (retype) {
              await pool.query(
                "UPDATE clients SET insurance_type = $1, extracted_data = NULL, share_enabled = false WHERE id = $2",
                [insuranceType, id]
              );
            }

            await recordPlanProvenance(id, result.metadata);
            await saveHolderAndLink({ clientId: id, agentId, holder: result.holder, holderName: insuredName });
          } else {
            await giveBack();
            await failRow(result.error);
          }
        } catch (err: any) {
          console.error(`[Rerun ${id}] error:`, err);
          await giveBack();
          await failRow(err.message || "Re-run failed").catch(() => {});
        } finally {
          for (const p of [tempPath, ...companionTemps]) {
            try {
              if (fs.existsSync(p)) fs.unlinkSync(p);
            } catch {}
          }
        }
      })();
    } catch (err: any) {
      console.error("Rerun error:", err);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Agent: Download Original PDF ───────────────────────────────────── */

  app.get("/api/agent/clients/:id/download-pdf", async (req, res) => {
    try {
      const agentId = await verifyJwt(req, res);
      if (!agentId) return;

      const { id } = req.params;

      const clientRes = await pool.query(
        "SELECT id, pdf_url, filename FROM clients WHERE id = $1 AND agent_id = $2",
        [id, agentId]
      );

      if (clientRes.rows.length === 0) {
        return res.status(404).json({ error: "Not found" });
      }

      recordAccess(req, agentId, id, "download_pdf");
      const { pdf_url, filename } = clientRes.rows[0];

      if (!pdf_url) {
        return res.status(404).json({ error: "No PDF stored for this policy" });
      }

      // Stream the bytes through us. We never hand the browser a storage URL —
      // that would leak the Supabase project/bucket and stay openable for the
      // life of the signature.
      const owned = ownedStorageObject(pdf_url, agentId);
      if (!owned) {
        return res.status(409).json({ error: "Stored document URL is not recognized" });
      }
      const storagePath = owned.path;

      const { data: blob, error: dlErr } = await supabaseAdmin.storage.from(owned.bucket).download(storagePath);
      if (dlErr || !blob) {
        return res.status(409).json({ error: "Could not fetch the stored document" });
      }

      const ext = (storagePath.split(".").pop() || "pdf").toLowerCase();
      const contentType =
        ext === "png" ? "image/png"
        : ext === "jpg" || ext === "jpeg" ? "image/jpeg"
        : ext === "txt" ? "text/plain"
        : "application/pdf";
      const safeName = (filename || `policy.${ext}`).replace(/[^\w.\-() ]/g, "_").slice(0, 120);

      res.setHeader("Content-Type", contentType);
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
      return res.send(Buffer.from(await blob.arrayBuffer()));
    } catch (err: any) {
      console.error("Download PDF error:", err);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Public: Get Shared Report ───────────────────────────────────────── */

  const publicShareLimit = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 20, // 20 requests per IP per minute
    message: { error: 'rate_limited' }
  });

  app.get("/api/shared/report/:shareToken", publicShareLimit, async (req, res) => {
    try {
      const { shareToken } = req.params;

      // Fetch client record
      const clientRes = await pool.query(
        `SELECT
          id, agent_id, report_data, score, insurer, policy_name, policyholder_name,
          filename, created_at, status, share_enabled,
          insurance_type, extracted_data, sum_insured, left(expiry_date::text, 10) AS expiry_date
        FROM clients
        WHERE share_token = $1`,
        [shareToken]
      );

      if (clientRes.rows.length === 0) {
        return res.status(404).json({ error: "invalid_or_revoked" });
      }

      const client = clientRes.rows[0];

      if (!client.share_enabled) {
        return res.status(404).json({ error: "invalid_or_revoked" });
      }

      /* Two lanes end up on this URL. Health produces `report_data` and always
         has. Every data-entry type produces `extracted_data` and never a
         report, so requiring report_data made those links permanently dead —
         36 of 65 live links were in that state on 2026-09-09.

         The readiness test is therefore per lane: a data-entry policy is ready
         when it has finished AND has at least one publishable field. A row that
         finished with nothing readable still answers report_not_ready rather
         than rendering an empty page with the customer's name on it. */
      const details = client.status === "done" ? shareDetails(client) : null;
      const isDataEntryShare = details !== null;

      if (!isDataEntryShare && (!client.report_data || client.status !== "done")) {
        return res.status(404).json({ error: "report_not_ready" });
      }

      // IP-based view tracking with dedup
      const ip = req.ip || req.connection.remoteAddress || 'unknown';
      const SALT = process.env.IP_HASH_SALT || 'indsure-salt-2024';
      const ipHash = crypto.createHash('sha256').update(ip + SALT).digest('hex');

      // Check if this IP viewed in last 24 hours
      const recentView = await pool.query(
        `SELECT id FROM report_views 
        WHERE client_id = $1 AND ip_hash = $2 AND viewed_at > NOW() - INTERVAL '24 hours'
        LIMIT 1`,
        [client.id, ipHash]
      );

      if (recentView.rows.length === 0) {
        // New view - insert and increment
        await pool.query(
          "INSERT INTO report_views (client_id, ip_hash) VALUES ($1, $2)",
          [client.id, ipHash]
        );
        await pool.query(
          "UPDATE clients SET views = views + 1 WHERE id = $1",
          [client.id]
        );
      }

      /* Return public-safe data. `kind` tells the page which of the two views to
         render; it is not inferred in the browser, because the browser must not
         be the thing deciding what was safe to send.

         For the data-entry lane the payload carries ONLY the allowlisted fields
         (see shared/dataEntryShare.ts). Policy, engine, chassis and registration
         numbers, nominees, life assured, travellers and site addresses never
         leave this function. The motor add-on scan rides along because it is the
         substance of a motor policy, and it holds no personal data — it is a
         list of cover names with the document line each was read from. */
      if (details) {
        const addOns = (client.extracted_data as any)?.[ADD_ON_FINDINGS_KEY] ?? null;
        return res.json({
          kind: "data_entry",
          insurance_type: details.type,
          fields: details.fields,
          by_hand: details.byHand,
          add_ons: addOns,
          insurer: client.insurer,
          policy_name: client.policy_name,
          policyholder_name: client.policyholder_name,
          created_at: client.created_at,
        });
      }

      /* Not stripInternal: that keeps __companions (extra covers' original file
         names and signed links into private storage), which the advisor's own
         pages need and a link holder must never get. See services/shareReport.ts. */
      res.json(auditShareBody(client, await advisorLetterhead(client.agent_id)));
    } catch (err: any) {
      console.error("Shared report error:", err);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  /* ── Public: Lead Collection ─────────────────────────────────────────── */

  app.post("/api/leads", leadsRateLimiter, async (req, res) => {
    try {
      const { name, email, phone, city, source } = req.body;

      // Validate required fields
      if (!name || !email || !phone) {
        return res.status(400).json({ 
          error: "Missing required fields: name, email, and phone are required" 
        });
      }

      // Validate email format
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email)) {
        return res.status(400).json({ error: "Invalid email format" });
      }

      // Validate phone format (10 digits)
      const phoneRegex = /^[0-9]{10}$/;
      if (!phoneRegex.test(phone)) {
        return res.status(400).json({ error: "Invalid phone format. Must be 10 digits" });
      }

      // Insert lead into database
      const result = await pool.query(
        `INSERT INTO marketing_leads (name, email, phone, city, source, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'new', NOW(), NOW())
         RETURNING id, created_at`,
        [name, email, phone, city || null, source || 'policy_report']
      );

      const lead = result.rows[0];

      log.info("lead created", { id: lead.id });

      // TODO: Send notification email to admin
      // TODO: Add to CRM system

      res.status(201).json({
        success: true,
        message: "Lead submitted successfully",
        leadId: lead.id,
        createdAt: lead.created_at
      });
    } catch (err: any) {
      console.error("Lead submission error:", err);
      
      // Check for duplicate email
      if (err.code === '23505') {
        return res.status(409).json({ 
          error: "A lead with this email already exists" 
        });
      }

      res.status(500).json({ 
        error: "Failed to submit lead. Please try again later." 
      });
    }
  });

  /* ── Public: Advisor landing pages (indsure.in/a/:slug) ──────────────────
   * A per-agent public page an advisor shares on WhatsApp, in an Instagram bio,
   * or as a printed QR code. Everything submitted lands in that agent's
   * existing agent_leads pipeline.
   *
   * Three rules hold this path together:
   *  1. NO Gemini, ever. This is an unauthenticated URL that accepts file
   *     uploads from strangers; running extraction here would be an unbounded
   *     spend hole. The advisor reads the uploaded policy himself.
   *  2. Reads never touch the `agents` table — only the marketing subset in
   *     agent_pages, which holds nothing private.
   *  3. A page is live only when WE enabled it and the AGENT published it.
   */

  // Deliberately loose. Indian mobile carriers put thousands of subscribers
  // behind one NAT egress IP, so a tight per-IP cap blocks real prospects
  // (several genuine visitors can share an IP) while barely inconveniencing a
  // scripted abuser. There is no phone verification by design — the agent calls
  // every lead anyway — so this limiter is a brake on floods, not a spam filter.
  const advisorLeadLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many submissions. Please try again later." },
  });

  const advisorViewLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests." },
  });

  // Separate from the global `upload`: a prospect photographing a paper policy
  // sends several images, not one PDF, so this takes up to 8 files at 8MB each
  // rather than a single 25MB file.
  const advisorUpload = multer({
    dest: "uploads/",
    limits: { fileSize: 8 * 1024 * 1024, files: 8 },
  });

  const ADVISOR_ALLOWED_MIME = new Set([
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
    // iPhones hand over HEIC/HEIF by default. We never decode these — the file
    // is stored and handed to the advisor as-is — so accepting them is safe and
    // avoids rejecting a large share of real uploads.
    "image/heic",
    "image/heif",
  ]);

  // agent_pages.lines_of_business uses the four public marketing lines; the
  // lead_policies table predates it and uses its own set. Map, don't guess.
  const LOB_TO_POLICY_TYPE: Record<string, string> = {
    vehicle: "motor",
    health: "health",
    life: "life",
    term: "life",
  };

  const isLiveSlug = (s: string) => /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(s);

  /**
   * Which app the link was opened in, and on what.
   *
   * This exists because advisors paste bare, untagged links — so UTM parameters
   * alone would leave most traffic as "direct". In-app browsers identify
   * themselves in the User-Agent, which recovers the channel with no cooperation
   * from the advisor and nothing visible to the visitor.
   *
   * Returns coarse buckets only. The raw User-Agent is deliberately NOT stored
   * anywhere: a full UA string is high-entropy enough to help fingerprint an
   * individual, and none of these callers need that.
   */
  function readClient(req: any): { app: string; device: string; os: string } {
    const ua = String(req.headers?.["user-agent"] || "");

    // Order matters. Instagram's and Facebook's webviews also carry FBAV/FBAN
    // tokens, so the more specific app has to be tested first.
    const app =
      /Instagram/i.test(ua) ? "instagram"
      : /FBAN|FBAV|FB_IAB/i.test(ua) ? "facebook"
      : /WhatsApp/i.test(ua) ? "whatsapp"
      : /Telegram/i.test(ua) ? "telegram"
      : /LinkedInApp/i.test(ua) ? "linkedin"
      : ua ? "browser"
      : "other";

    const isTablet = /iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(ua);
    const isMobile = /Mobi|Android|iPhone|iPod|IEMobile|BlackBerry|Opera Mini/i.test(ua);
    const device = isTablet ? "tablet" : isMobile ? "mobile" : ua ? "desktop" : "unknown";

    const os =
      /iPhone|iPad|iPod|iOS/i.test(ua) ? "ios"
      : /Android/i.test(ua) ? "android"
      : /Windows/i.test(ua) ? "windows"
      : /Mac OS X|Macintosh/i.test(ua) ? "macos"
      : /Linux/i.test(ua) ? "linux"
      : "unknown";

    return { app, device, os };
  }

  /** Public page data. 404 = no such advisor; { live:false } = page pulled.
   *  The distinction matters: QR codes outlive subscriptions, so a page that
   *  was real yesterday must say so rather than showing a bare 404. */
  app.get("/api/p/:slug", async (req, res) => {
    const slug = String(req.params.slug || "").toLowerCase();
    if (!isLiveSlug(slug)) return res.status(404).json({ error: "Not found" });

    try {
      const { rows } = await pool.query(
        `SELECT id, agent_id, slug, display_name, photo_url, city, languages,
                lines_of_business, primary_locale, whatsapp_number,
                (enabled AND published) AS live
           FROM agent_pages
          WHERE slug = $1`,
        [slug]
      );
      if (rows.length === 0) return res.status(404).json({ error: "Not found" });

      const page = rows[0];
      // An advisor on the limited Free plan has no public page (2026-11-02). Same answer as a
      // pulled page, never a bare 404: a QR code printed while they were paid must say so.
      if (!page.live || (await isLimitedFree(page.agent_id))) return res.json({ live: false, display_name: page.display_name });

      return res.json({
        live: true,
        slug: page.slug,
        display_name: page.display_name,
        photo_url: page.photo_url,
        city: page.city,
        languages: page.languages ?? [],
        lines_of_business: page.lines_of_business ?? [],
        primary_locale: page.primary_locale,
        // The advisor's own business number is the point of the page; the login
        // phone on their profile is not exposed here.
        whatsapp_number: page.whatsapp_number,
      });
    } catch (err: any) {
      console.error("advisor page fetch error:", err?.message);
      return res.status(500).json({ error: "Could not load this page" });
    }
  });

  /** Anonymous view counter. Rolled up per page/day/source — no IP, no user
   *  agent, nothing identifying. Without this, lead counts have no denominator
   *  and "which ad worked" is unanswerable. */
  app.post("/api/p/:slug/view", advisorViewLimiter, async (req, res) => {
    const slug = String(req.params.slug || "").toLowerCase();
    if (!isLiveSlug(slug)) return res.status(204).end();

    const source = String(req.body?.utm_source || "direct").slice(0, 40).toLowerCase() || "direct";
    const { app, device } = readClient(req);
    try {
      await pool.query(
        `INSERT INTO agent_page_views (page_id, viewed_on, utm_source, app, device, views)
         SELECT id, CURRENT_DATE, $2, $3, $4, 1 FROM agent_pages
          WHERE slug = $1 AND enabled AND published
         ON CONFLICT (page_id, viewed_on, utm_source, app, device)
         DO UPDATE SET views = agent_page_views.views + 1`,
        [slug, source, app, device]
      );
    } catch (err: any) {
      // A analytics write must never break the page for a visitor.
      console.warn("advisor view count failed:", err?.message);
    }
    return res.status(204).end();
  });

  /** Lead capture. Writes agent_leads (+ lead_policies for any uploaded file)
   *  stamped with the advisor, the campaign, and the exact consent sentence the
   *  visitor ticked. */
  app.post(
    "/api/p/:slug/lead",
    advisorLeadLimiter,
    (req, res, next) => {
      advisorUpload.array("files", 8)(req, res, (err: any) => {
        if (err) {
          console.error("ADVISOR LEAD MULTER ERROR:", err?.message);
          return res.status(400).json({
            error:
              err?.code === "LIMIT_FILE_SIZE"
                ? "Each file must be under 8MB."
                : "Could not read those files. Please try again.",
          });
        }
        next();
      });
    },
    async (req, res) => {
      const slug = String(req.params.slug || "").toLowerCase();
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      const cleanup = () => {
        for (const f of files) {
          try {
            if (f.path && fs.existsSync(f.path)) fs.unlinkSync(f.path);
          } catch { /* best effort */ }
        }
      };

      try {
        // Hidden field no human ever sees. A bot that fills every input gets a
        // 200 and goes away none the wiser; nothing is written.
        if (String(req.body?.company || "").trim() !== "") {
          cleanup();
          return res.json({ ok: true });
        }

        const name = String(req.body?.name || "").trim();
        const phoneRaw = String(req.body?.phone || "").replace(/\D/g, "");
        const phone = phoneRaw.length > 10 ? phoneRaw.slice(-10) : phoneRaw;
        const intent = String(req.body?.intent || "talk"); // 'talk' | 'policy'
        const lob = String(req.body?.lob || "").toLowerCase();
        const message = String(req.body?.message || "").trim().slice(0, 1000);
        const consentText = String(req.body?.consent_text || "").trim().slice(0, 500);

        if (!name || name.length > 120) {
          cleanup();
          return res.status(400).json({ error: "Please enter your name." });
        }
        if (!/^[6-9][0-9]{9}$/.test(phone)) {
          cleanup();
          return res.status(400).json({ error: "Please enter a valid 10-digit mobile number." });
        }
        if (!consentText) {
          cleanup();
          return res.status(400).json({ error: "Please tick the consent box to continue." });
        }
        if (lob && !LOB_TO_POLICY_TYPE[lob]) {
          cleanup();
          return res.status(400).json({ error: "Unknown insurance type." });
        }
        for (const f of files) {
          if (!ADVISOR_ALLOWED_MIME.has(f.mimetype)) {
            cleanup();
            return res.status(400).json({ error: "Please upload a PDF or a photo." });
          }
        }

        const pageRes = await pool.query(
          `SELECT p.id, p.agent_id, p.display_name,
                  a.email AS agent_email,
                  coalesce(a.full_name, a.name) AS agent_name
             FROM agent_pages p
             JOIN agents a ON a.id = p.agent_id
            WHERE p.slug = $1 AND p.enabled AND p.published`,
          [slug]
        );
        if (pageRes.rows.length === 0) {
          cleanup();
          return res.status(404).json({ error: "This advisor's page is no longer active." });
        }
        const page = pageRes.rows[0];
        const agentId: string = page.agent_id;
        if (await isLimitedFree(agentId)) {
          cleanup();
          return res.status(404).json({ error: "This advisor's page is no longer active." });
        }

        const utm = {
          source: String(req.body?.utm_source || "").slice(0, 60) || null,
          medium: String(req.body?.utm_medium || "").slice(0, 60) || null,
          campaign: String(req.body?.utm_campaign || "").slice(0, 80) || null,
        };
        const ip = (req.ip || "").slice(0, 45) || null;

        // Context the advisor sees on the card before ringing them. Unlike the
        // anonymous view counter this is attached to a person who gave their
        // name, their number and explicit consent.
        const client = readClient(req);
        const referrer = String(req.headers?.referer || req.headers?.referrer || "").slice(0, 300) || null;

        // Someone who taps "talk" and then comes back to send a policy is one
        // prospect, not two. Inside 24h we append to the existing lead instead
        // of splitting the advisor's follow-up across duplicate cards.
        const dupe = await pool.query(
          `SELECT id, notes FROM agent_leads
            WHERE agent_id = $1 AND regexp_replace(coalesce(phone,''), '\\D', '', 'g') LIKE $2
              AND created_at > now() - interval '24 hours'
            ORDER BY created_at DESC LIMIT 1`,
          [agentId, `%${phone}`]
        );

        let leadId: string;
        const isFollowUp = dupe.rows.length > 0;
        const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
        const noteLine = [
          `[${stamp}] via ${slug} page`,
          intent === "policy" ? "sent a policy for review" : "asked to talk",
          lob ? `(${lob})` : "",
          message ? `: "${message}"` : "",
        ].filter(Boolean).join(" ");

        if (isFollowUp) {
          leadId = dupe.rows[0].id;
          await pool.query(
            `UPDATE agent_leads
                SET notes = coalesce(notes || E'\\n', '') || $2,
                    updated_at = now()
              WHERE id = $1`,
            [leadId, noteLine]
          );
        } else {
          const ins = await pool.query(
            `INSERT INTO agent_leads (
               agent_id, name, phone, source, insurance_interest, status, notes,
               utm_source, utm_medium, utm_campaign, landing_slug,
               consent_text, consent_at, consent_ip,
               source_app, source_device, source_os, referrer
             ) VALUES ($1,$2,$3,$4,$5,'new',$6,$7,$8,$9,$10,$11,now(),$12,$13,$14,$15,$16)
             RETURNING id`,
            [
              agentId, name, phone, "Advisor page", lob || null, noteLine,
              utm.source, utm.medium, utm.campaign, slug,
              consentText, ip,
              client.app, client.device, client.os, referrer,
            ]
          );
          leadId = ins.rows[0].id;
        }

        // Files go to the private policy bucket under the owning agent, exactly
        // like an agent-uploaded lead policy. No extraction is run on them.
        let stored = 0;
        for (const f of files) {
          const policyId = crypto.randomUUID();
          try {
            const buf = fs.readFileSync(f.path);
            const ext = f.originalname.includes(".")
              ? f.originalname.split(".").pop()!.toLowerCase().slice(0, 5)
              : "pdf";
            const storagePath = `${agentId}/advisor-page/${leadId}/${policyId}.${ext}`;
            const { error: upErr } = await supabaseAdmin.storage
              .from(PDF_BUCKET)
              .upload(storagePath, buf, { contentType: f.mimetype, upsert: true });
            if (upErr) {
              console.error(`[advisor-lead ${leadId}] storage upload failed:`, upErr.message);
              continue;
            }
            const { data: signed } = await supabaseAdmin.storage
              .from(PDF_BUCKET)
              .createSignedUrl(storagePath, 60 * 60 * 24 * 365);

            await pool.query(
              `INSERT INTO lead_policies (
                 id, lead_id, agent_id, insurance_type, file_url, file_name, notes
               ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
              [
                policyId, leadId, agentId,
                LOB_TO_POLICY_TYPE[lob] || "motor",
                signed?.signedUrl ?? null,
                String(f.originalname || "policy").slice(0, 160),
                "Uploaded by the prospect on the advisor page. Not analysed.",
              ]
            );
            stored += 1;
          } catch (storeErr: any) {
            console.error(`[advisor-lead ${leadId}] file error:`, storeErr?.message);
          }
        }

        cleanup();

        // Tell the advisor straight away. The in-portal badge only works if they
        // happen to be logged in, and a lead that sits unread for a day is a lead
        // lost — these prospects are ringing three agents, not one. Best-effort:
        // the lead is already committed above, so a mail failure costs nothing.
        const advisorEmail = String(page.agent_email || "").trim();
        if (advisorEmail) {
          const waLink = `https://wa.me/91${phone}`;
          const portalLink = `${(process.env.PUBLIC_APP_ORIGIN || "https://indsure.in").replace(/\/+$/, "")}/agent/leads`;
          const wants = intent === "policy" ? "sent you a policy to check" : "asked you to call them";
          const lobLabel = lob ? ` (${lob})` : "";
          const esc = (s: string) =>
            s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

          void sendMail({
            to: advisorEmail,
            subject: isFollowUp
              ? `${name} sent you something else (${phone})`
              : `New lead: ${name}, ${phone}`,
            text: [
              isFollowUp
                ? `${name} came back to your IndSure page and ${wants}${lobLabel}.`
                : `${name} filled your IndSure page and ${wants}${lobLabel}.`,
              "",
              `Phone: ${phone}`,
              `WhatsApp: ${waLink}`,
              stored > 0 ? `Files: ${stored} attached to the lead in your portal` : "",
              message ? `\nWhat they wrote:\n"${message}"` : "",
              "",
              `Open the lead: ${portalLink}`,
              "",
              "Call them today if you can. They are usually asking more than one advisor.",
            ].filter(Boolean).join("\n"),
            html: [
              `<p>${esc(name)} ${isFollowUp ? "came back to" : "filled"} your IndSure page and ${wants}${esc(lobLabel)}.</p>`,
              `<p style="font-size:20px;margin:16px 0"><b><a href="tel:+91${phone}">${phone}</a></b>`,
              ` &nbsp; <a href="${waLink}">WhatsApp</a></p>`,
              stored > 0 ? `<p>${stored} file(s) attached to the lead in your portal.</p>` : "",
              message ? `<p>What they wrote:<br><i>"${esc(message)}"</i></p>` : "",
              `<p><a href="${portalLink}">Open the lead</a></p>`,
              `<p style="color:#666">Call them today if you can. They are usually asking more than one advisor.</p>`,
            ].filter(Boolean).join(""),
          });
        } else {
          console.warn(`[advisor-lead ${leadId}] no email on agent ${agentId} — portal badge only`);
        }

        log.info("advisor page lead", { slug, files: stored });

        return res.status(201).json({ ok: true, files_saved: stored });
      } catch (err: any) {
        cleanup();
        console.error("advisor lead error:", err?.message);
        return res.status(500).json({ error: "Could not send that. Please try again." });
      }
    }
  );

  /* ── Agent: create my own advisor page ───────────────────────────────────
   * Self-serve. Pages used to be minted one at a time by hand (see
   * scripts/ops/advisor_page_admin.mjs) and /agent/my-page showed a "write to
   * us and we'll set yours up" screen in the meantime. That waiting list is
   * gone: any signed-in agent creates their own page here, in one click.
   *
   * Still server-side rather than an RLS insert from the browser, for the two
   * reasons the original design gave: the slug becomes a permanent public URL
   * on the main domain, so it is minted here where the reserved-slug list and
   * the uniqueness retry live; and `enabled` is pinned by a DB trigger for any
   * JWT-bearing caller, while this pool presents no JWT.
   *
   * The page is created UNPUBLISHED. Nothing is public until the advisor fills
   * in their details and presses Publish themselves.
   */

  /** Best-effort slug stem from a display name. Returns "" when the name has no
   *  usable ASCII in it at all (a purely Devanagari name, for instance), which
   *  mintSlug turns into "advisor". */
  const slugFromName = (name: string): string =>
    name
      .normalize("NFKD")
      // Drop the combining marks NFKD just split off, rather than letting the
      // next line turn each one into a hyphen: "Ambedkar" with an accent on the
      // A would otherwise come out as "a-mbedkar".
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      // The CHECK constraint allows 40 characters; "-NNNNN" claims six of them.
      .slice(0, 34)
      .replace(/-+$/g, "");

  /**
   * rajesh-kumar-48213. Every self-serve slug carries five digits, for two
   * reasons:
   *
   *  • The clean bare names stay OURS to hand out with `advisor_page_admin.mjs
   *    grant`. A slug is permanent and can never be moved, so the first Rajesh
   *    Kumar to sign up would otherwise take rajesh-kumar from every future one
   *    — including anyone we might have wanted to give it to.
   *  • The second Rajesh Kumar is not handed a "-2" that reads as second place.
   *
   * Random rather than sequential on purpose: a counter would print how many
   * advisors we have onto every visiting card and society standee.
   */
  const mintSlug = (base: string) =>
    `${base || "advisor"}-${crypto.randomInt(10000, 100000)}`;

  app.post("/api/agent/my-page", async (req, res) => {
    const agentId = await verifyJwt(req, res);
    if (!agentId) return;
    if (await isLimitedFree(agentId)) return res.status(403).json(NEEDS_UPGRADE);

    try {
      const { rows: agents } = await pool.query(
        `SELECT name, full_name, city, location FROM agents WHERE id = $1`,
        [agentId]
      );
      if (agents.length === 0) return res.status(404).json({ error: "Agent not found" });
      const agent = agents[0];

      // Already has a row: return it rather than minting a second slug.
      // A slug is never moved: advisors print it on visiting cards and society
      // standees, so a changed slug is a dead standee.
      // enabled = false only ever comes from IndSure (scripts/ops/advisor_page_admin.mjs
      // disable; advisors cannot write the column), so this must not switch it back on.
      // It used to, and since published stayed true one click put a paused page live again.
      const { rows: existing } = await pool.query(
        `SELECT slug, enabled FROM agent_pages WHERE agent_id = $1`,
        [agentId]
      );
      if (existing.length) {
        if (!existing[0].enabled) {
          return res.status(403).json({
            error: "Your page has been paused by IndSure. Please message us on WhatsApp to switch it back on.",
          });
        }
        return res.json({ slug: existing[0].slug, created: false });
      }

      const display = String(agent.full_name || agent.name || "").trim() || "Insurance Advisor";
      const base = slugFromName(display);

      // Five digits on a name makes a clash rare rather than impossible, so it
      // is still checked. reserved_slugs holds only bare words today and so can
      // never match one of these, but it is cheap and stays correct if that
      // changes.
      let slug = "";
      for (let n = 0; n < 5 && !slug; n++) {
        const candidate = mintSlug(base);
        const { rows: taken } = await pool.query(
          `SELECT 1 FROM agent_pages WHERE slug = $1
            UNION ALL
           SELECT 1 FROM reserved_slugs WHERE slug = $1`,
          [candidate]
        );
        if (taken.length === 0) slug = candidate;
      }
      if (!slug) slug = `advisor-${crypto.randomBytes(4).toString("hex")}`;

      const insert = (s: string) =>
        pool.query(
          `INSERT INTO agent_pages (agent_id, slug, display_name, city, enabled, published)
           VALUES ($1, $2, $3, $4, true, false)
           RETURNING slug`,
          [agentId, s, display, agent.city || agent.location || null]
        );

      let inserted;
      try {
        inserted = await insert(slug);
      } catch (err: any) {
        // Someone took the slug between the check above and this insert, or the
        // agent opened two tabs. 23505 = unique_violation.
        if (err?.code !== "23505") throw err;
        if (String(err?.constraint || "").includes("agent_id")) {
          const { rows } = await pool.query(
            `UPDATE agent_pages SET enabled = true WHERE agent_id = $1 RETURNING slug`,
            [agentId]
          );
          return res.json({ slug: rows[0]?.slug, created: false });
        }
        inserted = await insert(mintSlug(base));
      }

      log.info("advisor page created", { slug: inserted.rows[0].slug });
      return res.status(201).json({ slug: inserted.rows[0].slug, created: true });
    } catch (err: any) {
      console.error("create advisor page error:", err?.message);
      return res.status(500).json({ error: "Could not create your page. Please try again." });
    }
  });

  /* ── Admin: Get Leads ─────────────────────────────────────────── */

  app.get("/api/leads", isAdmin, async (req, res) => {
    try {
      const { status, limit = 50, offset = 0 } = req.query;

      let query = `
        SELECT id, name, email, phone, city, source, status, notes, 
               created_at, updated_at, contacted_at, contacted_by
        FROM marketing_leads
      `;
      const params: any[] = [];

      if (status) {
        query += ` WHERE status = $1`;
        params.push(status);
      }

      query += ` ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
      params.push(limit, offset);

      const result = await pool.query(query, params);

      // Get total count
      const countQuery = status 
        ? `SELECT COUNT(*) FROM marketing_leads WHERE status = $1`
        : `SELECT COUNT(*) FROM marketing_leads`;
      const countParams = status ? [status] : [];
      const countResult = await pool.query(countQuery, countParams);
      const total = parseInt(countResult.rows[0].count);

      res.json({
        leads: result.rows,
        total,
        limit: parseInt(limit as string),
        offset: parseInt(offset as string)
      });
    } catch (err: any) {
      console.error("Get leads error:", err);
      res.status(500).json({ error: "Failed to fetch leads" });
    }
  });

  /* ── Agency teams ────────────────────────────────────────────────────────
     Owner/member/invite surface. Kept in its own module because every route in
     it writes a team_access_log row as it serves a member's data — the property
     that makes "you see each time your owner opens your book" true. See the
     header of teamRoutes.ts before adding any route that reads member data. */
  registerTeamRoutes(app, verifyJwt, isAdmin);
  registerLicRoutes(app, verifyJwt); // LIC Premium Due + Commission sheets (migration 043)
  registerLicBondRoutes(app, verifyJwt); // LIC policies typed by hand or imported from Excel (migrations 047 + 052)
  mountWhatsapp(app, verifyJwt); // WHATSAPP-PLUGIN: WhatsApp channel (beta), a no-op unless WA_BOT_KEY is set

  /* ── Account deletion ────────────────────────────────────────────────────
     DELETE /api/me/account and DELETE /api/agent/account. The mirror of the
     export above: same table list, walked to destroy rather than to read.

     Kept in its own module because the ORDER of its five steps is the whole
     safety argument (preconditions, collect storage keys, rows in one
     transaction, objects best-effort, auth user LAST) and that argument has to
     be readable in one place. Read the header of services/accountDeletion.ts
     before changing anything about it.

     Only the pieces it cannot reach on its own are passed in. `forgetTokens`
     exists because a verified token stays cached here for up to a minute, and a
     deleted account must stop authenticating the moment it is deleted. */
  registerAccountDeletionRoutes(app, {
    verifyJwt,
    requireIndividual,
    supabaseAdmin,
    analysisJobs,
    pdfBucket: PDF_BUCKET,
    forgetTokens: (userId: string) => {
      for (const [token, entry] of tokenCache) {
        if (entry.userId === userId) tokenCache.delete(token);
      }
    },
  });

  /* ── Payments (Cashfree one-time orders) ─────────────────────────────────
     Kept in services/payments.ts with its webhook, which index.ts has to mount
     before express.json(). Read that file's header before changing anything. */
  registerPaymentRoutes(app, { getUserIdFromToken });

  // Edits to the advisor's own book: health corrections, adding by hand, renewals, merges.
  // Which broker each policy was sold through (migration 050). Pilot-gated on the server.
  registerBrokerRoutes(app, { verifyJwt, recordAccess });
  registerCommissionRoutes(app, { verifyJwt, recordAccess }); // commission + Earnings (migration 051)

  registerBookRoutes(app, { verifyJwt, recordAccess, supabaseAdmin, pdfBucket: PDF_BUCKET, ownedStorageObject,
    oneFile: [signedInBeforeUpload, (req: any, res: any, next: () => void) => upload.single("file")(req, res, (err: any) => {
      if (err) return res.status(400).json({ error: "UPLOAD", message: "The file could not be uploaded. It must be under 25MB." });
      next();
    })] });

  log.info("routes registered");
  return _httpServer;
}
