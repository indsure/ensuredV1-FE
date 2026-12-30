/**
 * The advisor docs at /docs, as data.
 *
 * Plain data on purpose: scripts/prerender.mjs bundles this file with esbuild to
 * write every page's text into static HTML for search engines, so it must not
 * import React, icons, or anything under "@/".
 *
 * Writing rules (the Claims Ledger is docs/plans/2026-09-24-advisor-docs.md):
 * - Describe only what a screen shows today. Name buttons by their English label.
 * - Quote no prices. Pricing lives on /advisors/pricing and changes; link to it.
 * - Simple English. Never "AI" or "credits". No em dashes.
 * - Screenshots come from the demo via scripts/capture-docs-screens.mjs. Re-shoot
 *   them when a screen changes, then re-read the page that uses them.
 *
 * Inline text supports **bold** and [label](/path) only.
 */

export type DocBlock =
  | { t: "p"; text: string }
  | { t: "h2"; text: string; id: string }
  | { t: "steps"; items: string[] }
  | { t: "list"; items: string[] }
  | { t: "img"; name: string; alt: string; caption?: string; phone?: boolean }
  | { t: "note"; tone: "tip" | "note" | "warn"; text: string }
  | { t: "faq"; items: { q: string; a: string }[] }
  | { t: "cards"; slugs: string[] }
  | { t: "cta"; kind: "signup" | "contact" };

export type DocPage = {
  /** "" is the docs home, /docs. */
  slug: string;
  title: string;
  /** Under 160 characters, contains "IndSure". Used for search engines and link previews. */
  description: string;
  /** One line under the title. */
  lead: string;
  /** Shorter label for the sidebar, when the title is long. */
  nav?: string;
  /** A small tag beside the sidebar label. */
  badge?: string;
  blocks: DocBlock[];
};

export type DocSection = { title: string; pages: DocPage[] };

/** When the text and screenshots were last checked against the product. */
export const DOCS_UPDATED = "2026-11-30";

