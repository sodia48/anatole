import test from "node:test";
import assert from "node:assert/strict";
import { formatter, period } from "../public/eco-utils.mjs";
import { mount } from "../public/fi-registry.mjs";

const bond = {
  issuer: "A & B", issuer_level: "corporate", currency: "CAD", bond_type: "fixed",
  issue_date: "2025-02-10", maturity_date: "2029-10-12",
  coupon_percent: 3.5, yield_percent: 3.547, issue_amount: 1250000000,
};

// Render the initial response without a browser, storage or live endpoints.
async function render(view, rows, lang = "fr") {
  const result = {};
  const root = {
    querySelectorAll: () => [],
    querySelector: selector => selector === ".br-result" ? result : null,
    addEventListener() {},
  };
  const t = (fr,en) => lang === "fr" ? fr : en;
  const api = async path => path === "/canada/public-finance" ? null :
    {as_of:"2026-12-20", issues:rows, auctions:rows};
  await mount(root, {view,lang,t,api,fmt:formatter(lang)});
  return result.innerHTML.replace(/[\u00a0\u202f]/g, " ");
}

test("registry localizes original currencies, coupon, issue yield and date precision", async () => {
  const fr = await render("registry", [{...bond, reported_amount: 4300000000}]);
  assert.match(fr, /A &amp; B/);
  assert.match(fr, /Montant émis<\/small>1,25 G CAD/);
  assert.match(fr, /Coupon<\/small>3,50 %/);
  assert.match(fr, /Rendement à l’émission<\/dt><dd>3,547 %/);
  assert.match(fr, /Rendement de marché<\/dt><dd>N\/D/);
  assert.match(fr, /10 févr\. 2025/);
  const en = await render("registry", [{
    ...bond, currency:"USD", maturity_date:null, maturity_month:"2029-10", coupon_kind:"fixed_float",
  }], "en");
  assert.ok(en.includes(period("2029-10", (_,en) => en, false, "short")));
  assert.match(en, /1\.25 B USD/);
  assert.match(en, /Initial coupon<\/small>3\.50%/);
  assert.doesNotMatch(en, /CAD|undefined|NaN/);
});

test("auction summary labels the displayed yield and keeps zero distinct from missing", async () => {
  const row = {status:"result", security_type:"bond", auction_date:"2026-12-03",
    settlement_date:"2026-12-08", average_yield:-.125, allotment_yield:3, awarded_amount:0};
  const html = await render("auctions", [row]);
  assert.match(html, /Adjugé<\/small>0 CAD/);
  assert.match(html, /Rendement moyen<\/small>−0,125 %/);
  assert.match(html, /8 déc\. 2026/);
  const tiny = await render("auctions", [{...row, average_yield:null, allotment_yield:.00001}]);
  assert.match(tiny, /Taux d’adjudication<\/small>0,00001 %/);
});

test("wall keeps principal, eligible coupons and annual simulation distinct", async () => {
  const html = await render("wall", [
    {...bond,outstanding_amount:1000000},
    {...bond,outstanding_amount:2000000,coupon_kind:"fixed_float"},
    {...bond,outstanding_amount:3000000,currency:"USD"},
  ]);
  assert.match(html, /Capital à échéance<\/dt><dd>3,00 M CAD/);
  assert.match(html, /Capital à coupon comparable<\/dt><dd>1,00 M CAD/);
  assert.match(html, /Coupons annuels connus<\/dt><dd>35 000 CAD/);
  assert.match(html, /Nouvelle charge annuelle comparable<\/dt><dd>45 000 CAD/);
  assert.match(html, /Coût supplémentaire<\/dt><dd>10 000 CAD/);
  assert.match(html, /Économie potentielle<\/dt><dd>0 CAD/);
});
