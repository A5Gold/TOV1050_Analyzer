# 例外報表回看、跟進流程與表格管理

- 日期：2026-11-28
- Linear project：TOV1050_Analyzer
- Linear issue：[DAV-52](https://linear.app/david-chu/issue/DAV-52)
- 狀態：In Review，已完成原始碼、瀏覽器及 Electron 開發版驗證

## 需求、設計與驗收

- Exception Generator 加入既有 Excel 報表回看，從報表讀取工作簿 metadata、Summary 例外和 ChartData。重用例外表、圖表、標記與門檻，回看時不用重新執行 raw 偵測。保留完整來源資料供細節查詢，辨識缺失資訊並顯示診斷。
- History Compare 加入 Check Keep Monitoring。Stagger Left L3、Stagger Right L3 與 Wire Wear L2 的待跟進項目改為現有規範使用的 Keep monitoring，沿用草稿、橙色高亮、Save Edit／Discard。Wire Wear L2 的 Calculation 一併納入。已明確處置的 Action 和同一分頁的人工草稿保留。Check 1 Year Record 只進行既有資料庫比對。
- Trend Analyzer 頂部顯示 Wire Wear L2 現用 Keep monitoring，歷史計算工具保留供人工使用。
- Database 與 History Compare 在 Freeze through column 旁提供 Show/Hide Columns，勾選暫存到 OK，一次套用。Database 的 Batch Delete 改到頂列，移除手動 Auto-fit 按鈕。Input Configuration 可收合。
- 批次刪除採單次 API、SQLite 交易與一次畫面重讀。仍以確認過的 ID 為刪除範圍；用測試庫驗證至少 1,000 筆及未列入的紀錄。
- 查核表格與報表量測值最多三位小數，保留原始、計算、儲存和圖表定位精度。

## 執行與同步

- 一年查核以舊 API 的計數欄保持相容，現行流程不產生 keep_monitoring 結果。新按鈕套用目前比較分頁的完整結果，並保留手動編輯。
- Trend Analyzer 保留既有手動分析入口，新增 Wire Wear L2 跟進提示。量測精度格式涵蓋例外圖、History Compare 詳細資料、版本比較及 Trend 圖的提示，以及 Excel ChartData、ChainageStatistics 與位置證據。維持圖表的完整數值陣列和 Excel 數值型別。
- 批次刪除先查詢跨分頁符合範圍的 ID，確認後用同一交易分批 SQL 刪除。測試包括 1,050 筆、過期確認清單的交易回滾、預覽後新增的紀錄保留。兩個表格的 Show/Hide Columns 經 OK 一次套用。
- 真檔：EAL、TML、KTL 均可讀取。Chromium 以 EAL RAC 報表驗證 72 個告警、門檻線與縮放資料 API，並實際收合與展開輸入區。舊版報表可使用相容 metadata 重建門檻。若版本不同且報表未保存完整門檻，畫面提示僅顯示報表已記錄的門檻區段。
- Chromium 用隔離庫驗證兩個欄位暫存至 OK，再以單次刪除請求刪除 EAL 1,014 筆，保留 TML 276 筆。該次確認至對話框關閉約 1.7 秒。未使用開發庫進行刪除。
- TypeScript 與 Vite 生產建置通過。七份前端整合測試 78 通過，另補 Excel 回看與收合的單元測試。後端整合 133 通過、16 略過，後續匯入／Database／時間格式子集 42 通過、16 略過，其中包含報表回看測試。兩個後端集合有重疊，不合併計數。
- 以 Playwright 啟動原始碼版 Electron，驗證欄位勾選對話框及 EAL 真檔回看包含 72 個告警與門檻。相關改動集中於 Excel 報表回看、Generator、History Compare／一年查核、Database 批次刪除、欄位控制、Trend Analyzer 和量測數字格式。下一步為操作人員複驗。未封裝新版 EXE。
