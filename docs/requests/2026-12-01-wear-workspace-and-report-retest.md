# Wear 工作區、歷史資料與告警報表驗收

- 日期：2026-12-01
- Linear project：TOV1050_Analyzer
- 狀態：In Progress

## 需求與設計

- 修正啟動 Tooltip、告警用語與 TML 批次保存重送。依區段與方向用批次實測首末里程比對 TL，標示推算範圍。週期採手填優先，否則採批次最新量測月份。保留月度趨勢和換線起點判定。
- Wear 工作區沿用現有設計系統，整合批次與 Dashboard、歷史與分析，使用三年預設、路線色、線種、門檻與 50 年預測限制。
- 正規化使用者提供的歷史工作簿，確認 TL 識別及月份，測試 SQLite 匯入與回匯。保留來源及現有資料。
- EAL LOW S1 使用 EAL 類別，修正後重匯。重匯 TML、TWL、TKL、AEL、TCL 可驗證來源的報表，核對日期、路段、來源和結果。

## 執行及驗收

進行程式測試、真檔測試與介面驗收，記錄未配對來源和需使用者核定的工程資料。

## Linear 同步

- Next action：分工修正與測試。

## 接續驗收

- 本會話 codebase-memory-mcp `index_status` 為 ready。Linear MCP 讀取 DAV-55 成功，狀態為 In Progress。
- 接續既有設計與工作樹。每檔觀測區間按分支、Track、Section 合併比對 Metadata TL，檔間未觀測區間只作提示。保存使用固定上傳位元組並校驗 digest、revision 與重複提交；批次歸屬日期與換線事件各自呈現。
- 歷史匯入前以 SQLite backup API 建立備份，核對現有資料與來源，再以應用匯入和匯出回讀。告警報表在獨立目錄輸出並記錄來源雜湊及 task_run_date。

### Electron 與真實 TML U1

- 用 Playwright 驅動本機 Electron 主程式。About 起始畫面在側欄載入時顯示，Tooltip 沒有再回報 disabled button 警告。Wear 批次預覽後修改測試副本的 LastWriteTime，保存仍成功，控制台未出現 ERR_UPLOAD_FILE_CHANGED。
- 真實輸入為 02 Output Document/TML/20261002_TML_U1_WKS-TAW_Exception_Report.xlsx。共 41,159 列，Mainline／UP／Mainline 觀測 81,243.0–91,532.5 m，15 個 TL，零缺漏、零診斷。歸屬日期 2026-10-02，月份 2026-10。手填 2026-11-01 的預覽採手填月份。
- 背景工作及隔離 SQLite 回讀 revision 1，digest 唯一。重送為 duplicate，錯誤 digest 與過期 revision 分別收到 HTTP 409。批次及月度 Excel 由應用匯出，月度 Excel 回讀 15 筆。檔案與結果見 outputs/wear-batch-acceptance-2026-12-01/acceptance.json。
- Wear 採三個導覽入口。批次頁收合 Dashboard，歷史磨耗收合張力段分析、年度比較、達標年份。保留應用的 Light 主題，歷史起訖預設目前曆年及前兩年。Electron 在 1200 及 980 寬度回讀正式資料庫的 TML Mainline DN TL 10，共 10 筆、趨勢擬合有效。批次確認及歷史圖表截圖見 outputs/electron-wear-dav-55-2026-12-01/。
- 相關介面檔包含 MainLayout.tsx、TaskLoadingState.tsx、ExceptionGeneratorView.tsx、WearMonthlyWorkbench.tsx、WearMonthlyHistory.tsx、WearMonthlyDatabase.tsx、WearMonthlyCharts.tsx。批次契約在 wireJobs.ts、wearMonthlyApi.ts、wearMonthlyTypes.ts 及後端月度匯入與匯出模組。Git 工作樹含既有及本次未提交修改，未重置既有變更。

### 歷史月值與資料來源

- 原始工作簿為 02 Output Document/Wear Database/Wear Database All Lines.xlsx，共 10 張工作表及 34,651 筆非空值。候選以 YYYY-MM 統一月份，修正可證實的 September 拼字及 TML Track／TL 欄反置。保留來源工作表及資料位置，候選及稽核位於 outputs/wear-history-2026-12-01/。
- AEL 7,290、TCL 6,606、DRL 177、TWL 1,557、KTL 1,632、ISL 1,199、TKL 1,076、EAL 7,517、TML 4,215。31,269 筆採獨立歷史工作簿統計模式，以月初儲存月份，保留量測日期僅具月份精度。
- 3,382 筆暫留人工。source-audit.csv 列出 SIL 1,021 筆缺 Metadata、EAL 475 筆 YYYYMM+A 不明月份、10 筆零厚度，及各線缺失或多重對應的張力段。DRL 以現有 UT 及 PL Metadata 對應，未改寫原始 Metadata。
- 正式 DB 由應用設定解析到 C:/Users/chusiukd/AppData/Roaming/TOV1050_Analyzer/data/analysis.db。以 SQLite backup API 備份到該 data/backups 目錄內的 analysis-before-dav55-history-20261201-163941.db。應用 sync preview 零衝突、apply revision 0→1、batch ID 1。重送回 duplicate=true，revision 仍為 1。

