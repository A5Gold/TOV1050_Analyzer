# Stagger／Wire Calculator 測試回饋調查與修正設計

- 日期：2026-11-09
- Linear project：TOV1050_Analyzer
- Linear issue：[DAV-30](https://linear.app/david-chu/issue/DAV-30)
- 負責人：Codex 主代理、Stagger／Wear 兩名調查子代理
- 狀態：In Progress（使用者已批准設計，實作及驗證中）

## 需求與目的

### 使用者與流程

依使用者指定 TML datac、兩份 TWL CSV、TWL／TKS Exception Report 及 Stagger Calculation dashboard.png，核對測試回饋。使用者要求使用子代理。

### 商業規則與限制

- 每側 Pass = S >= 4B OR P <= Allowable；最終 Pass = AI Pass AND BI Pass。
- 負 Allowable 不得在比較視覺中誤作正值；計算與畫面須使用同一 signed 數值。
- 核對各線 metadata 已有 TL 區間與 wear 消費端之間的缺口，不從舊 unavailable 文件推斷現況。
- 不將 TKL/TKS 假裝 EAL；不靜默改 track、借用配置或猜測區間。
- 保留原始 metadata、raw／report／screenshot 及既有未提交修改。

## 現況盤點

- HEAD：d0786948b151820621d7c89a183185911bc1e82d，master。
- 既有未提交：AEL raw CSV、TWL 20260907 report、刪除的 Exception Generator 截圖、新 Stagger dashboard 截圖。
- 已讀 PRODUCT.md、DESIGN.md、calculation gap analysis、11/03／11/05／11/06 request 及 capability contract。
- 11/05 正式啟用 8 份 wide-v3 metadata，舊 capability contract 的 TL unavailable 記錄不能代表目前 enrichment 狀態；當時明確未擴大 wear scope。
- Code graph 已索引；使用 TOV1050_Analyzer project 查詢並核對磁碟現況。
- Linear MCP 已實際掛載，list_issues／save_issue 成功，建立 DAV-30。

## 設計

### 範圍

Stagger OR／AND 與 signed 圖表核對；Wire 路線／方向／區間／平均值／報表資料來源的 gap analysis；提出具體修正與驗收矩陣。

### 不在範圍

不修改來源資料、正式 metadata 或 DB；不打包／發布；不自動將 median ChartData 當作完整 raw 平均磨耗的驗證依據。

### 資料流與錯誤處理

由子代理分別核對 Stagger 前後端與 Wear parser／scope／TL resolver。主代理整合來源證據與測試，避免單純放寬 UP/DN 驗證後產生錯誤路線計算。

### 驗收標準

逐項回答使用者回饋；區分已確認根因與待驗證事項；提供各線 TL metadata／工程配置／方向／raw 來源缺口。修正設計必須涵蓋 OR 真值表、雙側 AND、負 Allowable、TKS DT、TWL UT、overlap／closure／missing TL、完整 raw 平均及 EAL/TML 回歸。

## 執行紀錄

### 實作

使用者已回覆 approve，核准具體設計；開始Stagger、Wire preflight／能力說明修正，三名子代理分工。實作計畫見 docs/plans/2026-11-09-stagger-wear-implementation.md。其他線完整wear計算所需的overlap歸屬、geometry、cycle scope已透過非同步問題請使用者補充；等待期間持續完成不依賴這些決策的修正。

使用者後續確認：overlap量測點同時計入每個命中TL；各線厚度13.2mm、radius6.6mm、area120mm²，沿用TOV640 EAL/TML。工程幾何與重疊歸屬不再是待決項；已詢問完整cycle是否依同路線／分支實際方向完整覆蓋。

三名子代理完成 Stagger、Wear consumer／metadata、真檔 raw/report 調查。尚未修改應用程式。使用 brainstorming 與 impeccable 技能整理設計及介面可理解性。

具體設計及逐項根因、各線盤點、替代方案、兩階段修正計畫與驗收矩陣見 [修正設計](2026-11-09-stagger-wear-design.md)。

### 測試與 debug

```text
$env:PYTHONDONTWRITEBYTECODE='1'
.\venv\Scripts\python.exe -m pytest -q -p no:cacheprovider backend/tests/test_stagger_formula.py backend/tests/test_stagger_service.py
# 14 passed in 1.80s

venv/Scripts/python.exe -m pytest backend/tests/test_wear_tl_scope.py backend/tests/test_wear_cycle_metadata.py backend/tests/test_wear_cycle_aggregation.py -q
# 292 passed in 4.34s

# frontend，僅本程序設定 NODE_USE_SYSTEM_CA=1
npm test -- --run src/views/__tests__/CalculationView.test.tsx src/views/__tests__/WearCalculatorView.test.tsx --maxWorkers=1
# CalculationView 6 passed；WearCalculatorView forks worker 啟動逾時，exit1。
# jsdom HTMLCanvasElement.getContext 未安裝 canvas 訊息亦出現。

npm test -- --run src/views/__tests__/WearCalculatorView.test.tsx --pool=threads --maxWorkers=1
# 8 passed / 4 failed，24.10s，exit1。
# 失敗項目：Line selector、各頁 guide、Cycle Date prefill、selected tab preview/error。
# 缺少 /Line/i、/Cycle Date/i label 等既有 UI/測試契約不一致；尚未修正或宣稱通過。
```

另直接呼叫 overall aggregator：pass/pass→pass、pass_short_circuit/pass→pass、pass/fail及fail/pass→fail、pass/n/a及n/a/pass→pass（缺陷）、n/a/n/a→n/a。

真檔唯讀驗證使用 openpyxl read_only/data_only 讀 _Metadata／前列、ZipFile XML 串流核對工作表列數，CSV 二進位逐行計數。兩 CSV 清洗前843623／837132筆；TWL report Summary160／ChartData83963；TKS Summary29／ChartData13088。

### 驗收結果

已逐項回答回饋並提供精確程式位置，已確認：單側 OR 正確、UI AND 與 abs 誤導、缺資料整體 Pass bug、其他線 TL 已存在但 wear consumer 未接、TKL/TKS 錯選 EAL 的驗證順序問題。指定 TWL report 為舊 enrichment，TKS 為新版；兩份 ChartData 均為 chainage median。尚未進行程式修正，不宣稱新線已支援或原始資料平均已通過。

## Linear 同步

- 最後同步：2026-11-09；DAV-30 已更新設計、根因、測試與下一步。
- Issue 狀態：In Progress。
- Next action：重用Exception Generator現有run/task來源，續接TOV1050 raw／wide TL計算；保留TOV640現行流程。
- 阻塞／需要決策：不再等待使用者定義cycle/session；geometry與overlap已確認。尚待實作的是wide consumer與完整raw入口，不能直接取消EAL/TML gate或以median還原raw平均。

## 相關檔案

- 新增本需求紀錄、2026-11-09-stagger-wear-design.md；應用程式、正式config、DB、raw及report未改。
- 相關程式：backend/app/core/calculation/stagger_service.py、frontend/src/views/CalculationView.tsx、frontend/src/views/WearCalculatorView.tsx、backend/app/api/endpoints/calculation.py、backend/app/core/tov1050_capabilities.py、backend/app/core/calculation/wear_cycle_types.py、wear_cycle_metadata.py、wear_cycle_aggregation.py、wear_tl_scope.py。
- Wear 子代理唯讀盤點暫存腳本：%TEMP%/tov1050_wear_audit_20261109.py；未產生或覆寫workbook。

## 核准後第一階段交付（2026-11-09）

### 使用者後續釐清session／cycle來源

使用者指出TOV1050已應提供Exception Generator相同的session/task，如U1/D1/U2/D2；TOV640 EAL/TML/LMC已正常運作。撤回「等待使用者重新定義完整cycle路段」作為阻塞。下一步由程式核對既有Generator的task／direction／branch選單與metadata來源，重用既有配置；保留TOV640現行流程。必須區分task(U1/D1)與程式session(Mainline/TKS/PL)及cycle覆蓋，不把術語差異當成使用者缺資料。

兩名子代理唯讀核實：Generator使用frontend/src/config/tov1050.ts的22筆TOV1050_RUN_PRESETS，來源00 Reference Document/TOV1050 Run List.xlsx；完整來源另有SIL兩筆，但現行catalog／正式metadata未支援，不擴大宣稱。

| 路線 | 現有Generator任務 |
| --- | --- |
| TWL／KTL／ISL | 各U1、D1 |
| TKL | Mainline U1／D1；TKS U2／D2 |
| AEL | U1–U3、D1–D3 |
| TCL | U1–U2、D1–D2 |
| DRL | Mainline U1；獨立PL |

Generator依線篩選preset並一次填line／track／section／taskNo／起迄站；欄位仍可編輯，預設任務不應被當成必須全部上傳的硬限制。現有wear_cycle_aggregation.py:320–345也明確將segment_missing排除於hard blockers，允許部分有效segment先計算／保存（其他驗證仍需通過）。所以先前以「需定義完整週期」阻擋接線是不正確的；真正工作是將run registry與wide raw adapter接上Wire。

下一階段設計：Python/TS共用既有22筆run資料，避免兩份清單漂移；新線獨立raw→wide adapter，精確保留closure、多active TL及source row identity。重用既有analysis完整raw snapshot／loader，避免median或同里程去重丟樣本。TOV640 EAL/TML/LMC保留既有EXPECTED_SEGMENTS／primary TL／保存契約。此釐清回合未修改程式與資料，不重跑未受影響的測試。

### 已完成實作

- stagger_service以ai、ib兩側all-pass聚合；一側缺資料或n/a不再整體Pass。
- CalculationView每側公式一OR公式二清楚分區、各自狀態；公式二直接signed數值比較，移除abs長條。n/a及缺側說明修正，Stagger指南同步。
- calculation.py在載入工程metadata前執行小表preflight，辨識真正line／branch／track與filename衝突。ChartData-only身分在segment／UP-DN驗證前檢查；parser傳filename。legacy wear/upload有指定line亦核對，LMC alias保留。
- Wire警告與指南說明TL已存在、consumer／完整cycle仍未接線、median≠raw；記錄全線13.2mm／6.6mm／120mm²。重疊規則明標其他線擴充將實作，EAL/TML現行primary解析不變。
- 既有Wire前端4失敗根因為fixture未上傳卻尋找upload後才出現的controls，以及舊指南按鈕名稱；修正fixture及正確互動選取，未降低日期／分頁隔離／保存驗證。

### 實際驗證

```text
venv/Scripts/python.exe -m pytest -q backend/tests/test_stagger_formula.py backend/tests/test_stagger_service.py
# 31 passed
venv/Scripts/python.exe -m pytest -q backend/tests/test_stagger_calculation_api.py backend/tests/test_stagger_reference.py backend/tests/test_stagger_measurements.py
# 11 passed in237.36s，含真實EAL報表
venv/Scripts/python.exe -m pytest backend/tests/test_wear_report_preflight.py backend/tests/test_calculation_api.py backend/tests/test_wear_records_api.py -q -k 'not real'
# 76 passed,8 deselected in16.54s

# frontend，程序限定NODE_USE_SYSTEM_CA=1
npm test -- --run src/views/__tests__/CalculationView.test.tsx src/components/Calculation/__tests__/StaggerAlgorithmDialog.test.tsx src/components/Calculation/__tests__/staggerExport.test.ts --pool=threads --maxWorkers=1
# 11 passed in44.35s
npm test -- --run src/views/__tests__/WearCalculatorView.test.tsx src/components/Calculation/__tests__/WearAlgorithmDialog.test.tsx --pool=threads --maxWorkers=1
# 首兩次14 passed（最新geometry/overlap決策版44.84s）
# 最後future規則文案修正後guide1 passed，view worker啟動逾時，155.95s，exit1。
npm test -- --run src/views/__tests__/WearCalculatorView.test.tsx --pool=threads --maxWorkers=1
# 單獨重驗最終版view：13 passed in27.95s，exit0；與guide合計14項全部通過。
npm run build
# TypeScript＋Vite成功，4134 modules，vite4m6s，exit0。
# 既有assert externalization、xlsx static/dynamic混用及大chunk warning保留。
git diff --check
# 通過；LF/CRLF通知不是whitespace錯誤。
```

真TKS報表以FastAPI TestClient呼叫wear line_group=EAL，HTTP422訊息包含actual TKL/TKS/DT與selected EAL，不再是measurement track must UP/DN。證據outputs/verification-2026-11-09/tks-api.json、tks-context.json；未進metadata計算或DB寫入。

真Vite畫面seeded Stagger store，1366px／600px無document水平溢出，已目視核對兩式狀態、OR、AND與負Allowable。desktop/narrow screenshot、Wear能力畫面及visual-check.json位於outputs/verification-2026-11-09；seed只驗證呈現，不作engine E2E證據。首次browser load30秒逾時，改DOMContentLoaded並等元件後完成。

### 剩餘事項與負責下一步

Stagger與Wire第一階段匯入保護已完成。其他線完整wear仍未開放；Codex依現有Generator run/task與已確認overlap／geometry，新增wide consumer／raw入口及coverage驗收，不需使用者重定義完整cycle。TKS目前僅提供median report，需其完整raw才能獨立核對逐樣本平均；TWL兩CSV已提供可用作raw驗證。

未提交／未打包。原有四項資料dirty變更保留。本輪程式檔：calculation.py、stagger_service.py、test_calculation_api.py、test_stagger_service.py、新test_wear_report_preflight.py；前端CalculationView、WearCalculatorView、StaggerAlgorithmDialog、WearAlgorithmDialog及對應view／Wear guide測試。另新增本request、design、implementation plan與驗收產物；正式metadata、raw、report、DB未改。

最終結果：修正後相關後端118項、前端25項全部通過，TypeScript/Vite build通過；Linear DAV-30維持In Progress追蹤其他線完整wear與週期規則。無測試仍在背景進行；本輪啟動的5189測試Vite將關閉。

## 2026-11-09 第二階段開發授權與具體範圍

使用者明確 approve and proceed development。沿既有核准設計實作獨立 TOV1050 raw CSV 入口；Python／TS 共用22筆任務設定，逐檔選任務並保留實際方向與分支。新線以 wide atoms 解析全部命中TL，使用原有清洗器的完整樣本；同里程不同source row保留，重複來源檔拒絕以免重算。多檔以未四捨五入統計量合併，按line／branch／track／TL分組。

預覽揭露清洗、無效wear、未命中TL、overlap及缺任務；缺任務不硬擋。保存以後端重建、digest與optimistic data version核對，另存TOV1050資料表，維持legacy workbench契約。新UI提供保存歷史與CSV匯出；既有EAL／TML／LMC報表／records／analytics保持原流程。median Excel必須補raw，不能冒充完整樣本。驗收：精確closure／overlap／多樣本／合併統計、metadata drift、digest/version、真TWL raw oracle、legacy回歸、UI與build。

Linear MCP已實際掛載，批准與next action已同步DAV-30。原始檔與正式DB不修改，測試隔離。

## 第二階段實作與驗收結果（2026-11-09）

已新增共用 `config/tov1050_runs.json`，22筆原有preset順序及欄位不變；Python coverage直接沿用，同時保留部分／自訂任務政策。TOV1050 raw engine直接使用wide atoms及端點closure，逐TL聯集避免相鄰atom共享端點重算；每個raw source row均保留，多active TL同時計入。跨檔以exact mean／M2／count合併，line／branch／track／TL為分組鍵；13.2mm／R6.6／120mm²沿既有wear函式。

API新增 `/api/calculation/wear/tov1050/preview`、`/save`、`/records`。原CSV沿既有TOV1050DataLoader清洗，來源SHA、metadata SHA及sheet／Excel row、量測身分digest、audit與每檔統計保存；拒絕重複raw檔、錯路線／方向／明確分支檔名、median Excel。保存重新讀原始上傳檔、重建計算及digest，檢查獨立data version，以BEGIN IMMEDIATE交易保存完整preview至 `tov1050_wear_cycles`及context-qualified唯一鍵；舊EAL/TML表及規則不改。

UI在Wear Analysis加入資料來源選項「TOV1050 · 完整 raw CSV」，逐檔選現有任務、量測日期及計算日期，顯示coverage、無效／未命中／overlap audit、preview/save、歷史與CSV匯出。TOV640仍為預設並保留EAL/TML/LMC；既有Records／Dashboard／Projection／RemainingLife仍處理TOV640，畫面明確提示範圍。指南同步兩套輸入及平均語意。

### 實際測試命令與結果

- `venv/Scripts/python.exe -m pytest -q backend/tests/test_tov1050_wear_api.py backend/tests/test_tov1050_wear.py backend/tests/test_tov1050_runs.py`：21 passed（7.68s）。包含真loader trim、overlap、samechainage、exact多檔統計、uploadorder digest、錯分支、duplicate source、metadata/raw drift、staleversion、atomic duplicate與partial save。
- `venv/Scripts/python.exe -m pytest -q backend/tests/test_wear_report_preflight.py backend/tests/test_calculation_api.py backend/tests/test_wear_records_api.py backend/tests/test_wear_cycle_aggregation.py backend/tests/test_wear_cycle_metadata.py -k 'not real'`：253 passed、8 deselected（25.89s）。先前一個命令誤列不存在的test_line_registry.py，該次沒有執行測試；修正後以上命令通過。
- `venv/Scripts/python.exe -m pytest -q backend/tests/test_stagger_formula.py backend/tests/test_stagger_service.py`：31 passed（2.93s）。本回合後端合計305 passed。
- frontend `npm test -- --run <test file> --pool=threads --maxWorkers=1`：Tov1050WearPanel5、tov1050Wear API2、既有WearCalculatorView13、WearAlgorithmDialog1，共21 passed。首輪混跑worker啟動逾時已單檔重跑通過。
- `npm exec -- tsc --noEmit`通過。`npm run build` TypeScript／Vite通過，4139 modules、2m28s；既有assert externalization、xlsx static/dynamic與largechunk warning保留。所有npm程序使用NODE_USE_SYSTEM_CA=1。
- `git diff --check`通過（LF／CRLF通知非whitespace錯誤）。

### 真檔與全context驗收

兩份TWL原CSV各22TL，engine per-TL atom聯集路徑與獨立provider.lookup／numpy oracle逐項比對count、exactmean、sampleSD，全數一致：20260907 cleaned838859／accepted838839／unmapped20／overlap16940；20260630 cleaned830792／accepted830772／unmapped20／overlap16509。來源SHA前後一致。證據 `outputs/verification-2026-11-09/tov1050-raw-oracle.json`。

20260907真檔FastAPI預覽200（34.68s）、重建保存200（42.48s）、歷史200；全部22TL比對oracle，歷史records與sources完整等於preview，version1／1cycle／22唯一鍵。缺D1仍可保存，未以missingtask硬擋。僅patch資料庫至TemporaryDirectory SQLite，未啟用正式DB；臨時DB已清除。證據 `tov1050-api-real.json`。

22preset對應16個context、8份metadata workbook均能讀取wide TL atoms且SHA驗證通過，包含TKL Mainline／TKS與DRL PL。read-only腳本／證據 `tov1050-context-smoke.py/json`。

### 使用步驟及界限

Wear Calculator → Analysis → 資料來源選TOV1050完整raw CSV → 加入原始CSV → 逐檔確認任務與日期 → 設定計算日期 → 預覽／審查audit → 保存。同TL若跨多個任務，請首次一起上傳；目前不支援向已保存同cycle/context/TL追加或覆寫，不能改日期規避duplicate。部分任務可先保存，後續不同TL/context仍按唯一鍵驗證。

TKS提供的檔案只有chainage-median Excel，不能還原完整raw平均；分支／方向／metadata已驗證，但仍無其原CSV可做獨立真raw平均驗收。全線geometry及overlap規則已實作，不再等待工程配置或使用者重定義cycle。

新線保存歷史與CSV匯出已完成；既有TOV640趨勢／預測工作台未擴成新線分析。原始metadata／raw／report與正式DB未改；使用者既有4項dirty保留。未commit／push／portable重新打包，既有已安裝Electron portable不會因source修改自動更新。

### 最終視覺及變更清單

Production build頁面以Playwright fixture驗證1366／600／390px，document水平無溢出、無pageerror；partial coverage、未命中TL、overlap及保存後partial history可見。fixture僅驗證UI，不代替上述真raw工程驗收。證據 `tov1050-visual.json`、`tov1050-wear-1366.png`、`tov1050-wear-600.png`、`tov1050-wear-390.png`、`tov1050-wear-saved.png`及可重現腳本。首次開發Vite冷載入未在120秒內出現導覽按鈕，改正式production preview後流程完整通過；此逾時不作工程測試失敗或已解釋的應用錯誤宣稱。

本階段修改／新增程式：backend/app/api/endpoints/tov1050_wear.py、app/core/calculation/tov1050_wear.py與tov1050_wear_repository.py、app/core/tov1050_runs.py、app/core/line_registry.py、app/main.py；backend/tests/test_tov1050_runs.py、test_tov1050_wear.py、test_tov1050_wear_api.py。frontend新增api/tov1050Wear.ts與測試、Calculation/Tov1050WearPanel.tsx與測試；修改config/tov1050.ts、WearCalculatorView.tsx、WearAlgorithmDialog.tsx及其測試；新增config/tov1050_runs.json。第一階段Stagger／preflight修改及既有使用者dirty均保留，git status尚未提交。需求／設計／計畫及outputs驗收證據已更新。

後續使用者驗收：使用新的開發／建置版本，依上列入口測試實際工作資料；若要驗證指定TKS報表所對應的完整樣本平均，需要其原始CSV。Portable發佈未包含於本次source開發，已安裝portable仍須另行打包更新。工程規則不再有待使用者提供的前置阻塞。

Linear DAV-30已同步全部實作與驗證，狀態設為In Review；next action為使用者新版本驗收（TKS獨立平均需原CSV），不是等待補工程規則。

最終說明文案納入後再次 `npm exec -- tsc --noEmit` 通過，`npm run build` 通過（4154 modules、1m41s，既有warnings同前）。本輪測試用5189 dev及5190 production preview已關閉；無測試仍在背景執行。
