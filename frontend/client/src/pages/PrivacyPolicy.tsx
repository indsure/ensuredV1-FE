// frontend/client/src/pages/PrivacyPolicy.tsx
// Drop this file into your pages directory and add a Wouter route:
// <Route path="/privacy-policy" component={PrivacyPolicy} />
// Update the Footer.tsx links from href="#" to href="/privacy-policy"

import { LegalHindiNote } from "@/components/LegalHindiNote";
import { useEffect } from "react";
import { useSEO } from "@/hooks/use-seo";
import { seoFor } from "@/data/seo-pages";

const LAST_UPDATED = "30 December 2026";
const EFFECTIVE_DATE = "27 October 2026";

const sections = [
  {
    id: "who-we-are",
    title: "1. Who we are",
    content: `IndSure (referred to as "IndSure", "we", "our", or "us") is an AI-powered insurance analysis platform operated from India. We help individuals and insurance agents understand, compare, and evaluate insurance policies, including health, life, vehicle, and term insurance.

Our registered contact email is tech@indsure.in. For all data-related queries, please see Section 11 (Grievance & Contact) below.`,
  },
  {
    id: "what-we-collect",
    title: "2. What personal data we collect",
    content: null,
    subsections: [
      {
        title: "2.1 Insurance documents you upload",
        body: `When you use our policy analysis tools (health, life, vehicle, or term), you may upload PDF files or images of your insurance policies. These documents may contain your name, policy number, coverage details, nominee information, and other policy-specific data. We treat all uploaded documents as sensitive personal data.

We store the documents you upload, and the reports we make from them, because keeping them is the service: your saved policies stay in your account so you can open them again, see all your cover in one place and get renewal reminders. If an advisor uploads your policy, it is stored in that advisor's client records for the same reason.

A stored document stays until the policy is deleted, by you in your account or by your advisor in theirs. Deleting a policy deletes its document and its report. A report from a check that was never saved to an account is deleted after 90 days. See Section 5 for every retention period, including backups.`,
      },
      {
        title: "2.1a Contact details and birthdays read from a policy",
        body: `When an advisor uploads a health, life or term policy, we read the policyholder's date of birth, mobile number and email address from the document. On a family health policy, we also read each insured person's name, date of birth and relation to the policyholder. We keep these details only in that advisor's copy of the policy. They are never part of a report, and never shown on a link the advisor shares.

We use them for two things: to file the policy under the right customer in the advisor's records, and to remind the advisor of birthdays. A detail read from a policy is only saved to a customer's record when the advisor chooses to save it. A phone number is kept only if it is a mobile number printed on the document, and a date of birth only if it matches the age the same policy shows.

When you check your own policy on IndSure, these details are read in the same way but are not kept.

Advisors can also group their customers into families. IndSure may suggest that two customers are related, for example from a shared surname and middle name, a shared phone number, or a nominee. It is only a suggestion inside the advisor's own records, and nothing is grouped unless the advisor does it.`,
      },
      {
        title: "2.1b LIC policy details an advisor types in",
        body: `An advisor can type in or import the details of their customers' LIC policies. These can include the policyholder's name and date of birth, the nominee's name and relation, the policy number and amounts, and what the policy pays. For a joint life pension they can also include the name of the second person who receives the pension.

We use these details to show the policy in the advisor's own account, to work out payments and totals, and to print them in a family report the advisor makes for that customer. That report may name the second person of a joint life pension. The date of birth and the nominee typed in for an LIC policy are not.

An advisor can also make a link to one page about a policy and send it to the customer. Anyone who has the link can open the page without signing in. It shows a name the advisor types, the plan, the month the policy began, ages, the amounts paid and received, and the advisor's name. It does not show the policy number, the date of birth, the nominee or the second person's name. We do not run usage analytics on this page. The link stops working after 90 days, or earlier if the advisor stops sharing it or removes the policy's details.`,
      },
      {
        title: "2.2 Health and personal information",
        body: `Our health insurance calculator and policy comparison tool collect demographic and health information you provide voluntarily, including: age, gender, city/state, annual household income, family structure, spouse details, children's ages, and any pre-existing conditions you choose to disclose (such as diabetes, hypertension, cardiac conditions, or cancer).

You are never required to provide health information to use IndSure. If you choose to provide it, we use it solely to generate personalised insurance recommendations.`,
      },
      {
        title: "2.3 Agent account data",
        body: `If you register as an insurance agent on IndSure, we collect: full name, email address, mobile number, city, years of experience, invite code (if you joined with one), firm name, and the names of insurers you are empanelled with. This data is used to create and manage your agent profile.`,
      },
      {
        title: "2.3a Payments",
        body: `When you buy a plan, you pay on Cashfree Payments' secure page. We send Cashfree your name, email address and mobile number so it can take the payment and send you a receipt. We receive back the order reference, the amount, whether it succeeded, and the kind of method used (for example UPI or card). We never see or store your card number, UPI PIN or bank login.`,
      },
      {
        title: "2.3b WhatsApp assistant (advisors)",
        body: `If an advisor connects IndSure on WhatsApp, the messages and files they send to our WhatsApp number are read by our server to answer them, and the replies are sent back through WhatsApp. These messages travel through WhatsApp (Meta), under WhatsApp's own terms. Advisors should only send customer details they are allowed to share.`,
      },
      {
        title: "2.4 Chat messages (Sach AI)",
        body: `When you interact with our Sach AI chat assistant, your messages and your current analysis report context are processed to generate a response. Chat messages are not stored permanently and are not used to train any AI model.`,
      },
      {
        title: "2.5 Location data (calculator)",
        body: `Our calculators collect the state and city you enter to calibrate insurance recommendations for your geography. We do not collect precise GPS location without your explicit permission.`,
      },
      {
        title: "2.6 Automatically collected data",
        body: `We do not use third-party analytics, advertising pixels, or tracking scripts. Our servers log standard API request metadata (request path, response time) for performance monitoring. These logs do not include personal identifiers and are not shared with third parties.

We do not set cookies. A few preferences and your sign-in are kept in your browser's storage. See our Cookie Policy for details.`,
      },
      {
        title: "2.7 Advisor pages (indsure.in/a/…)",
        body: `Some licensed advisors have a public page on our site. If you visit one, we record, in aggregate only, which app the link was opened in (for example Instagram or WhatsApp) and whether the device is a phone, tablet or computer. This is derived from information your browser sends with every request. We do not store your IP address, your full browser identifier, or any record that identifies you individually as a visitor.

If you choose to submit the form on an advisor's page, you are asked to tick a consent box that names that specific advisor. The details you provide (your name, phone number, what you need help with, and any policy document you upload) are shared with that named advisor so they can contact you. We also record the app and device you submitted from, and the campaign link you arrived through, so the advisor knows the context of your enquiry.

We do not request or collect precise GPS location on these pages. IndSure remains responsible for this data: you can ask us to delete it at any time by contacting our Grievance Officer, and we will remove it from the advisor's records as well as our own.`,
      },
      {
        title: "2.8 Asking for an advisor from your account",
        body: `If you have an IndSure account, we may ask you once, after you check a policy, whether you would like a free call from a licensed advisor who uses IndSure. You can say yes, or say no thanks. If you close the question without answering, we may ask once more, two weeks later, and then not again. IndSure does not sell your details, and advisors do not pay us for introductions.

If you ask for an advisor, the form tells you what will be shared, and pressing its button is your consent. We then share your name, phone number, account email, city (if your policy shows it), what you need help with and any message you write, with one advisor at a time, chosen by us. If we change your advisor, the new one can see them too. The report for the policy you asked about is shared as well, unless you choose "Don't send my report". If you ask while your policy is still being read, the report is shared as soon as it is ready, which may be before you have read it. A health report can include the names and ages of the people insured and health conditions the policy mentions. For other policies the advisor sees a summary, without the policy number, vehicle numbers or nominee. We do not share your original document or your other policies. Requests made with the earlier form, which had a tick box, did not share a report.

You can cancel the request at any time from your account. If the advisor has not started on it yet, we take it off their list. Cancelling also stops the advisor opening your report, as does deleting the policy. An advisor who has already read it may remember or have noted what it said. If they have already contacted you, they keep your number, and you can tell them, or our Grievance Officer, that you no longer want to be contacted. Closing your account does the same. Your request is included when you download your data.`,
      },
    ],
  },
  {
    id: "how-we-use",
    title: "3. How and why we use your data",
    content: null,
    table: [
      { purpose: "Analyse your insurance policy", data: "Uploaded document", basis: "Performance of service (you requested analysis)" },
      { purpose: "Generate personalised insurance recommendations", data: "Age, health info, income, location", basis: "Consent (you voluntarily provide this)" },
      { purpose: "Power Sach AI chat responses", data: "Chat messages, current report", basis: "Performance of service" },
      { purpose: "Create and manage your agent account", data: "Name, email, phone, city, firm, empanelments", basis: "Performance of contract (agent agreement)" },
      { purpose: "File a policy under the right customer and remind the advisor of birthdays", data: "Date of birth, mobile number and email read from the policy; family members' names and dates of birth", basis: "Performance of service (the advisor uploaded the policy to manage it)" },
      { purpose: "Connect you with an advisor when you ask for one", data: "Name, phone, account email, city, what you need help with, your message, and the report for the policy you asked about unless you choose not to send it", basis: "Consent (you press the button on the request form)" },
      { purpose: "Improve our analysis accuracy", data: "Anonymised, aggregated report data", basis: "Legitimate interest: data is de-identified before use" },
      { purpose: "Take payment for a paid plan and keep billing records", data: "Name, email, mobile number, plan, amount, payment reference", basis: "Performance of contract, and legal obligation to keep accounts" },
      { purpose: "Run the WhatsApp assistant for advisors who connect it", data: "WhatsApp number, messages and files the advisor sends it", basis: "Performance of service (the advisor turned it on)" },
      { purpose: "Respond to grievances and support queries", data: "Email, query details", basis: "Legal obligation under DPDP Act 2023" },
    ],
  },
  {
    id: "third-parties",
    title: "4. Third parties who process your data",
    content: `We share your data only as described below. We do not sell your personal data. If you ask us for an advisor, we also share the details in Section 2.8 with the advisor we choose for you.`,
    subsections: [
      {
        title: "4.1 Google Gemini AI (data processor)",
        body: `Your uploaded insurance documents and chat messages are processed by Google's Gemini AI API to extract policy information and generate analysis. Google processes this data as our data processor under a data processing agreement. Google does not use your data to train its models. For details, see Google's API data usage policy at ai.google.dev/terms.`,
      },
      {
        title: "4.2 Supabase (database, file storage and sign-in)",
        body: `Supabase provides our database, file storage and sign-in. Account and profile data for consumers and advisors, the policy documents you upload, and the reports we make from them are stored with Supabase.`,
      },
      {
        title: "4.3 Amazon Web Services (servers and email)",
        body: `Our application servers run on Amazon Web Services, which processes your documents while a report is being made. We send account and renewal-reminder emails, and emails telling an advisor they have a new lead, through Amazon Simple Email Service, which receives your email address and the message.`,
      },
      {
        title: "4.4 Cloudflare R2 (encrypted backups)",
        body: `Every night we make an encrypted backup of our database and stored documents and keep it with Cloudflare R2, so that your data can be recovered if something fails. The backups are encrypted before they leave our servers. See Section 5 for how long backups are kept.`,
      },
      {
        title: "4.5 Cashfree Payments (payments)",
        body: `Cashfree Payments processes every payment made to IndSure. It receives your name, email address, mobile number and the amount, and handles your card, UPI or bank details itself. Cashfree is a payment aggregator regulated by the Reserve Bank of India.`,
      },
      {
        title: "4.6 WhatsApp (advisors who connect it)",
        body: `Messages between an advisor and our WhatsApp number pass through WhatsApp, which is run by Meta. Our website fonts are served from our own servers, so loading a page sends nothing to Google.`,
      },
      {
        title: "4.7 Legal or regulatory disclosure",
        body: `We may disclose your data to law enforcement, courts, or regulators where required by applicable Indian law, including the DPDP Act 2023, provided we have received a lawful request and, where permitted, have notified you.`,
      },
    ],
  },
  {
    id: "retention",
    title: "5. How long we keep your data",
    content: null,
    table: [
      { type: "Uploaded policy documents", period: "Until the policy is deleted", notes: "Deleted by you in your account, or by your advisor in their client records. Deleting a policy deletes its document." },
      { type: "Files uploaded before signing up", period: "24 hours", notes: "If you upload a policy and do not finish creating an account, the file is deleted automatically after 24 hours." },
      { type: "Contact details and birthdays read from a policy", period: "Until the policy is deleted", notes: "Deleted with the policy. A detail the advisor saved to a customer's record stays until that customer is deleted. Family groups and \"not family\" choices are deleted with the customers they link." },
      { type: "LIC policy details typed in or imported (advisors)", period: "Until the advisor removes them", notes: "An entry the advisor starts but does not save is deleted after 7 days. All of it is deleted with the advisor's account." },
      { type: "Links to a customer's LIC page", period: "90 days", notes: "The link stops working after 90 days, or earlier if the advisor stops sharing or removes the policy. The name typed for the page is deleted when the link ends or soon after." },
      { type: "Policy reports", period: "Until the policy is deleted", notes: "A report from a check that was never saved to an account is deleted after 90 days. Share links stop working when the policy is deleted." },
      { type: "A report you shared with an advisor", period: "The advisor can open it for 90 days", notes: "It stops earlier if you cancel the request, delete the policy or close your account, or when the request is closed. The report itself stays in your account. We keep a record of what you agreed to share until your account is deleted." },
      { type: "Cover calculations made by an advisor", period: "While the client they belong to exists", notes: "A calculation not linked to a client, or whose client has been deleted, is deleted after 90 days." },
      { type: "Cover calculations you make yourself", period: "90 days", notes: "While you are filling it in, your answers are saved only in your own browser. When you finish, the report is saved with us so you can open or share its link, and it is deleted after 90 days." },
      { type: "Encrypted backups", period: "90 days", notes: "Anything you delete is gone from our backups within 90 days of deletion." },
      { type: "Policy change history (advisors)", period: "Until the advisor's account is deleted", notes: "When an advisor records or changes which broker sold a policy, its commission, or money received or paid for it, we keep what changed, when and who changed it, with the policyholder's name and policy number, so the history still reads if the policy is later deleted. In IndSure, only that advisor is shown it. Deleted with the advisor's account." },
      { type: "Partners and commission (advisors)", period: "Until the advisor's account is deleted", notes: "The names, mobile numbers, emails and codes an advisor types in for the POSPs and partner agents they share commission with, and the commission and payments they record. In IndSure, only that advisor is shown them. A partner can be archived but stays on the policies they were part of. A partner who is on no policy can be deleted: their mobile number, email, code and note are removed, and their name stays only in the change history. A policy's commission and payments are deleted with the policy. All of it is deleted with the advisor's account." },
      { type: "Brokers and their contacts (advisors)", period: "Until the advisor's account is deleted", notes: "The brokers an advisor adds to their own list, and the contact person's name and mobile number they type in for a broker. In IndSure, only that advisor is shown them. The advisor can change or clear a contact at any time. A broker they added can be deleted when it is on no policy; its name stays only in the change history. All of it is deleted with the advisor's account." },
      { type: "Agent account data", period: "For the duration of your account + 2 years after closure", notes: "Required for regulatory compliance" },
      { type: "Chat messages (Sach AI)", period: "Not stored", notes: "We keep a usage record (which feature was used and how much processing it took), never the text of your messages." },
      { type: "API server logs", period: "30 days", notes: "Anonymised; used for performance monitoring only" },
    ],
  },
  {
    id: "your-rights",
    title: "6. Your rights under the DPDP Act 2023",
    content: `Under the Digital Personal Data Protection Act 2023 (India), you have the following rights as a Data Principal:`,
    rights: [
      { right: "Right to access", desc: "Request a summary of the personal data we hold about you and how it is being used." },
      { right: "Right to correction", desc: "Ask us to correct inaccurate or misleading personal data." },
      { right: "Right to erasure", desc: "Request deletion of your personal data when it is no longer needed for the purpose for which it was collected." },
      { right: "Right to grievance redressal", desc: "Lodge a complaint with our Grievance Officer if you believe your data has been mishandled. You may escalate to the Data Protection Board of India if the grievance is not resolved." },
      { right: "Right to withdraw consent", desc: "Where processing is based on your consent, you may withdraw consent at any time. Withdrawal does not affect the lawfulness of prior processing." },
      { right: "Right to nominate", desc: "Nominate another person to exercise your rights on your behalf in the event of your death or incapacity." },
    ],
    footer: `To exercise any of these rights, contact us at tech@indsure.in with the subject line "Data Rights Request". We will respond within 30 days as required by law.`,
  },
  {
    id: "children",
    title: "7. Children's data",
    content: `IndSure does not apply a minimum age gate. The platform is intended for general use.

Some of our tools (such as the life or health calculator) allow users to input information about their minor dependants (e.g., child ages) solely to calculate appropriate family coverage. Where minors' details are provided, it is done by an adult user and only where necessary.

In accordance with Section 9 of the DPDP Act 2023, we do not process children's data for behavioural tracking, targeted advertising, or profiling.`,
  },
  {
    id: "security",
    title: "8. How we protect your data",
    content: `We implement appropriate technical and organisational measures to protect your personal data, including:

• Encrypted transmission of data between your browser and our servers (HTTPS/TLS).
• Automatic deletion of temporary copies of your files made on our servers while a report is being prepared, within 24 hours.
• Automatic deletion, after 24 hours, of a file uploaded before signing up if no account is created for it.
• Access controls restricting database access to authorised personnel only.
• Supabase-managed authentication with industry-standard password hashing.
• Calculator inputs you enter may be stored in your browser localStorage to help you continue where you left off; this data stays on your device unless you submit it for analysis.

We will notify you and the Data Protection Board of India in the event of a personal data breach that is likely to affect your rights, as required under the DPDP Act 2023.`,
  },
  {
    id: "cookies",
    title: "9. Cookies and local storage",
    content: `We use minimal browser storage. Full details are available in our Cookie Policy. In summary:

• No cookies.
• Browser localStorage keeps your sign-in and a few preferences (language, theme).
• Browser sessionStorage is used temporarily during document uploads and analysis, and is cleared when you close your browser tab.

We do not use advertising cookies or cross-site tracking cookies.`,
  },
  {
    id: "changes",
    title: "10. Changes to this policy",
    content: `We may update this Privacy Policy from time to time. When we make material changes, we will update the "Last updated" date at the top of this page. We encourage you to review this page periodically. Continued use of IndSure after an update constitutes your acceptance of the revised policy.`,
  },
  {
    id: "contact",
    title: "11. Grievance Officer & contact",
    content: `For any questions, concerns, or requests related to this Privacy Policy or your personal data, contact our Grievance Officer:

Grievance Officer: Nikhil Mhaskar
Designation: Director
Email: nikhil@indsure.in
Address: Nashik, Maharashtra, India
Response time: Within 7 working days of receipt of grievance

You may also submit a data rights request or grievance through our Grievance page at indsure.in/grievance.

If you are not satisfied with our response, you may escalate your complaint to the Data Protection Board of India once the Board is constituted and operational under the DPDP Act 2023.`,
  },
];

