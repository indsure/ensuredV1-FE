import { useState } from "react";
import { Trash2 } from "lucide-react";

import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { toast } from "@/hooks/use-toast";
import { useLanguage } from "@/i18n/LanguageContext";
import { deleteLicPolicy, niceName } from "@/lib/lic";

// Deleting one LIC policy (founder, 2026-12-24), the same way from My Policies, the LIC page and the
// policy's own page. Plan: docs/plans/2026-12-24-lic-delete-policy.md

export interface LicDeleteTarget {
  policyNo: string;
  holderName: string;
  /** On any LIC sheet: it has payment records to lose, and a later sheet can bring it back. */
  onSheet: boolean;
}

/** `onGone` runs only once the server has deleted it; `onFailed` should read the list again. */
export function useLicDelete({ onGone, onFailed }: { onGone: (policyNo: string) => void; onFailed?: () => void }) {
  const { t } = useLanguage();
  const [target, setTarget] = useState<LicDeleteTarget | null>(null);
  const [open, setOpen] = useState(false);
  const [busyNo, setBusyNo] = useState<string | null>(null);

  async function run({ policyNo }: LicDeleteTarget) {
    setBusyNo(policyNo);
    try {
      await deleteLicPolicy(policyNo);
      toast({ variant: "success", title: t("policies.deleted_title") });
      onGone(policyNo);
    } catch {
      // Our own words, not the server's: production replaces those, and they are English only.
      toast({ variant: "destructive", title: t("policies.delete_failed"), description: t("lic.del_failed") });
      onFailed?.();
    } finally {
      setBusyNo(null);
    }
  }

  return {
    ask: (x: LicDeleteTarget) => { setTarget(x); setOpen(true); },
    busyNo,
    dialog: (
      <ConfirmationDialog
        open={open}
        onOpenChange={setOpen}
        onConfirm={() => { if (target) void run(target); }}
        title={t("lic.del_title")}
        description={target ? t(target.onSheet ? "lic.del_q_sheet" : "lic.del_q_typed", { name: niceName(target.holderName), no: target.policyNo }) : ""}
        confirmText={t("policies.delete_policy")}
        cancelText={t("common.cancel")}
        variant="destructive"
      />
    ),
  };
}

/** The bin on a card or a table row. */
export function LicDeleteButton({ target, del, className }: {
  target: LicDeleteTarget;
  del: Pick<ReturnType<typeof useLicDelete>, "ask" | "busyNo">;
  className: string;
}) {
  const { t } = useLanguage();
  return (
    <button
      type="button"
      onClick={() => del.ask(target)}
      disabled={del.busyNo === target.policyNo}
      title={t("policies.delete_policy")}
      aria-label={t("lic.del_label", { name: niceName(target.holderName), no: target.policyNo })}
      className={`inline-flex shrink-0 items-center justify-center text-slate-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 ${className}`}
    >
      <Trash2 className="h-4 w-4" aria-hidden />
    </button>
  );
}
