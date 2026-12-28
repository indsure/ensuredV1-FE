// Which parts of IndSure Commercial are in this build? Read by vite.config.ts and scripts/prerender.mjs.
//
//   corporatePortal   the portal itself: /corporate, where invited firms sign in
//   commercialPages   the public side: /commercial and every mention of it on the site and in search listings
//
// Production, beta (Vercel previews) and the local dev server have both. To close one in a hurry, set it to "off" in
// Vercel and redeploy:
//   CORPORATE_PORTAL=off    closes the portal, and the public side with it
//   COMMERCIAL_PAGES=off    hides only the public side; invited firms can still sign in
// A plain build outside Vercel has neither unless CORPORATE_PORTAL=on.
export const corporatePortal = (command) =>
  process.env.CORPORATE_PORTAL === "off" ? "off"
    : command === "serve" || ["production", "preview"].includes(process.env.VERCEL_ENV) || process.env.CORPORATE_PORTAL === "on" ? "on" : "off";

export const commercialPages = (command) => (process.env.COMMERCIAL_PAGES === "off" ? "off" : corporatePortal(command));
