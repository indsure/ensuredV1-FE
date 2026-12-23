/* True when this build includes IndSure Commercial (scripts/corporate-portal.mjs decides). Every mention of it on
   the public site checks this, so a build without the portal never links to a sign-in page that is not there. */
export const COMMERCIAL_ON = import.meta.env.VITE_CORPORATE_PORTAL === "on";
