# 雲端部署與維護

瀏覽器透過 Vercel 的同源路徑 `/api/v1/` 存取台灣 Compute Engine 上的 Caddy。外部只開放 80 與 443，SSH 限 [Google IAP](https://docs.cloud.google.com/iap/docs/using-tcp-forwarding)。Caddy 僅轉送地圖與分析 API，同時最多處理兩個分析請求。API 是公開服務，請勿送出敏感位置。共用 ZIP、資料庫密碼和備份都留在主機上，不經 GitHub Actions。

## 日常檢查

在本機專案根目錄驗證正式站的 PostGIS、交集及估價。腳本使用目前的共用資料包作為基準。不同處理器算出的建築面積有極小差距，金額允許相差 1,000 IDR，分項加總仍須完全一致。

```sh
python3 deploy/check-api.py https://webgis-final-project.vercel.app
gcloud compute ssh webgis-api --zone=asia-east1-b --project=kalimantan-webgis --tunnel-through-iap --ssh-key-expire-after=2h
```

連入 VM 後可檢查容器與最近一次自動更新。

```sh
cd /opt/webgis
sudo docker compose -f compose.yaml -f compose.gcp.yaml ps -a
sudo systemctl list-timers webgis-update.timer
sudo journalctl -u webgis-update.service -n 40 --no-pager
```

## 更新流程

- 前端由 Vercel 依 GitHub 的 `main` 自動建置。網域變更時，請同步調整主機的 `API_SITE` 和 [vercel.json](../finalproj_frontend/vercel.json) 的 HTTPS 目標。現在使用第三方 sslip.io 解析固定 IP，適合短期展示。
- [GitHub Actions](../.github/workflows/backend.yml) 執行不需要圖資的測試。主機每三分鐘檢查公開儲存庫的 `main`。只有 `backend/` 有變更且對應提交的檢查成功才重建 API。候選容器先用唯讀帳號測試真實資料，再切換版本。切換時可能短暫中斷，健康檢查或範例分析失敗會切回上一個映像檔。可用 `sudo systemctl stop webgis-update.timer` 暫停後續檢查。
- 合併前請審查後端程式、依賴及 Dockerfile。前後端獨立更新，請保持 API 向後相容。修改資料庫、圖資、Compose 或部署腳本需要另外維護，不會由計時器覆蓋。
- 雲端初始化會執行 [overview.sql](../deploy/overview.sql)，預先計算 Z5 到 Z7 的建築群組。更換建築資料後，請依序執行 `REFRESH MATERIALIZED VIEW display.building_centers` 和 `REFRESH MATERIALIZED VIEW display.building_cells`。分析與詳細圖磚仍查詢原始圖徵。若更換共用資料包，也要更新驗收範例與雜湊清單。

## 在新主機重建

1. 使用 Ubuntu 24.04 amd64、2 vCPU、8 GB 記憶體及 50 GB 磁碟。專用網路允許外部 TCP 80、443，以及來自 `35.235.240.0/20` 的 TCP 22。VM 不需掛載 Google Cloud 服務帳戶。將 API 網域指向固定 IP。
2. 透過 IAP 將已審查的 `deploy/setup-vm.sh` 傳到新 VM，以 `sudo bash setup-vm.sh` 安裝 Docker。在 `/opt/webgis` 放入 `backend/`、`database/`、`deploy/`、`compose.yaml` 和 `compose.gcp.yaml`，由 root 管理。另將指定版本 ZIP 私下傳入 `/opt/webgis/data/team/`。不要複製開發機的密碼或 `.env`。
3. 在 `/opt/webgis/.env` 寫入一行 `API_SITE=你的主機名稱`，省略協定及路徑。在主機上執行下列指令，待 HTTPS 和資料驗證通過後再啟用計時器。

```sh
cd /opt/webgis
sudo docker compose -f compose.yaml -f compose.gcp.yaml up -d --build --wait --wait-timeout 600
python3 deploy/check-api.py "https://$(sed -n 's/^API_SITE=//p' .env)"
sudo install -m 644 deploy/webgis-update.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now webgis-update.timer
```

## 試用額度與停用

請定期查看 [Google Cloud 帳務](https://console.cloud.google.com/billing) 的試用餘額及到期日。此規格會消耗試用額度。暫停 VM 會中斷線上分析，保留的磁碟與固定 IPv4 仍可能計費。結束展示前，先把 Vercel 建置指令改回 `npm run build`、移除 API 轉送並確認展示版生效。確認資料已另存後，再視需要刪除 VM、磁碟並釋放固定 IP，以免舊網域指向他人取得的 IP。