export default function PrivacyPolicy() {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  useSEO(seoFor("/privacy-policy"));

  return (
    <div className="min-h-screen bg-white">
      {/* Header */}
      <div className="border-b border-gray-100 bg-white sticky top-0 z-10">
        <div className="max-w-3xl mx-auto px-6 py-4 flex items-center justify-between">
          <a href="/" className="inline-flex min-h-11 items-center text-sm text-gray-500 hover:text-gray-800 transition-colors">
            ← Back to IndSure
          </a>
          <span className="text-xs text-gray-400">Last updated: {LAST_UPDATED}</span>
        </div>
      </div>

      <div className="max-w-3xl mx-auto px-6 py-14">
        {/* Title block */}
        <div className="mb-12">
          <p className="text-xs font-medium tracking-widest text-gray-400 uppercase mb-3">Legal</p>
          <LegalHindiNote />
          <h1 className="text-3xl sm:text-4xl font-semibold text-gray-900 mb-4 leading-tight">Privacy Policy</h1>
          <p className="text-gray-500 text-sm leading-relaxed">
            Effective date: {EFFECTIVE_DATE}. This policy describes how IndSure collects, uses, stores, and protects
            your personal data in accordance with the{" "}
            <strong className="font-medium text-gray-700">Digital Personal Data Protection Act, 2023 (India)</strong>.
          </p>
        </div>

        {/* DPDP callout */}
        <div className="bg-blue-50 border border-blue-100 rounded-xl px-6 py-5 mb-12">
          <p className="text-sm font-medium text-blue-800 mb-1">Your rights under DPDP Act 2023</p>
          <p className="text-sm text-blue-700 leading-relaxed">
            As an Indian resident, you have the right to access, correct, and request deletion of your personal data.
            You may also withdraw consent and raise a grievance. See{" "}
            <a href="#your-rights" className="underline">
              Section 6
            </a>{" "}
            for details or visit our{" "}
            <a href="/grievance" className="underline">
              Grievance page
            </a>
            .
          </p>
        </div>

        {/* Sections */}
        <div className="space-y-12">
          {sections.map((section) => (
            <div key={section.id} id={section.id}>
              <h2 className="text-xl font-semibold text-gray-900 mb-4">{section.title}</h2>

              {section.content && (
                <p className="text-gray-600 text-sm leading-relaxed whitespace-pre-line mb-4">{section.content}</p>
              )}

              {"subsections" in section &&
                section.subsections?.map((sub: any, i: number) => (
                  <div key={i} className="mb-5">
                    <h3 className="text-sm font-semibold text-gray-800 mb-2">{sub.title}</h3>
                    <p className="text-gray-600 text-sm leading-relaxed">{sub.body}</p>
                  </div>
                ))}

              {("table" in section && section.table && section.id === "how-we-use") && (
                <div className="overflow-x-auto rounded-xl border border-gray-100">
                  <table className="table-cards w-full text-sm">
                    <thead>
                      <tr className="bg-gray-50 border-b border-gray-100">
                        <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Purpose</th>
                        <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Data used</th>
                        <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Legal basis</th>
                      </tr>
                    </thead>
                    <tbody>
                      {section.table.map((row: any, i: number) => (
                        <tr key={i} className={i % 2 === 0 ? "bg-white" : "bg-gray-50/50"}>
                          <td className="px-4 py-3 text-gray-800 align-top" data-label="Purpose" data-cell="title">{row.purpose}</td>
                          <td className="px-4 py-3 text-gray-600 align-top" data-label="Data used">{row.data}</td>
                          <td className="px-4 py-3 text-gray-600 align-top" data-label="Legal basis">{row.basis}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {("table" in section && section.table && section.id === "retention") && (
                <div className="overflow-x-auto rounded-xl border border-gray-100">
                  <table className="table-cards w-full text-sm">
                    <thead>
                      <tr className="bg-gray-50 border-b border-gray-100">
                        <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Data type</th>
                        <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Retention period</th>
                        <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {section.table.map((row: any, i: number) => (
                        <tr key={i} className={i % 2 === 0 ? "bg-white" : "bg-gray-50/50"}>
                          <td className="px-4 py-3 text-gray-800 align-top font-medium" data-label="Data type" data-cell="title">{row.type}</td>
                          <td className="px-4 py-3 text-gray-600 align-top" data-label="Retention period">{row.period}</td>
                          <td className="px-4 py-3 text-gray-500 align-top text-xs" data-label="Notes">{row.notes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {"rights" in section && section.rights && (
                <div className="space-y-3 mb-4">
                  {section.rights.map((r: any, i: number) => (
                    <div key={i} className="flex gap-3 p-4 rounded-lg bg-gray-50 border border-gray-100">
                      <div className="flex-shrink-0 mt-0.5 w-5 h-5 rounded-full bg-blue-100 flex items-center justify-center">
                        <span className="text-blue-600 text-xs font-bold">{i + 1}</span>
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-gray-800 mb-0.5">{r.right}</p>
                        <p className="text-sm text-gray-600">{r.desc}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {"footer" in section && section.footer && (
                <p className="text-sm text-gray-600 mt-4 leading-relaxed">{section.footer}</p>
              )}
            </div>
          ))}
        </div>

        {/* Footer nav */}
        <div className="mt-16 pt-8 border-t border-gray-100 flex flex-wrap gap-x-4 text-sm [&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center">
          <a href="/terms" className="text-blue-600 hover:underline">
            Terms of Service
          </a>
          <a href="/cookie-policy" className="text-blue-600 hover:underline">
            Cookie Policy
          </a>
          <a href="/grievance" className="text-blue-600 hover:underline">
            Grievance Officer
          </a>
        </div>
      </div>
    </div>
  );
}

