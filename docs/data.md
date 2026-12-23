# 第二階段圖資準備

## 1. 安放原始檔

保留 ZIP 原檔。從專案根目錄執行操作。下列檔案需由組員另外取得，除放檔說明外，`data/` 已排除於 Git。

| 位置 | 內容 |
| --- | --- |
| `data/raw/boundaries/kalimantan_provinces.geojson` | 中、南、西、東、北五省 ADM1，必須含五個 shapeISO |
| `data/raw/osm/kalimantan_osm*.zip` | 放一份。壓縮檔中的 `kalimantan_osm/` 應含 `osm_building.geojson`、`osm_road.geojson`、`osm_landuse.geojson`、`osm_pois.geojson`、`osm_admin.geojson` |
| `data/raw/fire/kalimantan_fire_2022_2026_aug_oct.geojson` | 2022–2026 年每年 8–10 月的火點，時間欄位按 UTC 解讀。衛星、感測器來源待確認 |
| `data/raw/lulc/Indonesia_lulc_2020.zip` | `Indonesian_Malaysian_Hybrid_Landcover_2020.tif` 和 `colormap.txt` |

火點 CSV 的 196,149 筆經緯度、時間與 FRP 全部包含於 GeoJSON，保留作核對用。OSM 的行政區只有 Bengkayang 一筆，研究區界採用五省聯集。

## 2. 建表、匯入與驗證

一般組員請直接使用 [README 的 ZIP 啟動流程](../README.md)，不用執行本頁的手動匯入。下列步驟供從零整理原始圖資的維護者使用。

在全新環境、第一次啟動前執行 `python3 scripts/init_env.py`，並在 `.env` 將 `WEBGIS_DATA_MODE=auto` 改為 `WEBGIS_DATA_MODE=manual`。再執行 `docker compose up -d --build`。手動模式仍會初始化 PostGIS 和帳號，但不讀取 ZIP。既有資料卷請保留原始密碼，勿以新密碼取代。使用主機上的 Python 3.12 和 uv，連線埠取自本機 `.env`，不需要手動輸入密碼。原始向量須為 WGS84 經度在前、緯度在後。請預留數 GB 暫存空間。

```sh
uv venv --python 3.12 .venv
uv pip install -r scripts/requirements-import.txt
.venv/bin/python -u scripts/import_data.py
.venv/bin/python scripts/verify_data.py
```

第一次使用才需要建立虛擬環境。匯入會自動執行 `database/migrations/` 下的 SQL。可用 `.venv/bin/python scripts/migrate.py` 單獨建表、寫入單價。已套用的 SQL 有校驗碼，調整結構時另加新編號檔案。

- 要單獨載入某層可加 `--only roads` 等選項，程式會先確保五省邊界存在。用 `--help` 查看清單。
- 每層以交易和暫存表處理。逐筆讀取 GeoJSON，經 COPY 傳入 PostGIS。修復無效幾何，再依五省聯集裁切，保留符合該層維度的非空幾何。區內火點含邊界。成果使用 SRID 4326，建 GiST 索引。
- 同一份資料再次匯入會跳過。可在中斷後重跑，已完成的圖層不會重複新增。檔案內容或五省邊界改變時會停止，請規劃新版本並核對 ID 後再更換。可查 `catalog.imports` 的來源、筆數與摘要。
- API 使用唯讀角色 `webgis_app`。匯入由主機的管理腳本進行，勿把資料庫管理密碼傳給前端。

## 3. 土地覆蓋網格

需要 GDAL 3.9 以上的 `gdalwarp` 和 `gdalinfo`。macOS 可使用 QGIS 內建工具。處理過程需要解壓約 2.2 GB 的原始網格並產生暫存檔。可在向量匯入完成後獨立執行。

```sh
.venv/bin/python scripts/prepare_lulc.py
.venv/bin/python -u scripts/import_data.py --only lulc
.venv/bin/python scripts/verify_data.py --raster
```

裁切結果存於 `data/processed/lulc/kalimantan_2020.tif`，為分塊的 Cloud Optimized GeoTIFF。若成品已存在會保留，換版時須另行核對。API 容器唯讀掛載 `data/processed/`。資料庫的 `catalog.rasters` 保存相對路徑與 SHA-256，`catalog.raster_classes` 保存色表與估價對應。

