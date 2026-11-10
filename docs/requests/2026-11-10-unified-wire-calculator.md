# Wire Calculator 全功能統一報表工作台

- 日期：2026-11-10
- Linear project：TOV1050_Analyzer
- Linear issue：https://linear.app/david-chu/issue/DAV-31
- 負責人：Codex（主代理、report_backend、wire_ui）
- 狀態：In Review；核准範圍已實作及驗收，待使用者重新啟動 source 版本驗收

## 需求與目的

### 使用者與流程

取消 Wire Calculator 的 TOV640／TOV1050 來源切換。使用者只選 Line group、上傳一份或多份 Exception Report，即可分析、檢視圖表及表格、保存、查詢及匯出。統一涵蓋 Analysis、Wire Wear Records、Dashboard、Projection、Remaining Life。

### 商業規則與限制

- 依清理後 Exception Report 每里程代表值計算 TL 平均；不要求完整 CSV raw。
- 保留各路線既有 TL 命中、重疊及物理區間規則、13.2 mm／6.6 mm／120 mm² 幾何設定。
- Task Code 重複合法；EAL D1–D3 的 Track 為 DT。
- 只檢查本次上傳 context 與里程範圍內缺少的 TL；不要求整條線或所有 segment。
- 報表與選定路線矛盾時阻擋並解釋，不得用路線選項覆寫報表事實。
- 保留完整來源識別、digest、版本衝突、原子保存、背景工作取消及視窗／分頁隔離。
- 不修改原始報表、metadata workbook 或正式資料庫以作測試。

## 現況盤點

- 前端：WearCalculatorView、Tov1050WearPanel、WearRecordsPanel、useWearStore，以及三個 analytics panel。
- 後端：wear_jobs、calculation、wear_records、tov1050_wear；兩套 repository 與 wear_cycle_analytics。
- 已有測試：各系統 preview/save/export、wear_jobs、analytics 與前端 store/panel tests。
- 截圖顯示 TWL 單檔約20.3 MB，合法且支援單份。按鈕因 cycleDate 為空停用；另有逐檔 preset 未匹配的停用條件。單檔上限256 MiB／總512 MiB是現 TOV1050 限制，與此檔案大小無關。
- Dashboard／Projection／Remaining Life 目前讀舊 records，硬編碼 EAL／TML；TOV1050 JSON cycles 不在查詢內。
- 現有 TL 分組缺 branch／track，不能直接合併兩套 records。
- repo 存在大量前輪與使用者未提交修改；本次保留，禁止 reset 或整批提交。

## 設計

### 方案比較

1. 建議：保留既有兩套寫入 adapter，新增共同 records／analytics 模型及單一工作台。完整覆蓋五功能，歷史相容風險較低。
2. 只合併前端：變動少，但後三個 analytics 功能仍沒有 TOV1050 資料，無法滿足需求。
3. 全面搬移共同新資料表：長期一致，但需額外歷史映射、遷移及回滾驗證；本次不採用。

### 範圍與畫面

- 沿用 TOV640 的上傳、背景工作狀態、wear%／平均厚度圖表與結果表布局。
- 五功能一律移除來源切換，路線來自 catalog；LMC 保留 EAL 分支身份，TKL／TKS 等保留實際 parent／branch。
- 移除指定長篇提示。保留來源錯誤、缺 TL 與保存衝突等可操作訊息。
- 上傳後以唯讀摘要顯示報表識別出的路線、分支、方向、里程及量測日期；不要求挑 run preset。
- 計算日期沿用 TOV640 的選填規則，欄位可保持空白：使用者有填寫時優先使用該日期；未填寫時，由後端自本次上傳批次的量測日期選取最新日期。不得取資料庫其他批次日期或今天日期代替。保留各檔 acquisition range；只有留空且批次無法取得有效日期時，才顯示明確補填原因。空白本身不得停用分析按鈕。
- 檔案大小限制必須在共用 UI／API 一致；使用現 TOV1050 的每檔256 MiB、總512 MiB、最多24份，並保留 bounded background worker，避免一次讀入所有 workbook。
- Records 保留既有矩陣／篩選／匯出、編輯與版本衝突流程。不同儲存來源的操作依 namespace 路由；不把 TOV1050 id 當成舊表 id。
- Dashboard 支援所有路線及單期最新值。Projection／Remaining Life 使用相同 filters 和 series；少於兩個不同日期明示歷史不足，零或負磨耗率顯示無法推估。

