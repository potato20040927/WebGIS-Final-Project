const byId = id => document.getElementById(id);
const api = '/api/v1';
const kalimantanExtent = ol.proj.transformExtent(
  [108.5, -5.2, 119.2, 4.5], 'EPSG:4326', 'EPSG:3857'
);
const view = new ol.View({center: ol.proj.fromLonLat([113.85, 0]), zoom: 6, minZoom: 5, maxZoom: 20});
const base = new ol.layer.Tile({source: new ol.source.OSM()});
const map = new ol.Map({target: 'map', layers: [base], view});
map.addControl(new ol.control.ScaleLine());

function fitRegion() {
  view.fit(kalimantanExtent, {padding: [44, 24, 48, 24], maxZoom: 8});
}
fitRegion();

// Match the backend XYZ zoom levels. OpenLayers otherwise uses 512px vector tiles.
const tileGrid = ol.tilegrid.createXYZ({tileSize: 256, maxZoom: 20});
const tileZoom = () => tileGrid.getZForResolution(view.getResolution(), 1);
const layers = {
  provinces: {title: '省界', color: '#12745e', visible: true},
  landuse: {title: '土地使用 · OSM', color: '#608321'},
  roads: {title: '道路', color: '#975112', overview: '主要道路'},
  buildings: {title: '建築', color: '#324780', overview: '建築群組'},
  pois: {title: '設施', color: '#91278b', overview: '設施位置'},
  fire_events: {title: '歷史火點', color: '#dc4419', overview: '火點群組'},
};
const layerNames = Object.keys(layers);

function getStyle(key) {
  const {color} = layers[key];
  const symbol = radius => new ol.style.Circle({
    radius, fill: new ol.style.Fill({color: color + 'ce'}),
    stroke: new ol.style.Stroke({color: 'white', width: 1}),
  });
  const detail = new ol.style.Style({
    stroke: new ol.style.Stroke({color, width: key === 'buildings' ? 1 : 2}),
    fill: new ol.style.Fill({color: color + (key === 'provinces' ? '0a' : '50')}),
    image: symbol(key === 'pois' ? 2.5 : 4),
  });
  const clusters = [3, 4, 5, 6, 7, 8].map(radius => new ol.style.Style({image: symbol(radius)}));
  return feature => {
    const count = feature.get('cluster_count');
    return count ? clusters[Math.min(5, Math.floor(Math.log10(count)))] : detail;
  };
}

async function request(path, options = {}) {
  const response = await fetch(api + path, options);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const detail = Array.isArray(error.detail) ? error.detail[0]?.msg : error.detail;
    const failure = new Error(detail || '服務無法回應，請稍後重試。HTTP ' + response.status);
    failure.status = response.status;
    failure.code = response.headers.get('X-WebGIS-Error');
    throw failure;
  }
  return response.json();
}

// Keep display modes separate from the six analysis layer IDs.
const controls = new Map();
const landModes = ['landcover', 'landuse', 'combined'];
let coverInfo, coverLayer, osmLayer;
function addLayer(key, config, available, sources, detailZoom, target) {
  const row = document.createElement('div');
  row.className = 'layer-row';
  row.style.setProperty('--color', config.color);
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.disabled = !available;
  input.checked = available && !!config.visible;
  input.setAttribute('aria-label', config.title);
  input.style.accentColor = config.color;
  const label = document.createElement('label');
  const name = document.createElement('b');
  name.textContent = config.title;
  const hint = document.createElement('small');
  label.append(input, name, hint);
  row.append(label);
  byId('layerlist').append(row);
  let loading = 0;
  let failed = false;
  function update() {
    hint.classList.toggle('failed', input.checked && failed);
    if (!available) hint.textContent = '未匯入';
    else if (!input.checked) hint.textContent = '已關閉';
    else if (failed) hint.textContent = '圖磚載入失敗，請重新勾選';
    else if (loading) hint.textContent = '載入中…';
    else if (tileZoom() < detailZoom) hint.textContent = config.overview + ' · Z' + detailZoom + ' 起顯示細節';
    else hint.textContent = config.hint || '已開啟 · 個別圖徵';
  }
  controls.set(key, {input, update, detailZoom});
  for (const source of sources) {
    source.on('tileloadstart', () => {
      if (++loading === 1) update();
    });
    source.on(['tileloadend', 'tileloaderror'], event => {
      loading = Math.max(0, loading - 1);
      if (event.type === 'tileloaderror') {
        failed = true;
        if (input.checked) setHint(config.title + '圖磚載入失敗，請重新勾選。');
      }
      if (!loading || failed) update();
    });
  }
  view.on('change:resolution', update);
  input.onchange = () => {
    closePopup();
    if (input.checked && failed) {
      failed = false;
      sources.forEach(source => source.refresh());
    }
    if (landModes.includes(key)) {
      for (const other of landModes) {
        if (other !== key) controls.get(other).input.checked = false;
        controls.get(other).update();
      }
      const mode = input.checked ? key : null;
      coverLayer?.setVisible(mode === 'landcover' || mode === 'combined');
      osmLayer.setStyle(osmStyle(mode === 'combined'));
      osmLayer.setVisible(mode === 'landuse' || mode === 'combined');
    } else {
      target.setVisible(input.checked);
    }
    update();
    updateLegend(true);
  };
  update();
}

