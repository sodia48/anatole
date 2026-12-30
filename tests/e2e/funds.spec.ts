import { expect, test, type Page } from "@playwright/test";

async function expectNoPageOverflow(page: Page) {
  // The comparison table can scroll inside its own region.
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return root.scrollWidth - root.clientWidth;
  });
  expect(overflow).toBeLessThanOrEqual(1);
}

function result(page: Page, code: string) {
  return page.getByRole("article").filter({ has: page.getByText(code, { exact: true }) });
}

test.beforeEach(async ({ page }) => {
  // Only the ETF map uses a browser-side market feed. The mutual fund
  // directory, analysis and comparison come from the real server render.
  await page.route("**/api/v1/discovery/etfs**", (route) =>
    route.fulfill({ json: { items: [], generated_at: null, refresh_after_seconds: 60 } }),
  );
});

test("Tous les fonds ouvre le répertoire public et les séries comparables de RBF266", async ({ page }) => {
  const response = await page.goto("/etf", { waitUntil: "domcontentloaded" });
  expect(response?.ok()).toBe(true);
  expect(await response!.text()).toContain("Explorer les fonds communs");

  const types = page.getByRole("navigation", { name: "Type de fonds" });
  await expect(types.getByRole("link", { name: "Tous les fonds" })).toHaveAttribute("aria-current", "page");
  await expectNoPageOverflow(page);
  await page.getByRole("link", { name: "Toutes les séries →" }).click();
  await expect(types.getByRole("link", { name: "Fonds communs de placement" })).toHaveAttribute("aria-current", "page");

  await page.getByRole("searchbox", { name: "Fonds, série ou code" }).fill("RBF266");
  await page.getByRole("button", { name: "Appliquer", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Screener de fonds · 1", exact: true })).toBeVisible();
  const series = result(page, "RBF266");
  await expect(series).toContainText("Série A · CAD");
  await expect(series.getByText("N/D", { exact: true })).toHaveCount(2);
  const documentUrl = "https://funds.rbcgam.com/pdf/fund-facts/funds/rbf266_f.pdf";
  const documentLink = { name: /Document du fonds · RBF266 · 2026-06-30/ };
  await expect(series.getByRole("link", documentLink)).toHaveAttribute("href", documentUrl);
  await expectNoPageOverflow(page);
  await series.getByRole("link", { name: "Analyser" }).click();
  await expect(page.getByRole("heading", { name: "RBC Canadian Dividend Fund" })).toBeVisible();
  await expect(page.getByRole("link", documentLink)).toHaveAttribute("href", documentUrl);
  await expect(page.getByText(/RBC · RBF266 · Série A · CAD/)).toBeVisible();
  await page.getByRole("link", { name: "Comparer avec RBF607 · F · CAD" }).click();

  const table = page.getByRole("region", { name: "Tableau comparatif" });
  await expect(table.getByRole("columnheader")).toHaveCount(3);
  await expect(table.getByRole("row", { name: /^Série / }).getByRole("cell")).toHaveText(["A", "F"]);
  await expect(table.getByRole("row", { name: /^RFG / }).getByRole("cell")).toHaveText(["N/D", "N/D"]);
  await expect(table.getByRole("link", documentLink)).toHaveAttribute("href", documentUrl);
  await expectNoPageOverflow(page);
});

test("le comparateur bloque la sixième série et permet de retirer un fonds", async ({ page }) => {
  const selected = ["TDB900", "TDB437", "ATL500", "ATL279"];
  await page.goto("/etf?kind=mutual&view=screen&q=RBF&selected=" + selected.join(","), {
    waitUntil: "domcontentloaded",
  });
  await result(page, "RBF266").getByRole("link", { name: "+ Comparer" }).click();
  await expect(result(page, "RBF607")).toContainText("Limite de 5");
  await expect(result(page, "RBF607").getByRole("link", { name: "+ Comparer" })).toHaveCount(0);
  await expectNoPageOverflow(page);
  await page.getByRole("link", { name: "Comparer · 5/5" }).click();

  const table = page.getByRole("region", { name: "Tableau comparatif" });
  await expect(table.getByRole("columnheader")).toHaveCount(6);
  await expect(table.getByRole("link", { name: /↗$/ }).filter({ hasText: /^[A-Z]+\d+ ↗$/ }))
    .toHaveText([...selected, "RBF266"].map((code) => code + " ↗"));
  await expectNoPageOverflow(page);
  await table.getByRole("columnheader").filter({ hasText: "TDB900" }).getByRole("link", { name: "Retirer" }).click();
  await expect(page.getByRole("heading", { name: "Comparer · 4/5" })).toBeVisible();
  await expect(table.getByRole("columnheader")).toHaveCount(5);
  await expect(table.getByText("TDB900 ↗")).toHaveCount(0);
});

test("English manager filters find former Invesco series and exclude unavailable MERs", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({ language: "en" }));
  });
  await page.goto("/etf?kind=mutual&view=managers", { waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveAttribute("lang", "en-CA");
  await expect(page.getByRole("heading", { name: "Funds", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "CI →", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Managers" })).toHaveValue("CI");
  await page.getByRole("searchbox", { name: "Fund, series or code" }).fill("Invesco");
  await page.getByRole("combobox", { name: "Category" }).selectOption({ label: "Canadian equity" });
  await page.getByRole("combobox", { name: "Currency" }).selectOption("CAD");
  await page.getByRole("button", { name: "Apply", exact: true }).click();

  await expect(page.getByRole("heading", { name: "Fund screener · 2", exact: true })).toBeVisible();
  for (const code of ["AIM1553", "AIM1557"]) {
    await expect(result(page, code)).toContainText("CI AIMvest Pure Canadian Equity Fund");
    await expect(result(page, code)).toContainText(`Search for ${code} on CI’s website`);
    await expect(result(page, code).locator('a[href^="https://"]')).toHaveCount(0);
  }
  await expectNoPageOverflow(page);
  await page.getByRole("spinbutton", { name: "Maximum MER (%)" }).fill("100");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByText("No matches for these filters.")).toBeVisible();
  await expect(result(page, "AIM1553")).toHaveCount(0);
});

test("la simulation et les alertes de RBF266 restent locales, avec contexte dans l’assistant", async ({ page }) => {
  let submissions = 0;
  await page.route("**/api/v1/assistant/chat**", (route) => {
    submissions += 1;
    return route.abort();
  });
  await page.goto("/etf?kind=mutual&view=analysis&code=RBF266", { waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveAttribute("data-language", "fr");
  const simulator = page.locator("section").filter({ has: page.getByRole("heading", { name: "Impact des frais" }) });
  const field = (name: string) => simulator.getByRole("spinbutton", { name, exact: true });
  await expect(field("RFG (%)")).toHaveValue("");
  await field("Montant initial · CAD").fill("1000");
  await field("Rendement brut (%)").fill("10");
  await field("RFG (%)").fill("10");
  await field("Années (1–60)").fill("61");
  await expect(simulator.locator("output")).toHaveText("Saisissez des hypothèses valides.");
  await field("Années (1–60)").fill("2");
  // Two years of 10% growth with a 10% fee applied after each year's growth.
  await expect(simulator.locator("output strong")).toHaveText(["1 210 CAD", "980,1 CAD", "229,9 CAD"]);
  await expectNoPageOverflow(page);

  const alerts = page.locator("section").filter({ has: page.getByRole("heading", { name: "Alertes locales" }) });
  const threshold = alerts.getByRole("spinbutton", { name: "RFG (%) ≥" });
  await threshold.fill("2.5");
  await alerts.getByRole("button", { name: "Enregistrer", disabled: false }).click();
  await expect(alerts.getByText("En attente d’une valeur · 2,5")).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(threshold).toHaveValue("2.5");
  await expect(alerts.getByRole("spinbutton", { name: "VL ≥" })).toHaveValue("");
  await alerts.getByRole("button", { name: "Retirer" }).click();
  await expect(threshold).toHaveValue("");

  await page.getByRole("button", { name: "Demander à Anatole" }).click();
  const dialog = page.getByRole("dialog", { name: "Anatole Assistant" });
  await expect(dialog.getByText("Fonds · RBF266", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("textbox")).toHaveValue("");
  expect(submissions).toBe(0);
  await expectNoPageOverflow(page);
});

for (const language of ["fr","en"] as const) {
  test("Fund precision · exact thresholds and small fee impact · "+language, async ({page}, info)=>{
    const fr=language==="fr";
    const width=info.project.name==="mobile-iphone-14"?320:info.project.name==="mobile-pixel-7"?375:1440;
    await page.setViewportSize({width,height:width===1440?960:820});
    await page.addInitScript(language=>{
      localStorage.setItem("anatole.preferences.v0.4",JSON.stringify({language, theme:language==="fr"?"light":"dark"}));
    },language);
    await page.goto("/etf?kind=mutual&view=analysis&code=RBF266&lang="+language);
    const funds=page.locator("main").filter({has:page.getByRole("heading",{name:fr?"Impact des frais":"Fee impact"})});
    const block=(name:string)=>funds.locator("section").filter({has:page.getByRole("heading",{name,exact:true})});
    const sim=block(fr?"Impact des frais":"Fee impact");
    const input=(name:string)=>sim.getByRole("spinbutton",{name,exact:true});
    const fee=input(fr?"RFG (%)":"MER (%)");
    await expect(fee).toHaveValue("");
    await input(fr?"Montant initial · CAD":"Initial amount · CAD").fill("1");
    await input(fr?"Rendement brut (%)":"Gross return (%)").fill("0");
    await input(fr?"Années (1–60)":"Years (1–60)").fill("1");
    await fee.fill("0.4");
    const impact=sim.locator("details").filter({hasText:fr?"Écart cumulé":"Compounded difference"});
    await expect(impact.locator("output strong")).toHaveText(fr?"+<0,01 CAD":"+<0.01 CAD");
    await expect(impact.locator("small")).toBeHidden();
    await impact.locator("summary").click();
    await expect(impact.locator("small")).toBeVisible();
    const raw=(1-0.996).toLocaleString(fr?"fr-CA":"en-CA",{maximumSignificantDigits:21});
    await expect(impact.locator("small")).toHaveText(raw+" CAD");
    await expectNoPageOverflow(page);
    await info.attach("impact-"+language+"-"+width,{body:await page.screenshot({animations:"disabled"}),contentType:"image/png"});
    await fee.fill("0");
    await expect(impact.locator("output strong")).toHaveText("0 CAD");
    const alerts=block(fr?"Alertes locales":"Local alerts");
    const threshold=alerts.getByRole("spinbutton",{name:fr?"RFG (%) ≥":"MER (%) ≥"});
    await threshold.fill("1.23456");
    await alerts.getByRole("button",{name:fr?"Enregistrer":"Save",disabled:false,exact:true}).click();
    const saved=alerts.locator("details").filter({hasText:fr?"En attente d’une valeur":"Awaiting data"});
    await expect(saved.locator("output")).toHaveText(fr?"En attente d’une valeur · 1,23":"Awaiting data · 1.23");
    await saved.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(saved.locator("small")).toBeVisible();
    await expect(saved.locator("small")).toHaveText("1.23456");
    await expect(threshold).toHaveValue("1.23456");
    await expectNoPageOverflow(page);
    await info.attach("threshold-"+language+"-"+width,{body:await page.screenshot({animations:"disabled"}),contentType:"image/png"});
  });
}

for (const language of ["fr","en"] as const) {
  test("ETF map · exact readings by touch and keyboard · "+language, async ({page},info)=>{
    const fr=language==="fr";
    const width=info.project.name==="mobile-iphone-14"?320:info.project.name==="mobile-pixel-7"?375:1440;
    await page.setViewportSize({width,height:width===1440?960:820});
    await page.addInitScript(language=>{
      localStorage.setItem("anatole.preferences.v0.4",JSON.stringify({language,theme:language==="fr"?"light":"dark"}));
    },language);
    // Locally intercepted display fixtures. No instrument page or live feed needed.
    await page.route("**/api/v1/discovery/etfs**",route=>route.fulfill({json:{
      generated_at:null, refresh_after_seconds:120,
      items:[
        {ticker:"QAA",name:"Fixture A",sector:"Test",price:1.23456,currency:"USD",change_percent:-.004,source:"fixture",delayed:true},
        {ticker:"QBB",name:"Fixture B",sector:"Test",price:1,currency:"",change_percent:0,source:"fixture",delayed:false},
        {ticker:"QCC",name:"Fixture C",sector:"Test",price:4,currency:"CAD",change_percent:null,source:"fixture",delayed:true},
      ],
    }}));
    await page.goto("/etf?view=home&kind=etf&lang="+language);
    const entry=page.url();
    const title=fr?"Valeurs exactes de la carte":"Exact map values";
    const toggle=page.locator("main summary").filter({hasText:title});
    const list=page.getByRole("region",{name:title,exact:true});
    const label=fr?"QAA, Fixture A, -0,004%, 1,23456 USD, différé":"QAA, Fixture A, -0.004%, 1.23456 USD, delayed";
    const link=page.getByRole("link",{name:label,exact:true});
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute("href","/etf/QAA");
    await expect(link).toHaveAttribute("title",/1[.,]23456 USD/);
    await expect(link).toContainText(fr?"-<0,01%":"-<0.01%");
    await expect(link).not.toContainText(/1[.,]23456/);
    await expect(toggle).toBeVisible();
    expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(list).toBeHidden();
    if (width<800) await toggle.tap();
    else await toggle.click();
    await expect(list).toBeVisible();
    await expect(list).toContainText(label);
    await expect(list).toContainText(fr?"QBB, Fixture B, 0%, 1 devise N/D":"QBB, Fixture B, 0%, 1 currency N/A");
    await expect(list).toContainText(fr?"QCC, Fixture C, N/D, 4 CAD":"QCC, Fixture C, N/A, 4 CAD");
    expect(await list.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await expectNoPageOverflow(page);
    await list.scrollIntoViewIfNeeded();
    await info.attach("exact-map-"+language+"-"+width,{body:await page.screenshot({animations:"disabled"}),contentType:"image/png"});
    await toggle.press("Enter");
    await expect(list).toBeHidden();
    await toggle.press("Space");
    await expect(list).toBeVisible();
    await list.focus();
    await expect(list).toBeFocused();
    await page.getByLabel(fr?"Rechercher un ETF":"Search ETFs",{exact:true}).fill("QAA");
    await expect(list).toContainText(label);
    await expect(list).not.toContainText("QBB");
    await expect(list).not.toContainText("QCC");
    await expect(link).toHaveAttribute("href","/etf/QAA");
    await expect(page).toHaveURL(entry);
    await expectNoPageOverflow(page);
  });
}
