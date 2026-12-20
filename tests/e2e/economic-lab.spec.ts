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
