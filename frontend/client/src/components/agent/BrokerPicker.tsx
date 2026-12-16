/**
 * "Sold through" picker (migration 050). Starred brokers first, then Direct, then Other with a
 * name box, then a search over the IRDAI register. Every choice is the advisor's tap: nothing is
 * pre-picked. Rows are at least 48px with 16px text (advisors are mostly 40+, on phones).
 */
import { useMemo, useState } from "react";
import { Search, Star } from "lucide-react";

import { useLanguage } from "@/i18n/LanguageContext";
import { toast } from "@/hooks/use-toast";
import {
  NOT_SET, brokerName, pinBroker, searchBrokers, type Broker, type BrokerList, type BrokerTag,
} from "@/lib/brokers";

export type PickerValue = BrokerTag | "later" | null;

interface Props {
  value: PickerValue;
  onChange: (v: BrokerTag | "later") => void;
  list: BrokerList | null;
  /** Called after a star changes, so the page can reload the list. */
  onPinsChanged?: () => void;
  /** Upload page: "Different for each, I will set them later". */
  allowLater?: boolean;
  /** Shown as an error under the picker. */
  error?: string | null;
  labelId?: string;
  /** Show the list straight away even when a value is chosen (the policy page's Change). */
  startOpen?: boolean;
}

const row = "flex min-h-12 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-base text-slate-900 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0F766E]";
const chosen = "bg-[#F0FDFA] font-semibold";
const head = "px-3 pb-1 pt-3 text-[13px] font-bold uppercase tracking-wide text-slate-600";

