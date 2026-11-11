# Wear Calculator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 交付批准的批次優先六頁Wear Calculator，含月度新週期模型與Excel同步。
**Architecture:** 舊parser與records API相容保留；在現有SQLite新增版本化monthly表。新router承接同一份領域計算與匯出；前端新六頁工作區，舊Records可唯讀檢視。
**Tech Stack:** Python/FastAPI/SQLite/openpyxl、React/MUI/Plotly。
**Spec:** docs/superpowers/specs/2026-11-11-wear-calculator-design.md（2026-11-11使用者已批准）

## Global Constraints

- 新週期13.20 mm優先；同月新週期內最低值，每月1日，365.25日/年。
- 門檻10.7/10.2/9.1/8.16/7.44；OCS/ORCR用Exception Boundarys C/R與全實體區間。
- 不改metadata/raw來源，不混statistics mode，不改舊detector與舊平均契約。
- 在codex/wear-calculator-rebuild分支執行；現有metadata修改留在工作區不提交。
- API前綴 /api/calculation/wear/monthly；所有read帶revision/model，write檢查expected_revision。

## Task 1: 領域模型與月度儲存

**Files:** Create backend/app/core/calculation/wear_monthly.py、wear_monthly_repository.py；Test backend/tests/test_wear_monthly.py、test_wear_monthly_repository.py。
**Interfaces:** records為dict（series_id,line_group,branch,track,tension_length,physical_intervals,statistics_mode,cycle_date,avg_wear_min,source_lineage,wire_type）。domain monthly_points(records)->list[dict]、analyze(records)->dict、annual_summary(records,from_year,to_year)->list[dict]。repository init_schema(conn), revision(conn), save_batch(conn,payload,expected_revision), snapshot(conn), revise_month(conn,series_id,month,value,expected_revision,delete=False)。使用同一SQLite，不改既有表。
- [x] 寫行為測試：同月舊10.5/新13.2/新13.18=>13.18；逆序輸入一致；跨月；年內slice；SD n−2；pp最後擬合；constant N/A；同步事件保留。
```python
def test_new_cycle_wins():
    rows=[point('2024-03-01',10.5),point('2024-03-15',13.2),point('2024-03-28',13.18)]
    assert monthly_points(rows)[0]['avg_wear_min']==13.18
```
- [x] Run `.\venv\Scripts\python.exe -m pytest backend/tests/test_wear_monthly.py backend/tests/test_wear_monthly_repository.py -q`；先確認缺函式失敗，再實作並通過。
- [x] 實作日序更換（保留事件）、精確geometry、OLS、門檻cross_date.year、annual每年獨立與現在週期；invalid/unknown分類不當有效排名。
- [x] repository使用revision CAS、audit、來源batch JSON、override/tombstone、重複digest冪等、交易rollback；snapshot回傳 {revision,batches,records}，records為來源記錄含修訂有效值與事件證據。
- [x] 提交僅本task檔案並提供測試結果。

## Task 2: 報表adapter與metadata分類／完整roster

**Files:** Create backend/app/core/calculation/wear_monthly_ingest.py；Test backend/tests/test_wear_monthly_ingest.py。
**Interfaces:** build_batch(files:list[UploadFile],line_group:str,cycle_date:str)->dict；load_roster(line_group)->list[dict]。輸出Task1 records及sources/missing_inside/missing_line/metadata_fingerprints/preview_digest。
- [x] 寫小workbook及synthetic frame測試exact chainage取低值、不合併方向、ORCR任一正長度交集、SIL未就緒。
```python
def test_exact_chainage():
    assert exact_min([(100,12),(100.0,11),(100.1,10)])==[(100,11),(100.1,10)]
```
- [x] 遵守既有report context預檢、大小與ZIP限制；TOV1050用wide atoms，EAL/TML用load_line_metadata canonical TL；full raw不入新入口。
- [x] 唯讀核對指定TWL/TKS真報表，記錄其context與可計結果；無宣告路段範圍時明示路段內缺漏無法判定。
- [x] 測試命令pytest test_wear_monthly_ingest.py；提交限定檔案。

## Task 3: API、矩陣與XLSX同步

