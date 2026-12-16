"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Card, CardContent, Input } from "@/components/ui";
import { Plus } from "lucide-react";

export type AdminBroker = {
  id: string;
  name: string;
  legal_name: string | null;
  irdai_reg_no: string | null;
  category: string | null;
  aliases: string[];
  active: boolean;
  source: "irdai" | "ops";
  used: number;
};
export type OtherName = { name: string; count: number };

const SHOW = 50;

type Form = { name: string; legal_name: string; irdai_reg_no: string; category: string; aliases: string; active: boolean };
const empty: Form = { name: "", legal_name: "", irdai_reg_no: "", category: "", aliases: "", active: true };
const toForm = (b: AdminBroker): Form => ({
  name: b.name, legal_name: b.legal_name ?? "", irdai_reg_no: b.irdai_reg_no ?? "", category: b.category ?? "",
  aliases: b.aliases.join(", "), active: b.active,
});
const toBody = (f: Form) => ({
  name: f.name, legal_name: f.legal_name || null, irdai_reg_no: f.irdai_reg_no || null, category: f.category || null,
  aliases: f.aliases.split(",").map((s) => s.trim()).filter(Boolean), active: f.active,
});

function Fields({ f, set }: { f: Form; set: (f: Form) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm font-medium text-slate-700">Name advisors use *
        <Input value={f.name} onChange={(e) => set({ ...f, name: e.target.value })} maxLength={160} />
      </label>
      <label className="text-sm font-medium text-slate-700">Legal name
        <Input value={f.legal_name} onChange={(e) => set({ ...f, legal_name: e.target.value })} maxLength={200} />
      </label>
      <label className="text-sm font-medium text-slate-700">IRDAI registration no.
        <Input value={f.irdai_reg_no} onChange={(e) => set({ ...f, irdai_reg_no: e.target.value })} maxLength={20} />
      </label>
      <label className="text-sm font-medium text-slate-700">Category
        <Input value={f.category} onChange={(e) => set({ ...f, category: e.target.value })} maxLength={80} placeholder="Direct Broker (Life & General)" />
      </label>
      <label className="text-sm font-medium text-slate-700 sm:col-span-2">Other names advisors search by (comma separated)
        <Input value={f.aliases} onChange={(e) => set({ ...f, aliases: e.target.value })} placeholder="e.g. PB, Policybazaar" />
      </label>
    </div>
  );
}

