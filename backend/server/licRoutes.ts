// LIC Premium Due + Commission sheets (migration 043). Plan: docs/plans/2026-11-28-lic-premium-due.md
//
// Every query is scoped to the signed-in agent's own id; there is no route that takes another
// agent's id, and a sheet id from someone else answers 404 exactly like a missing one.

import type { Express } from "express";
import multer from "multer";
import crypto from "node:crypto";

import { pool } from "./lib/db";
import { parseLicSheet, LicParseError, type LicSheet } from "./services/lic/parseSheets";
import { benefitProbe, savedDetailsSql, savedListSql } from "./services/lic/bondColumns";
import { matchDueList, todayIST, type MatchDueRow, type MatchPaidRow } from "./services/lic/match";
import { olderPolicies, previousDuePeriods, uploadChanges, type DueWithSheet, type PaidWithSheet } from "./services/lic/allPolicies";

type VerifyJwt = (req: any, res: any) => Promise<string | null>;

const MAX_BYTES = 10 * 1024 * 1024;
// In memory: these sheets are small, are parsed and dropped, and never touch the disk (the
// 2026-10-07 outage was a full disk).
const sheetUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } });

const DUE_COLS = `policy_no AS "policyNo", holder_name AS "holderName", to_char(doc, 'YYYY-MM-DD') AS doc,
  plan_no AS "planNo", lic_term AS "licTerm", mode, fup, flag, inst_prem::float8 AS "instPrem",
  due_count AS "dueCount", total_prem::float8 AS "totalPrem", est_comm::float8 AS "estComm"`;
const PAID_COLS = `policy_no AS "policyNo", plan_no AS "planNo", term, to_char(due_date, 'YYYY-MM-DD') AS "dueDate",
  to_char(risk_date, 'YYYY-MM-DD') AS "riskDate", to_char(adj_date, 'YYYY-MM-DD') AS "adjDate",
  premium::float8 AS premium, commission::float8 AS commission`;

