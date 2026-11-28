# 位置專用低高度 L1 門檻

- 日期：2026-11-25
- Linear project：TOV1050_Analyzer
- Linear issue：DAV-44
- 負責人：David Kan
- 狀態：In Review

## 需求與目的

將 KTL、ISL、TWL 指定 chainage 範圍的 Low Height L1 門檻套用至異常偵測。原 Class 與 Track Type 門檻仍負責其他例外類型及 Low Height L2/L3。

### 使用者與流程

例外分析載入對應線別 metadata workbook，按 UT/DT 與 chainage 查詢 LS 門檻並決定 Low Height L1。

### 商業規則與限制

- CSV 來源為 `00 Reference Document/config/LS low height.csv`，欄位為 Line、UT or DT、FromM、ToM、Low Height L3/L2/L1。
- LS L1 唯一允許值為 3870、3875、3880、3882、3890。
- LS 覆寫只適用 Low Height L1。L2/L3 與 High Height、Stagger、Wire Wear 均依舊用 Class／Track Type thresholds。
- 所有 chainage 使用公尺。
- 來源含一組 TWL UT 巢狀重疊（2984–3150 與 3113–3128 m），兩列皆為 3880。保留來源列並允許相同門檻重疊。不同門檻重疊需明確報錯。

## 現況盤點

- 相關程式碼：`backend/app/core/analyzers.py` 的 `ExceptionDetector._detect_scalar`，`backend/app/core/metadata.py` 及 `backend/app/core/tov1050_metadata.py`。
- 相關 API／資料流程：TOV1050 metadata adapter 載入 threshold 並交給 ExceptionDetector；既有 `Exception Boundarys` 管理 Class 範圍，threshold sheet 管理 Class/Track Type exception thresholds。
- 現有測試：`backend/tests/test_detection.py`、TOV1050 metadata adapter/wide enrichment 測試。
- 已知風險或阻塞：CSV 有 311 筆資料列；巢狀相同值區間可安全保留，需測試閉區間和方向隔離。
- 工作樹另有多份無關 metadata／outputs 修改，未納入本需求。

## 設計

### 範圍

在三個對應 workbook 新增專用 `Location Specific Low Height` 工作表，欄位為 Line、Track、FromM、ToM、Low Height L1。以 interval lookup 提供逐筆 L1 override。Class threshold 缺席時保留既有行為。此配置與 Class boundary 分離，避免建立大量虛構 Class 或污染其他 exception threshold。L2/L3 沿用現有門檻。

### 不在範圍

不改其他 Exception Boundarys、Class/Track Type 門檻或 UI metadata 編輯流程。不修改來源 CSV。

### 資料流與錯誤處理

載入 `Location Specific Low Height` sheet 並驗證必填欄、Line、UT/DT、允許數值及 FromM <= ToM。區間使用閉區間。不同 L1 的衝突重疊或無效列應在 metadata 載入時回報具列號診斷。同值重疊可保留原列並安全查詢。偵測階段對 LS 範圍內樣本覆寫 L1 Series，保留原 L2 Series；結果分類也依 exception peak chainage 查 LS L1。

### 驗收標準

1. 三份正式 metadata 含完整且逐筆對應 CSV 的 LS 工作表，原有門檻及其他工作表保留。
2. LS 區間內使用指定 L1，低於或等於 L1 為 L1；高於 L1 且低於 Class L2 時仍為 L2。
3. LS 外使用 Class L1/L2/L3 原規則。
4. High Height、Stagger、Wire Wear 門檻不受影響。
5. UT/DT 分離、端點包含、非法/衝突重疊區間有測試。
6. 執行相關 backend 測試並記錄結果。

## 執行紀錄

### 實作

三份 metadata workbook 已新增 LS sheet，來源筆數分別為 ISL 33、KTL 147、TWL 131，逐筆與 CSV 對照一致。MetadataManager 新增 LS sheet 驗證與 chainage lookup，ExceptionDetector 僅覆寫 Low Height L1 的逐點 threshold 與 peak classification。

