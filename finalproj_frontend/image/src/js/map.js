const byId = id => document.getElementById(id);
const api = '/api/v1';
const kalimantanExtent = ol.proj.transformExtent(
  [108.5, -4.5, 119.2, 4.5], 'EPSG:4326', 'EPSG:3857'
);
const view = new ol.View({center: ol.proj.fromLonLat([113.85, 0]), zoom: 6, maxZoom: 20});
const base = new ol.layer.Tile({source: new ol.source.OSM(), opacity: 0.82});
const map = new ol.Map({target: 'map', layers: [base], view});
map.addControl(new ol.control.ScaleLine());

function fitRegion() {
  view.fit(kalimantanExtent, {padding: [44, 24, 48, 24], maxZoom: 8});
}
fitRegion();

const layers = {
  provinces: {title: '省界', color: '#12745e', visible: true},
  landuse: {title: '土地使用 · OSM', color: '#80942f'},
  roads: {title: '道路', color: '#975112', visible: true},
  buildings: {title: '建築', color: '#324780', visible: true},
  pois: {title: '設施', color: '#91278b', visible: true},
  fire_events: {title: '歷史火點', color: '#dc4419', visible: true},
};
const layerNames = Object.keys(layers);

function getStyle(key) {
  const {color} = layers[key];
  return new ol.style.Style({
    stroke: new ol.style.Stroke({color, width: key === 'buildings' ? 1 : 2}),
    fill: new ol.style.Fill({color: color + (key === 'provinces' ? '12' : '48')}),
    image: new ol.style.Circle({
      radius: 4, fill: new ol.style.Fill({color}),
      stroke: new ol.style.Stroke({color: 'white', width: 1}),
    }),
  });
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

function addLayer({layer: key, available, min_zoom: minZoom}) {
  const config = layers[key];
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.disabled = !available;
  input.checked = available && !!config.visible;
  input.style.accentColor = config.color;
  const label = document.createElement('label');
  const hint = document.createElement('small');
  hint.textContent = available ? 'Z' + minZoom + '+' : '未匯入';
  label.append(input, config.title, hint);
  byId('layerlist').append(label);
  if (!available) return;

  const source = new ol.source.VectorTile({
    format: new ol.format.MVT(), wrapX: false, maxZoom: 20,
    url: api + '/tiles/' + key + '/{z}/{x}/{y}.pbf',
  });
  source.on('tileloaderror', () => setHint(config.title + '圖磚載入失敗，請確認後端連線。'));
  const layer = new ol.layer.VectorTile({
    source, visible: input.checked, style: getStyle(key), extent: kalimantanExtent,
    minZoom: minZoom - 0.01, zIndex: layerNames.indexOf(key) + 1,
    properties: {key},
  });
  map.addLayer(layer);
  input.onchange = () => { closePopup(); layer.setVisible(input.checked); };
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
    key: layer.get('key'), id: feature.getId() ?? feature.get('id'),
  }), {hitTolerance: 4, layerFilter: layer => !!layer.get('key')});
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
