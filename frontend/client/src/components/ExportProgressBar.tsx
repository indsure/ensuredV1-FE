import type { ReactNode } from "react";
import { useLanguage } from "@/i18n/LanguageContext";
import { exportPercent, megabytes, type ExportProgress } from "@/lib/exportDownload";
import { cn } from "@/lib/utils";

/**
 * "Download my data": one button that becomes its own progress bar. Three
 * honest states while it works: the server is still gathering files (no bytes
 * yet, so a stripe moves without a number), the zip is arriving (real percent
 * and megabytes), and the file is being saved. Each page passes its own idle
 * look in className.
 */
export function DownloadButton({ progress, busy, onClick, label, icon, className }: {
  progress: ExportProgress | null;
  busy: boolean;
  onClick: () => void;
  label: string;
  icon?: ReactNode;
  className?: string;
}) {
  const { t } = useLanguage();
  // busy and progress are set separately: either one means it is working, and
  // no progress yet means it is still preparing.
  const active = busy || progress != null;
  const now: ExportProgress = progress ?? { phase: "preparing" };
  const pct = exportPercent(now);

  let status: string;
  // What a screen reader hears: changes with the phase only, not with every percent.
  let announce: string;
  if (now.phase === "preparing") status = announce = t("export_progress.preparing");
  else if (now.phase === "saving") status = announce = t("export_progress.saving");
  else if (now.total) {
    const total = megabytes(now.total);
    status = t("export_progress.downloading", { done: megabytes(now.received), total });
    announce = t("export_progress.downloading", { done: megabytes(0), total });
    if (now.secondsLeft != null && now.received > 0) {
      status += " · " + (now.secondsLeft < 5
        ? t("export_progress.almost")
        : t("export_progress.seconds_left", { seconds: String(now.secondsLeft) }));
    }
  } else {
    status = t("export_progress.downloading_unknown", { done: megabytes(now.received) });
    announce = t("export_progress.downloading_unknown", { done: megabytes(0) });
  }

  return (
    <div className="relative max-w-md">
      {/* aria-disabled, not disabled: a disabled button would drop keyboard focus.
          The name stays the same while it works, so a focused button is not re-read. */}
      <button
        type="button"
        onClick={active ? undefined : onClick}
        aria-disabled={active || undefined}
        aria-label={active ? label : undefined}
        className={cn(
          className,
          "[interpolate-size:allow-keywords] transition-[width] duration-200 ease-out",
          // Two lines of this text fit the idle height; a third makes it grow, never clip.
          active && "relative w-full cursor-default overflow-hidden border border-[var(--color-teal-700)] px-4 py-0.5 text-sm leading-[1.3] md:px-4",
        )}
      >
        {active ? (
          <>
            {/* Navy text is 18:1 on the pale track and 5:1 on the teal fill; the fill edge is 3.6:1. */}
            <span className="absolute inset-0 bg-[var(--color-teal-50)]" />
            {pct == null ? (
              // No number to show, so with reduced motion there is no stripe: standing still it would read as a third done.
              <span key="stripe" className="absolute inset-y-0 left-0 w-1/3 bg-[var(--color-teal-600)] motion-safe:animate-[exportSlide_1.4s_ease-in-out_infinite] motion-reduce:hidden" />
            ) : (
              <span key="fill" className="absolute inset-y-0 left-0 bg-[var(--color-teal-600)] transition-[width] duration-300" style={{ width: `${pct}%` }} />
            )}
            <span className="relative flex w-full items-center justify-between gap-3 text-left font-semibold text-[var(--color-navy-900)]">
              <span className="min-w-0">{status}</span>
              {pct != null && <span className="shrink-0 font-bold tabular-nums">{pct}%</span>}
            </span>
          </>
        ) : (
          <>{icon}{label}</>
        )}
      </button>
      {/* Beside the button, because anything inside a button is only read as its name. */}
      {active && (
        <div
          role="progressbar"
          aria-label={t("export_progress.aria")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct ?? undefined}
          aria-valuetext={status}
          className="sr-only"
        />
      )}
      <div className="sr-only" aria-live="polite">{active ? announce : ""}</div>
      <style>{`@keyframes exportSlide { 0% { left: -33%; } 100% { left: 100%; } }`}</style>
    </div>
  );
}
