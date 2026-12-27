import AxeBuilder from "@axe-core/playwright";
import { test, expect, type Locator } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { example, studio } from "../../apps/web/app/pme/example";
import { cash, fulfil } from "../../apps/web/app/pme/model";
import { decide, exportLocal, restore } from "../../apps/web/app/pme/engine";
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
    "CRM | partner, quote, capacity check, sale and local restore " + language,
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
        crm = root.locator("#relations");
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
        const raw = readFileSync(await (await pending).path(), "utf8");
        return restore(raw, forms);
      };
      await expect(button(text("Faire le point", "Review my cash"))).toBeVisible({ timeout: 8000 });
      const opened = Date.now() - start;
      await shot("01-home", root);
      const b = studio();
      const p = decide(decide(example(), b, "M1", "offer", "S"), b, "M1", "accept");
      await menu.click();
      await file.setInputFiles({
        name: "study.json",
        mimeType: "application/json",
        buffer: Buffer.from(exportLocal(b, p)),
      });
      await confirm();
      const t = Date.now();
      if (browserName === "webkit") await tabs.last().tap();
      else {
        await tabs.last().focus();
        await page.keyboard.press("Enter");
      }
      await expect(crm.locator(".crm-switch button")).toHaveCount(3);
      await expect(crm.locator(".crm-people")).toContainText("Studio 08");
      console.log("CRM", width, language, "opening ms", opened, "tab ms", Date.now() - t);
      const panes = crm.locator(".crm-switch button");
      if (process.env.CRM_SHOTS)
        await page.screenshot({
          path: join(process.env.CRM_SHOTS, [browserName, width, language, "00-first"].join("-") + ".png"),
          animations: "disabled",
        });
      const customer = crm.locator(".crm-people button").filter({ hasText: "Orbe" });
      const create = text("Ajouter une relation", "Add a relationship");
      const offer = text("Ajouter une opportunité", "Add an opportunity");
      await button(create, crm).click();
      await fill({ name: "Orbe" });
      for (const role of ["customer", "prospect", "supplier"])
        await editor.locator('[name=roles][value="' + role + '"]').check();
      await editor.locator("summary").first().click();
      await fill({
        alias: "TSTCRM",
        need: text("Série limitée", "Limited series"),
        dated: p.date,
        source: text("Rencontre fictive", "Fictional meeting"),
      });
      await button(text("Enregistrer", "Save")).click();
      await expect(root.getByRole("alert")).toContainText(/consent/i);
      await field("consent").check();
      await save();
      await button(text("Noter un échange", "Log an interaction"), crm).click();
      await field("channel").selectOption("call");
      await fill({
        name: text("Valider les quantités avec le client", "Confirm quantities with the customer"),
      });
      await save();
      await panes.first().click();
      await crm.locator("input[type=search]").fill("orBE");
      await crm.locator(".crm-filter select").selectOption("supplier");
      await expect(customer).toHaveCount(1);
      await shot("02-relations");
      await customer.click();
      await shot("03-client");
      await button(offer, crm).click();
      await field("stage").selectOption("quote");
      await fill({
        name: "Atlas",
        amount: "25000",
        owner: "Sam",
        action: text("Confirmer le devis", "Confirm quote"),
        follow: "2027-06-11",
      });
      await save();
      const card = crm.locator(".crm-deal").filter({ hasText: "Atlas" });
      await expect(crm.locator(".crm-total")).toContainText(/25[,\s]000 CAD/);
      await expect(card).toContainText("Sam");
      await shot("04-quote");
      await card.locator("summary").first().click();
      await card.locator("summary").nth(1).click();
      const proposal = card.locator("form");
      await proposal.locator("[name=skill]").selectOption("CRM");
      await proposal.locator("[name=effort]").fill("6");
      await proposal.locator("button").click();
      await expect(card).toContainText(/Sam.*4 h.*(insuffisante|Insufficient)/);
      await proposal.locator("[name=effort]").fill("4");
      await proposal.locator("button").click();
      await expect(card).toContainText("4 h");
      await shot("05-team");
      const audit = await new AxeBuilder({ page })
        .include("#relations")
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const severe = audit.violations.filter((x) => ["critical", "serious"].includes(x.impact || ""));
      console.log("CRM axe", width, language, JSON.stringify(audit.violations.map((x) => [x.id, x.impact])));
      expect(severe.map((x) => [x.id, x.nodes.map((n) => [n.target, n.failureSummary])])).toEqual([]);
      await button(text("Créer une mission non attribuée", "Create unassigned task"), card).click();
      await expect(card).toContainText(/Mission liée|Linked task/);
      await panes.nth(2).click();
      await expect(crm.locator(".crm-due")).toHaveCount(2);
      await shot("06-follow");
      await panes.nth(1).click();
      const edit = button(text("Modifier", "Edit"), card);
      await edit.click();
      await field("stage").selectOption("won");
      await save();
      await expect(crm.locator(".crm-total")).toContainText(
        text("Aucune opportunité ouverte", "No open opportunities"),
      );
      await card.locator("summary").first().click();
      await shot("07-sale");
      await button(text("Préparer la commande", "Prepare order"), card).click();
      await expect(field("amount")).toHaveValue("25000");
      await fill({
        id: "SO-16",
        sku: "ATLAS",
        unit: "u",
        quantity: "100",
        shipped: "60",
        received: "60",
        rejected: "0",
        date: "2027-06-07",
        amount: "10000",
        invoice: "FAC-16",
        paid: "3000",
        due: "2027-06-15",
      });
      await save();
      await expect(root).toContainText(/7[,\s]000 CAD/);
      await shot("08-record");
      await shot("09-ledger", root.locator("#relations + details"));
      const saved = await backup();
      expect(saved.plan.jobs.at(-1)).toMatchObject({ status: "proposal", person: "", effort: 400 });
      expect(saved.book.rows.filter((r) => r.type === "deal")).toHaveLength(1);
      const order = saved.book.rows.find((x) => x.id === "SO-16")!;
      expect(fulfil(order)).toMatchObject({ balance: 700000, left: 40 });
      expect(cash(saved.book).flows.filter((x) => x.id === "SO-16")).toHaveLength(1);
      const raw = exportLocal(saved.book, saved.plan);
      expect(JSON.parse(raw).version).toBe(5);
      const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
      expect(storage).not.toMatch(/Orbe|Atlas|TSTCRM/);
      const readyAgain = page.waitForResponse((r) => r.url().endsWith("/api/account/me"));
      await page.reload();
      await readyAgain;
      await expect(root).not.toContainText("Orbe");
      await menu.click();
      const load = (doc: string) =>
        file.setInputFiles({ name: "test.json", mimeType: "application/json", buffer: Buffer.from(doc) });
      await load(raw);
      await confirm();
      await tabs.last().click();
      await customer.click();
      await expect(crm).toContainText(/Gagnée|Won/);
      await expect(root).toContainText(/7[,\s]000 CAD/);
      await menu.click();
      await load(raw.replace('"stage":"won"', '"stage":"lost"'));
      await expect(root.getByRole("alert")).toBeVisible();
      await expect(root.locator(".review")).toHaveCount(0);
      await expect(crm).toContainText(/Gagnée|Won/);
      expect(errors).toEqual([]);
      expect(leaks).toEqual([]);
    },
  );
}

