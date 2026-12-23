"use client";

import { analysisLines, quotedLine } from "@anatole/shared/portfolio";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  BriefcaseBusiness,
  Check,
  CircleHelp,
  Database,
  LockKeyhole,
  RefreshCw,
  Send,
  Sparkles,
  Target,
  WalletCards,
} from "@/components/layout/AppIcons";
import {
  Component,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { askAnatole, getAdvisorPlan } from "@/lib/api";
import type {
  AdvisorGoalType,
  AdvisorLevel,
  AdvisorPlan,
  AdvisorProfile,
  AssistantResponse,
  PortfolioPositionInput,
} from "@/lib/types";

import { WORKSPACE_SYNC_EVENT } from "@/lib/workspace-sync";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { useAdviceCopy } from "./AdviceCopy";
import { localeFor, pick, type AnatoleLanguage } from "@/lib/i18n";
import { debtProjection } from "@/lib/conseil12-math";
import type { ShoppingCategoryId } from "@/lib/shopping";

import "./Workspace.css";
import "./Conseil.css";

const PORTFOLIO_KEY = "anatole:portfolio:v1";
const ADVISOR_PROFILE_KEY = "anatole:advisor-profile:v1";
const ADVICE_SPACE_KEY = "anatole:conseil-space:v1";
const ADVICE_MODE_KEY = "anatole:conseil-mode:v1";

type AdviceSpace = "today" | "projects" | "shop" | "dossier";

const ADVICE_SPACES: Array<{ id: AdviceSpace; fr: string; en: string }> = [
  { id: "today", fr: "Aujourd’hui", en: "Today" },
  { id: "projects", fr: "Mes projets", en: "My projects" },
  { id: "shop", fr: "Magasiner", en: "Shop" },
  { id: "dossier", fr: "Mon dossier", en: "My file" },
];

function ConseilModuleLoading() {
  const { preferences } = usePreferences();
  const language = preferences.language;
  return <div className="anatole-conseil-loading" role="status">{pick(language, "Chargement de cet espace…", "Loading this space…")}</div>;
}

class ConseilModuleBoundary extends Component<
  { children: ReactNode; language: AnatoleLanguage },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="anatole-conseil-moduleError" role="alert">
      <strong>{pick(this.props.language, "Cet espace ne s’est pas chargé.", "This space did not load.")}</strong>
      <button type="button" onClick={() => window.location.reload()}>{pick(this.props.language, "Réessayer", "Retry")}</button>
    </div>;
  }
}

const AdvisorCommandCenter = dynamic(
  () => import("@/components/workspace/AdvisorCommandCenter").then((module) => module.AdvisorCommandCenter),
  { ssr: false, loading: () => <ConseilModuleLoading /> },
);
const AdvisorV4Layer = dynamic(
  () => import("@/components/workspace/AdvisorV4Layer").then((module) => module.AdvisorV4Layer),
  { ssr: false, loading: () => <ConseilModuleLoading /> },
);
const AdvisorV8Layer = dynamic(
  () => import("@/components/workspace/AdvisorV8Layer").then((module) => module.AdvisorV8Layer),
  { ssr: false, loading: () => <ConseilModuleLoading /> },
);
const AdvisorV9Layer = dynamic(
  () => import("@/components/workspace/AdvisorV9Layer").then((module) => module.AdvisorV9Layer),
  { ssr: false, loading: () => <ConseilModuleLoading /> },
);
const ShoppingClient = dynamic(
  () => import("@/components/workspace/ShoppingClient").then((module) => module.ShoppingClient),
  { ssr: false, loading: () => <ConseilModuleLoading /> },
);

const EMPTY_PROFILE: AdvisorProfile = {
  currency: "CAD",
  goal_type: null,
  goal_name: null,
  horizon_years: null,
  target_amount: null,
  current_savings: null,
  monthly_contribution: null,
  essential_monthly_expenses: null,
  liquid_reserve: null,
  high_interest_debt: null,
  income_stability: null,
  liquidity_need: null,
  loss_comfort: null,
  experience: null,
};

type Message = {
  id: string;
  role: "user" | "assistant";
  text: string;
  response?: AssistantResponse;
  createdAt: number;
};

function messageTimestamp(): number {
  return Date.now();
}

type NumericProfileKey =
  | "horizon_years"
  | "target_amount"
  | "current_savings"
  | "monthly_contribution"
  | "essential_monthly_expenses"
  | "liquid_reserve";

type StepNumber = 1 | 2 | 3 | 4;

const STEPS: Array<{
  number: StepNumber;
  label: string;
  description: string;
}> = [
  { number: 1, label: "Ton objectif", description: "Ce que tu veux accomplir" },
  { number: 2, label: "Ta base", description: "Ta marge financière" },
  { number: 3, label: "Ton confort", description: "Ta relation au risque" },
  { number: 4, label: "Ton plan", description: "Ce que les données montrent" },
];

const STARTERS = [
  "Explique-moi mon plan simplement",
  "Que dois-je surveiller en priorité ?",
  "Montre-moi l’effet d’une baisse de 20 %",
  "Pourquoi mon score n’est-il pas plus élevé ?",
];

const GOALS: Array<{
  value: AdvisorGoalType;
  label: string;
  detail: string;
}> = [
  { value: "retirement", label: "Préparer ma retraite", detail: "Construire un capital sur plusieurs années" },
  { value: "home", label: "Acheter une propriété", detail: "Préparer une mise de fonds ou un achat" },
  { value: "education", label: "Financer des études", detail: "Prévoir des dépenses de formation" },
  { value: "reserve", label: "Créer une réserve", detail: "Renforcer ma sécurité financière" },
  { value: "wealth", label: "Faire croître mon capital", detail: "Suivre un objectif de long terme" },
  { value: "flexible", label: "Autre projet", detail: "Définir un objectif personnalisé" },
];

const INCOME_CHOICES: Array<{
  value: AdvisorLevel;
  label: string;
  detail: string;
}> = [
  { value: "low", label: "Irréguliers", detail: "Mes revenus changent beaucoup ou sont incertains" },
  { value: "medium", label: "Assez réguliers", detail: "Ils sont prévisibles avec quelques variations" },
  { value: "high", label: "Très réguliers", detail: "Je peux compter sur des revenus stables" },
];

const LIQUIDITY_CHOICES: Array<{
  value: AdvisorLevel;
  label: string;
  detail: string;
}> = [
  { value: "low", label: "Pas bientôt", detail: "Cet argent peut rester disponible à long terme" },
  { value: "medium", label: "Peut-être", detail: "Une partie pourrait servir dans quelques années" },
  { value: "high", label: "Oui, bientôt", detail: "Je pourrais devoir utiliser cet argent rapidement" },
];

const LOSS_CHOICES: Array<{
  value: AdvisorLevel;
  label: string;
  detail: string;
}> = [
  { value: "low", label: "Très inconfortable", detail: "Une baisse importante me pousserait à réagir vite" },
  { value: "medium", label: "Inconfortable mais calme", detail: "Je pourrais suivre un plan malgré la baisse" },
  { value: "high", label: "À l’aise avec les variations", detail: "Je peux accepter de fortes fluctuations temporaires" },
];

const EXPERIENCE_CHOICES: Array<{
  value: Exclude<AdvisorProfile["experience"], null>;
  label: string;
  detail: string;
}> = [
  { value: "beginner", label: "Je débute", detail: "Je veux des explications simples" },
  { value: "intermediate", label: "Je connais les bases", detail: "Je comprends les notions principales" },
  { value: "advanced", label: "Je suis expérimenté", detail: "Je suis à l’aise avec l’analyse du risque" },
];

function loadPortfolio(): PortfolioPositionInput[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PORTFOLIO_KEY);
    const parsed = raw ? (JSON.parse(raw) as PortfolioPositionInput[]) : [];
    return Array.isArray(parsed) ? analysisLines(parsed.filter(quotedLine)) : [];
  } catch {
    return [];
  }
}

function loadProfile(): AdvisorProfile {
  if (typeof window === "undefined") return EMPTY_PROFILE;
  try {
    const raw = window.localStorage.getItem(ADVISOR_PROFILE_KEY);
    if (!raw) return EMPTY_PROFILE;
    const parsed = JSON.parse(raw) as Partial<AdvisorProfile>;
    return { ...EMPTY_PROFILE, ...parsed };
  } catch {
    return EMPTY_PROFILE;
  }
}

