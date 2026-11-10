# Stagger／Wire Calculator 核准設計實作計畫

- 日期：2026-11-09
- Linear：DAV-30
- 使用者已回覆 approve，核准 docs/requests/2026-11-09-stagger-wear-design.md。
- writing-plans 技能未列於本工作階段目錄，且在本機 skills 搜尋未找到；以本檔記錄可執行步驟，不因此中斷已授權工作。

## 執行步驟

1. Stagger 子代理：以 ai、ib 明確兩側聚合結果；補缺 key／n/a、OR與負Allowable回歸；每公式獨立狀態、P數值signed比較、說明與匯出一致。
2. Wire backend 子代理：在complete-cycle解析前核對報表實際context及選項；TKS錯選EAL優先給路線診斷，不放寬現有計算scope；補filename／Summary／metadata矛盾及EAL/TML回歸。
3. Wire frontend 子代理：精確說明TL已存在與wear consumer缺口、median資料限制；核對並修復既有4項前端測試失敗。
4. 主代理整合：審閱diff、真TKS報表驗證、focused backend/frontend、TypeScript/Vite build、必要視覺檢查；記錄實際結果與未解依賴。
5. 同步需求文件與Linear，保持原始metadata、raw、report及DB不變。

## 第二階段依賴

其他線完整計算依核准設計需要scope／overlap量測分配、cycle segments、wire geometry及完整raw輸入；現有Excel的TL邊界不能代替這些商業政策。本階段完成Stagger及Wire匯入保護，不宣稱其他線完整計算已完成；需求／Linear明列下一個可執行action與依賴。

## 後續釐清與既有來源

使用者確認overlap同時計各TL、全線geometry沿13.2mm／r6.6／120mm²，並明示TOV1050使用Exception Generator既有U1/D1等task。已核實22筆TOV1050_RUN_PRESETS及現行partialcycle保存政策。撤回等待使用者定義cycle的前置條件，後續應重用既有run來源、新增獨立wide raw adapter，保留TOV640 EAL/TML/LMC。

## 第二階段執行（使用者已批准）

1. 共用run JSON及Python coverage helper，保持22任務、部分任務政策。
2. 獨立wide fullraw engine，全部active TL、closure、source row、多檔穩定統計。
3. raw multipart preview/save API；後端重建digest、獨立版本、atomic TOV1050 cycle保存與歷史。
4. Wire UI切換legacy reports／TOV1050 raw，逐檔preset、結果／coverage／audit、保存歷史與CSV。
5. 真TWL兩檔oracle、隔離DB API測試、legacy regression、frontend測試與build；更新需求與DAV-30。

## 第二階段完成紀錄

步驟1–5已實作並驗證，詳request最後章節與outputs/verification-2026-11-09。新後端21／Wire回歸253／Stagger31通過，本回合前端21、TS／Vite build及1366／600／390px視覺通過；真TWL兩raw oracle及API重建保存／history通過。原始檔／正式DB未改，尚未commit或打包。
