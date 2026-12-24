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
  byId('clear').disabled = !feature;
  for (const id of ['impact', 'intersect']) byId(id).disabled = mapOnly || !feature;
  byId('selection').textContent = feature
    ? '圈選面積約 ' + number(ol.sphere.getArea(feature.getGeometry()) / 10000) + ' 公頃'
    : '從「編輯」繪製多邊形或載入範例。';
  const selectedHint = mapOnly ? '範圍已選取，可查看圈選面積。' : '範圍已選取，可估算損失或查詢交集。';
  setHint(feature ? selectedHint : '已清除分析範圍。');
  showPanel(feature ? 'analysis' : null);
  byId('analysis').scrollTop = 0;
}

function drawFeature() {
  if (mouseInteraction) {
    stopDrawing();
    setHint('已取消繪製。');
    return;
  }
  closePopup();
  showPanel(null);
  byId('draw').textContent = '取消繪製';
  setHint('點選至少三個頂點，雙擊或點回起點完成。Esc 取消。');
  mouseInteraction = new ol.interaction.Draw({type: 'Polygon', stopClick: true});
  mouseInteraction.once('drawend', event => setSelection(event.feature));
  map.addInteraction(mouseInteraction);
}

function loadExample(agriculture = false) {
  const feature = new ol.format.GeoJSON().readFeature({
    type: 'Polygon',
    coordinates: [agriculture
      ? [[117, 2.22], [117.12, 2.22], [117.12, 2.34], [117, 2.34], [117, 2.22]]
      : [[114.584, -3.33], [114.586, -3.33], [114.586, -3.328],
         [114.584, -3.328], [114.584, -3.33]]],
  }, {dataProjection: 'EPSG:4326', featureProjection: view.getProjection()});
  setSelection(feature);
  const padding = [70, 48, 70, 48];
  if (agriculture) {
    // Keep the preview clear of the results panel on desktop and mobile.
    if (window.matchMedia('(max-width: 760px)').matches) padding[2] = map.getSize()[1] * 0.48 + 16;
    else padding[1] += byId('analysis').offsetWidth;
  }
  view.fit(feature.getGeometry(), {padding, maxZoom: 18});
}

function measure(action) {
  showPanel(null);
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
