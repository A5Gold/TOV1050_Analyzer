# Wear Calculator 重建設計

- 日期：2026-11-11（香港）
- 狀態：Ready for design approval；方案 A、畫面回饋及新週期13.20 mm優先已確認，獨立審閱完成。
- Linear：[DAV-33](https://linear.app/david-chu/issue/DAV-33)
- 需求紀錄：`docs/requests/2026-11-11-wear-calculator-gap-analysis.md`
- 畫面依據：`outputs/wear-proposal-2026-11-11/wear-proposal-v10.html`。示範資料與 AI 圖不構成計算規格；本文件優先於需求紀錄內早期研究、舊門檻或 CR 前綴建議。

## 1. 目的、範圍及約束

讓接觸網維修人員在 TOV1050 Analyzer 內，由 Exception Report 計算張力段平均剩餘厚度、保存月度歷史、分析目前更換週期及年度磨耗，再匯出可核對的 Excel。整合獨立 Wire Wear Analyzer 的計算意圖，沿用 TOV1050 的資料身份、來源驗證及 Windows Electron shell。

範圍包括六頁：批次計算、月度資料庫、張力段分析、Dashboard、達標年份、年度比較；真 XLSX 匯出、同步回匯及歷史修訂亦在範圍內。

不新增獨立 shell、另一套平行正式資料庫、雲端同步、機器學習或原始 metadata 自動修正。不得改變 Exception Detector、raw threshold crossing、overshoot、peak 及原始資料匯出契約。現有 metadata 與其他工作樹修改不得夾帶。不得用異常列、圖表抽樣資料或報表中一個局部 peak 代表完整 TL。

避免的失敗：數字漂亮但來源不明；把空白當零；同名不同方向 TL 混算；跨更換週期回歸；圖表與匯出不同版本；重複匯入增加統計權重；把部分線路上傳宣稱全線實測完整。

## 2. 已選方案及其他方案

| 方案 | 流程與取捨 | 決定 |
|---|---|---|
| A 批次工作台優先 | 固定功能側欄，預設上傳、預覽再保存；全網狀況切到 Dashboard | **使用者已選定**，符合日常新增量測流程 |
| B Dashboard 優先 | 預設全網排名，新增批次另進入口 | 未選；日常上傳多一步 |
| C 線路工作區優先 | 先選線路、橫向功能頁；跨線總覽另設 | 未選；跨線比較較多切換 |

技術選擇由工程方提出：React/MUI/Plotly + FastAPI/Python + 現有 SQLite；既有 parser、TL resolver、preview/save 驗證及統一 records 是重用基礎。抽取獨立程式的領域公式，避免直接複製其較弱的 line+TL 身份。

## 3. 資料身份與來源契約

實體 TL 身份至少包含 canonical line group、branch、track/direction、TL identity 與權威實體區間。分析 series 額外隔離 statistics mode、geometry version、algorithm/model version。畫面可只顯示 TL 名稱，匯出與 API 必須保留完整身份。不能僅以名稱或 CR 前綴關聯。

- Canonical chainage 為公尺；沿用既有單位證據與區間 resolver，不能額外乘除 1000 猜測。
- 使用報表 ChartData 全部有效列及 context。缺 ChartData、身份矛盾、單位或模式無法證明時，列可操作診斷並阻擋相應保存；未驗證 legacy 模式保持未驗證，不能改標已驗證。
- Report median 與 raw 不混回歸；原始來源／有效列數／observed intervals／檔案 digest／metadata digest 與版本均保留。
- 同批 exact chainage 按 canonical numeric 數值相等，100 與 100.0 相同，100.1 不同。不能先四捨五入、分格或 nearest matching。
- 相同空間身份且 chainage 完全相同的多報表列，以較低有效厚度代表該里程，再對 TL 唯一有效里程點作等權算術平均。不作長度加權；不同方向或 branch 不合併。
- 優先遵守現有 wear_min/channel adapter 的代表值與 provenance，不聲稱 median-of-min 等於 min-of-medians。
- 值不合法者保留排除診斷，不能當零。幾何換算適用範圍外保留來源但標為分析不可用；不能把新模組限制套到舊 detector。

### Metadata 與類型

使用各線 `config/*metadata.xlsx` 的 `Exception Boundarys` 工作表，C/R 欄（Column C），配合方向對應 FromM/ToM 區間。TL 完整權威實體範圍與任一 ORCR 區間有正長度交集，即整 TL 歸 ORCR；僅邊界點相接不算交集。其餘範圍必須有 OCS 依據，不能以未匹配自動當 OCS。重疊 OCS/ORCR 時 ORCR 優先；invalid、缺分類、無法唯一配對的 TL 顯示 Metadata 需檢查，不捏造結果。

EAL/TML/ISL/KTL 有兩類；其他現有線路只有 OCS。SIL 保留入口，選取時顯示「Metadata 尚未就緒」並停用計算；未來可接入。側欄不常駐顯示每月1日／metadata分類／SIL說明。

### 缺漏提醒

基準為所選線路的版本化實體 TL roster。路段內缺漏＝本批報表宣告／可驗證路段範圍內應有、但沒有有效量測的 TL；全線尚未上傳＝目前所選月份全線仍無有效已保存或本批預覽數據的 TL。後者包含前者，不把兩數相加。若報表只有 observed points 而沒有可驗證路段界限，路段內清單標示無法判定，不用首末有效點猜完整覆蓋；全線清單仍可產生。部分 TL 有數值與其完整實體範圍已覆蓋是不同狀態，保留 observed range 診斷。

## 4. 保存、月度資料及同步

```mermaid
flowchart TD
  A[Exception Report + metadata] --> B[解析身份／來源／完整ChartData]
  B --> C[同批exact chainage取低值 → TL平均]
  C --> D[本批圖表／缺漏／Excel預覽]
  D -->|使用者保存| E[保留來源批次與修訂]
  E --> F[月度有效紀錄]
  F --> G[更換週期／月度OLS／年度OLS]
  G --> H[圖表與表格共用分析快照]
  H --> I[XLSX匯出]
  J[同步XLSX] --> K[版本驗證與差異預覽]
  K -->|使用者選擇| E
```

正常情況：同實體 TL、同曆月、同相容 series 採最低批次 TL 平均厚度；不是把多批空間列再混算。跨月各自保存，即使日期相距不足30日。原 cycle date 與 acquisition range 保留，OLS 日期固定該月1日。月內只有一個有效分析值，不按來源批次數增加權重。

保留不可變來源批次與版本化修訂。編輯建立明示的月度 override；刪除月值建立可稽核排除狀態，不讓隱藏來源立刻令已刪月值重現；重新保存該月須預覽告知再啟用。來源批次刪除／撤回時重建受影響月份，保留修訂歷史。資料庫寫入、修訂與衍生值更新在單一交易，失敗全部回滾。

不同月的 observed coverage 可能不同；工程提案依使用者已選的最低批次平均規則保留月值並計算，不新增未批准的coverage百分比排除門檻。權威實體區間／mode／geometry相容才可進同一series；observed範圍變化本身列顯著提示，圖表、排名明細與匯出標記「量測範圍不同，速率可能受覆蓋差異影響」，不能稱為等空間範圍的純時間磨耗。使用者可核對來源，但不把缺測補值或改成另一套交集回歸。此為工程選擇，納入最終審批。

保存要後端重建預覽並檢查 digest、metadata/DB revision、model version。過期預覽回傳需重算，不使用前端傳來的平均值直接落庫。重複來源 digest 不增加樣本。所有分析快照含 DB revision、roster/classification version、series/model、選定期間、as-of；編輯／刪除／同步令相關 cache 失效。

Excel 同步使用版本化 workbook：相同身份／月份／有效值與相同計算語意略過；不同值顯示本機、匯入及差異，使用者逐項或批次選本機／匯入／較低值。未解衝突不落庫；不相容身份、schema、模式或 geometry 不能以較低值越過驗證。以 import identity/digest 保證重複匯入冪等；外部來源保留 provenance，不捏造原始報表。刪除不自動跨電腦傳播，除非未來另定同步 tombstone 契約。

既有 records 預設唯讀相容呈現，先備份、dry-run 列出可映射與不可映射內容；可證明身份／日期／模式的紀錄才可轉為新月度資料，無來源的彙總不虛構精確里程。舊模型仍可重現，新模型需明示版本，不能靜默改舊結果。

## 5. 更換週期：新週期優先（使用者已確認）

使用者選擇自動辨識最近一次厚度回到13.20 mm，該月起為目前週期；之前歷史保留。工程提案：用平均厚度以 decimal half-up 保留兩位後等於13.20判斷；持續多個13.20月視為同一平台的起點，先下降再回到13.20才建立下一週期，避免每月重設。此平台規則與精度屬待使用者確認的工程選擇。

若完全沒有13.20紀錄，工程提案以全部可比有效歷史作可用分析期間，標示「更換起點未知」；不虛構更換事件，不因缺基準而停止OLS、排名或預測。這延續使用者希望既有歷史可分析的意圖，並在最終審批列出此選擇。年度分析仍只取當年資料；若期間內有可辨識更換，再依最後更換切片。

**已確認：同月出現新舊週期時，新週期13.20 mm優先。** 自動辨識更換後，該月有效值只從新週期批次取minimum；更換前較低的舊週期值不能壓過新週期。舊批次／舊週期完整保留在來源及歷史修訂，月度矩陣顯示新週期值，同月不作兩個等權OLS點。

辨識須先讀來源批次時序、再取月度minimum，不能先全月minimum而抹除13.20訊號。以原cycle date決定前後，不以匯入順序或資料庫ID決定，晚補舊資料也不回退新週期。若同一天多批且無法證明先後，列時序衝突供預覽核對，不默默猜測。這是工程選擇，用以維持已確認的週期優先規則。

例如同月先10.50、再13.20，月值為13.20；若13.20後同月又有新週期13.18，則該月為13.18，仍只用新週期。批次與同步資料必須保留更換來源及原日期，使跨電腦可重建相同週期，不能只輸出彙總13.18而遺失13.20事件。對手動月值override、來源撤回及同步衝突，要預覽其對週期起點與分析的影響，再按既有版本／交易契約提交。

## 6. 計算模型

### OLS、百分比與SD

對選定期間／目前週期的每月有效值等權回歸。至少2個不同月份可計斜率；n<2或厚度無下降（b>=0）時 wear rate 為N/A，不當0。日期用實際日數除365.25。

```text
x_i = (month_first_day_i - origin).days / 365.25
b = sum((x_i-mean(x))*(h_i-mean(h))) / sum((x_i-mean(x))^2)
a = mean(h)-b*mean(x)
h_fit(x) = a+b*x
v_mm = -b

H0=13.2 mm; R=6.6 mm; A0=120 mm²
q=h-R
p(h)=100 * (R²*acos(q/R)-q*sqrt(R²-q²)) / A0
h_last_fit=a+b*x_last
v_pp=p(h_last_fit-v_mm)-p(h_last_fit)

residual_SD=sqrt(sum((h_i-h_fit(x_i))^2)/(n-2))
```

mm/year與百分點/year必須區分；%磨耗是累計面積損耗。pp/year取最後量測日期的擬合厚度作起點，不能用第一日或最後實測強迫擬合線經過。保留完整精度至顯示／匯出格式階段。SD採目前週期趨勢殘差、n−2（工程選擇）；n=2時可有速率，但SD=N/A。零變異厚度R²=N/A，速率同樣N/A。幾何域無效不能clamp成有效值；mm/year可有效而pp/year為N/A，附原因。

### 門檻預測與計數

門檻固定預設10.7、10.2、9.1、8.16、7.44 mm，達標數量頁可自訂有效厚度。對目前週期下降模型解 x_cross=(threshold-a)/b，轉回精確日期。年份使用 **cross_date.year**，不使用草圖的ceil(decimal_year)，也不先round thickness。剩餘年數以該TL最後有效月日期為基準；超100年顯示Over 100 years。x軸視窗不改變模型。

計數預測僅收納最後實測尚高於門檻、擬合交點在最後量測之後且剩餘不超100年的TL；每個實體TL對所選門檻只計一次。實測已達、模型推算已過但未實測確認、資料不足、非下降都不畫作未來達標，也不在達標數量頁顯示其清單。內部／匯出保留狀態，不能偽裝為未達或零速率。每TL最後量測日不同時各自作預測，標明資料月份；頁面期間只篩cross_date.year。

### 年度平均

每TL只用指定曆年內的月值做OLS；年內更換只用該年最後一次更換起的月值，不受之後年度的更換回溯截斷。不借相鄰年度資料。年內只有一點或非下降為N/A。各線／類型以有效實體TL的速率作等權平均；mm與pp各自計有效分母。顯示有效n／該年度metadata roster總TL數，完全無量測者仍在總數；舊年度沒有對應roster證據時標示使用目前roster版本，不聲稱精確歷史覆蓋。沒有該類TL顯示N/A（0/0），不畫零柱。

## 7. 六頁畫面與互動

固定側欄六功能，開模組先批次計算；離開未保存批次時提示保留／捨棄。採既有MUI樣式，圖表Plotly；草圖的方案比較卡、AI頁及資料流程介紹不進正式產品導覽。

| 頁面 | 功能與呈現 |
|---|---|
| 批次計算 | 單／多檔、線路、cycle date；兩類缺漏提醒；厚度圖由小至大、磨耗%圖與資料表同順序；Excel匯出；明確預覽保存結果再提交 |
| 月度資料庫 | 線路／月份／TL搜尋、來源明細、讀／編輯／刪除及同步；全線TL×月份矩陣預設收起，按需載入，可不展開直接背景匯出 |
| 張力段分析 | 線路tab＋TL快選；目前週期mm/year、pp/year、殘差SD、月份數；歷史點、擬合線、未來虛線、更換標線、五門檻與交點；10/20/50年快選 |
| Dashboard | 全網／單線及全部／OCS／ORCR切換；磨耗率Top5可切單位並重排，最小剩餘厚度Top5取各TL最新月值；兩榜均有線路色條；點TL進分析 |
| 達標年份 | 每線分圖、預設或自訂厚度；X連續年份含零、Y整數至少0–4，超4提高；每圖year/count/TL名單子表預設收起，按鈕獨立展開／收起 |
| 年度比較 | 年度範圍、全線分圖／單線、mm/year與pp/year快切；OCS實心、ORCR紋理，共用尺度；有效n/total與N/A說明；可點入TL明細 |

張力段10/20/50年為最後有效月之後的預測長度，保留歷史、更換以前灰色資料；工程選擇視窗為[最早歷史日期,最後日期+年數]，Plotly可縮放。交點只標目前週期、可見有效域內，tooltip精確日期／年份／門檻，並可從表格取得。

達標年份預設從全體選定相容資料的最新量測年翌年起30個曆年（示範2026–2055），頂部起始／結束年份、「套用年份」、「重設30年」。自訂允許縮短或延長至300年（工程選擇），不因預測>100年而把無效計數畫上去。所有分圖用相同期間及Y刻度；過長可橫捲。套用無效範圍顯示錯誤、清掉過期結果，不把舊圖當新結果。

矩陣：列為完整roster TL，月份升序；可切厚度／磨耗%。沒有任何月值的TL仍有空白列；缺測留白或畫面「—」，不填0。固定TL欄／月份標題，前後端分頁／虛擬化，預設不請求全矩陣。依物理身份區分同名TL。圖表可精簡payload，但計算及XLSX用完整有效紀錄。

載入、空庫、錯誤、保存中、過期預覽、匯出取消及完成都有明確狀態；鍵盤可操作，圖表另有表格，收合按鈕aria-expanded/controls；線色之外有線名、紋理及文字。繁體中文UI，英文穩定欄位與圖軸可保留。

### 線色

KTL #00AB4E；TWL #ED1D24；TSL #007DC5；TKL #7D499D；TCL #F7943E；AEL #00888A；DRL #F173AC；EAL #53B7E8；SIL #BAC429；TML #923011。

TSL為使用者原始標籤，但現有metadata含ISL/TKS：不自動把TSL當ISL或TCL。工程選擇未知／未指定線色暫用可辨識中性色＋明確線名，metadata line catalog才決定可選線路；未辨識TSL不建立假線路。未來可在設定給ISL/TKS指定色碼。

## 8. 後端分層及資料契約

```mermaid
flowchart TB
  UI[React／MUI／Plotly六頁] <--> API[FastAPI驗證與背景工作]
  API --> Ingest[Report adapter／metadata resolver／exact chainage reducer]
  API --> Domain[月值選擇／週期辨識／OLS／幾何／年度聚合]
  API --> Store[現有SQLite的來源／修訂／月值／同步紀錄]
  Ingest --> Domain
  Domain <--> Store
  Domain --> Snap[版本化分析快照]
  Snap --> UI
  Snap --> XLSX[XLSX表格／矩陣／同步格式]
```

重用現有WearCalculatorView及wear report／aggregation／unified model；wear_cycle_analytics新模型介面明示版本，不原地偷偷改舊契約。現有same-date平均函式不應被新月度minimum直接取代，應先在新service定義正規月值，再交給新模型。

契約能力（工程命名可調）：batch preview/save；monthly records query/revise/delete；matrix paged query；TL current-cycle analysis；dashboard；threshold counts；annual comparison；export job；sync preview/apply。read輸入line、physical identity／series、period、unit／kind；結果包含revision、同一份數據的圖表及表格、診斷與provenance。preview回傳digest與revision，apply必須攜帶，後端交易前驗證。完整schema與HTTP route可由實作計畫決定，但不能省略上述業務欄位。

同步preview與apply之間DB改變須重做差異，不能盲目接受舊選擇。背景export鎖定快照而非長時間鎖DB，完成時附revision；新的編輯不改已鎖快照，下載標明資料版本。錯誤／取消不留半成品。舊API繼續相容，移除舊入口需獨立確認。

## 9. Excel與資料可攜性

1. 本批結果：Summary、Batch TL Detail、Missing TL、Provenance（含原日期、單位、來源digest／metadata／mode）。
2. 資料庫同步：Schema、Monthly Records、Provenance、必要的修訂來源欄位；精確數值與身份可機讀，UI格式不截斷同步精度。數值採驗證後的資料欄，不能執行外部公式／巨集作匯入。
3. 矩陣分析：Remaining Thickness、Wear Percent、Provenance；逐線可分sheet／檔案，標籤與完整身份mapping保留。此格式不當同步格式。
4. 分析結果：TL History、Current Cycle Fit、Thresholds、Annual TL Detail、Annual Summary、Provenance。圖表與表格相同快照與完整資料；空白與N/A原因分開欄位。

使用真正XLSX writer，不把CSV改副檔名。純資料格的外部字串以文字處理，避免被Excel誤執行為公式；量測數值維持數值型別。匯入先驗schema／身份／month、再差異預覽，無法解析的行不能靜默略過後聲稱同步完成。

## 10. 驗收與驗證要求

- 真實多報表證明exact chainage去重及TL平均；不同方向同里程不混。以手算小樣本核對非重複點等權平均。
- 缺漏涵蓋兩類名單、部分覆蓋、無declared range、全月完全缺測TL。
- 同月最低批次、跨月不足30日、原cycle date／每月1日、重複來源冪等、編輯／刪除／撤回／重啟後可重建。
- 更換前後／平台／同月衝突採最終選定規則；年度slice不受未來更換干擾。
- 等權日期OLS用跨閏年資料；n=1、n=2、常數、上升、負斜率、幾何域不合法、SD n−2；最後擬合厚度pp/year。12→11mm應約7.3337400863pp，10→9約9.8666893259pp。
- 門檻包含精確1月1日、12月31日及跨年，交點日期／年份／count／匯出一致；避免ceil年份偏一年；100年界限、已實測達標、模型已過但未量測分開。
- 年度平均同TL等權，分開mm/pp分母；全部NA及無該類別不能畫零。來源／模式不相容不混。
- 保存／sync過期digest、競爭編輯、交易中斷及rollback；匯入xlsx重跑冪等，匯出再回匯同結果。
- 六頁及已確認圖表回饋、子表／矩陣預設收起、年份輸入、線色、交點、keyboard、空狀態與匯出可用。
- 大矩陣不在初次開頁全量載入；背景匯出可取消，UI仍可操作。目標資料量與效能預算由計畫以現有實際roster／history基準量測，不用草圖8筆代表正式效能。
- 舊wear tests與Exception Report/detector/export回歸通過；既有來源檔與metadata無靜默修改。

## 11. 工程選擇及下一步

同月更換／minimum衝突已依使用者決定採新週期優先。TSL未知色碼可用中性色，不阻擋核心功能。其餘工程選擇均在本文標示，供使用者最終審批時修訂：SD n−2、13.20精度與平台處理、無13.20採可比歷史並標示未知、observed範圍差異照算並提示、年份視窗與效能界限。

獨立builder check已完成，已回答問題補入本文；同月更換產品決策亦已確認。下一步交正式設計審批，再進入writing-plans及實作。尚未執行新模型產品測試，不以草圖驗證冒稱正式功能完成。

## 12. 獨立審閱紀錄

2026-11-11依brainstorming的builder-check-prompt執行一次獨立審閱。審閱提出三項：同月minimum與更換衝突、無13.20歷史的分析起點、不同observed範圍的回歸資格。

- 同月更換原為產品決策；使用者已明確選「新週期13.2 mm為優先」，第5節已更新為正式規則。
- 無13.20時用全部可比歷史並標示未知：工程提案已補第5節，待最終設計審批。
- coverage差異沿用已選最低批次平均、照算並明示限制，不新增未經確認的排除門檻：工程提案已補第4節，待最終設計審批。
- 其餘內容足以規劃；API、分頁、線色及效能實作細節由builder決定。此為設計審閱，不等於產品測試通過。


## 13. 使用者指定的實際參考檔（2026-11-11）

以下檔案已確認存在，作為後續parser／資料流／真報表驗收輸入，唯讀使用；本輪未重新產生報表或驗算內容。

| 用途 | 專案相對路徑 | 大小（bytes） |
|---|---|---:|
| DATAC原始輸入 | `00 Reference Document/Raw data/TML/TML_D1_260410.datac` | 7494585 |
| CSV原始輸入（9月） | `00 Reference Document/Raw data/TWL/20260907_TWL_UT.csv` | 117229324 |
| CSV原始輸入（6月） | `00 Reference Document/Raw data/TWL/20260630_TWL_UT.csv` | 116478369 |
| TWL Exception Report | `02 Output Document/TWL/20260907_TWL_UT_MAINLINE_CEN_TSW_Exception_Report.xlsx` | 21277441 |
| TKS Exception Report | `02 Output Document/TKS/20261105_TKL_DT_TKS_LHP_TKO_Exception_Report.xlsx` | 3421397 |


- DATAC／CSV參考檔用於既有原始資料匯入與Exception Report產生流程的回歸；Wear Calculator本次入口仍為Exception Report，不因此新增raw直入月度庫。
- TWL六月／九月CSV可用於不同量測月份的來源核對，但目前僅指定九月輸出報表；不得捏造六月已生成的報表或將CSV行當時間序列月份。
- TKS報表檔名含TKL／TKS，須核對報表內context、方向與branch身份，不以檔名直接合併到TKL主線。
- TWL與TKS報表用於驗證ChartData、context、TL mapping及圖表／匯出一致性；是否具備所有必要sheet／欄位待實作階段唯讀核對，不能僅因檔案存在宣稱通過。
- 不把reference raw data加入本次開發diff。AEL `20260822_AEL_UT_SHO_AWE.csv` 的非必要594376行新增已移除；保留原HEAD檔案，操作前另存工作區外備份。