function addVector({layer: key, available, min_zoom: minZoom, detail_zoom: detailZoom}) {
  const config = layers[key];
  const source = new ol.source.VectorTile({
    format: new ol.format.MVT(), wrapX: false, tileGrid, zDirection: 1,
    url: api + '/tiles/' + key + '/{z}/{x}/{y}.pbf',
  });
  const layer = new ol.layer.VectorTile({
    source, visible: available && !!config.visible, style: key === 'landuse' ? osmStyle(false) : getStyle(key),
    extent: kalimantanExtent, minZoom: minZoom - 0.01,
    zIndex: key === 'provinces' ? 2.5 : layerNames.indexOf(key) + 1, properties: {key},
  });
  map.addLayer(layer);
  if (key !== 'landuse') {
    addLayer(key, config, available, [source], detailZoom, layer);
    return;
  }
  osmLayer = layer;
  const raster = coverInfo.available && new ol.source.XYZ({
    url: api + '/tiles/landcover/{z}/{x}/{y}.png', wrapX: false,
    minZoom: 5, maxZoom: coverInfo.max_zoom, interpolate: false, transition: 0,
  });
  if (raster) {
    coverLayer = new ol.layer.Tile({source: raster, visible: false, extent: kalimantanExtent,
      opacity: 0.92, zIndex: 1});
    map.addLayer(coverLayer);
  }
  const caption = document.createElement('div');
  caption.className = 'land-modes';
  caption.textContent = '土地圖層 · 擇一顯示';
  byId('layerlist').append(caption);
  addLayer('landcover', {title: '土地覆蓋 · 2020', color: '#4b9f65', hint: '已開啟 · 10 公尺網格'},
    !!raster, raster ? [raster] : []);
  addLayer(key, config, available, [source], detailZoom);
  addLayer('combined', {title: '整合土地利用', color: '#067a99', hint: '已開啟 · 網格底色與 OSM 斜紋'},
    available && !!raster, raster ? [raster, source] : []);
}

async function initLayers() {
  const connection = byId('connection');
  try {
    const [list, cover] = await Promise.all([
      request('/layers'), request('/landcover').catch(() => ({available: false})),
    ]);
    coverInfo = cover;
    list.filter(item => layerNames.includes(item.layer)).forEach(addVector);
    const count = [...controls.values()].filter(item => !item.input.disabled).length;
    connection.textContent = count + ' / ' + controls.size + ' 圖層可用';
    connection.classList.toggle('ready', count === controls.size);
    updateLegend(true);
  } catch (error) {
    console.error(error);
    connection.textContent = '圖層連線失敗';
    setHint('無法取得圖層，請確認後端已啟動並重新整理。');
  }
}

const popupBody = document.createElement('div');
popupBody.className = 'info';
const popup = new ol.Overlay({
  element: popupBody, positioning: 'bottom-center', offset: [0, -8],
  autoPan: {margin: 12},
});
map.addOverlay(popup);
let featureQuery;
function closePopup() {
  featureQuery?.abort();
  popup.setPosition(undefined);
}

function coverLabel(pixel) {
  if (!coverLayer?.getVisible()) return;
  const rgba = coverLayer.getData(pixel);
  if (!rgba?.[3]) return;
  const hex = '#' + Array.from(rgba.slice(0, 3), v => v.toString(16).padStart(2, '0')).join('');
  const code = Object.keys(coverInfo.colors).find(id => coverInfo.colors[id] === hex);
  return code === '9' ? '雲層' : coverNames[code];
}

function buildPopupElement({layer, id, properties}, cover) {
  const close = document.createElement('button');
  close.textContent = '關閉';
  close.onclick = closePopup;
  const title = document.createElement('strong');
  title.textContent = layer ? layers[layer].title + ' #' + id : '土地覆蓋 · 2020';
  const table = document.createElement('table');
  const fields = {'2020 圖面取樣': cover};
  if (layer === 'landuse') fields['OSM 用地'] = properties.classes.map(tag => useNames[tag] || tag).join('、');
  for (const [key, value] of Object.entries({...fields, ...properties})) {
    if (value == null || value === '') continue;
    const row = table.insertRow();
    row.insertCell().textContent = key;
    row.insertCell().textContent = typeof value === 'object' ? JSON.stringify(value) : value;
  }
  popupBody.replaceChildren(close, title, table);
}

map.on('singleclick', async evt => {
  if (mouseInteraction) return;
  closePopup();
  let hit = map.forEachFeatureAtPixel(evt.pixel, (feature, layer) => ({
    key: layer.get('key'), count: feature.get('cluster_count'), id: feature.getId() ?? feature.get('id'),
  }), {hitTolerance: 4, layerFilter: layer => !!layer.get('key') && layer.get('key') !== 'provinces'});
  if (!hit) {
    hit = map.forEachFeatureAtPixel(evt.pixel, feature => ({
      key: 'provinces', id: feature.get('id'),
    }), {layerFilter: layer => layer.get('key') === 'provinces'});
  }
  if (hit?.count) {
    setHint(layers[hit.key].title + '群組共 ' + number(hit.count) + ' 筆，已放大地圖。');
    view.animate({center: evt.coordinate, zoom: tileZoom() + 2, duration: 250});
    return;
  }
  const cover = coverLabel(evt.pixel);
  if (hit?.id == null) {
    if (cover) {
      buildPopupElement({}, cover);
      popup.setPosition(evt.coordinate);
    }
    return;
  }
  featureQuery = new AbortController();
  const {signal} = featureQuery;
  try {
    const detail = await request('/features/' + hit.key + '/' + encodeURIComponent(hit.id), {signal});
    if (signal.aborted) return;
    buildPopupElement(detail, cover);
    popup.setPosition(evt.coordinate);
  } catch (error) {
    if (!signal.aborted) setHint(error.message);
  }
});
