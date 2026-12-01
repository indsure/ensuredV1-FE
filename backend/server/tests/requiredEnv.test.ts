// Required production settings check (lib/requiredEnv.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REQUIRED_IN_PRODUCTION, checkSettings, reportSettings } from "../lib/requiredEnv";

const full = Object.fromEntries(REQUIRED_IN_PRODUCTION.map((k) => [k, "x"]));
const lines = (r: ReturnType<typeof checkSettings>) => { const out: string[] = []; const ok = reportSettings(r, (l) => out.push(l)); return { ok, out }; };

test("not a production server: nothing is checked, always starts", () => {
  const r = checkSettings({ NODE_ENV: "development", SETTINGS_CHECK: "enforce" });
  assert.equal(r.production, false);
  assert.deepEqual(r.missing, []);
  assert.equal(lines(r).ok, true);
});

test("production with everything set: starts, says so", () => {
  const r = checkSettings({ ...full, NODE_ENV: "production", APP_ENV: "production", SETTINGS_CHECK: "enforce" });
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.problems, []);
  const { ok, out } = lines(r);
  assert.equal(ok, true);
  assert.match(out[0], /all required production settings are set/);
});

test("warn (the default): a missing salt is named and the server still starts", () => {
  const env = { ...full, NODE_ENV: "production", APP_ENV: "production" } as Record<string, string | undefined>;
  delete env.IP_HASH_SALT;
  const r = checkSettings(env);
  assert.deepEqual(r.missing, ["IP_HASH_SALT"]);
  assert.equal(r.enforce, false);
  const { ok, out } = lines(r);
  assert.equal(ok, true);
  assert.ok(out.some((l) => l.includes("MISSING") && l.includes("IP_HASH_SALT")));
});

test("blank counts as missing; enforce refuses to start", () => {
  const r = checkSettings({ ...full, NODE_ENV: "production", APP_ENV: "production", GEMINI_API_KEY: "  ", SETTINGS_CHECK: "Enforce" });
  assert.deepEqual(r.missing, ["GEMINI_API_KEY"]);
  assert.equal(lines(r).ok, false);
});

test("APP_ENV other than production on a production server is reported", () => {
  const r = checkSettings({ ...full, NODE_ENV: "production", APP_ENV: "staging" });
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /APP_ENV is "staging"/);
});

test("the report never prints a value", () => {
  const r = checkSettings({ ...full, NODE_ENV: "production", APP_ENV: "production", DATABASE_URL: "" , SUPABASE_SERVICE_ROLE_KEY: "secret-value-123" });
  assert.ok(!lines(r).out.join("\n").includes("secret-value-123"));
});

test("every required setting is marked 'required in production' in .env.example", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const text = fs.readFileSync(path.resolve(here, "../../../.env.example"), "utf8").split(/\r?\n/);
  for (const name of REQUIRED_IN_PRODUCTION) {
    const i = text.findIndex((l) => l.startsWith(`${name}=`));
    assert.ok(i > 0, `${name} listed`);
    // the note sits in the comment block just above (mail settings share one note for all five)
    const above = text.slice(Math.max(0, i - 6), i).join("\n");
    assert.match(above, /required in production/, `${name} marked required`);
  }
});
