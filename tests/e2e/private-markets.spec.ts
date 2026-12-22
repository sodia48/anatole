import {test, expect, type Page} from '@playwright/test';

const path = '/marches-prives';
const api = '/api/anatole/api/v1/private-markets';
const personal = '/api/notifications/private-markets';
const root = '[data-pm]';

async function ready(page:Page) {
  const main = page.locator(root+' .pm-main');
  await expect(main).toHaveAttribute('aria-busy','false',{timeout:90000});
  await expect(main.locator('[role=alert]')).toHaveCount(0);
  await expect(main).not.toContainText(/NaN|undefined|\[object Object\]|<a class/);
  expect(await main.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(2);
  return main;
}

async function open(page:Page, query:string) {
  await page.goto(path+query);
  return ready(page);
}

test.beforeEach(async ({page},info)=>{
  test.setTimeout(125000);
  await page.addInitScript(english=>{
    localStorage.setItem('anatole.appearance-choice.v1','1');
    localStorage.setItem('anatole.preferences.v0.4',JSON.stringify({language:english?'en':'fr',theme:english?'blue':'dark',density:'comfortable',decimals:2,defaultRange:'1y',defaultUniverse:'tsx60'}));
  },info.title.startsWith('English comparison'));
});

test('Dashboard retries a cold start and exposes monthly observations to keyboard users',async({page})=>{
  await page.route('**/private-markets/overview?*',r=>r.fulfill({status:503,headers:{'Retry-After':'1'}}),{times:1});
  const main=await open(page,'?view=overview&period=MAX');
  await expect(main.locator('.pm-kpis strong')).toHaveCount(4);
  await expect(main.locator('tbody tr')).toHaveCount(10);
  const amount=main.locator('.pm-kpis [data-money]').first();
  const short=await amount.innerText();
  const precise=await amount.getAttribute('data-money');
  await amount.focus();
  await expect(amount).toHaveText(precise!);
  await amount.press('Tab');
  await expect(amount).toHaveText(short);
  const bars=main.locator('.pm-bars button');
  await bars.first().focus();
  await expect(main.locator('.pm-tip')).toHaveText((await bars.first().getAttribute('aria-label'))!);
  await main.locator('.pm-toggle input[value=count]').check();
  await expect(main.locator('.pm-toggle input[value=count]')).toBeChecked();
  await main.locator('.pm-period a[href*="period=1Y"]').click();
  await expect(page).toHaveURL(/period=1Y/);
  await ready(page);
  await page.locator('.pm-head a[href*="view=method"]').click();
  await ready(page);
  await expect(main).toContainText('CC BY 4.0');
  await expect(main).toContainText('Form D');
});

test('National directory, instant search and permanent company and investor links',async({page})=>{
  const main=await open(page,'?view=companies');
  await expect(main.locator('.pm-results tbody tr')).toHaveCount(20);
  await main.locator('a[href*="page=2"]').first().click();
  await expect(page).toHaveURL(/page=2/);
  await ready(page);
  await page.locator(root+' input[name=q]').fill('Vention');
  await expect(page).toHaveURL(/q=Vention/);
  await ready(page);
  await main.locator('a[href$="/entreprise/ca-vention"]').first().click();
  await expect(page).toHaveURL(/\/entreprise\/ca-vention/);
  await ready(page);
  await expect(page.locator(root+' h1')).toContainText('Vention');
  const timeline=main.locator('.pm-line').first();
  await timeline.locator('summary').first().click();
  await expect(timeline.locator('details[open] a[href^="https://"]').first()).toBeVisible();
  await timeline.locator('details[open] a[href*="/investisseur/"]').first().click();
  await expect(page).toHaveURL(/\/investisseur\/inv-/);
  await ready(page);
  await expect(main.locator('a[href$="/entreprise/ca-vention"]').first()).toBeVisible();
});

test('Investor tables keep 14px cells on phones and tablets',async({page,isMobile})=>{
  if (!isMobile) await page.setViewportSize({width:768,height:1024});
  const main=await open(page,'?view=investors&market=canada');
  const checkCells=async(selector:string)=>{
    const table=main.locator(selector);
    await expect(table.locator('tbody td').first()).toBeVisible();
    const sizes=await table.locator('th,td').evaluateAll(cells=>
      [...new Set(cells.map(cell=>getComputedStyle(cell).fontSize))]);
    expect(sizes).toEqual(['14px']);
    expect(await main.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(2);
  };
  await checkCells('#deals table');
  await main.locator('#deals a[href*="/investisseur/"]').first().click();
  await expect(page).toHaveURL(/\/investisseur\/inv-/);
  await ready(page);
  await checkCells('.iv-table table');
  await main.locator('#activity summary').first().click();
  await checkCells('#activity table');
});

test('The screener combines geography, sector, amount and date and exports a scoped CSV',async({page})=>{
  const main=await open(page,'?view=screener');
  const form=page.locator(root+' [data-filter]');
  await form.locator('[name=province]').selectOption('QC');
  await form.locator('[name=sector]').selectOption('Intelligence artificielle');
  await form.locator('[name=min_amount]').fill('5000000.01');
  await form.locator('[name=since]').fill('2025-01-01');
  await expect(page).toHaveURL(/since=2025-01-01/);
  await ready(page);
  await expect(main.locator('.pm-results')).toContainText('Vention');
  const url=await main.locator('a[href*="companies.csv"]').getAttribute('href');
  expect(url).toContain('province=QC');
  expect(url).toContain('min_amount=5000000.01');
  const csv=await page.request.get(url!);
  expect(csv.status()).toBe(200);
  expect(csv.headers()['content-type']).toContain('text/csv');
  await page.reload();
  await ready(page);
  await expect(form.locator('[name=province]')).toHaveValue('QC');
  await form.locator('[name=q]').fill('no-match-for-this-specific-name-00009123');
  await expect(main.locator('.pm-results')).toContainText('Aucune donnée');
});

test('Mobile deal, radar, investor, news and network views use records from the public API',async({page})=>{
  await page.setViewportSize({width:320,height:740});
  const main=await open(page,'?view=deals');
  await main.locator('.pm-line summary').first().click();
  await expect(main.locator('.pm-line details[open] a[href^="https://"]').first()).toBeVisible();
  await open(page,'?view=radar');
  await expect(main.locator('.pm-results .pm-chip').first()).toBeVisible();
  await open(page,'?view=news');
  await expect(main.locator('.pm-kpis strong')).toHaveCount(3);
  await expect(main.locator('article a[href^="https://"]').first()).toBeVisible();
  await open(page,'?view=investors');
  await expect(main.locator('.pm-results a[href*="/investisseur/"]').first()).toBeVisible();
  await main.locator('a[href*="view=network"]').click();
  await ready(page);
  const node=main.locator('.pm-net [data-node]').first();
  const id=await node.getAttribute('data-node');
  await node.click();
  await expect(main.locator('[name=node]')).toHaveValue(id!);
  await expect(main.locator('.pm-net path').first()).toBeAttached();
});

test('English comparison distinguishes a dated valuation from funding',async({page})=>{
  const main=await open(page,'?view=compare&ids=ca-clio,ca-vention');
  await expect(main).toContainText('Historical valuation');
  await expect(main).toContainText('Funding');
  await expect(main.locator('thead a.pm-remove')).toHaveCount(2);
  await main.locator('thead a.pm-remove').first().click();
  await ready(page);
  await expect(main.locator('thead a.pm-remove')).toHaveCount(1);
  await main.locator('[data-find]').fill('Clio');
  await main.locator('[data-options] a[href*="ca-clio"]').first().click();
  await expect(main.locator('thead a.pm-remove')).toHaveCount(2);
});

test('Canada 360 switches to a private layer with regional drill-down',async({page})=>{
  await open(page,'?view=map');
  await page.goto('/canada/observatoire?view=map&layer=private&region=QC');
  const panel=page.locator('[data-lab-panel]');
  await expect(panel.locator('.pm-geo path')).toHaveCount(13);
  await expect(panel.locator('[name=region]')).toHaveValue('QC');
  await panel.locator('.pm-geo a[href*="province=QC"]').press('Enter');
  await expect(page).toHaveURL(/marches-prives.*province=QC/);
  const main=await ready(page);
  await expect(main.locator('.pm-geo path')).toHaveCount(13);
  await expect(main.locator('a[href*="city="]').first()).toBeVisible();
});

test('Public support uses the full index and explains commitment status',async({page})=>{
  test.setTimeout(360000);
  await expect.poll(async()=>{
    const res=await page.request.get(api+'/method?lang=fr');
    if(!res.ok())return false;
    const {meta}=await res.json();
    return !meta.initializing&&meta.support>0;
  },{timeout:300000,intervals:[1000,3000,10000]}).toBe(true);
  const main=await open(page,'?view=support');
  await expect(main.locator('.pm-grid table')).toHaveCount(2);
  await main.locator('.pm-line summary').first().click();
  await expect(main.locator('details[open] a[href^="https://"]').first()).toBeVisible();
  await expect(main).toContainText('versements');
});

test('Private markets answers link back to a scoped search and cite supporting evidence', async ({page}) => {
  await open(page, '?view=investors');
  await page.locator('button[aria-label="Ouvrir Anatole Assistant"]').click();
  const dialog=page.getByRole('dialog',{name:'Anatole Assistant'});
  await dialog.locator('#global-assistant-question').fill('Qui investit dans l’intelligence artificielle au Canada ?');
  await dialog.locator('button[type=submit]').click();
  const log=dialog.getByRole('log');
  const action=log.locator('a[href^="/marches-prives?view=investors"]');
  await expect(action).toBeVisible();
  await expect(action).toHaveAttribute('href',/sector=Intelligence\+artificielle/);
  await log.locator('details summary').first().click();
  await expect(log.locator('details[open] a[href^="https://"]').first()).toBeVisible();
  await action.click();
  await expect(page).toHaveURL(/view=investors&lang=fr&sector=Intelligence\+artificielle/);
  await ready(page);
});

test('Local account saves an isolated favorite, alert and search across visits',async({context,page,baseURL},info)=>{
  test.skip(!baseURL||!['localhost','127.0.0.1'].includes(new URL(baseURL).hostname),'Requires local test accounts');
  const registration=await context.request.post('/api/account/register',{data:{
    email:`pm-${info.project.name}-${Date.now()}@example.com`,password:'E2E-Anatole-PM!',display_name:'Private markets test',accepted_terms:true,accepted_privacy:true
  }});
  expect(registration.status()).toBe(201);
  const main=await open(page,'/entreprise/ca-vention');
  await main.locator('[data-action=favorite]').click();
  await expect(main.locator('[data-action=unfavorite]')).toBeVisible();
  await main.locator('[name=alert]').selectOption('funding');
  const saved=page.waitForResponse(r=>r.url().endsWith(personal)&&r.request().method()==='POST');
  await main.locator('[data-action=alert]').click();
  expect((await saved).status()).toBe(200);
  await open(page,'?view=screener&province=QC');
  await main.locator('[data-save] input').fill('Québec');
  await main.locator('[data-action=save]').click();
  await expect(main.locator('[data-save] [role=status]')).toContainText('Enregistré');
  await open(page,'?view=watch');
  await expect(main.locator('a[href$="/entreprise/ca-vention"]')).toBeVisible();
  await expect(main.locator('a[href*="province=QC"]')).toBeVisible();
  await main.locator('[data-action=toggle_alert]').click();
  await expect(main.locator('[data-action=toggle_alert]')).toHaveText('Activer');
  const cross=await context.request.get(personal,{headers:{'X-Anatole-Account':'00000000-0000-4000-8000-000000000000'}});
  expect(cross.status()).toBe(409);
});

test('Documented placement scopes, keyboard panels and counterparty evidence',async({page})=>{
  const main=await open(page,'/entreprise/sec-0001113260');
  await expect(main.locator('.pm-hero')).toContainText('RDUFF');
  const tabs=main.locator('.pm-switch');
  await tabs.getByRole('button',{name:/financement/i}).press('Enter');
  const panel=main.locator('.pm-pane:visible');
  await expect(panel.locator('a').filter({hasText:'Form D'})).toHaveCount(2);
  await expect(panel.locator('meter').first()).toBeVisible();
  await tabs.getByText('Écosystème',{exact:true}).click();
  await panel.getByRole('button',{name:'Pan American Silver'}).click();
  await expect(panel.locator('details[open]')).toContainText('65 %');
  await tabs.getByText('Géographie',{exact:true}).click();
  await panel.locator('button[data-place="PE"]').click();
  await expect(panel.locator('details:visible')).toHaveCount(2);
  await expect(panel.locator('details:visible').first()).toContainText('Tierra Roja');
  const region=await open(page,'?view=map&province=QC');
  await expect(region.locator('summary').filter({hasText:'Matawinie'}).first()).toBeVisible();
});