### 資料流與錯誤處理

1. 共用背景入口接收 Line group＋報表，自 workbook 的明確 metadata／Summary／Wire Wear／ChartData context 識別；檔名僅補缺，不能蓋過矛盾。
2. 後端組出 manifest 與 provenance，再按 catalog 選既有計算 adapter。Task Code 不能作唯一身份；不任取第一個 preset。
3. 逐檔回傳識別結果／缺漏／矛盾；有效單份報表可分析。進行中與真正缺漏的停用原因可見，避免無說明灰按鈕。
4. 共同 read model 帶 namespace/id、parent line、branch/section、direction、TL、cycle date、acquisition range、physical intervals、平均厚度／wear%／SD、statistics mode、algorithm、geometry、metadata fingerprint、source lineage。
5. 共用 identity helper 用於 records、表格 key、圖表及 analytics。TOV1050 同 TL 不同分支／方向分開；legacy 跨方向實體 TL 保留既有 identity，不任意拆分。
6. 正規化 UT／DT 與舊 UP／DN 的顯示及篩選，保留原始方向；Siding 不強制歸入主線。
7. 趨勢以完整實體 TL identity＋相容 statistics mode／algorithm／geometry 分組。full_raw、report_chainage_median、未能證明模式的 legacy/manual 不混合回歸；實際區間改變不靜默擬合。
8. 沿用 cycle date 作 OLS 時間軸。單批多天量測不創造多個歷史點；同日期重複 TL 保存仍依既有衝突規則，不新增自動 append／replace。
9. 所有五頁共用資料版本與刷新失效規則。保存、編輯或刪除後同步刷新各頁；保留遲來回應失效、取消、同 job 重試、不重送保存。

### 不在範圍

全面遷移資料庫、重算舊 raw、把舊數據重新標示為 median、改 Exception Detector／raw 匯出、修改 metadata、portable 打包，以及新增同批次 TL 自動合併語意。

### 驗收標準

1. 真 TWL 單份報表不挑 preset／不手填已可識別日期即可分析，顯示圖表、表格並可保存及匯出。
2. TML、EAL／LMC、TWL、TKL／TKS、DRL／PL 的 context 識別、Line group 篩選及五功能可用；沒有來源分頁或指定長提示。
3. 真 EAL 全12份及部分範圍重跑，平均、SD、wear%、TL coverage 與既有基準一致；只提示範圍內缺 TL。
4. 同名 TL 跨 track／branch 不互相吞併；不同 pass/group 的合法代表值不按 chainage 任意去重；raw/report 歷史不混合。
5. 單期顯示最新值與不足原因；兩期以上相容正磨耗資料可計趨勢／壽命，零負率有明確狀態。
6. 五頁筆數／篩選／匯出一致；既有記錄可讀，原有編輯、刪除、衝突及版本契約不退化。
7. 上傳大小限制前後端一致，背景長作業、切分頁／關閉／取消／延遲回應維持既有保護。
8. 執行相關後端與前端回歸、TypeScript／production build、真報表 HTTP 測試，以及1366／600／390px畫面檢查；來源SHA與正式DB不變。
9. 日期選填回歸：有填日期優先（即使不同於批次最新日期）；留空單檔採來源日期、留空多檔採本批次最新量測日期；不受檔案上傳順序或既有資料庫日期影響。預覽、保存及匯出使用相同解析結果；日期空白不阻擋提交。

## 執行紀錄

### 實作

使用者已批准設計。進入分工實作：report_backend處理統一背景入口及來源識別，wire_ui處理五功能前端，unified_analytics處理共同read model與全路線analytics；主代理整合、真資料及HTTP／畫面驗收。詳docs/plans/2026-11-10-unified-wire-calculator-implementation.md。

### 測試與 debug

已檢查兩張指定截圖、按鈕停用條件、既有 API／儲存／analytics 流程及 git status；以下記錄為本輪實作後實際驗證。

2026-11-10 使用者補充：計算日期是 optional；有填優先，沒填採本次上傳批次最新日期。已修正設計與驗收標準，並同步 Linear；此補充不表示本輪整合已完成實作。

### 驗收結果

核准範圍已完成。五功能共用 Line group、完整 TL identity、records 與 analytics；移除來源切換、手選 run preset 及指定長提示。日期有填優先，空白取本批次報表內容最新量測日。保留兩套 repository、背景 job、digest/version 與原子保存契約。

### 最終測試與證據

