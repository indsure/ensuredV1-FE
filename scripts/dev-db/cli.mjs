// npm run db:start | db:stop | db:reset   (local stack only; never links to a hosted project)
import { execFileSync } from "node:child_process";
import path from "node:path";
import { ROOT, supabase, die } from "./env.mjs";

const cmd = process.argv[2];
try { execFileSync("docker", ["info"], { stdio: "ignore" }); }
catch { die("Docker Desktop is not running. Open it, wait for 'Engine running', then try again."); }

if (cmd === "start") {
  supabase(["start", "-x", "vector,logflare,imgproxy,supavisor"], { inherit: true });
} else if (cmd === "stop") {
  supabase(["stop"], { inherit: true });
} else if (cmd === "reset") {
  // Rebuild from zero: baseline migrations, then fake seed data.
  supabase(["db", "reset"], { inherit: true });
  execFileSync(process.execPath, [path.join(ROOT, "scripts", "dev-db", "seed.mjs")], { stdio: "inherit" });
} else {
  die("usage: cli.mjs start|stop|reset");
}
