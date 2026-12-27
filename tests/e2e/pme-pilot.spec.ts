import { test, expect, type Page } from "@playwright/test";
import { demo, template } from "../../apps/web/app/pme/demo";

async function openPilot(page: Page) {
  await page.route("**/api/**", (route) =>
    route.fulfill({
      status: new URL(route.request().url()).pathname === "/api/account/me" ? 401 : 200,
      json: {},
    }),
  );
  const ready = page.waitForResponse((r) => r.url().endsWith("/api/account/me"));
  await page.goto("/pme");
  await ready;
  return page.getByTestId("pme");
}

test("PME | trace a dip, edit a signed sales change, keep baseline and confirmations private", async ({
  page,
}) => {
  const leaked: string[] = [];
  page.on("request", (r) => {
    if (/TSTTAG|AX-12|Bor%C3%A9al/.test(r.url() + r.postData())) leaked.push(r.method());
  });
  const root = await openPilot(page);
  const tabs = root.locator("nav button");
  const button = (name: string) => root.getByRole("button", { name, exact: true }).first();
  await expect(tabs).toHaveCount(5);
  await expect(button("Faire le point")).toBeVisible();
  await expect(button("Essayer la démo")).toBeVisible();
  await root.locator(".simple-start details summary").click();
  await button("Explorer la démo").click();
  await button("Confirmer").click();
  await expect(root.locator(".kpis")).toContainText(/7\s*000 CAD/);
  const week = root.locator("tbody").first().locator("tr").nth(2);
  await week.locator("button").click();
  await expect(root.locator("#pme-source")).toContainText("O3");
  await root.locator(".risk").click();
  await expect(root.locator(".variants button").nth(1)).toHaveAttribute("aria-pressed", "true");
  await button("＋ Hypothèse").click();
  const field = (s: string) => root.locator('[name="' + s + '"]');
  await field("id").fill("TSTTAG");
  await field("kind").selectOption("sale");
  await expect(root.getByLabel("Variation signée des ventes")).toBeVisible();
  for (const [key, value] of Object.entries({
    date: "2027-01-18",
    amount: "-2000",
    costDelta: "-500",
    collect: "2027-01-28",
    memo: "TSTTAG",
  }))
    await field(key).fill(value);
  await button("Enregistrer").click();
  await expect(week.locator("td").nth(3)).toHaveText(/-5\s*500/);
  await expect(root.locator(".variants button").nth(1)).toContainText(/-1\s*500 CAD/);
  await tabs.first().click();
  await expect(week.locator("td").nth(2)).toHaveText(/-7\s*000/);
  await expect(root.locator("table td").first()).toHaveCSS("font-size", "14px");
  await expect(page).toHaveURL(/\/pme$/);
  expect(leaked).toEqual([]);
});

test("PME | v1 restore, real CSV template, atomic rejection and confidential export", async ({ page }) => {
  const root = await openPilot(page);
  const choose = (name: string, data: string) =>
    root
      .locator("input[type=file]")
      .setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(data) });
  const click = (name: string) => root.getByRole("button", { name, exact: true }).first().click();
  const files = root.locator("header details").first();
  await files.locator("summary").click();
  await choose("sample.json", JSON.stringify(demo));
  await expect(root).toContainText("Migration locale");
  const preview = root.locator(".review");
  await preview.focus();
  await expect(preview).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect.poll(() => preview.evaluate((el) => el.scrollTop > 0)).toBe(true);
  await click("Confirmer");
  await expect(root.locator(".kpis")).toBeVisible();
  await choose("reject.json", JSON.stringify(demo).replace('"P1"', '"ghost"'));
  await expect(root.getByRole("alert")).toBeVisible();
  await expect(root.locator(".kpis")).toContainText(/7\s*000 CAD/);
  await choose("sample.csv", template);
  await expect(root.locator(".review")).toBeVisible();
  await click("Annuler");
  await expect(root.locator(".kpis")).toContainText(/7\s*000 CAD/);
  await files.locator("summary").click();
  const download = page.waitForEvent("download");
  await click("Sauvegarde confidentielle");
  const file = await download;
  const bytes: Buffer[] = [];
  for await (const part of await file.createReadStream()) bytes.push(part);
  expect(JSON.parse(Buffer.concat(bytes).toString())).toEqual({ ...demo, version: 2, format: "anatole-pme" });
  await page.reload();
  await expect(root.locator(".kpis")).toHaveCount(0);
  await expect(root.getByRole("button", { name: "Faire le point" })).toBeVisible();
});

