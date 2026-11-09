# Wire Calculator／Exception Generator 測試回饋設計

- 日期：2026-11-09
- Linear project：TOV1050_Analyzer
- Linear issue：[DAV-31](https://linear.app/david-chu/issue/DAV-31)
- 負責人：Codex 主代理；wear_audit、upload_audit 子代理唯讀調查
- 狀態：Draft（盤點及設計完成，等待本次設計審閱）

## 需求與目的

### 使用者與流程

依使用者七項 Wire Calculator 回饋及 Generator 上傳回饋，統一操作配置、採用 Exception Report 每里程中位數平均、支援平行計算分頁、上傳範圍內 TL 缺漏提示，以及 TOV1050 主紀錄工作台與 Excel 匯出。

參考：TML_D1_260410.datac、兩份 TWL CSV、TWL 20260907 與 TKS 20261105 Exception Report、Stagger Calculation dashboard.png、新 TOV1050 and TOV640 Run List.xlsx。raw／Stagger 僅作既有流程及回歸脈絡，本需求不更動 Stagger 計算。

### 商業規則與限制

- 使用者最新確認：EAL D1／D2／D3 的 Track 已更正 DT；子代理重新開啟 workbook 確認第 5–7 列均為 DT。
- 使用者確認 Task Code 重複正常；保留原值，不去重、不警告、不當作唯一識別。
- Chainage canonical unit 為公尺；保留 FromM／ToM。正式 metadata、原始 workbook／raw／report 不覆寫。
- Wire TOV1050 採 report_chainage_median；ExceptionDetector、crossing、peak、原始資料匯出繼續使用完整 raw，圖表降採樣契約不變。
- 工程幾何沿已核准 13.2 mm／R6.6 mm／120 mm²；TOV1050 overlap 同時計入所有命中 TL；TOV640 原有 primary TL 商業規則保留。
- 保留全部既有未提交修改；本回合不改應用程式、不打包、不更新正式資料庫。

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
- 每個有效 Chainage 的 wear 代表值等權計算 TL 平均；沿報表每里程中位代表值語意，不以 sample_count 作 raw 權重。多檔同 context 同里程重複或衝突需明確診斷，不能靜默雙算。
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

本回合僅需求文件與 Linear。兩子代理完成唯讀調查；未修改程式、配置、來源資料、正式 DB。

### 測試與 debug

已執行 git status --short、git log -3 --oneline、Graph 查詢、Linear list_issues／list_issue_statuses／save_issue；子代理以唯讀 workbook 檢查表格與更正。未執行應用測試，不宣稱本次功能已通過。現有驗證結果僅作舊狀態參考。

### 驗收結果與阻塞

已將所有回饋映射設計及驗收，並納入使用者 DT 與合法重複 Task Code 更正。設計自審確認範圍／模式／相交區間定義與現有資料保護一致。等待本次設計審閱，尚未交付功能。平行分頁按 app 內 Cycle tabs 解讀。

## Linear 同步

- 本工作階段實際掛載 Linear MCP，查詢與建立成功。
- Issue：DAV-31；狀態 In Progress。
- Next action：使用者審閱本設計後，Codex 分派計算／紀錄與 UI／run registry 實作並跑驗收。
- 阻塞來源：brainstorming SKILL.md 明文要求設計批准後才可實作；無 Linear 連線阻塞。

## 相關檔案與未提交狀態

- 本回合新增本文件；其他未提交修改均為開始時已有，未改動。
- 後端：calculation/tov1050_wear.py、tov1050_wear_repository.py、wear_cycle_metadata.py、api/endpoints/tov1050_wear.py。
- 前端：WearCalculatorView.tsx、Tov1050WearPanel.tsx、WearCycleStatusPanel.tsx、ExceptionGeneratorView.tsx、useWearStore.ts、config/tov1050.ts。
- 共用設定：config/tov1050_runs.json；參考來源：00 Reference Document/TOV1050 and TOV640 Run List.xlsx。
