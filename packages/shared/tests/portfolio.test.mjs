import test from "node:test";
import assert from "node:assert/strict";
import { analysisLines, quotedLine } from "../src/portfolio.ts";

test("analysis carries units, kind and cost coverage, without account or file information", () => {
  const manual = { symbol: "NA", quantity: 4, market: "US", average_cost: 30 };
  const imported = { ...manual, market: "CA", account: "confidential",
    statement: { broker: "confidential", sector: "confidential", currency: "CAD", price: 9876, kind: "fund", cost_known: false } };
  const data = analysisLines([manual, imported, { ...imported, account: "B" }]);
  const assistant = analysisLines([imported], true);
  assert.deepEqual(assistant[0].statement, {kind:"fund",currency:"CAD",cost_known:false});
  assert.equal(data.length, 3);
  assert.equal(data[1].statement.cost_known, false);
  assert.notEqual(data[1].account, data[2].account);
  assert.doesNotMatch(JSON.stringify(data), /confidential|9876/);
  assert.deepEqual(data.filter(quotedLine), data);
  assert.equal(quotedLine({statement:{kind:"bond"}}), false);
  assert.equal(quotedLine({statement:{kind:"cash"}}), false);
});
