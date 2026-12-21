import { AppShell } from "@/components/AppShell";
import { supabaseAdmin } from "@/lib/supabase";
import BrokersClient, { type AdminBroker, type OtherName } from "./BrokersClient";

// Read live on every visit, so a saved change shows straight away.
// Brokers an advisor added for themselves (source 'advisor') are private to them: never shown here.
export const dynamic = "force-dynamic";

const PAGE = 1000;

/** PostgREST hands back at most 1000 rows a call, so read in pages. */
async function readAll<T>(make: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < 200_000; from += PAGE) {
    const { data, error } = await make(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

async function getData(): Promise<{ brokers: AdminBroker[]; others: OtherName[]; direct: number; notSet: number } | null> {
  try {
    const brokers = await readAll<any>((a, b) =>
      supabaseAdmin.from("brokers").select("id, name, legal_name, irdai_reg_no, category, aliases, active, source").neq("source", "advisor").order("name").range(a, b));
    const tagged = await readAll<any>((a, b) =>
      supabaseAdmin.from("clients").select("sold_via, broker_id, broker_other_name").not("sold_via", "is", null).eq("status", "done").order("id").range(a, b));
    const { count: notSet } = await supabaseAdmin.from("clients").select("id", { count: "exact", head: true }).is("sold_via", null).eq("status", "done");

    const used = new Map<string, number>();
    let direct = 0;
    const others = new Map<string, OtherName>();
    for (const r of tagged) {
      if (r.broker_id) used.set(r.broker_id, (used.get(r.broker_id) ?? 0) + 1);
      if (r.sold_via === "direct") direct++;
      if (r.sold_via === "other" && r.broker_other_name) {
        const key = String(r.broker_other_name).toLowerCase().replace(/\s+/g, " ").trim();
        const o = others.get(key) ?? { name: r.broker_other_name, count: 0 };
        o.count++;
        others.set(key, o);
      }
    }
    return {
      brokers: brokers.map((b) => ({ ...b, aliases: b.aliases ?? [], used: used.get(b.id) ?? 0 })),
      others: [...others.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      direct,
      notSet: notSet ?? 0,
    };
  } catch (e) {
    // Before migration 050 the table is not there: say so instead of failing the page.
    console.error("[brokers] read failed:", e instanceof Error ? e.message : e);
    return null;
  }
}

export default async function BrokersPage() {
  const data = await getData();
  return (
    <AppShell>
      {data ? (
        <BrokersClient brokers={data.brokers} others={data.others} direct={data.direct} notSet={data.notSet} />
      ) : (
        <div className="space-y-2">
          <h1 className="text-2xl font-bold text-slate-900">Brokers</h1>
          <p className="text-sm text-slate-600">The broker list could not be read. If migration 050 has not been run on this database yet, run it first.</p>
        </div>
      )}
    </AppShell>
  );
}
