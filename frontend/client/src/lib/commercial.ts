/* True when this build shows the public side of IndSure Commercial (scripts/corporate-portal.mjs decides). Every mention
   of it on the public site checks this. The portal has its own switch, so invited firms can sign in while this is off. */
export const COMMERCIAL_ON = import.meta.env.VITE_COMMERCIAL_PAGES === "on";
