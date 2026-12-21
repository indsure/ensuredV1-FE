/**
 * Earnings > Brokers and partners (/agent/earnings/setup, ?tab=partners): who the advisor works with,
 * a person to call at each broker, and after how many days money counts as late. Amounts here count
 * all years. A broker is searched in the IRDAI list first; a name that is not there becomes the
 * advisor's own, seen by nobody else.
 */
import { useMemo, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";

import { BackLink } from "@/components/agent/BackLink";
import { box, btn, btnMain, CallButtons, Problem, field, h1, input, link, PartnerForm, Spin, sub, useAsk } from "@/components/agent/earnings/bits";
import { toast } from "@/hooks/use-toast";
import { useLanguage } from "@/i18n/LanguageContext";
import { problemText } from "@/lib/api";
import { addBroker, deleteBroker, editBroker, myBrokers, sameName, searchBrokers, type MyBroker } from "@/lib/brokers";
import { firstName, kindName, nPolicies, rupees, saveDays, type EarnCtx } from "@/lib/earnings";
import { brokerRows, partnerRows, type PartnerRow } from "@shared/commission";

const row = "flex w-full items-center justify-between gap-3 border-t border-slate-200 px-4 py-3.5 text-left first:border-t-0";
function Amount({ title, paise }: { title: string; paise: number }) {
  return <span className="shrink-0 text-right"><span className={`block ${sub}`}>{title}</span><b className="text-[17px]">{rupees(paise)}</b></span>;
}

export default function EarningsSetup({ ctx }: { ctx: EarnCtx }) {
  const { t } = useLanguage();
  const [, go] = useLocation();
  const tab = new URLSearchParams(useSearch()).get("tab") === "partners" ? "partners" : "brokers";
  const brokers = useMemo(() => myBrokers(ctx.brokerList), [ctx.brokerList]);
  const partners = useMemo(() => partnerRows(ctx.all, ctx.book.partners), [ctx.all, ctx.book.partners]);

  const tabButton = (k: "brokers" | "partners", n: number) => (
    <button type="button" aria-pressed={tab === k} onClick={() => go(`/agent/earnings/setup${k === "partners" ? "?tab=partners" : ""}`, { replace: true })}
      className={`min-h-12 rounded-lg text-base font-bold ${tab === k ? "bg-white text-[#0F766E] shadow-sm" : "text-slate-700"}`}>
      {t(`earn.tab_${k}`, { n })}
    </button>
  );
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 pb-10">
      <div><BackLink to="/agent/earnings" label={t("earn.back")} /></div>
      <h1 className={h1}>{t("earn.setup_title")}</h1>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-200 p-1">
        {tabButton("brokers", brokers.filter((b) => !b.archived).length)}
        {tabButton("partners", partners.filter((p) => !p.partner.archived).length)}
      </div>
      {tab === "brokers" ? <Brokers ctx={ctx} brokers={brokers} /> : <Partners ctx={ctx} rows={partners} />}
    </div>
  );
}

/* ── Brokers ── */

function Brokers({ ctx, brokers }: { ctx: EarnCtx; brokers: MyBroker[] }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const money = useMemo(() => brokerRows(ctx.all), [ctx.all]);
  const archived = brokers.filter((b) => b.archived);
  const shown = brokers.filter((b) => showArchived || !b.archived);
  const other = money.get("other");
  const direct = money.get("direct");

  return (
    <>
      <div className={`${box} overflow-hidden`}>
        {shown.map((b) => (
          <div key={b.id} className="border-t border-slate-200 first:border-t-0">
            <button type="button" className={`${row} border-t-0 hover:bg-slate-50`} aria-expanded={open === b.id} onClick={() => setOpen(open === b.id ? null : b.id)}>
              <span className="min-w-0">
                <b className="break-words text-[17px]">{b.name}</b>
                <span className={`block ${sub}`}>
                  {[b.policies ? nPolicies(b.policies, t) : t("earn.no_policies"),
                    [b.contact.name, b.contact.phone].filter(Boolean).join(", ") || (b.own ? null : t("earn.br_no_contact")),
                    b.own ? t("broker.added_by_you") : null, b.archived ? t("earn.archived") : null].filter(Boolean).join(" · ")}
                </span>
              </span>
              <Amount title={t("earn.still_to_get")} paise={money.get(b.id)?.toGet ?? 0} />
            </button>
            {open === b.id && <BrokerOpen b={b} ctx={ctx} onGone={() => setOpen(null)} />}
          </div>
        ))}
        <div className={row}>
          <span><b className="text-[17px]">{t("broker.direct")}</b>
            <span className={`block ${sub}`}>{direct ? nPolicies(direct.policies, t) : t("earn.no_policies")} · {t("earn.br_always")}</span></span>
          <Amount title={t("earn.still_to_get")} paise={direct?.toGet ?? 0} />
        </div>
        {other && (
          <div className={row}>
            <span><b className="text-[17px]">{t("earn.br_typed")}</b><span className={`block ${sub}`}>{nPolicies(other.policies, t)}</span></span>
            <Amount title={t("earn.still_to_get")} paise={other.toGet} />
          </div>
        )}
      </div>
      {archived.length > 0 && (
        <button type="button" className={link} onClick={() => setShowArchived((x) => !x)}>
          {showArchived ? t("earn.hide_archived") : t("earn.show_archived", { n: archived.length })}
        </button>
      )}
      <p className={sub}>{t("earn.br_hint")}</p>
      <AddBroker ctx={ctx} />
      <Days ctx={ctx} />
    </>
  );
}

