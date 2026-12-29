-- ============================================================================
-- 台灣高鐵智慧線上訂位系統 - Microsoft SQL Server (T-SQL) 10張表精簡版建表腳本
-- 完全對應最新 ER Model（移除 Payment 表與冗餘欄位，嚴格符合 3NF）
-- ============================================================================

IF EXISTS (SELECT * FROM sys.databases WHERE name = 'thsr_db')
BEGIN
    ALTER DATABASE thsr_db SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
    DROP DATABASE thsr_db;
END
GO

CREATE DATABASE thsr_db;
GO

USE thsr_db;
GO

-- 1. 會員資料表 (Member)
CREATE TABLE Member (
    member_id INT IDENTITY(1001, 1) PRIMARY KEY,
    name NVARCHAR(50) NOT NULL,
    phone VARCHAR(20) NOT NULL UNIQUE,
    email VARCHAR(100) NOT NULL UNIQUE,
    password VARCHAR(255) NOT NULL,
    register_date DATETIME DEFAULT GETDATE()
);
GO

-- 2. 車站資料表 (Station)
CREATE TABLE Station (
    station_id INT PRIMARY KEY,
    station_name NVARCHAR(30) NOT NULL UNIQUE,
    city NVARCHAR(30) NOT NULL
);
GO

-- 3. 列車基本資料表 (Train)
CREATE TABLE Train (
    train_id INT IDENTITY(1, 1) PRIMARY KEY,
    train_number VARCHAR(10) NOT NULL UNIQUE,
    train_type NVARCHAR(20) NOT NULL
);
GO

-- 4. 座位實體資料表 (Seat)
CREATE TABLE Seat (
    seat_id INT IDENTITY(1, 1) PRIMARY KEY,
    train_id INT NOT NULL,
    car_number INT NOT NULL,
    seat_number VARCHAR(5) NOT NULL,
    seat_type NVARCHAR(20) NOT NULL,
    FOREIGN KEY (train_id) REFERENCES Train(train_id) ON DELETE CASCADE
);
GO

-- 5. 每日發車班次表 (TrainSchedule)
CREATE TABLE TrainSchedule (
    schedule_id INT IDENTITY(101, 1) PRIMARY KEY,
    train_id INT NOT NULL,
    travel_date DATE NOT NULL,
    FOREIGN KEY (train_id) REFERENCES Train(train_id) ON DELETE CASCADE
);
GO

-- 6. 班次停靠站與站序表 (ScheduleStop)
CREATE TABLE ScheduleStop (
    stop_id INT IDENTITY(1, 1) PRIMARY KEY,
    schedule_id INT NOT NULL,
    station_id INT NOT NULL,
    stop_sequence INT NOT NULL,
    arrival_time TIME,
    departure_time TIME,
    FOREIGN KEY (schedule_id) REFERENCES TrainSchedule(schedule_id) ON DELETE CASCADE,
    FOREIGN KEY (station_id) REFERENCES Station(station_id)
);
GO

-- 7. 訂位主檔 (Booking) - 總金額改由 Ticket.ticket_price 聚合計算，消除遞移相依
CREATE TABLE Booking (
    booking_id INT IDENTITY(882104, 1) PRIMARY KEY,
    member_id INT NOT NULL,
    booking_time DATETIME DEFAULT GETDATE(),
    booking_status VARCHAR(20) DEFAULT 'PAID',
    FOREIGN KEY (member_id) REFERENCES Member(member_id)
);
GO

-- 8. 車票明細檔 (Ticket) - 透過 seat_id 關聯座位，透過 boarding/alighting_stop_id 關聯班次與區間
CREATE TABLE Ticket (
    ticket_id INT IDENTITY(501, 1) PRIMARY KEY,
    booking_id INT NOT NULL,
    seat_id INT NOT NULL,
    boarding_stop_id INT NOT NULL,
    alighting_stop_id INT NOT NULL,
    ticket_type NVARCHAR(20) DEFAULT N'全票',
    ticket_price DECIMAL(10, 2) NOT NULL CHECK (ticket_price >= 0),
    ticket_status NVARCHAR(20) DEFAULT N'未取票',
    FOREIGN KEY (booking_id) REFERENCES Booking(booking_id) ON DELETE CASCADE,
    FOREIGN KEY (seat_id) REFERENCES Seat(seat_id),
    FOREIGN KEY (boarding_stop_id) REFERENCES ScheduleStop(stop_id),
    FOREIGN KEY (alighting_stop_id) REFERENCES ScheduleStop(stop_id)
);
GO

-- 9. 客服知識庫 (FAQ_Knowledge)
CREATE TABLE FAQ_Knowledge (
    faq_id INT IDENTITY(1, 1) PRIMARY KEY,
    category NVARCHAR(50) NOT NULL,
    question NVARCHAR(255) NOT NULL,
    answer NVARCHAR(MAX) NOT NULL,
    updated_at DATETIME DEFAULT GETDATE()
);
GO

-- 10. 客服諮詢歷程表 (CustomerServiceLog)
CREATE TABLE CustomerServiceLog (
    log_id INT IDENTITY(1, 1) PRIMARY KEY,
    member_id INT NOT NULL,
    matched_faq_id INT NULL,
    user_query NVARCHAR(MAX) NOT NULL,
    bot_response NVARCHAR(MAX) NOT NULL,
    feedback_rating INT NULL,
    created_at DATETIME DEFAULT GETDATE(),
    FOREIGN KEY (member_id) REFERENCES Member(member_id),
    FOREIGN KEY (matched_faq_id) REFERENCES FAQ_Knowledge(faq_id)
);
GO

