import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bindings, csv, ledger, number, parseCSV, performance, portfolio } from "../public/portfolio-core.mjs";
const catalog=JSON.parse(readFileSync(new URL("../components/workspace/portfolio-catalog.json",import.meta.url)));
const { allocation, mapping, preview, valueRows }=portfolio(catalog);
const head="Compte,Symbole,Quantité,Prix,Devise,Coût moyen,Secteur,Type\n";
const load=(source,positions=[],opts={})=>{
  const rows=parseCSV(source);
  return preview(rows,mapping(rows[0]),{broker:"CSV",account:"CELI",market:"CA",positions,events:[],aliases:new Map([["U999TEST","CSV · Ptest"]]),...opts});
};
test("Positions survive round trips, refused before writing at 101",()=>{
  for (const n of [11,30,31,100,101]){
    const text=head+Array.from({length:n},(_,i)=>"CELI,P"+i+",1,100,CAD,80,Industrie,Action").join("\n");
    const a=load(text);
    assert.equal(a.valid,n<=100);
    assert.equal(a.items.length,n);
    assert.equal(allocation(valueRows(JSON.parse(JSON.stringify(a.items)),[])).total,100*n);
    assert.deepEqual(a.next,n<=100?a.items:[]);
    assert.equal(load(text,a.next).next.length,n<=100?n:0);
  }
});
test("Quoted CSV, fractional units, no double FX, missing basis and per-account identities",()=>{
  const a=load('\ufeffCompte;Symbole;Quantité;Prix;Devise;Coût total;Secteur;Type\r\nCELI;FOO;2;50;USD;;"A;B";Stock\nREER;FOO;3;50;USD;;"A""B";Stock',[],{fx:"1,35",day:"2026-12-20",fxDay:"2026-12-20"});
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
  const legacy=structuredClone(persisted);
  delete legacy[0].market;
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

test("decimal grouping must be explicit when ambiguous, dates and FX cannot invent values",()=>{
  for(const v of ["1,234","1.234","1 23","1.2,3","1,,9","$","(-1)"])assert.throws(()=>number(v));
  for(const [input,d,value] of [["1,234",".",1234],["1,234",",",1.234],["1.234",",",1234],
    ["1,234.00","",1234],["1\u202f234,50","",1234.5],["($1,234.50)","",-1234.5],["0","",0],["","",null]]){
    assert.equal(number(input,d),value);
  }
  const row="symbol;quantity;price;currency;date;fx;fx_date;average_cost\nAA;1;0;USD;2024-02-29;1,35;2024-02-29;";
  const [line]=valueRows(load(row).next,[]);
  assert.equal(line.value,0);
  assert.equal(line.basis,null);
  assert.equal(valueRows(load(row+"0").next,[])[0].basis,0);
  for(const bad of [row.replace("1,35","0"),row.replace("USD",""),row.replace("2024","2025"),row.replace("1,35","1,234")])
    assert.equal(load(bad).valid,false);
});

test("listing routes, including rename targets, are identical in holdings and activities",()=>{
  const h="account,symbol,market,quantity,currency\n";
  const tx="date,account,symbol,market,action,quantity,amount,currency,new_symbol\n";
  for(const pair of ["A.TO,US","A.V,NYSE","A.V,TSX","A.TO,TSXV","A.TO,INTL","A.CN,US","BMW.DE,CA"]){
    assert.deepEqual(load(h+"CELI,"+pair+",1,CAD").issues,[[2,"exchangeConflict"]]);
    assert.equal(load(tx+"2026-01-01,CELI,"+pair+",buy,1,-10,CAD,").valid,false);
  }
  const positions=load(h+"CELI,A,TSXV,1,CAD\nCELI,A,CA,2,CAD\nCELI,A,US,3,USD\nCELI,A,INTL,4,EUR").next;
  assert.equal(positions.length,4);
  const buy="2026-01-01,CELI,A,TSXV,buy,1,-10,CAD,";
  const first=load(tx+buy).next;
  assert.equal(first[0].symbol,positions[0].symbol);
  const rename=load(tx+"2026-01-02,CELI,A,TSXV,rename,,,CAD,B",positions,{events:first});
  assert.deepEqual([...ledger(rename.next).lots.keys()],["CSV · CELI:CA:B.V"]);
  assert.equal(load(tx+"2026-01-02,CELI,A,TSXV,rename,,,CAD,B.TO").valid,false);
  assert.deepEqual(load(tx+buy.replace(",A,",",A.V,"),positions,{events:first}).issues,[[2,"skip"]]);
});

test("old aliases require explicit links, no raw IDs, scoped replacement and fail-closed batches",async()=>{
  const prior=load("account,symbol,quantity,currency\nCELI,X,3,CAD\nREER,Y,4,CAD")
    .next.map((x,i)=>({...x,account:"CSV · A"+(i+1)}));
  const h="account,symbol,quantity,currency\n";
  const a="opaque1,F,6,CAD", b="opaque2,G,8,CAD";
  const options={positions:prior,events:[],broker:"CSV",market:"CA",replace:true};
  const book={salt:"guest",links:{}};
  async function review(text,db,choice=()=>""){
    const rows=parseCSV(h+text);
    const {aliases}=await bindings(rows,0,options,db,choice);
    return preview(rows,mapping(rows[0]),{...options,aliases});
  }
  const blocked=await review(b,book);
  assert.equal(blocked.valid,false);
  assert.deepEqual(blocked.next,prior);
  const both=a+"\n"+b;
  assert.equal((await review(both,structuredClone(book),()=>prior[0].account)).valid,false);
  const choices=prior.map(x=>x.account);
  const accepted=await review(both,book,()=>choices.shift());
  assert.equal(accepted.valid,true);
  assert.doesNotMatch(JSON.stringify([book,accepted]),/opaque/);
  const reverse=await review(b+"\n"+a,book);
  assert.deepEqual(reverse.items,[...accepted.items].reverse());
  const subset=await review(b,book);
  assert.deepEqual(subset.removed,[prior[1]]);
  assert.deepEqual(subset.next,[prior[0],accepted.items[1]]);
  assert.deepEqual((await review(b+"\n"+a.replace(",6,",",0,"),book)).next,prior);
  assert.equal((await review(b,{salt:"other",links:{}})).valid,false);
  const linked=load("date,account,symbol,market,action,quantity,amount,currency\n2026-02-01,opaque2,G,CA,buy,8,-80,CAD",[],{
    aliases:(await bindings(parseCSV(h+b),0,options,book,()=>assert.fail())).aliases,
  });
  assert.equal(linked.items[0].account,subset.items[0].account);
  const relative={salt:"old-flex",links:{}};
  const old=b.replace("opaque2","Compte 1");
  assert.equal((await review(old,relative,()=>prior[1].account)).valid,true);
  assert.equal((await review(old,relative)).valid,false);
  const fresh=async()=> (await review(old,relative,()=>"+")).items[0].account;
  assert.notEqual(await fresh(),await fresh());
  const leaked=b.replace("G","opaque2");
  assert.equal((await review(leaked,book)).valid,false);
});

test("5,000 ledger rows fit and an additional row cannot change the persisted ledger",()=>{
  const header="date,action,currency,amount,reference\n";
  const entries=Array.from({length:5000},(_,i)=>"2026-01-01,deposit,CAD,0,r"+i);
  const full=load(header+entries.join("\n"));
  assert.equal(full.next.length,5000);
  const overflow=load(header+"2026-01-01,deposit,CAD,1,last",[],{events:full.next});
  assert.equal(overflow.valid,false);
  assert.equal(overflow.next,full.next);
});


test("statement FX is separately dated and cents reconcile without invented gains",()=>{
  const h="symbol,quantity,currency,price,date,fx,fx_date,market\n";
  const row="NA,3,USD,10.03,2026-12-21,1.35,";
  assert.equal(load(h+row+",US").valid,false);
  const [line]=valueRows(load(h+row+"2026-12-18,US").next,[]);
  assert.equal(Math.round(line.value*100),4062);
  assert.equal(line.price,10.03);
  assert.equal(line.statement.fx_date,"2026-12-18");
  assert.equal(line.basis,null);
  const [unpriced]=valueRows(load(h+"NA,3,USD,10.03,2026-12-21,,,US").next,[]);
  assert.equal(unpriced.value,null);
  assert.equal(unpriced.price,10.03);
  assert.equal(unpriced.basis,null);
});

test("transfers between accounts and a deposit never become gains",()=>{
  const entries=load("date,account,action,amount,currency\n"+[
    "2026-12-18,CELI,balance,100.10,CAD","2026-12-18,REER,balance,200.20,CAD",
    "2026-12-21,CELI,trfout,50.05,CAD","2026-12-21,REER,trfin,50.05,CAD",
    "2026-12-21,REER,deposit,25.50,CAD","2026-12-21,CELI,balance,50.05,CAD",
    "2026-12-21,REER,balance,275.75,CAD"].join("\n"));
  assert.equal(entries.valid,true);
  const p=performance(entries.items);
  assert.equal(Math.round(p.net*100),2550);
  assert.ok(Math.abs(p.gain)<.005 && Math.abs(p.twr)<1e-9);
  assert.equal(performance(entries.items.slice(0,-1)),null);
});
