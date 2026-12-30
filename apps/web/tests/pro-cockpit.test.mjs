import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../lib/workspace-sync.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
});

function localBrowser() {
  const api={};
  const cache=new Map();
  const localStorage={
    setItem: (key,value)=>cache.set(key,value),
    getItem: key=>cache.get(key)??null,
    removeItem: key=>cache.delete(key),
  };
  new Function("window","exports",outputText)({localStorage,dispatchEvent(){}},api);
  return {api,localStorage};
}

test("personal notes and selected layouts cannot be merged across anonymous and account sessions",()=>{
  const {api,localStorage}=localBrowser();
  const anonymous={active:0,layouts:{},notes:{RY:{note:"Guest only"}},updated:200};
  const owner={active:3,layouts:{},notes:{RY:{note:"Private"}},updated:100};
  localStorage.setItem(api.cockpitKey(),JSON.stringify(anonymous));
  const remote=api.emptyWorkspace();
  remote.pro_cockpit=owner;
  const synced=api.mergeWorkspace(remote,api.readLocalWorkspace("A"));
  assert.deepEqual(synced.pro_cockpit,owner);
  api.writeLocalWorkspace(synced,"A");
  assert.deepEqual(api.readLocalWorkspace().data.pro_cockpit,anonymous);
  assert.deepEqual(api.readLocalWorkspace("A").data.pro_cockpit,owner);
  assert.equal(api.readLocalWorkspace("B").data.pro_cockpit,null);
  assert.equal(api.mergeWorkspace(api.emptyWorkspace(),api.readLocalWorkspace("B")).pro_cockpit,null);
});

test("newer dashboard changes survive stale remote payloads and older schemas",()=>{
  const {api,localStorage}=localBrowser();
  const workspace={active:8,layouts:{8:{template:0,name:"Research",widgets:["watch"],half:[]}},notes:{},updated:30};
  localStorage.setItem(api.cockpitKey("user"),JSON.stringify(workspace));
  const local=api.readLocalWorkspace("user");
  const remote=api.emptyWorkspace();
  delete remote.pro_cockpit;
  assert.deepEqual(api.mergeWorkspace(remote,local).pro_cockpit,workspace);
  remote.pro_cockpit={...workspace,updated:31,active:0};
  assert.equal(api.mergeWorkspace(remote,local).pro_cockpit.active,0);
});

test("notes are committed synchronously before reload, separately for guest and each account",()=>{
  const {api,localStorage}=localBrowser();
  const note={label:"Banques",note:"Suivre la publication",color:"#397aca"};
  const guest=api.cockpitKey();
  const keyA=api.cockpitKey("A");
  const keyB=api.cockpitKey("B");
  api.saveLocalCockpit(guest,{notes:{RY:note}});
  const prefs=api.parseCockpit(localStorage.getItem(guest));
  assert.deepEqual(prefs.notes.RY,note);
  assert.deepEqual(api.readLocalWorkspace().data.pro_cockpit,prefs);
  api.saveLocalCockpit(keyA,{notes:{RY:{...note,label:"Compte A"}}});
  api.saveLocalCockpit(keyB,{notes:{RY:{...note,label:"Compte B"}}});
  api.saveLocalCockpit(keyA,{notes:{NA:note}});
  assert.deepEqual(api.readLocalWorkspace("A").data.pro_cockpit.notes,{RY:{...note,label:"Compte A"},NA:note});
  assert.deepEqual(api.readLocalWorkspace("B").data.pro_cockpit.notes,{RY:{...note,label:"Compte B"}});
  assert.deepEqual(api.readLocalWorkspace().data.pro_cockpit,prefs);
});

test("an older workspace response cannot overwrite new edits, even in the same millisecond",()=>{
  const {api,localStorage}=localBrowser();
  const key=api.cockpitKey("A");
  const pending=api.emptyWorkspace();
  pending.pro_cockpit={active:1,layouts:{},notes:{},updated:Date.now()+5000};
  api.writeLocalWorkspace(pending,"A");
  const note={label:"Énergie",note:"Rapport annuel",color:"#247121"};
  api.saveLocalCockpit(key,{notes:{ENB:note}});
  const stored=api.parseCockpit(localStorage.getItem(key));
  assert.ok(stored.updated>pending.pro_cockpit.updated);
  api.writeLocalWorkspace(pending,"A");
  assert.deepEqual(api.readLocalWorkspace("A").data.pro_cockpit,stored);
  assert.deepEqual(stored.notes.ENB,note);
  assert.equal(stored.active,1);
});