### 自動化驗證

- 前端 Workbench 17 項，History 3 項，MainLayout 3 項，About 5 項通過。最初同時啟動多個 Vitest worker 有啟動 timeout，拆分重跑後聚焦用例通過。TypeScript 檢查及 Vite production build 通過，Vite 回報既有的大型 bundle 警告。
- 後端 Wear 批次聚焦 62 項及新增跨月／檔間缺漏 2 項。歷史 sync、Excel 及 domain 聚焦 36 項。LOW S1 metadata、背景分析及告警聚焦 42 項。git diff --check 通過。

### 應用匯出與告警回讀

- 正式資料庫的九線月值經應用匯出為各線 revision 1 XLSX，回讀核對全部 31,269 筆月值及來源。TML 匯出檔再次預覽零衝突。既有 1,391 筆重複告警核對一致，應用啟動曾更新兩筆 schema metadata 的時間戳。
- EAL LOW S1 使用 00 Reference Document/Raw data/EAL/EAL_S1_261017.datac。新 XLSX 的 Class 為 EAL，共 1,951 列、37 項告警，里程 133,046–133,533.5 m。
- 現存報表 23 份盤點、21 份成功輸出到 outputs/exception-reports-dav-55-2026-12-01/，包含 EAL LOW S1 1、TML 4、TWL 3、TKL 3、AEL 6、TCL 4。一般及 MonthlyWear 19 份共 1,013,756 列 ChartData。TWL、TKL 重複告警報表分別為 15、56 筆。TWL 舊版曾有 9 筆，需人工複核重跑差異。報表及來源路徑、雜湊、工作內容和量測日見 report-verification.json。
- TML 2026-11-05 D1 WKS–TAW 的來源雜湊實際吻合 TML_D1_260410.datac，檔內日期為 2026-04-11。TKL/TKS 2026-11-05 的來源雜湊吻合 20260902_TKS_DT.csv，該 CSV 未提供可證實 11 月 5 日的內嵌日期。兩份均待取得可證實日期的原始量測。KTL 和 ISL 報表由使用者先前重匯，本次歷史月值仍納入驗證。

### DAV-55 後續

- Linear MCP 已更新既有 DAV-55，維持 In Progress。下一步由資料負責人核定 source-audit.csv 中 3,382 筆歷史來源、TWL 重複告警差異及兩份日期衝突，再同步結果。

### 使用者核定後的補匯與重跑

- SIL 延後。EAL 的 A 後綴在匯入候選中併入同月並取較低有效值。核對 TKL 方向和 EAL 零值修正，按最新 TL-BK 參考檔驗證 AEL、TCL、ISL 的 config 候選，再備份正式 DB 並透過應用補匯差異。EAL TL 身份不明列附現行 Metadata 路段與里程供使用者核定。
- TML 依 DATAC 檔名日期重建一般告警報表，記錄檔內日期與匯出日期。TKL 11 月 5 日及舊 TWL 重複告警為測試資料，驗收排除。

- 最新 EAL 歷史工作簿有 12 列無張力段對應（330 個非空來源儲存格）及 11 列有兩個同方向候選（898 格）。見 outputs/wear-history-dav-55-followup-2026-12-01/eal-tl-review.md，列出各候選原 Metadata 工作表、H 欄位置、區間、受影響來源筆數。最新 TL-BK 參考表的工作表中沒有 EAL。

- 正式 config 已備份並啟用三份工作簿。AEL／TCL 各補 UT 387、DT 388，ISL UT 補九個 TL。來源新增共 463 個支架，六個方向讀取／預檢及 29 項 Metadata 測試通過。ISL UT 99,163–99,170 m 及 99,724–99,731 m 依來源保留區間缺口。詳見 outputs/metadata-review-2026-12-01/dav55-tl-bk/tl-bk-provenance.json。
- 備份正式 DB 後透過應用補匯 719 筆，AEL 163、TCL 163、ISL 263、TKL 59、EAL 71。EAL 同月 404 組原月值已較低或相同，來源值及決定留在 eal-same-month-provenance.csv。正式 revision 1→2、batch 2，零衝突，重送回 duplicate。完整性及外鍵檢查通過，既有 1,391 筆告警一致。證據見 outputs/wear-history-follow-up-2026-12-01/import-proof.json。
- 11 份 TML 報表交付至 02 Output Document/TML，全部逐列回讀，497,071 列量測、1,867 項告警。D1 的檔名日期 2026-04-10，檔內日期 2026-04-11 留於來源證據，方向及起訖依 Run List 為 DN、TAW→WKS。退出驗收程序時一個 Windows 暫存圖表檔被占用，輸出和回讀已完成。證據見 outputs/exception-reports-dav-55-2026-12-01/tml-standard-directory-rebuild.json。

