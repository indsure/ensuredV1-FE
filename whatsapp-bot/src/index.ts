/**
 * IndSure WhatsApp bot (beta). Plan: ../docs/plans/2026-09-25-whatsapp-bot-beta.md
 * Runs as its own pm2 process on the backend box. Needs the backend on BACKEND_URL with the
 * same WA_BOT_KEY set on both sides.
 */
import "dotenv/config";
import fs from "node:fs";
import { BaileysTransport } from "./transport/baileys.js";
import { HttpEngine } from "./engine.js";
import { Bot } from "./core/bot.js";
import { log } from "./log.js";

function need(name: string): string {
  const v = process.env[name];
  if (!v) {
    log.error(`missing env ${name}`);
    process.exit(1);
  }
  return v;
}

if (process.env.WA_BOT_ENABLED !== "true") {
  log.warn("WA_BOT_ENABLED is not true: bot is switched off, exiting");
  process.exit(0);
}

const key = need("WA_BOT_KEY");
if (key.length < 32) {
  log.error("WA_BOT_KEY must be at least 32 characters");
  process.exit(1);
}
const authDir = need("WA_AUTH_DIR");
// Session files are the bot's WhatsApp login. Owner-only, and never inside the repo.
fs.mkdirSync(authDir, { recursive: true, mode: 0o700 });
if (/[\/]IndSure[\/]/i.test(fs.realpathSync(authDir))) {
  log.error("WA_AUTH_DIR must be outside the repository (the repo is public)");
  process.exit(1);
}

const transport = new BaileysTransport({
  authDir,
  onDownTooLong: (ms) => log.error("ALERT whatsapp down", { downForMs: ms }),
  // Reconnecting has not worked for a while: exit, and pm2 starts a clean process.
  onStuck: (ms) => {
    log.error("ALERT whatsapp still down, restarting the bot process", { downForMs: ms });
    process.exit(1);
  },
  restartAfterMs: Number(process.env.WA_RESTART_AFTER_MS) || undefined,
  sendGapMs: Number(process.env.WA_SEND_GAP_MS) || undefined,
  sendJitterMs: Number(process.env.WA_SEND_JITTER_MS) || undefined,
  pairPhone: process.env.WA_PAIR_PHONE,
});
const engine = new HttpEngine(process.env.BACKEND_URL || "http://127.0.0.1:5000", key);
const bot = new Bot({
  transport,
  engine,
  links: { origin: process.env.WA_PUBLIC_ORIGIN || "https://indsure.in" },
  tmpDir: process.env.WA_TMP_DIR || "/tmp/indsure-wa",
  teamLink: process.env.WA_TEAM_LINK || "https://indsure.in/advisors/pricing",
});

transport.onMessage((m) => bot.handle(m));
await transport.start();
await bot.resumeOpenJobs();
// Morning brief: checked every minute, sent Mon-Fri from 9 AM IST (paid plans only).
// WA_MORNING_BRIEF=off stops it without a redeploy of anything else.
if (process.env.WA_MORNING_BRIEF !== "off") {
  setInterval(() => { bot.morningTick().catch((e) => log.error("morning tick failed", { error: e?.message })); }, 60_000);
}
// "A report you shared was just opened": checked every 10 minutes, Mon-Sat 9:30 AM to 8 PM
// IST (paid plans only, same MORNING OFF switch). WA_NUDGES=off stops it.
if (process.env.WA_NUDGES !== "off") {
  setInterval(() => { bot.nudgeTick().catch((e) => log.error("nudge tick failed", { error: e?.message })); }, 10 * 60_000);
}
// "You have a new lead from IndSure": checked every 2 minutes, same hours, advisors and MORNING OFF
// switch. WA_LEAD_ALERTS=off stops it (then change the MORNING ON / OFF replies, which mention it).
if (process.env.WA_LEAD_ALERTS !== "off") {
  setInterval(() => { bot.leadTick().catch((e) => log.error("lead tick failed", { error: e?.message })); }, 2 * 60_000);
}
// Written by the deploy script, so the log says exactly which commit is running.
let version = "dev";
try { version = fs.readFileSync(new URL("../DEPLOYED_VERSION", import.meta.url), "utf8").trim(); } catch {}
log.info("bot started", { version });
