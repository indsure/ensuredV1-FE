/**
 * Settings a production server must have (infra plan, Phase 2 step 6).
 *
 * Without these, production misbehaves quietly: a missing salt falls back to a hardcoded one,
 * missing mail settings mean no email, and so on. On a production server (NODE_ENV=production)
 * the check runs at startup and logs what is missing.
 *
 * SETTINGS_CHECK decides what happens then:
 *   warn (default)  log a warning and start anyway. Used first, to read the warnings on the
 *                   live server before anything can stop it.
 *   enforce         refuse to start, so a broken settings file is caught at deploy time.
 *
 * Keep REQUIRED_IN_PRODUCTION in step with the "required in production" notes in .env.example.
 */

export const REQUIRED_IN_PRODUCTION = [
  "APP_ENV",
  "CORS_ORIGIN",
  "PUBLIC_APP_ORIGIN",
  "PUBLIC_URL",
  "DATABASE_URL",
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "IP_HASH_SALT",
  "USAGE_HASH_SALT",
  "GEMINI_API_KEY",
  "MAIL_SMTP_HOST",
  "MAIL_SMTP_PORT",
  "MAIL_SMTP_USER",
  "MAIL_SMTP_PASS",
  "MAIL_FROM",
  "CASHFREE_APP_ID",
  "CASHFREE_SECRET_KEY",
  "CASHFREE_ENV",
  "PAYMENTS_WEBHOOK_URL",
  "WA_BOT_KEY",
] as const;

export interface SettingsReport {
  /** True when this process is a production server and the check applies. */
  production: boolean;
  /** Names of required settings that are unset or blank. Never values. */
  missing: string[];
  /** Other problems worth fixing, in plain words. */
  problems: string[];
  enforce: boolean;
}

type Env = Record<string, string | undefined>;

export function checkSettings(env: Env = process.env): SettingsReport {
  const production = env.NODE_ENV === "production";
  const enforce = (env.SETTINGS_CHECK || "warn").trim().toLowerCase() === "enforce";
  if (!production) return { production, missing: [], problems: [], enforce };

  const missing = REQUIRED_IN_PRODUCTION.filter((k) => !(env[k] || "").trim());
  const problems: string[] = [];
  const appEnv = (env.APP_ENV || "").trim();
  if (appEnv && appEnv !== "production") {
    problems.push(`APP_ENV is "${appEnv}" on a production server; set it to "production"`);
  }
  return { production, missing, problems, enforce };
}

/**
 * Run at startup. Returns false when the server must not start (enforce mode with a gap).
 * Logs names only, never values.
 */
export function reportSettings(
  report: SettingsReport,
  write: (line: string) => void = (l) => console.warn(l),
): boolean {
  if (!report.production) return true;
  const gaps = report.missing.length + report.problems.length;
  if (!gaps) {
    write("[settings] all required production settings are set");
    return true;
  }
  if (report.missing.length) write(`[settings] MISSING required production settings: ${report.missing.join(", ")}`);
  for (const p of report.problems) write(`[settings] ${p}`);
  if (report.enforce) {
    write("[settings] SETTINGS_CHECK=enforce: refusing to start. Add the settings above to the server's .env.");
    return false;
  }
  write("[settings] SETTINGS_CHECK=warn: starting anyway. Fix these, then set SETTINGS_CHECK=enforce.");
  return true;
}
