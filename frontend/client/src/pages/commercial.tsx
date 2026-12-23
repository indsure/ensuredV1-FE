import { Link } from "wouter";
import { MessageCircle } from "lucide-react";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { teamWaLink } from "@/components/app/portfolio-utils";
import { Buttons, DemoLink, buttonClass } from "@/components/commercial/parts";
import { Chip, PortalPreview } from "@/components/commercial/PortalPreview";
import { useCommercialCopy } from "@/components/commercial/copy";
import { useSEO } from "@/hooks/use-seo";
import { seoFor } from "@/data/seo-pages";
import { useCalendlyWidget } from "@/lib/calendly";
import { useLanguage } from "@/i18n/LanguageContext";

/* /commercial: what IndSure Commercial is, for a firm deciding whether to ask for a demo. The portal itself is
   /corporate. claim-source for the wording below: pages/corporate (87 types in DEFAULT_LISTS, 33 columns in
   irdai.js, default roles in access.js, reminders to the team only), checked 2026-12-23. */

const en = {
  h1: "Every business policy your firm handles, in one register.",
  sub: "For firms that insure businesses. Your operations and accounts teams work from the same policies, premiums and brokerage.",
  englishOnly: "",

  readH: "The policy PDF fills the form. Your team checks it.",
  steps: [
    ["Add the PDF", "One policy, or many at once. Scans and photos work too."],
    ["Check what was read", "The document sits beside the form. Click a green or amber tag to see the line it came from. Amber means please check."],
    ["Confirm", "Only confirmed policies count in your reports. Until then it stays a draft."],
  ],
  readAria: "A policy document beside the form it filled, with made-up details",

  keepH: "What you can keep in it",
  keepSub: "87 policy types are ready to pick from. Here are some of them.",
  depts: [
    ["Fire", "Standard fire and special perils, industrial all risks, fire loss of profit"],
    ["Marine", "Hull and machinery, protection and indemnity, cargo open and specific policies, transit, charterers liability"],
    ["Engineering", "Contractor all risk, erection all risk, machinery breakdown, contractors plant and machinery"],
    ["Liability", "Commercial general liability, directors and officers, professional indemnity, product liability, cyber"],
    ["Group health", "Group mediclaim and group personal accident, with the member list"],
    ["Motor and others", "Commercial vehicles, burglary, fidelity guarantee, money, credit insurance and more"],
  ],

  moneyH: "Know what insurers still owe you.",
  money: [
    "Record brokerage as it comes in and see what is pending, in each currency.",
    "Download the IRDAI premium register with its 33 columns already in order.",
    "Lock a month’s report once it is final. If a record changes later, the portal shows you the difference.",
  ],
  brokerage: "Brokerage",
  due: "Due",
  received: "Received",
  pending: "Pending",

  rolesH: "Everyone sees the same book. Not everyone can change it.",
  rolesSub: "These are the roles you start with. You can change what each one may do, and the owner can see who did what.",
  roleCan: "What they can do",
  roleNames: ["Operations", "Accounts", "Admin", "Read-only"],
  roleRows: ["See policies and reports", "Add and change policies", "Record payments and brokerage", "Download and lock reports", "Invite people and change settings"],
  yes: "Yes",
  no: "No",

  faqH: "Before you ask",
  faqs: [
    ["What does it cost?", "It depends on the size of your team. Talk to us and we will give you a price."],
    ["Can we bring in the policies we already have?", "Yes. Upload the PDFs together. Each one waits as a draft until your team checks and confirms it."],
    ["Does IndSure contact our customers?", "No. Reminders go only to your own team. Nothing is sent to your customers."],
    ["Does it replace our accounting software?", "No. It tracks premium, GST and brokerage on each policy. Your books stay where they are."],
    ["We also insure families. Which portal do we use?", "Use the Advisor Portal for families and IndSure Commercial for businesses. They have separate logins."],
    ["Is IndSure a broker?", "No. We make the software. We do not sell insurance and we take no share of your brokerage."],
  ],

  endH: "See it with one of your own policies.",
  endSub: "Bring a policy PDF to a 30 minute call. We will add it to the portal while you watch.",
};

