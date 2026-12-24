const number = value => value.toLocaleString('zh-TW', {maximumFractionDigits: 2});
const output = byId('output');
const introduction = output.cloneNode(true);
let analysisQuery;

function toGeoJSON(feature) {
  return new ol.format.GeoJSON().writeGeometryObject(feature.getGeometry(), {
    // Strip sub-millimetre round-trip noise from Web Mercator before clipping.
    dataProjection: 'EPSG:4326', featureProjection: view.getProjection(), decimals: 9,
  });
}

function line(tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  output.append(node);
}

function resultRow(label, value, detail) {
  const row = document.createElement('div');
  row.className = 'row result';
  const amount = document.createElement('strong');
  amount.textContent = value;
  row.append(label, amount);
  output.append(row);
  if (detail) line('small', detail);
}

function showImpact({price_year, currency, total_loss, results, warnings, rates}, structuresOnly) {
  const {buildings, roads, landuse, pois, fire_events} = results;
  line('h2', structuresOnly ? '全燒情境 · 建築與道路小計' : '全燒情境 · 已計價資產潛在損失');
  if (structuresOnly) line('p', '本次金額不含假設林地、農作物與油棕的損失。', 'warning');
  line('div', number(total_loss) + ' ' + currency, 'total');
  line('small', price_year + ' 年單價 · 以下金額均為印尼盾');
  resultRow('建築', number(buildings.loss),
    number(buildings.count) + ' 棟 · 圈內占地 ' + number(buildings.affected_area_m2) + ' m²');
  resultRow('計價道路', number(roads.loss),
    number(roads.count) + ' 段 · ' + number(roads.affected_length_m) + ' m · 排除 ' + number(roads.excluded_count) + ' 段');
  if (!structuresOnly) {
    const trees = landuse.classes.find(item => item.pricing_assumption === 'trees_as_natural_forest');
    const crops = landuse.classes.filter(item => ['cropland', 'oil_palm'].includes(item.category));
    const cropArea = crops.reduce((sum, item) => sum + item.area_ha, 0);
    const cropLoss = crops.reduce((sum, item) => sum + item.loss, 0);
    resultRow('假設林地', trees ? number(trees.loss) : '無計價面積',
      trees ? '全部樹木 ' + formatHa(trees.area_ha) + ' · 天然林單價 ' +
        number(rates.land_idr_per_ha.natural_forest) + ' IDR/ha' : '2020 土地覆蓋網格 · 樹木 0 ha');
    resultRow('農作物與油棕', cropArea ? number(cropLoss) : '無計價面積',
      '2020 土地覆蓋網格 · 計價 ' + formatHa(cropArea));
    line('small', '未計價 ' + number(landuse.unpriced_area_ha) + ' ha · 無資料 ' + number(landuse.nodata_area_ha) + ' ha');
    line('p', '另有 ' + number(pois.count) + ' 處設施、' + number(fire_events.count) + ' 筆歷史火點，均不加價。');
    showLandUse(landuse);
  }
  warnings.forEach(message => line('p', message, 'warning'));
}

function showIntersection({results}) {
  line('h2', '向量圖層交集');
  for (const key of layerNames) {
    const item = results[key];
    let detail = '';
    if (item.affected_area_m2 != null) detail = number(item.affected_area_m2) + ' m²';
    if (item.affected_length_m != null) detail = number(item.affected_length_m) + ' m';
    resultRow(layers[key].title, number(item.count) + ' 筆', detail);
  }
  line('p', '交集含所有道路及 OSM 土地使用。估價只採符合條件的道路，土地採 2020 年網格，所有樹木按天然林單價估算。');
  line('small', '歷史火點為 2022–2026 年各年 8–10 月觀測。');
}

function resetResults() {
  analysisQuery?.abort();
  treeLayer.setSource(null);
  output.replaceChildren(...introduction.cloneNode(true).childNodes);
}

async function analyze(mode, structuresOnly = false) {
  if (mapOnly) return;
  stopDrawing();
  const feature = drawSource.getFeatures()[0];
  if (!feature) return;
  analysisQuery?.abort();
  treeLayer.setSource(null);
  analysisQuery = new AbortController();
  const {signal} = analysisQuery;
  output.replaceChildren();
  line('p', structuresOnly ? '正在估算建築與道路…' : '正在分析圈選範圍…');
  if (mode === 'impact' && !structuresOnly) {
    line('small', '系統會分區讀取土地覆蓋資料，範圍越大需要的時間越長。');
  }
  setHint('點選地圖上的圖徵可查看屬性。');
  try {
    const result = await request('/analysis/' + mode, {
      method: 'POST', signal,
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        geometry: toGeoJSON(feature), layers: structuresOnly ? ['buildings', 'roads'] : layerNames,
        include_feature_ids: false,
        ...(mode === 'impact' && !structuresOnly ? {include_tree_preview: true} : {}),
      }),
    });
    if (signal.aborted) return;
    output.replaceChildren();
    if (mode === 'impact') showImpact(result, structuresOnly);
    else showIntersection(result);
  } catch (error) {
    if (signal.aborted) return;
    output.replaceChildren();
    line('h2', '分析未完成');
    line('p', error.message, 'warning');
    if (error.code === 'landcover-timeout' && !structuresOnly && mode === 'impact') {
      const retry = document.createElement('button');
      retry.textContent = '只估算建築與道路';
      retry.onclick = () => analyze('impact', true);
      output.append(retry);
    } else if (error.status === 504) {
      line('p', '請放大地圖後重新圈選較小範圍。');
    } else if (!error.status || error.status === 502 || error.status === 503) {
      line('p', '請確認後端服務和圖資已就緒後再試。');
    }
  }
}
