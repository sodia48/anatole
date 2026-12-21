import test from "node:test";
import assert from "node:assert/strict";
import { allocation, csv, ledger, mapping, parseCSV, performance, preview, valueRows } from "../public/portfolio-core.mjs";
const head="Compte,Symbole,Quantité,Prix,Devise,Coût moyen,Secteur,Type\n";
const load=(source,positions=[],opts={})=>{
  const rows=parseCSV(source);
  return preview(rows,mapping(rows[0]),{broker:"CSV",account:"CELI",market:"CA",positions,events:[],...opts});
};
test("Positions survive round trips, refused before writing at 101",()=>{
  for (const n of [11,30,31,100,101]){
    const text=head+Array.from({length:n},(_,i)=>"CELI,P"+i+",1,100,CAD,80,Industrie,Action").join("\n");
    const a=load(text);
    assert.equal(a.valid,n<=100);
    assert.equal(a.items.length,n);
    assert.equal(allocation(valueRows(JSON.parse(JSON.stringify(a.next)),[])).total,100*n);
    assert.equal(load(text,a.next).next.length,n);
  }
});
test("Quoted CSV, fractional units, no double FX, missing basis and per-account identities",()=>{
  const a=load('\ufeffCompte;Symbole;Quantité;Prix;Devise;Coût total;Secteur;Type\r\nCELI;FOO;2;50;USD;;"A;B";Stock\nREER;FOO;3;50;USD;;"A""B";Stock',[],{fx:"1,35",day:"2026-12-20"});
  assert.equal(a.valid,true);
  const rows=valueRows(a.next,[]);
  assert.equal(rows[0].value,135);assert.equal(rows[0].basis,null);
  assert.equal(rows[0].quantity+rows[1].quantity,5);
  assert.equal(valueRows([{symbol:"FOO",quantity:1}],[{symbol:"FOO",market_value:135,native_price:100,native_currency:"USD",price:135,fx_rate:1.35}])[0].value,135);
  assert.equal(valueRows(load(head+"CELI,B,1,1,USD,,,Action").next,[])[0].value,null);
  assert.throws(()=>parseCSV('a,b\n"unterminated'));
  assert.match(csv([["=1+1","+foo"]]),/'=1/);
  assert.equal(load(head+"CELI,A,1,0,CAD,,,Option").valid,false);
  assert.equal(load("symbol,quantity,price,currency,market\nAAA,1,100,CAD,CA\nAAA,1,100,CAD,US").items.length,2);
});
test("Official partial ETF sector weights conserve NAV including residual and reject cycles",()=>{
  const rows=valueRows(load(head+"CELI,BANK,40,100,CAD,80,Financials,Action\nCELI,ETF,50,100,CAD,75,Marché américain,FNB\nREER,N,10,100,CAD,,,Action").next,[]);
  const weights=a=>Object.fromEntries(a.buckets.map(b=>[b.key,b.value/100]));
  assert.deepEqual(weights(allocation(rows)),{financials:40,fund:50,unknown:10});
  const source={official:true,source_name:"test",composition_as_of:"2026-12-18",sectors:[{label:"Technology",weight_percent:40},{label:"Financials",weight_percent:20}]};
  const run=overrides=>allocation(rows,{"CA:ETF":{...source,...overrides}},"look");
  assert.deepEqual(weights(run()),{financials:50,technology:20,fund:20,unknown:10});
  assert.equal(run().covered,70);
  assert.deepEqual(weights(allocation(rows,{},"currency")),{CAD:100});
  for(const v of [{stale:true},{sectors:[{weight_percent:110}]},{sectors:[],holdings:[{symbol:"ETF.TO",weight_percent:100,instrument_type:"etf"}]}]){
    assert.equal(run(v).covered,40);assert.equal(run(v).warnings.length,1);
  }
});
test("Wealthsimple style activity columns are distinct from holdings. Cash flows, DRIP and basis",()=>{
  const a=load("date,account,symbol,quantity,currency,activity type,net amount\n2026-01-01,CELI,,,CAD,balance,1000\n2026-02-01,CELI,,,CAD,deposit,500\n2026-02-01,CELI,,,CAD,balance,1500");
  assert.equal(a.ledger,true);assert.equal(a.valid,true);
  const result=performance(a.items);
  assert.equal(result.twr,0);assert.equal(result.gain,0);assert.ok(Math.abs(result.personal)<1e-8);
  assert.equal(performance(a.items.slice(0,-1)),null);
  const book=ledger(load("date,symbol,quantity,currency,action,amount\n2026-02-01,X,2,CAD,buy,-20\n2026-02-02,X,1,CAD,sell,15\n2026-02-03,X,,CAD,div,4\n2026-02-03,X,0.2,CAD,drip,4").items);
  assert.equal(book.sales[0].gain,5);assert.equal(book.income.length,1);
});
test("Flex summary restricts to long units and never stores account numbers",()=>{
  const source="ClientAccountID,Symbol,Position,MarkPrice,CurrencyPrimary,CostBasisPrice,AssetClass,LevelOfDetail,Multiplier,Side,ReportDate\nU999TEST,ABC,2.5,12.90,USD,9.20,STK,SUMMARY,1,LONG,20261218";
  assert.equal(load(source).valid,true);
  assert.equal(JSON.stringify(load(source).next).includes("U999TEST"),false);
  assert.equal(load(source.replace("LONG","SHORT")).valid,false);
});

test("Unreferenced activities keep listing identity across batches, storage and replay",()=>{
  const h="date,account,symbol,market,action,quantity,amount,currency";
  const ca="2026-12-21,CELI,NA.TO,CA,buy,1,-100,CAD";
  const us="2026-12-21,CELI,NA,US,buy,1,-100,CAD";
  const run=(lines,events=[])=>load([h,...lines].join("\n"),[],{events});
  const batch=run([ca,us]);
  assert.deepEqual(batch.issues,[]);
  assert.equal(batch.valid,true);
  assert.deepEqual(batch.next.map(x=>[x.symbol,x.market]),[["NA","CA"],["NA","US"]]);
  const persisted=JSON.parse(JSON.stringify(run([ca]).next));
  const second=run([us],persisted);
  assert.equal(second.valid,true);
  assert.deepEqual(second.next,batch.next);
  assert.equal(ledger(second.next).lots.size,2);
  const replay=run([us,ca],JSON.parse(JSON.stringify(second.next)));
  assert.deepEqual(replay.issues,[[2,"skip"],[3,"skip"]]);
  assert.equal(replay.items.length,0);
  assert.deepEqual(replay.next,batch.next);
  assert.deepEqual(run([ca,ca]).issues,[[3,"duplicate"]]);
  const legacy=persisted.map(({market,...event})=>event);
  assert.deepEqual(run([ca],legacy).issues,[[2,"skip"]]);
  assert.equal(run([us],legacy).next.length,2);
});
test("Explicit broker references remain unique within an account, independent of the listing",()=>{
  const h="date,account,symbol,market,action,quantity,amount,currency,transaction_id";
  const ca="2026-12-21,CELI,NA.TO,CA,buy,1,-100,CAD,ref-1";
  const us=ca.replace("NA.TO,CA","NA,US");
  const run=(lines,events=[])=>load([h,...lines].join("\n"),[],{events});
  const prior=run([ca]).next;
  assert.deepEqual(run([ca,us]).issues,[[3,"duplicate"]]);
  assert.deepEqual(run([ca],prior).issues,[[2,"skip"]]);
  assert.deepEqual(run([us],prior).issues,[[2,"conflict"]]);
  assert.equal(run([us.replace("CELI","REER")],prior).next.length,2);
});

test("a mixed listing never attributes the imported units to the manual line", () => {
  const manual={symbol:"RY",quantity:2,average_cost:60};
  const imported={...manual,quantity:3,account:"A",statement:{kind:"stock",currency:"CAD",price:75,cost_known:false}};
  const rows=valueRows([manual,imported],[{symbol:"RY",quantity:5,market_value:500,day_pnl:10,fx_rate:1}]);
  assert.deepEqual(rows.map(x=>[x.value,x.basis,x.day]),[[200,120,4],[225,null,null]]);
});

test("explicit listing exchanges distinguish cross-listed imports even in one currency", () => {
  const input="account,symbol,listingExchange,openQuantity,currentPrice,averageEntryPrice,currentMarketValue,currency\n"+
    "CELI,NA,TSE,2,100,95,200,CAD\nCELI,NA,NYSE,3,98,,294,CAD\nCELI,TEST,TSXV,1,10,,10,CAD";
  const result=load(input);
  assert.equal(result.valid,true);
  assert.deepEqual(result.items.map(x=>[x.market,x.symbol,x.statement.cost_known]),[["CA","NA",true],["US","NA",false],["CA","TEST.V",false]]);
  assert.equal(load(input.replace("NYSE","unknown")).valid,false);
});
