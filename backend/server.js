/**
 * 台灣高鐵智慧線上訂位系統 - 後端 RESTful API 伺服器
 * 技術架構：Node.js + Express + mysql2/promise (支援 ACID 交易控制)
 * 對應章節：2.3 SQL Script & 3.1 Source Code
 */

const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

// ==========================================
// 1. MySQL 資料庫連線池設定 (Connection Pool)
// ==========================================
const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '', // XAMPP 預設空密碼
  database: process.env.DB_NAME || 'thsr_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

// 測試資料庫連線狀態
(async () => {
  try {
    const conn = await pool.getConnection();
    console.log('✅ 成功連接 MySQL 資料庫 (thsr_db)');
    conn.release();
  } catch (err) {
    console.error('❌ 資料庫連線失敗，請檢查設定：', err.message);
  }
})();

// ==========================================
// 1.5 API 端點：會員註冊與登入 (寫入與查詢 Member 資料表)
// ==========================================
app.post('/api/register', async (req, res) => {
  const { name, phone, email, password } = req.body;

  try {
    // 檢查信箱或手機是否已存在
    const [existing] = await pool.execute(
      'SELECT member_id FROM Member WHERE email = ? OR phone = ?',
      [email, phone]
    );
    if (existing.length > 0) {
      return res.status(400).json({ success: false, message: '此電子信箱或手機號碼已註冊！' });
    }

    // 寫入真實 MySQL 的 Member 資料表
    const [result] = await pool.execute(
      `INSERT INTO Member (name, phone, email, password, register_date, loyalty_points)
       VALUES (?, ?, ?, ?, NOW(), 0)`,
      [name, phone, email, password]
    );

    res.json({
      success: true,
      member: {
        memberId: result.insertId,
        name,
        phone,
        email,
        loyaltyPoints: 0
      },
      message: '會員註冊成功並已寫入 MySQL 資料庫！'
    });
  } catch (error) {
    console.error('會員註冊錯誤:', error);
    res.status(500).json({ success: false, message: '註冊失敗', error: error.message });
  }
});

app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;

  try {
    const [rows] = await pool.execute(
      `SELECT member_id AS memberId, name, phone, email, register_date AS registerDate, loyalty_points AS loyaltyPoints
       FROM Member WHERE email = ? AND password = ?`,
      [email, password]
    );

    if (rows.length === 0) {
      return res.status(401).json({ success: false, message: '帳號或密碼錯誤！' });
    }

    res.json({
      success: true,
      member: rows[0],
      message: '會員登入驗證成功！'
    });
  } catch (error) {
    console.error('會員登入錯誤:', error);
    res.status(500).json({ success: false, message: '登入失敗', error: error.message });
  }
});

// ==========================================
// 2. API 端點：查詢可用班次 (雙表自關聯 JOIN)
// ==========================================
app.get('/api/trains', async (req, res) => {
  const { startStationId, endStationId, travelDate, travelTime } = req.query;

  try {
    const sql = `
      SELECT 
        s.schedule_id,
        t.train_number,
        t.train_type,
        st1.stop_id AS boarding_stop_id,
        st2.stop_id AS alighting_stop_id,
        st1.departure_time,
        st2.arrival_time,
        st1.stop_sequence AS start_seq,
        st2.stop_sequence AS end_seq
      FROM TrainSchedule s
      JOIN Train t ON s.train_id = t.train_id
      JOIN ScheduleStop st1 ON s.schedule_id = st1.schedule_id AND st1.station_id = ?
      JOIN ScheduleStop st2 ON s.schedule_id = st2.schedule_id AND st2.station_id = ?
      WHERE s.travel_date = ?
        AND st1.departure_time >= ?
        AND st1.stop_sequence < st2.stop_sequence
      ORDER BY st1.departure_time ASC
    `;

    const [rows] = await pool.execute(sql, [
      startStationId,
      endStationId,
      travelDate,
      travelTime || '00:00'
    ]);

    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('查詢班次錯誤:', error);
    res.status(500).json({ success: false, message: '查詢班次失敗', error: error.message });
  }
});

