import { expect, test } from "@playwright/test";

test("a private macro rule survives closing the page and is checked by the API", async ({ page, context, baseURL }, info) => {
  // Never register a user against a deployed tenant.
  if (!baseURL || !["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname)) throw new Error("Requires a local test API");
  const registration = await context.request.post("/api/account/register", { data: {
    email: `macro-${info.project.name}-${Date.now()}@example.com`,
    password: "E2E-Anatole-31!", display_name: "Alert test", accepted_terms: true, accepted_privacy: true,
  } });
  expect(registration.status()).toBe(201);
  const id = (await registration.json()).user.id;
  const headers = { "X-Anatole-Account": id };
  const endpoint = "/api/notifications/macro";
  const foreign = await context.request.post(endpoint+"/rules", {
    headers: {...headers, Origin: "https://unrelated.invalid"}, data: {},
  });
  expect(foreign.status()).toBe(403);
  const url = "/canada/observatoire?view=alerts";
  await page.goto(url);
  const panel = page.locator("[data-lab-panel]");
  await expect(panel.locator("[name=target]")).toHaveValue("account");
  await expect(panel.locator("[data-cloud]")).not.toBeEmpty();
  await panel.locator('[name=kind]').selectOption("yield");
  await panel.locator('[name=tenor]').selectOption("5Y");
  await panel.locator('[name=level]').fill("-100");
  const saved = page.waitForResponse(r => r.url().endsWith(endpoint+"/rules") && r.request().method()==="POST");
  await panel.locator('form button.primary').click();
  const result = await saved;
  expect(result.status()).toBe(200);
  const rule = (await result.json()).rules[0];
  expect(rule.kind).toBe("yield");
  await page.close();
  expect(context.pages()).toHaveLength(0);
  const read = async () => {
    const res = await context.request.get(endpoint, {headers});
    expect(res.status()).toBe(200);
    return res.json();
  };
  await expect.poll(async () => (await read()).rules[0].last_checked_at, {timeout:32000}).toBeTruthy();
  const snapshot = await read();
  await info.attach("closed-page-check", {contentType:"application/json",body:JSON.stringify({
    pages:context.pages().length,state:snapshot.rules[0].state,checked:snapshot.rules[0].last_checked_at,
    history:snapshot.history_count,unread:snapshot.unread_count,
  })});
  if(process.env.REQUIRE_LIVE_MACRO==="1")expect(snapshot.rules[0].state).toBe("triggered");
  // Remote rates may be blocked on GitHub runners. An unavailable observation must stay silent.
  if (snapshot.rules[0].state === "unavailable") {
    expect(snapshot.history_count).toBe(0);
  } else {
    expect(snapshot.rules[0].state).toBe("triggered");
    expect(snapshot.unread_count).toBe(1);
    expect(snapshot.history_count).toBe(1);
  }
  const reopened = await context.newPage();
  await reopened.goto(url);
  const cloud = reopened.locator('[data-cloud]');
  await expect(cloud.locator('[data-act=toggle]')).toBeVisible();
  await cloud.locator('[data-act=toggle]').click();
  await expect.poll(async () => (await read()).rules[0].active).toBe(false);
  await cloud.locator('[data-act=delete]').click();
  await expect.poll(async () => (await read()).rules).toHaveLength(0);
  await reopened.close();
});

test("coverage stays readable with missing sources and a separate territorial scale",async({page})=>{
  await page.route("**/canada/economic-quality",r=>r.fulfill({json:{
    checked_at:"2026-12-20T12:00:00Z",registry:{unique_count:3,active_count:2,history_count:1,issuers:2},
    economic:9,complete:1,old_issues:1,annual:2,annual_points:20,schedules:1,with_outstanding_schedule:0,
    unavailable:["etf"],alerts:{running:false},updates:{},funds:{status:"unavailable"},
    regions:{YT:{indicators:14,series:13,latest_year:2025,stale:1,schedules:["maturity_plan"]}},
    territories:["YT"],unexpired:{provincial:2},sources:[{name:"test",status:"stale"}]
  }}));
  await page.goto("/canada/observatoire?view=quality");
  const panel=page.locator("[data-lab-panel]");
  await expect(panel).toContainText("14 / 15");
  await expect(panel).toContainText("🟠");
  await expect(panel).toContainText("🔴");
  await expect(panel.locator("[data-csv]")).toBeVisible();
  await page.setViewportSize({width:320,height:760});
  const mobileCell=panel.locator('tbody tr').first().locator('td').nth(1);
  await expect(mobileCell).toHaveAttribute("data-column",/Indicat/);
  await expect(mobileCell).toHaveCSS("display","grid");
  expect(await mobileCell.evaluate(cell=>parseFloat(getComputedStyle(cell).fontSize))).toBeGreaterThanOrEqual(13);
  expect(await mobileCell.evaluate(cell=>cell.getBoundingClientRect().right)).toBeLessThanOrEqual(320);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
});
