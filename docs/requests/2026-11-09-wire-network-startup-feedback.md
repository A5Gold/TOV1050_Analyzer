# Wire網路中斷及模組直接開啟工作台

- 日期：2026-11-09
- Linear project：TOV1050_Analyzer
- Linear issue：DAV-31（既有回饋延伸）
- 負責人：Codex主代理、report_backend及wire_ui子代理
- 狀態：In Progress；使用者已approve設計，開始實作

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

設計自審：需求已逐項映射；idle／working／完成零結果明確區分；保存仍以digest/version/交易保護；不額外移除未指定的欄位或驗證。應用程式尚未實作，等待使用者確認本設計。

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
