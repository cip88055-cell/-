# 台灣高鐵智慧線上訂位系統 (THSR Smart Booking System)

輔仁大學資訊工程學系 114學年度第一學期《資料庫系統概論》期末專題

## 🌐 線上網頁 Demo 連結
👉 **[點擊直接開啟高鐵訂位系統網頁](https://cip88055-cell.github.io/-/)**

---

## 📁 專案目錄結構 (Project Structure)
* **`index.html` / `frontend/index.html`**：前端單頁互動系統（車次查詢、2+3 互動劃位、會員專區、營運統計報表、SQL 交易日誌）。
* **`backend/server.js`**：Node.js + Express 後端 RESTful API 伺服器，連接 MySQL 資料庫並實作 ACID 交易控制（`BEGIN TRANSACTION` / `COMMIT` / `ROLLBACK`）。
* **`database/schema.sql`**：完整關聯式資料庫建表腳本（包含 11 張 3NF 資料表、`ALTER TABLE`、`CREATE VIEW`、`CREATE INDEX` 與測試種子資料）。

---

## 🚀 本機端 MySQL 資料庫連線啟動步驟
1. 啟動 **XAMPP** 的 `Apache` 與 `MySQL` 服務，並於 `phpMyAdmin` 匯入 `database/schema.sql`。
2. 進入 `backend` 資料夾啟動後端伺服器：
   
```bash
   npm install
   node server.js