// ==========================================
// 3. API 端點：防超賣檢查 + ACID 交易訂票
// ==========================================
app.post('/api/bookings', async (req, res) => {
  const {
    memberId,
    scheduleId,
    seats, // 例如: ['1A', '1B']
    boardingStopId,
    alightingStopId,
    reqStartSeq,
    reqEndSeq,
    singlePrice,
    paymentMethod
  } = req.body;

  // 從連線池取得獨立連線以執行 Transaction
  const connection = await pool.getConnection();

  try {
    // 啟動資料庫交易 (Atomicity 原子性保護)
    await connection.beginTransaction();

    // 步驟 A：逐一檢查欲劃座位在目標區間是否發生重疊衝突
    const conflictSql = `
      SELECT COUNT(*) AS conflict_count
      FROM Ticket t
      JOIN ScheduleStop ss_start ON t.boarding_stop_id = ss_start.stop_id
      JOIN ScheduleStop ss_end   ON t.alighting_stop_id = ss_end.stop_id
      WHERE t.schedule_id = ?
        AND t.seat_number = ?
    // 步驟 C：逐筆寫入車票明細檔 (Ticket)，並自動關聯 Seat 表的 seat_id
    const [schedRows] = await connection.execute(
      `SELECT train_id FROM TrainSchedule WHERE schedule_id = ?`,
      [scheduleId]
    );
    const trainId = schedRows.length > 0 ? schedRows[0].train_id : 1;

    for (let i = 0; i < seats.length; i++) {
      const seatNum = seats[i];

      // 查詢該列車對應座位的 seat_id，若尚未建立則自動補建一筆
      let [seatRows] = await connection.execute(
        `SELECT seat_id FROM Seat WHERE train_id = ? AND seat_number = ? LIMIT 1`,
        [trainId, seatNum]
      );

      let resolvedSeatId = null;
      if (seatRows.length > 0) {
        resolvedSeatId = seatRows[0].seat_id;
      } else {
        const seatType = (seatNum.endsWith('A') || seatNum.endsWith('E')) ? '標準座-靠窗' : (seatNum.endsWith('B') ? '標準座-中間' : '標準座-走道');
        const [newSeatRes] = await connection.execute(
          `INSERT INTO Seat (train_id, car_number, seat_number, seat_type) VALUES (?, 6, ?, ?)`,
          [trainId, seatNum, seatType]
        );
        resolvedSeatId = newSeatRes.insertId;
      }

      await connection.execute(
        `INSERT INTO Ticket (
          booking_id, schedule_id, seat_id, passenger_name, seat_number,
          ticket_type, ticket_price, ticket_status, boarding_stop_id, alighting_stop_id
        ) VALUES (?, ?, ?, ?, ?, '全票', ?, 'CONFIRMED', ?, ?)`,
        [
          newBookingId,
          scheduleId,
          resolvedSeatId,
          `乘客${i + 1}`,
          seatNum,
          singlePrice,
          boardingStopId,
          alightingStopId
        ]
      );
    }

    // 步驟 D：寫入金流付款紀錄 (Payment)
    await connection.execute(
      `INSERT INTO Payment (booking_id, payment_time, payment_method, payment_amount, payment_status)
       VALUES (?, NOW(), ?, ?, 'SUCCESS')`,
      [newBookingId, paymentMethod || 'CreditCard', totalAmount]
    );

    // 所有步驟皆無誤，正式提交交易！
    await connection.commit();

    res.json({
      success: true,
      bookingId: newBookingId,
      totalAmount,
      message: '劃位與付款交易成功完成'
    });

  } catch (error) {
    // 發生任何衝突或異常，全面回滾撤銷，避免產生幽靈訂單
    await connection.rollback();
    console.error('訂票交易失敗並已回滾:', error.message);
    res.status(400).json({ success: false, message: error.message });
  } finally {
    // 釋放連線回連線池
    connection.release();
  }
});

// ==========================================
// 4. API 端點：營運聚合統計 (COUNT, SUM, AVG + GROUP BY HAVING)
// ==========================================
app.get('/api/analytics', async (req, res) => {
  const minTickets = parseInt(req.query.minTickets) || 2;

  try {
    const sql = `
      SELECT 
        ts.schedule_id,
        t.train_number,
        COUNT(tk.ticket_id) AS sold_tickets,
        SUM(tk.ticket_price) AS total_revenue,
        ROUND(AVG(tk.ticket_price), 0) AS avg_ticket_price
      FROM TrainSchedule ts
      JOIN Train t ON ts.train_id = t.train_id
      JOIN Ticket tk ON ts.schedule_id = tk.schedule_id
      WHERE tk.ticket_status = 'CONFIRMED'
      GROUP BY ts.schedule_id, t.train_number
      HAVING COUNT(tk.ticket_id) >= ?
      ORDER BY total_revenue DESC
    `;

    const [rows] = await pool.execute(sql, [minTickets]);
    res.json({ success: true, data: rows });
  } catch (error) {
    res.status(500).json({ success: false, message: '統計查詢失敗', error: error.message });
  }
});

// ==========================================
// 5. API 端點：智慧客服知識庫檢索與紀錄寫入
// ==========================================
app.post('/api/chat', async (req, res) => {
  const { memberId, userQuery } = req.body;

  try {
    // 從 FAQ_Knowledge 檢索相關解答
    const [faqRows] = await pool.execute(
      `SELECT faq_id, answer FROM FAQ_Knowledge 
       WHERE question LIKE ? OR category LIKE ? LIMIT 1`,
      [`%${userQuery}%`, `%${userQuery}%`]
    );

    const matchedFaqId = faqRows.length > 0 ? faqRows[0].faq_id : null;
    const botResponse = faqRows.length > 0
      ? faqRows[0].answer
      : '感謝您的提問！目前系統已記錄您的需求，建議您也可直接透過首頁查詢最新班次與早鳥優惠。';

    // 寫入客服諮詢歷程表 (CustomerServiceLog)
    await pool.execute(
      `INSERT INTO CustomerServiceLog (member_id, matched_faq_id, user_query, bot_response, created_at)
       VALUES (?, ?, ?, ?, NOW())`,
      [memberId || 1001, matchedFaqId, userQuery, botResponse]
    );

    res.json({ success: true, reply: botResponse });
  } catch (error) {
    res.status(500).json({ success: false, message: '客服系統忙碌中', error: error.message });
  }
});

// 啟動後端伺服器
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 台灣高鐵訂位系統後端 API 已啟動：http://localhost:${PORT}`);
});