網格使用 EPSG:3857，10 × 10 投影公尺，NoData 為 0，分類像元採最近鄰取樣。後續估價需用等積投影或逐像元地表面積，勿直接假設每格地表面積均為 100 平方公尺。

## 4. 供前端使用的圖磚

以 XYZ 規則請求 `GET /api/v1/tiles/{layer}/{z}/{x}/{y}.pbf`。每個圖磚只含指定圖層，來源圖層名稱與路徑的 layer 相同。座標不合法回傳 422，未達顯示層級或查無物件回傳 204。最大層級為 22。圖磚依顯示比例簡化並在邊界切割，正式分析使用 PostGIS 幾何。

地圖採用 256 像素的 XYZ 圖磚。`GET /api/v1/layers` 回傳每層的起始層級 `min_zoom` 及原始圖徵的起始層級 `detail_zoom`。`geometry_type` 表示分析使用的幾何，概覽符號可能不同。

| 圖層 | 起始 Z | 概覽 | 個別圖徵起始 Z | 本次物件數 |
| --- | ---: | --- | ---: | ---: |
| provinces | 0 | 省界 | 0 | 5 |
| landuse | 5 | OSM 土地使用面 | 5 | 13,968 |
| fire_events | 5 | 觀測點群組 | 9 | 433,240 |
| pois | 5 | 面內代表點，保留原 ID | 13 | 14,801 |
| roads | 5 | motorway、trunk、primary、secondary | 10 | 508,830 |
| buildings | 5 | 建築群組 | 13 | 3,110,672 |

全區勾選建築或火點時，每張圖磚按經緯度劃成 16 × 16 格。建築以外接矩形中心歸格，火點以原觀測位置歸格。圓點是各格代表位置的平均，`cluster_count` 是格內物件數，群組沒有個別物件 ID，點選只會放大。群組數量不能解讀為燒毀棟數或火災次數。概覽和顯示開關皆不影響後端空間交集與估價。

用 `layer + id` 對應物件。省界以文字屬性 `id` 保存 ISO 代碼，其餘圖層使用 MVT 原生數字 ID。OSM 識別碼採原始 `fid`，火點採本次 GeoJSON 從 1 起算的順序，換版時須重新核對。圖磚樣例可用以下指令測試。

```sh
curl -fsS -o /dev/null -w '%{http_code} %{size_download}\n' http://127.0.0.1:8000/api/v1/tiles/buildings/14/13168/8194.pbf
```

`spatial.pois` 的 14,813 筆和 `spatial.landuse` 的 13,992 筆記錄保留每個分類。對應的檢視表只合併同層同 osm_id 且幾何完全一致的列，使用最小 fid 作為物件 ID，`source_ids`、`classes` 仍可追溯每個分類。這項處理不會消除不同物件之間的局部重疊。

### 土地圖層與圖例