**Files:** Create backend/app/api/endpoints/wear_monthly.py、backend/app/core/calculation/wear_monthly_excel.py；Modify backend/app/main.py；Test backend/tests/test_wear_monthly_api.py。
**Interfaces:** GET /catalog；POST /preview,/save（files,line_group,cycle_date,preview_digest,expected_revision）；GET /snapshot（line_group選填）回傳revision,records,analyses,annual,roster；POST /revise（series_id,month,value,delete,expected_revision）；GET /matrix（line_group,from_month,to_month,offset,limit）；GET /export（kind=database|matrix|analysis,line_group選填）；POST /export-batch；POST /sync/preview（file）回傳digest,expected_revision,conflicts；POST /sync/apply（file,choices JSON,expected_revision,digest）。
- [x] 測試revision變動拒絕save/sync、匯出回匯冪等、formula cell拒絕、matrix缺測空白且全roster。
```python
def test_stale_revision(client):
    assert client.post('/api/calculation/wear/monthly/revise',json={'expected_revision':-1}).status_code in (409,422)
```
- [x] 所有save重新解析及digest；用Request/Form驗證有限數值、月份及身份；Excel同步保存完整來源事件；choices本機/匯入/min明示差異。
- [x] 匯出xlsx用文字型別防formula、鎖定snapshot、headers/provenance/schema；矩陣分頁，匯出用完整roster。
- [x] 運行API及舊wear regression tests，提交限定檔案。

## Task 4: 六頁前端與互動

**Files:** Create frontend/src/components/Calculation/WearMonthlyWorkbench.tsx、wearMonthlyApi.ts、wearMonthlyTypes.ts（可依職責再拆）；Modify frontend/src/views/WearCalculatorView.tsx；Test frontend/src/components/Calculation/__tests__/WearMonthlyWorkbench.test.tsx。
**Interfaces:** Task3 endpoints；JSON records均snake_case，分析row包含series_id/history/current_points/fit/thresholds；fit= status,mm_per_year,pp_per_year,residual_sd,origin,intercept,slope,last_date；thresholds=threshold_mm,status,crossing_date,year,years；API實作時保持相同欄名。
- [x] 測試default batch、月份矩陣預設不載入、count子表預設收起、連續30年及y>=4、失敗提示。
```tsx
expect(screen.getByRole('button',{name:'批次計算'})).toBeVisible();
expect(screen.queryByRole('table',{name:'月度矩陣'})).not.toBeInTheDocument();
```
- [x] 以MUI固定側欄六頁、Plotly圖，批次預覽保存、資料表/匯出；database編修刪除、xlsx差異選擇；matrix按需分頁；TL歷史及交點10/20/50；dashboard雙榜色條；count連續年份/輸入範圍/收合；annual單位切換。
- [x] 舊WearCalculatorView保留命名LegacyWearCalculatorView，透過舊紀錄唯讀入口可檢視；新預設六頁，不讓隱藏舊view同時發請求。
- [x] `$env:NODE_USE_SYSTEM_CA='1'; npm exec vitest run ...`與npm run build。處理真正錯誤，不放寬ts設定或SSL。
- [x] 提交本task檔案並回報。

## Task 5: 整合、審閱與真資料驗證

**Files:** 上述檔案及docs/requests/2026-11-11-wear-calculator-gap-analysis.md、此plan。
- [x] 確認所有介面欄名一致、修復整合、snapshot消毒finite數值。檢查批次->保存->月度->analysis->export一致。
- [x] 運行新pytest、舊29項wear與frontend tests/build；使用指定真報表唯讀preview及暫存DB流程，不碰正式DB。
- [x] 獨立審閱spec compliance與code quality，修復實質問題後重跑受影響測試。
- [x] 更新request/Linear實際結果、限制、未提交檔案；完成提交並保留使用者metadata修改。

## Self-review

所有六頁/來源/幾何/週期/同步/矩陣/舊相容均分配到Task1–5。Task1提供領域及repo，Task2提供adapter，Task3整合API與XLSX，Task4只改前端，Task5驗證。Task1/2/4各自檔案獨立但Task4須遵守Task3契約。缺失欄位以spec為準補全，不減功能。

## Final validation and deviations

- 新monthly模型／repository／ingest／API／Excel：51 passed。
- 既有wear、report preflight/export回歸：111 passed（210.20秒）。
- 前端：最終新12＋舊15測試，共27 passed；tsc＋Vite production build成功，4108 modules／2m26s。
- 實際Playwright開啟六頁，pageerror=[]；真TKS經暫存DB/Excel/API往返，4月值／46 roster／42空白。
- 全backend套件嘗試後因大量耗時中止，不宣稱整套通過；採相稱風險的上述目標測試。
- 未保留初始RED輸出，僅宣稱已驗證的最終測試結果。
- 大匯出於worker使用快照、列／sheet/save邊界檢查取消；ZIP save當下不能即時中斷，完成後會丟棄已取消輸出。
- TWL四個0.1m C/R缺口維持阻擋；DRL缺DT wide sheet、SIL未就緒。metadata不靜默修正。
- 所有正式功能在本分支完成；不推送、不合併、不寫正式DB。使用者現有metadata修改保留。
