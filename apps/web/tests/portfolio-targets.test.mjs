import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { portfolioTargets } from "../components/workspace/portfolio-targets.ts";
import { portfolio } from "../private-markets/portfolio-core.mjs";
import { mount } from "../public/portfolio-view.mjs";

const testRows = [0.667778811, 40.16835844, 59.163862749].map((value, i) =>
  ({ id: ["CA:RY", "CA:VFV", "US:RY"][i], quantity: 1, value }));
function panel() {
  const fields = new Map(), events = {};
  return {
    events,
    addEventListener(name, fn) { events[name] = fn; },
    closest() { return this; },
    classList: { toggle() {} },
    querySelector(name) {
      if (!fields.has(name)) fields.set(name, {
        value: "0", setAttribute() {}, addEventListener() {}, replaceChildren() { this.innerHTML = ""; this.textContent = ""; },
      });
      return fields.get(name);
    },
    input(index, value) { events.input({target: {name: "target" + index, value}}); },
    click(pf) { events.click({target: {closest: () => ({dataset: {pf}})}}); },
  };
}
for (const lang of ["fr", "en"]) {
  const fr = lang === "fr";
  test(lang + " prefill, tiny, null, edits, reorder and scope reset", () => {
    const root = panel();
    const sim = portfolioTargets(root, lang, new AbortController().signal);
    sim.update(testRows, 100, "");
    assert.equal(sim.text("CA:RY"), fr ? "0,67" : "0.67");
    assert.equal(sim.text("CA:VFV"), fr ? "40,17" : "40.17");
    assert.equal(sim.read("CA:RY"), 100 * testRows[0].value / 100);
    root.input(0, sim.text("CA:RY"));
    assert.equal(sim.read("CA:RY"), .67);
    for (const value of ["", "1.234", "1,2.3", "-1", "12e1"]) {
      root.input(0, value);
      assert.equal(sim.read("CA:RY"), null);
    }
    root.input(0, "1,23");
    sim.update([...testRows].reverse(), 100, "");
    assert.equal(sim.read("CA:RY"), 1.23);
    assert.equal(sim.read("US:RY"), 100 * testRows[2].value / 100);
    root.input(0, "2.54");
    assert.equal(sim.read("US:RY"), 2.54);
    sim.update(testRows, 100, "account");
    assert.notEqual(sim.read("CA:RY"), 1.23);
    root.input(0, "12");
    sim.update([{...testRows[0],value: null}, ...testRows.slice(1)], 99, "account");
    assert.equal(sim.read("CA:RY"), null);
    assert.equal(sim.text("CA:RY"), "—");
    sim.update([{id:"CA:RY", quantity: 1, value: 0.000001}], 100, "account");
    assert.equal(sim.text("CA:RY"), fr ? "<0,01" : "<0.01");
    assert.equal(sim.read("CA:RY"), 0.000001);
    sim.update([{id:"CA:RY", quantity:1, value:0}], 100, "account");
    assert.equal(sim.text("CA:RY"), "0");
    assert.equal(sim.read("CA:RY"), 0);
  });
  test(lang + " keeps edits when reorder changes only the last bit of allocation totals", () => {
    const { allocation } = portfolio({ sectors: {} });
    const rows = testRows.map((row, index) => ({ ...row, value: (index + 1) / 10 }));
    const reverse = [...rows].reverse();
    const initial = allocation(rows).total;
    const reordered = allocation(reverse).total;
    assert.notEqual(initial, reordered);
    const root = panel();
    const sim = portfolioTargets(root, lang, new AbortController().signal);
    sim.update(rows, initial, "book");
    root.input(0, fr ? "12,34" : "12.34");
    sim.update(reverse, reordered, "book");
    assert.equal(sim.read("CA:RY"), 12.34);
    assert.equal(sim.read("US:RY"), 100 * rows[2].value / reordered);
    const changed = rows.map(row => ({ ...row, value: row.value + .01 }));
    sim.update(changed, allocation(changed).total, "book");
    assert.equal(sim.read("CA:RY"), 100 * changed[0].value / allocation(changed).total);
  });
  test(lang + " published panel validates raw totals, no auto-normalization, explicit reset", t => {
    const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {value: {getItem: () => null}, configurable: true});
    t.after(() => old ? Object.defineProperty(globalThis, "localStorage", old) : delete globalThis.localStorage);
    const root = panel();
    const w = { catalog: readFileSync(new URL("../components/workspace/portfolio-catalog.json", import.meta.url), "utf8"), invalidTarget: "invalid" };
    const view = mount(root, lang, w, "", () => {}, () => {}, portfolioTargets);
    const rows = Array.from({length: 6}, (_, i) => ({symbol: "T" + i, quantity: 1, market_value: 10000}));
    view.update(rows, {positions: rows});
    root.click("t4");
    const html = () => root.querySelector(".pf-body").innerHTML;
    assert.ok(html().includes(fr ? "16,67" : "16.67"));
    const output = root.querySelector("output");
    root.click("calc");
    assert.match(output.innerHTML, /<table>/);
    for (let i = 0; i < 6; ++i) root.input(i, fr ? "16,67" : "16.67");
    root.click("calc");
    assert.equal(output.textContent, "invalid");
    root.click("restore");
    output.innerHTML = "";
    root.click("calc");
    assert.match(output.innerHTML, /<table>/);
  });
  test(lang + " contribution and shock invalidate results independently until Calculate", t => {
    const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {value: {getItem: () => null}, configurable: true});
    t.after(() => old ? Object.defineProperty(globalThis, "localStorage", old) : delete globalThis.localStorage);
    const root = panel();
    const catalog = readFileSync(new URL("../components/workspace/portfolio-catalog.json", import.meta.url), "utf8");
    const view = mount(root, lang, { catalog }, "", () => {}, () => {}, portfolioTargets);
    const rows = ["RY", "TD"].map(symbol => ({symbol, quantity: 1, market_value: 5000}));
    view.update(rows, {positions: rows});
    root.click("t4");
    const output = root.querySelector("output");
    const input = (name, value) => {
      const target = root.querySelector('[name="' + name + '"]');
      Object.assign(target, {name, value});
      root.events.input({target});
    };
    const money = new Intl.NumberFormat(lang + "-CA", { style: "currency", currency: "CAD" });
    function calculate(gap, loss) {
      root.click("calc");
      for (const id of ["RY", "TD"]) {
        assert.ok(output.innerHTML.includes("<td>CA:" + id + "</td><td>" + money.format(gap)
          + "</td><td>" + money.format(loss) + "</td>"), output.innerHTML);
      }
    }
    calculate(0, 0);
    input("new", "2000");
    const afterDeposit = output.innerHTML;
    calculate(1000, 0);
    input("shock", "-10");
    const afterShock = output.innerHTML;
    calculate(1000, -500);
    assert.deepEqual([afterDeposit, afterShock], ["", ""]);
    assert.equal(root.querySelector('[name="new"]').value, "2000");
    assert.equal(root.querySelector('[name="shock"]').value, "-10");
    root.input(0, "49");
    assert.equal(output.innerHTML, "");
  });
}
