# Wear Calculator 測試回饋：批次流程與視圖調整

- 日期：2026-11-28
- Linear project：TOV1050_Analyzer
- Linear issue：https://linear.app/david-chu/issue/DAV-33
- 負責人：Codex
- 狀態：In Review

## 需求與目的

修復 KTL 等 Exception Report 批次計算的 TL 類型誤判與局部上傳提示，放寬可安全保存的批次條件，並改善日期、批次分頁、圖表及切換頁面後的資料保留。另將 Wire-Wear-Trends Excel/HTML 儀表板作為第二階段設計輸入。

### 使用者與流程

維運分析員一次整理一批報表，可包含不同日期、不同 Task 或線路局部路段。先預覽有資料的 TL，依來源日期計入月度資料庫，再查看該批或歷史分析。

### 商業規則與限制

- 所有 wear 值仍來自完整報表 ChartData 原始資料；不使用圖表抽樣值。
- FromM/ToM metadata 是 TL 實體範圍；不可把報表觀測首末點聲稱為宣告路段界限。
- 不應以尚未上傳的 TL、其他 track 或遠端 chainage 阻擋可驗證已觀測資料保存。
- 同月批次取值與 SQLite revision/digest 契約維持原模型。
- Metadata workbook 為唯讀來源。
- Wear 月度資料使用應用既有 SQLite。

## 現況盤點

- 相關程式碼：backend/app/core/calculation/wear_monthly_ingest.py、wear_report_identity.py、wear_monthly.py；backend/app/api/endpoints/wear_monthly.py；frontend/src/components/Calculation/WearMonthlyWorkbench.tsx、WearMonthlyCharts.tsx、wearMonthlyTypes.ts。
- API：POST /api/calculation/wear/monthly/preview、/save、GET /snapshot。repository 以既有 get_database() 連線及 wear_monthly_* 表保存。
- Linear MCP：本工作階段可用，已找到既有 DAV-33。
- 初步根因：KTL OCS boundary gaps of 0.1m 使完整 TL 分類 unknown；missing_line 使用完整線路 roster，包含未上傳方向與遠端區段；save gate 將任何 diagnostic 一律視為阻擋。
- KTL workbook 的 Summary 有宣告 TL/FromM/ToM 但 identify_reports 目前僅讀 ChartData，ChartData 的 Chainage min/max 不是 declared scope。
- 已有 WearBatch 和 WearCalculatorView 測試。

## 設計

### 範圍

修正可信 metadata 邊界連續性、以同分支/track/section 且與觀測 chainage 範圍重疊的 metadata TL 限定局部上傳缺漏候選、按真正阻擋診斷判定保存、空白週期日期取報表任務日期最大值；加入可平行保留多批預覽的工作分頁、按 metadata chainage 起點排序單一厚度圖（含 UT/DT、section、厚度/面積切換）、可切換模組後回來維持分析狀態。

### 不在範圍

歷史互動儀表板獨立子頁實作、全模組視覺重設；另列第二階段設計提案。

### 資料流與錯誤處理

局部缺漏清單以 report branch/track/section 及觀測 chainage bounds 對照 metadata physical intervals 找出候選 TL。這只縮小候選清單，不代表報表已宣告該範圍完整。未有可驗證宣告路段界限時，路段內完整覆蓋狀態維持 unknown。invalid metadata/identity 仍拒收；coverage unknown 只是提示。save 仍以摘要 digest、revision 及來源重新計算防止過期或竄改。

### 驗收標準

- KTL Mainline DT 報表中 metadata 能給出的 TL 不再是 unknown，且不再把全線 UT/遠距 TL 報為本批 missing。
- 路段內缺漏顯示可解釋的 metadata/報表範圍與覆蓋狀態，且不以 observed 首末點當作完整宣告。
- 部分批次可保存，無效來源、模式及 metadata 仍阻擋。
- 空白日期採所有上傳報表中最新 task run date。
- 圖表預設依 Chainage 排序，範圍 7–13.2mm，支援 track、section、remaining area/thickness 開關。
- 預覽／輸入可保留於平行 tab，離開批次以外模組再回來仍可復原。
- backend、frontend 相關測試與前端 build 通過。


## 第二階段提案：歷史磨耗趨勢與 Wear Calculator 整理

參考 `02 Output Document/Wear Database/Wire-Wear-Trends.html` 和同目錄 Excel 中的 `趨勢比較`、`換算關係`、SIL/KTL/ISL 歷史資料頁，沿用目前 wear_monthly_records 所在的應用 SQLite 和既有月度 OLS 分析，不新增第二個資料庫。資料查詢以線路、OCS/ORCR、年份及 TL/多選 TL 為條件，在伺服器先篩選再傳趨勢點，避免載入全線所有 TL 的完整歷史。

歷史頁面先選線路、wire type、年份範圍及張力段。圖表可在「平均剩餘厚度 (mm)」與「剩餘截面積 (%)」間切換，OCS 用實線、ORCR 用虛線；每條 TL 顯示量測點與由該顯示期間擬合的 mm/year 趨勢斜率。選取一條或多條 TL 才請求明細，保留 line 色彩語意、branch/track/TL legend 及日期/厚度 hover。

