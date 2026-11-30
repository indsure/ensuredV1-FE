import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Loader2, MessageCircle, Phone, Plus, Sparkles, UserRound, X } from "lucide-react";
import { format } from "date-fns";

import { useAgent } from "@/context/AgentContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/use-toast";
import { useLanguage } from "@/i18n/LanguageContext";
import { dateLocale } from "@/i18n";
import { waHref } from "@/lib/leads";
import {
  createCustomer,
  fetchCustomers,
  patchCustomer,
  suggestCustomers,
  tagPolicyToCustomer,
  type Customer,
} from "@/lib/customers";
import { phoneKey } from "@shared/personNames";
import type { HolderDetails } from "@shared/holderDetails";

/**
 * Sidebar card on PolicyDetail: shows which customer this policy belongs to,
 * or lets the agent tag one — with auto-suggestions from the policyholder's
 * name/phone/email, a search box, and one-click "create & tag".
 *
 * `read` is what the reader found on the document (DOB, mobile, email). It is never saved to
 * the customer on its own: a new customer is created with it on one tap, and an existing
 * customer's EMPTY fields get a "Save" button each. A different number on file is shown
 * side by side, both tap-to-call and tap-to-WhatsApp, never overwritten.
 */
export default function CustomerTagCard({
  clientId,
  customerId,
  hint,
  read = null,
  link,
  onChanged,
}: {
  /** The `clients` row being tagged. Unused when `link` is given. */
  clientId: string;
  customerId: string | null;
  hint: { name?: string | null; phone?: string | null; email?: string | null };
  read?: HolderDetails | null;
  /** Saves the choice somewhere else than `clients.customer_id`: an LIC policy, which lives in
   *  LIC's own sheets (migration 045). Defaults to tagging the `clients` row. */
  link?: (customerId: string | null) => Promise<void>;
  onChanged: () => void;
}) {
  const save = link ?? ((id: string | null) => tagPolicyToCustomer(clientId, id));
  const { agent } = useAgent();
  const [, setLocation] = useLocation();
  const { t, locale } = useLanguage();
  const dobText = (d: string) => format(new Date(`${d.slice(0, 10)}T00:00:00`), "d MMM yyyy", { locale: dateLocale(locale) });
  // suggestCustomers() returns English reasons; show them in the UI language.
  const REASON_KEY: Record<string, string> = {
    "Same name and birthday": "tag_card.reason_name_dob",
    "Same phone number": "tag_card.reason_phone",
    "Same email": "tag_card.reason_email",
    "Name matches": "tag_card.reason_name",
    "Similar name": "tag_card.reason_similar",
  };
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    if (!agent?.agentId) return;
    setLoading(true);
    try {
      setCustomers(await fetchCustomers(agent.agentId));
    } catch {
      // non-fatal — the card degrades to "create new" only
    } finally {
      setLoading(false);
    }
  }, [agent?.agentId]);

  useEffect(() => { void load(); }, [load]);

  const current = useMemo(
    () => (customerId ? customers.find(c => c.id === customerId) ?? null : null),
    [customers, customerId]
  );

  const suggestions = useMemo(
    () => (customerId ? [] : suggestCustomers(customers, { ...hint, dob: read?.dob ?? null }, 3)),
    [customers, customerId, hint, read?.dob]
  );

  /* What the document says that the linked customer does not have yet (fill), or has
     differently (shown, never overwritten). */
  const readPhone = read?.mobile || null;
  type Fill = { key: "dob" | "phone" | "email"; value: string; shown: string };
  const fill = useMemo(() => {
    const out: Fill[] = [];
    if (!current || !read) return out;
    if (read.dob && !current.dob) out.push({ key: "dob", value: read.dob, shown: dobText(read.dob) });
    if (readPhone && !current.phone) out.push({ key: "phone", value: readPhone, shown: readPhone });
    if (read.email && !current.email) out.push({ key: "email", value: read.email, shown: read.email });
    return out;
  }, [current, read, readPhone, locale]);
  const phoneClash = !!(current?.phone && readPhone && phoneKey(current.phone) !== readPhone);

  async function saveField(key: Fill["key"], value: string) {
    if (!current) return;
    setBusy(true);
    try {
      await patchCustomer(current.id, { [key]: value });
      toast({ variant: "success", title: t("tag_card.saved") });
      await load();
    } catch (e: unknown) {
      toast({ variant: "destructive", title: t("tag_card.save_failed"), description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  const searchResults = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return [];
    const suggestedIds = new Set(suggestions.map(s => s.customer.id));
    return customers
      .filter(c => !suggestedIds.has(c.id))
      .filter(c =>
        c.name.toLowerCase().includes(q) ||
        (c.phone ?? "").includes(q) ||
        (c.email ?? "").toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [customers, search, suggestions]);

  async function tag(targetCustomerId: string | null) {
    setBusy(true);
    try {
      await save(targetCustomerId);
      toast({ variant: "success", title: targetCustomerId ? t("customer_detail.tagged") : t("customer_detail.untagged") });
      setSearch("");
      onChanged();
    } catch (e: unknown) {
      toast({ variant: "destructive", title: t("tag_card.could_not_update"), description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  async function createAndTag() {
    if (!agent?.agentId) return;
    const name = (hint.name ?? "").trim();
    if (!name) {
      toast({ variant: "destructive", title: t("tag_card.no_holder"), description: t("tag_card.no_holder_desc") });
      return;
    }
    setBusy(true);
    try {
      const created = await createCustomer(agent.agentId, {
        name,
        phone: hint.phone || read?.mobile || null,
        email: hint.email || read?.email || null,
        dob: read?.dob ?? null,
      });
      await save(created.id);
      toast({ variant: "success", title: t("tag_card.created"), description: t("tag_card.created_desc", { name }) });
      onChanged();
    } catch (e: unknown) {
      toast({ variant: "destructive", title: t("tag_card.create_failed"), description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="border-slate-100 shadow-sm">
      <CardHeader><CardTitle>{t("tag_card.title")}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {loading && <div className="text-sm text-slate-400">{t("tag_card.loading")}</div>}

        {!loading && current && (
          <>
            <div className="flex items-start gap-3 rounded-xl border border-[#0D9488]/15 bg-[#0D9488]/5 p-4">
              <UserRound className="mt-0.5 h-5 w-5 text-[#0D9488] shrink-0" />
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 truncate">{current.name}</div>
                <div className="text-sm text-slate-500 truncate">
                  {[current.phone, current.city].filter(Boolean).join(" · ") || t("tag_card.no_contact")}
                </div>
              </div>
            </div>
            {fill.length > 0 && (
              <div className="space-y-2 rounded-xl border border-slate-200 p-3">
                <p className="text-sm font-semibold text-slate-700">{t("tag_card.from_policy")}</p>
                {fill.map((f) => (
                  <div key={f.key} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 text-sm text-slate-700">
                      <span className="text-slate-500">{t(`tag_card.field_${f.key}`)}: </span>
                      <span className="font-semibold break-all">{f.shown}</span>
                    </span>
                    <Button size="sm" variant="outline" className="min-h-11 shrink-0 border-slate-200 bg-white" disabled={busy} onClick={() => void saveField(f.key, f.value)}>
                      {t("tag_card.save")}
                    </Button>
                  </div>
                ))}
                <p className="text-sm text-slate-500">{t("tag_card.check_first")}</p>
              </div>
            )}
            {phoneClash && current.phone && readPhone && (
              <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                <p>{t("tag_card.differs", { policy: readPhone, customer: current.phone })}</p>
                {[readPhone, current.phone].map((num) => {
                  const wa = waHref(num);
                  return (
                    <div key={num} className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{num}</span>
                      <a href={`tel:${num}`} className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-amber-300 bg-white px-3 font-semibold"><Phone className="h-4 w-4" /> {t("tag_card.call")}</a>
                      {wa && (
                        <a href={wa} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-green-600 px-3 font-semibold text-white"><MessageCircle className="h-4 w-4" /> {t("tag_card.whatsapp")}</a>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <Button
              className="w-full bg-[#0D9488] hover:bg-[#0f766e]"
              onClick={() => setLocation(`/agent/customers/${current.id}`)}
            >
              {t("tag_card.view_portfolio")}
            </Button>
            <Button
              variant="outline"
              className="w-full border-slate-200 bg-white text-slate-500"
              onClick={() => void tag(null)}
              disabled={busy}
            >
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <X className="mr-2 h-4 w-4" />}
              {t("tag_card.untag")}
            </Button>
          </>
        )}

        {/* Tagged, but the customer record is gone or still loading its list */}
        {!loading && customerId && !current && (
          <Button variant="outline" className="w-full border-slate-200 bg-white" onClick={() => void tag(null)} disabled={busy}>
            {t("tag_card.untag_missing")}
          </Button>
        )}

        {!loading && !customerId && (
          <>
            {suggestions.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-black uppercase tracking-widest text-slate-400 flex items-center gap-1">
                  <Sparkles className="h-3 w-3 text-amber-400" /> {t("tag_card.suggested")}
                </p>
                {suggestions.map(({ customer, reason }) => (
                  <button
                    key={customer.id}
                    onClick={() => void tag(customer.id)}
                    disabled={busy}
                    className="w-full rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-left hover:border-amber-300 hover:bg-amber-50 transition-colors disabled:opacity-50"
                  >
                    <div className="font-semibold text-slate-800 text-sm">{customer.name}</div>
                    <div className="text-sm text-amber-700 font-medium">{t("tag_card.click_to_tag", { reason: REASON_KEY[reason] ? t(REASON_KEY[reason]) : reason })}</div>
                  </button>
                ))}
              </div>
            )}

            <Input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={customers.length > 0 ? t("tag_card.search") : t("tag_card.none_yet")}
              disabled={customers.length === 0}
            />
            {searchResults.map(c => (
              <button
                key={c.id}
                onClick={() => void tag(c.id)}
                disabled={busy}
                className="w-full rounded-lg border border-slate-100 p-2.5 text-left hover:border-[#0D9488]/30 hover:bg-teal-50/40 transition-colors disabled:opacity-50"
              >
                <span className="text-sm font-semibold text-slate-700">{c.name}</span>
                {c.phone && <span className="ml-2 text-xs text-slate-400">{c.phone}</span>}
              </button>
            ))}
            {search && searchResults.length === 0 && (
              <p className="text-xs text-slate-400 italic px-1">{t("tag_card.no_match", { query: search })}</p>
            )}

            {/* A strong match (same name, phone, email or birthday) means this person is
                probably already a customer; a weak "similar name" should not hide this. */}
            {read && !suggestions.some((x) => x.score >= 80) && (hint.name ?? "").trim() ? (
              <div className="space-y-2 rounded-xl border border-[#0D9488]/25 bg-[#0D9488]/5 p-3">
                <p className="text-sm font-semibold text-slate-800">{t("tag_card.new_customer")}</p>
                <p className="text-sm text-slate-600">{t("tag_card.new_customer_desc")}</p>
                <p className="text-sm text-slate-800 break-words">
                  <span className="font-semibold">{(hint.name ?? "").trim()}</span>
                  {[read.dob ? t("book.born", { date: dobText(read.dob) }) : null, hint.phone || read.mobile, hint.email || read.email]
                    .filter(Boolean)
                    .map((x) => ` · ${x}`)
                    .join("")}
                </p>
                <Button className="min-h-11 w-full bg-[#0D9488] hover:bg-[#0f766e]" onClick={createAndTag} disabled={busy}>
                  {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
                  {t("tag_card.add_customer", { name: (hint.name ?? "").trim() })}
                </Button>
              </div>
            ) : (
              <Button
                variant="outline"
                className="w-full border-slate-200 bg-white"
                onClick={createAndTag}
                disabled={busy || !(hint.name ?? "").trim()}
              >
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
                {t("tag_card.create_and_tag", { name: (hint.name ?? "").trim() || t("tag_card.customer_word") })}
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
