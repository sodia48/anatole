import AxeBuilder from "@axe-core/playwright";
import { test, expect, type Locator } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cash, fulfil } from "../../apps/web/app/pme/model";
import { capacity, exportLocal, restore } from "../../apps/web/app/pme/engine";
import { forms } from "../../apps/web/app/pme/schema";

// Scrolling is tested at the original viewport. For the evidence only, extend
// the capture height to avoid stitching the fixed site header over the panel.
async function evidence(area: Locator, file: string) {
  if (!process.env.CRM_SHOTS) return;
  const page = area.page();
  const viewport = page.viewportSize()!;
  const h = Math.ceil((await area.boundingBox())!.height);
  await page.setViewportSize({ ...viewport, height: Math.max(viewport.height, h + 220) });
  try {
    await area.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await area.screenshot({ path: join(process.env.CRM_SHOTS, file + ".png"), animations: "disabled" });
  } finally {
    await page.setViewportSize(viewport);
  }
}

for (const language of ["fr", "en"]) {
  test(
    "Bureau | prioritise, test, confirm and restore " + language,
    async ({ page, browserName, baseURL }) => {
      test.setTimeout(120000);
      const fr = language === "fr";
      const width = browserName === "webkit" ? (fr !== !!process.env.CRM_OTHER ? 320 : 375) : 1440;
      await page.setViewportSize({ width, height: width === 1440 ? 940 : 812 });
      const text = (a: string, b: string) => (fr ? a : b);
      const errors: string[] = [],
        leaks: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (r) => {
        if (/Orbe|Atlas|TSTCRM|CRM%20/.test(r.url() + (r.postData() || ""))) leaks.push(r.method());
      });
      await page.context().route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== new URL(baseURL!).origin) {
          leaks.push(url.hostname);
          return route.abort();
        }
        if (url.pathname.startsWith("/api/"))
          return route.fulfill({ status: url.pathname === "/api/account/me" ? 401 : 200, json: {} });
        return route.continue();
      });
      await page.addInitScript(
        ({ language, theme }) =>
          localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({ language, theme })),
        { language, theme: width === 320 || (fr && width === 1440) ? "dark" : "blue" },
      );
      const ready = page.waitForResponse((r) => r.url().endsWith("/api/account/me"));
      const start = Date.now();
      await page.goto("/pme");
      await ready;
      const root = page.getByTestId("pme"),
        crm = root.locator("#office");
      const tabs = root.locator("nav button");
      const button = (name: string, scope: Locator = root) =>
        scope.getByRole("button", { name, exact: true });
      const file = root.locator("input[type=file]");
      const menu = root.locator("header summary").first();
      const save = async () => {
        await button(text("Enregistrer", "Save")).click();
        await expect(root.getByRole("alert")).toHaveCount(0);
        await expect(crm).toBeVisible();
      };
      const editor = root.locator("form").first();
      const field = (key: string) => editor.locator('[name="' + key + '"]');
      const shot = async (key: string, area = crm) => {
        await expect(area).toBeVisible();
        const excess = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect(excess).toBeLessThanOrEqual(1);
        const clip = await area.evaluate((el) =>
          Array.from(el.querySelectorAll("button,select,input:not([type=file]),summary,article")).some(
            (n) =>
              n.getBoundingClientRect().width > 0 &&
              (n.getBoundingClientRect().right > innerWidth + 1 || n.getBoundingClientRect().left < -1),
          ),
        );
        expect(clip).toBe(false);
        await evidence(area, [browserName, width, language, key].join("-"));
      };
      const confirm = async () => {
        await button(text("Confirmer", "Confirm")).click();
        await expect(tabs).toHaveCount(5);
      };
      const backup = async () => {
        await menu.click();
        const pending = page.waitForEvent("download");
        await button(text("Sauvegarde confidentielle", "Confidential backup")).click();
        const download = await pending;
        expect(download.suggestedFilename()).toMatch(/v6\.json/);
        const raw = readFileSync(await download.path(), "utf8");
        await menu.click();
        return restore(raw, forms);
      };
      await expect(button(text("Faire le point", "Review my cash"))).toBeVisible({ timeout: 8000 });
      const opened = Date.now() - start;

      const launch = button(text("Ouvrir le bureau fictif", "Open the sample desk"));
      await button(text("Faire le point", "Review my cash")).click();
      await expect(editor.locator("input:visible,select:visible")).toHaveCount(4);
      await expect(field("opening")).toHaveValue("");
      await button(text("Annuler", "Cancel")).click();
      await shot("start", root.locator(".simple-start"));
      const t = Date.now();
      if (browserName === "webkit") await launch.tap();
      else {
        await launch.focus();
        await page.keyboard.press("Enter");
      }
      const cards = crm.locator(".dispatch>article"),
        risk = cards.first(),
        renew = cards.nth(1),
        atlas = cards.nth(2),
        preview = crm.locator(".test-date");
      await expect(cards).toHaveCount(3);
      const metrics = crm.locator(".desk-stats > *");
      await expect(metrics).toHaveCount(4);
      await expect(metrics.nth(0)).toContainText(/8[,\s]200 CAD/);
      await expect(metrics.nth(1)).toContainText(/7[,\s]000 CAD/);
      await expect(metrics.nth(2)).toContainText(/25[,\s]000 CAD/);
      await expect(metrics.nth(2)).toContainText(text("hors trésorerie", "excluded from cash"));
      await expect(metrics.last()).toContainText(/40\s*%/);
      await expect(crm.locator(".ledger")).toContainText(/700 CAD.*300 CAD/);
      await expect(risk).toContainText(/Horizon.*25[,\s]000 CAD/);
      await expect(renew).toContainText(/Orbe.*Alex/);
      await expect(atlas).toContainText(/Atlas.*7[,\s]000 CAD.*40 \/ 100.*3[,\s]600 CAD/);
      await expect(crm).toContainText(/Alex 6 h.*Sam 4 h/);
      await expect(root.locator("#execution-entry")).toContainText("40");
      console.log("FIRST", browserName, width, language, "route", opened, "sample", Date.now() - t);
      if (process.env.CRM_SHOTS)
        await page.screenshot({
          path: join(process.env.CRM_SHOTS, [browserName, width, language, "screen.png"].join("-")),
        });
      await shot("bureau", crm);
      const snap = await backup();
      const { book: b, plan: p } = snap;
      expect(capacity(p.people[1], p.date, p.jobs).free).toBe(400);
      expect(fulfil(b.rows.find((x) => x.id === "O")!)).toMatchObject({ left: 40, balance: 700000 });
      const gate = atlas.locator("summary").last();
      await gate.click();
      await expect(atlas).toContainText(/15[,\s]000 CAD/);
      await shot("invoice", atlas);
      await gate.click();
      const beginTrial = preview.locator("summary");
      const shortcut = crm.locator(".ledger button");
      await shortcut.focus();
      await page.keyboard.press("Enter");
      await expect(beginTrial).toBeFocused();
      await expect(preview.locator("p").first()).toContainText(/700 CAD.*1[,\s]200 CAD/);
      await expect(preview).toContainText(/(Un jour de retard|One day late).*300 CAD/);
      await shot("forecast", crm);
      await beginTrial.click();
      expect(await backup()).toEqual(snap);
      const audit = await new AxeBuilder({ page })
        .include("#office")
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      console.log(
        "A11Y",
        audit.violations.map((x) => [x.id, x.impact]),
      );
      expect(
        audit.violations
          .filter((x) => ["critical", "serious"].includes(x.impact || ""))
          .map((x) => [x.id, x.nodes[0].target, x.nodes[0].failureSummary]),
      ).toEqual([]);
      const timer = Date.now();
      await beginTrial.click();
      await preview.locator("button").click();
      await expect(crm.locator(".ledger")).toContainText(/1[,\s]200 CAD/);
      await expect(crm.locator(".ledger")).not.toContainText("300 CAD");
      await expect(preview).toHaveCount(0);
      const shifted = await backup();
      expect(shifted.plan).toEqual(p);
      expect(shifted.book.rows).toEqual(
        b.rows.map((r) => (r.id === "O" ? { ...r, settle: "2027-06-10" } : r)),
      );
      expect(
        cash(shifted.book)
          .flows.filter((f) => f.id === "O")
          .map((f) => [f.date, f.amount]),
      ).toEqual([["2027-06-10", 700000]]);
      await expect(atlas).toContainText(/Atlas.*7[,\s]000 CAD/);
      await expect(atlas).toContainText(text("Règlement prévu", "Expected payment"));
      await shot("applied", crm);
      await button(text("Examiner le contrat", "Review contract"), renew).click();
      await field("state").selectOption("done");
      await save();
      await expect(cards).toHaveCount(3);
      await expect(crm.locator(".dispatch")).not.toContainText("Orbe · 2027");
      await button(text("Revoir la relance", "Review follow-up"), risk).click();
      await field("follow").fill("2027-06-07");
      await save();
      await expect(risk).not.toContainText(text("Relance prévue après", "Follow-up scheduled after"));
      console.log("WORKFLOW", browserName, width, language, Date.now() - timer);
      await tabs.last().click();
      await expect(root.locator("#relations .crm-switch button")).toHaveCount(3);
      await tabs.first().click();
      await expect(crm).toBeVisible();
      const restoreFixture = async (raw: string) => {
        await menu.click();
        await file.setInputFiles({
          name: "desk.json",
          mimeType: "application/json",
          buffer: Buffer.from(raw),
        });
        page.once("dialog", (d) => d.accept());
        await confirm();
      };
      await restoreFixture(exportLocal(b, p));
      expect(await backup()).toEqual(snap);
      // Folding a draft must not let any new shortcut silently discard it.
      const proposal = risk.locator("details").first();
      await proposal.locator("summary").click();
      const effort = proposal.locator('[name="effort"]');
      await effort.fill("3");
      await proposal.locator("summary").click();
      for (const link of [tabs.last(), root.locator("#execution-entry"), crm.locator(".office-foot button")]) {
        let asked = false;
        page.once("dialog", async (d) => {
          asked = d.type() === "confirm";
          await d.dismiss();
        });
        await link.click();
        expect(asked).toBe(true);
        await expect(effort).toHaveValue("3");
      }
      const z = structuredClone(p);
      z.jobs.push({
        ...z.jobs.find((j) => j.id === "M4")!,
        id: "NEW",
        source: "INT-NEW",
        title: "TSTCRM",
        start: "2027-06-03",
        end: "2027-06-04",
      });
      await restoreFixture(exportLocal(b, z));
      await expect(risk).toContainText("TSTCRM");
      await expect(risk).toContainText(text("Objectifs", "Goals"));
      await risk.locator("button").click();
      await expect(root.locator("#job-NEW")).toHaveAttribute("open", "");
      await root.locator('[data-do="back"]').first().click();
      await expect(crm).toBeVisible();
      expect((await backup()).plan).toEqual(z);
      expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(
        /TSTCRM|Atlas|Orbe|FAC-16/,
      );
      // Switch back to an empty fictional study. A missing opening balance must
      // stay unknown on creation, even when the last example was fully priced.
      await menu.click();
      page.once("dialog", (dialog) => dialog.accept());
      await button(text("Effacer", "Clear")).click();
      await button(text("Faire le point", "Review my cash")).click();
      await field("name").fill("TSTCRM");
      await field("openingDate").fill("2027-06-07");
      await field("currency").selectOption("USD");
      await button(text("Enregistrer", "Save")).click();
      await expect(root.getByRole("alert")).toHaveCount(0);
      await expect(root.locator(".cash-head .balance strong")).toHaveText(text("N/D", "N/A"));
      await expect(root.locator("#office")).toHaveCount(0);
      await expect(root).not.toContainText("Atlas");
      expect(errors).toEqual([]);
      expect(leaks).toEqual([]);
    },
  );
}
