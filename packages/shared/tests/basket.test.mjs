import assert from "node:assert/strict";
import test from "node:test";
import { basketView, sectorNames } from "../src/basket.ts";

const coverage = {
  requested: 3, completed: 3, valid: 3, carried: 0, missing: 0, zero_weights: 0,
  unknown_weights: 0, used_weight: 100, known_weight: 100, first_session: "2026-12-24",
  last_session: "2026-12-24", latest_weight: 100, latest_change_percent: .32, method: "reported",
};
const view = (value, fr, info = coverage) => basketView({
  universe: "tsx60", weighted_change_percent: .32, coverage: info,
  universe_source: "BlackRock XIC holdings", universe_as_of: "2026-12-24",
  sectors: [{ sector: "Financials", weight: 33.27, change_percent: .6, contribution_pp: value,
    advancers: 21, decliners: 2, unchanged: 0 }],
}, fr, sectorNames);

test("contributions keep sign, distinguish tiny values, zero and unavailable from returns", () => {
  for (const [v, fr, en, sign] of [
    [.2055, "+0,21 %", "+0.21 %", 1], [.05413, "+0,05 %", "+0.05 %", 1],
    [.05933, "+0,06 %", "+0.06 %", 1], [-.2055, "-0,21 %", "-0.21 %", -1],
    [0, "0,00 %", "0.00 %", 0], [-0, "0,00 %", "0.00 %", 0],
    [.001, "+<0,01 %", "+<0.01 %", 1], [-.001, "−<0,01 %", "−<0.01 %", -1],
    [null, "N/D", "N/A", 0], [undefined, "N/D", "N/A", 0], [NaN, "N/D", "N/A", 0],
    [.005, "+0,01 %", "+0.01 %", 1], [Infinity, "N/D", "N/A", 0],
  ]) {
    for (const lang of [true, false]) {
      const row = view(v, lang).rows[0];
      assert.equal(row.contribution, lang ? fr : en);
      assert.equal(row.sign, sign);
      assert.equal(row.change, lang ? "Variation +0,60 %" : "Change +0.60 %");
    }
  }
});

test("no subtitle for a full basket, all concurrent exceptions visible in one short line", () => {
  for (const fr of [true, false]) {
    const full = view(.2, fr);
    assert.equal(full.notice, null);
    assert.equal(full.simpleLabel, null);
    assert.equal(full.unit, fr ? "Contribution en points de pourcentage" : "Contribution in percentage points");
    assert.equal(view(.2, fr, { ...coverage, carried: 1 }).notice, fr ? "Panier indicatif · 1 reprise" : "Indicative basket · 1 carried");
    const partial = view(.2, fr, { ...coverage, missing: 1, carried: 1, unknown_weights: 1,
      used_weight: 75, first_session: "2026-12-23" });
    assert.equal(partial.notice, fr ? "Séances mixtes · 1 reprise · Panier partiel" : "Mixed sessions · 1 carried · Partial basket");
    for (const risk of fr ? ["Séances mixtes", "Couverture partielle", "Cotations reprises"]
      : ["Mixed sessions", "Partial coverage", "Carried quotes"]) assert.ok(partial.warningLabel.includes(risk));
    assert.ok(partial.note.some(line => line.includes("2026-12-23") && line.includes("2026-12-24")));
    assert.ok(partial.note.some(line => line.includes("BlackRock XIC holdings")));
    assert.ok(partial.note.some(line => line.includes(fr ? "points de pourcentage" : "percentage points")));
    const all = view(.2, fr, { ...coverage, method: "unweighted", carried: 12, missing: 1,
      first_session: "2026-12-23", used_weight: 0 });
    assert.equal(all.notice, fr ? "Séances mixtes · 12 reprises · Partiel · Sans poids" : "Mixed sessions · 12 carried · Partial · No weights");
    assert.equal(all.rows[0].contribution, fr ? "N/D" : "N/A");
    assert.equal(view(.2,fr,{ ...coverage, missing: 1 }).notice,
      fr ? "Panier indicatif · Couverture partielle" : "Indicative basket · Partial coverage");
    const unweighted = view(.2, fr, { ...coverage, method: "unweighted", used_weight: 0 });
    assert.equal(unweighted.simpleLabel, fr ? "Moyenne simple – poids indisponibles" : "Simple average – weights unavailable");
    assert.ok(unweighted.notice.includes(fr ? "Poids indisponibles" : "Weights unavailable"));
    assert.equal(unweighted.rows[0].contribution, fr ? "N/D" : "N/A");
    assert.equal(unweighted.rows[0].sign, 0);
    const unknown = view(null, fr, null);
    assert.ok(unknown.notice.includes(fr ? "Couverture inconnue" : "Unknown coverage"));
    assert.equal(unknown.rows[0].contribution, fr ? "N/D" : "N/A");
    assert.ok(view(.2, fr, { ...coverage, zero_weights: 1 }).notice.includes(fr ? "partielle" : "Partial"));
  }
});

test("round display only, without changing weights, counts, or the server total", () => {
  const sectors = [
    { sector: "Financials", weight: 33.27654, change_percent: .6, contribution_pp: .24957405, advancers: 21, decliners: 2 },
    { sector: "Energy", weight: .001, change_percent: -.001, contribution_pp: -.0000000125, advancers: 0, decliners: 1 },
    { sector: "Other", weight: 46.72246, change_percent: 0, contribution_pp: 0, advancers: 0, decliners: 0 },
  ];
  const raw = { sectors, coverage: { ...coverage, used_weight: 80 }, weighted_change_percent: .2495740375 };
  const original = structuredClone(raw);
  for (const fr of [true,false]) {
    const b = basketView(raw,fr,sectorNames);
    assert.equal(b.rows[0].weight,fr ? "Poids 33,28 %" : "Weight 33.28 %");
    assert.equal(b.rows[0].breadth,"21 ↑  2 ↓");
    assert.equal(b.rows[0].change,fr ? "Variation +0,60 %" : "Change +0.60 %");
    assert.equal(b.rows[0].contribution,fr ? "+0,25 %" : "+0.25 %");
    assert.equal(b.rows[1].weight,fr ? "Poids <0,01 %" : "Weight <0.01 %");
    assert.equal(b.rows[1].change,fr ? "Variation −<0,01 %" : "Change −<0.01 %");
    assert.equal(b.rows[2].sign,0);
    assert.equal(b.score,fr ? "+0,25 %" : "+0.25 %");
    assert.ok(b.unit.includes(fr ? "points de pourcentage" : "percentage points"));
    const mixed = basketView({ ...raw, weighted_change_percent: 1.4, coverage: {
      ...coverage, first_session: "2026-12-23", latest_weight: 25, latest_change_percent: -.4,
    } },fr,sectorNames);
    assert.equal(mixed.notice,fr ? "Panier indicatif · Séances mixtes" : "Indicative basket · Mixed sessions");
    assert.equal(mixed.score,fr ? "+1,40 %" : "+1.40 %");
    assert.ok(mixed.note.some(s=>s.endsWith(fr ? "(25 %) -0,40 %" : "(25 %) -0.40 %")));
    for(const v of [-0,0,null,NaN]) {
      const missing = basketView({ ...raw, weighted_change_percent:v },fr,sectorNames);
      assert.equal(missing.scoreSign,0);
      assert.equal(missing.score,v===0 ? (fr ? "0,00 %" : "0.00 %") : (fr ? "N/D" : "N/A"));
    }
  }
  assert.deepEqual(raw,original);
});
