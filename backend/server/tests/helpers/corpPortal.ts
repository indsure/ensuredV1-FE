/** The commercial portal's own code (frontend .../pages/corporate), bundled so Node can run it with its demo records.
 *  now: run it as a live portal on that day instead of the demo's fixed one. */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";
import { build } from "esbuild";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../../frontend/client/src/pages/corporate");
export async function portal(now?: string): Promise<any> {
  const src = ["data", "lib", "merge", "irdai", "deletes", "access"].map((f) => `export * as ${f} from "./${f}.js";`).join("\n") + '\nexport { brokerageLedger } from "./brokerage.jsx";';
  const env = { "import.meta.env.VITE_CORPORATE_DATA": JSON.stringify(now ? "live" : "demo"), "import.meta.env.VITE_API_URL": '""', "import.meta.env.DEV": "false", "import.meta.env": "{}" };
  const out = await build({ stdin: { contents: src, resolveDir: dir }, bundle: true, write: false, format: "esm", platform: "node", jsx: "automatic", loader: { ".css": "empty" }, external: ["react", "react/*", "react-dom"], define: env, logLevel: "error",
    // The screens are bundled only for the sums inside them; nothing is drawn.
    plugins: [{ name: "no-react", setup(b) { b.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, () => ({ path: "react", namespace: "stub" })); b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "const f = () => {}; module.exports = { createContext: f, useContext: f, useState: f, useEffect: f, useLayoutEffect: f, useMemo: f, useRef: f, useSyncExternalStore: f, jsx: f, jsxs: f, Fragment: f, createElement: f };", loader: "js" })); } }] });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "corp-")), file = path.join(tmp, "portal.mjs");
  fs.writeFileSync(file, out.outputFiles[0].text);
  const Real = Date;
  if (now) (globalThis as any).Date = class extends Real { constructor(...a: any[]) { super(...((a.length ? a : [now]) as [any])); } static now() { return new Real(now).getTime(); } };
  try { return await import(pathToFileURL(file).href); } finally { globalThis.Date = Real; fs.rmSync(tmp, { recursive: true, force: true }); }
}
