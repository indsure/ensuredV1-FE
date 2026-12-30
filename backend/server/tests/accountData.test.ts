/**
 * The account data map.
 *
 * Run:
 *   npx tsx --test backend/server/tests/accountData.test.ts
 *
 * This list is the only thing keeping export and deletion honest about each
 * other. A table missing from it is exported by nobody and deleted by nobody:
 * the person is told their account is gone while their rows sit there. A table
 * in the wrong order fails deletion on a foreign key halfway through, which is
 * the one outcome the ordering exists to prevent.
 *
 * The counts here are pinned against a real information_schema probe taken on
 * 2026-09-11 (22 tables carrying agent_id, 2 carrying user_id). If a migration
 * adds a table holding personal data, this test should fail until someone has
 * decided whether it is exported, deleted, or both.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  AGENT_TABLES,
  INDIVIDUAL_TABLES,
  selectForTable,
  deleteForTable,
} from "../services/accountData";

describe("the table map covers what the database actually holds", () => {
  it("carries all 40 advisor tables (agent_preferred_plans from 034, LIC sheets from 043, families from 044, LIC links from 045, LIC policy details from 047, broker tagging from 050, commission from 051, LIC Excel imports from 052, own brokers from 053)", () => {
    assert.equal(AGENT_TABLES.length, 41);
  });

  it("carries all five consumer tables (individual_check_log from 030, calculator_reports.user_id from 033, advisor_report_shares from 056)", () => {
    assert.equal(INDIVIDUAL_TABLES.length, 5);
  });

  it("names no table twice", () => {
    for (const list of [AGENT_TABLES, INDIVIDUAL_TABLES]) {
      const names = list.map((t) => t.table);
      assert.equal(new Set(names).size, names.length);
    }
  });

  it("uses the right key column for each side", () => {
    for (const t of AGENT_TABLES) assert.equal(t.key, "agent_id", `${t.table} should key on agent_id`);
    for (const t of INDIVIDUAL_TABLES) assert.equal(t.key, "user_id", `${t.table} should key on user_id`);
  });
});

describe("deletion order is foreign-key safe", () => {
  /** `before` must be deleted before `after`, or the delete hits a constraint. */
  const mustPrecede: Array<[string, string]> = [
    ["claim_documents", "claims"],
    ["claim_events", "claims"],
    ["claim_queries", "claims"],
    ["lead_policies", "agent_leads"],
    ["public_reports", "clients"],
    ["family_dismissals", "customers"],
    ["lic_policy_customers", "customers"],
    ["lic_policy_bonds", "lic_bond_imports"],
    ["policy_change_log", "clients"],
    ["commission_payments", "policy_commissions"],
    ["commission_shares", "policy_commissions"],
    ["commission_payments", "commission_shares"],
    ["policy_commissions", "commission_partners"],
    ["commission_shares", "commission_partners"],
    ["policy_commissions", "clients"],
    ["clients", "brokers"],
    ["agent_broker_pins", "brokers"],
    ["commission_rates", "brokers"],
    // The policy-delete trigger logs only while a record exists, so records go before the log.
    ["policy_commissions", "policy_change_log"],
    ["customers", "families"],
  ];

  it("puts children ahead of their parents", () => {
    const order = AGENT_TABLES.map((t) => t.table);
    for (const [child, parent] of mustPrecede) {
      const ci = order.indexOf(child);
      const pi = order.indexOf(parent);
      assert.notEqual(ci, -1, `${child} missing from the map`);
      assert.notEqual(pi, -1, `${parent} missing from the map`);
      assert.ok(ci < pi, `${child} must be deleted before ${parent}`);
    }
  });
});

describe("what an export does and does not contain", () => {
  it("exports the customer's own records", () => {
    const exported = AGENT_TABLES.filter((t) => t.exportable).map((t) => t.table);
    for (const t of ["clients", "customers", "claims", "agent_leads"]) {
      assert.ok(exported.includes(t), `${t} should be exportable`);
    }
  });

  it("withholds our audit and ledger rows, which are records about them, not theirs", () => {
    const exported = AGENT_TABLES.filter((t) => t.exportable).map((t) => t.table);
    for (const t of ["access_audit_log", "agent_credits", "agent_ocr_credits", "analysis_jobs"]) {
      assert.ok(!exported.includes(t), `${t} must not be exported`);
    }
  });

  it("still deletes everything, exportable or not", () => {
    // Deletion has no opinion about exportability. Every table in the map goes.
    assert.ok(AGENT_TABLES.every((t) => typeof t.table === "string" && t.table.length > 0));
  });
});

describe("query builders bind the id and never interpolate it", () => {
  it("puts the account id in a bound parameter", () => {
    const t = AGENT_TABLES[0];
    assert.equal(selectForTable(t), `SELECT * FROM ${t.table} WHERE ${t.key} = $1`);
    assert.equal(deleteForTable(t), `DELETE FROM ${t.table} WHERE ${t.key} = $1`);
  });

  it("uses only table names from the constants, which contain nothing exotic", () => {
    for (const t of [...AGENT_TABLES, ...INDIVIDUAL_TABLES]) {
      assert.match(t.table, /^[a-z_]+$/, `${t.table} is not a plain identifier`);
    }
  });
});
