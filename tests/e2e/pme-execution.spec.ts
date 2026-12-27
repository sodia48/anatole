import { test, expect } from "@playwright/test";

test("PME | fictional skills require two confirmations and do not bypass capacity", async ({ page }) => {
  const leaks: string[] = [];
  let probes = 0;
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/**", async (route) => {
    const r = route.request(),
      path = new URL(r.url()).pathname;
    if (/Ardoise|prospectTask|MKT-500|crmTask|Studio%20|manage.*migrate/.test(r.url() + (r.postData() ?? "")))
      leaks.push(path);
    if (path === "/api/account/me") probes++;
    await route.fulfill({ status: path === "/api/account/me" ? 401 : 200, json: {} });
  });
  const ready = page.waitForResponse((r) => r.url().endsWith("/api/account/me"));
  await page.goto("/pme");
  await ready;
  const root = page.getByTestId("pme");
  const btn = (name: string) => root.locator('[data-do="' + name + '"]');
  const task = (key: string) => root.locator('[data-job="' + key + '"]');
  await expect(root.locator("nav button")).toHaveCount(5);
  await root.getByRole("button", { name: /Essayer Studio Ardoise|Try Studio Ardoise/ }).click();
  await expect(root.getByTestId("progress")).toHaveText(/40\s*%/);
  await root.locator("[data-profile=S]").click();
  await expect(root.locator("[data-cv=free]")).toHaveText("12 h");
  await expect(btn("sample")).toHaveCount(0);
  await expect(root.locator("#cv-import")).toContainText(/PDF.+DOCX/);
  await root.locator("[data-cv=consent]").check();
  await expect(root.locator("#exec input[type=file],#exec textarea")).toHaveCount(0);
  await btn("sample").click();
  const form = root.locator("#cv-review");
  await form.locator("[name=id]").fill("S");
  await form.locator("[name=linked]").check();
  await form.locator("[name=employee][value=CRM]").check();
  await btn("accept-cv").click();
  await expect(root.locator("#cv-error")).toBeVisible();
  await expect(root.locator("[data-cv-skill]")).toHaveCount(0);
  await form.locator("[name=lead][value=CRM]").check();
  await btn("accept-cv").click();
  await root.locator("[data-cv-job=M1]").click();
  await task("M1").locator("[data-do=offer-S]").click();
  await task("M1").locator("[data-do=accept]").click();
  await expect(root.locator("[data-person=S]")).toContainText(/4 h disponibles.*8 h \/ 12 h/);
  await task("M2").locator("summary").click();
  await expect(task("M2").locator("[data-fit=S]")).toContainText("4 h / 6 h");
  await expect(task("M2").locator("[data-do=offer-S]")).toHaveCount(0);
  await root.locator("[data-person=S]").click();
  page.once("dialog", (d) => d.accept());
  await root.locator("[data-erase=CRM]").click();
  await expect(root.locator("[data-cv=warning]")).toContainText(/Organiser le suivi des ventes dans le CRM/);
  await expect(root.locator("[data-cv=free]")).toHaveText("4 h");
  expect(await page.evaluate(() => JSON.stringify([sessionStorage, localStorage]))).not.toMatch(
    /Ardoise|crmTask|MKT-500/,
  );
  expect(probes).toBe(1);
  const restored = page.waitForResponse((r) => r.url().endsWith("/api/account/me"));
  await page.reload();
  await restored;
  await expect(root.locator("#exec,#execution-entry")).toHaveCount(0);
  expect(probes).toBe(2);
  expect(leaks).toEqual([]);
  expect(errors).toEqual([]);
});