const hi: typeof en = {
  h1: "आपकी फ़र्म की हर कारोबारी पॉलिसी, एक ही रजिस्टर में।",
  sub: "कारोबारों का बीमा करने वाली फ़र्मों के लिए। आपकी ऑपरेशंस और अकाउंट्स टीम एक ही पॉलिसी, प्रीमियम और ब्रोकरेज पर काम करती हैं।",
  englishOnly: "यह पोर्टल सिर्फ़ अंग्रेज़ी में है।",

  readH: "पॉलिसी की PDF फ़ॉर्म भरती है। आपकी टीम जांचती है।",
  steps: [
    ["PDF जोड़ें", "एक पॉलिसी, या एक साथ कई। स्कैन और फ़ोटो भी चलते हैं।"],
    ["जो पढ़ा गया है उसे जांचें", "दस्तावेज़ फ़ॉर्म के साथ ही दिखता है। हरे या पीले टैग पर क्लिक करें और वह लाइन देखें जहां से जानकारी ली गई। पीले का मतलब है, कृपया जांच लें।"],
    ["पक्का करें", "रिपोर्ट में सिर्फ़ पक्की की गई पॉलिसी गिनी जाती हैं। तब तक वह ड्राफ़्ट रहती है।"],
  ],
  readAria: "पॉलिसी का दस्तावेज़ और उससे भरा गया फ़ॉर्म, काल्पनिक जानकारी के साथ",

  keepH: "इसमें क्या-क्या रख सकते हैं",
  keepSub: "87 तरह की पॉलिसी पहले से चुनने के लिए तैयार हैं। उनमें से कुछ ये हैं।",
  depts: [
    ["फ़ायर", "स्टैंडर्ड फ़ायर एंड स्पेशल पेरिल्स, इंडस्ट्रियल ऑल रिस्क, फ़ायर लॉस ऑफ़ प्रॉफ़िट"],
    ["मरीन", "हल एंड मशीनरी, प्रोटेक्शन एंड इंडेम्निटी, कार्गो की ओपन और स्पेसिफ़िक पॉलिसी, ट्रांज़िट, चार्टरर्स लायबिलिटी"],
    ["इंजीनियरिंग", "कॉन्ट्रैक्टर ऑल रिस्क, इरेक्शन ऑल रिस्क, मशीनरी ब्रेकडाउन, कॉन्ट्रैक्टर्स प्लांट एंड मशीनरी"],
    ["लायबिलिटी", "कमर्शियल जनरल लायबिलिटी, डायरेक्टर्स एंड ऑफ़िसर्स, प्रोफ़ेशनल इंडेम्निटी, प्रोडक्ट लायबिलिटी, साइबर"],
    ["ग्रुप हेल्थ", "ग्रुप मेडिक्लेम और ग्रुप पर्सनल एक्सीडेंट, सदस्यों की सूची के साथ"],
    ["मोटर और बाकी", "कमर्शियल गाड़ियां, चोरी, फ़िडेलिटी गारंटी, मनी, क्रेडिट इंश्योरेंस और भी बहुत कुछ"],
  ],

  moneyH: "जानिए बीमा कंपनियों से कितना आना बाकी है।",
  money: [
    "ब्रोकरेज मिलते ही दर्ज करें और देखें कि हर करेंसी में कितनी बाकी है।",
    "IRDAI प्रीमियम रजिस्टर डाउनलोड करें, उसके 33 कॉलम पहले से सही क्रम में हैं।",
    "महीने की रिपोर्ट पक्की हो जाए तो उसे लॉक कर दें। बाद में कोई रिकॉर्ड बदले, तो पोर्टल फ़र्क दिखाता है।",
  ],
  brokerage: "ब्रोकरेज",
  due: "बनती है",
  received: "मिली",
  pending: "बाकी",

  rolesH: "सब एक ही रिकॉर्ड देखते हैं। बदल हर कोई नहीं सकता।",
  rolesSub: "शुरुआत इन रोल से होती है। हर रोल क्या कर सकता है, यह आप बदल सकते हैं, और मालिक देख सकता है कि किसने क्या किया।",
  roleCan: "कौन क्या कर सकता है",
  roleNames: ["ऑपरेशंस", "अकाउंट्स", "एडमिन", "सिर्फ़ देखना"],
  roleRows: ["पॉलिसी और रिपोर्ट देखना", "पॉलिसी जोड़ना और बदलना", "पेमेंट और ब्रोकरेज दर्ज करना", "रिपोर्ट डाउनलोड और लॉक करना", "लोगों को जोड़ना और सेटिंग बदलना"],
  yes: "हां",
  no: "नहीं",

  faqH: "आपके सवाल",
  faqs: [
    ["इसकी कीमत क्या है?", "यह आपकी टीम के आकार पर निर्भर है। हमसे बात करें, हम आपको कीमत बता देंगे।"],
    ["क्या हम अपनी पुरानी पॉलिसी इसमें ला सकते हैं?", "हां। सारी PDF एक साथ अपलोड करें। हर पॉलिसी तब तक ड्राफ़्ट रहती है जब तक आपकी टीम उसे जांचकर पक्का न कर दे।"],
    ["क्या IndSure हमारे ग्राहकों से संपर्क करता है?", "नहीं। रिमाइंडर सिर्फ़ आपकी अपनी टीम को जाते हैं। आपके ग्राहकों को कुछ नहीं भेजा जाता।"],
    ["क्या यह हमारे अकाउंटिंग सॉफ़्टवेयर की जगह लेता है?", "नहीं। यह हर पॉलिसी का प्रीमियम, GST और ब्रोकरेज रखता है। आपके खाते जहां हैं वहीं रहते हैं।"],
    ["हम परिवारों का बीमा भी करते हैं। कौन सा पोर्टल इस्तेमाल करें?", "परिवारों के लिए सलाहकार पोर्टल और कारोबारों के लिए IndSure Commercial। दोनों का लॉगिन अलग है।"],
    ["क्या IndSure ब्रोकर है?", "नहीं। हम सॉफ़्टवेयर बनाते हैं। हम बीमा नहीं बेचते और आपकी ब्रोकरेज में कोई हिस्सा नहीं लेते।"],
  ],

  endH: "अपनी ही एक पॉलिसी के साथ इसे देखें।",
  endSub: "30 मिनट की कॉल पर एक पॉलिसी PDF लाएं। हम उसे आपके सामने पोर्टल में जोड़कर दिखाएंगे।",
};

