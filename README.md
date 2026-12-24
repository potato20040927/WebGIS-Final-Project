# Kalimantan 野火影響評估系統

在 OpenLayers 地圖上圈選加里曼丹五省內的區域，查詢圖徵交集，或試算全燒情境下的潛在損失。Docker Compose 一起啟動前端、FastAPI、PostgreSQL 17、PostGIS 與 pgAdmin。

## 線上版

[開啟加里曼丹野火影響評估地圖](https://webgis-final-project.vercel.app/)。可直接切換圖層、繪製範圍、查詢交集與估算損失。第一次使用可先在「編輯」載入範例或農林範例。分析假設圈內全燒，估價範圍及限制見[估算方法](docs/impact.md)。

Vercel 透過 GitHub 連接本專案，以 `main` 為正式分支。前端變更合併到 `main` 後會觸發建置，成功後更新正式網址。其他分支可用來預覽。Vercel 的 Root Directory 為 `finalproj_frontend`，建置設定見 [vercel.json](finalproj_frontend/vercel.json)。

Vercel 將 `/api/v1/` 轉送至 Google Cloud 台灣主機的 Caddy 和 FastAPI。PostGIS 與 10 公尺土地覆蓋網格保留在主機上。詳見[部署、更新與停用](docs/cloud.md)。可檢查[資料庫連線狀態](https://webgis-final-project.vercel.app/api/v1/health)。

若要在本機只檢查靜態地圖，可用 Node.js 執行以下指令。

```sh
cd finalproj_frontend
npm ci --ignore-scripts
npm run build
python3 -m http.server 4173 --bind 127.0.0.1 --directory dist
```

開啟 [本機展示版](http://127.0.0.1:4173/)。靜態展示版不呼叫 API。Vercel 透過 `WEBGIS_API_ENABLED=1` 啟用分析。Docker 版直接使用原始頁面，搭配自己的 API。

## 組員第一次啟動 Docker 完整版

只需安裝 Git 和 Docker Desktop（Linux 可用 Docker Engine + Compose v2）。先啟動 Docker，並為映像檔、資料包、資料庫及還原暫存留出數 GB 空間。主機不用安裝 PostgreSQL、PostGIS、Python 或 pgAdmin。

1. 取得專案。

   ```sh
   git clone https://github.com/potato20040927/WebGIS-Final-Project.git
   cd WebGIS-Final-Project
   ```

2. 另向組內取得 **`WebGIS-Data-35e5c463c5ac.zip`（約 509 MiB）**。將 ZIP 原檔放到已建立的 [data/team/](data/team/) 資料夾。完整路徑應為 `data/team/WebGIS-Data-35e5c463c5ac.zip`。請勿手動解壓縮或混放不同版本。Git 只提供程式與校驗碼，不包含圖資或密碼。

3. 在有 `compose.yaml` 的專案根目錄執行以下指令。預設設定不需要建立 `.env`。

   ```sh
   docker compose up -d --build
   ```

4. 首次啟動會下載映像檔、產生三組獨立密碼、解壓檔案並建立 PostgreSQL 17、PostGIS、唯讀 API 帳號。還原完資料、GiST 索引與成本表，確認校驗碼及筆數後，才會啟動 API 和 pgAdmin。初次下載及還原可能需要數分鐘。

5. 等待 [健康檢查](http://127.0.0.1:8000/api/v1/health) 回傳 `ok` 後，開啟 [前端地圖](http://127.0.0.1:5173/)。從「編輯」選擇「載入範例」，再按「估算損失」，這份資料包應得到 125 棟建築、12 段計價道路及 154,881,588,977 IDR。按「查詢交集」則可看到包含未計價路段的 18 段道路。

`docker compose ps -a` 中的 `prepare`、`restore` 是一次性工作，完成時顯示 `Exited (0)` 屬正常。後續重新執行同一條啟動指令會沿用原有資料庫與密碼。

| 服務 | 預設位置 | 用途 |
| --- | --- | --- |
| 前端 | [OpenLayers 地圖](http://127.0.0.1:5173/) | 圈選、量測、查詢屬性及估價 |
| FastAPI | [Swagger UI](http://127.0.0.1:8000/docs) | 瀏覽與測試 API |
| OpenAPI | [openapi.json](http://127.0.0.1:8000/openapi.json) | 前端串接規格 |
| 健康檢查 | [GET /api/v1/health](http://127.0.0.1:8000/api/v1/health) | 確認 API 能透過應用程式帳號執行 PostGIS 函式 |
| pgAdmin | [管理介面](http://127.0.0.1:5050) | 瀏覽資料庫 |
| PostgreSQL | `127.0.0.1:5432` | 供 QGIS 等本機用戶端使用 |

連接埠只綁定本機。若 5432 已被其他程式使用，可在專案根目錄建立 `.env`，只需填寫 `POSTGRES_PORT=5433`。其餘可選設定見 [.env.example](.env.example)。容器之間固定使用 `db:5432`。

## pgAdmin 與本機密碼

使用 API 無須取得密碼。需要管理資料庫時，預設登入信箱為 `admin@webgis.example.com`。在自己的終端機查看 pgAdmin 登入密碼。

```sh
docker compose exec pgadmin cat /auth/pgadmin/password
```

登入後展開 **Servers → Kalimantan WebGIS**，選取 `webgis_db`。若要求資料庫密碼，使用下列指令查看本機 `postgres` 密碼。

```sh
docker compose exec db cat /auth/db/password
```

不要分享上述輸出。密碼儲存在各自的 Docker 資料卷，API 只會掛載唯讀帳號的密碼。原有環境請保留原始 `.env`，首次升級會沿用其密碼。服務初始化後修改 `.env` 不會重設資料庫密碼。

## 常見問題與資料維護

- 已經在 `main` 執行舊版的組員，請在專案根目錄執行 `git pull --ff-only origin main`，再執行 `docker compose up -d --build`。本版更動了前端掛載位置與 Nginx 設定，重建後重新整理網頁即可沿用原資料包。
- 缺少資料、校驗失敗或服務未啟動時，查看 `docker compose logs --tail=60 prepare restore db`。修正後重新執行同一條啟動指令。空白庫的還原會在同一筆交易中完成，失敗會回滾。
- 解壓後的資料庫備份位於 `data/team/webgis_db.dump`，API 以唯讀方式使用 `data/processed/lulc/kalimantan_2020.tif`。若檔案損壞，先將損壞檔移出專案備份，保留正確版本 ZIP 後重跑。程式只自動解壓缺少的檔案。
- 已有完整資料庫及網格的組員不必重新取得 ZIP。既有資料庫只做驗證，不會因為換 ZIP 就自動覆寫。請勿隨意刪除 Docker 資料卷或執行 `docker compose down -v`。
- 若要從原始資料自行匯入，或只需要空白開發環境，請改用 [原始圖資流程](docs/data.md)。維護者製作新版資料包請參考 [匯出與換版](docs/team-data.md)。

## 地圖操作與前端開發

- 按左上「圖層」展開清單。起始只開啟五省省界。圖例隨選取的圖層和縮放層級更新，點「圖例」可以收合。Z 表示縮放層級。全區顯示 OSM 土地使用、主要道路、設施位置、建築與火點群組。點群組可放大，點個別圖徵可查屬性。圖層的[顯示規則和資料缺口](docs/data.md#4-供前端使用的圖磚)詳見圖資說明。底圖使用 OpenStreetMap，需要網路連線。
- 放大到街區後在「編輯」選擇「繪製多邊形」，點選至少三個頂點，雙擊或點回起點完成，Esc 可取消。新範圍完成後會取代前一個範圍並展開右側分析面板，可用工具列的「野火分析」收合或重開。量測工具的圖形不會送去估價。
- 「土地覆蓋 · 2020」用底色表示網格分類。「土地使用 · OSM」依用地著色，僅涵蓋五省約 32.37% 的面積。「整合土地利用」以網格為底，疊加 OSM 斜紋。三種顯示模式擇一，取消勾選可關閉。點地圖可查看當前圖面取樣，放大可查看細節。手機版開啟圖層清單時，圖例移到清單下方。
- 「查詢交集」列出圈內圖徵與量測值。「估算損失」只對有適用單價的資產計價。兩個按鈕都會送出六個圖層名稱，勾選圖層或縮放地圖只影響顯示。詳見[圖資用途](#圖資在分析中的用途)和[損失計算方式](#第四階段經濟損失估算)。
- 選「編輯」→「載入農林範例」→「估算損失」，展開「土地覆蓋 × OSM 土地使用」各項查看面積。按「在地圖顯示樹木細分」可對照樹木與森林、果園等用地的位置。名稱提及油棕的果園約有 991.16 公頃與樹木重疊，這部分已按假設林地計價，不再加計油棕損失。使用原資料包即可，詳見[套疊方法與限制](docs/impact.md#土地覆蓋與-osm-用地套疊)。
- 若土地覆蓋分析逾時，可重新圈選較小範圍，或按「只估算建築與道路」沿用同一範圍。後者顯示的小計不含假設林地、農作物及油棕。若向量查詢也逾時，請放大地圖後縮小範圍。
- 前端原始碼在 [finalproj_frontend/image/src](finalproj_frontend/image/src/)。Nginx 將同源 `/api/` 轉送至容器內的 `api:8000`。若主機 5173 已被占用，可在 `.env` 設定 `FRONTEND_PORT`。修改 HTML、CSS 或 JS 後重新整理即可。OpenLayers 已包在映像檔內，原有台北範例圖資不會打包或載入。
- 開發者可在啟動服務後於 `finalproj_frontend/tests/` 執行 `npm ci`、`npx playwright install chromium` 和 `npm test`。可用 `FRONTEND_URL` 指定非預設網址。一般組員啟動服務不需要 Node.js。

## 圖資在分析中的用途

地圖的八個顯示選項共用六個向量圖層與一份網格。「整合土地利用」疊加兩種資料，不會額外加總一份面積。後端使用原始幾何與完整解析度的網格計算，畫面上的簡化圖磚、群組和抽樣預覽只供瀏覽。

| 圖資 | 分析方式 | 如何計價 |
| --- | --- | --- |
| 五省省界 `provinces` | 界定研究區，統計圈選範圍與各省的交集 | 省界外不計 |
| OSM 建築 `buildings` | 計算圈內建築占地面積 | 按平方公尺計價，跨界建築只算圈內部分 |
| OSM 道路 `roads` | 查詢交集時統計全部道路，估價時另篩選適用的車行道路 | 按圈內中心線長度計價，排除橋隧、步道等路段 |
| OSM 設施 `pois` | 統計與範圍相交的設施面 | 不另計設施重建費，避免與建築重複 |
| 歷史火點 `fire_events` | 統計 2022–2026 年每年 8–10 月的觀測點 | 不加價，也不用火點推算燃燒邊界 |
| OSM 土地使用 `landuse` | 交集查詢使用向量面。估價時用這些面細分網格內的森林、果園、農地等用途 | 僅供核對，無 OSM 覆蓋處仍保留網格分類 |
| 2020 Hybrid 土地覆蓋 `hybrid_2020` | 估價時選取 `landuse` 即讀取 10 公尺網格，按像元中心是否落在圈內統計，逐列以等積投影換算公頃 | 計入假設林地、農作物、工業油棕園和小農油棕園 |

**假設林地**涵蓋 2020 網格的全部 `Trees`（代碼 2）。現有資料無法可靠區分天然林、人工紙漿林、橡膠園及林業採伐區，因此統一採天然林單價，預設計入總額。即使 OSM 缺漏、分類衝突或標成其他用途，樹木像元仍只計一次。這項假設可能高估或低估個別地區的損失。未計價面積和無資料面積分開列示，兩者都不能解讀為零損失。

## 第三階段空間分析

先以 `GET /api/v1/layers` 確認六個向量圖層的匯入狀態，以 `GET /api/v1/landcover` 確認網格與色碼。在 [Swagger UI](http://127.0.0.1:8000/docs) 中展開 `POST /api/v1/analysis/intersect`，點選 **Try it out**，直接執行預填的南加里曼丹範例。回傳的 ID 可用於圖磚標示與 `GET /api/v1/features/{layer}/{feature_id}` 屬性查詢。

請參閱 [前端串接與分析規則](docs/analysis.md)，了解座標格式、分頁、量測單位和邊界處理。

## 第四階段經濟損失估算

**估算總額 = 建築損失 + 計價道路損失 + 假設林地損失 + 農作物損失 + 工業油棕園損失 + 小農油棕園損失。** 假設圈選範圍與五省重疊的部分全部燃燒，扣除多邊形孔洞。結果代表已計價資產在此情境下的潛在損失，無法預測起火機率、火勢蔓延或實際災損。

| 項目 | 計算方式（2025 年印尼盾 IDR） |
| --- | --- |
| 建築 | 圈內占地面積（m²）× 假設 1 層 × 8,458,200 IDR/m² |
| 計價道路 | 圈內適用長度（m）× 5,732,595 IDR/m。每公尺成本已含假設路寬 5.5 m |
| 假設林地（網格代碼 2） | 全部樹木面積（ha）× 91,296,529 IDR/ha |
| 農作物（網格代碼 5） | 面積（ha）× 18,509,985 IDR/ha |
| 工業油棕園（11）、小農油棕園（12） | 兩類各自的面積（ha）× 198,864,835 IDR/ha |

後端以完整量測精度計算，建築、道路及各土地代碼各自四捨五入至整數 IDR 後加總。若用畫面上已取至小數兩位的面積或長度回算，金額可能略有差異。

選「編輯」→「載入範例」→「估算損失」可核對結果。建築損失為 151,155,739,011 IDR，道路損失為 3,725,849,966 IDR。範圍內沒有樹木、農作物或油棕像元，合計 **154,881,588,977 IDR**。交集查到的 18 段道路中有 12 段適用道路單價。

「載入農林範例」可核對林地估算。樹木約 5,217.40 公頃，假設林地損失為 476,330,442,409 IDR。加上計價道路 782,379,063,215 IDR、農作物與油棕 2,003,335,255,959 IDR，合計 **3,262,044,761,583 IDR**。

直接呼叫 `POST /api/v1/analysis/impact` 時，省略 `layers` 只估建築與道路。要包含假設林地、農作物與油棕，請傳入 `"layers": ["buildings", "roads", "landuse"]`。2025 年單價沿用計畫書第 10–12 頁，可用 `GET /api/v1/costs` 查閱單價及計價道路類別。更多細節見[情境、計價與前端顯示說明](docs/impact.md)。

從第三階段升級請在根目錄執行 `docker compose up -d --build --wait api`，安裝土地覆蓋分析所需套件。沿用原有空間資料、2025 年估價參數與第二階段登錄的網格，無須重匯。

## 開發和驗證

```sh
curl -i http://127.0.0.1:8000/api/v1/health
docker compose exec -T api python -m pytest -q -p no:cacheprovider
docker compose logs --tail=60 api db pgadmin
```

正常時健康檢查回傳 HTTP 200 和 `{"status":"ok","postgis":"ok"}`。當 API 正在執行但 PostgreSQL 或 PostGIS 無法使用時，會回傳 HTTP 503。測試包含實際資料庫連線、模擬連線失敗、OpenAPI 與 CORS。

- 前端預設允許 `http://localhost:5173` 和 `http://127.0.0.1:5173`。若使用其他來源，請將完整來源加入 `CORS_ORIGINS` 的 JSON 陣列，然後重建 API 容器設定。
- 修改 `backend/app/` 會自動重新載入 API。測試檔也會同步掛載。更新 Python 套件時，在 `backend/` 執行 `uv add 套件名稱` 並一併提交 `pyproject.toml` 和 `uv.lock`，再回到根目錄執行 `docker compose up -d --build --wait`。
- `docker compose down` 可停止並移除容器，保留資料卷。使用 `docker compose up -d --wait` 再次啟動。
