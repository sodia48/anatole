// Static, opt-in example only. No link to an account or a live connection.
import { type Book } from "./model";
import { add, emptyPlan } from "./engine";
import { goal, task, person, week } from "./defaults";

export function executiveExample() {
  const date = "2027-01-11", friday = add(date, 4);
  const plan = emptyPlan(date);
  plan.goals.push({
    ...goal("G1"), title:"salesTitle", indicator:"salesMetric", criteria:"salesCriteria",
    owner:"Alex", from:"2026-11-30", horizon:"2027-01-31", baseline:0, target:10000000,
    actual:9200000, measured:"2026-12-31", source:"DEMO-S1-S4",
  });
  plan.people.push({...person("PA","Alex",["CRM"]), weeks:[week(date,12)]});
  for (const [i,title] of ["crmTask","meeting","quality"].entries()) {
    plan.jobs.push({...task("M"+i,"G1",date,friday), title, must:["CRM"], effort:200,
      result:"resultM1", contribution:"salesTitle",
      ...(i===0 ? {status:"done" as const, person:"PA", proof:"DEMO-M0", finished:date} : {})});
  }
  plan.audit = ["offer","accept","start","finish"].map(action=>({date,action,subject:"M0",actor:"PA"}));
  const book: Book = {version:2,format:"anatole-pme",demo:true,rows:[
    {type:"profile",id:"profile",name:"Studio Ardoise",currency:"CAD",province:"QC",
      openingDate:date,through:friday,opening:"3000",floor:"1000",resolution:"day"},
    {type:"flow",id:"D1",date,amount:"4500",memo:"Paie / Payroll",direction:"out",status:"forecast"},
    {type:"partner",id:"R",roles:"customer",name:"Orbe"},
    {type:"partner",id:"A",roles:"prospect",name:"Atlas"},
    {type:"partner",id:"N",roles:"prospect",name:"Nordik"},
    {type:"deal",id:"Q",name:"OR-10",partner:"R",currency:"CAD",stage:"won",amount:"10000",closed:"2027-01-08"},
    {type:"order",id:"O",direction:"out",partner:"R",offer:"Q",sku:"OR-6",quantity:"1",unit:"u",
      date:"2027-01-08",invoice:"OR-F6",amount:"6000",paid:"2000",due:friday},
    {type:"deal",id:"L",name:"AT-50",stage:"lead",partner:"A",currency:"CAD",amount:"50000",
      follow:date,action:"Valider le besoin",owner:"Alex"},
    {type:"deal",id:"T",name:"OR-30",stage:"talk",partner:"R",currency:"CAD",amount:"30000"},
    {type:"deal",id:"D",name:"NO-40",stage:"quote",partner:"N",currency:"CAD",amount:"40000",
      follow:add(date,1),action:"Relancer le devis",owner:"Sam"},
  ]};
  // Four explicitly dated, non-overlapping weekly statements, independent of the cash book.
  for (const [i,revenue] of [18000,21000,24000,29000].entries()) {
    const id = "S"+(i+1);
    book.rows.push({type:"period",id,source:"DEMO-"+id,status:"final",
      from:add("2026-12-04",i*7),to:add("2026-12-10",i*7),revenue:String(revenue),
      cost:String([12000,14000,16000,20560][i]),expenses:"4500"});
  }
  return {book,plan};
}
