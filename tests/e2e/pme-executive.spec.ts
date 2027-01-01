import { expect, test } from "@playwright/test";

test("PME | a delayed session cannot replace an editor, the scenario never posts a receipt", async ({page,baseURL}) => {
  const errors:string[] = [];
  const sent:string[] = [];
  page.on("pageerror", e=>errors.push(e.message));
  let restore!:()=>void, sync!:()=>void;
  const identity = new Promise<void>(resolve=>{restore=resolve});
  const workspace = new Promise<void>(resolve=>{sync=resolve});
  let owner="A";
  await page.context().route("**/*", async route=>{
    const req=route.request(), url=new URL(req.url());
    if(url.origin !== new URL(baseURL!).origin) {
      sent.push(url.hostname);
      return route.abort();
    }
    if(!url.pathname.startsWith("/api/")) return route.continue();
    if (/Ardoise|DRAFT_A|OR-F6/.test(req.url()+(req.postData()||""))) sent.push(url.pathname);
    if(url.pathname==="/api/account/me"){
      await identity;
      return route.fulfill({json:{user:{id:owner,email:owner+"@example.invalid",display_name:null,
        created_at:"2027-01-11T12:00:00Z",last_login_at:null},workspace_revision:0,workspace_updated_at:null}});
    }
    if(url.pathname==="/api/account/workspace"){
      await workspace;
      return route.fulfill({json:{revision:0,data:{},updated_at:null}});
    }
    return route.fulfill({json:{}});
  });
  const request=page.waitForRequest(r=>r.url().endsWith("/api/account/me"));
  await page.goto("/pme");
  await request;
  const root=page.getByTestId("pme");
  const start=root.getByRole("button",{name:"Faire le point",exact:true});
  await expect(page.getByText("Ouverture de l’espace PME…",{exact:true})).toBeVisible();
  await expect(root).toHaveCount(0);
  const pending=page.waitForRequest(r=>r.url().endsWith("/api/account/workspace"));
  restore();
  await pending;
  await start.click();
  const input=root.locator('input[name="name"]');
  await input.fill("DRAFT_A");
  const restored=page.waitForResponse(r=>r.url().endsWith("/api/account/workspace"));
  sync();
  await restored;
  await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  await expect(input).toHaveValue("DRAFT_A");
  owner="B";
  await page.reload();
  await start.click();
  await expect(input).toHaveValue("");
  await root.getByRole("button",{name:"Annuler",exact:true}).click();
  await root.getByRole("button",{name:"Découvrir le cockpit fictif"}).click();
  await expect(root.locator(".desk-intro")).toContainText(/cas fictif/i);
  const dashboard = root.locator(".px");
  await expect(dashboard.locator(".px-kpi strong").last()).toHaveText(/-1[\s]500 CAD/);
  await dashboard.locator(".px-tasks button").first().click();
  await expect(dashboard.locator(".px-line em")).toHaveText(["3 000","2 500","2 500","2 500","2 500","2 500"]);
  await expect(dashboard.getByRole("status")).toContainText("Aucun mouvement enregistré");
  await dashboard.locator(".px-tasks button").last().click();
  await expect(dashboard.locator(".px-plot[data-invoice=false] b")).toHaveText(["10 000","6 000","2 000","4 000"]);
  await expect(dashboard.locator(".px-plot[data-invoice=true] b")).toHaveText(["0","0","0","0","4 000"]);
  await dashboard.locator(".px-tasks button").first().click();
  await expect(root.locator(".desk-intro h1")).toContainText("Atlas");
  expect(sent).toEqual([]);
  expect(errors).toEqual([]);
});
