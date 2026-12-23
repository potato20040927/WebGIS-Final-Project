import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright';

const url = process.env.FRONTEND_URL || 'http://127.0.0.1:5173';

test('Kalimantan map, analysis and failure handling', async t => {
  const browser = await chromium.launch({channel: process.env.CHROME_CHANNEL || undefined});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 1280, height: 820}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(12000);
  const click = name => page.getByRole('button', {name, exact: true}).click();
  const output = page.locator('#output');
  const check = async text => {
    try {
      await output.getByText(text, {exact: false}).waitFor();
    } catch (error) {
      console.error(await output.innerText(), errors);
      throw error;
    }
  };
  const tile = key => page.waitForResponse(r =>
    r.url().includes('/api/v1/tiles/' + key + '/') && r.status() === 200
  );

  const provinces = tile('provinces');
  await page.goto(url, {waitUntil: 'domcontentloaded'});
  await page.getByText('6 / 6 圖層可用').waitFor();
  await provinces;
  await click('圖層');
  assert.equal(await page.getByRole('checkbox').count(), 6);
  await click('圖層');
  assert.ok(await page.getByRole('button', {name: '估算損失'}).isDisabled());

  const bounds = await page.locator('#map').boundingBox();
  const point = (dx, dy) => page.mouse.click(bounds.x + bounds.width / 2 + dx,
    bounds.y + bounds.height / 2 + dy);
  // Draw at the initial regional zoom, where even a small box exceeded the old limit.
  await click('繪製多邊形');
  for (const [dx, dy] of [[-26, -26], [26, -26], [26, 26], [-26, 26], [-26, -26]]) {
    await point(dx, dy);
  }
  const regional = page.waitForResponse(r => r.url().endsWith('/analysis/impact'));
  await click('估算損失');
  const large = await regional;
  const [a, , c] = large.request().postDataJSON().geometry.coordinates[0];
  assert.ok(Math.abs(a[0] - c[0]) > 0.5 && Math.abs(a[1] - c[1]) > 0.5);
  assert.equal(large.status(), 200, await large.text());
  assert.ok((await large.json()).results.landuse);
  await check('已計價資產潛在損失');

  const buildings = tile('buildings');
  await click('載入範例');
  await buildings;
  const sample = page.waitForResponse(r => r.url().endsWith('/analysis/impact'));
  await click('估算損失');
  const sampleResponse = await sample;
  assert.equal(sampleResponse.status(), 200, await sampleResponse.text());
  assert.deepEqual(sampleResponse.request().postDataJSON().geometry.coordinates[0][0], [114.584, -3.33]);
  assert.equal((await sampleResponse.json()).total_loss, 154881588977);
  await check('154,881,588,977 IDR');
  await check('125 棟');
  await check('12 段');
  if (process.env.SCREENSHOT) {
    await page.waitForLoadState('networkidle');
    await page.screenshot({path: process.env.SCREENSHOT});
  }
  await click('查詢交集');
  await check('18 筆');
  await check('125 筆');

  const details = page.waitForResponse(r => r.url().includes('/api/v1/features/'));
  await point(0, 0);
  const feature = await (await details).json();
  await page.getByText('#' + feature.id, {exact: false}).waitFor();
  await click('關閉');
  await click('清除範圍');
  await click('繪製多邊形');
  for (const [dx, dy] of [[-70, -60], [70, -60], [70, 60], [-70, 60], [-70, -60]]) {
    await point(dx, dy);
  }
  const analysis = page.waitForResponse(r => r.url().endsWith('/analysis/impact'));
  await click('估算損失');
  const response = await analysis;
  assert.equal(response.status(), 200);
  const {geometry} = response.request().postDataJSON();
  assert.equal(geometry.type, 'Polygon');
  const ring = geometry.coordinates[0];
  assert.deepEqual(ring[0], ring.at(-1));
  assert.ok(ring.every(([x, y]) => Math.abs(x - 114.585) < 0.01 && Math.abs(y + 3.329) < 0.01));
  await check('已計價資產潛在損失');

  await page.route('**/analysis/impact', route => route.fulfill({
    status: 504, headers: {'X-WebGIS-Error': 'landcover-timeout'},
    json: {detail: '土地覆蓋分析逾時'},
  }), {times: 1});
  await click('估算損失');
  await check('土地覆蓋分析逾時');
  assert.equal(await output.locator('.total').count(), 0);
  const retry = page.waitForRequest(r => r.url().endsWith('/analysis/impact'));
  await click('只估算建築與道路');
  const retried = (await retry).postDataJSON();
  assert.deepEqual(retried.layers, ['buildings', 'roads']);
  assert.deepEqual(retried.geometry, geometry);
  await check('建築與道路小計');
  await check('金額不含農地損失');

  await page.route('**/analysis/impact', route => route.fulfill({
    status: 503, json: {detail: '空間資料暫時無法查詢。'},
  }));
  await click('估算損失');
  await check('空間資料暫時無法查詢。');
  assert.equal(await output.locator('.total').count(), 0);
  await click('清除範圍');
  assert.ok(await page.getByRole('button', {name: '估算損失'}).isDisabled());
  await page.unroute('**/analysis/impact');

  await page.setViewportSize({width: 390, height: 844});
  await click('載入範例');
  await click('估算損失');
  await check('154,881,588,977 IDR');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByText('量測 ▾').click();
  await click('兩點距離');
  const mobileMap = await page.locator('#map').boundingBox();
  await page.mouse.click(mobileMap.x + 90, mobileMap.y + 140);
  await page.mouse.click(mobileMap.x + 180, mobileMap.y + 220);
  await page.getByText('長度約').waitFor();
  await check('154,881,588,977 IDR');
  await click('繪製多邊形');
  await page.keyboard.press('Escape');
  await check('154,881,588,977 IDR');
  assert.deepEqual(errors, []);
});
