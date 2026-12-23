// LIC policy details the agent types in, or imports from an Excel / CSV file (migrations 047 + 052).
// Plan: docs/plans/2026-12-17-lic-hand-entry-excel.md (sections 12 and 13 win over the rest).
// Reading bond PHOTOS (plan 2026-12-07) is not part of this release: no OCR is loaded here.
//
// Every query is scoped to the signed-in agent. Someone else's id answers 404 like a missing one.
// New error and check answers carry a code; the browser shows them in English or Hindi.

import type { Express } from "express";

import { pool } from "./lib/db";
import { endShareLink, registerLicShareRoutes } from "./licShareRoutes";
import { checkBond, type BondValues } from "./services/lic/bondFields";
import { benefitProbe, bondCols } from "./services/lic/bondColumns";
import {
  BENEFIT_EDITABLE, EDITABLE, MAX_IMPORT_ROWS, planImport, countStatuses, excelMarks, type ImportRowIn,
} from "./services/lic/bondValues";
import { todayIST } from "./services/lic/match";
import { checkBenefits, type BenefitField } from "../../shared/licBenefits";

type VerifyJwt = (req: any, res: any) => Promise<string | null>;

const DRAFT_DAYS = 7;
const IMPORTS_PER_HOUR = 10;
const CHECKS_PER_HOUR = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Calls per agent in the last hour, per kind. In memory: a restart only forgives a little. */
const hits = new Map<string, number[]>();
function overLimit(kind: string, agentId: string, max: number): boolean {
  const key = `${kind}:${agentId}`;
  const cutoff = Date.now() - 60 * 60 * 1000;
  const list = (hits.get(key) ?? []).filter((t) => t > cutoff);
  if (list.length >= max) { hits.set(key, list); return true; }
  list.push(Date.now());
  hits.set(key, list);
  return false;
}
/** One import at a time per agent, in this process. */
const importing = new Set<string>();

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const notReady = (res: any) =>
  res.status(503).json({ error: "LIC_ADD_NOT_READY", message: "Adding LIC policies is not switched on yet. Please try again later." });
/** 42P01 = table missing (047 or 052 not run), 42703 = column missing (052 not run). */
const missing = (e: any) => e?.code === "42P01" || e?.code === "42703";