function BrokerOpen({ b, ctx, onGone }: { b: MyBroker; ctx: EarnCtx; onGone: () => void }) {
  const { t } = useLanguage();
  const { ask, dialog } = useAsk();
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState({ name: b.name, contact_name: b.contact.name ?? "", contact_phone: b.contact.phone ?? "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>, done: string, after?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      toast({ variant: "success", title: done });
      after?.();
      ctx.reloadBrokers();
    } catch (e) {
      setError(problemText(e, t));
    } finally {
      setBusy(false);
    }
  }
  const saveContact = () => {
    if (b.own && !v.name.trim()) { setError(t("earn.br_name_needed")); return; }
    void run(() => editBroker(b.id, { ...(b.own ? { name: v.name } : {}), contact_name: v.contact_name, contact_phone: v.contact_phone }),
      t("earn.saved"), () => setEditing(false));
  };
  async function remove() {
    if (!(await ask({ title: t("earn.br_delete_title", { name: b.name }), text: t("earn.br_delete_text"), yes: t("earn.delete"), danger: true }))) return;
    await run(() => deleteBroker(b.id), t("earn.br_deleted", { name: b.name }), onGone);
  }

  return (
    <div className="flex flex-col gap-3 px-4 pb-4">
      {editing ? (
        <>
          {b.own && <label className={field}>{t("earn.br_name")}<input className={input} maxLength={160} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></label>}
          <label className={field}>{t("earn.br_contact")}<input className={input} maxLength={80} value={v.contact_name} onChange={(e) => setV({ ...v, contact_name: e.target.value })} /></label>
          <label className={field}>{t("earn.br_phone")}<input className={input} inputMode="tel" maxLength={20} value={v.contact_phone} onChange={(e) => setV({ ...v, contact_phone: e.target.value })} /></label>
          <div className="flex gap-2.5">
            <button type="button" className={`${btnMain} grow`} disabled={busy} onClick={saveContact}><Spin on={busy} />{t("earn.save")}</button>
            <button type="button" className={btn} onClick={() => { setEditing(false); setError(null); }}>{t("common.cancel")}</button>
          </div>
        </>
      ) : (
        <div className="grid grid-cols-2 gap-2.5">
          <CallButtons phone={b.contact.phone} name={b.contact.name ? firstName(b.contact.name) : ""} />
          <button type="button" className={btn} onClick={() => setEditing(true)}>
            {t(b.own ? "earn.br_edit_own" : b.contact.phone || b.contact.name ? "earn.br_edit" : "earn.br_add_contact")}
          </button>
          <button type="button" className={btn} disabled={busy}
            onClick={() => void run(() => editBroker(b.id, { archived: !b.archived }), t(b.archived ? "earn.br_restored" : "earn.br_archived", { name: b.name }))}>
            <Spin on={busy} />{t(b.archived ? "earn.restore" : "earn.archive")}
          </button>
          {b.own && b.policies === 0 && (
            <button type="button" className={`${btn} border-rose-800 text-rose-800`} disabled={busy} onClick={() => void remove()}>{t("earn.delete")}</button>
          )}
        </div>
      )}
      <Problem text={error} />
      {dialog}
    </div>
  );
}

