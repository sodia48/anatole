import assert from "node:assert/strict";
import test from "node:test";
import { dayLabel, revenueRows, stamp } from "../components/cockpit/presentation.ts";

const asOf = Date.parse("2026-12-28T16:38:34Z");
const rows = [
  ["2024-07-31",14631000000], ["2024-04-30",14154000000],
  ["2024-01-31",null], ["2023-10-31",0], ["2023-07-31",12], ["2023-04-30",3],
].map(([day,total_revenue])=>({period_end:day+"T00:00:00Z", total_revenue, currency:"CAD"}));

for(const fr of [true,false]){
  const na=fr?"N/D":"N/A";
  const lang=fr?"fr":"en";
  test(lang+" · latest fiscal ends, not last four known values",()=>{
    for(const input of [rows, rows.toReversed(), [rows[4],...rows.slice(0,4),rows[5]]]){
      const before=structuredClone(input);
      const result=revenueRows(input,"USD",fr,asOf);
      assert.deepEqual(input,before);
      assert.equal(result.old,true);
      assert.deepEqual(result.rows.map(x=>x.day),["2024-07-31","2024-04-30","2024-01-31","2023-10-31"]);
      assert.deepEqual(result.rows.map(x=>x.amount),fr?["14,63 G$ CA","14,15 G$ CA",na,"0 $ CA"]:
        ["CA$14.63B","CA$14.15B",na,"CA$0"]);
      assert.equal(result.rows[0].exact.replace(/[\s,]/g,""),"14631000000CAD");
      assert.match(result.rows[0].date,/31/);
      assert.doesNotMatch(result.rows[0].date,/T00|Q3|T3/);
    }
  });
  test(lang+" · no inferred conversion, no hidden missing or tiny values",()=>{
    const item=(v,unit,fallback)=>revenueRows([{period_end:"2026-10-31",total_revenue:v,currency:unit}],fallback,fr,asOf);
    assert.equal(item(1,null,null).rows[0].amount,"1 "+na);
    assert.equal(item(1,"???","CAD").rows[0].amount,"1 "+na);
    assert.equal(item(1,null,"CAD").rows[0].amount,fr?"1 $ CA":"CA$1");
    assert.equal(item(-1250000,"USD","CAD").rows[0].amount,fr?"−1,25 M USD":"−1.25 M USD");
    assert.match(item(.001,"CAD").rows[0].amount,/001/);
    assert.equal(item(Infinity,"CAD").rows[0].amount,na);
    assert.equal(item(null,"CAD").rows[0].amount,na);
    assert.equal(item(0,"CAD").old,false);
    assert.equal(revenueRows([],null,fr,asOf).old,false);
  });
  test(lang+" · Eastern observation and civil closing day remain distinct",()=>{
    for(const s of ["","2024-02-31","2024-13-31","bad"])assert.equal(dayLabel(s,fr),na);
    assert.equal(stamp("2026-12-28T01:05:00",fr),na);
    assert.equal(stamp(null,fr),na);
    assert.match(stamp("2026-12-28T01:05:00Z",fr),/27.*20.*05/);
    assert.match(stamp("2026-07-31T00:00:00Z",fr),/30.*20/);
    assert.match(dayLabel("2026-07-31T00:00:00Z",fr),/31/);
    assert.equal(dayLabel("2024-10-31T00:00:00Z",fr),fr?"31 oct. 2024":"Oct 31, 2024");
  });
}
