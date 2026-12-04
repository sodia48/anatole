import {
  DEFAULT_SHOPPING_PROFILE,
  SHOPPING_SOURCES,
  type ShoppingCategoryId,
  type ShoppingProfile,
} from "@/lib/shopping";

export type ShoppingAnswer = string | number | boolean;
export type ShoppingAnswers = Record<string, ShoppingAnswer | undefined>;

export type ShoppingQuestionOption = {
  value: string;
  labelFr: string;
  labelEn: string;
  detailFr?: string;
  detailEn?: string;
};

export type ShoppingQuestion = {
  id: string;
  type: "choice" | "number" | "select";
  promptFr: string;
  promptEn: string;
  helperFr: string;
  helperEn: string;
  suffixFr?: string;
  suffixEn?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: ShoppingQuestionOption[];
  when?: (answers: ShoppingAnswers) => boolean;
};

export type ShoppingPathSuggestion = {
  id: string;
  titleFr: string;
  titleEn: string;
  descriptionFr: string;
  descriptionEn: string;
  matchScore: number;
  whyFr: string[];
  whyEn: string[];
  watchFr: string[];
  watchEn: string[];
  sourceIds: string[];
};

export async function loadShoppingQuestions(category: ShoppingCategoryId, signal: AbortSignal): Promise<ShoppingQuestion[]> {
  const response = await fetch(`/shopping/questions/${category}.json`, { signal, cache: "force-cache" });
  if (!response.ok) throw new Error("questions_unavailable");
  const rows: unknown = await response.json();
  if (!Array.isArray(rows) || !rows.length || !rows.every((row) => row && typeof row.id === "string" && ["choice", "select", "number"].includes(row.type) && typeof row.promptFr === "string" && typeof row.promptEn === "string")) throw new Error("questions_invalid");
  return rows;
}

const QUESTION_RULES: Record<string, (answers: ShoppingAnswers) => boolean> = {
"credit_card:carried_balance": (answers: ShoppingAnswers) => answers.balance_behavior === "carry" ||
                answers.balance_behavior === "sometimes",
"mortgage:loan_amount": (answers: ShoppingAnswers) => answers.mortgage_stage === "purchase",
"mortgage:current_balance": (answers: ShoppingAnswers) => ["refinance", "renewal"].includes(String(answers.mortgage_stage)),
"mortgage:existing_insurance": (a: ShoppingAnswers) => a.mortgage_stage === "renewal",
"mortgage:other_secured_debt": (answers: ShoppingAnswers) => answers.mortgage_stage === "refinance",
"mortgage:current_rate_type": (a: ShoppingAnswers) => a.mortgage_stage === "refinance",
"mortgage:property_value": (answers: ShoppingAnswers) => answers.mortgage_stage === "refinance",
"mortgage:additional_amount": (answers: ShoppingAnswers) => answers.mortgage_stage === "refinance",
"mortgage:current_rate": (answers: ShoppingAnswers) => answers.mortgage_stage === "refinance",
"mortgage:remaining_term_months": (answers: ShoppingAnswers) => answers.mortgage_stage === "refinance",
"mortgage:remaining_amortization": (answers: ShoppingAnswers) => answers.mortgage_stage === "refinance",
"mortgage:refinance_costs_known": (a: ShoppingAnswers) => a.mortgage_stage === "refinance",
"mortgage:prepayment_penalty": (a: ShoppingAnswers) => a.mortgage_stage === "refinance" && a.refinance_costs_known === "yes",
"mortgage:refinance_fees": (a: ShoppingAnswers) => a.mortgage_stage === "refinance" && a.refinance_costs_known === "yes",
"mortgage:refinance_goal": (a: ShoppingAnswers) => a.mortgage_stage === "refinance"
};

function stringAnswer(
  answers: ShoppingAnswers,
  key: string,
  fallback = "",
): string {
  const value = answers[key];
  return typeof value === "string" ? value : fallback;
}

function numberAnswer(
  answers: ShoppingAnswers,
  key: string,
  fallback = 0,
): number {
  const value = answers[key];
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : fallback;
}

export function shoppingQuestionsFor(category: ShoppingCategoryId, answers: ShoppingAnswers, questions: ShoppingQuestion[] = []): ShoppingQuestion[] {
  return questions.filter((question) => QUESTION_RULES[`${category}:${question.id}`]?.(answers) ?? true);
}

