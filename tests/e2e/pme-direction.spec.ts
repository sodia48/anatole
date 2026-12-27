import { test, expect, type Page } from "@playwright/test";
import { study, studio, person, week, task } from "../../apps/web/app/pme/example";
import { exportLocal } from "../../apps/web/app/pme/engine";

async function open(page: Page) {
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

function january() {
  const plan = study(),
    book = studio();
  plan.date = "2027-01-10";
  plan.audit = [];
  book.rows = [{ ...book.rows[0], openingDate: "2027-01-04", through: "2027-02-28" }];
  Object.assign(plan.goals[0], { from: "2026-11-30", measured: "2026-12-31", horizon: "2027-01-31" });
  plan.people = [
    { ...person("S", "Sam", ["prospecting"]), weeks: [week("2027-01-04", 5), week("2027-01-11", 12)] },
  ];
  plan.jobs = [1, 2, 3, 4].map((n) => ({
    ...task("T" + n, "G1", "2027-01-11", n === 4 ? "2027-01-11" : "2027-01-15"),
    effort: 100,
    must: ["prospecting"],
    title: n === 4 ? "Urgence du lundi" : "Suivi " + n,
    result: "Calendrier",
    contribution: "Réunion",
  }));
  return exportLocal(book, plan);
}

test("PME | last listed urgent task, study date and weekly capacity stay independent", async ({ page }) => {
  const root = await open(page);
  await root.locator("header summary").first().click();
  await root
    .locator("input[type=file]")
    .setInputFiles({ name: "jan.json", mimeType: "application/json", buffer: Buffer.from(january()) });
  await root.getByRole("button", { name: "Confirmer", exact: true }).click();
  await root.locator("#execution-entry").click();
  const area = root.locator("#exec"),
    jobs = area.locator("[data-job]"),
    next = area.locator(".ex-next button");
  const member = area.locator("[data-person=S]");
  await expect(jobs).toHaveCount(4);
  await expect(jobs.first()).toHaveAttribute("data-job", "T4");
  await expect(next).toContainText(/Demain.*Urgence du lundi/);
  await expect(member).toContainText("5 h disponibles");
  await expect(area.getByTestId("progress")).toHaveText(/40\s*%/);
  expect(await area.innerText()).not.toMatch(/\b(?:T\d|G\d|M\d)\b|2027-\d\d-\d\d/);
  await next.focus();
  await page.keyboard.press("Enter");
  await expect(jobs.first().locator("summary")).toBeFocused();
  await expect(jobs.first().locator(".ex-detail")).toContainText("11 janvier 2027");
  await jobs.first().locator("summary").click();
  const select = area.getByTestId("week");
  await area
    .locator("details")
    .filter({ has: page.getByTestId("week") })
    .locator("summary")
    .click();
  await select.selectOption("2027-01-11");
  await expect(member).toContainText("12 h disponibles");
  await expect(next).toContainText("Demain");
  await select.selectOption("2027-01-04");
  const clock = area.locator("details").filter({ has: page.locator("input[name=date]") });
  await clock.locator("summary").click();
  const advance = async (day: string) => {
    await clock.locator("input").fill("2027-01-" + day);
    await clock.locator("button").click();
  };
  await advance("11");
  await expect(next).toContainText(/Aujourd.hui/);
  await expect(area.locator(".exec-head").first()).toContainText("11 janvier 2027");
  await expect(member).toContainText("12 h disponibles");
  await advance("12");
  await expect(next).toContainText("En retard de 1 jour");
  await expect(next).toContainText("Bloquée");
  await area.locator(".ex-filters button").nth(3).click();
  await expect(jobs).toHaveCount(0);
  await next.click();
  await expect(jobs).toHaveCount(4);
  await expect(jobs.first().locator(".ex-detail")).toBeVisible();
});

test("PME | guided goal, unassigned task, fictional profile and version 4 restore", async ({ page }) => {
  const root = await open(page),
    area = root.locator("#exec");
  const click = (id: string) => area.locator('[data-do="' + id + '"]').click();
  const fill = async (values: Record<string, string>) => {
    for (const [k, v] of Object.entries(values)) await area.locator('[name="' + k + '"]').fill(v);
  };
  await root.getByRole("button", { name: /Ardoise/ }).click();
  await click("new-goal");
  await fill({
    title: "Mieux vendre",
    indicator: "Ventes",
    owner: "Équipe",
    criteria: "Livraisons",
    baseline: "100000",
    target: "120000",
  });
  await area.getByRole("button", { name: "Dans 3 mois" }).click();
  await expect(area.locator("[name=horizon]")).toHaveValue("2027-09-30");
  await click("save");
  await expect(area.locator(".ex-hero")).toContainText("Mieux vendre");
  await expect(area.getByTestId("progress")).not.toContainText("%");
  await click("new-job");
  await fill({ title: "Planifier", effort: "6", result: "Dossier", must: "CRM", basis: "Réunion" });
  await expect(area.locator("[name=mode]")).toBeHidden();
  await click("save");
  await expect(area.locator("[data-job] summary")).toContainText("À attribuer");
  await click("new-person");
  await fill({ alias: "Test Delta", skills: "CRM", total: "12" });
  await area.locator("[name=consent]").check();
  let dialogs = 0;
  page.on("dialog", async (d) => {
    dialogs++;
    await d.accept();
  });
  await click("save");
  await expect(area.locator(".ex-person").last()).toContainText("12 h disponibles");
  expect(dialogs).toBe(2);
  await root.locator("header summary").first().click();
  const download = page.waitForEvent("download");
  await root.getByRole("button", { name: "Sauvegarde confidentielle", exact: true }).click();
  const path = await (await download).path();
  const doc = JSON.parse((await import("node:fs")).readFileSync(path, "utf-8"));
  expect(doc.version).toBe(4);
  expect(doc.plan.jobs.at(-1)).toMatchObject({ person: "", mode: "unknown", amount: null, effort: 600 });
  expect(doc.plan.people.at(-1).weeks[0].capacity).toEqual([240, 240, 240, 240, 240]);
  await page.reload();
  await root.locator("header summary").first().click();
  await root.locator("input[type=file]").setInputFiles(path);
  await root.getByRole("button", { name: "Confirmer", exact: true }).click();
  await root.locator("#execution-entry").click();
  await expect(area.locator(".ex-person").last()).toContainText("Test Delta");
  await expect(area.locator("option").filter({ hasText: "Mieux vendre" })).toHaveCount(1);
});

test("PME | a task moves between lists only on action, the goal still needs a measurement", async ({
  page,
}) => {
  const root = await open(page);
  await root.getByRole("button", { name: /Ardoise/ }).click();
  const area = root.locator("#exec"),
    groups = area.locator(".ex-filters button");
  const task = area.locator("[data-job=M0]");
  await groups.nth(1).click();
  await task.locator("summary").click();
  await task.locator("[data-do=start]").click();
  await expect(task).toHaveCount(0);
  await groups.nth(2).click();
  await expect(task.locator("summary")).toContainText("Alex");
  await task.locator("summary").click();
  await task.locator("[data-do=finish]").click();
  await expect(task.locator("[name=proof]")).toBeVisible();
  await task.locator("[name=proof]").fill("Dossier fictif 7");
  await task.locator("[data-do=finish]").click();
  await expect(task).toHaveCount(0);
  await groups.nth(3).click();
  await task.locator("summary").click();
  await expect(task).toContainText("Dossier fictif 7");
  await expect(area.getByTestId("progress")).toHaveText(/40\s*%/);
  await root.locator("header summary").first().click();
  const bad = JSON.parse(january());
  bad.plan.people[0].weeks[0].capacity[0] = -1;
  await root
    .locator("input[type=file]")
    .setInputFiles({
      name: "invalid.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(bad)),
    });
  await expect(root.getByRole("alert")).toBeVisible();
  await expect(root.locator(".review")).toHaveCount(0);
  await expect(task).toContainText("Dossier fictif 7");
});
