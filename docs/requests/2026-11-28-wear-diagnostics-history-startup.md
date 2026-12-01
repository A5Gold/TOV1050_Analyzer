# Wear Calculator 診斷、歷史分析及冷啟動

- 日期：2026-11-28
- Linear issue：[DAV-33](https://linear.app/david-chu/issue/DAV-33)
- 狀態：In Review

## 設計與驗收

依已批准的四項執行。跑原 EAL 批次並輸出可追溯的來源修訂表。保存依既有模式及 TL 驗證。批次按檔案收合診斷，保存附近說明阻擋原因。修正窄幅導航焦點及 Escape。以同一 SQLite 的月值提供依線路、方向、年份及多個 TL 篩選的歷史趨勢，使用目前資料契約，提供厚度、截面積和趨勢斜率。最後驗證可重試的冷啟動與圖表按需載入。

## 執行與同步

EAL 來源與人工修訂清單見 `docs/validation/2026-11-28-eal-monthly-source-revision.md`。原 12 份報表均須從 DATAC 重匯月度 Wear 報表，其中 LMC DN 一份另有 114 個邊界量測點須核對。以工作區 EAL DATAC 完成 22 個張力段、零診斷，並透過月度 API 保存到隔離 SQLite 後回讀。月度匯入依工作簿實際匯出模式驗證。

- EAL／TML 的 Exception Generator 增加「匯出月度 Wear 報表」，沿用按 chainage 取中位數的分析結果。標準告警報表維持現有完整量測的匯出契約。新報表以 `_MonthlyWear.xlsx` 區分，月度入庫會優先核對實際 `export_data_mode`。
- 批次顯示保存受阻數量及按檔案收合的診斷，包括來源列、張力段及處理提示。
- 「歷史磨耗」支援線路、方向、類型、年份及最多 12 個張力段。月度 API 先提供系列摘要，再查回所選資料，以既有月值和顯示區間最後一個換線週期計算斜率。圖表提供厚度及剩餘截面積、量測間斷、換線間斷及截面換算。歷史來源為已保存的月度資料，參考 workbook 需經人工核對才可匯入。本機標準 SQLite 月度區檢查為版本 0、0 筆，讀取時沿用既有 schema 初始化。
- 單月或單筆歷史在測試畫面上曾把 X 軸壓縮至不到一秒，已固定留出相鄰月份的可讀視窗。
- 窄幅導航 Drawer 可用 Escape 關閉並還原焦點。Wear 等候健康檢查後才抓取 Metadata，主要模組及分析圖延後載入。Vite entry 約 493 kB，原入口約 11,773 kB。獨立 portable 冷啟動測量中，Wear 表單 5.3 秒顯示，健康檢查於 18.9 秒成功，Metadata 19.0 秒開始，25.2 秒可選檔。KTL 點預覽至首張圖約 41.5 秒，包含後端處理。該測試完成驗證後，Playwright 關閉有未保存批次的視窗時遇確認對話框競態。
- 相關後端測試 94 項、前端 34 項、TypeScript 及 Vite production build 通過。Vite 仍顯示 4.76 MB 的延遲載入 Plotly chunk。

## Linear 同步

- DAV-33 維持 In Review。下一步由量測及 Metadata 負責人提供原 12 份 DATAC、核對 LMC 邊界及日期，之後重匯、預覽、保存並回讀。若所用環境月度區為空，先保存或同步可驗證的月度資料。

## 最終驗收（2026-11-29）

- Windows portable 整合版首次進入 Wear 表單約 10 秒可見、約 24 秒可選檔。首次批次預覽前沒有載入 Plotly。原 EAL 診斷同屬一份 LMC DN 報表的 114 筆列項已確認。
- 新匯出的 EAL July 測試批次在隔離 SQLite 保存 revision 1、22 筆。回到歷史頁以兩個張力段查詢，切換面積單位和截面滑桿都通過。單月歷史圖已固定顯示月刻度的日期範圍。
- 窄視窗 Escape 關閉主選單並還原焦點、離開保存預覽不彈原生阻擋對話框，最終 Portable Playwright 整合流程成功結束。backend 94 項，前端本輪 35 個 Wear／history／navigation／jobs 測試項，TypeScript、production Vite 與 portable packaging 皆成功。
- 歷史頁顯示的是使用者目前月度 SQLite 的有效紀錄。新安裝／已確認資料庫目前為空時，先保存有效批次或用既有同步功能匯入後才有歷史趨勢。原 12 份 EAL 正式批次仍待操作者提供同一量測週期的 DATAC、確認 LMC DN 邊界及日期後重匯。

## 相關文件

- EAL 人工檢查與重匯清單：`docs/validation/2026-11-28-eal-monthly-source-revision.md`
- Impeccable 技術及操作稽核：`docs/requests/2026-11-28-electron-wear-ux-audit.md`
