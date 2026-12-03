# DRL、ISL 批次及全線告警報表重跑

- 日期：2026-12-02
- Linear issue：DAV-55
- 狀態：In Progress

## 需求與目的

以指定 DRL UT／PL 及 ISL 報表重現 Wear 批次問題。按既有 UI 配色整理 Wear 工具列。由原始 CSV／DATAC 重建各線有對應的告警報表。

## 設計與驗收標準

- 保持預覽、覆蓋範圍、保存 revision 及 digest。驗證 DRL 兩分支、ISL 真實區間與改版後的批次輸出。
- 採用既有 MUI 主色實心、描邊次要、錯誤色刪除，維持焦點與禁用狀態。
- 比對工作日期、位置及來源 SHA-256。先驗證並備份舊 XLSX，再替換可驗證檔案。由新 XLSX 驗證 Wear 批次。

## 執行及 Linear 同步

- 下一步為重現、產生及核對報表。

## 批次與介面驗收

- DRL PL 報表的 DT 是行車方向。配對使用 PL 的 Metadata 工作表座標，UT 和 PL 的張力段分開識別。Wear 標籤、篩選及 Excel 顯示 PL。
- ISL UT TL 254（112,865 m）及 DT TL 255（112,772 m）的 Metadata 只有單一里程點。預覽列出兩段及核對指示，其餘有有效區間的張力段可保存。原始區間由工程 Metadata 提供。
- 使用四份重跑 XLSX 驗證背景預覽、保存、重送同一保存請求、隔離 SQLite 回讀及矩陣匯出。DRL 2026-09-19 保存 UT 5 段及 PL 4 段，ISL 2026-08-31 保存 UT 26 段及 DT 27 段。兩個隔離資料庫均為 revision 1。
- Electron 開發版驗證 1,200 px 視窗的 DRL 真檔預覽，顯示九段及新版工具列。TypeScript、前端相關測試 33 項、後端 Wear ingest 31 項通過。
- 唯讀查核發現正式 SQLite 有舊 DRL 批次的兩個無分支序列（TL 481、482）。更正後的 UT、PL 使用各自序列。舊紀錄需由使用者依來源核對。

## 輸出

- 原始量測：00 Reference Document/Raw data
- 各線成品：02 Output Document
- 逐檔來源與驗證：outputs/exception-report-rebuild-2026-12-02/report-verification.json
- 原始報表備份：outputs/exception-report-rebuild-2026-12-02/backup

## 報表全量結果

- 指定 Raw data 的 50 份原始檔全部重跑並核對輸出 SHA。43 份原位替換，7 份首次輸出。AEL 6、DRL 3、EAL 13、ISL 2、KTL 4、TCL 4、TKL 主線 3、TKS 2、TML 10、TWL 3。
- 另以重跑後的 TKL 9 月 2 日與 7 月 8 日報表重建歷史比較並原位替換。Summary 56 筆與舊檔逐格一致。合計 44 份原位替換及 7 份首次輸出。
- TML 2026-04-10 D1 舊報表的相符 DATAC 位於指定 Raw data 目錄以外，本輪保留舊報表。DRL 2026-08-17 的來源僅 52 筆，產出 6 個代表里程點。
- 各線原始資料及報表對應見 inventory.json、report-verification.json。歷史比較見 repeated-report-verification.json。

- 43 份可與舊版直接比較的報表中，四份告警筆數有變化。EAL LMC D 78→77、EAL LOW S1 27→37、TWL 2026-06-30 199→312、TWL 2026-09-07 160→274。逐檔比較記錄於 summary-comparison.json。指定 DRL／ISL 四份的新舊報表告警筆數一致。

## 後續

- DAV-55 維持 In Progress。由資料負責人核定 ISL UT TL 254、DT TL 255 的起訖里程，並查閱舊 DRL 無分支的 TL 481、482。核對四份 Summary 差異後安排發佈。
