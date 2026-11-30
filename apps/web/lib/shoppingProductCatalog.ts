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

// Positional rows preserve all 70 published records while avoiding repeated keys in the web JS budget.
const CATALOG_FIELDS = ["category","issuer","issuerKey","name","kindFr","kindEn","summaryFr","summaryEn","annualFee","purchaseRate","metricsFr","metricsEn","tags","dataMode","sourceUrl","sourceLabel","monthlyFee","minimumBalance","transactions","incomePersonal","incomeHousehold","rateSpread","provinces","sourceNoteFr","sourceNoteEn"] as const;
export const SHOPPING_PRODUCT_CATALOG: ShoppingProduct[] = (() => {
  // Common labels stay in one table; omitted trailing fields are null when mapped.
  const S = ["credit_card","published","Carte de remises","Cash-back card","$0 / year","21.99% purchases","0 $ / an","21,99 % achats","Carte à faible taux","no_fee","cashback","0 $ avec 4 000 $","grocery","Scotiabank","Desjardins","banking","$0 with $4,000","insurance","unlimited","Low-rate card","National Bank","transit","20.99% purchases","Cash back","etransfer","Compte quotidien","Frais à vérifier","Faible taux","Carte de points","Taux à vérifier","partial","20,99 % achats","points","branch","fee_waiver","Compte chèques numérique","Digital chequing account","Tangerine","Transactions illimitées","Unlimited","Unlimited transactions","everyday","Low rate","low_rate","Points card","Verify rate","Illimité","Verify fees","Retail rewards card","dining","desjardins","Canadian Tire Bank","Membership Rewards","Remises","bills","digital","American Express","Forfait bancaire","Everyday account","Chequing account","Banking package","travel","17,95 $ / mois","$17.95 / month","Compte chèques"] as const;
  // Repeated published labels and source URLs share one entry in the client bundle.
  const D = ["https://www.canada.ca/en/services/taxes/income-tax/personal-income-tax/how-file/tax-software/find-software.html","Personalized premium","Prime personnalisée","Taux personnalisé","Personalized rate","Prêts hypothécaires","Logiciel d’impôt","Student line of credit","online_quote","Assurance automobile","Prêt personnel","auto_insurance","life_insurance","Fixed + variable","variable","Fixe + variable","Marge étudiante","personal_loan","Personal loan","Taux en direct","student_loan","Tax software","National Bank","Paiement fixe","Fixed payment","Scotiabank","student_loc","Crédit renouvelable","installment","quote","Auto insurance","prepayment","Assurance vie temporaire","convertible","Temporaire + permanente","branch","Revolving credit","Mortgages","refinance","live_rate","Desjardins","Life insurance","Soumission en ligne","Term life insurance","mortgage","Live rate","flexible","undergrad","consolidation","Assurance vie","registry","professional","Assurance automobile numérique","fixed","Term + permanent","investing","Montant selon approbation","desjardins","interest_only","graduate","Project / consolidation","digital","RBC Insurance","Homologué ARC","CRA certified","self_employed","Projet / consolidation","Digital auto insurance","scotia","closed","Online quote","Desjardins Insurance","Amount by approval","download","Gratuit / payant","published","bundle","advisor","permanent","Option gratuite","online"] as const;
  const rows: unknown[][] = [[S[0],"RBC","rbc","RBC Cash Back Mastercard",S[2],S[3],"Remises quotidiennes sans frais annuels.","Everyday cash back with no annual fee.",0,20.99,[S[6],S[31],"Remises en argent"],[S[4],S[22],S[23]],[S[10],S[9],S[41]],S[1],"https://www.rbcroyalbank.com/fr/cartes/index.html","RBC"],[S[0],"RBC","rbc","RBC Visa Classic Low Rate Option",S[8],S[19],"Structure de crédit axée sur un taux d’achat réduit.","Credit structure focused on a lower purchase rate.",20,12.99,["20 $ / an","12,99 % achats",S[27]],["$20 / year","12.99% purchases",S[42]],[S[43]],S[1],"https://www.rbcroyalbank.com/credit-cards/cardholders/additional-documents/rbc-credit-card-agreement-changes-1125.pdf","RBC"],[S[0],"RBC","rbc","RBC Avion Visa Infinite","Carte voyage","Travel card","Points Avion, voyage et protections étendues.","Avion points, travel and broader insurance.",120,20.99,["120 $ / an",S[31],"Points Avion"],["$120 / year",S[22],"Avion points"],[S[32],S[61],S[17]],S[1],"https://www.rbcroyalbank.com/fr/cartes/voyages/avion-visa-infinite-rbc.html","RBC",null,null,null,60000,100000],[S[0],"TD","td","TD Cash Back Visa",S[2],S[3],"Remises sur plusieurs dépenses courantes sans frais annuels.","Cash back on several everyday categories with no annual fee.",0,21.99,[S[6],S[7],S[53]],[S[4],S[5],S[23]],[S[10],S[9],S[12],"gas",S[21],S[54],"streaming"],S[1],"https://www.td.com/ca/fr/services-bancaires-personnels/produits/cartes-de-credit/remises/carte-visa-remises","TD"],[S[0],S[13],D[68],"Scotiabank Scene+ Visa",S[28],S[44],"Points Scene+ sur plusieurs dépenses courantes, sans frais annuels.","Scene+ points on everyday spending with no annual fee.",0,21.99,[S[6],S[7],"Points Scene+"],[S[4],S[5],"Scene+ points"],[S[32],S[9],S[12],S[41],"scene"],S[1],"https://www.scotiabank.com/ca/fr/particuliers/cartes-de-credit/visa/carte-scene.html",S[13]],[S[0],S[13],D[68],"Scotiabank Passport Visa Infinite+","Carte voyage premium","Premium travel card","Voyage, protections, accès salon et absence de frais de conversion de devises.","Travel, insurance, lounge access and no foreign transaction fee.",150,20.99,["150 $ / an",S[31],"Voyage + sans frais FX"],["$150 / year",S[22],"Travel + no FX fee"],[S[32],S[61],S[17],"no_fx",S[12],S[49],S[21],"scene"],S[1],"https://www.scotiabank.com/ca/fr/particuliers/cartes-de-credit/visa/carte-infinite-passeport.html",S[13],null,null,null,60000,100000],[S[0],"BMO","bmo","BMO CashBack Mastercard",S[2],S[3],"Remises bonifiées sur l’épicerie et les paiements récurrents, sans frais annuels.","Enhanced grocery and recurring-bill cash back with no annual fee.",0,null,[S[6],S[29],S[53]],[S[4],S[45],S[23]],[S[10],S[9],S[12],S[54]],S[30],"https://www.bmo.com/principal/particuliers/cartes-de-credit/bmo-remises-mastercard/","BMO"],[S[0],"BMO","bmo","BMO CashBack World Elite Mastercard","Carte de remises premium","Premium cash-back card","Remises élevées dans plusieurs catégories courantes et protections additionnelles.","Higher cash back across everyday categories with additional insurance.",139,null,["139 $ / an",S[29],"Remises premium"],["$139 / year",S[45],"Premium cash back"],[S[10],S[12],S[21],"gas",S[54],S[17]],S[30],"https://www.bmo.com/en-ca/main/personal/credit-cards/bmo-cashback-world-elite-mastercard/","BMO",null,null,null,80000,150000],[S[0],"CIBC","cibc","CIBC Dividend Visa",S[2],S[3],"Remises sur l’épicerie et plusieurs dépenses courantes, sans frais annuels.","Cash back on groceries and several everyday categories with no annual fee.",0,21.99,[S[6],S[7],S[53]],[S[4],S[5],S[23]],[S[10],S[9],S[12],"gas",S[21],S[49],S[54]],S[1],"https://www.cibc.com/fr/personal-banking/credit-cards/all-credit-cards/dividend-visa-card.html","CIBC",null,null,null,null,15000],[S[0],"CIBC","cibc","CIBC Select Visa",S[8],S[19],"Taux d’achat réduit pour les utilisateurs qui reportent un solde.","Lower purchase rate for users who carry a balance.",29,13.99,["29 $ / an","13,99 % achats",S[27]],["$29 / year","13.99% purchases",S[42]],[S[43]],S[1],"https://www.cibc.com/fr/personal-banking/credit-cards/all-credit-cards/select-visa-card.html","CIBC",null,null,null,null,15000],[S[0],S[14],S[50],"Desjardins Flexi Visa",S[8],S[19],"Faible taux d’achat sans frais annuels.","Low purchase rate with no annual fee.",0,10.9,[S[6],"10,9 % achats",S[27]],[S[4],"10.9% purchases",S[42]],[S[43],S[9]],S[1],"https://www.desjardins.com/ca/personal/loans-credit/credit-cards/flexi-visa/index.jsp",S[14]],[S[0],S[14],S[50],"Desjardins Cash Back Visa",S[2],S[3],"Remises sur plusieurs catégories sans frais annuels.","Cash back across multiple categories with no annual fee.",0,20.9,[S[6],"20,9 % achats",S[53]],[S[4],"20.9% purchases",S[23]],[S[10],S[9],S[49],S[21],S[54],S[17]],S[1],"https://www.desjardins.com/fr/cartes-credit/remises-visa.html",S[14]],[S[0],S[37],"tangerine","Tangerine Money-Back Credit Card",S[2],S[3],"Catégories de remises choisies par l’utilisateur, sans frais annuels.","User-selected cash-back categories with no annual fee.",0,20.95,[S[6],"20,95 % achats","Catégories au choix"],[S[4],"20.95% purchases","Choose categories"],[S[10],S[9],S[12],S[49],"gas",S[21],S[54],S[41]],S[1],"https://www.tangerine.ca/fr/particuliers/depenses/cartes-de-credit/carte-remises",S[37],null,null,null,12000],[S[0],"Rogers Bank","rogers","Rogers Red World Mastercard",S[2],S[3],"Remises bonifiées pour certains clients des services Rogers/Fido/Shaw/Comwave.","Enhanced cash back for some Rogers/Fido/Shaw/Comwave service customers.",0,21.99,[S[6],S[7],"Remises Rogers"],[S[4],S[5],"Rogers cash back"],[S[10],S[9],S[41],"rogers"],S[1],"https://www.rogersbank.com/fr/rogers_red_world_mastercard_details/","Rogers Bank",null,null,null,50000,80000],[S[0],"PC Financial","pc","PC Mastercard","Carte de points détaillant",S[48],"Points PC Optimum dans l’écosystème Loblaw/Pharmaprix/Esso/Mobil.","PC Optimum points across Loblaw/Shoppers/Esso/Mobil.",0,21.99,[S[6],S[7],"PC Optimum"],[S[4],S[5],"PC Optimum"],[S[32],"retail",S[9],S[12],"gas","pc"],S[1],"https://www.pcfinancial.ca/fr/credit-cards/pc-mastercard/","PC Financial"],[S[0],S[51],"triangle","Triangle Mastercard","Carte de récompenses détaillant",S[48],"Argent Canadian Tire et avantages du réseau Triangle, sans frais annuels.","Canadian Tire Money and Triangle-network benefits with no annual fee.",0,21.99,[S[6],"21,99 % achats*","Argent CT"],[S[4],"21.99% purchases*","CT Money"],[S[32],"retail",S[9],"gas"],S[1],"https://www.ctfs.com/content/ctfs3/fr/credit-cards.html",S[51]],[S[0],"MBNA","mbna","MBNA True Line Gold Mastercard",S[8],S[19],"Taux réduit pour les résidents du Québec selon la page MBNA.","Lower rate for Quebec residents according to MBNA.",39,10.99,["39 $ / an","10,99 % achats (QC)",S[27]],["$39 / year","10.99% purchases (QC)",S[42]],[S[43]],S[1],"https://www.mbna.ca/fr/cartes-de-credit/comparer-cartes-de-credit/quebec","MBNA",null,null,null,null,null,null,["QC"]],[S[0],S[56],"amex","American Express Cobalt Card",S[28],S[44],"Multiplicateurs élevés sur repas, épicerie, diffusion, essence et transport.","High earn multipliers on eats, groceries, streaming, gas and transit.",191.88,21.99,["191,88 $ / an",S[7],S[52]],["$191.88 / year",S[5],S[52]],[S[32],S[61],S[12],S[49],"streaming","gas",S[21],S[17]],S[1],"https://www.americanexpress.com/ca/fr/cartes-de-credit/toutes-les-cartes/",S[56]],[S[0],S[20],"nbc","National Bank Platinum Mastercard",S[28],S[44],"Points, protections voyage et assurance appareil mobile.","Points, travel coverage and mobile-device insurance.",70,null,["70 $ / an",S[29],"Points + assurances"],["$70 / year",S[45],"Points + insurance"],[S[32],S[61],S[17]],S[30],"https://www.nbc.ca/particuliers/cartes-credit/mastercard/platine.html",S[20]],[S[15],S[37],"tangerine","Tangerine No-Fee Daily Chequing",S[35],S[36],"Aucuns frais mensuels, transactions quotidiennes illimitées et virements Interac inclus.","No monthly fee, unlimited daily transactions and included Interac e-Transfers.",null,null,["0 $ / mois",S[38],"Numérique"],["$0 / month",S[40],"Digital"],[S[9],S[18],S[55],S[24]],S[1],"https://www.tangerine.ca/en/personal/spend/chequing-account",S[37],0,0,9999],[S[15],"Simplii Financial","simplii","Simplii No Fee Chequing Account",S[35],S[36],"Aucuns frais mensuels, opérations courantes illimitées et accès aux GAB CIBC.","No monthly fee, unlimited daily banking and CIBC ATM access.",null,null,["0 $ / mois",S[38],"GAB CIBC"],["$0 / month",S[40],"CIBC ATMs"],[S[9],S[18],S[55],S[24]],S[1],"https://www.simplii.com/en/bank-accounts/no-fee-chequing.html","Simplii",0,0,9999],[S[15],"TD","td","TD Unlimited Chequing Account","Compte chèques avec succursales","Branch chequing account","Transactions illimitées et exonération de frais avec le solde minimal publié.","Unlimited transactions with a fee waiver at the published minimum balance.",null,null,[S[62],S[11],S[46]],[S[63],S[16],S[39]],[S[33],S[18],S[24],S[34]],S[1],"https://www.td.com/ca/en/personal-banking/products/bank-accounts/chequing-accounts/unlimited-chequing-account/","TD",17.95,4000,9999],[S[15],S[13],D[68],"Scotiabank Preferred Package",S[57],S[60],"Transactions illimitées, Scene+ et exonération avec solde minimal publié.","Unlimited transactions, Scene+ and a published balance-based fee waiver.",null,null,["16,95 $ / mois",S[11],S[46]],["$16.95 / month",S[16],S[39]],[S[33],S[18],S[24],S[34],"scene"],S[1],"https://www.scotiabank.com/ca/en/personal/bank-accounts/chequing-accounts/preferred.html",S[13],16.95,4000,9999],[S[15],"BMO","bmo","BMO Performance Chequing Account",S[57],S[60],"Transactions illimitées et exonération avec solde minimal publié.","Unlimited transactions with a published balance-based fee waiver.",null,null,[S[62],S[11],S[46]],[S[63],S[16],S[39]],[S[33],S[18],S[24],S[34]],S[1],"https://www.bmo.com/en-ca/main/personal/bank-accounts/chequing-accounts/performance/","BMO",17.95,4000,9999],[S[15],S[14],S[50],"Desjardins Unlimited Plan","Forfait compte courant","Everyday account plan","Transactions illimitées et exonération avec le solde minimal publié.","Unlimited transactions with the published minimum-balance fee waiver.",null,null,["15,95 $ / mois",S[11],S[46]],["$15.95 / month",S[16],S[39]],[S[33],S[18],S[34]],S[1],"https://www.desjardins.com/en/accounts-services/everyday-account.html",S[14],15.95,4000,9999],[S[15],"RBC","rbc","RBC Day-to-Day Banking",S[25],"Everyday chequing account","Option bancaire de base avec accès au réseau RBC.","Basic everyday banking with RBC network access.",null,null,[S[26],"Réseau RBC",S[25]],[S[47],"RBC network",S[58]],[S[33]],S[30],"https://www.rbcroyalbank.com/accounts/","RBC"],[S[15],"CIBC","cibc","CIBC Smart Account",S[64],S[59],"Compte quotidien avec réseau de succursales et services numériques CIBC.","Everyday chequing with CIBC branch and digital access.",null,null,[S[26],"Réseau CIBC",S[25]],[S[47],"CIBC network",S[58]],[S[33],S[55]],S[30],"https://www.cibc.com/en/personal-banking/bank-accounts/chequing-accounts.html","CIBC"],[S[15],S[20],"nbc","National Bank Chequing Accounts",S[64],S[59],"Gamme de forfaits bancaires avec services en succursale et numériques.","Range of banking packages with branch and digital service.",null,null,[S[26],"Succursales + numérique","Plusieurs forfaits"],[S[47],"Branch + digital","Multiple plans"],[S[33],S[55]],S[30],"https://www.nbc.ca/personal/accounts.html",S[20]],[D[44],"RBC","rbc","RBC Fixed / Variable Mortgages",D[5],D[37],"Solutions fixes et variables; le taux offert doit être vérifié en temps réel.","Fixed and variable solutions; offered rates must be verified live.",null,null,[D[15],D[19],"Préapprobation"],[D[13],D[45],"Pre-approval"],[D[53],D[14],D[69],D[31],D[35],D[38]],D[39],"https://www.rbcroyalbank.com/mortgages/","RBC",null,null,null,null,null,null,null,null,null],[D[44],"TD","td","TD Fixed / Variable Mortgages",D[5],D[37],"Taux fixe sur plusieurs termes, variable fermé et variable ouvert.","Fixed terms plus closed and open variable mortgage options.",null,null,["Fixe 6 mois à 10 ans","Variable 5 ans","Prépaiement"],["Fixed 6 months–10 years","5-year variable","Prepayment"],[D[53],D[14],"open",D[69],D[31],D[35],D[38]],D[39],"https://www.td.com/ca/en/personal-banking/products/mortgages/td-mortgage-products","TD",null,null,null,null,null,null,null,null,null],[D[44],D[25],D[68],"Scotiabank Mortgages",D[5],D[37],"Solutions d’achat, renouvellement et refinancement avec taux à vérifier en direct.","Purchase, renewal and refinance solutions with rates to verify live.",null,null,[D[15],D[19],"Achat / renouvellement"],[D[13],D[45],"Purchase / renewal"],[D[53],D[14],D[69],D[31],D[35],D[38]],D[39],"https://www.scotiabank.com/ca/en/personal/mortgages.html",D[25],null,null,null,null,null,null,null,null,null],[D[44],"BMO","bmo","BMO Mortgages",D[5],D[37],"Solutions hypothécaires fixes et variables avec taux public changeant.","Fixed and variable mortgages with changing public rates.",null,null,[D[15],D[19],"Réseau BMO"],[D[13],D[45],"BMO network"],[D[53],D[14],D[69],D[31],D[35],D[38]],D[39],"https://www.bmo.com/en-ca/main/personal/mortgages/","BMO",null,null,null,null,null,null,null,null,null],[D[44],"CIBC","cibc","CIBC Mortgages",D[5],D[37],"Hypothèques pour achat, renouvellement et refinancement.","Mortgages for purchase, renewal and refinance.",null,null,[D[15],D[19],"Achat / refinancement"],[D[13],D[45],"Purchase / refinance"],[D[53],D[14],D[69],D[31],D[35],D[38]],D[39],"https://www.cibc.com/en/personal-banking/mortgages.html","CIBC",null,null,null,null,null,null,null,null,null],[D[44],D[40],D[57],"Desjardins Mortgages",D[5],D[37],"Solutions fixes et variables disponibles au Québec et dans les marchés servis.","Fixed and variable solutions in Quebec and served markets.",null,null,[D[15],D[19],"Accompagnement"],[D[13],D[45],"Advisory"],[D[53],D[14],D[69],D[31],D[35],D[38]],D[39],"https://www.desjardins.com/ca/personal/loans-credit/mortgages/",D[40],null,null,null,null,null,null,null,null,null],[D[44],D[22],"nbc","National Bank Mortgages",D[5],D[37],"Prêts hypothécaires avec options de taux et de remboursement à valider à la source.","Mortgage options with rates and repayment features to verify at source.",null,null,[D[15],D[19],"Réseau BNC"],[D[13],D[45],"NBC network"],[D[53],D[14],D[69],D[31],D[35],D[38]],D[39],"https://www.nbc.ca/personal/mortgages.html",D[22],null,null,null,null,null,null,null,null,null],[D[20],"TD","td","TD Student Line of Credit",D[16],D[7],"Crédit renouvelable pour étudiants; conditions selon le programme d’études.","Revolving credit for students; terms vary by program.",null,null,["TD Prime + 1,50 %*","Jusqu’à 80 000 $ selon programme","Capital différé"],["TD Prime + 1.50%*","Up to $80,000 by program","Deferred principal"],[D[26],D[14],D[46],D[58],D[47],D[59],D[51]],D[75],"https://www.td.com/ca/en/personal-banking/products/loans-and-lines-of-credit/student-borrowing/student-line-of-credit","TD",null,null,null,null,null,1.5,null,null,null],[D[20],D[25],D[68],"ScotiaLine Personal Line of Credit for Students",D[16],D[7],"Marge étudiante à taux variable avec paiement d’intérêt pendant les études.","Variable-rate student line with interest payments during school.",null,null,["Prime Scotia + 0,50 %*","Jusqu’à 80 000 $ premier cycle","12 mois de grâce capital"],["Scotia Prime + 0.50%*","Up to $80,000 undergraduate","12-month principal grace"],[D[26],D[14],D[46],D[58],D[47]],D[75],"https://www.scotiabank.com/ca/en/personal/loans-lines/line-of-credit/scotialine-personal-line-of-credit-students.html",D[25],null,null,null,null,null,0.5,null,null,null],[D[20],D[25],D[68],"Scotia Professional Student Plan Line of Credit","Marge professions libérales","Professional student line of credit","Marge conçue pour certains programmes professionnels avec limite élevée.","Line of credit for eligible professional programs with a higher limit.",null,null,["Jusqu’à 400 000 $*","Grâce jusqu’à 24 mois","Sans frais mensuels/annuels"],["Up to $400,000*","Grace up to 24 months","No monthly/annual fee"],[D[26],D[14],D[46],D[51],"high_limit"],D[75],"https://www.scotiabank.com/ca/en/business-banking/banking-solutions/line-of-credit/spsp-line-of-credit.html",D[25],null,null,null,null,null,null,null,null,null],[D[20],"RBC","rbc","RBC Royal Credit Line for Students",D[16],D[7],"Marge pour financer études et dépenses, avec période de grâce après les études.","Student line for school and living costs with a post-study grace period.",null,null,["Taux à vérifier",D[27],"Grâce 24 mois*"],["Verify rate",D[36],"24-month grace*"],[D[26],D[14],D[46],D[58],D[47],D[59]],"partial","https://www.rbcroyalbank.com/en-ca/my-money-matters/money-academy/credit-and-borrowing/understanding-loans/what-you-need-to-know-about-student-lines-of-credit-in-canada/","RBC",null,null,null,null,null,null,null,null,null],[D[20],"CIBC","cibc","CIBC Education Line of Credit",D[16],"Education line of credit","Financement étudiant à conditions variables selon le programme et le profil.","Student financing with terms that vary by program and profile.",null,null,[D[3],D[27],"Programme étudiant"],[D[4],D[36],"Student program"],[D[26],D[14],D[46],D[47],D[59],D[51]],D[29],"https://www.cibc.com/en/student/student-lines-of-credit.html","CIBC",null,null,null,null,null,null,null,null,null],[D[20],"BMO","bmo","BMO Student Line of Credit",D[16],D[7],"Marge de crédit destinée aux études, tarification selon profil et programme.","Student line of credit priced according to profile and program.",null,null,[D[3],D[27],"Études postsecondaires"],[D[4],D[36],"Post-secondary"],[D[26],D[14],D[46],D[47],D[59]],D[29],"https://www.bmo.com/main/personal/loans-line-of-credit/student-borrowing/","BMO",null,null,null,null,null,null,null,null,null],[D[20],D[22],"nbc","National Bank Student Line of Credit",D[16],D[7],"Marge de crédit pour étudiants avec conditions selon domaine d’études.","Student line of credit with terms based on field of study.",null,null,[D[3],D[27],"Plusieurs programmes"],[D[4],D[36],"Multiple programs"],[D[26],D[14],D[46],D[47],D[59],D[51]],D[29],"https://www.nbc.ca/personal/borrowing/student-line-credit.html",D[22],null,null,null,null,null,null,null,null,null],[D[17],"RBC","rbc","RBC Personal Loan",D[10],D[18],"Prêt amorti; taux et montant sont déterminés lors de la demande.","Installment loan; rate and amount are determined during application.",null,null,["Paiement fixe possible",D[3],D[56]],["Fixed payment available",D[4],D[72]],[D[53],D[28],D[35]],D[29],"https://www.rbcroyalbank.com/personal-loans/","RBC",null,null,null,null,null,null,null,null,null],[D[17],"TD","td","TD Personal Loan",D[10],D[18],"Prêt amorti pour financer une dépense ou consolider une dette.","Installment loan for purchases or debt consolidation.",null,null,[D[23],D[3],"Terme à choisir"],[D[24],D[4],"Choose a term"],[D[53],D[28],D[48],D[35]],D[29],"https://www.td.com/ca/en/personal-banking/products/borrowing/loans","TD",null,null,null,null,null,null,null,null,null],[D[17],D[25],D[68],"Scotia Personal Loan",D[10],D[18],"Financement amorti avec conditions déterminées selon le dossier.","Installment financing with terms determined by the application.",null,null,[D[23],D[3],"Consolidation possible"],[D[24],D[4],"Consolidation use"],[D[53],D[28],D[48],D[35]],D[29],"https://www.scotiabank.com/ca/en/personal/loans-lines/personal-loan.html",D[25],null,null,null,null,null,null,null,null,null],[D[17],"BMO","bmo","BMO Personal Loan",D[10],D[18],"Prêt pour projet, dépense ou consolidation avec tarification personnalisée.","Loan for a project, expense or consolidation with personalized pricing.",null,null,[D[23],D[3],D[66]],[D[24],D[4],D[60]],[D[53],D[28],D[48],D[35]],D[29],"https://www.bmo.com/main/personal/loans-line-of-credit/loans/","BMO",null,null,null,null,null,null,null,null,null],[D[17],"CIBC","cibc","CIBC Personal Loan",D[10],D[18],"Prêt amorti dont le taux dépend du profil de crédit et des modalités.","Installment loan with pricing based on credit profile and terms.",null,null,[D[23],D[3],D[56]],[D[24],D[4],D[72]],[D[53],D[28],D[35]],D[29],"https://www.cibc.com/en/personal-banking/loans-and-lines-of-credit/personal-loans.html","CIBC",null,null,null,null,null,null,null,null,null],[D[17],D[40],D[57],"Desjardins Personal Loan",D[10],D[18],"Prêt amorti pour projet ou consolidation, avec conditions personnalisées.","Installment loan for projects or consolidation with personalized terms.",null,null,[D[23],D[3],D[66]],[D[24],D[4],D[60]],[D[53],D[28],D[48],D[35]],D[29],"https://www.desjardins.com/ca/personal/loans-credit/personal-loans/",D[40],null,null,null,null,null,null,null,null,null],[D[17],D[22],"nbc","National Bank Personal Loan",D[10],D[18],"Prêt amorti avec remboursement planifié et taux à confirmer lors de la demande.","Installment loan with scheduled repayment and a rate confirmed at application.",null,null,[D[23],D[3],"Réseau BNC"],[D[24],D[4],"NBC network"],[D[53],D[28],D[35]],D[29],"https://www.nbc.ca/personal/borrowing/personal-loan.html",D[22],null,null,null,null,null,null,null,null,null],[D[11],D[71],D[57],"Desjardins Auto Insurance",D[9],D[30],"Soumission en ligne avec protections obligatoires et optionnelles.","Online quote with required and optional coverages.",null,null,[D[2],D[42],"Options Ajusto"],[D[1],D[70],"Ajusto options"],[D[8],"usage",D[76],D[61],"qc"],D[29],"https://www.desjardins.com/en/insurance/auto.html",D[40],null,null,null,null,null,null,null,null,null],[D[11],"TD Insurance","td","TD Auto Insurance",D[9],D[30],"Soumission en ligne et protections adaptées aux règles provinciales.","Online quote and coverage adapted to provincial rules.",null,null,[D[2],D[42],"Rabais regroupement"],[D[1],D[70],"Bundle discounts"],[D[8],D[76],D[61],"qc"],D[29],"https://www.tdinsurance.com/products-services/auto-car-insurance","TD Insurance",null,null,null,null,null,null,null,null,null],[D[11],"CAA-Quebec","caa","CAA-Quebec Auto Insurance",D[9],D[30],"Produit offert au Québec avec avantages additionnels pour les membres CAA.","Quebec auto insurance with additional benefits for CAA members.",null,null,[D[2],"Québec","Avantages membres"],[D[1],"Quebec","Member benefits"],[D[8],D[76],"membership","qc"],D[29],"https://www.caaquebec.com/en/insurance/vehicle/auto-insurance","CAA-Quebec",null,null,null,null,null,null,["QC"],null,null],[D[11],"Beneva","beneva","Beneva Car Insurance",D[9],D[30],"Soumission automobile avec options de couverture et rabais de regroupement.","Auto quote with coverage options and bundling discounts.",null,null,[D[2],D[42],"Regroupement"],[D[1],D[70],"Bundling"],[D[8],D[76],D[61],"qc"],D[29],"https://www.beneva.ca/en/car-insurance","Beneva",null,null,null,null,null,null,null,null,null],[D[11],"Intact","intact","Intact Auto Insurance",D[9],D[30],"Protection automobile distribuée au Canada avec tarification par profil.","Canadian auto coverage priced to the driver profile.",null,null,[D[2],"Protections variables","Canada"],[D[1],"Variable coverage","Canada"],[D[76],"broker",D[61]],D[29],"https://www.intact.ca/","Intact",null,null,null,null,null,null,null,null,null],[D[11],"belairdirect","belair","belairdirect Auto Insurance",D[52],D[67],"Soumission et gestion numériques, selon la province et le profil.","Digital quoting and policy management depending on province and profile.",null,null,[D[2],"Numérique","Soumission"],[D[1],"Digital","Quote"],[D[8],D[61],"usage"],D[29],"https://www.belairdirect.com/","belairdirect",null,null,null,null,null,null,null,null,null],[D[11],"Sonnet","sonnet","Sonnet Auto Insurance",D[52],D[67],"Parcours de soumission et d’achat en ligne dans les provinces desservies.","Online quote and purchase journey in served provinces.",null,null,[D[2],"100 % en ligne","Selon province"],[D[1],"Online-first","By province"],[D[8],D[61]],D[29],"https://www.sonnet.ca/auto-insurance","Sonnet",null,null,null,null,null,null,null,null,null],[D[12],"Canada Life","canadalife","Canada Life My Term",D[32],D[43],"Durées personnalisables et options de conversion selon le produit.","Customizable term lengths with conversion options.",null,null,[D[2],"Terme flexible","Conversion possible"],[D[1],"Flexible term","Conversion available"],["term","flexible_term",D[33],D[8]],D[29],"https://www.canadalife.com/insurance/life-insurance/term-life-insurance/myterm.html","Canada Life",null,null,null,null,null,null,null,null,null],[D[12],"Sun Life","sunlife","Sun Life Term Life Insurance",D[32],D[43],"Protection temporaire pour revenu, dettes et besoins familiaux.","Temporary protection for income, debts and family needs.",null,null,[D[2],"Temporaire","Conseiller / soumission"],[D[1],"Term coverage","Advisor / quote"],["term",D[33],D[77]],D[29],"https://www.sunlife.ca/en/insurance/life/term-life-insurance/","Sun Life",null,null,null,null,null,null,null,null,null],[D[12],"Manulife","manulife","Manulife Life Insurance",D[49],D[41],"Solutions de protection vie selon âge, santé et montant assuré.","Life protection based on age, health and coverage amount.",null,null,[D[2],"Temporaire / autres options","Protection sur mesure"],[D[1],"Term / other options","Custom coverage"],["term",D[8],D[33]],D[29],"https://www.manulife.ca/personal/insurance/our-products/life-insurance.html","Manulife",null,null,null,null,null,null,null,null,null],[D[12],D[62],"rbc","RBC Term Life Insurance",D[32],D[43],"Protection temporaire avec soumission selon âge, santé et montant assuré.","Term protection quoted by age, health and coverage amount.",null,null,[D[2],"Temporaire","RBC Assurance"],[D[1],"Term coverage",D[62]],["term",D[8],D[33]],D[29],"https://www.rbcinsurance.com/life-insurance/index.html",D[62],null,null,null,null,null,null,null,null,null],[D[12],D[71],D[57],"Desjardins Life Insurance",D[49],D[41],"Solutions temporaires et permanentes selon le besoin de protection.","Term and permanent solutions depending on protection needs.",null,null,[D[2],D[34],"Conseiller"],[D[1],D[54],"Advisor"],["term",D[78],D[77],D[33]],D[29],"https://www.desjardins.com/ca/personal/insurance/life-health/life-insurance/",D[40],null,null,null,null,null,null,null,null,null],[D[12],"Beneva","beneva","Beneva Life Insurance",D[49],D[41],"Protection vie temporaire et permanente selon les besoins.","Term and permanent life coverage based on needs.",null,null,[D[2],D[34],"Québec / Canada"],[D[1],D[54],"Quebec / Canada"],["term",D[78],D[77]],D[29],"https://www.beneva.ca/en/life-insurance","Beneva",null,null,null,null,null,null,null,null,null],[D[12],"iA Financial Group","ia","iA Life Insurance",D[49],D[41],"Gamme de protections temporaires et permanentes.","Range of term and permanent life-insurance solutions.",null,null,[D[2],D[34],"Conseiller"],[D[1],D[54],"Advisor"],["term",D[78],D[77],D[33]],D[29],"https://ia.ca/individuals/insurance/life-insurance","iA",null,null,null,null,null,null,null,null,null],["tax","Wealthsimple","wealthsimple","Wealthsimple Tax",D[6],D[21],"Solution NETFILE en ligne avec option gratuite et services payants facultatifs.","Online NETFILE software with free filing and optional paid services.",null,null,[D[79],"En ligne",D[63]],["Free option","Online",D[64]],["free",D[80],"guided",D[55]],D[50],D[0],"CRA",null,null,null,null,null,null,null,null,null],["tax","CloudTax","cloudtax","CloudTax",D[6],D[21],"Solution homologuée avec offre gratuite et accès web/mobile selon l’année.","Certified software with free offerings and web/mobile access depending on tax year.",null,null,[D[79],"Web + mobile","T1135 selon version"],["Free option","Web + mobile","T1135 by version"],["free",D[80],"mobile","t1135"],D[50],D[0],"CRA",null,null,null,null,null,null,null,null,null],["tax","Intuit","turbotax","TurboTax",D[6],D[21],"Options gratuites ou payantes selon la complexité et le niveau d’accompagnement.","Free and paid options depending on complexity and desired guidance.",null,null,[D[74],"Web + mobile + bureau","Accompagnement"],["Free / paid","Web + mobile + desktop","Guidance"],[D[80],"mobile",D[73],"guided",D[65],D[55],"t1135"],D[50],D[0],"CRA",null,null,null,null,null,null,null,null,null],["tax","H&R Block","hrblock","H&R Block Tax Software",D[6],D[21],"Production en ligne avec niveaux d’accompagnement et services professionnels.","Online filing with guided tiers and professional-help options.",null,null,[D[74],"En ligne","Aide disponible"],["Free / paid","Online","Help available"],[D[80],"guided","pro_help",D[65],D[55]],D[50],D[0],"CRA",null,null,null,null,null,null,null,null,null],["tax","UFile","ufile","UFile",D[6],D[21],"Logiciel homologué offert en ligne et selon les versions en téléchargement.","Certified software offered online and, by version, as a download.",null,null,["Payant / admissibilité gratuite","Web + bureau",D[63]],["Paid / free eligibility","Web + desktop",D[64]],[D[80],D[73],D[55],D[65]],D[50],D[0],"CRA",null,null,null,null,null,null,null,null,null],["tax","StudioTax","studiotax","StudioTax",D[6],D[21],"Solution homologuée avec versions de bureau et mobile selon l’année.","Certified filing software with desktop and mobile versions depending on tax year.",null,null,["Prix à vérifier","Bureau + mobile",D[63]],["Verify price","Desktop + mobile",D[64]],[D[73],"mobile",D[55]],D[50],D[0],"CRA",null,null,null,null,null,null,null,null,null],["tax","GenuSource Consulting","genutax","GenuTax Standard",D[6],D[21],"Logiciel gratuit homologué; l’ARC indique qu’il ne produit pas la déclaration TP-1 du Québec.","Free certified software; CRA indicates it does not prepare Quebec’s TP-1 return.",null,null,["Gratuit","Téléchargement","Pas TP-1 Québec"],["Free","Download","No Quebec TP-1"],["free",D[73],"no_qc"],D[50],"https://www.canada.ca/en/services/taxes/income-tax/personal-income-tax/how-file/tax-software/find-software/genutax-details.html","CRA",null,null,null,null,null,null,null,null,null]];
  return rows.map((row) => ({ ...Object.fromEntries(CATALOG_FIELDS.map((key, index) => [key, row[index] ?? null])), verifiedAt: "2026-09-24" }) as ShoppingProduct);
})();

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

export function recommendShoppingProducts(category: ShoppingCategoryId, answers: ShoppingAnswers): ShoppingProductMatch[] {
  const province = str(answers, "province");
  return SHOPPING_PRODUCT_CATALOG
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

export function productCountFor(category: ShoppingCategoryId): number {
  return SHOPPING_PRODUCT_CATALOG.filter((product) => product.category === category).length;
}

export function issuerCountFor(category: ShoppingCategoryId): number {
  return new Set(SHOPPING_PRODUCT_CATALOG.filter((product) => product.category === category).map((product) => product.issuer)).size;
}
