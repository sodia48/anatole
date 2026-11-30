import type { ShoppingCategoryId } from "@/lib/shopping";
import type { ShoppingAnswers } from "@/lib/shoppingWizard";

export type ProductDataMode = "published" | "partial" | "live_rate" | "quote" | "registry";

export type ShoppingProduct = {
  category: ShoppingCategoryId;
  issuer: string;
  issuerKey: string;
  name: string;
  kindFr: string;
  kindEn: string;
  summaryFr: string;
  summaryEn: string;
  annualFee: number | null;
  monthlyFee: number | null;
  minimumBalance: number | null;
  transactions: number | null;
  purchaseRate: number | null;
  incomePersonal: number | null;
  incomeHousehold: number | null;
  rateSpread: number | null;
  metricsFr: string[];
  metricsEn: string[];
  tags: string[];
  provinces: string[] | null;
  dataMode: ProductDataMode;
  sourceUrl: string;
  sourceLabel: string;
  sourceNoteFr: string | null;
  sourceNoteEn: string | null;
  verifiedAt: string;
};

export type ShoppingProductMatch = {
  product: ShoppingProduct;
  matchScore: number;
  reasonsFr: string[];
  reasonsEn: string[];
  cautionsFr: string[];
  cautionsEn: string[];
};

// Load each category only when opened, preserving the legacy catalogue data.
export async function loadShoppingCatalog(category: ShoppingCategoryId, signal?: AbortSignal): Promise<ShoppingProduct[]> {
  const response = await fetch(`/shopping/${category}.json`, { signal, cache: "force-cache" });
  if (!response.ok) throw new Error("catalog_unavailable");
  const rows: unknown = await response.json();
  if (!Array.isArray(rows) || !rows.every((row) => row && typeof row === "object" && row.category === category && typeof row.name === "string" && typeof row.sourceUrl === "string" && row.sourceUrl.startsWith("https://"))) {
    throw new Error("catalog_invalid");
  }
  return rows as ShoppingProduct[];
}
function str(answers: ShoppingAnswers, key: string): string {
  const value = answers[key];
  return typeof value === "string" ? value : "";
}

