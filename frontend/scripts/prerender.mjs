// Browser-free prerender for the IndSure SPA.
//
// Why: the app is client-rendered (createRoot). Without this step every route
// serves the same homepage <head> and an empty <div id="root"> to any crawler
// that does not run JavaScript (GPTBot, PerplexityBot, ClaudeBot, and Google's
// first pass). This script rewrites dist/<route>/index.html with per-page
// title/description/canonical/OG tags, page-specific JSON-LD, and real body
// content baked into #root inside a <noscript>, so a crawler reads it and a
// browser never paints it. Because the app uses createRoot (not hydrateRoot),
// React simply replaces #root on mount, so there is no hydration mismatch.
//
// It runs as `postbuild`, after `vite build`, and uses only Node + esbuild
// (already a Vite dependency). No headless browser, so it is safe in CI/Vercel.

import { build } from "esbuild";
import { readFile, writeFile, mkdir, rm, readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { commercialPages } from "./corporate-portal.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const DIST = join(ROOT, "dist");
const SITE = "https://indsure.in";
// /commercial is listed only in a build that shows the public side of IndSure Commercial.
const COMMERCIAL_ON = commercialPages("build") === "on";

// English UI strings, for JSON-LD that must match on-screen text (FAQPage).
// A missing key throws: a schema built from a key name would be wrong, not empty.
let EN_STRINGS = null;
function enText(key) {
  EN_STRINGS ??= JSON.parse(readFileSync(join(__dirname, "../client/src/i18n/locales/en.json"), "utf8"));
  const v = key.split(".").reduce((o, k) => (o == null ? o : o[k]), EN_STRINGS);
  if (typeof v !== "string") throw new Error(`[prerender] missing en string for FAQ key ${key}`);
  return v;
}
// Canonical URLs/JSON-LD always point at production (SITE) so the beta preview
// never competes with prod for indexing. Social-preview images are the one
// exception: they must be absolute, so on Vercel *preview* builds we serve them
// from the beta host, otherwise the beta pages would reference prod's images
// (which still hold the old artwork until this ships to production).
const IMAGE_HOST =
  process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production"
    ? "https://beta.indsure.in"
    : SITE;

// ---------------------------------------------------------------------------
// Load blog data (TS with lucide imports) by bundling it for Node with esbuild.
// ---------------------------------------------------------------------------
async function loadBlogData() {
  const entry = join(__dirname, ".blog-entry.mjs");
  await writeFile(
    entry,
    [
      `export { blogPosts } from "../client/src/pages/blog/blog-data.ts";`,
      `export { POST_SLUGS, slugFor } from "../client/src/pages/blog/slugs.ts";`,
      `export { FOUNDERS, authorForId, displayName } from "../client/src/data/team.ts";`,
      `export { CLAUSE_LIBRARY } from "../client/src/data/clause-library.ts";`,
      `export { PAGE_SEO, clauseTitle, blogTitle, blogDescription, metaDescription, TITLE_MAX } from "../client/src/data/seo-pages.ts";`,
      `export { DOC_PAGES, DOC_SECTIONS, docPath } from "../client/src/docs/content.ts";`,
      `export { INSURANCE_PAGES, INSURANCE_HUB } from "../client/src/data/insurance-pages.ts";`,
      `export { GUIDE_INSURERS } from "../client/src/data/guide-insurers.ts";`,
      `export { PAGE_FAQS } from "../client/src/data/page-faqs.ts";`,
    ].join("\n"),
  );
  const outfile = join(__dirname, ".blog-bundle.mjs");
  await build({
    entryPoints: [entry],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
    logLevel: "silent",
    loader: { ".css": "empty", ".png": "empty", ".jpg": "empty", ".svg": "empty" },
  });
  const mod = await import(pathToFileURL(outfile).href + `?t=${Date.now()}`);
  await rm(entry, { force: true });
  await rm(outfile, { force: true });
  return mod;
}

// ---------------------------------------------------------------------------
// Small HTML helpers
// ---------------------------------------------------------------------------
const escAttr = (s = "") =>
  String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escText = (s = "") =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function applyHead(
  template,
  { title, description, canonical, ogType = "website", image = "/opengraph.jpg", imageAlt, noindex = false },
) {
  let html = template;
  html = html.replace(
    /(<meta name="robots" content=")[\s\S]*?("\s*\/>)/,
    `$1${noindex ? "noindex, follow" : "index, follow"}$2`,
  );
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${escText(title)}</title>`);
  // description / og:description / twitter:description
  html = html.replace(
    /(<meta name="description"\s+content=")[\s\S]*?("\s*\/>)/,
    `$1${escAttr(description)}$2`,
  );
  html = html.replace(
    /(<meta property="og:description"\s+content=")[\s\S]*?("\s*\/>)/,
    `$1${escAttr(description)}$2`,
  );
  html = html.replace(
    /(<meta name="twitter:description"\s+content=")[\s\S]*?("\s*\/>)/,
    `$1${escAttr(description)}$2`,
  );
  // titles
  html = html.replace(
    /(<meta property="og:title" content=")[\s\S]*?("\s*\/>)/,
    `$1${escAttr(title)}$2`,
  );
  html = html.replace(
    /(<meta name="twitter:title" content=")[\s\S]*?("\s*\/>)/,
    `$1${escAttr(title)}$2`,
  );
  // urls
  html = html.replace(
    /(<meta property="og:url" content=")[\s\S]*?("\s*\/>)/,
    `$1${escAttr(canonical || `${SITE}/`)}$2`,
  );
  html = html.replace(
    /(<meta name="twitter:url" content=")[\s\S]*?("\s*\/>)/,
    `$1${escAttr(canonical || `${SITE}/`)}$2`,
  );
  html = html.replace(/(<meta property="og:type" content=")[\s\S]*?("\s*\/>)/, `$1${ogType}$2`);
  // og:image / twitter:image (per-route social preview). Always rewritten so
  // every page resolves its image from IMAGE_HOST (prod, or beta on preview
  // builds); routes that set no `image` fall back to the general brand image.
  const imageUrl = image.startsWith("http") ? image : IMAGE_HOST + image;
  html = html.replace(
    /(<meta property="og:image" content=")[\s\S]*?("\s*\/>)/,
    `$1${escAttr(imageUrl)}$2`,
  );
  html = html.replace(
    /(<meta name="twitter:image" content=")[\s\S]*?("\s*\/>)/,
    `$1${escAttr(imageUrl)}$2`,
  );
  if (imageAlt) {
    html = html.replace(
      /(<meta property="og:image:alt" content=")[\s\S]*?("\s*\/>)/,
      `$1${escAttr(imageAlt)}$2`,
    );
    html = html.replace(
      /(<meta name="twitter:image:alt" content=")[\s\S]*?("\s*\/>)/,
      `$1${escAttr(imageAlt)}$2`,
    );
  }
  // canonical link (none at all for the 404 and app shells: a page that is not
  // a page has nothing to be canonical to)
  html = html.replace(
    /(<link rel="canonical" href=")[\s\S]*?("\s*\/>)/,
    canonical ? `$1${escAttr(canonical)}$2` : "",
  );
  return html;
}

function injectJsonLd(html, blocks) {
  if (!blocks.length) return html;
  const scripts = blocks
    // The id matches the one SchemaMarkup (components/SEO.tsx) gives the same
    // type, so when React mounts it replaces this block instead of adding a
    // second copy. Search Console saw Article, FAQPage and friends twice.
    .map(
      (b) =>
        `<script type="application/ld+json" id="schema-${String(b["@type"]).toLowerCase()}">${JSON.stringify(b)}</script>`,
    )
    .join("\n  ");
  return html.replace("</head>", `  ${scripts}\n</head>`);
}

// The seed is for crawlers that do not run JavaScript. Browsers do run it, but
// not instantly: the markup carries no classes, so for the ~90ms between first
// paint and createRoot replacing #root, a real visitor sees an unstyled <h1>
// and paragraph fill the screen. <noscript> keeps the markup in the document
// for the crawlers that need it and renders nothing for everyone else.
//
// The exception is a page in SSR_ROUTES: it gets the real React render instead
// (see renderApp below), painted as soon as the HTML and CSS arrive, and
// main.tsx hydrates it rather than replacing it.
function injectBody(html, bodyHtml, currentPath) {
  const rendered = currentPath !== undefined ? SSR_HTML.get(currentPath) : undefined;
  if (rendered !== undefined) {
    return loadAppAfterPaint(
      html.replace(/<div id="root">[\s\S]*?<\/div>/, () => `<div id="root" data-prerendered>${rendered}</div>`),
    );
  }
  if (currentPath !== undefined) bodyHtml += navHtml(currentPath);
  return html.replace(
    /<div id="root">[\s\S]*?<\/div>/,
    `<div id="root"><noscript>${bodyHtml}</noscript></div>`,
  );
}

// ---------------------------------------------------------------------------
// Site navigation seed.
//
// Two separate holes this plugs. The seed below used to carry an <h1> and one
// paragraph and nothing else, so a crawler that does not run JS read every
// page as an orphan with no outbound links at all. And the header's Tools
// menu is a Radix dropdown, whose links live in a portal that is not mounted
// until a human opens it, so /calculator, /compare, /policychecker and
// /find-provider were reachable only from the footer.
//
// These are the pages we want treated as the site's primary entry points,
// with the anchor text we want them labelled by. The first seven match the
// ItemList in client/index.html, in the same order.
const SITE_NAV = [
  { name: "Health policy checker", url: "/policychecker" },
  { name: "How it works", url: "/how-it-works" },
  { name: "Cover calculator", url: "/calculator" },
  { name: "Compare policies", url: "/compare" },
  { name: "Pricing", url: "/pricing" },
  { name: "Clause library", url: "/learn" },
  { name: "Health plans explained", url: "/insurance" },
  { name: "Advisor Portal", url: "/agent" },
  ...(COMMERCIAL_ON ? [{ name: "IndSure Commercial", url: "/commercial" }] : []),
  { name: "Your insurance portfolio", url: "/start" },
  { name: "Network hospital finder", url: "/find-provider" },
];

// Rendered into every prerendered page's seed, minus a self-link.
function navHtml(currentPath) {
  const items = SITE_NAV.filter((x) => x.url !== currentPath)
    .map((x) => `<li><a href="${x.url}">${escText(x.name)}</a></li>`)
    .join("");
  return `<nav aria-label="Site"><h2>IndSure</h2><ul>${items}</ul></nav>`;
}

// BreadcrumbList JSON-LD from [{name, url}] items.
function breadcrumbLd(items) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      item: it.url,
    })),
  };
}

async function writeRoute(path, html) {
  const outPath =
    path === "/" ? join(DIST, "index.html") : join(DIST, path.replace(/^\//, ""), "index.html");
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, html);
}

// ---------------------------------------------------------------------------
// Static marketing / product routes
//
// Title and description come from PAGE_SEO (client/src/data/seo-pages.ts), the
// same table the pages hand to useSEO, so the raw HTML and the rendered page
// can no longer disagree. `src` is the page's source, used for sitemap lastmod.
// ---------------------------------------------------------------------------
const STATIC_ROUTES = [
  {
    path: "/",
    src: ["pages/home.tsx"],
    h1: "Your family's insurance, explained in one place",
    intro:
      "IndSure reads your Indian health, term life, or motor insurance policy PDF and explains what it actually covers: room-rent cap, co-pay, sub-limits, waiting periods, and the gaps that cost people money at claim time. Free, private, and with no sales calls.",
  },
  {
    path: "/how-it-works",
    src: ["pages/how-it-works.tsx"],
    h1: "How IndSure works",
    intro:
      "Upload your policy PDF, and IndSure reads it clause by clause, extracts the terms that matter, and shows you a plain-language verdict on your coverage, limits, and gaps.",
  },
  {
    path: "/policychecker",
    src: ["pages/policychecker.tsx", "components/PolicyCheckerLanding.tsx"],
    h1: "Health insurance policy checker",
    intro:
      "Upload a health or mediclaim policy and IndSure shows your room-rent cap, co-pay, sub-limits, pre-existing-disease waiting periods, and the coverage gaps that matter, in plain language.",
  },
  {
    path: "/life",
    src: ["pages/life.tsx"],
    h1: "Life and term insurance policy checker",
    intro:
      "Upload a life or term insurance policy and IndSure reads your sum assured, premium, due dates, maturity and nominee into one clear table.",
  },
  {
    path: "/term",
    src: ["pages/term.tsx"],
    h1: "Term life insurance policy checker",
    intro:
      "Upload a term life policy and IndSure reads your sum assured, premium, due dates, cover end date and nominee into one clear table.",
  },
  {
    path: "/vehicle",
    src: ["pages/vehicle.tsx"],
    h1: "Vehicle insurance policy checker",
    intro:
      "Upload a car or bike policy and IndSure shows whether you are third-party or comprehensive, your IDV, No Claim Bonus and add-ons, with a cover score out of 100.",
  },
  {
    path: "/compare",
    src: ["pages/compare/catalog-compare.tsx"],
    h1: "Compare health insurance policies, clause by clause",
    intro:
      "Put up to four health plans side by side and IndSure compares them wording to wording, so you can see the real differences in room limits, waiting periods, co-pay and exclusions.",
  },
  {
    path: "/pricing",
    src: ["pages/pricing.tsx"],
    h1: "IndSure pricing",
    intro:
      "The free plan does not expire: one health policy checked in plain language and one of each other type stored, with renewal reminders and PDF reports. The Personal plan is ₹99 a month or ₹999 a year, and covers 4 health policy checks a year, room for 12 more term life and vehicle policies, and replies from our team within 2 working days. IndSure earns zero commissions and never sells your data as a lead.",
  },
  {
    path: "/start",
    src: ["pages/start.tsx"],
    h1: "Start your insurance portfolio",
    intro:
      "Add your policy, and IndSure reads the wording (room rent limits, co-pay, sub-limits and waiting periods) in plain language. Every policy sits in one portfolio with a reminder 30 days before anything expires. One policy of each type is free forever, with no card needed. IndSure earns no commission from any insurer.",
  },
  {
    path: "/advisors/pricing",
    src: ["pages/advisors-pricing.tsx"],
    h1: "IndSure pricing for advisors",
    intro:
      "Your daily tools (leads, renewals, the cover calculator and WhatsApp drafts) are free forever. The Agent plan is ₹1,499 a month or ₹14,990 a year and adds 12 policy checks every month. IndSure takes no commission on anything you sell.",
  },
  {
    path: "/advisors/features",
    src: ["pages/advisors-guide.tsx", "lib/advisorGuide.ts", "components/advisor-guide/FeatureGrid.tsx"],
    h1: "Everything the IndSure advisor portal does",
    intro:
      "One place for your customers, their policies and your follow-ups: customers and leads, renewal reminders on WhatsApp, policy checks in plain language, plan comparison, the cover calculator, a claims desk and your own advisor website.",
  },
  {
    path: "/advisors/how-to-use",
    src: ["pages/advisors-guide.tsx", "lib/advisorGuide.ts", "components/advisor-guide/HowToGuides.tsx"],
    h1: "How to use the IndSure advisor portal",
    intro:
      "Short, step-by-step guides for the jobs advisors do every day: checking a customer's policy, sharing the report, comparing plans, following up leads, sending renewal reminders and setting up your own website.",
  },
  {
    path: "/blog",
    src: ["pages/blog.tsx"],
    h1: "IndSure insurance guides",
    intro:
      "Plain-language guides to Indian insurance, covering health, term life, and motor: room-rent caps, co-pay, waiting periods, IDV, No Claim Bonus, and the concepts that decide your claim.",
  },
  {
    path: "/why-indsure",
    src: ["pages/why-indsure.tsx"],
    h1: "Why IndSure",
    intro:
      "IndSure earns zero commissions and sells zero leads. We decode your policy so you understand your cover, with no cold calls and no pressure to buy.",
  },
  {
    path: "/agent",
    src: ["pages/agent/Landing.tsx"],
    h1: "The CRM built for insurance advisors",
    intro:
      "IndSure gives insurance advisors one simple dashboard to manage clients, track every renewal, and decode any policy for their customers in plain language. Built for how Indian agents actually work.",
    image: "/opengraph-agent.jpg",
    imageAlt: "IndSure for advisors: the CRM built for insurance agents.",
  },
  ...(COMMERCIAL_ON
    ? [{
        path: "/commercial",
        src: ["pages/commercial.tsx", "components/commercial/parts.tsx", "components/commercial/copy.ts"],
        h1: "IndSure Commercial",
        intro:
          "IndSure Commercial is for firms that insure businesses. Fire, marine, engineering, liability, group health and motor policies sit in one register that operations and accounts share, with renewals, endorsements, premium, brokerage and the IRDAI premium register. IndSure sets it up with each firm.",
        image: "/opengraph-commercial.jpg",
        imageAlt: "IndSure Commercial: every business policy your firm handles, in one register.",
      }]
    : []),
  {
    path: "/calculator",
    src: ["pages/calculator.tsx", "components/CalculatorLanding.tsx"],
    h1: "Health insurance calculator",
    intro:
      "How much health cover your family actually needs, worked out from hospital costs in your city, your ages and your obligations. It takes two to three minutes, asks for no policy upload and no medical history, and there is nothing to buy at the end of it.",
  },
  {
    path: "/find-provider",
    src: ["pages/hospitals.tsx"],
    h1: "Cashless network hospital finder",
    intro:
      "A policy is only cashless at hospitals the insurer has a tie-up with. Check which insurers actually cover your area before you buy, not after a claim.",
  },
  {
    path: "/team",
    src: ["pages/team.tsx"],
    h1: "Three people, one fine-print problem",
    intro:
      "IndSure is built by a small team that got tired of watching people find out what their policy actually covers only after a claim gets rejected.",
  },
  {
    path: "/help",
    src: ["pages/help.tsx"],
    h1: "Help and support",
    intro: "Find answers to common questions or get in touch with our support team.",
  },
  {
    path: "/mission",
    src: ["pages/mission.tsx"],
    h1: "Why IndSure?",
    intro:
      "Insurance was designed to protect you. Somewhere along the way, it became about confusing you.",
  },
  {
    path: "/vision",
    src: ["pages/vision.tsx"],
    h1: "Our vision",
    intro:
      "A future where insurance decisions are made with complete clarity, where every policyholder understands exactly what they are buying and how it protects them.",
  },

  // noindex (PAGE_SEO marks them). Prerendered anyway so the raw HTML carries
  // their own title, a self-canonical and the noindex. Before this the legal
  // pages served the HOMEPAGE head, canonical and all, to any crawler.
  { path: "/privacy-policy", h1: "Privacy Policy" },
  { path: "/terms", h1: "Terms of Service" },
  { path: "/cookie-policy", h1: "Cookie Policy" },
  { path: "/grievance", h1: "Grievance Officer" },
  { path: "/refunds", h1: "Refund and Cancellation Policy" },
  {
    path: "/signup",
    h1: "Create your free IndSure account",
    image: "/opengraph-signup.jpg",
    imageAlt: "IndSure: all your insurance policies, organised in one clear place.",
  },
  { path: "/login", h1: "Sign in to IndSure" },
  { path: "/agent/login", h1: "Advisor sign in" },
  { path: "/agent/signup", h1: "Create your advisor account" },
];

// ---------------------------------------------------------------------------
// Build-time checks on the SEO table. A failure stops the build, so a title
// that grows past what Google shows, or a description that drops the brand
// name, never reaches production. (The brand check is the one that matters:
// without "IndSure" in the description, Google quotes whatever other line on
// the page names the brand, which is how the footer tagline became a sitelink.)
// ---------------------------------------------------------------------------
function checkPageSeo(PAGE_SEO) {
  const problems = [];
  for (const r of STATIC_ROUTES) {
    if (!PAGE_SEO[r.path]) problems.push(`${r.path}: no PAGE_SEO entry`);
  }
  for (const [path, p] of Object.entries(PAGE_SEO)) {
    if (!STATIC_ROUTES.some((r) => r.path === path) && path !== "/learn") {
      problems.push(`${path}: in PAGE_SEO but not prerendered`);
    }
    if (p.noindex) continue;
    if (p.title.length > 60) problems.push(`${path}: title is ${p.title.length} chars (max 60)`);
    if (p.description.length > 160)
      problems.push(`${path}: description is ${p.description.length} chars (max 160)`);
    if (!p.description.includes("IndSure")) problems.push(`${path}: description never says IndSure`);
  }
  if (problems.length) {
    console.error("[prerender] PAGE_SEO problems:\n  " + problems.join("\n  "));
    process.exit(1);
  }
}

// Last commit date (YYYY-MM-DD) touching any of `files`, or null when git has
// no answer (no .git in the build, or a shallow clone that never saw the file).
// A missing lastmod is honest; stamping every URL with the build date, as the
// sitemap used to, told Google that all 125 pages changed on every deploy.
// Vercel builds from a shallow clone, where `git log -- file` for a file not
// touched in the fetched window returns the OLDEST fetched commit's date: a
// made-up date that moves every deploy. So a shallow clone means no dates.
let shallow;
function gitDate(files) {
  if (!files?.length) return null;
  try {
    shallow ??=
      execFileSync("git", ["rev-parse", "--is-shallow-repository"], {
        cwd: ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() !== "false";
    if (shallow) return null;
    const out = execFileSync("git", ["log", "-1", "--format=%cs", "--", ...files], {
      cwd: join(ROOT, "client", "src"),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(out) ? out : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Build
// Body text is Inter 400, so the browser should not wait for the CSS to find
// it. Vite gives the file a content hash, so the tag is written here, after the
// build, rather than in index.html. Every page below is built from this
// template, so they all get it. A missing file fails the build: a stale
// preload of a font nobody uses is wasted bandwidth on every page view.
// Playfair Display 700 is preloaded too: it sets the hero heading on every
// prerendered page, the heading is the largest paint, and without the hint the
// browser only finds the font after the CSS has downloaded and parsed.
const PRELOAD_FONTS = [/^inter-latin-400-normal-[\w-]+\.woff2$/, /^playfair-display-latin-700-normal-[\w-]+\.woff2$/];

function withFontPreload(html, assetFiles) {
  const tags = PRELOAD_FONTS.map((pattern) => {
    const font = assetFiles.find((f) => pattern.test(f));
    if (!font) throw new Error(`[prerender] no font in dist/assets matches ${pattern}; fix the preload`);
    return `<link rel="preload" href="/assets/${font}" as="font" type="font/woff2" crossorigin />`;
  });
  return html.replace("</title>", `</title>\n  ${tags.join("\n  ")}`);
}

// A prerendered page is complete without JavaScript, so its app bundle starts
// loading only after the first frame has painted. With the usual
// <script type="module"> (plus modulepreloads) in <head>, the bundle often
// arrived and ran before the browser had painted the HTML, holding the first
// paint back on slow phones, and PageSpeed scores flipped between ~82 and ~95
// depending on which happened first. The vendor chunks are fetched by the
// entry's own imports instead of being preloaded.
//
// A visible tab waits for the browser's own first-contentful-paint entry, which
// is reported once the paint has really reached the screen. Waiting for the
// next animation frame was not enough: the frame starts long before it appears
// on a slow phone (rasterising the first frame can take over a second without
// a GPU), and the JavaScript then still landed ahead of the paint. Browsers
// without paint timing fall back to the next frame. A tab opened in the
// background never paints, so it loads the app when shown, or after 1 s. The
// 3 s timer is a last resort if no paint is ever reported.
//
// The prerendered HTML is English. A visitor who chose Hindi would see it for a
// moment before the app swapped in Hindi, so for them the page stays hidden
// (as every page did before prerendering), <html lang> says "hi", and the app
// loads at once instead of waiting for a paint. main.tsx removes "hi-pending"
// once React has rendered; the 4 s timer shows the English page if the app
// never loads at all.
function loadAppAfterPaint(html) {
  const entry = html.match(/<script type="module" crossorigin src="([^"]+)"><\/script>/);
  if (!entry) throw new Error("[prerender] entry <script type=module> not found; fix loadAppAfterPaint");
  const hindi =
    `<style>.hi-pending #root{visibility:hidden}</style>` +
    `<script>try{if(localStorage.getItem("indsure_lang")==="hi"){var h=document.documentElement;h.lang="hi";` +
    `h.classList.add("hi-pending");setTimeout(function(){h.classList.remove("hi-pending")},4000)}}catch(e){}</script>`;
  const loader =
    hindi +
    `<script>(function(){var d=false;function go(){if(d)return;d=true;` +
    `var s=document.createElement("script");s.type="module";s.crossOrigin="";s.src=${JSON.stringify(entry[1])};` +
    `document.head.appendChild(s)}` +
    `if(document.documentElement.classList.contains("hi-pending")){go();return}` +
    `if(document.visibilityState==="hidden"){document.addEventListener("visibilitychange",go,{once:true});setTimeout(go,1000);return}` +
    `setTimeout(go,3000);` +
    `try{new PerformanceObserver(function(l){if(l.getEntriesByName("first-contentful-paint").length)setTimeout(go,0)})` +
    `.observe({type:"paint",buffered:true})}catch(e){requestAnimationFrame(function(){setTimeout(go,0)})}})()</script>`;
  return html.replace(entry[0], loader).replace(/\s*<link rel="modulepreload"[^>]*>/g, "");
}

// ---------------------------------------------------------------------------
// Real HTML for the main public pages.
//
// `npm run build` also produces an SSR bundle (client/src/entry-server.tsx ->
// dist-ssr/). Each route below is rendered through it with React's static
// prerender, which waits for every lazy chunk, so the page is complete: header,
// hero, body, footer. Before this, every page reached the browser as an empty
// #root and painted nothing until the JavaScript had downloaded and run.
//
// A route that fails to render falls back to the <noscript> seed with a loud
// warning rather than failing the deploy: the site still works, it is just
// slower to paint.
// ---------------------------------------------------------------------------
const SSR_ROUTES = ["/", "/how-it-works", "/pricing", "/policychecker", "/compare", "/calculator", "/learn", "/agent", ...(COMMERCIAL_ON ? ["/commercial"] : [])];
const SSR_HTML = new Map();

async function renderApp() {
  const entry = join(ROOT, "dist-ssr", "entry-server.js");
  if (!existsSync(entry)) {
    console.warn("[prerender] WARNING: dist-ssr/entry-server.js missing, pages ship without real HTML. Run `npm run build`.");
    return;
  }
  const require = createRequire(join(ROOT, "package.json"));
  const { createElement } = require("react");
  const { prerenderToNodeStream } = require("react-dom/static");
  const { AppForPath } = await import(pathToFileURL(entry).href);
  for (const path of SSR_ROUTES) {
    const errors = [];
    try {
      const { prelude } = await prerenderToNodeStream(createElement(AppForPath, { path }), {
        onError: (err) => void errors.push(err),
      });
      let html = "";
      for await (const chunk of prelude) html += chunk;
      if (errors.length) throw errors[0];
      if (!/<h1[\s>]/.test(html)) throw new Error("rendered without an <h1>");
      SSR_HTML.set(path, html);
    } catch (err) {
      console.warn(`[prerender] WARNING: ${path} could not be rendered, falling back to the noscript seed: ${err?.message ?? err}`);
    }
  }
}

// ---------------------------------------------------------------------------
async function main() {
  if (!existsSync(DIST)) {
    console.error("[prerender] dist/ not found. Run `vite build` first.");
    process.exit(1);
  }
  const template = withFontPreload(await readFile(join(DIST, "index.html"), "utf8"), await readdir(join(DIST, "assets")));

  const {
    blogPosts,
    INSURANCE_PAGES,
    INSURANCE_HUB,
    GUIDE_INSURERS,
    PAGE_FAQS,
    slugFor,
    POST_SLUGS,
    FOUNDERS,
    authorForId,
    displayName,
    CLAUSE_LIBRARY,
    PAGE_SEO,
    clauseTitle,
    blogTitle,
    blogDescription,
    metaDescription,
    TITLE_MAX,
    DOC_PAGES,
    DOC_SECTIONS,
    docPath,
  } = await loadBlogData();
  if (!COMMERCIAL_ON) delete PAGE_SEO["/commercial"];
  checkPageSeo(PAGE_SEO);
  checkGuideInsurers(GUIDE_INSURERS, INSURANCE_PAGES);
  await renderApp();

  // Shells for everything that is not a prerendered page. Written first, from
  // the pristine template, before "/" overwrites dist/index.html.
  //
  // app-shell.html: vercel.json rewrites the app's own routes (dashboards,
  // reports, password reset...) here. They used to get the homepage's head,
  // canonical included, so each one told Google it was the homepage.
  //
  // 404.html: Vercel serves it with a real 404 status for any path that is
  // neither a file nor one of those rewrites. Before, every unknown URL
  // answered 200 with the homepage (a soft 404).
  const shell = (title) =>
    applyHead(template, {
      title,
      description: "IndSure explains your insurance policy in plain language.",
      canonical: null,
      noindex: true,
    })
      .replace(/<div id="root">[\s\S]*?<\/div>/, `<div id="root"></div>`)
      .replace(/\s*<meta (?:property="og:url"|name="twitter:url") content="[^"]*"\s*\/>/g, "");
  // (applyHead points og:url at the homepage when there is no canonical; drop
  // it here so a shared /report/<token> link does not preview as the homepage.)
  await writeFile(join(DIST, "app-shell.html"), shell("IndSure"));
  await writeFile(join(DIST, "404.html"), shell("Page not found | IndSure"));

  // Static pages
  for (const r of STATIC_ROUTES) {
    const seo = PAGE_SEO[r.path];
    const canonical = SITE + (r.path === "/" ? "/" : r.path);
    let html = applyHead(template, {
      title: seo.title,
      description: seo.description,
      canonical,
      image: r.image,
      imageAlt: r.imageAlt,
      noindex: seo.noindex,
    });

    const blocks = [];
    // Breadcrumbs (Home > Page) for every indexable non-home page.
    if (r.path !== "/" && !seo.noindex) {
      blocks.push(
        breadcrumbLd([
          { name: "Home", url: `${SITE}/` },
          { name: r.h1, url: canonical },
        ]),
      );
    }
    if (r.path === "/how-it-works") {
      blocks.push({
        "@context": "https://schema.org",
        "@type": "HowTo",
        name: "How to understand your insurance policy with IndSure",
        description: seo.description,
        step: [
          { "@type": "HowToStep", position: 1, name: "Upload your policy", text: "Upload your health, term life, or motor insurance policy PDF." },
          { "@type": "HowToStep", position: 2, name: "IndSure reads it", text: "IndSure reads the policy clause by clause and extracts the terms that matter." },
          { "@type": "HowToStep", position: 3, name: "Get a plain-language verdict", text: "See your coverage, limits, waiting periods and gaps explained simply." },
        ],
      });
    }
    // FAQPage from the same i18n strings the page shows (data/page-faqs.ts),
    // English being the indexed language.
    const faqKeys = PAGE_FAQS[r.path];
    if (faqKeys && !seo.noindex) {
      blocks.push({
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: faqKeys.map(([q, a]) => ({
          "@type": "Question",
          name: enText(q),
          acceptedAnswer: { "@type": "Answer", text: enText(a) },
        })),
      });
    }
    if (blocks.length) html = injectJsonLd(html, blocks);

    const body = `<main><h1>${escText(r.h1)}</h1><p>${escText(r.intro || seo.description)}</p></main>`;
    html = injectBody(html, body, r.path);
    await writeRoute(r.path, html);
  }

  // Blog posts
  let postCount = 0;
  const longTitles = [];
  for (const post of blogPosts) {
    const slug = slugFor(post.id);
    const path = `/blog/${slug}`;
    const canonical = SITE + path;
    const title = blogTitle(post.title, slug);
    if (title.length > TITLE_MAX) longTitles.push(path);
    const description = blogDescription(post.excerpt, slug);
    const author = authorForId(post.id);

    let html = applyHead(template, { title, description, canonical, ogType: "article" });

    const jsonLd = [
      {
        "@context": "https://schema.org",
        "@type": "Article",
        headline: post.title,
        description: post.excerpt,
        author: {
          "@type": "Person",
          name: author.name,
          ...(author.suffix ? { honorificSuffix: author.suffix } : {}),
          jobTitle: author.role,
          url: `${SITE}/author/${author.slug}`,
          sameAs: [author.linkedin],
        },
        datePublished: post.date,
        dateModified: post.date,
        publisher: { "@id": `${SITE}/#org` },
        mainEntityOfPage: { "@type": "WebPage", "@id": canonical },
      },
    ];
    if (Array.isArray(post.faqs) && post.faqs.length) {
      jsonLd.push({
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: post.faqs.map((f) => ({
          "@type": "Question",
          name: f.question,
          acceptedAnswer: { "@type": "Answer", text: f.answer },
        })),
      });
    }
    jsonLd.push(
      breadcrumbLd([
        { name: "Home", url: `${SITE}/` },
        { name: "Blog", url: `${SITE}/blog` },
        { name: post.title, url: canonical },
      ]),
    );
    html = injectJsonLd(html, jsonLd);

    const faqHtml =
      Array.isArray(post.faqs) && post.faqs.length
        ? `<section><h2>Frequently asked questions</h2>${post.faqs
            .map((f) => `<h3>${escText(f.question)}</h3><p>${escText(f.answer)}</p>`)
            .join("")}</section>`
        : "";
    const byline = `<p>By <a href="/author/${author.slug}">${escText(displayName(author))}</a>, ${escText(author.role)}, IndSure</p>`;
    const body =
      `<article><h1>${escText(post.title)}</h1>` +
      `<p>${escText(post.excerpt)}</p>${byline}` +
      `${post.content || ""}${faqHtml}</article>`;
    html = injectBody(html, body, path);

    await writeRoute(path, html);
    postCount++;
  }

  // Author pages (E-E-A-T entity pages)
  for (const f of FOUNDERS) {
    const path = `/author/${f.slug}`;
    const canonical = SITE + path;
    const name = displayName(f);
    let html = applyHead(template, {
      title: `${name}, ${f.role} at IndSure`,
      description: metaDescription(`${name} is ${f.role} at IndSure. ${f.bio}`),
      canonical,
      ogType: "profile",
    });
    const authored = blogPosts.filter((p) => authorForId(p.id).slug === f.slug);
    const blocks = [
      breadcrumbLd([
        { name: "Home", url: `${SITE}/` },
        { name: "Team", url: `${SITE}/team` },
        { name: name, url: canonical },
      ]),
      {
        "@context": "https://schema.org",
        "@type": "Person",
        name: f.name,
        ...(f.suffix ? { honorificSuffix: f.suffix } : {}),
        jobTitle: f.role,
        description: f.bio,
        url: canonical,
        sameAs: [f.linkedin],
        worksFor: { "@id": `${SITE}/#org` },
      },
    ];
    html = injectJsonLd(html, blocks);
    const list = authored
      .map((p) => `<li><a href="/blog/${slugFor(p.id)}">${escText(p.title)}</a></li>`)
      .join("");
    const body =
      `<main><h1>${escText(name)}</h1>` +
      `<p>${escText(f.role)}, IndSure</p>` +
      `<p>${escText(f.bio)}</p>` +
      (list ? `<h2>Articles by ${escText(f.name)}</h2><ul>${list}</ul>` : "") +
      `</main>`;
    html = injectBody(html, body, path);
    await writeRoute(path, html);
  }

  // Clause library hub (/learn)
  {
    const canonical = `${SITE}/learn`;
    let html = applyHead(template, {
      title: PAGE_SEO["/learn"].title,
      description: PAGE_SEO["/learn"].description,
      canonical,
    });
    html = injectJsonLd(html, [
      breadcrumbLd([
        { name: "Home", url: `${SITE}/` },
        { name: "Learn", url: canonical },
      ]),
      {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: "IndSure Insurance Clause Library",
        description:
          "A plain-language library of Indian insurance clauses, waiting periods, sub-limits, and benefits.",
        url: canonical,
        hasPart: CLAUSE_LIBRARY.map((c) => ({
          "@type": "DefinedTerm",
          name: c.term,
          url: `${SITE}/learn/${c.slug}`,
        })),
      },
    ]);
    const list = CLAUSE_LIBRARY.map(
      (c) =>
        `<li><a href="/learn/${c.slug}">${escText(c.term)}</a>: ${escText(c.shortAnswer)}</li>`,
    ).join("");
    const body =
      `<main><h1>Every insurance clause, explained plainly</h1>` +
      `<p>The plain-language library of the clauses, waiting periods, and benefits that decide whether your claim gets paid.</p>` +
      `<ul>${list}</ul></main>`;
    html = injectBody(html, body, "/learn");
    await writeRoute("/learn", html);
  }

  // Clause library detail pages (/learn/:slug)
  for (const c of CLAUSE_LIBRARY) {
    const path = `/learn/${c.slug}`;
    const canonical = SITE + path;
    const title = clauseTitle(c.term);
    if (title.length > TITLE_MAX) longTitles.push(path);
    let html = applyHead(template, {
      title,
      description: metaDescription(c.shortAnswer),
      canonical,
      ogType: "article",
    });

    const blocks = [
      breadcrumbLd([
        { name: "Home", url: `${SITE}/` },
        { name: "Learn", url: `${SITE}/learn` },
        { name: c.term, url: canonical },
      ]),
      {
        "@context": "https://schema.org",
        "@type": "DefinedTerm",
        name: c.term,
        ...(c.aka?.length ? { alternateName: c.aka } : {}),
        description: c.shortAnswer,
        inDefinedTermSet: {
          "@type": "DefinedTermSet",
          name: "IndSure Insurance Clause Library",
          url: `${SITE}/learn`,
        },
        url: canonical,
      },
    ];
    if (Array.isArray(c.faqs) && c.faqs.length) {
      blocks.push({
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: c.faqs.map((f) => ({
          "@type": "Question",
          name: f.question,
          acceptedAnswer: { "@type": "Answer", text: f.answer },
        })),
      });
    }
    html = injectJsonLd(html, blocks);

    const sectionsHtml = c.sections
      .map(
        (s) =>
          `<h2>${escText(s.h2)}</h2>${s.body.map((p) => `<p>${escText(p)}</p>`).join("")}`,
      )
      .join("");
    const exampleHtml = c.example ? `<h2>Example</h2><p>${escText(c.example)}</p>` : "";
    const mistakesHtml =
      c.mistakes && c.mistakes.length
        ? `<h2>Common mistakes</h2><ul>${c.mistakes.map((m) => `<li>${escText(m)}</li>`).join("")}</ul>`
        : "";
    const faqHtml =
      c.faqs && c.faqs.length
        ? `<h2>Frequently asked questions</h2>${c.faqs
            .map((f) => `<h3>${escText(f.question)}</h3><p>${escText(f.answer)}</p>`)
            .join("")}`
        : "";
    const relatedHtml =
      c.related && c.related.length
        ? `<h2>Related concepts</h2><ul>${c.related
            .map((s) => {
              const r = CLAUSE_LIBRARY.find((x) => x.slug === s);
              return r ? `<li><a href="/learn/${r.slug}">${escText(r.term)}</a></li>` : "";
            })
            .join("")}</ul>`
        : "";
    const body =
      `<article><h1>${escText(c.term)}, explained</h1>` +
      `<p>${escText(c.shortAnswer)}</p>` +
      `${sectionsHtml}${exampleHtml}${mistakesHtml}${faqHtml}${relatedHtml}</article>`;
    html = injectBody(html, body, path);
    await writeRoute(path, html);
  }

  // Insurer and plan pages (/insurance, /insurance/:slug). The whole page goes
  // into the static body, tables included: the answer is the point of the page.
  const tableHtml = (t) =>
    `<table><thead><tr>${t.head.map((h) => `<th scope="col">${escText(h)}</th>`).join("")}</tr></thead><tbody>` +
    t.rows.map((r) => `<tr>${r.map((c, j) => (j === 0 ? `<th scope="row">${escText(c)}</th>` : `<td>${escText(c)}</td>`)).join("")}</tr>`).join("") +
    `</tbody></table>`;
  {
    const canonical = `${SITE}/insurance`;
    let html = applyHead(template, { title: INSURANCE_HUB.title, description: INSURANCE_HUB.description, canonical });
    html = injectJsonLd(html, [
      breadcrumbLd([{ name: "Home", url: `${SITE}/` }, { name: "Insurance plans", url: canonical }]),
      {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: "Health insurance plans, read from the policy wording",
        description: INSURANCE_HUB.description,
        url: canonical,
        hasPart: INSURANCE_PAGES.map((p) => ({ "@type": "WebPage", name: p.h1, url: `${SITE}/insurance/${p.slug}` })),
      },
    ]);
    const list = INSURANCE_PAGES.map((p) => `<li><a href="/insurance/${p.slug}">${escText(p.h1)}</a></li>`).join("");
    const body =
      `<main><h1>Health insurance plans, read from the policy wording</h1>` +
      `<p>Each page explains one plan, or two plans side by side, using only what the insurer's own policy wording says.</p>` +
      `<ul>${list}</ul></main>`;
    html = injectBody(html, body, "/insurance");
    await writeRoute("/insurance", html);
  }
  for (const p of INSURANCE_PAGES) {
    const path = `/insurance/${p.slug}`;
    const canonical = SITE + path;
    if (p.title.length > TITLE_MAX) longTitles.push(path);
    let html = applyHead(template, { title: p.title, description: p.description, canonical, ogType: "article" });
    html = injectJsonLd(html, [
      breadcrumbLd([
        { name: "Home", url: `${SITE}/` },
        { name: "Insurance plans", url: `${SITE}/insurance` },
        { name: p.h1, url: canonical },
      ]),
      {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: p.faqs.map((f) => ({ "@type": "Question", name: f.question, acceptedAnswer: { "@type": "Answer", text: f.answer } })),
      },
    ]);
    const sections = p.sections
      .map(
        (s) =>
          `<h2>${escText(s.h2)}</h2>` +
          (s.body ?? []).map((x) => `<p>${escText(x)}</p>`).join("") +
          (s.bullets ? `<ul>${s.bullets.map((x) => `<li>${escText(x)}</li>`).join("")}</ul>` : "") +
          (s.table ? tableHtml(s.table) : ""),
      )
      .join("");
    const faqs = `<h2>Frequently asked questions</h2>${p.faqs.map((f) => `<h3>${escText(f.question)}</h3><p>${escText(f.answer)}</p>`).join("")}`;
    const sources =
      `<h2>Where this comes from</h2><ul>${p.sources.map((s) => `<li>${escText(s.document)}, UIN ${escText(s.uin)}. Clauses ${escText(s.clauses)}.</li>`).join("")}</ul>` +
      `<p>Checked against the wording on ${escText(p.checkedOn)}.</p>`;
    const learn = p.learn
      .map((s) => CLAUSE_LIBRARY.find((c) => c.slug === s))
      .filter(Boolean)
      .map((c) => `<li><a href="/learn/${c.slug}">${escText(c.term)}</a></li>`)
      .join("");
    const related = p.related
      .map((s) => INSURANCE_PAGES.find((x) => x.slug === s))
      .filter(Boolean)
      .map((x) => `<li><a href="/insurance/${x.slug}">${escText(x.h1)}</a></li>`)
      .join("");
    const body =
      `<article><h1>${escText(p.h1)}</h1><p>${escText(p.answer)}</p>${sections}${faqs}` +
      `<p><a href="/compare">Compare these plans clause by clause</a></p>${sources}` +
      (learn ? `<h2>Terms on this page, explained</h2><ul>${learn}</ul>` : "") +
      (related ? `<h2>Related</h2><ul>${related}</ul>` : "") +
      `<p><a href="/insurance">All plans</a></p></article>`;
    html = injectBody(html, body, path);
    await writeRoute(path, html);
  }

  // Advisor docs (/docs). The whole article goes into the static body, not just
  // a title and intro: these pages exist to answer questions, so a crawler and
  // a no-JavaScript reader should get the answer itself.
  const docInline = (t) =>
    escText(t)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, href) => `<a href="${escAttr(href)}">${label}</a>`);
  const docBlockHtml = (b) => {
    switch (b.t) {
      case "p": return `<p>${docInline(b.text)}</p>`;
      case "h2": return `<h2 id="${escAttr(b.id)}">${escText(b.text)}</h2>`;
      case "steps": return `<ol>${b.items.map((i) => `<li>${docInline(i)}</li>`).join("")}</ol>`;
      case "list": return `<ul>${b.items.map((i) => `<li>${docInline(i)}</li>`).join("")}</ul>`;
      case "img": return `<figure><img src="/docs/screens/${escAttr(b.name)}.webp" alt="${escAttr(b.alt)}" loading="lazy">${b.caption ? `<figcaption>${escText(b.caption)}</figcaption>` : ""}</figure>`;
      case "note": return `<aside><p>${docInline(b.text)}</p></aside>`;
      case "faq": return b.items.map((f) => `<h3>${escText(f.q)}</h3><p>${docInline(f.a)}</p>`).join("");
      case "cards": return `<ul>${b.slugs.map((s) => { const d = DOC_PAGES.find((x) => x.slug === s); return d ? `<li><a href="${docPath(s)}">${escText(d.title)}</a></li>` : ""; }).join("")}</ul>`;
      default: return "";
    }
  };
  for (const page of DOC_PAGES) {
    const path = docPath(page.slug);
    const canonical = SITE + path;
    const title = page.slug ? `${page.title} | IndSure Docs` : "IndSure Docs for Advisors";
    let html = applyHead(template, { title, description: page.description, canonical, ogType: "article" });
    const section = DOC_SECTIONS.find((s) => s.pages.includes(page));
    const crumbs = [{ name: "Home", url: `${SITE}/` }, { name: "Docs", url: `${SITE}/docs` }];
    if (page.slug) crumbs.push({ name: page.title, url: canonical });
    const jsonLd = [breadcrumbLd(crumbs)];
    const faqs = page.blocks.filter((b) => b.t === "faq").flatMap((b) => b.items);
    if (faqs.length) {
      const plain = (t) => t.replace(/\*\*/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
      jsonLd.push({
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: plain(f.a) } })),
      });
    }
    html = injectJsonLd(html, jsonLd);
    const nav = DOC_SECTIONS.map((s) => `<h2>${escText(s.title)}</h2><ul>${s.pages.map((d) => `<li><a href="${docPath(d.slug)}">${escText(d.title)}</a></li>`).join("")}</ul>`).join("");
    const body =
      `<article><p>${section ? escText(section.title) : ""}</p><h1>${escText(page.title)}</h1>` +
      `<p>${escText(page.lead)}</p>${page.blocks.map(docBlockHtml).join("")}</article><nav>${nav}</nav>`;
    html = injectBody(html, body, path);
    await writeRoute(path, html);
  }

  if (COMMERCIAL_ON) await writeLlmsCommercial();
  await checkRoutesServed(POST_SLUGS);
  const urlCount = await writeSitemap(blogPosts, slugFor, FOUNDERS, CLAUSE_LIBRARY, PAGE_SEO, DOC_PAGES, docPath, INSURANCE_PAGES);

  if (longTitles.length) {
    // A warning, not a failure: these are article headlines, and Google
    // truncating the tail of a long headline is acceptable.
    console.warn(`[prerender] ${longTitles.length} blog/clause titles exceed ${TITLE_MAX} chars.`);
  }
  console.log(
    `[prerender] wrote ${STATIC_ROUTES.length} static pages + ${postCount} blog posts + ${FOUNDERS.length} author pages + ${CLAUSE_LIBRARY.length} clause pages + ${DOC_PAGES.length} docs pages + 404/app shells + sitemap (${urlCount} URLs); ${SSR_HTML.size}/${SSR_ROUTES.length} with real HTML.`,
  );
}

