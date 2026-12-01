# EAL 月度批次來源修訂清單

2026-11-28 驗證原 12 份 Exception Report，結果為 145 個張力段，85 個觀測範圍內未上傳，週期日期 2026-10-08。12 份皆沒有 `_Metadata` 工作表或可驗證的 ChartData 匯出模式。LMC DN 另有 114 筆未能對應張力段，保存受阻。四筆分類未知另見下表。來源檔案及正式資料庫以唯讀方式核對。

## 需要操作者處理

1. 從量測歸檔找齊下表的 12 次原始 DATAC。工作區只有 `EAL_D1_260727.datac`，日期為 2026-07-27，可驗證匯出及保存流程。9 月 3 日的 D1 為另一個量測工作。
2. 在 Exception Generator 載入原始 DATAC，覆核線路、分支、方向、Section、工作及量測日期，完成告警分析後按「匯出月度 Wear 報表」。檔名以 `_MonthlyWear.xlsx` 結尾。用該匯出檔建立 Wear Calculator 批次，保留原報表作備查。
3. 把 LMC DN 末段交由線路／Metadata 負責人核對。`20261007_EAL_DN_LMC_Exception_Report.xlsx` 的 `ChartData` 第 29135–29248 列全部是 LMC DN，`Tension Length` 空白，里程 **130097.50–130125.75 m**，每 0.25 m 一點。第 29134 列為 130126.00 m、`L02, 70`，正好落在 `config/EAL metadata.xlsx` 的 `LMC DN!E2:H2` 第一段 130126.00–130152.90 m。`EAL DN` 的鄰接來源有 `70, X32`（130093.00–130125.90 m），請按原始行車範圍及線路圖確認這 114 點究竟應分配到 EAL Mainline DN 或由新增的已批准 LMC 區間覆蓋。核准區間及 TL 簽名後重新生成報表。
4. 核對 LMC UP 的量測日期。`20261005_EAL_U1_LMC-LMC_Exception_Report.xlsx` 的 ChartData 27,853 列均為 `20261008`，空白週期日期採此批最新實際量測日 2026-10-08。重匯時請用來源採集日期。
5. 如需完成 OCS／ORCR 分類，由 Metadata 負責人核對下列四個 TL 的實際覆蓋，再由已批准的工作簿流程更新。分類未知本身屬提示。範圍列出最小至最大里程，部分 TL 由多段區間構成。

| 分支 | Section | 方向 | TL | 實體里程（m） | 應查核 |
| --- | --- | --- | --- | --- | --- |
| LMC | LMC | UP | L01 | 130393.00–130614.45 | LMC UP OCS 由 130484.00 開始，查核 130393.00–130438.45 一段 |
| Mainline | LOW S1 | UP | T2 | 133506.95–133602.90 | Mainline UP OCS 結束於 133583.00，查核 LOW S1 末端分類 |
| Mainline | Mainline | DN | X36 | 132775.45–133522.90 | Mainline DN OCS 結束於 133478.00，查核末端分類 |
| LMC | LMC | DN | L02 | 130126.00–130344.45 | LMC DN OCS 由 130129.00 開始，查核首段 3.00 m |

| 來源報表（均以 `_Exception_Report.xlsx` 結尾） | 資料分支／方向／Section | 報表量測日 | ChartData 列數 | 未能對應 TL |
| --- | --- | --- | ---: | ---: |
| `20260814_EAL_U2_FOT-TAP` | Mainline／UP／Mainline | 2026-08-14 | 32,607 | 0 |
| `20260814_EAL_UP_RAC` | Mainline／UP／RAC | 2026-08-14 | 8,601 | 0 |
| `20260815_EAL_UP_LOW` | Mainline／UP／LOW | 2026-08-15 | 1,939 | 0 |
| `20260816_EAL_U3_TAP-LOW` | Mainline／UP／Mainline | 2026-08-16 | 47,377 | 0 |
| `20260819_EAL_D3_LOW-TAP` | Mainline／DN／Mainline | 2026-08-19 | 47,621 | 0 |
| `20260823_EAL_U1A_ADM-HUH` | Mainline／UP／Mainline | 2026-08-23 | 20,735 | 0 |
| `20260901_EAL_U1_HUH-FOT` | Mainline／UP／Mainline | 2026-09-01 | 53,909 | 0 |
| `20260903_EAL_D1_FOT-HUH` | Mainline／DN／Mainline | 2026-09-03 | 54,328 | 0 |
| `20260907_EAL_D2_TAP-FOT` | Mainline／DN／Mainline | 2026-09-07 | 32,267 | 0 |
| `20260907_EAL_DN_RAC-RAC` | Mainline／DN／RAC | 2026-09-07 | 7,893 | 0 |
| `20261005_EAL_U1_LMC-LMC` | LMC／UP／LMC | **2026-10-08** | 27,853 | 0 |
| `20261007_EAL_DN_LMC` | LMC／DN／LMC | 2026-10-07 | 29,247 | 114 |

## 已驗證的重新匯出與保存

- 以 `EAL_D1_260727.datac` 經分析背景工作生成 EAL DN Mainline D1，再用月度匯出背景工作取得 `20260727_EAL_DN_Mainline_Exception_Report_MonthlyWear.xlsx`。工作簿明示 `export_data_mode=chainage_median`、`statistics_mode=report_chainage_median` 及 `detection_data_mode=cleaned_raw`，來源檔 SHA-256 保持一致。兩種匯出共用完整 cleaned raw 的例外偵測結果。
- 真實月度 REST API 按空白週期日期預覽，採 2026-07-27，得到 22 個 TL 及零診斷。憑 preview digest 及 expected revision 0 保存到隔離 SQLite，回讀 revision 1、22 筆月度紀錄。
- 月度匯入以實際 `export_data_mode` 為準。舊標準匯出可能同時記錄畫面採 median、工作簿採 `cleaned_raw`，此資料由新測試覆核會被月度匯入拒絕。
- 使用 OpenPyXL 讀取 12 份舊報表和 Metadata。執行 `python -m pytest backend/tests/test_background_analysis_jobs.py backend/tests/test_wear_monthly_ingest.py backend/tests/test_wear_monthly_api.py backend/tests/test_wear_report_preflight.py -q`，63 項通過。前端 `tsc --noEmit` 通過。
