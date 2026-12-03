import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
const { outputText } = ts.transpileModule(readFileSync(new URL("../lib/shoppingWizard.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const wizard = {};
new Function("exports", "require", outputText)(wizard, () => ({ DEFAULT_SHOPPING_PROFILE: {}, SHOPPING_SOURCES: [] }));
test("switching mortgage projects changes questions without reusing purchase financing", () => {
  const answers = { loan_amount: 900000, current_balance: 200000, additional_amount: 50000, amortization: "25" };
  const ids = (stage) => wizard.shoppingQuestionsFor("mortgage", {...answers,mortgage_stage:stage}).map(q=>q.id);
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
  const questions=wizard.shoppingQuestionsFor("mortgage",{mortgage_stage:"refinance",refinance_costs_known:"no"});
  assert.ok(!questions.some(q=>q.id==="prepayment_penalty"));
  const value=questions.find(q=>q.id==="property_value");
  assert.equal(wizard.questionAnswered(value,{property_value:-1}),false);
  assert.equal(wizard.questionAnswered(value,{property_value:500000}),true);
});