export function registerLicBondRoutes(app: Express, verifyJwt: VerifyJwt): void {
  /** Is 054 (what the policy pays) on the database? Everything else here works without it. */
  const benefits = benefitProbe(pool);

  async function requireAgent(req: any, res: any): Promise<string | null> {
    const userId = await verifyJwt(req, res);
    if (!userId) return null;
    const a = await pool.query("SELECT 1 FROM agents WHERE id = $1", [userId]);
    if (a.rows.length === 0) {
      res.status(403).json({ error: "NOT_AN_AGENT", message: "LIC policies are for advisor accounts." });
      return null;
    }
    return userId;
  }

  // The client's page for one policy (055). Registered here so routes.ts is not touched.
  registerLicShareRoutes(app, requireAgent);

  /** Drop this agent's unsaved entries older than 7 days. */
  async function tidy(agentId: string) {
    await pool.query(
      `DELETE FROM lic_policy_bonds WHERE agent_id = $1 AND status <> 'saved' AND updated_at < now() - make_interval(days => $2)`,
      [agentId, DRAFT_DAYS],
    );
  }

  /** What the agent's LIC sheets say about one policy, shown beside the form. Null if on none. */
  async function sheetFacts(agentId: string, policyNo: string) {
    const d = await pool.query(
      `SELECT d.holder_name AS "holderName", d.plan_no AS "planNo", d.mode, d.inst_prem::float8 AS premium,
              to_char(d.doc, 'YYYY-MM-DD') AS commencement
         FROM lic_due_rows d JOIN lic_uploads u ON u.id = d.upload_id
        WHERE d.agent_id = $1 AND d.policy_no = $2 ORDER BY u.created_at DESC LIMIT 1`,
      [agentId, policyNo],
    );
    if (d.rows.length) return d.rows[0];
    const p = await pool.query(
      `SELECT p.holder_name AS "holderName", p.plan_no AS "planNo", p.premium::float8 AS premium
         FROM lic_paid_rows p JOIN lic_uploads u ON u.id = p.upload_id
        WHERE p.agent_id = $1 AND p.policy_no = $2 ORDER BY u.created_at DESC LIMIT 1`,
      [agentId, policyNo],
    );
    return p.rows[0] ?? null;
  }

  /** `benefitsReady`: the form asks what the policy pays only when the answer can be saved. */
  async function withSheet(agentId: string, bond: any, has054: boolean) {
    const sheet = bond.policyNo ? await sheetFacts(agentId, bond.policyNo) : null;
    const saved = bond.policyNo && bond.status !== "saved"
      ? (await pool.query(`SELECT to_char(confirmed_at, 'YYYY-MM-DD') AS "confirmedAt" FROM lic_policy_bonds WHERE agent_id = $1 AND policy_no = $2 AND status = 'saved'`, [agentId, bond.policyNo])).rows[0] ?? null
      : null;
    return { ...bond, sheet, alreadySaved: saved, benefitsReady: has054, problems: { ...checkBond(bond as BondValues), ...checkBenefits(bond, todayIST()) } };
  }

  /** Remove the customer link of policy numbers that are now on no sheet and have no saved details. */
  async function dropOrphanLinks(client: any, agentId: string, policyNos: string[]): Promise<number> {
    if (!policyNos.length) return 0;
    try {
      const r = await client.query(
        `DELETE FROM lic_policy_customers l
          WHERE l.agent_id = $1 AND l.policy_no = ANY($2::text[])
            AND NOT EXISTS (SELECT 1 FROM lic_due_rows d WHERE d.agent_id = $1 AND d.policy_no = l.policy_no)
            AND NOT EXISTS (SELECT 1 FROM lic_paid_rows p WHERE p.agent_id = $1 AND p.policy_no = l.policy_no)
            AND NOT EXISTS (SELECT 1 FROM lic_policy_bonds b WHERE b.agent_id = $1 AND b.policy_no = l.policy_no AND b.status = 'saved')`,
        [agentId, policyNos],
      );
      return r.rowCount ?? 0;
    } catch (e: any) {
      if (e?.code === "42P01") return 0; // 045 not run: there are no links
      throw e;
    }
  }

  /* ── Type one policy ──────────────────────────────────────────────────── */

  app.post("/api/lic/bonds", async (req: any, res: any) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    const expected = /^\d{6,12}$/.test(String(req.body?.policyNo ?? "")) ? String(req.body.policyNo) : null;
    try {
      await tidy(agentId);
      const { row, isNew, has054 } = await benefits.run(async (has054) => {
        // An empty form opened earlier and never typed in is reused, so opening the form again
        // does not pile up blank entries.
        const again = await pool.query(
          `SELECT ${bondCols(has054)} FROM lic_policy_bonds
            WHERE agent_id = $1 AND status = 'draft' AND source = 'typed' AND updated_at = created_at
              AND policy_no IS NOT DISTINCT FROM $2
            ORDER BY created_at DESC LIMIT 1`,
          [agentId, expected],
        );
        if (again.rows.length) return { row: again.rows[0], isNew: false, has054 };
        const r = await pool.query(
          `INSERT INTO lic_policy_bonds (agent_id, status, source, policy_no) VALUES ($1, 'draft', 'typed', $2) RETURNING ${bondCols(has054)}`,
          [agentId, expected],
        );
        return { row: r.rows[0], isNew: true, has054 };
      });
      res.status(isNew ? 201 : 200).json({ bond: await withSheet(agentId, row, has054) });
    } catch (e: any) {
      if (missing(e)) return notReady(res);
      console.error("[lic-bond] create failed:", e?.message);
      res.status(500).json({ error: "LIC_BOND_FAILED", message: "Could not start. Please try again." });
    }
  });

  /* ── Entries started but not saved yet ────────────────────────────────── */

  app.get("/api/lic/bonds/drafts", async (req: any, res: any) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    try {
      await tidy(agentId);
      // A form opened and never typed in is not "waiting": it is left out.
      const r = await pool.query(
        `SELECT id, status, source, policy_no AS "policyNo", holder_name AS "holderName", created_at AS "createdAt"
           FROM lic_policy_bonds
          WHERE agent_id = $1 AND status = 'draft' AND source = 'typed' AND updated_at > created_at
          ORDER BY updated_at DESC LIMIT 20`,
        [agentId],
      );
      res.json({ drafts: r.rows, keepDays: DRAFT_DAYS });
    } catch (e: any) {
      if (missing(e)) { res.json({ drafts: [], keepDays: DRAFT_DAYS, notReady: true }); return; }
      console.error("[lic-bond] drafts failed:", e?.message);
      res.status(500).json({ error: "LIC_BOND_FAILED", message: "Could not load your unsaved entries. Please try again." });
    }
  });

  /* ── Import from Excel: check, then add (registered before /:id) ──────── */

  app.post("/api/lic/bonds/import", async (req: any, res: any) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    const dryRun = req.body?.dryRun === true;
    const importId = String(req.body?.importId ?? "");
    const filename = String(req.body?.filename ?? "").trim().replace(/\s+/g, " ").slice(0, 200) || "Excel file";
    const rawRows = req.body?.rows;
    if (!UUID.test(importId)) { res.status(400).json({ error: "BAD_IMPORT_ID", message: "Please choose the file again." }); return; }
    if (!Array.isArray(rawRows) || rawRows.length === 0) { res.status(400).json({ error: "NO_ROWS", message: "We found no policies in this file." }); return; }
    if (rawRows.length > MAX_IMPORT_ROWS) {
      res.status(400).json({ error: "TOO_MANY_ROWS", message: `A file can have up to ${MAX_IMPORT_ROWS} policies. Please split it into smaller files.` });
      return;
    }
    const rows: ImportRowIn[] = [];
    for (const r of rawRows) {
      const row = Number(r?.row);
      if (!Number.isInteger(row) || row < 1 || row > 1_000_000 || typeof r?.values !== "object" || r.values === null) {
        res.status(400).json({ error: "BAD_ROWS", message: "This file could not be read. Please choose it again." });
        return;
      }
      rows.push({ row, values: r.values });
    }
    if (overLimit(dryRun ? "check" : "import", agentId, dryRun ? CHECKS_PER_HOUR : IMPORTS_PER_HOUR)) {
      res.status(429).json({ error: "HOURLY_LIMIT", message: "You have imported many files this hour. Please try again a little later." });
      return;
    }
    if (!dryRun && importing.has(agentId)) {
      res.status(429).json({ error: "ONE_AT_A_TIME", message: "Your last import is still running. Please wait for it to finish." });
      return;
    }

    if (!dryRun) importing.add(agentId);
    try {
      // The same import sent again (an answer lost on the way): report the first one, add nothing.
      if (!dryRun) {
        const prev = await pool.query(
          `SELECT (SELECT count(*)::int FROM lic_policy_bonds b WHERE b.agent_id = $2 AND b.import_id = i.id) AS added
             FROM lic_bond_imports i WHERE i.id = $1 AND i.agent_id = $2`,
          [importId, agentId],
        );
        if (prev.rows.length) { res.json({ added: prev.rows[0].added, repeat: true }); return; }
      }
      const [savedQ, sheetsQ] = await Promise.all([
        pool.query(`SELECT policy_no FROM lic_policy_bonds WHERE agent_id = $1 AND status = 'saved'`, [agentId]),
        pool.query(`SELECT policy_no FROM lic_due_rows WHERE agent_id = $1 UNION SELECT policy_no FROM lic_paid_rows WHERE agent_id = $1`, [agentId]),
      ]);
      const plan = planImport(rows, {
        saved: new Set(savedQ.rows.map((x: any) => x.policy_no as string)),
        onSheets: new Set(sheetsQ.rows.map((x: any) => x.policy_no as string)),
      });
      if (dryRun || plan.ready.length === 0) {
        res.json({ added: dryRun ? undefined : 0, rows: plan.results, counts: countStatuses(plan.results) });
        return;
      }

      const recs = plan.ready.map((r) => {
        const v = r.values as Record<string, any>;
        return {
          policy_no: v.policyNo, holder_name: v.holderName, plan_no: v.planNo ?? null, term: v.term ?? null,
          paying_term: v.payingTerm ?? null, sum_assured: v.sumAssured ?? null, mode: v.mode ?? null,
          premium: v.premium ?? null, commencement: v.commencement ?? null, maturity: v.maturity ?? null,
          dob: v.dob ?? null, nominee_name: v.nomineeName ?? null, nominee_relation: v.nomineeRelation ?? null,
          marks: excelMarks(v),
        };
      });
      const client = await pool.connect();
      let inserted: string[] = [];
      try {
        await client.query("BEGIN");
        await client.query(
          `INSERT INTO lic_bond_imports (id, agent_id, filename, row_count) VALUES ($1, $2, $3, $4)`,
          [importId, agentId, filename, recs.length],
        );
        // One statement for every row. A policy saved by hand a moment ago (after the check) is
        // skipped here, never overwritten.
        const ins = await client.query(
          `INSERT INTO lic_policy_bonds (agent_id, status, source, policy_no, holder_name, plan_no, term, paying_term,
                                         sum_assured, mode, premium, commencement, maturity, dob, nominee_name,
                                         nominee_relation, marks, import_id, confirmed_at)
           SELECT $1, 'saved', 'excel', x.policy_no, x.holder_name, x.plan_no, x.term, x.paying_term, x.sum_assured,
                  x.mode, x.premium, x.commencement, x.maturity, x.dob, x.nominee_name, x.nominee_relation, x.marks,
                  $2, now()
             FROM jsonb_to_recordset($3::jsonb) AS x(policy_no text, holder_name text, plan_no int, term int,
                  paying_term int, sum_assured numeric, mode text, premium numeric, commencement date, maturity date,
                  dob date, nominee_name text, nominee_relation text, marks jsonb)
           ON CONFLICT (agent_id, policy_no) WHERE status = 'saved' DO NOTHING
           RETURNING policy_no`,
          [agentId, importId, JSON.stringify(recs)],
        );
        inserted = ins.rows.map((x: any) => x.policy_no as string);
        if (inserted.length === 0) {
          await client.query(`DELETE FROM lic_bond_imports WHERE id = $1 AND agent_id = $2`, [importId, agentId]);
        } else if (inserted.length !== recs.length) {
          await client.query(`UPDATE lic_bond_imports SET row_count = $3 WHERE id = $1 AND agent_id = $2`, [importId, agentId, inserted.length]);
        }
        await client.query("COMMIT");
      } catch (e: any) {
        await client.query("ROLLBACK").catch(() => {});
        if (e?.code === "23505") { res.json({ added: 0, repeat: true }); return; } // same import id twice at once
        throw e;
      } finally {
        client.release();
      }
      const got = new Set(inserted);
      const results = plan.results.map((r) =>
        r.status === "ready" && r.policyNo && !got.has(r.policyNo) ? { ...r, status: "saved_already" as const, checks: [] } : r,
      );
      res.status(201).json({ added: inserted.length, rows: results, counts: countStatuses(results) });
    } catch (e: any) {
      if (missing(e)) return notReady(res);
      console.error("[lic-bond] import failed:", e?.message);
      res.status(500).json({ error: "LIC_IMPORT_FAILED", message: "The import did not finish. Nothing was added. Please try again." });
    } finally {
      if (!dryRun) importing.delete(agentId);
    }
  });

  app.get("/api/lic/bonds/imports", async (req: any, res: any) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    try {
      // Live counts: what "Remove" would do now, not what the import did then.
      const r = await pool.query(
        `SELECT i.id, i.filename, i.row_count AS "rowCount", i.created_at AS "createdAt",
                count(b.id) FILTER (WHERE b.updated_at = b.created_at)::int AS "removable",
                count(b.id) FILTER (WHERE b.updated_at > b.created_at)::int AS "edited",
                count(l.policy_no) FILTER (
                  WHERE b.updated_at = b.created_at
                    AND NOT EXISTS (SELECT 1 FROM lic_due_rows d WHERE d.agent_id = i.agent_id AND d.policy_no = b.policy_no)
                    AND NOT EXISTS (SELECT 1 FROM lic_paid_rows p WHERE p.agent_id = i.agent_id AND p.policy_no = b.policy_no)
                )::int AS "linked"
           FROM lic_bond_imports i
           LEFT JOIN lic_policy_bonds b ON b.import_id = i.id AND b.agent_id = i.agent_id AND b.status = 'saved'
           LEFT JOIN lic_policy_customers l ON l.agent_id = i.agent_id AND l.policy_no = b.policy_no
          WHERE i.agent_id = $1
          GROUP BY i.id ORDER BY i.created_at DESC LIMIT 50`,
        [agentId],
      );
      res.json({ imports: r.rows });
    } catch (e: any) {
      if (missing(e)) { res.json({ imports: [], notReady: true }); return; }
      console.error("[lic-bond] imports failed:", e?.message);
      res.status(500).json({ error: "LIC_BOND_FAILED", message: "Could not load your imports. Please try again." });
    }
  });

  app.delete("/api/lic/bonds/imports/:id", async (req: any, res: any) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    const id = String(req.params.id);
    if (!UUID.test(id)) { res.status(404).json({ error: "NOT_FOUND", message: "That import is not in your account." }); return; }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const own = await client.query(`SELECT 1 FROM lic_bond_imports WHERE id = $1 AND agent_id = $2 FOR UPDATE`, [id, agentId]);
      if (!own.rows.length) {
        await client.query("ROLLBACK");
        res.status(404).json({ error: "NOT_FOUND", message: "That import is not in your account." });
        return;
      }
      // Only policies still exactly as the file added them. Ones the agent changed since are kept.
      const del = await client.query(
        `DELETE FROM lic_policy_bonds WHERE agent_id = $2 AND import_id = $1 AND status = 'saved' AND updated_at = created_at
         RETURNING policy_no`,
        [id, agentId],
      );
      const removed = del.rows.map((x: any) => x.policy_no as string);
      const linksRemoved = await dropOrphanLinks(client, agentId, removed);
      const kept = await client.query(`UPDATE lic_policy_bonds SET import_id = NULL WHERE agent_id = $2 AND import_id = $1`, [id, agentId]);
      await client.query(`DELETE FROM lic_bond_imports WHERE id = $1 AND agent_id = $2`, [id, agentId]);
      await client.query("COMMIT");
      res.json({ ok: true, removed: removed.length, kept: kept.rowCount ?? 0, linksRemoved });
    } catch (e: any) {
      await client.query("ROLLBACK").catch(() => {});
      if (missing(e)) return notReady(res);
      console.error("[lic-bond] remove import failed:", e?.message);
      res.status(500).json({ error: "LIC_BOND_FAILED", message: "Could not remove the import. Nothing was changed. Please try again." });
    } finally {
      client.release();
    }
  });

  /* ── One entry ────────────────────────────────────────────────────────── */

  app.get("/api/lic/bonds/:id", async (req: any, res: any) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    const id = String(req.params.id);
    if (!UUID.test(id)) { res.status(404).json({ error: "NOT_FOUND" }); return; }
    try {
      await tidy(agentId);
      const { r, has054 } = await benefits.run(async (has054) => ({
        r: await pool.query(`SELECT ${bondCols(has054)} FROM lic_policy_bonds WHERE id = $1 AND agent_id = $2`, [id, agentId]), has054,
      }));
      if (!r.rows.length) { res.status(404).json({ error: "NOT_FOUND", message: "These details are no longer here. Unsaved entries are removed after 7 days." }); return; }
      res.json({ bond: await withSheet(agentId, r.rows[0], has054), keepDays: DRAFT_DAYS });
    } catch (e: any) {
      if (missing(e)) return notReady(res);
      console.error("[lic-bond] read failed:", e?.message);
      res.status(500).json({ error: "LIC_BOND_FAILED", message: "Could not load this. Please try again." });
    }
  });

  /* ── The agent's edits, saved as they type ────────────────────────────── */

  app.patch("/api/lic/bonds/:id", async (req: any, res: any) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    const id = String(req.params.id);
    if (!UUID.test(id)) { res.status(404).json({ error: "NOT_FOUND" }); return; }
    const body = req.body?.values ?? {};
    const sets: string[] = [];
    const args: unknown[] = [id, agentId];
    const badFields: string[] = [];
    const cleared: string[] = [];
    const typed: string[] = [];
    let needs054 = false;
    for (const [k, v] of Object.entries(body)) {
      const isBenefit = own(BENEFIT_EDITABLE, k);
      const ed = isBenefit ? BENEFIT_EDITABLE[k as BenefitField] : own(EDITABLE, k) ? EDITABLE[k] : null;
      if (!ed) continue;
      if (isBenefit) needs054 = true;
      if (v === null || v === "") { sets.push(`${ed.col} = NULL`); cleared.push(k); typed.push(k); continue; }
      try { args.push(ed.parse(v)); sets.push(`${ed.col} = $${args.length}`); typed.push(k); } catch { badFields.push(k); }
    }
    if (badFields.length) { res.status(400).json({ error: "BAD_VALUE", fields: badFields, message: "Some values are not valid. Please check the marked boxes." }); return; }
    if (!sets.length) { res.status(400).json({ error: "NOTHING_TO_SAVE" }); return; }
    try {
      // Saved details always keep a policy number and a name.
      if (cleared.includes("policyNo") || cleared.includes("holderName")) {
        const s = await pool.query(`SELECT status FROM lic_policy_bonds WHERE id = $1 AND agent_id = $2`, [id, agentId]);
        if (s.rows[0]?.status === "saved") {
          res.status(400).json({
            error: cleared.includes("policyNo") ? "NEED_POLICY_NO" : "NEED_NAME",
            fields: cleared.filter((k) => k === "policyNo" || k === "holderName"),
            message: "Saved details need the policy number and the name.",
          });
          return;
        }
      }
      if (needs054 && !(await benefits.has())) {
        res.status(503).json({ error: "LIC_PAYS_NOT_READY", message: "Saving what a policy pays is not switched on yet. Please try again later." });
        return;
      }
      // Another policy number means another policy: a page already shared must not start showing it.
      // Ended before the change, so a failure in between never leaves the wrong policy on show.
      if (own(body, "policyNo")) {
        const old = await pool.query(`SELECT policy_no AS "policyNo" FROM lic_policy_bonds WHERE id = $1 AND agent_id = $2`, [id, agentId]);
        if (old.rows.length && old.rows[0].policyNo !== String(body.policyNo ?? "")) await endShareLink(agentId, id);
      }
      // A changed field is now the agent's own value: its mark says so.
      args.push(typed);
      const { r, has054 } = await benefits.run(async (has054) => ({ has054, r: await pool.query(
        `UPDATE lic_policy_bonds SET ${sets.join(", ")},
                marks = marks || (SELECT coalesce(jsonb_object_agg(k, jsonb_build_object('from', 'agent')), '{}'::jsonb) FROM unnest($${args.length}::text[]) k),
                updated_at = now()
          WHERE id = $1 AND agent_id = $2 AND status IN ('draft', 'saved') RETURNING ${bondCols(has054)}`,
        args,
      ) }));
      if (!r.rows.length) { res.status(404).json({ error: "NOT_FOUND", message: "These details are no longer here." }); return; }
      res.json({ bond: await withSheet(agentId, r.rows[0], has054) });
    } catch (e: any) {
      if (missing(e)) return notReady(res);
      if (e?.code === "23505") { res.status(409).json({ error: "ALREADY_SAVED", message: "Details for this policy number are already saved." }); return; }
      if (e?.code === "23514") { res.status(400).json({ error: "NEED_NAME", message: "Saved details need the policy number and the name." }); return; }
      console.error("[lic-bond] edit failed:", e?.message);
      res.status(500).json({ error: "LIC_BOND_FAILED", message: "Could not save your change. Please try again." });
    }
  });

  /* ── Save: the entry becomes the policy's details ─────────────────────── */

  app.post("/api/lic/bonds/:id/save", async (req: any, res: any) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    const id = String(req.params.id);
    if (!UUID.test(id)) { res.status(404).json({ error: "NOT_FOUND" }); return; }
    const replace = req.body?.replace === true;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // The columns 047 and 052 made are all this needs, so it never depends on 054.
      const r = await client.query(`SELECT ${bondCols(false)} FROM lic_policy_bonds WHERE id = $1 AND agent_id = $2 AND status = 'draft' FOR UPDATE`, [id, agentId]);
      const b = r.rows[0];
      if (!b) { await client.query("ROLLBACK"); res.status(404).json({ error: "NOT_FOUND", message: "These details are no longer here." }); return; }
      if (!b.policyNo) { await client.query("ROLLBACK"); res.status(400).json({ error: "NEED_POLICY_NO", message: "Type the policy number before saving." }); return; }
      // No name typed: the agent's own LIC sheet may have it (shown beside the form as "From your LIC sheet").
      if (!b.holderName?.trim()) {
        const sheet = await sheetFacts(agentId, b.policyNo);
        if (!sheet?.holderName?.trim()) {
          await client.query("ROLLBACK");
          res.status(400).json({ error: "NEED_NAME", message: "Type the policy holder's name before saving." });
          return;
        }
        await client.query(
          `UPDATE lic_policy_bonds SET holder_name = $3, marks = marks || jsonb_build_object('holderName', jsonb_build_object('from', 'sheet'))
            WHERE id = $1 AND agent_id = $2`,
          [id, agentId, String(sheet.holderName).trim().slice(0, 120)],
        );
      }
      const prev = await client.query(
        `SELECT id, to_char(confirmed_at, 'YYYY-MM-DD') AS "confirmedAt" FROM lic_policy_bonds WHERE agent_id = $1 AND policy_no = $2 AND status = 'saved' FOR UPDATE`,
        [agentId, b.policyNo],
      );
      if (prev.rows.length && !replace) {
        await client.query("ROLLBACK");
        res.status(409).json({ error: "ALREADY_SAVED", confirmedAt: prev.rows[0].confirmedAt, message: "Details for this policy are already saved. Replace them?" });
        return;
      }
      if (prev.rows.length) await client.query(`DELETE FROM lic_policy_bonds WHERE id = $1 AND agent_id = $2`, [prev.rows[0].id, agentId]);
      const s = await client.query(
        `UPDATE lic_policy_bonds SET status = 'saved', crops = NULL, read_raw = NULL, confirmed_at = now(), updated_at = now()
          WHERE id = $1 AND agent_id = $2 RETURNING ${bondCols(false)}`,
        [id, agentId],
      );
      await client.query("COMMIT");
      res.json({ bond: s.rows[0] });
    } catch (e: any) {
      await client.query("ROLLBACK").catch(() => {});
      if (missing(e)) return notReady(res);
      // An import saved this policy between the check above and this save.
      if (e?.code === "23505") { res.status(409).json({ error: "ALREADY_SAVED", message: "Details for this policy are already saved. Replace them?" }); return; }
      if (e?.code === "23514") { res.status(400).json({ error: "NEED_NAME", message: "Type the policy holder's name before saving." }); return; }
      console.error("[lic-bond] save failed:", e?.message);
      res.status(500).json({ error: "LIC_BOND_FAILED", message: "Could not save. Nothing was changed. Please try again." });
    } finally {
      client.release();
    }
  });

  /* ── Discard an unsaved entry, or remove saved details ────────────────── */

  app.delete("/api/lic/bonds/:id", async (req: any, res: any) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    const id = String(req.params.id);
    if (!UUID.test(id)) { res.status(404).json({ error: "NOT_FOUND" }); return; }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const r = await client.query(`DELETE FROM lic_policy_bonds WHERE id = $1 AND agent_id = $2 RETURNING status, policy_no`, [id, agentId]);
      if (r.rowCount === 0) {
        await client.query("ROLLBACK");
        res.status(404).json({ error: "NOT_FOUND", message: "That is not in your account." });
        return;
      }
      const gone = r.rows[0];
      const linksRemoved = gone.status === "saved" && gone.policy_no ? await dropOrphanLinks(client, agentId, [gone.policy_no]) : 0;
      await client.query("COMMIT");
      res.json({ ok: true, linksRemoved });
    } catch (e: any) {
      await client.query("ROLLBACK").catch(() => {});
      if (missing(e)) return notReady(res);
      console.error("[lic-bond] delete failed:", e?.message);
      res.status(500).json({ error: "LIC_BOND_FAILED", message: "Could not remove it. Please try again." });
    } finally {
      client.release();
    }
  });
}
