import { expect, test } from "@playwright/test";

for (const lang of ["fr","en"] as const) {
  test("GLEIF · legal events, LEI and disclosure · " + lang, async ({page}, info) => {
    const width = info.project.name === "mobile-iphone-14" ? 320 :
      info.project.name === "mobile-pixel-7" ? 375 : 1440;
    await page.setViewportSize({ width, height: width===1440 ? 960 : 812 });
    await page.addInitScript(language => {
      localStorage.setItem("anatole.appearance-choice.v1","1");
      localStorage.setItem("anatole.preferences.v0.4",JSON.stringify({
        language,theme:language==="fr"?"light":"dark",density:"comfortable",decimals:2,
        defaultRange:"1y",defaultUniverse:"tsx60",
      }));
    },lang);
    const outbound:string[] = [];
    page.on("request",r => {if (new URL(r.url()).hostname.endsWith(".gleif.org")) outbound.push(r.url());});
    await page.goto("/marches-prives");
    const entry = page.locator(`.pm-legal-entry a[lang=${lang}]`);
    await expect(entry).toBeVisible();
    await entry.focus();
    await entry.press("Enter");
    const view = page.locator(`main section.pm-legal[lang=${lang}]`);
    await expect(view.locator("article")).toHaveCount(8);
    await expect(view).toContainText("GLEIF · CC0 1.0");
    await expect(view).toContainText(lang==="fr"?"Suivi partiel":"Partial monitoring");
    await expect(view.locator("article strong").filter({hasText:"Dissolution"})).toHaveCount(4);
    await view.getByRole("searchbox").fill("549300U6PU98BPOEO175");
    await view.getByRole("searchbox").press("Enter");
    const card = view.locator("article");
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("MCGREGOR");
    await expect(card.locator("time").first()).toHaveAttribute("datetime","2026-12-23T17:59:04Z");
    await expect(card.locator("time").nth(1)).toHaveAttribute("datetime","2019-10-01T22:00:00Z");
    await card.locator("summary").click();
    await expect(card.locator("details[open]")).toContainText("2026-12-28T08:00:00Z");
    expect(await view.evaluate(el => document.documentElement.scrollWidth<=document.documentElement.clientWidth+1 &&
      [...el.querySelectorAll("article,h1,h2,details,input")].every(n => n.scrollWidth<=n.clientWidth+2))).toBe(true);
    await info.attach(`gleif-${lang}-${width}`,{body:await page.screenshot(), contentType:"image/png"});
    const selected = page.url();
    for (const headers of [{RSC:"1"}, {Accept:"text/html"}] as const) {
      const response = await page.request.get(selected, {headers});
      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toContain("no-store");
    }
    await page.evaluate(() => {document.documentElement.dataset.archivePending="1";});
    await expect(view).toHaveCSS("visibility","hidden");
    await page.evaluate(() => {delete document.documentElement.dataset.archivePending;});
    await expect(view).toBeVisible();
    await view.locator('a[href="/marches-prives"]').click();
    await expect(page).toHaveURL(/\/marches-prives$/);
    // Simulate a disabled registry on the next document request only.
    // An old client-side RSC restore cannot satisfy the fresh marker assertion.
    let visits = 0;
    await page.route(url => url.href === selected, async route => {
      if (!route.request().isNavigationRequest()) return route.continue();
      visits++;
      await route.fulfill({status:404, contentType:"text/html", headers:{"Cache-Control":"no-store"},
        body:'<main data-disabled="true">Unavailable</main>'});
    });
    await page.evaluate(() => history.back());
    await expect(page.locator("main[data-disabled]")).toBeVisible();
    await expect(page.locator(".pm-legal article")).toHaveCount(0);
    expect(visits).toBe(1);
    expect(outbound).toEqual([]);
  });
}
