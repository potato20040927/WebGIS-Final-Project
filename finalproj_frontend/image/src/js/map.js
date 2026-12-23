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
const city = [114.585, -3.329];
const layers = {
  provinces: {title: '省界', color: '#12745e', visible: true},
  landuse: {title: '土地使用 · OSM', color: '#608321', sample: city, zoom: 14},
  roads: {title: '道路', color: '#975112', overview: '主要道路', sample: city, zoom: 15},
  buildings: {title: '建築', color: '#324780', overview: '建築群組', sample: city, zoom: 17},
  pois: {title: '設施', color: '#91278b', overview: '設施位置', sample: city, zoom: 17},
  fire_events: {title: '歷史火點', color: '#dc4419', overview: '火點群組', sample: [114.29272, 0.04596], zoom: 12},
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

function addLayer({layer: key, available, min_zoom: minZoom, detail_zoom: detailZoom}) {
  const config = layers[key];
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
  if (!available) {
    hint.textContent = '未匯入';
    return;
  }
  const source = new ol.source.VectorTile({
    format: new ol.format.MVT(), wrapX: false, tileGrid, zDirection: 1,
    url: api + '/tiles/' + key + '/{z}/{x}/{y}.pbf',
  });
  const layer = new ol.layer.VectorTile({
    source, visible: input.checked, style: getStyle(key), extent: kalimantanExtent,
    minZoom: minZoom - 0.01, zIndex: layerNames.indexOf(key) + 1,
    properties: {key},
  });
  map.addLayer(layer);
  let loading = 0;
  let failed = false;
  const update = () => {
    hint.classList.toggle('failed', input.checked && failed);
    if (!input.checked) hint.textContent = '已關閉';
    else if (failed) hint.textContent = '圖磚載入失敗，請重新勾選';
    else if (loading) hint.textContent = '載入中…';
    else if (tileZoom() < detailZoom) hint.textContent = config.overview + ' · Z' + detailZoom + ' 起顯示細節';
    else hint.textContent = '已開啟 · 個別圖徵';
  };
  source.on('tileloadstart', () => {
    if (++loading === 1) update();
  });
  source.on(['tileloadend', 'tileloaderror'], event => {
    loading = Math.max(0, loading - 1);
    if (event.type === 'tileloaderror' && input.checked) {
      failed = true;
      setHint(config.title + '圖磚載入失敗，請重新勾選。');
    }
    if (!loading || failed) update();
  });
  view.on('change:resolution', update);
  input.onchange = () => {
    closePopup();
    if (input.checked && failed) {
      failed = false;
      source.refresh();
    }
    layer.setVisible(input.checked);
    update();
  };
  const locate = document.createElement('button');
  locate.className = 'locate';
  locate.textContent = '定位';
  locate.setAttribute('aria-label', '定位' + config.title);
  locate.onclick = () => {
    if (!input.checked) input.click();
    closePopup();
    showPanel(null);
    if (config.sample) {
      view.setCenter(ol.proj.fromLonLat(config.sample));
      view.setZoom(config.zoom);
    } else fitRegion();
    setHint('已定位' + config.title + '，點選圖徵可查看屬性。');
  };
  row.append(locate);
  update();
}

async function initLayers() {
  const connection = byId('connection');
  try {
    const list = await request('/layers');
    list.filter(item => layerNames.includes(item.layer)).forEach(addLayer);
    const count = list.filter(item => item.available).length;
    connection.textContent = count + ' / ' + layerNames.length + ' 圖層可用';
    connection.classList.toggle('ready', count === layerNames.length);
  } catch {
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

function buildPopupElement({layer, id, properties}) {
  const close = document.createElement('button');
  close.textContent = '關閉';
  close.onclick = closePopup;
  const title = document.createElement('strong');
  title.textContent = layers[layer].title + ' #' + id;
  const table = document.createElement('table');
  for (const [key, value] of Object.entries(properties)) {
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
  const hit = map.forEachFeatureAtPixel(evt.pixel, (feature, layer) => ({
    key: layer.get('key'), count: feature.get('cluster_count'), id: feature.getId() ?? feature.get('id'),
  }), {hitTolerance: 4, layerFilter: layer => !!layer.get('key')});
  if (hit?.count) {
    setHint(layers[hit.key].title + '群組共 ' + number(hit.count) + ' 筆，已放大地圖。');
    view.animate({center: evt.coordinate, zoom: tileZoom() + 2, duration: 250});
    return;
  }
  if (hit?.id == null) return;
  featureQuery = new AbortController();
  const {signal} = featureQuery;
  try {
    const detail = await request('/features/' + hit.key + '/' + encodeURIComponent(hit.id), {signal});
    if (signal.aborted) return;
    buildPopupElement(detail);
    popup.setPosition(evt.coordinate);
  } catch (error) {
    if (!signal.aborted) setHint(error.message);
  }
});
