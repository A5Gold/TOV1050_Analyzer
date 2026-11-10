# 更新本機 codebase-memory-mcp

- 日期：2026-11-10
- Linear project：TOV1050_Analyzer (P-DAV-1)
- Linear issue：[DAV-32](https://linear.app/david-chu/issue/DAV-32)
- 負責人：Codex
- 狀態：Done（新版本已安裝並驗證；現有 Codex 工作階段重啟後載入）

## 需求與目的

依使用者提供的 https://github.com/DeusData/codebase-memory-mcp 更新本機 MCP。

### 使用者與流程

Codex 使用現有 stdio MCP 註冊啟動本機原生 Windows 執行檔。

### 商業規則與限制

保留索引、現有設定與 repo 其他未提交修改。不變更應用程式行為，不持久化環境或 PATH 變更。

## 現況盤點

- 執行檔：C:/Users/chusiukd/.local/bin/codebase-memory-mcp.exe
- 現有版本：0.9.0；GitHub latest release：v0.12.1。
- Codex MCP：enabled、stdio、無額外 args/env/cwd。
- 已閱讀 PRODUCT.md、DESIGN.md 與需求模板；本次為開發工具維護，無產品 API 變更。
- 本工作階段已實際掛載 Linear MCP，且查詢 project/issues/statuses 成功。
- 工作樹已有大量其他功能與資料修改，本次不處理。
- 官方 Codex MCP 文件擷取遭 HTTP 403；以本機 codex mcp get 確認實際註冊方式。

## 設計

### 範圍

下載固定 v0.12.1 Windows amd64 release 與 checksums.txt，驗證 SHA-256，保留舊版備份後手動替換現有執行檔。依官方 manual install 流程，避免全面 installer 變更 PATH 或其他 agent 設定。

### 不在範圍

產品程式、資料、索引重建、其他 MCP、其他 agent 整合與 hooks。

### 資料流與錯誤處理

使用 HTTPS 官方 GitHub release。驗證不通過即停止；先驗證候選檔版本，再替換。保留可還原的原執行檔。現有工作階段可能仍執行舊版，重新開啟 Codex 後載入新版。

### 驗收標準

- 安裝路徑回報 0.12.1。
- 官方 archive SHA-256 相符。
- 新啟動執行檔通過 MCP initialize 與 tools/list。
- codex mcp get 顯示註冊路徑不變。

## 執行紀錄

### 實作

已將現有執行檔更新為 0.12.1，保留原 MCP 註冊路徑、args/env/cwd。舊版保留於 C:/Users/chusiukd/.local/bin/codebase-memory-mcp.exe.backup-0.9.0-20261110。未執行全面 agent installer，未變更 PATH、hooks 或其他 MCP 設定。

下載與測試檔保留於 C:/Users/chusiukd/AppData/Local/Temp/cbm-update-66430824fb8a492eb64370263bc1e6b4/。

### 測試與 debug

已執行 codex mcp get codebase-memory-mcp、原執行檔 --version / --help，以及 GitHub latest release 查詢。

```text
Get-FileHash release.zip -Algorithm SHA256
4E4E0F16B45233AF5C757A1FCBE3C3B16E9056375B1FBE2CE020B6DE75DEDCC0
與 v0.12.1/checksums.txt 的 Windows amd64 archive digest 相符。

codebase-memory-mcp.exe --version
codebase-memory-mcp 0.12.1

codex mcp get codebase-memory-mcp
enabled: true; transport: stdio; command 路徑不變。

python <staging>/verify_mcp.py
initialize: serverInfo.version=0.12.1; protocolVersion=2024-11-05
tools/list: 17 tools（包含 search_graph、get_file_outline、compare_graphs、check_index_coverage）
MCP_SMOKE_PASS

Get-FileHash installed.exe -Algorithm SHA256
39F6A789CD858D7428561AC5AFAEFB9A47B018DCBA0AD6FA41AE71A45E0ED656
```

第一次 Python smoke test 使用 Windows 預設 cp950，遇到 UTF-8 回應解碼錯誤。將 subprocess encoding 明確設為 utf-8 後重跑通過；此為測試端問題。未執行產品測試，因產品程式無修改。

### 驗收結果

四項驗收標準全部通過。現有 Codex 工作階段仍可能連接舊的常駐程序；使用者重新開啟 Codex 後，新工作階段才能取得新版完整工具 schema。未強制結束其他工作階段或進行中的舊版索引工作。

## Linear 同步

- 最後同步時間：2026-11-10
- Issue 狀態：Done
- Next action：使用者重新開啟 Codex，以載入新版 MCP 與完整 17 項工具。
- 阻塞／需要決策：無。

## 相關檔案

- 本需求紀錄。
- 本機 MCP 執行檔及其版本備份（repo 外）。

## 追加需求：重新索引與圖譜網站

- 使用者於 2026-11-10 要求使用新版 MCP 重新檢查並更新專案程式碼索引，再顯示視覺化網站。
- 本工作階段已掛載新版 MCP 工具，並再次確認執行檔為 0.12.1；Linear MCP 實際可用。
- 設計：使用 MCP list_projects/index_status 確認現況，再 index_repository 更新既有專案；等待索引完成，檢查架構與 coverage，啟動本機 CBM Lens 並開啟專案 URL。
- 範圍：只更新知識圖譜與啟動視覺化，不修改應用程式碼及業務資料。
- 驗收：MCP 索引成功、架構可讀、記錄 coverage 限制、本機網站 HTTP 可存取且已為使用者開啟。
- 狀態：In Progress。
- Next action：查詢索引現況並更新。
- 初次新版自動索引遇到大型原始 CSV（約 80 MB）與 generated metadata JSON 解析 crash，daemon 自動 quarantine/retry。新增 `.cbmignore` 排除 reference data、screenshots、output documents 與 outputs，保留程式、測試、設定與文件供圖譜索引；不刪除資料。這是追加的索引設定調整。
- 網站 HTTP 200（CBM Lens Beta），已透過 open_in_codex 開啟，ui.log 收到該專案 architecture 頁的 browser session 紀錄。額外嘗試以 Start-Process 開啟外部瀏覽器遭系統 policy 拒絕，既有 Codex 網站頁仍已載入。
- 完成：MCP index_repository status=succeeded（2026-11-10T05:29:25Z）；full index metadata complete、hash_records_complete=true、generation_matches=true。
- 圖譜：7,927 nodes / 30,239 edges；Python 207、TypeScript 183、HTML 2、JavaScript 2、CSS 1、SQL 1 個程式檔。數量較舊索引減少是排除原始資料與 generated outputs 的預期結果。
- 抽查 backend/app/main.py、frontend/src/views/WearCalculatorView.tsx、backend/app/core/calculation/tov1050_wear.py：metadata_match / no_recorded_issue。這是靜態索引檢查，不等於執行產品回歸測試。
- Coverage 限制：backend/app/core/schema.sql、backend/pytest.ini、docs/audits/2026-09-02-tov1050-metadata-candidate-validation.json、docs/tov640-analyzer-visual-guide.html 為 parse_partial；parse_unusable=0、skipped=0。需要審查這些檔案時仍須讀取來源。文件 references 有 793 MENTIONS，另有 ambiguous=225、below_bar_tier=16、missing=34。
- 本機 URL：http://127.0.0.1:9749/?project=C-Smart-Maintanence-TOV1050_Analyzer&workspace=architecture 。daemon 為 session-managed，最後一個 MCP session 關閉後網站可能停止。
- 追加驗收：完成。Next action：使用者於 Architecture / Explore / Galaxy 探索；coverage 訊號不代表完整性保證。
- 本次未提交檔案：.cbmignore 與本需求紀錄；其他既有修改未處理。Linear DAV-32 已記錄索引、debug、驗證與限制。
