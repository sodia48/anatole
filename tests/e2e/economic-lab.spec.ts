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

test('reading screens only load account settings on explicit activation', async ({page,isMobile}, info) => {
  let phase = 'risk';
  // Do not retain raw URLs, cookies, payloads or unrelated requests.
  const visits = new Map<import('@playwright/test').Request, Record<string, string | boolean | number | null>>();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.name));
  page.on('request', request => {
    const url = new URL(request.url());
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
  page.on('response', response => {
    const visit = visits.get(response.request());
    if (!visit) return;
    visit.status = response.status();
    const location = response.headers().location;
    if (location) {
      const url = new URL(location, response.url());
      visit.redirect = url.origin + (url.pathname === '/parametres' ? url.pathname : '/[other]');
    }
  });
  page.on('requestfailed', request => {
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
    expect(errors).toEqual([]);
  } finally {
    await info.attach('settings-network', {
      body: JSON.stringify([...visits.values()]), contentType: 'application/json'
    });
  }
});
