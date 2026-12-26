import type {Book,Row} from "./model";
const flows:Row[]=[
  ["R1","04","in","10000"],["D1","04","out","14000"],
  ["R2","11","in","7000"],["D2","11","out","16000"],
  ["R3","18","in","4000"],["D3","18","out","15000"],["P8","18","out","8000"],
  ["R4","25","in","20000"],["D4","25","out","10000"],
].map(([id,date,direction,amount])=>({type:"flow",id,date:"2027-01-"+date,direction,amount,memo:"Plan · A"}));
const shifts:Row[]=["low","mid","high"].flatMap(plan=>(plan==="low"?["R2"]:["R2","P8"]).map(target=>({
  type:"scenario",id:plan+target,kind:"move",plan,target,date:"2027-01-25",memo:target+" → 25/01",
})));
export const demo:Book={version:1,demo:true,rows:[
  {type:"profile",id:"profile",name:"Atelier Boréal · 01",province:"QC",naics:"311",legal:"T2",staff:"14",goal:"cash",currency:"CAD",resolution:"week",opening:"32000",floor:"0",openingDate:"2027-01-04",through:"2027-02-28"},
  {type:"period",id:"FY24",from:"2024-01-01",to:"2024-12-31",source:"Démo / Demo",revenue:"1000000",cost:"600000",expenses:"250000",net:"100000",assets:"500000",liabilities:"300000",equity:"200000",ca:"225000",cl:"150000",inv:"50000",debt:"100000",interest:"5000"},
  {type:"partner",id:"P1",name:"Nord · 01",roles:"supplier,customer",need:"Lot A",dated:"2027-01-05",source:"A-21",action:"QA · LOT A",owner:"AB",follow:"2027-01-15",state:"open"},
  {type:"order",id:"O3",partner:"P1",sku:"AX-12",direction:"in",quantity:"100",unit:"u",date:"2026-12-18",expected:"2027-01-11",shipped:"60",received:"60",rejected:"0",delivered:"2027-01-08",amount:"10000",invoice:"I3",paid:"3000",due:"2027-01-18",stock:"18",demand:"5",lead:"7"},
  ...flows,...shifts,
  {type:"scenario",id:"L1",plan:"high",kind:"credit",date:"2027-01-18",asked:"20000",approved:"12000",amount:"6000",memo:"L1 · 6 000 CAD"},
]};
export const template=["type;id;field;value",...demo.rows.filter(x=>["profile","period","flow"].includes(x.type)).slice(0,4)
  .flatMap(x=>Object.entries(x).filter(([key])=>key!=="id"&&key!=="type"&&key!=="through").map(([k,v])=>[x.type,x.id,k,v].join(";")))].join("\r\n");
