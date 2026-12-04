import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
const { outputText } = ts.transpileModule(readFileSync(new URL("../lib/shoppingWizard.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const mortgageQuestions = JSON.parse(readFileSync(new URL("../public/shopping/questions/mortgage.json", import.meta.url), "utf8"));
const wizard = {};
new Function("exports", "require", outputText)(wizard, () => ({ DEFAULT_SHOPPING_PROFILE: {}, SHOPPING_SOURCES: [] }));
test("switching mortgage projects changes questions without reusing purchase financing", () => {
  const answers = { loan_amount: 900000, current_balance: 200000, additional_amount: 50000, amortization: "25" };
  const ids = (stage) => wizard.shoppingQuestionsFor("mortgage", {...answers,mortgage_stage:stage}, mortgageQuestions).map(q=>q.id);
  assert.ok(ids("purchase").includes("loan_amount"));
  assert.ok(!ids("purchase").includes("current_balance"));
  assert.ok(ids("renewal").includes("existing_insurance"));
  assert.ok(!ids("renewal").includes("additional_amount"));
  assert.ok(ids("refinance").includes("other_secured_debt"));
  assert.ok(!ids("refinance").includes("loan_amount"));
  assert.equal(wizard.shoppingProfileFromAnswers("mortgage",{...answers,mortgage_stage:"refinance"}).loanAmount,250000);
  assert.equal(wizard.shoppingProfileFromAnswers("mortgage",{...answers,mortgage_stage:"renewal"}).loanAmount,200000);
});
test("unknown costs remain optional and number bounds are enforced", () => {
  const questions=wizard.shoppingQuestionsFor("mortgage",{mortgage_stage:"refinance",refinance_costs_known:"no"}, mortgageQuestions);
  assert.ok(!questions.some(q=>q.id==="prepayment_penalty"));
  const value=questions.find(q=>q.id==="property_value");
  assert.equal(wizard.questionAnswered(value,{property_value:-1}),false);
  assert.equal(wizard.questionAnswered(value,{property_value:500000}),true);
});

test("all historical categories retain bilingual questions and explanatory paths", () => {
  const guides = JSON.parse(readFileSync(new URL("../public/shopping/guides.json", import.meta.url), "utf8"));
  for (const category of ["credit_card", "banking", "mortgage", "student_loan", "personal_loan", "auto_insurance", "life_insurance", "tax"]) {
    const questions = JSON.parse(readFileSync(new URL(`../public/shopping/questions/${category}.json`, import.meta.url), "utf8"));
    assert.equal(new Set(questions.map(q => q.id)).size, questions.length);
    assert.ok(questions.every(q => q.promptFr && q.promptEn));
    const paths = wizard.shoppingSuggestionsFor(category, { province: "QC" }, guides);
    assert.equal(paths.length, 3);
    assert.ok(paths.every(p => p.titleFr && p.titleEn && p.descriptionFr && p.descriptionEn && p.sourceIds.length));
  }
});