function AddBroker({ ctx }: { ctx: EarnCtx }) {
  const { t } = useLanguage();
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [contact, setContact] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const q = name.trim();
  const all = ctx.brokerList?.brokers ?? [];
  const exact = q ? all.find((b) => b.active && (picked ? b.id === picked : sameName(b.name, q))) : undefined;
  const found = useMemo(() => (q && !exact ? searchBrokers(all, q, 6) : []), [q, exact, all]);
  const note = exact ? (exact.own ? t("earn.br_have_it") : t("earn.br_from_irdai")) : found.length ? t("earn.br_one_of") : t("earn.br_not_there");

  async function save() {
    if (!q) { setError(t("earn.br_name_needed")); return; }
    setSaving(true);
    setError(null);
    try {
      const r = await addBroker({ ...(exact ? { broker_id: exact.id } : { name: q }),
        ...(contact.trim() ? { contact_name: contact } : {}), ...(phone.trim() ? { contact_phone: phone } : {}) });
      toast({ variant: "success", title: t("earn.br_added", { name: r.name }) });
      setName(""); setPicked(null); setContact(""); setPhone("");
      ctx.reloadBrokers();
    } catch (e) {
      setError(problemText(e, t));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={`${box} flex flex-col gap-3.5 p-4`} aria-label={t("earn.br_add_title")}>
      <h2 className="text-[19px] font-bold text-slate-900">{t("earn.br_add_title")}</h2>
      <label className={field}>{t("earn.br_name")}
        <input className={input} maxLength={160} placeholder={t("earn.br_name_ph")} value={name}
          onChange={(e) => { setName(e.target.value); setPicked(null); setError(null); }} />
      </label>
      {q && ctx.brokerList && (
        <div className="flex flex-col gap-1.5" aria-live="polite">
          <span className={sub}>{note}</span>
          {found.map((b) => (
            <button key={b.id} type="button" className={`${btn} justify-start text-left`} onClick={() => { setName(b.name); setPicked(b.id); }}>{b.name}</button>
          ))}
        </div>
      )}
      <label className={field}>{t("earn.br_contact")}<input className={input} maxLength={80} value={contact} onChange={(e) => setContact(e.target.value)} /></label>
      <label className={field}>{t("earn.br_phone")}<input className={input} inputMode="tel" maxLength={20} value={phone} onChange={(e) => { setPhone(e.target.value); setError(null); }} /></label>
      <Problem text={error} />
      <button type="button" className={btnMain} disabled={saving} onClick={() => void save()}><Spin on={saving} />{t("earn.br_add")}</button>
    </section>
  );
}

function Days({ ctx }: { ctx: EarnCtx }) {
  const { t } = useLanguage();
  const [days, setDays] = useState(String(ctx.book.settings.expected_days));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  async function save() {
    const n = Number(days);
    if (!/^\d{1,3}$/.test(days.trim()) || n < 1 || n > 365) { setError(t("earn.days_bad")); return; }
    setSaving(true);
    setError(null);
    try {
      await saveDays(n);
      toast({ variant: "success", title: t("earn.saved") });
      await ctx.reload();
    } catch (e) {
      setError(problemText(e, t));
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className={`${box} flex flex-col gap-3.5 p-4`} aria-label={t("earn.days_title")}>
      <h2 className="text-[19px] font-bold text-slate-900">{t("earn.days_title")}</h2>
      <label className={field}>{t("earn.days_label")}
        <span className="flex items-center gap-3">
          <input className={`${input} max-w-24 text-right`} inputMode="numeric" maxLength={3} value={days} onChange={(e) => { setDays(e.target.value); setError(null); }} />
          <button type="button" className={btn} disabled={saving} onClick={() => void save()}><Spin on={saving} />{t("earn.save")}</button>
        </span>
      </label>
      <Problem text={error} />
    </section>
  );
}

/* ── Partners ── */

function Partners({ ctx, rows }: { ctx: EarnCtx; rows: PartnerRow[] }) {
  const { t } = useLanguage();
  const [showArchived, setShowArchived] = useState(false);
  const usual = new Map(ctx.book.partnerDetails.map((p) => [p.id, p.usual_bp]));
  const archived = rows.filter((r) => r.partner.archived).length;
  const shown = rows.filter((r) => showArchived || !r.partner.archived)
    .sort((a, b) => b.give.owe + b.get.toGet - a.give.owe - a.get.toGet || a.partner.name.localeCompare(b.partner.name));
  return (
    <>
      {shown.length > 0 ? (
        <div className={`${box} overflow-hidden`}>
          {shown.map(({ partner: p, policies, give, get }) => {
            const bp = usual.get(p.id);
            return (
              <Link key={p.id} href={`/agent/earnings/partners/${p.id}`} className={`${row} text-slate-900 hover:bg-slate-50`}>
                <span className="min-w-0">
                  <b className="break-words text-[17px]">{p.name}</b>
                  <span className={`block ${sub}`}>
                    {[kindName(p.kind, t), bp == null ? null : `${bp / 100}%`, policies ? nPolicies(policies, t) : t("earn.no_policies"),
                      p.archived ? t("earn.archived") : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-1">
                  {(give.owe > 0 || get.toGet === 0) && <Amount title={t("earn.i_owe")} paise={give.owe} />}
                  {get.toGet > 0 && <Amount title={t("earn.owes_me")} paise={get.toGet} />}
                </span>
              </Link>
            );
          })}
        </div>
      ) : <p className={`${box} p-4 text-base text-slate-700`}>{t("earn.pt_none")}</p>}
      {archived > 0 && (
        <button type="button" className={link} onClick={() => setShowArchived((x) => !x)}>
          {showArchived ? t("earn.hide_archived") : t("earn.show_archived", { n: archived })}
        </button>
      )}
      <PartnerForm onDone={async (_id, name) => { toast({ variant: "success", title: t("earn.pt_added", { name }) }); await ctx.reload(); }} />
    </>
  );
}
