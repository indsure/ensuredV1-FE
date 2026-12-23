import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Bell, CalendarClock, FileText, FileUp, LineChart, Lock, Upload, Users, Wallet, type LucideIcon } from "lucide-react";
import { useCommercialCopy } from "./copy";

/* A look inside the portal: each menu item opens a small copy of its real screen (pages/corporate).
   The portal is in English only, so the screens are too, in both site languages; the line under each title is translated.
   Firms, people and insurers are made up. The figures agree from one screen to the next: change them together. */

const chipLook = {
  green: "bg-green-100 text-green-800",
  amber: "bg-amber-100 text-amber-800",
  red: "bg-red-100 text-red-800",
  grey: "bg-slate-100 text-slate-700",
};
type Tone = keyof typeof chipLook;
export function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`inline-block rounded-md sm:whitespace-nowrap px-2 py-0.5 text-sm font-semibold ${chipLook[tone]}`}>{children}</span>;
}

const chip = (tone: Tone, text: string) => <Chip tone={tone}>{text}</Chip>;
const two = (a: string, b: string) => <><span className="block">{a}</span><span className="block">{b}</span></>;
const named = (name: string, under: string) => (
  <><span className="block font-semibold">{name}</span><span className="block text-sm text-[var(--color-text-secondary)]">{under}</span></>
);
const strong = (text: string) => <span className="font-semibold">{text}</span>;

const KONKAN = "Konkan Bulk Carriers Pvt Ltd", DECCAN = "Deccan Agro Exports LLP";
const box = "overflow-hidden rounded-xl border border-[var(--color-border-light)] bg-white";

/** Columns starting with ">" are figures and sit on the right. On a phone each row becomes a small card with its labels,
    and only the first three are shown, so the total of all rows is left out there. */
function Table({ cols, rows, foot }: { cols: string[]; rows: ReactNode[][]; foot?: ReactNode[] }) {
  const right = cols.map((c) => c.startsWith(">")), names = cols.map((c) => c.replace(">", ""));
  const line = (cells: ReactNode[], key: string | number, extra = "") => (
    <tr key={key} className={`border-t border-[var(--color-border-light)] max-lg:grid max-lg:grid-cols-2 max-lg:gap-x-4 max-lg:gap-y-2.5 max-lg:px-4 max-lg:py-3.5 max-lg:first:border-t-0 ${extra}`}>
      {cells.map((cell, i) => (
        <td
          key={names[i]}
          data-label={names[i]}
          className={`align-middle lg:px-3 lg:py-3 lg:first:pl-4 lg:last:pr-4 ${i === 0 ? "max-lg:col-span-2" : "max-lg:before:block max-lg:before:text-sm max-lg:before:text-[var(--color-text-secondary)] max-lg:before:content-[attr(data-label)]"} ${right[i] ? "tabular-nums lg:whitespace-nowrap lg:text-right" : ""}`}
        >
          {cell}
        </td>
      ))}
    </tr>
  );
  return (
    <div className={box}>
      <table className="w-full text-left text-[15px] text-[var(--color-text-main)] max-lg:block">
        <thead className="max-lg:hidden">
          <tr>
            {names.map((name, i) => (
              <th key={name} scope="col" className={`px-3 py-2.5 text-sm font-semibold text-[var(--color-text-secondary)] first:pl-4 last:pr-4 ${right[i] ? "text-right" : ""}`}>{name}</th>
            ))}
          </tr>
        </thead>
        <tbody className="max-lg:block">
          {rows.map((cells, i) => line(cells, i, i > 2 ? "max-lg:hidden" : ""))}
          {foot && line(foot, "total", "bg-slate-50 font-semibold max-lg:hidden")}
        </tbody>
      </table>
    </div>
  );
}

function Tags({ items }: { items: string[] }) {
  return (
    <p className="mb-3 flex flex-wrap gap-2">
      {items.map((x) => <span key={x} className="rounded-md border border-[var(--color-border-light)] bg-white px-2.5 py-1 text-sm text-[var(--color-text-main)]">{x}</span>)}
    </p>
  );
}

function TodayCard({ title, who, what, note, warn }: { title: string; who: string; what: string; note: string; warn?: boolean }) {
  return (
    <div className={`${box} p-4 text-[15px]`}>
      <p className="font-serif text-lg font-bold text-[var(--color-navy-900)]">{title}</p>
      <p className="mt-3 font-semibold text-[var(--color-text-main)]">{who}</p>
      <p className="text-[var(--color-text-secondary)]">{what}</p>
      <p className={`mt-1 ${warn ? "text-amber-800" : "text-[var(--color-text-main)]"}`}>{note}</p>
    </div>
  );
}

const paid = chip("green", "Paid"), open = chip("grey", "Open");

type Screen = { id: ScreenId; name: string; icon: LucideIcon; body: ReactNode };
export type ScreenId = "today" | "customers" | "bulk" | "register" | "renewals" | "report" | "brokerage" | "locked";

