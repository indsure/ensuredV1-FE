/**
 * Routes over services/brokerStore.ts: the broker list, starring, "sold through" on a policy,
 * the bulk page and the history. Ops edits the broker list in the admin app (admin-app/src/app/brokers).
 *
 * Every advisor route is gated on the server (lib/brokerFeature.ts): pilot list, paid plan,
 * migration 050 present. One server answers indsure.in and beta.indsure.in, and indsure.in's
 * portal does not know these screens, so nothing here may depend on the page hiding them.
 */
import type { Express, Request, Response } from "express";
import crypto from "crypto";
import { pool } from "../lib/db";
import { log } from "../lib/logger";
import { NEEDS_UPGRADE } from "../lib/entitlement";
import { brokerAccess, earningsAccess } from "../lib/brokerFeature";
import { runTx } from "./bookRoutes";
import { isId } from "./bookStore";
import {
  addBroker, bulkSetBroker, deleteBroker, editBroker, listBrokers, notSetPolicies, policyHistory, setPin, setPolicyBroker, undoBulk,
} from "./brokerStore";

type Out = { status: number; body: any };

interface Deps {
  verifyJwt: (req: any, res: any) => Promise<string | null>;
  recordAccess: (req: any, agentId: string, clientId: string | null, action: string) => unknown;
}

const NOT_AVAILABLE = { error: "NOT_AVAILABLE", message: "This is not switched on for your account yet." };

export function registerBrokerRoutes(app: Express, d: Deps) {
  /** Signed in, an advisor, and allowed broker tagging. */
  const route = (action: string, fn: (req: Request, agentId: string) => Promise<Out>) =>
    async (req: Request, res: Response) => {
      const agentId = await d.verifyJwt(req, res);
      if (!agentId) return;
      try {
        const isAgent = await pool.query("SELECT 1 FROM agents WHERE id = $1", [agentId]);
        if (!isAgent.rows[0]) return res.status(403).json({ error: "WRONG_ACCOUNT_TYPE", message: "This is for advisor accounts." });
        const access = await brokerAccess(agentId);
        if (access === "needs_upgrade") return res.status(403).json(NEEDS_UPGRADE);
        if (access !== "on") return res.status(404).json(NOT_AVAILABLE);
        const out = await fn(req, agentId);
        if (out.status === 200 && action) {
          void d.recordAccess(req, agentId, isId(req.params.id) ? req.params.id : null, action);
        }
        return res.status(out.status).json(out.body);
      } catch (err: any) {
        log.error("broker_route_failed", { path: req.route?.path, message: err?.message });
        return res.status(500).json({ error: "INTERNAL", message: "Something went wrong. Please try again." });
      }
    };

  /** What the portal may show this advisor. Never refuses: an off feature is simply false. */
  app.get("/api/agent/features", async (req: Request, res: Response) => {
    const agentId = await d.verifyJwt(req, res);
    if (!agentId) return;
    try {
      const isAgent = await pool.query("SELECT 1 FROM agents WHERE id = $1", [agentId]);
      const access = isAgent.rows[0] ? await brokerAccess(agentId) : "not_in_pilot";
      const earnings = isAgent.rows[0] && access === "on" ? await earningsAccess(agentId) : "not_in_pilot";
      // All paid (founder, 2026-12-16): a Free advisor is not shown the screens or asked at all.
      return res.json({ brokers: access === "on", earnings: earnings === "on" });
    } catch (err: any) {
      log.error("features_failed", { message: err?.message });
      return res.json({ brokers: false, earnings: false });
    }
  });

  app.get("/api/agent/brokers", route("", (_req, a) => listBrokers(pool as any, a)));
  app.post("/api/agent/brokers", route("broker_add", (req, a) => addBroker(runTx, a, req.body)));
  app.patch("/api/agent/brokers/:brokerId", route("broker_edit", (req, a) => editBroker(runTx, a, String(req.params.brokerId), req.body)));
  app.delete("/api/agent/brokers/:brokerId", route("broker_delete", (req, a) => deleteBroker(runTx, a, String(req.params.brokerId))));
  app.post("/api/agent/broker-pins/:brokerId", route("", (req, a) => setPin(pool as any, a, String(req.params.brokerId), true)));
  app.delete("/api/agent/broker-pins/:brokerId", route("", (req, a) => setPin(pool as any, a, String(req.params.brokerId), false)));
  app.patch("/api/agent/policies/:id/broker", route("policy_broker_set", (req, a) =>
    setPolicyBroker(pool as any, a, String(req.params.id), req.body)));
  app.get("/api/agent/policies/:id/history", route("", (req, a) => policyHistory(pool as any, a, String(req.params.id))));
  app.get("/api/agent/brokers/not-set", route("", (_req, a) => notSetPolicies(pool as any, a)));
  app.post("/api/agent/broker-bulk", route("policy_broker_bulk", (req, a) =>
    bulkSetBroker(runTx, a, req.body, () => crypto.randomUUID())));
  app.post("/api/agent/broker-bulk/:bulkId/undo", route("policy_broker_bulk_undo", (req, a) =>
    undoBulk(runTx, a, String(req.params.bulkId))));
}
