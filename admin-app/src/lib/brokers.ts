// The broker list (migration 050) as Ops edits it. Same rules as the database checks, so a bad
// value gets a plain message instead of a constraint error.

export type BrokerEdit = {
  name?: string;
  legal_name?: string | null;
  irdai_reg_no?: string | null;
  category?: string | null;
  aliases?: string[];
  active?: boolean;
};

const REG = /^[0-9A-Za-z/. -]{1,20}$/;

function clean(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
}

export function readBrokerEdit(body: any): { ok: true; value: BrokerEdit } | { ok: false; message: string } {
  const out: BrokerEdit = {};
  if (body?.name !== undefined) {
    const n = clean(body.name, 160);
    if (!n) return { ok: false, message: "Enter the name advisors use." };
    out.name = n;
  }
  if (body?.legal_name !== undefined) out.legal_name = clean(body.legal_name, 200);
  if (body?.irdai_reg_no !== undefined) {
    const r = clean(body.irdai_reg_no, 20);
    if (r && !REG.test(r)) return { ok: false, message: "The IRDAI number can have only letters, digits, / . and -." };
    out.irdai_reg_no = r;
  }
  if (body?.category !== undefined) out.category = clean(body.category, 80);
  if (body?.aliases !== undefined) {
    if (!Array.isArray(body.aliases)) return { ok: false, message: "Other names must be a list." };
    const list = [...new Set(body.aliases.map((a: unknown) => clean(a, 120)).filter(Boolean) as string[])];
    if (list.length > 20) return { ok: false, message: "Up to 20 other names." };
    out.aliases = list;
  }
  if (body?.active !== undefined) out.active = body.active === true;
  return { ok: true, value: out };
}
