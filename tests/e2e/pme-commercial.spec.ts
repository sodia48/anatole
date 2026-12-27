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
  test("Sales desk | quote to action and restore " + language, async ({ page, browserName, baseURL }) => {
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
      crm = root.locator("#relations");
    const tabs = root.locator("nav button");
    const button = (name: string, scope: Locator = root) => scope.getByRole("button", { name, exact: true });
    const file = root.locator("input[type=file]");
    const menu = root.locator("header summary").first();
    const save = async () => {
      await button(text("Enregistrer", "Save")).click();
      await expect(root.getByRole("alert")).toHaveCount(0);
      await expect(crm).toBeVisible();
    };
    const editor = root.locator("form").first();
    const field = (key: string) => editor.locator('[name="' + key + '"]');
    const fill = async (obj: Record<string, string>) => {
      for (const [k, v] of Object.entries(obj)) await field(k).fill(v);
    };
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

    const launch = root.getByRole("button", {
      name: text("Essayer le cockpit commercial", "Try the sales cockpit"),
    });
    await expect(launch).toBeVisible();
    await shot("entry", root.locator(".simple-start"));
    const t = Date.now();
    if (browserName === "webkit") await launch.tap();
    else {
      await launch.focus();
      await page.keyboard.press("Enter");
    }
    const desk = crm.locator(".desk"),
      cards = desk.locator(".decisions>div"),
      renew = cards.nth(1),
      ledger = cards.nth(2),
      risk = cards.first();
    await expect(ledger).toContainText(/7[,\s]000 CAD/);
    console.log("DESK", browserName, width, language, "opening-ms", opened, "first-click-ms", Date.now() - t);
    await expect(tabs).toHaveCount(5);
    await expect(crm.locator(".crm-switch button")).toHaveCount(3);
    await expect(desk.locator(".verify")).toContainText(
      text("Vérifier le suivi · Atlas", "Review follow-up · Atlas"),
    );
    await expect(desk).not.toContainText("Relancer le devis");
    await expect(desk.locator(".signal")).toContainText(/Aujourd.hui|Today/);
    await expect(desk.locator(".booked")).toContainText("50 % (1/2)");
    await expect(desk.locator(".booked")).toContainText("Web");
    await expect(renew).toContainText(text("Demain", "Tomorrow"));
    await expect(renew).toContainText("Alex");
    await expect(renew).toContainText(text("Examiner les conditions", "Review terms"));
    await expect(risk).toContainText(/25[,\s]000 CAD/);
    await expect(ledger).toContainText(/3[,\s]600 CAD/);
    await expect(ledger).toContainText("40 / 100");
    await expect(ledger.getByText(/15 juin 2027|June 15, 2027/)).toBeVisible();
    if (process.env.CRM_SHOTS)
      await page.screenshot({
        path: join(process.env.CRM_SHOTS, [browserName, width, language, "viewport.png"].join("-")),
      });
    await shot("cockpit", desk);
    const audit = await new AxeBuilder({ page })
      .include("#relations")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    console.log(
      "desk axe",
      audit.violations.map((x) => [x.id, x.impact]),
    );
    expect(
      audit.violations
        .filter((x) => ["critical", "serious"].includes(x.impact || ""))
        .map((x) => [x.id, x.nodes[0].target, x.nodes[0].failureSummary]),
    ).toEqual([]);
    const snapshot = await backup();
    const { book: b, plan: p } = snapshot;
    expect(p.jobs).toHaveLength(5);
    expect(b.rows.filter((x) => x.type === "partner")).toHaveLength(2);
    expect(capacity(p.people[1], p.date, p.jobs).free).toBe(400);
    expect(fulfil(b.rows.find((x) => x.id === "O")!)).toMatchObject({ left: 40, balance: 700000 });
    expect(
      cash(b)
        .flows.filter((x) => x.id === "O")
        .map((x) => [x.date, x.amount]),
    ).toEqual([["2027-06-15", 700000]]);
    expect(cash(b).flows).toHaveLength(4);
    await ledger.locator("summary").click();
    await expect(ledger).toContainText(/15[,\s]000 CAD/);
    await expect(ledger).toContainText(/10[,\s]000 CAD/);
    await expect(ledger).toContainText(/3[,\s]000 CAD/);
    await shot("balance", ledger);
    await ledger.locator("summary").click();
    await risk.locator("summary").click();
    await field("skill").selectOption("CRM");
    await fill({ effort: "6", cost: "240", basis: "C-240" });
    await button(text("Vérifier les disponibilités", "Check availability"), risk).click();
    await expect(risk).toContainText(/Sam.*4 h.*(insuffisante|Insufficient)/);
    await expect(risk).toContainText(/Alex.*6 h.*(Disponible|Available)/);
    await expect(risk).toContainText("240 CAD");
    await shot("capacity", risk);
    await risk.locator("summary").click();
    expect(await backup()).toEqual(snapshot);
    await button(text("Examiner le contrat", "Review contract"), renew).click();
    await expect(field("name")).toHaveValue("Orbe · 2027");
    await shot("renewal", editor);
    await field("state").selectOption("done");
    await save();
    const panes = crm.locator(".crm-switch button");
    await panes.first().click();
    await expect(renew).toContainText(text("Aucune décision", "No pending"));
    const updated = await backup();
    expect(updated.plan).toEqual(snapshot.plan);
    expect(cash(updated.book).flows).toEqual(cash(b).flows);
    await menu.click();
    const load = (raw: string) =>
      file.setInputFiles({ name: "fictif.json", mimeType: "application/json", buffer: Buffer.from(raw) });
    await load(exportLocal(b, p).replace('"version":6', '"version":5'));
    await expect(root.getByRole("alert")).toBeVisible();
    await expect(renew).toContainText(text("Aucune décision", "No pending"));
    await load(exportLocal(b, p));
    page.once("dialog", (dialog) => dialog.accept());
    await confirm();
    await tabs.last().click();
    await expect(renew).toContainText(text("Demain", "Tomorrow"));
    expect(await backup()).toEqual(snapshot);
    await ledger.getByRole("button", { name: "Orbe ↗" }).click();
    await expect(crm).toContainText(
      text("Marge brute sur l’ensemble des commandes client", "Gross margin across all sales orders"),
    );
    await expect(crm).toContainText(/3[,\s]600 CAD/);
    await panes.first().click();
    await desk.locator(".verify button").click();
    const atlas = crm.locator(".crm-deal").filter({ hasText: "Atlas" });
    await atlas.locator("summary").first().click();
    await expect(atlas).toContainText(/15[,\s]000 CAD/);
    await expect(atlas).toContainText(text("Devis clôturé", "Quote closed"));
    await expect(atlas.locator("form")).toHaveCount(0);
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(
      /Atlas|Orbe|FAC-16/,
    );
    // Isolate a lost quote whose reserved follow-up is next. A different task
    // must not hide the regression in the "next action" slot.
    const solo = structuredClone(snapshot);
    solo.plan.jobs = solo.plan.jobs.filter((j) => j.id === "M1");
    solo.plan.audit = solo.plan.audit.filter((a) => a.subject === "M1");
    solo.plan.jobs[0].title = text("Relancer le devis", "Follow up on quote");
    solo.book.rows = solo.book.rows.filter((r) => r.id !== "O");
    solo.book.rows.find((r) => r.id === "A")!.stage = "lost";
    await menu.click();
    await load(exportLocal(solo.book, solo.plan));
    page.once("dialog", (d) => d.accept());
    await confirm();
    await root.locator("#execution-entry").click();
    const next = root.locator(".ex-next");
    await expect(next).toContainText(text("Vérifier le suivi", "Review follow-up"));
    await expect(next).not.toContainText(solo.plan.jobs[0].title);
    await expect(next).toContainText(text("Devis clôturé", "Quote closed"));
    await shot("review", next);
    expect((await backup()).plan).toEqual(solo.plan);
    expect(errors).toEqual([]);
    expect(leaks).toEqual([]);
  });
}
