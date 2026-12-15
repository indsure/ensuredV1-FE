/**
 * Insurers we have written at least one plan guide for (/insurance).
 * Shown as plain names on /policychecker (GuideInsurerStrip).
 *
 * Kept as a short list so the landing page does not pull in 37 pages of
 * guide text. scripts/prerender.mjs fails the build if this list and the
 * insurers in data/insurance-pages.ts ever differ, so the strip cannot name
 * an insurer we have no guide for, or miss one we do.
 *
 * Order: the four with the most guides first, then A to Z.
 */
export const GUIDE_INSURERS: readonly string[] = [
  "Star Health",
  "HDFC ERGO",
  "Niva Bupa",
  "Care Health",
  "Aditya Birla Health",
  "Bajaj General",
  "Cholamandalam MS",
  "IFFCO Tokio",
  "IndusInd General",
  "Navi",
  "New India Assurance",
  "Oriental Insurance",
  "Raheja QBE",
  "Royal Sundaram",
  "SBI General",
  "Tata AIG",
  "Zuno",
];