function num(answers: ShoppingAnswers, key: string): number {
  const value = answers[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function has(product: ShoppingProduct, tag: string): boolean {
  return product.tags.includes(tag);
}

function clamp(value: number): number {
  return Math.max(20, Math.min(98, Math.round(value)));
}

function incomeUpperBand(value: string): number | null {
  if (value === "under60") return 59999;
  if (value === "60_100") return 99999;
  if (value === "100_150") return 149999;
  if (value === "150plus") return Number.POSITIVE_INFINITY;
  return null;
}

function scoreCreditCard(product: ShoppingProduct, answers: ShoppingAnswers, reasonsFr: string[], reasonsEn: string[], cautionsFr: string[], cautionsEn: string[]): number {
  let score = 48;
  const behavior = str(answers, "balance_behavior");
  const reward = str(answers, "reward_goal");
  const spendFocus = str(answers, "spend_focus");
  const feeComfort = str(answers, "fee_comfort");
  const travel = str(answers, "travel_frequency");
  const income = str(answers, "income_band");
  const ecosystem = str(answers, "ecosystem");
  const carried = num(answers, "carried_balance");

  if (behavior === "carry" || behavior === "sometimes") {
    if (product.purchaseRate != null) {
      score += Math.max(-14, Math.min(34, (22 - product.purchaseRate) * (behavior === "carry" ? 4 : 2.4)));
      if (product.purchaseRate <= 14) {
        reasonsFr.push(`Taux d’achat publié de ${product.purchaseRate.toLocaleString("fr-CA")} %, pertinent si tu reportes un solde.`);
        reasonsEn.push(`Published purchase rate of ${product.purchaseRate.toLocaleString("en-CA")}%, relevant if you carry a balance.`);
      }
    } else {
      score -= 7;
      cautionsFr.push("Le taux d’achat doit être vérifié à la source.");
      cautionsEn.push("The purchase rate must be verified at source.");
    }
    if (has(product, "low_rate")) score += behavior === "carry" ? 22 : 12;
    if (carried >= 1000 && has(product, "low_rate")) score += 7;
  } else if (behavior === "full" && !has(product, "low_rate")) {
    score += 5;
  }

  const rewardTag = reward === "cashback" ? "cashback" : reward === "travel" ? "travel" : reward === "insurance" ? "insurance" : reward === "low_fee" ? "no_fee" : "";
  if (rewardTag && has(product, rewardTag)) {
    score += 20;
    reasonsFr.push("La structure de la carte correspond à l’avantage que tu recherches.");
    reasonsEn.push("The card structure matches the benefit you are looking for.");
  }

  if (feeComfort === "none") {
    if (product.annualFee === 0) {
      score += 20;
      reasonsFr.push("Ta préférence de frais annuels à 0 $ est respectée.");
      reasonsEn.push("It matches your $0 annual-fee preference.");
    } else if (product.annualFee != null) {
      score -= Math.min(32, product.annualFee / 5);
    }
  }
  if (feeComfort === "moderate" && product.annualFee != null && product.annualFee <= 120) score += 8;

  if (spendFocus && has(product, spendFocus)) {
    score += 13;
    reasonsFr.push("Ses catégories fortes recoupent ton principal poste de dépenses.");
    reasonsEn.push("Its stronger categories overlap your main spending area.");
  }
  if (travel === "frequent") {
    if (has(product, "travel")) score += 12;
    if (has(product, "no_fx")) score += 9;
    if (has(product, "insurance")) score += 6;
  } else if (travel === "none" && has(product, "travel") && (product.annualFee ?? 0) > 100) {
    score -= 10;
  }
  if (ecosystem && ecosystem !== "none" && has(product, ecosystem)) {
    score += 20;
    reasonsFr.push("Tu utilises déjà un écosystème qui peut augmenter la valeur de cette carte.");
    reasonsEn.push("You already use an ecosystem that can increase this card’s value.");
  }

  const upper = incomeUpperBand(income);
  const threshold = product.incomePersonal;
  if (threshold != null && upper != null) {
    if (threshold <= upper) score += 4;
    else {
      score -= 12;
      cautionsFr.push("Le seuil de revenu personnel publié semble supérieur à ta fourchette; l’admissibilité doit être confirmée.");
      cautionsEn.push("The published personal-income threshold appears above your range; eligibility must be confirmed.");
    }
  } else if (threshold != null && !upper) {
    cautionsFr.push("Admissibilité à confirmer selon le revenu et l’approbation de crédit.");
    cautionsEn.push("Eligibility must be confirmed based on income and credit approval.");
  }
  return score;
}

function scoreBanking(product: ShoppingProduct, answers: ShoppingAnswers, reasonsFr: string[], reasonsEn: string[]): number {
  let score = 50;
  const goal = str(answers, "banking_goal");
  const branch = str(answers, "branch_need");
  const fee = str(answers, "fee_tolerance");
  const status = str(answers, "special_status");
  const transactions = num(answers, "monthly_transactions");
  const balance = num(answers, "average_balance");
  if (fee === "zero" && product.monthlyFee === 0) {
    score += 27;
    reasonsFr.push("Aucuns frais mensuels publiés.");
    reasonsEn.push("No published monthly fee.");
  }
  if (fee === "low" && product.monthlyFee != null && product.monthlyFee <= 5) score += 18;
  if (product.minimumBalance != null && product.minimumBalance > 0 && balance >= product.minimumBalance) {
    score += 15;
    reasonsFr.push("Ton solde déclaré atteint le seuil publié pour l’exonération de frais.");
    reasonsEn.push("Your stated balance reaches the published fee-waiver threshold.");
  }
  if (transactions >= 20 && has(product, "unlimited")) score += 16;
  if (branch === "never" && has(product, "digital")) score += 14;
  if ((branch === "sometimes" || branch === "often") && has(product, "branch")) score += branch === "often" ? 18 : 10;
  if (status !== "none" && has(product, status)) score += 12;
  if (goal === "savings" && has(product, "savings")) score += 18;
  if (goal === "everyday" && has(product, "unlimited")) score += 7;
  return score;
}

function scoreMortgage(product: ShoppingProduct, answers: ShoppingAnswers, reasonsFr: string[], reasonsEn: string[]): number {
  let score = 54;
  const comfort = str(answers, "rate_comfort");
  const horizon = str(answers, "change_horizon");
  const buffer = str(answers, "payment_buffer");
  const stage = str(answers, "mortgage_stage");
  if (comfort === "certainty" && has(product, "fixed")) {
    score += 19;
    reasonsFr.push("Tu privilégies la prévisibilité; ce prêteur offre des options à taux fixe.");
    reasonsEn.push("You prioritize predictability; this lender offers fixed-rate options.");
  }
  if (comfort === "flexibility" && has(product, "variable")) {
    score += 18;
    reasonsFr.push("Tu acceptes davantage de variation; des options variables sont disponibles.");
    reasonsEn.push("You accept more variability; variable options are available.");
  }
  if (horizon === "under3" && (has(product, "open") || has(product, "prepayment"))) score += 14;
  if (horizon === "3to5" && has(product, "prepayment")) score += 9;
  if (buffer === "tight" && has(product, "fixed")) score += 11;
  if (stage === "refinance" && has(product, "refinance")) score += 9;
  return score;
}

function scoreStudent(product: ShoppingProduct, answers: ShoppingAnswers, reasonsFr: string[], reasonsEn: string[]): number {
  let score = 48;
  const stage = str(answers, "student_stage");
  const style = str(answers, "repayment_style");
  const cosigner = str(answers, "cosigner");
  if (has(product, stage)) score += 20;
  if (style === "flexible" && has(product, "flexible")) score += 20;
  if (style === "fixed" && has(product, "fixed")) score += 18;
  if (product.rateSpread != null) {
    score += Math.max(0, 12 - product.rateSpread * 5);
    reasonsFr.push("L’écart de taux publié est disponible pour comparaison.");
    reasonsEn.push("A published rate spread is available for comparison.");
  }
  if (cosigner === "no" && has(product, "professional")) {
    reasonsFr.push("Les exigences de cosignataire varient fortement selon le programme; vérification nécessaire.");
    reasonsEn.push("Co-signer requirements vary materially by program; verify eligibility.");
  }
  return score;
}

function scorePersonalLoan(product: ShoppingProduct, answers: ShoppingAnswers, reasonsFr: string[], reasonsEn: string[]): number {
  let score = 50;
  const style = str(answers, "repayment_style");
  const purpose = str(answers, "loan_purpose");
  const homeowner = str(answers, "homeowner");
  if (style === "fixed" && has(product, "fixed")) score += 22;
  if (style === "revolving" && has(product, "revolving")) score += 22;
  if (style === "lowest_cost" && has(product, "secured") && homeowner === "yes") score += 24;
  if (purpose === "consolidation" && has(product, "consolidation")) {
    score += 12;
    reasonsFr.push("Le produit peut être utilisé pour une consolidation, sous réserve d’approbation.");
    reasonsEn.push("The product may be used for consolidation, subject to approval.");
  }
  if (has(product, "installment")) {
    reasonsFr.push("Le remboursement amorti fournit une échéance et un paiement planifiés.");
    reasonsEn.push("Installment repayment provides a scheduled payment and payoff horizon.");
  }
  return score;
}

function scoreAuto(product: ShoppingProduct, answers: ShoppingAnswers, reasonsFr: string[], reasonsEn: string[]): number {
  let score = 50;
  const km = str(answers, "annual_km");
  const bundle = str(answers, "bundle");
  if (km === "under10" && has(product, "usage")) {
    score += 18;
    reasonsFr.push("Ton faible kilométrage rend une tarification liée à l’usage plus pertinente à comparer.");
    reasonsEn.push("Your lower mileage makes usage-based pricing more relevant to compare.");
  }
  if (bundle === "yes" && has(product, "bundle")) score += 17;
  if (has(product, "online_quote")) score += 7;
  return score;
}

function scoreLife(product: ShoppingProduct, answers: ShoppingAnswers, reasonsFr: string[], reasonsEn: string[]): number {
  let score = 50;
  const horizon = str(answers, "coverage_horizon");
  const need = str(answers, "main_need");
  const budget = str(answers, "budget_style");
  if ((horizon === "10" || horizon === "20_30") && has(product, "term")) score += 24;
  if (horizon === "lifetime" && has(product, "permanent")) score += 27;
  if ((need === "income" || need === "mortgage") && has(product, "term")) score += 10;
  if (need === "estate" && has(product, "permanent")) score += 14;
  if (budget === "lowest" && has(product, "term")) score += 12;
  if (budget === "permanent" && has(product, "permanent")) score += 12;
  if (has(product, "flexible_term")) {
    reasonsFr.push("La durée peut être ajustée plus finement au besoin déclaré.");
    reasonsEn.push("The term can be aligned more closely with your stated need.");
  }
  return score;
}

function scoreTax(product: ShoppingProduct, answers: ShoppingAnswers, reasonsFr: string[], reasonsEn: string[], cautionsFr: string[], cautionsEn: string[]): number {
  let score = 50;
  const complexity = str(answers, "tax_complexity");
  const foreign = str(answers, "foreign_assets");
  const help = str(answers, "help_level");
  const budget = str(answers, "tax_budget");
  const device = str(answers, "device");
  const province = str(answers, "province");
  if (budget === "free" && has(product, "free")) score += 25;
  if (help === "guided" && has(product, "guided")) score += 20;
  if (help === "pro" && has(product, "pro_help")) score += 24;
  if (complexity === "self_employed" && has(product, "self_employed")) score += 15;
  if (complexity === "investing" && has(product, "investing")) score += 13;
  if (foreign === "yes" && has(product, "t1135")) score += 16;
  if (device === "online" && has(product, "online")) score += 10;
  if (device === "mobile" && has(product, "mobile")) score += 10;
  if (device === "download" && has(product, "download")) score += 10;
  if (province === "QC" && has(product, "no_qc")) {
    score -= 50;
    cautionsFr.push("L’ARC indique que ce logiciel ne produit pas la déclaration TP-1 du Québec.");
    cautionsEn.push("CRA indicates that this software does not prepare Quebec’s TP-1 return.");
  }
  return score;
}

export function recommendShoppingProducts(category: ShoppingCategoryId, answers: ShoppingAnswers, catalog: ShoppingProduct[]): ShoppingProductMatch[] {
  const province = str(answers, "province");
  return catalog
    .filter((product) => product.category === category)
    .filter((product) => !product.provinces || !province || product.provinces.includes(province))
    .map((product) => {
      const reasonsFr: string[] = [];
      const reasonsEn: string[] = [];
      const cautionsFr: string[] = [];
      const cautionsEn: string[] = [];
      let score = 50;
      if (category === "credit_card") score = scoreCreditCard(product, answers, reasonsFr, reasonsEn, cautionsFr, cautionsEn);
      else if (category === "banking") score = scoreBanking(product, answers, reasonsFr, reasonsEn);
      else if (category === "mortgage") score = scoreMortgage(product, answers, reasonsFr, reasonsEn);
      else if (category === "student_loan") score = scoreStudent(product, answers, reasonsFr, reasonsEn);
      else if (category === "personal_loan") score = scorePersonalLoan(product, answers, reasonsFr, reasonsEn);
      else if (category === "auto_insurance") score = scoreAuto(product, answers, reasonsFr, reasonsEn);
      else if (category === "life_insurance") score = scoreLife(product, answers, reasonsFr, reasonsEn);
      else if (category === "tax") score = scoreTax(product, answers, reasonsFr, reasonsEn, cautionsFr, cautionsEn);

      if (product.dataMode === "quote") {
        cautionsFr.push("Le prix/taux est personnalisé : Anatole compare l’adéquation du produit, pas une prime ou un taux non obtenu.");
        cautionsEn.push("Price/rate is personalized: Anatole compares product fit, not a premium or rate it has not obtained.");
      }
      if (product.dataMode === "live_rate") {
        cautionsFr.push("Le taux hypothécaire change : la page officielle doit être consultée au moment de la décision.");
        cautionsEn.push("Mortgage rates change: the official page must be checked when making a decision.");
      }
      if (product.dataMode === "partial") {
        cautionsFr.push("Certaines données restent N/D plutôt que d’être estimées.");
        cautionsEn.push("Some fields remain N/A rather than being estimated.");
      }
      if (!reasonsFr.length) {
        reasonsFr.push("Ce produit reste compatible avec les critères renseignés et mérite une comparaison à la source.");
        reasonsEn.push("This product remains compatible with the entered criteria and is worth comparing at source.");
      }
      return {
        product,
        matchScore: clamp(score),
        reasonsFr: [...new Set(reasonsFr)].slice(0, 3),
        reasonsEn: [...new Set(reasonsEn)].slice(0, 3),
        cautionsFr: [...new Set(cautionsFr)].slice(0, 2),
        cautionsEn: [...new Set(cautionsEn)].slice(0, 2),
      };
    })
    .sort((a, b) => b.matchScore - a.matchScore);
}
