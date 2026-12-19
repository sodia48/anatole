import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
const code=ts.transpileModule(readFileSync(new URL("../lib/bank-product-comparison.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const engine={};new Function("exports",code)(engine);
const a={id:"a",monthly_fee:0,annual_rate:1.5,unlimited_transactions:true,branch_service:false,status:"current",pricing:"published"};
const b={...a,id:"b",monthly_fee:5,annual_rate:1};
const profile={banking_goal:"everyday",average_balance:10000,branch_need:"never"};
test("chequing and savings use separate documented criteria",()=>{
 assert.equal(engine.bankComparison(a,[a,b],profile).score,100);
 assert.equal(engine.bankComparison(b,[a,b],profile).score,40);
 const savings=engine.bankComparison(a,[a,b],{...profile,banking_goal:"savings"});
 assert.equal(savings.annualInterest,150);
 assert.equal(savings.annualFees,0);
 assert.equal(savings.score,100);
});
test("missing conditions, stale data and a single product do not produce a score",()=>{
 assert.equal(engine.bankComparison(a,[a],profile).score,null);
 assert.equal(engine.bankComparison({...a,unlimited_transactions:null},[a,b],profile).score,null);
 assert.equal(engine.bankComparison({...a,status:"stale"},[a,b],profile).score,null);
 assert.equal(engine.bankComparison({...a,monthly_fee:null},[a,b],profile).annualFees,null);
});
test("equal products stay tied and branch preference changes fit",()=>{
 assert.equal(engine.bankComparison(a,[a,{...a,id:"c"}],profile).score,100);
 assert.equal(engine.bankComparison(a,[a,b],{...profile,branch_need:"often"}).score,60);
});
