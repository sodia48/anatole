import assert from "node:assert/strict";
import test from "node:test";
import { evidenceValue as format, filingDay, filingName, filingURL } from "../src/financial-display.ts";

for (const lang of ["fr","en"]) {
  const fr=lang==="fr";
  test(lang+" · brief precision is independent of exact values",()=>{
    for (const [v,u,f,e] of [
      [-10.559,"pp","−10,56 pp","−10.56 pp"],[2.7258,"pp","+2,73 pp","+2.73 pp"],
      [.080831,"%","+0,08 %","+0.08 %"],[-21407000,"CAD","−21,41 M$ CA","−CA$21.41M"],
      [574680,"CAD","+574,68 k$ CA","+CA$574.68K"],[50285000,"CAD","+50,29 M$ CA","+CA$50.29M"],
      [0,"CAD","0 $ CA","CA$0"],[-0,"pp","0 pp","0 pp"],[.00001,"pp","+(<0,01) pp","+(<0.01) pp"],
      [-.00001,"%","−(<0,01) %","−(<0.01) %"],[.005,"%","+0,01 %","+0.01 %"],
      [1,null,"+1 N/D","+1 N/A"],[2.331,"ratio","+2,33×","+2.33×"],
      [-2300000,"USD","−2,3 M USD","−2.3 M USD"]
    ]) assert.equal(format(v,u,lang,true),fr?f:e);
    for(const v of [null,undefined,NaN,Infinity])assert.equal(format(v,"pp",lang,true),fr?"N/D":"N/A");
  });
  test(lang+" · calendar date and attribution",()=>{
    assert.equal(filingDay("2019-02-28T00:00:00Z",lang),fr?"28 févr. 2019":"Feb 28, 2019");
    assert.equal(filingDay("2021-03-31",lang),fr?"31 mars 2021":"Mar 31, 2021");
    for(const v of [null,"invalid","2025-02-29"])assert.equal(filingDay(v,lang),fr?"N/D":"N/A");
    assert.equal(filingName("SEC EDGAR CompanyFacts XBRL","sec_edgar_xbrl",lang),"SEC EDGAR");
    assert.equal(filingName("Another source","sec_edgar_xbrl",lang),"Another source");
    assert.equal(filingName(null,null,lang),fr?"Source non précisée":"Source unspecified");
  });
}
test("external links require a valid HTTPS URL with no credentials",()=>{
  assert.equal(filingURL("https://issuer.example/a"),"https://issuer.example/a");
  for (const url of [null,"","http://issuer.example","https://","https://wrong name","javascript:void(0)","https://test@issuer.example/a"])assert.equal(filingURL(url),undefined);
});
