import { expect, test } from "@playwright/test";

test("PME | daily close, explicit proof, lateness and local restore never settle a bill", async ({
  page,
}) => {
  await page.route("**/api/**", (route) =>
    route.fulfill({
      status: new URL(route.request().url()).pathname === "/api/account/me" ? 401 : 200,
      json: {},
    }),
  );
  const ready = page.waitForResponse((r) => r.url().endsWith("/api/account/me"));
  const leaks: string[] = [];
  page.on("request", (r) => {
    if (/ZXFAKE|Kobalt|FA-10|Ardoise/.test(r.url() + (r.postData() || ""))) leaks.push(r.method());
  });
  await page.goto("/pme");
  await ready;
  const root = page.getByTestId("pme");
  const choose = (name: RegExp) => root.getByRole("button", { name }).first().click();
  const field = (name: string) => root.locator('[name="' + name + '"]');
  const daily = root.locator(".today"),
    rows = daily.locator("tbody tr");
  await expect(daily).toHaveCount(0);
  await choose(/Essayer la démo|Try the demo/);
  await expect(root.locator(".cash-head")).toContainText(/18[\s,]000 CAD/);
  await expect(daily).toBeHidden();
  await choose(/Voir mes solutions|See my options/);
  await expect(rows).toHaveCount(5);
  await expect(daily.locator(".brief strong")).toHaveText(/12[,\s]000 CAD/);
  await expect(daily.locator(".brief")).toContainText("2027-01-19");
  const amounts = () =>
    rows.evaluateAll((all) =>
      all.map((r) => Array.from(r.querySelectorAll("td"), (x) => Number(x.innerText.replace(/[,\s]/g, "")))),
    );
  const expected = [
    [-12000, -2000, -12000],
    [6000, -2000, -2000],
    [-2000, -2000, -2000],
    [-4000, -2000, -4000],
    [-7000, 3000, -7000],
  ];
  expect(await amounts()).toEqual(expected);
  await expect(daily.locator(".decide p")).toContainText(/2027-01-20.*-12.000.*-2.000/);
  const track = () => choose(/^(Suivre|Track) · A$/);
  const save = () => choose(/^(Enregistrer|Save)$/);
  await track();
  await field("owner").fill("Ops");
  await field("todo").fill("TEST");
  await field("follow").fill("2027-01-15");
  await field("state").selectOption("proposed");
  await save();
  await expect(daily).toContainText("Ops");
  await track();
  await field("state").selectOption("documented");
  await save();
  await expect(root.getByRole("alert")).toBeVisible();
  await field("proof").fill("ZXFAKE");
  await save();
  await expect(daily).toContainText("ZXFAKE");
  await track();
  await field("state").selectOption("done");
  await field("posted").fill("2027-01-20");
  await field("actual").fill("10000");
  await save();
  await expect(daily.locator(".brief")).toContainText(/non réalisée à temps|not met on time/);
  expect(await amounts()).toEqual(expected);
  await choose(/FA-10 ↗/);
  await expect(field("due")).toHaveValue("2027-01-26");
  await choose(/Annuler|Cancel/);
  await root.locator("header summary").first().click();
  const pending = page.waitForEvent("download");
  await choose(/Sauvegarde confidentielle|Confidential backup/);
  const path = await (await pending).path();
  await page.reload();
  await expect(daily).toHaveCount(0);
  await root.locator("header summary").first().click();
  await root.locator("input[type=file]").setInputFiles(path);
  await choose(/^Confirm(er)?$/);
  await choose(/Voir mes solutions|See my options/);
  await expect(daily).toContainText("ZXFAKE");
  expect(await amounts()).toEqual(expected);
  expect(leaks).toEqual([]);
});
