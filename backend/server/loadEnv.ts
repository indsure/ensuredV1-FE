import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load from project root, not from backend/server directory
const rootDir = path.resolve(__dirname, "../..");

// `npm run dev` (scripts/dev-db/launch.mjs) sets INDSURE_SKIP_DOTENV=1 and passes every
// setting itself, pointed at the local database. Skipping the files means a .env in this
// folder that points at the real database can never fill in a setting the launcher left out.
if (process.env.INDSURE_SKIP_DOTENV === "1") {
  console.log('[loadEnv] INDSURE_SKIP_DOTENV=1: not reading .env or .env.local (local database run)');
} else {
  console.log('[loadEnv] Loading environment from:', rootDir);

  // Load .env.local first (dev), fallback to .env (production)
  const localResult = dotenv.config({ path: path.join(rootDir, ".env.local") });
  const envResult = dotenv.config({ path: path.join(rootDir, ".env") });

  console.log('[loadEnv] .env.local loaded:', localResult.parsed ? Object.keys(localResult.parsed).length + ' vars' : 'not found');
  console.log('[loadEnv] .env loaded:', envResult.parsed ? Object.keys(envResult.parsed).length + ' vars' : 'not found');
}

