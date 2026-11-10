# Wire網路中斷及模組直接開啟工作台

- 日期：2026-11-09
- Linear project：TOV1050_Analyzer
- Linear issue：DAV-31（既有回饋延伸）
- 負責人：Codex主代理、report_backend及wire_ui子代理
- 狀態：In Review；已完成實作及驗收，待使用者驗收source版本

## 需求與目的

使用者實測EAL全部報表約五分鐘後Network Error，Electron console為5174/api/calculation/wear ERR_EMPTY_RESPONSE。移除Wire頂部指定的系統／幾何／分支長提示。Generator及History Compare進入即顯示左側Input Configuration與右側未分析結果骨架，移除需按Start New Analysis的中介畫面。History Compare移除Optional Custom File Naming的Task Number/Station Start/Station End輸入。

## 商業規則與限制

保持每里程代表值統計、metadata解析、coverage區間、digest/version、原子保存與多分頁隔離。Task Code重複合法，EAL D1–D3 Track=DT。原始來源、metadata與正式DB不變。保留既有未提交變更；不在本次自動打包portable。

## 現況盤點

- 已查看使用者Wear Calculation (Network error).png，確認實際Electron錯誤提示。
- frontend/vite.config.ts設定proxy timeout及proxyTimeout各300000ms，正好五分鐘。
- client.ts開發模式使用/api透過Vite proxy；axios client無全域timeout。先前全12驗收以FastAPI TestClient繞過Vite，preview/save合計957秒，不能證明實際HTTP能跨過proxy五分鐘限制。
- backend子代理調查同步CPU工作、proxy與backend lifecycle；UI子代理調查session/store及既有結果shell。
- Linear MCP本工作階段實際掛載，已讀DAV-31；同步狀態待下一節更新。

## 設計

### 方案與取捨

1. 推薦：沿用既有JobManager及前端輪詢機制。上傳建立背景工作，HTTP短回應，worker執行完整解析；UI顯示階段／狀態、支援取消與重試查詢同一job。預覽、重建保存及未保存資料匯出均避免長HTTP等待，兩系統一致。
2. 僅延長Vite timeout：變更少，但仍長時間無回應、後端event loop阻塞，資料量增加仍會再次觸頂，不推薦作正式修正。
3. 僅優化解析／快取：可另降低時間，但不能作網路可靠性保證，亦增加cache invalidation風險，本輪不擴大。

### 推薦具體設計

- 既有JobManager已提供bounded worker、session ownership、TTL、cancel與artifact。Wire使用獨立kind，避免套入analysis特殊revision分支；沿用容量限制與錯誤回應。
- TOV640/TOV1050 preview/save及重讀來源的export改以背景job提交，短請求輪詢及下載結果；已保存Excel可同adapter背景產檔，保留舊同步API相容。
- 保存worker仍重新讀取來源，檢查preview_digest、metadata與expected_data_version並原子寫入。取消在提交交易前檢查，已提交結果不可宣稱撤銷。關頁/reset使晚回應失效，不重複建立job；輪詢失敗顯示可重試查詢，不盲目重送保存。
- 不承諾虛構百分比：提供實際queued/running及可可靠取得的處理階段／檔案進度；後端事件迴圈保持健康查詢可回應。
- Generator/History的store新增冪等ensure session，mount及最後頁關閉/reset後保持一個可操作空頁；StrictMode不重複，不自動送API。已有結果／分頁原樣保留。
- Generator改常駐左Input Configuration與右結果shell；History沿用既有左欄。未分析時靜態skeleton且aria-busy=false；真運行顯示既有TaskLoadingState；完成零結果不得誤顯示未分析。
- desktop左欄320–360px、窄螢幕上下排列；保留既有MUI/Plotly、鍵盤焦點及cancel/retry。
- 移除WearCalculatorView指定整塊長提示，保留真正錯誤與TL coverage提示，幾何規則仍可在Method guide查閱。
- History只移除自訂命名輸入及舊隱藏值對匯出／grid的覆寫；用來源result metadata及既有檔名解析命名，不變比較演算法。

### 不在範圍

不重寫解析器、不採新統計或metadata fallback、不變原始資料、不全面改預測模組、不自動打包portable。

### 證據邊界與驗收路徑

