// Runs the commercial portal's browser tests: node frontend/tests/corporate/run.mjs [name ...]
// Made-up records only. It starts its own copy of the site on port 5512 and a throwaway backend on 5540, and never
// reads the records kept on this computer (their server refuses this port) or any online ones.
import { spawn } from "node:child_process"; import path from "node:path"; import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)), URL_ = "http://localhost:5512/corporate?demo";
const TESTS = ["demo", "signed-in", "bulk", "deletes", "draft-year"], pick = process.argv.slice(2), up = () => fetch(URL_).then((r) => r.ok, () => false);
let site = null;
if (!(await up())) {
  site = spawn(process.execPath, [path.join(here, "../../node_modules/vite/bin/vite.js"), "--port", "5512", "--strictPort", "--host", "localhost"], { cwd: path.join(here, "../.."), env: { ...process.env, BROWSER: "none" }, stdio: "ignore" });
  for (let i = 0; i < 60 && !(await up()); i++) await new Promise((r) => setTimeout(r, 1000));
}
const one = (name) => new Promise((done) => {
  const t0 = Date.now(), p = spawn(process.execPath, ["--no-warnings", `${name}.mjs`], { cwd: here, env: { ...process.env, APP_URL: URL_ } }), stop = setTimeout(() => p.kill(), 300000); let out = "";
  p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
  p.on("close", (code) => { clearTimeout(stop); const lines = out.split("\n"), pass = lines.filter((l) => l.startsWith("PASS")).length, bad = lines.filter((l) => l.startsWith("FAIL"));
    const ok = !code && !bad.length && pass > 0; console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${pass} checks passed, ${bad.length} failed, ${Math.round((Date.now() - t0) / 1000)}s`);
    if (!ok) console.log(bad.length ? bad.join("\n") : out.slice(-2500)); done(ok); });
});
// The first page load builds the site, so it is done once before the tests share it.
await one("draft-year").then((ok) => ok || one("draft-year"));
const list = (pick.length ? pick : TESTS).slice(), results = [];
await Promise.all([0, 1, 2].map(async () => { while (list.length) results.push(await one(list.shift())); }));
site?.kill(); process.exit(results.every(Boolean) ? 0 : 1);