export function questionAnswered(
  question: ShoppingQuestion,
  answers: ShoppingAnswers,
): boolean {
  const value = answers[question.id];
  if (question.type === "number") {
    return typeof value === "number" && Number.isFinite(value) && (question.min === undefined || value >= question.min) && (question.max === undefined || value <= question.max);
  }
  return typeof value === "string" && value.length > 0;
}

export function shoppingProfileFromAnswers(
  category: ShoppingCategoryId,
  answers: ShoppingAnswers,
): ShoppingProfile {
  const profile: ShoppingProfile = {
    ...DEFAULT_SHOPPING_PROFILE,
    province: stringAnswer(answers, "province", DEFAULT_SHOPPING_PROFILE.province),
  };

  if (category === "credit_card") {
    profile.monthlyCardSpend = numberAnswer(answers, "monthly_spend", 0);
    profile.carriedCardBalance =
      stringAnswer(answers, "balance_behavior") === "full"
        ? 0
        : numberAnswer(answers, "carried_balance", 0);

    const goal = stringAnswer(answers, "reward_goal");
    if (stringAnswer(answers, "balance_behavior") === "carry") {
      profile.priority = "lowest_rate";
    } else if (goal === "low_fee") {
      profile.priority = "lowest_cost";
    } else if (goal === "insurance") {
      profile.priority = "coverage";
    } else {
      profile.priority = "rewards";
    }
  }

  if (category === "banking") {
    profile.monthlyTransactions = numberAnswer(answers, "monthly_transactions", 0);
    profile.averageBankBalance = numberAnswer(answers, "average_balance", 0);
    profile.priority =
      stringAnswer(answers, "banking_goal") === "savings"
        ? "lowest_rate"
        : stringAnswer(answers, "fee_tolerance") === "zero"
          ? "lowest_cost"
          : "simplicity";
  }

  if (
    category === "mortgage" ||
    category === "student_loan" ||
    category === "personal_loan"
  ) {
    profile.loanAmount = numberAnswer(answers, "loan_amount", 0);
    if (category === "mortgage") {
      if (answers.mortgage_stage === "renewal" || answers.mortgage_stage === "refinance") {
        profile.loanAmount = numberAnswer(answers, "current_balance", 0) + (answers.mortgage_stage === "refinance" ? numberAnswer(answers, "additional_amount", 0) : 0);
      }
      profile.amortizationYears = Number(
        stringAnswer(answers, "amortization", "25"),
      );
      profile.priority =
        stringAnswer(answers, "rate_comfort") === "flexibility"
          ? "flexibility"
          : stringAnswer(answers, "payment_buffer") === "tight"
            ? "simplicity"
            : "lowest_cost";
    } else {
      profile.priority =
        stringAnswer(answers, "repayment_style") === "flexible" ||
        stringAnswer(answers, "repayment_style") === "revolving"
          ? "flexibility"
          : "lowest_cost";
    }
  }

  if (category === "life_insurance") {
    profile.desiredCoverage = numberAnswer(answers, "coverage_need", 0);
    profile.priority =
      stringAnswer(answers, "budget_style") === "lowest"
        ? "lowest_cost"
        : "coverage";
  }

  if (category === "auto_insurance") {
    profile.priority =
      stringAnswer(answers, "deductible_style") === "high"
        ? "lowest_cost"
        : "coverage";
  }

  if (category === "tax") {
    profile.taxQuebecReturn = profile.province === "QC";
    profile.taxSelfEmployed =
      stringAnswer(answers, "tax_complexity") === "self_employed";
    profile.taxForeignAssets =
      stringAnswer(answers, "foreign_assets") === "yes";
    profile.priority =
      stringAnswer(answers, "tax_budget") === "free"
        ? "lowest_cost"
        : stringAnswer(answers, "help_level") === "guided"
          ? "simplicity"
          : "flexibility";
  }

  return profile;
}

function score(base: number, ...bonuses: Array<boolean | number>): number {
  let value = base;
  for (const bonus of bonuses) {
    value += typeof bonus === "number" ? bonus : bonus ? 10 : 0;
  }
  return Math.max(35, Math.min(98, Math.round(value)));
}