- 後端相關整合回歸：249 passed、10 deselected，46.33 秒；命令與輸出見 `outputs/verification-2026-11-10/backend-regression.log`。涵蓋 wear API、background jobs、records、analytics、cycle IO/application、sync；`-k 'not real'` 的真資料另列如下。
- 前端15檔去重122 tests passed；TypeScript 與 production build 成功（4156 modules）。實際命令、中途測試修正與最終結果見 `frontend-verification.json`、`frontend-build.log`。
- 真 EAL 全12份經 Vite→Uvicorn：136 TL 平均、SD、wear% 對既有基準逐值一致；預覽提交0.422秒／背景493.547秒，儲存提交0.547秒／背景472.703秒。日期為2026-10-08，來自LMC報表內容的 `task_run_date=20261008`，而非檔名日期。五頁 read model、一期不足及Excel137列（含標題）核對通過。證據 `unified-http-eal.json`。
- 真 TWL 單檔空日期：22 TL；真 TKS（TKL parent）單檔：4 TL。實際 HTTP 預覽、儲存、workbench、Dashboard、Projection、Remaining Life、完整及指定 identity Excel 匯出通過，平均與sample SD對獨立舊oracle一致，來源SHA相同。證據 `unified-http-tov1050.json`。
- 冷啟及有結果狀態各五頁×1366／600／390px，共30組畫面檢查通過，無頁面水平溢出、pageerror或API錯誤；真TWL空日期可按Process，兩圖各22點、表格22列、UI Excel 22個TL值一致。Analysis畫面重播真HTTP preview結果；Records／analytics及下載使用真隔離後端。證據 `unified-visual-cold.json`、`unified-visual-results.json` 及相關PNG；人工覆核桌面Analysis、390px Records、桌面Remaining Life。
- 同名TL跨分支／方向、raw/report/unknown/manual模式與physical intervals分隔；零負率／一期不足、人工日期覆寫與空日期、上傳限制、late response及同job保護均有回歸。
- `git diff --check` 通過（僅既有換行提示）。測試DB在outputs下隔離，來源報表SHA不變；未以正式DB作測試。自建8001／5192服務及舊UI驗證程序已停止。

### 限制與交付狀態

- 報表識別及計算仍需讀取大型Excel；本輪解決統一流程及背景請求可靠性，未專門優化解析速度。
- TOV1050來源記錄保留唯讀，支援查閱與匯出；舊來源保留既有編輯與sync。不足兩個相容日期不推算壽命。
- 設計／計畫commit為 `bceae2f`；功能修改未commit/push，未重打包portable。保留使用者與前輪dirty edits及原始workbook。

## Linear 同步

- 工作階段已確認 Linear MCP 掛載，get_issue DAV-31 成功。
- Issue 狀態：In Review（最終驗收同步）。
- Next action：使用者重新啟動 source 版本，以單份 TWL 或整批 EAL 驗收統一工作台；portable若需更新須另行打包。
- 阻塞／需要決策：設計及日期規則已獲批准；目前無需新增決策。

## 相關檔案

- 01 Screenshot/Wear Calculation (TOV1050 tab).png
- 01 Screenshot/Wear Calculation (TOV640 tab).png
- docs/requests/2026-11-09-wire-report-upload-feedback.md
- docs/requests/2026-11-09-wire-network-startup-feedback.md

### 本次實作相關未提交檔案

- 後端：`wear_unified.py`、`wear_jobs.py`、`tov1050_wear.py` API；`wear_report_identity.py`、`wear_unified_model.py`、`tov1050_wear_report.py`；`wear_records.py`、`wear_cycle_analytics.py`、`wear_cycle_io.py`、`wear_cycle_aggregation.py`、`wear_cycle_repository.py`、`wear_cycle_types.py`、`database.py`、`schema.sql`等既有adapter與provenance整合。
- 前端：`WearCalculatorView.tsx`、`useWearStore.ts`、`useWearRecordsStore.ts`、`wireJobs.ts`、`types/api.ts`、`wearIdentity.ts`、`WearAnalyticsFilter.tsx`及各Wear圖表／表格／records／analytics panel，與對應tests。
- 驗證：`test_wear_unified_model.py`、wear API/job/record/IO相關tests；完整執行命令及生成的測試腳本、JSON、PNG、xlsx、logs位於 `outputs/verification-2026-11-10/`。
- 上列部分檔案亦含前輪修改；完整工作樹另有使用者資料／截圖與前輪功能，不宣稱全部屬本次變更，未整批提交。
