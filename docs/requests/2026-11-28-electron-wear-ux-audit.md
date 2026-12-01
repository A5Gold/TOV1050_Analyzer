# Electron 操作稽核與 Wear Calculator 批次工作台改善

- 日期：2026-11-28
- Linear project：TOV1050_Analyzer
- Linear issue：[DAV-33](https://linear.app/david-chu/issue/DAV-33)
- 狀態：In Review

## 需求與目的

接續 Wear Calculator 第一階段回饋，在 Electron 執行實際報表預覽、跨模組切換與保存，檢查共用導航、批次操作、顯示及鍵盤使用。主要使用者為維護分析員，需在同一個工作階段追蹤不同線路或週期的平行批次。

## 現況與設計

- 沿用 PRODUCT.md 與 DESIGN.md 的 MUI 操作介面及線路色碼。批次工作台是本輪實作範圍，共用介面作檢查。
- 優先修正可重現的操作與顯示問題。穩定分頁順序、讓輸入與保存狀態容易核對、讓圖表標題跟隨顯示單位。
- SQLite 交易、preview digest、revision、計算及資料分類沿用既有後端契約。真正的保存交易在獨立測試資料庫執行。
- 歷史趨勢與截面換算維持為既有第二階段規劃，詳見 `2026-11-28-wear-calculator-feedback.md`。

## 驗收標準

- 使用來源 Excel 載入多檔批次，預覽後切換模組再返回，核對檔案、批次選取、結果及保存狀態。
- 使用確認對話框保存至隔離的 SQLite，重新查詢月度資料驗證版本與資料。
- 核對桌面視窗的按鈕、鍵盤焦點、窄幅排列及圖表顯示，記錄實測範圍與剩餘限制。

## 執行紀錄

### 技術稽核

檢查範圍為 Windows Electron 的共用外框、About 畫面及 Wear Calculator 批次輸入、預覽、儲存與圖表。使用開發 launcher 啟動 Vite、Electron 及 FastAPI，另外以本機 CDP 視窗操作同一份 renderer 和隔離後端。以 Impeccable detector 及實際畫面驗證介面，並檢查 repository 的建置結果與程式碼。以下分數只適用於這些畫面及狀態。

| 面向 | 分數 | 觀察 |
| --- | ---: | --- |
| 無障礙 | 3/4 | 批次上傳採可聚焦的原生按鈕，分頁及連線狀態有語意。About 的部分彩色標籤仍低於一般文字 4.5:1。 |
| 效能 | 1/4 | 已延後查詢月度快照。12 檔 EAL 預覽約 317 秒後收到 `Network Error`，production 入口 JS 約 11.77 MB，gzip 約 3.61 MB。 |
| 主題 | 2/4 | 套用既有 MUI tokens，調整次要文字在淺色底上的對比。目前 renderer 固定為淺色，部份狀態色仍直接指定。 |
| 視窗適應 | 3/4 | 批次分頁可捲動，新增按鈕維持可見，長檔名換行。窄幅主導航由自製側欄處理，須補焦點管理。 |
| 實作一致性 | 3/4 | 保留密集工作台與既有 MUI 控件，依工作進度突出預覽或保存。圖表標題、單位及資料相符。 |
| 合計 | **12/20** | 需繼續改善。 |

### 已修正

- **P1 資料顯示**。圖表的「剩餘面積」原先使用磨耗百分比。重用同一磨耗百分比公式，顯示 `max(0, 100 - 磨耗百分比)`，並更新標題與軸標。在沒有符合篩選條件的資料時提供文字回饋。
- **P1 缺漏資料範圍**。透過 Electron 發現 API 把 ingest 已篩好的清單覆寫為整線名冊，令部分 KTL DT 報表顯示其他方向缺漏。API 保留報表的觀測範圍，並扣除同月已保存的張力段。UI 採「觀測範圍內未上傳」描述此清單，路段完整覆蓋仍按可驗證的宣告界限判定。
- **P1 批次狀態**。切換分頁會把選取的分頁移到最左側。預覽期間原先可藉分頁切換中止請求，使忙碌狀態卡住。分頁固定依建立順序，呈現線路及預覽或保存狀態，請求期間鎖定分頁切換。跨主模組只隱藏工作台，讓進行中的工作可完成。
- **P2 輸入與回饋**。將截斷的日期標籤改成短標籤和說明，預覽摘要列出實際採用日期。多檔清單可捲動並顯示數量。預覽和保存分別顯示進度，保存受阻時指向診斷。新批次手動日期留空，捨棄批次時同步清除分頁的報表及預覽資料。
- **P2 共用導航**。把 10.88px 的桌面導航標籤提高至 12px，使用可見的焦點外框，給連線狀態加入 `status` 語意。次要文字在淺色畫布上的對比提高到 4.80:1。

### 後續改善優先順序

1. **P1 `$impeccable optimize`**。EAL 12 檔約 38.3 MB，開發 launcher 的 HTTP 預覽約 317 秒後回到 `Network Error`。量測 Excel 身分辨識、ChartData 載入及舊版 TL 對應三段，減少重複讀取，提供可取消的進度，再用同批檔案複驗。Vite proxy 設定為 300 秒，此次只證實 renderer 等候時間和網路錯誤，後端各階段耗時仍待量測。
2. **P1 `$impeccable audit`**。About 操作指南的白字搭配琥珀底約 3.6:1，搭配成功綠底約 4.2:1。調整標籤前景色並複測 WCAG 文字對比。Impeccable 的 Inter 字體提示與專案指定字體一致，沿用設計規範。
3. **P2 `$impeccable harden`**。低於 600px 時共用導航透過自製遮罩展開。補上 Escape 關閉、限制焦點於導航及關閉後還原焦點，再複測鍵盤操作。另以實測調整全站 `prefers-reduced-motion` 的 0.01ms 規則。
4. **P2 `$impeccable optimize`**。先量測 Electron 冷啟動，再把分析頁與 Plotly 拆成按需載入，並比較首次進入圖表的等待時間。現有入口 bundle 的大小由 Vite 建置直接量得。
5. **P2 `$impeccable shape`**。將歷史趨勢、面積換算與既有分析頁收進按任務命名的工作流程，避免使用者在主導航與 Wear 子導航反覆尋找功能。
6. **`$impeccable polish`**。以真實長檔名、跨線批次和 Windows 顯示縮放再檢視一次。

### 執行的測試

```text
venv\Scripts\python.exe -m pytest backend/tests/test_wear_monthly_ingest.py backend/tests/test_wear_monthly_api.py -q
25 passed

npm --prefix frontend test -- --run src/components/Calculation/__tests__/WearMonthlyWorkbench.test.tsx src/components/Layout/__tests__/MainLayout.test.tsx src/__tests__/App.test.tsx
19 passed

npm --prefix frontend run build
TypeScript 通過，Vite 轉換 4112 個模組。仍有現有大型 chunk 和 assert 瀏覽器 externalization 提示。

impeccable detect --cdp 19223 --target localhost:5174 --json
已檢查 Electron renderer，對比與文字大小問題已按上述結果處理或列入後續。
```

### 驗收結果

- 共用導航的九個入口逐個切換並確認選取狀態。批次工作台在 1200 × 900 與 760 × 720 的 Electron renderer viewport 檢查。760px 頁面沒有整頁水平溢出，新增批次按鈕維持可見。520px 下按 Escape 後主導航仍維持展開。
- CDP 鍵盤 `Enter` 在聚焦的「選擇 Exception Report」按鈕上觸發原生檔案選擇器。測試透過 CDP 選檔攔截事件確認，報表以本機測試檔案載入。
- EAL 的 12 份報表已選取。切至 About 再返回後，檔案及執行中的預覽都保留。約 317 秒後 renderer 收到 `Network Error`，因此未取得 EAL 預覽及保存結果。
- KTL 報表經 Electron 載入，空白週期日期採用 2026-09-23，預覽有 11 個 OCS 張力段。切換主模組期間預覽繼續。切換面積後，11 筆圖表均顯示 90% 至 100% 之間的剩餘比例。操作確認對話框後，重新查詢隔離 SQLite 的 API 快照，取得 revision 1 和 11 筆 OCS 紀錄。切去另一批次再切回，已保存狀態仍在。此次預覽與保存請求分別約 113 秒與 72 秒，測試時有 EAL 工作共用後端，未作效能基準。
- 以修正後的 API 及同一真實 KTL 報表重新驗證，取得 11 個 OCS 張力段、0 個觀測範圍內未上傳張力段、可保存且覆蓋狀態維持未知。API 複驗約 71 秒。
- 開發 launcher 和 production build 已驗證，Windows portable 封裝仍待同一批報表複驗。保存驗收使用臨時資料庫。

## Linear 同步

- 最後同步時間：2026-11-28
- Issue 狀態：In Review
- Next action：先量測 EAL 多檔預覽各階段、處理長請求，再用原 12 檔及 Windows portable 複驗。
- 阻塞：開發 launcher 的 EAL 多檔預覽在約 317 秒後收到網路錯誤，未完成該批資料往返。

## 相關檔案與工作樹

- `frontend/src/App.tsx` 與 `frontend/src/__tests__/App.test.tsx`
- `frontend/src/components/Calculation/WearMonthlyWorkbench.tsx`、`WearMonthlyCharts.tsx` 及 `__tests__/WearMonthlyWorkbench.test.tsx`
- `frontend/src/components/Layout/MainLayout.tsx`、`frontend/src/theme/AppTheme.tsx` 與 `DESIGN.md`
- `backend/app/api/endpoints/wear_monthly.py` 與 `backend/tests/test_wear_monthly_api.py`
- 本次改動仍在工作樹。工作開始時已有 Wear Calculator backend、frontend 及前一份需求紀錄修改，另有 AEL 範例刪除與 Wear Database 未追蹤的參考檔案。
