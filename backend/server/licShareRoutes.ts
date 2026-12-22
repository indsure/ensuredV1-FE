// The page an advisor shares with a client for one LIC policy (migration 055).
// Plan: docs/plans/2026-12-21-lic-pension-illustrator.md, sections 5.3 and 16.
//
// The shared page is public, so its answer is built here from `licSheet`, a fixed list of facts with
// no date of birth, policy number, nominee or second person's name. Nothing else is ever added to it.

import type { Express } from "express";
import rateLimit from "express-rate-limit";

import { pool } from "./lib/db";
import { isLimitedFree, NEEDS_UPGRADE } from "./lib/entitlement";
import { bondCols } from "./services/lic/bondColumns";
import { todayIST } from "./services/lic/match";
import { licSheet, type LicSheetInput } from "../../shared/licIllustration";

const SHARE_DAYS = 90;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 42P01: 055 (or 047) not run. 42703: 054 not run. */
const missing = (e: any) => e?.code === "42P01" || e?.code === "42703";
const LINK = `id, show_name AS "showName", lives_till AS "livesTill", lang, to_char(expires_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS "expiresOn"`;

/** The policy number of saved details changed: the link was made for another policy, so it ends. */
export async function endShareLink(agentId: string, bondId: string): Promise<void> {
  try {
    await pool.query(`DELETE FROM lic_share_links WHERE bond_id = $1 AND agent_id = $2`, [bondId, agentId]);
  } catch (e: any) {
    if (e?.code !== "42P01") throw e;
  }
}

export function registerLicShareRoutes(app: Express, requireAgent: (req: any, res: any) => Promise<string | null>): void {
  const notReady = (res: any) =>
    res.status(503).json({ error: "LIC_SHARE_NOT_READY", message: "Sharing is not switched on yet. Please try again later." });
  const failed = (res: any, what: string, e: any) => {
    console.error(`[lic-share] ${what} failed:`, e?.message);
    res.status(500).json({ error: "LIC_SHARE_FAILED", message: "Could not do that. Please try again." });
  };

  app.get("/api/lic/bonds/:id/share", async (req: any, res: any) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    const id = String(req.params.id);
    if (!UUID.test(id)) { res.status(404).json({ error: "NOT_FOUND" }); return; }
    try {
      const r = await pool.query(`SELECT ${LINK} FROM lic_share_links WHERE bond_id = $1 AND agent_id = $2 AND expires_at > now()`, [id, agentId]);
      res.json({ link: r.rows[0] ?? null, ready: true });
    } catch (e: any) {
      if (missing(e)) { res.json({ link: null, ready: false }); return; }
      failed(res, "read", e);
    }
  });

  /** Make the link, or update the one already sent: the same address then shows the new choices. */
  app.post("/api/lic/bonds/:id/share", async (req: any, res: any) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    const id = String(req.params.id);
    if (!UUID.test(id)) { res.status(404).json({ error: "NOT_FOUND" }); return; }
    const name = typeof req.body?.name === "string" ? req.body.name.replace(/\s+/g, " ").trim() : "";
    const lang = req.body?.lang === "hi" ? "hi" : "en";
    const till = req.body?.livesTill == null ? null : Number(req.body.livesTill);
    if (!name || name.length > 40 || /\d{4,}/.test(name)) { res.status(400).json({ error: "BAD_NAME", message: "Type the name to show, up to 40 letters and no numbers." }); return; }
    if (till !== null && (!Number.isInteger(till) || till < 1 || till > 2200)) { res.status(400).json({ error: "BAD_VALUE", message: "Please choose the age again." }); return; }
    try {
      if (await isLimitedFree(agentId)) { res.status(403).json(NEEDS_UPGRADE); return; }
      const b = await pool.query(`SELECT ${bondCols(true)} FROM lic_policy_bonds WHERE id = $1 AND agent_id = $2 AND status = 'saved'`, [id, agentId]);
      if (!b.rows.length) { res.status(404).json({ error: "NOT_FOUND", message: "These details are no longer here." }); return; }
      const made = licSheet(b.rows[0] as LicSheetInput, todayIST(), { name, till });
      if (!made.sheet) { res.status(409).json({ error: "NO_SHEET", reason: made.reason, message: "This policy cannot be shown as a page yet." }); return; }
      // An expired link gets a new address, so an old message never starts working again.
      const r = await pool.query(
        `INSERT INTO lic_share_links (agent_id, bond_id, show_name, lives_till, lang, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6))
         ON CONFLICT (bond_id) DO UPDATE SET
           id = CASE WHEN lic_share_links.expires_at <= now() THEN gen_random_uuid() ELSE lic_share_links.id END,
           show_name = EXCLUDED.show_name, lives_till = EXCLUDED.lives_till, lang = EXCLUDED.lang, expires_at = EXCLUDED.expires_at
         WHERE lic_share_links.agent_id = EXCLUDED.agent_id
         RETURNING ${LINK}`,
        [agentId, id, name, made.sheet.till?.value ?? null, lang, SHARE_DAYS],
      );
      res.json({ link: r.rows[0] });
    } catch (e: any) {
      if (missing(e)) return notReady(res);
      if (e?.code === "23503") { res.status(404).json({ error: "NOT_FOUND", message: "These details are no longer here." }); return; }
      failed(res, "create", e);
    }
  });

  /** Stop sharing. The row goes, so the address can never work again. */
  app.delete("/api/lic/bonds/:id/share", async (req: any, res: any) => {
    const agentId = await requireAgent(req, res);
    if (!agentId) return;
    const id = String(req.params.id);
    if (!UUID.test(id)) { res.status(404).json({ error: "NOT_FOUND" }); return; }
    try {
      await endShareLink(agentId, id);
      res.json({ ok: true });
    } catch (e: any) {
      failed(res, "stop", e);
    }
  });

  /* ── The client's page: no sign-in ────────────────────────────────────── */

  const publicLimit = rateLimit({ windowMs: 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, message: { error: "rate_limited" } });

  app.get("/api/shared/lic/:id", publicLimit, async (req: any, res: any) => {
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" });
    // One answer for never made, stopped, expired, removed or no longer showable: nothing to learn.
    const gone = () => res.status(404).json({ error: "LINK_GONE" });
    const id = String(req.params.id);
    if (!UUID.test(id)) { gone(); return; }
    try {
      const l = await pool.query(`SELECT agent_id, bond_id, show_name, lives_till, lang FROM lic_share_links WHERE id = $1 AND expires_at > now()`, [id]);
      const link = l.rows[0];
      if (!link) { gone(); return; }
      const b = await pool.query(`SELECT ${bondCols(true)} FROM lic_policy_bonds WHERE id = $1 AND agent_id = $2 AND status = 'saved'`, [link.bond_id, link.agent_id]);
      const made = b.rows[0] ? licSheet(b.rows[0] as LicSheetInput, todayIST(), { name: link.show_name, till: link.lives_till }) : null;
      if (!made?.sheet) { gone(); return; }
      const a = await pool.query(
        `SELECT COALESCE(NULLIF(btrim(p.display_name), ''), NULLIF(btrim(a.full_name), ''), NULLIF(btrim(a.name), '')) AS name
           FROM agents a LEFT JOIN agent_pages p ON p.agent_id = a.id WHERE a.id = $1`,
        [link.agent_id],
      ).catch(() => ({ rows: [] as any[] }));
      res.json({ sheet: made.sheet, lang: link.lang, advisor: a.rows[0]?.name ? String(a.rows[0].name).slice(0, 60) : null });
    } catch (e: any) {
      if (missing(e)) { gone(); return; }
      failed(res, "public read", e);
    }
  });
}
