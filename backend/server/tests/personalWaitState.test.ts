/**
 * Personal waiting periods with no cover date.
 *
 * NO NETWORK, NO DB, NO GEMINI. Pure functions from shared/.
 *
 * Why this file exists: the audit prompt files a PERMANENT personal exclusion
 * (a named condition of this insured that is never covered) as a personal
 * waiting period with a null duration, while its own output schema says the
 * duration is a number, so it also arrives as 0. The report then showed it as
 * "Several months remaining", "Not stated", or, for 0, a green
 * "No waiting period / Covered from day one". These tests mostly assert what
 * must NOT come back as a countdown or as good news.
 * Plan: docs/plans/2026-12-16-exclusions-claim.md
 *
 * Run:  npx tsx --test backend/server/tests/personalWaitState.test.ts
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { personalWaitState } from "../../../shared/policy";
import { advisorQuestions, gapTopics } from "../../../shared/advisorPrompt";

describe("a personal row without a real wait is no_end_date, never a countdown", () => {
    test("null duration, as the prompt asks for a permanent exclusion", () => {
        assert.equal(personalWaitState({ duration_months: null, end_date: null, months_remaining: null }), "no_end_date");
    });

    test("0 duration, as the schema allows, is not 'covered from day one'", () => {
        assert.equal(personalWaitState({ duration_months: 0 }), "no_end_date");
    });

    test("0 duration with an end date copied from the start date is still no_end_date", () => {
        assert.equal(personalWaitState({ duration_months: 0, end_date: "2024-01-15" }), "no_end_date");
    });

    test("a negative or non-finite duration", () => {
        assert.equal(personalWaitState({ duration_months: -12 }), "no_end_date");
        assert.equal(personalWaitState({ duration_months: Number.NaN }), "no_end_date");
        assert.equal(personalWaitState({ duration_months: Number.POSITIVE_INFINITY }), "no_end_date");
    });

    test("a string duration such as 'Permanent'", () => {
        assert.equal(personalWaitState({ duration_months: "Permanent" }), "no_end_date");
    });

    test("missing fields, an empty or broken end date, and no row at all", () => {
        assert.equal(personalWaitState({}), "no_end_date");
        assert.equal(personalWaitState({ duration_months: null, end_date: "" }), "no_end_date");
        assert.equal(personalWaitState({ duration_months: null, end_date: "not a date" }), "no_end_date");
        assert.equal(personalWaitState({ duration_months: null, months_remaining: 0 }), "no_end_date");
        assert.equal(personalWaitState(null), "no_end_date");
        assert.equal(personalWaitState(undefined), "no_end_date");
    });

    test("risk_commentary is not read either way", () => {
        // A covered condition must not become "never covered" because the prose says
        // "no permanent exclusion", and a permanent one is no_end_date with or without it.
        const covered = { duration_months: 24, risk_commentary: "There is no permanent exclusion." } as any;
        assert.equal(personalWaitState(covered), "timed");
        const permanent = { duration_months: null, risk_commentary: "Permanently excluded." } as any;
        assert.equal(personalWaitState(permanent), "no_end_date");
    });
});

describe("a personal row with a real wait is timed, as before", () => {
    test("a positive duration", () => {
        assert.equal(personalWaitState({ duration_months: 24 }), "timed");
    });

    test("no duration but a usable end date", () => {
        assert.equal(personalWaitState({ duration_months: null, end_date: "2027-06-30" }), "timed");
    });

    test("no duration but months remaining", () => {
        assert.equal(personalWaitState({ duration_months: null, months_remaining: 5 }), "timed");
    });
});

describe("a personal row's condition name never picks a topic", () => {
    test("without a key, a condition name is keyword-matched (the old behaviour)", () => {
        const q = advisorQuestions([{ issue: "No cover date for pre-existing diabetes", severity: "high" }]);
        assert.equal(q[0].key, "ped");
    });

    test("with key 'generic', 'pre-existing' and 'knee' no longer file as ped or sublimit", () => {
        const items = [
            { issue: "No cover date for pre-existing diabetes", severity: "high" as const, key: "generic" },
            { issue: "Not covered yet: knee pain", severity: "high" as const, key: "generic" },
        ];
        const q = advisorQuestions(items);
        assert.deepEqual(q.map((x) => x.key), ["generic"]);
        // No topic (and so no health detail) is passed to an advisor for these rows.
        assert.deepEqual(gapTopics(items), []);
    });

    test("other findings still match by title", () => {
        const q = advisorQuestions([
            { issue: "No cover date for asthma", severity: "high", key: "generic" },
            { issue: "Room Rent Capped", severity: "high" },
        ]);
        assert.deepEqual(q.map((x) => x.key).sort(), ["generic", "room"]);
    });
});
