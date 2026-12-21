/**
 * One partner (/agent/earnings/partners/:id): what I owe them, what of it is ready to pay, and the
 * policies. When they sold a policy and give me a share, that money is shown on its own and never
 * added to what I owe. "Mark as paid" saves today's date at one tap, with Undo right after.
 */
import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";

import { BackLink } from "@/components/agent/BackLink";
import { box, btn, btnMain, CallButtons, Problem, Figure, h1, PartnerForm, Pill, Spin, sub, useAsk } from "@/components/agent/earnings/bits";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { intlLocale } from "@/i18n";
import { useLanguage } from "@/i18n/LanguageContext";
import { problemText } from "@/lib/api";
import {
  addPayment, archivePartner, cardHref, day, deletePartner, firstName, kindName, lineText, newKey, nPolicies, payerWord, removePayment, rupees, typeName,
  type EarnCtx, type PartnerDetail,
} from "@/lib/earnings";
import { partnerRows, wholeRupees, type Line, type PolicyCommission } from "@shared/commission";

const back = "/agent/earnings/setup?tab=partners";

export default function PartnerPage({ ctx, partnerId }: { ctx: EarnCtx; partnerId: string }) {
  const { t } = useLanguage();
  const p = ctx.book.partnerDetails.find((x) => x.id === partnerId);
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 pb-10">
      <div><BackLink to={back} label={t("earn.back_setup")} /></div>
      {p ? <One key={p.id} ctx={ctx} p={p} /> : <p className="text-base text-slate-700">{t("earn.pt_not_found")}</p>}
    </div>
  );
}

