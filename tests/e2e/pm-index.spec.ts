import {expect, test} from '@playwright/test';

for (const language of ['fr', 'en']) {
  test(`Private index distinguishes a build, dated fallback and current data (${language})`, async ({page}) => {
    test.setTimeout(360000);
    await page.addInitScript(language => {
      localStorage.setItem('anatole.appearance-choice.v1', '1');
      localStorage.setItem('anatole.preferences.v0.4', JSON.stringify({
        language, theme: language === 'fr' ? 'dark' : 'blue', density: 'comfortable',
        decimals: 2, defaultRange: '1y', defaultUniverse: 'tsx60',
      }));
    }, language);
    const url = '/marches-prives?view=overview&period=MAX';
    const main = page.locator('[data-pm] .pm-main');
    const status = main.locator('.pm-stamp [role=status]');
    const values = main.locator('.pm-kpis strong');
    const checked = language === 'fr' ? 'Index actualisé' : 'Index updated';
    const pending = language === 'fr' ? 'Actualisation en attente' : 'Refresh pending';
    const building = language === 'fr' ? 'Reconstruction' : 'Rebuilding';
    const pattern = '**/private-markets/overview?*';
    await expect.poll(async () => {
      const res = await page.request.get('/api/anatole/api/v1/private-markets/method?lang=' + language);
      if (!res.ok()) return false;
      const {meta} = await res.json();
      return meta.index_state === 'complete' && !meta.initializing && meta.support > 0 &&
        !!meta.updated_at && !('manifest' in meta);
    }, {timeout: 300000, intervals: [1000, 3000, 10000]}).toBe(true);

    await page.goto(url);
    await expect(status).toContainText(checked);
    await expect(values).toHaveCount(4);
    const original = await values.allTextContents();

    // Only the transition flags and timestamp are synthetic. Reuse this
    // project's actual response so every figure is checked across states.
    let loading = true;
    let undated = false;
    let blocked = false;
    await page.route(pattern, async route => {
      const response = await route.fetch();
      const json = await response.json();
      Object.assign(json.meta, {
        initializing: loading, index_state: loading ? 'initializing' : 'stale',
        index_blocked: blocked ? 'sec' : undefined,
        updated_at: undated ? null : '2025-01-20T15:00:00+00:00',
      });
      loading = false;
      await route.fulfill({response, json});
    });
    await page.reload();
    await expect(main).toContainText(building);
    await expect(values).toHaveCount(0);
    await expect(status).toContainText(pending, {timeout: 30000});
    await expect(status).toContainText('2025');
    await expect(status).not.toContainText(checked);
    await expect(values).toHaveText(original);
    expect(await main.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);

    // Legacy metadata has no reliable build date. The selected period
    // (as_of) must never pass as the timestamp of this index.
    undated = true;
    await page.reload();
    await expect(status).toContainText(pending);
    await expect(status).toContainText('—');
    await expect(status).not.toContainText(/\d/);
    blocked = true;
    undated = false;
    await page.reload();
    await expect(status).toContainText(language === 'fr' ? 'Reprise bloquée' : 'Recovery blocked');
    await expect(status).toContainText('2025');
    await expect(status).not.toContainText(checked);
    await expect(values).toHaveText(original);
    await page.unroute(pattern);
    await page.reload();
    await expect(status).toContainText(checked);
    await expect(status).not.toContainText(pending);
    await expect(values).toHaveText(original);
  });
}
