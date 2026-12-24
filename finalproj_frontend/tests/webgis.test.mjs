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
  const edit = async name => {
    await click('編輯 ▾');
    await click(name);
  };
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
  await page.locator('#layerlist input').first().waitFor({state: 'attached'});
  await provinces;
  await click('圖層');
  assert.equal(await page.locator('#connection').textContent(), '');
  assert.equal(await page.getByText('土地圖層 · 擇一顯示').count(), 0);
  assert.equal(await page.locator('#layerlist input:enabled').count(), 8);
  assert.equal(await page.locator('#layerlist button').count(), 0);
  await click('野火分析');
  assert.ok(await page.getByRole('button', {name: '估算損失'}).isDisabled());
  await click('關閉分析');

  const bounds = await page.locator('#map').boundingBox();
  const point = (dx, dy) => page.mouse.click(bounds.x + bounds.width / 2 + dx,
    bounds.y + bounds.height / 2 + dy);
  // Draw at the initial regional zoom, where even a small box exceeded the old limit.
  await edit('繪製多邊形');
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

  await edit('載入農林範例');
  await click('估算損失');
  await check('3,262,044,761,583 IDR');
  const forest = output.locator('.result').filter({hasText: '假設林地'});
  assert.equal(await forest.locator('strong').innerText(), '476,330,442,409');
  const crops = output.locator('.result').filter({hasText: '農作物與油棕'});
  assert.equal(await crops.locator('strong').innerText(), '2,003,335,255,959');
  await check('全部樹木 5,217.4 ha');
  if (process.env.FOREST_SCREENSHOT) await page.screenshot({path: process.env.FOREST_SCREENSHOT});
  const trees = output.locator('.land-use details[open]');
  await trees.getByText('果園（名稱提及油棕）', {exact: true}).waitFor();
  await trees.getByText('森林', {exact: true}).waitFor();
  await trees.getByText('無 OSM 覆蓋', {exact: true}).waitFor();
  const toggle = output.locator('.land-use button');
  await toggle.scrollIntoViewIfNeeded();
  await page.waitForLoadState('networkidle');
  const map = page.locator('#map .ol-layers');
  const before = await map.screenshot();
  await click('在地圖顯示樹木細分');
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  await page.waitForFunction(() => treeLayer.getSource()?.getImageExtent()?.length === 4);
  await page.waitForLoadState('networkidle');
  assert.notDeepEqual(await map.screenshot(), before);
  if (process.env.OVERLAY_SCREENSHOT) await page.screenshot({path: process.env.OVERLAY_SCREENSHOT});
  await click('隱藏樹木細分');
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  await click('在地圖顯示樹木細分');
  await edit('載入範例');
  assert.equal(await page.evaluate(() => treeLayer.getSource()), null);
  await click('圖層');
  const buildings = tile('buildings');
  await page.getByRole('checkbox', {name: '建築'}).check();
  await buildings;
  await click('野火分析');
  const sample = page.waitForResponse(r => r.url().endsWith('/analysis/impact'));
  await click('估算損失');
  const sampleResponse = await sample;
  assert.equal(sampleResponse.status(), 200, await sampleResponse.text());
  assert.deepEqual(sampleResponse.request().postDataJSON().geometry.coordinates[0][0], [114.584, -3.33]);
  const {total_loss: total, results} = await sampleResponse.json();
  // PostGIS geography area differs by a fraction of a cm² on arm64 and amd64.
  assert.equal(results.buildings.count, 125);
  assert.equal(results.roads.count, 12);
  assert.ok(Math.abs(results.buildings.affected_area_m2 - 17870.91095) < 0.0001);
  assert.equal(total, results.buildings.loss + results.roads.loss + results.landuse.loss);
  assert.ok(Math.abs(total - 154881588977) <= 1000);
  const sampleLabel = total.toLocaleString('en-US') + ' IDR';
  await check(sampleLabel);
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
  await edit('清除範圍');
  await edit('繪製多邊形');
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
  await check('本次金額不含假設林地、農作物與油棕的損失');

  await page.route('**/analysis/impact', route => route.fulfill({
    status: 503, json: {detail: '空間資料暫時無法查詢。'},
  }));
  await click('估算損失');
  await check('空間資料暫時無法查詢。');
  assert.equal(await output.locator('.total').count(), 0);
  await edit('清除範圍');
  await click('野火分析');
  assert.ok(await page.getByRole('button', {name: '估算損失'}).isDisabled());
  await page.unroute('**/analysis/impact');

  await page.setViewportSize({width: 390, height: 844});
  await edit('載入範例');
  await click('估算損失');
  await check(sampleLabel);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByText('量測 ▾').click();
  await click('兩點距離');
  const mobileMap = await page.locator('#map').boundingBox();
  await page.mouse.click(mobileMap.x + 90, mobileMap.y + 140);
  await page.mouse.click(mobileMap.x + 180, mobileMap.y + 220);
  await page.getByText('長度約').waitFor();
  await click('野火分析');
  await check(sampleLabel);
  await edit('繪製多邊形');
  await page.keyboard.press('Escape');
  await click('野火分析');
  await check(sampleLabel);
  assert.deepEqual(errors, []);
});