export const DOC_SECTIONS: DocSection[] = [
  {
    title: "Getting started",
    pages: [
      {
        slug: "",
        nav: "Welcome",
        title: "Welcome to IndSure for advisors",
        description:
          "IndSure advisor docs: what the portal does, how to set it up, how every screen works, and answers to common questions, in simple English.",
        lead: "Everything you need to know about the IndSure advisor portal, in one place.",
        blocks: [
          {
            t: "p",
            text: "IndSure is a workspace for insurance advisors. It keeps every customer and every policy in one place, reads policies and explains them in plain language, shows you which renewals are coming up, and helps you message customers on WhatsApp.",
          },
          { t: "img", name: "dashboard", alt: "The IndSure advisor portal home screen, with policy counts, a feed of checked policies and the sidebar menu.", caption: "The home screen of the advisor portal." },
          { t: "h2", text: "What you can do with it", id: "what-you-can-do" },
          {
            t: "list",
            items: [
              "**Keep your whole book in one place.** Customers, their families, and every policy they hold.",
              "**Check a policy.** Upload a policy PDF and see its limits, waiting periods, caps and gaps in plain language. Health policies get a score out of 100.",
              "**Follow up leads.** Track every person you are talking to, from first call to a closed policy.",
              "**Never miss a renewal.** See what is due, soonest first, and send a reminder on WhatsApp.",
              "**Compare plans.** Put plans side by side and share the comparison with your customer.",
              "**Work out cover.** The Cover Calculator shows how much health cover a family needs.",
              "**Get found.** My Website gives you your own page with your photo, which customers can message you from.",
              "**Run a team.** Agency owners can invite advisors and see their work.",
            ],
          },
          { t: "h2", text: "What IndSure is not", id: "what-it-is-not" },
          {
            t: "p",
            text: "IndSure does not sell insurance. We are not an IRDAI-registered broker or agent, and we do not earn commission on any policy you sell. You pay a flat subscription, and there is a free plan. See [Plans and policy checks](/docs/plans).",
          },
          { t: "h2", text: "Where to start", id: "where-to-start" },
          { t: "cards", slugs: ["create-account", "portal-tour", "check-a-policy"] },
          { t: "cta", kind: "signup" },
        ],
      },
      {
        slug: "create-account",
        title: "Create your account",
        description: "How to sign up for the IndSure advisor portal: your details, choosing your insurers, and what happens next.",
        lead: "Signing up takes a few minutes and two short screens.",
        blocks: [
          { t: "h2", text: "What you need", id: "what-you-need" },
          {
            t: "list",
            items: [
              "Your full name, email address, 10-digit mobile number and city.",
              "A password of at least 8 characters, with one capital letter and one number.",
            ],
          },
          { t: "h2", text: "Step 1: Your details", id: "step-1" },
          {
            t: "steps",
            items: [
              "Go to [indsure.in/agent](/agent) and press **Start free**.",
              "Choose **Individual advisor** if it is just you, or **Agency / Enterprise** if other advisors work under you.",
              "Fill in your name, email, phone number and city, and choose a password.",
              "Tick the box to agree to the Terms of Service and Privacy Policy. The box for product updates is your choice.",
              "Press **Continue to Empanelment**.",
            ],
          },
          { t: "note", tone: "tip", text: "If the page refreshes halfway, your details are kept in that browser tab, so you can carry on where you left off. Your password is never kept." },
          { t: "h2", text: "Step 2: Your insurers", id: "step-2" },
          {
            t: "p",
            text: "Pick every insurer you are empanelled with. This puts those insurers first in places like the Rider Directory. You can change the list any time from **My Profile**.",
          },
          { t: "h2", text: "What happens next", id: "what-next" },
          {
            t: "p",
            text: "You go straight into the portal. There is no email to confirm first. Next time, log in at [indsure.in/agent/login](/agent/login) with your email and password.",
          },
          { t: "img", name: "login", alt: "The advisor login screen with email and password fields and a Forgot password link.", caption: "The login screen." },
          {
            t: "p",
            text: "If you chose **Agency / Enterprise**, your account works straight away as well. Our team sets up your agency and confirms the number of seats with you.",
          },
          { t: "h2", text: "Joining an agency's team", id: "joining-a-team" },
          {
            t: "p",
            text: "If an agency owner invited you, open the link they sent. It fills in your email and code for you. An invite link works only for the email address it was sent to, can be used once, and expires after 7 days.",
          },
          { t: "cards", slugs: ["portal-tour", "troubleshooting"] },
        ],
      },
      {
        slug: "portal-tour",
        nav: "Portal tour",
        title: "A tour of the portal",
        description: "Find your way around the IndSure advisor portal: the menu, the home screen, the phone layout and the Hindi language switch.",
        lead: "Where everything is, on a computer and on a phone.",
        blocks: [
          { t: "h2", text: "The menu", id: "menu" },
          {
            t: "p",
            text: "On a computer, the menu sits on the left. Groups open when you press them, so you only see what you need.",
          },
          {
            t: "list",
            items: [
              "**Check a Policy**: the green button at the top. The thing you will do most, always one press away.",
              "**Home**: your Overview (renewals, your book in rupees, who is worth a call), and **Needs Attention** for policies that are still being read or could not be read.",
              "**People**: **Customers**, **Leads** and **Renewals**.",
              "**Policies**: every policy, with quick filters for Health, Motor, **LIC** and Others. Life and term are in their own section.",
              "**Life**: every life and term policy, with premium dates and maturity, and **Surrender Values**.",
              "**Services**: **Compare Policies**, **Cover Calculator**, **Claims** and **My Website**.",
              "**My Agency**: only for agency owners. Your **Team**.",
              "**Help** and **Settings**, under Account.",
              "Your name at the bottom opens **Rider Directory**, **LIC Plan Directory**, **My Profile** and **Sign Out**.",
            ],
          },
          { t: "h2", text: "The home screen", id: "home" },
          {
            t: "list",
            items: [
              "**Your book in numbers**: yearly premium, policies in force, families, premium due now and in the next 30 days, and the cover you have placed.",
              "**Renewals**, in two tabs. **Due** shows renewals this week (today to 7 days) and this month (8 to 30 days), so you can start the talk early. **Overdue** shows due dates that passed in the last 30 days: call to find out what happened, then pick the outcome. **Call** and **WhatsApp** are one press away.",
              "**Worth a call**: weak health cover, families with health but no term plan, leads to call today, and birthdays this week.",
              "**Your book**: premium due over the next 12 months, your book by type of insurance, and your biggest families. [More on this](/docs/insights).",
              "**Recent checks**: your latest policies. A check that could not be read has a **Retry** button.",
              "**LIC premium due**: once you upload your LIC sheets, how many LIC policies are not paid yet, the amount still to collect, and three to call first. [More on this](/docs/lic).",
            ],
          },
          { t: "note", tone: "tip", text: "Life and term show the next premium date. Health, motor and the rest show the renewal date." },
          { t: "h2", text: "On a phone", id: "phone" },
          {
            t: "p",
            text: "The portal works in your phone's browser. There is nothing to install. Four tabs sit at the bottom: **Home**, **Upload**, **People** and **Policies**. Press **More** to open the full menu.",
          },
          { t: "img", name: "menu-phone", alt: "The full menu opened on a phone.", caption: "Press More to open the full menu.", phone: true },
          { t: "h2", text: "Hindi or English", id: "language" },
          {
            t: "p",
            text: "Use the **EN / हिंदी** switch at the top right of any screen. The whole portal changes language, and your choice is remembered. A few things stay in English, such as the written text of a policy report.",
          },
          { t: "note", tone: "note", text: "These docs and their screenshots are in English. If your portal is in Hindi, the buttons will have Hindi names but sit in the same places." },
          { t: "cards", slugs: ["check-a-policy", "leads"] },
        ],
      },
    ],
  },
  {
    title: "Customers and leads",
    pages: [
      {
        slug: "customers",
        title: "Customers",
        description: "Keep every customer, their family and all their policies in one list in IndSure. Search, add, and open a customer's full portfolio.",
        lead: "Everyone you look after, with all their policies in one place.",
        blocks: [
          { t: "img", name: "customers", alt: "The Customers list with name, contact, policies, total cover, next premium and date added.", caption: "People, then Customers." },
          { t: "h2", text: "The customer list", id: "list" },
          {
            t: "list",
            items: [
              "Each row shows the customer's name and city, phone and email, how many policies of each type they hold, their **Total Cover**, and their **Next Premium** date.",
              "Use the search box to find someone by name, phone, email or city.",
              "Press **Add Customer** to add someone by hand, or turn a lead into a customer with **Save as customer**. If the phone or email already belongs to a customer, IndSure tells you before you add them twice.",
              "**Import** brings customers in from an Excel or CSV file. Only a **Name** column is needed. **Export** downloads your list to Excel.",
            ],
          },
          { t: "h2", text: "A customer's page", id: "customer-page" },
          { t: "img", name: "customer-detail", alt: "A customer's page with their contact details, number of policies, total cover, next premium and health score.", caption: "Open any customer to see their page." },
          {
            t: "list",
            items: [
              "At the top: phone, email, city, date of birth and your notes about them.",
              "**WhatsApp**, **Call** and **Draft WhatsApp message** reach them from here. **Upload policy**, **Add by hand** and **Open a claim** start those for this person.",
              "**Policies**, **Total Cover**, **Next Premium** and **Health Score** at a glance. **View policy** jumps to the policy that renews next.",
              "**Calculate Cover Need** runs the Cover Calculator for this person and keeps the result on their page.",
              "**Portfolio** lists every policy they hold, including LIC policies you have linked to them. To link one, press **Link policy** and pick it from the list. LIC sheets do not show the sum assured. Once you add it to an LIC policy ([Add LIC policies](/docs/lic#add)), it counts in **Total Cover**. A pension has no life cover, so its page shows the money coming in instead.",
              "**Claims** shows any claim you are running for them.",
              "**Edit** changes their details, including the date of birth, so their birthday shows on Home.",
            ],
          },
          { t: "h2", text: "The same person saved twice", id: "merge" },
          { t: "p", text: "Open the record you want to keep and press **Merge**. Policies, claims, calculations and leads move to it, and blank details are filled in. The other record is removed. This cannot be undone." },
          { t: "cards", slugs: ["check-a-policy", "cover-calculator"] },
        ],
      },
      {
        slug: "leads",
        title: "Leads",
        description: "Track every lead in IndSure from New to Won: add leads, set a call-back date, move their status and follow up on WhatsApp.",
        lead: "Everyone you are talking to about a new policy, and who to call today.",
        blocks: [
          { t: "img", name: "leads", alt: "The Leads screen with a Call today box, status filters and lead cards with WhatsApp, Call and Draft message buttons.", caption: "People, then Leads." },
          { t: "h2", text: "Reading the Leads screen", id: "screen" },
          {
            t: "list",
            items: [
              "**Call today**, in yellow at the top: people you said you would call back today.",
              "**Filters**: Open, New, Contacted, Interested, Won, Lost or All. Each shows how many leads it holds.",
              "**Each card** shows what they are interested in, their city, the expected premium, where they came from, and the next call date.",
              "**WhatsApp** and **Call** open a chat or a phone call straight away. **Draft message** writes a WhatsApp message for you. See [WhatsApp messages](/docs/whatsapp-messages).",
              "The small arrows at the bottom of a card move the lead to the next status in one press.",
            ],
          },
          { t: "h2", text: "Add a lead", id: "add" },
          { t: "img", name: "lead-add", alt: "The new lead form with name, phone, city, interest, source, expected premium, call-back date and notes.", caption: "The new lead form." },
          {
            t: "steps",
            items: [
              "Press **Add Lead**.",
              "Fill in their **Name**. Everything else is optional, but a phone number lets you call and message them from IndSure.",
              "Choose what they are **Interested in** and **How did they come?**",
              "Set **Call them again on** to the day you will follow up. On that day they appear under Call today.",
              "Press **Save lead**.",
            ],
          },
          { t: "h2", text: "A lead's page", id: "lead-page" },
          { t: "img", name: "lead-detail", alt: "A lead's page with stage buttons, a Save as customer button and the lead's details.", caption: "Open a lead to see everything about them." },
          {
            t: "list",
            items: [
              "Press a **Stage** button to change their status.",
              "**Save as customer** turns them into a customer when you get the policy. The policies on the lead, and their files, move to the customer. If they are already your customer, you can join the two instead.",
              "Lower down, add the policies they already hold with other insurers. Those policies feed the **Leads** tab of [Renewals](/docs/renewals), so you know when to reach out.",
            ],
          },
          { t: "note", tone: "tip", text: "People who message you from [My Website](/docs/my-website) arrive in Leads by themselves, marked with where they came from. When IndSure gives you a lead, we email you, and send a WhatsApp message too if you are on a paid plan and have connected WhatsApp." },
          { t: "cards", slugs: ["renewals", "whatsapp-messages"] },
        ],
      },
      {
        slug: "renewals",
        title: "Renewals",
        description: "See which of your customers' and leads' policies are due for renewal in IndSure, in the next 90 days or any dates you pick, and reach out in time.",
        lead: "Your customers' renewals for the next 30, 60 or 90 days, or any dates you pick, and your leads' policies beside them.",
        blocks: [
          { t: "img", name: "renewals", alt: "The Renewals screen with policies grouped into This week and This month, each with WhatsApp, Call and draft buttons.", caption: "People, then Renewals." },
          {
            t: "p",
            text: "Renewals has two tabs. **My customers** is your own book. **Leads** is the cover your leads already have with another insurer: a renewal is the best moment to offer something better.",
          },
          { t: "h2", text: "My customers", id: "customers" },
          {
            t: "list",
            items: [
              "Choose **30**, **60** or **90 days**, and a type of policy if you like. Dates that passed in the last 30 days come first.",
              "Or press **Custom date** and pick a **From** date, a **To** date, or both. It can be any period, past or future.",
              "For life and term, the date is the next premium. If it has passed, check that it was paid.",
              "**WhatsApp**, the phone button and the message button reach the customer straight away.",
              "**Upload renewal** takes the new policy and links it to the old one, so the old one leaves your lists.",
              "Set the **Outcome**: Spoken, Renewed or Lost. It is the same mark you see on Home.",
            ],
          },
          { t: "h2", text: "Leads", id: "how" },
          {
            t: "list",
            items: [
              "Policies are grouped into **Overdue**, **This week**, **This month** and **Later**. Later is hidden until you press **Show all**. **Custom date** shows only the dates you pick.",
              "Each card shows the person, the type of policy, the insurer, the renewal date, how many days are left, and the premium.",
              "**WhatsApp** and the phone button reach them straight away. The **✍️** button drafts a message for you.",
              "Press **Mark as spoken to** once you have talked to them, so you know who is done.",
            ],
          },
          { t: "img", name: "renewals-phone", alt: "The Renewals list on a phone.", caption: "Renewals on a phone.", phone: true },
          { t: "note", tone: "note", text: "Your [Home page](/docs/insights) also lists renewals due this week and this month." },
          { t: "note", tone: "tip", text: "The Leads tab is empty? Open a lead and add the policies they already hold." },
          { t: "cards", slugs: ["whatsapp-messages", "leads"] },
        ],
      },
      {
        slug: "whatsapp-messages",
        title: "WhatsApp messages",
        description: "Draft ready WhatsApp messages in IndSure for follow-ups, renewal reminders, thank-yous and festival greetings, in English, Hindi or Hinglish.",
        lead: "Ready-made messages, in the customer's language, sent from your own WhatsApp.",
        blocks: [
          { t: "img", name: "whatsapp-draft", alt: "The Draft a WhatsApp message window with message types, language choice, the message text and a Send on WhatsApp button.", caption: "The message window." },
          { t: "h2", text: "Where to find it", id: "where" },
          {
            t: "list",
            items: [
              "**Leads**: the **Draft message** button on every lead card.",
              "**Renewals**: the message button on every card.",
              "**A customer or a policy**: the **Draft WhatsApp message** button on their page.",
              "**Policies**: the message icon on each row, on a computer.",
            ],
          },
          { t: "h2", text: "Send a message", id: "send" },
          {
            t: "steps",
            items: [
              "Open the message window from one of the places above.",
              "Under **What do you want to say?**, pick a message: for example **Follow up**, **Offer a free review**, **Say thank you** or **Festival greeting**. For your customers' policies you also get **Suggest an upgrade**, **Renewal reminder** and **Premium due**, filled in with their insurer and dates.",
              "Choose the **Message language**: English, Hinglish or हिंदी.",
              "Read the message. You can change any word.",
              "Check the **WhatsApp number**, then press **Send on WhatsApp**. WhatsApp opens with the message ready, and you press send.",
            ],
          },
          { t: "note", tone: "note", text: "IndSure never sends a message for you. The message is written on your phone or computer and goes out from your own WhatsApp, only when you press send." },
          { t: "note", tone: "tip", text: "WhatsApp did not open? Press **Copy** instead and paste the message into WhatsApp yourself." },
        ],
      },
      {
        slug: "whatsapp-assistant",
        nav: "WhatsApp assistant",
        title: "Use IndSure on WhatsApp",
        badge: "Beta",
        description: "Connect your WhatsApp to IndSure in three steps, then send a policy PDF, get the report, share it and see renewals, all in one chat.",
        lead: "Send a policy PDF in WhatsApp and get the report back in the same chat.",
        blocks: [
          {
            t: "p",
            text: "Send a customer's health policy PDF to the IndSure WhatsApp number and the report comes back in the same chat. You can also ask about a report, get a message to share with your customer, and see your renewals, without opening the portal.",
          },
          { t: "note", tone: "note", text: "WhatsApp is in beta and comes with the paid plans. Open [Settings](/agent/settings) and find the **WhatsApp** box to connect your number. If you need help, [message us](/docs/get-help)." },
          { t: "p", text: "Open [Settings](/agent/settings) and find the **WhatsApp** box. It has three steps, and each one opens after the one before it." },
          { t: "h2", text: "Step 1: Save our contact", id: "step-1" },
          {
            t: "steps",
            items: [
              "Press **Save contact**. Your phone opens a new contact with our name and number filled in.",
              "Press **Save** on your phone. Our chat now shows our name instead of a number, so you can find it easily.",
            ],
          },
          { t: "note", tone: "tip", text: "Already saved our number? Press **I've already saved it** to go to step 2." },
          { t: "h2", text: "Step 2: Connect your number", id: "step-2" },
          {
            t: "steps",
            items: [
              "Type the WhatsApp number you use for work and press **Get my code**.",
              "Press **Open WhatsApp with this message**. WhatsApp opens with a message that starts with LINK, followed by your code.",
              "Send that message from the same number you typed in.",
              "Back in Settings, press **I've sent it, check again**. Your number now shows as **Connected**.",
            ],
          },
          { t: "note", tone: "warn", text: "The code works for 10 minutes. If it stops working, press **Get my code** again for a new one." },
          { t: "h2", text: "Step 3: Send your first policy", id: "step-3" },
          {
            t: "steps",
            items: [
              "Press **Open the chat**, or open our chat in WhatsApp yourself.",
              "Send or forward the customer's health policy PDF.",
              "The report comes back in about a minute. Longer policies take a little more time.",
            ],
          },
          { t: "p", text: "Each new policy you send uses one policy check, the same as uploading it in the portal. See [Plans and policy checks](/docs/plans)." },
          { t: "p", text: "After a health policy, it asks if the customer also has a super top-up. Send that PDF too and both are checked together as one cover, for one policy check. Reply **NO** to check the first policy alone. Nothing is checked until you answer." },
          { t: "h2", text: "What you can type", id: "commands" },
          {
            t: "list",
            items: [
              "**HELP**: what it does most. Type **MORE** for the full list.",
              "**SHARE**: a message for your customer that you can forward.",
              "**RENEWALS** or **FOLLOW UPS**: who to call next.",
              "A question about the last report, like **room rent?** or **co-pay?**",
              "**HINDI**, **HINGLISH** or **ENGLISH**: the language it replies in.",
            ],
          },
          { t: "note", tone: "note", text: "IndSure never messages your customers. It only replies to you. When it gives you a message for a customer, you forward it and press send yourself." },
          { t: "h2", text: "Disconnect", id: "disconnect" },
          { t: "p", text: "In the **WhatsApp** box in Settings, press **Disconnect**. That WhatsApp number is no longer connected to your account. You can connect again at any time." },
          { t: "note", tone: "note", text: "This is a beta number and it may change. We will tell you if it does." },
          { t: "cards", slugs: ["whatsapp-messages", "check-a-policy"] },
        ],
      },
    ],
  },
  {
    title: "Policies",
    pages: [
      {
        slug: "check-a-policy",
        title: "Check a policy",
        description: "Upload a customer's insurance policy PDF to IndSure and get its limits, waiting periods, caps and gaps in plain language, step by step.",
        lead: "Upload a policy PDF and IndSure reads it for you.",
        blocks: [
          { t: "img", name: "uploads", alt: "The Upload Policies screen with policy types, a drop area for PDF files and optional client details.", caption: "Press Check a Policy to open this screen." },
          { t: "h2", text: "Step by step", id: "steps" },
          {
            t: "steps",
            items: [
              "Press **Check a Policy** at the top of the menu.",
              "Choose the type of policy: **Health**, **Motor**, **Life**, **Term**, **Travel**, **Property**, **Fire**, **Marine**, **Contractor's All Risk** or **Other**. Not sure which? Pick **Other** and we will read the type of insurance from the document.",
              "Drop the PDF or a photo of the policy onto the page, or press the box to choose a file. Up to 25MB each.",
              "Add the customer's name, email, phone and policy number on the right if you like. It is optional, but it puts the policy under the right customer.",
              "Press **Check**, then **Upload now**. Nothing is read until you do.",
              "Wait while it says **Uploading**, then **Analyzing**. A health policy usually takes about a minute.",
              "Press **View Results** to open the report.",
            ],
          },
          { t: "h2", text: "Health policies", id: "health" },
          {
            t: "p",
            text: "A health policy gets a **full check**: a score out of 100 and a detailed report. You check one health policy at a time, and each one uses 1 policy check.",
          },
          {
            t: "p",
            text: "Does the person have other health cover, like a **super top-up**, a **company policy** from their employer, or **Ayushman Bharat**? Attach it under **Other cover this person already has** before you press Check. The report then reads everything together, so it judges their total protection, not one policy alone. It is still 1 policy check.",
          },
          { t: "h2", text: "Other types of policy", id: "other-types" },
          {
            t: "p",
            text: "Motor, life, term, travel and the other types are read into your book as **data entry**: the policy's key details are filled in for you. You can add several files at once. Data entry has its own allowance, separate from your policy checks.",
          },
          { t: "h2", text: "Before you upload", id: "before" },
          {
            t: "list",
            items: [
              "**PDF locked with a password?** IndSure asks for it when you choose the file. The file is opened on your own device and the password is not sent to us.",
              "**Blurry scan?** Use the insurer's original PDF if you can. A clear PDF gives a better report.",
              "**Uploaded it before?** IndSure warns you, and a second check uses another policy check.",
            ],
          },
          { t: "h2", text: "Add a policy by hand", id: "by-hand" },
          { t: "p", text: "No document? Press **Add by hand** on the upload screen. Fill in what you know. Nothing is used up. Later, press **Attach the document** on the policy, and read it when you are ready. Sharing stays off until you press Share Report." },
          { t: "note", tone: "warn", text: "Something went wrong? The policy waits in [Needs Attention](/docs/needs-attention) with the reason, and a **Retry** button." },
          { t: "cards", slugs: ["policy-report", "share-with-customers"] },
        ],
      },
      {
        slug: "policy-report",
        nav: "Read the report",
        title: "Read the policy report",
        description: "How to read an IndSure health policy report: the score out of 100, the verdict, what could cost your customer at claim time, and coverage gaps.",
        lead: "What each part of a health policy report means, and how to use it with a customer.",
        blocks: [
          { t: "img", name: "report-top", alt: "The top of a policy report with the customer's name, insurer, plan, score and share buttons.", caption: "The top of a report." },
          { t: "h2", text: "The top of the report", id: "top" },
          {
            t: "list",
            items: [
              "**Tags**: days left until renewal, the status, and the type of policy.",
              "**The customer**, the insurer and the plan name. Press the pencil to correct the plan name.",
              "**Score**: out of 100, with a label such as **Needs action**.",
              "**Share Report** creates a link for the customer. See [Share with customers](/docs/share-with-customers).",
              "**Download Report** saves the report to print or send.",
              "**The verdict** in red or green, and one plain sentence on what matters most about this policy.",
            ],
          },
          { t: "h2", text: "The score, and why", id: "score" },
          { t: "img", name: "report-middle", alt: "The audit score of 58 out of 100 and the breakdown of what could cost the customer at claim time.", caption: "The score and what pulled it down." },
          {
            t: "list",
            items: [
              "**Audit Score**: the policy's score out of 100, with a label such as **Under-covered**.",
              "Under the score: how the cover compares with the minimum recommended for the person's age and city.",
              "**What Could Cost You at Claim Time** breaks the score into four parts: rules that cut the payout, money paid from the customer's pocket, gaps in the cover, and cover that is too low. Press a row to see which clauses caused it.",
              "**Effective Cover**: what the policy really pays for one serious hospital stay.",
            ],
          },
          { t: "h2", text: "How far the cover goes", id: "how-far" },
          { t: "img", name: "report-lower", alt: "Two cards showing the cost of one serious hospital stay today and in 5 years, then the coverage overview.", caption: "How far the cover goes, and what works or may cost." },
          {
            t: "list",
            items: [
              "**One serious admission, today**: what a big hospital bill costs now, and how much of it the policy covers.",
              "**The same admission in 5 years**: the same bill after medical costs rise.",
              "**What actually works**: the good parts of the policy, like a no-claim bonus.",
              "**Where it may cost you**: the clauses that take money from the customer at claim time, like a co-payment, with the rupee amount.",
            ],
          },
          { t: "h2", text: "Correct a detail, or change the type", id: "correct" },
          {
            t: "list",
            items: [
              "**Correct these**, under the report, fixes the insurer, end date, cover or premium of a health policy. The score and the comments do not change, and the report says it was corrected. Other types have their own form.",
              "**Change policy type** reads the document again as the right type. It uses a policy check for health, or a data entry read for the others. If it cannot be read, nothing changes. Life to term, or back, is free.",
              "**Upload renewal** adds next year's policy and links it to this one.",
              "**Download original** saves the file you uploaded.",
            ],
          },
          { t: "note", tone: "warn", text: "Checking a policy again replaces what you corrected by hand." },
          { t: "note", tone: "tip", text: "Use the report to start a conversation, not to end one. Point at **Where it may cost you** and ask the customer if they knew. For exact coverage questions, the customer should always confirm with their insurer." },
          { t: "img", name: "report-phone", alt: "A policy report on a phone.", caption: "Reports work on a phone too.", phone: true },
          { t: "cards", slugs: ["share-with-customers", "compare"] },
        ],
      },
      {
        slug: "share-with-customers",
        title: "Share with customers",
        description: "Send your customer a policy report, a plan comparison or a cover calculation from IndSure as a link they can open without an account.",
        lead: "Send reports, comparisons and cover calculations as a simple link.",
        blocks: [
          {
            t: "p",
            text: "Your customer does not need an IndSure account to open anything you share. They get a link, and it opens in their phone's browser.",
          },
          { t: "h2", text: "A policy report", id: "report" },
          {
            t: "steps",
            items: [
              "Open the policy from [Policies](/docs/policies).",
              "Press **Share Report**. A link appears under the buttons.",
              "Press **Copy**, then paste the link into WhatsApp.",
              "To switch the link off, press **Stop sharing**. On a computer you can also use the link icon in the list.",
            ],
          },
          { t: "img", name: "report-top", alt: "A policy report with the share link showing under the Share Report button, and a Copy button.", caption: "The share link, with Copy." },
          {
            t: "p",
            text: "On the [Policies](/docs/policies) screen, the **Views** column tells you whether the customer has opened the report yet.",
          },
          { t: "h2", text: "A plan comparison", id: "comparison" },
          { t: "p", text: "After comparing plans, press **Save & share with customer**. See [Compare plans](/docs/compare)." },
          { t: "h2", text: "A cover calculation", id: "calculation" },
          { t: "p", text: "At the end of the Cover Calculator, press **Send on WhatsApp** or **Copy Share Link**. See [Cover Calculator](/docs/cover-calculator)." },
          { t: "note", tone: "note", text: "A share link is long and random, so nobody can guess it. It shows the report, not the rest of your customer's record." },
        ],
      },
      {
        slug: "needs-attention",
        title: "Needs Attention",
        description: "Find policies that are still being read or could not be read in IndSure, see why, and retry them from Needs Attention.",
        lead: "Policies that are still being read, or could not be read.",
        blocks: [
          { t: "img", name: "queue", alt: "The My Queue screen with Failed and Processing tabs, showing two failed policies with a reason and Retry and Delete buttons.", caption: "Home, then Needs Attention." },
          {
            t: "list",
            items: [
              "The number next to **Needs Attention** in the menu tells you how many policies are waiting.",
              "**Processing**: policies still being read. They move on by themselves.",
              "**Failed**: policies that could not be read, with the reason, for example a blurry scan.",
              "Press **Retry** to try again, or **Delete** to remove it.",
            ],
          },
          { t: "note", tone: "tip", text: "For a blurry scan, ask the customer for the insurer's original PDF. For a PDF locked with a password, upload it again and type the password when asked." },
        ],
      },
      {
        slug: "policies",
        nav: "Policies and Excel",
        title: "Policies and Excel export",
        description: "See every policy in your IndSure book, filter by type or renewal, spot policies that should switch, and export everything to Excel.",
        lead: "Every policy in your book, with filters and an Excel download.",
        blocks: [
          { t: "img", name: "policies", alt: "The My Policies screen with totals, type filters, tabs, and a table of policies with score and recommendation.", caption: "Policies, then Overview." },
          {
            t: "list",
            items: [
              "**At the top**: how many policies you have checked, how many expire in the next 30 days, and how many should switch.",
              "**Type filters**: All types, Health, Motor, **LIC**, Travel, Property, Fire, Marine and more. **Life and term** opens the Life section. Policies from your LIC sheets show in this list too, and the **LIC** filter shows only them.",
              "**Tabs**: All, **Expiring Soon**, **Should Switch** and **Healthy**.",
              "**Custom date**, beside Search, shows policies whose next premium date is between the two dates you pick. It can be any period.",
              "**Each row**: the customer, type, insurer, next premium date, score, a **Keep** or **Switch** recommendation, and whether the customer has viewed the shared report.",
              "The icons at the end of a row draft a WhatsApp message, open the policy, download the original, share it or delete it. On a phone, open the policy for these.",
              "**Search** finds a name, plan, phone, policy number or vehicle number.",
            ],
          },
          { t: "h2", text: "Export to Excel", id: "excel" },
          {
            t: "p",
            text: "Press **Export to Excel** at the top to download your policies as a spreadsheet. Your LIC policies come too, with their own **LIC** sheet of due dates and payments. Your data is yours, and you can take it out whenever you want.",
          },
          { t: "cards", slugs: ["policy-report", "lic", "whatsapp-messages"] },
        ],
      },
      {
        slug: "lic",
        nav: "LIC premium due",
        title: "LIC premium due",
        description: "Upload LIC's Premium due list and Commission sheet to IndSure and see which LIC customers have not paid yet. Add other LIC policies by hand or from Excel.",
        lead: "Upload the two sheets LIC gives you, and see who has not paid yet.",
        blocks: [
          { t: "img", name: "lic", alt: "The LIC policies screen with tiles for not paid, past grace period, still in grace and paid, above a list of LIC policies.", caption: "Policies, then LIC." },
          {
            t: "p",
            text: "Every month LIC gives you a **Premium due list** of every premium that is due, including old unpaid ones. After it pays your commission, it gives you a **Commission sheet** of premiums that were paid. IndSure reads both and shows you who still has to pay, longest unpaid first.",
          },
          { t: "h2", text: "Upload your sheets", id: "upload" },
          {
            t: "steps",
            items: [
              "Open **Policies**, then **LIC**, and press **Upload LIC sheet**.",
              "Choose which sheet it is: **Premium due list** or **Commission sheet**.",
              "Choose the PDF, exactly as you got it from the LIC agent portal or on WhatsApp, and press **Upload and check**.",
              "Start with the Premium due list. When the Commission sheet comes, upload it too, and paid policies are marked **Paid**.",
            ],
          },
          { t: "p", text: "After each upload IndSure tells you how many policies are new, how many were already here and are now updated, and how many it left alone because you already have a newer list. The same file cannot be added twice." },
          { t: "note", tone: "note", text: "Nothing is guessed. If any row of a sheet cannot be read, or the rows do not add up to the sheet's Grand Total, the sheet is not saved and nothing changes. Reading LIC sheets does not use a policy check." },
          { t: "h2", text: "What the list shows", id: "list" },
          {
            t: "list",
            items: [
              "**Not paid**: how many policies are still unpaid, and the amount to collect.",
              "**Past grace period**: the grace period is over. These need revival, so call them first.",
              "**Still in grace**: due, but the policy is still in its grace period, or due later this month.",
              "**Paid**: shown in the commission sheet.",
              "Filter by status, or by how often the customer pays (**Monthly**, **Quarterly**, **Half-yearly**, **Yearly**). Search finds a name or policy number.",
              "Each policy shows its plan, its premium, since when it is unpaid, and how many premiums are owed. **Remind on WhatsApp** drafts a reminder in your name.",
              "A policy that is on several of your sheets shows once, with the details from the newest month. When a new list updates it, the card says so, for example **Updated from Nov 2026 to Dec 2026**.",
              "**Not on the (month) list**: policies from your older sheets that are not on your newest Premium due list. They show what the older sheet said, and are not counted as paid or not paid. LIC leaves a policy off a list when it is paid, not due that month or closed, so check with LIC.",
              "Press **Open details** to see the policy's details and every payment found in your commission sheets.",
            ],
          },
          { t: "note", tone: "tip", text: "The grace period is 15 days for monthly premiums and 30 days for the rest." },
          { t: "h2", text: "Why someone who paid shows as not paid", id: "provisional" },
          {
            t: "p",
            text: "LIC sends commission sheets in batches. The line at the top says which batch you are seeing. Anyone who paid after that batch shows as not paid until you upload the next one.",
          },
          { t: "h2", text: "Link an LIC policy to a customer", id: "link" },
          {
            t: "p",
            text: "Open the policy and choose the customer it belongs to, or press **Link policy** on the customer's page. The link stays when you upload next month's sheets. LIC sheets carry no phone number, so **Remind on WhatsApp** asks you who to send it to. Customers are on the paid plan, so on the Free plan you see your LIC policies but cannot link them to a customer.",
          },
          { t: "h2", text: "Add one policy by hand", id: "add" },
          {
            t: "p",
            text: "Some policies are not on your Premium due list, for example fully paid or yearly ones. And LIC's sheets do not show the sum assured, maturity date or nominee. You can add these yourself.",
          },
          {
            t: "steps",
            items: [
              "Open **Policies**, then **LIC**, and press **Add policies**. Choose **Type one policy**.",
              "Type the details from the policy bond. The policy number and the name are needed. Everything else can be added later.",
              "What you type is kept as you go, so you can leave and come back. Press **Save these details** when you are done.",
              "For a policy already on your LIC sheets, open it and press **Add details** instead. The policy number is filled in for you.",
            ],
          },
          { t: "p", text: "To change a policy you already saved, open it and press **Edit**. Nothing changes until you press **Save changes**. If you leave the page first, your changes wait for you until you close or reload the browser tab." },
          { t: "note", tone: "tip", text: "If a value looks odd, such as a sum assured that is not a round amount or a maturity date before the start date, a note shows under the box. It is a reminder to check, and you can still save." },
          { t: "h2", text: "Pensions, yearly income and money back", id: "pays" },
          {
            t: "p",
            text: "After the plan number, **What does this policy pay?** asks what the policy gives: a pension, yearly income, money back, a lump sum at the end, or money only on death. Pick one and the form shows only the boxes that kind of policy needs. You can leave it out and fill in the form as before.",
          },
          {
            t: "list",
            items: [
              "**How was it paid for?** Once, for some years only, or for the whole policy term.",
              "**What it pays**: the amount paid each time, how often, the first payment date, and whether it is for life or until a date.",
              "**On death** and, for plans that have one, **Cover and maturity**: type the amounts printed on the bond or told to you by LIC.",
              "**Is the policy still running?** Mark it paid-up, surrendered or claim paid, and it stops counting where it should.",
            ],
          },
          {
            t: "p",
            text: "The policy's page then shows what was paid in, what has been received so far going by the dates, the next payment, and what the family gets on death. If the policy is linked to a customer, their page and their family report show **Money coming in from LIC**.",
          },
          { t: "note", tone: "note", text: "IndSure only adds up what you typed. It never fills in a bonus, a return or a pension rate, and it does not check with LIC that a payment was made. LIC's own statement is final. A pension bought with one payment is not counted in your yearly premium." },
          { t: "h2", text: "Show a client their policy on one page", id: "client-page" },
          {
            t: "p",
            text: "For a pension or yearly income that has started, the policy's page has a **Show this to the client** button. It opens one simple page: what was paid in, what has been received so far, what the family gets on death, and the net benefit if the claim came today. This page is on the paid plan.",
          },
          {
            t: "steps",
            items: [
              "Move the slider to an age, for example 85. The page shows what will have been received by then, with a row for every five years.",
              "Press **Download PDF** for a one-page copy with your name on top.",
              "To send it, check the **Name to show**, pick English or Hindi, and press **Make a link**. Then press **Share on WhatsApp** or **Copy link**.",
            ],
          },
          {
            t: "list",
            items: [
              "Your client opens the link without signing in. It never shows the policy number, date of birth, nominee or the second person's name.",
              "The link works for 90 days. If you change the policy's details, the page changes too. **Stop sharing** ends it at once, and so does removing or replacing the policy's details.",
              "If the bond says **at least** an amount on death, the page shows today's figures only, because the later amounts are not certain.",
            ],
          },
          { t: "h2", text: "Delete one policy", id: "delete" },
          {
            t: "p",
            text: "Press the bin on the policy's card, or open the policy and press **Delete policy** at the bottom. It leaves all your lists, with its payment and commission records, any details you typed, its customer link and any page you shared with the client. The customer and your other policies stay. This cannot be undone.",
          },
          { t: "note", tone: "note", text: "If you later upload a sheet that has the policy, it shows again. To remove a whole sheet, use **Remove** under **Sheets you uploaded**." },
          { t: "h2", text: "Import from Excel", id: "excel" },
          {
            t: "steps",
            items: [
              "Press **Add policies**, then **Download the template**. Fill in one policy in each row. **Policy number** and **Name** are needed.",
              "Press **Import from Excel** and choose your file (.xlsx, .xls or .csv, up to 2,000 policies). Your own sheet works too, if it has a policy number column and a name column.",
              "IndSure checks every row before anything is added, and shows how many are ready, how many already have saved details, and which rows could not be read and why.",
              "Press **Download the skipped rows** to fix those rows in Excel and import them again. Then press **Add** to add the rest.",
            ],
          },
          {
            t: "list",
            items: [
              "An import never changes details you already saved. Those rows are skipped and listed.",
              "If Excel turned a policy number into something like 9.12E+08, that row is skipped. Format the column as Text, type the number again and import that row.",
              "Policies you add show under **Policies you added** on the LIC page, in **Policies** with the LIC filter, on Home, and on the customer's page once you link them. Their sum assured counts in the customer's **Total Cover**.",
              "IndSure does not track whether these policies are paid. Only LIC's Premium due list shows that.",
            ],
          },
          { t: "h2", text: "Uploaded the wrong file?", id: "remove" },
          {
            t: "p",
            text: "Under **Sheets you uploaded**, press **Remove** next to it and upload the right one. Removing a sheet only removes what was read from it. An Excel import is listed there too: **Remove** takes away the policies that file added. Policies from it that you changed since are kept.",
          },
          { t: "cards", slugs: ["lic-plans", "customers"] },
        ],
      },
    ],
  },
  {
    title: "Tools",
    pages: [
      {
        slug: "compare",
        title: "Compare plans",
        description: "Compare up to four health plans side by side in IndSure, see which is stronger and why, and share the comparison with your customer.",
        lead: "Put plans side by side and show a customer the real difference.",
        blocks: [
          { t: "img", name: "compare-result", alt: "Two plans selected for comparison, with a verdict showing which is the stronger base plan and their scores.", caption: "Services, then Compare Policies." },
          { t: "h2", text: "Compare plans from our list", id: "catalogue" },
          { t: "p", text: "This is free and instant. It uses plans we have already read." },
          {
            t: "steps",
            items: [
              "Open **Services**, then **Compare Policies**.",
              "Press **Add a plan**. Pick an insurer, then a plan. Or type an insurer or plan name to search.",
              "Add two to four plans. The comparison appears as soon as you have two.",
              "Read **Our verdict**: which plan is the stronger base plan, a score for each, and the main reasons.",
              "Scroll down for the full table, row by row.",
              "Press **Save & share with customer** to send it.",
            ],
          },
          { t: "img", name: "compare-result-lower", alt: "The comparison table with rows for room rent, co-payment, deductible and waiting periods for each plan.", caption: "The full comparison table." },
          { t: "note", tone: "warn", text: "The comparison looks at cover, not price. The cheaper plan is often the one with a cap or a co-payment, so put the two premiums side by side before you advise a switch." },
          { t: "h2", text: "Compare Quotes, for plans not in our list", id: "quotes" },
          { t: "img", name: "compare-quotes", alt: "The Compare Quotes screen with two upload boxes, Policy A and Policy B.", caption: "Compare Quotes." },
          {
            t: "steps",
            items: [
              "On Compare Policies, press **Compare Quotes**.",
              "Upload the policy wording PDF for **Policy A** and for **Policy B**.",
              "Press **Compare side by side**. Both wordings are read and compared.",
            ],
          },
          { t: "note", tone: "note", text: "Compare Quotes uses 2 policy checks, one for each wording. Comparing plans from our list is free." },
          { t: "h2", text: "Saved comparisons", id: "saved" },
          { t: "p", text: "Both screens list the comparisons you saved. Open one again, link it to a customer, or delete it. Deleting it stops the link you sent." },
          { t: "cards", slugs: ["share-with-customers", "plans"] },
        ],
      },
      {
        slug: "cover-calculator",
        title: "Cover Calculator",
        description: "Use the IndSure Cover Calculator to work out how much health cover a family needs, then send the report to your customer as a link.",
        lead: "Work out how much health cover a family actually needs.",
        blocks: [
          { t: "img", name: "calculator", alt: "The first question of the Cover Calculator, Where do you live, with state and city.", caption: "Services, then Cover Calculator." },
          {
            t: "steps",
            items: [
              "Open **Services**, then **Cover Calculator**. Or open a customer and press **Calculate Cover Need**, so the result stays on their page.",
              "Answer seven short questions about the family, one screen at a time, starting with where they live. The city matters because hospital costs differ from place to place.",
              "At the end you get the cover they need, with the reasons.",
              "Press **Send on WhatsApp** or **Copy Share Link** to send it. Your customer opens it without logging in.",
            ],
          },
          { t: "note", tone: "tip", text: "The Cover Calculator is free and never uses your policy checks. Use it on every call, even with people who have no policy yet." },
        ],
      },
      {
        slug: "surrender-value",
        nav: "Surrender values",
        title: "Surrender values",
        description: "See each life policy in your IndSure book, what every figure is based on, what a customer could borrow, and what still needs checking.",
        lead: "Each life policy, with what every figure is based on.",
        blocks: [
          { t: "img", name: "values", alt: "The Surrender values screen with totals for insurer quotes and calculated values, policies needing attention and policies maturing soon, above a table of policies.", caption: "Life, then Surrender Values." },
          { t: "p", text: "Each value shows what it is based on. We show a calculated amount only when the needed policy terms and inputs are available. Missing information and projections are shown separately. Confirm the final surrender or loan amount with the insurer before acting." },
          {
            t: "list",
            items: [
              "**Insurer quotes you entered**: surrender amounts the insurer gave you, each true on its own date.",
              "**Calculated from checked policy terms**: amounts worked out from the product's reviewed factor table, on details you checked against the policy, with every premium accounted for and the loan position known.",
              "**Need your attention**: policies missing details, or with a premium date that has passed and no payment recorded.",
              "**Maturing in the next 12 months**: from the maturity date on file.",
              "The table shows each policy's year, surrender value, what can still be borrowed, the next anniversary, the maturity amount and the **Next step**. A policy with no figure says why.",
            ],
          },
          { t: "p", text: "Totals only add insurer quotes and calculated values, kept apart, and say how many policies they cover. Policies without a figure are counted but not added." },
          { t: "p", text: "Surrender value before a loan and the amount payable after it are shown separately. If the interest owed on a loan is not known, no exact payable amount is shown." },
          { t: "p", text: "The next anniversary figure takes off the premiums due before that date, so it shows whether waiting actually helps." },
          { t: "p", text: "A premium date that has passed means the payment needs checking. It does not mean the policy has lapsed. Record payments, or a date premiums are paid up to, on the policy page." },
          { t: "note", tone: "tip", text: "When a customer wants cash, check the policy's loan terms with the insurer before surrendering. A loan against the policy may raise money without ending the cover." },
        ],
      },
      {
        slug: "riders",
        title: "Rider Directory",
        description: "Browse riders and add-ons across health insurers in the IndSure Rider Directory, filtered by insurer and type, with your partner insurers first.",
        lead: "Every rider across insurers, in one searchable list.",
        blocks: [
          {
            t: "p",
            text: "Open it from your name at the bottom of the menu, then **Rider Directory**. Filter by insurer or by type of rider, such as OPD, hospital cash, critical illness or maternity. Insurers you are empanelled with show first, and riders worth recommending are marked **Must have**.",
          },
          { t: "img", name: "riders", alt: "The Rider Directory with filters for insurer and rider type, and a list of riders with a short description.", caption: "The Rider Directory." },
        ],
      },
      {
        slug: "lic-plans",
        title: "LIC Plan Directory",
        description: "Look up any LIC plan by its number in the IndSure LIC Plan Directory: its name, whether it is on sale, and for common plans its term and what it pays.",
        lead: "Every LIC plan, by the number on your premium due list.",
        blocks: [
          {
            t: "p",
            text: "LIC sheets print a plan number, not a name. Open the directory from your name at the bottom of the menu, then **LIC Plan Directory**, and type the number, for example 936, or a name like Jeevan Labh.",
          },
          { t: "img", name: "lic-plans", alt: "The LIC Plan Directory with a search box, filters for status and plan type, and a list of plans by number.", caption: "The LIC Plan Directory." },
          {
            t: "list",
            items: [
              "Each plan shows its number, name, type and whether it is **On sale** or **Withdrawn**. Where we are not sure, it says **Check with LIC**.",
              "For common plans you also see when it was sold, its term, how long premiums are paid, and what the plan pays.",
              "**Other numbers** lists the older and newer numbers of the same plan. LIC gives a plan a new number when it is relaunched.",
            ],
          },
          { t: "note", tone: "note", text: "Plan names and details are in English, as LIC writes them. Always confirm details with LIC before you advise a customer." },
        ],
      },
      {
        slug: "claims",
        title: "Claims desk",
        description: "Track every health claim you run for a customer in IndSure: documents, insurer queries, status and deadlines, from opened to settled.",
        lead: "Every health claim you are running for a customer, and what it needs next.",
        blocks: [
          { t: "img", name: "claims", alt: "The Claims screen with totals, Open, Needs you and Closed tabs, a warning box, and claim cards.", caption: "Services, then Claims." },
          { t: "h2", text: "The claims screen", id: "screen" },
          {
            t: "list",
            items: [
              "**At the top**: claims opened, closed, the amount claimed, and the amount settled.",
              "**Tabs**: **Open**, **Needs you**, and **Closed**.",
              "**The yellow box** tells you when an insurer is waiting on you, or when documents are about to be deleted.",
              "**Each card** shows the customer, the illness or treatment, the amount, the insurer, the status, and how many days are left.",
            ],
          },
          { t: "h2", text: "Start a claim", id: "new" },
          {
            t: "steps",
            items: [
              "Press **New claim**.",
              "Pick who the claim is for from your customers, or add a new person.",
              "Pick the customer's policy if it is in the list. The insurer and policy number fill in.",
              "Fill in the rest and save.",
            ],
          },
          { t: "p", text: "Use the search box to find a claim by name, hospital, insurer or policy number. **Delete** on a claim's page removes the claim, its documents and its history for good." },
          { t: "h2", text: "Follow a claim", id: "follow" },
          { t: "img", name: "claim-detail", alt: "A claim's page with the amount claimed, insurer, a timeline from claim opened to settled, and insurer queries.", caption: "Open a claim to see where it is." },
          {
            t: "list",
            items: [
              "**Where the claim is**: a timeline from **Claim opened** to **Documents received**, **Submitted to insurer**, **Claim under process**, and **Settled or rejected**.",
              "**Insurer queries**: each round of questions from the insurer, and which are still open.",
              "Update the status as it moves: **Docs in**, **Submitted**, **In process**, **Query**, **Settled** or **Rejected**.",
              "**WhatsApp** and **Call** reach the customer in one press.",
            ],
          },
        ],
      },
      {
        slug: "insights",
        nav: "Your book on Home",
        title: "Your book on Home",
        description: "Your IndSure Home page: renewals this week and this month, premium due by month, your book by type of insurance and your biggest families.",
        lead: "Insights and Business are now part of your Home page.",
        blocks: [
          {
            t: "list",
            items: [
              "**Premium due, next 12 months**: what falls due each calendar month. Plan your calls around the tall months.",
              "**Your book by insurance**: yearly premium and number of policies for each type. Life and term are shown apart.",
              "**Your biggest families**: by yearly premium, with the next date each one is due.",
              "**What these numbers count**: the note at the foot of the page says how many policies have no premium, no family or no date on record.",
            ],
          },
          { t: "note", tone: "note", text: "Premium is the amount printed on the policy, including GST. IndSure does not see payments, so it cannot tell you what was collected. The one exception is LIC: your commission sheet shows who has paid. See [LIC premium due](/docs/lic)." },
          { t: "note", tone: "tip", text: "Home fills in as you add policies. A new account shows it empty until you check your first policy." },
        ],
      },
    ],
  },
  {
    title: "Grow your business",
    pages: [
      {
        slug: "my-website",
        title: "My Website",
        description: "Set up your own advisor page on IndSure with your photo, city and languages, share it on WhatsApp or as a QR code, and get leads from it.",
        lead: "Your own page, with your photo, that customers can message you from.",
        blocks: [
          { t: "img", name: "my-website", alt: "The My Website screen with the page address, page views, leads, where visitors come from, and your details.", caption: "Services, then My Website." },
          { t: "h2", text: "Set it up", id: "setup" },
          {
            t: "steps",
            items: [
              "Open **Services**, then **My Website**.",
              "Add a clear photo of your face. Please do not use a company or insurer logo.",
              "Check your name and city, and add the **WhatsApp number** where enquiries should reach you. It can be different from your login number.",
              "Choose the language your page opens in, the insurance you handle, and the languages you speak.",
              "Press **Save**.",
              "Press **Publish my page** when you are ready. Nothing goes online before that. Press **Preview** to see it first.",
            ],
          },
          { t: "p", text: "Your page lives at an address like **indsure.in/a/your-name**. You can press **Take page offline** at any time." },
          { t: "h2", text: "Share it", id: "share" },
          { t: "img", name: "my-website-lower", alt: "The Share your page section with a separate link for WhatsApp, Instagram bio, Facebook, QR and SMS, a Download QR button and a ready-made WhatsApp message.", caption: "Share your page." },
          {
            t: "list",
            items: [
              "Use the link made for the place you are posting: **WhatsApp**, **Instagram bio**, **Facebook**, **QR / printed** or **SMS**. Each is tagged, so you can see which one brings enquiries.",
              "Add a **Campaign name**, like diwali-offer, to tell two pushes apart.",
              "Press **Download QR** and print it on your visiting card or a standee.",
              "Press **Copy message** for a ready-made WhatsApp message with your link.",
            ],
          },
          { t: "h2", text: "See what it brings you", id: "stats" },
          {
            t: "p",
            text: "The top of the screen shows your **Page views** over 30 days, **Leads from this page**, your best channel, and where your visitors come from. Everyone who messages you from the page lands in [Leads](/docs/leads).",
          },
        ],
      },
      {
        slug: "team",
        nav: "Team",
        title: "Team, for agencies",
        description: "For IndSure agency owners: invite advisors, manage seats, move policy checks between advisors, and see each advisor's book.",
        lead: "For agency owners: your advisors, their seats and their checks.",
        blocks: [
          { t: "img", name: "team", alt: "The Team screen with seats in use, policy checks left, a list of advisors with their checks and customers, and Invite advisor and Move checks buttons.", caption: "My Agency, then Team." },
          {
            t: "list",
            items: [
              "**Seats in use**, **Policy checks left** across the team, and anyone **Out of checks**.",
              "**The advisor list**: each advisor's role, checks left, data entry left, customers, and last activity.",
              "**Invite advisor**: they get a link that works only for their email address, can be used once, and expires in 7 days.",
              "**Move checks**: each seat gets its own checks every month. Move unused ones to an advisor who has run out.",
              "**View book**: see an advisor's customers and policies.",
              "**Remove**: frees the seat. Their customers, policies and claims stay theirs, nothing is deleted, and you stop being able to see them.",
            ],
          },
          { t: "note", tone: "note", text: "Advisors can see every time their book was opened, so viewing a book is open and on the record." },
          { t: "p", text: "The Team screen appears in the menu for agency owners only. To set up an agency, choose Agency when you sign up, or [message us](/docs/get-help)." },
        ],
      },
    ],
  },
  {
    title: "Account and help",
    pages: [
      {
        slug: "account",
        nav: "Settings and password",
        title: "Settings, profile and password",
        description: "Change your name, city and password in IndSure, update the insurers you work with, download your data, and sign out.",
        lead: "Your details, your password, and your data.",
        blocks: [
          { t: "h2", text: "Settings", id: "settings" },
          { t: "img", name: "settings", alt: "The Account settings screen with your details, password, and a Download my data button.", caption: "Settings." },
          {
            t: "list",
            items: [
              "Change your **name** and **city**, then press **Save**.",
              "Set a **new password**, type it again, and press **Update password**.",
              "**Download my data**: one zip file with every document stored on your account (policy PDFs, extra covers, claim papers), plus your policies, customers, leads, claims, comparisons and cover calculations. A large account takes longer to prepare.",
              "**Delete my account** removes your login, customers, policies, files, leads and claims for good. Download your data first if you want a copy.",
            ],
          },
          { t: "h2", text: "My Profile", id: "profile" },
          { t: "img", name: "profile", alt: "The My Profile screen with policy checks left, totals, and personal details.", caption: "Press your name at the bottom of the menu, then My Profile." },
          {
            t: "list",
            items: [
              "See how many **policy checks** you have left, and your totals.",
              "**Partnered Companies**: change the insurers you are empanelled with.",
              "Update your personal details or password.",
            ],
          },
          { t: "h2", text: "Forgot your password", id: "forgot" },
          { t: "p", text: "On the [login screen](/agent/login), press **Forgot password?** and follow the email we send you." },
          { t: "h2", text: "Sign out", id: "sign-out" },
          { t: "p", text: "Press your name at the bottom of the menu, then **Sign Out**. Always sign out on a shared computer." },
        ],
      },
      {
        slug: "plans",
        nav: "Plans and checks",
        title: "Plans and policy checks",
        description: "How IndSure plans work for advisors: what the free plan includes, what a policy check is, and how to upgrade.",
        lead: "What the free plan includes, what a policy check is, and how to get more.",
        blocks: [
          {
            t: "p",
            text: "The prices are on the [advisor pricing page](/advisors/pricing). This page explains how plans work, so you know what uses what.",
          },
          { t: "h2", text: "The free plan", id: "free" },
          {
            t: "p",
            text: "The Free plan is free forever. It is not a trial, and you do not need a card. It includes 3 health policy checks and 20 policy scans (motor, life, term and travel) so you can see the reports for yourself.",
          },
          {
            t: "list",
            items: [
              "Sharing a report with your client is free on every plan.",
              "Comparing plans from our list is free on every plan.",
              "LIC premium due and the LIC Plan Directory are free on every plan, including Free. Linking an LIC policy to a customer, and the one-page view you can share with a client, need the paid plan.",
              "Customers, leads, renewals, the Cover Calculator, WhatsApp drafts and every other tool are on the paid plan.",
            ],
          },
          {
            t: "note",
            tone: "tip",
            text: "If you already had an IndSure account before this Free plan started, nothing changes for you: your Free plan keeps everything it had.",
          },
          { t: "h2", text: "What uses a policy check", id: "checks" },
          {
            t: "list",
            items: [
              "**A health policy check** uses 1 policy check.",
              "**Compare Quotes**, comparing two uploaded wordings, uses 2 policy checks.",
              "**Data entry** for motor, life, term, travel and other policies has its own separate allowance. It never uses your policy checks.",
            ],
          },
          { t: "p", text: "You can see how many checks you have left on **My Profile**. **Plan & payments** shows your data entry reads left too, with a link to ask for more." },
          { t: "h2", text: "Getting more", id: "more" },
          {
            t: "p",
            text: "To move to a paid plan, or to buy more checks, open **Plan & payments** in the portal and pay with UPI, card or net banking, or message our team on WhatsApp from the [pricing page](/advisors/pricing). For agencies, each seat gets its own checks every month, and the owner can move unused ones between advisors.",
          },
          { t: "cta", kind: "contact" },
        ],
      },
      {
        slug: "your-data",
        nav: "Your data",
        title: "Your data and your customers' data",
        description: "How IndSure keeps an advisor's book private: every advisor's data is kept apart, share links cannot be guessed, and you can download everything.",
        lead: "Your book is yours. Here is how we keep it that way.",
        blocks: [
          {
            t: "list",
            items: [
              "**Your book is yours.** Your customers, policies and leads are never sold, shared, or used for anyone else.",
              "**Kept apart from every other advisor.** Each advisor's data is walled off inside the database itself, so one advisor cannot see another's customers, even by accident.",
              "**Encrypted on the way.** Everything between your device and IndSure travels over a secure connection.",
              "**Share links cannot be guessed.** A shared report opens only with its long random link, and shows the report, not your customer's full record.",
              "**Take it with you.** Download everything from **Settings**, or export policies to Excel, at any time. This includes what was read from your LIC sheets.",
              "**Agencies are open about access.** When an agency owner opens an advisor's book, the advisor can see that it happened.",
            ],
          },
          {
            t: "p",
            text: "For the full details, read our [Privacy Policy](/privacy-policy). If you have a concern, write to our [Grievance Officer](/grievance).",
          },
        ],
      },
      {
        slug: "faq",
        nav: "FAQ",
        title: "Frequently asked questions",
        description: "Answers to the questions advisors ask most about IndSure: cost, commission, policy checks, file types, Hindi, sharing, phones and your data.",
        lead: "Quick answers to what advisors ask us most.",
        blocks: [
          { t: "h2", text: "About IndSure", id: "about" },
          {
            t: "faq",
            items: [
              { q: "Is IndSure free?", a: "There is a Free plan that is free forever, with no card needed. It includes 3 health policy checks and 20 policy scans. LIC premium due and the LIC Plan Directory are free too. Customers, leads, renewals and the other tools are on the paid plan. See [Plans and policy checks](/docs/plans)." },
              { q: "Does IndSure take a commission on policies I sell?", a: "No. IndSure charges a flat subscription. We are not an IRDAI-registered broker or agent and do not earn commission." },
              { q: "Does IndSure sell insurance to my customers?", a: "No. We do not sell insurance. Your customers are yours." },
              { q: "Do I need to install an app?", a: "No. IndSure works in the browser on your phone and computer. On a phone, the main screens are in tabs at the bottom." },
              { q: "Can I use IndSure in Hindi?", a: "Yes. Press **हिंदी** at the top of any screen. A few things stay in English, such as the written text of a policy report." },
              { q: "Can I try it before paying?", a: "Yes. The Free plan needs no card, so you can sign up and check your first policies on it. See [Plans and policy checks](/docs/plans)." },
            ],
          },
          { t: "h2", text: "Policy checks", id: "checks" },
          {
            t: "faq",
            items: [
              { q: "What is a policy check?", a: "One full check of a health policy: a score out of 100 and a detailed report. Comparing two uploaded wordings with Compare Quotes uses 2. Comparing plans from our list is free." },
              { q: "What files can I upload?", a: "PDF files only, up to 25MB each. The PDF must not have a password. The insurer's original PDF works best." },
              { q: "How long does a check take?", a: "A health policy usually takes about a minute." },
              { q: "Can IndSure read a policy written in Hindi?", a: "Not yet. We support policies written in English for now." },
              { q: "Is the score the final word?", a: "No. The score follows fixed rules, so the same policy always gets the same answer, and it points to the gaps worth discussing. For exact coverage questions, your customer should always confirm with their insurer." },
              { q: "A check failed. What now?", a: "Open [Needs Attention](/docs/needs-attention). It shows the reason and a Retry button." },
            ],
          },
          { t: "h2", text: "LIC", id: "lic" },
          {
            t: "faq",
            items: [
              { q: "I am an LIC agent. How does IndSure help?", a: "Upload the Premium due list and Commission sheet LIC gives you, and IndSure shows which customers have not paid yet, who is past the grace period, and lets you remind them on WhatsApp. See [LIC premium due](/docs/lic)." },
              { q: "Do I need a paid plan for the LIC tools?", a: "No. LIC premium due and the LIC Plan Directory work on every plan, including Free. Uploading LIC sheets does not use your policy checks. Linking an LIC policy to a customer, and the one-page view you can share with a client, need the paid plan." },
              { q: "Does reading LIC sheets use a policy check?", a: "No. LIC sheets do not use a policy check." },
              { q: "Can I upload a photo of the sheet?", a: "No. Upload the PDF from the LIC agent portal. A photo or a scan cannot be read, and the sheet is not saved." },
              { q: "A customer paid, but shows as not paid. Why?", a: "LIC sends commission sheets in batches. Upload the next batch and the payment shows. See [LIC premium due](/docs/lic#provisional)." },
              { q: "Why is there no cover for my LIC policies?", a: "LIC's Premium due list and Commission sheet do not show the sum assured. Add it to the policy by hand or from Excel, and it counts in the customer's Total Cover. See [Add one policy by hand](/docs/lic#add)." },
              { q: "Can I add LIC policies that are not on my Premium due list?", a: "Yes. On the LIC page press **Add policies**, then type one policy or import many from Excel. See [Import from Excel](/docs/lic#excel)." },
              { q: "What is plan 936 on my due list?", a: "Look up any plan number in the [LIC Plan Directory](/docs/lic-plans)." },
            ],
          },
          { t: "h2", text: "Customers and sharing", id: "sharing" },
          {
            t: "faq",
            items: [
              { q: "Can my customer open a report without signing up?", a: "Yes. A shared report, comparison or cover calculation opens from its link, with no account needed." },
              { q: "Will IndSure message my customers?", a: "No. Messages go out from your own WhatsApp, only when you press send." },
              { q: "How do I know if my customer opened the report?", a: "The **Views** column on the Policies screen tells you." },
            ],
          },
          { t: "h2", text: "Account and data", id: "account" },
          {
            t: "faq",
            items: [
              { q: "Can my team share one login?", a: "No. Each advisor has their own login. For a team, use an agency account. See [Team, for agencies](/docs/team)." },
              { q: "What happens to my customers if I stop using IndSure?", a: "They stay yours. You can export everything to Excel or download your data at any time. Your data is kept or deleted as our Privacy Policy and India's DPDP Act require. Just ask us." },
              { q: "How do I upgrade?", a: "Open **Plan & payments** in the portal and pay with UPI, card or net banking, or message our team on WhatsApp from the [pricing page](/advisors/pricing)." },
            ],
          },
        ],
      },
      {
        slug: "troubleshooting",
        title: "Troubleshooting",
        description: "Fix common problems in the IndSure advisor portal: session expired, failed uploads, empty renewals and WhatsApp not opening.",
        lead: "Something not working? Start here.",
        blocks: [
          { t: "h2", text: "Session expired", id: "session" },
          { t: "p", text: "For your safety you are logged out after a while. Log in again at [indsure.in/agent/login](/agent/login). Anything you saved is still there." },
          { t: "h2", text: "A policy will not upload or check", id: "upload" },
          {
            t: "list",
            items: [
              "**PDF or a photo**: Word files cannot be read. Ask the insurer or customer for the PDF.",
              "**File too large**: each file must be under 25MB.",
              "**PDF locked with a password**: type the password when IndSure asks for it.",
              "**The check took too long**: try again from [Needs Attention](/docs/needs-attention).",
              "**No policy checks left**: see [Plans and policy checks](/docs/plans).",
            ],
          },
          { t: "h2", text: "An LIC sheet will not upload", id: "lic-upload" },
          {
            t: "list",
            items: [
              "**Wrong sheet chosen**: IndSure tells you if a Commission sheet was uploaded as a Premium due list, or the other way round. Choose the other one and upload it again.",
              "**A photo or a scan**: upload the PDF from the LIC agent portal instead.",
              "**Some rows could not be read**: the sheet is not saved, so nothing is half done. Download it again from the LIC agent portal and upload it once more.",
              "**Already uploaded**: that sheet or batch is already in. Nothing more to do.",
            ],
          },
          { t: "h2", text: "Renewals is empty", id: "renewals-empty" },
          { t: "p", text: "**My customers** shows policies with a renewal or premium date in the days you chose: try 90 days. **Leads** shows the policies you added to your leads. See [Renewals](/docs/renewals)." },
          { t: "h2", text: "WhatsApp does not open", id: "whatsapp" },
          { t: "p", text: "Check that the number is a 10-digit mobile number. If WhatsApp still does not open, press **Copy** and paste the message into WhatsApp yourself." },
          { t: "h2", text: "My page does not show online", id: "my-page" },
          { t: "p", text: "Open My Website and press **Publish my page**. Until you do, nothing goes online." },
          { t: "cta", kind: "contact" },
        ],
      },
      {
        slug: "get-help",
        title: "Get help",
        description: "Reach the IndSure team for help with the advisor portal on WhatsApp or by email, and find where to raise a complaint.",
        lead: "Talk to a person on our team.",
        blocks: [
          { t: "p", text: "The fastest way to reach us is WhatsApp. Tell us your name and what you were trying to do, and send a screenshot if you can." },
          { t: "cta", kind: "contact" },
          { t: "list", items: ["**In the portal**: press **Help** in the menu, then **Message us on WhatsApp**.", "**Email**: [nikhil@indsure.in](mailto:nikhil@indsure.in).", "**A complaint**: write to our [Grievance Officer](/grievance)."] },
        ],
      },
    ],
  },
];

export const DOC_PAGES: DocPage[] = DOC_SECTIONS.flatMap((s) => s.pages);

export function docPath(slug: string): string {
  return slug ? `/docs/${slug}` : "/docs";
}

/** Plain text of a page, for search and for the prerendered HTML. */
export function docPlainText(page: DocPage): string {
  const strip = (s: string) => s.replace(/\*\*/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  const parts: string[] = [page.lead];
  for (const b of page.blocks) {
    if (b.t === "p" || b.t === "h2" || b.t === "note") parts.push(strip(b.text));
    else if (b.t === "steps" || b.t === "list") parts.push(...b.items.map(strip));
    else if (b.t === "img") parts.push(b.alt);
    else if (b.t === "faq") for (const f of b.items) parts.push(strip(f.q), strip(f.a));
  }
  return parts.join(" ");
}
