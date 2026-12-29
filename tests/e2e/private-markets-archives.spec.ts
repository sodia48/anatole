import { expect, test } from "@playwright/test";

const root = "/marches-prives";
const route = root + "/archives";
const api = "/api/anatole/api/v1/private-markets/archives";

for (const language of ["fr", "en"] as const) {
  test(`Archives · reset target · ${language}`, async ({page}, info) => {
    const fr = language === "fr";
    const phone = info.project.name.startsWith("mobile-");
    const widths = info.project.name === "mobile-iphone-14" ? [320, 390] : phone ? [375] : [1440];
    await page.addInitScript(language => {
      localStorage.setItem("anatole.appearance-choice.v1", "1");
      localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({
        language, theme: language === "fr" ? "light" : "dark", density: "comfortable",
        decimals: 2, defaultRange: "1y", defaultUniverse: "tsx60",
      }));
    }, language);
    for (const width of widths) {
      await page.setViewportSize({width, height: phone ? 820 : 960});
      const view = page.locator(`main section.pm-records[lang=${language}]:visible`);
      const reset = view.getByRole("link", {name: fr ? "Effacer les filtres" : "Clear filters"});
      for (const offset of phone ? [0, 220] : [0]) {
        await page.goto(route + "?year=2005");
        await expect(view.locator("article")).toHaveCount(1);
        await expect(view).toContainText("Hydra House");
        await expect(view.locator("select[name=year]")).toHaveValue("2005");
        await expect(page.locator("button[data-feedback-trigger]")).toBeVisible();
        await expect(page.locator('button[title="Anatole Assistant"]')).toBeVisible();
        await page.evaluate(y => window.scrollTo({top:y,behavior:"instant"}), offset);
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(offset);
        const point = await reset.evaluate(el => {
          const r = el.getBoundingClientRect();
          const x = r.left + r.width / 2, y = r.top + r.height / 2;
          const hits = [r.left + 4, x, r.right - 4].map(a => el.contains(document.elementFromPoint(a,y)));
          return {x, y, hits, height:r.height};
        });
        await info.attach(`reset-${language}-${width}-${offset}`, {
          body: JSON.stringify(point), contentType:"application/json",
        });
        expect(point.hits).toEqual([true, true, true]);
        if (phone) {
          expect(point.height).toBeGreaterThanOrEqual(44);
          await page.touchscreen.tap(point.x, point.y);
        } else await page.mouse.click(point.x, point.y);
        await expect(page).toHaveURL(url => url.pathname === route && !url.search && !url.hash);
        await expect(view.locator("select[name=year]")).toHaveValue("");
        await expect(view.locator("article")).toHaveCount(2);
        await expect(view).toContainText("Manitoba Potash Corporation");
      }
    }
  });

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
    // React streams hidden fragments outside main. Fail if a second copy is actually visible.
    const view = page.locator(`main section.pm-records[lang=${language}]:visible`);
    async function activeView() {
      await expect(view).toHaveCount(1);
      await expect(page.locator("section.pm-records:visible")).toHaveCount(1);
      await expect(view).toBeVisible();
      const outside = page.locator("section.pm-records:not(main *)");
      expect(await outside.evaluateAll(nodes => nodes.every(node =>
        Boolean(node.closest("[hidden]")) && node.getClientRects().length === 0,
      ))).toBe(true);
      await expect(outside.getByRole("heading")).toHaveCount(0);
      await expect(outside.getByRole("combobox")).toHaveCount(0);
    }
    await activeView();
    await expect(view.locator("article")).toHaveCount(2);
    await expect(view).toContainText("Hydra House");
    await expect(view).toContainText(fr ? "Clôture non confirmée" : "Closing unconfirmed");
    await expect(view).toContainText("Manitoba Potash Corporation");
    await expect(view).toContainText("Potamine Corporation of Canada");
    await expect(view).not.toContainText("51 %");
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
    await expect(page).toHaveURL(url => url.pathname === route &&
      url.searchParams.get("page") === "2" && /^[a-f0-9]{64}$/.test(url.searchParams.get("version") ?? ""));
    await activeView();
    await expect(view).toContainText("Phiber");
    await expect(view.locator("li")).toHaveCount(4);
    await expect(view).toContainText(fr ? "Devise non confirmée" : "Currency unconfirmed");
    await view.getByRole("link", {name:fr ? /Suivante/ : /Next/}).click();
    await expect(page).toHaveURL(url => url.pathname === route &&
      url.searchParams.get("page") === "3" && /^[a-f0-9]{64}$/.test(url.searchParams.get("version") ?? ""));
    await activeView();
    await expect(view).toContainText("Linnet Geomatics");
    await expect(view).toContainText(fr ? "Cession rapportée d’une participation de 24 %." : "Reported transfer of a 24% stake.");
    await expect(view).not.toContainText(/groupe de dirigeants|management group/i);
    await expect(view).toContainText("Vita Health");
    await expect(view).toContainText("1997");
    await expect(view).toContainText(/432[\s,]000/);
    await expect(view).toContainText(fr ? "Devise non confirmée" : "Currency unconfirmed");
    await capture("reported-transfers");
    await view.locator("select[name=year]").selectOption("1996");
    await view.getByRole("button", {name:fr ? "Rechercher" : "Search"}).click();
    await expect(page).toHaveURL(url => url.searchParams.get("year") === "1996");
    await activeView();
    await expect(view).toContainText(fr ? "Aucun document" : "No documents");
    await view.locator("select[name=year]").selectOption("2005");
    await view.locator("input[type=search]").fill("St Amant");
    await view.locator("input[type=search]").press("Enter");
    await expect(page).toHaveURL(url => url.searchParams.get("year") === "2005" &&
      url.searchParams.get("q") === "St Amant");
    await activeView();
    await expect(view.locator("article")).toHaveCount(1);
    await expect(view).toContainText("Hydra House");
    const search = view.locator("input[type=search]");
    const year = view.locator("select[name=year]");
    await expect(search).toHaveValue("St Amant");
    await expect(year).toHaveValue("2005");

    // Use the real, local API in CI. Never substitute a successful route while the index is starting.
    await expect.poll(async () => {
      const response = await page.request.get(api + "?collection=acquisitions");
      expect(response.headers()["cache-control"]).toContain("no-store");
      return response.status();
    }, {timeout:75_000, intervals:[2000,5000,10000]}).toBe(200);
    // An abandoned draft belongs to this page only. The URL is authoritative.
    await search.fill("Potamine");
    await year.selectOption("1996");
    await view.getByRole("link", {name:fr ? "Acquisitions conclues" : "Closed acquisitions"}).click();
    await expect(page).toHaveURL(/archives\?collection=acquisitions$/);
    await activeView();
    // The results and the form must both reflect the new collection's URL.
    await expect(search).toHaveValue("");
    await expect(year).toHaveValue("");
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
    await expect(page).toHaveURL(url => url.searchParams.get("collection") === "acquisitions" &&
      url.searchParams.get("year") === "2015");
    await activeView();
    await expect(view).toContainText(fr ? "Aucune acquisition" : "No acquisitions");
    await page.goBack({waitUntil:"commit"});
    await expect(page).toHaveURL(/archives\?collection=acquisitions$/);
    await activeView();
    await expect(search).toHaveValue("");
    await expect(year).toHaveValue("");
    await expect(card).toContainText("Complete Environmental Inc.");

    // Forward restores the submitted URL. Reload discards only the unsent edit.
    await page.goForward({waitUntil:"commit"});
    await expect(page).toHaveURL(url => url.searchParams.get("collection") === "acquisitions" &&
      url.searchParams.get("year") === "2015");
    await activeView();
    await expect(year).toHaveValue("2015");
    await expect(view).toContainText(fr ? "Aucune acquisition" : "No acquisitions");
    await search.fill("Babkirk");
    await year.selectOption("2011");
    await page.reload();
    await activeView();
    await expect(search).toHaveValue("");
    await expect(year).toHaveValue("2015");
    await expect(view).toContainText(fr ? "Aucune acquisition" : "No acquisitions");
    await page.goBack({waitUntil:"commit"});
    await expect(page).toHaveURL(/archives\?collection=acquisitions$/);
    await activeView();
    await expect(search).toHaveValue("");
    await expect(year).toHaveValue("");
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
