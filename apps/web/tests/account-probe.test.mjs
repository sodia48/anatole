import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const text = readFileSync(new URL("../lib/account.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(text, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
function probe(status, body) {
  const api = {};
  const resilientFetch = async () => new Response(body, { status });
  new Function("exports", "require", outputText)(api, () => ({ resilientFetch }));
  return api;
}

test("A 401 on the session probe is terminal independently of wording", async () => {
  for (const raw of ["", "{}", '{"detail":"Login required"}']) {
    const api = probe(401, raw);
    await assert.rejects(api.getAccountStatus(), api.MissingSession);
  }
});
test("Sign-in errors and non-401 responses retain their meaning", async () => {
  const auth = probe(401, '{"detail":"Bad credentials"}');
  await assert.rejects(auth.loginAccount({}), /Bad credentials/);
  for (const status of [403, 429, 503]) {
    const api = probe(status, '{"detail":"Retry"}');
    await assert.rejects(api.getAccountStatus(), e => !(e instanceof api.MissingSession) && e.message === "Retry");
  }
  assert.deepEqual(await probe(200, '{"user":{"id":"fixture"}}').getAccountStatus(), {user:{id:"fixture"}});
});