-- ============================================================================
-- 索引與檢視表優化 (INDEX & VIEW)
-- ============================================================================
CREATE INDEX idx_schedule_stop_station_time ON ScheduleStop(station_id, departure_time);
CREATE INDEX idx_ticket_seat_stops ON Ticket(seat_id, boarding_stop_id, alighting_stop_id);
GO

CREATE VIEW vw_TrainTimetable AS
SELECT 
    ts.schedule_id,
    ts.travel_date,
    t.train_number,
    t.train_type,
    st.station_name,
    ss.stop_sequence,
    ss.arrival_time,
    ss.departure_time
FROM TrainSchedule ts
JOIN Train t ON ts.train_id = t.train_id
JOIN ScheduleStop ss ON ts.schedule_id = ss.schedule_id
JOIN Station st ON ss.station_id = st.station_id;
GO

-- ============================================================================
-- 寫入 10 張資料表完整測試種子資料 (Seed Data)
-- ============================================================================
INSERT INTO Station (station_id, station_name, city) VALUES
(1, N'南港', N'台北市'), (2, N'台北', N'台北市'), (3, N'板橋', N'新北市'),
(4, N'桃園', N'桃園市'), (5, N'新竹', N'新竹縣'), (6, N'苗栗', N'苗栗縣'),
(7, N'台中', N'台中市'), (8, N'彰化', N'彰化縣'), (9, N'雲林', N'雲林縣'),
(10, N'嘉義', N'嘉義縣'), (11, N'台南', N'台南市'), (12, N'左營', N'高雄市');

INSERT INTO Member (name, phone, email, password) VALUES
(N'王大明', '0912-345-678', 'daming.wang@example.com', 'hashed_pw_123');

INSERT INTO Train (train_number, train_type) VALUES
('0669', N'直達班次'),
('0849', N'全線班次'),
('0675', N'推薦離峰');

-- 建立第 6 車廂（標準車廂 25 席）與第 7 車廂（商務車廂 25 席）
INSERT INTO Seat (train_id, car_number, seat_number, seat_type) VALUES
(1, 6, '1A', N'標準座-靠窗'), (1, 6, '1B', N'標準座-中間'), (1, 6, '1C', N'標準座-走道'), (1, 6, '1D', N'標準座-走道'), (1, 6, '1E', N'標準座-靠窗'),
(1, 6, '2A', N'標準座-靠窗'), (1, 6, '2B', N'標準座-中間'), (1, 6, '2C', N'標準座-走道'), (1, 6, '2D', N'標準座-走道'), (1, 6, '2E', N'標準座-靠窗'),
(1, 6, '3A', N'標準座-靠窗'), (1, 6, '3B', N'標準座-中間'), (1, 6, '3C', N'標準座-走道'), (1, 6, '3D', N'標準座-走道'), (1, 6, '3E', N'標準座-靠窗'),
(1, 6, '4A', N'標準座-靠窗'), (1, 6, '4B', N'標準座-中間'), (1, 6, '4C', N'標準座-走道'), (1, 6, '4D', N'標準座-走道'), (1, 6, '4E', N'標準座-靠窗'),
(1, 6, '5A', N'標準座-靠窗'), (1, 6, '5B', N'標準座-中間'), (1, 6, '5C', N'標準座-走道'), (1, 6, '5D', N'標準座-走道'), (1, 6, '5E', N'標準座-靠窗');

INSERT INTO TrainSchedule (train_id, travel_date) VALUES
(1, '2026-12-15'),
(2, '2026-12-15'),
(3, '2026-12-15');

INSERT INTO ScheduleStop (schedule_id, station_id, stop_sequence, arrival_time, departure_time) VALUES
(101, 2, 2, '18:08:00', '18:11:00'),
(101, 7, 7, '18:58:00', '19:00:00'),
(101, 12, 12, '20:05:00', '20:05:00');

INSERT INTO FAQ_Knowledge (category, question, answer) VALUES
(N'退改票規章', N'退票手續費與相關規定', N'高鐵退票規定：列車出發前 30 分鐘皆可辦理退票，每張車票酌收手續費 NT$ 20 元，餘款依原付款方式退回。'),
(N'乘車與行李', N'行李攜帶尺寸與重量限制', N'每位旅客隨身攜帶物品，每件長寬高總和不得超過 220 公分，單件重量不超過 40 公斤，車廂前後均設有大件行李區。'),
(N'優惠票務', N'早鳥優惠折扣時程', N'高鐵早鳥優惠於乘車日前 5 至 28 天限量發售，依班次提供 65 折、8 折及 9 折優惠，越早訂購折扣越多。');

INSERT INTO Booking (member_id, booking_status) VALUES
(1001, 'PAID');

INSERT INTO Ticket (booking_id, seat_id, boarding_stop_id, alighting_stop_id, ticket_type, ticket_price, ticket_status) VALUES
(882104, 3, 1, 3, N'全票', 1490.00, N'已取票'),
(882104, 6, 1, 3, N'學生票', 745.00, N'未取票');

INSERT INTO CustomerServiceLog (member_id, matched_faq_id, user_query, bot_response, feedback_rating) VALUES
(1001, 1, N'請問退票手續費怎麼算？', N'高鐵退票規定：列車出發前 30 分鐘皆可辦理退票，每張車票酌收手續費 NT$ 20 元，餘款將依原付款方式退回。', 5);
GO
