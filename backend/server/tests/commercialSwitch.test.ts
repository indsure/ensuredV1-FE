// IndSure Commercial is open on the main site and on beta. Each part can be closed by its own setting.
import test from "node:test";
import assert from "node:assert/strict";

const file = new URL("../../../frontend/scripts/corporate-portal.mjs", import.meta.url).href;
const NAMES = ["VERCEL_ENV", "CORPORATE_PORTAL", "COMMERCIAL_PAGES"] as const;

async function parts(env: Partial<Record<(typeof NAMES)[number], string>>, command = "build") {
  const { corporatePortal, commercialPages } = await import(file);
  const before = NAMES.map((n) => process.env[n]);
  for (const n of NAMES) { if (env[n] === undefined) delete process.env[n]; else process.env[n] = env[n]; }
  try { return `${corporatePortal(command)} ${commercialPages(command)}`; }
  finally { NAMES.forEach((n, i) => { if (before[i] === undefined) delete process.env[n]; else process.env[n] = before[i]; }); }
}

test("production and beta have both, until one is switched off", async () => {
  for (const VERCEL_ENV of ["production", "preview"]) {
    assert.equal(await parts({ VERCEL_ENV }), "on on");
    assert.equal(await parts({ VERCEL_ENV, COMMERCIAL_PAGES: "off" }), "on off");
    assert.equal(await parts({ VERCEL_ENV, CORPORATE_PORTAL: "off" }), "off off");
  }
});

test("the dev server has both; a plain local build has neither", async () => {
  assert.equal(await parts({}, "serve"), "on on");
  assert.equal(await parts({}), "off off");
  assert.equal(await parts({ CORPORATE_PORTAL: "on" }), "on on");
});
