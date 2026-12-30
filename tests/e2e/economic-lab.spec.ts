import { test,expect } from '@playwright/test';

const path = '/canada/observatoire?view=';
const bond = '/taux-obligations/marches?view=';
test.beforeEach(async ({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('anatole.appearance-choice.v1','1');
    localStorage.setItem('anatole.preferences.v0.4',JSON.stringify({language:'fr',theme:'dark',density:'comfortable',decimals:2,defaultRange:'1y',defaultUniverse:'tsx60'}));
  });
});
test('risk, income dates, renewal and keyboard navigation',async ({page})=>{
  const reactErrors:string[]=[];
  page.on('pageerror',error=>reactErrors.push(error.message));
  page.on('console',msg=>{if(msg.type()==='error'&&/hydration|react error #418/i.test(msg.text()))reactErrors.push(msg.text())});
  await page.goto(bond+'risk');
  const panel=page.locator('[data-lab-panel]');
  await expect(panel.locator('.stat')).toHaveCount(9);
  const value = panel.locator('.stat strong').first();
  const par = await value.innerText();
  await panel.locator('[name=yieldPct]').fill('7');
  await panel.locator('[name=yieldPct]').press('Tab');
  await expect(value).not.toHaveText(par);
  await page.locator('[data-tool=income]').first().click();
  await expect(panel.locator('tbody tr')).toHaveCount(10);
  await panel.locator('[name=freq]').selectOption("4");
  await expect(panel.locator('tbody tr')).toHaveCount(20);
  await page.goto(path+'renewal');
  await expect(panel.locator('tbody tr')).toHaveCount(6);
  await panel.locator('[name=term]').fill('30');
  await panel.locator('[name=term]').press('Tab');
  await expect(panel.locator('.result .notice')).toBeVisible();
  expect(reactErrors).toEqual([]);
});
test('13 regions, keyboard access, saved comparison and CSV',async ({page})=>{
  const get=async (url:string)=>(await page.request.get('/api/anatole/api/v1/canada/'+url)).json();
  // Use the actual verified annual snapshot. Exclude live debt-source calls in CI.
  const response=await get('public-finance');
  expect(response.series.length).toBeGreaterThan(400);
  await page.route('**/canada/public-finance*',r=>r.fulfill({json:response}));
  await page.goto(path+'map');
  const panel=page.locator('[data-lab-panel]');
  await expect(panel.locator('path[data-region]')).toHaveCount(13);
  await panel.locator('[name=region]').selectOption('ON');
  const csv=page.waitForEvent('download');
  await panel.locator('[data-export]').click();
  expect((await csv).suggestedFilename()).toContain('csv');
  await panel.locator('[data-region=QC]').press('Enter');
  await expect(page).toHaveURL(/view=province&region=QC/);
  await expect(panel.locator('[data-tab]')).toHaveCount(10);
  await page.goto(path+'compare');
  await panel.locator('[data-save]').click();
  await page.reload();
  await expect(panel.locator('.viz').first()).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('anatole:eco:comparison:v1'))).toContain('QC');
});
test('alert preferences deduplicate and persist locally',async ({page})=>{
  await page.route('**/fixed-income/rates',r=>r.fulfill({json:{series:{'10Y':{history:[['2026-01-02',3.5]]}}}}));
  await page.goto(path+'alerts');
  const panel=page.locator('[data-lab-panel]');
  await panel.locator('form button').click();
  await expect(panel.locator('tbody')).toContainText('3,5');
  await panel.locator('form button').click();
  await expect(panel.locator('tbody tr')).toHaveCount(1);
  await page.reload();
  await panel.locator('[data-delete]').click();
  await expect(panel.locator('tbody tr')).toHaveCount(0);
});

// An automatic test fixture starts before beforeEach creates the page. Its teardown
// runs after context.close(), so a late RSC cannot escape the final attachment.
const settingsTest = test.extend<{ proof: { finish?: () => Promise<void> } }>({
  proof: [async ({}, use) => {
    const proof: { finish?: () => Promise<void> } = {};
    await use(proof);
    if (!proof.finish) throw new Error('Missing settings observation');
    await proof.finish();
  }, { auto: true }]
});

settingsTest('reading screens only load account settings on explicit activation', async ({page,isMobile,proof}, info) => {
  const context = page.context();
  let closed = false;
  context.once('close', () => { closed = true; });
  let phase = 'risk';
  // Do not retain raw URLs, cookies, payloads or unrelated requests.
  const pending = new Set<import('@playwright/test').Request>();
  let drainedAt = 0;
  const finish = (request: import('@playwright/test').Request) => {
    if (pending.delete(request) && !pending.size) drainedAt = performance.now();
  };
  const visits = new Map<import('@playwright/test').Request, Record<string, string | boolean | number | null>>();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.name));
  context.on('request', request => {
    const url = new URL(request.url());
    // The router queues more segments behind other fetches. Track the whole
    // activation burst in memory, recording metadata only for settings.
    if (phase === 'activation' || url.pathname === '/parametres') pending.add(request);
    if (url.pathname !== '/parametres') return;
    const headers = request.headers();
    visits.set(request, {
      phase, origin: url.origin, path: url.pathname,
      account: url.searchParams.get('section') === 'account', rscQuery: url.searchParams.has('_rsc'),
      navigation: request.isNavigationRequest(), resource: request.resourceType(),
      rsc: headers.rsc ?? null, prefetch: headers['next-router-prefetch'] ?? null,
      tree: headers['next-router-segment-prefetch'] === '/_tree',
      status: null, redirect: null, failed: false
    });
  });
  context.on('response', response => {
    const visit = visits.get(response.request());
    if (!visit) return;
    visit.status = response.status();
    const location = response.headers().location;
    if (location) {
      const url = new URL(location, response.url());
      visit.redirect = url.origin + (url.pathname === '/parametres' ? url.pathname : '/[other]');
    }
  });
  context.on('requestfinished', finish);
  context.on('requestfailed', request => {
    finish(request);
    const visit = visits.get(request);
    if (visit) visit.failed = true;
  });
  try {
    const panel = page.locator('[data-lab-panel]');
    await page.goto(bond + 'risk');
    await expect(panel.locator('.stat')).toHaveCount(9);
    phase = 'income';
    await page.locator('[data-tool=income]').first().click();
    await expect(panel.locator('tbody tr')).toHaveCount(10);
    phase = 'renewal';
    await page.goto(path + 'renewal');
    await expect(panel.locator('tbody tr')).toHaveCount(6);
    phase = 'menu';
    if (isMobile) await page.locator('.mobile-appbar button[aria-controls="anatole-sidebar"]').tap();
    const account = page.locator('#anatole-sidebar .account-status');
    await expect(account).toHaveAttribute('href', '/parametres?section=account');
    await account.scrollIntoViewIfNeeded();
    await expect(account).toBeInViewport();
    await account.focus();
    await expect(account).toBeFocused();
    await page.evaluate(() => new Promise<void>(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect([...visits.values()]).toEqual([]);
    phase = 'activation';
    if (isMobile) await account.tap();
    else await account.press('Enter');
    await expect(page).toHaveURL('/parametres?section=account');
    await expect(page.getByRole('heading', {name: 'Compte et sécurité', exact: true})).toBeVisible();
    // A same-document transition can inherit the old document's networkidle.
    // Use Playwright's 500 ms idle criterion from this activation only. Every
    // request is observed, even between polls and during fixture teardown.
    await expect.poll(() => visits.size > 0 && pending.size === 0 &&
      drainedAt > 0 && performance.now() - drainedAt >= 500, {
      timeout: 15_000, message: 'Account settings requests must finish after activation'
    }).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    proof.finish = async () => {
      try {
        expect(closed).toBe(true);
        expect(pending.size).toBe(0);
        expect(visits.size).toBeGreaterThan(0);
        for (const visit of visits.values()) {
          expect(visit).toMatchObject({
            phase: 'activation', origin: 'https://localhost:3000', path: '/parametres', failed: false
          });
          expect(visit.status).toBeGreaterThanOrEqual(200);
          expect(visit.status).toBeLessThan(300);
        }
        expect(errors).toEqual([]);
      } finally {
        await info.attach('settings-network', {
          body: JSON.stringify([...visits.values()]), contentType: 'application/json'
        });
      }
    };
  }
});