const operations: Screen[] = [
  {
    id: "today", name: "Today", icon: Bell,
    body: (
      <div className="grid gap-3 lg:grid-cols-3">
        <TodayCard title="Drafts to finish (1)" who={DECCAN} what="Burglary Insurance" note="Missing: GST amount, Brokerage (%)" warn />
        <TodayCard title="Ending in 45 days (1)" who={KONKAN} what="Protection & Indemnity" note="Ends 19/02/2027. Renewable: Yes" />
        <TodayCard title="Instalments overdue (1)" who={KONKAN} what="Instalment 2, due 20/12/2026" note="USD 28,320 outstanding" warn />
      </div>
    ),
  },
  {
    id: "customers", name: "Customers", icon: Users,
    body: (
      <Table
        cols={["Insured", "Customer type", "City", "RM", ">Policies"]}
        rows={[
          [strong(KONKAN), "Corporate", "Mumbai", "Kavita Rao", "3"],
          [strong(DECCAN), "Corporate", "Pune", "Sanjay Menon", "3"],
          [strong("Riverbend Textiles Ltd"), "Corporate", "Surat", "Sanjay Menon", "1"],
          [strong("Sunrise Events and Expos"), "Corporate", "Mumbai", "Sanjay Menon", "1"],
          [strong("Rohan Mehta"), "Retail", "Pune", "Kavita Rao", "1"],
        ]}
      />
    ),
  },
  {
    id: "bulk", name: "Bulk upload", icon: Upload,
    body: (
      <>
        <div className="mb-3 flex flex-col items-center rounded-xl border-2 border-dashed border-[var(--color-border-medium)] bg-white px-4 py-5 text-center">
          <FileUp className="h-6 w-6 text-[var(--color-teal-700)]" aria-hidden="true" />
          <p className="mt-2 font-semibold text-[var(--color-navy-900)]">Choose or drop policy files</p>
          <p className="text-[15px] text-[var(--color-text-secondary)]">PDFs and photos, as many as you like</p>
        </div>
        <Table
          cols={["File", "Status", "Note"]}
          rows={[
            [strong("Deccan fire policy.pdf"), chip("green", "Added"), "Read"],
            [strong("Konkan hull renewal.pdf"), chip("green", "Added"), "Read"],
            [strong("Cargo policy photo.jpg"), chip("amber", "Needs attention"), "Read as a scan. Needs checking."],
          ]}
        />
      </>
    ),
  },
  {
    id: "register", name: "Policy register", icon: FileText,
    body: (
      <Table
        cols={["Insured", "Policy", "Ends", ">Net premium", "Payment"]}
        rows={[
          [strong(KONKAN), "Marine Hull & Machinery", "31/03/2027", "USD 33,984", paid],
          [strong(KONKAN), "Protection & Indemnity", "19/02/2027", "USD 56,640", chip("amber", "Part paid")],
          [strong(KONKAN), "Group Mediclaim Policy", "14/11/2027", "₹7,55,200", chip("red", "Unpaid")],
          [strong(DECCAN), "Marine Cargo, open policy", "31/05/2027", "₹59,000", paid],
          [strong(DECCAN), "Standard Fire and Special Perils", "30/06/2027", "₹1,32,750", paid],
          [strong(DECCAN), "Group Personal Accident Policy", "30/06/2027", "₹48,380", chip("red", "Unpaid")],
        ]}
      />
    ),
  },
  {
    id: "renewals", name: "Renewals due", icon: CalendarClock,
    body: (
      <>
        <Tags items={["Ending within 12 months"]} />
        <Table
          cols={["Insured", "Policy type", "Ends", "Renewable", "Outcome"]}
          rows={[
            [strong(KONKAN), "Protection & Indemnity", "19/02/2027", "Yes", open],
            [strong(KONKAN), "Marine Hull & Machinery", "31/03/2027", "Yes", open],
            [strong(DECCAN), "Marine Cargo, open policy", "31/05/2027", "Yes", open],
            [strong(DECCAN), "Standard Fire and Special Perils", "30/06/2027", "Yes", open],
            [strong(DECCAN), "Group Personal Accident Policy", "30/06/2027", chip("amber", "Not renewable"), open],
          ]}
        />
      </>
    ),
  },
];

