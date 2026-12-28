/**
 * A whole document read, from the reader's reply to the saved row, for motor,
 * term and life.
 *
 * The document reader is replaced by a stub in this file: nothing here can
 * reach it. The save runs on a real Postgres (PGlite) with the live column
 * types, because the date fault only shows there.
 *
 * Run:  npx tsx --test backend/server/tests/extractionRead.test.ts
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { AIService } from "../services/aiService";
import { extractStructuredData } from "../services/dataExtraction";
import { deriveSharedColumns } from "../services/extractionFields";
import { NO_DETAILS_MESSAGE } from "../../../shared/readValues";

const readWith = (type: string, reply: Record<string, unknown> | string, text = "POLICY SCHEDULE") => {
  (AIService as any).generateContent = async () => (typeof reply === "string" ? reply : JSON.stringify(reply));
  return extractStructuredData(text, type as any, {} as any);
};

const motorAsPrinted = {
  policyholder_name: "Test Person", insurer: "Some General Insurance", policy_number: "POL/1/22",
  vehicle_registration_no: "XX01AB1234", make_and_model: "Some Car", idv: "Rs. 5,00,000", ncb_percent: "20%",
  premium: "Rs.12,345.50", coverage_type: "Package", policy_start_date: "26/03/2026", policy_expiry_date: "25/03/2027",
  od_expiry_date: "N/A", tp_expiry_date: "midnight of 25/03/2029",
};

describe("motor", () => {
  test("values as printed are stored right", async () => {
    const r = await readWith("motor", motorAsPrinted);
    assert.equal(r.status, "completed");
    const d = r.data!;
    assert.deepEqual(
      [d.idv, d.ncb_percent, d.premium, d.policy_start_date, d.policy_expiry_date, d.od_expiry_date, d.tp_expiry_date],
      [500000, 20, 12345.5, "2026-03-26", "2027-03-25", null, "2029-03-25"]
    );
    assert.equal(d._unparsed, undefined);
  });

  test("one bad value is blank with its words, and the rest of the policy is read", async () => {
    const r = await readWith("motor", { ...motorAsPrinted, policy_start_date: "31/02/2026", idv: "as per annexure" });
    assert.equal(r.status, "completed");
    assert.equal(r.data!.policy_start_date, null);
    assert.equal(r.data!.idv, null);
    assert.equal(r.data!.premium, 12345.5);
    assert.deepEqual(r.data!._unparsed, { policy_start_date: "31/02/2026", idv: "as per annexure" });
  });
});

describe("the second look", () => {
  const doc = `${"Certificate of insurance cum policy schedule for a private car. ".repeat(4)}Policy No. POL/1/22  Registration No. XX01AB1234
    IDV 5,00,000  NCB (%) 20  Period 26/03/2026 to 25/03/2027  Third party to 25/03/2029  Net Premium 10,462.29  GST 1,883.21  Total 12,345.50`;

  test("a read that agrees with the document stores no doubts", async () => {
    assert.equal((await readWith("motor", motorAsPrinted, doc)).data!._doubts, undefined);
  });

  test("the premium before GST is stored as read, and marked", async () => {
    const d = (await readWith("motor", { ...motorAsPrinted, premium: "10,462.29" }, doc)).data!;
    assert.equal(d.premium, 10462.29);
    assert.deepEqual(d._doubts, { premium: "not_confirmed" });
  });
});

describe("term and life", () => {
  test("years with the word printed, and a slash start date", async () => {
    const r = await readWith("life", {
      insurer: "Some Life", policy_number: "1", sum_assured: "5 Lakh", premium: "50,000", premium_frequency: "Annual",
      policy_term_years: "20 years", premium_paying_term_years: "10 Yrs", start_date: "15/03/2018", maturity_date: "15/03/2038",
    });
    const d = r.data!;
    assert.deepEqual([d.sum_assured, d.policy_term_years, d.premium_paying_term_years, d.start_date, d.maturity_date],
      [500000, 20, 10, "2018-03-15", "2038-03-15"]);
  });

  test("single pay is not a number of years: blank, words kept", async () => {
    const r = await readWith("term", { insurer: "Some Life", policy_number: "1", premium_paying_term_years: "Single" });
    assert.equal(r.data!.premium_paying_term_years, null);
    assert.equal(r.data!._unparsed.premium_paying_term_years, "Single");
  });
});

describe("a read that found nothing", () => {
  const nothing = { policyholder_name: null, insurer: "N/A", policy_number: "Not mentioned in the document", premium: "-", field_sources: {} };

  test("fails, so every lane gives the check back", async () => {
    for (const type of ["motor", "term", "life"]) {
      const r = await readWith(type, nothing);
      assert.equal(r.status, "failed", type);
      assert.equal(r.error, NO_DETAILS_MESSAGE);
      assert.equal(r.data, undefined);
    }
  });

  test("one detail is enough to keep the read", async () => {
    assert.equal((await readWith("motor", { ...nothing, insurer: "Some General" })).status, "completed");
  });

  test("a good read starts with an empty list of corrections", async () => {
    assert.deepEqual((await readWith("term", { insurer: "Some Life" })).data!._edited, []);
    assert.equal("_edited" in (await readWith("travel", { insurer: "X" })).data!, false);
  });
});

describe("other policy types are read exactly as before", () => {
  test("an empty travel read is still accepted", async () => {
    assert.equal((await readWith("travel", { insurer: null })).status, "completed");
  });

  test("travel still uses the old cleaner", async () => {
    const r = await readWith("travel", { insurer: "X", sum_insured: "50000 USD", trip_end_date: "12/03/2026" });
    assert.equal(r.data!.sum_insured, 50000);
    assert.equal(r.data!.trip_end_date, "12/03/2026");
  });
});

describe("the save", () => {
  const save = async (type: string, data: Record<string, any>) => {
    const db = new PGlite();
    await db.exec("CREATE TABLE clients (id int primary key, insurer text, expiry_date date, sum_insured numeric, extracted_data jsonb); INSERT INTO clients (id) VALUES (1)");
    const s = deriveSharedColumns(type, data);
    await db.query("UPDATE clients SET insurer = $1, expiry_date = $2, sum_insured = $3, extracted_data = $4 WHERE id = 1",
      [s.insurer ?? null, s.expiry_date ?? null, s.sum_insured ?? null, JSON.stringify(data)]);
    return (await db.query<any>("SELECT expiry_date::text AS d, sum_insured::float AS s FROM clients")).rows[0];
  };

  test("a motor read with a slash date after the 12th saves, on the right day", async () => {
    const r = await readWith("motor", motorAsPrinted);
    assert.deepEqual(await save("motor", r.data!), { d: "2027-03-25", s: 500000 });
  });

  test("a policy stored with a slash date before this change files on the right day, and never fails", async () => {
    assert.equal((await save("motor", { policy_expiry_date: "12/03/2026" })).d, "2026-03-12");
    assert.equal((await save("motor", { policy_expiry_date: "sometime in 2026", idv: 1 })).d, null);
  });

  test("the own-damage date still wins, and an unreadable one falls back to the policy date", async () => {
    assert.equal((await save("motor", { policy_expiry_date: "2029-03-25", od_expiry_date: "25/03/2027" })).d, "2027-03-25");
    assert.equal((await save("motor", { policy_expiry_date: "2029-03-25", od_expiry_date: "x" })).d, "2029-03-25");
  });
});
