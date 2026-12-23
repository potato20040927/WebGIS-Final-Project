const drawSource = new ol.source.Vector();
const drawLayer = new ol.layer.Vector({
  source: drawSource, zIndex: 20,
  style: new ol.style.Style({
    stroke: new ol.style.Stroke({color: '#e84c18', width: 3}),
    fill: new ol.style.Fill({color: 'rgba(255, 117, 47, 0.19)'}),
  }),
});
map.addLayer(drawLayer);
const measurements = new ol.source.Vector();
map.addLayer(new ol.layer.Vector({source: measurements, zIndex: 21}));
let mouseInteraction;

function stopDrawing() {
  if (mouseInteraction) map.removeInteraction(mouseInteraction);
  mouseInteraction = undefined;
  byId('draw').textContent = '繪製多邊形';
  closePopup();
}

function setSelection(feature) {
  stopDrawing();
  resetResults();
  drawSource.clear();
  if (feature) drawSource.addFeature(feature);
  for (const id of ['clear', 'impact', 'intersect']) byId(id).disabled = !feature;
  byId('selection').textContent = feature
    ? '圈選面積約 ' + number(ol.sphere.getArea(feature.getGeometry()) / 10000) + ' 公頃'
    : '請先放大至研究地點，或載入南加里曼丹市區範例。';
  setHint(feature ? '範圍已選取，可估算損失或查詢交集。' : '已清除分析範圍。');
  byId('analysis').scrollTop = 0;
}

function drawFeature() {
  if (mouseInteraction) {
    stopDrawing();
    setHint('已取消繪製。');
    return;
  }
  closePopup();
  byId('sidebar').hidden = true;
  byId('btn-layers').setAttribute('aria-expanded', 'false');
  byId('draw').textContent = '取消繪製';
  setHint('點選至少三個頂點，雙擊或點回起點完成。Esc 取消。');
  mouseInteraction = new ol.interaction.Draw({type: 'Polygon', stopClick: true});
  mouseInteraction.once('drawend', event => setSelection(event.feature));
  map.addInteraction(mouseInteraction);
}

function loadExample() {
  const feature = new ol.format.GeoJSON().readFeature({
    type: 'Polygon',
    coordinates: [[[114.584, -3.33], [114.586, -3.33], [114.586, -3.328],
                   [114.584, -3.328], [114.584, -3.33]]],
  }, {dataProjection: 'EPSG:4326', featureProjection: view.getProjection()});
  setSelection(feature);
  view.fit(feature.getGeometry(), {padding: [70, 48, 70, 48], maxZoom: 18});
}

function measure(action) {
  stopDrawing();
  if (action === 'delete') {
    measurements.clear();
    setHint('已刪除所有量測圖形。');
    return;
  }
  const area = action === 'area';
  const distance = action === 'distance';
  mouseInteraction = new ol.interaction.Draw({
    source: measurements, type: area ? 'Polygon' : 'LineString',
    maxPoints: distance ? 2 : undefined, stopClick: true,
  });
  byId('draw').textContent = '取消量測';
  setHint(distance ? '點選兩點量測直線距離。' : '點選各頂點，雙擊完成量測。');
  mouseInteraction.once('drawend', event => {
    const geom = event.feature.getGeometry();
    setHint(area ? '面積約 ' + number(ol.sphere.getArea(geom)) + ' m²'
      : '長度約 ' + number(ol.sphere.getLength(geom)) + ' m');
    stopDrawing();
  });
  map.addInteraction(mouseInteraction);
}
