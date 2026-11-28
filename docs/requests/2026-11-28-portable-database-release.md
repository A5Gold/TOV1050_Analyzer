# About、GitHub 與 Windows portable 發佈

- 日期：2026-11-28
- Linear issue：[DAV-52](https://linear.app/david-chu/issue/DAV-52)

## 需求與設計

更新 About 操作指南和開發者參考，保存完整既有 Git 工作狀態，推送目前分支。沿用 Electron Windows x64 dir 目標並以 SQLite 備份 API 複製目前開發資料庫至 portable 的 data 目錄。保留舊發佈資料夾，資料庫副本隨本機打包交付。依使用者指示跳過原始 Excel 與輸出 Excel 測試。

## 驗收

核實 GitHub 分支 SHA、建置產物、portable 路徑、應用程式啟動及資料庫完整性。

## 封裝來源

- 使用目前 `codex/wear-calculator-rebuild` 分支及完整既有工作狀態。交付資料庫為 AppData 的開發資料庫一致性快照，共 1,391 筆跟進紀錄。
- 八份已修改的 TOV1050 metadata 工作簿雜湊與既有核准清單不同。封裝使用本次提交的工作簿，保留既有核准清單與其歷史雜湊。封裝檔案驗證比對本次工作區來源。
