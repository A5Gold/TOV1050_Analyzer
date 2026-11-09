# Wire Calculator 統一工作台實作計畫

日期：2026-11-10。依據已批准docs/requests/2026-11-10-unified-wire-calculator.md及日期optional補充。Linear：DAV-31。

## 分工與契約

1. report_backend：wear_jobs新增system=unified；親線line_group路由；報表context自動識別、日期優先規則、preview/save/export相容DTO及相關tests。保留既有路徑及雙repository。
2. unified_analytics：共用row adapter/read model、完整series identity、全線records與analytics、匯出／操作namespace及tests。與入口共同使用adapter，避免不同頁row差異。
3. wire_ui：共用五頁介面、store/api/types、Line group catalog、日期optional、圖表／表格、records矩陣與全線analytics，保留job與版本保護及tests。
4. 主代理：核對契約、整合測試與修正、真TWL/TKS/EAL驗收、HTTP及responsive畫面、文件與Linear同步。

## 實作順序

- 先確定共同Preview／Record／Analytics DTO與合成資料版本，子代理互相通知。
- 分別實作入口、read model/analytics、五頁UI；新增日期覆寫／留空與身份隔離回歸。
- 跑相關後端及前端測試，再跑TypeScript與production build；僅在修改或發現問題時重跑。
- 使用臨時DB及原始唯讀報表跑TWL單檔／多日期、TKS分支、EAL全12及部分range；核對數值、scope、保存、五頁查詢及Excel。
- 以真HTTP與1366/600/390px畫面確認背景job、filters、圖表及表格可操作，不遮擋／溢出。
- 更新request之實作、命令／結果、驗收與限制；Linear設In Review並提供下一步。未經需求不打包portable、不push。

## 不可退化

日期有填優先、空白本批次最新日；不以preset阻擋合法報表；TaskCode重複合法；真報表scope矛盾阻擋；chainage單位公尺；不同branch/track/統計模式/物理範圍不混趨勢；來源SHA、metadata與正式DB不變；digest/version、原子保存及背景owner/cancel保留。

## 進度

已開始三代理分工。測試與驗收結果隨完成回填request。
