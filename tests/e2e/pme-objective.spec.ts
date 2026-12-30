import { expect, test } from "@playwright/test";
import { join } from "node:path";
import { exportLocal } from "../../apps/web/app/pme/engine";
import { example, studio, week } from "../../apps/web/app/pme/example";

for (const language of ["fr", "en"]) {
  test("Objective | month-end confirmation and cents " + language, async ({ page, browserName, baseURL }) => {
    const fr = language === "fr";
    const width = browserName === "webkit" ? (fr ? 320 : 375) : 1440;
    await page.setViewportSize({ width, height: width === 1440 ? 940 : 812 });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.context().route("**/*", (route) => {
      const req = route.request();
      const u = new URL(req.url());
      if (u.origin !== new URL(baseURL!).origin || /DOC-TEST|Studio Janvier|11999999/.test(req.url() + req.postData())) {
        errors.push(req.method());
        return route.abort();
      }
      if (u.pathname.startsWith("/api/"))
        return route.fulfill({ status: u.pathname === "/api/account/me" ? 401 : 200, json: {} });
      return route.continue();
    });
    await page.addInitScript(({ language, theme }) =>
      localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({ language, theme })),
      { language, theme: fr ? "dark" : "blue" });
    const ready = page.waitForResponse((r) => r.url().endsWith("/api/account/me"));
    await page.goto("/pme");
    await ready;
    const root = page.getByTestId("pme");
    await expect(root.getByRole("button",{ name: fr ? "Faire le point" : "Review my cash" })).toBeVisible();
    page.on("dialog", (d) => d.accept());
    const entry = root.locator("#execution-entry");
    const hero = root.locator(".ex-hero");
    const progress = root.getByTestId("progress");
    const checks = [
      [11999999, "2027-01-31", fr ? /0,01 CAD/ : /0\.01 CAD/],
      [12000000, "2026-12-31", fr ? /à confirmer/ : /pending/],
      [12000000, "2027-01-31", fr ? /Cible confirmée/ : /Target confirmed/],
      [null, "", fr ? /Non mesuré/ : /Not measured/],
    ] as const;
    for (const [actual, measured, status] of checks) {
      // One monthly result, one dependent mission and one available person.
      const plan = example();
      plan.date = measured || "2027-01-31";
      const book = studio();
      book.rows = [{ ...book.rows[0], openingDate: plan.date, through: "2027-03-31" }];
      const common = { ...plan.goals[0], from: "2026-11-30", forecast: null, scenario: null };
      plan.goals = [
        {
          ...common,
          id: "G2",
          title: "Studio Janvier",
          owner: "Atelier B",
          horizon: "2027-01-31",
          actual,
          measured,
          source: measured ? "DOC-TEST" : "",
        },
        { ...common, actual: null, measured: "", source: "", requires: ["G2"] },
      ];
      plan.audit = [];
      plan.jobs = [{ ...plan.jobs[0], start: "2027-02-01", end: "2027-02-05", payment: "2027-02-05" }];
      plan.people = [{ ...plan.people[1], weeks: [week("2027-02-01", 12)] }];
      const raw = exportLocal(book, plan);
      const menu = root.locator("header summary").first();
      await menu.click();
      await root.locator("input[type=file]").setInputFiles({
        name: "sample.json", mimeType: "application/json", buffer: Buffer.from(raw),
      });
      await root.getByRole("button", { name: fr ? "Confirmer" : "Confirm", exact: true }).click();
      await expect(entry).toContainText("Studio Janvier");
      await expect(entry).toContainText(status);
      if (browserName === "webkit") await entry.tap();
      else await entry.press("Enter");
      await expect(hero).toContainText(status);
      await expect(hero).toContainText(fr ? "Équipe responsable · Atelier B" : "Accountable team · Atelier B");
      if (actual === 11999999) await expect(progress).toHaveText(/^< 100\s*%$/);
      if (measured === "2027-01-31") await expect(hero).not.toContainText(/En retard|Overdue/);
      if (actual === 12000000) await expect(progress).toHaveText(/^100\s*%$/);
      if (actual === null) await expect(progress).toHaveText(fr ? "N/D" : "N/A");
      await expect(root.locator("nav button")).toHaveCount(5);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      expect(await hero.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      if (process.env.CRM_SHOTS) {
        await hero.scrollIntoViewIfNeeded();
        const name = [process.env.CRM_TAG, language, width, actual, measured].join("-");
        await hero.screenshot({ path: join(process.env.CRM_SHOTS, name + ".png"), animations: "disabled" });
      }
      if (process.env.CRM_SHOTS) console.log(language, width, measured, actual, await hero.innerText());
      const details = root.locator("#exec .ex-actions details").first();
      await expect(details.locator("summary")).toBeVisible();
      await expect(details).not.toHaveAttribute("open", "");
      if (actual === 11999999) {
        await details.locator("summary").press("Enter");
        await expect(details).toContainText(status);
      }
      await root.locator("#exec .ex-actions select").selectOption("G1");
      await expect(hero).toContainText("Studio A");
      await expect(hero).not.toContainText("Atelier B");
      const mission = root.locator('[data-job="M1"]');
      await mission.locator("summary").click();
      const confirmed = actual === 12000000 && measured === "2027-01-31";
      await expect(mission.locator('[data-do="offer-S"]')).toHaveCount(confirmed ? 1 : 0);
      if (!confirmed)
        await expect(mission).toContainText(fr ? "Objectif préalable en attente" : "Waiting for prior goal");
      await expect(mission.locator('[data-do="accept"]')).toHaveCount(0);
    }
    expect(await page.evaluate(() => JSON.stringify([localStorage,sessionStorage]))).not.toMatch(/DOC-TEST|Studio Janvier|11999999/);
    expect(errors).toEqual([]);
  });
}
