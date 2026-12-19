import { expect, test } from "@playwright/test";

test("Wealthsimple distingue les mandats et les trois ETF sans attribuer de code au service", async ({ page }) => {
  await page.goto("/etf?view=managers", {waitUntil:"domcontentloaded"});
  const managed = page.locator("section").filter({has:page.getByRole("heading",{name:"Portefeuilles gérés · Wealthsimple"})}).last();
  await expect(managed.getByRole("article")).toHaveCount(3);
  const classic = managed.getByRole("article").filter({hasText:"Classique"});
  await classic.locator("summary").click();
  await expect(classic.getByText("Gestion du compte")).toBeVisible();
  await expect(classic.getByText("RFG sous-jacent")).toBeVisible();
  await expect(classic.getByRole("link", {name:/Frais/})).toHaveAttribute("href",/^https:\/\/help\.wealthsimple\.com\/hc\/fr-ca\//);
  await expect(managed.getByText("+ Comparer")).toHaveCount(0);
  await page.goto("/etf?view=screen&kind=etf&q=Wealthsimple");
  for(const ticker of ["WSRI","WSRD","WSHR"]) {
    await expect(page.getByRole("article").filter({hasText:ticker}).getByRole("link", {name:/Fiche ETF/})).toHaveAttribute("href","/etf/"+ticker);
  }
});

test("Historique documentaire sans VL inventée, neuf périodes et état non comparable", async ({page}) => {
  await page.goto("/etf?kind=mutual&view=compare&selected=RBF266,RBF607");
  const periods=page.getByRole("combobox",{name:"Période",exact:true});
  await expect(periods.locator("option")).toHaveCount(9);
  await expect(periods).toHaveValue("1y");
  await periods.selectOption("max");
  await page.getByRole("button",{name:"Appliquer",exact:true}).click();
  await expect(page).toHaveURL(/window=max/);
  await expect(page.getByText(/Fiches documentaires uniquement/)).toBeVisible();
  await expect(page.getByText(/Pas d’historique comparable/)).toBeVisible();
  await expect(page.getByRole("slider")).toHaveCount(0);
  await expect(page.getByRole("row",{name:/^RFG /}).getByRole("cell")).toHaveText(["N/D","N/D"]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth)).toBeLessThanOrEqual(1);
});

for(const lang of ["fr","en"]) {
  test("Banque du Canada · source et horaire de Toronto · "+lang, async ({page})=>{
    const fr=lang==="fr";
    await page.addInitScript(language=>localStorage.setItem("anatole.preferences.v0.4",JSON.stringify({language})),lang);
    const title=fr?"Annonce du taux directeur":"Interest rate announcement";
    const source="Banque du Canada — événements";
    const url=fr?"https://www.banqueducanada.ca/medias/evenements-a-venir/":"https://www.bankofcanada.ca/press/upcoming-events/";
    await page.route("**/api/v1/discovery/calendar?lang=*",route=>route.fulfill({json:{
      generated_at:"2026-12-19T15:00:00Z",refresh_after_seconds:900,
      source_statuses:[
        {source:"Statistique Canada",status:"ok",detail:"96 événements"},
        {source,status:fr?"stale":"unavailable",detail:"HTTP 403",last_success_at:"2026-12-18T15:00:00Z",source_url:url}],
      events:fr?[{id:"boc",title,source:"Banque du Canada",importance:"Haute",description:null,
        category:"Économie",country:"Canada",currency:"CAD",starts_at:"2027-01-27T14:45:00Z",regions:["CA"],url}]:[],
    }}));
    await page.goto("/calendrier");
    await expect(page.locator("html")).toHaveAttribute("lang",lang+"-CA");
    const grid=page.locator(".source-status-grid");
    const bank=grid.locator("article").filter({hasText:fr?"Banque du Canada":"Bank of Canada"});
    await expect(bank).toContainText(fr?"Dernières données conservées":"Unavailable");
    await expect(bank).toContainText(fr?"Mis à jour":"Updated");
    await expect(grid).not.toContainText("403");
    await expect(grid).toContainText(fr?"Statistique Canada":"Statistics Canada");
    await expect(bank.getByRole("link")).toHaveAttribute("href",url);
    if(fr) {
      const event=page.locator(".calendar-event").filter({hasText:title});
      const search=page.locator(".filter-search input");
      await search.fill("Statistique Canada");
      await expect(event).toHaveCount(0);
      await search.fill("Banque du Canada");
      await expect(event.locator("time")).toHaveText(/9\D+45/);
    }
  });
}
