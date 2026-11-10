# Stagger／Wire Calculator 修正設計與驗收計畫

- 日期：2026-11-09
- 需求：[測試回饋紀錄](2026-11-09-stagger-wear-test-feedback.md)
- Linear：[DAV-30](https://linear.app/david-chu/issue/DAV-30)
- 狀態：已批准；第一階段修正完成，整合驗證中。
- 最新授權：使用者已批准設計並確認重疊點同時計入所有命中TL；所有路線幾何沿TOV640 EAL/TML，原始厚度13.2mm、半徑6.6mm、截面120mm²。使用者進一步指定重用Exception Generator既有session/task(U1/D1/U2/D2等)，TOV640 EAL/TML/LMC不變；不再等待使用者重定義cycle。現有engine也允許部分segment，不因缺少其他task就阻擋計算。

## 已確認的 Stagger 現況

`backend/app/core/calculation/stagger_service.py:265` 已正確實作每側 OR：S >= 4B 時 pass_short_circuit，否則比較 signed P <= Allowable。負 Allowable 沒有在後端取絕對值。

同檔 :284 的 overall aggregator 為 any fail → fail、any pass → pass，因此 pass+n/a 或只存在一側的 pass 會錯誤得到 overall pass。

`frontend/src/views/CalculationView.tsx:586` 標題錯寫 and；:604–608 將 P、Allowable 取絕對值畫同方向長條。數值文字保留負號，但幾何容易使人用 magnitude 比較。單側 n/a 亦會被顯示為 Fail，公式一的顏色還使用整側結果而非該公式結果。describeFailingCriteria 對缺 key 可能錯寫兩側已通過。

截圖 IB 的 S=524.96、4B=106.62，公式一成立；P=51.50、Allowable=-167.86，公式二不成立。IB 仍應 Pass，因為 OR。AI 亦通過，截圖整體 Pass 符合規則。此截圖視窗標題為 TOV640 Analyzer，檔名為 EAL；本 repo 現行 source 也包含相同介面缺陷，但截圖本身不能證明使用的是哪個 TOV1050 portable build。

## Stagger 設計

每側使用兩個垂直公式區段，以明確的「OR／任一成立即通過」連接。公式一顯示 S、4B 及獨立 Pass/Fail/n/a；公式二顯示 signed P、Allowable、實際比較式及獨立狀態。以「AI Pass AND IB Pass → Final Pass」說明總決策。既有 API key `ib` 保留，畫面可標示「IB（I–B 側）」對應使用者稱 BI 的一側。

推薦保留公式一 S／4B 正值長條，公式二直接顯示帶正負號的數值比較，避免不同公式共用比例尺。替代方案為公式二用獨立共享零點、負左正右的數值軸；較完整但需更多 responsive／零軸視覺驗收。只改 AND 文案不足以解決負值與 n/a 誤導，不採用。

後端明確取 ai、ib：任一 fail → fail；兩側均為 pass/pass_short_circuit → pass；缺 key、n/a 或其他未完成狀態 → n/a。前端 summary、trace、匯出、說明共用此語意，不將不完整資訊標作已通過。維持公式及 short-circuit 計算不變。

## Wire Calculator 已確認的缺口

11/05 正式啟用的 wide-v3 metadata 已有 TL interval，不能繼續籠統說所有其他線都沒有 TL。問題分為資料接線、工程配置、報表來源三層：

1. `TOV1050CapabilitiesMixin.require_tension_length_intervals()` 仍阻擋 wear lookup/source rows；complete-cycle manager 僅建立 legacy EAL/TML MetadataManager。
2. LineGroup、EXPECTED_SEGMENTS、METADATA_SOURCES、section aliases、TL scope classifier 仍僅 EAL/TML。其他線尚未建立並驗證相應路線／branch／direction、完整週期 coverage、mainline/siding 與 TL identity 政策。
3. 新 wide 的 atoms 有 both/neither 等端點及多個 active TL；不能直接把逗號多 TL 當 legacy ordered composite 切段，也不能用 closed-both 取代既有 closure。
4. complete-cycle source parser 未先執行新版真實 report context preflight，DT 先被 UP/DN 驗證擋住，掩蓋使用者選 EAL、實際 TKL/TKS 的根本不符。
5. 新報表 ChartData 是 chainage_median。對其 wear_min 平均是代表曲線平均，不是完整 raw 每量測點平均；median 即使有 sample_count 也不能還原 raw sum。

### 各線 metadata 實際盤點

下表 TL Boundaries 為非空資料列、不含表頭，亦非唯一 TL 數量。方向頁含獨立欄組，總列數不能當成 TL interval 數量。

| 正式 workbook | TL Boundaries 資料列 | Wear 現況 |
| --- | ---: | --- |
| TWL | 44 | wide-v3 TL 已存在；consumer 未接線 |
| TKL | 38 | wide-v3 TL 已存在；consumer 未接線 |
| TKS | 8 | TKL/TKS branch TL 已存在；consumer 未接線 |
| KTL | 57 | wide-v3 TL 已存在；consumer 未接線 |
| ISL | 47 | wide-v3 TL 已存在；consumer 未接線 |
| LAR_AEL | 96 | logical AEL，不能借 legacy EAL 設定 |
| LAR_TCL | 83 | logical TCL；consumer 未接線 |
| DRL | 9 | UT 及獨立 PL，不能借其他方向 |
| EAL／TML | legacy 無此頁 | 已有 source rows／scope／cycle consumer |

現行 EAL/TML complete-cycle 會由 `_build_complete_cycle_preview()`（calculation.py:289）呼叫 `load_line_metadata()`（wear_cycle_metadata.py:418）、resolution index 與 `resolve_measurement_tension_length()`（:666），核對 track、section、chainage、source TL signature 後解析 primary TL。wear_cycle_aggregation.py:285 以 accepted wear_min 做算術平均及 sample SD。這能確認既有流程確實使用 metadata，但不代表新 wide 或舊報表已被正確接線。

初始盤點未找到逐線wire geometry，但使用者已確認全線沿用原始厚度13.2mm、R=6.6mm、A=120mm²的EAL/TML邏輯。重疊量測點同時計入各命中TL也已確認。新路線仍需將這些規則接到consumer，並確認完整週期coverage及raw資料入口。平均磨耗與完整cycle保存應分開宣告支援能力。

## 指定真檔證據

| 檔案 | 核對結果 |
| --- | --- |
| TWL 20260907 CSV | 843623 清洗前資料列；來源 Line=RED LINE，無 TL／track 欄 |
| TWL 20260630 CSV | 837132 清洗前資料列；來源 Line=RED LINE，無 TL／track 欄 |
| 指定 TWL 20260907 report | Summary160、ChartData83963；舊 enrichment=tov640-first-nonempty-v1，TL/Overlap capability unavailable，首列空白；raw_points838859，representative_points83963 |
| 指定 TKS 20261105 report | Summary29、ChartData13088；line=TKL、branch/session/section=TKS、track=DT、direction=DOWN；wide_excel；raw130825；首列 TL590／65867.8m／wear_min12.695 |

TWL report SHA 為 `9b582dc72f1eb9b14d819fb816082cd9972274bb2e57b6663915eeac108ff3d5`，並非新 wide 報表，不能用來驗收11/05新版。其 raw_row_count=83963 是舊版將代表列數錯標 raw 的欄位；應依 raw_points 等 provenance 判讀。Summary160 亦不同於已記錄新版 raw detector 的289筆基線。

TKS report 使用 portable2.0.1 `resources/config/TKS metadata.xlsx`，SHA=`536ceeec00d6526ffc264613570d58f778d97b2f3b00c614f97082e74a0ede31`；TL／Overlap capability count15、partial，表示所列範圍可用，不表示全線無 gap。

## Wire 分階段設計

### 第一階段：避免誤用與改善診斷

報表匯入先檢查 `_Metadata`、Summary、ChartData 真實 line/session/track 的一致性與選取 context，再執行方向與數值驗證。TKL/TKS 錯選 EAL 應明確回報實際 context 與尚缺的計算能力，不可先報 DT 無效，也不可自動借用 EAL/TML。保留 HTTP422 作資料／配置驗證結果，前端保留可操作診斷。

路線能力 UI 區分「已有 metadata TL 區間」「wear 尚未接線」「工程 scope／coverage 尚未驗證」「需要完整 raw」。目前警告應精確說明後兩者，避免暗示整份 Excel 缺 TL。TWL 舊報表需重新產生或附上目前完整 raw/context，不能靜默用現行 metadata 改寫既有 report provenance。

### 第二階段：以 TWL 與 TKL/TKS 建立真正支援

採用共用 context registry（實際 line＋branch/session＋方向），UT/DT 只在已驗證路線 adapter 內映射方向；保留原始 track 作 lineage。TKL Mainline 與 TKS 分支使用各自 workbook/sheet，DRL PL 獨立處理，LAR AEL/TCL 不冒充 legacy EAL。

TL resolver 直接消費 wide provider 的 active TL 集合及 closure，逐點命中且保留重疊。明確定義跨方向同 TL identity 是否為同一實體，禁止只用數字 TL 跨線合併。覆蓋缺口與歧義要列出來源 workbook/sheet/row、chainage、TL、scope，不猜最近區間。

完整 raw 從原始 CSV/datac 或可追溯 raw export 進入；格式各用既有清洗與單位規則。磨耗統計使用完整 cleaned raw 的 wear_min，不使用 chart downsampling/median payload。保留 raw count、accepted count、排除原因、metadata SHA、範圍及統計模式。TML 指定 datac 作 EAL/TML legacy 相容回歸，不與 TOV1050 CSV 清洗混用。

新線TL平均與wear percentage將沿用已確認13.2mm／120mm²幾何，重疊點同時計入各命中TL。完整cycle的coverage／scope及raw入口未接線前，不開放preview/save冒充已完成。通過同一contract後再擴其他wide routes。

替代是直接移除 EAL/TML gate 並放行 DT/UT，修改較少，但會留下錯配 workbook、closure、多 TL 與 median 平均問題，不採用。另一替代是只保留警告而不接線，短期安全但無法完成其他線計算需求；僅作第一階段暫態。

## 驗收矩陣

- 每側公式一真／公式二假（含負 Allowable）→ Pass；公式一假／公式二真 → Pass；兩者假 → Fail；等號成立；缺值 → n/a。
- AI/IB 皆 Pass 才 final Pass；Pass+n/a、缺 key → n/a；任一 Fail → Fail。UI／匯出／說明一致。
- 負 Allowable 保留負號，不畫為正值比較；每公式狀態不依賴整側顏色；n/a 不顯示 Fail。
- TKS DT 報表錯選 EAL：先報 line/context 不符，未執行 EAL 計算；正確 context 可解析 TKL/TKS/DT。
- TWL UT、TKL/TKS DT 與其他線 capability 矩陣逐條驗證；DRL PL 不借 UT。
- wide 多 active TL、端點 both/neither、單點、gap、歧義、同數字不同實體 TL 均有測試。
- raw 平均獨立 oracle 對比；median 報表單獨上傳不可被宣稱完整 raw 平均；來源與 SHA drift 明確阻擋／提示。
- 指定 TML datac 與既有 EAL/TML complete-cycle coverage、digest、version、preview/save 回歸；不寫正式 DB。

## 已執行的 baseline 與限制

Stagger formula/service：14 passed。Wear scope/cycle metadata/aggregation：292 passed。這些是現有行為 baseline，不能證明新設計已實作或新線已通過驗收。Stagger 另直接呼叫已重現 pass+n/a→pass 缺陷。

前端 CalculationView 6 passed。WearCalculatorView 首輪 forks worker 啟動逾時；單檔 threads 重跑8 passed／4 failed（24.10s），失敗為 Line selector、shared guide、Cycle Date prefill、selected tab preview/error 的既有 UI／測試契約。未修改程式或測試，需在實作階段核對修復，不能宣稱前端全綠。

以上為修改前baseline。核准後已修復對應fixtures／按鈕名稱並擴充測試；最終Wire view13＋guide1通過，Stagger11通過，共25項前端通過。正式TypeScript/Vite build亦成功；中途worker啟動逾時已以單獨重驗解決，非應用測試斷言失敗。

真檔以 openpyxl read_only/data_only 讀 metadata 與前列，以 ZIP XML 串流核對 report row counts；CSV 逐行核對清洗前列數。所有原檔未改，沒有重新產生／覆寫報表。

## 核准後實作結果

Stagger已依設計改為雙側all-pass才Pass，missing/n/a保留；每側兩公式分區OR，公式二以signed數值直接比較，獨立狀態與指南同步。

Wire已在載入計算metadata前以小表preflight核對真實context，ChartData-only身分也在segment／方向驗證前核對。檔名矛盾拒絕，legacy wear/upload有指定路線時共用保護，保留LMC alias與分檔UP/DN週期行為。UI明確區分現行EAL/TML與其他線擴充，說明已確認geometry／overlap規則及median平均限制。

後端Stagger42 passed、Wire API／records／preflight76 passed（8 real deselected）；前端Stagger11 passed、Wire14 passed。畫面以真Vite UI seeded store驗證，1366px與600px均無document水平溢出，負Allowable／公式Fail與單側Pass可同時正確呈現；不將此視覺seed當工程計算E2E證據。

Next action：重用Exception Generator現有run/task來源與完整raw輸入，依已確認規則完成wide consumer接線。對部分上傳揭露coverage，不硬要求集齊所有任務；保留TOV640既有行為。原始metadata、raw、report、DB未改，未提交或打包。

## 第二階段實作完成狀態

已完成共用22筆任務、獨立wide fullraw adapter、raw preview／重建save／隔離context歷史，以及Wire UI入口／audit／coverage／CSV匯出。全線13.2mm／120mm²、overlap全部命中TL及partial task保存已接線。所有既有16context／8workbook通過metadata smoke；真TWL兩raw各22TL通過獨立oracle，真檔API保存讀回通過。新後端21、既有Wire253、Stagger31共305 passed；本回合前端21 passed，TS／Vite build及production1366／600／390px視覺通過。

保存以cycle_date／line／branch／track／TL唯一，不支援追加／覆寫已保存TL，UI與409診斷均明示；共用TL任務應首次一併上傳。新線歷史在raw頁，原TOV640 analytics範圍保持。TKS無raw的實際平均驗收與portable打包為後續操作，不是工程規則未知；原始檔及正式DB未改。
