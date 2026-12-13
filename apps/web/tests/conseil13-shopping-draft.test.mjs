import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../lib/conseil13-shopping-draft.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} });
const draft = {};
new Function("exports", outputText)(draft);

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}

test("shopping questionnaire resumes every category without mixing answers", () => {
  const storage = memoryStorage();
  draft.writeShoppingDraft(storage, { version: 1, selectedCategory: "mortgage", entries: {
    mortgage: { stage: "quiz", questionIndex: 3, answers: { province: "QC", mortgage_stage: "purchase" } },
    banking: { stage: "results", questionIndex: 6, answers: { province: "ON", monthly_transactions: 20 } },
  } });
  assert.deepEqual(draft.readShoppingDraft(storage).entries.mortgage.answers, { province: "QC", mortgage_stage: "purchase" });
  assert.equal(draft.readShoppingDraft(storage).entries.banking.stage, "results");
  assert.equal(draft.readShoppingDraft(storage).selectedCategory, "mortgage");
});

test("malformed or future shopping drafts fail closed", () => {
  const storage = memoryStorage();
  storage.setItem(draft.SHOPPING_DRAFT_KEY, "not json");
  assert.deepEqual(draft.readShoppingDraft(storage), draft.emptyShoppingDraft());
  storage.setItem(draft.SHOPPING_DRAFT_KEY, JSON.stringify({ version: 2, selectedCategory: "mortgage" }));
  assert.deepEqual(draft.readShoppingDraft(storage), draft.emptyShoppingDraft());
  storage.setItem(draft.SHOPPING_DRAFT_KEY, JSON.stringify({ version: 1, selectedCategory: "unknown", entries: {
    unknown: { stage: "results", answers: { account: "ignored" }, questionIndex: 2 },
    mortgage: { stage: "quiz", answers: { province: "QC", bad: { nested: "ignored" } }, questionIndex: 9999 },
  } }));
  assert.equal(draft.readShoppingDraft(storage).selectedCategory, null);
  assert.deepEqual(draft.readShoppingDraft(storage).entries.mortgage, { stage: "quiz", answers: { province: "QC" }, questionIndex: 30 });
});
