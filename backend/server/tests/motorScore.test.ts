/**
 * The motor score.
 *
 * Run:
 *   npx tsx --test backend/server/tests/motorScore.test.ts
 *
 * This number is shown to a customer and forwarded by an advisor, so the tests
 * that matter most are not the arithmetic ones. They are the two places the
 * score could lie: marking a policy down because OUR reader was unsure, and
 * saying "own damage is not covered" about a car that is in fact covered.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { AddOnScan, AddOnFinding } from "../../../shared/motorAddOns";
import {
  scoreMotorPolicy,
  readOwnDamage,
  motorScoreCaption,
  motorScoreVerdict,
  motorScoreTone,
  OWN_DAMAGE_WEIGHT,
  ADD_ON_WEIGHT,
} from "../../../shared/motorScore";

function finding(id: string, state: AddOnFinding["state"]): AddOnFinding {
  return { id, label: id, state, evidence: state === "present" ? "found here" : null, amount: null };
}

function scan(findings: AddOnFinding[], basicOd: number | null = null): AddOnScan {
  return {
    version: 1,
    vehicleClass: "car",
    scannedAt: "2026-09-11T00:00:00.000Z",
    declaredListFound: true,
    pricedLines: [],
    arithmetic: basicOd === null ? null : { basicOd, totalOd: basicOd, headroom: 0 },
    reconciliation: null,
    findings,
    present: findings.filter((f) => f.state === "present").length,
    applicable: findings.length,
    unrecognisedDeclared: [],
  };
}

describe("own damage is read from money first, words second", () => {
  it("an own-damage premium proves the cover, whatever the document calls itself", () => {
    assert.equal(readOwnDamage(scan([], 8400), "Third Party Only"), "covered");
  });

  it("reads the coverage type when there is no premium arithmetic", () => {
    assert.equal(readOwnDamage(scan([]), "Comprehensive"), "covered");
    assert.equal(readOwnDamage(scan([]), "Bundled - Two Wheeler Policy"), "covered");
    assert.equal(readOwnDamage(scan([]), "Package Policy"), "covered");
  });

  it("recognises a genuinely third-party-only policy", () => {
    assert.equal(readOwnDamage(scan([]), "Third Party Only"), "not_covered");
    assert.equal(readOwnDamage(scan([]), "Liability Only"), "not_covered");
  });

  it("says unknown rather than guessing when nothing reads", () => {
    assert.equal(readOwnDamage(scan([]), null), "unknown");
    assert.equal(readOwnDamage(scan([]), ""), "unknown");
    assert.equal(readOwnDamage(null, undefined), "unknown");
  });

  it("never reports not_covered on no evidence", () => {
    // The dangerous direction: telling somebody their car is uninsured when we
    // simply could not read the document.
    assert.notEqual(readOwnDamage(scan([]), "some unparseable marketing name"), "not_covered");
  });
});

describe("our uncertainty never costs the customer points", () => {
  it("leaves not_found and check_manually out of the denominator entirely", () => {
    const s = scoreMotorPolicy(
      scan([
        finding("zero_depreciation", "present"),
        finding("consumables", "absent_proven"),
        finding("ncb_protect", "not_found"),
        finding("engine_protect", "check_manually"),
      ], 9000),
    null);

    // Own damage (2) + two decidable add-ons (1 each) = 4 possible, 3 earned.
    // Counting the two unreadable ones as absent would give 3 of 6, marking the
    // policy down for our reader's failure. They leave instead, and setAside
    // says so.
    assert.equal(s.possible, OWN_DAMAGE_WEIGHT + 2 * ADD_ON_WEIGHT);
    assert.equal(s.earned, OWN_DAMAGE_WEIGHT + ADD_ON_WEIGHT);
    assert.equal(s.score, 75);
    assert.equal(s.counted, 2);
    assert.equal(s.setAside, 2);
  });

  it("a policy full of unreadable findings scores null, not zero", () => {
    const s = scoreMotorPolicy(
      scan([finding("a", "not_found"), finding("b", "check_manually")]),
      null,
    );
    assert.equal(s.score, null);
    assert.equal(s.possible, 0);
  });

  it("scores zero only when absence was actually proven", () => {
    const s = scoreMotorPolicy(
      scan([finding("a", "absent_proven"), finding("b", "absent_proven")]),
      "Third Party Only",
    );
    assert.equal(s.score, 0);
    assert.ok(s.possible > 0, "a proven-absent policy must still be scoreable");
  });
});

describe("a score needs more than one fact behind it", () => {
  it("refuses to score a policy where only the word Comprehensive was readable", () => {
    /* The exact shape of a real Acko policy: nine add-ons all not_found, no
       own-damage premium arithmetic, and coverage_type "Comprehensive". It used
       to score 2 of 2 possible and publish 100 out of 100 with "Strong cover"
       against a document we had barely read. */
    const acko = scoreMotorPolicy(
      scan(["zero_depreciation", "consumables", "roadside_assistance"].map((i) => finding(i, "not_found"))),
      "Comprehensive",
    );
    assert.equal(acko.score, null);
    assert.equal(acko.ownDamage, "covered", "the useful fact is still reported");
    assert.equal(acko.counted, 0);
  });

  it("scores as soon as one add-on is genuinely decidable", () => {
    const s = scoreMotorPolicy(
      scan([finding("a", "absent_proven"), finding("b", "not_found")]),
      "Comprehensive",
    );
    assert.notEqual(s.score, null);
    assert.equal(s.counted, 1);
  });

  it("refuses to score a document where most of the list was unreadable", () => {
    /* THE FOUNDER'S REPORT, 2026-09-11: "1/9 is still 100?"

       One add-on readable out of nine, own damage covered. Every unreadable
       add-on left the denominator, so the arithmetic was 3 of 3 and the card
       published 100 out of 100 and "Strong cover" over a document we had read
       one line of. The number was true of the fragment and false of the
       policy. */
    const nine = [
      finding("consumables", "present"),
      ...["zero_depreciation", "roadside_assistance", "return_to_invoice", "ncb_protect",
          "engine_protect", "tyre_protect", "key_replacement", "personal_belongings"]
        .map((i) => finding(i, "not_found")),
    ];
    const s = scoreMotorPolicy(scan(nine, 4000), "Comprehensive");
    assert.equal(s.score, null, "one add-on of nine is not a reading of the policy");
    assert.equal(s.ownDamage, "covered", "the fact we do have is still reported");
  });

  it("scores that same policy once the insurer's own list is read", () => {
    /* The fix upstream: Acko declares "Addons Selected: Consumables", which
       rules out the other eight. All nine become decidable and the score
       describes the policy. */
    const nine = [
      finding("consumables", "present"),
      ...["zero_depreciation", "roadside_assistance", "return_to_invoice", "ncb_protect",
          "engine_protect", "tyre_protect", "key_replacement", "personal_belongings"]
        .map((i) => finding(i, "absent_proven")),
    ];
    const s = scoreMotorPolicy(scan(nine, 4000), "Comprehensive");
    // Own damage 2 of 2, add-ons 1 of 9. 3 of 11.
    assert.equal(s.possible, OWN_DAMAGE_WEIGHT + 9 * ADD_ON_WEIGHT);
    assert.equal(s.earned, OWN_DAMAGE_WEIGHT + ADD_ON_WEIGHT);
    assert.equal(s.score, 27);
    assert.equal(s.setAside, 0);
  });
});

