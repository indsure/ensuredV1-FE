import { useLanguage } from "@/i18n/LanguageContext";

/* Wording for IndSure Commercial on the public pages, in both languages. It is kept out of the locale files
   because those load on every page, and only a few pages need this. `hi` is typed from `en`, so a line
   missing in Hindi fails the type check. Keep the claims in step with the portal itself: the policy types are
   DEFAULT_LISTS in pages/corporate, the roles are DEFAULT_ROLES in pages/corporate/access.js.
   claim-source: pages/corporate (register, review, bulk, brokerage, irdai, snapshots), checked 2026-12-23. */

const en = {
  illustrative: "Illustrative",
  demo: "Book a demo",
  signIn: "Sign in",
  what: "What it does",
  see: "See IndSure Commercial",
  forFirms: "For firms that insure businesses",
  panelAria: "A look inside IndSure Commercial, with made-up records",
  panelHint: "Pick a screen to see it.",
  screens: {
    today: "What needs doing today: drafts to finish, policies ending soon and instalments not paid.",
    customers: "One customer holds every policy, of any type.",
    bulk: "Drop many policies at once. They wait in Drafts until your team approves them.",
    register: "The latest year of every policy, in one list.",
    renewals: "Every policy ending in the period you choose, including ones marked not renewable.",
    report: "Choose the dates and how to group the policies. See the report on screen, print it or download it.",
    brokerage: "What each insurer owes you, what has arrived and what to chase.",
    locked: "Saved copies of your reports. Later changes to records or exchange rates do not change them.",
  },

  doorsH: "From a family’s health policy to a factory’s fire cover.",
  doorsSub: "IndSure has two portals: one for advisors who look after families, one for firms that look after businesses.",
  advisorFor: "For advisors and agencies",
  advisorName: "Advisor Portal",
  advisorBody: "Leads, renewals, customers and policy checks for health, life, motor, travel and LIC, on the phone in your hand.",
  advisorFoot: "Free to start. The full plan is ₹1,499 a month.",
  startFree: "Start free, no card",
  logIn: "Log in",
  in3: "in 3 days",
  in6: "in 6 days",
  in12: "in 12 days",
  in27: "in 27 days",
  health: "Health",
  hull: "Marine hull",
  cargo: "Marine cargo",
  firmBody: "Policies, renewals, premium and brokerage for fire, marine, engineering, liability, group health and motor, shared by your whole team.",
  firmFoot: "We set up your firm and your team with you.",
  firmMore: "See what it does",
  doorsNote: "Names and figures are illustrative.",

  secH: "You insure businesses? There is a separate portal for that.",
  secSub: "Fire, marine, engineering, liability, group health and motor. One register that your operations and accounts teams both work from.",
  four: [
    ["Policies", "Add a policy from its PDF, or many PDFs at once. Your team checks what was read before it counts."],
    ["Changes and renewals", "Endorsements, fleet changes, group health members and cargo declarations, plus every renewal coming up."],
    ["Money", "Premium, GST, and brokerage due against brokerage received, with each currency kept separate."],
    ["Reports and team", "The IRDAI premium register, month-end reports you can lock, and a role for each person."],
  ],

  planBody: "For firms that insure businesses. A separate portal, set up with you.",
  planPrice: "Priced for the size of your team",
  planPoints: [
    "Policies read from PDFs, one or many",
    "Renewals, endorsements and cancellations",
    "Brokerage due and received",
    "IRDAI premium register",
    "Monthly reports you can lock",
    "A role for each person",
  ],

  featH: "You insure businesses?",
  featSub: "You can file a fire or marine policy in the Advisor Portal too. If business insurance is your main work, IndSure Commercial is built for it.",
  featLink: "See what IndSure Commercial does",
};

export type CommercialCopy = typeof en;

