import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

// The corporate portal (pages/corporate) is a demo for testing, with fictional data kept in the
// browser. It is built only for the local dev server and Vercel preview deployments (beta), and is
// never built for production. Code reads it as import.meta.env.VITE_CORPORATE_PORTAL === "on"; Vite
// replaces that with a constant, so a production build drops the import and emits no chunk for it.
const corporatePortal = (command: string) =>
  process.env.VERCEL_ENV === "production" ? "off"
    : command === "serve" || process.env.VERCEL_ENV === "preview" || process.env.CORPORATE_PORTAL === "on" ? "on" : "off";

export default defineConfig(({ isSsrBuild, command }) => ({
  define: {
    "import.meta.env.VITE_CORPORATE_PORTAL": JSON.stringify(corporatePortal(command)),
    // Built portals (beta) are always live. The dev server opens live records and shows the fictional
    // demo at ?demo (data.js); CORPORATE_DATA=demo makes the demo its default.
    "import.meta.env.VITE_CORPORATE_DATA": JSON.stringify(command === "serve" ? process.env.CORPORATE_DATA || "" : "live"),
  },
  plugins: [
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "..", "shared"),
      // The WhatsApp demo phone (features/wa-demo) runs the real bot from ../whatsapp-bot in
      // the browser. The bot imports these Node modules; nothing else in the app does.
      "node:crypto": path.resolve(import.meta.dirname, "client", "src", "features", "wa-demo", "shims", "crypto.ts"),
      "node:fs/promises": path.resolve(import.meta.dirname, "client", "src", "features", "wa-demo", "shims", "fs.ts"),
      "node:path": path.resolve(import.meta.dirname, "client", "src", "features", "wa-demo", "shims", "path.ts"),
      "node:module": path.resolve(import.meta.dirname, "client", "src", "features", "wa-demo", "shims", "nodeModule.ts"),
      "node:url": path.resolve(import.meta.dirname, "client", "src", "features", "wa-demo", "shims", "nodeModule.ts"),
      // pdfInspect.ts loads pdfjs, which only the bot's own install has. The demo never reads a PDF.
      "pdfjs-dist/legacy/build/pdf.mjs": path.resolve(import.meta.dirname, "client", "src", "features", "wa-demo", "shims", "pdfjs.ts"),
      // The bot's shared code imports date-fns from outside this package, where Vercel
      // installs nothing; point it at this package's copy.
      "date-fns": path.resolve(import.meta.dirname, "node_modules", "date-fns"),
    },
  },
  css: {
    postcss: { plugins: [] },
  },
  root: path.resolve(import.meta.dirname, "client"),
  // The SSR build (entry-server.tsx, used only by scripts/prerender.mjs at
  // build time) has no use for a second copy of the public folder.
  publicDir: isSsrBuild ? false : undefined,
  build: {
    outDir: path.resolve(import.meta.dirname, "dist"),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // Long-lived vendor code in its own files, so an app deploy does not
        // invalidate it (assets are cached immutably, see vercel.json). The
        // object form of manualChunks silently produced an EMPTY react-vendor
        // chunk and left react-dom in the entry. Radix is no longer grouped:
        // a forced group made every page download the dialog, dropdown and
        // select code that only a few lazy pages use.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react-vendor';
          if (/[\\/]node_modules[\\/](@supabase[\\/]|iceberg-js)/.test(id)) return 'supabase-vendor';
          if (/[\\/]node_modules[\\/]wouter[\\/]/.test(id)) return 'router-vendor';
          return undefined;
        },
      },
    },
    chunkSizeWarningLimit: 1000,
    // Never inline fonts into the CSS. The stylesheet blocks rendering on every
    // page, and the rupee-only faces (client/src/fonts) are small enough to be
    // inlined by default, which added ~8 KB to it for a glyph most pages never
    // show. As files, the browser fetches one only when the page uses it.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf)$/.test(file) ? false : undefined),
  },
  optimizeDeps: {
    include: ['react', 'react-dom', 'wouter'],
  },
  server: {
    host: "127.0.0.1",
    port: 5412,
    open: "http://127.0.0.1:5412/",
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
      },
    },
    fs: {
      strict: true,
      // shared/ sits above this package, so fs.strict would refuse to
      // serve it in dev even though the build resolves it fine.
      allow: [
        path.resolve(import.meta.dirname),
        path.resolve(import.meta.dirname, "..", "shared"),
        // The WhatsApp demo phone imports the bot and its backend view rules.
        path.resolve(import.meta.dirname, "..", "whatsapp-bot", "src"),
        path.resolve(import.meta.dirname, "..", "backend", "server", "whatsapp"),
        // The demo runs invented LIC sheets through the real matcher.
        path.resolve(import.meta.dirname, "..", "backend", "server", "services", "lic"),
      ],
      deny: ["**/.*"],
    },
  },
}));
