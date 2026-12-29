import { expect, test } from "@playwright/test";

const route = "/marches-prives/archives";

for (const language of ["fr", "en"] as const) {
  test(`Yukon report editions · ${language}`, async ({ page }, info) => {
    const fr = language === "fr";
    const width = info.project.name === "mobile-iphone-14" ? 320 :
      info.project.name === "mobile-pixel-7" ? 375 : 1440;
    await page.setViewportSize({width, height: width === 1440 ? 960 : 820});
    await page.addInitScript(language => {
      localStorage.setItem("anatole.appearance-choice.v1", "1");
      localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({
        language, theme: language === "fr" ? "light" : "dark", density: "comfortable",
        decimals: 2, defaultRange: "1y", defaultUniverse: "tsx60",
      }));
    }, language);
    test.setTimeout(125_000);
    await expect.poll(async () => {
      const r = await page.request.get("/api/anatole/api/v1/private-markets/archives?collection=reports");
      expect(r.headers()["cache-control"]).toContain("no-store");
      return r.status();
    }, { timeout:75_000, intervals:[2000,5000,10000] }).toBe(200);
    await page.goto(route);
    const view = page.locator(`main section.pm-records[lang=${language}]:visible`);
    const reports = view.getByRole("link", {name:fr ? "Rapports" : "Reports", exact:true});
    await expect(view).toHaveCount(1);
    await expect(view).toContainText("6 documents");
    const q = view.locator("input[type=search]");
    const selection = view.locator("select[name=year]");
    await q.fill("St Amant");
    await selection.selectOption("2005");
    if (width < 400) {
      await reports.scrollIntoViewIfNeeded();
      expect(await reports.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.height >= 44 && [r.left + 6, r.left + r.width / 2, r.right - 6].every(x =>
          el.contains(document.elementFromPoint(x, r.top + r.height / 2)));
      })).toBe(true);
      await reports.tap();
    }
    else await reports.press("Enter");
    await expect(page).toHaveURL(/archives\?collection=reports$/);
    await expect(reports).toHaveAttribute("aria-current", "page");
    await expect(view).toContainText(fr ? "2 rapports" : "2 reports");
    await expect(q).toHaveValue("");
    await expect(selection).toHaveValue("");
    await expect(view.locator("article")).toHaveCount(2);
    const minto = view.locator("article").filter({hasText:"Minto"});
    const alexco = view.locator("article").filter({hasText:"Alexco"});
    await expect(minto).toContainText("Pembridge Resources");
    await expect(minto).toContainText("Capstone Mining Corp.");
    await expect(alexco).toContainText("Hecla Mining Company");
    await expect(minto.locator("time")).toHaveText(fr ? ["octobre 2019", "juin 2019"] : ["October 2019", "June 2019"]);
    await expect(alexco.locator("time")).toHaveText(fr ? ["octobre 2022", "juillet 2022", "septembre 2022"] :
      ["October 2022", "July 2022", "September 2022"]);
    await expect(view.locator("time[datetime='2022-09-07'], time[datetime='2019-06-01']")).toHaveCount(0);
    await expect(view.locator("footer")).toContainText("Contains information licensed under the Open Government Licence");
    for (const card of [minto, alexco]) {
      await expect(card).toContainText(fr ? "statut boursier N/D" : "listing status N/A");
      await expect(card.getByRole("link")).toHaveAttribute("href", /^https:\/\/open\.yukon\.ca\/information\/.+\.pdf$/);
    }
    await expect(minto.getByRole("link")).toHaveAttribute("href", fr ? /-fr_0\.pdf$/ : /economic-update\.pdf$/);
    expect(await view.evaluate(node => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1 &&
      [...node.querySelectorAll<HTMLElement>("article, h1, h2, nav, input:not([type=hidden]), footer")].every(el =>
        el.scrollWidth <= el.clientWidth + 2))).toBe(true);
    await info.attach(`report-editions-${language}-${width}`, {body:await page.screenshot(), contentType:"image/png"});
    const year = view.getByRole("combobox", {name:fr ? "Année d’édition" : "Edition year"});
    await year.selectOption("2019");
    await view.getByRole("button", {name:fr ? "Rechercher" : "Search", exact:true}).click();
    await expect(page).toHaveURL(url => url.searchParams.get("collection") === "reports" && url.searchParams.get("year") === "2019");
    await expect(minto).toBeVisible();
    await expect(alexco).toHaveCount(0);
    await expect(year).toHaveValue("2019");
    await view.getByRole("link", {name:fr ? "Effacer les filtres" : "Clear filters"}).click();
    await expect(view.locator("article")).toHaveCount(2);
    await expect(year).toHaveValue("");
    await q.fill("Keno");
    await year.selectOption("2022");
    await view.getByRole("link", {name:fr ? "Acquisitions conclues" : "Closed acquisitions"}).click();
    await expect(page).toHaveURL(/archives\?collection=acquisitions$/);
    await expect(view.locator("article")).toHaveCount(1);
    await expect(view).toContainText("Complete Environmental");
    await expect(q).toHaveValue("");
    await expect(selection).toHaveValue("");
    await expect(view).not.toContainText(/Alexco|Minto/);
  });
}
