import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { readBrokerEdit } from "@/lib/brokers";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Rename, other names, IRDAI number, category, active. Advisors' policies are never rewritten:
// they point at the broker by id, so a rename shows everywhere and an inactive broker keeps its name.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Broker not found." }, { status: 404 });
  const body = await req.json().catch(() => null);
  const e = readBrokerEdit(body);
  if (!e.ok) return NextResponse.json({ error: e.message }, { status: 400 });
  if (!Object.keys(e.value).length) return NextResponse.json({ error: "Nothing to change." }, { status: 400 });

  const { data, error } = await supabaseAdmin
    .from("brokers")
    .update({ ...e.value, updated_at: new Date().toISOString() })
    .eq("id", id)
    .neq("source", "advisor") // an advisor's own broker is theirs to change
    .select("id")
    .maybeSingle();

  if (error) {
    if (error.code === "23505") return NextResponse.json({ error: "A broker with this IRDAI number is already in the list." }, { status: 409 });
    console.error("[brokers] edit failed:", error.message);
    return NextResponse.json({ error: "Could not save. Try again." }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: "Broker not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
