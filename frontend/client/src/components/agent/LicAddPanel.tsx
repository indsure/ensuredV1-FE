import { useRef, useState } from "react";
import { useLocation } from "wouter";
import { FileDown, FileSpreadsheet, Keyboard, Loader2, X } from "lucide-react";

import { useLanguage } from "@/i18n/LanguageContext";
import { toast } from "@/hooks/use-toast";
import { licErrorText, startTypedBond } from "@/lib/licBonds";
import { downloadLicTemplate } from "@/lib/licImportFiles";
import LicImportDialog from "@/components/agent/LicImportDialog";

// Policies > LIC > "Add policies" (plan 2026-12-17 A3): two large choices, type one policy or
// import many from Excel. For policies that are not on LIC's Premium Due list, or to add the sum
// assured, maturity and nominee that LIC's sheets do not show.

export function LicAddPanel({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const { t, locale } = useLanguage();
  const [, navigate] = useLocation();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [starting, setStarting] = useState(false);

  async function typeOne() {
    setStarting(true);
    try {
      const b = await startTypedBond(null);
      navigate(`/agent/lic/check/${b.id}`);
    } catch (e) {
      toast({ title: licErrorText(t, e, "lic_add.start_failed"), variant: "destructive" });
      setStarting(false);
    }
  }

  const choice = "flex min-h-[112px] w-full items-start gap-4 rounded-2xl border-2 border-slate-200 bg-white p-5 text-left hover:border-[#0F766E] hover:bg-teal-50/40 disabled:opacity-60";
  return (
    <section aria-labelledby="lic-add" className="rounded-2xl border border-teal-200 bg-teal-50/40 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="lic-add" className="text-xl font-bold text-slate-900">{t("lic_add.panel_title")}</h2>
          <p className="mt-1 max-w-2xl text-base text-slate-700">{t("lic_add.panel_sub")}</p>
        </div>
        <button type="button" onClick={onClose} aria-label={t("lic.close")}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-600 hover:bg-white">
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        <button type="button" onClick={typeOne} disabled={starting} className={choice}>
          {starting ? <Loader2 className="mt-1 h-7 w-7 shrink-0 animate-spin text-[#0F766E]" /> : <Keyboard className="mt-1 h-7 w-7 shrink-0 text-[#0F766E]" />}
          <span>
            <span className="block text-lg font-bold text-slate-900">{t("lic_add.type_one")}</span>
            <span className="mt-1 block text-sm text-slate-700">{t("lic_add.type_one_sub")}</span>
          </span>
        </button>
        <button type="button" onClick={() => input.current?.click()} className={choice}>
          <FileSpreadsheet className="mt-1 h-7 w-7 shrink-0 text-[#0F766E]" />
          <span>
            <span className="block text-lg font-bold text-slate-900">{t("lic_add.import_excel")}</span>
            <span className="mt-1 block text-sm text-slate-700">{t("lic_add.import_excel_sub")}</span>
          </span>
        </button>
      </div>
      <input ref={input} type="file" accept=".xlsx,.xls,.csv" className="hidden" aria-label={t("lic_add.import_excel")}
        onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <button type="button" onClick={() => void downloadLicTemplate(locale)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-2 text-sm font-bold text-[#0F766E] underline underline-offset-2">
          <FileDown className="h-4 w-4" />{t("lic_add.template")}
        </button>
        <span className="text-sm text-slate-600">{t("lic_add.template_note")}</span>
      </div>

      <LicImportDialog file={file} onClose={() => setFile(null)} onDone={() => { setFile(null); onImported(); }} />
    </section>
  );
}