- `GET /api/v1/landcover` 回傳 2020 網格檔案是否存在、分類色碼及圖磚最大層級。色碼同時供圖磚和圖例使用，雲層代碼 9、10 合用一種顏色。
- `GET /api/v1/tiles/landcover/{z}/{x}/{y}.png` 讀取現有 COG，依 XYZ 的 EPSG:3857 邊界以最近鄰取樣輸出 256 × 256 的分類 PNG。第 5–14 級提供圖磚，更高層級放大 Z14。圖面取樣用於辨識底色，小區塊可能被省略。NoData 和研究區外透明。
- OSM 土地使用向量圖磚另含 `fclass`。同一 OSM ID 與相同幾何若有多種分類，圖面標成 `conflict`。點選取得原始分類。不同物件的局部重疊在地圖上依繪製順序疊加，面積統計則依[分析規則](impact.md#土地覆蓋與-osm-用地套疊)逐格檢查所有重疊。
- 整合模式同時繪製 2020 網格底色與 OSM 斜紋。兩份資料可能來自不同年份，套疊不會改寫網格或改變估價。八個圖層選項共用六個向量來源及一份網格，查詢交集仍使用原本的六個向量圖層。

## 5. 估價假設

成本來自計畫書第 10–12 頁，幣別為 2025 年 IDR，沿用團隊估價假設，未重新核實原始單價。四個受損情境已反映在單價中。

- `economic.building_costs` 採每平方公尺價格與預設一層樓。勿再乘 `damage_scenarios.building_ratio`。
- `economic.road_costs.idr_per_m` 由每平方公尺單價乘 5.5 公尺產生。正式估價前需確定哪些道路分類適用柏油道路成本，原始資料含步道和小徑。
- `economic.landuse_costs` 有六類每公頃單價。共用資料包中的 `catalog.raster_classes` 已對應農作物 5 與油棕 11、12。API 另將所有樹木（2）按 `natural_forest` 單價估算，保留原始分類與資料表。既有資料包可直接沿用，建築及道路像元不重複計費。

## 6. 對照期末專題計畫書的圖資缺口

以下對照計畫書第 2–4、7–9、12 頁與目前共用資料包 `35e5c463c5ac`。只列專案內可核對的內容，不代表組員另存的檔案。

| 資料 | 現況與影響 |
| --- | --- |
| 野火風險 | 缺研究團隊的全年、乾季、雨季 1–5 級風險圖。現有歷史火點只能呈現觀測分布。 |
| 歷史燒毀範圍 | 缺 MODIS MCD64A1 或其他有日期的燒毀範圍。若要驗證損失，還需同地區、同時期、同類別的實際損失紀錄。 |
| 人口 | 缺 WorldPop 印尼 2025 人口計數網格。原前端的台灣人口範例不能用於加里曼丹。 |
| 土地覆蓋 | 2020 Hybrid 10 公尺網格支援假設林地、農作物與油棕估價。OSM 土地使用面用於地圖、向量交集與網格內的用地細分。計畫書的 MapBiomas Indonesia Landy 和 ESA WorldCover 2021 尚未匯入。 |
| 林地與經濟作物 | 四類單價已有，但缺可區分天然林、採伐特許區、橡膠園及紙漿林的空間資料。現有 Trees 類別無法直接分攤這些用途，模型暫以天然林單價統一估算。 |
| 歷史火點 | 目前只有 2022–2026 年各年 8–10 月。需向來源確認是否為 FIRMS VIIRS，原始 GeoJSON 僅附時間與 FRP，缺偵測信心等欄位。 |
| 建築、交通與設施 | 建築有輪廓，3,110,672 筆中有 3,039,043 筆未填 building_type。道路有分類，缺逐段可靠路寬與鋪面。學校、診所、醫院有部分 OSM 面資料，未確認收容能力。計畫書提到的鐵路、航空及大眾運輸尚無獨立圖層。 |
| 行政區 | 五省邊界齊全。另有的 OSM 行政區只有 Bengkayang 一筆，若要按縣市統計需補齊同層級邊界。 |

若要改善目前模型，先補林地與作物細分類。若要驗證全燒情境的量級，先補歷史燒毀範圍和可比損失紀錄。缺少人口及風險圖不影響現有建築、道路和農業估價。

## 7. 五省土地覆蓋與用地對照

共用資料包內，五省總面積約 5,352.91 萬公頃。OSM 土地使用面聯集約 1,732.51 萬公頃，覆蓋 32.37%。這兩項以 EPSG:6933 向量面積計算。下表採 10 公尺網格中心點統計，邊界與向量面積有些微差異。

| 樹木像元與 OSM 用地重疊情形 | 公頃 |
| --- | ---: |
| 全部樹木 | 42,980,729.05 |
| 其中無 OSM 覆蓋 | 27,807,756.67 |
| 其中標示森林 | 14,662,856.35 |
| 其中果園或農地名稱提及油棕 | 112,254.79 |
| 其中 OSM 分類衝突 | 5,105.08 |

上表節錄部分細項。樹木有 35.30% 位於 OSM 用地面內，包含分類衝突。即使名稱提及油棕，同一用地面也可能涵蓋水域、道路或已計價的油棕。森林標籤無法辨明天然林和經營用途。本次未找到符合[名稱規則](impact.md#土地覆蓋與-osm-用地套疊)的橡膠園線索。

若要重算所有分類，啟動 API 後在專案根目錄執行以下指令。腳本唯讀查詢資料庫，逐塊掃描已裁切的全區網格，進度輸出到標準錯誤。JSON 保留在本機，不需隨 ZIP 發布。

```sh
docker compose exec -T api python - < scripts/audit_landuse.py > data/processed/landuse-audit.json
```
