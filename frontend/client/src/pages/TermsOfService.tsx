// frontend/client/src/pages/TermsOfService.tsx
// Drop this file into your pages directory and add a Wouter route:
// <Route path="/terms" component={TermsOfService} />
// Update the Footer.tsx links from href="#" to href="/terms"

import { LegalHindiNote } from "@/components/LegalHindiNote";
import { useEffect } from "react";
import { useSEO } from "@/hooks/use-seo";
import { seoFor } from "@/data/seo-pages";

const LAST_UPDATED = "1 December 2026";
const EFFECTIVE_DATE = "1 December 2026";

export default function TermsOfService() {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  useSEO(seoFor("/terms"));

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
          <h1 className="text-3xl sm:text-4xl font-semibold text-gray-900 mb-4 leading-tight">Terms of Service</h1>
          <p className="text-gray-500 text-sm leading-relaxed">
            Effective date: {EFFECTIVE_DATE}. Please read these Terms carefully before using IndSure. By accessing
            or using our platform, you agree to be bound by these Terms.
          </p>
        </div>

        {/* Important disclaimer callout */}
        <div className="bg-amber-50 border border-amber-100 rounded-xl px-6 py-5 mb-12">
          <p className="text-sm font-semibold text-amber-800 mb-1">Important: not insurance advice</p>
          <p className="text-sm text-amber-700 leading-relaxed">
            IndSure is an AI-powered information and analysis tool. Nothing on this platform constitutes
            insurance advice, financial advice, or a recommendation to purchase any insurance product.
            All analysis is for informational purposes only. Always consult a licensed insurance advisor
            before making insurance decisions.
          </p>
        </div>

        <div className="space-y-10 text-sm text-gray-600 leading-relaxed">
          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">1. About IndSure</h2>
            <p>
              IndSure is run by Indsuretech Intelligence Pvt. Ltd. ("IndSure", "we", "our", "us"). IndSure is an AI-powered insurance analysis platform that helps users
              understand their existing insurance policies and evaluate insurance options. Our services include
              policy document analysis, insurance calculators, policy comparison tools, and the Sach AI chat
              assistant.
            </p>
            <p className="mt-3">
              These Terms govern your access to and use of indsure.in and all related services. Our{" "}
              <a href="/privacy-policy" className="text-blue-600 hover:underline">
                Privacy Policy
              </a>{" "}
              is incorporated into these Terms by reference.
            </p>
            <p className="mt-3">
              IndSure is a technology provider only. We are not an insurer, insurance broker, corporate agent,
              web aggregator, POSP or investment adviser. We do not sell or recommend insurance products, we
              do not collect premium, and we are not a party to any contract between you and an insurer or
              between an advisor and their client.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">2. Eligibility and age requirements</h2>
            <p>
              There is no minimum age gate. You must have legal capacity to use the platform. If you provide
              information about minor dependants (such as child ages) in our calculators, you confirm you have
              the right to provide that information and that it is provided only where necessary.
            </p>
            <p className="mt-3">
              To open an advisor account or buy a paid plan you must be at least 18 years old and able to enter
              into a binding contract. If you use IndSure for a firm, you confirm you are allowed to bind it.
            </p>
            <p className="mt-3">
              Our calculators and tools allow users to input information about minor dependants (such as
              children's ages) for the purpose of calculating family insurance coverage.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">3. Description of services</h2>
            <p>IndSure provides the following services:</p>
            <ul className="list-disc pl-5 mt-3 space-y-2">
              <li>
                <strong className="font-medium text-gray-800">Policy analysis:</strong> Upload your health, life,
                vehicle, or term insurance policy document and receive an AI-generated analysis highlighting key
                coverage, exclusions, and limitations.
              </li>
              <li>
                <strong className="font-medium text-gray-800">Insurance calculators:</strong> Input your personal
                and financial details to receive an indicative insurance coverage recommendation.
              </li>
              <li>
                <strong className="font-medium text-gray-800">Policy comparison:</strong> Compare multiple
                insurance policies side by side (where available).
              </li>
              <li>
                <strong className="font-medium text-gray-800">Sach AI chat assistant:</strong> Ask questions
                about your insurance policy or analysis results.
              </li>
              <li>
                <strong className="font-medium text-gray-800">Hospital network finder:</strong> Search for
                hospitals in an insurer's network by state, city, or pincode.
              </li>
              <li>
                <strong className="font-medium text-gray-800">Agent portal:</strong> Registered insurance agents
                may access additional tools to manage clients and generate reports.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">4. AI-generated content: important limitations</h2>
            <div className="bg-gray-50 border border-gray-100 rounded-xl px-5 py-4 space-y-3">
              <p>
                All analysis, recommendations, and summaries generated by IndSure are produced by artificial
                intelligence (Google's Gemini AI). AI-generated output may contain errors, omissions, or
                inaccuracies. You should:
              </p>
              <ul className="list-disc pl-5 space-y-2">
                <li>Always verify information against your original policy document.</li>
                <li>Not rely solely on IndSure's analysis for any financial, medical, or legal decision.</li>
                <li>Consult a licensed insurance advisor, financial planner, or legal professional before making any insurance decision.</li>
              </ul>
              <p className="text-gray-700 font-medium">
                IndSure does not guarantee the accuracy, completeness, or suitability of any analysis or
                recommendation for your specific circumstances.
              </p>
            </div>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">5. Your account</h2>
            <p>
              Anyone can create a free personal account or a free advisor account. You are responsible for:
            </p>
            <ul className="list-disc pl-5 mt-3 space-y-2">
              <li>Maintaining the confidentiality of your login credentials.</li>
              <li>All activity that occurs under your account.</li>
              <li>Notifying us immediately at tech@indsure.in if you suspect unauthorised access.</li>
              <li>Providing accurate and current information during registration.</li>
            </ul>
            <p className="mt-3">
              We reserve the right to suspend or terminate accounts that violate these Terms, are used
              fraudulently, or where we believe there is a risk of harm.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">6. Free and paid plans</h2>
            <p>
              IndSure has a free plan and paid plans. What each plan includes, such as the number of policy checks,
              is shown on our pricing pages at the time you pay. Paid plans are for a fixed month or year and are
              paid in advance in Indian Rupees.
            </p>
            <ul className="list-disc pl-5 mt-3 space-y-2">
              <li>
                <strong className="font-medium text-gray-800">Payments:</strong> you pay through our payment partner,
                Cashfree Payments. Your plan starts once Cashfree confirms the payment to us.
              </li>
              <li>
                <strong className="font-medium text-gray-800">No automatic renewal:</strong> nothing renews by
                itself. We remind you before your plan ends. If you do not pay again, the plan keeps working for 3
                more days and then your account moves to the free plan. Your data stays in your account.
              </li>
              <li>
                <strong className="font-medium text-gray-800">Refunds:</strong> a payment can be refunded in full
                within 7 days if no policy check has been used since it. The full rules are in our{" "}
                <a href="/refunds" className="text-blue-600 hover:underline">
                  Refund and Cancellation Policy
                </a>
                , which is part of these Terms.
              </li>
              <li>
                <strong className="font-medium text-gray-800">Policy checks:</strong> a check is used when a policy
                is read and a report is made. A check that fails is not counted.
              </li>
              <li>
                <strong className="font-medium text-gray-800">Agency plans:</strong> seats and checks for an agency
                are agreed with us directly, and each seat's checks are topped up every month.
              </li>
              <li>
                <strong className="font-medium text-gray-800">Invoices and payment plans:</strong> we may also
                bill you directly with an invoice, paid by UPI, bank transfer or a payment link, either in full or
                in parts on the dates shown on the invoice. Paying an invoice, or continuing to use IndSure after
                receiving it, means you accept these Terms. If a part is not paid by its due date, we may pause
                the paid features until it is paid.
              </li>
              <li>
                <strong className="font-medium text-gray-800">Taxes:</strong> prices are in Indian Rupees. We do
                not currently charge GST. If that changes, we will tell you before your next payment.
              </li>
              <li>
                <strong className="font-medium text-gray-800">Price changes:</strong> we may change prices or what
                a plan includes for future periods. A plan you have already paid for keeps its price and features
                until it ends.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">7. WhatsApp assistant</h2>
            <p>
              Advisors can connect IndSure on WhatsApp. Messages and files you send to our WhatsApp
              number are read by our server to answer you, and WhatsApp's own terms also apply to them. Only send
              customer details you are allowed to share, and check anything the assistant tells you against the
              policy document.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">8. Acceptable use</h2>
            <p>You agree not to:</p>
            <ul className="list-disc pl-5 mt-3 space-y-2">
              <li>Upload documents that do not belong to you or that you are not authorised to share.</li>
              <li>Use the platform to process personal data of third parties without their consent.</li>
              <li>Attempt to reverse-engineer, scrape, or extract data from IndSure's systems.</li>
              <li>Use the platform for any unlawful purpose or in violation of any applicable Indian law.</li>
              <li>Submit false, misleading, or fraudulent information.</li>
              <li>Interfere with or disrupt the integrity or performance of the platform.</li>
              <li>Share your login, resell IndSure, or use it to build a competing product.</li>
              <li>Send spam or unsolicited messages to anyone through IndSure, or messages that are false or misleading.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">9. Extra terms for advisors</h2>
            <p>These apply to insurance advisors, agents, brokers and firms who use the advisor portal.</p>
            <ul className="list-disc pl-5 mt-3 space-y-2">
              <li>
                <strong className="font-medium text-gray-800">Licences:</strong> you hold, and will keep valid,
                every licence, registration or appointment the law, IRDAI or your insurer requires for your work,
                and you will show it to us if we ask.
              </li>
              <li>
                <strong className="font-medium text-gray-800">Your client data:</strong> the details of your leads
                and customers that you add to IndSure belong to you. Under the Digital Personal Data Protection
                Act, 2023 you decide why and how they are used, and IndSure handles them only to provide the
                service to you. You are responsible for having your customers' consent or another lawful reason to
                hold their details and to contact them, for respecting opt-outs and do-not-disturb rules, and for
                answering their requests to see, correct or delete their data.
              </li>
              <li>
                <strong className="font-medium text-gray-800">Sensitive details:</strong> do not add health
                records, Aadhaar numbers, PAN, bank or card details unless you need them for your service and the
                customer has agreed.
              </li>
              <li>
                <strong className="font-medium text-gray-800">Check before you send:</strong> flags (such as
                Expiring Soon or Should Switch), message drafts, reports, plan details and assistant answers help
                you decide; they are not advice from IndSure and can be wrong or out of date. Check them against
                the insurer's documents before you rely on them or send them. You decide what to advise and what
                to send, and you are responsible for the messages you send to your customers.
              </li>
              <li>
                <strong className="font-medium text-gray-800">Your business:</strong> IndSure is not responsible
                for a claim rejection, policy lapse, missed renewal, mis-selling complaint or regulatory action
                that comes from your dealings with customers and insurers.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">10. Other services we use</h2>
            <p>
              IndSure uses other providers to run, such as Google (Gemini) to read documents, Cashfree for
              payments, Amazon Web Services, Supabase, Vercel and Cloudflare for hosting and backups, and WhatsApp (Meta) and email providers for
              messages. Their own terms apply to their services. We are not responsible for their outages,
              changes or decisions, including any limit or block WhatsApp places on a number.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">11. Your data and closing your account</h2>
            <p>
              You can download your data from your account at any time, and you can close your account by
              writing to tech@indsure.in. After an account is closed or ended, you have 30 days to download your
              data; after that we may delete it, except what the law requires us to keep. How we handle personal
              data is set out in our{" "}
              <a href="/privacy-policy" className="text-blue-600 hover:underline">Privacy Policy</a>. We will not
              sell your data or your customers' data. We take reasonable steps to keep data secure and will tell
              you without undue delay if a breach affects your data.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">12. No guarantee</h2>
            <p>
              We work to keep IndSure available and accurate, but we provide it "as is" and "as available". We
              do not promise that it will be uninterrupted or error free, or that it will bring any particular
              sales, renewals or commission. Keep your own copies of important records.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">13. Limit on our liability</h2>
            <p>As far as the law allows:</p>
            <ul className="list-disc pl-5 mt-3 space-y-2">
              <li>
                we are not liable for indirect or consequential loss, or for loss of profit, commission, business,
                customers, goodwill or data;
              </li>
              <li>
                our total liability to you for all claims about IndSure is limited to the greater of the fees you
                paid us in the 12 months before the claim arose and ₹1,000;
              </li>
              <li>
                we have no liability to your customers or other third parties for your use of IndSure.
              </li>
            </ul>
            <p className="mt-3">
              Nothing in these Terms limits liability for fraud, wilful misconduct or gross negligence, or any
              right you have under the Consumer Protection Act, 2019 or other law that cannot be limited.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">14. Claims about your use</h2>
            <p>
              If you use IndSure for your business, you will cover IndSure's reasonable losses and legal costs
              from claims by your customers, insurers, regulators or others that arise from your breach of these
              Terms, your customer data, the messages you send, your advice or sales, or your lack of a required
              licence.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">15. Suspending or ending accounts</h2>
            <p>
              We may suspend or end an account, with notice where reasonable, if it breaks these Terms, lacks a
              required licence, is not paid for, creates a security or legal risk, or if the law or a regulator
              requires it. We may end a free account, or stop IndSure altogether, with 30 days' notice. If we stop
              IndSure while you have a paid plan running, we will refund the unused part of what you paid.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">16. Changes to these Terms</h2>
            <p>
              We may update these Terms. For an important change we will tell you by email, WhatsApp or a notice
              in your account at least 30 days before it applies to you. If you keep using IndSure after that,
              the new Terms apply. If you do not agree, you can stop using IndSure and close your account.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">17. Law and disputes</h2>
            <p>
              These Terms are governed by the laws of India. If you have a complaint, write to us first and we
              will try to settle it within 30 days. If it is not settled, the courts at Mumbai have jurisdiction,
              without affecting any right you have as a consumer to go to a consumer commission.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">18. General</h2>
            <ul className="list-disc pl-5 space-y-2">
              <li>Neither side is liable for delays caused by events outside its reasonable control, such as natural disasters, government action, or internet or cloud outages. This does not excuse a payment that is due.</li>
              <li>If any part of these Terms cannot be enforced, the rest still applies. Not enforcing a right is not giving it up.</li>
              <li>You may not transfer your account or these Terms without our written agreement. We may transfer them to a company that takes over IndSure.</li>
              <li>You can accept these Terms online, by ticking a box, by signing, or by paying an invoice that refers to them. This is valid under the Information Technology Act, 2000. A signed agreement with us for your firm takes priority over these Terms where they differ.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-3">19. Contact us</h2>
            <p>For any queries regarding these Terms, please contact:</p>
            <div className="mt-3 bg-gray-50 rounded-xl p-5 border border-gray-100 space-y-1 text-sm">
              <p>
                <span className="font-medium text-gray-700">Company:</span> Indsuretech Intelligence Pvt. Ltd.
              </p>
              <p>
                <span className="font-medium text-gray-700">CIN:</span> U62099MR2026PTC473468
              </p>
              <p>
                <span className="font-medium text-gray-700">Registered office:</span> 73 Digamber Nagar, Opp Little
                Hearts School, Amrutdham, Panchavati, Nashik 422003, Maharashtra
              </p>
              <p>
                <span className="font-medium text-gray-700">Office:</span> Shop No. 60, First Floor, Raghuleela
                MegaMall, Behind Poinsur Bus Depot, Kandivali West, Mumbai 400067
              </p>
              <p>
                <span className="font-medium text-gray-700">Email:</span>{" "}
                <a href="mailto:tech@indsure.in" className="text-blue-600 hover:underline">
                  tech@indsure.in
                </a>
              </p>
              <p>
                <span className="font-medium text-gray-700">Grievance Officer:</span>{" "}
                Nikhil Mhaskar,{" "}
                <a href="mailto:nikhil@indsure.in" className="text-blue-600 hover:underline">
                  nikhil@indsure.in
                </a>{" "}
                (
                <a href="/grievance" className="text-blue-600 hover:underline">
                  Grievance page
                </a>
                )
              </p>
            </div>
          </section>
        </div>

        {/* Footer nav */}
        <div className="mt-16 pt-8 border-t border-gray-100 flex flex-wrap gap-x-4 text-sm [&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center">
          <a href="/privacy-policy" className="text-blue-600 hover:underline">
            Privacy Policy
          </a>
          <a href="/refunds" className="text-blue-600 hover:underline">
            Refunds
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