// llms.txt tells chat assistants what IndSure does. The file in public/ describes the two portals every build has;
// this adds Commercial. A changed sentence there stops the build, so the two cannot drift apart unnoticed.
async function writeLlmsCommercial() {
  const file = join(DIST, "llms.txt");
  let text = await readFile(file, "utf8");
  for (const [from, to] of [
    [
      "- IndSure serves two audiences: individual policyholders, and insurance advisors who use the advisor portal as a CRM.",
      "- IndSure serves three audiences: individual policyholders, insurance advisors who use the advisor portal as a CRM, and firms that insure businesses, who use IndSure Commercial.\n- IndSure Commercial is a separate portal for commercial insurance (fire, marine, engineering, liability, group health and motor). It keeps the policy register, renewals, premium, brokerage and the IRDAI premium register. It does not score or check policies. Accounts are set up by IndSure after a demo.",
    ],
    ["- [Pricing](https://indsure.in/pricing)", "- [IndSure Commercial](https://indsure.in/commercial): The portal for firms that insure businesses. Policy register, renewals, brokerage and reports.\n- [Pricing](https://indsure.in/pricing)"],
  ]) {
    if (!text.includes(from)) {
      console.error(`[prerender] public/llms.txt no longer has this line, so Commercial cannot be added: ${from}`);
      process.exit(1);
    }
    text = text.replace(from, to);
  }
  await writeFile(file, text);
}

