"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  Car,
  Check,
  ChevronLeft,
  CreditCard,
  ExternalLink,
  FileText,
  GraduationCap,
  House,
  Landmark,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target,
  WalletCards,
} from "@/components/layout/AppIcons";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { ShoppingProductRecommendations } from "@/components/workspace/ShoppingProductRecommendations";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { loadShoppingCatalog, recommendShoppingProducts, type ShoppingProduct } from "@/lib/shoppingProductCatalog";
import { localeFor, pick } from "@/lib/i18n";
import {
  SHOPPING_CATEGORIES,
  STARTER_OFFERS,
  evaluateShoppingOffers,
  offersForCategory,
  type ShoppingCategoryId,
} from "@/lib/shopping";
import {
  loadShoppingQuestions,
  questionAnswered,
  shoppingProfileFromAnswers,
  shoppingQuestionsFor,
  shoppingSourceById,
  shoppingSuggestionsFor,
  type ShoppingAnswer,
  type ShoppingAnswers,
  type ShoppingQuestion,
  type ShoppingPathSuggestion,
} from "@/lib/shoppingWizard";

import "./shopping.css";
import { readShoppingDraft, writeShoppingDraft, type ShoppingDraftEntry, type ShoppingDraft } from "@/lib/conseil13-shopping-draft";

const ShoppingBankRecommendations = dynamic(() => import("@/components/workspace/ShoppingBankRecommendations").then(module => module.ShoppingBankRecommendations));
const ShoppingPublishedRecommendations = dynamic(() => import("@/components/workspace/ShoppingPublishedRecommendations").then(module => module.ShoppingPublishedRecommendations));

const ShoppingMortgageRecommendations = dynamic(() => import("@/components/workspace/ShoppingMortgageRecommendations").then((module) => module.ShoppingMortgageRecommendations));

const ICONS = {
  credit_card: CreditCard,
  banking: Landmark,
  mortgage: House,
  student_loan: GraduationCap,
  personal_loan: Banknote,
  auto_insurance: Car,
  life_insurance: ShieldCheck,
  tax: ReceiptText,
} satisfies Record<ShoppingCategoryId, typeof CreditCard>;

function shoppingStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

type Stage = "category" | "quiz" | "results";
const EMPTY_CATALOG: ShoppingProduct[] = [];

function money(
  value: number | null | undefined,
  language: "fr" | "en",
): string {
  if (value == null || !Number.isFinite(value)) return "N/D";
  return new Intl.NumberFormat(localeFor(language), {
    style: "currency",
    currency: "CAD",
    maximumFractionDigits: 0,
  }).format(value);
}

function answerLabel(
  question: ShoppingQuestion,
  answer: ShoppingAnswer | undefined,
  language: "fr" | "en",
): string {
  if (answer == null) return "";
  if (question.type === "number") {
    return `${Number(answer).toLocaleString(localeFor(language))}${
      language === "fr"
        ? question.suffixFr
          ? ` ${question.suffixFr}`
          : ""
        : question.suffixEn
          ? ` ${question.suffixEn}`
          : ""
    }`;
  }
  const option = question.options?.find(
    (item) => item.value === String(answer),
  );
  return option
    ? pick(language, option.labelFr, option.labelEn)
    : String(answer);
}

