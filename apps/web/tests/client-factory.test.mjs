import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import * as React from "react";
import * as runtime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import compact from "../compact-client.mjs";

const file = "/repo/apps/web/components/analysis/TerminalClient.tsx";
const transform = (source, resourcePath = file) => compact.call({ resourcePath }, source);
const input =
  '"use client";\n' +
  `
  export function View({ amount, active, onAction }) {
    const Row = ({ label, children }) => <label>{label}{children}</label>;
    return <><section className="card" data-name="demo">
      <Row label="local"><input value={amount ?? ""} readOnly /></Row>
      <button disabled={!active} onClick={onAction}>Apply</button>
      {amount != null && <strong>{amount}</strong>}
      <ul>{[0, 1].map(x => <li key={x}>{x}</li>)}</ul>
      <svg viewBox="0 0 2 2"><path d="M0 0L2 2"/></svg>
      ${"<span>line</span>".repeat(26)}
    </section></>;
  }
`;
function compile(source) {
  const out = {};
  const code = ts.transpileModule(source, {
    fileName: "sample.tsx",
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  new Function("exports", "require", code)(out, (name) => {
    if (name === "react") return React;
    if (name === "react/jsx-runtime") return runtime;
    throw new Error(name);
  });
  return out.View;
}
test("Client factory preserves keyed lists, null vs zero, event handlers and markup", () => {
  const result = transform(input);
  assert.notEqual(result, input);
  assert.equal(transform(input, file.replaceAll("/", "\\")), result);
  assert.equal(result.split("\n").length, input.split("\n").length);
  const before = compile(input),
    after = compile(result);
  for (const amount of [null, 0, -12000]) {
    const props = { amount, active: !!amount, onAction: () => amount };
    assert.equal(
      renderToStaticMarkup(React.createElement(after, props)),
      renderToStaticMarkup(React.createElement(before, props)),
    );
    const children = after(props).props.children.props.children;
    assert.equal(children[1].props.onClick, props.onAction);
    assert.deepEqual(
      children[3].props.children.map((x) => x.key),
      ["0", "1"],
    );
  }
});
test("Unlisted, server, custom, spread and short TSX modules stay on the Next default", () => {
  for (const s of [
    input.replace('"use client";', '"use server";'),
    input + "/** @jsx x */",
    input.replace("<button ", "<button {...props} "),
    input.replace("<span>", "<span __self={null}>"),
    input.replace("<span>", "<span __source={null}>"),
    input.replace("<span>", "<span x:attr='x'>"),
    '"use client"; const v = <span/>;',
  ])
    assert.equal(transform(s), s);
  for (const other of [
    "/repo/apps/web/components/other/Future.tsx",
    file.replace("/components/", "/components/components/"),
    "/repo/apps/web/app/pme/Workspace.tsx",
  ])
    assert.equal(transform(input, other), input);
});
