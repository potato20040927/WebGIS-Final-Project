// OSM tags describe use. Only the parent raster class has a price.
const coverNames = ['', '水域', '樹木', '草地', '淹水植被', '農作物', '灌木', '建成區',
  '裸地', '雲層 9', '雲層 10', '工業油棕園', '小農油棕園', '道路', '建築物'];
const useNames = {
  forest: '森林', orchard: '果園', farmland: '農地', farmyard: '農場設施',
  orchard_palm_hint: '果園（名稱提及油棕）', farmland_palm_hint: '農地（名稱提及油棕）',
  orchard_rubber_hint: '果園（名稱提及橡膠）', farmland_rubber_hint: '農地（名稱提及橡膠）',
  residential: '住宅', industrial: '工業', commercial: '商業', retail: '零售',
  quarry: '採石場', park: '公園', scrub: '灌叢', meadow: '牧草地', grass: '草地',
  cemetery: '墓地', military: '軍事用地', recreation_ground: '休憩用地',
  heath: '荒原', landfill: '掩埋場', allotments: '分區菜園',
  unmapped: '無 OSM 覆蓋', unknown: '未標類型', conflict: 'OSM 分類衝突',
};
const useColor = key => ({
  forest: '#14633d', orchard: '#9bb526', farmland: '#e9b43a',
  conflict: '#b63370', unmapped: '#93a6b3',
  orchard_palm_hint: '#067a99', farmland_palm_hint: '#0cacbf',
  orchard_rubber_hint: '#703c93', farmland_rubber_hint: '#a66acc',
}[key] || '#986441');

const treeLayer = new ol.layer.Image({zIndex: 20.5, opacity: 0.84});
map.addLayer(treeLayer);

function setTreePreview(preview) {
  const canvas = document.createElement('canvas');
  canvas.width = preview.width;
  canvas.height = preview.height;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(canvas.width, canvas.height);
  const palette = preview.tags.map(tag => useColor(tag).slice(1).match(/../g).map(v => parseInt(v, 16)));
  const pixels = atob(preview.pixels);
  for (let i = 0; i < pixels.length; i++) {
    const code = pixels.charCodeAt(i);
    if (code) {
      image.data.set(palette[code], 4 * i);
      image.data[4 * i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  treeLayer.setSource(new ol.source.ImageStatic({
    url: canvas.toDataURL(), imageExtent: preview.extent, projection: 'EPSG:3857', interpolate: false,
  }));
}

function formatHa(area) {
  return (area > 0 && area < 0.005 ? '< 0.005' : number(area)) + ' ha';
}

function showLandUse(land) {
  if (!land.classes.length) return;
  const section = document.createElement('section');
  section.className = 'land-use';
  const title = document.createElement('h3');
  const hasOverlay = land.classes.some(item => item.osm_ha);
  title.textContent = hasOverlay ? '土地覆蓋 × OSM 土地使用' : '土地覆蓋明細';
  section.append(title);
  const trees = land.classes.find(item => item.code === 2);
  if (land.tree_preview) {
    const button = document.createElement('button');
    button.textContent = '在地圖顯示樹木細分';
    button.setAttribute('aria-pressed', 'false');
    button.onclick = () => {
      const show = !treeLayer.getSource();
      if (show) {
        setTreePreview(land.tree_preview);
        section.querySelector('details').open = true;
        section.scrollIntoView({block: 'start'});
      } else {
        treeLayer.setSource(null);
      }
      button.setAttribute('aria-pressed', String(show));
      button.textContent = show ? '隱藏樹木細分' : '在地圖顯示樹木細分';
    };
    section.append(button);
  }
  const note = document.createElement('small');
  if (trees?.osm_ha) {
    const coverage = 100 * (1 - (trees.osm_ha.unmapped || 0) / trees.area_ha);
    note.textContent = 'OSM 用地覆蓋樹木面積的 ' + number(coverage) +
      '%。森林不一定是天然林，名稱線索也未用於計價。';
  } else {
    note.textContent = '展開分類可查看各項面積與計價情形。';
  }
  section.append(note);
  if (land.tree_preview) {
    const legend = document.createElement('small');
    legend.textContent = '僅標示樹木，棕色代表其他用地。色塊為抽樣預覽，面積以完整 10 公尺網格計算。';
    section.append(legend);
  }
  const classes = [...land.classes].sort((a, b) =>
    Number(b.code === 2) - Number(a.code === 2) || b.area_ha - a.area_ha);
  for (const item of classes) {
    const group = document.createElement('details');
    group.open = item.code === 2;
    const summary = document.createElement('summary');
    summary.textContent = (coverNames[item.code] || item.label) + ' · ' + formatHa(item.area_ha);
    const price = document.createElement('small');
    price.textContent = item.loss == null ? '此網格類別未另計價' : '已計入 ' + number(item.loss) + ' IDR';
    group.append(summary, price);
    for (const [tag, area] of Object.entries(item.osm_ha || {})) {
      const row = document.createElement('div');
      row.className = 'row';
      const label = document.createElement('span');
      label.textContent = useNames[tag] || tag;
      if (item.code === 2 && land.tree_preview) label.style.borderLeft = '8px solid ' + useColor(tag);
      const value = document.createElement('span');
      value.textContent = formatHa(area);
      row.append(label, value);
      group.append(row);
    }
    section.append(group);
  }
  output.append(section);
}