// vercel.json no longer rewrites every path to the SPA; unknown paths get a
// real 404. The price is that a client route which is neither prerendered nor
// in the rewrite allowlist would 404 when someone refreshes it. This fails the
// build instead. Routes whose valid URLs are all prerendered (blog posts,
// clause pages, authors) are exempt: an unknown slug SHOULD 404.
async function checkRoutesServed(POST_SLUGS) {
  // A route wrapped in `{import.meta.env.DEV && (...)}` (the /corporate
  // prototype) is compiled out of every build, so there is nothing to serve.
  const app = (await readFile(join(ROOT, "client", "src", "App.tsx"), "utf8")).replace(
    /\{import\.meta\.env\.DEV\b[^(]*\(([\s\S]*?)\)\s*\}/g,
    "",
  );
  const vercel = JSON.parse(await readFile(join(ROOT, "vercel.json"), "utf8"));
  const rewrites = vercel.rewrites
    .filter((r) => !r.source.includes(":"))
    .map((r) => new RegExp(`^${r.source}$`));
  const exempt = new Set(["/a/:slug", "/blog/:id", "/learn/:slug", "/insurance/:slug", "/author/:slug", "/docs/:slug"]);
  // Not in this build: App.tsx drops the route.
  if (!COMMERCIAL_ON) exempt.add("/commercial");
  const unserved = [];
  // A <Route> whose path is not a plain string literal cannot be checked, so
  // it fails loudly rather than being skipped.
  for (const [tag] of app.matchAll(/<Route\b[^>]*>/g)) {
    if (/\bpath=/.test(tag) && !/\bpath="[^"]+"/.test(tag)) unserved.push(`uncheckable: ${tag}`);
  }
  // Old numeric blog links (/blog/4) are no longer rewritten to the SPA, so
  // each needs its 301 to the slug URL in vercel.json.
  const redirected = new Set((vercel.redirects ?? []).map((r) => r.source));
  for (const [id, slug] of Object.entries(POST_SLUGS)) {
    if (!redirected.has(`/blog/${id}`)) unserved.push(`/blog/${id} (needs a redirect to /blog/${slug})`);
  }
  for (const [, route] of app.matchAll(/<Route\b[^>]*?\bpath="([^"]+)"/g)) {
    if (exempt.has(route)) continue;
    const sample = route.replace(/:[A-Za-z]+\*?/g, "x");
    const file = sample === "/" ? join(DIST, "index.html") : join(DIST, sample.slice(1), "index.html");
    if (existsSync(file) || rewrites.some((re) => re.test(sample))) continue;
    unserved.push(route);
  }
  if (unserved.length) {
    console.error(
      "[prerender] routes that would 404 on refresh (add to vercel.json rewrites or prerender them):\n  " +
        unserved.join("\n  "),
    );
    process.exit(1);
  }
}

