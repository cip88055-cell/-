# 台灣高鐵智慧線上訂位系統 (THSR Smart Booking System)

輔仁大學資訊工程學系 114學年度第一學期《資料庫系統概論》期末專題

## 🌐 線上網頁 Demo 連結
👉 **[點擊直接開啟高鐵訂位系統網頁](file:///C:/Users/%E6%A2%81%E9%88%9E%E6%83%A0/Desktop/thsr-backend/index.html)**

---

## 📁 專案目錄結構 (Project Structure)
* **`index.html` / `frontend/index.html`**：前端單頁互動系統（車次查詢、2+3 互動劃位、會員專區、營運統計報表、SQL 交易日誌）。
* **`backend/server.js`**：Node.js + Express 後端 RESTful API 伺服器，連接 MySQL 資料庫並實作 ACID 交易控制（`BEGIN TRANSACTION` / `COMMIT` / `ROLLBACK`）。
* **`database/schema.sql`**：完整關聯式資料庫建表腳本（包含 11 張 3NF 資料表、`ALTER TABLE`、`CREATE VIEW`、`CREATE INDEX` 與測試種子資料）。

---

## 💡 核心資料庫設計亮點
1. **正規化架構（3NF）**：涵蓋會員、車站、列車、班次、停靠站序、座位、訂單、票券、金流與智慧客服知識庫共 11 個實體。
2. **防重疊劃位演算法**：透過 `ScheduleStop.stop_sequence` 站序比對與集合反向排除法，防止同一班車在重疊乘車區間內重複超賣。
3. **ACID 交易一致性**：將 `Booking`、`Ticket` 與 `Payment` 封裝於單一資料庫交易區塊中，杜絕幽靈訂單。
4. **營運數據分析**：運用 `COUNT()`、`SUM()`、`AVG()` 搭配 `GROUP BY ... HAVING` 篩選熱門班次與統計總營收。# -
