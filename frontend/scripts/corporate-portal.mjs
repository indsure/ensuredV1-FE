// Is IndSure Commercial part of this build? One answer, read by vite.config.ts (the portal, /commercial and
// every mention of it on the public pages) and by scripts/prerender.mjs (their search listing).
//
// It is always built for the local dev server and Vercel preview deployments (beta). Production leaves it out
// until CORPORATE_PORTAL=production is set in Vercel for the Production environment: a word of its own, so "on"
// left over from testing can never publish it.
export const corporatePortal = (command) =>
  process.env.VERCEL_ENV === "production" ? (process.env.CORPORATE_PORTAL === "production" ? "on" : "off")
    : command === "serve" || process.env.VERCEL_ENV === "preview" || process.env.CORPORATE_PORTAL === "on" ? "on" : "off";