「厚度與面積換算」以 6.6mm 半徑、13.2mm 新線徑及 120mm² 基準，在單一工程示意圖中同步顯示目前剩餘厚度、弓形截面面積及損失比例。滑桿範圍 0–13.2mm，標出目前選定 TL 的厚度。此圖只作幾何換算展示，不作磨耗偵測輸入。

導航建議保留「批次計算」與「月度資料庫」工作流，將目前 Dashboard、張力段分析、達標年份及年度比較整合至「歷史分析」下的可切換視圖，並把舊版唯讀資料留在資料管理處。批次工作區以線路/週期/檔案作為明確步驟，摘要與 diagnostic 置於圖表前，資料來源細節預設收合。分兩階段交付：先上線篩選式歷史趨勢和面積換算，再依使用者檢閱結果統整整體視覺與導航。

已決定同一 SQLite：兩類資料都由既有應用資料庫 API 管理；wear 使用獨立的 wear_monthly_* 資料表、版本與 audit，維持領域隔離，同時共享應用備份及部署生命週期。獨立 SQLite 會增加同步、備份和桌面封裝的維護成本，現有實作亦已採用共享資料庫。

## 執行補記

- 本輪已實作單圖控制、line 色標、chainage 順序、空白日期、平行批次及跨模組暫存狀態。
- 第二階段歷史查詢圖與截面示意僅完成設計提案，尚未實作。

## 執行紀錄

### 實作

- 修正舊 KTL boundary OCS 列間 0.1m 表示精度，保留大於 0.1m 的實際 metadata gaps。實際讀取 KTL roster 後，使用者列出的 11 個 TL 全部得到 OCS 分類。
- 「全線尚未上傳」候選按 report branch/track/section 和 metadata physical interval 與 observed chainage envelope 相交篩選；observed envelope 僅用來縮小缺漏清單，不充當完整範圍宣告。
- 可保存條件只阻擋無法解決的 legacy TL row resolution；分類 unknown 與報表範圍 unknown 顯示診斷，但不因提示而鎖死有效批次。revision、digest、保存時重算及資料庫交易維持原契約。
- 週期日期前端初始留空；預覽、保存及批次 Excel 匯出留空時均由報表識別流程採 acquisition/task run date 最大值。
- 加入平行批次 tabs，各自保留線路、日期、檔案、preview 和 saved 狀態；Wear Calculator 模組狀態在同一 renderer 工作階段切換功能模組後保留。
- 批次圖改為單圖，按 metadata physical interval chainage 起點排序，厚度軸固定 7–13.2mm，支援 track、section 和剩餘厚度/截面面積切換。Line 下拉加入使用者色碼識別，修正 ISL 藍色 mapping。

### 測試與 debug

```text
.\venv\Scripts\python.exe -m pytest backend/tests/test_wear_monthly_ingest.py backend/tests/test_wear_monthly_api.py -q
25 passed in 6.80s

$env:NODE_USE_SYSTEM_CA='1'; npm --prefix frontend test -- --run src/components/Calculation/__tests__/WearMonthlyWorkbench.test.tsx
14 passed

$env:NODE_USE_SYSTEM_CA='1'; npm --prefix frontend run build
Vite production build completed, 4111 modules. Existing >500 kB chunk-size warning remains.
```

KTL 真實報表 `20260923_KTL_DT_MAINLINE_TIK_WHA_Exception_Report.xlsx` 經 build_batch 預覽：cycle_date=2026-09-23；11 records；11 個使用者列出的 TL 全為 OCS；missing_line=0；diagnostics=[]；can_save=true。路段內完整 coverage 仍 unknown，因來源沒有可驗證 declared boundary。直接 script 輸出含繁體中文的 reason 在目前 PowerShell 顯示為 console encoding mojibake，內部 reason 本身未改。

### 驗收結果

程式測試與建置驗收通過；KTL 單報表 preview 數據通過。尚未用正式 launcher 操作多檔跨線工作流或實際執行保存交易。

## Linear 同步

- 最後同步時間：2026-11-28
- Issue 狀態：In Review
- Next action：使用者以正式 launcher 驗收平行批次與跨模組工作區恢復；第二階段開發歷史趨勢圖及面積換算視圖。
- 阻塞／需要決策：SIL metadata 仍待提供；無 metadata 時保持未知。

## 相關檔案

- backend/app/core/calculation/wear_monthly_ingest.py
- frontend/src/components/Calculation/WearMonthlyWorkbench.tsx
- frontend/src/components/Calculation/WearMonthlyCharts.tsx
- 第二階段參考：02 Output Document/Wear Database/Wire-Wear-Trends.html、Wire-Wear-Trends.xlsx

### 最終驗收補記（2026-11-28）

- 本機前後端已啟動並檢視批次工作台；確認線路選單色彩標示及平行批次分頁可見。
- 已查到視覺檢查期間啟動的 Vite 與 Uvicorn 程序仍在執行。由於它們可能是使用者目前工作環境，未在本次結束時停止。
- 正式 launcher 的多檔批次、跨模組恢復與實際保存交易仍未完成端到端驗收；需在使用者 launcher 流程中操作後確認。
- Linear DAV-33 保持 In Review，下一步為正式 launcher 驗收；歷史趨勢與截面換算列為第二階段。
