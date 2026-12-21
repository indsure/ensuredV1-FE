/**
 * Routes over services/commissionStore.ts: partners, a policy's commission card, money in and
 * out, and the Earnings data. Plan: docs/plans/2026-12-16-broker-commission-earnings.md, section 21.
 *
 * Every route is gated on the server (lib/brokerFeature.ts earningsAccess): its own pilot list,
 * broker tagging on, paid plan, migration 051 present. One server answers indsure.in and
 * beta.indsure.in, and indsure.in's portal knows none of these screens.
 */
import type { Express, Request, Response } from "express";
import { pool } from "../lib/db";
import { log } from "../lib/logger";
import { NEEDS_UPGRADE } from "../lib/entitlement";
import { earningsAccess } from "../lib/brokerFeature";
import { runTx } from "./bookRoutes";
import { isId } from "./bookStore";
import {
  addPartner, addPayment, archivePartner, deletePartner, earningsData, editPartner, editPayment, pageChanged, policyCommissionData,
  receiveBulk, removePayment, removePolicyCommission, saveCard, saveDays, undoReceiveBulk, writeOff,
} from "./commissionStore";

type Out = { status: number; body: any };

interface Deps {
  verifyJwt: (req: any, res: any) => Promise<string | null>;
  recordAccess: (req: any, agentId: string, clientId: string | null, action: string) => unknown;
}

const NOT_AVAILABLE = { error: "NOT_AVAILABLE", message: "This is not switched on for your account yet." };

export function registerCommissionRoutes(app: Express, d: Deps) {
  const route = (action: string, fn: (req: Request, agentId: string) => Promise<Out>) =>
    async (req: Request, res: Response) => {
      const agentId = await d.verifyJwt(req, res);
      if (!agentId) return;
      try {
        const isAgent = await pool.query("SELECT 1 FROM agents WHERE id = $1", [agentId]);
        if (!isAgent.rows[0]) return res.status(403).json({ error: "WRONG_ACCOUNT_TYPE", message: "This is for advisor accounts." });
        const access = await earningsAccess(agentId);
        if (access === "needs_upgrade") return res.status(403).json(NEEDS_UPGRADE);
        if (access !== "on") return res.status(404).json(NOT_AVAILABLE);
        const out = await fn(req, agentId);
        if (out.status === 200 && action) {
          void d.recordAccess(req, agentId, isId(req.params.id) ? req.params.id : null, action);
        }
        return res.status(out.status).json(out.body);
      } catch (err: any) {
        log.error("commission_route_failed", { path: req.route?.path, message: err?.message });
        return res.status(500).json({ error: "INTERNAL", message: "Something went wrong. Please try again." });
      }
    };
  const id = (req: Request, k = "id") => String(req.params[k]);

  app.get("/api/agent/earnings/data", route("", (_req, a) => earningsData(pool as any, a)));
  app.put("/api/agent/earnings/days", route("commission_days_save", (req, a) => saveDays(runTx, a, req.body)));
  // Two saves of the page before the redesign (December 2026): it is told to reload. Remove after March 2027.
  app.put("/api/agent/earnings/rates", route("", async () => pageChanged()));
  app.put("/api/agent/policies/:id/commission", route("", async () => pageChanged()));
  app.post("/api/agent/earnings/receive-bulk", route("commission_receive_bulk", (req, a) => receiveBulk(runTx, a, req.body)));
  app.post("/api/agent/earnings/receive-bulk/:bulkId/undo", route("commission_receive_bulk_undo", (req, a) =>
    undoReceiveBulk(runTx, a, id(req, "bulkId"))));

  app.post("/api/agent/partners", route("partner_add", (req, a) => addPartner(runTx, a, req.body)));
  app.patch("/api/agent/partners/:pid", route("partner_edit", (req, a) => editPartner(runTx, a, id(req, "pid"), req.body)));
  app.post("/api/agent/partners/:pid/archive", route("partner_archive", (req, a) => archivePartner(runTx, a, id(req, "pid"), true)));
  app.post("/api/agent/partners/:pid/restore", route("partner_restore", (req, a) => archivePartner(runTx, a, id(req, "pid"), false)));
  app.delete("/api/agent/partners/:pid", route("partner_delete", (req, a) => deletePartner(runTx, a, id(req, "pid"))));

  app.get("/api/agent/policies/:id/commission", route("", (req, a) => policyCommissionData(pool as any, a, id(req))));
  app.post("/api/agent/policies/:id/commission-card", route("commission_save", (req, a) => saveCard(runTx, a, id(req), req.body)));
  app.delete("/api/agent/policies/:id/commission", route("commission_remove", (req, a) => removePolicyCommission(runTx, a, id(req))));
  app.post("/api/agent/policies/:id/payments", route("commission_payment_add", (req, a) => addPayment(runTx, a, id(req), req.body)));
  app.post("/api/agent/policies/:id/write-off", route("commission_write_off", (req, a) => writeOff(runTx, a, id(req), req.body)));
  app.patch("/api/agent/commission-payments/:pid", route("commission_payment_edit", (req, a) => editPayment(runTx, a, id(req, "pid"), req.body)));
  app.delete("/api/agent/commission-payments/:pid", route("commission_payment_remove", (req, a) => removePayment(runTx, a, id(req, "pid"))));
}