const wrap = "mx-auto max-w-[1280px] px-5 sm:px-10 lg:px-20";
const h2 = "text-balance font-serif text-3xl font-bold leading-tight tracking-[-0.03em] text-[var(--color-navy-900)] sm:text-4xl";
const body = "text-base leading-relaxed text-[var(--color-text-secondary)]";
const lead = "text-lg leading-relaxed text-[var(--color-text-secondary)]";

/* Operations, Accounts, Admin, Read-only: one row for each line of roleRows. */
const allowed = [[1, 1, 1, 1], [1, 0, 1, 0], [1, 1, 1, 0], [0, 1, 1, 0], [0, 0, 1, 0]];

/* The sample document and form are in English in both languages, as they are in the portal. */
const sample = ["Insured: Deccan Agro Exports LLP", "Period: 01/07/2026 to 30/06/2027", "Occupancy: Godown, food grains", "Total sum insured: ₹ 4,50,00,000", "Premium: ₹ 1,12,500", "GST at 18%: ₹ 20,250", "Total payable: ₹ 1,32,750"];
const fields: [string, string, boolean][] = [
  ["Risk period", "01/07/2026 to 30/06/2027", true],
  ["Sum insured", "₹4,50,00,000", true],
  ["Gross premium, before GST", "₹1,12,500", false],
  ["Net premium, after GST", "₹1,32,750", true],
];

