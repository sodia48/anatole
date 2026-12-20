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