300000ms代理設定與截圖時序吻合，尚未重現使用者當時socket/error log，不能聲稱排除所有backend process退出因素。實作後需啟動隔離DB backend及實際Vite代理，以12份原始EAL經HTTP完成job提交/輪詢/保存/Excel，核對136TL/7contexts及來源SHA；另以可控長作業超過300秒驗證連線不須長等待及健康查詢可用。前輪TestClient不替代此次實際HTTP驗收。

設計自審：需求已逐項映射；idle／working／完成零結果明確區分；保存仍以digest/version/交易保護；不額外移除未指定的欄位或驗證。此設計後續已獲使用者approve，實作驗收見下方最終結果。

## 驗收標準

1. EAL12報表由實際HTTP/Vite或Electron路徑完成分析，不在300秒連線中斷；結果136TL/7contexts與既有oracle一致；健康查詢及其他模組保持可用。
2. Wire指定長提示移除，來源選擇及錯誤驗證保留。
3. Generator/History Compare在空store及React StrictMode均只建立一個預設工作session，直接顯示左側設定與右側未分析骨架；切模組保留原有結果，不自動執行分析；新增／關閉分頁不產生重複session。
4. History Compare不顯示三項自訂命名欄位，分析／比較／匯出沿用合法預設命名及檔案provenance。
5. 針對timeout/job與session lifecycle執行必要測試、TypeScript/build及桌面／窄螢幕視覺驗證；記錄實際命令。

## 執行紀錄

已讀brainstorming與impeccable技能、PRODUCT.md/DESIGN.md、request template；graph查詢找到兩個view及相關路徑。已檢查git status/log並保留原有dirty changes。只有需求文件修改，尚未應用程式實作或宣稱新回饋驗收通過。

## Linear同步

- 本工作階段實際掛載Linear MCP，DAV-31已更新In Progress。
- Next action：完成根因證據及設計，使用者確認後實作與實際HTTP驗收。

## 相關檔案

frontend/vite.config.ts、frontend/src/api/client.ts、ExceptionGeneratorView.tsx、HistoryCompareView.tsx、WearCalculatorView.tsx；後端相關範圍由子代理核實後補齊。


### 子代理調查完成

report_backend核實Vite兩項300000ms限制、同步解析阻塞event loop與既有jobs適配；wire_ui核實兩個view/session/store與命名依賴。兩者均唯讀，未改應用程式或執行功能測試。尚待設計批准，下一步由Codex實作並跑上述驗收。


## 核准與實作計畫

使用者已approve本次設計。writing-plans技能不在可用清單，本機skills目錄亦無該技能；依已核准設計記錄具體實作計畫於docs/plans/2026-11-09-wire-network-startup-implementation.md，不再次要求批准。


## 核准後執行紀錄

- 設計文件單獨提交ebe9f69；其餘既有dirty edits及使用者資料均保留，沒有功能commit/push/portable打包。
- 三路實作：report_backend負責wear_jobs/worker及測試；wire_jobs_frontend負責Wire API/job狀態與取消重試；wire_ui負責Generator/History及session/store。
- 後端新增POST /api/calculation/wear/jobs短提交（202），fields system/operation/client_session_id加原fields/files；同prefix status/result/cancel/download以client_session_id核對owner。兩系統preview/save/export/export_saved均接入；structured error_status/error_detail還原原HTTP診斷。
- save仍重讀來源，wear_publish排序取消與commit；上下文per-file進度，原同步API相容。

```powershell
$env:PYTHONDONTWRITEBYTECODE='1'
./venv/Scripts/python.exe -m pytest -q backend/tests/test_wear_jobs.py backend/tests/test_background_analysis_jobs.py backend/tests/test_history_compare_jobs.py backend/tests/test_calculation_api.py backend/tests/test_tov1050_wear_api.py backend/tests/test_wear_records_api.py -k 'not real'
# 126 passed, 8 deselected；30.46s，正常退出無dangling worker。
```

覆蓋owner/health/status、容量、queued/running取消、TTL410、commit前取消不寫、commit後取消仍ready、原診斷保留、8種dispatch、來源snapshot清理，以及真TOV1050 fixture preview→digest409不寫DB→save→version409→Excel下載。

實際HTTP驗收腳本outputs/verification-2026-11-09/wire-network-http.py及隔離server harness已建立：long階段跑310秒可控工作，eal階段將完整12來源經Vite提交preview/save/export、health採樣與前輪136TL/7contexts數值比對。腳本需DB_PATH隔離，不接正式DB。


### 目前驗證進度

