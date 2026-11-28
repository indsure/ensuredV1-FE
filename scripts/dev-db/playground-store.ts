// Prints the portal playground's FAKE demo store as JSON (table name -> rows).
// Run by seed.mjs via tsx. The playground data is all invented (example.com emails,
// placeholder phones) and is shaped like the real tables, so it makes a realistic seed.
import { buildSeed } from "../../frontend/client/src/lib/playground/seed";
import { DEMO_AGENT_ID } from "../../frontend/client/src/lib/playground/mode";

process.stdout.write(JSON.stringify({ demoAgentId: DEMO_AGENT_ID, store: buildSeed() }));
