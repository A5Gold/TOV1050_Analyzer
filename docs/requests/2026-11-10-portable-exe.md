# 最新版本 Windows portable EXE 打包

- 日期：2026-11-10
- Linear project：TOV1050_Analyzer
- Linear issue：https://linear.app/david-chu/issue/DAV-31
- 負責人：Codex
- 狀態：Done

## 需求與目的

使用者要求將最新程式封裝成 portable dir folder 內可直接啟動的 EXE，包含已核准的統一 Wire Calculator。

## 現況盤點與設計

沿用 package.json 的 Electron Windows x64 dir target、PyInstaller backend_server.spec；重新建置前後端，再輸出新的日期命名 portable 目錄。保留 dist 中既有 portable 與其 data，不執行會清除整個 dist 的 clean:package。所有 npm 程序設定 NODE_USE_SYSTEM_CA=1。封裝沿用現有 runtime config，不修改來源 metadata 或正式DB。

## 驗收標準

- 新 portable 目錄包含 TOV1050 Analyzer.exe、完整 Electron resources、最新前後端與runtime config。
- 封裝後端可啟動，health／統一 Wire API正常；使用隔離資料庫驗證。
- 封裝前端可載入統一五功能；記錄EXE SHA256與交付路徑。

## 執行紀錄

開始檢查既有打包與 portable 啟動契約。Linear MCP已實際掛載，本次沿用DAV-31。

### 實際建置與驗收

- `npm run build:frontend`：成功，TypeScript與Vite production build通過；既有assert externalization及chunk size提示保留。
- `npm run build:backend`：PyInstaller成功（313秒），輸出backend/dist/backend_server。
- `node node_modules/electron-builder/cli.js --win dir --x64 --config.directories.output=dist/portable-2.0.1-20261110`：成功。未清除舊dist。
- `venv/Scripts/python.exe scripts/verify_portable_release.py dist/portable-2.0.1-20261110/win-unpacked --output outputs/verification-2026-11-10/portable-package-verification.json`：通過；1519份backend檔與來源相同，核准metadata SHA一致，無DB/raw/backup。
- `node outputs/verification-2026-11-10/portable-smoke.cjs dist/portable-2.0.1-20261110/win-unpacked`：最終passed。health=2.0.1；portable config/DB路徑正確；五頁可開；TWL單報表空日期Process enabled；統一job/workbench/dashboard routes存在。測試工具曾因Electron CDP相容性及MUI selector失敗，修正工具後通過，未改應用程式。
- Electron/frontend asar 9個檔案逐一SHA比對通過，證據portable-asar-verification.json。人工檢視portable-analysis.png。
- 啟動驗證只寫新版交付目錄的全新DB，測後移至outputs/verification-2026-11-10/portable-generated-data；未使用正式DB。測試程序已停止。

### 交付

- EXE：`dist/portable-2.0.1-20261110/win-unpacked/TOV1050 Analyzer.exe`。
- EXE SHA256：`eb0379d9abb2f294c9d8cf3fe41a6dfb37a5f89e807c6a1ce0fbca6dbcfcf644`。
- 需複製完整win-unpacked資料夾；使用說明與portable-release.json已隨附。保留原版本與原data，不自動搬遷。
- 本次封裝包含目前已核准但未提交的功能修改；manifest明記working-tree身份，不能只用HEAD commit判斷版本。
- 本輪未改應用程式及商業規則；新增需求紀錄、驗證工具與證據。無新增阻塞。

## Linear 同步

- 狀態：打包完成；DAV-31回In Review等待使用者驗收。
- Next action：使用者開啟交付EXE驗收，保留整個資料夾。

## 相關檔案

- package.json
- backend/backend_server.spec
- electron/main.js
