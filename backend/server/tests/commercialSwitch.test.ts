// The portal and the public Commercial pages have separate switches in production. A mistake here publishes pages early.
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

test("production: portal and public pages open only by their own switch", async () => {
  const VERCEL_ENV = "production";
  assert.equal(await parts({ VERCEL_ENV }), "off off");
  assert.equal(await parts({ VERCEL_ENV, CORPORATE_PORTAL: "on", COMMERCIAL_PAGES: "on" }), "off off");
  assert.equal(await parts({ VERCEL_ENV, CORPORATE_PORTAL: "production" }), "on off");
  assert.equal(await parts({ VERCEL_ENV, CORPORATE_PORTAL: "production", COMMERCIAL_PAGES: "on" }), "on off");
  assert.equal(await parts({ VERCEL_ENV, COMMERCIAL_PAGES: "production" }), "off off");
  assert.equal(await parts({ VERCEL_ENV, CORPORATE_PORTAL: "production", COMMERCIAL_PAGES: "production" }), "on on");
});

test("beta and the dev server have both; a plain local build has neither", async () => {
  assert.equal(await parts({ VERCEL_ENV: "preview" }), "on on");
  assert.equal(await parts({}, "serve"), "on on");
  assert.equal(await parts({}), "off off");
});
