import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {createServer} from 'node:http';
import test from 'node:test';
import {chromium} from 'playwright';

const root = new URL('../dist/', import.meta.url);

test('static site contains only browser assets and no project data', async () => {
  const files = await readdir(root, {recursive: true});
  assert.ok(files.includes('vendor/LICENSE.md'));
  for (const name of files) {
    assert.match(name, /^(index\.html|style\.css|js|vendor|js\/[\w-]+\.js|vendor\/(ol\.css|ol\.js|LICENSE\.md))$/);
  }
});

test('public map keeps selection and measurement local, with analysis unavailable', async t => {
  let url = process.env.STATIC_URL;
  if (!url) {
    const allowed = new Set(await readdir(root, {recursive: true}));
    const server = createServer(async (req, res) => {
      const file = req.url === '/' ? 'index.html' : req.url.slice(1);
      if (!allowed.has(file) || !file.includes('.')) return res.writeHead(404).end();
      const mime = {html: 'text/html', css: 'text/css', js: 'text/javascript'};
      res.writeHead(200, {'Content-Type': mime[file.split('.').pop()] || 'text/plain'});
      res.end(await readFile(new URL(file, root)));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    url = 'http://127.0.0.1:' + server.address().port;
  }
  const browser = await chromium.launch({channel: process.env.CHROME_CHANNEL || undefined});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 1280, height: 820}});
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/')) errors.push(request.url());
  });
  const click = name => page.getByRole('button', {name, exact: true}).click();
  await page.goto(url, {waitUntil: 'domcontentloaded'});
  await page.getByText('地圖展示版', {exact: true}).waitFor();
  await page.locator('#map .ol-viewport').waitFor();
  await click('圖層');
  await page.getByText(/專題圖層尚未開放/).waitFor();
  for (const sample of ['載入農林範例', '載入範例']) {
    await click('編輯 ▾');
    await click(sample);
    await page.getByText('分析功能尚未開放').waitFor();
    assert.match(await page.locator('#selection').innerText(), /圈選面積約 [\d,.]+ 公頃/);
    for (const id of ['impact', 'intersect']) assert.ok(await page.locator('#' + id).isDisabled());
  }
  await click('編輯 ▾');
  await click('繪製多邊形');
  const map = page.locator('#map');
  for (const [x,y] of [[400,240],[520,240],[520,340],[400,240]]) {
    await map.click({position: {x,y}});
  }
  await page.getByText('分析功能尚未開放').waitFor();
  assert.ok(await page.locator('#impact').isDisabled());
  await click('編輯 ▾');
  await click('清除範圍');
  await page.setViewportSize({width: 390, height: 844});
  await click('量測 ▾');
  await click('兩點距離');
  for (const x of [100,200]) await map.click({position: {x, y: 150}});
  await page.getByText('長度約').waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
});
