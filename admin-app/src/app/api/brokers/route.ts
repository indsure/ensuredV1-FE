import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { readBrokerEdit } from "@/lib/brokers";

// Ops adds a broker advisors use that is not on the IRDAI register list, or not under the name
// they know. Never deletes: a broker is made inactive instead (PATCH), so policies keep their name.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const e = readBrokerEdit(body);
  if (!e.ok) return NextResponse.json({ error: e.message }, { status: 400 });
  if (!e.value.name) return NextResponse.json({ error: "Enter the name advisors use." }, { status: 400 });

  const { data, error } = await supabaseAdmin
    .from("brokers")
    .insert({
      name: e.value.name,
      legal_name: e.value.legal_name ?? null,
      irdai_reg_no: e.value.irdai_reg_no ?? null,
      category: e.value.category ?? null,
      aliases: e.value.aliases ?? [],
      active: true,
      source: "ops",
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "23505") return NextResponse.json({ error: "A broker with this IRDAI number is already in the list." }, { status: 409 });
    console.error("[brokers] add failed:", error.message);
    return NextResponse.json({ error: "Could not add the broker. Try again." }, { status: 500 });
  }
  return NextResponse.json({ id: data.id });
}
