import { useState, useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { Check, MapPin, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Combobox } from "@/components/ui/combobox";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/i18n/LanguageContext";
import { tOr } from "@/i18n";
import {
  calculateHealthCover, UserInputs, EngineResult,
  AgeBand, CityTier, EmployerCover, PreExistingCondition, CALCULATOR_CONFIG,
} from "@/lib/health-engine-logic";
import { getCityTier, getTierDescription } from "@/lib/city-tier-util";
import { getAllStates, getCitiesForState } from "@/lib/data/indian-cities-data";
import { CalculatorLanding } from "@/components/CalculatorLanding";
import { CalculatorErrorBoundary } from "@/components/CalculatorErrorBoundary";
import { CalculatorProgressDots } from "@/components/CalculatorProgress";
import {
  saveCalculatorReport,
  saveProgress,
  loadProgress,
  clearProgress,
  hasUnsavedProgress,
} from "@/lib/calculator-storage";
import {
  showError,
  showWarning,
} from "@/lib/calculator-notifications";
import {
  sanitizeIntegerInput,
  getAgeError,
} from "@/lib/validation/calculator-validation";
import { MpEvent, track } from "@/lib/mixpanel";

/**
 * The cover-need wizard, shared between the consumer site (/calculator) and
 * the agent portal (/agent/calculator).
 *
 * Default (consumer) mode is behavior-identical to the original page: intro
 * landing, localStorage resume, and navigation to /calculator/report on
 * completion. `embedded` mode (agent portal) skips the landing + resume
 * prompt, never navigates, and reports the outcome through `onComplete`.
 */
export interface CoverCalculatorCompletion {
  uuid: string | null;
  inputs: UserInputs;
  result: EngineResult;
}

export interface CoverCalculatorProps {
  embedded?: boolean;
  /** Prefill wizard fields (agent flow: from the tagged customer). */
  initialInputs?: Partial<UserInputs>;
  /** Step to open on. Defaults to the landing (consumer) or location (embedded).
   *  Pass "review" to re-open a completed run for adjustment. */
  initialStepId?: string;
  /** Prefill the location step. */
  initialState?: string;
  initialCity?: string;
  /** Supabase access token — stamps the saved report with the agent's id. */
  authToken?: string | null;
  /** Customer to attach the saved report to (validated server-side). */
  customerId?: string | null;
  /** Agent's partnered insurers (canonical rider-DB names). Activates the
   *  agent-only rider bias; omitted ⇒ neutral consumer output. */
  partnerCompanies?: string[];
  /** Called after the engine runs and the save attempt finishes. */
  onComplete?: (done: CoverCalculatorCompletion) => void;
  /** Embedded (agent) flow only: called as the advisor moves through the
   *  wizard, so the page can keep the run in memory across portal navigation. */
  onProgress?: (p: { stepId: string; inputs: Partial<UserInputs>; state: string; city: string }) => void;
}

const OptionCard = ({
  label,
  selected,
  onClick,
  subLabel,
}: {
  label: string;
  selected: boolean;
  onClick: () => void;
  subLabel?: string;
}) => (
  <div
    onClick={onClick}
    className={cn(
      "relative cursor-pointer rounded-xl border-2 p-6 transition-all duration-200 flex flex-col items-center text-center justify-center gap-2",
      selected
        ? "border-[var(--color-teal-600)] bg-[var(--color-teal-50)] shadow-md scale-[1.02]"
        : "border-[var(--color-border-light)] bg-white hover:border-[var(--color-teal-300)] hover:bg-gray-50"
    )}
  >
    <div
      className={cn(
        "font-medium text-lg",
        selected ? "text-[var(--color-teal-900)]" : "text-[var(--color-text-main)]"
      )}
    >
      {label}
    </div>
    {subLabel && <div className="text-xs text-[var(--color-text-muted)]">{subLabel}</div>}
    {selected && (
      <div className="absolute top-3 right-3 text-[var(--color-teal-600)]">
        <Check className="w-5 h-5" />
      </div>
    )}
  </div>
);

const ALL_STEPS = [
  {
    id: "intro",
    title: "IndSure Intelligence Engine",
    subtitle: "Objective Analysis. No Sales Push.",
    description:
      "I will calculate your exact coverage needs based on medical inflation and lifestyle risks.",
    buttonText: "Start Analysis",
  },
  {
    id: "location",
    question: "Where do you live?",
    subtext: "Your city helps us determine the medical cost zone for your area.",
  },
  {
    id: "globalTravel",
    question: "Do you travel outside India?",
    description:
      "If you fall ill on a trip abroad, the hospital bill is a multiple of the Indian one, and the policies that pay overseas are only written at high cover.",
    options: [
      { label: "Rarely or never", sub: "Your cover only has to work in India" },
      { label: "Yes, I travel abroad", sub: "Holidays or work trips outside India" },
    ],
  },
  {
    id: "familyStructure",
    question: "Who needs coverage?",
    options: ["Individual", "Couple", "Couple + kids", "Parents included"],
  },
  {
    id: "detailedProfile",
    question: "Member Details",
  },
  {
    // The id is from when this step asked only for the employer cover. It is
    // kept because saved progress and advisor drafts name steps by id. The step
    // now asks each adult for employer cover AND health history.
    id: "employerCover",
    question: "Health history",
    subtext: "Answer for each person. This changes how much cover you need.",
  },
  {
    id: "riskPosture",
    question: "What is your risk attitude?",
    description: "Honest answer determines cushion vs efficiency.",
    options: [
      { label: "Minimum but safe", sub: "Cover big risks, pay minor bills" },
      { label: "Balanced", sub: "Standard protection" },
      { label: "Zero financial shock", sub: "I want 100% cashless everywhere" },
    ],
  },
  {
    id: "hospitalPreference",
    question: "Preferred Hospital Type?",
    options: [
      "Any good hospital",
      "Large private hospitals",
      "Premium corporate hospitals",
    ],
  },
  {
    id: "recurringExpenses",
    question: "Any recurring medical expenses?",
    options: ["None", "Minor (tests/OPD/meds)", "Chronic but stable"],
  },
  {
    id: "review",
    question: "Review the answers",
    subtext: "Confirm everything looks right — edit any answer before we calculate.",
  },
] as const;

type StepId = (typeof ALL_STEPS)[number]["id"];

// Option text doubles as the value the engine reads ("Couple + kids",
// "< 5L"), so it is never translated in place. These only change what is shown.
type T = (key: string, vars?: Record<string, string | number>) => string;
const calcSlug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const optText = (t: T, value: string) => tOr(t, `calc.opt_${calcSlug(value)}`, value);

const EMPLOYER_OPTIONS: Array<{ value: EmployerCover; key: string }> = [
  { value: "None", key: "calc.opt_none" },
  { value: "< 5L", key: "calc.opt_5l" },
  { value: "5-10L", key: "calc.opt_5_10l" },
  { value: "> 10L", key: "calc.opt_10l" },
];

/** The conditions the engine prices, in the order they are offered. */
const CONDITION_OPTIONS: PreExistingCondition[] = [
  "none", "diabetes", "hypertension", "cardiac", "kidney", "cancer", "obesity",
];

const conditionsText = (t: T, list: PreExistingCondition[] | undefined): string | undefined =>
  list?.length ? list.map((c) => t(`calc.cond_${c}`)).join(", ") : undefined;

/** "None" is exclusive: picking it clears the rest, picking anything else clears it. */
function toggleCondition(
  list: PreExistingCondition[] | undefined,
  value: PreExistingCondition
): PreExistingCondition[] {
  if (value === "none") return ["none"];
  const rest = (list ?? []).filter((c) => c !== "none");
  return rest.includes(value) ? rest.filter((c) => c !== value) : [...rest, value];
}

const isCouplePlan = (inputs: Partial<UserInputs>) =>
  inputs.familyStructure === "Couple" || inputs.familyStructure === "Couple + kids";

/** A child's age is needed to know whether they can stay on the floater. */
function childAgesComplete(inputs: Partial<UserInputs>): boolean {
  if (inputs.familyStructure !== "Couple + kids") return true;
  const count = inputs.childCount ?? 0;
  if (count < 1) return false;
  for (let i = 0; i < count; i++) {
    const a = inputs.childAges?.[i];
    if (typeof a !== "number" || !Number.isInteger(a) || a < 0 || a > 60) return false;
  }
  return true;
}

type HistoryMember = {
  key: "you" | "spouse" | "father" | "mother";
  titleKey: string;
  age?: number;
  /** Absent for parents: the engine has no use for a retired parent's
   *  employer cover, so the question is not asked. */
  employerKey?: "employerCover" | "spouseEmployerCover";
  conditionsKey:
    | "preExistingConditions"
    | "spousePreExistingConditions"
    | "fatherPreExistingConditions"
    | "motherPreExistingConditions";
};

/** Adults only: children's health is not asked (founder call, 2026-10-08).
 *  A parent gets a card once their age is entered on Member details. */
function historyMembers(inputs: Partial<UserInputs>): HistoryMember[] {
  const members: HistoryMember[] = [
    { key: "you", titleKey: "calc.hh_you", age: inputs.exactAge, employerKey: "employerCover", conditionsKey: "preExistingConditions" },
  ];
  if (isCouplePlan(inputs)) {
    members.push({ key: "spouse", titleKey: "calc.hh_spouse", age: inputs.spouseAge, employerKey: "spouseEmployerCover", conditionsKey: "spousePreExistingConditions" });
  }
  if (inputs.familyStructure === "Parents included") {
    if (inputs.fatherAge) members.push({ key: "father", titleKey: "calc.hh_father", age: inputs.fatherAge, conditionsKey: "fatherPreExistingConditions" });
    if (inputs.motherAge) members.push({ key: "mother", titleKey: "calc.hh_mother", age: inputs.motherAge, conditionsKey: "motherPreExistingConditions" });
  }
  return members;
}

const historyComplete = (inputs: Partial<UserInputs>) =>
  historyMembers(inputs).every(
    (m) => (!m.employerKey || !!inputs[m.employerKey]) && (inputs[m.conditionsKey]?.length ?? 0) > 0
  );

/** A large, tappable choice. aria-pressed carries the selected state. */
const ChoiceChip = ({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button
    type="button"
    aria-pressed={selected}
    onClick={onClick}
    className={cn(
      "min-h-11 rounded-full border px-4 text-base font-semibold transition-colors",
      selected
        ? "border-[var(--color-teal-700)] bg-[var(--color-teal-700)] text-white"
        : "border-[var(--color-border-medium)] bg-white text-[var(--color-navy-900)] hover:border-[var(--color-teal-600)]"
    )}
  >
    {children}
  </button>
);

type StepDef = (typeof ALL_STEPS)[number];
function getStepCopy(step: StepDef): { question?: string; subtext?: string } {
  if (!("question" in step)) return {};
  return {
    question: (step as any).question,
    subtext: (step as any).subtext,
  };
}

function shouldShowStep(stepId: StepId, inputs: Partial<UserInputs>): boolean {
  if (stepId === "hospitalPreference") {
    return (
      inputs.riskPosture === "Zero financial shock" ||
      inputs.cityTier === "Metro"
    );
  }
  if (stepId === "recurringExpenses") {
    return (
      inputs.familyStructure === "Parents included" ||
      inputs.riskPosture !== "Minimum but safe"
    );
  }
  return true;
}

function getVisibleStepIds(inputs: Partial<UserInputs>): StepId[] {
  return ALL_STEPS.map((s) => s.id).filter(
    (id) => id === "intro" || shouldShowStep(id as StepId, inputs)
  ) as StepId[];
}

function deriveAgeBand(age: number): AgeBand {
  if (age <= 30) return "18-30";
  if (age <= 45) return "31-45";
  if (age <= 60) return "46-60";
  return "60+";
}

/** First visible step still missing a required answer, or null when complete.
 *  Used after editing from the review screen to collect anything a changed
 *  answer newly requires, then return to review. */
function firstUnfilledStep(inputs: Partial<UserInputs>): StepId | null {
  const required: Array<[StepId, boolean]> = [
    ["location", !inputs.cityTier],
    ["familyStructure", !inputs.familyStructure],
    ["detailedProfile", !inputs.exactAge || !inputs.annualIncome || !childAgesComplete(inputs)],
    ["employerCover", !historyComplete(inputs)],
    ["riskPosture", !inputs.riskPosture],
    ["globalTravel", !inputs.globalTravel],
    ["hospitalPreference", shouldShowStep("hospitalPreference", inputs) && !inputs.hospitalPreference],
    ["recurringExpenses", shouldShowStep("recurringExpenses", inputs) && !inputs.recurringExpenses],
  ];
  for (const [id, missing] of required) if (missing) return id;
  return null;
}

/** Editable summary rows for the review step. Conditional rows appear only
 *  when they hold a value. */
function buildReviewRows(inputs: Partial<UserInputs>, t: T): Array<{ label: string; value: string; stepId: StepId }> {
  const rows: Array<{ label: string; value: string; stepId: StepId }> = [];
  const push = (label: string, value: string | number | undefined, stepId: StepId) => {
    if (value !== undefined && value !== null && value !== "") rows.push({ label, value: String(value), stepId });
  };

  push("Location", inputs.city ? `${inputs.city} · ${inputs.cityTier}` : inputs.cityTier, "location");
  push("Who's covered", inputs.familyStructure, "familyStructure");
  push("Age", inputs.exactAge, "detailedProfile");
  push("Gender", inputs.gender, "detailedProfile");
  push("Annual income", inputs.annualIncome, "detailedProfile");
  push("Spouse age", inputs.spouseAge, "detailedProfile");
  if (inputs.familyStructure === "Couple + kids" && inputs.childCount) {
    const ages = (inputs.childAges ?? []).slice(0, inputs.childCount).filter((a) => typeof a === "number");
    push(
      "Children",
      ages.length ? t("calc.rev_child_ages", { count: inputs.childCount, ages: ages.join(", ") }) : inputs.childCount,
      "detailedProfile"
    );
  }
  if (inputs.fatherAge || inputs.motherAge) {
    push("Parents' ages", [inputs.fatherAge, inputs.motherAge].filter(Boolean).join(" / "), "detailedProfile");
  }
  push("Employer cover", inputs.employerCover, "employerCover");
  push("Health problems", conditionsText(t, inputs.preExistingConditions), "employerCover");
  if (isCouplePlan(inputs)) {
    push("Spouse employer cover", inputs.spouseEmployerCover, "employerCover");
    push("Spouse health problems", conditionsText(t, inputs.spousePreExistingConditions), "employerCover");
  }
  if (inputs.familyStructure === "Parents included") {
    push("Father's health problems", conditionsText(t, inputs.fatherPreExistingConditions), "employerCover");
    push("Mother's health problems", conditionsText(t, inputs.motherPreExistingConditions), "employerCover");
  }
  push("Risk attitude", inputs.riskPosture, "riskPosture");
  push("Travels abroad", inputs.globalTravel, "globalTravel");
  push("Hospital preference", inputs.hospitalPreference, "hospitalPreference");
  push("Recurring expenses", inputs.recurringExpenses, "recurringExpenses");
  return rows;
}

const SectionDivider = ({ label }: { label: string }) => (
  <div className="col-span-full flex items-center gap-3 mt-2">
    <div className="h-px flex-1 bg-[var(--color-border-light)]" />
    <span className="text-xs font-mono uppercase tracking-widest text-[var(--color-text-muted)]">
      {label}
    </span>
    <div className="h-px flex-1 bg-[var(--color-border-light)]" />
  </div>
);

export default function CoverCalculator({
  embedded = false,
  initialInputs,
  initialStepId,
  initialState,
  initialCity,
  authToken,
  customerId,
  partnerCompanies,
  onComplete,
  onProgress,
}: CoverCalculatorProps) {
  const [_, setLocation] = useLocation();
  const { t } = useLanguage();
  const [inputs, setInputs] = useState<Partial<UserInputs>>(initialInputs ?? {});
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});

  // A step id handed in from outside (a restored advisor run, or "review") can
  // name a step this build no longer has. Trusting it blindly white-screens the
  // wizard, so fall back to the normal first step instead.
  const [currentStepId, setCurrentStepId] = useState<StepId>(
    initialStepId && ALL_STEPS.some((step) => step.id === initialStepId)
      ? (initialStepId as StepId)
      : embedded ? "location" : "intro"
  );
  // Which way the step on screen slides in. Set once, as the step changes, so
  // typing or picking on a step never replays it. The first step shown after the
  // landing, and a resumed one, do not slide.
  const [stepMove, setStepMove] = useState({ id: currentStepId, className: "" });
  if (stepMove.id !== currentStepId) {
    const position = (id: StepId) => ALL_STEPS.findIndex((step) => step.id === id);
    setStepMove({
      id: currentStepId,
      className:
        stepMove.id === "intro" ? ""
        : position(currentStepId) > position(stepMove.id) ? "step-next"
        : "step-back",
    });
  }
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const editingFromReview = useRef(false);
  const [selectedState, setSelectedState] = useState(initialState ?? "");
  const [selectedCity, setSelectedCity] = useState(initialCity ?? "");
  const [cityTier, setCityTier] = useState<number | null>(
    initialCity ? getCityTier(initialCity) : null
  );
  const [availableCities, setAvailableCities] = useState<string[]>(
    initialState ? getCitiesForState(initialState) : []
  );
  const skipCityReset = useRef(true);

  const allStates = getAllStates();

  // Load saved progress on mount — consumer flow only. Agent runs are short
  // and the resume prompt would leak consumer progress into the portal.
  useEffect(() => {
    if (embedded) return;
    if (hasUnsavedProgress()) {
      const progress = loadProgress();
      // A saved step id can name a step this build no longer has, because the
      // wizard's steps change between deploys. Restoring it blindly puts
      // currentStepId outside ALL_STEPS, and the step lookup below then hands
      // `undefined` to code that reads `.question` off it, which white-screens
      // the wizard and loses every answer. Verify before trusting it.
      const savedStepExists =
        !!progress && ALL_STEPS.some((step) => step.id === progress.step);
      if (progress && savedStepExists && confirm("You have unsaved progress. Would you like to continue where you left off?")) {
        setInputs(progress.inputs);
        setCurrentStepId(progress.step as StepId);
        if (progress.inputs.cityTier) {
          // Restore location state if available
          const state = progress.inputs.state as string | undefined;
          const city = progress.inputs.city as string | undefined;
          if (state) setSelectedState(state);
          if (city) setSelectedCity(city);
        }
      } else {
        clearProgress();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-save progress (consumer flow only)
  useEffect(() => {
    if (embedded) return;
    if (currentStepId !== "intro" && Object.keys(inputs).length > 0) {
      saveProgress(currentStepId, inputs);
    }
  }, [embedded, currentStepId, inputs]);

  // Agent flow: hand progress to the page, which keeps it in memory only
  // (see lib/agentCalcDraft.ts). Nothing here touches web storage.
  // Skip the mount itself: a prefilled or restored wizard the advisor has not
  // touched yet is not new work, and must not raise a "we kept your answers".
  const progressMounted = useRef(false);
  useEffect(() => {
    if (!progressMounted.current) {
      progressMounted.current = true;
      return;
    }
    if (!embedded || !onProgress) return;
    if (Object.keys(inputs).length === 0) return;
    onProgress({ stepId: currentStepId, inputs, state: selectedState, city: selectedCity });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [embedded, currentStepId, inputs, selectedState, selectedCity]);

  // The agent flow deliberately does NOT autosave: saveProgress() writes the
  // wizard inputs to localStorage (calculator-storage.ts:139), and in the agent
  // flow those inputs describe a *customer* — age, income, dependants, health.
  // rules.md forbids putting that in web storage, so the answer is not to turn
  // autosave on here. Warn before the work is lost instead.
  useEffect(() => {
    if (!embedded) return;
    if (currentStepId === "intro" || Object.keys(inputs).length === 0) return;

    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [embedded, currentStepId, inputs]);

  useEffect(() => {
    setSelectedOption(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [currentStepId]);

  useEffect(() => {
    if (skipCityReset.current) {
      // First run: keep any prefilled city instead of clearing it.
      skipCityReset.current = false;
      if (selectedState) setAvailableCities(getCitiesForState(selectedState));
      return;
    }
    if (selectedState) {
      setAvailableCities(getCitiesForState(selectedState));
      setSelectedCity("");
      setCityTier(null);
    } else {
      setAvailableCities([]);
    }
  }, [selectedState]);

  useEffect(() => {
    if (selectedCity) {
      setCityTier(getCityTier(selectedCity));
    }
  }, [selectedCity]);

  const advanceToNextStep = (updatedInputs: Partial<UserInputs>) => {
    const allIds = ALL_STEPS.map((s) => s.id) as StepId[];
    const currentAllIdx = allIds.indexOf(currentStepId);

    let nextAllIdx = currentAllIdx + 1;
    let nextStepId: StepId | null = null;

    while (nextAllIdx < allIds.length) {
      const candidateId = allIds[nextAllIdx];
      if (shouldShowStep(candidateId, updatedInputs)) {
        nextStepId = candidateId;
        break;
      } else {
        if (candidateId === "hospitalPreference") {
          updatedInputs = { ...updatedInputs, hospitalPreference: "Any good hospital" };
        }
        if (candidateId === "recurringExpenses") {
          updatedInputs = { ...updatedInputs, recurringExpenses: "None" };
        }
        nextAllIdx++;
      }
    }

    setInputs(updatedInputs);

    // Editing a single answer from the review screen: collect anything the
    // change newly requires, then snap back to review instead of re-walking.
    if (editingFromReview.current) {
      const missing = firstUnfilledStep(updatedInputs);
      setCurrentStepId(missing ?? "review");
      if (!missing) editingFromReview.current = false;
      return;
    }

    // "review" is always the last visible step, so normal flow lands there;
    // the actual calculation is triggered by the review screen's button.
    setCurrentStepId(nextStepId ?? "review");
  };

  const editStep = (stepId: StepId) => {
    editingFromReview.current = true;
    setCurrentStepId(stepId);
  };

  const goBack = () => {
    const allIds = ALL_STEPS.map((s) => s.id) as StepId[];
    const currentAllIdx = allIds.indexOf(currentStepId);
    let prevAllIdx = currentAllIdx - 1;

    while (prevAllIdx >= 0) {
      const candidateId = allIds[prevAllIdx];
      if (candidateId === "intro" && embedded) break;
      if (candidateId === "intro" || shouldShowStep(candidateId, inputs)) {
        setCurrentStepId(candidateId);
        return;
      }
      prevAllIdx--;
    }
    if (!embedded) setCurrentStepId("intro");
  };

  const handleOptionSelect = (
    key: keyof UserInputs,
    value: string,
    updatedInputs?: Partial<UserInputs>
  ) => {
    setSelectedOption(value);
    const merged = { ...(updatedInputs ?? inputs), [key]: value };

    // Agents are power users running repeat scenarios — advance immediately.
    // The consumer flow keeps the brief "selected" beat before advancing.
    if (embedded) {
      advanceToNextStep(merged);
      return;
    }
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    advanceTimer.current = setTimeout(() => {
      advanceToNextStep(merged);
    }, 1000);
  };

  const confirmLocation = () => {
    if (!selectedCity || !cityTier) return;
    let tierLabel: CityTier = "Other";
    if (cityTier === 1) tierLabel = "Metro";
    else if (cityTier === 2) tierLabel = "Tier-1";
    else tierLabel = "Tier-2";

    // Persist the chosen state/city so the review step can round-trip them.
    const merged = { ...inputs, cityTier: tierLabel, state: selectedState, city: selectedCity };
    advanceToNextStep(merged);
  };

  const confirmDetailedProfile = () => {
    // Validate age
    const age = inputs.exactAge;
    if (!age) {
      setValidationErrors({ exactAge: t("calc.age_required") });
      return;
    }

    const ageError = getAgeError(age);
    if (ageError) {
      setValidationErrors({ exactAge: ageError });
      return;
    }

    if (!inputs.annualIncome) {
      setValidationErrors({ annualIncome: t("calc.income_required") });
      return;
    }

    if (!childAgesComplete(inputs)) {
      setValidationErrors({ childAges: t("calc.child_ages_required") });
      return;
    }

    setValidationErrors({});
    const ageBand: AgeBand = deriveAgeBand(age);
    const merged = { ...inputs, ageBand };
    advanceToNextStep(merged);
  };

  const finishAnalysis = async (finalInputs: UserInputs) => {
    setIsAnalyzing(true);
    // The spinner replaces the step; if this fails, the step returns without sliding.
    setStepMove((move) => ({ ...move, className: "" }));

    try {
      // Calculate the result. The pause is trust-building theatre for the
      // public funnel; agents running repeat scenarios don't need it.
      if (!embedded) await new Promise((r) => setTimeout(r, 1500));
      const analysis = calculateHealthCover(finalInputs, { partnerCompanies });

      // Segmentation inputs only — age *band*, city tier and family structure.
      // Never exactAge, city, spouseAge or childCount: those identify a household.
      track(MpEvent.CalculatorCompleted, {
        surface: embedded ? "agent" : "public",
        age_band: finalInputs.ageBand,
        city_tier: finalInputs.cityTier,
        family_structure: finalInputs.familyStructure,
        employer_cover: finalInputs.employerCover,
        risk_posture: finalInputs.riskPosture,
        recommended_cover: analysis.coverageBreakdown?.finalOptimal ?? null,
      });

      // Save to backend with retry logic
      setIsSaving(true);
      const saveResult = await saveCalculatorReport(finalInputs, analysis, {
        authToken: authToken ?? undefined,
        customerId: customerId ?? undefined,
      });
      setIsSaving(false);

      if (embedded) {
        setIsAnalyzing(false);
        if (!saveResult.success) {
          showWarning(
            t("calc.not_saved"),
            t("calc.not_saved_desc")
          );
        }
        onComplete?.({
          uuid: saveResult.success ? saveResult.uuid : null,
          inputs: finalInputs,
          result: analysis,
        });
        return;
      }

      if (saveResult.success) {
        // Progress is cleared by the report page once the report has loaded,
        // so a save that cannot be read back keeps the visitor's answers.
        // Set timestamp for success banner on report page
        sessionStorage.setItem("calculator_saved_timestamp", Date.now().toString());
        setIsAnalyzing(false);
        setLocation(`/calculator/report/${saveResult.uuid}`);
      } else {
        // Show error with retry option
        showError(
          t("calc.save_failed"),
          saveResult.error,
          {
            label: t("calc.retry"),
            onClick: () => finishAnalysis(finalInputs),
          }
        );

        // Fallback: still show the report but without UUID
        showWarning(
          t("calc.temporary"),
          t("calc.temporary_desc")
        );

        // Store in sessionStorage as fallback
        sessionStorage.setItem("calculator_result", JSON.stringify(analysis));
        sessionStorage.setItem("calculator_inputs", JSON.stringify(finalInputs));
        setIsAnalyzing(false);
        setLocation("/calculator/report");
      }
    } catch (error) {
      console.error("Analysis error:", error);
      showError(
        t("calc.calc_error"),
        t("calc.calc_error_desc")
      );
      setIsAnalyzing(false);
      setIsSaving(false);
    }
  };

  const visibleStepIds = getVisibleStepIds(inputs).filter((id) => id !== "intro" && id !== "review");
  const currentVisibleIdx = visibleStepIds.indexOf(currentStepId as Exclude<StepId, "intro" | "review">);
  const isIntro = currentStepId === "intro";

  // Never assert here. An unknown id means a crash on the next property read,
  // and starting the person at the top is a far better failure than a blank page.
  const currentStepDef =
    ALL_STEPS.find((s) => s.id === currentStepId) ?? ALL_STEPS[0];
  const stepCopy = getStepCopy(currentStepDef);
  const question = stepCopy.question ? tOr(t, `calc.q_${currentStepDef.id}`, stepCopy.question) : undefined;
  const subtext = stepCopy.subtext ? tOr(t, `calc.s_${currentStepDef.id}`, stepCopy.subtext) : undefined;

  if (isAnalyzing) {
    return (
      <div
        className={cn(
          "w-full flex flex-col items-center justify-center",
          embedded ? "py-24" : "min-h-[60vh] py-24"
        )}
      >
        <div className="animate-spin rounded-full h-16 w-16 border-t-4 border-b-4 border-[var(--color-teal-600)] mb-8" />
        <h2 className="text-2xl font-serif text-[var(--color-navy-900)] animate-pulse mb-2">
          {isSaving ? t("calc.saving_report") : t("calc.calculating")}
        </h2>
        <p className="text-[var(--color-text-secondary)]">
          {isSaving
            ? t("calc.storing")
            : t("calc.checking_costs", { tier: inputs.cityTier ?? "" })}
        </p>
        {isSaving && (
          <p className="text-xs text-[var(--color-text-muted)] mt-4">
            {t("calc.few_seconds")}
          </p>
        )}
      </div>
    );
  }

  /* The consumer landing runs full-bleed section backgrounds, so it cannot
     sit inside the centred max-w-5xl column the wizard steps use. It is
     returned before that wrapper rather than inside it. Never reached in
     `embedded` mode, which opens on "location". */
  if (isIntro) {
    return (
      <CalculatorErrorBoundary>
        <CalculatorLanding onStart={() => setCurrentStepId("location")} />
      </CalculatorErrorBoundary>
    );
  }

  return (
    <CalculatorErrorBoundary>
      <div className="flex w-full flex-col items-center px-6 py-8">
        {!isIntro && currentStepId !== "review" && (
          <div className="mb-8 w-full max-w-2xl">
            <CalculatorProgressDots
              currentStep={currentVisibleIdx + 1}
              totalSteps={visibleStepIds.length}
            />
            <div className="text-center mt-2 text-sm text-[var(--color-text-secondary)]">
              {t("calc.step_of", { step: currentVisibleIdx + 1, total: visibleStepIds.length })}
            </div>
          </div>
        )}

        {/* The intro returns earlier, so every step reaching here is a wizard
            step and takes the same narrow column. */}
        <div
          key={currentStepId}
          className={cn("w-full max-w-2xl", stepMove.className)}
        >
          {currentStepId === "location" ? (
            <div className="bg-white/50 backdrop-blur-sm border border-[var(--color-border-light)] p-8 md:p-12 rounded-3xl shadow-sm space-y-6">
              <div className="text-center">
                <h2 className="text-3xl md:text-4xl font-serif text-[var(--color-navy-900)] mb-3">
                  {question}
                </h2>
                <p className="text-[var(--color-text-secondary)]">
                  {subtext}
                </p>
              </div>

              <div className="space-y-2">
                <Label>{t("calc.state")}</Label>
                <Combobox
                  options={allStates.map((s: string) => ({ value: s, label: s }))}
                  value={selectedState}
                  onValueChange={setSelectedState}
                  placeholder={t("calc.select_state")}
                  searchPlaceholder={t("calc.search_state")}
                  className="bg-white border-[var(--color-border-medium)] h-12"
                />
              </div>

              <div className="space-y-2">
                <Label>{t("calc.city")}</Label>
                <Combobox
                  options={availableCities.map((c: string) => ({ value: c, label: c }))}
                  value={selectedCity}
                  onValueChange={setSelectedCity}
                  placeholder={selectedState ? t("calc.select_city") : t("calc.select_state_first")}
                  searchPlaceholder={t("calc.search_city")}
                  className={cn(
                    "bg-white border-[var(--color-border-medium)] h-12",
                    !selectedState && "opacity-50 pointer-events-none"
                  )}
                />
                {cityTier && (
                  <div className="flex items-center gap-2 mt-2 text-xs font-mono uppercase tracking-widest text-[var(--color-teal-600)]">
                    <MapPin className="w-3 h-3" />
                    {getTierDescription(cityTier as any)}
                  </div>
                )}
              </div>

              <div className="flex justify-center gap-4 pt-2">
                {!embedded && (
                  <Button
                    variant="ghost"
                    className="text-[var(--color-text-muted)] hover:text-[var(--color-navy-900)]"
                    onClick={goBack}
                  >
                    {t("calc.back")}
                  </Button>
                )}
                <Button
                  disabled={!selectedCity}
                  className={cn(
                    "bg-[var(--color-cta)] text-white px-8",
                    !selectedCity && "opacity-50"
                  )}
                  onClick={confirmLocation}
                >
                  {t("calc.next")}
                </Button>
              </div>
            </div>

          ) : currentStepId === "detailedProfile" ? (
            <div className="bg-white/50 backdrop-blur-sm border border-[var(--color-border-light)] p-8 md:p-12 rounded-3xl shadow-sm">
              <h2 className="text-3xl md:text-4xl font-serif text-[var(--color-navy-900)] mb-3 text-center">
                {question}
              </h2>
              <p className="text-center text-[var(--color-text-secondary)] mb-8">
                {t("calc.help_precise")}
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <SectionDivider label={t("calc.your_details")} />

                <div className="space-y-2">
                  <Label>{t("calc.your_age")}</Label>
                  <Input
                    type="number"
                    placeholder="e.g. 30"
                    className={cn(
                      "bg-white h-12",
                      validationErrors.exactAge && "border-red-500"
                    )}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      const value = sanitizeIntegerInput(e.target.value);
                      setInputs({ ...inputs, exactAge: value });
                      if (value) {
                        const error = getAgeError(value);
                        if (error) {
                          setValidationErrors({ ...validationErrors, exactAge: error });
                        } else {
                          const { exactAge, ...rest } = validationErrors;
                          setValidationErrors(rest);
                        }
                      }
                    }}
                    value={inputs.exactAge || ""}
                    min={18}
                    max={75}
                  />
                  {validationErrors.exactAge && (
                    <div className="flex items-center gap-1 text-red-600 text-xs mt-1">
                      <AlertCircle className="w-3 h-3" />
                      {validationErrors.exactAge}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <Label>{t("calc.your_gender")}</Label>
                  <Select
                    onValueChange={(v: "Male" | "Female") =>
                      setInputs({ ...inputs, gender: v })
                    }
                    defaultValue={inputs.gender}
                  >
                    <SelectTrigger className="bg-white h-12">
                      <SelectValue placeholder={t("calc.select_gender")} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Male">{t("calc.opt_male")}</SelectItem>
                      <SelectItem value="Female">{t("calc.opt_female")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2 md:col-span-2">
                  <Label>{t("calc.family_income")}</Label>
                  <Select
                    onValueChange={(v: string) =>
                      setInputs({ ...inputs, annualIncome: v })
                    }
                    defaultValue={inputs.annualIncome}
                  >
                    <SelectTrigger className="bg-white h-12">
                      <SelectValue placeholder={t("calc.annual_income")} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="< 5L">{t("calc.opt_5l")}</SelectItem>
                      <SelectItem value="5-10L">{t("calc.opt_5_10l")}</SelectItem>
                      <SelectItem value="10-20L">{t("calc.opt_10_20l")}</SelectItem>
                      <SelectItem value="20L+">{t("calc.opt_20l")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {(inputs.familyStructure === "Couple" ||
                  inputs.familyStructure === "Couple + kids") && (
                  <>
                    <SectionDivider label={t("calc.spouse_details")} />

                    <div className="space-y-2">
                      <Label>{t("calc.spouse_age")}</Label>
                      <Input
                        type="number"
                        placeholder="e.g. 28"
                        className="bg-white h-12"
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                          setInputs({
                            ...inputs,
                            spouseAge: parseInt(e.target.value) || undefined,
                          })
                        }
                        defaultValue={inputs.spouseAge}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label>{t("calc.spouse_income")}</Label>
                      <Select
                        onValueChange={(v: string) =>
                          setInputs({ ...inputs, spouseIncome: v })
                        }
                        defaultValue={inputs.spouseIncome}
                      >
                        <SelectTrigger className="bg-white h-12">
                          <SelectValue placeholder={t("calc.spouse_income")} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="None">{t("calc.none_homemaker")}</SelectItem>
                          <SelectItem value="< 5L">{t("calc.opt_5l")}</SelectItem>
                          <SelectItem value="5-10L">{t("calc.opt_5_10l")}</SelectItem>
                          <SelectItem value="10L+">{t("calc.opt_10l")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                  </>
                )}

                {inputs.familyStructure === "Couple + kids" && (
                  <>
                    <SectionDivider label={t("calc.children")} />
                    <div className="space-y-2 md:col-span-2">
                      <Label>{t("calc.num_children")}</Label>
                      <Select
                        onValueChange={(v: string) =>
                          setInputs({ ...inputs, childCount: parseInt(v) })
                        }
                        defaultValue={inputs.childCount?.toString()}
                      >
                        <SelectTrigger className="bg-white h-12">
                          <SelectValue placeholder={t("calc.count")} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="1">{t("calc.child_1")}</SelectItem>
                          <SelectItem value="2">{t("calc.child_2")}</SelectItem>
                          <SelectItem value="3">{t("calc.child_3")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {Array.from({ length: inputs.childCount ?? 0 }, (_, i) => {
                      const age = inputs.childAges?.[i];
                      const over = typeof age === "number" && age > CALCULATOR_CONFIG.dependentChildMaxAge;
                      return (
                        <div key={i} className="space-y-2 md:col-span-2">
                          <Label htmlFor={`child-age-${i}`}>{t("calc.child_age", { n: i + 1 })}</Label>
                          <Input
                            id={`child-age-${i}`}
                            type="number"
                            inputMode="numeric"
                            placeholder="e.g. 12"
                            min={0}
                            max={60}
                            className={cn("bg-white h-12 md:w-1/2", over && "border-amber-500")}
                            value={age ?? ""}
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                              // Ages beyond childCount are left in place: lowering the
                              // count and raising it again should not lose them. The
                              // engine reads only the first childCount.
                              const next = [...(inputs.childAges ?? [])];
                              next[i] = sanitizeIntegerInput(e.target.value) as number;
                              setInputs({ ...inputs, childAges: next });
                            }}
                          />
                          {over && (
                            <div role="note" className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
                              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" aria-hidden="true" />
                              <div>
                                <div className="font-semibold text-amber-900">
                                  {t("calc.child_over_title", { age: CALCULATOR_CONFIG.dependentChildMaxAge })}
                                </div>
                                <div className="mt-1 text-sm leading-relaxed text-[var(--color-text-secondary)]">
                                  {t("calc.child_over_body")}
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {validationErrors.childAges && (
                      <div className="md:col-span-2 flex items-center gap-1 text-red-600 text-xs">
                        <AlertCircle className="w-3 h-3" />
                        {validationErrors.childAges}
                      </div>
                    )}
                  </>
                )}

                {inputs.familyStructure === "Parents included" && (
                  <>
                    <SectionDivider label={t("calc.parents")} />

                    <div className="space-y-2">
                      <Label>{t("calc.father_age")}</Label>
                      <Input
                        type="number"
                        placeholder="e.g. 65"
                        className="bg-white h-12"
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                          setInputs({
                            ...inputs,
                            fatherAge: parseInt(e.target.value) || undefined,
                          })
                        }
                        defaultValue={inputs.fatherAge}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label>{t("calc.mother_age")}</Label>
                      <Input
                        type="number"
                        placeholder="e.g. 60"
                        className="bg-white h-12"
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                          setInputs({
                            ...inputs,
                            motherAge: parseInt(e.target.value) || undefined,
                          })
                        }
                        defaultValue={inputs.motherAge}
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="flex justify-center gap-4 mt-8">
                <Button
                  variant="ghost"
                  onClick={goBack}
                  className="text-[var(--color-text-muted)] hover:text-[var(--color-navy-900)]"
                >
                  {t("calc.back")}
                </Button>
                <Button
                  className="bg-[var(--color-cta)] text-white px-8"
                  disabled={!inputs.exactAge || !inputs.annualIncome || !childAgesComplete(inputs)}
                  onClick={confirmDetailedProfile}
                >
                  {t("calc.next")}
                </Button>
              </div>
            </div>

          ) : currentStepId === "employerCover" ? (
            <div className="bg-white/50 backdrop-blur-sm border border-[var(--color-border-light)] p-8 md:p-12 rounded-3xl shadow-sm">
              <h2 className="text-3xl md:text-4xl font-serif text-[var(--color-navy-900)] mb-3 text-center">
                {question}
              </h2>
              {subtext && (
                <p className="text-center text-[var(--color-text-secondary)] mb-8">{subtext}</p>
              )}

              <div className={cn("grid grid-cols-1 gap-5", historyMembers(inputs).length > 1 && "md:grid-cols-2")}>
                {historyMembers(inputs).map((m) => (
                  <div key={m.key} className="space-y-6 rounded-2xl border border-[var(--color-border-light)] bg-white p-5 md:p-6">
                    <h3 className="font-serif text-2xl text-[var(--color-navy-900)]">
                      {t(m.titleKey)}
                      {m.age ? (
                        <span className="ml-2 font-sans text-base text-[var(--color-text-muted)]">{t("calc.age_n", { n: m.age })}</span>
                      ) : null}
                    </h3>

                    {m.employerKey && (
                      <fieldset>
                        <legend className="mb-3 text-base font-semibold text-[var(--color-navy-900)]">{t("calc.hh_employer")}</legend>
                        <div className="flex flex-wrap gap-2">
                          {EMPLOYER_OPTIONS.map((o) => (
                            <ChoiceChip
                              key={o.value}
                              selected={inputs[m.employerKey!] === o.value}
                              onClick={() => setInputs({ ...inputs, [m.employerKey!]: o.value })}
                            >
                              {t(o.key)}
                            </ChoiceChip>
                          ))}
                        </div>
                      </fieldset>
                    )}

                    <fieldset>
                      <legend className="text-base font-semibold text-[var(--color-navy-900)]">{t("calc.hh_conditions")}</legend>
                      <p className="mb-3 text-sm text-[var(--color-text-muted)]">{t("calc.hh_pick_all")}</p>
                      <div className="flex flex-wrap gap-2">
                        {CONDITION_OPTIONS.map((c) => (
                          <ChoiceChip
                            key={c}
                            selected={(inputs[m.conditionsKey] ?? []).includes(c)}
                            onClick={() =>
                              setInputs({ ...inputs, [m.conditionsKey]: toggleCondition(inputs[m.conditionsKey], c) })
                            }
                          >
                            {t(`calc.cond_${c}`)}
                          </ChoiceChip>
                        ))}
                      </div>
                    </fieldset>
                  </div>
                ))}
              </div>

              <div className="flex justify-center gap-4 mt-8">
                <Button
                  variant="ghost"
                  onClick={goBack}
                  className="text-[var(--color-text-muted)] hover:text-[var(--color-navy-900)]"
                >
                  {t("calc.back")}
                </Button>
                <Button
                  className="bg-[var(--color-cta)] text-white px-8"
                  disabled={!historyComplete(inputs)}
                  onClick={() => advanceToNextStep(inputs)}
                >
                  {t("calc.next")}
                </Button>
              </div>
            </div>

          ) : currentStepId === "review" ? (
            <div className="bg-white/50 backdrop-blur-sm border border-[var(--color-border-light)] p-8 md:p-12 rounded-3xl shadow-sm">
              <div className="text-center mb-8">
                <h2 className="text-3xl md:text-4xl font-serif text-[var(--color-navy-900)] mb-3">{question}</h2>
                <p className="text-[var(--color-text-secondary)]">{subtext}</p>
              </div>

              <div className="divide-y divide-[var(--color-border-light)] rounded-2xl border border-[var(--color-border-light)] bg-white overflow-hidden">
                {buildReviewRows(inputs, t).map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <div className="min-w-0">
                      <div className="text-xs font-mono uppercase tracking-widest text-[var(--color-text-muted)]">{tOr(t, `calc.rev_${calcSlug(row.label)}`, row.label)}</div>
                      <div className="text-sm font-semibold text-[var(--color-navy-900)] truncate">{optText(t, row.value)}</div>
                    </div>
                    <button
                      onClick={() => editStep(row.stepId)}
                      className="shrink-0 text-xs font-semibold text-[var(--color-teal-600)] hover:underline"
                    >
                      {t("calc.edit")}
                    </button>
                  </div>
                ))}
              </div>

              <p className="mt-6 text-xs text-[var(--color-text-muted)] text-center leading-relaxed">
                {t("calc.disclaimer")}
              </p>

              <div className="flex justify-center gap-4 mt-4">
                <Button
                  variant="ghost"
                  onClick={goBack}
                  className="text-[var(--color-text-muted)] hover:text-[var(--color-navy-900)]"
                >
                  {t("calc.back")}
                </Button>
                <Button
                  className="bg-[var(--color-cta)] text-white px-8"
                  onClick={() => finishAnalysis(inputs as UserInputs)}
                >
                  {embedded ? t("calc.calculate_need") : t("calc.see_plan")}
                </Button>
              </div>
            </div>

          ) : (
            <div className="bg-white/50 backdrop-blur-sm border border-[var(--color-border-light)] p-8 md:p-12 rounded-3xl shadow-sm">
              <h2 className="text-3xl md:text-4xl font-serif text-[var(--color-navy-900)] mb-3 text-center">
                {question}
              </h2>
              {subtext && (
                <p className="text-center text-[var(--color-text-secondary)] mb-8">
                  {subtext}
                </p>
              )}
              {(currentStepDef as any).description && (
                <p className="text-center text-[var(--color-text-secondary)] mb-8">
                  {tOr(t, `calc.d_${currentStepDef.id}`, (currentStepDef as any).description)}
                </p>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-8">
                {(currentStepDef as any).options?.map((opt: any, idx: number) => {
                  const isObj = typeof opt === "object";
                  const label = isObj ? opt.label : opt;
                  const sub = isObj ? opt.sub : undefined;

                  return (
                    <OptionCard
                      key={idx}
                      label={optText(t, label)}
                      subLabel={sub ? tOr(t, `calc.opt_${calcSlug(label)}_sub`, sub) : undefined}
                      selected={selectedOption === label}
                      onClick={() =>
                        handleOptionSelect(
                          currentStepId as keyof UserInputs,
                          label
                        )
                      }
                    />
                  );
                })}
              </div>

              <div className="mt-8 flex justify-center">
                <Button
                  variant="ghost"
                  className="text-[var(--color-text-muted)] hover:text-[var(--color-navy-900)]"
                  onClick={goBack}
                >
                  {t("calc.back")}
                </Button>
              </div>
            </div>
          )}

        </div>
      </div>
    </CalculatorErrorBoundary>
  );
}
