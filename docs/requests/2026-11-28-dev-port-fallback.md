# 修復開發啟動的連接埠切換

- 日期：2026-11-28
- Linear project：TOV1050_Analyzer
- Linear issue：[DAV-52](https://linear.app/david-chu/issue/DAV-52)

## 需求與設計

`npm run dev` 遇到 Windows 上只綁 IPv6 loopback 的 Vite listener 時，通用位址探測誤判 5174 可用。即使選到其他埠，套件啟動指令仍固定等待 5174。改用 Vite 與 Electron 一致的 localhost 探測，等待實際選中的 HTTP 入口。使用預設埠及佔用時的後備埠驗證。

## 驗證及同步

- 用暫存 SQLite 執行兩次 `npm run dev`。保留原 IPv6 listener 時，Vite 轉往 5175，Electron 成功載入並取得後端健康檢查 200。清理測試 listener 後重跑，Vite 使用 5174，Electron 與後端同樣啟動。DEP0060 訊息仍出現。
- 改動為 `scripts/dev-latest.mjs`、`scripts/dev-wait.mjs` 與 `package.json`。本輪測試程序已清理，開發庫未寫入。下一步是使用者重跑開發版驗收。