function One({ ctx, p }: { ctx: EarnCtx; p: PartnerDetail }) {
  const { t, locale } = useLanguage();
  const loc = intlLocale(locale);
  const [, go] = useLocation();
  const { ask, dialog } = useAsk();
  const first = firstName(p.name);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ key: string; text: string } | null>(null);
  /** Marked on this visit: line -> payment id, so Undo is offered. */
  const [marked, setMarked] = useState<Map<string, string>>(new Map());
  const [inUse, setInUse] = useState(false);

  const row = useMemo(() => partnerRows(ctx.all, ctx.book.partners).find((r) => r.partner.id === p.id), [ctx.all, ctx.book.partners, p.id]);
  const lists = useMemo(() => {
    const give: PolicyCommission[] = [], get: PolicyCommission[] = [];
    for (const pc of ctx.all) {
      if (pc.issue || !pc.parts.some((x) => x.share.partner_id === p.id)) continue;
      (pc.record?.holder_partner_id === p.id ? get : give).push(pc);
    }
    const newest = (a: PolicyCommission, b: PolicyCommission) => (b.start ?? "").localeCompare(a.start ?? "") || a.policy.label.localeCompare(b.policy.label);
    return { give: give.sort(newest), get: get.sort(newest) };
  }, [ctx.all, p.id]);
  // The server's own rule for deleting: on no policy at all, as a share or as who sold it.
  const onPolicies = new Set([...ctx.book.shares.filter((s) => s.partner_id === p.id).map((s) => s.client_id),
    ...ctx.book.records.filter((r) => r.holder_partner_id === p.id).map((r) => r.client_id)]).size;

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      if (done) toast({ variant: "success", title: done });
      await ctx.reload();
    } catch (e) {
      setError({ key, text: problemText(e, t) });
    } finally {
      setBusy(null);
    }
  }
  const mark = (pc: PolicyCommission, l: Line) => run(`${pc.policy.id}|${l.key}`, async () => {
    const r = await addPayment(pc.policy.id, { line: l.key, amount_paise: l.left, paid_on: ctx.book.today, mode: "other", idem: newKey() });
    setMarked((m) => new Map(m).set(`${pc.policy.id}|${l.key}`, r.id));
  });
  const undo = (key: string) => run(key, async () => {
    await removePayment(marked.get(key)!);
    setMarked((m) => { const n = new Map(m); n.delete(key); return n; });
  });
  async function remove() {
    if (onPolicies > 0) { setInUse(true); return; }
    if (!(await ask({ title: t("earn.pt_delete_title", { name: p.name }), text: t("earn.pt_delete_text"), yes: t("earn.delete"), danger: true }))) return;
    await run("page", async () => { await deletePartner(p.id); go(back); }, t("earn.pt_deleted", { name: p.name }));
  }
  const archive = () => run("page", () => archivePartner(p.id, !p.archived), t(p.archived ? "earn.pt_restored" : "earn.pt_archived_done", { name: p.name }));

  const card = (pc: PolicyCommission, way: "give" | "get") => {
    const x = pc.parts.find((y) => y.share.partner_id === p.id)!;
    const l = pc.lines.find((y) => (way === "get" ? y.key === "source" : y.key === x.share.id));
    const key = `${pc.policy.id}|${l?.key ?? ""}`;
    const money = wholeRupees(pc.total, x.amount, way === "get");
    const pct = x.share.part_kind === "percent" ? (x.share.bp ?? 0) / 100 : null;
    const said = l ? lineText(l, p.name, { t, loc, today: ctx.book.today, from: payerWord(pc.policy, t) }) : null;
    const done = marked.has(key);
    const canMark = !!l && l.left > 0 && (way === "get" || l.status === "pay_now") && !done;
    return (
      <article key={pc.policy.id} className={`${box} flex flex-col gap-1.5 p-4`}>
        <div className="flex justify-between gap-3 text-lg font-bold text-slate-900">
          <Link href={cardHref(pc.policy.id)} className="min-w-0 break-words hover:underline">{pc.policy.label}</Link>
          <span className="shrink-0">₹{(way === "get" ? money.mine : money.partner).toLocaleString("en-IN")}</span>
        </div>
        <span className={sub}>
          {[typeName(pc.policy.insurance_type, t),
            pct === null ? null : t(way === "get" ? "earn.my_pct_of" : "earn.pct_of", { pct: way === "get" ? Number((100 - pct).toFixed(2)) : pct, amt: rupees(pc.total) }),
            day(pc.start, loc)].filter(Boolean).join(" · ")}
        </span>
        {said && <span className="mt-1"><Pill tone={said.tone}>{said.text}</Pill></span>}
        {canMark && l && (
          <button type="button" className={`${btnMain} mt-1.5`} disabled={!!busy} onClick={() => void mark(pc, l)}>
            <Spin on={busy === key} />{t(way === "get" ? "earn.mark_received" : "earn.mark_paid", { amt: rupees(l.left) })}
          </button>
        )}
        {done && (
          <div className="mt-1.5 flex flex-wrap gap-2.5">
            <Link href={cardHref(pc.policy.id)} className={`${btn} grow`}>{t("earn.change_payment")}</Link>
            <button type="button" className={btn} disabled={!!busy} onClick={() => void undo(key)}><Spin on={busy === key} />{t("earn.undo")}</button>
          </div>
        )}
        {error?.key === key && <Problem text={error.text} />}
      </article>
    );
  };

  const give = row?.give, get = row?.get;
  const showGive = lists.give.length > 0 || lists.get.length === 0;
  return (
    <>
      <div>
        <h1 className={h1}>{p.name}</h1>
        <p className="mt-1.5 text-base text-slate-600">
          {[kindName(p.kind, t), p.usual_bp == null ? null : t("earn.pt_usual_is", { pct: p.usual_bp / 100 }), p.phone, p.code, p.archived ? t("earn.archived") : null]
            .filter(Boolean).join(" · ")}
        </p>
        {p.note && <p className="mt-1 text-base text-slate-700">{p.note}</p>}
      </div>
      {p.phone && <div className="grid grid-cols-2 gap-2.5"><CallButtons phone={p.phone} name="" /></div>}

      {showGive && give && (
        <>
          <section aria-label={t("earn.i_owe")} className={`${box} overflow-hidden`}>
            <div className="p-4">
              <div className="text-base font-semibold text-slate-600">{t("earn.i_owe")}</div>
              <div className="text-[32px] font-bold leading-tight text-slate-900">{rupees(give.owe)}</div>
              {give.owe > 0 && (
                <p className="mt-1 text-base font-semibold text-[#1E40AF]">
                  {give.ready > 0 ? t(give.ready === give.owe ? "earn.pt_ready_all" : "earn.pt_ready", { amt: rupees(give.ready) }) : t("earn.pt_ready_none")}
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-px border-t border-slate-200 bg-slate-200">
              <Figure title={t("earn.agreed")} value={rupees(give.agreed)} />
              <Figure title={t("earn.paid")} value={rupees(give.paid)} />
            </div>
          </section>
          {lists.give.length > 0 && <h2 className="mt-1 text-[19px] font-bold text-slate-900">{t(lists.give.length === 1 ? "earn.pt_shared_1" : "earn.pt_shared", { n: lists.give.length, name: first })}</h2>}
          {lists.give.map((pc) => card(pc, "give"))}
        </>
      )}
      {lists.get.length > 0 && get && (
        <>
          <section aria-label={t("earn.pt_gives", { name: first })} className={`${box} p-4`}>
            <div className="text-base font-semibold text-slate-600">{t("earn.pt_gives", { name: first })}</div>
            <div className="text-[32px] font-bold leading-tight text-slate-900">{rupees(get.toGet)}</div>
            <p className="mt-1 text-base text-slate-600">
              {get.toGet > 0 ? t("earn.pt_gives_on", { n: nPolicies(lists.get.filter((pc) => pc.toGet > 0).length, t) }) : t("earn.pt_gives_done")}
            </p>
          </section>
          <h2 className="mt-1 text-[19px] font-bold text-slate-900">{t(lists.get.length === 1 ? "earn.pt_sold_1" : "earn.pt_sold", { n: lists.get.length, name: first })}</h2>
          {lists.get.map((pc) => card(pc, "get"))}
        </>
      )}
      {lists.give.length === 0 && lists.get.length === 0 && <p className="text-base text-slate-700">{t("earn.pt_no_policies", { name: first })}</p>}

      {editing ? (
        <PartnerForm start={p} title={t("earn.pt_edit_title", { name: p.name })} onCancel={() => setEditing(false)}
          onDone={async () => { setEditing(false); toast({ variant: "success", title: t("earn.saved") }); await ctx.reload(); }} />
      ) : (
        <>
          <div className="mt-2 grid grid-cols-3 gap-2.5 border-t border-slate-200 pt-4">
            <button type="button" className={btn} onClick={() => setEditing(true)}>{t("earn.edit")}</button>
            <button type="button" className={btn} disabled={!!busy} onClick={() => void archive()}><Spin on={busy === "page"} />{t(p.archived ? "earn.restore" : "earn.archive")}</button>
            <button type="button" className={`${btn} border-rose-800 text-rose-800`} disabled={!!busy} onClick={() => void remove()}>{t("earn.delete")}</button>
          </div>
          {error?.key === "page" && <Problem text={error.text} />}
          <p className={sub}>{t("earn.pt_archive_hint", { name: first })}</p>
        </>
      )}
      {dialog}
      <Dialog open={inUse} onOpenChange={setInUse}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{t("earn.pt_in_use_title", { name: p.name })}</DialogTitle>
            <DialogDescription className="text-base text-slate-700">{t("earn.pt_in_use_text", { policies: nPolicies(onPolicies, t) })}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            {!p.archived && <button type="button" className={btn} onClick={() => { setInUse(false); void archive(); }}>{t("earn.pt_archive_instead")}</button>}
            <button type="button" className={btnMain} onClick={() => setInUse(false)}>{t("earn.ok")}</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
