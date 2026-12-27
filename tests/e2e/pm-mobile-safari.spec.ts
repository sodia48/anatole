import {expect, test, type Page} from '@playwright/test';

const route = '/marches-prives';
const url = route + '?view=overview&period=YTD&market=asset';
const api = '**/private-markets/overview?*';

// Synthetic, deliberately small. The location filter changes both universes.
// No CAD amount for the extra transaction in "all".
function overview(query: URLSearchParams) {
  const market = query.get('market');
  const period = query.get('period');
  const empty = market === 'asset' && period === 'YTD';
  const count = empty ? 0 : market === 'all' ? 2 : 1;
  const amount = empty ? null : 150000;
  return {
    meta: {
      scope_version: 6, funding_filters: true, initializing: false, period,
      start: period === 'MAX' ? '2016-01-01' : '2026-01-01',
      end: query.get('until') || '2026-12-23', as_of: '2026-12-23',
      selection: {market, status: query.get('status') || '', universe: ''},
    },
    references: [{start: '2026-01-01', end: '2026-09-30', segment: 'VC',
      provider: 'Fixture', url: 'https://example.org/', edition: 'Q3'}],
    count, amount, priced: empty ? 0 : 1, top: [],
    history: empty ? [] : [{date: '2026-12', amount, count}],
    combinations: empty ? [] : [{name: 'acquisition', count: 5}],
  };
}

async function setup(page: Page, language: string) {
  await page.addInitScript(language => {
    localStorage.setItem('anatole.appearance-choice.v1','1');
    localStorage.setItem('anatole.preferences.v0.4',JSON.stringify({
      language, theme: language === 'fr' ? 'dark' : 'blue', density: 'comfortable',
      decimals: 2, defaultRange: '1y', defaultUniverse: 'tsx60',
    }));
  }, language);
  await page.route(api, r => r.fulfill({json: overview(new URL(r.request().url()).searchParams)}));
}

for (const language of ['fr','en']) {
  test(`Financing filters, empty scope, periods, history and reset (${language})`, async ({page, isMobile, hasTouch}) => {
    test.setTimeout(100000);
    await setup(page, language);
    const main = page.locator('[data-pm] .pm-main');
    const form = page.locator('[data-pm] [data-filter]');
    const market = form.locator('select[name=market]');
    const date = form.locator('[name=until]');
    const periods = main.locator('.pm-period a');
    const none = main.getByRole('heading',{name:/Aucun financement recensé|No recorded financing/});
    const count = main.locator('.pm-kpis strong').nth(1);
    await page.goto(route);
    await expect(market).toHaveValue('target');
    await expect(count).toHaveText('1');
    await market.selectOption('asset');
    await expect(none).toBeVisible();
    await expect(main.locator('.pm-bars,.pm-kpis')).toHaveCount(0);
    await expect(main.locator('.pm-stamp')).toContainText(/Actif canadien|Canadian asset/);
    await expect(main).toContainText(/Droits de redistribution non confirmés|Redistribution rights unconfirmed/);
    await expect(main).toContainText(/Aucune opération recensée|No documented deals/);
    await expect(date).toHaveValue('');
    await expect(periods).toHaveCount(9);
    await expect(page.locator('[data-feedback-trigger]')).toBeVisible();
    await expect(page.locator('button[title="Anatole Assistant"]')).toBeVisible();
    for (const until of ['', '2026-12-23']) {
      if (until) {
        await date.fill(until);
        await expect(page).toHaveURL(/until=2026-12-23/);
        await expect(main.locator('.pm-period')).toContainText(/Depuis janvier|Since January/);
      }
      for (const width of isMobile ? [320,375,390,393,430] : [1366]) {
        await page.setViewportSize({width, height:isMobile ? 852 : 900});
        await form.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
        const sizes = await form.evaluate(el => {
          const panel = el.closest('[data-fields]')!;
          const frame = panel.getBoundingClientRect();
          const box = el.getBoundingClientRect();
          if (frame.left < 0 || frame.right > innerWidth || panel.scrollWidth > panel.clientWidth + 1 ||
              box.left < frame.left || box.right > frame.right) return false;
          return [...el.querySelectorAll('input,select,a')].every(field => {
            const r = field.getBoundingClientRect();
            return r.left >= box.left && r.right <= box.right && r.height >= 44;
          }) && document.documentElement.scrollWidth <= innerWidth;
        });
        expect(sizes).toBe(true);
        const selected = await market.evaluate((el: HTMLSelectElement) => {
          const field = el.closest('[data-asset]')!;
          const label = el.closest('label')!.getBoundingClientRect();
          const caption = getComputedStyle(field,'::after');
          return label.top <= field.getBoundingClientRect().top + 1 &&
            caption.content.includes(el.selectedOptions[0].text) &&
            el.getBoundingClientRect().height >= parseFloat(caption.height) - 1;
        });
        expect(selected).toBe(true);
        await main.locator('.pm-period').evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
        const rows = await periods.evaluateAll(links => {
          const lines: Record<number,number> = {};
          const frame = links[0].parentElement!.getBoundingClientRect();
          let right = frame.left;
          let line = -1;
          for (const a of links) {
            const r = a.getBoundingClientRect();
            if (r.x < frame.left || r.right > frame.right || r.top < frame.top || r.bottom > frame.bottom ||
                (line === r.y && r.x < right) || r.width < 44 || r.height < 44 || a.scrollHeight > a.clientHeight + 1) return [];
            line = r.y;
            right = r.right;
            if (a.scrollWidth > a.clientWidth + 1 || !a.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))) return [];
            const y = Math.round(r.y);
            lines[y] = (lines[y] || 0) + 1;
          }
          return Object.values(lines);
        });
        expect(rows).toEqual(isMobile ? [4,5] : [9]);
        if (isMobile) {
          const bounds = await page.locator('.app-main').evaluate(el => ({
            bottom: el.getBoundingClientRect().bottom,
            dock: document.querySelector('.mobile-bottom-nav')!.getBoundingClientRect().top,
          }));
          expect(bounds.bottom).toBeLessThanOrEqual(bounds.dock);
          const covered = await page.locator('[data-feedback-trigger],button[title="Anatole Assistant"]').evaluateAll(elements =>
            elements.some(el => el.getBoundingClientRect().bottom > document.querySelector('.mobile-appbar')!.getBoundingClientRect().bottom ||
              document.elementFromPoint(el.getBoundingClientRect().x+22,el.getBoundingClientRect().y+22)?.closest('button') !== el));
          expect(covered).toBe(false);
        }
      }
    }
    const max = main.locator('.pm-period').getByText('MAX',{exact:true});
    if (hasTouch) await max.tap();
    else await max.press('Enter');
    await expect(count).toHaveText('1');
    await expect(market).toHaveValue('asset');
    await expect(date).toHaveValue('2026-12-23');
    await page.goBack();
    await expect(none).toBeVisible();
    await page.reload();
    await expect(market).toHaveValue('asset');
    await expect(date).toHaveValue('2026-12-23');
    await expect(none).toBeVisible();
    const reset = main.getByRole('link',{name:/Réinitialiser|Reset/});
    if (hasTouch) await reset.tap();
    else await reset.press('Enter');
    await expect(market).toHaveValue('target');
    await expect(date).toHaveValue('');
    await expect(count).toHaveText('1');
    await market.selectOption('all');
    await expect(count).toHaveText('2');
    await expect(main.locator('.pm-kpis')).toContainText(/1 sans montant|1 without CAD/);
    await expect(main.locator('a[href*="universe=ma"][href*="kind=acquisition"]')).toContainText('5');
    await expect(main.locator('.pm-tip')).toContainText('2026-12');
  });
}

