# Wear 批次 Excel 與 ISL 側線

- 日期 2026-12-02
- Linear DAV-55

## 需求及設計

- 批次 Excel 的 Section 使用有效量測所屬的 Metadata／報表 Section，多個已確認 Section 逐一列出。匯出將厚度、兩端里程及磨耗百分比四捨五入到三位，樣本數仍為整數。
- ISL 的 TL 254 與 TL 255 已確認屬側線。Wear 批次的計算、缺漏與單點診斷以 ISL 加張力段編號排除這兩段，避免來源方向標示差異影響排除。
- 以真實 ISL 與 DRL 告警報表回讀驗證。

## 驗收

- 待驗證批次預覽、Excel 回讀及既有測試。

- 真實 DRL 兩份告警報表匯出 9 列，Section 為 Mainline 5 列、PL 4 列。真實 ISL 兩份報表匯出 52 列，Section 全為 Mainline。ISL 254、255 均未出現在結果、缺漏或單點診斷中。兩份 XLSX 四個小數欄位的數值與格式均回讀驗證至三位。
- 現行 ISL Metadata 同時有 DT TL 254 的正長區間及 UT TL 254 的單點，並以 DT 表示 TL 255 的單點。排除採線路和 TL 編號，消除方向標法差異。正式資料庫唯讀查無這兩個編號的既有 ISL 月值。
- 67 項相關 pytest 通過，git diff --check 通過。
- 匯出驗收檔位於 outputs/wear-batch-precision-2026-12-02。
- Linear 下一步為開發版使用者核對重新匯出結果，連同 DAV-55 現有改動安排發佈。
