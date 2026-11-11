# 月度磨耗 Metadata 分類核對

唯讀核對完整 TL 權威區間與 Exception Boundarys 的 C/R 欄；所有座標單位為公尺。

TWL 真報表實測 22 個 TL，而 TWL/Mainline/UT 完整 roster 亦為 22 個；TKS 真報表實測 4 個 TL，TKL/TKS/DT 完整 roster 亦為 4 個。因此下表為兩份實測報表完整 TL 清單，包含 TWL 四個真正分類缺口。

|線路|分支|方向|TL|分類|OCS 未覆蓋正長度區間（m）|
|---|---|---|---|---|---|
|TWL|Mainline|UT|45|unknown|[[11902.9, 11903.0]]|
|TWL|Mainline|UT|57|OCS|[]|
|TWL|Mainline|UT|37|OCS|[]|
|TWL|Mainline|UT|59|unknown|[[15894.9, 15895.0]]|
|TWL|Mainline|UT|33|unknown|[[6458.0, 6458.1]]|
|TWL|Mainline|UT|1|OCS|[]|
|TWL|Mainline|UT|35|OCS|[]|
|TWL|Mainline|UT|19|OCS|[]|
|TWL|Mainline|UT|21|OCS|[]|
|TWL|Mainline|UT|27|OCS|[]|
|TWL|Mainline|UT|11|OCS|[]|
|TWL|Mainline|UT|49|OCS|[]|
|TWL|Mainline|UT|17|OCS|[]|
|TWL|Mainline|UT|51|unknown|[[12789.9, 12790.0]]|
|TWL|Mainline|UT|55|OCS|[]|
|TWL|Mainline|UT|41|OCS|[]|
|TWL|Mainline|UT|53|OCS|[]|
|TWL|Mainline|UT|29|OCS|[]|
|TWL|Mainline|UT|39|OCS|[]|
|TWL|Mainline|UT|13|OCS|[]|
|TWL|Mainline|UT|15|OCS|[]|
|TWL|Mainline|UT|25|OCS|[]|
|TKL|TKS|DT|582|OCS|[]|
|TKL|TKS|DT|580|OCS|[]|
|TKL|TKS|DT|590|OCS|[]|
|TKL|TKS|DT|584|OCS|[]|

## 原因與修正

wide provider 將區間端點獨立為零長度 closed-both 原子。初版分類對零長度原子一律 unknown，造成錯誤阻擋；已修正為端點存在明確 OCS 區間覆蓋即可證明分類。ORCR 仍只接受正長度交集，單一接點不算。

TWL 其餘 18 個 TL 有完整 OCS 依據；TL 33、45、51、59 各有 0.1 m 正長度缺口，不能默認 OCS。TKS 四個 TL 均有完整 OCS 依據。沒有改動任何來源 workbook。

未進行單位轉換、四捨五入或猜測間隙分類；TKS workbook 的 Line=TKS，維持 parent TKL / branch TKS / DT。JSON 明細保留 C/R 邊界原始值、完整權威原子及 metadata fingerprint。

本文件保留可審閱的缺口摘要。完整原子／邊界 JSON 留在本機 `outputs/wear-monthly-classification-audit-2026-11-11.json`，不將整份來源資料加入開發 diff。