function toneClass(tone: string): string {
  if (tone === "positive") return "anatole-ws_positive__";
  if (tone === "negative") return "anatole-ws_negative__";
  if (tone === "info") return "anatole-ws_info__";
  return "";
}

function formatMoney(value: number | null, currency: string, language: AnatoleLanguage): string {
  if (value === null || !Number.isFinite(value)) return pick(language, "Non calculé", "Not calculated");
  return new Intl.NumberFormat(localeFor(language), {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(value);
}

function capacityLabel(value: AdvisorPlan["capacity_profile"] | undefined, language: AnatoleLanguage): string {
  if (value === "Dynamique") return pick(language, "Bonne marge face aux variations", "Strong capacity for fluctuations");
  if (value === "Équilibrée") return pick(language, "Marge moyenne face aux variations", "Moderate capacity for fluctuations");
  if (value === "Prudente") return pick(language, "Marge limitée face aux variations", "Limited capacity for fluctuations");
  return pick(language, "À déterminer", "To be determined");
}

const ASSISTANT_EN: Record<string, string> = {
  "Ton objectif": "Your goal", "Ce que tu veux accomplir": "What you want to achieve",
  "Ta base": "Your foundation", "Ta marge financière": "Your financial capacity",
  "Ton confort": "Your comfort", "Ta relation au risque": "Your relationship with risk",
  "Ton plan": "Your plan", "Ce que les données montrent": "What the data shows",
  "Préparer ma retraite": "Prepare for retirement", "Construire un capital sur plusieurs années": "Build capital over several years",
  "Acheter une propriété": "Buy a home", "Préparer une mise de fonds ou un achat": "Prepare a down payment or purchase",
  "Financer des études": "Fund education", "Prévoir des dépenses de formation": "Plan for education expenses",
  "Créer une réserve": "Build a reserve", "Renforcer ma sécurité financière": "Strengthen financial security",
  "Faire croître mon capital": "Grow my capital", "Suivre un objectif de long terme": "Track a long-term goal",
  "Autre projet": "Another project", "Définir un objectif personnalisé": "Define a custom goal",
  "Irréguliers": "Irregular", "Mes revenus changent beaucoup ou sont incertains": "My income changes substantially or is uncertain",
  "Assez réguliers": "Fairly regular", "Ils sont prévisibles avec quelques variations": "It is predictable with some variation",
  "Très réguliers": "Very regular", "Je peux compter sur des revenus stables": "I can rely on stable income",
  "Pas bientôt": "Not soon", "Cet argent peut rester disponible à long terme": "This money can remain available for the long term",
  "Peut-être": "Possibly", "Une partie pourrait servir dans quelques années": "Part of it may be needed in a few years",
  "Oui, bientôt": "Yes, soon", "Je pourrais devoir utiliser cet argent rapidement": "I may need to use this money soon",
  "Très inconfortable": "Very uncomfortable", "Une baisse importante me pousserait à réagir vite": "A large decline would make me react quickly",
  "Inconfortable mais calme": "Uncomfortable but calm", "Je pourrais suivre un plan malgré la baisse": "I could follow a plan despite the decline",
  "À l’aise avec les variations": "Comfortable with fluctuations", "Je peux accepter de fortes fluctuations temporaires": "I can accept large temporary fluctuations",
  "Je débute": "I am a beginner", "Je veux des explications simples": "I want simple explanations",
  "Je connais les bases": "I know the basics", "Je comprends les notions principales": "I understand the main concepts",
  "Je suis expérimenté": "I am experienced", "Je suis à l’aise avec l’analyse du risque": "I am comfortable with risk analysis",
};

function advisorText(value: string, language: AnatoleLanguage): string {
  return pick(language, value, ASSISTANT_EN[value] ?? value);
}

const DEBT_SCENARIOS_KEY = "anatole:conseil-debt-scenarios:v1";
function ConseilDebtPrepayment({ language, currency }: { language: AnatoleLanguage; currency: string }) {
  const [principal, setPrincipal] = useState<number | null>(null);
  const [rate, setRate] = useState<number | null>(null);
  const [payment, setPayment] = useState<number | null>(null);
  const [early, setEarly] = useState(0);
  const [saved, setSaved] = useState<number[]>(() => {
    if (typeof window === "undefined") return [];
    try { const value: unknown = JSON.parse(window.localStorage.getItem(DEBT_SCENARIOS_KEY) ?? "[]");
      return Array.isArray(value) ? value.filter((item): item is number => Number.isFinite(item) && item >= 0).slice(-5) : []; }
    catch { return []; }
  });
  const baseline = principal !== null && rate !== null && payment !== null ? debtProjection(principal, rate, payment) : null;
  const alternative = principal !== null && rate !== null && payment !== null ? debtProjection(principal, rate, payment, early) : null;
  const valid = baseline?.remaining === 0 && alternative?.remaining === 0;
  const parse = (value: string, max: number) => value !== "" && Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= max ? Number(value) : null;
  return <div className="conseil-debt" data-testid="conseil-debt-simulator">
    <div className="conseil-debt-fields">
      <label>{pick(language, "Solde de la dette", "Debt balance")}<input type="number" min="0" value={principal ?? ""} onChange={(e) => setPrincipal(parse(e.target.value, 100_000_000))} /></label>
      <label>{pick(language, "Taux annuel déclaré (%)", "Stated annual rate (%)")}<input type="number" min="0" max="100" step="0.1" value={rate ?? ""} onChange={(e) => setRate(parse(e.target.value, 100))} /></label>
      <label>{pick(language, "Paiement mensuel", "Monthly payment")}<input type="number" min="0" value={payment ?? ""} onChange={(e) => setPayment(parse(e.target.value, 100_000_000))} /></label>
      <label>{pick(language, "Remboursement anticipé unique", "One-time prepayment")}<input type="number" min="0" value={early} onChange={(e) => setEarly(parse(e.target.value, 100_000_000) ?? 0)} /></label>
    </div>
    {valid && baseline && alternative ? <div className="conseil-debt-result" data-testid="conseil-debt-result">
      <strong>{pick(language, "Intérêts évités estimés", "Estimated interest avoided")} : {formatMoney(Math.max(0, baseline.interest - alternative.interest), currency, language)}</strong>
      <span>{pick(language, "Durée sans / avec remboursement", "Months without / with prepayment")} : {baseline.months} / {alternative.months}</span>
      <small>{pick(language, "Taux et paiement constants ; frais et pénalités exclus. Vérifiez votre contrat.", "Constant rate and payment; fees and penalties excluded. Check your contract.")}</small>
    </div> : <p role="status">{pick(language, "Indiquez le solde, le taux et un paiement qui rembourse la dette. Aucune valeur n’est supposée.", "Enter the balance, rate and a payment that repays the debt. No value is assumed.")}</p>}
    <button type="button" disabled={!valid} onClick={() => { const next = [...saved, early].slice(-5); setSaved(next); window.localStorage.setItem(DEBT_SCENARIOS_KEY, JSON.stringify(next)); }}>{pick(language, "Conserver ce remboursement", "Save this prepayment")}</button>
    {saved.length ? <div className="conseil-debt-saved">{pick(language, "Remboursements conservés", "Saved prepayments")} : {saved.map((amount, index) => <button key={`${index}-${amount}`} type="button" onClick={() => setEarly(amount)}>{formatMoney(amount, currency, language)}</button>)}</div> : null}
  </div>;
}

function priorityCopy(priority: AdvisorPlan["priorities"][number], language: AnatoleLanguage) {
  if (language === "fr") return priority;
  const copies: Record<string, { title: string; detail: string; action: string }> = {
    profile: { title: "Complete the decision framework", detail: "Missing goals, horizon, or constraints limit the assessment.", action: "Complete the remaining profile fields." },
    debt_status: { title: "Clarify debt constraints", detail: "The profile does not yet indicate whether high-cost debt exists.", action: "Complete this field to avoid overstating available risk capacity." },
    debt: { title: "Isolate expensive-debt constraints", detail: "High-interest debt can reduce the capacity to absorb a market decline.", action: "Review its cost and schedule before increasing risk exposure." },
    reserve: { title: "Strengthen liquidity capacity", detail: "The declared reserve or essential expenses require review.", action: "Separate short-term capital from long-term capital." },
    contribution: { title: "Define a contribution schedule", detail: "The plan has no recurring contribution declared.", action: "Test several monthly amounts in the scenarios without selecting a product." },
    concentration: { title: "Review concentration", detail: "A small number of positions represent a large share of the portfolio.", action: "Evaluate adverse scenarios before any hypothetical change." },
    portfolio_risk: { title: "Document the risk budget", detail: "Observed portfolio risk should be compared with horizon and liquidity.", action: "Compare observed risk with stated capacity and comfort." },
    review: { title: "Maintain a review discipline", detail: "No priority constraint is detected in the declared information.", action: "Schedule periodic reviews of goals, concentration, and gaps." },
  };
  return { ...priority, ...(copies[priority.key] ?? { title: "Review this planning priority", detail: "This item affects the current plan.", action: "Review the underlying inputs before making a decision." }) };
}

function dimensionCopy(dimension: AdvisorPlan["risk_dimensions"][number], language: AnatoleLanguage) {
  if (language === "fr") return dimension;
  const copies: Record<string, { label: string; detail: string }> = {
    horizon: { label: "Horizon", detail: "The time horizon affects the capacity to recover from fluctuations." },
    income_stability: { label: "Income stability", detail: "Stable liquidity increases the capacity to navigate an adverse period." },
    liquidity: { label: "Liquidity need", detail: "Short-term funds should remain separate from capital exposed to markets." },
    loss_comfort: { label: "Comfort with declines", detail: "This reflects stated comfort and does not replace actual financial capacity." },
  };
  const value = ({ "À compléter": "To complete", Faible: "Low", Moyenne: "Medium", Moyen: "Medium", Élevée: "High", Élevé: "High" } as Record<string, string>)[dimension.value] ?? dimension.value.replace("ans", "years").replace("an", "year");
  return { ...dimension, value, ...(copies[dimension.key] ?? {}) };
}

function riskLevelLabel(value: string | null | undefined, language: AnatoleLanguage): string | null {
  if (!value) return null;
  if (language === "fr") return value;
  return ({ Faible: "Low", Modéré: "Moderate", Élevé: "High", "Très élevé": "Very high" } as Record<string, string>)[value] ?? value;
}

function priorityClass(level: "low" | "medium" | "high"): string {
  if (level === "high") return "anatole-ws_priorityHigh__";
  if (level === "medium") return "anatole-ws_priorityMedium__";
  return "anatole-ws_priorityLow__";
}

export function AssistantClient() {
  const { preferences } = usePreferences();
  const language = preferences.language;
  const copy = useAdviceCopy("AssistantClient", language);
  const searchParams = useSearchParams();
  const contextSymbol = searchParams.get("symbol")?.toUpperCase() ?? undefined;
  const [portfolio, setPortfolio] = useState<PortfolioPositionInput[]>([]);
  const [profile, setProfile] = useState<AdvisorProfile>(EMPTY_PROFILE);
  const [plan, setPlan] = useState<AdvisorPlan | null>(null);
  const [step, setStep] = useState<StepNumber>(1);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [planLoading, setPlanLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [journeyMode, setJourneyMode] = useState(true);
  const [space, setSpace] = useState<AdviceSpace>("today");
  const [mode, setMode] = useState<"simple" | "explorer">("simple");
  const [scenarioKind, setScenarioKind] = useState<"savings" | "home" | "debt" | "wealth">("savings");
  const [shoppingCategory, setShoppingCategory] = useState<ShoppingCategoryId | null>(null);
  const [shopRequest, setShopRequest] = useState<{ id: number; category: ShoppingCategoryId; prefill?: { mortgage_stage?: string } } | null>(null);
  const shopRequestId = useRef(0);
  const [legacyConsent, setLegacyConsent] = useState(false);
  const [showContextAssistant, setShowContextAssistant] = useState(false);
  const [visitedSpaces, setVisitedSpaces] = useState<Set<AdviceSpace>>(() => new Set(["today"]));
  const [advancedOpen, setAdvancedOpen] = useState({ v9: false, v4: false, v8: false });
  const scrollRef = useRef<HTMLDivElement>(null);
  const spaceScroll = useRef<Record<AdviceSpace, number>>({ today: 0, projects: 0, shop: 0, dossier: 0 });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const loadedProfile = loadProfile();
      setPortfolio(loadPortfolio());
      setProfile(loadedProfile);
      const established =
        loadedProfile.goal_type !== null &&
        loadedProfile.target_amount !== null &&
        loadedProfile.horizon_years !== null &&
        loadedProfile.current_savings !== null;
      setJourneyMode(!established);
      const savedSpace = window.sessionStorage.getItem(ADVICE_SPACE_KEY);
      if (window.localStorage.getItem(ADVICE_MODE_KEY) === "explorer") setMode("explorer");
      const savedScenario = window.sessionStorage.getItem("anatole:conseil-scenario:v1");
      if (savedScenario === "home" || savedScenario === "savings" || savedScenario === "debt" || savedScenario === "wealth") setScenarioKind(savedScenario);
      else if (loadedProfile.goal_type === "home") setScenarioKind("home");
      if (ADVICE_SPACES.some((item) => item.id === savedSpace)) {
        const restored = savedSpace as AdviceSpace;
        setSpace(restored);
        setVisitedSpaces((current) => new Set([...current, restored]));
      }
      setHydrated(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const applySyncedPlan = () => {
      setPortfolio(loadPortfolio());
      setProfile(loadProfile());
    };
    window.addEventListener(WORKSPACE_SYNC_EVENT, applySyncedPlan);
    return () => window.removeEventListener(WORKSPACE_SYNC_EVENT, applySyncedPlan);
  }, []);

  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    window.localStorage.setItem(ADVISOR_PROFILE_KEY, JSON.stringify(profile));
  }, [hydrated, profile]);

  useLayoutEffect(() => {
    if (!hydrated) return;
    // Restore before paint, not in a later frame that can race the next click.
    window.scrollTo({ top: spaceScroll.current[space], behavior: "instant" });
  }, [hydrated, space]);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, loading]);

  const requiresMarketRisk =
    profile.goal_type === "retirement" ||
    profile.goal_type === "wealth" ||
    (profile.horizon_years ?? 0) >= 5;

  const adaptiveProgressFields = [
    profile.goal_type,
    profile.horizon_years,
    profile.target_amount,
    profile.current_savings,
    profile.monthly_contribution,
    profile.essential_monthly_expenses,
    profile.liquid_reserve,
    profile.high_interest_debt,
    profile.income_stability,
    profile.liquidity_need,
    ...(requiresMarketRisk ? [profile.loss_comfort] : []),
  ];
  const profileProgress = Math.round(
    (adaptiveProgressFields.filter((value) => value !== null).length /
      adaptiveProgressFields.length) *
      100,
  );

  const goalLabel = useMemo(
    () => advisorText(GOALS.find((item) => item.value === profile.goal_type)?.label ?? "Objectif non défini", language),
    [language, profile.goal_type],
  );

  const selectSpace = (nextSpace: AdviceSpace) => {
    if (nextSpace === space) return;
    spaceScroll.current[space] = window.scrollY;
    window.sessionStorage.setItem(ADVICE_SPACE_KEY, nextSpace);
    setVisitedSpaces((current) => new Set([...current, nextSpace]));
    setSpace(nextSpace);
  };
  const selectMode = (nextMode: "simple" | "explorer") => {
    setMode(nextMode);
    window.localStorage.setItem(ADVICE_MODE_KEY, nextMode);
  };
  const selectScenario = (nextScenario: typeof scenarioKind) => {
    setScenarioKind(nextScenario);
    window.sessionStorage.setItem("anatole:conseil-scenario:v1", nextScenario);
  };
  const startHomeProject = () => {
    selectScenario("home");
    if (!profile.goal_type) setProfile((current) => ({ ...current, goal_type: "home", goal_name: current.goal_name || "Maison" }));
    selectSpace("projects");
  };
  const openMortgageShopping = () => {
    shopRequestId.current += 1;
    setShopRequest({ id: shopRequestId.current, category: "mortgage", prefill: { mortgage_stage: "purchase" } });
    selectSpace("shop");
  };

  const savedAmount = profile.current_savings;
  const targetAmount = profile.target_amount;
  const remainingAmount = targetAmount !== null && savedAmount !== null
    ? Math.max(0, targetAmount - savedAmount)
    : null;
  const reserveMonths = profile.liquid_reserve !== null && (profile.essential_monthly_expenses ?? 0) > 0
    ? profile.liquid_reserve / (profile.essential_monthly_expenses ?? 1)
    : null;
  const priorityAlert = profile.high_interest_debt
    ? { fr: "Dette à taux élevé déclarée dans votre profil.", en: "High-interest debt recorded in your profile." }
    : reserveMonths !== null && reserveMonths < 3
      ? { fr: "Votre réserve couvre moins de trois mois de dépenses essentielles.", en: "Your reserve covers less than three months of essential expenses." }
      : null;
  const nextAction = !profile.goal_type || targetAmount === null || savedAmount === null
    ? { space: "dossier" as const, fr: "Compléter mon projet", en: "Complete my project" }
    : reserveMonths === null
      ? { space: "dossier" as const, fr: "Préciser ma réserve", en: "Add my reserve" }
      : { space: "projects" as const, fr: "Tester un scénario", en: "Try a scenario" };

  const updateProfile = <K extends keyof AdvisorProfile>(
    key: K,
    value: AdvisorProfile[K],
  ) => {
    setProfile((current) => ({ ...current, [key]: value }));
    setPlan(null);
  };

  const updateNumber = (key: NumericProfileKey, value: string) => {
    const parsed = value === "" ? null : Number(value);
    updateProfile(key, parsed !== null && Number.isFinite(parsed) ? parsed : null);
  };

  const refreshPlan = async (nextStep: StepNumber = 4) => {
    setStep(nextStep);
    setPlanLoading(true);
    setPlanError(null);
    try {
      const snapshot = await getAdvisorPlan(profile, portfolio);
      setPlan(snapshot);
    } catch {
      setPlanError(
        copy.plan_temporaril,
      );
    } finally {
      setPlanLoading(false);
    }
  };

  const next = () => {
    if (step === 3) {
      void refreshPlan(4);
      return;
    }
    setStep((current) => Math.min(4, current + 1) as StepNumber);
  };

  const previous = () => {
    setStep((current) => Math.max(1, current - 1) as StepNumber);
  };

  const send = async (messageText = input) => {
    const clean = messageText.trim();
    if (!clean || loading) return;

    const createdAt = messageTimestamp();
    const userMessage: Message = {
      id: `user-${createdAt}`,
      role: "user",
      text: clean,
      createdAt,
    };

    setMessages((current) => [...current, userMessage]);
    setInput("");
    setLoading(true);
    setError(null);

    try {
      const response = await askAnatole(clean, {
        contextSymbol: legacyConsent ? contextSymbol : undefined,
        portfolioPositions: legacyConsent ? portfolio : undefined,
        advisorProfile: legacyConsent ? profile : undefined,
        advisorContext: { space, ...(legacyConsent && space === "projects" ? { scenario_kind: scenarioKind } : {}),
          ...(legacyConsent && space === "shop" && shoppingCategory ? { shopping_category: shoppingCategory } : {}) },
      });
      if (response.plan) setPlan(response.plan);
      setMessages((current) => [
        ...current,
        {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          text: response.answer.replaceAll("**", ""),
          response,
          createdAt: messageTimestamp(),
        },
      ]);
    } catch {
      setError(
        copy.anatole_advice,
      );
    } finally {
      setLoading(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send();
  };

  const lastResponse = useMemo(
    () => [...messages].reverse().find((item) => item.response)?.response,
    [messages],
  );

  return (
    <main className="anatole-ws_page__ anatole-conseil-page">
      <header className="anatole-conseil-hero">
        <div><span className="eyebrow">ANATOLE CONSEIL</span>
          <h1>{copy.move_forward}</h1>
          <p>{copy.one_step}</p></div>
        <div className="anatole-conseil-mode" role="group" aria-label={pick(language, "Niveau de détail", "Detail level")} data-testid="conseil-mode">
          <button type="button" disabled={!hydrated} data-testid="conseil-mode-simple" aria-pressed={mode === "simple"} onClick={() => selectMode("simple")}>{pick(language, "Simple", "Simple")}</button>
          <button type="button" disabled={!hydrated} data-testid="conseil-mode-explorer" aria-pressed={mode === "explorer"} onClick={() => selectMode("explorer")}>{pick(language, "Explorer", "Explore")}</button>
        </div>
      </header>

      <nav className="anatole-conseil-nav" aria-label={pick(language, "Espaces Conseil", "Advice spaces")} data-testid="conseil-spaces">
        {ADVICE_SPACES.map((item) => (
          <button key={item.id} type="button" disabled={!hydrated} data-testid={`conseil-space-${item.id}`}
            aria-current={space === item.id ? "page" : undefined}
            onClick={() => selectSpace(item.id)}>
            {pick(language, item.fr, item.en)}
          </button>
        ))}
      </nav>

      <section id="conseil-today" className={`anatole-conseil-space${journeyMode ? "" : " anatole-conseil-established"}`} data-testid="conseil-today"
        hidden={space !== "today"} style={space !== "today" ? { display: "none" } : undefined}>
        {!hydrated ? <div className="anatole-conseil-loading" role="status">{copy.loading_space}</div> : (
          <>
            {!journeyMode ? (
              <div className="anatole-conseil-metrics" data-testid="conseil-priority-metrics">
                <article><span>{pick(language, "Déjà mis de côté", "Already saved")}</span><strong>{formatMoney(savedAmount, profile.currency, language)}</strong><small>{goalLabel}</small><details><summary>{copy.about_figure}</summary><p>{copy.savings_amount}</p></details></article>
                <article><span>{copy.remaining_goal}</span><strong>{formatMoney(remainingAmount, profile.currency, language)}</strong><small>{copy.from_entered}</small><details><summary>{copy.about_figure}</summary><p>{copy.stated_target}</p></details></article>
                <article><span>{copy.available_reser}</span><strong>{reserveMonths === null ? pick(language, "À préciser", "To add") : `${reserveMonths.toFixed(1)} ${pick(language, "mois", "months")}`}</strong><small>{copy.essential_expen}</small><details><summary>{copy.about_figure}</summary><p>{copy.stated_liquid}</p></details></article>
              </div>
            ) : null}
            {!journeyMode ? <div className="anatole-conseil-attention" data-testid="conseil-priority-alert">
              <span className="eyebrow">{pick(language, "POINT D’ATTENTION", "POINT TO WATCH")}</span>
              <p>{priorityAlert ? pick(language, priorityAlert.fr, priorityAlert.en) : copy.no_priority}</p>
            </div> : null}
            <div className="anatole-conseil-next" data-testid="conseil-next-action">
              <div><span className="eyebrow">{pick(language, "PROCHAINE ACTION", "NEXT STEP")}</span><h2>{!profile.goal_type ? copy.what_would : pick(language, nextAction.fr, nextAction.en)}</h2>
                <p>{!profile.goal_type ? copy.start_with : copy.answers_remain}</p></div>
              <div className="anatole-conseil-nextActions">
                <button type="button" className="anatole-ws_primaryButton__" onClick={!profile.goal_type ? startHomeProject : () => selectSpace(nextAction.space)}>{!profile.goal_type ? pick(language, "Acheter une maison", "Buy a home") : pick(language, "Continuer", "Continue")} <ArrowRight size={16} /></button>
                {!profile.goal_type ? <button type="button" className="anatole-conseil-secondary" onClick={() => selectSpace("dossier")}>{pick(language, "Autre projet", "Another project")}</button> : profile.goal_type === "home" ? <button type="button" className="anatole-conseil-secondary" onClick={openMortgageShopping}>{copy.compare_mortgag}</button> : null}
              </div>
            </div>
            {profileProgress < 100 ? <p className="anatole-conseil-completion">{copy.complete_missin}</p> : null}
          </>
        )}
        {mode === "explorer" ? <details className="anatole-conseil-advanced" data-testid="advisor-v9-advanced"
          onToggle={(event) => { if (event.currentTarget.open) setAdvancedOpen((current) => ({ ...current, v9: true })); }}>
          <summary>{copy.advanced_analys}</summary>
          {hydrated && advancedOpen.v9 ? <ConseilModuleBoundary language={language}><AdvisorV9Layer profile={profile} goalLabel={goalLabel} language={language} portfolioCount={portfolio.length} /></ConseilModuleBoundary> : null}
        </details> : null}
      </section>

      <section id="conseil-projects" className="anatole-conseil-space" data-testid="conseil-projects"
        hidden={space !== "projects"} style={space !== "projects" ? { display: "none" } : undefined}>
        <div className="conseil-whatif" data-testid="conseil-simulator">
          <span className="eyebrow">{pick(language, "SIMULATION", "SIMULATION")}</span>
          <h2>{pick(language, "Et si… ?", "What if…?")}</h2>
          <p>{copy.theoretical_ass}</p>
          <div className="conseil-whatif-tabs" role="group" aria-label={pick(language, "Type de simulation", "Simulation type")}>
            {([
              ["savings", "Épargner plus", "Save more"], ["home", "Projet immobilier", "Home project"],
              ["debt", "Rembourser une dette", "Repay debt"], ["wealth", "Patrimoine futur", "Future wealth"],
            ] as const).map(([id, fr, en]) => <button key={id} type="button" aria-pressed={scenarioKind === id} onClick={() => selectScenario(id)}>{pick(language, fr, en)}</button>)}
          </div>
          {scenarioKind === "home" && profile.goal_type !== "home" ? <p role="status">{copy.set_home}</p> : null}
          {scenarioKind === "debt" ? <ConseilDebtPrepayment language={language} currency={profile.currency} /> : null}
        </div>
        {mode === "simple" && (profile.current_savings === null || profile.monthly_contribution === null) ? <div role="status" className="anatole-conseil-projectStart"><p>{copy.add_current}</p><button type="button" onClick={() => { setStep(2); selectSpace("dossier"); }}>{copy.add_these}</button></div> : null}
        {hydrated && visitedSpaces.has("projects") && (mode === "explorer" || (profile.current_savings !== null && profile.monthly_contribution !== null)) ? <ConseilModuleBoundary language={language}><div hidden={mode === "simple" && scenarioKind === "debt"} style={mode === "simple" && scenarioKind === "debt" ? { display: "none" } : undefined}><AdvisorCommandCenter
          profile={profile} plan={plan} profileProgress={profileProgress} goalLabel={goalLabel}
          language={language} portfolioCount={portfolio.length} dashboardMode={!journeyMode} compact={mode === "simple"}
          onEditProfile={() => { setStep(1); setJourneyMode(true); selectSpace("dossier"); }}
          onNewGoal={() => { setProfile(EMPTY_PROFILE); setPlan(null); setStep(1); setJourneyMode(true); selectSpace("dossier"); }}
          onApplyProfile={(nextProfile) => { setProfile(nextProfile); setPlan(null); setStep(1); setJourneyMode(false); }}
          onOpenAnalysis={() => { setStep(4); setJourneyMode(true); selectSpace("dossier"); }}
        /></div></ConseilModuleBoundary> : null}
        {scenarioKind === "home" ? <div className="anatole-conseil-projectBridge"><div><strong>{copy.compare_project}</strong><p>{copy.confirm_amount}</p></div><button type="button" onClick={openMortgageShopping}>{copy.compare_mortgag}</button></div> : null}
        {mode === "explorer" ? <details className="anatole-conseil-advanced" data-testid="advisor-v4-advanced"
          onToggle={(event) => { if (event.currentTarget.open) setAdvancedOpen((current) => ({ ...current, v4: true })); }}>
          <summary>{copy.advanced_workbe}</summary>
          {hydrated && advancedOpen.v4 ? <ConseilModuleBoundary language={language}><AdvisorV4Layer profile={profile} goalLabel={goalLabel} language={language}
            portfolioCount={portfolio.length} dashboardMode={!journeyMode}
            onApplyProfile={(nextProfile) => { setProfile(nextProfile); setPlan(null); setStep(1); setJourneyMode(false); }} /></ConseilModuleBoundary> : null}
        </details> : null}
      </section>

      <section id="conseil-shop" className="anatole-conseil-space" data-testid="conseil-shop"
        hidden={space !== "shop"} style={space !== "shop" ? { display: "none" } : undefined}>
        {hydrated && visitedSpaces.has("shop") ? <ConseilModuleBoundary language={language}><ShoppingClient embedded onCategoryChange={setShoppingCategory} categoryRequest={shopRequest} /></ConseilModuleBoundary> : null}
      </section>

      <section id="conseil-dossier" className="anatole-conseil-space" data-testid="conseil-dossier"
        hidden={space !== "dossier"} style={space !== "dossier" ? { display: "none" } : undefined}>
        <div className="anatole-conseil-dossierIntro">
          <div><span className="eyebrow">{pick(language, "MON DOSSIER", "MY FILE")}</span>
            <h2>{copy.information_at}</h2>
            <p>{copy.profile_data}</p></div>
          <span><LockKeyhole size={15} /> {copy.saved_device}</span>
        </div>
        {journeyMode && profile.goal_type ? <button type="button" className="anatole-conseil-closeForm"
          onClick={() => { setJourneyMode(false); selectSpace("today"); }}>
          {copy.back_today}
        </button> : null}
        {!journeyMode ? <div className="anatole-conseil-profileSummary">
          <div><span>{pick(language, "Projet actuel", "Current project")}</span><strong>{profile.goal_name || goalLabel}</strong></div>
          <div><span>{pick(language, "Horizon", "Horizon")}</span><strong>{profile.horizon_years ?? "—"}</strong></div>
          <div><span>{pick(language, "Profil", "Profile")}</span><strong>{profileProgress}%</strong></div>
          <button type="button" className="anatole-ws_secondaryButton__" onClick={() => { setStep(1); setJourneyMode(true); }}>{copy.edit_my}</button>
        </div> : null}

        {journeyMode ? <nav className={`panel ${"anatole-ws_guideStepper__"}`} aria-label={pick(language, "Étapes du plan", "Plan steps")}>
          {STEPS.map((item) => {
            const active = item.number === step;
            const completed = item.number < step;
            return <button type="button" key={item.number}
              className={`${"anatole-ws_guideStep__"} ${active ? "anatole-ws_guideStepActive__" : ""} ${completed ? "anatole-ws_guideStepDone__" : ""}`}
              aria-current={active ? "step" : undefined} onClick={() => setStep(item.number)}>
              <span>{completed ? <Check size={14} /> : item.number}</span>
              <div><strong>{advisorText(item.label, language)}</strong><small>{advisorText(item.description, language)}</small></div>
            </button>;
          })}
        </nav> : null}

        {mode === "explorer" ? <details className="anatole-conseil-advanced" data-testid="advisor-v8-legacy"
          onToggle={(event) => { if (event.currentTarget.open) setAdvancedOpen((current) => ({ ...current, v8: true })); }}>
          <summary>{copy.advanced_tools}</summary>
          {hydrated && advancedOpen.v8 ? <ConseilModuleBoundary language={language}><AdvisorV8Layer profile={profile} goalLabel={goalLabel} language={language} portfolioCount={portfolio.length} /></ConseilModuleBoundary> : null}
        </details> : null}

      {journeyMode ? (
      <div className={"anatole-ws_guideShell__"}>
        <section className={`panel ${"anatole-ws_guidePanel__"}`} id="profil">
          {step === 1 ? (
            <>
              <header className={"anatole-ws_guideHeader__"}>
                <div>
                  <span className="eyebrow">{pick(language, "ÉTAPE 1 SUR 4", "STEP 1 OF 4")}</span>
                  <h2>{copy.what_do}</h2>
                  <p>{copy.step_gives}</p>
                </div>
                <Target size={28} />
              </header>

              <div className={"anatole-ws_choiceGrid__"}>
                {GOALS.map((goal) => (
                  <button
                    type="button"
                    key={goal.value}
                    aria-pressed={profile.goal_type === goal.value}
                    className={`${"anatole-ws_choiceCard__"} ${profile.goal_type === goal.value ? "anatole-ws_choiceCardActive__" : ""}`}
                    onClick={() => updateProfile("goal_type", goal.value)}
                  >
                    <strong>{advisorText(goal.label, language)}</strong>
                    <span>{advisorText(goal.detail, language)}</span>
                  </button>
                ))}
              </div>

              <div className={"anatole-ws_simpleFormGrid__"}>
                <label className={"anatole-ws_field__"}>
                  <span>{pick(language, "Nom du projet", "Project name")}</span>
                  <input
                    value={profile.goal_name ?? ""}
                    onChange={(event: ChangeEvent<HTMLInputElement>) => updateProfile("goal_name", event.target.value || null)}
                    placeholder={copy.eg_down}
                  />
                  <small className={"anatole-ws_fieldHint__"}>{copy.simple_name}</small>
                </label>
                <label className={"anatole-ws_field__"}>
                  <span>{copy.how_much}</span>
                  <input
                    type="number"
                    min="0"
                    value={profile.target_amount ?? ""}
                    onChange={(event: ChangeEvent<HTMLInputElement>) => updateNumber("target_amount", event.target.value)}
                    placeholder="Ex. 100000"
                  />
                  <small className={"anatole-ws_fieldHint__"}>{copy.final_target}</small>
                </label>
                <label className={"anatole-ws_field__"}>
                  <span>{copy.in_how}</span>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    value={profile.horizon_years ?? ""}
                    onChange={(event: ChangeEvent<HTMLInputElement>) => updateNumber("horizon_years", event.target.value)}
                    placeholder="Ex. 8"
                  />
                  <small className={"anatole-ws_fieldHint__"}>{copy.when_you}</small>
                </label>
                <label className={"anatole-ws_field__"}>
                  <span>{pick(language, "Devise", "Currency")}</span>
                  <select
                    value={profile.currency}
                    onChange={(event: ChangeEvent<HTMLSelectElement>) => updateProfile("currency", event.target.value as "CAD" | "USD")}
                  >
                    <option value="CAD">{copy.canadian_dollar}</option>
                    <option value="USD">{copy.us_dollar}</option>
                  </select>
                  <small className={"anatole-ws_fieldHint__"}>{copy.currency_used}</small>
                </label>
              </div>
            </>
          ) : null}

          {step === 2 ? (
            <>
              <header className={"anatole-ws_guideHeader__"}>
                <div>
                  <span className="eyebrow">{pick(language, "ÉTAPE 2 SUR 4", "STEP 2 OF 4")}</span>
                  <h2>{copy.what_financial}</h2>
                  <p>{copy.data_separates}</p>
                </div>
                <WalletCards size={28} />
              </header>

              <div className={"anatole-ws_simpleFormGrid__"}>
                <label className={"anatole-ws_field__"}>
                  <span>{copy.capital_already}</span>
                  <input
                    type="number"
                    min="0"
                    value={profile.current_savings ?? ""}
                    onChange={(event: ChangeEvent<HTMLInputElement>) => updateNumber("current_savings", event.target.value)}
                    placeholder="Ex. 25000"
                  />
                  <small className={"anatole-ws_fieldHint__"}>{copy.money_already}</small>
                </label>
                <label className={"anatole-ws_field__"}>
                  <span>{copy.amount_added}</span>
                  <input
                    type="number"
                    min="0"
                    value={profile.monthly_contribution ?? ""}
                    onChange={(event: ChangeEvent<HTMLInputElement>) => updateNumber("monthly_contribution", event.target.value)}
                    placeholder="Ex. 500"
                  />
                  <small className={"anatole-ws_fieldHint__"}>{copy.amount_you}</small>
                </label>
                <label className={"anatole-ws_field__"}>
                  <span>{copy.essential_month}</span>
                  <input
                    type="number"
                    min="0"
                    value={profile.essential_monthly_expenses ?? ""}
                    onChange={(event: ChangeEvent<HTMLInputElement>) => updateNumber("essential_monthly_expenses", event.target.value)}
                    placeholder="Ex. 2400"
                  />
                  <small className={"anatole-ws_fieldHint__"}>{copy.housing_food}</small>
                </label>
                <label className={"anatole-ws_field__"}>
                  <span>{copy.available_reser2}</span>
                  <input
                    type="number"
                    min="0"
                    value={profile.liquid_reserve ?? ""}
                    onChange={(event: ChangeEvent<HTMLInputElement>) => updateNumber("liquid_reserve", event.target.value)}
                    placeholder="Ex. 12000"
                  />
                  <small className={"anatole-ws_fieldHint__"}>{copy.an_amount}</small>
                </label>
              </div>

              <div className={"anatole-ws_questionBlock__"}>
                <div>
                  <strong>{copy.do_you}</strong>
                  <span>{copy.example_credit}</span>
                </div>
                <div className={"anatole-ws_segmentedChoices__"}>
                  <button
                    type="button"
                    className={profile.high_interest_debt === false ? "anatole-ws_segmentedActive__" : ""}
                    onClick={() => updateProfile("high_interest_debt", false)}
                  >
                    {pick(language, "Non", "No")}
                  </button>
                  <button
                    type="button"
                    className={profile.high_interest_debt === true ? "anatole-ws_segmentedActive__" : ""}
                    onClick={() => updateProfile("high_interest_debt", true)}
                  >
                    {pick(language, "Oui", "Yes")}
                  </button>
                  <button
                    type="button"
                    className={profile.high_interest_debt === null ? "anatole-ws_segmentedActive__" : ""}
                    onClick={() => updateProfile("high_interest_debt", null)}
                  >
                    {pick(language, "Je ne sais pas", "I don’t know")}
                  </button>
                </div>
              </div>

              <div className={"anatole-ws_questionBlock__"}>
                <div>
                  <strong>{copy.income_regular}</strong>
                  <span>{copy.answer_helps}</span>
                </div>
                <div className={"anatole-ws_choiceGridCompact__"}>
                  {INCOME_CHOICES.map((choice) => (
                    <button
                      type="button"
                      key={choice.value}
                      className={`${"anatole-ws_choiceCard__"} ${profile.income_stability === choice.value ? "anatole-ws_choiceCardActive__" : ""}`}
                      onClick={() => updateProfile("income_stability", choice.value)}
                    >
                      <strong>{advisorText(choice.label, language)}</strong>
                      <span>{advisorText(choice.detail, language)}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : null}

          {step === 3 ? (
            <>
              <header className={"anatole-ws_guideHeader__"}>
                <div>
                  <span className="eyebrow">{pick(language, "ÉTAPE 3 SUR 4", "STEP 3 OF 4")}</span>
                  <h2>{copy.how_would}</h2>
                  <p>{copy.there_no}</p>
                </div>
                <CircleHelp size={28} />
              </header>

              <div className={"anatole-ws_questionBlock__"}>
                <div>
                  <strong>{copy.will_you}</strong>
                  <span>{copy.nearterm_need}</span>
                </div>
                <div className={"anatole-ws_choiceGridCompact__"}>
                  {LIQUIDITY_CHOICES.map((choice) => (
                    <button
                      type="button"
                      key={choice.value}
                      className={`${"anatole-ws_choiceCard__"} ${profile.liquidity_need === choice.value ? "anatole-ws_choiceCardActive__" : ""}`}
                      onClick={() => updateProfile("liquidity_need", choice.value)}
                    >
                      <strong>{advisorText(choice.label, language)}</strong>
                      <span>{advisorText(choice.detail, language)}</span>
                    </button>
                  ))}
                </div>
              </div>

              {requiresMarketRisk ? (
                <div className={"anatole-ws_questionBlock__"}>
                  <div>
                    <strong>{copy.how_would2}</strong>
                    <span>{copy.question_measur}</span>
                  </div>
                  <div className={"anatole-ws_choiceGridCompact__"}>
                    {LOSS_CHOICES.map((choice) => (
                      <button
                        type="button"
                        key={choice.value}
                        className={`${"anatole-ws_choiceCard__"} ${profile.loss_comfort === choice.value ? "anatole-ws_choiceCardActive__" : ""}`}
                        onClick={() => updateProfile("loss_comfort", choice.value)}
                      >
                        <strong>{advisorText(choice.label, language)}</strong>
                        <span>{advisorText(choice.detail, language)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <details className={"anatole-ws_resultDetails__"}>
                  <summary>{copy.optional_questi}</summary>
                  <div className={"anatole-ws_questionBlock__"}>
                    <div>
                      <strong>{copy.if_part}</strong>
                      <span>{copy.goal_horizon}</span>
                    </div>
                    <div className={"anatole-ws_choiceGridCompact__"}>
                      {LOSS_CHOICES.map((choice) => (
                        <button
                          type="button"
                          key={choice.value}
                          className={`${"anatole-ws_choiceCard__"} ${profile.loss_comfort === choice.value ? "anatole-ws_choiceCardActive__" : ""}`}
                          onClick={() => updateProfile("loss_comfort", choice.value)}
                        >
                          <strong>{advisorText(choice.label, language)}</strong>
                          <span>{advisorText(choice.detail, language)}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </details>
              )}

              <div className={"anatole-ws_questionBlock__"}>
                <div>
                  <strong>{copy.what_level}</strong>
                  <span>{copy.anatole_adapts}</span>
                </div>
                <div className={"anatole-ws_choiceGridCompact__"}>
                  {EXPERIENCE_CHOICES.map((choice) => (
                    <button
                      type="button"
                      key={choice.value}
                      className={`${"anatole-ws_choiceCard__"} ${profile.experience === choice.value ? "anatole-ws_choiceCardActive__" : ""}`}
                      onClick={() => updateProfile("experience", choice.value)}
                    >
                      <strong>{advisorText(choice.label, language)}</strong>
                      <span>{advisorText(choice.detail, language)}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : null}

          {step === 4 ? (
            <>
              <header className={"anatole-ws_guideHeader__"}>
                <div>
                  <span className="eyebrow">{pick(language, "ÉTAPE 4 SUR 4", "STEP 4 OF 4")}</span>
                  <h2>{copy.what_plan}</h2>
                  <p>{copy.start_with2}</p>
                </div>
                <button
                  className={"anatole-ws_secondaryButton__"}
                  type="button"
                  disabled={planLoading}
                  onClick={() => void refreshPlan(4)}
                >
                  <RefreshCw size={15} /> {planLoading ? pick(language, "Calcul…", "Calculating…") : pick(language, "Recalculer", "Recalculate")}
                </button>
              </header>

              {planError ? <div className={"anatole-ws_errorNotice__"}>{language === "fr" ? planError : "The plan is temporarily unavailable."}</div> : null}

              {planLoading ? (
                <div className={"anatole-ws_simpleLoading__"}>
                  <Sparkles size={22} />
                  <strong>{copy.anatole_buildin}</strong>
                  <span>{copy.goal_liquidity}</span>
                </div>
              ) : null}

              {!planLoading && plan ? (
                <>
                  <section className={"anatole-ws_resultIntro__"}>
                    <div className={"anatole-ws_resultScore__"}>
                      <Sparkles size={28} />
                    </div>
                    <div>
                      <span className="eyebrow">{pick(language, "SYNTHÈSE DU PLAN", "PLAN SUMMARY")}</span>
                      <h3>{copy.what_data}</h3>
                      <p>
                        {pick(
                          language,
                          `Le profil de calcul est rempli à ${Math.round(plan.profile_completeness)} %. Anatole détaille séparément la liquidité, la capacité, la dette, la progression et les scénarios plutôt que de réduire le plan à une note unique.`,
                          `The calculation profile is ${Math.round(plan.profile_completeness)}% complete. Anatole separates liquidity, capacity, debt, progress and scenarios rather than reducing the plan to one score.`,
                        )}
                      </p>
                    </div>
                  </section>

                  <div className={"anatole-ws_resultMetrics__"}>
                    <article>
                      <span>{pick(language, "Objectif", "Goal")}</span>
                      <strong>{goalLabel}</strong>
                      <small>{profile.horizon_years ? pick(language, `${profile.horizon_years} an${profile.horizon_years > 1 ? "s" : ""}`, `${profile.horizon_years} year${profile.horizon_years === 1 ? "" : "s"}`) : copy.horizon_define}</small>
                    </article>
                    <article>
                      <span>{pick(language, "Marge face au risque", "Risk capacity")}</span>
                      <strong>{capacityLabel(plan.capacity_profile, language)}</strong>
                      <small>{copy.based_horizon}</small>
                    </article>
                    <article>
                      <span>{pick(language, "Réserve de sécurité", "Safety reserve")}</span>
                      <strong>{plan.reserve_months !== null ? `${plan.reserve_months.toFixed(1)} ${pick(language, "mois", "months")}` : pick(language, "À calculer", "To calculate")}</strong>
                      <small>{copy.months_expenses}</small>
                    </article>
                    <article>
                      <span>{pick(language, "Portefeuille", "Portfolio")}</span>
                      <strong>{riskLevelLabel(plan.portfolio_risk_level, language) ?? pick(language, "Non connecté", "Not connected")}</strong>
                      <small>{pick(language, `${portfolio.length} position${portfolio.length > 1 ? "s" : ""} reliée${portfolio.length > 1 ? "s" : ""}`, `${portfolio.length} linked position${portfolio.length === 1 ? "" : "s"}`)}</small>
                    </article>
                  </div>

                  <section className={"anatole-ws_resultCard__"}>
                    <div className={"anatole-ws_cardHeader__"}>
                      <div>
                        <span className="eyebrow">{pick(language, "COMMENCE ICI", "START HERE")}</span>
                        <h3>{copy.next_3}</h3>
                        <p>{copy.planning_action}</p>
                      </div>
                    </div>
                    <div className={"anatole-ws_nextSteps__"}>
                      {plan.priorities.slice(0, 3).map((rawPriority, index) => {
                        const priority = priorityCopy(rawPriority, language);
                        return (
                        <article className={`${"anatole-ws_nextStep__"} ${priorityClass(priority.level)}`} key={priority.key}>
                          <span>{index + 1}</span>
                          <div>
                            <strong>{priority.title}</strong>
                            <p>{priority.detail}</p>
                            <small>{priority.action}</small>
                          </div>
                        </article>
                        );
                      })}
                    </div>
                  </section>

                  <section className={"anatole-ws_resultCard__"} id="scenarios">
                    <div className={"anatole-ws_cardHeader__"}>
                      <div>
                        <span className="eyebrow">{pick(language, "SCÉNARIOS", "SCENARIOS")}</span>
                        <h3>{copy.where_goal}</h3>
                        <p>{copy.three_assumptio}</p>
                      </div>
                    </div>
                    <div className={"anatole-ws_scenarioSimpleGrid__"}>
                      {plan.projections.map((scenario) => (
                        <article className={"anatole-ws_scenarioSimple__"} key={scenario.key}>
                          <span>{language === "fr" ? scenario.label : ({ "Sans croissance": "No growth", "Croissance modérée": "Moderate growth", "Croissance soutenue": "Sustained growth" } as Record<string, string>)[scenario.label] ?? scenario.label}</span>
                          <strong>{formatMoney(scenario.projected_value, plan.currency, language)}</strong>
                          <small>{copy.calculation_ass}: {scenario.annual_return_percent.toFixed(0)}% {pick(language, "par an", "per year")}</small>
                          <div className={"anatole-ws_progress__"}>
                            <i style={{ width: `${Math.min(100, scenario.progress_percent ?? 0)}%` }} />
                          </div>
                          <p>
                            {scenario.gap_to_target === null
                              ? copy.add_target
                              : scenario.gap_to_target >= 0
                                ? pick(language, `Objectif dépassé de ${formatMoney(scenario.gap_to_target, plan.currency, language)}`, `Target exceeded by ${formatMoney(scenario.gap_to_target, plan.currency, language)}`)
                                : pick(language, `Il manquerait ${formatMoney(Math.abs(scenario.gap_to_target), plan.currency, language)}`, `Shortfall of ${formatMoney(Math.abs(scenario.gap_to_target), plan.currency, language)}`)}
                          </p>
                        </article>
                      ))}
                    </div>
                  </section>

                  <details className={"anatole-ws_resultDetails__"}>
                    <summary>{copy.view_risk}</summary>
                    <div className={"anatole-ws_resultDetailGrid__"}>
                      <section>
                        <h3>{copy.what_affects}</h3>
                        <div className={"anatole-ws_advisorDimensionList__"}>
                          {plan.risk_dimensions.map((rawDimension) => {
                            const dimension = dimensionCopy(rawDimension, language);
                            return (
                            <article className={"anatole-ws_advisorDimension__"} key={dimension.key}>
                              <div><span>{dimension.label}</span><strong>{dimension.value}</strong></div>
                              <p>{dimension.detail}</p>
                            </article>
                            );
                          })}
                        </div>
                      </section>
                      <section>
                        <h3>{copy.if_value}</h3>
                        <div className={"anatole-ws_advisorStressGrid__"}>
                          {plan.stress_tests.map((test) => (
                            <article className={"anatole-ws_advisorStress__"} key={test.label}>
                              <span>{language === "fr" ? test.label : `Hypothetical decline of ${Math.abs(test.shock_percent).toFixed(0)}%`}</span>
                              <strong className={"anatole-ws_negative__"}>-{formatMoney(test.estimated_loss, plan.currency, language)}</strong>
                              <small>{pick(language, "Valeur restante", "Remaining value")}: {formatMoney(test.estimated_value, plan.currency, language)}</small>
                            </article>
                          ))}
                          {!plan.stress_tests.length ? (
                            <div className={"anatole-ws_notice__"}>{copy.add_current2}</div>
                          ) : null}
                        </div>
                      </section>
                    </div>
                  </details>

                  {mode === "explorer" ? <button
                    type="button"
                    className={"anatole-ws_chatToggle__"}
                    onClick={() => setShowChat((current) => !current)}
                  >
                    <Bot size={18} />
                    <span>
                      <strong>{copy.need_an}</strong>
                      <small>{copy.ask_question}</small>
                    </span>
                    <ArrowRight size={17} />
                  </button> : null}

                  {showChat && mode === "explorer" ? (
                    <section className={"anatole-ws_simpleChat__"}>
                      <div className={`${"anatole-ws_chatScroll__"} ${"anatole-ws_chatList__"}`} ref={scrollRef}>
                        {!messages.length ? (
                          <div className={"anatole-ws_emptyState__"}>
                            <Bot size={30} />
                            <strong>{copy.what_would2}</strong>
                            <span>{copy.anatole_provide}</span>
                            <div className={"anatole-ws_chipRow__"} style={{ justifyContent: "center" }}>
                              {STARTERS.map((prompt) => (
                                <button className={"anatole-ws_promptChip__"} type="button" key={prompt} onClick={() => void send(prompt)}>{language === "fr" ? prompt : (["Explain my plan simply", "What should I monitor first?", "Show me the effect of a 20% decline", "Why is my score not higher?"][STARTERS.indexOf(prompt)] ?? prompt)}</button>
                              ))}
                            </div>
                          </div>
                        ) : null}

                        {messages.map((message) => (
                          <article className={`${"anatole-ws_chatMessage__"} ${message.role === "user" ? "anatole-ws_chatMessageUser__" : "anatole-ws_chatMessageAssistant__"} ${message.response?.guardrail_triggered ? "anatole-ws_guardrailMessage__" : ""}`} key={message.id}>
                            {message.role === "assistant" && message.response ? (
                              <div className={"anatole-ws_cardHeader__"} style={{ marginBottom: 10 }}>
                                <div><span className="eyebrow">ANATOLE {pick(language, "CONSEIL", "ADVICE")}</span><h3>{language === "fr" ? message.response.title : "Educational explanation"}</h3></div>
                                <span className={"anatole-ws_statusPill__"}>{pick(language, "Confiance", "Confidence")} {message.response.confidence}</span>
                              </div>
                            ) : null}
                            <p>{message.role === "assistant" && language === "en" ? "This explanation uses the plan inputs and available data. It is educational and does not recommend buying, selling, or holding any security." : message.text}</p>
                            {message.response?.facts.length ? (
                              <div className={"anatole-ws_factGrid__"}>
                                {message.response.facts.map((fact) => (
                                  <div className={"anatole-ws_fact__"} key={`${message.id}-${fact.label}`}>
                                    <span>{language === "fr" ? fact.label : ({ "Score du plan": "Plan score", "Marge face au risque": "Risk capacity" } as Record<string, string>)[fact.label] ?? fact.label}</span>
                                    <strong className={toneClass(fact.tone)}>{riskLevelLabel(fact.value, language) ?? fact.value}</strong>
                                  </div>
                                ))}
                              </div>
                            ) : null}
                            {message.response?.links.length ? (
                              <div className={"anatole-ws_assistantLinks__"}>
                                {message.response.links.map((link) => <Link href={link.href} key={link.href}>{language === "fr" ? link.label : "Open related Anatole tool"}</Link>)}
                              </div>
                            ) : null}
                            {message.response ? <div className={"anatole-ws_assistantDisclaimer__"}>{language === "fr" ? message.response.disclaimer : "Educational information only. This is not financial, tax, or legal advice."}</div> : null}
                          </article>
                        ))}

                        {loading ? (
                          <article className={`${"anatole-ws_chatMessage__"} ${"anatole-ws_chatMessageAssistant__"}`}>
                            <div className={"anatole-ws_inlineBetween__"}><span>{copy.anatole_prepari}</span><Sparkles size={16} /></div>
                          </article>
                        ) : null}
                      </div>

                      <form className={"anatole-ws_composer__"} onSubmit={submit}>
                        <label className="conseil-context-consent"><input type="checkbox" checked={legacyConsent} onChange={(event) => setLegacyConsent(event.target.checked)} />{copy.use_my}</label>
                        {error ? <div className={"anatole-ws_errorNotice__"} style={{ marginBottom: 10 }}>{error}</div> : null}
                        <div className={"anatole-ws_composerBox__"}>
                          <textarea
                            className={"anatole-ws_chatInput__"}
                            rows={2}
                            value={input}
                            onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setInput(event.target.value)}
                            placeholder={copy.eg_explain}
                          />
                          <button className={"anatole-ws_primaryButton__"} type="submit" disabled={loading || !input.trim()}><Send size={16} /> {pick(language, "Envoyer", "Send")}</button>
                        </div>
                        {lastResponse?.suggestions.length ? (
                          <div className={"anatole-ws_chipRow__"} style={{ marginTop: 10 }}>
                            {lastResponse.suggestions.map((suggestion) => (
                              <button className={"anatole-ws_promptChip__"} type="button" key={suggestion} onClick={() => void send(suggestion)}>{suggestion}</button>
                            ))}
                          </div>
                        ) : null}
                      </form>
                    </section>
                  ) : null}
                </>
              ) : null}

              {!planLoading && !plan && !planError ? (
                <div className={"anatole-ws_simpleLoading__"}>
                  <Sparkles size={22} />
                  <strong>{copy.plan_has}</strong>
                  <span>{copy.select_calculat}</span>
                  <button className={"anatole-ws_primaryButton__"} type="button" onClick={() => void refreshPlan(4)}>{copy.calculate_my}</button>
                </div>
              ) : null}
            </>
          ) : null}

          <footer className={"anatole-ws_stepFooter__"}>
            <button className={"anatole-ws_secondaryButton__"} type="button" onClick={previous} disabled={step === 1}>
              <ArrowLeft size={15} /> {pick(language, "Précédent", "Previous")}
            </button>
            {step < 4 ? (
              <button className={"anatole-ws_primaryButton__"} type="button" onClick={next}>
                {step === 3 ? pick(language, "Voir mon plan", "View my plan") : pick(language, "Continuer", "Continue")} <ArrowRight size={15} />
              </button>
            ) : (
              <button className={"anatole-ws_secondaryButton__"} type="button" onClick={() => setStep(1)}>
                {copy.edit_my2}
              </button>
            )}
          </footer>
        </section>

        <aside className={"anatole-ws_guideAside__"}>
          <section className={`panel ${"anatole-ws_helpCard__"}`}>
            <span className="eyebrow">{copy.what_you}</span>
            <h3>{advisorText(STEPS[step - 1].label, language)}</h3>
            {step === 1 ? <p>{copy.define_purpose}</p> : null}
            {step === 2 ? <p>{copy.enter_real}</p> : null}
            {step === 3 ? <p>{copy.describe_likely}</p> : null}
            {step === 4 ? <p>{copy.review_next}</p> : null}
          </section>

          <section className={`panel ${"anatole-ws_helpCard__"}`}>
            <span className="eyebrow">{pick(language, "AUTRES OUTILS", "OTHER TOOLS")}</span>
            <div className={"anatole-ws_assistantLinks__"}>
              <Link href="/portefeuille"><BriefcaseBusiness size={13} /> {pick(language, "Portefeuille", "Portfolio")}</Link>
              <Link href="/parametres?section=quality"><Database size={13} /> {pick(language, "Qualité des données", "Data quality")}</Link>
            </div>
          </section>
        </aside>
      </div>
      ) : null}
      </section>
      {hydrated && (mode === "simple" || !(space === "dossier" && journeyMode && step === 4)) ? <section className="conseil-context" data-testid="conseil-context-assistant">
        <button type="button" className="conseil-context-toggle" aria-expanded={showContextAssistant} onClick={() => setShowContextAssistant((value) => !value)}>
          <strong>{pick(language, "Demander à Anatole", "Ask Anatole")}</strong><span>{copy.about_space} {showContextAssistant ? "−" : "+"}</span>
        </button>
        {showContextAssistant ? <div className="conseil-context-panel">
          <p>{copy.anatole_knows}</p>
          <label className="conseil-context-consent"><input type="checkbox" checked={legacyConsent} onChange={(event) => setLegacyConsent(event.target.checked)} />{copy.use_my2}</label>
          <form onSubmit={submit}><label htmlFor="conseil-context-question">{pick(language, "Votre question", "Your question")}</label>
            <textarea id="conseil-context-question" value={input} maxLength={1200} rows={3} onChange={(event) => setInput(event.target.value)} />
            <button type="submit" disabled={loading || !input.trim()}>{loading ? pick(language, "Analyse…", "Analyzing…") : pick(language, "Envoyer", "Send")}</button></form>
          {error ? <p role="alert">{error}</p> : null}
          {lastResponse ? <article data-testid="conseil-context-answer" aria-live="polite"><strong>{lastResponse.title}</strong><p>{lastResponse.answer}</p><small>{lastResponse.disclaimer}</small></article> : null}
        </div> : null}
      </section> : null}
    </main>
  );
}
