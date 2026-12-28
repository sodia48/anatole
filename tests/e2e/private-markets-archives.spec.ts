import { expect, test } from "@playwright/test";

const root = "/marches-prives";
const route = root + "/archives";
const api = "/api/anatole/api/v1/private-markets/archives";

for (const language of ["fr", "en"] as const) {
  test(`Documented archives · ${language} · notices, closing and return`, async ({ page }, info) => {
    test.setTimeout(125_000);
    const fr = language === "fr";
    const width = info.project.name === "mobile-iphone-14" ? 320 :
      info.project.name === "mobile-pixel-7" ? 375 : 1440;
    await page.setViewportSize({width, height: width === 1440 ? 960 : 820});
    await page.addInitScript(lang => {
      localStorage.setItem("anatole.appearance-choice.v1", "1");
      localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({
        language: lang, theme: lang === "fr" ? "light" : "dark", density: "comfortable",
        decimals: 2, defaultRange: "1y", defaultUniverse: "tsx60",
      }));
    }, language);
    await page.goto(root);
    const entry = page.locator(`.pm-archive-link a[lang=${language}]`);
    await expect(entry).toBeVisible();
    await entry.focus();
    await entry.press("Enter");
    const view = page.locator(`section.pm-records[lang=${language}]`);
    await expect(view).toBeVisible();
    await expect(view.locator("article")).toHaveCount(2);
    await expect(view).toContainText("Hydra House");
    await expect(view).toContainText(fr ? "Clôture non confirmée" : "Closing unconfirmed");
    await expect(view.locator("li")).toHaveCount(4);
    await expect(view.locator("footer")).toContainText("Government of Manitoba");

    async function capture(name: string) {
      await expect(view).toBeVisible();
      expect(await view.evaluate(node => {
        const w = document.documentElement.clientWidth;
        return document.documentElement.scrollWidth <= w + 1 && [...node.querySelectorAll<HTMLElement>(
          "article, h1, h2, input:not([type=hidden]), select, button, nav, footer",
        )].every(el => {
          const r = el.getBoundingClientRect();
          return r.left >= -1 && r.right <= w + 1 && el.scrollWidth <= el.clientWidth + 2;
        });
      })).toBe(true);
      await page.evaluate(() => window.scrollTo({top:0,behavior:"instant"}));
      await info.attach(`archive-${name}-${language}-${width}`, {
        body: await page.screenshot({animations:"disabled"}), contentType: "image/png",
      });
    }

    await capture("documents");
    await view.getByRole("link", {name:fr ? /Suivante/ : /Next/}).click();
    await expect(view).toContainText("Phiber");
    await expect(view).toContainText(fr ? "Devise non confirmée" : "Currency unconfirmed");
    await view.locator("select[name=year]").selectOption("1996");
    await view.getByRole("button", {name:fr ? "Rechercher" : "Search"}).click();
    await expect(view).toContainText(fr ? "Aucun document" : "No documents");
    await view.locator("select[name=year]").selectOption("2005");
    await view.locator("input[type=search]").fill("St Amant");
    await view.locator("input[type=search]").press("Enter");
    await expect(view.locator("article")).toHaveCount(1);
    await expect(view).toContainText("Hydra House");

    // Use the real, local API in CI. Never substitute a successful route while the index is starting.
    await expect.poll(async () => {
      const response = await page.request.get(api + "?collection=acquisitions");
      expect(response.headers()["cache-control"]).toContain("no-store");
      return response.status();
    }, {timeout:75_000, intervals:[2000,5000,10000]}).toBe(200);
    await view.getByRole("link", {name:fr ? "Acquisitions conclues" : "Closed acquisitions"}).click();
    await expect(page).toHaveURL(/archives\?collection=acquisitions$/);
    const card = view.locator("article");
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("Complete Environmental Inc.");
    await expect(card).toContainText("Babkirk");
    await expect(card.locator("time").first()).toHaveAttribute("datetime","2011-01-07");
    await expect(card.locator("time").last()).toHaveAttribute("datetime","2015-01-22");
    await expect(card).toContainText(fr ? "février 2010" : "February 2010");
    await expect(card).toContainText(fr ? "boursier N/D" : "listing status N/A");
    await expect(card.getByRole("link")).toHaveAttribute("href", /14603\/1\/document\.do#page=16$/);
    await capture("transfer");

    await view.locator("select[name=year]").selectOption("2015");
    await view.getByRole("button", {name:fr ? "Rechercher" : "Search"}).click();
    await expect(view).toContainText(fr ? "Aucune acquisition" : "No acquisitions");
    await page.goBack({waitUntil:"commit"});
    await expect(card).toContainText("Complete Environmental Inc.");
    await expect(view).toBeVisible();
    await view.locator(`a[href="${root}"]`).click();
    await expect(page).toHaveURL(new RegExp(root + "$"));
    await expect(page.locator("[data-pm] .pm-main")).toHaveAttribute("aria-busy", "false");
    const rsc = await page.request.get(route, {headers:{RSC:"1"}});
    expect(rsc.status()).toBe(200);
    expect(rsc.headers()["cache-control"]).toContain("no-store");
    expect(rsc.headers()["content-type"]).toContain("text/x-component");
  });
}
