/**
 * Earnings > Partners: the POSPs and partner agents the advisor shares commission with. What was
 * agreed, settled and left with each, both ways (I give them / they give me when they hold the
 * broker's payout). One partner's page lists every policy and payment with them.
 * Names, phones and emails here are typed by the advisor; Call and WhatsApp open the phone's own apps.
 */
import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { Loader2, MessageCircle, Phone } from "lucide-react";

import { BackLink } from "@/components/agent/BackLink";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/use-toast";
import { intlLocale } from "@/i18n";
import { useLanguage } from "@/i18n/LanguageContext";
import {
  addPartner, archivePartner, brokerLabel, day, deletePartner, editPartner, rupees, statusText, STATUS_TONE, telHref, waHref,
  type EarnCtx, type PartnerBody, type PartnerDetail,
} from "@/lib/earnings";
import { typeLabel } from "@/lib/insuranceTypes";
import { partnerRows } from "@shared/commission";

const card = "rounded-xl border border-slate-200 bg-white";

export function Contact({ p, compact = false }: { p: Pick<PartnerDetail, "phone" | "name">; compact?: boolean }) {
  const { t } = useLanguage();
  if (!p.phone) return null;
  const cls = `inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-base font-semibold text-slate-800 hover:bg-slate-50`;
  return (
    <span className="inline-flex flex-wrap gap-2" data-no-print>
      <a className={cls} href={telHref(p.phone)} onClick={(e) => e.stopPropagation()}>
        <Phone className="h-4 w-4" />{compact ? t("earn.call") : t("earn.call_who", { name: p.name })}
      </a>
      <a className={cls} href={waHref(p.phone)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
        <MessageCircle className="h-4 w-4" />{compact ? t("earn.whatsapp") : t("earn.whatsapp_who", { name: p.name })}
      </a>
    </span>
  );
}

/** Add or change a partner. */
export function PartnerForm({ start, onDone, onCancel }: { start?: PartnerDetail; onDone: (id: string) => void; onCancel: () => void }) {
  const { t } = useLanguage();
  const [v, setV] = useState<PartnerBody>({
    name: start?.name ?? "", kind: start?.kind ?? "posp", phone: start?.phone ?? "", email: start?.email ?? "",
    code: start?.code ?? "", note: start?.note ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof PartnerBody) => (e: React.ChangeEvent<HTMLInputElement>) => { setV({ ...v, [k]: e.target.value }); setError(null); };

  async function save() {
    if (!v.name.trim()) { setError(t("earn.pt_name_needed")); return; }
    setSaving(true);
    try {
      if (start) { await editPartner(start.id, v); onDone(start.id); }
      else { const r = await addPartner(v); onDone(r.id); }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("earn.save_failed"));
    } finally {
      setSaving(false);
    }
  }

  const label = "block text-sm font-semibold text-slate-700";
  return (
    <div className="space-y-3 rounded-xl border border-[#99F6E4] bg-[#F0FDFA] p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>{t("earn.pt_name")}
          <Input className="mt-1 h-11 bg-white text-base" maxLength={120} value={v.name} onChange={set("name")} autoFocus />
        </label>
        <fieldset>
          <legend className={label}>{t("earn.pt_kind")}</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {(["posp", "agent"] as const).map((k) => (
              <label key={k} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-base ${v.kind === k ? "border-[#0F766E] bg-white font-semibold" : "border-slate-300 bg-white"}`}>
                <input type="radio" name="partner-kind" className="accent-[#0F766E]" checked={v.kind === k} onChange={() => setV({ ...v, kind: k })} />
                {t(k === "posp" ? "earn.posp" : "earn.partner_agent")}
              </label>
            ))}
          </div>
        </fieldset>
        <label className={label}>{t("earn.pt_phone")} <span className="font-normal text-slate-600">{t("broker.optional")}</span>
          <Input className="mt-1 h-11 bg-white text-base" inputMode="tel" maxLength={20} value={v.phone} onChange={set("phone")} />
        </label>
        <label className={label}>{t("earn.pt_email")} <span className="font-normal text-slate-600">{t("broker.optional")}</span>
          <Input className="mt-1 h-11 bg-white text-base" type="email" maxLength={200} value={v.email} onChange={set("email")} />
        </label>
        <label className={label}>{t("earn.pt_code")} <span className="font-normal text-slate-600">{t("broker.optional")}</span>
          <Input className="mt-1 h-11 bg-white text-base" maxLength={40} value={v.code} onChange={set("code")} />
        </label>
        <label className={label}>{t("earn.pt_note")} <span className="font-normal text-slate-600">{t("broker.optional")}</span>
          <Input className="mt-1 h-11 bg-white text-base" maxLength={500} value={v.note} onChange={set("note")} />
        </label>
      </div>
      {error && <p role="alert" className="text-base font-semibold text-rose-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11 bg-[#0F766E] px-5 text-base hover:bg-[#115E59]" disabled={saving} onClick={() => void save()}>
          {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t(start ? "earn.pt_save" : "earn.pt_add_save")}
        </Button>
        <Button variant="outline" className="min-h-11 border-slate-300 bg-white text-base" onClick={onCancel}>{t("common.cancel")}</Button>
      </div>
    </div>
  );
}

export default function EarningsPartners({ ctx, partnerId }: { ctx: EarnCtx; partnerId: string | null }) {
  const { t } = useLanguage();
  const [, go] = useLocation();
  const [kind, setKind] = useState<"all" | "posp" | "agent">("all");
  const [showArchived, setShowArchived] = useState(false);
  const [adding, setAdding] = useState(false);
  const rows = useMemo(() => partnerRows(ctx.all, ctx.book.partners), [ctx.all, ctx.book.partners]);
  const details = useMemo(() => new Map(ctx.book.partnerDetails.map((p) => [p.id, p])), [ctx.book.partnerDetails]);

  if (partnerId) {
    const p = details.get(partnerId);
    if (!p) return <div className="space-y-4"><BackLink to="/agent/earnings/partners" label={t("earn.back_partners")} /><p className="text-base text-slate-700">{t("earn.pt_not_found")}</p></div>;
    return <PartnerPage ctx={ctx} p={p} />;
  }

  const visible = rows.filter((r) => (kind === "all" || r.partner.kind === kind) && (showArchived || !r.partner.archived));
  const n = (k: "posp" | "agent" | "all") => rows.filter((r) => !r.partner.archived && (k === "all" || r.partner.kind === k)).length;
  const archivedCount = rows.filter((r) => r.partner.archived).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3" data-no-print>
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("earn.tab_partners")}>
          {(["all", "posp", "agent"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k}
              className={`min-h-11 rounded-full border px-4 text-base font-semibold ${kind === k ? "border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]" : "border-slate-300 bg-white text-slate-700"}`}
              onClick={() => setKind(k)}>
              {t(`earn.pt_filter_${k}`, { n: n(k) })}
            </button>
          ))}
        </div>
        {!adding && <Button className="min-h-11 bg-[#0F766E] px-5 text-base hover:bg-[#115E59]" onClick={() => setAdding(true)}>{t("earn.pt_add")}</Button>}
      </div>

      {adding && (
        <PartnerForm onCancel={() => setAdding(false)} onDone={async () => {
          setAdding(false);
          toast({ variant: "success", title: t("earn.pt_added") });
          await ctx.reload();
        }} />
      )}

      {rows.length === 0 && !adding && (
        <div className={`${card} p-6 text-base text-slate-700`}>{t("earn.pt_none")}</div>
      )}

      {visible.length > 0 && (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full min-w-[760px] text-left text-base">
            <thead className="text-sm text-slate-500">
              <tr>
                <th className="px-5 py-3 font-semibold">{t("earn.th_partner")}</th>
                <th className="px-3 py-3 text-right font-semibold">{t("earn.th_policies")}</th>
                <th className="px-3 py-3 font-semibold">{t("earn.th_agreed")}</th>
                <th className="px-3 py-3 font-semibold">{t("earn.th_settled")}</th>
                <th className="px-3 py-3 font-semibold">{t("earn.th_left_partner")}</th>
                <th className="px-5 py-3 font-semibold" data-no-print>{t("earn.th_contact")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.map((r) => {
                const d = details.get(r.partner.id);
                const both = [
                  r.give.agreed > 0 || r.get.agreed === 0 ? { dir: "give" as const, ...r.give, settled: r.give.paid, left: r.give.owe } : null,
                  r.get.agreed > 0 ? { dir: "get" as const, ...r.get, settled: r.get.came, left: r.get.toCome } : null,
                ].filter(Boolean) as { dir: "give" | "get"; agreed: number; settled: number; left: number; late: number }[];
                return (
                  <tr key={r.partner.id} className="cursor-pointer align-top hover:bg-slate-50" onClick={() => go(`/agent/earnings/partners/${r.partner.id}`)}>
                    <td className="px-5 py-3">
                      <Link href={`/agent/earnings/partners/${r.partner.id}`} className="font-semibold text-slate-900 hover:underline" onClick={(e) => e.stopPropagation()}>{r.partner.name}</Link>
                      <div className="text-sm text-slate-600">{t(r.partner.kind === "posp" ? "earn.posp" : "earn.partner_agent")}{r.partner.archived ? ` · ${t("earn.pt_archived")}` : ""}</div>
                    </td>
                    <td className="px-3 py-3 text-right text-slate-900">{r.policies}</td>
                    <td className="px-3 py-3">{both.map((b) => <div key={b.dir}><span className="font-semibold text-slate-900">{rupees(b.agreed)}</span> <span className="text-sm text-slate-600">{t(b.dir === "give" ? "earn.i_give" : "earn.they_give")}</span></div>)}</td>
                    <td className="px-3 py-3 text-slate-700">{both.map((b) => <div key={b.dir}>{t(b.dir === "give" ? "earn.paid_amt" : "earn.came_amt", { amt: rupees(b.settled) })}</div>)}</td>
                    <td className="px-3 py-3">{both.map((b) => (
                      <div key={b.dir}>
                        <span className="font-semibold text-slate-900">{t(b.dir === "give" ? "earn.i_owe_amt" : "earn.to_come_amt", { amt: rupees(b.left) })}</span>
                        {b.late > 0 && <span className="ml-2 text-sm font-semibold text-rose-700">{t("earn.late_amt", { amt: rupees(b.late) })}</span>}
                      </div>
                    ))}</td>
                    <td className="px-5 py-3" data-no-print>{d && <Contact p={d} compact />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {archivedCount > 0 && (
        <button type="button" className="min-h-11 text-base font-semibold text-[#0F766E] underline" onClick={() => setShowArchived((s) => !s)} data-no-print>
          {showArchived ? t("earn.pt_hide_archived") : t("earn.pt_show_archived", { n: archivedCount })}
        </button>
      )}
    </div>
  );
}

function PartnerPage({ ctx, p }: { ctx: EarnCtx; p: PartnerDetail }) {
  const { t, locale } = useLanguage();
  const loc = intlLocale(locale);
  const [, go] = useLocation();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const row = partnerRows(ctx.all, ctx.book.partners).find((r) => r.partner.id === p.id);

  const lines = useMemo(() => ctx.all.flatMap((pc) =>
    pc.lines.filter((l) => l.from.kind === "partner" && l.from.partner_id === p.id).map((l) => ({ pc, l }))), [ctx.all, p.id]);
  const shareIds = new Set(ctx.book.shares.filter((s) => s.partner_id === p.id).map((s) => s.id));
  const holderOf = new Set(ctx.book.records.filter((r) => r.holder_partner_id === p.id).map((r) => r.client_id));
  // Policies this partner is on, as a share or as the one holding the broker's money: the server's
  // own rule for whether they can be deleted (it checks again).
  const onPolicies = new Set([...ctx.book.shares.filter((s) => s.partner_id === p.id).map((s) => s.client_id), ...holderOf]).size;
  const [askDelete, setAskDelete] = useState(false);
  const [inUse, setInUse] = useState(false);
  const policyById = new Map(ctx.book.policies.map((x) => [x.id, x]));
  const payments = ctx.book.payments
    .filter((x) => (x.share_id && shareIds.has(x.share_id)) || (!x.share_id && holderOf.has(x.client_id)))
    .sort((a, b) => b.paid_on.localeCompare(a.paid_on));

  async function archive(on: boolean) {
    setBusy(true);
    try {
      await archivePartner(p.id, on);
      toast({ variant: "success", title: t(on ? "earn.pt_archived_done" : "earn.pt_restored") });
      await ctx.reload();
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : t("earn.save_failed") });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await deletePartner(p.id);
      toast({ variant: "success", title: t("earn.pt_deleted") });
      go("/agent/earnings/partners");
      await ctx.reload();
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : t("earn.save_failed") });
      await ctx.reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <BackLink to="/agent/earnings/partners" label={t("earn.back_partners")} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">{p.name}</h2>
          <p className="mt-1 text-base text-slate-600">
            {[t(p.kind === "posp" ? "earn.posp" : "earn.partner_agent"), p.code ? t("earn.pt_code_is", { code: p.code }) : null, p.phone, p.archived ? t("earn.pt_archived") : null].filter(Boolean).join(" · ")}
          </p>
          {p.note && <p className="mt-1 text-base text-slate-700">{p.note}</p>}
        </div>
        <div className="flex flex-wrap gap-2" data-no-print>
          <Contact p={p} />
          {!editing && <Button variant="outline" className="min-h-11 border-slate-300 bg-white text-base" onClick={() => setEditing(true)}>{t("earn.pt_edit")}</Button>}
          <Button variant="outline" className="min-h-11 border-slate-300 bg-white text-base" disabled={busy} onClick={() => void archive(!p.archived)}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t(p.archived ? "earn.pt_restore" : "earn.pt_archive")}
          </Button>
          <Button variant="outline" className="min-h-11 border-rose-300 bg-white text-base text-rose-700 hover:bg-rose-50 hover:text-rose-800" disabled={busy}
            onClick={() => (onPolicies > 0 ? setInUse(true) : setAskDelete(true))}>
            {t("earn.pt_delete")}
          </Button>
        </div>
      </div>
      {!p.archived && <p className="text-sm text-slate-600" data-no-print>{t("earn.pt_archive_hint")}</p>}

      <ConfirmationDialog open={askDelete} onOpenChange={setAskDelete} onConfirm={() => void remove()}
        title={t("earn.pt_delete_title", { name: p.name })} description={t("earn.pt_delete_text", { name: p.name })}
        confirmText={t("earn.pt_delete")} cancelText={t("common.cancel")} variant="destructive" />
      <Dialog open={inUse} onOpenChange={setInUse}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{t("earn.pt_in_use_title", { name: p.name })}</DialogTitle>
            <DialogDescription className="text-base text-slate-700">{t("earn.pt_in_use_text", { name: p.name, n: onPolicies })}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            {!p.archived && (
              <Button variant="outline" className="min-h-11 border-slate-300 bg-white text-base" onClick={() => { setInUse(false); void archive(true); }}>
                {t("earn.pt_archive_instead")}
              </Button>
            )}
            <Button className="min-h-11 bg-[#0F766E] px-5 text-base hover:bg-[#115E59]" onClick={() => setInUse(false)}>{t("earn.pt_ok")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {editing && <PartnerForm start={p} onCancel={() => setEditing(false)} onDone={async () => { setEditing(false); toast({ variant: "success", title: t("earn.saved") }); await ctx.reload(); }} />}

      {row && (
        <div className="grid gap-4 sm:grid-cols-2">
          {(row.give.agreed > 0 || row.get.agreed === 0) && (
            <div className={`${card} p-5`}>
              <div className="text-sm font-semibold uppercase tracking-wide text-slate-500">{t("earn.i_give_title", { name: p.name })}</div>
              <div className="mt-2 text-2xl font-bold text-slate-900">{rupees(row.give.owe)} <span className="text-base font-normal text-slate-600">{t("earn.left_word")}</span></div>
              <div className="mt-1 text-base text-slate-600">{t("earn.of_agreed", { paid: rupees(row.give.paid), all: rupees(row.give.agreed) })}</div>
            </div>
          )}
          {row.get.agreed > 0 && (
            <div className={`${card} p-5`}>
              <div className="text-sm font-semibold uppercase tracking-wide text-slate-500">{t("earn.they_give_title", { name: p.name })}</div>
              <div className="mt-2 text-2xl font-bold text-slate-900">{rupees(row.get.toCome)} <span className="text-base font-normal text-slate-600">{t("earn.to_come_word")}</span></div>
              <div className="mt-1 text-base text-slate-600">{t("earn.of_agreed_in", { came: rupees(row.get.came), all: rupees(row.get.agreed) })}</div>
            </div>
          )}
        </div>
      )}

      <section className={`${card} overflow-x-auto`}>
        <h3 className="px-5 pt-4 text-lg font-bold text-slate-900">{t("earn.pt_policies", { n: lines.length })}</h3>
        {lines.length === 0 ? <p className="px-5 py-4 text-base text-slate-600">{t("earn.pt_no_policies")}</p> : (
          <table className="mt-2 w-full min-w-[720px] text-left text-base">
            <thead className="text-sm text-slate-500">
              <tr>
                <th className="px-5 py-3 font-semibold">{t("earn.th_policy")}</th>
                <th className="px-3 py-3 font-semibold">{t("earn.th_way")}</th>
                <th className="px-3 py-3 text-right font-semibold">{t("earn.th_agreed")}</th>
                <th className="px-3 py-3 text-right font-semibold">{t("earn.th_settled")}</th>
                <th className="px-3 py-3 font-semibold">{t("earn.th_expected")}</th>
                <th className="px-5 py-3 font-semibold">{t("earn.th_status")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lines.map(({ pc, l }) => (
                <tr key={`${pc.policy.id}|${l.key}`} className="cursor-pointer hover:bg-slate-50" onClick={() => go(`/agent/policies/${pc.policy.id}`)}>
                  <td className="px-5 py-3">
                    <span className="font-semibold text-slate-900">{pc.policy.label}</span>
                    <div className="text-sm text-slate-600">{typeLabel(pc.policy.insurance_type)} · {brokerLabel(pc.policy, ctx.brokerNames, t)}</div>
                  </td>
                  <td className="px-3 py-3 text-slate-700">{t(l.direction === "out" ? "earn.i_give" : "earn.they_give")}</td>
                  <td className="px-3 py-3 text-right font-semibold text-slate-900">{rupees(l.amount)}</td>
                  <td className="px-3 py-3 text-right text-slate-700">{rupees(l.paid)}</td>
                  <td className="px-3 py-3 text-slate-700">{day(l.expected, loc) || t("earn.no_date")}</td>
                  <td className="px-5 py-3"><span className={`inline-block rounded-full border px-2.5 py-0.5 text-sm font-semibold ${STATUS_TONE[l.status]}`}>{statusText(l, t)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className={`${card} p-5`}>
        <h3 className="text-lg font-bold text-slate-900">{t("earn.pt_payments", { name: p.name })}</h3>
        {payments.length === 0 ? <p className="mt-2 text-base text-slate-600">{t("earn.no_payments")}</p> : (
          <ul className="mt-2 divide-y divide-slate-100">
            {payments.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-base">
                <span>
                  <span className="font-semibold text-slate-900">{day(x.paid_on, loc)}</span>
                  <span className="text-slate-600"> · {t(`earn.mode_${x.mode}`)}{x.reference ? ` · ${t("earn.ref_is", { ref: x.reference })}` : ""}</span>
                  <Link href={`/agent/policies/${x.client_id}`} className="ml-2 text-[#0F766E] underline">{policyById.get(x.client_id)?.label ?? ""}</Link>
                </span>
                <span className="font-semibold text-slate-900">{x.share_id ? "−" : "+"}{rupees(x.amount_paise)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
