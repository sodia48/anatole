import { expect, test } from "@playwright/test";

// The first keystroke can arrive between mounting a form and the deferred
// focus callback. Exercise that ordering without a browser-specific delay.
test("PME | late focus does not interrupt the first field in team or skills review", async ({ page }) => {
  await page.route("**/api/**", (r) =>
    r.fulfill({ status: r.request().url().endsWith("/api/account/me") ? 401 : 200, json: {} }),
  );
  const ready = page.waitForResponse((r) => r.url().endsWith("/api/account/me"));
  await page.goto("/pme");
  await ready;
  const root = page.getByTestId("pme");
  await root.getByRole("button", { name: /Ardoise/ }).click();
  const open = async (id: string, field: string) => {
    const held = await root.locator('[data-do="' + id + '"]').evaluate((trigger, selector) => {
      return new Promise<string>((resolve) => {
        const observer = new MutationObserver(() => {
          const input = document.querySelector<HTMLInputElement>(selector);
          if (!input) return;
          observer.disconnect();
          input.focus();
          requestAnimationFrame(() =>
            requestAnimationFrame(() =>
              resolve(
                document.activeElement === input
                  ? "input"
                  : document.activeElement?.getAttribute("id") || "other",
              ),
            ),
          );
        });
        observer.observe(document.body, { childList: true, subtree: true });
        trigger.focus();
        if (!(trigger instanceof HTMLButtonElement)) throw Error("Expected a button");
        trigger.click();
      });
    }, field);
    console.log("First field", id, held);
    expect.soft(held).toBe("input");
  };
  await open("new-person", '#exec [name="alias"]');
  await root.locator('[data-do="close"]').first().click();
  await root.locator("[data-profile=S]").click();
  await root.locator("[data-cv=consent]").check();
  await open("sample", '#cv-review [name="id"]');
});