test("CRM | urgent last, dated reminders, FX separation, duplicate and lost quote", async ({
  page,
  baseURL,
  browserName,
}) => {
  await page.context().route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL!).origin) return route.abort();
    return url.pathname.startsWith("/api/")
      ? route.fulfill({ status: url.pathname === "/api/account/me" ? 401 : 200, json: {} })
      : route.continue();
  });
  const ready = page.waitForResponse((r) => r.url().endsWith("/api/account/me"));
  await page.goto("/pme");
  await ready;
  const b = studio();
  const make = (
    id: string,
    name: string,
    stage: string,
    currency: string,
    follow: string,
    action: string,
  ) => ({
    id,
    type: "deal",
    name,
    partner: "P1",
    stage,
    currency,
    follow,
    action,
    owner: "Sam",
  });
  b.rows.push(
    { ...make("E1", "Opale", "lead", "CAD", "2027-06-14", "Préciser le besoin"), amount: "0" },
    make("E2", "Zinc", "talk", "CAD", "2027-06-08", "Valider le volume"),
    { ...make("E3", "Cuivre", "quote", "USD", "2027-06-07", "Vérifier le devis"), amount: "530" },
    { ...make("E4", "Saphir", "quote", "CAD", "2027-06-06", "Revoir le calendrier"), amount: "25000" },
  );
  const root = page.getByTestId("pme"),
    crm = root.locator("#relations");
  const click = (name: string, area = root) => area.getByRole("button", { name, exact: true }).click();
  await root.locator("header summary").first().click();
  await root
    .locator("input[type=file]")
    .setInputFiles({
      name: "demo.json",
      mimeType: "application/json",
      buffer: Buffer.from(exportLocal(b, example())),
    });
  await click("Confirmer");
  await root.locator("nav button").last().click();
  await expect(crm.locator(".crm-next")).toContainText("Revoir le calendrier");
  await click("Ajouter une relation", crm);
  await root.locator("input[name=name]").fill("STUDIO  08");
  await root.locator("[value=customer]").check();
  await click("Enregistrer");
  await expect(root.getByRole("alert")).toContainText(/fiche existante/);
  await click("Annuler");
  await expect(crm.locator(".crm-people button")).toHaveCount(1);
  await crm.locator(".crm-next").click();
  const reminders = crm.locator(".crm-due");
  await expect(reminders).toHaveCount(5);
  await expect(reminders.first()).toContainText("En retard de 1 jour");
  await expect(reminders.nth(1)).toContainText(/Aujourd.hui/);
  await expect(reminders.nth(2)).toContainText("Demain");
  await evidence(crm, browserName + "-" + page.viewportSize()!.width + "-fr-10-priorites");
  await reminders.first().locator("summary").first().click();
  await expect(reminders.first()).toContainText("6 juin 2027");
  const panes = crm.locator(".crm-switch button");
  await panes.nth(1).click();
  const total = crm.locator(".crm-total");
  await expect(total).toContainText(/25\s*000 CAD/);
  await expect(total).toContainText(/530 USD/);
  await expect(total).toContainText(/Montants inconnus.*1/);
  await expect(crm.locator("[data-stage=lead]")).toContainText("0 CAD");
  await expect(crm.locator("[data-stage=talk]")).toContainText("N/D");
  await expect(crm.locator(".crm-board")).toHaveJSProperty("scrollLeft", 0);
  expect(
    await crm.locator(".crm-board").evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await evidence(crm, browserName + "-" + page.viewportSize()!.width + "-fr-11-devises");
  await click("Modifier", crm.locator(".crm-deal").filter({ hasText: "Saphir" }));
  await root.locator("[name=stage]").selectOption("lost");
  await root.locator("[name=loss]").fill("Calendrier incompatible");
  await click("Enregistrer");
  await expect(total).not.toContainText(/25\s*000 CAD/);
  await expect(total).toContainText("0 CAD");
  const lost = crm.locator("[data-stage=lost]");
  await lost.locator("summary").first().click();
  await expect(lost).toContainText("Calendrier incompatible");
  await panes.nth(2).click();
  await expect(reminders).toHaveCount(4);
  await expect(reminders.first()).toContainText(/Aujourd.hui/);
  await expect(root.locator("nav button")).toHaveCount(5);
});
