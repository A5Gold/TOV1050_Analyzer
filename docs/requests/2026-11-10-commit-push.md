# 提交及推送目前工作樹

- 日期：2026-11-10
- Linear issue：https://linear.app/david-chu/issue/DAV-31
- 狀態：提交範圍核對完成；commit/push結果及SHA同步Linear DAV-31

## 需求與設計

使用者明確要求 commit and push to GitHub，包含dirty work，排除CSV原始資料。提交目前master所有Git可見非CSV修改及未追蹤檔案，保留既有.gitignore對建置、資料庫與本機產物的排除；不強制加入ignored檔案，不覆寫本機CSV，不改寫遠端歷史。

## 驗收標準

提交不含任何CSV；git diff --cached --check通過；推送origin/master成功且遠端HEAD等於本機提交；剩餘dirty只限CSV及忽略產物。

## 執行與驗證

發現portable驗證的瀏覽器profile/cache落在portable-user-data，新增對應.gitignore規則；此本機快取不屬程式交付。非CSV的程式、測試、文件、截圖、更新Excel及可追蹤驗證證據一併提交。

既有功能驗證：後端249／前端122 tests、production build、真報表與portable啟動均已通過；本次只提交發布，不修改應用程式。

已fetch origin，master較origin/master領先3個既有設計提交、無落後；另暫存232個非CSV檔案，確認無CSV與portable-user-data快取，git diff --cached --check通過。保留本機AEL CSV修改。推送使用正常fast-forward，不使用force。

## Linear 同步

已確認Linear MCP掛載。Next action：commit、push及遠端SHA核對；最終結果及commit連結同步DAV-31，避免為填入自身SHA建立遞迴文件提交。
