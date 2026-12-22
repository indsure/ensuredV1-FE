import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

import LicSheetView from "@/components/LicSheetView";
import { useSEO } from "@/hooks/use-seo";
import { getTranslator, loadLocale, type Locale } from "@/i18n";
import { useLanguage } from "@/i18n/LanguageContext";
import { getApiBase } from "@/lib/queryClient";
import type { LicSheet } from "@shared/licIllustration";

// What a client sees when they open the link their advisor sent. PUBLIC: no sign-in. It shows only
// what the server's fixed answer holds, in the language the advisor chose. Analytics and the chat
// bubble are off on this page (lib/mixpanel.ts, SachAIChat.tsx).

type State = { kind: "loading" } | { kind: "gone" } | { kind: "failed" } | { kind: "ok"; sheet: LicSheet; lang: Locale; advisor: string | null };

export default function SharedLicSheet({ id }: { id: string }) {
  const { t: mine } = useLanguage();
  const [state, setState] = useState<State>({ kind: "loading" });
  useSEO({ title: `${mine("lic_sheet.kicker")} | IndSure`, description: mine("lic_sheet.kicker"), noindex: true });

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    try {
      const res = await fetch(`${getApiBase()}/api/shared/lic/${encodeURIComponent(id)}`, { cache: "no-store" });
      if (res.status === 404) { setState({ kind: "gone" }); return; }
      if (!res.ok) throw new Error(String(res.status));
      const j = await res.json();
      const lang: Locale = j.lang === "hi" ? "hi" : "en";
      await loadLocale(lang).catch(() => {});
      setState({ kind: "ok", sheet: j.sheet, lang, advisor: j.advisor ?? null });
    } catch {
      setState({ kind: "failed" });
    }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  return (
    <main className="min-h-screen bg-[#FAF8F3] px-3 py-6 sm:px-6 sm:py-10">
      <div className="mx-auto max-w-3xl" lang={state.kind === "ok" ? state.lang : undefined}>
        {state.kind === "ok" ? (
          <LicSheetView sheet={state.sheet} t={getTranslator(state.lang)} locale={state.lang} advisor={state.advisor} />
        ) : state.kind === "loading" ? (
          <div className="flex min-h-[50vh] items-center justify-center" role="status"><Loader2 className="h-8 w-8 animate-spin text-[#0F766E]" /></div>
        ) : (
          <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center">
            <h1 className="text-2xl font-bold text-slate-900">{mine(state.kind === "gone" ? "lic_sheet.gone_title" : "lic_sheet.load_failed")}</h1>
            {state.kind === "gone"
              ? <p className="mt-3 text-lg text-slate-700">{mine("lic_sheet.gone_sub")}</p>
              : <button type="button" onClick={() => void load()} className="mt-5 min-h-12 rounded-xl bg-[#0F766E] px-6 text-lg font-bold text-white">{mine("lic_sheet.retry")}</button>}
          </div>
        )}
      </div>
    </main>
  );
}
