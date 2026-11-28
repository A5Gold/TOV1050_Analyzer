# History Compare 與 Database 匯入測試回饋

- 日期：2026-11-27
- Linear project：TOV1050_Analyzer
- 負責人：Codex
- 狀態：實作及隔離資料驗證完成，待使用者在 TOV1050 Electron 進行操作驗收

## 需求與目的

使用者確認 TOV1050 也出現三項 History 操作問題及主清單匯入錯誤。參考資料位於 01 Screenshot 與 02 Output Document/Database。

## 現況盤點

HistoryCompareView 卸載時會清除元件內草稿。表格自行管理欄位可見性，篩選器與表格各自讀取 ACTION。DatabaseRecordView 以首列推導整份清單的儲存條件，後端使用單一方向及分支驗證。

八份來源 workbook 共 3,041 筆。所有主清單都有 Station Start 與 Last Updated 欄標題。ISL 9 筆與 KTL 34 筆 Station Start/Station End 儲存格為公式，公式快取值完整。EAL 的 Station Start 167 筆、Station End 173 筆為空白。TML 的兩欄均完整。Last Updated 在 AEL 1、ISL 9、KTL 34、TCL 1、TKL 23、TWL 33 筆資料中空白。EAL 與 TML 的 Last Updated 均有值且不是公式。ISL、KTL、TKL、TWL 含 Sheet1 及 TL Boundaries 輔助工作表。TKL 主清單位於第三張工作表。

逐路線檢查：

- AEL：1 筆。Track、Session、Section、Station Start、Station End、Last Updated 空白；Line 儲存格 `LAR AEL UT` 含路線與方向。需手動補值的只有來源實際有記錄的欄位，勿複製推測資料。
- ISL：9 筆。Station Start/End 是有快取計算值的 Excel 公式；Last Updated 9 筆空白。另有空白 Sheet1 和 TL Boundaries 輔助工作表。
- KTL：34 筆。Station Start/End 是有快取計算值的 Excel 公式；Last Updated 34 筆空白。表格尾端另有空白標題欄，並含空白 Sheet1 和 TL Boundaries 輔助工作表。
- TCL：1 筆。Session、Section、Station Start、Station End、Level、Last Updated 空白；Track=UT。Level 是資料庫新列的必填值，目前匯入沿既有規則預設 L3 並顯示提示，請人工確認來源應有的等級。
- TKL：23 筆。Last Updated 23 筆空白。主清單位於第三張工作表；另有空白 Sheet1、TL Boundaries。資料中有 TKL 與舊別名 TKS 列，後者 Section=TKS、Session=Mainline。
- TWL：33 筆。Last Updated 33 筆空白。另有空白 Sheet1、TL Boundaries 輔助工作表。
- EAL：1,925 筆。Station Start 167 筆、Station End 173 筆空白；Last Updated 全部有值且為一般儲存格。資料混有 UP、DN、DT、S1 及 LMC、LOW、Mainline、RAC 分區。
- TML：1,015 筆。Station Start、Station End、Last Updated 都有值且不是公式；Track 含 UP、DN 兩種方向。

Last Updated 空白本身不表示 Excel 需要補造日期。ISL/KTL 公式目前均有快取值。額外工作表不含主清單欄位；新版匯入器會略過它們並尋找正確主清單，毋須刪除。

原匯入程式只讀第一張工作表，並以首列推導全表路線與方向。EAL 含多個分支、方向及 S1，TML 同時含 UP/DN，會觸發原本單報表批次驗證的 422。公式快取值與額外工作表不是這兩個 422 的直接原因。

## 設計與驗收標準

- 每個比較分頁在檢視圖表、切換分頁與離開模組後保留欄位選擇、人工草稿和一年查核建議。Save Edit、Discard、Save to DB 保留各自語意。
- Pending 篩選依當下畫面顯示的有效 ACTION，涵蓋空值預設與暫存覆寫。
- 逐列辨識 Excel 的路線、分支、方向、日期及例外 ID，整批驗證及寫入暫存資料庫。保留既有單一報表儲存契約，辨識空白範本，無法解析時指明來源列。
- 用八份來源檔測試匯入及重試。原始 workbook 與使用者資料庫只供讀取。

## 執行紀錄與 Linear 同步

