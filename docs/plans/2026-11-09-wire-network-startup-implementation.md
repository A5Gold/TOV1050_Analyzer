# Wire背景工作與模組直接工作台實作計畫

需求：../requests/2026-11-09-wire-network-startup-feedback.md；Linear DAV-31；使用者已approve。

1. report_backend：既有JobManager擴充Wire preview/save/export endpoints與worker，保留同步API／錯誤status／digest/version/原子交易及cancel commit排序；針對容量、owner、取消、過期、保存衝突回歸。
2. wire_jobs_frontend：Wire雙系統API轉短HTTP提交及輪詢，job狀態/取消/重試同job，關頁/reset晚回應失效；Records Excel同adapter；移除指定長提示。與後端協調固定contract。
3. wire_ui：store冪等預設session；Generator常駐左設定＋右結果/idle skeleton；History移除中介及命名欄/隱藏覆寫；StrictMode/最後關頁/重設/既有結果回歸。
4. 主代理整合審閱，隔離DB啟動真Uvicorn/Vite，以12份EAL完成HTTP背景preview/save/export、health採樣與136TL/7contexts/數值比對；可控超300s工作確認無長socket；保留來源SHA。
5. focused測試、TypeScript/build、桌面及窄畫面QA；更新request/Linear In Review、列出限制及未提交狀態，停止本次服務。原始來源及正式DB不變，portable不在本次範圍。


## 完成

1–5全部完成。後端126及前端96項各檔最終通過；最終build4141modules成功，9組畫面/390px操作通過。實際Vite/Uvicorn310秒及EAL12真HTTP preview/save/export全通過，136TL/7contexts/數值/coverage/SHA一致，server已停止。詳request最終驗收及限制。Linear DAV-31 In Review，下一步使用者重啟source版本驗收；未打包portable。