test('Unavailable or incomplete data is not a verified zero', async ({page}) => {
  await setup(page, 'fr');
  const main = page.locator('[data-pm] .pm-main');
  for (const mode of ['initializing','unavailable','missing','mismatch']) {
    await page.route(api, r => {
      const data = overview(new URL(r.request().url()).searchParams);
      if (mode === 'unavailable') return r.fulfill({status:502});
      data.meta.initializing = mode === 'initializing';
      if (mode === 'mismatch') data.meta.selection.market = 'all';
      return r.fulfill({json: mode === 'missing' ? {...data,count:null} : data});
    }, {times:1});
    await page.goto(url);
    if (mode === 'initializing') await expect(main.getByRole('status')).toContainText('Reconstruction');
    else await expect(main.getByRole('alert')).toContainText('indisponibles');
    await expect(main).not.toContainText(/Aucun financement|Aucune opération/);
  }
  await main.getByRole('link',{name:'Réessayer'}).click();
  await expect(main).toContainText('Aucun financement recensé');
});

test('An invalid date cannot strand a valid request or undo a newer filter', async ({page}) => {
  await setup(page, 'fr');
  const main = page.locator('[data-pm] .pm-main');
  const date = page.locator('[data-filter] [name=until]');
  const count = main.locator('.pm-kpis strong').nth(1);
  const calls: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(api, async r => {
    const q = new URL(r.request().url()).searchParams;
    calls.push(q.get('until') || '');
    if (q.get('until') === '2026-12-22') await gate;
    if (q.get('until') === '2026-12-21') await late;
    return r.fulfill({json: overview(q)});
  });
  let finish!: () => void;
  const late = new Promise<void>(resolve => { finish = resolve; });
  await page.goto(route);
  await expect(count).toHaveText('1');
  await date.fill('2026-12-22');
  await expect.poll(() => calls.length).toBe(2);
  await expect(main).toHaveAttribute('aria-busy','true');
  await date.evaluate(el => el.addEventListener('invalid', () => el.setAttribute('data-refused','yes'), {once:true}));
  await date.fill('2015-12-31');
  await expect(date).toHaveAttribute('data-refused','yes');
  await expect(page.locator('input[name=until]:invalid')).toBeVisible();
  await expect(count).toHaveText('1');
  release();
  await expect(main).toHaveAttribute('aria-busy','false',{timeout:5000});
  await expect(main.locator('.pm-stamp span:first-child')).toContainText('22 déc.');
  await expect(page).toHaveURL(/until=2026-12-22/);
  await expect(count).toHaveText('1');
  await expect(main.getByRole('alert')).toHaveCount(0);
  // Retain another response until its replacement is on screen.
  await date.fill('2026-12-21');
  await expect.poll(() => calls.length).toBe(3);
  await date.fill('2026-12-23');
  await expect.poll(() => calls.length).toBe(4);
  await expect(main.locator('.pm-stamp span:first-child')).toContainText('23 déc.');
  finish();
  expect(calls).toHaveLength(4);
  expect(calls).not.toContain('2015-12-31');
  await expect(main).toHaveAttribute('aria-busy','false');
  await expect(main.locator('.pm-stamp span:first-child')).toContainText('23 déc.');
});
