# DRL Metadata 審查用基準

`DRL metadata.xlsx` 是 Git commit `3efea8e9d8432a113b25935deee32cde36f13be2` 內 `config/DRL metadata.xlsx` 的逐位元組副本，SHA-256 為 `86005c57cb279d72ee0f39772c9331d4a8a8acdf07c3ed56397bcc51fe6c23ef`。本處供隔離驗證使用。現行 `config/DRL metadata.xlsx` 的 SHA-256 為 `9ce0a1383f76f115e4e848a2867de6223d8c645bec9199f044dc20c1316a091d`。

`DRL PL!D5:E5` 保留 42,522–42,548 m，基準的 `F5:G5` 留空。`DRL PL Brackets!A39:C40` 記錄 42,522 m 的 `481-035` 與 42,548 m 的 `482-003`。`TL Boundaries` 第 7、8 列分別記錄 PL TL 481 的 41,455–42,522 m 以及 PL TL 482 的 42,548–42,704 m。兩筆已列界限之間沒有 TL。現行工作簿的 `F5:G5` 為 `Y` 與數值 `481482`，驗證器因此擋下分析。若另有文件確認該段為 481／482 overlap，Excel 可在 G5 用文字 `481, 482` 表示。隔離測試確認該格式可讀取。

DRL UT 真實 CSV 有 200 列缺 Class，涉及 43,599.2、43,599.4、43,599.6、43,599.8、44,300.2、44,300.4、44,300.6、44,300.8 m。請核對 `Exception Boundarys` 的實際 Open／Tunnel 轉換點，分別在既有端點 43,599／43,600 m 及 44,300／44,301 m 之間。基準保留來源界限。
