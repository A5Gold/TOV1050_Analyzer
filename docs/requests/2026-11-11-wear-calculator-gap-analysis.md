# Wear Calculator：架構、公式、Exception Report 運用與整合差距分析
- 日期：2026-11-11
- Linear project：TOV1050_Analyzer
- Linear issue：https://linear.app/david-chu/issue/DAV-33
- 負責人：Codex
- 狀態：In Review（重建實作及驗證已完成；待使用者驗收與來源Metadata缺口處理）

## 重建討論：使用者後續確認（優先於下方原始研究建議）

此節保留 brainstorming 歷程；最終設計已批准，實作與驗證結果以本文結尾及正式spec為準。

- 完整流程：Exception Report 單／多檔上傳＋Line group＋cycle date；本批 TL 平均剩餘厚度／磨耗百分比圖表及表格、Excel 匯出；選擇保存到可讀／編輯／刪除的資料庫，再進行歷史分析。
- 缺漏分別列「路段內缺漏」及「全線尚未上傳」。
- 同一實體 TL、同曆月保留最低批次 TL 平均厚度；跨月獨立，即使相隔不足 30 日。資料庫時間粒度為月，保留來源日期。月度 OLS 代表日期已確認固定為每月 1 日；原 cycle date 保留。
- 同批重疊報表只對完全相同數值 chainage 取較低厚度，再做 TL 平均；不分格、不配對鄰近里程；保留 line/branch/track/physical TL 身份。
- 自動以最近一次月度厚度回到 13.20 mm 辨識更換起點；不採本研究初稿建議的人工確認門檻。精度與跨批次 minimum 隱藏更換的邊界仍待設計釐清。
- 年度 OLS 只用該年度內月度紀錄；年內更換僅用最後更換起的紀錄。不同年度不借點，無下降／量測不足為 N/A。
- Historical SD 採趨勢殘差標準差；助理建議 n−2 自由度與僅兩月份時 N/A，尚屬工程提案。
- Excel 跨電腦同步：同 TL/月數值不同列差異，使用者選本機／匯入／較低值；相同紀錄略過。
- Dashboard 排名提供全部／OCS／ORCR 切換，包含 Top 5 wear rate 與 Top 5 minimum remaining thickness。
- 門檻改為 10.7、10.2、9.1、8.16、7.44 mm；趨勢 x 軸快選 10/20/50 年。年度達門檻 count 圖可輸入自訂門檻，子表只列 year/count/TL names，不展示 Already at threshold／Insufficient data／Non-positive rate 狀態清單。
- 年度平均比較提供全線及單線圖、年度範圍與 mm/year／百分點/year 快切。原始使用者色碼保留於對話；TSL 線名需核對（現 catalog 為 TCL），不靜默改名。
- **OCS／ORCR 改用各線 config/*metadata.xlsx 的 Exception Boundarys 工作表、C/R 欄及方向性里程區間，不再用 CR 前綴。** TL 完整實體區間任一部分命中 ORCR 即整個 TL 歸 ORCR，其餘依 OCS metadata。不可只按本批 observed 片段分類，避免不同上傳批次改變類型。
- 使用者指定 EAL/TML/ISL/KTL/SIL 有兩類，其他線僅 OCS；SIL metadata 尚未準備，保留未來接入能力，不捏造分類區間。
- 2026-11-11 唯讀核對 config 10 份 workbook：全部有 Exception Boundarys/C/R；EAL、TML、ISL、KTL 含 OCS+ORCR，其餘 DRL/LAR_AEL/LAR_TCL/TKL/TKS/TWL 只有 OCS；無 SIL workbook。欄位為 UP/DN（DRL 為 UT/PL）Track FromM/ToM；EAL/TML 有反向數值區間，沿用現有方向／區間規則。未修改 workbook。
- SIL 保留入口並顯示「Metadata 尚未就緒」，停用計算待正式 metadata 接入。
- 已批准方案A（批次工作台優先）；Next action：正式設計已完成builder check及新週期優先確認，交使用者最終設計審批。

## 需求與目的

將獨立 Wire Wear Analyzer 的已批准計算意圖帶入 TOV1050 Analyzer 的現有 Wire Calculator 工作台，讓維修人員可以從 Exception Report 直接查看每條線、每個張力段及 OCS／ORCR 的年度磨耗，並分開查看目前更換週期的門檻預測。功能必須保留可追溯的來源、期間、版本與資料品質狀態。

參考對話的核心決策：

- 介面繁體中文；英文圖表／Excel／PDF 匯出。
- OCS：張力段名稱不以 CR 開頭；ORCR：以 CR 開頭。
- 年度速率使用日期與剩餘厚度的一條 OLS 趨勢線；mm／年與百分點／年均可查看。
- 年度 OCS／ORCR 全線平均為「有效張力段速率的等權算術平均」，列出納入數／全部段數及 N/A 原因。
- 預測始終使用目前更換週期的完整有效量測，不能被年度篩選期間改變。
- 13.20 mm 只能是可修改、帶來源的候選基準，不能默認宣稱為更換事件。
- 四個門檻：10.7、10.2、9.1、8.64 mm；支援 Threshold reached、Over 100 years、N/A 狀態。

## 現況盤點

### 現有 TOV1050 架構

- Electron + React/Vite + MUI 前端，FastAPI + Python + SQLite 後端，PyInstaller portable runtime。
- 現有入口是 `frontend/src/views/WearCalculatorView.tsx`，已有 Analysis、Records、Dashboard、Projection、Remaining Life 分頁。
- 既有後端 `backend/app/core/calculation/tov1050_wear_report.py:23` 可讀取 Exception Report 的 `ChartData`，要求以公尺表示的 Chainage 與 `wear_min`/wear channel，保留 `report_chainage_median` provenance。有 `wear_min` 欄時優先使用該代表值；不能將各 channel 的 median 再取 min，聲稱等於 row-min 的 median。
- `wear_cycle_aggregation.py` 及統一 read model 已能產生每個 TL、日期、平均厚度／wear%、SD、來源與版本資訊。
- `wear_cycle_analytics.py` 已提供 `fit_tl_trend`、`build_dashboard`、`build_projection`、`build_remaining_life`。OLS 使用每個日期的平均厚度；少於兩個不同日期或非正磨耗率會明示狀態。
- 現有 `WearProjectionPanel` 與 `RemainingLifePanel` 已有門檻選擇、曲線、狀態清單與表格，可作為結果呈現基礎。
- Exception Detector 的完整 raw data、threshold crossing、peak、export 仍必須使用完整資料；圖表或報表精簡資料不可反向作為 detector 的替代。

### 參考 Wire Wear Analyzer

- 獨立程式的 domain analysis 已明確分離 rate period 與 maintenance period：`analyze_section` 對年度／自訂期間建立 rate fit，對目前 cycle 建立 maintenance fit。
- 更換日期優先為使用者覆寫 > 第 1 列 Replacement history > 有來源的 13.20 候選 > unknown。Exception Report 通常沒有 Replacement history；不能憑匯入報表就宣稱已知更換週期。
- `calculate_rates` 以 OLS 的厚度斜率產生 mm／年，並在最後擬合厚度上以幾何函數計算百分點／年。
- 參考程式的 annual comparison 已支援各線、OCS／ORCR、2023–2025 並列長條圖，但其資料來源及儲存模型不可直接搬入 TOV1050。

## Gap Analysis

| 能力 | TOV1050 現況 | 目標 | 缺口／風險 |
|---|---|---|---|
| Exception Report 匯入 | 已讀 ChartData、context、Chainage、wear_min；可產生 TL cycle record | 直接成為 Wear Calculator 唯一分析入口 | 需明確把報表日期、branch/track、statistics mode 帶入年度分析，避免不同來源混算 |
| TL 年度速率 | 已有跨 cycle OLS 與最新 dashboard | 年／自訂期間速率、樣本數、跨度、R² | 需新增 period slice API/read model；年內更換後只取最後更換後資料並顯示縮短 |
| OCS／ORCR | 統一 records 有 line class／TL identity，但沒有全線類型平均畫面 | CR 前綴分類、各線各年等權平均 | 需定義 CR 正規化、無 ORCR 時顯示 0／0 與原因，不把 N/A 當 0 |
| 百分點／年 | `fit_tl_trend:124` 使用 `p(intercept+slope)-p(intercept)`，起點是第一日期的擬合厚度；幾何函數先 round 至 2 位 | `p(h_last_fit-v_mm)-p(h_last_fit)`，起點為最後有效日期擬合值 | 已確認模型差異；新模型須全精度運算、最後顯示才 round，並版本化，不能靜默改舊結果 |
| 更換週期 | 現有 cycle 是量測批次，`fit_tl_trend` 擬合傳入的全部歷史；並非線材 installation/replacement lifecycle | 新增帶完整 physical identity 的 replacement event／override，rate/maintenance 分離 | 需新增事件儲存與 audit；報表無此欄位，必須人工確認／匯入，13.20 TL 平均不能證明整段更換 |
| 門檻預測 | Projection 預設 30 年；Remaining Life 無明確 100 年顯示上限，現有 presets 為 10.2/9.1/8.9/7.44/7.24 | 提供版本化四門檻組 10.7/10.2/9.1/8.64，保留既有自訂／舊組相容 | 不強制替換舊工程門檻；核實線材適用性後啟用新組。30 年圖表窗與 >100 年狀態是兩回事 |
| 實測／預測狀態 | `build_projection:313` 與 `build_remaining_life:364` 將已過的預測日期歸為 already_at_threshold | 實測已達門檻 vs 模型預計已過但未實測確認，分開顯示 | 應採參考程式的 projected_passed 狀態，避免把模型當成現場事實 |
| 同日期衝突 | `fit_tl_trend:81-100` 先按日期平均；現有測試刻意驗證此契約 | 新分析入口先處理不同厚度衝突；合法分段彙總與重複來源衝突分開 | 不直接刪除既有平均邏輯；先定義 ingest conflict/aggregate identity，再餵給 OLS |
| 資料有效範圍 | TOV1050 averaging 接受 finite wear，明示不新增 physical cutoff | 新分析可標記幾何不適用、無法換算百分點，保留原紀錄 | 不全域套用獨立程式的 `0<h<=13.2` 到 detector／舊紀錄；新增模型驗證並列原因 |
| 時間精度 | TOV1050 使用可覆寫的 cycle_date；單批跨多日不拆成歷史點 | 清楚標示 batch date 與 acquisition range | 不把一批多檔／多天當多次檢測，也不把人工 cycle_date 當實測日；年度歸屬需保留日期來源 |
| 空間可比性 | series identity 已隔離 branch/track/mode/algorithm/geometry/physical intervals | 同物理範圍及足夠實測覆蓋才做時間比較 | authoritative interval 不變也可能 observed coverage 改變；需比對 observed range／有效覆蓋，不能把缺測區域變化當磨耗 |
| 全線 Dashboard | 已有 top rate/current wear，但以 TL 為主 | OCS／ORCR 年度比較及最差前 5 | 需新增 annual summary endpoint，不能以 TL 加權或把不同模式合併 |
| 圖表 | Plotly／既有 wear charts、projection charts 可用 | 四線分面：EAL/ISL/KTL/SIL；X 年份；OCS/ORCR 並列 | 需定義缺值、樣本數、選取 TL drill-down、mobile 及 export 規格 |
| Exception Report 使用方式 | ChartData 可能是 chainage median；raw 與 report mode 有 provenance | 用 TL cycle aggregate 作趨勢；raw detector/export 保持完整 | 不可把 median chart payload 當 raw，也不可將不同 statistics_mode/geometry 混回歸 |
| 匯出 | 已有 wear cycle Excel/export report | 英文 annual summary、TL detail、formula/provenance | 需增加 schema/model/period/denominator/excluded reason 及圖表資料 |
| 版本／來源 | digest/version、atomic save、session isolation 已有 | 每個結果可回溯報表檔、行／來源、cycle、model | 需在 annual API/匯出保留 lineage，不可靜默改原始 workbook |
| 可編輯公式工作簿 | TOV1050 有匯出，但非 Wire Wear Analyzer 的公式 workbook | 可選輸出含明細與公式的審核工作簿 | 應先定義為 export artifact；不可把使用者修改直接寫回原始 metadata 或資料庫 |

## 建議設計

### 方案比較與建議

1. **建議：擴充現有工作台的分析 read model。** 延續現有五分頁與保存流程，把年度比較加入 Dashboard／年度磨耗子頁，TL 圖表從 Records、排名及年度 bar 共用開啟。新增 replacement domain 與 versioned analysis snapshot，不另建平行來源真相。成本集中在科學定義與 API，符合已統一的工作流。
2. **只新增年度圖表。** 快但會把跨更換 OLS、不同覆蓋及現有百分點基準帶入漂亮圖表；僅可作有清楚限制的第一階段探索，不能稱為完整驗證的 Wear Calculator。
3. **複製獨立 Wire Wear Analyzer。** 短期可重用畫面，但會產生另一份 line/TL identity、snapshot、資料庫與衝突流程；其 line+TL 不足以處理 TOV1050 branch/track/physical interval，不建議。

### 參考公式及必須保留的語意

令每日期 TL 剩餘厚度為 h_i，x_i=(date_i-origin).days/365.25：

```text
b = sum((x_i-x_mean)*(h_i-h_mean)) / sum((x_i-x_mean)^2)
h_fit(x) = a + b*x
v_mm = -b                           # mm/year；b<0 才有正磨耗率
R² = 1 - SSE/SST                    # 兩日期可擬合，但 R²=1 不代表可靠

H0=13.2 mm; R=6.6 mm; A0=120 mm²
q = h-R
A_loss(h) = R²*acos(q/R) - q*sqrt(R²-q²)
p(h) = 100*A_loss(h)/A0             # 累計面積損耗百分比
h_last_fit = a+b*x_last
v_pp = p(h_last_fit-v_mm)-p(h_last_fit)  # 百分點/year

x_cross = (threshold_mm-a)/b
cross_date = origin + x_cross*365.25 days
remaining_years = (cross_date-report_date).days/365.25

line_year_type_mean = sum(valid_TL_rate)/number_of_valid_TLs
```

日期跨閏年使用實際日差。零變異厚度的 R² 需明訂處理但速率仍為 non-positive；排序與計算保留完整精度。預測不能強迫穿過最後實測，須分開呈現 measured 與 fitted thickness。

第二個參考對話的線性插值為：D(0.7160)=0.2494+(0.3272-0.2494)*(0.7160-0.5)/(0.75-0.5)=0.3166192。它能在查表座標取得「累計厚度損失」，卻不能不帶起始磨耗狀態就把年百分點率換成年 mm 率。若必須由 p/year 反算，需已知 p_start，使用 D(p_start+delta_p)-D(p_start)；更好的來源仍是直接擬合厚度。

同樣 1 mm/year，12→11 mm 約為 7.33374 pp/year，10→9 mm 約為 9.86669 pp/year，說明起點的重要性。四門檻對應參考模型約 15.02%、19.48%、30.19%、34.94%；不得標示成精確 15/20/30/35%。

### Exception Report 哪些資料可以使用

| 來源 | 可用於本模組 | 不可推論／缺少內容 |
|---|---|---|
| ChartData 全部有效列 + context | 按權威 TL 區間解析，計算每期平均剩餘厚度、sample SD、count、observed range | 不是單靠 Wire Wear 例外工作表；median report 不等於 raw |
| 現有統一 Wear Records | 重用已保存的 TL 期別數值及 lineage，按相容 series_id 做歷史分析 | cycle 是檢測批次，並不包含可靠的更換歷史 |
| Wire Wear 異常列 | 連結 exception ID、Level、MaxValue/位置、局部風險及詳細圖 | 只有超門檻片段，不能以 exception peak 或異常段平均代表整個 TL |
| Metadata/Report Info + task_run_date | 量測線別／方向／分支／日期／模式／來源證據，錯誤時阻擋 | 不可以檔名蓋過內容矛盾；task_no 不是唯一 ID |
| TL-BK/wide metadata | 權威 TL membership、區間與合法 overlap，補 physical identity | Chainage_m/FromM/ToM 皆公尺；不能以 nearest interval 或錯誤公里換算補齊 |
| 外部 Prediction workbook（可選後續） | 保留獨立 adapter 讀日期／TL 平均及 Replacement history | 先解決其 line+TL 到 physical TL 的人工對應；不可直接混入報表模式回歸 |

一份報表通常只提供一期：可計最新厚度／磨耗百分比／異常連結，無法由同一份報表的幾萬個空間列得到時間磨耗率。至少兩個不同且可比的期別才可計速率；年度只有一期時顯示資料不足，不借用其他年度點填補，也不回填假數據。

報表無異常不代表沒有 ChartData 或沒有可用 TL；反之只上傳 Summary/Wire Wear 而沒有 ChartData 時，不能計完整 TL 平均。現有 load_report 接受未宣告模式的 legacy 報表並標記 unspecified_legacy；新分析須將「已證實模式」與「僅 adapter 宣告」區分，不能把無證據的 legacy 資料改標為已驗證 median。

全線平均只能稱為「納入 TL 的等權平均磨耗率」。分母需來自版本化的實體 TL roster，明列 missing、不相容模式、insufficient dates、non-positive rate、conflict 等；只數有 records 的 TL 會漏掉完全未量測區域。部分上傳只覆蓋某區域時，不應自動宣稱全線。sample count 亦不是里程 coverage，不能從點數推論空間完整度。

同一 TL 若有兩種 statistics mode，須選定分析 cohort 並揭露模式，不可在等權平均中將兩種 series 當兩個 TL 增加權重。EAL/LMC、TKL/TKS 等母線／分支須保留身份，總覽聚合前明列納入規則，避免重複計入。

### 範圍

1. 在既有 Wear Calculator 加入「年度磨耗」頁面。
2. 後端新增 annual analysis read model／endpoint，輸入 line、OCS/ORCR、year 或 custom date range、rate unit。
3. 以完整有效 TL history 做 period slice；每 TL 產生：
   - OLS slope、mm/year、percentage-points/year
   - observation count、first/last date、R²
   - replacement source、confirmed/candidate/unknown、period shortened
   - excluded count 與原因
4. 以有效 TL 速率作等權平均，輸出 numerator、denominator、total、N/A reason。沒有該類 TL 時為 0/0；有 TL 但全部 N/A 時為 N/A 並列原因。
5. 重用 current-cycle Projection/Remaining Life，但固定提供四門檻及完整週期 provenance。
6. 支援最差前 5，預設按 mm/year，切換 percentage-points/year 後重新排序。這是磨耗速率排名；最接近維修門檻的風險排名須另外按 threshold/remaining life 顯示。
7. 提供 TL detail：原始日期點、OLS 線、最新實測／擬合厚度、磨耗率、R²、排除原因及來源。
8. 匯出英文 XLSX（Summary、Annual TL Detail、Current Cycle Thresholds、Provenance）與 PDF/PNG 圖表。

### 不在範圍

- 不複製 Wire Wear Analyzer 的獨立資料庫或桌面 shell。
- 不修改 Exception Detector、raw export、metadata workbook 或正式來源檔。
- 不用舊 Excel 的 lookup table／「兩段百分比插值」作為 TOV1050 的年度速率。
- 不把 Chainage median 圖表資料擴充成 raw；不以年度平均取代 Exception Report 的逐點 detector。
- 不新增 machine learning、分段 regression、即時監控或雲端同步。

### 資料流與錯誤處理

```
Exception Report XLSX
  -> existing parser/context/provenance
  -> unified TL cycle records (full valid history)
  -> period slicer (annual/custom; replacement-aware)
  -> per-TL OLS + geometry percentage rate
  -> OCS/ORCR equal-weight aggregation
  -> dashboard / TL detail / export
```

- invalid thickness、文字、錯誤值、無法配對日期必須保留診斷，不當作 0。新分析 eligibility 檢查不得改變既有 raw detector 與 averaging 商業規則。
- 新增匯入 adapter 同日期同厚度可合併但保留所有來源；同日期不同厚度列衝突，不能默默平均。既有合法分段／pass aggregation 另按原契約，不在回歸階段盲目去重。
- 少於兩個不同日期、無下降趨勢、幾何超界、無 replacement context 均以結構化狀態呈現。unknown replacement 附不確定性，不偽造事件；是否允許暫估由產品規則明示。
- annual period 與 maintenance period 分開計算並在畫面同時顯示期間。
- 所有圖表 payload 可 downsample；計算使用所宣告 statistics mode 下的完整有效 records，不能再從 overview envelope 取值。完整 raw 才可支援 raw detector／peak／raw export；median 報表不能還原 raw，兩者不能聲稱數值相同。
- 任何不同 `statistics_mode`、`algorithm_version`、`geometry` 或 physical interval identity 的 records 不可合併。

## 結果展示設計

### 1. 年度總覽

- 頁首：Line、日期／年度範圍、單位切換（mm/year／percentage-points/year）。
- 四個分面圖：EAL、ISL、KTL、SIL；X 軸 2023/2024/2025（或所選年份）；每年 OCS/ORCR 兩根並列 bar。
- 年度比較沿用參考對話的線路色系：EAL 淺藍、ISL 深藍、KTL 綠、SIL 黃綠；每線 OCS 實心、ORCR 外框／紋理，另有文字及固定順序。狀態告警另用 error/warning，避免與線路色混淆。淺色 bar 需深色邊框及數字標籤。
- 每個 bar 顯示有效平均、n/total；N/A bar 顯示原因標記。
- 同頁 KPI：最快 OCS、最快 ORCR、納入／全部、資料跨度、最後報表日期。
- 表格列出各線／類型／年度的平均、跨 TL 速率 SD（可選）、n、total、N/A reason、period shortened。跨 TL SD 不可與單次 TL 空間厚度 SD 混淆，也不是 OLS confidence interval。

### 2. 最差前 5

- OCS 與 ORCR 分開表格，排序與單位切換同步。
- 每列保留 line、TL、mm/year、pp/year、latest thickness、R²、n、期間。
- 點選列進入 TL detail；鍵盤可操作，不能只依 hover。

### 3. TL Detail

- 上方顯示 Line / branch / track / TL / FromM / ToM / statistics mode。
- Plotly scatter + OLS line：日期／厚度（mm），顯示每個來源日期、樣本數與 R²。
- 下方列出四門檻 projected date／remaining years／status，並明確標記 current-cycle scope。
- 提供原始來源與排除診斷；不自動平滑或刪除 outlier。

### 4. 匯出與可追溯性

- XLSX 以英文欄位輸出，包含來源檔 SHA、report date、period、cycle source、model/geometry version、statistics mode、numerator/denominator。
- PNG/PDF 圖表標示 line、OCS/ORCR、year、unit、N/A reason、資料版本。
- 可編輯公式工作簿若加入，輸出候選副本、provenance 與 validation/audit，不 write-back 原始 workbook。

### 閱讀路徑、互動與 fallback

主要分析工作是「跨年比較／OCS-ORCR 比較」；主圖採並列長條 small multiples，TL detail 採日期 scatter＋OLS，維修工作量採既有年度 bucket。沿用 MUI＋Plotly；表格為完整可排序、可匯出的 fallback，不需另加圖表庫或 3D。四線採相同 y 軸範圍，數字與 n/total 永遠可見；百分點與 mm 不放在雙軸比較。

點 bar 篩選到同 cohort 的 TL 年度明細，再點 TL 看證據；不以 hover 作唯一入口。圖上清楚區分實測點、OLS 實線、未來預測虛線、更換日期垂直標記及門檻水平線。預測平均 TL 厚度不可描述為「段內最薄位置的安全保證」；局部例外另連結 Exception Report。

桌面先讀年度結論與 coverage，再看四線圖及 TL 明細；390px 依次顯示摘要、單線選擇、圖與表格，不將四圖硬擠一列。載入／空資料／部分結果／失效／錯誤／取消／重試均用既有狀態語彙。filter、單位及 TL selection 在現有 tab store 保存；匯出用固定 analysis snapshot，帶 data_versions/model version，避免保存後圖表與匯出不同版本。PNG/PDF 是靜態 fallback，保留相同單位、n/total、期間與來源註記。鍵盤、焦點、文字／紋理、色盲與對比一併驗收。

### 建議交付次序

1. P0：定義 period/replacement/cohort/denominator/date provenance、門檻組與模型版本；用少量可手算歷史確認結果。
2. P1：重用報表及 records 新增年度 API、OCS/ORCR 聚合、年度 bar／明細／drill-down。無更換證據先顯示 unknown，不包裝成已驗證 current cycle。
3. P2：新增可審核 replacement event、確認候選／override、rate/maintenance 分離；更新 pp 基準與四門檻、projected_passed/over_100_years 狀態。
4. P3：統一 snapshot 的 PNG/PDF/XLSX，以及可編輯公式副本與必要時外部歷史 workbook adapter；完成 portable 發布前驗證。

P1/P2 分開僅為交付順序，不能把尚未完成的週期處理宣稱已符合完整維修預測規格。

## 執行紀錄

### 研究與核對

- 已實際呼叫 read_thread 讀取兩個指定對話；對話中的「獨立專案、不要整合 TOV640」屬原任務背景，本次按使用者要求評估 TOV1050 整合，未執行其舊開發指令。
- 閱讀 PRODUCT.md、DESIGN.md、2026-11-10-unified-wire-calculator request、參考程式 PRODUCT/產品與計算規格/計算決策及 domain source。
- graph 初次命中舊別名 TOV1050_Analyzer（2026-10-23，source 行號已漂移）；隨即改用 active project C-Smart-Maintanence-TOV1050_Analyzer（2026-11-10 generation，watched=true），以 search_graph/get_code_snippet/trace_path/check_index_coverage 核對引用。舊 docs/architecture.md 標題仍是 TOV640，未把它當現況單一真相。
- 關鍵 evidence：wear_cycle_analytics.py:79（OLS／同日平均／pp基準）、:229（projection）、:327（life）；wear_unified_model.py:40（series identity）、:60（日期／唯讀）；tov1050_wear_report.py:23（ChartData）；tov1050_wear.py:34（空間 TL 聚合與 audit）；參考 domain/analysis.py:60、:80、:179（pp／門檻／雙期間）。

### 測試與 debug

```text
.\venv\Scripts\python.exe -m pytest -q backend/tests/test_wear_cycle_analytics.py backend/tests/test_wear_unified_model.py
29 passed in 8.39s

Python 獨立圓弓公式數值驗算：
12->11 mm: 7.3337400863 pp; 10->9 mm: 9.8666893259 pp
舊 interpolation example: 0.3166192
10.7/10.2/9.1/8.64 mm: 15.0173/19.4821/30.1925/34.9425 %
```

既有測試核對的是目前契約，不表示新功能或新公式已實作；其中舊 pp 測試明確期待 first-date 基準，改模型時必須版本化與更新相應驗證。沒有本輪新模型端到端、真報表重算或 UI 圖表驗收，未聲稱已有成品畫面。測試使用暫存 DB fixture，未修改正式 DB。

### 驗收結果與變更範圍

已完成本次研究目標：兩對話／兩程式架構、意圖、公式、差距、Exception Report 適用資料及展示方案皆有記錄。新程式功能、資料遷移、打包及公式工作簿製作屬後續另行實作範圍。

本輪唯一新增 repo 檔案為此需求分析文件。工作開始時既有未提交修改為 `00 Reference Document/Raw data/AEL/20260822_AEL_UT_SHO_AWE.csv`，保留未改動；本輪未提交／推送任何修改。下一步由使用者確認產品規則後，由實作者按 P0 產出具體 implementation plan。

## 驗收標準

1. 匯入真實 Exception Report 後，能以同一版本產生 TL detail、年度摘要、排名與 current-cycle thresholds。
2. OCS/ORCR 分類與 CR 前綴規則一致；沒有 ORCR 時顯示 0/0，不把 OCS N/A 當作 ORCR。
3. 年度 average 是有效 TL OLS mm/year 的等權平均；UI 顯示納入／全部與 N/A 原因。
4. 切換 mm/year 與 percentage-points/year 時，值、排名及匯出排序一致更新。
5. 年度範圍只影響 rate/ranking；threshold projection 使用 current cycle 完整有效量測。
6. 更換日期 precedence、13.20 candidate、period shortened、unknown source 均可在 UI／匯出追溯。
7. 同日期衝突、invalid thickness、少於兩日期、non-positive rate 均 fail closed 或標示 N/A，不靜默轉零。
8. 圖表四線分面、年度並列 OCS/ORCR、TL drill-down、鍵盤／390px layout、PNG/PDF/XLSX export 通過。
9. detector、threshold crossing、peak、raw export 使用完整資料；ChartData downsampling 僅限展示 payload。
10. 原始 workbook、metadata、正式 DB 不被靜默覆蓋；每次結果具 digest/version/model provenance。

## Linear 同步

- 最後同步時間：2026-11-11（DAV-33 已成功建立並更新為 In Review；description 包含本文件路徑、實際差異、29 項測試結果與 next action）
- Issue 狀態：In Review；已實際建立 DAV-33 並同步分析結果。
- Next action：確認本設計後建立 implementation plan；先補 annual read model/API contract，再接 UI 與 export。
- 阻塞／需要決策：實作前確認門檻組的線材適用性、更換日期來源，以及年度 denominator 採母線／分支的 physical TL roster。四線圖作參考預設，其他線路可由 catalog 切換；不硬編碼限制。

## 相關檔案

- `frontend/src/views/WearCalculatorView.tsx`
- `backend/app/core/calculation/tov1050_wear_report.py`
- `backend/app/core/calculation/wear_cycle_aggregation.py`
- `backend/app/core/calculation/wear_cycle_analytics.py`
- `backend/app/core/calculation/wear_unified_model.py`
- `docs/calculation/calculation-module-gap-analysis.md`
- 參考專案：`C:/Smart Maintanence/Wire_Wear_Analyzer/backend/app/domain/analysis.py`



## 2026-11-11 視覺提案與驗證

- 使用者批准 throwaway browser companion 及 GPT Image 2.6 概念圖。尚未批准正式設計；本輪未修改產品程式、資料庫或 metadata。
- 三方案：A 批次工作台優先（建議，匯入→核對→保存）；B Dashboard 優先（全網監察）；C 線路工作區優先（單線專注、跨線操作較多）。待使用者選擇。
- 可攜展示：outputs/wear-proposal-2026-11-11/wear-proposal-v2.html。六功能頁＋流程＋分層架構＋AI概念圖。僅示範，CSV並非XLSX實作。
- Browser 驗證：六頁切換、20年趨勢快選、年度百分點/year切換、流程／架構頁與1536×1024圖載入成功；console error查詢為空。未測手機尺寸或正式產品迴歸。截圖API回報 Unable to capture screenshot，未保存截圖。
- 合成趨勢從2014-01的13.20 mm開始，理想線性SD=0；年度圖為人工配置版面示例，非年度OLS輸出。
- AI圖：ui-concept-gpt26.png，PNG 1536×1024。A6API請求gpt-image-2.6-sunburst，response_model未回報。已開啟核對：曲線／表格不一致，磨耗百分比及更換起點有誤，已標示僅供視覺方向參考。Prompt及request record保留同目錄。
- 未解：同月minimum隱藏更換、13.20辨識精度、有效覆蓋、TSL線名、10/20/50年快選範圍。
- 工作樹其他修改：raw AEL CSV及ISL/KTL/LAR_AEL/LAR_TCL/TKL/TKS/TWL metadata已顯示修改；本輪未寫入這些檔案，未commit/push。
- DAV-33維持In Review；下一步使用者選A/B/C，再完成正式設計細節及審批。


## 2026-11-11 瀏覽器回饋：排序與全線月度矩陣

- 使用者要求批次厚度圖 ascending；採平均剩餘厚度由小至大。配對磨耗%圖與本批表格沿用相同TL順序，避免對照錯位。
- 資料庫新增每線全TL對月份矩陣。使用者接受預設隱藏或只供Excel匯出；本提案採預設收起／按需載入，並可不展開直接背景匯出Excel。
- 矩陣列為metadata roster的所有實體TL（包含期間完全缺測者），月份欄由舊至新；顯示剩餘厚度或磨耗%，缺測空白而非零。線路、起迄月、單位可選；SIL保留入口並停用。正式版建議虛擬捲動、固定列欄標題、背景匯出。
- XLSX矩陣分析匯出與可回匯的同步格式分開；厚度／磨耗%分sheet，附來源、版本與區間。這是工程提案細節，可由使用者修訂。
- 草圖v3加入收起、展開、線路及月份切換、缺測示例與Excel流程預覽；示範只具少量TL，不代表完整metadata roster，不產生真XLSX。
- 產物：outputs/wear-proposal-2026-11-11/wear-proposal-v3.html。未修改正式程式或資料庫。

- v3驗證：厚度順序10.64→12.10；矩陣預設open缺省、0 cells，展開後有2025-01至12月與3筆示例TL。browser console error空；矩陣預覽截圖已保存 monthly-matrix-preview.png。

## 2026-11-11 瀏覽器回饋：排名色條及連續年份

- 最小剩餘厚度Top5每列補上指定線路色條，與磨耗率Top5一致。
- 達門檻年份圖必須連續顯示年份，零數量年份仍顯示0；子表同步包含零數量年份。補X軸年份(Year)、Y軸張力段數量(TL count)。
- 草圖工程提案：所有顯示線路共用年度範圍與整數數量刻度，2026起至最後預測年、至少10年；長期圖橫向捲動。此顯示範圍尚非使用者指定，正式設計可再調整。
- 產物：outputs/wear-proposal-2026-11-11/wear-proposal-v4.html；只改throwaway草圖與需求文件。


## 2026-11-11 瀏覽器回饋：門檻交點

- 趨勢線與厚度門檻交會處加入空心圓標記；hover顯示門檻與預計年份。僅標記目前週期線及畫面範圍內交點，不延伸至更換前歷史；範圍外由10/20/50年快選查看，下方表格持續保留。
- 最新產物 outputs/wear-proposal-2026-11-11/wear-proposal-v5.html。數值仍為合成視覺示例；未改正式程式。
- v5驗證：最薄排名5列色條；達標圖2026–2047連續年份含0、兩軸標題；10年範圍1個交點、50年範圍5個交點且tooltip年份與表格一致。console error空。保存threshold-intersections-preview.png。git diff --check通過。


## 2026-11-11 瀏覽器回饋：達標數量軸最小上限

- 使用者指定達門檻TL數量圖Y軸上限至少為4，即使資料只有0或1；超過4才隨資料提高。所有分圖繼續共用上限，從0開始且只用整數刻度。
- 草圖v6以max(4,所選線路各年度最大count)設定共用上限。產物：outputs/wear-proposal-2026-11-11/wear-proposal-v6.html。
- 本輪僅更新提案草圖及文件，未改正式產品。
- v6驗證：瀏覽器三線分圖均顯示0/1/2/3/4；保存count-axis-min4-preview.png。git diff --check通過，已同步DAV-33。


## 2026-11-11 瀏覽器回饋：達標年份子表收合

- 各線達標年份圖的year/count/TL子表預設收起，以「展開明細／收起明細」按鈕獨立切換。圖表持續可見；切換門檻或線路後新子表回到預設收起。
- 按鈕提供aria-expanded及aria-controls，支援鍵盤操作。
- 產物 outputs/wear-proposal-2026-11-11/wear-proposal-v7.html，未改正式程式。
- v7瀏覽器驗證：三線明細預設hidden且aria-expanded=false；EAL可獨立展開及再次收起，KTL維持隱藏。截圖collapsed-count-details-preview.png已保存；git diff --check通過。


## 2026-11-11 瀏覽器回饋：達標年份期間

- 使用者要求X軸為30年或以上，並可於頂部輸入年度範圍。本提案預設30個曆年，示範2026–2055（含首尾）；正式版本提案以最新量測年翌年開始，不硬編碼2026。
- 頂部新增起始／結束年份及重設30年；自訂可延長期間，所有線路圖與子表同步篩選。保留逐年0值、Y軸至少4及子表預設收起。
- 自訂可縮短以聚焦區間，是否必須強制至少30年尚屬可修訂細節；草圖最多300年作效能界限。無效範圍顯示提示並清除舊結果。
- 草圖v8：outputs/wear-proposal-2026-11-11/wear-proposal-v8.html。未改正式產品。


## 2026-11-11 瀏覽器回饋：移除側欄說明

- 移除側欄「每月1日為計算座標／OCS ORCR依metadata／SIL Metadata尚未就緒」常駐段落。SIL選取與相關操作仍顯示未就緒狀態，計算規則不變。
- 最新草圖v9：outputs/wear-proposal-2026-11-11/wear-proposal-v9.html。
- v10補上明確「套用年份」按鈕。瀏覽器確認預設2026–2055共30年；輸入2075並套用後三線同步為2026–2075。側欄p數量為0。保存year-range-preview.png，git diff --check通過。最新產物outputs/wear-proposal-2026-11-11/wear-proposal-v10.html。


## 2026-11-11 使用者選定方案A與正式設計

- 使用者明確approve並選擇「A：批次工作台優先」。六頁及瀏覽器回饋保留；此次批准不將尚未寫出的資料邊界當作已確認。
- 新增正式設計草稿 docs/superpowers/specs/2026-11-11-wear-calculator-design.md，整合流程、身份、月度模型、更換、公式、圖表、Excel同步、遷移與驗收。此文件優先於本request舊研究中過時門檻／分類／人工更換建議。
- brainstorming明確要求的獨立builder check已派發；未開始產品實作。
- 關鍵未決：同月更換前後如何同時滿足minimum及13.20自動辨識。工程提案為更換後新週期批次取minimum、保留舊來源，待使用者確認。
- 設計草稿順便校正草圖的門檻年份ceil近似：正式版用精確cross_date.year，以免偏移一年。
- 其他工程選擇：SD n−2；13.20兩位decimal half-up及連續平台視一次；API命名／索引由builder決定；TSL不擅自映射ISL/TCL。
- 本輪修改僅新增design及更新request，未寫產品程式、DB或metadata，未重跑產品測試。

- 獨立builder check已完成，提出同月更換、無13.20起點、observed範圍變化三項。後兩者已明示工程提案：全部可比歷史並標示更換未知；覆蓋差異保留計算並明顯提示限制，不新增排除門檻。待使用者最終審批，可修訂。
- 真正產品決策仍為同月minimum與13.20更換衝突；建議該月採新週期批次最低值，保留舊來源及歷史。等待此決定再將正式設計交審批。
- 設計審閱不代表產品測試。git diff --check通過；只提交design及request文件，不包含CSV、metadata與outputs。


## 2026-11-11 更換優先規則確認與設計定稿

- 使用者明確回答「新週期13.2 mm為優先」。同月先舊10.50再新13.20，月值採13.20；之後新週期若有13.18，僅在新週期取minimum為13.18。舊資料保留，不納入新週期OLS。
- 正式設計第5節已移除待決兩方案，補來源日期時序（不按匯入順序）、同日無法判序的預覽衝突，以及同步保留13.20事件來源以重建週期。這些為工程補全，非新增產品問題。
- 設計狀態Ready for design approval；獨立審閱及問題處理完成，下一步使用者審批整份正式設計，再依brainstorming進入writing-plans。
- 本輪只修改design及request，未改產品程式、DB、metadata或原始CSV；執行git diff --check及文件diff核對，未重跑產品測試。


## 2026-11-11 原始資料差異清理與指定參考檔

- 使用者要求去除AEL CSV的非必要+594376/-0。確認為工作樹差異、非本次文件commit所包含；先以SHA256核對工作區外備份，再git restore --source=HEAD --worktree還原單一檔案。其餘metadata修改未碰。
- 備份：C:/Users/chusiukd/.codex/backups/tov1050-wear/20261111-170929-100946/20260822_AEL_UT_SHO_AWE.csv（82662556 bytes）；工作檔恢復61416 bytes；git diff --numstat針對該檔為空。
- 正式設計第13節新增使用者列出的TML DATAC、TWL兩份CSV、TWL/TKS兩份Exception Report，五檔均確認存在並記錄大小；只核對存在，未宣稱解析／計算已驗收。
- 參考檔用於後續原始匯入回歸及Wear Report真資料驗收；本模組仍以Exception Report為入口。TKS的branch/context須核對，不由檔名合併主線。
- 下一步仍是完整設計審批與實作計畫；此次清理／新增參考資訊不視為批准實作。

## 2026-11-11 正式實作與整合進度

- 使用者已明確批准並授權實作（含按需使用子代理）；先前「待設計批准／未開始實作」僅為歷史紀錄。
- 開發分支：`codex/wear-calculator-rebuild`。沿用現有 SQLite；新增 monthly schema、來源證據、revision CAS、audit、override/tombstone 與原子同步。測試／UI 實驗使用暫存 DB，不寫正式資料庫。
- 已實作 exact chainage 最低值、每月1日、先辨識13.20新週期再月內minimum、365.25日等權OLS、最後擬合厚度pp/year、殘差SD n−2、年度當年slice及相容性隔離。
- 新 `/api/calculation/wear/monthly` API 包含批次預覽／重算保存、snapshot、修訂影響預覽／保存／刪除、按需矩陣、XLSX 匯出、同步差異預覽／apply。寫入核對revision/digest；同步不自動傳播刪除，跨月更換依賴不完整則拒絕。
- XLSX 保留完整來源（含13.20事件），長JSON分片避免Excel格長度截斷；拒絕公式、非有限值與不相容schema。匯出鎖定讀取快照，在worker執行並接受取消訊號；writer於列／sheet/save邊界協作取消，單次openpyxl ZIP save中途無法立即中斷。
- 前端六頁已接真API，批次優先，舊版紀錄唯讀。月矩陣預設收起、分頁載入；兩榜色條、交點、30年連續零年份／Y至少4／子表收合及年度明細均已加入。

### 真實資料唯讀結果

- TWL報表：context=TWL/Mainline/UT，83,963 ChartData列 → 82,144唯一里程，22個實測TL；全線roster44。18段OCS，TL33/45/51/59各有0.1m真實C/R覆蓋缺口，維持整批阻擋保存並提供診斷，未修改metadata。
- TKS報表：context=TKL/TKS/DT，13,088列 → 12,953唯一里程，4個TL，can_save=true。完整來源經Excel匯出→API差異預覽→暫存DB保存→snapshot/matrix成功：4個月值，TKL完整roster46列，其中42空白列。
- wide provider端點零長度closed-both原子已正確處理，ORCR仍需正長度交集；legacy保留TL/section primary resolver，歧義阻擋。
- DRL metadata目前缺DT wide sheet；SIL metadata尚未就緒，入口保留。catalog採來源SHA256快取，實測warm0.803秒、單TWL0.015秒／TKL0.025秒；cold受磁碟與其他程序負載約13–34秒。
- 查核詳見 `outputs/wear-monthly-classification-audit-2026-11-11.md` / JSON、`outputs/wear-monthly-tks-verified-2026-11-11.json`、`outputs/wear-monthly-real-tks-flow-2026-11-11.json`。

### 已執行驗證（整合仍進行）

- 新monthly pytest首次整合45項通過（其後新增修訂影響測試，最終數目待結尾更新）。舊wear analytics/unified原29項亦已通過。
- 前端tsc與Vite正式build通過；舊View測試15項通過、新UI首輪7項通過，最新修訂預覽接線再驗。
- Playwright實際瀏覽六頁（非proposal），無pageerror；已保存batch、database、trend、dashboard、counts、annual截圖並檢視Dashboard/達標年份。內建IAB工具無法attach，改用專案Playwright執行local驗證。
- 嘗試整個backend/tests套件，但並行負載下長時間僅完成少量，已中止；不聲稱全套通過。改跑與本變更直接相關之新模型、wear、report preflight/export回歸。
- AEL CSV非必要diff保持空白；使用者既有7個metadata workbook修改未提交，原始報表／raw未改寫。
- Linear MCP本工作階段已確認掛載且成功留言DAV-33；下一步：完成最新測試、獨立審閱、紀錄驗收及限定提交。

### 最後獨立審閱與修復

- Domain／ingest代理交叉審閱API／Excel／前端，已修：wide singleton幾何、metadata端點假unknown、legacy TL hint歧義、cross-month更換依賴、已刪月恢復投影、布林厚度拒絕、觀測範圍warning欄位、不相容實體rank、空年度N/A、自訂門檻完整時間。後端門檻ISO明示UTC，避免電腦時區改變年初判斷。
- 保存已刪月需預覽明示恢復並攜reactivate_deleted，來源保存＋修訂置於外層savepoint原子交易；同日新舊週期無法辨時序時預覽顯示診斷並阻擋保存。
- 修訂／刪除先讀取before/after分析預覽，顯示月值、目前週期、兩種速率、SD及有效月份，再明確確認寫入；輸入改變即撤銷舊preview。
- 最終monthly測試：`.\venv\Scripts\python.exe -m pytest backend/tests/test_wear_monthly_api.py backend/tests/test_wear_monthly_excel.py backend/tests/test_wear_monthly.py backend/tests/test_wear_monthly_repository.py backend/tests/test_wear_monthly_ingest.py -q` → **50 passed in 12.55s**。
- 舊模型／報表相關回歸：`python -m pytest backend/tests/test_wear_calculator.py backend/tests/test_wear_cycle_analytics.py backend/tests/test_wear_unified_model.py backend/tests/test_tov1050_wear.py backend/tests/test_tov1050_wear_api.py backend/tests/test_wear_report_preflight.py backend/tests/test_tov1050_report_export.py -q --tb=short` → **111 passed in 210.20s**。
- 前端新UI最終11項、舊View15項均通過；TypeScript通過。最終正式build結果再補。
- 可攜驗收摘要已納入 `docs/validation/wear-calculator-2026-11-11/`：classification-audit.md、measurement-summary.json、real-tks-flow.json；完整本機解析結果、截圖及throwaway proposal留在outputs，不夾帶進功能commit。
- 未提交既有檔案：`config/{ISL,KTL,LAR_AEL,LAR_TCL,TKL,TKS,TWL} metadata.xlsx`（使用者原有修改）。原始資料diff保持空白。
- 目前資料限制：TWL 33/45/51/59各0.1m分類缺口須由metadata負責人核對候選修正，未授權自動write-back；DRL缺DT wide sheet；SIL尚未就緒。此為來源Metadata限制，不以假分類解鎖。
- Next action：確認最終build後本地交付；DAV-33維持In Review，由使用者驗收新六頁流程，metadata負責人另行處理上述來源缺口。不合併／推送，亦不將驗證資料寫入正式DB。

- 最後補驗目前週期交點：不把新週期擬合線外推到舊更換週期並標交點；新增對應圖表測試。
- 最終前端命令：`node node_modules/vitest/vitest.mjs run src/components/Calculation/__tests__/WearMonthlyWorkbench.test.tsx src/views/__tests__/WearCalculatorView.test.tsx --pool=threads --maxWorkers=1` → **27 passed (2 files), 71.09s**（新12＋舊15）。
- 驗證用後端／Vite server已停止；真TKS來源僅存在驗證用暫存DB，未帶入正式資料庫。

### 最終交付狀態

- `npm run build`（程序限定NODE_USE_SYSTEM_CA=1）→ **成功**，4108 modules，Vite **2m26s**；僅既有assert browser externalization／xlsx mixed import及大bundle警告，未降低TypeScript或TLS設定。
- 補上外部Excel欄名與數值皆強制文字的測試；最終monthly測試數目為51項（結果見Linear最終同步）。舊功能111項及前端27項通過。
- 所有P1/P2審閱發現已修復並有回歸覆蓋。`git diff --check`通過。未聲稱全backend套件通過或已完成portable封裝。
- 交付保留於 `codex/wear-calculator-rebuild`，不推送／合併；使用者原有metadata修改與本機outputs獨立保留。原AEL CSV沒有新增diff。
- DAV-33更新為「重建 Wear Calculator：批次工作台、月度資料庫與分析整合」，狀態In Review。下一步為使用者使用正式launcher驗收新流程；metadata負責人依validation audit處理來源缺口。