test("PME | a weekly surplus hides Tuesday's shortfall, inspect bills, defer and restore", async ({
  page,
}) => {
  const root = await openPilot(page),
    btn = (name: string) => root.getByRole("button", { name, exact: true }).first(),
    files = root.locator("header summary").first(),
    input = root.locator("input[type=file]"),
    field = (name: string) => root.locator('[name="' + name + '"]'),
    checkpoint = root.locator(".closes");
  const confirm = async () => {
    await btn("Confirmer").click();
    await expect(root.locator(".report-more")).not.toHaveAttribute("open", "");
    await root.locator(".report-more > summary").click();
    await expect(checkpoint).toContainText(/-2\s*000 CAD/);
    await expect(root.locator(".cash-head")).toContainText(/8\s*000 CAD.*5 janvier 2027.*-2\s*000 CAD/);
    await expect(root.locator(".cash-head")).toContainText("Voir mes solutions");
  };
  await files.click();
  await input.setInputFiles("tests/e2e/pme-mardi-v1.json");
  await confirm();
  await expect(checkpoint).toContainText(/mardi.*-2\s*000 CAD.*F10.*vendredi.*4\s*000 CAD.*C6/i);
  await checkpoint.getByRole("button", { name: /F10/ }).click();
  await expect(field("due")).toHaveValue("2027-01-05");
  await expect(field("amount")).toHaveValue("10000");
  await btn("Annuler").click();
  await root
    .locator(".queue")
    .getByRole("button", { name: /report de F10/ })
    .click();
  await expect(field("owner")).toHaveValue("Direction");
  await btn("Annuler").click();
  await root.locator(".queue .risk").click();
  await btn("＋ Hypothèse").click();
  await field("id").fill("REPORT");
  await field("target").selectOption("ACHAT");
  await field("date").fill("2027-01-11");
  await field("memo").fill("Report F10 à vérifier");
  await btn("Enregistrer").click();
  await expect(checkpoint).toContainText(/lundi.*4\s*000 CAD.*F10/i);
  await expect(root.locator(".graph h3")).toContainText(/4\s*000 CAD/);
  await root.locator("nav button").first().click();
  await expect(checkpoint).toContainText(/-2\s*000 CAD/);
  await files.click();
  const download = page.waitForEvent("download");
  await btn("Sauvegarde confidentielle").click();
  const backup = await (await download).path();
  await page.reload();
  await files.click();
  await input.setInputFiles(backup);
  await confirm();
  await root.locator(".risk").last().click();
  await expect(root).toContainText("2027-01-05 → 2027-01-11");
});

test("PME | duplicate references are actionable, invalid files preserve the current book", async ({
  page,
}) => {
  const root = await openPilot(page),
    field = (name: string) => root.locator('[name="' + name + '"]'),
    click = (name: string) => root.getByRole("button", { name, exact: true }).first().click(),
    input = root.locator("input[type=file]"),
    files = root.locator("summary").first();
  await files.click();
  await input.setInputFiles("tests/e2e/pme-mardi-v1.json");
  await click("Confirmer");
  await root.locator(".report-more > summary").click();
  const stays = () => expect(root.locator(".closes")).toContainText(/-2\s*000 CAD.*4\s*000 CAD/);
  await stays();
  if (page.viewportSize()!.width < 600) {
    const heights = await root
      .locator("nav button")
      .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    expect(heights).toHaveLength(5);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
  }
  await root.locator("nav button").last().click();
  await root
    .getByRole("button", { name: /＋ Commande/ })
    .first()
    .click();
  await field("partner").selectOption("P1");
  await field("direction").selectOption("in");
  for (const [key, value] of Object.entries({
    id: "ACHAT2",
    sku: "CAP-10",
    unit: "u",
    quantity: "100",
    date: "2026-12-16",
    amount: "10000",
    paid: "0",
    due: "2027-01-05",
    invoice: "f10",
  }))
    await field(key).fill(value);
  await click("Enregistrer");
  await expect(root.getByRole("alert")).toContainText("Référence déjà utilisée");
  await expect(field("invoice")).toHaveValue("f10");
  await click("Annuler");
  await root.locator("nav button").first().click();
  await stays();
  const o = demo.rows.find((r) => r.id === "O3")!;
  const bad = { ...demo, rows: [...demo.rows, { ...o, id: "BIS", invoice: "i3" }] };
  await files.click();
  await input.setInputFiles({
    name: "duplicate.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(bad)),
  });
  await expect(root.getByRole("alert")).toContainText("Référence déjà utilisée");
  // A visible box may still sit under the fixed app bar or bottom navigation.
  await expect
    .poll(() =>
      root.getByRole("alert").evaluate((el) => {
        const { left, width, top, bottom } = el.getBoundingClientRect();
        return [top + 3, bottom - 3].every((y) =>
          el.contains(document.elementFromPoint(left + width / 2, y)),
        );
      }),
    )
    .toBe(true);
  await expect(root.locator(".review")).toHaveCount(0);
  await stays();

  // A missing due date must neither eclipse a known receipt nor imply a paid order.
  await files.click();
  await root.locator(".closes").getByRole("button", { name: /F10/ }).click();
  await field("paid").fill("");
  await field("due").fill("");
  await click("Enregistrer");
  await expect(root.getByRole("status")).toContainText("Prévision partielle");
  const queue = root.locator(".queue");
  await expect(queue).toContainText("C6");
  await queue.getByRole("button", { name: /Échéance inconnue.*F10/ }).click();
  await expect(field("id")).toHaveValue("ACHAT");
  await expect(field("paid")).toHaveValue("");
});
