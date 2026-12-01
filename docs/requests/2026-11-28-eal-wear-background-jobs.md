# EAL 多檔 Wear Calculator 預覽效能與背景工作

- 日期：2026-11-28
- Linear project：TOV1050_Analyzer
- Linear issue：[DAV-33](https://linear.app/david-chu/issue/DAV-33)
- 狀態：In Review

## 需求與設計

延續 Electron 稽核。用原 12 份 EAL 報表量測身分辨識、ChartData 載入與 TL 對應，消除可證重複讀取。月度預覽及保存沿用既有背景工作機制，讓 renderer 以短請求查詢進度、重試查詢和取消工作。保存維持 digest、revision、月值規則及交易，取消只在交易提交前生效。

## 驗收標準

- 用原 12 份 EAL 報表驗證實際狀態、結果、取消與重試，以隔離 SQLite 測試可保存的資料；若來源有阻擋診斷，記錄實際原因。
- 使用相同檔案與後端契約比較結果和階段耗時。完整保留 ChartData、身分核對、來源 lineage、metadata 與誤差分類。
- 驗證既有同步 API、背景工作、前端控制及建置，記錄 Windows portable 驗收狀態。

## 量測與實作

以同一組 12 份 EAL 報表對舊邏輯直接計時。總耗時 254.54 秒。身分及日期辨識 81.45 秒，ChartData 載入 81.05 秒，舊版 TL 對應連同第三次讀取 89.72 秒，其餘約 2.32 秒。這次舊邏輯量測與上輪的 Electron HTTP 逾時是不同測試，前者直接執行 ingest。

舊結果有 145 個張力段、85 個觀測範圍內缺漏、130 個診斷，週期日期為 2026-10-08，可保存條件為 false。基準 digest 為 `803d455e9fb51c893f839e950bf91b9052542a1247fa7637fd5f4a6dfed4d78d`。

ChartData 載入時保留舊版 TL 和 section 原值及資料列索引。舊版對應直接讀取載入結果，省去第三次解碼，保留完整資料及既有 resolver。身分辨識、報表載入與張力段對應每 4096 列檢查取消。

在既有 `/api/calculation/wear/jobs` 加入 `monthly` 預覽和保存。前端沿用共同進度、重試查詢和取消按鈕。舊月度 REST 端點仍可使用。背景保存以現有工作發布鎖排序取消及 SQLite 交易提交，兩者使用既有 digest、revision 及明確重新啟用契約。

## 執行測試與驗收

```text
.\venv\Scripts\python.exe -m pytest backend/tests/test_wear_monthly_ingest.py backend/tests/test_wear_monthly_api.py backend/tests/test_wear_jobs.py backend/tests/test_wear_report_preflight.py -q
52 passed

npm --prefix frontend test -- --run --pool=threads --maxWorkers=2 src/components/Calculation/__tests__/WearMonthlyWorkbench.test.tsx src/components/Calculation/__tests__/WireJobStatus.test.tsx src/api/__tests__/wireJobs.test.ts
25 passed

npm --prefix frontend exec -- tsc --noEmit -p frontend/tsconfig.json
passed
```

直接 ingest 的基準仍為 254.54 秒。改動後，開發版 Electron 背景工作完成同一批 EAL 預覽約 184 秒，digest 與 records 結果一致，145 個張力段、85 個觀測範圍內缺漏、日期 2026-10-08。保存維持停用，診斷為 12 份報表未宣告 ChartData 統計模式、114 筆舊版 TL 對應診斷、4 筆分類未知。取消測試在第一階段完成前停止工作，SQLite revision 保持 0。畫面顯示目前階段與 `0 / 12 files`，切換 About 後仍可回到同一工作。

同一開發版 Electron 測試另用一份 KTL 報表核對保存確認及背景工作，隔離 SQLite 回讀 revision 1、11 筆紀錄。52 個後端測試包含月度背景工作 dispatch、digest、revision 和取消契約。Windows portable backend PyInstaller build、frontend production build 及 electron-builder `win-unpacked` 均成功產出。

首次 portable 驗收在工作台等候線路 Metadata 時逾時。重跑先等候 packaged backend 的健康檢查回應，再開啟工作台，成功讀取 catalog。EAL 背景工作進行中以 Playwright 模擬三次狀態查詢斷線，點擊「重試查詢」後確認恢復輪詢同一個工作 ID。

Windows portable 最終以 159.75 秒完成原 EAL 12 檔預覽。完整 digest、145 個張力段、85 個觀測範圍內缺漏、週期日期 2026-10-08，以及全部 130 個診斷均與基準一致。隔離 SQLite revision 維持 0。開發版與 portable 驗收皆使用隔離資料庫。Vite 仍輸出大型入口 chunk 警告。

## Linear 同步

- 最後同步時間：2026-11-28。DAV-33 維持 In Review。
- Next action：核對 EAL 原始 ChartData 的統計模式宣告及 TL／Section 對應，取得可驗證的來源後再驗收 EAL 保存。

## 相關檔案與工作樹

- `backend/app/api/endpoints/wear_jobs.py`、`wear_monthly.py`、`backend/app/core/wear_job_context.py`。
- `backend/app/core/calculation/tov1050_wear_report.py`、`wear_report_identity.py`、`wear_monthly_ingest.py`。
- `frontend/src/api/wireJobs.ts`、`frontend/src/components/Calculation/WearMonthlyWorkbench.tsx`、`wearMonthlyApi.ts`、`WireJobStatus.tsx`。
- 背景工作與來源欄位的測試位於 `backend/tests/test_wear_jobs.py`、`backend/tests/test_wear_monthly_ingest.py`。本輪變更保留在本機工作樹，Windows 測試封裝在臨時目錄。
