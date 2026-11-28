# Exception Generator 圖表與 Excel 回看測試回饋

- 日期：2026-11-28
- Linear：[DAV-52](https://linear.app/david-chu/issue/DAV-52)

## 需求與驗收

- 告警標記提示顯示對應 Exception ID，保留里程與實測值。
- Height 初始與重設範圍為 3,800–4,200 mm。保留手動縮放、原始數值、門檻與標記資料。
- Excel 回看分頁顯示上傳、讀取及準備圖表的真實進度。未知總數時顯示活動及可用處理筆數。保留取消、錯誤及重試流程。

## 執行紀錄

- 使用實際 EAL RAC 報表在 Chromium 驗證上傳進度、3,800–4,200 mm 預設範圍，以及滑鼠指向真實告警標記時的完整 ID。使用現有標記命中判定處理與量測線重疊的告警。
- TypeScript 通過。Playwright 指標命中及門檻互動測試三項通過。另以元件及畫面測試涵蓋高度重設、標記資料、上傳百分比和未知總數時的讀取筆數。
- 修正位於 ChartComponent、TaskLoadingState、ExceptionGeneratorView 和相關狀態及測試。變更未封裝成 EXE，下一步為使用者在開發版複驗。
