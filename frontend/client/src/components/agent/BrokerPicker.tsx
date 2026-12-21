/**
 * Picks who a policy was sold through (migrations 050 and 053). My brokers first, then Direct; typing
 * searches the IRDAI list too, and a name that is not there can be added to my own list on the spot.
 * Every choice is the advisor's tap: nothing is picked for them. Rows are at least 48px with 16px
 * text (advisors are mostly 40+, on phones).
 *
 * A name typed as "Other" before the redesign still shows; new ones are added as brokers instead, so
 * their policies can be counted together.
 */
import { useMemo, useState } from "react";
import { Loader2, Search } from "lucide-react";

import { useLanguage } from "@/i18n/LanguageContext";
import { problemText } from "@/lib/api";
import {
  NOT_SET, addBroker, brokerName, myBrokers, sameName, searchBrokers, type BrokerList, type BrokerTag,
} from "@/lib/brokers";

export type PickerValue = BrokerTag | "later" | null;

interface Props {
  value: PickerValue;
  onChange: (v: BrokerTag | "later") => void;
  list: BrokerList | null;
  /** Called after a broker is added, so the page can read the list again. */
  onListChanged?: () => void;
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
const head = "px-3 pb-1 pt-2 text-[15px] font-semibold text-slate-600";
const FOUND_MAX = 40;

export default function BrokerPicker({ value, onChange, list, onListChanged, allowLater, error, labelId, startOpen }: Props) {
  const { t } = useLanguage();
  const [editing, setEditing] = useState(value === null || !!startOpen);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  /** Just added here: its name, until the list is read again. */
  const [added, setAdded] = useState<{ id: string; name: string } | null>(null);

  const q = query.trim();
  const mine = useMemo(() => myBrokers(list).filter((b) => b.active && !b.archived), [list]);
  const found = useMemo(() => {
    if (!q || !list) return { mine: [], rest: [] };
    const ids = new Set(mine.map((b) => b.id));
    return {
      mine: mine.filter((b) => searchBrokers([b], q, 1).length),
      rest: searchBrokers(list.brokers.filter((b) => !ids.has(b.id)), q, FOUND_MAX),
    };
  }, [q, list, mine]);
  const nothing = !found.mine.length && !found.rest.length;
  const exact = [...found.mine, ...found.rest].some((b) => sameName(b.name, q));
  const tag: BrokerTag = value && value !== "later" ? value : NOT_SET;

  function pick(v: BrokerTag | "later") {
    onChange(v);
    setEditing(false);
    setQuery("");
    setAddError(null);
  }
  const keepRef = (v: Omit<BrokerTag, "broker_ref">): BrokerTag => ({ ...v, broker_ref: tag.broker_ref });
  const pickBroker = (id: string) => pick(keepRef({ sold_via: "broker", broker_id: id, broker_other_name: null }));

  async function addTyped() {
    setAdding(true);
    setAddError(null);
    try {
      const r = await addBroker({ name: q });
      setAdded({ id: r.id, name: r.name });
      pickBroker(r.id);
      onListChanged?.();
    } catch (e) {
      setAddError(problemText(e, t));
    } finally {
      setAdding(false);
    }
  }

  if (!editing && value !== null) {
    const known = value !== "later" && value.broker_id && list?.brokers.some((b) => b.id === value.broker_id);
    const label = value === "later" ? t("broker.later")
      : !known && added && added.id === value.broker_id ? added.name
      : brokerName(value, list, t) ?? t("broker.not_set");
    return (
      <div>
        <div className={`flex min-h-12 items-center justify-between gap-3 rounded-lg border bg-white py-1 pl-3 pr-1.5 ${error ? "border-rose-600" : "border-slate-400"}`}>
          <span className="min-w-0 break-words text-base font-semibold text-slate-900">{label}</span>
          <button type="button" className="min-h-11 shrink-0 rounded-lg px-3 text-base font-bold text-[#0F766E] hover:bg-[#F0FDFA]" onClick={() => setEditing(true)}>
            {t("broker.change")}
          </button>
        </div>
        {error && <p role="alert" className="mt-1.5 text-base font-semibold text-rose-700">{error}</p>}
      </div>
    );
  }

  const option = (key: string, text: string, note: string, on: boolean, go: () => void) => (
    <button key={key} type="button" aria-pressed={on} className={`${row} ${on ? chosen : ""}`} onClick={go}>
      <span className="min-w-0 break-words font-semibold">{text}</span>
      {note && <span className="shrink-0 text-[15px] font-normal text-slate-600">{note}</span>}
    </button>
  );
  const isOn = (id: string) => value !== "later" && tag.sold_via === "broker" && tag.broker_id === id;
  const useNote = (b: { policies: number; own?: boolean }) =>
    b.policies ? t(b.policies === 1 ? "broker.one_policy" : "broker.n_policies", { n: b.policies }) : b.own ? t("broker.added_by_you") : "";

  return (
    <div>
      <div className={`overflow-hidden rounded-lg border-2 ${error ? "border-rose-600" : "border-[#0F766E]"} bg-white`}>
        <label className="flex items-center gap-2 border-b border-slate-200 px-3">
          <Search className="h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
          <span className="sr-only">{t("broker.type_name")}</span>
          <input
            aria-describedby={labelId}
            className="h-12 min-w-0 flex-1 border-0 bg-transparent text-base text-slate-900 outline-none placeholder:text-slate-500"
            placeholder={t("broker.type_name")}
            value={query}
            maxLength={160}
            onChange={(e) => { setQuery(e.target.value); setAddError(null); }}
          />
        </label>
        <div className="max-h-[440px] overflow-y-auto p-2">
          {!list && <p className="px-3 py-3 text-base text-slate-600">{t("broker.loading")}</p>}
          {list && !q && (
            <>
              {mine.length > 0 && <div className={head}>{t("broker.my_brokers")}</div>}
              {mine.map((b) => option(b.id, b.name, useNote(b), isOn(b.id), () => pickBroker(b.id)))}
              {option("direct", t("broker.direct"), t("broker.direct_hint"), value !== "later" && tag.sold_via === "direct",
                () => pick(keepRef({ sold_via: "direct", broker_id: null, broker_other_name: null })))}
              {allowLater && option("later", t("broker.later"), "", value === "later", () => pick("later"))}
              <p className="px-3 py-2 text-[15px] text-slate-600">{t("broker.type_to_find")}</p>
            </>
          )}
          {list && q && (
            <>
              <div className={head} aria-live="polite">{nothing ? t("broker.none_found") : t("broker.matching")}</div>
              {found.mine.map((b) => option(b.id, b.name, useNote(b), isOn(b.id), () => pickBroker(b.id)))}
              {found.rest.map((b) => option(b.id, b.name, b.reg ? t("broker.irdai_no", { n: b.reg }) : "", isOn(b.id), () => pickBroker(b.id)))}
              {found.rest.length >= FOUND_MAX && <p className="px-3 py-2 text-[15px] text-slate-600">{t("broker.more")}</p>}
              {!exact && (
                <button type="button" className={`${row} font-semibold text-[#0F766E]`} disabled={adding} onClick={() => void addTyped()}>
                  <span className="min-w-0 break-words">{t("broker.add_mine", { name: q })}</span>
                  {adding && <Loader2 className="h-5 w-5 shrink-0 animate-spin" />}
                </button>
              )}
              {addError && <p role="alert" className="px-3 py-2 text-base font-semibold text-rose-700">{addError}</p>}
            </>
          )}
        </div>
      </div>
      {error && <p role="alert" className="mt-1.5 text-base font-semibold text-rose-700">{error}</p>}
    </div>
  );
}

/** The value as the server wants it, or a message saying what is missing. */
export function checkPicked(v: PickerValue, t: (k: string) => string): { ok: true; tag: BrokerTag | "later" } | { ok: false; message: string } {
  if (v === "later") return { ok: true, tag: v };
  if (!v?.sold_via) return { ok: false, message: t("broker.pick_needed") };
  if (v.sold_via === "other" && !v.broker_other_name?.trim()) return { ok: false, message: t("broker.pick_needed") };
  return { ok: true, tag: { ...v, broker_other_name: v.broker_other_name?.trim() || null, broker_ref: v.broker_ref?.trim() || null } };
}
