// Start the backend + frontend against the LOCAL dev database only.
//   npm run db:start   (once, Docker Desktop running)
//   npm run dev        (same as npm run dev:local)
// Refuses to start unless every database / Supabase setting is a loopback address,
// and blanks every paid or outward service (Gemini, Cashfree, mail, WhatsApp, analytics).
// Any .env / .env.local in this folder is ignored (INDSURE_SKIP_DOTENV), so this works in a
// checkout whose .env points at the real database. That one is: npm run dev:against-prod
import { spawn } from "node:child_process";
import path from "node:path";
import { ROOT, localStack, assertNoProd, isLoopback, die } from "./env.mjs";

const s = localStack();

const FRONTEND = "http://127.0.0.1:5412";
const env = {
  // Local database + Supabase (auth, storage)
  DATABASE_URL: s.DB_URL,
  SUPABASE_URL: s.API_URL,
  SUPABASE_ANON_KEY: s.ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: s.SERVICE_ROLE_KEY,
  VITE_DEV_SUPABASE_URL: s.API_URL,
  VITE_DEV_SUPABASE_ANON_KEY: s.ANON_KEY,
  VITE_API_URL: "", // dev server proxies /api to the local backend

  // The backend reads no .env file in this run: only what is set here and in the shell.
  INDSURE_SKIP_DOTENV: "1",
  NODE_ENV: "development",
  APP_ENV: "local",
  PORT: "5000",
  PUBLIC_APP_ORIGIN: FRONTEND,
  PUBLIC_URL: FRONTEND,
  PUBLIC_SITE_URL: FRONTEND,
  CORS_ORIGIN: FRONTEND,

  // Paid / outward services: OFF. Set to empty so the root .env cannot fill them in.
  GEMINI_API_KEY: "",
  WA_LLM_ENABLED: "false",
  WA_BOT_KEY: "",
  CASHFREE_APP_ID: "",
  CASHFREE_SECRET_KEY: "",
  CASHFREE_API_BASE: "",
  PAYMENTS_WEBHOOK_URL: "",
  MAIL_SMTP_HOST: "",
  MAIL_SMTP_USER: "",
  MAIL_SMTP_PASS: "",
  GRIEVANCE_SMTP_HOST: "",
  GRIEVANCE_SMTP_USER: "",
  GRIEVANCE_SMTP_PASS: "",
  AGENT_CONNECT_NOTIFY_EMAIL: "",
  CORP_FEEDBACK_TO: "",
  VITE_MIXPANEL_TOKEN: "",
  BROWSER: "none", // vite.config has server.open; do not pop a browser window

  // "Sold through" (migration 050) is a pilot on the live site. Fake data here, so on for every
  // paid advisor unless the shell says otherwise.
  COMMISSION_PILOT_AGENT_IDS: process.env.COMMISSION_PILOT_AGENT_IDS ?? "*",
  EARNINGS_PILOT_AGENT_IDS: process.env.EARNINGS_PILOT_AGENT_IDS ?? "*",
};

for (const k of ["DATABASE_URL", "SUPABASE_URL", "VITE_DEV_SUPABASE_URL"]) {
  if (!isLoopback(env[k])) die(`${k} is not a local address`);
}
assertNoProd(env, "launcher env");

const full = { ...process.env, ...env };
// Inherited shell vars must not smuggle a hosted address in either.
assertNoProd(
  Object.fromEntries(Object.entries(full).filter(([k]) => /SUPABASE|DATABASE|PG|VITE_|API_URL/.test(k))),
  "shell env",
);

console.log("[dev-db] all database settings point at this laptop:");
console.log(`  database  ${new URL(env.DATABASE_URL).host}`);
console.log(`  supabase  ${env.SUPABASE_URL}`);
console.log("  Gemini, Cashfree, mail, WhatsApp, Mixpanel: off");
console.log(`  open ${FRONTEND}   (local mail inbox: http://127.0.0.1:54324)\n`);

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const opts = { env: full, stdio: "inherit", shell: process.platform === "win32" };
const backend = spawn(npx, ["tsx", "backend/server/index.ts"], { ...opts, cwd: ROOT });
const frontend = spawn(npx, ["vite", "--host", "127.0.0.1", "--port", "5412", "--strictPort"], {
  ...opts,
  cwd: path.join(ROOT, "frontend"),
});

// On Windows the children run under a shell, so .kill() would leave node orphaned
// (holding ports 5000 / 5412). Kill the whole process tree instead.
const killTree = (p) => {
  if (!p.pid || p.exitCode !== null) return;
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore" });
  else p.kill();
};
const stop = () => { killTree(backend); killTree(frontend); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
process.on("exit", stop);
backend.on("exit", (c) => { console.log(`[dev-db] backend exited (${c})`); killTree(frontend); });
frontend.on("exit", (c) => { console.log(`[dev-db] frontend exited (${c})`); killTree(backend); });
