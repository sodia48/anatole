import type { ShoppingCategoryId } from "@/lib/shopping";
import type { ShoppingAnswers } from "@/lib/shoppingWizard";

export const SHOPPING_DRAFT_KEY = "anatole:shopping-draft:v1";

export type ShoppingDraftEntry = {
  stage: "quiz" | "results";
  answers: ShoppingAnswers;
  questionIndex: number;
};

export type ShoppingDraft = {
  version: 1;
  selectedCategory: ShoppingCategoryId | null;
  entries: Partial<Record<ShoppingCategoryId, ShoppingDraftEntry>>;
};

const CATEGORIES = new Set<ShoppingCategoryId>([
  "credit_card", "banking", "mortgage", "student_loan", "personal_loan",
  "auto_insurance", "life_insurance", "tax",
]);

export function emptyShoppingDraft(): ShoppingDraft {
  return { version: 1, selectedCategory: null, entries: {} };
}

export function readShoppingDraft(storage: Pick<Storage, "getItem"> | null): ShoppingDraft {
  if (!storage) return emptyShoppingDraft();
  try {
    const raw = storage.getItem(SHOPPING_DRAFT_KEY);
    if (!raw || raw.length > 12000) return emptyShoppingDraft();
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || (value as { version?: unknown }).version !== 1) return emptyShoppingDraft();
    const source = value as { selectedCategory?: unknown; entries?: unknown };
    const result = emptyShoppingDraft();
    if (typeof source.selectedCategory === "string" && CATEGORIES.has(source.selectedCategory as ShoppingCategoryId)) {
      result.selectedCategory = source.selectedCategory as ShoppingCategoryId;
    }
    if (!source.entries || typeof source.entries !== "object") return result;
    for (const [key, rawEntry] of Object.entries(source.entries)) {
      if (!CATEGORIES.has(key as ShoppingCategoryId) || !rawEntry || typeof rawEntry !== "object") continue;
      const entry = rawEntry as { stage?: unknown; answers?: unknown; questionIndex?: unknown };
      if (entry.stage !== "quiz" && entry.stage !== "results") continue;
      const answers: ShoppingAnswers = {};
      if (entry.answers && typeof entry.answers === "object") {
        for (const [answerKey, answer] of Object.entries(entry.answers)) {
          if (answerKey.length > 64) continue;
          if (typeof answer === "string" && answer.length <= 256) answers[answerKey] = answer;
          else if (typeof answer === "number" && Number.isFinite(answer)) answers[answerKey] = answer;
          else if (typeof answer === "boolean") answers[answerKey] = answer;
        }
      }
      result.entries[key as ShoppingCategoryId] = {
        stage: entry.stage,
        answers,
        questionIndex: typeof entry.questionIndex === "number" && Number.isInteger(entry.questionIndex)
          ? Math.max(0, Math.min(30, entry.questionIndex)) : 0,
      };
    }
    return result;
  } catch {
    return emptyShoppingDraft();
  }
}

export function writeShoppingDraft(storage: Pick<Storage, "setItem"> | null, draft: ShoppingDraft): void {
  if (!storage) return;
  try { storage.setItem(SHOPPING_DRAFT_KEY, JSON.stringify(draft)); } catch { /* private mode or quota */ }
}