describe("own damage carries double an add-on", () => {
  it("a third-party-only policy with every add-on still loses the own-damage weight", () => {
    const addOns = ["a", "b", "c", "d"].map((i) => finding(i, "present"));
    const s = scoreMotorPolicy(scan(addOns), "Liability Only");
    // 4 earned of 6 possible (4 add-ons + 2 for own damage, unearned).
    assert.equal(s.possible, 4 * ADD_ON_WEIGHT + OWN_DAMAGE_WEIGHT);
    assert.equal(s.earned, 4 * ADD_ON_WEIGHT);
    assert.equal(s.score, 67);
  });

  it("comprehensive with no add-ons beats third-party with one", () => {
    const comprehensive = scoreMotorPolicy(scan([finding("a", "absent_proven")], 7000), null);
    const thirdParty = scoreMotorPolicy(scan([finding("a", "present")]), "Third Party Only");
    assert.ok(
      (comprehensive.score ?? 0) > (thirdParty.score ?? 0),
      "own damage must outweigh a single add-on",
    );
  });
});

describe("the caption says what the number measures", () => {
  it("names the own-damage position and the add-ons counted", () => {
    const s = scoreMotorPolicy(scan([finding("a", "absent_proven"), finding("b", "not_found")], 9000), null);
    const c = motorScoreCaption(s);
    assert.match(c, /Own damage covered/);
    assert.match(c, /1 add-on checked/);
    assert.match(c, /1 left out as unreadable/);
    assert.match(c, /not the quality of the wording/);
  });

  it("is explicit when nothing could be scored, and still says what it does know", () => {
    // Nothing readable at all.
    assert.match(
      motorScoreCaption(scoreMotorPolicy(scan([]), null)),
      /could not read the add-on cover/,
    );
    // Own damage known but no add-on decidable: the useful half is still said.
    const odOnly = scoreMotorPolicy(scan([finding("a", "not_found")]), "Comprehensive");
    assert.equal(odOnly.score, null, "one readable word must not produce a score");
    assert.match(motorScoreCaption(odOnly), /Own damage is covered/);
  });

  it("always carries the line that stops it being compared to a health score", () => {
    for (const s of [
      scoreMotorPolicy(scan([finding("a", "present")], 100), null),
      scoreMotorPolicy(scan([finding("a", "absent_proven")]), "Third Party Only"),
    ]) {
      assert.match(motorScoreCaption(s), /how completely the vehicle is covered/);
    }
  });
});

