import { useEffect, useMemo, useRef, useState } from "react";
import { FileDown, Loader2 } from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { useLanguage } from "@/i18n/LanguageContext";
import {
  licErrorText, newImportId, sendImport, type ImportCounts, type ImportRowResult,
} from "@/lib/licBonds";
import { LicSheetError, readLicFile, type ReadRow } from "@/lib/licSheetImport";
import { downloadSkippedRows, type SkippedRow } from "@/lib/licImportFiles";

// Import LIC policies from Excel or CSV (plan 2026-12-17 B2 to B4). The browser reads the file;
// the server checks every row the same way as hand entry (a dry run) before anything is added, and
// its counts, not the browser's, are what the agent sees. Nothing is replaced (D7).

type Phase = "reading" | "checking" | "preview" | "importing" | "error";

export default function LicImportDialog({ file, onClose, onDone }: {
  file: File | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useLanguage();
  const [phase, setPhase] = useState<Phase>("reading");
  const [error, setError] = useState("");
  const [read, setRead] = useState<ReadRow[]>([]);
  const [results, setResults] = useState<ImportRowResult[]>([]);
  const [counts, setCounts] = useState<ImportCounts | null>(null);
  // One id per chosen file: a retry after a lost answer is recognised and adds nothing twice.
  const importId = useRef("");

  useEffect(() => {
    if (!file) return;
    let live = true;
    importId.current = newImportId();
    setPhase("reading");
    setError("");
    setResults([]);
    setCounts(null);
    (async () => {
      try {
        const { rows } = await readLicFile(file);
        if (!live) return;
        setRead(rows);
        const send = rows.filter((r) => !r.shortened);
        if (send.length === 0) { setPhase("preview"); return; }
        setPhase("checking");
        const ans = await sendImport({
          importId: importId.current, filename: file.name, dryRun: true,
          rows: send.map(({ row, values }) => ({ row, values })),
        });
        if (!live) return;
        setResults(ans.rows ?? []);
        setCounts(ans.counts ?? null);
        setPhase("preview");
      } catch (e) {
        if (!live) return;
        setError(e instanceof LicSheetError ? t(`lic_add.read_${e.code}`, { max: 2000 }) : licErrorText(t, e, "lic_add.check_failed"));
        setPhase("error");
      }
    })();
    return () => { live = false; };
  }, [file, t]);

  const shortened = useMemo(() => read.filter((r) => r.shortened), [read]);
  const byRow = useMemo(() => new Map(read.map((r) => [r.row, r])), [read]);
  const ready = counts?.ready ?? 0;
  /** A count line, with its own sentence for exactly one ("1 is repeated", not "1 are repeated"). */
  const n = (key: string, count: number) => t(count === 1 ? `${key}_one` : key, { count });

  /** Why a row was skipped or needs a look, in the agent's words. */
  const reason = (r: ImportRowResult): string => {
    if (r.status === "saved_already") return t("lic_add.why_saved_already");
    if (r.status === "repeated") return t("lic_add.why_repeated", { row: r.firstRow ?? "" });
    if (r.problem === "no_policy_no") return t("lic_add.why_no_policy_no");
    if (r.problem === "no_name") return t("lic_add.why_no_name");
    if (r.problem === "bad_value") return t("lic_add.why_bad_value", { field: t(`lic_photo.f_${r.field}`) });
    return r.checks.map((c) => t(`lic_add.check_${c}`)).join(" ");
  };

  const skipped: SkippedRow[] = useMemo(() => [
    ...shortened.map((r) => ({ row: r.row, values: r.values, why: t("lic_add.why_shortened"), shortened: true })),
    ...results.filter((r) => r.status !== "ready").map((r) => ({ row: r.row, values: byRow.get(r.row)?.values ?? {}, why: reason(r) })),
  ].sort((a, b) => a.row - b.row), [shortened, results, byRow, t]);

  const toCheck = useMemo(() => results.filter((r) => r.status === "ready" && r.checks.length > 0), [results]);

  async function run() {
    if (!file) return;
    setPhase("importing");
    try {
      const ans = await sendImport({
        importId: importId.current, filename: file.name, dryRun: false,
        rows: read.filter((r) => !r.shortened).map(({ row, values }) => ({ row, values })),
      });
      const added = ans.added ?? 0;
      toast({
        variant: added > 0 ? "success" : undefined,
        title: added > 0 ? t(added === 1 ? "lic_add.imported_one" : "lic_add.imported", { count: added }) : t("lic_add.imported_none"),
      });
      onDone();
    } catch (e) {
      // Safe to try again: the same import id never adds twice.
      setError(licErrorText(t, e, "lic_add.import_failed"));
      setPhase("error");
    }
  }

  const label = (r: { row: number; policyNo?: string | null; holderName?: string | null; values?: Record<string, string | number> }) => {
    const no = r.policyNo ?? (r.values?.policyNo != null ? String(r.values.policyNo) : "");
    const name = r.holderName ?? (r.values?.holderName != null ? String(r.values.holderName) : "");
    return [t("lic_add.row_n", { row: r.row }), no, name].filter(Boolean).join(" · ");
  };

  const busy = phase === "reading" || phase === "checking" || phase === "importing";
  return (
    <Dialog open={!!file} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{phase === "preview" ? t(ready === 1 ? "lic_add.preview_title_one" : "lic_add.preview_title", { count: ready }) : t("lic_add.import_title")}</DialogTitle>
          <DialogDescription className="break-all">{file?.name}</DialogDescription>
        </DialogHeader>

        {busy && (
          <p className="flex items-center gap-2 text-base text-slate-700" aria-live="polite">
            <Loader2 className="h-5 w-5 animate-spin" />
            {phase === "reading" ? t("lic_add.reading") : phase === "checking" ? t("lic_add.checking") : t("lic_add.importing")}
          </p>
        )}

        {phase === "error" && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-base text-red-900">{error}</p>}

        {phase === "preview" && (
          <div className="space-y-4">
            <ul className="space-y-1.5 text-base text-slate-800">
              {toCheck.length > 0 && <li>{n("lic_add.sum_to_check", toCheck.length)}</li>}
              {(counts?.onSheet ?? 0) > 0 && <li>{n("lic_add.sum_on_sheet", counts!.onSheet)}</li>}
              {(counts?.savedAlready ?? 0) > 0 && <li>{n("lic_add.sum_saved_already", counts!.savedAlready)}</li>}
              {(counts?.repeated ?? 0) > 0 && <li>{n("lic_add.sum_repeated", counts!.repeated)}</li>}
              {(counts?.problem ?? 0) + shortened.length > 0 && <li>{n("lic_add.sum_problem", (counts?.problem ?? 0) + shortened.length)}</li>}
            </ul>

            {(skipped.length > 0 || toCheck.length > 0) && (
              <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 text-sm">
                {skipped.slice(0, 200).map((r) => (
                  <li key={`s-${r.row}`} className="px-3 py-2">
                    <span className="font-semibold text-slate-900">{label(r)}</span>
                    <span className="block text-red-800">{t("lic_add.skipped")}: {r.why}</span>
                  </li>
                ))}
                {toCheck.slice(0, 200).map((r) => (
                  <li key={`c-${r.row}`} className="px-3 py-2">
                    <span className="font-semibold text-slate-900">{label(r)}</span>
                    <span className="block text-amber-900">{reason(r)}</span>
                  </li>
                ))}
              </ul>
            )}

            {skipped.length > 0 && (
              <button type="button" onClick={() => void downloadSkippedRows(skipped, file?.name ?? "lic", t("lic_add.why_header"))}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50">
                <FileDown className="h-4 w-4" />{t("lic_add.download_skipped", { count: skipped.length })}
              </button>
            )}

            {ready > 0 && <p className="text-sm text-slate-600">{t("lic_add.undo_note")}</p>}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" onClick={onClose} disabled={busy}
            className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            {phase === "preview" && ready === 0 ? t("lic.close") : t("common.cancel")}
          </button>
          {phase === "error" && importId.current && counts && (
            <button type="button" onClick={run} className="min-h-[44px] rounded-xl bg-[#0F766E] px-5 text-sm font-bold text-white hover:bg-[#0B5F59]">
              {t("lic_add.try_again")}
            </button>
          )}
          {(phase === "preview" || phase === "importing") && ready > 0 && (
            <button type="button" onClick={run} disabled={busy}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#0F766E] px-5 text-sm font-bold text-white hover:bg-[#0B5F59] disabled:opacity-60">
              {phase === "importing" && <Loader2 className="h-4 w-4 animate-spin" />}
              {t(ready === 1 ? "lic_add.import_go_one" : "lic_add.import_go", { count: ready })}
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
