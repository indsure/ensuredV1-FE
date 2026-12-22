import { useMemo } from "react";
import { useLocation, useSearch } from "wouter";

import { dayRange } from "@/lib/dateRange";

/**
 * The Custom date filter, kept in the address (?dates=custom&from=&to=) so Refresh, and Back
 * from an opened policy, show the same list. Everything else in the address is left alone.
 */
export function useCustomDates() {
  const [path, go] = useLocation();
  const search = useSearch();
  const q = new URLSearchParams(search);
  const on = q.get("dates") === "custom";
  const from = on ? q.get("from") : null;
  const to = on ? q.get("to") : null;
  const range = useMemo(() => dayRange(from, to), [from, to]);

  const write = (change: (next: URLSearchParams) => void) => {
    const next = new URLSearchParams(search);
    change(next);
    const qs = next.toString();
    go(qs ? `${path}?${qs}` : path, { replace: true });
  };
  return {
    on,
    range,
    /** Filter now: the filter is open and holds a usable day. */
    active: on && range.ready,
    open: () => write((n) => n.set("dates", "custom")),
    close: () => write((n) => { for (const k of ["dates", "from", "to"]) n.delete(k); }),
    set: (f: string, t: string) => write((n) => {
      n.set("dates", "custom");
      if (f) n.set("from", f); else n.delete("from");
      if (t) n.set("to", t); else n.delete("to");
    }),
    /** Carry the dates into an address being built from scratch. */
    copyTo: (n: URLSearchParams) => {
      if (!on) return;
      n.set("dates", "custom");
      if (from) n.set("from", from);
      if (to) n.set("to", to);
    },
  };
}