/**
 * The verdict words on the tile.
 *
 * These exist because the agent portal had none and hid the score rather than
 * print health's. The tests that matter are the two ways the words can lie: a
 * legitimate policy called a problem, and a vehicle that is not covered failing
 * to say so.
 */
describe("the verdict is motor's own, not health's", () => {
  /** Nine add-ons, `present` of them carried, all decidable. */
  function policy(present: number, basicOd: number | null = 5000) {
    const findings = Array.from({ length: 9 }, (_, i) =>
      finding(`a${i}`, i < present ? "present" : "absent_proven"),
    );
    return scoreMotorPolicy(scan(findings, basicOd), "Comprehensive");
  }

  it("never calls a comprehensive policy with no add-ons a problem", () => {
    const bare = policy(0);
    assert.equal(bare.score, 18, "own damage alone is 2 of 11");
    assert.equal(motorScoreVerdict(bare), "Own damage only, no add-ons");
    // The one thing it must not be is red: nothing here needs acting on.
    assert.equal(motorScoreTone(bare), "basic");
  });

  it("leads with third-party only, whatever the number underneath is", () => {
    const tp = scoreMotorPolicy(
      scan(Array.from({ length: 9 }, (_, i) => finding(`a${i}`, "present"))),
      "Liability Only",
    );
    assert.equal(motorScoreVerdict(tp), "Third-party only");
    assert.equal(motorScoreTone(tp), "third_party");
  });

  it("grades the middle and the top on cover, not on wording", () => {
    assert.equal(motorScoreVerdict(policy(4)), "Core cover, some add-ons");
    assert.equal(motorScoreTone(policy(4)), "core");
    assert.equal(motorScoreVerdict(policy(8)), "Fully covered");
    assert.equal(motorScoreTone(policy(8)), "strong");
  });

  it("says nothing about own damage when own damage could not be read", () => {
    // No premium arithmetic and no coverage type: the low score is about
    // add-ons, so the words must not claim the vehicle is covered.
    const blind = scoreMotorPolicy(
      scan(Array.from({ length: 9 }, (_, i) => finding(`a${i}`, "absent_proven")), null),
      null,
    );
    assert.equal(blind.ownDamage, "unknown");
    assert.equal(motorScoreVerdict(blind), "Minimal add-on cover");
  });

  it("does not publish a verdict for a policy it could not read enough of", () => {
    const thin = scoreMotorPolicy(
      scan([finding("a", "present"), ...Array.from({ length: 8 }, (_, i) => finding(`b${i}`, "not_found"))]),
      null,
    );
    assert.equal(thin.score, null);
    assert.equal(motorScoreVerdict(thin), "Not scored");
    assert.equal(motorScoreTone(thin), "unscored");
  });
});

describe("a score is never built only from what was found", () => {
  const five = ["a", "b", "c", "d", "e"].map((id) => finding(id, "present"));

  it("five found and four unknown is no score, not 100", () => {
    const s = scoreMotorPolicy(scan([...five, ...["f", "g", "h", "i"].map((id) => finding(id, "not_found"))]), "Comprehensive");
    assert.equal(s.score, null);
    assert.match(motorScoreCaption(s), /could not check every add-on/);
  });

  it("all of them found is still 100", () => {
    assert.equal(scoreMotorPolicy(scan(five), "Comprehensive").score, 100);
  });

  it("one proven absent is enough to score again", () => {
    const s = scoreMotorPolicy(scan([...five, finding("f", "absent_proven"), finding("g", "not_found")]), "Comprehensive");
    assert.equal(s.score, 88);
  });
});

describe("the headline never says no add-ons when the policy lists other covers", () => {
  const none = [..."abcdefghi"].map((id) => finding(id, "absent_proven"));
  const extra = (n: number) => ({ ...scan(none), otherCovers: Array.from({ length: n }, (_, i) => finding(`x${i}`, "present")) });

  it("names the extra covers instead", () => {
    assert.equal(motorScoreVerdict(scoreMotorPolicy(extra(3), "Package Policy")), "Own damage and 3 extra covers");
    assert.equal(motorScoreVerdict(scoreMotorPolicy(extra(1), "Package Policy")), "Own damage and 1 extra cover");
  });

  it("still says so when there really are none", () => {
    assert.equal(motorScoreVerdict(scoreMotorPolicy(extra(0), "Package Policy")), "Own damage only, no add-ons");
    assert.equal(motorScoreVerdict(scoreMotorPolicy(scan(none), "Package Policy")), "Own damage only, no add-ons");
  });

  it("does not change the score", () => {
    assert.equal(scoreMotorPolicy(extra(3), "Package Policy").score, scoreMotorPolicy(scan(none), "Package Policy").score);
  });
});