const hi: CommercialCopy = {
  illustrative: "उदाहरण",
  demo: "डेमो बुक करें",
  signIn: "साइन इन",
  what: "इसमें क्या है",
  see: "IndSure Commercial देखें",
  forFirms: "कारोबारों का बीमा करने वाली फ़र्मों के लिए",
  panelAria: "IndSure Commercial के अंदर की एक झलक, काल्पनिक रिकॉर्ड के साथ",
  panelHint: "देखने के लिए कोई स्क्रीन चुनें।",
  screens: {
    today: "आज के काम: अधूरे ड्राफ़्ट, जल्द ख़त्म होने वाली पॉलिसी और बाकी किस्तें।",
    customers: "एक ग्राहक की हर तरह की सभी पॉलिसी एक ही जगह।",
    bulk: "एक साथ कई पॉलिसी डालें। आपकी टीम की मंज़ूरी तक वे Drafts में रहती हैं।",
    register: "हर पॉलिसी का सबसे नया साल, एक ही सूची में।",
    renewals: "चुनी हुई अवधि में ख़त्म होने वाली हर पॉलिसी, वे भी जो रिन्यू नहीं होंगी।",
    report: "तारीख़ें चुनें और तय करें कि पॉलिसी किस हिसाब से दिखें। रिपोर्ट स्क्रीन पर देखें, प्रिंट करें या डाउनलोड करें।",
    brokerage: "हर बीमा कंपनी से कितना ब्रोकरेज आना है, कितना आ गया और कितना बाकी है।",
    locked: "आपकी रिपोर्ट की सुरक्षित कॉपी। बाद में रिकॉर्ड या एक्सचेंज रेट बदलने पर भी ये नहीं बदलतीं।",
  },

  doorsH: "परिवार की हेल्थ पॉलिसी से फ़ैक्ट्री के फ़ायर कवर तक।",
  doorsSub: "IndSure के दो पोर्टल हैं: एक उन सलाहकारों के लिए जो परिवारों को संभालते हैं, दूसरा उन फ़र्मों के लिए जो कारोबारों को संभालती हैं।",
  advisorFor: "सलाहकारों और एजेंसियों के लिए",
  advisorName: "सलाहकार पोर्टल",
  advisorBody: "लीड्स, रिन्यूअल, ग्राहक और पॉलिसी चेक। हेल्थ, लाइफ, मोटर, ट्रैवल और LIC, सब आपके फ़ोन में।",
  advisorFoot: "शुरू करना मुफ़्त। पूरा प्लान ₹1,499 महीना।",
  startFree: "मुफ़्त शुरू करें, कार्ड नहीं चाहिए",
  logIn: "लॉग इन",
  in3: "3 दिन में",
  in6: "6 दिन में",
  in12: "12 दिन में",
  in27: "27 दिन में",
  health: "हेल्थ",
  hull: "मरीन हल",
  cargo: "मरीन कार्गो",
  firmBody: "फ़ायर, मरीन, इंजीनियरिंग, लायबिलिटी, ग्रुप हेल्थ और मोटर की पॉलिसी, रिन्यूअल, प्रीमियम और ब्रोकरेज। पूरी टीम एक ही जगह काम करती है।",
  firmFoot: "आपकी फ़र्म और टीम का सेटअप हम आपके साथ करते हैं। यह पोर्टल सिर्फ़ अंग्रेज़ी में है।",
  firmMore: "देखें इसमें क्या है",
  doorsNote: "नाम और रकम सिर्फ़ उदाहरण हैं।",

  secH: "कारोबारों का बीमा करते हैं? उसके लिए अलग पोर्टल है।",
  secSub: "फ़ायर, मरीन, इंजीनियरिंग, लायबिलिटी, ग्रुप हेल्थ और मोटर। एक ही रजिस्टर, जिस पर आपकी ऑपरेशंस और अकाउंट्स टीम दोनों काम करती हैं। यह पोर्टल सिर्फ़ अंग्रेज़ी में है।",
  four: [
    ["पॉलिसी", "PDF से एक पॉलिसी जोड़ें, या एक साथ कई। जो पढ़ा गया है उसे पहले आपकी टीम जांचती है, फिर वह गिनती में आता है।"],
    ["बदलाव और रिन्यूअल", "एंडोर्समेंट, गाड़ियों के बदलाव, ग्रुप हेल्थ के सदस्य, कार्गो डिक्लेरेशन, और आने वाला हर रिन्यूअल।"],
    ["पैसा", "प्रीमियम, GST, और कितनी ब्रोकरेज बनती है और कितनी मिली। हर करेंसी अलग।"],
    ["रिपोर्ट और टीम", "IRDAI प्रीमियम रजिस्टर, महीने की रिपोर्ट जिसे आप लॉक कर सकते हैं, और हर व्यक्ति का अपना रोल।"],
  ],

  planBody: "कारोबारों का बीमा करने वाली फ़र्मों के लिए। अलग पोर्टल, जिसका सेटअप हम आपके साथ करते हैं। सिर्फ़ अंग्रेज़ी में।",
  planPrice: "कीमत आपकी टीम के आकार के हिसाब से",
  planPoints: [
    "PDF से पढ़ी गई पॉलिसी, एक या कई",
    "रिन्यूअल, एंडोर्समेंट और कैंसिलेशन",
    "बनने वाली और मिली हुई ब्रोकरेज",
    "IRDAI प्रीमियम रजिस्टर",
    "हर महीने की रिपोर्ट, लॉक करने की सुविधा के साथ",
    "हर व्यक्ति का अपना रोल",
  ],

  featH: "कारोबारों का बीमा करते हैं?",
  featSub: "फ़ायर या मरीन पॉलिसी आप सलाहकार पोर्टल में भी रख सकते हैं। अगर कारोबारों का बीमा ही आपका मुख्य काम है, तो IndSure Commercial उसी के लिए बना है। यह सिर्फ़ अंग्रेज़ी में है।",
  featLink: "देखें IndSure Commercial में क्या है",
};

export function useCommercialCopy(): CommercialCopy {
  const { locale } = useLanguage();
  return locale === "hi" ? hi : en;
}