- `venv/Scripts/python.exe -u outputs/verification-2026-11-09/wire-network-http.py long`：實際Vite5192→Uvicorn8000，310秒工作成功，terminal elapsed311.016s；submit/poll/health都是短HTTP，max health0.453s。Vite300000ms限制未調高。證據wire-network-http-long.json。此輪RSS採樣為venv launcher而非子process，不用它宣稱backend記憶體；eal輪已改由Uvicorn log取得真worker PID採樣。
- `node outputs/verification-2026-11-09/wire-network-visual.cjs`：Generator/History/Wire各1366/600/390px共9組通過，無水平溢出、無pageerror、冷啟無分析POST；新增分頁/切模組輸入保留、History移除三欄及idle aria-busy=false均驗證。已目視桌面Generator及390px History。最初腳本誤用File Path label（應為Data File Path）及第一輪server已停後導覽失敗，修正定位/與新服務重跑後通過，非產品assertion失敗。
- UI focused：Generator12（32.99s）、History14、Analysis store2，共28pass。命令cwd frontend，NODE_USE_SYSTEM_CA=1；`npm test -- --run src/views/__tests__/ExceptionGeneratorView.test.tsx src/views/__tests__/HistoryCompareView.test.tsx src/store/__tests__/useAnalysisStore.test.ts --pool=threads --maxWorkers=1`，Generator最後單檔完整重跑12pass。首輪常駐配置使error顯示重複已修，既有多步run測試5s逾時調15s且斷言保留；MUI Tabs act提示保留。
- 真12份EAL HTTP提交202只0.469s，背景解析進行中；結果數值/保存/Excel/來源SHA待完成後補錄。
- 唯讀交叉審閱確認preview解析不持manager lock；save commit publish為維持取消排序需短持鎖，若外部SQLite writer佔用可能等待既有30s busy timeout。未見此輪隔離DB競爭。

- `npm run build`已成功，4157 modules、3m30s；保留既有assert browser externalization、xlsx static/dynamic及大chunk warnings。
- Wire controller/window owner修正：每個視窗nonce＋分頁穩定owner，防平行視窗tab-1碰撞；cancel terminal狀態不被舊poll覆蓋。ready download或三次查詢失敗保留原job供重試，不重送save。未知submit結果提示先查Records。
- `npm test -- --run src/api/__tests__/wireJobs.test.ts src/store/__tests__/useWearStore.test.ts src/components/Calculation/__tests__/WireJobStatus.test.tsx --pool=forks --maxWorkers=1 --testTimeout=20000`：27 passed（9/17/1），66.40s。其他Wire focused最終值及中途worker啟動逾時／interrupt保留於wire-jobs-frontend-verification.json，待Panel整命令與最終tsc補齊。
- 視覺腳本擴充最後關閉Generator/History、Reset All各保持一個可用session，完整重跑退出0。Generator自訂命名欄保留（使用者只要求History移除）。
- TOV640 Records既有歷史矩陣Excel直接browser XLSX，沒有長backend request，沿用原行為；cycle Excel與TOV1050 Records export經背景adapter。

- Wire最終各檔68項全部有通過結果（job9/store17/status1/View15/API mapping12/TOV1050API3/Panel8/Records3）；最終`npm exec -- tsc --noEmit`退出0，Panel以`--pool=forks --maxWorkers=1 --testTimeout=20000`完整單檔8passed/exit0/32.18s。各次命令與曾失敗的舊owner/Alert預期、429診斷及store guard修正、worker timeout/interrupt詳wire-jobs-frontend-verification.json。
- 最終`git diff --check`退出0，兩處History新增trailing whitespace已去除，只有既有LF/CRLF提示。
- 真EAL preview job最終ready elapsed501.641s，136TL/7contexts，與先前全12baseline逐TL avg/SD/wear%完全相同；save背景工作已短提交，完整重讀來源進行中。

- 最後目視窄螢幕捲動發現Generator sticky標題遮住部分表單，僅改為xs/static、lg/sticky；同9組畫面及分析按鈕/結果可捲動到達、最後關頁/reset全流程再跑退出0，額外actions/results-390截圖保存。此為低風險responsive樣式修正，不更動session或API。
- nonce/取消時序定稿後第二次build成功（4157modules、2m3s）；上述responsive最終樣式另觸發最後build，結果待補。


## 最終驗收與交付

本次核准範圍完成，Linear DAV-31轉In Review。Next action：使用者重新啟動source開發版，驗收Wire背景進度／取消／查詢重試、Generator/History直接工作台及History來源metadata命名。Portable打包不在本次範圍；現有安裝版不會自動更新。

