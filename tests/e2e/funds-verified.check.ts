// Synthetic data only, on a dedicated loopback FastAPI and Next pair.
import { test, expect, type Page } from "@playwright/test";

const codes = ["RBF270", "RBF266", "RBF607", "TDB900"];
const shareClasses = ["A", "A", "F", "e"];
const sourceUrl = (code:string) => code==="TDB900"
  ? "https://www.td.com/content/dam/tdam/ca/en/pdf/tdb900e-en.pdf"
  : "https://funds.rbcgam.com/pdf/fund-facts/funds/"+code.toLowerCase()+(code==="RBF270"?"_e":"_f")+".pdf";

test.beforeEach(async ({ page, baseURL }) => {
  expect(baseURL).toBe("http://127.0.0.1:3481");
  // Keep sendBeacon telemetry on the isolated side of the browser fixture.
  await page.addInitScript(() => Object.defineProperty(navigator, "sendBeacon", {value: () => false}));
  // The pages are rendered by Next on the server. No external navigation or browser API calls.
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    return url.origin === baseURL && !url.pathname.startsWith("/api/") ? route.continue() : route.abort();
  });
});

async function noOverflow(page:Page){
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth)).toBeLessThanOrEqual(1);
}

for (const lang of ["fr", "en"]) {
  test("Synthetic fee, risk, NAV and return dates agree on all four series · " + lang, async ({ page }) => {
    const fr = lang === "fr";
    const risks = fr ? ["Faible", "Moyen", "Élevé", "Moyen à élevé"] : ["Low", "Medium", "High", "Medium to high"];
    const fmt = new Intl.NumberFormat(lang+"-CA",{maximumFractionDigits:4});
    await page.addInitScript(language => {
      localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({ language }));
    }, lang);
    const base = "/etf?kind=mutual&lang="+lang;
    await page.goto(base + "&view=compare&selected=" + codes.join(","), { waitUntil: "domcontentloaded" });
    const table = page.getByRole("region", {name: fr ? "Tableau comparatif" : "Comparison table"});
    const cells = (name:string) => table.getByRole("row").filter({
      has: page.getByRole("rowheader", {name, exact:true}),
    }).getByRole("cell");
    await expect(cells(fr ? "Série" : "Series")).toHaveText(shareClasses);
    await expect(cells(fr ? "Conditions" : "Terms").first()).toContainText(fr ? "Données fictives" : "Synthetic data");
    const rows = fr ? ["VL par part","RFG","Frais de gestion","Risque publié","Rendement net publié"]
      : ["NAV per unit","MER","Management fee","Reported risk","Published net return"];
    const dates = ["07","03","04","05","06"].map(day=>"2026-08-"+day);
    const values = codes.map((_,i)=>[
      fmt.format(100*(i+1)+.1234)+" CAD",fmt.format(i+1.11)+" %",fmt.format(i+.78)+" %",risks[i],(11+i)+" %",
    ]);
    for (const [index,name] of rows.entries()) {
      await expect(cells(name)).toHaveCount(4);
      for (const [i,code] of codes.entries()) {
        const cell = cells(name).nth(i);
        await expect(cell).toContainText(values[i][index]);
        await expect(cell.locator("time")).toHaveAttribute("datetime",dates[index]);
        const source = cell.getByRole("link");
        await expect(source).toHaveAccessibleName(new RegExp(code));
        await expect(source).toHaveAttribute("href",sourceUrl(code));
      }
    }
    await noOverflow(page);
    for (const [i,code] of codes.entries()) {
      await page.goto(base + "&view=analysis&code=" + code, {waitUntil:"domcontentloaded"});
      const summary = page.locator("section").filter({has:page.getByText(new RegExp(code+" · "+(fr?"Série":"Series")+" "+shareClasses[i]+" · CAD"))}).last();
      // Only the four observed fields have their own dated source inside this section.
      const metrics=summary.locator("span").filter({has:page.locator("time")});
      await expect(metrics.locator("strong")).toHaveText(values[i].slice(0,4));
      await expect(metrics.locator("time")).toHaveText(dates.slice(0,4));
      await expect(page.getByRole("spinbutton", {name:fr?"RFG (%)":"MER (%)",exact:true})).toHaveValue(String((i+1.11).toFixed(2)));
      for (const d of dates) {
        const stamp = page.getByRole("link", {name:new RegExp(code+" · "+d)});
        await expect(stamp).toHaveAttribute("href",sourceUrl(code));
      }
      const history = page.locator("section").filter({has:page.getByRole("heading",{name:fr?"Historique et risque":"History and risk"})}).last();
      await expect(history.locator("span").filter({hasText:/^YTD/})).toContainText("-"+(i+1)+" %");
      await expect(history.locator("span").filter({hasText:fr?/^1 an/:/^1y/})).toContainText(values[i][4]);
      if(code==="TDB900")await expect(history.getByRole("slider")).toHaveCount(0);
      await noOverflow(page);
    }
  });
}

test("Synthetic annual returns compound once and remain separate from NAV", async ({page})=>{
  await page.goto("/etf?kind=mutual&view=analysis&code=RBF270&window=max");
  const nav=page.getByRole("figure").filter({has:page.getByRole("img",{name:"VL hors distributions"})});
  const annual=page.getByRole("figure").filter({has:page.getByRole("img",{name:/Années civiles/})});
  await nav.getByRole("spinbutton").fill("1000");
  await expect(nav.locator("output strong")).toHaveText(["1 001,23 CAD"]);
  await annual.getByRole("spinbutton").fill("1000");
  await expect(annual.locator("output strong")).toHaveText(["990 CAD", "1 000 CAD", "1 102,5 CAD"]);
  await annual.getByRole("slider").press("ArrowLeft");
  await expect(annual.locator("output strong")).toHaveText(["1 100 CAD", "1 000 CAD", "1 050 CAD"]);
  await expect(nav.locator("output strong")).toHaveText(["1 001,23 CAD"]);
  await noOverflow(page);
});

for (const lang of ["fr","en"]) {
  test("Coverage by currency and rights without any default figures · " + lang, async ({page}) => {
    const fr = lang === "fr";
    await page.addInitScript(language => {
      localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({ language }));
    }, lang);
    const base = "/etf?kind=mutual&lang="+lang;
    const response = await page.goto(base, { waitUntil: "domcontentloaded" });
    expect(response?.headers()["cache-control"]).toContain("no-store");
    const summary = page.locator("summary:visible").filter({hasText:fr?"Couverture des données":"Data coverage"});
    await expect(summary).toHaveCount(1);
    await summary.click();
    const panel = page.locator("details").filter({has:summary});
    const usd = panel.locator("table").filter({hasText:"USD"});
    await expect(usd).toContainText("USD · 3");
    await expect(usd.locator("td").first()).toHaveCSS("font-size", "14px");
    // The app shell clips overflow. Check the actual panel, not only the document.
    expect(await panel.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await expect(usd.locator("tbody tr").first()).toContainText("3 / 3");
    await expect(panel.locator("table").filter({hasText:"CAD"})).toContainText("CAD · 119");
    await noOverflow(page);
    await page.goto(base+"&view=analysis&code=RBF587",{waitUntil:"domcontentloaded"});
    await expect(page.getByText(fr?"Diffusion en attente d’autorisation":"Redistribution pending approval",{exact:false}).first()).toBeVisible();
    await expect(page.getByRole("spinbutton",{name:fr?"RFG (%)":"MER (%)",exact:true})).toHaveValue("");
    await noOverflow(page);
  });
}
