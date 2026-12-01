# Electron、告警報表與 Wear Calculator 測試回饋

- 日期：2026-12-01
- Linear project：TOV1050_Analyzer
- Linear issue：[DAV-54](https://linear.app/david-chu/issue/DAV-54)
- 狀態：In Review

## 需求與設計

- 啟動時預載 sidebar 模組，移除右上服務狀態指示，保留內部連線判定。
- Generator Height 預設為 TOV1050 3800–4500 mm、TOV640 4400–5500 mm。Stagger 為 −500 至 +500 mm，Wear 為 7–13.2 mm。預設收起圖例，核對 KTL／ISL ORCR 左右門檻。
- 用實際 DRL UT／PL CSV 核對缺漏範圍及來源。有效 Metadata 邊界與完整原始偵測資料為分析依據。候選 Metadata 須提供證據與驗證結果。
- DRL PL 屬於 Mainline 的分支。以 PL Track Type 已列區間的最外側界限判定路段。界限內含端點採 PL 的 Class、Track Type 與 TL 來源，界限外採 DRL UT Mainline，PL 範圍內的缺口須由原區間驗證呈報。路段切換應切開偵測及圖表區間。
- 抽查 KTL 與兩份 TML 參考報表，追查六個下游模組實際依賴的欄位與工作表。單一匯出按鈕以必要功能相容為驗收條件。
- 為 TOV640 從可信來源整理 TL Boundaries 的 Sheet、Tension Length、FromM、ToM。
- Wear 完整性清單排除指定側線前綴，保留 X36、T3，缺測作為提示。EAL 使用 task_run_date，LMC 分流依核定區間，分類依 TL 區間與 C/R 邊界。

## 執行紀錄與驗收

以受影響的測試、真實報表抽查、CSV 缺漏重現與前端建置驗收。保留測試命令、結果及需人工核定的來源項目。

- Electron 開發版實測一次啟動預載約 28.3 秒，九個入口同時可用，首次開啟 Generator 直接顯示表單。頁首狀態已移除，仍以後端健康狀態控制依賴服務的工作。前端聚焦測試 24 項、Playwright 圖表互動 3 項、TypeScript 與 production build 通過。另有 3 項既有 Generator 響應式 Playwright 使用已移除的 Start New Analysis 步驟而失敗。
- 使用 KTL UT 20260825 與 ISL DT 20260831 實測，ORCR 門檻顯示左右各 350、280、250 mm，右側採負號。
- DRL PL 的 Track Type 界限為 42,000–44,000 m。以 Git 基準工作簿在隔離目錄實測 `20260919_DRL_PL.csv`，分析及原始總覽均成功。偵測用 100,147 列，Stagger 左 2 項和右 1 項，報表 ChartData 為 10,029 列。41,999.8 m 讀 DRL UT，42,000 m 讀 DRL PL，42,522.2 m 的 TL 在基準工作簿缺漏。驗證報表匯出、兩種圖表冷重載及路段切換。
- 正式 DRL 工作簿的 `DRL PL!F5:G5` 將 42,522–42,548 m 標示 `Y` 及數字 `481482`，區間驗證回 HTTP 400。`TL Boundaries` 第 7、8 列支持兩側各為 481、482，界限分隔 26 m。須核對此段是否為 overlap。若有核定來源支持，G5 請用文字 `481, 482`。目前界限支持兩欄留空。隔離候選與來源證據見 `outputs/metadata-review-2026-12-01/DRL-review-only/`。
- `20260919_DRL_UT.csv` 實測 169,508 列中有 200 列缺 Class，涉及 43,599.2、43,599.4、43,599.6、43,599.8、44,300.2、44,300.4、44,300.6、44,300.8 m。現行 `Exception Boundarys` 需核定 Open／Tunnel 精確界限，分析回 HTTP 400。
- 後端 `pytest backend/tests/test_tov1050_capabilities.py backend/tests/test_stagger_magnitude_policy.py backend/tests/test_chart_viewport_contract.py backend/tests/test_detection.py backend/tests/test_chainage_reduction.py -q -k 'not wear_consumers_reject_unapproved_tov1050_geometry'` 通過 93 項。另兩項既有 Wear 測試使用的舊 parser mock 回傳無效 XLSX，於本命令排除。
- EAL 13 份一般告警報表已驗證，批次日期由 ChartData 的 task_run_date 決定為 2026-10-19。164 筆有量測張力段、32 項完整性提示、4 項分類提示，can_save=true。20261007 LMC DN 報表中，130097.50–130128.75 m 已由 EAL DN Mainline Metadata 對應至 TL 70。
- 隔離 SQLite 實際保存並重開回讀 revision 1、164 筆月值（OCS 107、ORCR 53、未知 4）。月度資料庫 Excel 以同步讀取器回讀 164 筆，批次 Excel 亦成功重開並包含 Missing TL。另一次包含日期、報表及 DRL／Stagger 測試的聚焦命令通過 70 項。
- EAL 四項分類直接比對 TL 區間與同分支方向 C/R。LMC UP L01 下界 130393.00 m 早於 LMC UP OCS 起點 130484.00 m。LMC DN L02 下界 130126.00 m 早於 LMC DN OCS 起點 130129.00 m。LOW S1 UP T2 上界 133602.90 m 超過 Mainline UP OCS 終點 133583.00 m。Mainline DN X36 上界 133522.90 m 超過 Mainline DN OCS 終點 133478.00 m。整段分類維持 unknown 並可保存；完整 OCS／ORCR 分類需要核定未覆蓋的區間。
- TOV640 候選在 `outputs/metadata-review-2026-12-01/`。依 EAL／TML 正式 workbook 的各 Section 方向頁，從 Overlap FromM、Overlap ToM、Tension Length 按目前來源順序分段規則推導。合併完全相同及重疊的同 Sheet／TL 區間，保留實際不連續的區間為多列。EAL 775 列、TML 736 列。候選均回讀比對所有原工作表內容、四欄標題、範圍順序及列數，來源與候選的 SHA-256 留在來源／驗證紀錄。多 TL 共列推導的分界需要審查，現行 runtime 仍讀既有來源頁。
- 後端 `pytest backend/tests/test_wear_monthly_ingest.py backend/tests/test_wear_monthly_api.py backend/tests/test_wear_cycle_metadata.py backend/tests/test_wear_records.py backend/tests/test_background_analysis_jobs.py -q` 共 251 項通過。

### 報表讀取契約

| 模組 | 依賴 |
| --- | --- |
| Trend Analyzer | Wire Wear 的 L2 告警，ChartData 的 task_run_date、Chainage、wear1–4 與路線方向。重複例外報表另讀 Summary 的 L2 紀錄。 |
| History Compare | Summary、各告警明細及其 ID、里程、層級、峰值。ChartData 提供量測與 Class。 |
| Version Difference | ChartData 的 Chainage、height／stagger／wear 量測或相容聚合欄位，以及報表路線識別。 |
| Stagger Calculation | ChartData 的 Chainage、height1–4、stagger1–4。 |
| Wear Calculator | 月度優先讀 ChartDataMonthly 的代表值、日期、路段與 TL。舊版 TOV640 完整週期流程仍讀 Wire Wear 和 ChartData。 |
| Database Records | Summary 的告警識別、量測、里程、層級、線路／工作資訊及既有匯入格式。 |

一般報表保留原 ChartData，TOV640 附 ChartDataMonthly 並由同一次分析快照產生。既有 cleaned raw 報表須能以報表的演算法版本與點數驗證還原分組。三張額外證據表分別記錄告警峰值原始位置、Metadata 候選依據及邊界審核，供追溯使用。_Metadata 的路線、演算法及資料模式由多個模組讀取。

代表點的 pass_id、segment_id、group_id 由 TOV1050 Wear 報表匯入用於重複與衝突判定。Generator 報表覆核在缺少已保存門檻時，使用 pass_id 及 segment_id 重建門檻分段。_Metadata 的門檻片段、識別及資料模式應保留。

ChartData 的 sample_count、source_row_first／last、SampleCount_first／last 及十二個頻道的 _source_row、_sample_counter、_valid_count（合計 41 欄）可從日常分析匯出省略。完整工程追溯仍可使用這些欄。TOV640 cleaned raw 重建另會在可用時讀 source_row_number 和 SampleCount，此兩欄有別於上述群組首末欄。三個證據工作表由匯出端產生，查核的應用匯入路徑未讀取。

抽查 KTL 一般報表、TML 一般報表、TML MonthlyWear，每張資料表取首 20 列，保留完整 _Metadata，製作暫存原樣與精簡副本。移除 41 欄及三張證據表後，三份的 History 讀取結果、範圍、視窗曲線一致，KTL 代表值及 TML MonthlyWear 讀回一致。另以同里程不同代表值測試，省略三個分組 ID 會觸發 Wear 代表值衝突。這是局部資料對照及原始碼查核，尚未變更正式匯出契約。

## Linear 同步

### EAL 報表重匯

先前 13 份是既有 XLSX 的 Wear Calculator 重跑。本次由對應 DATAC 及正式 EAL Metadata 重新分析，將可替換的報表輸出至獨立目錄，按既有工作內容及 Workbook 日期對照。以匯出檔回讀和月度 Wear 預覽驗收。

- 交付目錄為 `outputs/exception-reports-2026-12-01/EAL/`，13 份沿用原檔名，共 387,560 筆 ChartData。逐份比對來源 SHA-256、Metadata SHA-256、完整清理列數及單一量測表。舊報表留在原目錄。
- 新版 13 份實際重跑月度 Wear 預覽，週期 2026-10-19，164 筆資料、32 項提示、零診斷，可保存。來源及報表雜湊見 `eal-verified-manifest.json`。
- 其他線路只核對過既有抽樣匯出與來源清單，本輪未批次重匯。TML 2026-11-05 D1 WKS–TAW 未找到相符 DATAC。

### 日常告警報表欄位精簡

正常「匯出告警報表」的量測表省略 41 個代表取樣追溯欄，保留分組 ID、量測、報表模式與追溯工作表。驗收同一次分析輸出的告警、列數、量測內容、分組 ID 與讀取相容性。

正式報表匯出入口已接入精簡規則。兩種 XLSX writer 的對照測試逐格核對保留欄位及各證據表。報表、背景工作、Generator 回看與 History Compare 共 54 項通過。

以真實 `20260923_KTL_DT.csv` 經背景工作重新匯出，ChartData 實際由 77 欄降至 36 欄，仍有 30,785 筆代表列，Wear 成功讀回全部代表列。工作簿含 11 張工作表。圖表視窗及完整量測偵測契約另 26 項測試通過。

### EAL 32 項缺測提示複核

以正式 EAL Metadata 重跑 13 份既有報表，164 筆磨耗結果，32 項提示，批次可保存。對每項交集逐列核對 ChartData 的有效磨耗、原表 TL 標籤及 TL 解析結果。32 項均有有限值磨耗測點，全部測點歸入其他 TL。13 項的清單 TL 有出現在報表的多 TL 標籤中，解析後使用同列優先 TL。19 項來自兩份 RAC 報表，清單 TL 在相交里程的報表標籤均無出現，程式依 Metadata 區間與報表首末里程相交而提出提示。

| 區段／方向 | 清單 TL |
| --- | --- |
| LMC DN（1） | 70 |
| LMC UP（1） | 69 |
| Mainline DN（7） | D1、D22、D23、H01、H26D、H36、L02 |
| Mainline UP（4） | 4、D23、L01、X36 |
| RAC DN（8） | D1、D2、D4、D14、D30、D31、D32、D33 |
| RAC UP（11） | 28、32、D1、D2、D3、D4、D14、D30、D31、D32、D33 |

例如 Mainline UP 的 X36 區間中，166 筆有效量測的報表標籤含 X36，Wear 全歸入 73。LMC DN 的 70 候選區間有 89 筆有效量測，Wear 全歸入 L02。RAC DN 的 D33 候選區間有 440 筆有效量測，分別歸入 30（268 筆）及 32（172 筆）。實際行車範圍內是否預期獨立量測該 TL，須由核定的常規行車或張力段清單確認。現有驗證支持保存批次，無須因這些提示修改原始量測或 C/R 邊界。

### TOV640 DATAC 按原列分析（2026-12-01）

依使用者更正，TOV640 逐列使用完整清理後的 DATAC 量測供偵測、圖表及報表。中位代表值僅適用 TOV1050 CSV。日常 TOV640 告警報表以一張 ChartData 支援月度 Wear，來源模式需明確標示，既有報表保持相容。以實際 EAL／TML DATAC 及 TOV1050 CSV 驗證行為，另以更新後 EAL 工作簿唯讀重算四個 TL 的 C/R 分類。

- 新 EAL／TML 報表的單一量測表為 ChartData，實際來源標示為 `tov640_cleaned_raw`。月度 Wear 直接讀取該表，這個來源模式使用獨立的月度 series ID，既有中位代表值報表及歷史紀錄仍可使用。圖表概覽可取樣顯示，偵測與匯出使用完整清理列。
- 真 EAL S1 與 TML D2 DATAC 分別驗證 1,951 與 44,703 列，含告警分析、清除圖表快取後重取明細、XLSX 匯出及月度 Wear 預覽。兩批分別取得 6 與 32 個 TL，均可儲存且零診斷。本輪驗收至預覽，未寫入使用者資料庫。真 KTL CSV 以完整 307,212 筆偵測，ChartData 有 30,785 筆中位數代表列。
- 正式 EAL Metadata 的 LMC UP L01、LMC DN L02、LOW S1 UP T2 及 Mainline DN X36 現均為 OCS。13 份既有報表重跑獲 164 筆（111 OCS、53 ORCR），分類診斷為零，留有 32 項完整性提示，批次可保存。
- Generator 與相關回歸 80 項通過，月度 Wear／TOV1050 Wear 測試 64 通過、1 跳過，前端元件測試 34 通過。前端 production build、TypeScript 與 git diff --check 通過。EAL S1 實檔仍出現既有的 LOW S1 UP 查找訊息，已由 LOW S1 工作表成功解析。

### 正式 DRL Metadata 複驗（2026-12-01）

- 使用者已補齊 Class 邊界並以文字設定 PL 的 481／482 重疊。正式工作簿 SHA-256 為 `8ce07f4522a53a2d6593cbc3c50d8637f4d56066cd602664ffe99471ad0ea47b`，驗證前後一致。
- 以 FastAPI TestClient 執行背景分析、結果查詢、背景匯出及下載。真實 UT 及 PL CSV 皆成功，下載的 XLSX 均重開核對，分別有 16,992 及 10,029 筆 ChartData 代表列，每份 11 張工作表。PL 42,522.2 m 回讀為 TL `481 / 482`、Overlap `Y`。
- 獨立逐點核對中，UT 的 169,508 筆及 PL 的 100,147 筆均有 Class 和 Track Type。PL 中 20,875 筆採 UT 主線，79,272 筆採 PL。UT 有 1,340 筆量測落在 44,844.2–44,870.8 m 的 TL 486／487 既有間隙，報表保留未知 TL，分析和匯出均成功。

- 最後同步時間：2026-12-01
- Issue 狀態：In Review
- Next action：審閱 EAL／TML 候選 TL 分界。僅在行車清單顯示應獨立量測時，追查 EAL 提示中對應的 TL。