- 五條受影響線路的 revision 2 Excel 均由應用匯出並逐筆回讀。有效月值由 31,269 增至 31,988，舊月值及其來源逐筆一致。最新待辦為核定 EAL 23 列的歷史 TL 歸屬。SIL 轉下階段，舊 TKL 11/05 和 TWL 重複告警測試檔排除。DAV-55 維持 In Progress。

### Wear 線路工作區與 EAL TL 合併

- 使用者已從來源移除 12 個無配對 EAL TL。11 個重複 Section 的歷史 TL 按線路、方向、TL、線型合併。批次量測的主支線重疊採主線，支線只納入其餘量測。保留來源位置供追溯。
- 歷史以指定線路起始年顯示全部 TL，提供顯示篩選。共用線路分頁、年度矩陣及多圖達標年份。月度資料庫採獨立線路分頁。

- 已核對使用者更新的 ISL UT。應用解析 99,163–99,170 m 內為 CR283／CR285，99,724–99,731 m 內為 CR287／CR289，兩段中點均為重疊。逐格差異只出現在 ISL UT，已同步發布清單及候選 SHA，見 outputs/metadata-review-2026-12-01/isl-ut-overlaps/validation.json。

- 已核對最新來源確實移除 12 個無對應 TL。EAL 補匯 754 筆，10 個 TL 跨 Section 歸併，UT 25 在現行 Metadata 有一個 Mainline OCS 對應。SQLite revision 2→3，共 32,742 筆，754 筆應用 Excel 逐筆回讀，重送 duplicate，舊月值及 1,391 筆重複告警完成比對。備份與證據見 outputs/wear-history-eal-combined-2026-12-01/import-proof.json。
- 真實 EAL Mainline、RAC、LMC 四份報表的批次共 48 個同模式合併後 TL，零診斷，隔離 SQLite 保存及 Excel 回讀成功。後端批次 204 項及歷史匯入 36 項聚焦測試通過。
- 歷史磨耗依線路起始年顯示所有量測 TL，可篩選隱藏及進入單段分析。共用調色盤線路分頁、全線年度比較與收合矩陣、達標年份閾值小圖網格，資料庫線路分頁獨立。保留截面積換算。介面使用全線分頁進年度／達標跨線視圖，張力段分析預設顯示第一條有量測的線路。17 項 Workbench 測試、TypeScript 及 git diff --check 通過。Electron 以正式資料實測 EAL 148 條實測序列、2017 起、7–13.2 mm，驗證隱藏／顯示、年度矩陣、9 個達標年份圖及獨立資料庫分頁。截圖位於 outputs/electron-wear-dav-55-2026-12-01/history-refresh/。
- 本輪程式及驗收完成。未提交變更與正式 SQLite 已就地驗證。

- Linear MCP 已更新 DAV-55 至 In Review。下一步審閱未提交程式及驗收證據。

### 歷史磨耗圖表複核

- 全線分頁的張力段分析在同一圖表呈現所有線路，沿用線路調色盤、篩選及單段切換。全線時間範圍依最早的線路預設年。
- 年度平均磨耗率預設從 2017 年開始。達標年份全線圖在桌面工作區採三欄、九張圖，每張圖約 4:3，空間不足時保留可讀性。

- 已在 Electron 以 1050 寬視窗和正式資料核對。全線同一 Plotly 圖有九個線路系列、678 個張力段及 32,742 個月值。切回 EAL 後仍從 2017 年開始，可隱藏再顯示張力段。年度起始欄預設 2017，達標年份容器量到三欄三列與 4:3 圖形比例。窄視窗依可用寬度減為一至兩欄。
- WearMonthlyWorkbench、WearMonthlyAnalytics、WearMonthlyCharts 及 Workbench 回歸測試有未提交修改。Vitest 聚焦 17 項、TypeScript 和 git diff --check 通過。Electron 截圖見 outputs/electron-wear-dav-55-2026-12-01/history-refresh/。Linear 下一步為審閱本次版面驗收。
