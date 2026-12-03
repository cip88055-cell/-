-- ============================================================================
-- 台灣高鐵智慧線上訂位系統 - 完整資料庫 DDL / DML / VIEW / INDEX 腳本
-- 符合規格書要求：CREATE TABLE, ALTER TABLE, INSERT, VIEW, INDEX, QUERY
-- ============================================================================

CREATE DATABASE IF NOT EXISTS thsr_db DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE thsr_db;

-- 1. 會員資料表 (Member)
CREATE TABLE Member (
    member_id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(50) NOT NULL,
    phone VARCHAR(20) NOT NULL UNIQUE,
    email VARCHAR(100) NOT NULL UNIQUE,
    password VARCHAR(255) NOT NULL,
    register_date DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 2. 車站資料表 (Station)
CREATE TABLE Station (
    station_id INT PRIMARY KEY,
    station_name VARCHAR(30) NOT NULL UNIQUE,
    city VARCHAR(30) NOT NULL
);

-- 3. 列車基本資料表 (Train)
CREATE TABLE Train (
    train_id INT AUTO_INCREMENT PRIMARY KEY,
    train_number VARCHAR(10) NOT NULL UNIQUE,
    train_type VARCHAR(20) NOT NULL,
    capacity INT NOT NULL DEFAULT 989
);

-- 4. 座位實體資料表 (Seat)
CREATE TABLE Seat (
    seat_id INT AUTO_INCREMENT PRIMARY KEY,
    train_id INT NOT NULL,
    car_number INT NOT NULL,
    seat_number VARCHAR(5) NOT NULL,
    seat_type VARCHAR(20) NOT NULL,
    FOREIGN KEY (train_id) REFERENCES Train(train_id) ON DELETE CASCADE
);

-- 5. 每日發車班次表 (TrainSchedule)
CREATE TABLE TrainSchedule (
    schedule_id INT AUTO_INCREMENT PRIMARY KEY,
    train_id INT NOT NULL,
    travel_date DATE NOT NULL,
    departure_time TIME NOT NULL,
    arrival_time TIME NOT NULL,
    FOREIGN KEY (train_id) REFERENCES Train(train_id) ON DELETE CASCADE
);

-- 6. 班次停靠站與站序表 (ScheduleStop)
CREATE TABLE ScheduleStop (
    stop_id INT AUTO_INCREMENT PRIMARY KEY,
    schedule_id INT NOT NULL,
    station_id INT NOT NULL,
    stop_sequence INT NOT NULL,
    arrival_time TIME,
    departure_time TIME,
    FOREIGN KEY (schedule_id) REFERENCES TrainSchedule(schedule_id) ON DELETE CASCADE,
    FOREIGN KEY (station_id) REFERENCES Station(station_id)
);

-- 7. 訂位主檔 (Booking)
CREATE TABLE Booking (
    booking_id INT AUTO_INCREMENT PRIMARY KEY,
    member_id INT NOT NULL,
    booking_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    total_amount DECIMAL(10, 2) NOT NULL,
    booking_status VARCHAR(20) DEFAULT 'PAID',
    FOREIGN KEY (member_id) REFERENCES Member(member_id)
);

-- 8. 車票明細檔 (Ticket) - 雙外鍵綁定上下車停靠站以防超賣
CREATE TABLE Ticket (
    ticket_id INT AUTO_INCREMENT PRIMARY KEY,
    booking_id INT NOT NULL,
    schedule_id INT NOT NULL,
    seat_id INT NULL,
    passenger_name VARCHAR(50) NOT NULL,
    seat_number VARCHAR(5) NOT NULL,
    ticket_type VARCHAR(20) DEFAULT '全票',
    ticket_price DECIMAL(10, 2) NOT NULL,
    ticket_status VARCHAR(20) DEFAULT 'CONFIRMED',
    boarding_stop_id INT NOT NULL,
    alighting_stop_id INT NOT NULL,
    FOREIGN KEY (booking_id) REFERENCES Booking(booking_id) ON DELETE CASCADE,
    FOREIGN KEY (schedule_id) REFERENCES TrainSchedule(schedule_id),
    FOREIGN KEY (seat_id) REFERENCES Seat(seat_id),
    FOREIGN KEY (boarding_stop_id) REFERENCES ScheduleStop(stop_id),
    FOREIGN KEY (alighting_stop_id) REFERENCES ScheduleStop(stop_id)
);

-- 9. 金流付款紀錄表 (Payment)
CREATE TABLE Payment (
    payment_id INT AUTO_INCREMENT PRIMARY KEY,
    booking_id INT NOT NULL UNIQUE,
    payment_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    payment_method VARCHAR(30) NOT NULL,
    payment_amount DECIMAL(10, 2) NOT NULL,
    payment_status VARCHAR(20) DEFAULT 'SUCCESS',
    FOREIGN KEY (booking_id) REFERENCES Booking(booking_id) ON DELETE CASCADE
);

-- 10. 客服知識庫 (FAQ_Knowledge)
CREATE TABLE FAQ_Knowledge (
    faq_id INT AUTO_INCREMENT PRIMARY KEY,
    category VARCHAR(50) NOT NULL,
    question VARCHAR(255) NOT NULL,
    answer TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 11. 客服諮詢歷程表 (CustomerServiceLog)
CREATE TABLE CustomerServiceLog (
    log_id INT AUTO_INCREMENT PRIMARY KEY,
    member_id INT NOT NULL,
    matched_faq_id INT NULL,
    user_query TEXT NOT NULL,
    bot_response TEXT NOT NULL,
    feedback_rating INT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (member_id) REFERENCES Member(member_id),
    FOREIGN KEY (matched_faq_id) REFERENCES FAQ_Knowledge(faq_id)
);

-- ============================================================================
-- ALTER TABLE 語法展示 (規格書第 10 頁規定項目)
-- ============================================================================
ALTER TABLE Member ADD COLUMN loyalty_points INT DEFAULT 0 AFTER register_date;
ALTER TABLE Ticket ADD CONSTRAINT chk_ticket_price CHECK (ticket_price >= 0);

-- ============================================================================
-- CREATE INDEX 索引優化 (規格書加分項目 +2 分 & 口試必考第 4 題)
-- ============================================================================
CREATE INDEX idx_schedule_stop_station_time ON ScheduleStop(station_id, departure_time);
CREATE INDEX idx_ticket_schedule_seat ON Ticket(schedule_id, seat_number);

-- ============================================================================
-- CREATE VIEW 檢視表 (規格書加分項目 +2 分)
-- ============================================================================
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

-- ============================================================================
-- 測試種子資料 (Seed Data)
-- ============================================================================
INSERT INTO Station (station_id, station_name, city) VALUES
(1, '南港', '台北市'), (2, '台北', '台北市'), (3, '板橋', '新北市'),
(4, '桃園', '桃園市'), (5, '新竹', '新竹縣'), (6, '苗栗', '苗栗縣'),
(7, '台中', '台中市'), (8, '彰化', '彰化縣'), (9, '雲林', '雲林縣'),
(10, '嘉義', '嘉義縣'), (11, '台南', '台南市'), (12, '左營', '高雄市');

INSERT INTO Member (member_id, name, phone, email, password) VALUES
(1001, '王大明', '0912-345-678', 'daming.wang@example.com', 'hashed_pw_123');