test('overview and individual features use the map zoom and respond to the layer switches', async t => {
  const browser = await chromium.launch({channel: process.env.CHROME_CHANNEL || undefined});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 1280, height: 800}});
  page.setDefaultTimeout(18000);
  const click = name => page.getByRole('button', {name, exact: true}).click();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', r => {
    if (r.url().includes('/api/v1/tiles/') && !r.ok()) errors.push(r.url());
  });
  await page.goto(url);
  await page.locator('#layerlist input').first().waitFor({state: 'attached'});
  const map = page.locator('#map');
  const rendered = page.locator('#map .ol-layers');
  assert.ok((await map.boundingBox()).height > 650);
  assert.ok(await page.locator('#analysis').isHidden());
  const layers = [
    ['土地使用 · OSM', 'landuse', 5], ['道路', 'roads', 10],
    ['設施', 'pois', 13], ['建築', 'buildings', 13], ['歷史火點', 'fire_events', 9],
  ];
  for (const [label, key] of layers) {
    await click('全區');
    await click('圖層');
    const zoom = Number((await page.locator('#zoom').innerText()).split('Z')[1]);
    const checkbox = page.getByRole('checkbox', {name: label, exact: true});
    const status = page.locator('.layer-row').filter({has: checkbox}).locator('small');
    const tileAt = z => page.waitForResponse(r =>
      r.url().includes('/api/v1/tiles/' + key + '/' + z + '/') && r.status() === 200);
    await page.waitForLoadState('networkidle');
    const before = await rendered.screenshot();
    const overview = tileAt(zoom);
    await checkbox.check();
    assert.ok((await (await overview).body()).length > 0);
    await status.filter({hasText: /已開啟|起顯示細節/}).waitFor();
    assert.ok(!before.equals(await rendered.screenshot()), label + ' should change the map');
    await checkbox.uncheck();
    assert.ok(!await checkbox.isChecked());
    assert.equal(await page.locator('#zoom').innerText(), '目前層級 Z' + zoom);
  }

  // Use the existing analysis example to reach street zoom without moving the map on toggle.
  await click('編輯 ▾');
  await click('載入範例');
  await click('圖層');
  const streetZoom = Number((await page.locator('#zoom').innerText()).split('Z')[1]);
  for (const [label, key, detail] of layers) {
    const checkbox = page.getByRole('checkbox', {name: label, exact: true});
    assert.ok(streetZoom >= detail);
    // Empty tiles (204) are expected where the example has no matching features.
    const individual = page.waitForResponse(r =>
      r.url().includes('/api/v1/tiles/' + key + '/' + streetZoom + '/') && r.ok());
    await checkbox.check();
    await individual;
    await page.locator('.layer-row').filter({has: checkbox}).getByText('已開啟 · 個別圖徵').waitFor();
    await checkbox.uncheck();
  }
  assert.deepEqual(errors, []);
});

test('land cover, OSM and combined legend follow the visible layers', async t => {
  const browser = await chromium.launch({channel: process.env.CHROME_CHANNEL || undefined});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 1360, height: 880}});
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', r => {
    if (r.url().includes('/api/') && !r.ok()) errors.push(r.url());
  });
  await page.goto(url);
  await page.locator('#layerlist input').first().waitFor({state: 'attached'});
  const click = name => page.getByRole('button', {name, exact: true}).click();
  const layer = name => page.getByRole('checkbox', {name, exact: true});
  const legend = page.locator('#legend');
  const tiles = page.locator('#map .ol-layers');
  const rendered = () => page.evaluate(() => new Promise(resolve => {
    map.once('rendercomplete', () => resolve(true));
    map.render();
  }));
  const cover = layer('土地覆蓋 · 2020');
  const osm = layer('土地使用 · OSM');
  const combined = layer('整合土地利用');
  await click('圖層');
  await layer('省界').uncheck();
  assert.ok(await legend.isHidden());
  const rasterResponse = page.waitForResponse(r => r.url().includes('/tiles/landcover/'));
  await cover.check();
  assert.equal((await rasterResponse).headers()['content-type'], 'image/png');
  await legend.getByText('工業油棕園').waitFor();
  await rendered();
  const raster = await tiles.screenshot();
  if (process.env.LEGEND_SHOT) await page.screenshot({path: process.env.LEGEND_SHOT + '-raster.png'});
  await osm.check();
  await legend.getByText('果園', {exact: true}).waitFor();
  assert.ok(!await cover.isChecked());
  assert.equal(await legend.getByText('工業油棕園').count(), 0);
  await rendered();
  const vector = await tiles.screenshot();
  assert.ok(!vector.equals(raster));
  await combined.check();
  assert.ok(!await osm.isChecked());
  await legend.getByText('OSM 土地使用 · 斜紋').waitFor();
  await legend.getByText('2020 土地覆蓋 · 底色').waitFor();
  assert.ok(await legend.locator('.hatch').count() >= 19);
  await rendered();
  const both = await tiles.screenshot();
  assert.ok(!both.equals(vector) && !both.equals(raster));
  if (process.env.LEGEND_SHOT) await page.screenshot({path: process.env.LEGEND_SHOT + '-combined.png'});
  await layer('省界').check();
  await click('關閉圖層');
  assert.ok(await legend.isVisible());
  await click('編輯 ▾');
  await click('載入農林範例');
  await click('關閉分析');
  await rendered();
  if (process.env.LEGEND_SHOT) await page.screenshot({path: process.env.LEGEND_SHOT + '-detail.png'});
  const point = await page.evaluate(() => map.getPixelFromCoordinate(ol.proj.fromLonLat([117.06, 2.28])));
  await page.locator('#map').click({position: {x: point[0], y: point[1]}});
  await page.locator('.info').getByText('OSM 用地', {exact: true}).waitFor();
  await page.locator('.info').getByText('2020 圖面取樣', {exact: true}).waitFor();
  await click('關閉');
  await page.setViewportSize({width: 390, height: 844});
  await click('圖層');
  await legend.locator('summary').scrollIntoViewIfNeeded();
  assert.ok(await page.locator('#sidebar #legend').isVisible());
  await combined.uncheck();
  await layer('省界').uncheck();
  assert.ok(await legend.isHidden());
  assert.deepEqual(errors, []);
});
