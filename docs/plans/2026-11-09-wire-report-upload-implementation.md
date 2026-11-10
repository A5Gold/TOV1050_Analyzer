# Wire 報表與上傳回饋實作計畫

- 需求：../requests/2026-11-09-wire-report-upload-feedback.md
- Linear：DAV-31
- 使用者已回覆 approve；writing-plans 技能未掛載且本機搜尋無結果，依核准設計執行。

1. 後端子代理：Exception Report ChartData 每里程代表值統計與 context 驗證，保留 raw 相容；TL coverage 限來源區間聯集；preview/save digest/version 與歷史模式保留；TOV1050 XLSX export。
2. Wire 前端子代理：共用明確新增計算分頁、來源及各頁獨立狀態；TOV640 對齊逐檔布局；TOV1050 XLSX 入口及 coverage；指南更新與行為測試。
3. Generator 子代理：依新 workbook 建立雙系統 run registry，合法重複碼完整保留，UT/DT legacy adapter、SIL 停用；更新上傳 UX 及快選測試。
4. 主代理：整合 TOV1050 到主 Records、篩選與 Excel 操作；審閱 API 型別／UI 契約與各子代理修改；跨檔衝突、舊 raw 模式及 TL coverage 邊界測試。
5. 真 TWL/TKS 報表獨立 oracle、隔離 DB preview/save/records/export；focused backend/frontend 回歸、TypeScript/Vite build、desktop/narrow visual QA。
6. 記錄實際命令／結果／限制／檔案與未提交變更，Linear 更新 In Review 或明確剩餘 action。原始資料與正式 DB 不變。


## 完成狀態

1–6已完成。最後EAL真檔驗收修正LMC報表Section優先、legacy coverage Excel全線補列及coverage持久化／sync缺欄；schema1.8保留舊package digest相容。後端343 passed/12 skipped/8 deselected，database補驗60 passed/12 skipped；前端、build及11組視覺驗收通過。

真TWL/TKS獨立oracle及wear%幾何核對通過；EAL全12真API 136TL/7contexts及3組subset保存/Excel逐值驗收通過，來源SHA不變。實際命令、限制及fixture清理狀態詳request。Linear DAV-31轉In Review，next action由使用者驗收source版本；未commit/push/portable打包。
