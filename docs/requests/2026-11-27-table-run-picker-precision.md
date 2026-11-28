# Database、History Compare 與 Exception Generator 測試回饋

- 日期：2026-11-27
- Linear project：TOV1050_Analyzer
- Linear issue：[DAV-51](https://linear.app/david-chu/issue/DAV-51)
- 狀態：In Review，原始碼、瀏覽器與 Electron 開發版驗證完成

## 需求與目的

使用者需要不重疊的篩選區、由表格資料產生的選項、自動欄寬及可選的凍結欄位。Quick select run 改用可逐層瀏覽的表格。例外表和報表的量測數值最多顯示三位小數。

## 現況盤點與設計

- 繼續使用現有 MUI 表格與編輯流程。篩選區自然換行，表格獨立捲動。以資料來源提供 Track 與 Task Number，不受當前分頁限制。EAL 可選 S1，並保留既有方向語意。
- 資料載入後自動調整欄寬。使用者可選擇不凍結或凍結到指定可見欄位，橫向捲動時仍可編輯。
- Quick select run 在現有表單內依 System、Line、Track、Section、Task Number、Station Start／End 逐層選取，沿用現有任務設定。保留目錄支援的方向及區段，路線名稱旁使用指定色票。
- 例外表、比較表及例外報表顯示 Length、FromM、ToM、MaxValue、MaxLocation 等量測結果最多三位小數。原始量測、計算、比對與持久化維持完整精度。

## 驗收

- 檢查 Database／History Compare 的版面、篩選、寬度與凍結。確認保存流程與原有草稿行為。
- 檢查 Quick select run 支援兩系統與任務帶入，無可用項目時提供清楚提示。
- 使用含浮點尾數的例外資料驗證表格及 Excel 顯示，並執行相關前後端測試。

## 執行紀錄與 Linear 同步

- TOV1050 工作區有 13 份原始 CSV。每份前 4,999 筆的逐欄抽查顯示，Km 最多四位，HeightWire、StaggerWire、WearWire 與 Slope 最多三位，Speed 最多一位。TOV640 來源樣本含 EAL 37 份（969,811 筆）及 TML 10 份（548,325 筆）原始 DATAC。KM 以整數記錄，LOCATION 及 12 個量測通道最多兩位小數。資料結果以檢查檔案為限。
- Excel 例外摘要、各類型分頁與 History Compare 報表使用 `0.###` 儲存格格式。Excel 數值、原始資料及 ChartData 的精度均保留。前端 Exception Table、History Compare 與 Database 的量測欄共用格式化函式。
- Database 依路線與區段由 API 查詢整個資料集的選項，並保留載入資料的選項。History Compare 使用比較結果和報表 metadata。兩個表格採相同自動欄寬與凍結行為，凍結後至少保留 120 px 可捲動區。
- Chromium／Playwright 使用真實 EAL 主清單驗證 Database 的 5 筆 S1、15 個 Task Number、版面與 700 px 水平捲動時凍結欄保持固定。History Compare 以 EAL 測試資料驗證 S1，並以兩份真實 TWL 報表比較的 API 結果驗證任務選項、數值顯示、版面及凍結。已修正空表進入結果時的 React hook 順序，並補測試。Quick select run 驗證 390、740、1440 px 寬、九條路線色票及兩系統的任務帶入。
- 前端 `tsc --noEmit`、指定七份 Vitest 測試共 70 項與 Vite 生產建置通過。後端以暫存 AppData 路徑執行 Database、舊匯入相容、History Compare 及報表匯出測試，共 171 通過、28 略過。Vite 有既有相依套件及大型 chunk 提示。
- 使用者允許使用開發庫資料。以兩份真實主清單填入隔離資料庫驗證，新一輪讀回本機預設開發庫亦確認 EAL／TML 的 250 筆目標 ACTION 均已與工作簿相同。
- 透過 Playwright 啟動原始碼版 Electron，以暫存資料庫驗證真實 EAL 的 S1 篩選、水平捲動凍結及選取 LOW S1 後帶入車站。相關改動在 `DatabaseRecord`、`HistoryCompare`、`ExceptionGenerator/QuickRunTable.tsx`、共用表格 hooks、`exceptionNumberFormat.ts`、Database 篩選 API 與 `exporter.py`，以及相關回歸測試。此輪尚未提交或封裝。下一步為使用者複驗實際操作流程。
