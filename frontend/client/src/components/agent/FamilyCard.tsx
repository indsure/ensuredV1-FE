import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { Loader2, Users } from "lucide-react";

import { useAgent } from "@/context/AgentContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/hooks/use-toast";
import { useLanguage } from "@/i18n/LanguageContext";
import { fetchCustomers, type Customer } from "@/lib/customers";
import {
  dismissPair,
  familySuggestions,
  fetchDismissed,
  fetchFamilies,
  joinFamily,
  leaveFamily,
  type Family,
  type FamilyReason,
} from "@/lib/families";

/**
 * The customer's family, and people who may belong in it. Only ever a suggestion with its
 * reason; the advisor taps "Add to family" or "Not family" (never shown again).
 * Renders nothing on a database without migration 044.
 */
export default function FamilyCard({
  customer,
  nominees,
  onChanged,
}: {
  customer: Customer;
  /** Nominee names on this customer's own policies. */
  nominees: string[];
  onChanged: () => void;
}) {
  const { agent } = useAgent();
  const { t } = useLanguage();
  const [all, setAll] = useState<Customer[]>([]);
  const [families, setFamilies] = useState<Family[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!agent?.agentId) return;
    try {
      const [c, f, d] = await Promise.all([fetchCustomers(agent.agentId), fetchFamilies(agent.agentId), fetchDismissed(agent.agentId)]);
      setAll(c);
      setFamilies(f);
      setDismissed(d);
      setReady(true);
    } catch {
      setReady(false); // no family tables yet: hide the card
    }
  }, [agent?.agentId]);

  useEffect(() => { void load(); }, [load]);

  const me = all.find((c) => c.id === customer.id) ?? customer;
  const family = me.family_id ? families.find((f) => f.id === me.family_id) ?? null : null;
  const members = useMemo(() => (me.family_id ? all.filter((c) => c.family_id === me.family_id && c.id !== me.id) : []), [all, me]);
  const suggestions = useMemo(() => familySuggestions(me, all, dismissed, nominees), [me, all, dismissed, nominees]);

  const reasonText = (r: FamilyReason) =>
    r.key === "middle_is_first" ? t("family.reason_middle_is_first", { who: r.who, name: r.name })
    : r.key === "same_middle" ? t("family.reason_same_middle", { name: r.name })
    : r.key === "nominee" ? t("family.reason_nominee", { who: r.who })
    : t(`family.reason_${r.key}`);

  async function act(key: string, fn: () => Promise<unknown>, done: string) {
    setBusy(key);
    try {
      await fn();
      toast({ variant: "success", title: done });
      await load();
      onChanged();
    } catch (e: unknown) {
      toast({ variant: "destructive", title: t("family.failed"), description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  }

  if (!ready || agent?.limitedFree) return null;
  if (!family && suggestions.length === 0) return null;

  return (
    <Card className="border-slate-100 shadow-sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Users className="h-5 w-5 text-[#0D9488]" /> {family?.name ?? t("family.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {family && (
          <div className="space-y-2">
            <p className="text-sm font-semibold text-slate-600">{t("family.members")}</p>
            {members.length === 0 && <p className="text-base text-slate-500">{t("family.none")}</p>}
            <div className="flex flex-wrap gap-2">
              {members.map((m) => (
                <Link key={m.id} href={`/agent/customers/${m.id}`} className="inline-flex min-h-11 items-center rounded-lg border border-slate-200 px-3 text-base font-semibold text-slate-800 hover:border-[#0D9488]/40 hover:bg-teal-50/40">
                  {m.name}
                </Link>
              ))}
            </div>
            <Button variant="outline" className="min-h-11 border-slate-200 bg-white text-slate-600" disabled={busy !== null}
              onClick={() => void act("leave", () => leaveFamily(me.id), t("family.removed"))}>
              {busy === "leave" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} {t("family.leave")}
            </Button>
          </div>
        )}

        {suggestions.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-semibold text-amber-700">{t("family.may_be")}</p>
            {suggestions.map(({ customer: c, reason }) => (
              <div key={c.id} className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <Link href={`/agent/customers/${c.id}`} className="text-base font-semibold text-slate-900 hover:underline">{c.name}</Link>
                  <p className="text-sm text-amber-800">{reasonText(reason)}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button className="min-h-11 bg-[#0D9488] hover:bg-[#0f766e]" disabled={busy !== null}
                    onClick={() => void act(`add:${c.id}`, () => joinFamily(agent!.agentId!, me, c), t("family.added"))}>
                    {busy === `add:${c.id}` && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} {t("family.add")}
                  </Button>
                  <Button variant="outline" className="min-h-11 border-slate-200 bg-white" disabled={busy !== null}
                    onClick={() => void act(`no:${c.id}`, () => dismissPair(agent!.agentId!, me.id, c.id), t("family.dismissed"))}>
                    {t("family.not")}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
