// The Docker site serves image/src directly. Only the static build runs in map-only mode.
import {copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const src = 'image/src';
const html = await readFile(src + '/index.html', 'utf8');
const scripts = [...html.matchAll(/<script defer src="(js\/[\w-]+\.js)"/g)].map(match => match[1]);
if (!scripts.includes('js/map.js') || !html.includes('<html lang="zh-Hant">')) {
  throw new Error('Check the static entry point before deploying');
}

// Publish only referenced scripts, the stylesheet, and the pinned OpenLayers distribution.
const out = await mkdtemp('.webgis-build-');
try {
  await mkdir(out + '/vendor');
  await mkdir(out + '/js');
  for (const file of ['style.css', ...scripts]) await copyFile(src + '/' + file, out + '/' + file);
  for (const file of ['dist/ol.js', 'ol.css', 'LICENSE.md']) {
    await copyFile('node_modules/ol/' + file, out + '/vendor/' + file.split('/').pop());
  }
  await writeFile(out + '/index.html', html.replace('<html lang="zh-Hant">', '<html lang="zh-Hant" data-map-only>'));
  await rm('dist', {recursive: true, force: true});
  await rename(out, 'dist');
} finally {
  await rm(out, {recursive: true, force: true});
}
