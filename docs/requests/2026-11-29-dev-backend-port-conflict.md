# 開發模式後端埠衝突及啟動錯誤

- 日期：2026-11-29
- Linear project：TOV1050_Analyzer
- Linear issue：[DAV-53](https://linear.app/david-chu/issue/DAV-53)
- 負責人：
- 狀態：Done

## 需求與目的

`npm run dev` 遇到既有 Uvicorn backend 佔用 IPv4 127.0.0.1:8000 時，仍須啟動自己的 backend，並讓 Electron、Vite proxy 及 renderer readiness 使用同一 API 埠。About 頁不得在 backend readiness 未成功前呼叫 diagnostics，以免啟動競態顯示 Axios 500。

## 現況盤點

- 後端 `/api/health` 及 `/api/diagnostics` 使用同一 FastAPI router app，fresh TestClient 與直接 Uvicorn 均可回 200。
- Windows 上 IPv4 127.0.0.1:8000 已佔用時，Node `listen(8000, 'localhost')` 仍可在 ::1 成功，但 production development Uvicorn 明確綁定 127.0.0.1，因此原先 API port probe 會誤判。
- Vite 開發 proxy、Electron 啟動及 Electron health check 應共用 launcher 動態選定的 `TOV1050_API_PORT`。Portable production 預設使用 8000。
- About 首次 mount 立即請求 diagnostics；MainLayout health check 對 proxy 500 會重試，卻使 Electron console 顯示不必要錯誤。

## 設計與驗收

- 將可用 port 探測抽至小型 Node helper，API 候選 port 明確以 `127.0.0.1` 探測。Vite UI port 保持 `localhost` 探測以符合其 listener host。
- Vite 只注入健康檢查使用的 loopback API URL，Health polling 不經 Vite dev proxy。About diagnostics 在 readiness 為 Ready 後才開始；離線狀態更新錯誤而不嘗試 diagnostics。
- 保存其他 project 工作樹既有變更；runtime smoke test 的 DB_PATH 指向隔離暫存檔。
- 啟動一個服務佔據 127.0.0.1:8000，再執行 `npm run dev`。驗證新 backend 用下一個可用埠，Electron health 回報 Ready，Vite `/api/health` 及 `/api/diagnostics` 均為 200，diagnostics 回傳隔離 DB_PATH。

## 執行紀錄

- `scripts/dev-ports.mjs` 掃描指定綁定位址上的第一個可用埠。Vite 使用 `localhost`，Uvicorn API 使用其實際綁定位址 `127.0.0.1`。
- `scripts/dev-latest.mjs` 將動態 API port 傳遞至 Electron 和 Vite。`electron/main.js` 啟動 Uvicorn 並查詢同一埠，Vite 也使用同一埠 proxy `/api`。正式 app 未設定開發埠時維持使用 8000。
- renderer health probe 使用 Vite build 注入的 loopback URL，避開尚未可達的 Vite proxy。About 頁等 backend Ready 後才呼叫 diagnostics，等待及離線時不發送該 API 請求。

### 測試與驗收

```text
node --check scripts/dev-latest.mjs
node --check scripts/dev-ports.mjs
node --check electron/main.js
passed

node --test scripts/dev-ports.test.mjs
3 passed

npm --prefix frontend test -- --run --pool=forks --maxWorkers=1 src/views/__tests__/AboutView.test.tsx src/components/Layout/__tests__/MainLayout.test.tsx
8 passed

npm --prefix frontend exec -- tsc --noEmit -p frontend/tsconfig.json
passed

在 Uvicorn 已佔用 127.0.0.1:8000 時執行 npm run dev。
launcher 選用 port 8001。Electron health 成功；經 Vite 的 /api/health 及 /api/diagnostics 均回傳 200。diagnostics 確認為該次程序設定的暫存 DB_PATH。
```

測試顯示 Windows 上 `listen(8000, 'localhost')` 可能於 IPv6 成功，而 IPv4 `127.0.0.1:8000` 同時已被佔用。新版 API port scan 探測實際綁定的 IPv4 host，避免 Electron 連上其他服務。

### 最終結果

本次啟動的 Electron／Vite／Uvicorn，以及用來模擬衝突的 Uvicorn 測試服務，均於驗收後停止。測試 DB_PATH 僅存於臨時環境，沒有更動正式資料庫或全域 Node、Git、npm 設定。

## Linear 同步

- 最後同步時間：2026-11-29
- Issue 狀態：Done
- Next action：等待使用者確認正常啟動流程中不再出現 500。

### 本次複驗補記（2026-11-29）

- `node --check scripts/dev-latest.mjs`、`node --check electron/main.js`、`node --test scripts/dev-ports.test.mjs` 均通過，port helper 3 項測試通過。
- `AboutView` 與 `MainLayout` 測試以 `--pool=threads --maxWorkers=1` 執行，2 個檔案共 8 項通過。先前 `--pool=forks` 執行時，MainLayout 3 項通過，但 AboutView worker 啟動逾時；改用 threads 單次重跑後全數通過。
- TypeScript 檢查及 `git diff --check` 通過。
- `npm --prefix frontend run build` 成功，轉換 4117 個 modules。Build 仍顯示 `stream-parser` 的 `assert` browser externalization 訊息及大型 chunk 警告，最大兩個 JS chunks 為 AnalysisWorkspaceSkeleton 5085.61 kB、Plotly 4755.58 kB。
- 獨立 reviewer 指出目前埠探測會在真正啟動服務前釋放 socket，兩個同時啟動的開發程序仍可能選到相同埠；另外，手動把 `TOV1050_DEV_PORT` 與 `TOV1050_API_PORT` 設成相同埠也未有明確防護。這兩種情境不在本次單一舊 Uvicorn 佔用 8000 的重現範圍，尚未實作預約／鎖定處理。