export default function Commercial() {
  useSEO(seoFor("/commercial"));
  useCalendlyWidget();
  const { locale } = useLanguage();
  const c = locale === "hi" ? hi : en;
  const shared = useCommercialCopy();

  return (
    <div className="min-h-screen bg-white text-[var(--color-text-main)]">
      <Header />
      <main>
        <section className={`${wrap} pb-14 pt-28 lg:pb-20 lg:pt-36`}>
          <p className="text-sm font-bold uppercase tracking-[0.14em] text-[var(--color-teal-700)]">IndSure Commercial</p>
          <h1 className="mt-3 max-w-4xl text-balance font-serif text-4xl font-bold leading-[1.07] tracking-[-0.035em] text-[var(--color-navy-900)] sm:text-5xl lg:text-[58px] [html[lang=hi]_&]:leading-[1.3]">{c.h1}</h1>
          <p className={`mt-4 max-w-2xl ${lead}`}>{c.sub} {c.englishOnly}</p>
          <Buttons className="mb-10 mt-6">
            <DemoLink look="primary" />
            <Link href="/corporate" className={buttonClass("outline")}>{shared.signIn}</Link>
          </Buttons>
          <PortalPreview />
        </section>

        <section className="border-y border-[#DCEAE7] bg-[#F2F8F7] py-14 lg:py-20">
          <div className={`${wrap} grid items-center gap-10 lg:grid-cols-[5fr_7fr] lg:gap-16`}>
            <div>
              <h2 className={h2}>{c.readH}</h2>
              <ol className="mt-7 flex flex-col gap-5">
                {c.steps.map(([title, text], i) => (
                  <li key={title} className="grid grid-cols-[34px_1fr]">
                    <span className="font-serif text-2xl font-bold leading-tight text-[var(--color-teal-700)]" aria-hidden="true">{i + 1}</span>
                    <div>
                      <h3 className="font-sans text-lg font-bold tracking-tight text-[var(--color-navy-900)]">{title}</h3>
                      <p className={`mt-1 ${body}`}>{text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div role="img" aria-label={c.readAria} className="grid overflow-hidden rounded-2xl border border-[var(--color-border-medium)] bg-white sm:grid-cols-2">
              <div className="border-b border-[var(--color-border-light)] bg-slate-100 p-5 text-sm leading-7 text-slate-700 sm:border-b-0 sm:border-r">
                <p className="font-bold">Standard Fire and Special Perils Policy</p>
                {sample.map((line, i) => <p key={line} className={i === 4 ? "-mx-1 rounded bg-amber-200 px-1 text-[var(--color-navy-900)]" : undefined}>{line}</p>)}
              </div>
              <div className="flex flex-col gap-3.5 p-5">
                {fields.map(([label, value, sure]) => (
                  <div key={label}>
                    <p className="text-sm text-[var(--color-text-secondary)]">{label}</p>
                    <p className="mt-1 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 rounded-lg border border-[var(--color-border-light)] px-3 py-2 text-[15px] font-semibold text-[var(--color-navy-900)]">
                      {value} <Chip tone={sure ? "green" : "amber"}>{sure ? "Read clearly" : "Please check"}</Chip>
                    </p>
                  </div>
                ))}
                <p className="text-sm text-[var(--color-text-secondary)]">{shared.illustrative}</p>
              </div>
            </div>
          </div>
        </section>

        <section className="py-14 lg:py-20">
          <div className={wrap}>
            <h2 className={h2}>{c.keepH}</h2>
            <p className={`mt-3 ${lead}`}>{c.keepSub}</p>
            <dl className="mt-8 border-b border-[var(--color-border-light)]">
              {c.depts.map(([name, types]) => (
                <div key={name} className="border-t border-[var(--color-border-light)] py-4 sm:grid sm:grid-cols-[190px_1fr] sm:gap-6">
                  <dt className="font-bold text-[var(--color-navy-900)]">{name}</dt>
                  <dd className={body}>{types}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="border-y border-[var(--color-border-light)] bg-[var(--color-cream-main)] py-14 lg:py-20">
          <div className={`${wrap} grid items-center gap-10 lg:grid-cols-[7fr_5fr] lg:gap-16`}>
            <div className="order-2 lg:order-1">
              <div className="overflow-hidden rounded-xl border border-[var(--color-border-light)] bg-white"><table className="w-full text-sm sm:text-[15px]">
                <thead>
                  <tr className="text-left text-sm text-[var(--color-text-secondary)]">
                    <th scope="col" className="px-2.5 py-3 font-semibold sm:px-4">{c.brokerage}</th>
                    {[c.due, c.received, c.pending].map((x) => <th key={x} scope="col" className="px-2 py-3 text-right font-semibold sm:px-4">{x}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {[["INR", "₹4,82,600", "₹3,15,400", "₹1,67,200"], ["USD", "9,062", "5,664", "3,398"]].map(([currency, ...amounts]) => (
                    <tr key={currency} className="border-t border-[var(--color-border-light)]">
                      <th scope="row" className="px-2.5 py-3.5 text-left font-bold sm:px-4">{currency}</th>
                      {amounts.map((x, i) => <td key={x} className={`whitespace-nowrap px-2 py-3.5 text-right tabular-nums sm:px-4 ${i === 2 ? "font-bold" : ""}`}>{x}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table></div>
              <p className="mt-2.5 text-sm text-[var(--color-text-secondary)]">{shared.illustrative}</p>
            </div>
            <div className="order-1 flex flex-col gap-3.5 lg:order-2">
              <h2 className={h2}>{c.moneyH}</h2>
              {c.money.map((x) => <p key={x} className={body}>{x}</p>)}
            </div>
          </div>
        </section>

        <section className="py-14 lg:py-20">
          <div className={wrap}>
            <h2 className={`max-w-2xl ${h2}`}>{c.rolesH}</h2>
            <p className={`mt-3 max-w-2xl ${lead}`}>{c.rolesSub}</p>

            {/* Five columns do not fit a phone, so there each line lists who can do it. */}
            <dl className="mt-8 border-b border-[var(--color-border-light)] md:hidden">
              {c.roleRows.map((row, i) => (
                <div key={row} className="border-t border-[var(--color-border-light)] py-3.5">
                  <dt className="font-bold text-[var(--color-navy-900)]">{row}</dt>
                  <dd className={body}>{c.roleNames.filter((_, j) => allowed[i][j]).join(", ")}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-8 hidden overflow-hidden rounded-xl border border-[var(--color-border-light)] md:block"><table className="w-full text-[15px]">
              <thead>
                <tr className="text-sm text-[var(--color-text-secondary)]">
                  <th scope="col" className="px-4 py-3 text-left font-semibold">{c.roleCan}</th>
                  {c.roleNames.map((x) => <th key={x} scope="col" className="px-3 py-3 text-center font-semibold">{x}</th>)}
                </tr>
              </thead>
              <tbody>
                {c.roleRows.map((row, i) => (
                  <tr key={row} className="border-t border-[var(--color-border-light)]">
                    <th scope="row" className="px-4 py-3.5 text-left font-semibold">{row}</th>
                    {allowed[i].map((ok, j) => <td key={c.roleNames[j]} className={`px-3 py-3.5 text-center ${ok ? "" : "text-[var(--color-text-secondary)]"}`}>{ok ? c.yes : c.no}</td>)}
                  </tr>
                ))}
              </tbody>
            </table></div>
          </div>
        </section>

        <section className="border-y border-[#DCEAE7] bg-[#F2F8F7] py-14 lg:py-20">
          <div className={`${wrap} grid gap-7 lg:grid-cols-[5fr_7fr] lg:gap-16`}>
            <h2 className={h2}>{c.faqH}</h2>
            <div className="border-b border-[var(--color-border-medium)]">
              {c.faqs.map(([q, a], i) => (
                <details key={q} open={i === 0} className="group border-t border-[var(--color-border-medium)] py-1.5">
                  <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-4 text-lg font-semibold text-[var(--color-navy-900)] [&::-webkit-details-marker]:hidden">
                    {q}
                    <span className="text-2xl font-normal text-[var(--color-teal-700)]" aria-hidden="true">
                      <span className="group-open:hidden">+</span><span className="hidden group-open:inline">&minus;</span>
                    </span>
                  </summary>
                  <p className={`pb-4 sm:pr-10 ${body}`}>{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="on-ink bg-[var(--color-navy-900)] py-14 lg:py-20">
          <div className={wrap}>
            <h2 className={`${h2} text-white!`}>{c.endH}</h2>
            <p className="mt-3 max-w-2xl text-lg leading-relaxed text-slate-300">{c.endSub}</p>
            <Buttons className="mt-6">
              <DemoLink look="white" />
              <a href={teamWaLink("Hi, I would like to know more about IndSure Commercial.")} target="_blank" rel="noopener noreferrer" className={buttonClass("ghost")}>
                <MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp 99871 48125
              </a>
            </Buttons>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