const accounts: Screen[] = [
  {
    id: "report", name: "Business report", icon: LineChart,
    body: (
      <>
        <Tags items={["Business booked date", "F.Y. 2026-27", "Insurer Wise"]} />
        <Table
          cols={["Insurer", ">Policies", ">Net premium", ">Brokerage"]}
          rows={[
            [strong("Bharat Shield General Insurance"), "1", "USD 33,984", "USD 2,880"],
            [strong("Coastline General Assurance"), "2", two("USD 56,640", "₹59,000"), two("USD 3,840", "₹5,000")],
            [strong("Sahyadri General Insurance"), "2", "₹8,03,580", "₹52,100"],
            [strong("Northstar General Insurance"), "1", "₹1,32,750", "₹11,250"],
          ]}
          foot={["Total", "6", two("USD 90,624", "₹9,95,330"), two("USD 6,720", "₹68,350")]}
        />
      </>
    ),
  },
  {
    id: "brokerage", name: "Brokerage received", icon: Wallet,
    body: (
      <Table
        cols={["Policy", ">Brokerage due", ">Received", ">Outstanding", "Status"]}
        rows={[
          [named(KONKAN, "Marine Hull & Machinery"), "USD 2,880", "USD 2,880", "USD 0", paid],
          [named(DECCAN, "Marine Cargo, open policy"), "₹5,000", "₹3,500", "₹1,500", chip("amber", "Short paid")],
          [named(KONKAN, "Protection & Indemnity"), "USD 3,840", "USD 0", "USD 3,840", chip("red", "Not received")],
          [named(KONKAN, "Group Mediclaim Policy"), "₹48,000", "₹48,000", "₹0", paid],
          [named(DECCAN, "Standard Fire and Special Perils"), "₹11,250", "₹11,250", "₹0", paid],
        ]}
      />
    ),
  },
  {
    id: "locked", name: "Locked reports", icon: Lock,
    body: (
      <Table
        cols={["Report", "Locked", ">Rows", ">Net INR at the time"]}
        rows={[
          [named("Business report", "01/07/2026 to 31/07/2026"), "03/08/2026 by Asha Kulkarni", "2", "1,81,130"],
          [named("Business report", "01/06/2026 to 30/06/2026"), "02/07/2026 by Asha Kulkarni", "1", "59,000"],
          [named("Business report", "01/04/2026 to 30/04/2026"), "04/05/2026 by Asha Kulkarni", "2", "75,99,728.64"],
        ]}
      />
    ),
  },
];

const menu: [string, Screen[]][] = [["Operations", operations], ["Accounts", accounts]];
const screens = [...operations, ...accounts];

export function PortalPreview() {
  const c = useCommercialCopy();
  const [id, setId] = useState<ScreenId>("register");
  const panel = useId();
  // On a phone the menu is a row that slides sideways: keep the open screen's name in view.
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const on = row.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (on) row.current!.scrollLeft += on.getBoundingClientRect().left - row.current!.getBoundingClientRect().left - 48;
  }, [id]);
  const now = screens.find((s) => s.id === id)!;
  return (
    <div
      role="group"
      aria-label={c.panelAria}
      className="grid overflow-hidden rounded-2xl border border-[var(--color-border-medium)] bg-[var(--color-cream-main)] shadow-[0_24px_60px_-30px_rgba(15,23,42,0.35)] lg:grid-cols-[224px_1fr]"
    >
      <div className="on-ink min-w-0 bg-[var(--color-navy-900)] py-4 text-slate-300 lg:px-3 lg:py-5">
        <p className="px-4 text-[15px] font-bold text-white lg:px-2.5">IndSure Commercial</p>
        <p className="px-4 text-sm text-slate-300 lg:px-2.5">{c.panelHint}</p>
        <div ref={row} className="mt-2 flex gap-1.5 overflow-x-auto px-4 py-1 [scrollbar-width:none] lg:mt-0 lg:block lg:overflow-visible lg:p-0">
          {menu.map(([group, items]) => (
            <div key={group} className="contents lg:block">
              <p className="hidden px-2.5 pb-1 pt-3.5 text-sm font-semibold text-slate-400 lg:block">{group}</p>
              {items.map(({ id: x, name, icon: Icon }) => (
                <button
                  key={x}
                  type="button"
                  aria-pressed={x === id}
                  aria-controls={panel}
                  onClick={() => setId(x)}
                  className={`flex min-h-11 shrink-0 cursor-pointer items-center gap-2.5 whitespace-nowrap rounded-lg px-3 text-[15px] transition-colors lg:min-h-10 lg:w-full lg:px-2.5 ${
                    x === id ? "bg-teal-900/70 font-semibold text-teal-300" : "bg-white/5 hover:bg-white/10 hover:text-white lg:bg-transparent"
                  }`}
                >
                  <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                  {name}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div id={panel} className="min-w-0 p-4 sm:p-6 lg:min-h-[512px]">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <p className="font-serif text-xl font-bold tracking-tight text-[var(--color-navy-900)] sm:text-2xl">{now.name}</p>
          <span className="text-sm text-[var(--color-text-secondary)]">{c.illustrative}</span>
        </div>
        <p className="mb-4 mt-1 text-[15px] leading-relaxed text-[var(--color-text-secondary)]">{c.screens[id]}</p>
        {now.body}
      </div>
    </div>
  );
}
