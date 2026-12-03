# Wear 批次保存與 Excel 同步

- Linear [DAV-55](https://linear.app/david-chu/issue/DAV-55)
- 背景保存引用同工作階段的已完成預覽，核對 digest、Metadata 與資料庫 revision。
- 離開批次頁保留表單及預覽。批次 Excel 只列指定欄位。月度同步 Excel 保存 UTC 時戳，同一張力段及月份有差異時優先採用較新的有效月值，舊檔或同時戳分歧仍可人工核對。
- 以開發版 Electron、隔離 SQLite 與真實批次驗收。

## 驗收

- 以 `npm run dev` 啟動 Electron 與後端，瀏覽器操作相同開發服務。隔離 SQLite 使用 13 份 EAL 告警報表，解析約 508 秒。初次自動化等待到期後接續同一伺服器預覽。保存以小型 JSON 提交並回 HTTP 202，完成 154 筆月值，revision 1。切換月度資料庫及返回批次頁保留預覽。
- 批次 XLSX 回讀 154 列，只有 Batch TL Detail 和指定 15 欄。同步 XLSX 154 筆均含 saved_at、last_updated，回匯沒有重複資料，revision 維持 1。重新整理後仍顯示同步完成。
- 前端 18 項及後端 36 項聚焦測試通過，TypeScript 與 git diff --check 通過。驗收檔見 outputs/wear-save-dev-2026-12-01。
- 既有發佈版仍需重新封裝才會包含本輪修改。下一步為在開發版複驗後決定發佈。