export function registerLicRoutes(app: Express, verifyJwt: VerifyJwt): void {
  /** Is 054 (what the policy pays) on the database? Its columns are read only when they exist. */
  const benefits = benefitProbe(pool);

  /** The caller, if they are an advisor. Consumers get 403. */
  async function requireAgent(req: any, res: any): Promise<string | null> {
    const userId = await verifyJwt(req, res);
    if (!userId) return null;
    const a = await pool.query("SELECT 1 FROM agents WHERE id = $1", [userId]);
    if (a.rows.length === 0) {
      res.status(403).json({ error: "NOT_AN_AGENT", message: "LIC sheets are for advisor accounts." });
      return null;
    }
    return userId;
  }

  async function latestDue(agentId: string) {
    const r = await pool.query(
      `SELECT id, period, batch, lic_agent_code AS "agentCode", row_count AS "rowCount", created_at AS "createdAt"
         FROM lic_uploads WHERE agent_id = $1 AND kind = 'due'
        ORDER BY period DESC, created_at DESC LIMIT 1`,
      [agentId],
    );
    return r.rows[0] ?? null;
  }

  /** policy number -> customer id (migration 045). Before 045 is run there are simply no links. */
  async function customerLinks(agentId: string): Promise<Map<string, string>> {
    try {
      const r = await pool.query(
        `SELECT policy_no, customer_id FROM lic_policy_customers WHERE agent_id = $1`,
        [agentId],
      );
      return new Map(r.rows.map((x: any) => [x.policy_no as string, x.customer_id as string]));
    } catch (e: any) {
      if (e?.code === "42P01") return new Map();
      throw e;
    }
  }

  /**
   * Saved policy details, typed by the agent or imported from Excel (migration 047). Before 047 is
   * run there are none. Works before 052 and 054 are run: it reads their columns only if present.
   */
  async function savedBonds(agentId: string, policyNo?: string): Promise<any[]> {
    try {
      return (await benefits.run((has054) => pool.query(savedDetailsSql(has054), [agentId, policyNo ?? null]))).rows;
    } catch (e: any) {
      if (e?.code === "42P01") return [];
      throw e;
    }
  }

  /** Only what a list needs, for every saved policy (no date of birth, nominee or marks). */
  async function savedList(agentId: string): Promise<any[]> {
    try {
      return (await benefits.run((has054) => pool.query(savedListSql(has054), [agentId]))).rows;
    } catch (e: any) {
      if (e?.code === "42P01") return [];
      throw e;
    }
  }

  /** Policy numbers on the agent's newest Premium Due list. */
  async function onLatestDueList(agentId: string): Promise<Set<string>> {
    const due = await latestDue(agentId);
    if (!due) return new Set();
    const r = await pool.query(`SELECT DISTINCT policy_no FROM lic_due_rows WHERE upload_id = $1 AND agent_id = $2`, [due.id, agentId]);
    return new Set(r.rows.map((x: any) => x.policy_no as string));
  }

  async function allPaid(agentId: string): Promise<MatchPaidRow[]> {
    const r = await pool.query(`SELECT ${PAID_COLS} FROM lic_paid_rows WHERE agent_id = $1`, [agentId]);
    return r.rows;
  }

  /** Every due and commission row the agent has (or one policy's), each with the sheet it is on. */
  async function allSheetRows(agentId: string, policyNo?: string): Promise<{ due: DueWithSheet[]; paid: PaidWithSheet[] }> {
    const sheet = `r.upload_id AS "uploadId", u.period, u.batch, u.created_at AS "createdAt"`;
    const where = `WHERE r.agent_id = $1 AND ($2::text IS NULL OR r.policy_no = $2)`;
    const [due, paid] = await Promise.all([
      pool.query(`SELECT ${DUE_COLS}, ${sheet} FROM lic_due_rows r JOIN lic_uploads u ON u.id = r.upload_id ${where}`, [agentId, policyNo ?? null]),
      pool.query(`SELECT ${PAID_COLS}, holder_name AS "holderName", ${sheet} FROM lic_paid_rows r JOIN lic_uploads u ON u.id = r.upload_id ${where}`, [agentId, policyNo ?? null]),
    ]);
    return { due: due.rows, paid: paid.rows };
  }

  /* ── Read: the current list ─────────────────────────────────────────── */

  app.get("/api/lic/overview", async (req, res) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    try {
      const [due, uploads] = await Promise.all([
        latestDue(agentId),
        pool.query(
          `SELECT id, kind, period, batch, lic_agent_code AS "agentCode", row_count AS "rowCount",
                  totals, created_at AS "createdAt"
             FROM lic_uploads WHERE agent_id = $1 ORDER BY created_at DESC LIMIT 60`,
          [agentId],
        ),
      ]);
      const latestCommission = uploads.rows.find((u: any) => u.kind === "commission") ?? null;
      const [sheets, links] = await Promise.all([allSheetRows(agentId), customerLinks(agentId)]);
      // `rowCount` is what the PDF held; the difference is what the agent deleted since.
      const kept = new Map<string, number>();
      for (const r of [...sheets.due, ...sheets.paid]) kept.set(String(r.uploadId), (kept.get(String(r.uploadId)) ?? 0) + 1);
      for (const u of uploads.rows) u.deletedRows = Math.max(0, u.rowCount - (kept.get(String(u.id)) ?? 0));
      // Policies on an older sheet only, each once from its newest sheet (founder, 2026-12-22). They
      // are kept out of `rows` and `totals`: Home's due card and the WhatsApp bot read those as
      // "on this month's list", and an older sheet does not say whether the policy is paid now.
      const older = olderPolicies(sheets.due, sheets.paid, due?.id ?? null).map((p) => ({ ...p, customerId: links.get(p.policyNo) ?? null }));
      if (!due) {
        res.json({ dueList: null, latestCommission, uploads: uploads.rows, rows: [], totals: null, older, today: todayIST() });
        return;
      }
      const onList = sheets.due
        .filter((d) => String(d.uploadId) === String(due.id))
        .map(({ uploadId: _u, period: _p, batch: _b, createdAt: _c, ...d }) => d);
      const before = previousDuePeriods(sheets.due, due.id);
      const m = matchDueList(onList, due.period, sheets.paid.map(({ uploadId: _u, period: _p, batch: _b, createdAt: _c, holderName: _h, ...p }) => p), todayIST());
      const rows = m.rows.map((r) => ({ ...r, customerId: links.get(r.policyNo) ?? null, previousPeriod: before.get(r.policyNo) ?? null }));
      res.json({ dueList: due, latestCommission, uploads: uploads.rows, rows, totals: m.totals, older, today: todayIST() });
    } catch (e: any) {
      console.error("[lic] overview failed:", e?.message);
      res.status(500).json({ error: "LIC_READ_FAILED", message: "Could not load your LIC list. Please try again." });
    }
  });

  /* ── Read: saved policies that are not on this month's due list ────── */

  // Typed by the agent or imported from Excel: paid up, not due this month, or never on a sheet.
  // The overview stays exactly as it was (Home's due card and the WhatsApp bot read it); this list
  // is for the LIC page, My Policies, Home's counts and the Excel export. List fields only.
  app.get("/api/lic/saved-policies", async (req, res) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    try {
      const [list, onDue, links, onSheets] = await Promise.all([
        savedList(agentId),
        onLatestDueList(agentId),
        customerLinks(agentId),
        pool.query(
          `SELECT policy_no FROM lic_due_rows WHERE agent_id = $1 UNION SELECT policy_no FROM lic_paid_rows WHERE agent_id = $1`,
          [agentId],
        ),
      ]);
      const anySheet = new Set(onSheets.rows.map((x: any) => x.policy_no as string));
      const policies = list
        .filter((b) => !onDue.has(b.policyNo))
        .map((b) => ({ ...b, holderName: b.holderName || `LIC ${b.policyNo}`, customerId: links.get(b.policyNo) ?? null, onAnySheet: anySheet.has(b.policyNo) }))
        .sort((a, b) => String(a.holderName).localeCompare(String(b.holderName)) || a.policyNo.localeCompare(b.policyNo));
      res.json({ today: todayIST(), policies });
    } catch (e: any) {
      console.error("[lic] saved list failed:", e?.message);
      res.status(500).json({ error: "LIC_READ_FAILED", message: "Could not load your LIC policies. Please try again." });
    }
  });

  // Every saved policy's full details, read only when the agent downloads their own Excel export.
  app.get("/api/lic/saved-details", async (req, res) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    try {
      const rows = await savedBonds(agentId);
      // Not `details`: in production index.ts removes any answer key of that name, so the export's
      // saved columns came out empty (found 2026-12-21).
      res.json({ saved: rows.map(({ id: _id, marks: _marks, ...d }) => d) });
    } catch (e: any) {
      console.error("[lic] saved details failed:", e?.message);
      res.status(500).json({ error: "LIC_READ_FAILED", message: "Could not load your LIC policies. Please try again." });
    }
  });

  /* ── Read: one policy (the details page) ────────────────────────────── */

  app.get("/api/lic/policies/:policyNo", async (req, res) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    const policyNo = String(req.params.policyNo || "");
    if (!/^\d{6,12}$/.test(policyNo)) {
      res.status(400).json({ error: "BAD_POLICY_NO" });
      return;
    }
    try {
      const [due, payments] = await Promise.all([
        latestDue(agentId),
        pool.query(
          `SELECT ${PAID_COLS}, holder_name AS "holderName", cbo, u.period, u.batch
             FROM lic_paid_rows p JOIN lic_uploads u ON u.id = p.upload_id
            WHERE p.agent_id = $1 AND p.policy_no = $2
            ORDER BY p.due_date DESC, p.adj_date DESC`,
          [agentId, policyNo],
        ),
      ]);
      let row: any = null;
      if (due) {
        const d = await pool.query(
          `SELECT ${DUE_COLS} FROM lic_due_rows WHERE upload_id = $1 AND agent_id = $2 AND policy_no = $3`,
          [due.id, agentId, policyNo],
        );
        if (d.rows.length) {
          // Matched against ALL the agent's payments, exactly as the list does.
          const m = matchDueList(d.rows as MatchDueRow[], due.period, await allPaid(agentId), todayIST());
          row = m.rows[0];
        }
      }
      // Not on the newest due list: what its newest older sheet says, with no paid / unpaid status.
      let older = null;
      if (!row) {
        const sheets = await allSheetRows(agentId, policyNo);
        older = olderPolicies(sheets.due, sheets.paid, due?.id ?? null)[0] ?? null;
      }
      const bond = (await savedBonds(agentId, policyNo))[0] ?? null;
      if (!row && !older && !bond) {
        res.status(404).json({ error: "NOT_FOUND", message: "This policy is not in your LIC sheets." });
        return;
      }
      const customerId = (await customerLinks(agentId)).get(policyNo) ?? null;
      res.json({ policy: row, dueList: due, payments: payments.rows, customerId, today: todayIST(), bond, older });
    } catch (e: any) {
      console.error("[lic] policy read failed:", e?.message);
      res.status(500).json({ error: "LIC_READ_FAILED", message: "Could not load this policy. Please try again." });
    }
  });

  /* ── Read: every LIC policy in the advisor's sheets, with its customer ── */

  // For the customer page: its linked LIC policies, and the unlinked ones it can take. One row
  // per policy number, named as on the newest sheet that carries it.
  app.get("/api/lic/policy-index", async (req, res) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    try {
      const [r, links, due] = await Promise.all([
        pool.query(
          `SELECT DISTINCT ON (x.policy_no) x.policy_no AS "policyNo", x.holder_name AS "holderName", x.plan_no AS "planNo"
             FROM (
               SELECT d.policy_no, d.holder_name, d.plan_no, u.created_at
                 FROM lic_due_rows d JOIN lic_uploads u ON u.id = d.upload_id WHERE d.agent_id = $1
               UNION ALL
               SELECT p.policy_no, p.holder_name, p.plan_no, u.created_at
                 FROM lic_paid_rows p JOIN lic_uploads u ON u.id = p.upload_id WHERE p.agent_id = $1
             ) x
            ORDER BY x.policy_no, x.created_at DESC`,
          [agentId],
        ),
        customerLinks(agentId),
        latestDue(agentId),
      ]);
      // The policy's row on the newest Premium Due list, matched against payments exactly as the
      // LIC list does: premium, frequency, paid or not, next due date. LIC's sheets carry no sum
      // assured, so there is no cover to send.
      const current = new Map<string, any>();
      if (due) {
        const [dueRows, paid] = await Promise.all([
          pool.query(`SELECT ${DUE_COLS} FROM lic_due_rows WHERE upload_id = $1 AND agent_id = $2`, [due.id, agentId]),
          allPaid(agentId),
        ]);
        for (const row of matchDueList(dueRows.rows as MatchDueRow[], due.period, paid, todayIST()).rows) {
          if (!current.has(row.policyNo)) current.set(row.policyNo, row);
        }
      }
      // Saved details (typed or imported, migration 047): sum assured and maturity for policies on
      // the sheets, and, only when the portal asks with ?saved=1, the policies that are on no sheet
      // at all. Portals built before 2026-12-17 do not ask: they expect a plan number on every row.
      const withSavedOnly = req.query.saved === "1";
      const savedRows = await savedList(agentId);
      const saved = new Map<string, any>();
      for (const b of savedRows) {
        const { policyNo: _no, holderName: _name, planNo: _plan, confirmedAt: _at, ...facts } = b;
        saved.set(b.policyNo, facts);
      }
      const seen = new Set(r.rows.map((p: any) => p.policyNo as string));
      for (const b of savedRows) {
        if (withSavedOnly && !seen.has(b.policyNo)) r.rows.push({ policyNo: b.policyNo, holderName: b.holderName, planNo: b.planNo, savedOnly: true });
      }
      res.json({
        today: todayIST(),
        policies: r.rows.map((p: any) => ({
          ...p,
          // A sheet row can carry an empty name; the customer page needs text.
          holderName: p.holderName || `LIC ${p.policyNo}`,
          customerId: links.get(p.policyNo) ?? null,
          current: current.get(p.policyNo) ?? null,
          saved: saved.get(p.policyNo) ?? null,
        })),
      });
    } catch (e: any) {
      console.error("[lic] policy index failed:", e?.message);
      res.status(500).json({ error: "LIC_READ_FAILED", message: "Could not load your LIC policies. Please try again." });
    }
  });

  /* ── Write: link one policy to a customer (or clear it) ─────────────── */

  app.put("/api/lic/policies/:policyNo/customer", async (req, res) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    const policyNo = String(req.params.policyNo || "");
    if (!/^\d{6,12}$/.test(policyNo)) {
      res.status(400).json({ error: "BAD_POLICY_NO" });
      return;
    }
    const raw = req.body?.customerId;
    const customerId = raw == null || raw === "" ? null : String(raw);
    if (customerId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(customerId)) {
      res.status(400).json({ error: "BAD_CUSTOMER_ID" });
      return;
    }
    try {
      // Both must be this advisor's own: someone else's policy or customer answers 404, exactly
      // like a missing one.
      const own = await pool.query(
        `SELECT EXISTS (SELECT 1 FROM lic_due_rows WHERE agent_id = $1 AND policy_no = $2)
             OR EXISTS (SELECT 1 FROM lic_paid_rows WHERE agent_id = $1 AND policy_no = $2) AS ok`,
        [agentId, policyNo],
      );
      // Clearing a link is always allowed: it only touches the agent's own row, and a policy whose
      // sheets or saved details were removed must not leave a link that can never be undone.
      if (customerId === null) {
        await pool.query(`DELETE FROM lic_policy_customers WHERE agent_id = $1 AND policy_no = $2`, [agentId, policyNo]);
        res.json({ ok: true, customerId: null });
        return;
      }
      // Typed or imported details (on no sheet) make it the agent's own too.
      if (!own.rows[0]?.ok && (await savedBonds(agentId, policyNo)).length) own.rows[0].ok = true;
      if (!own.rows[0]?.ok) {
        res.status(404).json({ error: "NOT_FOUND", message: "This policy is not in your LIC sheets." });
        return;
      }
      const c = await pool.query(`SELECT 1 FROM customers WHERE id = $1 AND agent_id = $2`, [customerId, agentId]);
      if (c.rows.length === 0) {
        res.status(404).json({ error: "CUSTOMER_NOT_FOUND", message: "That customer is not in your account." });
        return;
      }
      await pool.query(
        `INSERT INTO lic_policy_customers (agent_id, policy_no, customer_id) VALUES ($1, $2, $3)
         ON CONFLICT (agent_id, policy_no) DO UPDATE SET customer_id = EXCLUDED.customer_id, created_at = now()`,
        [agentId, policyNo, customerId],
      );
      res.json({ ok: true, customerId });
    } catch (e: any) {
      if (e?.code === "42P01") {
        res.status(503).json({ error: "LIC_LINKS_NOT_READY", message: "Linking LIC policies to customers is not switched on yet. Please try again later." });
        return;
      }
      console.error("[lic] customer link failed:", e?.message);
      res.status(500).json({ error: "LIC_LINK_FAILED", message: "Could not save the customer. Please try again." });
    }
  });

  /* ── Write: delete one policy ───────────────────────────────────────── */

  // Off every sheet, with its typed or imported details (drafts too, or the draft card would keep it
  // alive), its customer link and, by cascade from the details, the client's shared page. The sheets
  // stay even when empty: removing the newest due list would make last month's the current one and
  // show people who have paid as unpaid. Plan: docs/plans/2026-12-24-lic-delete-policy.md
  app.delete("/api/lic/policies/:policyNo", async (req, res) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    const policyNo = String(req.params.policyNo || "");
    if (!/^\d{6,12}$/.test(policyNo)) {
      res.status(400).json({ error: "BAD_POLICY_NO" });
      return;
    }
    const client = await pool.connect();
    try {
      const mine = [agentId, policyNo];
      await client.query("BEGIN");
      const due = await client.query(`DELETE FROM lic_due_rows WHERE agent_id = $1 AND policy_no = $2 RETURNING 1`, mine);
      const paid = await client.query(`DELETE FROM lic_paid_rows WHERE agent_id = $1 AND policy_no = $2 RETURNING 1`, mine);
      const typed = await client.query(`DELETE FROM lic_policy_bonds WHERE agent_id = $1 AND policy_no = $2 RETURNING 1`, mine);
      if (due.rows.length + paid.rows.length + typed.rows.length === 0) {
        await client.query("ROLLBACK");
        // Its own code: the portal reads it as "already gone", which a server without this route must not trigger.
        res.status(404).json({ error: "LIC_POLICY_NOT_FOUND", message: "This policy is not in your LIC list." });
        return;
      }
      await client.query(`DELETE FROM lic_policy_customers WHERE agent_id = $1 AND policy_no = $2`, mine);
      await client.query("COMMIT");
      res.json({ ok: true });
    } catch (e: any) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("[lic] policy delete failed:", e?.message);
      res.status(500).json({ error: "LIC_DELETE_FAILED", message: "Could not delete this policy. Please try again." });
    } finally {
      client.release();
    }
  });

  /* ── Write: upload a sheet ──────────────────────────────────────────── */

  app.post(
    "/api/lic/uploads",
    // Sign-in first, so nothing is read into memory for a stranger.
    async (req: any, res: any, next: () => void) => {
      const agentId = await requireAgent(req, res);
      if (!agentId) return;
      req.licAgentId = agentId;
      next();
    },
    (req: any, res: any, next: () => void) =>
      sheetUpload.single("file")(req, res, (err: any) => {
        if (err?.code === "LIMIT_FILE_SIZE") {
          res.status(413).json({ error: "TOO_BIG", message: "This file is over 10 MB. LIC sheets are much smaller, so please check it is the right file." });
          return;
        }
        if (err) {
          res.status(400).json({ error: "BAD_UPLOAD", message: "The file could not be received. Please try again." });
          return;
        }
        next();
      }),
    async (req: any, res: any) => {
      const agentId: string = req.licAgentId;
      const kind = req.body?.kind;
      if (kind !== "due" && kind !== "commission") {
        res.status(400).json({ error: "BAD_KIND", message: "Choose which sheet this is." });
        return;
      }
      const file = req.file;
      if (!file?.buffer?.length) {
        res.status(400).json({ error: "NO_FILE", message: "Choose a PDF to upload." });
        return;
      }
      if (file.buffer.subarray(0, 5).toString("latin1") !== "%PDF-") {
        res.status(400).json({ error: "NOT_PDF", message: "This is not a PDF. Upload the PDF LIC gives you." });
        return;
      }

      const sha = crypto.createHash("sha256").update(file.buffer).digest("hex");
      const dup = await pool.query(
        `SELECT kind, period, batch, created_at AS "createdAt", to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'FMDD Mon YYYY') AS "savedOn",
                to_char(to_date(period, 'YYYY-MM'), 'FMMonth YYYY') AS "monthName",
                row_count > (SELECT count(*) FROM lic_due_rows d WHERE d.upload_id = lic_uploads.id)
                          + (SELECT count(*) FROM lic_paid_rows p WHERE p.upload_id = lic_uploads.id) AS "someDeleted"
           FROM lic_uploads WHERE agent_id = $1 AND file_sha256 = $2`,
        [agentId, sha],
      );
      if (dup.rows.length) {
        const { savedOn, monthName, someDeleted, ...upload } = dup.rows[0];
        const what = upload.kind === "due" ? "Premium due list" : `Commission sheet, batch ${upload.batch ?? 1}`;
        res.status(409).json({
          error: "ALREADY_UPLOADED",
          message: `This sheet is already here: ${what}, ${monthName}, uploaded on ${savedOn}. Nothing was changed.${
            someDeleted ? " You deleted some of its policies. To read the whole sheet again, first remove it under Sheets you uploaded." : ""}`,
          upload,
        });
        return;
      }

      let sheet: LicSheet;
      try {
        sheet = await parseLicSheet(new Uint8Array(file.buffer), kind);
      } catch (e: any) {
        if (e instanceof LicParseError) {
          res.status(422).json({ error: e.code.toUpperCase(), message: e.message });
          return;
        }
        console.error("[lic] parse failed:", e?.message);
        res.status(422).json({ error: "UNREADABLE", message: "This file could not be read. Please upload the PDF from the LIC agent portal." });
        return;
      }

      // A re-download of the same commission batch has a new footer id, so a new hash. Same
      // agent code + month + batch is the same sheet (critic item 3).
      if (sheet.kind === "commission" && sheet.batch != null) {
        const again = await pool.query(
          `SELECT created_at AS "createdAt" FROM lic_uploads
            WHERE agent_id = $1 AND kind = 'commission' AND lic_agent_code = $2 AND period = $3 AND batch = $4`,
          [agentId, sheet.agentCode, sheet.period, sheet.batch],
        );
        if (again.rows.length) {
          res.status(409).json({
            error: "ALREADY_UPLOADED",
            message: "You have already uploaded this commission batch.",
            upload: { kind: "commission", period: sheet.period, batch: sheet.batch, createdAt: again.rows[0].createdAt },
          });
          return;
        }
      }

      const totals =
        sheet.kind === "due"
          ? { premium: sheet.grandTotalPremium, estCommission: sheet.grandTotalCommission }
          : { premium: sheet.grandTotalPremium, commission: sheet.grandTotalCommission, ...sheet.summary };

      const client = await pool.connect();
      let uploadId: number;
      try {
        await client.query("BEGIN");
        const u = await client.query(
          `INSERT INTO lic_uploads (agent_id, kind, period, batch, lic_agent_code, branch_code, file_sha256, row_count, totals)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
          [agentId, sheet.kind, sheet.period, sheet.kind === "commission" ? sheet.batch : null,
           sheet.agentCode, sheet.branchCode, sha, sheet.rows.length, totals],
        );
        uploadId = u.rows[0].id;
        if (sheet.kind === "due") {
          const r = sheet.rows;
          await client.query(
            `INSERT INTO lic_due_rows (upload_id, agent_id, sno, policy_no, holder_name, doc, plan_no, lic_term, mode, fup,
                                       flag, inst_prem, due_count, gst, total_prem, est_comm)
             SELECT $1::bigint, $2::uuid, * FROM unnest($3::int[], $4::text[], $5::text[], $6::date[], $7::int[], $8::int[], $9::text[],
                                          $10::text[], $11::text[], $12::numeric[], $13::int[], $14::numeric[], $15::numeric[], $16::numeric[])`,
            [uploadId, agentId, r.map((x) => x.sno), r.map((x) => x.policyNo), r.map((x) => x.holderName), r.map((x) => x.doc),
             r.map((x) => x.planNo), r.map((x) => x.licTerm), r.map((x) => x.mode), r.map((x) => x.fup), r.map((x) => x.flag),
             r.map((x) => x.instPrem), r.map((x) => x.dueCount), r.map((x) => x.gst), r.map((x) => x.totalPrem), r.map((x) => x.estComm)],
          );
        } else {
          const r = sheet.rows;
          await client.query(
            `INSERT INTO lic_paid_rows (upload_id, agent_id, sno, holder_name, policy_no, plan_no, term, due_date, risk_date,
                                        cbo, adj_date, premium, commission)
             SELECT $1::bigint, $2::uuid, * FROM unnest($3::int[], $4::text[], $5::text[], $6::int[], $7::int[], $8::date[], $9::date[],
                                          $10::text[], $11::date[], $12::numeric[], $13::numeric[])`,
            [uploadId, agentId, r.map((x) => x.sno), r.map((x) => x.holderName), r.map((x) => x.policyNo), r.map((x) => x.planNo),
             r.map((x) => x.term), r.map((x) => x.dueDate), r.map((x) => x.riskDate), r.map((x) => x.cbo), r.map((x) => x.adjDate),
             r.map((x) => x.premium), r.map((x) => x.commission)],
          );
        }
        await client.query("COMMIT");
      } catch (e: any) {
        await client.query("ROLLBACK").catch(() => {});
        if (e?.code === "23505") {
          res.status(409).json({ error: "ALREADY_UPLOADED", message: "You have already uploaded this sheet." });
          return;
        }
        console.error("[lic] save failed:", e?.message);
        res.status(500).json({ error: "LIC_SAVE_FAILED", message: "The sheet was read but could not be saved. Nothing was changed. Please try again." });
        return;
      } finally {
        client.release();
      }

      // What this upload did, for the result card.
      const result: Record<string, unknown> = {
        upload: { id: uploadId, kind: sheet.kind, period: sheet.period, batch: sheet.kind === "commission" ? sheet.batch : null,
                  agentCode: sheet.agentCode, branchCode: sheet.branchCode, rowCount: sheet.rows.length, totals },
      };
      try {
        const due = await latestDue(agentId);
        if (due) {
          const dueRows = await pool.query(`SELECT ${DUE_COLS} FROM lic_due_rows WHERE upload_id = $1 AND agent_id = $2`, [due.id, agentId]);
          const all = matchDueList(dueRows.rows as MatchDueRow[], due.period, await allPaid(agentId), todayIST());
          result.totals = all.totals;
          result.dueList = due;
          if (sheet.kind === "commission") {
            const thisOne = matchDueList(dueRows.rows as MatchDueRow[], due.period, sheet.rows, todayIST());
            result.thisSheet = { paidOnList: thisOne.totals.paid, ...thisOne.extras };
          }
        }
      } catch (e: any) {
        console.warn("[lic] result summary failed:", e?.message);
      }
      // Which of its policies were already here, and whether this sheet is the newer one.
      try {
        const [sheets, saved] = await Promise.all([allSheetRows(agentId), savedList(agentId)]);
        const other = <T extends { uploadId: number | string }>(x: T) => String(x.uploadId) !== String(uploadId);
        result.changes = uploadChanges(sheet, sheets.due.filter(other), sheets.paid.filter(other), new Set(saved.map((b) => b.policyNo as string)));
      } catch (e: any) {
        console.warn("[lic] upload changes failed:", e?.message);
      }
      res.status(201).json(result);
    },
  );

  /* ── Write: remove a sheet ──────────────────────────────────────────── */

  app.delete("/api/lic/uploads/:id", async (req, res) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      res.status(400).json({ error: "BAD_ID" });
      return;
    }
    try {
      // Rows go with it (ON DELETE CASCADE), in the same statement.
      const r = await pool.query("DELETE FROM lic_uploads WHERE id = $1 AND agent_id = $2", [id, agentId]);
      if (r.rowCount === 0) {
        res.status(404).json({ error: "NOT_FOUND", message: "That sheet is not in your account." });
        return;
      }
      res.json({ ok: true });
    } catch (e: any) {
      console.error("[lic] delete failed:", e?.message);
      res.status(500).json({ error: "LIC_DELETE_FAILED", message: "Could not remove the sheet. Please try again." });
    }
  });
}