test("Portfolio ownership, account and exchange survive reload and sync without truncation",()=>{
  for(const count of [11,30,31,100]){
    const {api,localStorage}=localBrowser();
    const rows=Array.from({length:count},(_,i)=>({
      account:i===1?"RRSP":"TFSA",symbol:i<3?"ABC":"P"+i,quantity:1,
      average_cost:80,market:i===2?"US":"CA",statement:{currency:"CAD",price:100}
    }));
    api.switchPortfolio("A");
    const data={...api.emptyWorkspace(),portfolio:rows};
    api.writeLocalWorkspace(data,"A");
    const snapshot=api.readLocalWorkspace("A");
    assert.deepEqual(snapshot.data.portfolio,rows);
    assert.equal(api.mergeWorkspace(data,snapshot).portfolio.length,count);
    assert.equal(snapshot.data.portfolio.reduce((s,x)=>s+x.statement.price*x.quantity,0),count*100);
    assert.equal(api.readLocalWorkspace("B").data.portfolio.length,0);
    api.switchPortfolio();
    assert.equal(api.readLocalWorkspace().data.portfolio.length,0);
    api.switchPortfolio("B");
    api.writeLocalWorkspace(data,"A");
    assert.equal(api.readLocalWorkspace("B").data.portfolio.length,0);
    api.switchPortfolio("A");
    assert.deepEqual(JSON.parse(localStorage.getItem("anatole:portfolio:v1")),rows);
    if(count===100){
      const extra={...rows[0],symbol:"MORE"};
      assert.throws(()=>api.writeLocalWorkspace({...data,portfolio:[...rows,extra]},"A"),RangeError);
      assert.equal(api.readLocalWorkspace("A").data.portfolio.length,100);
    }
  }
});

const holdingsKey="anatole:portfolio:v1";
const ownerKey="anatole:portfolio:owner";
const focusFields = [
  ["focus_layouts", "anatole:focus-layouts:v1"],
  ["focus_scripts", "anatole:focus-scripts:v1"],
  ["alerts", "anatole:alerts:v1"],
  ["terminal_presets", "anatole:terminal-presets:v1"],
];

for (const [field,key] of focusFields) {
  test(`Editing ${field} writes just its own key, even when an unscoped read hides positions`,()=>{
    const {api,localStorage:store}=localBrowser();
    api.switchPortfolio("A");
    const portfolio=[{symbol:"AAA",market:"CA",quantity:1.234567,average_cost:21.98765,account:"Fixture"}];
    api.writeLocalWorkspace({...api.emptyWorkspace(),portfolio},"A");
    const notes={active:0,layouts:{},notes:{AAA:{note:"Preserve"}},updated:5};
    for (const owner of [undefined,"A","B"]) store.setItem(api.cockpitKey(owner),JSON.stringify(notes));
    assert.deepEqual(api.readLocalWorkspace().data.portfolio,[]);
    const raw=store.getItem(holdingsKey);
    const writes=[];
    const set=store.setItem;
    store.setItem=(k,v)=>{writes.push(k);set(k,v);};
    store.removeItem=k=>assert.fail("unexpected deletion: "+k);
    const rows=[{id:"fixture"}];
    assert.equal(api.saveWorkspaceField("A",field,rows),true);
    assert.deepEqual(writes,[key]);
    assert.deepEqual(JSON.parse(store.getItem(key)),rows);
    assert.equal(store.getItem(holdingsKey),raw);
    assert.deepEqual(api.readLocalWorkspace("A").data.portfolio,portfolio);
    for (const owner of [undefined,"A","B"]) assert.deepEqual(api.readLocalWorkspace(owner).data.pro_cockpit,notes);
    assert.equal(api.saveWorkspaceField("B",field,[]),false);
    assert.equal(api.saveWorkspaceField(undefined,field,[]),false);
    assert.deepEqual(writes,[key]);
  });
}

test("Focus and Terminal reject stale owners and unexpected fields without claiming guest data",()=>{
  const {api,localStorage:store}=localBrowser();
  store.setItem(holdingsKey,"unclaimed");
  assert.equal(api.saveWorkspaceField("A","alerts",[]),false);
  for(const field of ["portfolio","pro_cockpit","preferences","constructor","__proto__"]) {
    assert.equal(api.saveWorkspaceField(undefined,field,[]),false);
  }
  assert.equal(api.saveWorkspaceField(undefined,"alerts",null),false);
  assert.equal(store.getItem(ownerKey),null);
  assert.equal(store.getItem(holdingsKey),"unclaimed");
  assert.equal(store.getItem("anatole:alerts:v1"),null);
  for (const [field,key] of focusFields) {
    const rows=Array.from({length:51},(_,i)=>({id:String(i)}));
    assert.equal(api.saveWorkspaceField(undefined,field,rows),true);
    assert.deepEqual(JSON.parse(store.getItem(key)),rows.slice(0,field==="alerts"?50:10));
    assert.equal(store.getItem(holdingsKey),"unclaimed");
  }
  store.setItem(ownerKey,"B");
  assert.equal(api.saveWorkspaceField("A","alerts",[]),false);
  assert.equal(store.getItem(ownerKey),"B");
  assert.equal(store.getItem(holdingsKey),"unclaimed");
});