### 測試與 debug

```text
$env:PYTHONPATH='backend'; .\venv\Scripts\python.exe -m pytest backend/tests/test_location_specific_low_height.py backend/tests/test_detection.py backend/tests/test_metadata.py -q
20 passed, 5 pandas FutureWarning。

$env:PYTHONPATH='backend'; .\venv\Scripts\python.exe -m pytest backend/tests/test_detection.py backend/tests/test_metadata.py backend/tests/test_metadata_service.py -q
18 passed, 1 failed。既有 test_tov1050_save_writes_canonical_threshold_columns 於基線同樣失敗：未初始化 MetadataManager instance 呼叫 _normalize_thresholds 時缺少 config_path，與本次 LS 變更無關。

.\venv\Scripts\python.exe -m py_compile backend/app/core/metadata.py backend/app/core/analyzers.py
通過。

$env:PYTHONPATH='backend'; .\venv\Scripts\python.exe -m pytest backend/tests/test_detection.py backend/tests/test_metadata.py backend/tests/test_metadata_service.py -q
18 passed、1 failed。實作前後相同的既有 test_tov1050_save_writes_canonical_threshold_columns 基線問題，不屬於 LS 變更。

修復該失敗後執行相關測試：
`$env:PYTHONPATH='backend'; .\venv\Scripts\python.exe -m pytest backend/tests/test_metadata_service.py::test_tov1050_save_writes_canonical_threshold_columns backend/tests/test_metadata_service.py backend/tests/test_location_specific_low_height.py backend/tests/test_detection.py backend/tests/test_metadata.py -q`
28 passed、5 pandas FutureWarning。

### 使用者回報：圖表門檻線未顯示 LS L1（2026-11-25）

使用者以 `00 Reference Document/Raw data/KTL/20260829_KTL_DT.csv` 驗收時發現圖表門檻線仍畫基準閾值。截圖中的例外 peak 100012.8m 不落在任何 KTL DT LS 區間，該列 Threshold 3880 符合其 Class/Track Type baseline。來源中 KTL DT LS 區間 100416–100422m 的 L1 為 3870，圖表應在該區段顯示 3870，而不是持續顯示基準 L1。

根因：`ExceptionDetector._detect_scalar` 已使用位置專用 L1 lookup，但 `chart_thresholds.build_threshold_segments` 只使用 Class/Track Type lookup，未接收 metadata manager/LS 門檻，因此 detector 與 chart payload 規則不一致。

修正設計：讓 chart threshold builder 取得線別、方向與 detector metadata manager。依 LS L1 的變化點分割 Low Height threshold segments，只覆寫 Low Height L1 的輸出值；Low Height L2 與其他 exception 維持 baseline。舊呼叫未提供 LS context 時保留原行為。

驗收：對真實 KTL DT 原始 CSV 重現並檢查 LS 所在區間圖表 payload 的 L1=3870、LS 外 baseline 不變、L2 不變；保留既有 threshold chart tests。

三份正式 workbook 的 LS rows 均逐筆與來源 CSV 對照一致：ISL 33、KTL 147、TWL 131。舊 metadata workbook 缺少 LS sheet 時 lookup 回傳 NaN，保持原 thresholds。
```

### 驗收結果

LS 功能 targeted tests 通過，舊 workbook fallback 與實際三本 workbook lookup smoke test 通過。修復後 LS、MetadataService 失敗案例及相關測試全數通過。

## Linear 同步

- 最後同步時間：2026-11-25
- Issue 狀態：In Review（DAV-44）
- Next action：審閱本次程式與 workbook diff，並由使用者依需求驗收。
- 阻塞／需要決策：無。

## 相關檔案

- `00 Reference Document/config/LS low height.csv`
- `config/ISL metadata.xlsx`
- `config/KTL metadata.xlsx`
- `config/TWL metadata.xlsx`
- `backend/app/core/metadata.py`
- `backend/app/core/analyzers.py`
- `backend/tests/test_location_specific_low_height.py`