function QuestionView({
  question,
  answer,
  language,
  onAnswer,
}: {
  question: ShoppingQuestion;
  answer: ShoppingAnswer | undefined;
  language: "fr" | "en";
  onAnswer: (value: ShoppingAnswer) => void;
}) {
  if (question.type === "number") {
    return (
      <div className={"anatole-shopping_numberAnswer__"}>
        <input
          autoFocus
          min={question.min}
          max={question.max}
          step={question.step ?? 1}
          type="number"
          value={typeof answer === "number" ? String(answer) : ""}
          onChange={(event) => {
            const raw = event.target.value;
            const parsed = Number(raw);
            if (!raw || !Number.isFinite(parsed)) return;
            onAnswer(parsed);
          }}
          placeholder="0"
        />
        <span>
          {pick(
            language,
            question.suffixFr ?? "",
            question.suffixEn ?? "",
          )}
        </span>
      </div>
    );
  }

  if (question.type === "select") {
    return (
      <select
        autoFocus
        className={"anatole-shopping_selectAnswer__"}
        value={typeof answer === "string" ? answer : ""}
        onChange={(event) => onAnswer(event.target.value)}
      >
        <option value="">
          {pick(language, "Choisir…", "Choose…")}
        </option>
        {question.options?.map((option) => (
          <option key={option.value} value={option.value}>
            {pick(language, option.labelFr, option.labelEn)}
          </option>
        ))}
      </select>
    );
  }

  return (
    <div className={"anatole-shopping_answerGrid__"}>
      {question.options?.map((option) => {
        const active = answer === option.value;
        return (
          <button
            key={option.value}
            type="button"
            className={`${"anatole-shopping_answerCard__"} ${
              active ? "anatole-shopping_answerCardActive__" : ""
            }`}
            onClick={() => onAnswer(option.value)}
          >
            <span className={"anatole-shopping_answerCheck__"}>
              {active ? <Check size={14} /> : null}
            </span>
            <strong>
              {pick(language, option.labelFr, option.labelEn)}
            </strong>
            {option.detailFr || option.detailEn ? (
              <small>
                {pick(
                  language,
                  option.detailFr ?? "",
                  option.detailEn ?? "",
                )}
              </small>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function ShoppingClient({ embedded = false, onCategoryChange, categoryRequest }: {
  embedded?: boolean;
  onCategoryChange?: (category: ShoppingCategoryId) => void;
  categoryRequest?: { id: number; category: ShoppingCategoryId; prefill?: ShoppingAnswers } | null;
}) {
  const { preferences } = usePreferences();
  const language = preferences.language;
  const searchParams = useSearchParams();
  const requestedCategory = searchParams.get("category");
  const deepLinkedCategory = SHOPPING_CATEGORIES.some(
    (item) => item.id === requestedCategory,
  )
    ? (requestedCategory as ShoppingCategoryId)
    : null;

  const [draftReady, setDraftReady] = useState(false);
  const [stage, setStage] = useState<Stage>(deepLinkedCategory ? "quiz" : "category");
  const [category, setCategory] = useState<ShoppingCategoryId | null>(deepLinkedCategory);
  const [answers, setAnswers] = useState<ShoppingAnswers>({});
  const [catalogs, setCatalogs] = useState<Partial<Record<ShoppingCategoryId, ShoppingProduct[]>>>({});
  const [catalogError, setCatalogError] = useState<ShoppingCategoryId | null>(null);
  const [questionSets, setQuestionSets] = useState<Partial<Record<ShoppingCategoryId, ShoppingQuestion[]>>>({});
  const [questionError, setQuestionError] = useState<ShoppingCategoryId | null>(null);
  const [guides, setGuides] = useState<Record<string, Omit<ShoppingPathSuggestion, "matchScore">> | null>(null);
  const [guideError, setGuideError] = useState(false);
  const [questionIndex, setQuestionIndex] = useState(0);
  const entriesRef = useRef<ShoppingDraft["entries"]>({});
  const handledRequestRef = useRef<number | null>(null);
  const publishedCategory = category === "mortgage" || category === "banking" || category === "credit_card" || category === "personal_loan";
  const CatalogContainer = publishedCategory && category !== "mortgage" ? "details" : "div";
  const Container = embedded ? "section" : "main";
  const PromiseBar = embedded ? "details" : "section";

  useEffect(() => {
    if (!category || category === "mortgage" || catalogs[category] || catalogError === category) return;
    const controller = new AbortController();
    loadShoppingCatalog(category, controller.signal)
      .then((rows) => setCatalogs((old) => ({ ...old, [category]: rows })))
      .catch(() => { if (!controller.signal.aborted) setCatalogError(category); });
    return () => controller.abort();
  }, [category, catalogs, catalogError]);

  useEffect(() => {
    if (!category || questionSets[category] || questionError === category) return;
    const controller = new AbortController();
    loadShoppingQuestions(category, controller.signal)
      .then((rows) => { if (!controller.signal.aborted) setQuestionSets((old) => ({ ...old, [category]: rows })); })
      .catch(() => { if (!controller.signal.aborted) setQuestionError(category); });
    return () => controller.abort();
  }, [category, questionSets, questionError]);

  const categoryCatalog = category ? catalogs[category] ?? EMPTY_CATALOG : EMPTY_CATALOG;

  useEffect(() => {
    if (stage !== "results" || guides || guideError) return;
    const controller = new AbortController();
    fetch("/shopping/guides.json", { signal: controller.signal, cache: "force-cache" })
      .then(async response => {
        if (!response.ok) throw new Error("guides_unavailable");
        const body = await response.json();
        if (!body || typeof body !== "object" || !Object.values(body).every(row => row && typeof row === "object" && "titleFr" in row && "titleEn" in row)) throw new Error("guides_invalid");
        if (!controller.signal.aborted) setGuides(body);
      }).catch(() => { if (!controller.signal.aborted) setGuideError(true); });
    return () => controller.abort();
  }, [stage, guides, guideError]);

  const questions = useMemo(
    () =>
      category
        ? shoppingQuestionsFor(category, answers, questionSets[category])
        : [],
    [answers, category, questionSets],
  );

  const currentQuestion =
    questions[Math.min(questionIndex, Math.max(0, questions.length - 1))] ??
    null;

  const profile = useMemo(
    () =>
      category
        ? shoppingProfileFromAnswers(category, answers)
        : null,
    [answers, category],
  );

  const suggestions = useMemo(
    () =>
      category
        ? shoppingSuggestionsFor(category, answers, guides ?? {})
        : [],
    [answers, category, guides],
  );

  const productMatches = useMemo(
    () =>
      category && category !== "mortgage"
        ? recommendShoppingProducts(category, answers, categoryCatalog)
        : [],
    [answers, category, categoryCatalog],
  );

  const verifiedOffers = useMemo(() => {
    if (!category || !profile || category === "mortgage" || !catalogs[category]) return [];
    return evaluateShoppingOffers(
      offersForCategory(category, STARTER_OFFERS),
      profile,
      null,
    ).slice(0, 4);
  }, [category, profile, catalogs]);

  const categoryMeta = category
    ? SHOPPING_CATEGORIES.find((item) => item.id === category) ?? null
    : null;

  const completedCount = questions.filter((question) =>
    questionAnswered(question, answers),
  ).length;

  const progress =
    questions.length > 0
      ? Math.round((completedCount / questions.length) * 100)
      : 0;
  const autoAdvance = embedded;

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const draft = readShoppingDraft(shoppingStorage());
      entriesRef.current = draft.entries;
      const selected = deepLinkedCategory ?? draft.selectedCategory;
      if (selected) {
        const entry = draft.entries[selected];
        setCategory(selected);
        setStage(entry?.stage ?? "quiz");
        setAnswers(entry?.answers ?? {});
        setQuestionIndex(entry?.questionIndex ?? 0);
      }
      setDraftReady(true);
    });
    return () => { cancelled = true; };
  }, [deepLinkedCategory]);

  const chooseCategory = useCallback((next: ShoppingCategoryId, prefill?: ShoppingAnswers) => {
    if (category) entriesRef.current[category] = { stage: stage === "category" ? "quiz" : stage, answers, questionIndex };
    const previous = entriesRef.current[next];
    onCategoryChange?.(next);
    setCategory(next);
    setAnswers(previous?.answers ?? prefill ?? {});
    setQuestionIndex(previous?.questionIndex ?? 0);
    setStage(previous?.stage ?? "quiz");
  }, [answers, category, onCategoryChange, questionIndex, stage]);

  useEffect(() => {
    if (category) onCategoryChange?.(category);
  }, [category, onCategoryChange]);

  useEffect(() => {
    if (!draftReady || !categoryRequest || handledRequestRef.current === categoryRequest.id) return;
    handledRequestRef.current = categoryRequest.id;
    chooseCategory(categoryRequest.category, categoryRequest.prefill);
  }, [categoryRequest, chooseCategory, draftReady]);

  useEffect(() => {
    if (!draftReady) return;
    if (category) entriesRef.current[category] = { stage: stage === "category" ? "quiz" : stage, answers, questionIndex } satisfies ShoppingDraftEntry;
    writeShoppingDraft(shoppingStorage(), {
      version: 1, selectedCategory: category, entries: entriesRef.current,
    });
  }, [category, stage, answers, questionIndex, draftReady]);

  function answer(value: ShoppingAnswer) {
    if (!currentQuestion) return;
    const updated = { ...answers, [currentQuestion.id]: value };
    setAnswers(updated);
    if (autoAdvance && currentQuestion.type !== "number") advance(updated);
  }

  function advance(currentAnswers: ShoppingAnswers) {
    let nextIndex = questionIndex + 1;
    if (autoAdvance) {
      while (nextIndex < questions.length && questionAnswered(questions[nextIndex], currentAnswers)) nextIndex += 1;
    }
    if (nextIndex >= questions.length) setStage("results");
    else setQuestionIndex(nextIndex);
  }

  function next() {
    if (!currentQuestion || !questionAnswered(currentQuestion, answers)) {
      return;
    }
    advance(answers);
  }

  function previous() {
    if (questionIndex === 0) {
      setStage("category");
      return;
    }
    setQuestionIndex((current) => Math.max(0, current - 1));
  }

  function restartQuiz() {
    setAnswers({});
    setQuestionIndex(0);
    setStage("quiz");
  }

  return (
    <Container className={`anatole-shopping_page__${embedded ? " anatole-shopping_embedded__" : ""}${publishedCategory && stage === "results" ? " anatole-shopping_mortgageResults__" : ""}`}>
      {category && !questionSets[category] ? <p role={questionError === category ? "alert" : "status"}>
        {questionError === category ? pick(language, "Questionnaire indisponible.", "Questionnaire unavailable.") : pick(language, "Chargement du questionnaire…", "Loading questionnaire…")}
        {questionError === category ? <button type="button" onClick={() => setQuestionError(null)}>{pick(language, "Réessayer", "Retry")}</button> : null}
      </p> : null}
      {!embedded ? <header className={"anatole-shopping_hero__"}>
        <div>
          <Link href="/assistant" className={"anatole-shopping_backLink__"}>
            <ArrowLeft size={15} />
            {pick(language, "Anatole Conseil", "Anatole Advice")}
          </Link>
          <span className={"anatole-shopping_eyebrow__"}>
            ANATOLE {pick(language, "MAGASINER", "SHOP")}
          </span>
          <h1>
            {pick(
              language,
              publishedCategory && stage === "results" ? `Comparer : ${categoryMeta?.labelFr ?? ""}` : "Dis-moi ce dont tu as besoin. Anatole fait le tri.",
              publishedCategory && stage === "results" ? `Compare: ${categoryMeta?.labelEn ?? ""}` : "Tell me what you need. Anatole sorts it out.",
            )}
          </h1>
          <p>
            {pick(
              language,
              publishedCategory && stage === "results" ? "Taux publiés vérifiés, calculs explicites et limites de comparaison visibles." : "Tu ne remplis plus un tableau d’offres. Anatole te pose quelques questions, construit ton profil de magasinage et te présente les pistes qui correspondent le mieux à tes réponses.",
              publishedCategory && stage === "results" ? "Checked published rates, explicit estimates and clear comparison limits." : "You no longer fill out an offer spreadsheet. Anatole asks a few questions, builds your shopping profile and shows the paths that best fit your answers.",
            )}
          </p>
        </div>
        <div className={"anatole-shopping_heroSeal__"}>
          <Sparkles size={22} />
          <strong>
            {stage === "results"
              ? publishedCategory ? "CAD" : `${productMatches[0]?.matchScore ?? suggestions[0]?.matchScore ?? "—"}%`
              : "Q&A"}
          </strong>
          <span>
            {stage === "results"
              ? publishedCategory ? pick(language, "données publiées", "published data") : pick(language, "meilleure correspondance", "top match")
              : pick(language, "questions adaptatives", "adaptive questions")}
          </span>
        </div>
      </header> : null}

      <PromiseBar className={"anatole-shopping_promiseBar__"}>
        {embedded ? <summary>{pick(language, "Comment les offres sont classées", "How offers are ranked")}</summary> : null}
        <span>
          <ShieldCheck size={15} />
          {pick(
            language,
            "Aucun produit ne paie pour remonter dans les résultats.",
            "No product pays to rank higher.",
          )}
        </span>
        <span>
          <Target size={15} />
          {pick(
            language,
            "Les propositions reflètent uniquement les réponses et les données disponibles.",
            "Suggestions reflect only your answers and available data.",
          )}
        </span>
      </PromiseBar>

      {stage === "category" ? (
        <section className={"anatole-shopping_categoryStage__"}>
          <div className={"anatole-shopping_stageHeading__"}>
            <span>01</span>
            <div>
              <h2>
                {pick(
                  language,
                  "Qu’est-ce que tu veux magasiner ?",
                  "What are you shopping for?",
                )}
              </h2>
              <p>
                {pick(
                  language,
                  "Choisis une catégorie. Le questionnaire change complètement selon le produit.",
                  "Choose a category. The questionnaire changes completely by product.",
                )}
              </p>
            </div>
          </div>

          <div className={"anatole-shopping_categoryGrid__"}>
            {SHOPPING_CATEGORIES.map((item) => {
              const Icon = ICONS[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  className={"anatole-shopping_categoryCard__"}
                  onClick={() => chooseCategory(item.id)}
                >
                  <span className={"anatole-shopping_categoryIcon__"}>
                    <Icon size={24} />
                  </span>
                  <strong>
                    {pick(language, item.labelFr, item.labelEn)}
                  </strong>
                  <small>
                    {pick(
                      language,
                      item.descriptionFr,
                      item.descriptionEn,
                    )}
                  </small>
                  <span className={"anatole-shopping_categoryCta__"}>
                    {pick(language, "Commencer", "Start")}{" "}
                    <ArrowRight size={13} />
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {stage === "quiz" && category && currentQuestion ? (
        <section className={"anatole-shopping_quizShell__"}>
          <aside className={"anatole-shopping_quizRail__"}>
            <button
              type="button"
              className={"anatole-shopping_categoryMini__"}
              onClick={() => setStage("category")}
            >
              {(() => {
                const Icon = ICONS[category];
                return <Icon size={18} />;
              })()}
              <span>
                {pick(
                  language,
                  categoryMeta?.labelFr ?? "",
                  categoryMeta?.labelEn ?? "",
                )}
              </span>
            </button>

            <div className={"anatole-shopping_progressBlock__"}>
              <div>
                <span>
                  {pick(language, "Progression", "Progress")}
                </span>
                <strong>{progress}%</strong>
              </div>
              <div className={"anatole-shopping_progressTrack__"}>
                <span style={{ width: `${progress}%` }} />
              </div>
              <small>
                {pick(
                  language,
                  `Question ${questionIndex + 1} sur ${questions.length}`,
                  `Question ${questionIndex + 1} of ${questions.length}`,
                )}
              </small>
            </div>

            <div className={"anatole-shopping_railNote__"}>
              <WalletCards size={18} />
              <p>
                {pick(
                  language,
                  "Une seule question à la fois. Les questions inutiles sont retirées automatiquement.",
                  "One question at a time. Irrelevant questions are removed automatically.",
                )}
              </p>
            </div>
          </aside>

          <div
            className={"anatole-shopping_questionPanel__"}
            data-testid={`shopping-question-${currentQuestion.id}`}
          >
            <div className={"anatole-shopping_questionNumber__"}>
              {String(questionIndex + 1).padStart(2, "0")}
            </div>
            <div className={"anatole-shopping_questionCopy__"}>
              <span className={"anatole-shopping_eyebrow__"}>
                {pick(
                  language,
                  "TON PROFIL DE MAGASINAGE",
                  "YOUR SHOPPING PROFILE",
                )}
              </span>
              <h2>
                {pick(
                  language,
                  currentQuestion.promptFr,
                  currentQuestion.promptEn,
                )}
              </h2>
              <p>
                {pick(
                  language,
                  currentQuestion.helperFr,
                  currentQuestion.helperEn,
                )}
              </p>
            </div>

            <QuestionView
              question={currentQuestion}
              answer={answers[currentQuestion.id]}
              language={language}
              onAnswer={answer}
            />

            <div className={"anatole-shopping_quizActions__"}>
              <button
                type="button"
                className={"anatole-shopping_secondaryButton__"}
                onClick={previous}
              >
                <ChevronLeft size={15} />
                {pick(language, "Retour", "Back")}
              </button>
              <button
                type="button"
                data-testid="shopping-continue"
                className={"anatole-shopping_primaryButton__"}
                disabled={!questionAnswered(currentQuestion, answers)}
                onClick={next}
              >
                {questionIndex >= questions.length - 1
                  ? pick(
                      language,
                      "Voir mes propositions",
                      "See my suggestions",
                    )
                  : pick(language, "Continuer", "Continue")}
                <ArrowRight size={15} />
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {stage === "results" && category && profile ? (
        <section className={"anatole-shopping_resultsStage__"}>
          <div className={"anatole-shopping_resultsHero__"}>
            <div>
              <span className={"anatole-shopping_eyebrow__"}>
                {pick(
                  language,
                  "PROFIL TERMINÉ",
                  "PROFILE COMPLETE",
                )}
              </span>
              <h2>
                {pick(
                  language,
                  "Voici ce qu’Anatole te propose.",
                  "Here is what Anatole suggests.",
                )}
              </h2>
              <p>
                {pick(
                  language,
                  "Ce ne sont pas des gagnants absolus. Ce sont les structures qui correspondent le mieux à tes réponses, avec les points à vérifier avant de choisir un fournisseur.",
                  "These are not absolute winners. They are the structures that best fit your answers, with the items to verify before choosing a provider.",
                )}
              </p>
            </div>
            <div className={"anatole-shopping_resultsActions__"}>
              <button
                type="button"
                className={"anatole-shopping_secondaryButton__"}
                onClick={() => {
                  setStage("quiz");
                  setQuestionIndex(0);
                }}
              >
                <ArrowLeft size={14} />
                {pick(language, "Modifier mes réponses", "Edit my answers")}
              </button>
              <button
                type="button"
                className={"anatole-shopping_ghostButton__"}
                onClick={restartQuiz}
              >
                <RotateCcw size={14} />
                {pick(language, "Recommencer", "Restart")}
              </button>
            </div>
          </div>

          {category === "banking" ? <ShoppingBankRecommendations answers={answers} language={language} /> : null}
          {category === "credit_card" ? <ShoppingPublishedRecommendations key="credit_card" category="credit_card" answers={answers} language={language} /> : null}
          {category === "personal_loan" ? <>
            <label>{pick(language, "Type de financement", "Financing type")} <select value={answers.repayment_style === "revolving" ? "revolving" : "fixed"} onChange={event => setAnswers(old => ({ ...old, repayment_style: event.target.value }))}>
              <option value="fixed">{pick(language, "Prêt personnel", "Personal loan")}</option><option value="revolving">{pick(language, "Marge de crédit", "Credit line")}</option>
            </select></label>
            <ShoppingPublishedRecommendations key={answers.repayment_style === "revolving" ? "credit_line" : "personal_loan"} category={answers.repayment_style === "revolving" ? "credit_line" : "personal_loan"} answers={answers} language={language} />
          </> : null}

          <div className={"anatole-shopping_answerSummary__"}>
            {questions.map((question) => {
              const label = answerLabel(
                question,
                answers[question.id],
                language,
              );
              if (!label) return null;
              return (
                <span key={question.id}>
                  <small>
                    {pick(
                      language,
                      question.promptFr,
                      question.promptEn,
                    )}
                  </small>
                  <strong>{label}</strong>
                </span>
              );
            })}
          </div>

          <CatalogContainer>
          {publishedCategory && category !== "mortgage" ? <summary>{pick(language, "Explorer le catalogue historique — tarifs à reconfirmer", "Explore the historical catalogue — reconfirm pricing")}</summary> : null}
          {category === "mortgage" ? <ShoppingMortgageRecommendations answers={answers} language={language} /> : productMatches.length ? (
            <ShoppingProductRecommendations
              category={category}
              language={language}
              matches={productMatches}
              answers={answers}
              catalogCount={categoryCatalog.length}
              catalogIssuerCount={new Set(categoryCatalog.map((item) => item.issuer)).size}
            />
          ) : null}
          </CatalogContainer>
          {category !== "mortgage" && category && !catalogs[category] ? <p role="status">{catalogError === category ? <>{pick(language, "Catalogue indisponible temporairement.", "Catalog temporarily unavailable.")} <button type="button" onClick={() => setCatalogError(null)}>{pick(language, "Réessayer", "Retry")}</button></> : pick(language, "Chargement des produits…", "Loading products…")}</p> : null}

          <div className={"anatole-shopping_stageHeading__"}>
            <span>↳</span>
            <div>
              <h2>
                {category === "mortgage" ? pick(language, "Comprendre les types de prêt", "Understand mortgage types") : pick(language, "Lecture Anatole de ton profil", "Anatole's read of your profile")}
              </h2>
              <p>
                {pick(
                  language,
                  category === "mortgage" ? "Les cartes ci-dessous décrivent les familles de produits. Les taux et offres publiés sont présentés séparément ci-dessus." : "Les produits ci-dessus sont concrets. Les cartes ci-dessous expliquent la logique de produit qui a conduit au classement.",
                  category === "mortgage" ? "The cards below describe product families. Published rates and offers are shown separately above." : "The products above are concrete. The cards below explain the product logic that drove the ranking.",
                )}
              </p>
            </div>
          </div>

          <div className={"anatole-shopping_suggestionGrid__"}>
            {guideError ? <p role="alert">{pick(language, "Guides indisponibles.", "Guides unavailable.")} <button type="button" onClick={() => setGuideError(false)}>{pick(language, "Réessayer", "Retry")}</button></p> : !guides ? <p role="status">{pick(language, "Chargement des explications…", "Loading explanations…")}</p> : null}
            {suggestions.slice(0, 3).map((suggestion, index) => {
              const source = suggestion.sourceIds
                .map(shoppingSourceById)
                .find(Boolean);
              return (
                <article
                  key={suggestion.id}
                  className={`${"anatole-shopping_suggestionCard__"} ${
                    index === 0 && !publishedCategory ? "anatole-shopping_suggestionPrimary__" : ""
                  }`}
                >
                  <header>
                    <span className={"anatole-shopping_rankTag__"}>
                      {publishedCategory ? pick(language, "FAMILLE DE PRODUITS", "PRODUCT FAMILY") : index === 0
                        ? pick(language, "MEILLEURE CORRESPONDANCE", "TOP MATCH")
                        : `#${index + 1}`}
                    </span>
                    {!publishedCategory ? <div className={"anatole-shopping_matchScore__"}>
                      <strong>{suggestion.matchScore}%</strong>
                      <span>
                        {pick(language, "match", "match")}
                      </span>
                    </div> : null}
                  </header>

                  <h3>
                    {pick(
                      language,
                      suggestion.titleFr,
                      suggestion.titleEn,
                    )}
                  </h3>
                  <p className={"anatole-shopping_suggestionDescription__"}>
                    {pick(
                      language,
                      suggestion.descriptionFr,
                      suggestion.descriptionEn,
                    )}
                  </p>

                  <div className={"anatole-shopping_reasonBlock__"}>
                    <strong>
                      {pick(
                        language,
                        "Pourquoi ça ressort",
                        "Why it stands out",
                      )}
                    </strong>
                    <ul>
                      {(language === "fr"
                        ? suggestion.whyFr
                        : suggestion.whyEn
                      ).map((item) => (
                        <li key={item}>
                          <Check size={13} />
                          {item}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className={"anatole-shopping_watchBlock__"}>
                    <strong>
                      {pick(
                        language,
                        "À vérifier avant de signer",
                        "Verify before signing",
                      )}
                    </strong>
                    <ul>
                      {(language === "fr"
                        ? suggestion.watchFr
                        : suggestion.watchEn
                      ).map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  {source ? (
                    <a
                      href={
                        language === "fr"
                          ? source.urlFr
                          : source.urlEn
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className={"anatole-shopping_sourceButton__"}
                    >
                      <FileText size={14} />
                      {pick(
                        language,
                        "Voir les offres / règles à la source",
                        "View offers / rules at source",
                      )}
                      <ExternalLink size={13} />
                    </a>
                  ) : null}
                </article>
              );
            })}
          </div>

                  {productMatches.length ? null : verifiedOffers.length ? (
            <section className={"anatole-shopping_verifiedSection__"}>
              <div className={"anatole-shopping_stageHeading__"}>
                <span>+</span>
                <div>
                  <h2>
                    {pick(
                      language,
                      "Offres vérifiées déjà dans Anatole",
                      "Verified offers already in Anatole",
                    )}
                  </h2>
                  <p>
                    {pick(
                      language,
                      "Quand Anatole possède des données produit suffisamment structurées, il peut aussi afficher directement les offres qui correspondent à ton profil.",
                      "When Anatole has sufficiently structured product data, it can also show offers that fit your profile directly.",
                    )}
                  </p>
                </div>
              </div>

              <div className={"anatole-shopping_verifiedGrid__"}>
                {verifiedOffers.map((evaluation) => (
                  <article key={evaluation.offer.id}>
                    <div>
                      <span>{evaluation.offer.provider}</span>
                      <h3>{evaluation.offer.name}</h3>
                    </div>
                    <strong>{evaluation.matchScore}%</strong>
                    <p>
                      {pick(
                        language,
                        evaluation.metricLabelFr,
                        evaluation.metricLabelEn,
                      )}
                      :{" "}
                      <b>
                        {money(
                          evaluation.estimatedCost,
                          language,
                        )}
                      </b>
                    </p>
                    <a
                      href={evaluation.offer.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {pick(
                        language,
                        "Vérifier la fiche source",
                        "Verify source record",
                      )}
                      <ExternalLink size={12} />
                    </a>
                  </article>
                ))}
              </div>
            </section>
          ) : (
            <section className={"anatole-shopping_dataBoundary__"}>
              <ShieldCheck size={19} />
              <div>
                <strong>
                  {pick(
                    language,
                    "Anatole ne fabrique pas d’offres qui ne sont pas dans ses données.",
                    "Anatole does not invent offers that are not in its data.",
                  )}
                </strong>
                <p>
                  {pick(
                    language,
                    category === "mortgage"
                      ? "Les cartes ci-dessus expliquent les types de prêt. Les offres hypothécaires publiées et vérifiées figurent dans Smart Match, avec leurs limites et leurs sources officielles."
                      : "Pour cette catégorie, Anatole te donne d’abord le type de produit qui correspond à ton profil et t’envoie vers la source officielle. À mesure que les flux produits seront branchés, les offres réelles apparaîtront directement ici.",
                    category === "mortgage"
                      ? "The cards above explain mortgage types. Published, checked mortgage offers appear in Smart Match with their limits and official sources."
                      : "For this category, Anatole first shows the product structure that fits your profile and links to the official source. As product feeds are connected, live offers will appear directly here.",
                  )}
                </p>
              </div>
            </section>
          )}
        </section>
      ) : null}
    </Container>
  );
}