Linear issue：[DAV-50](https://linear.app/david-chu/issue/DAV-50/修復-tov1050-history-compare-草稿欄位與-pending-篩選以及-database-主清單匯入)，目前 In Progress，待桌面操作驗收。

- History Compare：把暫存編輯、一年查核建議、選取狀態及欄位可見性移到各比較分頁 session。Pending 篩選先套用暫存 ACTION，並保留 review proposal 的待審核狀態。
- Database：加入主清單工作表偵測、Excel 日期處理、逐列路線／分支／方向／日期／ID 驗證、列號錯誤資訊及交易匯入。原單一範圍匯入驗證保留。空白 Level 新增資料時沿用原匯入 L3 預設並在 UI 明示。缺少建立必要欄位會拒絕整批，避免部分寫入。
- 真檔解析：AEL 1、ISL 9、KTL 34、TCL 1、TKL 23、TWL 33、EAL 1,925、TML 1,015 列均成功解析，合共 3,041 列。
- 隔離 SQLite API 匯入：八檔首次匯入全數成功，3,041 列建立，錯誤 0。再次匯入全數成功，無重複鍵。EAL/TML 因 Last Updated 未變更而略過既有版本。
- 測試：`backend/tests/test_master_list_import.py`、`backend/tests/test_import_excel_update.py`、`backend/tests/test_dual_system_database.py` 共 49 passed。HistoryCompareView 16 passed，ComparisonFilterPanel/ComparisonDataGrid 12 passed，DatabaseRecordView 6 passed。`npx tsc --noEmit` 通過。前端 vitest 有既有 React act 警告及刻意模擬的 Backend unavailable 訊息。
- 資料與限制：真實來源 workbook 與正式使用者資料庫均未修改。使用者表示會手動整理來源 Excel。之後請以 Electron 桌面流程重新匯入並操作 History Compare 完成驗收。

## 更新版 Excel 複驗（2026-11-27）

以上 3,041 筆為原批次。本次驗收更新版的首次匯入、既有紀錄合併、時間戳保護及資料涵蓋範圍。以 `frontend/node_modules/.bin/esbuild.cmd frontend/src/utils/readMasterList.ts --bundle --platform=node --format=cjs` 打包前端實際解析器，經 `node -` 讀取八份 Excel，再以 `venv/Scripts/python.exe -` 執行 FastAPI TestClient，呼叫 `POST /api/database/repeated-records/import` 並查核暫存 SQLite。驗證的是目前工作區版本，桌面安裝版本尚待操作驗收。

| 路線 | 首次建立 | 重匯更新 | 重匯略過 |
|---|---:|---:|---:|
| AEL | 1 | 1 | 0 |
| ISL | 9 | 9 | 0 |
| KTL | 34 | 34 | 0 |
| TCL | 1 | 1 | 0 |
| TKL | 23 | 23 | 0 |
| TWL | 33 | 33 | 0 |
| EAL | 1,014 | 0 | 1,014 |
| TML | 276 | 0 | 276 |
| 合計 | 1,391 | 101 | 1,290 |

- 八份首次與再次匯入皆回應 HTTP 200，錯誤及預設 Level 均為 0，重匯後 SQLite 仍為 1,391 筆。八份均只有主清單工作表，Station Start、Station End 與 Level 有值，未發現 Excel 儲存格錯誤或公式。EAL/TML 沒有 Session 欄，匯入器依 Section 正規化，EAL 的 LMC、LOW、RAC 與 Mainline 資料均已寫入。
- AEL、ISL、KTL、TCL、TKL、TWL 共 101 筆 `Last Updated` 為文字 `01/11/2026  12:00:00 AM`，後端時間戳解析失敗。暫存資料庫先更新 `ACTION` 並保留較新的資料庫時間，再匯入原值，101 筆 `ACTION` 全被覆蓋。以合法格式 `2026/11/01 00:00:00` 作為測試時間重新驗證，101 筆全數略過且 `ACTION` 保留。測試時間僅用於驗證格式與保護機制。
- EAL 由 1,925 減為 1,014 筆，TML 由 1,015 減為 276 筆，共少 1,650 筆。正式上傳前需確認本次涵蓋範圍。現有匯入採新增／合併，檔案缺少的既有資料列不會被刪除。
- 下一步：資料提供者確認 EAL/TML 筆數範圍，並依來源核實六份檔案的 Last Updated，以 Excel 日期時間值或 `YYYY/MM/DD HH:mm:ss` 文字保存。之後用含修正匯入器的 Electron 版本驗收。原始 Excel 與正式資料庫未被修改。

## Last Updated 修正（2026-11-27）

使用者授權以本次修正時間更新 AEL、ISL、KTL、TCL、TKL、TWL 的 101 筆 `Last Updated`。使用同一個香港時間，以匯入器支援的 `YYYY/MM/DD HH:mm:ss` 文字保存。先備份原檔，驗收時比對其他儲存格與檔案內容，並用暫存 SQLite 驗證首次匯入及版本較舊、較新的合併行為。

- 已在 Database 目錄原地更新六份檔案。香港時間為 `2026/11/27 15:40:37`。用 Artifact Tool 產生並預覽修正值，再保留來源工作簿結構，只更新 AK 欄指定的 101 個儲存格。比對 ZIP 內容及實際前端解析結果，其他欄位與內部檔案內容一致，EAL/TML 的 SHA-256 亦相符。六份原檔備份位於本次稽核暫存目錄的 `last-updated-backup`。
- 使用 `node -` 呼叫現有 `readMasterList`，再用 `venv/Scripts/python.exe -` 經 FastAPI TestClient 與暫存 SQLite 驗證。八份首次匯入建立 1,391 筆。六份修正檔對較舊資料更新 101 筆，對較新的資料略過 101 筆，總筆數維持 1,391。正式資料庫未寫入。

### EAL／TML 筆數對照

使用前一次驗收保存的逐筆 JSON，以資料庫識別鍵（例外 ID、路線、方向、分支、量測日期）比對。EAL 保留 1,014 筆，移除 911 筆，保留日期 2025-11-06 至 2026-10-12。TML 保留 276 筆，移除 739 筆，保留日期 2025-11-05 至 2026-09-13。沒有新增識別鍵或重複鍵。兩份檔案都保留舊資料中 `Run Date >= 2025-11-01` 的每一筆。此筆數符合該日期範圍，若目標是全歷史資料，仍缺較早的 1,650 筆。

保留列中，EAL 有 216 筆、TML 有 34 筆 `ACTION` 與前版不同，對應 `Last Updated` 全部沿用前版。將更新檔重匯已存在紀錄的隔離資料庫，EAL 1,014 筆與 TML 276 筆全被版本檢查略過。若要將修改過的 `ACTION` 合併至既有資料庫，下一步是確認這 250 筆變更後更新其時間戳，再用含新版匯入器的 Electron 驗收。此次 EAL/TML 檢查僅比對資料。

## EAL／TML 時間戳更新與 ACTION 合併

依使用者指示，備份工作簿並更新 EAL／TML 1,290 筆 `Last Updated`，使用同一香港時間。資料庫合併範圍為逐筆對照確認的 250 筆 ACTION，先確認實際資料庫、逐筆比對現有值及版本並備份。驗收時確認其他欄位與未列入合併的紀錄一致。

- 已將 EAL 1,014 筆、TML 276 筆時間戳原地更新為 `2026/11/27 15:50:30` 香港時間，並備份原檔。以 `node -` 呼叫實際前端解析器，讀回並比對所有欄位，確認僅 `Last Updated` 的 1,290 個值改變。TML 沿用原欄寬，窄欄可能截斷顯示，完整時間值可讀取。
- 使用 `venv/Scripts/python.exe -`、FastAPI TestClient 與暫存 SQLite，以前版 2,940 筆資料驗證合併。只提交識別鍵、`ACTION` 與版本時間戳，成功更新 EAL 216 筆、TML 34 筆。逐筆比對確認無新增或刪除，其他欄位與未列入合併的紀錄一致。
- 實際資料庫合併待確認目標。預設 `%APPDATA%/TOV1050_Analyzer/data/analysis.db` 只有 9 筆 EAL、0 筆 TML，250 筆候選皆無匹配識別鍵。工作區兩份 portable 資料庫無例外主清單資料。各既有資料庫只讀檢查，尚未套用合併。下一步由使用者提供現用 `analysis.db` 路徑，或確認是否要在預設庫新增缺少的紀錄。

後續使用者已授權使用原型實資料。再次唯讀查核預設開發庫，EAL 216 筆及 TML 34 筆候選全數存在，ACTION 與更新版 Excel 逐筆相同。此輪無需重匯。