export default function BrokerPicker({ value, onChange, list, onPinsChanged, allowLater, error, labelId, startOpen }: Props) {
  const { t } = useLanguage();
  const [editing, setEditing] = useState(value === null || !!startOpen);
  const [query, setQuery] = useState("");
  const [pinsHere, setPinsHere] = useState<Set<string> | null>(null);
  const pins = pinsHere ?? new Set(list?.pins ?? []);

  const byId = useMemo(() => new Map((list?.brokers ?? []).map((b) => [b.id, b])), [list]);
  const mine = useMemo(() => {
    const used = list?.used ?? {};
    return [...pins].map((id) => byId.get(id)).filter((b): b is Broker => !!b && b.active)
      .sort((a, b) => (used[b.id] ?? 0) - (used[a.id] ?? 0) || a.name.localeCompare(b.name));
  }, [pins, byId, list]);
  const results = useMemo(
    () => (query.trim() ? searchBrokers((list?.brokers ?? []).filter((b) => !pins.has(b.id)), query, 40) : []),
    [query, list, pins],
  );
  const total = list?.brokers.filter((b) => b.active).length ?? 0;
  const tag: BrokerTag = value && value !== "later" ? value : NOT_SET;

  async function toggleStar(b: Broker) {
    const on = !pins.has(b.id);
    const next = new Set(pins);
    if (on) next.add(b.id); else next.delete(b.id);
    setPinsHere(next);
    try {
      await pinBroker(b.id, on);
      onPinsChanged?.();
    } catch (e) {
      setPinsHere(pins);
      toast({ variant: "destructive", title: e instanceof Error ? e.message : t("broker.save_failed") });
    }
  }

  function pick(v: BrokerTag | "later") {
    onChange(v);
    if (v === "later" || v.sold_via !== "other") {
      setEditing(false);
      setQuery("");
    }
  }

  const keepRef = (v: Omit<BrokerTag, "broker_ref">): BrokerTag => ({ ...v, broker_ref: tag.broker_ref });

  if (!editing && value !== null) {
    const label = value === "later" ? t("broker.later") : brokerName(value, list, t) ?? t("broker.not_set");
    return (
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-300 bg-white px-3 py-2">
        <span className="text-base font-semibold text-slate-900">{label}</span>
        <button type="button" className="min-h-11 rounded-lg px-3 text-base font-semibold text-[#0F766E] hover:bg-[#F0FDFA]" onClick={() => setEditing(true)}>
          {t("broker.change")}
        </button>
      </div>
    );
  }

  const star = (b: Broker) => {
    const on = pins.has(b.id);
    return (
      <button
        type="button"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-amber-50"
        aria-pressed={on}
        aria-label={t(on ? "broker.unstar" : "broker.star", { name: b.name })}
        onClick={() => void toggleStar(b)}
      >
        <Star className={on ? "h-5 w-5 fill-[#B45309] text-[#B45309]" : "h-5 w-5 text-slate-500"} aria-hidden="true" />
      </button>
    );
  };
  const brokerRow = (b: Broker, note: string) => (
    <div key={b.id} className="flex items-center">
      <button
        type="button"
        aria-pressed={tag.sold_via === "broker" && tag.broker_id === b.id}
        className={`${row} ${tag.sold_via === "broker" && tag.broker_id === b.id ? chosen : ""}`}
        onClick={() => pick(keepRef({ sold_via: "broker", broker_id: b.id, broker_other_name: null }))}
      >
        <span className="min-w-0 break-words">{b.name}</span>
        <span className="shrink-0 text-sm font-normal text-slate-600">{note}</span>
      </button>
      {star(b)}
    </div>
  );

  return (
    <div>
      <div className={`overflow-hidden rounded-lg border-2 ${error ? "border-rose-600" : "border-[#0F766E]"} bg-white`}>
        <label className="flex items-center gap-2 border-b border-slate-200 px-3">
          <Search className="h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
          <input
            aria-labelledby={labelId}
            className="h-12 min-w-0 flex-1 border-0 bg-transparent text-base text-slate-900 outline-none placeholder:text-slate-500"
            placeholder={t("broker.search_ph")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="max-h-[440px] overflow-y-auto p-2">
          {!list && <p className="px-3 py-3 text-base text-slate-600">{t("broker.loading")}</p>}
          {list && !query.trim() && (
            <>
              {mine.length > 0 && <div className={head}>{t("broker.my_brokers")}</div>}
              {mine.map((b) => brokerRow(b, t("broker.used_on", { n: list.used[b.id] ?? 0 })))}
              {mine.length > 0 && <div className="my-1.5 h-px bg-slate-200" />}
              <button
                type="button"
                aria-pressed={tag.sold_via === "direct"}
                className={`${row} ${tag.sold_via === "direct" ? chosen : ""}`}
                onClick={() => pick(keepRef({ sold_via: "direct", broker_id: null, broker_other_name: null }))}
              >
                <span className="flex flex-col"><b>{t("broker.direct")}</b><span className="text-sm font-normal text-slate-600">{t("broker.direct_hint")}</span></span>
              </button>
              <button
                type="button"
                aria-pressed={tag.sold_via === "other"}
                className={`${row} ${tag.sold_via === "other" ? chosen : ""}`}
                onClick={() => pick(keepRef({ sold_via: "other", broker_id: null, broker_other_name: tag.broker_other_name ?? "" }))}
              >
                <span className="flex flex-col"><b>{t("broker.other")}</b><span className="text-sm font-normal text-slate-600">{t("broker.other_hint")}</span></span>
              </button>
              {tag.sold_via === "other" && value !== "later" && (
                <div className="px-3 pb-2 pt-1">
                  <label className="block text-sm font-semibold text-slate-700">
                    {t("broker.other_name")}
                    <input
                      autoFocus
                      className="mt-1.5 h-12 w-full rounded-lg border border-slate-300 px-3 text-base text-slate-900"
                      maxLength={120}
                      value={tag.broker_other_name ?? ""}
                      onChange={(e) => onChange({ ...tag, broker_other_name: e.target.value })}
                    />
                  </label>
                  <button
                    type="button"
                    className="mt-2 min-h-11 rounded-lg bg-[#0F766E] px-4 text-base font-semibold text-white disabled:opacity-50"
                    disabled={!tag.broker_other_name?.trim()}
                    onClick={() => setEditing(false)}
                  >
                    {t("broker.done")}
                  </button>
                </div>
              )}
              {allowLater && (
                <button
                  type="button"
                  aria-pressed={value === "later"}
                  className={`${row} ${value === "later" ? chosen : ""}`}
                  onClick={() => pick("later")}
                >
                  <span className="flex flex-col"><b>{t("broker.later")}</b><span className="text-sm font-normal text-slate-600">{t("broker.later_hint")}</span></span>
                </button>
              )}
              <div className="my-1.5 h-px bg-slate-200" />
              <p className="px-3 py-2 text-base text-slate-600">{t("broker.type_to_search", { n: total })}</p>
            </>
          )}
          {list && query.trim() && (
            <>
              <div className={head}>{t("broker.all_brokers")}</div>
              {mine.filter((b) => searchBrokers([b], query, 1).length).map((b) => brokerRow(b, t("broker.used_on", { n: list.used[b.id] ?? 0 })))}
              {results.map((b) => brokerRow(b, b.reg ? t("broker.irdai_no", { n: b.reg }) : ""))}
              {results.length === 0 && !mine.some((b) => searchBrokers([b], query, 1).length) && (
                <p className="px-3 py-3 text-base text-slate-600">{t("broker.no_match")}</p>
              )}
              {results.length >= 40 && <p className="px-3 py-2 text-sm text-slate-600">{t("broker.more")}</p>}
              <div className="my-1.5 h-px bg-slate-200" />
              {/* Not found: keep what they typed as the broker's name, ready to check and save. */}
              <button
                type="button"
                className={row}
                onClick={() => {
                  pick(keepRef({ sold_via: "other", broker_id: null, broker_other_name: query.trim().slice(0, 120) }));
                  setEditing(true);
                  setQuery("");
                }}
              >
                <span className="flex flex-col"><b>{t("broker.other")}</b><span className="text-sm font-normal text-slate-600">{t("broker.other_use", { name: query.trim() })}</span></span>
              </button>
            </>
          )}
        </div>
      </div>
      {!query.trim() && list && <p className="mt-1.5 text-sm text-slate-600">{t("broker.star_hint")}</p>}
      {error && <p role="alert" className="mt-1.5 text-sm font-semibold text-rose-700">{error}</p>}
    </div>
  );
}

/** The value as the server wants it, or a message saying what is missing. */
export function checkPicked(v: PickerValue, t: (k: string) => string): { ok: true; tag: BrokerTag | "later" } | { ok: false; message: string } {
  if (v === null) return { ok: false, message: t("broker.pick_needed") };
  if (v === "later") return { ok: true, tag: v };
  if (!v.sold_via) return { ok: false, message: t("broker.pick_needed") };
  if (v.sold_via === "other" && !v.broker_other_name?.trim()) return { ok: false, message: t("broker.other_needed") };
  return { ok: true, tag: { ...v, broker_other_name: v.broker_other_name?.trim() || null, broker_ref: v.broker_ref?.trim() || null } };
}