export function shoppingSuggestionsFor(
  category: ShoppingCategoryId,
  answers: ShoppingAnswers,
  guides: Record<string, Omit<ShoppingPathSuggestion, "matchScore">> = {},
): ShoppingPathSuggestion[] {
  if (!Object.keys(guides).length) return [];
  const province = stringAnswer(answers, "province", "QC");

  if (category === "credit_card") {
    const behavior = stringAnswer(answers, "balance_behavior");
    const reward = stringAnswer(answers, "reward_goal");
    const fees = stringAnswer(answers, "fee_comfort");
    const travel = stringAnswer(answers, "travel_frequency");
    const spend = numberAnswer(answers, "monthly_spend");

    return [
      {
        ...guides["card-low-rate"],
        id: "card-low-rate",

        matchScore: score(48, behavior === "carry" ? 38 : 0, behavior === "sometimes" ? 22 : 0),
        whyFr: [
          behavior === "carry"
            ? "Tu as indiqué reporter régulièrement un solde."
            : "Cette piste réduit le coût si un solde est parfois reporté.",
        ],
        whyEn: [
          behavior === "carry"
            ? "You indicated that you regularly carry a balance."
            : "This path lowers cost when a balance is sometimes carried.",
        ],

      },
      {
        ...guides["card-no-fee-cashback"],
        id: "card-no-fee-cashback",

        matchScore: score(
          56,
          behavior === "full" ? 14 : 0,
          reward === "cashback" ? 18 : 0,
          fees === "none" ? 14 : 0,
          spend < 2500 ? 5 : 0,
        ),
        whyFr: [
          reward === "cashback"
            ? "Tu préfères une valeur facile à mesurer en argent."
            : "La simplicité réduit le risque de payer pour des avantages peu utilisés.",
        ],
        whyEn: [
          reward === "cashback"
            ? "You prefer value that is easy to measure in cash."
            : "Simplicity reduces the risk of paying for unused perks.",
        ],

      },
      {
        ...guides["card-travel"],
        id: "card-travel",

        matchScore: score(
          48,
          reward === "travel" ? 22 : 0,
          travel === "frequent" ? 20 : travel === "some" ? 8 : -12,
          fees === "premium" ? 10 : fees === "none" ? -12 : 0,
          spend >= 2500 ? 8 : 0,
        ),

      },
    ].sort((a, b) => b.matchScore - a.matchScore);
  }

  if (category === "banking") {
    const goal = stringAnswer(answers, "banking_goal");
    const branch = stringAnswer(answers, "branch_need");
    const fees = stringAnswer(answers, "fee_tolerance");
    const transactions = numberAnswer(answers, "monthly_transactions");

    return [
      {
        ...guides["bank-no-fee-digital"],
        id: "bank-no-fee-digital",

        matchScore: score(58, fees === "zero" ? 22 : 0, branch === "never" ? 14 : 0, transactions >= 20 ? 6 : 0),

      },
      {
        ...guides["bank-low-cost-branch"],
        id: "bank-low-cost-branch",

        matchScore: score(52, branch === "sometimes" ? 18 : 0, branch === "often" ? 16 : 0, fees === "low" ? 15 : 0),

      },
      {
        ...guides["bank-savings"],
        id: "bank-savings",

        matchScore: score(46, goal === "savings" ? 35 : goal === "both" ? 16 : 0),

      },
    ].sort((a, b) => b.matchScore - a.matchScore);
  }

  if (category === "mortgage") {
    const rateComfort = stringAnswer(answers, "rate_comfort");
    const horizon = stringAnswer(answers, "change_horizon");
    const buffer = stringAnswer(answers, "payment_buffer");

    return [
      {
        ...guides["mortgage-fixed-5"],
        id: "mortgage-fixed-5",

        matchScore: score(52, rateComfort === "certainty" ? 24 : 0, buffer === "tight" ? 16 : 0, horizon === "stable" ? 9 : 0),

      },
      {
        ...guides["mortgage-fixed-3"],
        id: "mortgage-fixed-3",

        matchScore: score(55, rateComfort === "balanced" ? 23 : 0, horizon === "3to5" ? 18 : 0, buffer === "some" ? 7 : 0),

      },
      {
        ...guides["mortgage-variable"],
        id: "mortgage-variable",

        matchScore: score(45, rateComfort === "flexibility" ? 32 : 0, buffer === "comfortable" ? 18 : 0, horizon === "under3" ? 10 : 0),

      },
    ].sort((a, b) => b.matchScore - a.matchScore);
  }

  if (category === "student_loan") {
    const aid = stringAnswer(answers, "government_aid");
    const style = stringAnswer(answers, "repayment_style");
    const cosigner = stringAnswer(answers, "cosigner");

    return [
      {
        ...guides["student-public-first"],
        id: "student-public-first",

        matchScore: score(62, aid === "not_checked" ? 26 : aid === "applied" ? 12 : -2),

      },
      {
        ...guides["student-line"],
        id: "student-line",

        matchScore: score(48, aid === "maxed" ? 24 : 0, style === "flexible" ? 22 : 0, cosigner === "yes" ? 7 : 0),

      },
      {
        ...guides["student-fixed"],
        id: "student-fixed",

        matchScore: score(43, style === "fixed" ? 34 : 0),

      },
    ].sort((a, b) => b.matchScore - a.matchScore);
  }

  if (category === "personal_loan") {
    const style = stringAnswer(answers, "repayment_style");
    const homeowner = stringAnswer(answers, "homeowner");
    const purpose = stringAnswer(answers, "loan_purpose");

    return [
      {
        ...guides["personal-installment"],
        id: "personal-installment",

        matchScore: score(54, style === "fixed" ? 28 : 0, purpose === "consolidation" ? 10 : 0),

      },
      {
        ...guides["personal-loc"],
        id: "personal-loc",

        matchScore: score(46, style === "revolving" ? 33 : 0, purpose === "emergency" ? 12 : 0),

      },
      {
        ...guides["personal-secured"],
        id: "personal-secured",

        matchScore: score(38, homeowner === "yes" ? 35 : -18, style === "lowest_cost" ? 15 : 0),

      },
    ].sort((a, b) => b.matchScore - a.matchScore);
  }

  if (category === "auto_insurance") {
    const km = stringAnswer(answers, "annual_km");
    const deductible = stringAnswer(answers, "deductible_style");
    const bundle = stringAnswer(answers, "bundle");

    return [
      {
        ...guides["auto-multi-quote"],
        id: "auto-multi-quote",

        matchScore: 92,

      },
      {
        ...guides["auto-usage"],
        id: "auto-usage",

        matchScore: score(43, km === "under10" ? 35 : km === "10to20" ? 10 : -8),

      },
      {
        ...guides["auto-bundle"],
        id: "auto-bundle",

        matchScore: score(44, bundle === "yes" ? 34 : -10, deductible === "balanced" ? 7 : 0),

      },
    ].sort((a, b) => b.matchScore - a.matchScore);
  }

  if (category === "life_insurance") {
    const horizon = stringAnswer(answers, "coverage_horizon");
    const need = stringAnswer(answers, "main_need");
    const budget = stringAnswer(answers, "budget_style");

    return [
      {
        ...guides["life-term-10"],
        id: "life-term-10",

        matchScore: score(44, horizon === "10" ? 36 : 0, budget === "lowest" ? 16 : 0),

      },
      {
        ...guides["life-term-20-30"],
        id: "life-term-20-30",

        matchScore: score(50, horizon === "20_30" ? 32 : 0, need === "income" ? 14 : 0, need === "mortgage" ? 12 : 0),

      },
      {
        ...guides["life-permanent"],
        id: "life-permanent",

        matchScore: score(36, horizon === "lifetime" ? 39 : 0, need === "estate" ? 22 : 0, budget === "permanent" ? 15 : 0),

      },
    ].sort((a, b) => b.matchScore - a.matchScore);
  }

  const complexity = stringAnswer(answers, "tax_complexity");
  const help = stringAnswer(answers, "help_level");
  const budget = stringAnswer(answers, "tax_budget");
  const foreign = stringAnswer(answers, "foreign_assets");

  return [
    {
      ...guides["tax-free-certified"],
        id: "tax-free-certified",

      matchScore: score(56, complexity === "simple" ? 24 : 0, help === "diy" ? 13 : 0, budget === "free" ? 16 : 0),

      watchFr: [province === "QC" ? "Vérifier explicitement la prise en charge de la déclaration TP-1 du Québec." : "Vérifier les restrictions propres à la province et à l’année d’imposition."],
      watchEn: [province === "QC" ? "Explicitly verify support for Quebec’s TP-1 return." : "Check province- and tax-year-specific limitations."],

    },
    {
      ...guides["tax-guided"],
        id: "tax-guided",

      matchScore: score(48, help === "guided" ? 31 : 0, complexity !== "simple" ? 12 : 0, foreign === "yes" ? 8 : 0),

    },
    {
      ...guides["tax-pro"],
        id: "tax-pro",

      matchScore: score(35, help === "pro" ? 43 : 0, complexity === "complex" ? 29 : complexity === "rental" ? 18 : 0),

    },
  ].sort((a, b) => b.matchScore - a.matchScore);
}

export function shoppingSourceById(id: string) {
  return SHOPPING_SOURCES.find((source) => source.id === id) ?? null;
}
