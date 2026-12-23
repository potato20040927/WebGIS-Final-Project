// OSM polygons use the same colour in the map, legend and analysis preview.
const osmColors = {
  forest: '#14633d', orchard: '#94b623', farmland: '#dc9813', farmyard: '#996033',
  grass: '#c6dc55', meadow: '#65b498', scrub: '#807b35', heath: '#bd9970',
  park: '#35b250', recreation_ground: '#299baf', allotments: '#ffe178',
  residential: '#e79070', commercial: '#cc4881', retail: '#fa7151',
  industrial: '#845da8', quarry: '#716457', landfill: '#a58e92',
  cemetery: '#54667e', military: '#845040', conflict: '#bd2256', unknown: '#6d7880',
};
const legend = byId('legend');
const legendContent = byId('legend-content');
const selected = key => controls.get(key)?.input.checked;

function hatch(color) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 9;
  const ctx = canvas.getContext('2d');
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (const x of [-9, 0, 9]) {
    ctx.moveTo(x, 9);
    ctx.lineTo(x + 9, 0);
  }
  ctx.stroke();
  return ctx.createPattern(canvas, 'repeat');
}

function osmStyle(combined) {
  const styles = new Map();
  return feature => {
    const key = feature.get('fclass');
    const tag = Object.hasOwn(osmColors, key) ? key : 'unknown';
    if (!styles.has(tag)) {
      const color = osmColors[tag];
      styles.set(tag, new ol.style.Style({
        stroke: new ol.style.Stroke({color, width: 1.25}),
        fill: new ol.style.Fill({color: combined ? hatch(color) : color + 'de'}),
      }));
    }
    return styles.get(tag);
  };
}

function legendGroup(title, rows, note) {
  if (!rows.length) return;
  const section = document.createElement('section');
  const heading = document.createElement('h3');
  heading.textContent = title;
  const list = document.createElement('ul');
  for (const [label, color, kind = 'area'] of rows) {
    const item = document.createElement('li');
    const swatch = document.createElement('i');
    swatch.className = kind;
    swatch.style.setProperty('--ink', color);
    item.append(swatch, label);
    list.append(item);
  }
  section.append(heading, list);
  if (note) {
    const text = document.createElement('small');
    text.textContent = note;
    section.append(text);
  }
  legendContent.append(section);
}

function updateLegend(expand = false) {
  legendContent.replaceChildren();
  const combined = selected('combined');
  if (treeLayer.getSource()) {
    const rows = Object.keys(treeLayer.get('areas')).map(tag => [useNames[tag] || tag, useColor(tag)]);
    legendGroup('圈選範圍 · 樹木細分', rows, '僅顯示抽樣的樹木像元。');
  }
  const other = layerNames.filter(key => key !== 'landuse' && selected(key)).map(key => {
    const marker = {provinces: 'boundary', roads: 'line', fire_events: 'point', pois: 'point'};
    const overview = tileZoom() < controls.get(key).detailZoom;
    const title = overview && layers[key].overview || layers[key].title;
    return [title, layers[key].color, key === 'buildings' && overview ? 'point' : marker[key]];
  });
  legendGroup('地圖圖徵', other);
  if (combined || selected('landcover')) {
    const rows = Object.entries(coverInfo.colors).filter(([code]) => code !== '10')
      .map(([code, color]) => [code === '9' ? '雲層' : coverNames[code], color]);
    legendGroup('2020 土地覆蓋 · 底色', rows, '無資料處透明，顯示底圖。');
  }
  if (combined || selected('landuse')) {
    const rows = Object.entries(osmColors).map(([key, color]) =>
      [useNames[key], color, combined ? 'hatch' : 'area']);
    legendGroup(combined ? 'OSM 土地使用 · 斜紋' : 'OSM 土地使用', rows,
      combined ? '無斜紋處保留網格底色。' : '僅顯示已收錄的 OSM 用地。');
  }
  legend.hidden = !legendContent.childElementCount;
  if (expand) {
    legend.open = true;
    legendContent.scrollTop = 0;
  }
}

treeLayer.on('change:source', () => updateLegend(true));