// Regenerate dist/sitemap.xml. Only indexable pages go in (a noindex URL in a
// sitemap is a contradiction Search Console reports). lastmod is the post date
// for blog posts and the last git commit of the page's source for everything
// else, and is left out when neither is known.
// /policychecker names the insurers we have plan guides for (GuideInsurerStrip),
// from a short list so the page does not bundle the guides. That list must be
// exactly the insurers in INSURANCE_PAGES: never a name with no guide behind it.
function checkGuideInsurers(listed, pages) {
  const real = new Set(pages.flatMap((p) => p.insurers));
  const shown = new Set(listed);
  const extra = [...shown].filter((n) => !real.has(n));
  const missing = [...real].filter((n) => !shown.has(n));
  if (extra.length || missing.length || shown.size !== listed.length) {
    console.error(`[prerender] data/guide-insurers.ts is out of step with data/insurance-pages.ts. No guide: ${extra.join(", ") || "none"}. Missing: ${missing.join(", ") || "none"}. Duplicates: ${listed.length - shown.size}.`);
    process.exit(1);
  }
}

async function writeSitemap(blogPosts, slugFor, FOUNDERS, CLAUSE_LIBRARY, PAGE_SEO, DOC_PAGES, docPath, INSURANCE_PAGES) {
  const priority = {
    "/": ["1.0", "weekly"],
    "/policychecker": ["0.9", "weekly"],
    "/compare": ["0.9", "weekly"],
    "/calculator": ["0.9", "monthly"],
    "/start": ["0.9", "monthly"],
    "/agent": ["0.9", "monthly"],
    "/commercial": ["0.8", "monthly"],
    "/life": ["0.8", "monthly"],
    "/term": ["0.8", "monthly"],
    "/vehicle": ["0.8", "monthly"],
    "/pricing": ["0.8", "monthly"],
    "/blog": ["0.8", "weekly"],
    "/help": ["0.6", "monthly"],
    "/mission": ["0.5", "monthly"],
    "/vision": ["0.5", "monthly"],
    "/team": ["0.5", "monthly"],
  };
  const url = (loc, lastmod, changefreq, prio) =>
    `  <url>\n    <loc>${SITE}${loc}</loc>\n` +
    (lastmod ? `    <lastmod>${lastmod}</lastmod>\n` : "") +
    `    <changefreq>${changefreq}</changefreq>\n    <priority>${prio}</priority>\n  </url>`;

  const rows = [];
  const locs = [];
  const add = (loc, ...rest) => {
    rows.push(url(loc, ...rest));
    locs.push(loc);
  };
  for (const r of STATIC_ROUTES) {
    if (PAGE_SEO[r.path].noindex) continue;
    const [prio, freq] = priority[r.path] ?? ["0.7", "monthly"];
    add(r.path, gitDate(r.src), freq, prio);
  }
  const clauseDate = gitDate(["data/clause-library.ts"]);
  add("/learn", clauseDate, "weekly", "0.8");
  for (const c of CLAUSE_LIBRARY) add(`/learn/${c.slug}`, clauseDate, "monthly", "0.7");
  // lastmod is the date each page's facts were last checked against the wording.
  const plansDate = INSURANCE_PAGES.map((p) => p.checkedOn).sort().at(-1);
  add("/insurance", plansDate, "weekly", "0.8");
  for (const p of INSURANCE_PAGES) add(`/insurance/${p.slug}`, p.checkedOn, "monthly", "0.7");
  const teamDate = gitDate(["data/team.ts"]);
  for (const f of FOUNDERS) add(`/author/${f.slug}`, teamDate, "monthly", "0.4");
  const docsDate = gitDate(["docs/content.ts"]);
  for (const d of DOC_PAGES) add(docPath(d.slug), docsDate, "monthly", d.slug ? "0.6" : "0.8");
  for (const post of blogPosts) {
    const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(post.date || "") ? post.date : null;
    add(`/blog/${slugFor(post.id)}`, lastmod, "monthly", "0.6");
  }

  // Every sitemap URL must have a prerendered file behind it. Without one,
  // Vercel would now answer 404 (see vercel.json), and before that it served
  // the homepage head, which is how /calculator once got the homepage's title.
  const missing = locs.filter(
    (loc) => !existsSync(loc === "/" ? join(DIST, "index.html") : join(DIST, loc.slice(1), "index.html")),
  );
  if (missing.length) {
    console.error("[prerender] sitemap URLs with no prerendered page:\n  " + missing.join("\n  "));
    process.exit(1);
  }

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    rows.join("\n") +
    `\n</urlset>\n`;
  await writeFile(join(DIST, "sitemap.xml"), xml);
  return locs.length;
}

main().catch((err) => {
  console.error("[prerender] failed:", err);
  process.exit(1);
});
