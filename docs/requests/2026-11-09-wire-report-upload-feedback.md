# Wire Calculator／Exception Generator 測試回饋設計

- 日期：2026-11-09
- Linear project：TOV1050_Analyzer
- Linear issue：[DAV-31](https://linear.app/david-chu/issue/DAV-31)
- 負責人：Codex 主代理；wear_audit、upload_audit 子代理唯讀調查
- 狀態：In Review（實作與驗收完成，待使用者驗收source版本）

## 需求與目的

### 使用者與流程

依使用者七項 Wire Calculator 回饋及 Generator 上傳回饋，統一操作配置、採用 Exception Report 每里程中位數平均、支援平行計算分頁、上傳範圍內 TL 缺漏提示，以及 TOV1050 主紀錄工作台與 Excel 匯出。

參考：TML_D1_260410.datac、兩份 TWL CSV、TWL 20260907 與 TKS 20261105 Exception Report、Stagger Calculation dashboard.png、新 TOV1050 and TOV640 Run List.xlsx。raw／Stagger 僅作既有流程及回歸脈絡，本需求不更動 Stagger 計算。

使用者於實作中新增 `02 Output Document/EAL` 全部 12 份 Exception Reports 作真檔測試。納入單檔、部分不連續來源、同方向多任務及全部檔案的 TL coverage 與保存／匯出驗收；同一計算 cycle 可包含不同量測日期的 sessions，保留每份 acquisition date，不將來源日期誤作 cycle 完整性限制。仍以隔離 DB、不修改來源為原則。

### 商業規則與限制

- 使用者最新確認：EAL D1／D2／D3 的 Track 已更正 DT；子代理重新開啟 workbook 確認第 5–7 列均為 DT。
- 使用者確認 Task Code 重複正常；保留原值，不去重、不警告、不當作唯一識別。
- Chainage canonical unit 為公尺；保留 FromM／ToM。正式 metadata、原始 workbook／raw／report 不覆寫。
- Wire TOV1050 採 report_chainage_median；ExceptionDetector、crossing、peak、原始資料匯出繼續使用完整 raw，圖表降採樣契約不變。
- 工程幾何沿已核准 13.2 mm／R6.6 mm／120 mm²；TOV1050 overlap 同時計入所有命中 TL；TOV640 原有 primary TL 商業規則保留。
- 保留全部既有未提交修改；核准後修改應用程式並以隔離 DB 驗證，不打包、不更新正式資料庫。

## 現況盤點

- 已讀 PRODUCT.md、DESIGN.md、既有 2026-11-09 request／design／驗證紀錄，檢查 git status／最近提交及參考截圖。
- Graph 已有專案索引，但尚未含新 TOV1050 檔案；依規範對缺失部分補讀磁碟現況。
- TOV1050 現有獨立 raw CSV adapter，明確拒絕 median，已有 SQLite 保存與 panel 下方歷史／CSV 匯出；主 Wire Wear Records 及 Excel 尚未接入。
- TOV640 已有每頁獨立狀態及最多六個計算分頁，但入口僅 +；TOV1050 local state 在切換來源時卸載，可能遺失輸入。
- TOV640 已上傳 segment 的 TL denominator 部分使用來源範圍；誤導警告來自仍遍歷全線 EXPECTED_SEGMENTS 並顯示 segment_missing。
- 新 workbook 兩表：TOV640 23 筆（EAL 13／TML 10）、TOV1050 24 筆（含 SIL 2）；現有 JSON 僅 22 筆 TOV1050。SIL 尚無正式分析能力，不可因清單存在就假裝支援。
- Generator quick selector 使用 taskCode equality，有合法重複碼時需改用完整任務身分。
- TML D4 原表為 DT／Mainline／KSR→HUH／EW8，保留原值，不從其他任務推測更改。

## 設計

### 方案比較

1. 僅修改現有畫面文案：成本小，但無法補齊 Excel、主紀錄或獨立分頁。
2. **採用：共用計算分頁與讀取／匯出模型，保留系統專屬計算 adapter。** 避免混淆 TOV640／TOV1050 metadata 身分與既有保存契約。
3. 全部改成同一計算引擎／資料表：遷移風險高，無須為本需求全面重寫。

### 範圍與互動

- Wire 兩系統沿 TOV1050 逐檔列表配置：加入報表、逐檔 context、計算日期、預覽／保存、結果與 audit。沿用 MUI／既有 tokens。
- 明確「新增計算分頁」按鈕與可關閉 Cycle tabs；暫按程式內平行分頁解讀 parallel tab window。每頁獨立 source system、檔案、context、日期、結果、loading／error；切頁不丟狀態，關頁後晚到回應不能污染其他頁。
- Generator 依序呈現檔案拖放／選取、run 快選及可覆寫參數、context 摘要與開始分析；保留 cancel／retry／background ownership。
- 新 run registry 同時提供兩張表資料，以 source system＋line＋task＋track＋section 等完整身分識別，來源 sheet／row 留 provenance；Task Code 為普通欄位，合法重複。
- TOV640 UT／DT 經既有正式轉接映射 legacy UP／DN；TKS、LMC alias 明確處理。SIL 可列為未支援且停用分析，提供原因。

### 平均與資料流

- TOV1050 正式入口改為 Exception Report XLSX 的 ChartData；不使用 Summary 的 exception-only 列計算整段平均，也不要求補 raw CSV。
- 每個有效里程中位代表列的 wear_min 等權計算 TL 平均，不以 sample_count 作 raw 權重。真 TWL 有合法同里程不同 pass／segment／group：以 acquisition date＋task＋pass_id＋segment_id＋group_id＋Chainage 辨識代表值，保留不同身分。相同身分一致值合併並 audit，衝突明確報錯，不能只按 Chainage 去重。
- 驗證工作表、欄位、路線／分支／方向及 metadata provenance；錯誤提供檔案與欄位脈絡。沿用報表身分 preflight。
- UI／指南移除 median≠raw 警語，改為「依 Exception Report 每里程中位數計算 TL 平均」。
- 新保存模式標為 report_chainage_median；舊 full_raw 記錄保持原值與 provenance，不能改標或無提示混成同一趨勢。

### TL coverage

- 依實際 line＋branch＋track 分組，使用每份檔可讀 Chainage 的 min/max；合併相交範圍，不連續檔案保持分離，不把兩檔中間未上傳區域當缺漏。
- Expected TL 為正式 metadata 與上述範圍聯集相交的 TL，遵守 closure；Detected TL 為有有效 wear 且成功歸屬的 TL。
- Missing TL = Expected − Detected；僅顯示此明細與來源範圍，不因缺 U1/U2/D1 等任務或未上傳方向提示缺漏。
- 有里程但 wear 全無效仍保留 coverage 範圍；無效資料、未映射、metadata gap 分別診斷。無 expected TL 不顯示 100%。
- 已取得部分量測的 TL 可顯示部分覆蓋及 observed FromM／ToM，不能與完全缺失混為一談；advisory 不阻擋有效紀錄保存。

### 紀錄、保存及匯出

- 將 TOV1050 保存紀錄接入主要 Wire Wear Records，可按 source system／line／branch／track／TL／日期篩選，保留完整 context，不假借 EAL/TML key。
- 保留後端重建 preview、digest、optimistic version 與交易邊界；來源／metadata 變動必須重新預覽。
- Excel 支援兩系統選取結果及歷史紀錄，包含 TL records、來源／統計模式、coverage／audit；數值、日期、公尺單位與畫面一致。
- 既有 full_raw 舊紀錄與 report 模式清楚區分。趨勢不得靜默混用，全面重建 Projection／Remaining Life 演算法不在本次範圍。
- 不自行新增同日期同 context/TL 的 append／replace：既有重複保存保護保留，明確提示將共用 TL 的來源一起預覽。分批上傳不同 TL 可保存；相同 TL 後續追加需要另行定義衝突合併政策。

### 驗收標準

1. 真 TWL／TKS XLSX 可計算，獨立 oracle 與每里程代表值平均／SD／wear% 一致，不需要原始 CSV。
2. EAL 單 U1 不再提示其他任務缺失；只列本次範圍內無有效量測的 TL；不連續來源／方向隔離、端點、overlap、全無效 wear 均測試。
3. 兩系統使用一致 layout；平行分頁輸入及結果獨立，切來源／關頁／晚回應不串頁。
4. TOV1050 保存後主 Records 查得到，Excel 可重新開啟且 records／provenance 與 preview 相同。
5. Run List 最新 DT 更正正確；合法重複 Task Code 不誤選；TKS／LMC 正確，SIL 明確停用；保留手動覆寫。
6. 舊 raw 記錄可讀、模式不混用；digest／version／重複保存保護及 TOV640 回歸通過；TypeScript／production build 與 desktop／narrow UI 驗證。

## 執行紀錄

### 實作

設計階段兩子代理完成唯讀調查；使用者已回覆 approve，實作授權及 next action 已同步 Linear。writing-plans 技能未列於可用技能，搜尋本機 skills 亦無檔案；以 docs/plans/2026-11-09-wire-report-upload-implementation.md 記錄可執行計畫，不阻擋已核准工作。

### 測試與 debug

已執行 git status --short、git log -3 --oneline、Graph 查詢、Linear list_issues／list_issue_statuses／save_issue；子代理以唯讀 workbook 檢查表格與更正。未執行應用測試，不宣稱本次功能已通過。現有驗證結果僅作舊狀態參考。

### 驗收結果與阻塞

已將所有回饋映射設計及驗收，並納入使用者 DT 與合法重複 Task Code 更正。使用者已 approve，平行分頁按 app 內 Cycle tabs 實作。真 TWL 16749.2 m 的兩筆代表值為不同 segment/group，已依現有報表身分契約保留，避免單里程去重造成誤刪或錯誤拒絕。實作及驗收進行中，結果於下方更新。

## Linear 同步

- 本工作階段實際掛載 Linear MCP，查詢與建立成功。
- Issue：DAV-31；狀態 In Progress。
- Next action：Codex 分派計算／紀錄與 UI／run registry 實作並跑驗收。
- 阻塞來源：本次設計已核准，無 Linear 連線阻塞。

## 相關檔案與未提交狀態

- 本回合新增本文件；其他未提交修改均為開始時已有，未改動。
- 後端：calculation/tov1050_wear.py、tov1050_wear_repository.py、wear_cycle_metadata.py、api/endpoints/tov1050_wear.py。
- 前端：WearCalculatorView.tsx、Tov1050WearPanel.tsx、WearCycleStatusPanel.tsx、ExceptionGeneratorView.tsx、useWearStore.ts、config/tov1050.ts。
- 共用設定：config/tov1050_runs.json；參考來源：00 Reference Document/TOV1050 and TOV640 Run List.xlsx。

## 核准後實作摘要

- TOV1050 新增報表 adapter，正式 UI 接受 Exception Report XLSX，直接使用 ChartData 的 wear_min 代表值。存在 wear_min 欄位但空值仍列 invalid，不從 channel median 重建；raw／envelope／downsampled 標記報表拒絕，無模式標記的 legacy 報表記錄 unspecified_legacy。
- 代表值身分保留日期／task／pass／segment／group／里程；跨檔同身分一致值合併並 audit，衝突 422。舊 CSV full_raw API 相容，但同 cycle 不混統計模式。正式 raw detector 不變。
- coverage 依來源範圍聯集與正式 TL interval 相交；TOV640 同 section／track 合併，使用 physical intervals，首尾空 wear 不縮小來源範圍。無有效 wear 的整份 TOV640 報表仍依既有規則 422 並給明確診斷。
- Wire 提供明確新增計算分頁，兩系統逐檔報表配置；sourceSystem 存各頁，TOV1050 以穩定頁 ID 常駐，關頁 invalidation／reset 新 UUID 避免晚回應串頁。預覽 Excel 帶 digest／version；TOV640 匯出關頁後晚回應不下載。
- 主 Wire Wear Records 新增雙系統入口及 TOV1050 路線／分支／方向／TL／日期／統計來源篩選、批次 Excel 匯出；legacy 有 staged edits 時禁止換系統。舊 raw 與報表模式分批標示。既有 Dashboard／Projection／Remaining Life 能力未擴寫。
- Excel POST /calculation/wear/tov1050/export 重建並核對提供的 digest/version；GET /records/{cycle_id}/export 使用已保存 payload。TL Records／Sources／Coverage／Audit 保留來源模式與公尺資料。
- Run List 產生 47 筆 config/run_presets.json，包含 SHA／sheet／row provenance；保留 22 筆已支援 TOV1050 相容 JSON。Generator 使用完整 run ID，EAL DT 正確映射 DN，合法 Task Code 重複保留，SIL 未支援停用；上傳分為檔案、任務、確認分析三區，保留原背景 job 行為。

## 實際驗證紀錄

### 後端

以下 cwd 為 repo，程序限定 PYTHONDONTWRITEBYTECODE=1：

```powershell
.\venv\Scripts\python.exe -m pytest -q backend/tests/test_tov1050_wear.py backend/tests/test_tov1050_wear_api.py backend/tests/test_wear_cycle_metadata.py backend/tests/test_wear_cycle_aggregation.py backend/tests/test_wear_records_api.py backend/tests/test_calculation_api.py backend/tests/test_wear_cycle_io.py backend/tests/test_wear_report_preflight.py -k 'not real'
# 302 passed, 8 deselected；27.65s。
.\venv\Scripts\python.exe -m pytest -q backend/tests/test_tov1050_wear_api.py backend/tests/test_calculation_api.py backend/tests/test_wear_report_preflight.py -k 'not real'
# 後續 blank wear_min 與 provenance 修正：62 passed, 8 deselected；15.73s。
.\venv\Scripts\python.exe -m pytest -q backend/tests/test_tov1050_wear_api.py
# 最終日期身分正規化／global Audit export：15 passed；10.75s。
.\venv\Scripts\python.exe -m pytest -q backend/tests/test_tov1050_runs.py
# 10 passed。
.\venv\Scripts\python.exe scripts/import_run_list.py --check
# 47 total，22 supported TOV1050；通過。
```

首輪舊 missing-segment 斷言依核准 coverage 契約更新後通過；廣測試中曾發現 test_wear_cycle_io fixture 沒 reset DatabaseManager singleton，補隔離後通過。主代理另一次命令誤列不存在 test_tov1050_wear_reports.py，該次 no tests ran，沒有算入通過數；實際 report 測試在上述 test_tov1050_wear_api.py。

### 前端與 build

所有 npm 程序先設定 NODE_USE_SYSTEM_CA=1，未更改持久環境或 SSL 設定。cwd frontend：

```powershell
npm test -- --run src/components/Calculation/__tests__/Tov1050WearPanel.test.tsx src/components/Calculation/__tests__/WearAlgorithmDialog.test.tsx src/api/__tests__/tov1050Wear.test.ts src/views/__tests__/WearCalculatorView.test.tsx src/store/__tests__/useWearStore.test.ts --pool=threads --maxWorkers=1
npm test -- --run src/views/__tests__/WearCalculatorView.test.tsx src/components/Calculation/__tests__/Tov1050WearPanel.test.tsx src/api/__tests__/tov1050Wear.test.ts --pool=threads --maxWorkers=1
npm test -- --run src/views/__tests__/WearCalculatorView.test.tsx src/components/Calculation/__tests__/WearCycleStatusPanel.test.tsx --pool=threads --maxWorkers=1
npm test -- --run src/views/__tests__/WearCalculatorView.test.tsx --pool=threads --maxWorkers=1
# 各檔最終有效結果：View15、Panel8、Status4、API3、Store16、Guide1，共47 passed。
# 首輪部分新測試MUI動畫選取器失敗已修；多步整合兩項5s逾時，該兩項改15s後重跑通過，未減少斷言。
npm test -- --run src/components/Calculation/__tests__/WearRecordsPanel.test.tsx --pool=forks --maxWorkers=1 --testTimeout=30000
# 9 passed；32.94s，含 staged edits guard。
npm test -- --run src/components/Calculation/__tests__/Tov1050WearRecordsPanel.test.tsx --pool=forks --maxWorkers=1 --testTimeout=20000
# 最終 responsive 修正後3 passed；18.42s。
npm exec -- tsc --noEmit
# 通過。
npm run build
# 最終通過，4138 modules，1m43s。
```

Generator／registry focused 前端 15 passed（30.73s），命令由 Generator 子代理記錄於同次工作；首次 SIL 測試誤選全清單已修正，後續 CLI testTimeout=20000 避免並行負載下的既有5s逾時。Records 首次 threads worker 啟動逾時，改 forks 後3項通過；legacy 首輪三項互動逾時，單檔重跑9項通過。MUI act 警告及既有 Vite assert externalization、xlsx static/dynamic、大 chunk warnings 保留，無 unresolved assertion failure。

### 真檔與視覺

- `venv/Scripts/python.exe -u outputs/verification-2026-11-09/wire-report-real.py`：TWL 83,963代表列／82,144不同里程／22TL，TKS 13,088代表列／12,953不同里程／4TL；獨立 XML reader＋point lookup oracle 的 count、exact mean、sample SD 逐項一致，預覽／重建保存／history／Excel 全200且數值一致，來源SHA不變。真 TWL 首次 oracle 單里程去重發現合法多pass衝突，已修正身分與oracle後完成驗收；失敗時temporary SQLite清理錯誤已以closing context修正，正式DB未接觸。
- 上述最終幾何 wear% 獨立算式已納入腳本；完成的真API結果顯示 Excel wear% 與 preview 相同。證據 wire-report-real.json、wire-report-TWL-Mainline-UT.xlsx、wire-report-TKL-TKS-DT.xlsx。
- 真 TML datac 原檔 loader 41,138 rows，來源SHA前後一致；前549資料列臨時副本經 _analyze_sync(raw_overview) 清理後509rows、TML／DN／Mainline，清理cache與臨時資料，未寫正式DB。證據 generator-datac-smoke.json。
- `node outputs/verification-2026-11-09/wire-report-visual.cjs`：production preview + UI fixtures，TOV640／TOV1050 preview／Records／Generator 共11組1366／600／390px，無 document 水平溢出、無 pageerror；分頁隔離、保存後主 Records、EAL DT→DN 快選及 narrow Start Analysis 可捲動到達皆通過。已目視桌面與窄螢幕圖；Records 窄螢幕 refresh 字直排已修為換行 toolbar，表格保留水平捲動。
- 視覺腳本首次使用錯誤導覽 accessible name、第二次未新增 Generator analysis session，定位失敗已修正後完整跑通；不是工程計算失敗。fixture 不代替上述真檔計算驗收。
- EAL 12份完整驗收仍進行中，結果將補於下節。

## 本次變更與保留狀態

- 本次新增／修改：backend/app/core/calculation/tov1050_wear_report.py、tov1050_wear.py engine／endpoint、wear_cycle_metadata.py、wear_cycle_types.py、wear_cycle_aggregation.py、calculation.py、tov1050_runs.py 及相關 wear／run／IO 測試；config/run_presets.json、tov1050_runs.json、scripts/import_run_list.py。
- 前端：WearCalculatorView、Tov1050WearPanel、Tov1050WearRecordsPanel、WearRecordsPanel、WearCycleStatusPanel、WearAlgorithmDialog、ExceptionGeneratorView、useWearStore、api/client、api/tov1050Wear、types/api、config/tov1050 與相關測試。
- 文件：本 request、docs/plans/2026-11-09-wire-report-upload-implementation.md；證據 outputs/verification-2026-11-09/wire-report-*、generator-datac-smoke.json、eal-report-*。
- 開始前已有 Stagger／Wire 第二階段未提交程式、新增檔與docs；保留沒有reset。使用者 AEL CSV、舊 Run List／截圖刪除、新 Run List／截圖及 TWL report dirty變更均保留，EAL新上傳檔案視為使用者來源。
- 原始資料、正式metadata、正式DB未改。設計文件先前提交57a4e18；本次功能尚未commit／push／portable打包。既有安裝portable不會自動使用source修改。
- 保留限制：同cycle/context/TL仍不append或replace；要合併共用TL來源請首次一起上傳，不能更改cycle date繞過保護。新系統紀錄支援查閱／篩選／Excel，沒有宣稱舊預測模型已支援跨統計模式。


## EAL 真檔延伸驗收與修正

- 使用者提供 `02 Output Document/EAL` 全12份報表，納入單U1、不連續U1+U3、同方向U1+U2+U3、全12來源矩陣；以隔離 SQLite 驗證，cycle date固定2026-10-07，保留各報表acquisition date。
- 首次單U1 preview/save/export均200，21TL；coverage只有Mainline UP、100150–113627m，missing TL為4及D23，沒有segment_missing。首次export仍有13列全線coverage，確認為legacy Excel補EXPECTED_SEGMENTS；已交後端修正，並補上coverage新增欄位的DB migration/readback/sync roundtrip。
- 真TWL/TKS額外離線驗算：由獨立oracle mean按R6.6/120mm²幾何公式計wear%，逐列比對已保存Excel，TWL22TL及TKS4TL全通過。證據 `outputs/verification-2026-11-09/wire-report-wear-geometry.json`。
- 早期EAL隔離temp fixture清理被exec政策拒絕，路徑 `C:/Users/chusiukd/AppData/Local/Temp/eal-report-api-8nww4y_h`；工具回 `CreateProcess Rejected(... rejected: blocked by policy)`，未提供進一步原因，並非已知automatic approval review。未重試或繞過刪除；不涉及正式DB。
- `git diff --check`通過，只有現有LF/CRLF提示。最終EAL及focused regression結果待下方補齊。

- 不連續U1+U3真API preview/save/export全200，33筆TL，保留兩個來源區間而非跨gap補齊；僅Mainline UP，coverage86.84%，missing TL 4/D23/L01/X36/X50，無segment_missing。該輪module早於最終persist/export修正，後續以最終版本復驗roundtrip。
- 首次全12真preview在第11份LMC報表遇422（351.202s）：檔名U1優先於報表Section=LMC導致誤判Mainline。已修context precedence並補4項focused回歸，交Generator子代理重跑真all12。
- 單U1以獨立statistics.mean/stdev及dedup字典驗證21/21 TL arithmetic；parser與TL resolver仍共用production，不能宣稱獨立mapping oracle。證據eal-report-oracle.json。
- 舊sync缺coverage新增欄位時保留原canonical內容及digest，不預先補defaults；apply入庫安全補空陣列，新增舊package不變／digest一致／apply／再匯出回歸。
- 本次production preview服務已停止，未關閉使用者其他服務。


### EAL修正後最終後端回歸

```powershell
$env:PYTHONDONTWRITEBYTECODE='1'
./venv/Scripts/python.exe -m pytest -q backend/tests/test_wear_cycle_io.py backend/tests/test_wear_records.py backend/tests/test_database.py backend/tests/test_wear_cycle_metadata.py backend/tests/test_wear_records_api.py backend/tests/test_calculation_api.py -k 'not real'
# 343 passed、12 skipped、8 deselected；26.01s。
```

- Section優先已涵蓋U1 LMC UP、D3 LMC DN、U1 RAC UP及空Section舊fallback。
- Schema1.8四coverage JSON欄位的migration、save/read、Excel、sync roundtrip通過；舊sync canonical/digest兼容通過。
- `git diff --check -- backend`通過（只有既有換行提示）。前端未有新修改，沿用已成功build及UI驗收。

- 舊完整真檔subset流程的U1–U3亦preview/save/export全200，42TL、can_save=true；全部12份SHA不變。最終版本另跑all12真workbook preview/save及三組cached-source roundtrip，不以舊輪結果取代新欄位驗收。

- 最終all12真workbook preview已200：136筆TL、7個來源context、conflicts=0、unresolved=[]、blocking_reasons=[]、can_save=true。7 context為LMC UP/DN、LOW S1、Mainline UP/DN、RAC UP/DN；Mainline DN仍保留2個實際來源區間。LMC U1報表已正常辨識，save正在第二輪完整真來源解析。

- 最終schema.sql亦更新新建DB的1.8版本／四coverage欄位。主代理於此狀態補跑 `venv/Scripts/python.exe -m pytest -q backend/tests/test_database.py`：60 passed、12 skipped，4.25s。
- 最終all12 preview的少量missing TL仍是上傳區間內notice而非segment完整性阻擋。Mainline DN的121553–121562m未上傳gap保留為兩來源區間，不當作已上傳範圍。

- 最終all12完整真來源API preview/save/export均200，136筆TL／7contexts、0conflicts；四coverage欄位保存後與preview完全一致。Excel Wear Records137列、Cycle Coverage8列（含header），只包含實際來源context。總耗時957.062s；`eal-final-validation.json`及`eal-final-all_eal_reports.xlsx`已保存。
- all12成功後，旁路Excel artifact捕捉器短暫持有隔離SQLite連線，造成TemporaryDirectory自動清理WinError32；這是驗收fixture問題，不是API失敗。停止捕捉器，改主腳本直接保存xlsx，不重跑已成功all12；復驗subset與離線逐欄比對後補最終結果。


## 最終驗收結果（2026-11-09）

已完成核准範圍，Linear DAV-31轉In Review。Next action：使用者啟動source版本驗收Wire／Records及Generator；本次沒有commit、push或portable打包。既有portable不會自動更新。

| EAL情境 | TL筆數 | 來源context數 | Preview/Save/Export | Excel Records/Coverage列數（含header） |
|---|---:|---:|---|---|
| 全12報表 | 136 | 7 | 200/200/200 | 137/8 |
| 單U1 | 21 | 1 | 200/200/200 | 22/2 |
| 不連續U1+U3 | 33 | 1 | 200/200/200 | 34/2 |
| 同方向U1–U3 | 42 | 1 | 200/200/200 | 43/2 |

- 四情境0conflicts、can_save=true；不連續U1+U3保存2個uploaded_ranges。仍只提醒各上傳區間內missing TL，不要求全線segment。
- 全12在最終版本完整重讀原始workbook進行preview與save；後三情境最終復驗使用parsed-source cache（resume後U1/U2/U3重新各解析一次），不代替先前已完成的三組完整真檔API測試。
- `venv/Scripts/python.exe outputs/verification-2026-11-09/eal-offline-assertions.py`退出0：四情境saved avg/SD/wear%逐context/TL完全等於preview；Excel四coverage欄位逐值相同；artifact coverage等於API response coverage。
- 12份來源SHA前後一致；正式DB、metadata與原始來源不變。所有本次背景Python及production preview服務均已停止。
- 證據：eal-final-validation.json、eal-offline-assertions.json、eal-report-oracle.json。Excel為eal-final-all_eal_reports.xlsx、eal-final-single_mainline_u1.xlsx、eal-final-discontinuous_mainline_u1_u3.xlsx、eal-final-same_direction_u1_u2_u3.xlsx，均位於outputs/verification-2026-11-09。
- 全12 Excel artifact由已commit隔離DB用相同builder重新匯出，匯出時間可能不同；coverage逐值比對原API回應通過。其餘三份直接保存API bytes。
- 最終`git diff --check`退出0，僅LF/CRLF提示。功能沒有未解決assertion failure；保留既有build warnings與測試skip。

### 測試fixture清理限制

- 舊policy拒絕：`C:/Users/chusiukd/AppData/Local/Temp/eal-report-api-8nww4y_h`，未重試。
- 全12 API通過後清理WinError32：`C:/Users/chusiukd/AppData/Local/Temp/eal-report-final-pinhalmv`，artifact reader已停止。
- 後三情境刻意保留隔離DB供追查：`C:/Users/chusiukd/AppData/Local/Temp/eal-report-final-i8uic_z_/isolated.db`、`C:/Users/chusiukd/AppData/Local/Temp/eal-report-final-7pr0lfd7/isolated.db`、`C:/Users/chusiukd/AppData/Local/Temp/eal-report-final-y4qlrq_4/isolated.db`。
- 詳細cleanup_limitation及各scenario retained_isolated_db記於eal-final-validation.json；不涉及正式資料，無背景reader殘留。

最終本次檔案清單另包含backend/app/core/database.py、schema.sql、wear_cycle_repository.py、wear_cycle_io.py及test_database.py/test_wear_records.py等相關回歸；既有使用者未提交修改全部保留。完整前後端檔案範圍見上方「本次變更與保留狀態」。