export default function BrokersClient({ brokers, others, direct, notSet }: { brokers: AdminBroker[]; others: OtherName[]; direct: number; notSet: number }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [usedOnly, setUsedOnly] = useState(false);
  const [adding, setAdding] = useState<Form | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [edit, setEdit] = useState<Form>(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const counts = useMemo(() => ({
    irdai: brokers.filter((b) => b.source === "irdai").length,
    ops: brokers.filter((b) => b.source === "ops").length,
    inactive: brokers.filter((b) => !b.active).length,
    viaBroker: brokers.reduce((s, b) => s + b.used, 0),
    other: others.reduce((s, o) => s + o.count, 0),
  }), [brokers, others]);

  const matches = useMemo(() => {
    const s = q.toLowerCase().trim();
    let list = usedOnly ? brokers.filter((b) => b.used > 0) : brokers;
    if (s) {
      list = list.filter((b) =>
        [b.name, b.legal_name, b.irdai_reg_no, ...b.aliases].some((v) => (v ?? "").toLowerCase().includes(s)));
    }
    return [...list].sort((a, b) => b.used - a.used || a.name.localeCompare(b.name));
  }, [brokers, q, usedOnly]);

  async function send(url: string, method: "POST" | "PATCH", body: unknown): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error || "Could not save. Try again."); return false; }
      router.refresh();
      return true;
    } catch {
      setError("Could not save. Check the connection and try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Brokers</h1>
          <p className="mt-1 text-sm text-slate-500">
            {brokers.length} in the list ({counts.irdai} from the IRDAI register, {counts.ops} added by Ops, {counts.inactive} inactive)
          </p>
          <p className="text-sm text-slate-500">
            Policies (all advisors): {counts.viaBroker} through a listed broker · {direct} direct · {counts.other} other · {notSet} not set yet
          </p>
        </div>
        <Button onClick={() => { setAdding(adding ? null : { ...empty }); setError(null); }} className="flex items-center gap-2">
          <Plus className="h-4 w-4" /> Add a broker
        </Button>
      </div>

      {error && <p role="alert" className="rounded-md bg-red-50 px-4 py-2 text-sm font-medium text-red-700">{error}</p>}

      {adding && (
        <Card>
          <CardContent className="space-y-4 p-5">
            <p className="text-sm text-slate-600">Add a broker advisors use that is not in the list. A broker is never deleted: make it inactive instead, so policies keep its name.</p>
            <Fields f={adding} set={setAdding} />
            <div className="flex gap-2">
              <Button disabled={busy || !adding.name.trim()} onClick={async () => { if (await send("/api/brokers", "POST", toBody(adding))) setAdding(null); }}>
                {busy ? "Saving..." : "Add"}
              </Button>
              <Button className="bg-white text-slate-700 border border-slate-200 hover:bg-slate-50" onClick={() => setAdding(null)}>Cancel</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {others.length > 0 && (
        <Card>
          <CardContent className="p-0">
            <div className="border-b bg-slate-50 px-5 py-3">
              <p className="text-sm font-semibold text-slate-700">Other names advisors typed</p>
              <p className="text-xs text-slate-500">Names typed under "Other" because the broker was not found. Add the common ones to the list, or add them as other names of a broker that is already there.</p>
            </div>
            <ul className="divide-y">
              {others.slice(0, 100).map((o) => (
                <li key={o.name} className="flex items-center justify-between gap-3 px-5 py-2 text-sm">
                  <span className="text-slate-800">{o.name} <span className="text-slate-400">· {o.count} {o.count === 1 ? "policy" : "policies"}</span></span>
                  <button type="button" className="text-xs font-semibold text-teal-700 hover:underline"
                    onClick={() => { setAdding({ ...empty, name: o.name }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
                    Add as a broker
                  </button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-0">
          <div className="flex flex-wrap items-center gap-3 border-b bg-slate-50 px-5 py-3">
            <Input className="max-w-sm bg-white" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, other name or IRDAI no." />
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={usedOnly} onChange={(e) => setUsedOnly(e.target.checked)} /> Only brokers on a policy
            </label>
            <span className="text-xs text-slate-500">{matches.length} found{matches.length > SHOW ? `, showing ${SHOW}` : ""}</span>
          </div>
          <ul className="divide-y">
            {matches.slice(0, SHOW).map((b) => (
              <li key={b.id} className="px-5 py-3">
                {editId === b.id ? (
                  <div className="space-y-3">
                    <Fields f={edit} set={setEdit} />
                    <label className="flex items-center gap-2 text-sm text-slate-700">
                      <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />
                      Active (unticked = advisors cannot pick it for new policies; old policies keep the name)
                    </label>
                    <div className="flex gap-2">
                      <Button disabled={busy || !edit.name.trim()} onClick={async () => { if (await send(`/api/brokers/${b.id}`, "PATCH", toBody(edit))) setEditId(null); }}>
                        {busy ? "Saving..." : "Save"}
                      </Button>
                      <Button className="bg-white text-slate-700 border border-slate-200 hover:bg-slate-50" onClick={() => setEditId(null)}>Cancel</Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900">
                        {b.name}{" "}
                        {!b.active && <Badge variant="red">Inactive</Badge>}{" "}
                        {b.source === "ops" && <Badge variant="blue">Added by Ops</Badge>}
                      </p>
                      <p className="text-xs text-slate-500">
                        {[b.legal_name !== b.name ? b.legal_name : null, b.irdai_reg_no ? `IRDAI ${b.irdai_reg_no}` : null, b.category].filter(Boolean).join(" · ")}
                      </p>
                      {b.aliases.length > 0 && <p className="text-xs text-slate-500">Also: {b.aliases.join(", ")}</p>}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-sm text-slate-600">{b.used} {b.used === 1 ? "policy" : "policies"}</span>
                      <button type="button" className="text-sm font-semibold text-teal-700 hover:underline"
                        onClick={() => { setEditId(b.id); setEdit(toForm(b)); setError(null); }}>
                        Edit
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
