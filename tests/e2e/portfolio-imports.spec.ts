import { expect, test, type Page } from "@playwright/test";

const holdings = "anatole:portfolio:v1";
const aliases = "anatole:portfolio:aliases:v1:";
const header = "account,symbol,market,quantity,price,currency,type,date\n";
const first = "SYNTHETIC-111,LIQ,CA,10,1,CAD,cash,2026-02-28";
const second = "SYNTHETIC-222,LAN,CA,2,50,CAD,bond,2026-02-28";

async function start(page: Page, language: string) {
  await page.addInitScript(lang => {
    localStorage.setItem("anatole.appearance-choice.v1","1");
    localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({language:lang}));
  }, language);
  await page.route("**/api/account/me**", route => route.fulfill({status:401,json:{}}));
  await page.route("**/api/anatole/**", route => route.fulfill({status:503,json:{}}));
  await page.goto("/portefeuille");
  const open = page.locator("[data-pf=intro]:visible");
  await expect(open).toHaveCount(1);
  const dialog = page.locator("#pf dialog[open]");
  async function file(csv: string, replace = false) {
    await open.click();
    await dialog.locator("select[name=replace]").selectOption(replace ? "1" : "0");
    await dialog.locator("input[type=file]").setInputFiles({
      name:"local.csv",mimeType:"text/csv",buffer:Buffer.from(csv),
    });
  }
  return {
    dialog, file, apply:dialog.locator("[data-pf=apply]"),
    saved:() => page.evaluate(key => JSON.parse(localStorage.getItem(key) || "[]"), holdings),
    stored:() => page.evaluate(keys => keys.map(k=>localStorage.getItem(k)), [holdings, aliases]),
  };
}

test("FR · account links survive reorder and reload, replacement is scoped and reversible", async ({page}) => {
  const quotes:string[]=[];
  page.on("request", r => { if(r.url().includes("/workspace/portfolio") && r.method()==="POST") quotes.push(r.url()); });
  const {dialog,file,apply,saved,stored}=await start(page,"fr");
  await file(header+first+"\n"+second);
  const links=dialog.locator(".pf-check select");
  await expect(links).toHaveCount(2);
  await expect(apply).toHaveCount(0);
  await links.first().selectOption("+");
  await expect(dialog.locator(".pf-check tbody tr")).toHaveCount(1);
  await links.last().selectOption("+");
  await apply.click();
  const before=await stored();
  const [a,b]=await saved();
  expect(a.account).not.toBe(b.account);
  expect(JSON.stringify(before)).not.toContain("SYNTHETIC");
  expect(a.statement.cost_known).toBe(false);
  await page.reload();
  await file(header+second+"\n"+first,true);
  await expect(links).toHaveCount(0);
  await expect(dialog.locator(".pf-check table").last().locator("tbody tr").first()).toContainText(b.account);
  await dialog.locator("[data-pf=cancel]").click();
  expect(await stored()).toEqual(before);
  await file(header+second.replace(",2,50",",3,50"),true);
  await expect(dialog.locator(".pf-check details")).toContainText("Lignes remplacées");
  await expect(dialog.locator(".pf-check details")).not.toContainText(a.account);
  await expect(dialog.locator(".pf-check details")).toContainText(b.account);
  expect(await dialog.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
  await expect(apply).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await apply.click();
  expect(await saved()).toEqual([a,{...b,quantity:3}]);
  await page.locator("[data-pf=undo]").click();
  expect(await stored()).toEqual(before);
  expect(quotes).toHaveLength(0);
});

test("EN · market conflicts, decimal choice and rollback on quota errors", async ({page}) => {
  const {dialog,file,apply,stored}=await start(page,"en");
  const before=await stored();
  await file(header+first.replace("SYNTHETIC-111,LIQ,CA","CELI,ABC.TO,US"));
  await expect(dialog.locator(".pf-check")).toContainText("Listing and exchange conflict");
  await expect(apply).toHaveCount(0);
  await dialog.locator("[data-pf=cancel]").click();
  await file(header+first.replace(",10,",',"1,234",'));
  await dialog.locator(".pf-check select").selectOption("+");
  await expect(dialog.locator(".pf-check")).toContainText("Ambiguous or invalid number");
  await dialog.locator("select[name=decimal]").selectOption(".");
  await expect(dialog.locator(".pf-check tbody")).toContainText("1,234");
  await page.evaluate(key=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){
      if(k===key)throw new DOMException("Full","QuotaExceededError");
      set.call(this,k,v);
    };
  },holdings);
  await apply.click();
  await expect(dialog.locator(".pf-check")).toContainText("Previous data retained");
  expect(await stored()).toEqual(before);
});

test("stale preview cannot write positions or mappings into a different owner's workspace", async ({page}) => {
  const {dialog,file,apply,stored}=await start(page,"en");
  const before=await stored();
  await file(header+first);
  await dialog.locator(".pf-check select").selectOption("+");
  await expect(apply).toBeVisible();
  await page.evaluate(()=>localStorage.setItem("anatole:portfolio:owner","other-local-fixture"));
  await apply.click();
  await expect(dialog.locator(".pf-check")).toContainText("Previous data retained");
  expect(await stored()).toEqual(before);
  expect(await page.evaluate(k=>localStorage.getItem(k+"other-local-fixture"),aliases)).toBeNull();
});

test("the holdings and activity flows share an alias and keep statement-only data local", async ({page}) => {
  const sent:string[]=[];
  page.on("request", request=>{ if(request.method()==="POST")sent.push(request.postData()||""); });
  const {dialog,file,apply,saved,stored}=await start(page,"fr");
  await file(header+first);
  await dialog.locator(".pf-check select").selectOption("+");
  await apply.click();
  const [row]=await saved();
  const tx="account,date,action,amount,currency,reference\nSYNTHETIC-111,2026-02-28,deposit,10,CAD,ref-dep";
  await file(tx);
  await expect(dialog.locator(".pf-check tbody")).toContainText(row.account);
  await apply.click();
  const ledger=()=>page.evaluate(()=>localStorage.getItem("anatole:portfolio:ledger:v1:"));
  const previous=await ledger();
  expect(JSON.parse(previous!)[0]).toMatchObject({account:row.account,amount:10});
  await file(tx.replace(",10,",",20,"),true);
  await expect(apply).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await apply.click();
  expect(JSON.parse((await ledger())!)[0].amount).toBe(20);
  expect(await saved()).toEqual([row]);
  await page.locator("[data-pf=undo]").click();
  expect(await ledger()).toBe(previous);
  expect(JSON.stringify([await stored(),previous,sent])).not.toContain("SYNTHETIC");
  expect(sent.join("")).not.toContain("ref-dep");
});
