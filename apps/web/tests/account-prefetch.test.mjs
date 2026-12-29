import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createRequire } from "node:module";
import ts from "typescript";

const source = readFileSync(new URL("../components/account/AccountStatus.tsx", import.meta.url), "utf8");
const js = ts.transpileModule(source, {compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
}}).outputText;
const local = createRequire(import.meta.url);
const Link = Symbol("Link");
for (const [state, hydrated, user] of [
  ["initial", false, null], ["guest", true, null], ["synced", true, {email: "fixture@example.invalid"}],
]) {
  test("account access is explicit during " + state, () => {
    const mocks = {
      "next/link": {default: Link},
      "@/components/layout/AppIcons": {Cloud:"i", LoaderCircle:"i", UserRound:"i"},
      "@/components/providers/AccountProvider": {useAccount: () => ({hydrated, user, syncState: state})},
      "@/components/providers/PreferencesProvider": {usePreferences: () => ({preferences:{language:"fr"}})},
      "@/lib/i18n": {pick: (_, fr) => fr},
    };
    const exports = {};
    new Function("require", "exports", js)(id => mocks[id] ?? local(id), exports);
    const {type, props} = exports.AccountStatus({});
    assert.equal(type, Link);
    assert.equal(props.href, "/parametres?section=account");
    assert.equal(props.prefetch, false);
    assert.ok(props["aria-label"]);
  });
}