修正與實際資料驗收（2026-11-25）

- `build_threshold_segments` 現在接收 detector、line、track，讀取同一份 LS L1 lookup，並只為 Low Height L1 在 LS 門檻改變處分段。Low Height L2 與其他門檻維持既有 segment。
- `_analyze_sync` 建立 threshold payload 時傳入目前 analysis detector 與已驗證線別／方向。
- 使用完整 `00 Reference Document/Raw data/KTL/20260829_KTL_DT.csv`（499,762 列）經 TOV1050 loader 與 class/track metadata mapping 後驗證，100416–100422m 圖表 L1=3870，L2=3900；100012.8m 不在 LS 範圍，圖表 L1=3880，與 baseline 相符。
- 測試：`$env:PYTHONPATH='backend'; .\venv\Scripts\python.exe -m pytest backend/tests/test_analysis_chart_data.py backend/tests/test_chart_viewport_contract.py backend/tests/test_location_specific_low_height.py backend/tests/test_detection.py backend/tests/test_metadata.py -q`，42 passed、5 pandas FutureWarning。
- 語法檢查：`python -m py_compile backend/app/core/chart_thresholds.py backend/app/api/endpoints/analysis.py` 通過。


追加回歸驗證（2026-11-25）：
`$env:PYTHONPATH=backend; .\venv\Scripts\python.exe -m pytest backend/tests/test_analysis_chart_data.py backend/tests/test_chart_viewport_contract.py backend/tests/test_location_specific_low_height.py backend/tests/test_detection.py backend/tests/test_metadata.py backend/tests/test_metadata_service.py -q`
50 passed、5 pandas FutureWarning。


使用者補充 LS 沒有 L2/L3 規則（2026-11-25）

- 使用者明確補充：樣本位於 LS 位置且高度未達 LS L1 時，不應產生任何 Low Height exception，因該位置沒有 L2/L3 threshold。
- 根因：先前 detector 在覆寫 LS L1 後仍保留 Class/Track Type baseline L2 作 gatekeeper，並在 peak classification fallback 到 L2。
- 修正：LS 命中時將 L2 threshold 設為 NaN，僅以 LS L1 判斷；依 LS lookup 變化點分開 exception groups，避免 group peak 跨 LS/non-LS 邊界造成錯誤分級。Chart threshold payload 在 LS 區間不輸出 Low Height L2 segment，離開區間後恢復 baseline L2。
- 回歸測試涵蓋 LS 範圍內 <=L1 產生 L1、>L1 且 < baseline L2 不產生例外、LS 範圍外沿用 baseline L1/L2，以及 chart LS 內隱藏 L2 線。
- KTL DT 截圖中 100329.6m 與 100354.8m 的 L2 peak 位於來源 LS 區間之外，故仍按 baseline L2 顯示；LS 區間內的 L2 已停用。
- 測試：`$env:PYTHONPATH='backend'; .\venv\Scripts\python.exe -m pytest backend/tests/test_analysis_chart_data.py backend/tests/test_chart_viewport_contract.py backend/tests/test_location_specific_low_height.py backend/tests/test_detection.py backend/tests/test_metadata.py backend/tests/test_metadata_service.py -q`，50 passed、5 pandas FutureWarning。`py_compile` 相關三檔通過。


UI 用語調整（2026-11-25）

需求：使用者指出 Exception Alarm 翻譯為「例外」不清楚，要求 UI 改稱「告警」。

範圍：Exception Generator 告警清單標題與空狀態，以及匯出告警報表、返回告警分析、原始資料概覽提示等直接告警操作文字；演算法與技術文件中「例外」作為 exception 概念的用法保留。

驗收：主要告警清單/操作文字使用「告警」，既有 Exception Generator UI 測試通過。


驗證結果：`npm run test -- --run --pool=forks --maxWorkers=1 src/views/__tests__/ExceptionGeneratorView.test.tsx` 通過，1 test file / 12 tests passed。
