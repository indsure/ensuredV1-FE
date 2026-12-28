// Which parts of IndSure Commercial are in this build? Read by vite.config.ts and scripts/prerender.mjs.
//
//   corporatePortal   the portal itself: /corporate, where invited firms sign in
//   commercialPages   the public side: /commercial and every mention of it on the site and in search listings
//
// The local dev server and Vercel preview deployments (beta) always have both. Production has neither until these
// are set in Vercel for the Production environment. The value is a word of its own, so "on" left over from testing
// can never publish anything.
//   CORPORATE_PORTAL=production    opens the portal, with nothing on the public site pointing to it
//   COMMERCIAL_PAGES=production    also shows the public side; does nothing without the portal
export const corporatePortal = (command) =>
  process.env.VERCEL_ENV === "production" ? (process.env.CORPORATE_PORTAL === "production" ? "on" : "off")
    : command === "serve" || process.env.VERCEL_ENV === "preview" || process.env.CORPORATE_PORTAL === "on" ? "on" : "off";

export const commercialPages = (command) =>
  process.env.VERCEL_ENV === "production" && process.env.COMMERCIAL_PAGES !== "production" ? "off" : corporatePortal(command);