### 真實HTTP結果

```powershell
venv/Scripts/python.exe -u outputs/verification-2026-11-09/wire-network-http.py long
# exit0；310秒控制工作ready，max health0.453s。
venv/Scripts/python.exe -u outputs/verification-2026-11-09/wire-network-http.py eal
# exit0；12份真EAL，preview/save/export_saved均ready；各submit202。
```

| 操作 | HTTP提交時間 | 背景完成時間 |
|---|---:|---:|
| EAL全12預覽 | 0.469s | 501.641s |
| EAL全12重建保存 | 0.515s | 506.125s |
| 已保存Excel | 0.016s | 0.265s |

- 真實傳輸路徑為Vite5192→Uvicorn8000，Vite300000ms限制保持原值；每個提交／輪詢／結果／下載均短HTTP，沒有長socket跨300秒等待。
- Preview逐TL平均/SD/wear%與前輪獨立驗收baseline完全一致；saved共136筆，business key集合與preview完全一致，7個contexts的四coverage欄位一致；Excel137筆Records列／8筆Coverage列（含header）及四欄逐值一致。
- 12份來源SHA前後完全相同，正式DB/metadata/來源不變。隔離DB僅保留在outputs/verification-2026-11-09/wire-network-isolated-eal-7f84bde51d504eb5a46b7f99a15cbb89.db供查核，不供正式啟動使用。
- 真EAL max health0.813s，max poll16.828s（當時build/Vitest/browser並行，仍在30秒短請求期限內），真Uvicorn worker採樣RSS peak395.73MiB。未見backend退出／OOM證據。
- HTTP evidence：wire-network-http-long.json、wire-network-http-eal.json；Excel：wire-network-eal-all.xlsx；backend/Vite logs同wire-network-*前綴。Vite logs早期ECONNREFUSED為server尚未啟動期間的readiness retry，作業期間無300秒空回應。
- 所有本次HTTP測試server/worker/Vite已停止，8000/5192無listener；HTTP runner停止自有process tree，未停止使用者其他服務。

### 最終前端與視覺

- 最新完整build：`NODE_USE_SYSTEM_CA=1 npm run build`成功，4141 modules、2m36s，含最後窄螢幕static header樣式。保留既有assert/xlsx/bundle warnings。
- 最終功能測試：後端126 passed/8 deselected；前端Wire68＋Generator/History/Analysis store28，共96項各檔最終通過。中途失敗與修正及精確命令均保留，不把中斷命令算成整命令通過。
- 最終`node outputs/verification-2026-11-09/wire-network-visual.cjs`退出0，9組畫面無水平溢出/無pageerror/無冷啟analysis POST。另驗證390px可捲動到Start Analysis及結果、冷啟/切模組/新增分頁/最後close/reset；已目視修正後截圖。
- `git diff --check`最終確認退出0，僅換行提示。

### 相關檔案與保留狀態

- 後端：api/endpoints/wear_jobs.py、core/wear_job_context.py、background_jobs.py、calculation.py、wear_records.py、tov1050_wear.py、main.py、test_wear_jobs.py。
- Wire：api/wireJobs.ts、client.ts、tov1050Wear.ts、useWearStore.ts、types/api.ts、WireJobStatus、WearCalculatorView、Tov1050WearPanel、Tov1050WearRecordsPanel及相關API/store/status/view測試。
- 直接工作台：useAnalysisStore、ExceptionGeneratorView、HistoryCompareView、AnalysisWorkspaceSkeleton及三份相關測試。
- 文件：本request、docs/plans/2026-11-09-wire-network-startup-implementation.md；驗收腳本/JSON/log/XLSX/PNG均在outputs/verification-2026-11-09。
- 本次僅設計文件提交ebe9f69；功能未commit/push/portable打包。原先Stagger/Wire dirty修改與使用者來源變更全部保留。
- 沒有未完成的本次功能工作；分析速度本輪沒有專門優化，12份真EAL仍約8–9分鐘／每次完整重建，介面持續顯示真實階段。既有單worker/最多兩active、TTL與同cycle/TL重複保存保護保留。
- 若外部SQLite writer長時間佔用DB，commit publish可等既有30秒busy timeout，期間status可能較慢；前端會保留同job重試，不自動重送保存。此輪隔離DB驗收沒有該競爭。
