const express = require('express');
const sql = require('mssql');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

app.use((req, res, next) => {
  if (req.url.startsWith('/api')) {
    console.log(`[收到請求] ${req.method} ${req.url}`, req.body || req.query);
  }
  next();
});

const dbConfig = {
  user: process.env.DB_USER || 'sa',
  password: process.env.DB_PASSWORD || 'YourStrong@Passw0rd',
  server: process.env.DB_HOST || '127.0.0.1',
  port: parseInt(process.env.DB_PORT) || 1433,
  database: process.env.DB_NAME || 'thsr_db',
  options: {
    encrypt: false,
    trustServerCertificate: true
  }
};

async function ensureAllTrainsData(pool) {
  try {
    const rows = [1, 2, 3, 4, 5];
    const cols = [
      { c: 'A', pos: '靠窗' },
      { c: 'B', pos: '中間' },
      { c: 'C', pos: '走道' },
      { c: 'D', pos: '走道' },
      { c: 'E', pos: '靠窗' }
    ];

    for (const trainId of [1, 2, 3]) {
      for (const carConfig of [
        { carNumber: 6, prefix: '標準座' },
        { carNumber: 7, prefix: '商務座' }
      ]) {
        const seatCheck = await pool.request()
          .input('trainId', sql.Int, trainId)
          .input('carNumber', sql.Int, carConfig.carNumber)
          .query('SELECT COUNT(*) AS cnt FROM Seat WHERE train_id = @trainId AND car_number = @carNumber');

        if (seatCheck.recordset[0].cnt === 0) {
          for (const r of rows) {
            for (const col of cols) {
              await pool.request()
                .input('trainId', sql.Int, trainId)
                .input('carNumber', sql.Int, carConfig.carNumber)
                .input('seatNum', sql.VarChar, `${r}${col.c}`)
                .input('seatType', sql.NVarChar, `${carConfig.prefix}-${col.pos}`)
                .query('INSERT INTO Seat (train_id, car_number, seat_number, seat_type) VALUES (@trainId, @carNumber, @seatNum, @seatType)');
            }
          }
          console.log(`✅ 已自動補齊列車 train_id=${trainId} 的第 ${carConfig.carNumber} 車廂 (${carConfig.prefix}) 25 個獨立座位`);
        }
      }
    }
  } catch (err) {
    console.error('檢查各車廂獨立座位資料時發生提醒:', err.message);
  }
}

async function getOrCreateScheduleWithStops(poolOrTx, trainId, travelDate, travelTime, startStationId, endStationId) {
  const safeDate = travelDate || '2026-12-15';
  const baseHour = parseInt((travelTime || '18:00').split(':')[0], 10) || 18;
  const offsetMin = trainId === 1 ? 11 : (trainId === 2 ? 31 : 11);
  const startHour = trainId === 3 ? (baseHour + 1) % 24 : baseHour;
  const baseDepartStr = `${String(startHour).padStart(2, '0')}:${String(offsetMin).padStart(2, '0')}:00`;

  const existing = await new sql.Request(poolOrTx)
    .input('trainId', sql.Int, trainId)
    .input('travelDate', sql.VarChar, safeDate)
    .input('baseDepartStr', sql.VarChar, baseDepartStr)
    .query(`
      SELECT TOP 1 ts.schedule_id
      FROM TrainSchedule ts
      JOIN ScheduleStop ss ON ts.schedule_id = ss.schedule_id
      WHERE ts.train_id = @trainId
        AND ts.travel_date = @travelDate
        AND ss.station_id = 1
        AND CONVERT(VARCHAR(8), ss.departure_time, 108) = @baseDepartStr
    `);

  let scheduleId;
  if (existing.recordset.length > 0) {
    scheduleId = existing.recordset[0].schedule_id;
  } else {
    const insSch = await new sql.Request(poolOrTx)
      .input('trainId', sql.Int, trainId)
      .input('travelDate', sql.VarChar, safeDate)
      .query(`
        INSERT INTO TrainSchedule (train_id, travel_date)
        OUTPUT INSERTED.schedule_id
        VALUES (@trainId, @travelDate)
      `);
    scheduleId = insSch.recordset[0].schedule_id;

    for (let stId = 1; stId <= 12; stId++) {
      const totalMins = startHour * 60 + offsetMin + (stId - 1) * 10;
      const hh = String(Math.floor(totalMins / 60) % 24).padStart(2, '0');
      const mm = String(totalMins % 60).padStart(2, '0');
      const timeStr = stId === 1 ? baseDepartStr : `${hh}:${mm}:00`;

      await new sql.Request(poolOrTx)
        .input('scheduleId', sql.Int, scheduleId)
        .input('stationId', sql.Int, stId)
        .input('stopSeq', sql.Int, stId)
        .input('timeStr', sql.VarChar, timeStr)
        .query(`
          INSERT INTO ScheduleStop (schedule_id, station_id, stop_sequence, arrival_time, departure_time)
          VALUES (@scheduleId, @stationId, @stopSeq, @timeStr, @timeStr)
        `);
    }
  }

  const sId = parseInt(startStationId, 10) || 2;
  const eId = parseInt(endStationId, 10) || 12;

  const stopsRes = await new sql.Request(poolOrTx)
    .input('scheduleId', sql.Int, scheduleId)
    .input('sId', sql.Int, sId)
    .input('eId', sql.Int, eId)
    .query(`
      SELECT 
        MAX(CASE WHEN station_id = @sId THEN stop_id END) AS startStopId,
        MAX(CASE WHEN station_id = @eId THEN stop_id END) AS endStopId,
        MAX(CASE WHEN station_id = @sId THEN stop_sequence END) AS startSeq,
        MAX(CASE WHEN station_id = @eId THEN stop_sequence END) AS endSeq
      FROM ScheduleStop
      WHERE schedule_id = @scheduleId
    `);

  const row = stopsRes.recordset[0];
  const normStartSeq = Math.min(row.startSeq, row.endSeq);
  const normEndSeq = Math.max(row.startSeq, row.endSeq);

  return {
    scheduleId,
    startStopId: row.startStopId,
    endStopId: row.endStopId,
    normStartSeq,
    normEndSeq
  };
}

let poolPromise = sql.connect(dbConfig)
  .then(async pool => {
    console.log('✅ 成功連接 Microsoft SQL Server 資料庫 (thsr_db - 客服AI滿意度評分版)');
    await ensureAllTrainsData(pool);
    return pool;
  })
  .catch(err => {
    console.error('❌ SQL Server 連線失敗，請檢查帳密與 TCP/IP 設定：', err.message);
  });

app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', service: 'THSR Smart Booking API' });
});

// 新增：由後端安全代理呼叫 Gemini API（金鑰放環境變數，不上傳 GitHub）
app.post('/api/chat/ask', async (req, res) => {
  const { message, history } = req.body;
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return res.status(503).json({
      success: false,
      message: '後端尚未設定 GEMINI_API_KEY 環境變數'
    });
  }

  try {
    const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=${apiKey}`;
    const systemPrompt = "你是「台灣高鐵智慧線上訂位系統」的親切 AI 客服小幫手。請使用繁體中文回答旅客的各種問題，包含：高鐵票務規則（學生票僅限標準車廂享全票5折半價、商務車廂僅提供全票不適用學生票、領票前未取票狀態可線上退票並立即釋出座位、已取票不可線上退票、標準車廂為第6車、商務車廂為第7車）、各站周邊美食與旅遊景點推薦，以及其他旅客自由提問的各種問題。回答請簡潔明瞭、友善有禮。";

    const contents = [
      ...(Array.isArray(history) ? history : []),
      { role: "user", parts: [{ text: message || "" }] }
    ];

    const response = await fetch(apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents,
        systemInstruction: { parts: [{ text: systemPrompt }] }
      })
    });

    if (!response.ok) {
      throw new Error(`Gemini API HTTP ${response.status}`);
    }

    const result = await response.json();
    const reply = result.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!reply) throw new Error("Empty AI response");

    res.json({ success: true, reply });
  } catch (error) {
    console.error('呼叫 Gemini API 失敗:', error.message);
    res.status(500).json({ success: false, message: 'AI 服務暫時無法連線' });
  }
});

// 新增：紀錄 AI 客服對話至 CustomerServiceLog
app.post('/api/chat/log', async (req, res) => {
  const { memberId, userQuery, botResponse } = req.body;
  const targetMemberId = parseInt(memberId, 10) || 1001;
  try {
    const pool = await poolPromise;
    const result = await pool.request()
      .input('memberId', sql.Int, targetMemberId)
      .input('userQuery', sql.NVarChar, userQuery || '')
      .input('botResponse', sql.NVarChar, botResponse || '')
      .query(`
        INSERT INTO CustomerServiceLog (member_id, matched_faq_id, user_query, bot_response, created_at)
        OUTPUT INSERTED.log_id
        VALUES (@memberId, NULL, @userQuery, @botResponse, GETDATE())
      `);

    res.json({
      success: true,
      logId: result.recordset[0].log_id
    });
  } catch (error) {
    console.error('寫入客服紀錄失敗:', error.message);
    res.status(500).json({ success: false, message: '寫入客服紀錄失敗', error: error.message });
  }
});

// 新增：更新該則 AI 回答的滿意度評分 (1~5 星)
app.patch('/api/chat/log/:logId/rating', async (req, res) => {
  const logId = parseInt(req.params.logId, 10);
  const rating = parseInt(req.body.rating, 10);

  if (isNaN(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ success: false, message: '評分必須為 1 到 5 顆星' });
  }

  try {
    const pool = await poolPromise;
    await pool.request()
      .input('logId', sql.Int, logId)
      .input('rating', sql.Int, rating)
      .query(`
        UPDATE CustomerServiceLog
        SET feedback_rating = @rating
        WHERE log_id = @logId
      `);

    res.json({
      success: true,
      logId,
      rating,
      message: `感謝您的 ${rating} 星評分！已寫入資料庫 CustomerServiceLog`
    });
  } catch (error) {
    console.error('更新滿意度評分失敗:', error.message);
    res.status(500).json({ success: false, message: '更新滿意度評分失敗', error: error.message });
  }
});

app.get('/api/seats/occupied', async (req, res) => {
  const trainId = parseInt(req.query.trainId, 10) || 1;
  const carNumber = parseInt(req.query.carNumber, 10) || 6;
  const travelDate = req.query.travelDate || '2026-12-15';
  const travelTime = req.query.travelTime || '18:00';
  const startStationId = parseInt(req.query.startStationId, 10) || 2;
  const endStationId = parseInt(req.query.endStationId, 10) || 12;

  try {
    const pool = await poolPromise;
    const { scheduleId, normStartSeq, normEndSeq } = await getOrCreateScheduleWithStops(
      pool, trainId, travelDate, travelTime, startStationId, endStationId
    );

    const result = await pool.request()
      .input('scheduleId', sql.Int, scheduleId)
      .input('carNumber', sql.Int, carNumber)
      .input('reqStartSeq', sql.Int, normStartSeq)
      .input('reqEndSeq', sql.Int, normEndSeq)
      .query(`
        SELECT DISTINCT s.seat_number
        FROM Ticket t
        JOIN Seat s ON t.seat_id = s.seat_id
        JOIN ScheduleStop ss_start ON t.boarding_stop_id = ss_start.stop_id
        JOIN ScheduleStop ss_end   ON t.alighting_stop_id = ss_end.stop_id
        WHERE ss_start.schedule_id = @scheduleId
          AND s.car_number = @carNumber
          AND t.ticket_status IN (N'未取票', N'已取票', 'CONFIRMED')
          AND NOT (
            (CASE WHEN ss_start.stop_sequence < ss_end.stop_sequence THEN ss_end.stop_sequence ELSE ss_start.stop_sequence END) <= @reqStartSeq
            OR
            (CASE WHEN ss_start.stop_sequence < ss_end.stop_sequence THEN ss_start.stop_sequence ELSE ss_end.stop_sequence END) >= @reqEndSeq
          )
      `);

    const occupiedSeats = result.recordset.map(r => r.seat_number);
    res.json({ success: true, scheduleId, carNumber, occupiedSeats });
  } catch (error) {
    res.status(500).json({ success: false, occupiedSeats: [], error: error.message });
  }
});

app.post('/api/register', async (req, res) => {
  const { name, phone, email, password } = req.body;
  try {
    const pool = await poolPromise;
    const check = await pool.request()
      .input('email', sql.VarChar, email)
      .input('phone', sql.VarChar, phone)
      .query('SELECT member_id FROM Member WHERE email = @email OR phone = @phone');

    if (check.recordset.length > 0) {
      return res.status(400).json({ success: false, message: '此電子信箱或手機號碼已註冊！' });
    }

    const result = await pool.request()
      .input('name', sql.NVarChar, name)
      .input('phone', sql.VarChar, phone)
      .input('email', sql.VarChar, email)
      .input('password', sql.VarChar, password)
      .query(`
        INSERT INTO Member (name, phone, email, password, register_date)
        OUTPUT INSERTED.member_id
        VALUES (@name, @phone, @email, @password, GETDATE())
      `);

    res.json({
      success: true,
      member: {
        memberId: result.recordset[0].member_id,
        name,
        phone,
        email
      },
      message: '會員註冊成功並已寫入 SQL Server 資料庫！'
    });
  } catch (error) {
    console.error('註冊失敗:', error.message);
    res.status(500).json({ success: false, message: '註冊失敗', error: error.message });
  }
});

app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;
  try {
    const pool = await poolPromise;
    const result = await pool.request()
      .input('email', sql.VarChar, email)
      .input('password', sql.VarChar, password)
      .query(`
        SELECT member_id AS memberId, name, phone, email,
               CONVERT(VARCHAR(19), register_date, 120) AS registerDate
        FROM Member WHERE email = @email AND password = @password
      `);

    if (result.recordset.length === 0) {
      return res.status(401).json({ success: false, message: '帳號或密碼錯誤！' });
    }

    res.json({ success: true, member: result.recordset[0], message: '會員登入驗證成功！' });
  } catch (error) {
    res.status(500).json({ success: false, message: '登入失敗', error: error.message });
  }
});

app.get('/api/members/:memberId/bookings', async (req, res) => {
  const memberId = parseInt(req.params.memberId, 10);
  try {
    const pool = await poolPromise;
    const result = await pool.request()
      .input('memberId', sql.Int, memberId)
      .query(`
        SELECT 
          b.booking_id AS bookingId,
          CONVERT(VARCHAR(19), b.booking_time, 120) AS bookingTime,
          b.booking_status AS bookingStatus,
          t.train_number AS trainNo,
          t.train_type AS trainType,
          CONVERT(VARCHAR(10), ts.travel_date, 23) AS travelDate,
          LEFT(CONVERT(VARCHAR(8), ss1.departure_time, 108), 5) AS departTime,
          LEFT(CONVERT(VARCHAR(8), ss2.arrival_time, 108), 5) AS arriveTime,
          st1.station_name AS startName,
          st2.station_name AS endName,
          tk.ticket_id AS ticketId,
          tk.ticket_type AS ticketType,
          tk.ticket_status AS ticketStatus,
          tk.ticket_price AS ticketPrice,
          s.car_number AS carNumber,
          s.seat_number AS seatNumber,
          s.seat_type AS seatType
        FROM Booking b
        JOIN Ticket tk ON b.booking_id = tk.booking_id
        JOIN Seat s ON tk.seat_id = s.seat_id
        JOIN ScheduleStop ss1 ON tk.boarding_stop_id = ss1.stop_id
        JOIN ScheduleStop ss2 ON tk.alighting_stop_id = ss2.stop_id
        JOIN Station st1 ON ss1.station_id = st1.station_id
        JOIN Station st2 ON ss2.station_id = st2.station_id
        JOIN TrainSchedule ts ON ss1.schedule_id = ts.schedule_id
        JOIN Train t ON ts.train_id = t.train_id
        WHERE b.member_id = @memberId
        ORDER BY b.booking_id DESC, tk.ticket_id ASC
      `);

    const bookingMap = new Map();
    for (const row of result.recordset) {
      const normalizedStatus = row.ticketStatus === 'CONFIRMED' ? '未取票' : row.ticketStatus;
      if (!bookingMap.has(row.bookingId)) {
        bookingMap.set(row.bookingId, {
          bookingId: row.bookingId,
          bookingTime: row.bookingTime,
          bookingStatus: row.bookingStatus,
          trainNo: row.trainNo,
          trainType: row.trainType,
          travelDate: row.travelDate,
          departTime: row.departTime,
          arriveTime: row.arriveTime,
          startName: row.startName,
          endName: row.endName,
          carNumber: row.carNumber,
          route: `${row.travelDate} ${row.departTime}→${row.arriveTime} • ${row.startName}→${row.endName}`,
          ticketType: row.ticketType,
          ticketStatus: normalizedStatus,
          seats: [],
          tickets: [],
          amount: 0
        });
      }
      const entry = bookingMap.get(row.bookingId);
      entry.seats.push(`${row.carNumber}車${row.seatNumber}`);
      entry.tickets.push({
        ticketId: row.ticketId,
        carNumber: row.carNumber,
        seatNumber: row.seatNumber,
        seatType: row.seatType,
        ticketType: row.ticketType,
        ticketPrice: Number(row.ticketPrice),
        ticketStatus: normalizedStatus
      });
      entry.amount += Number(row.ticketPrice);
      if (normalizedStatus === '未取票') entry.ticketStatus = '未取票';
    }

    const bookings = Array.from(bookingMap.values()).map(b => ({
      ...b,
      seatsText: `${b.seats.length}位 (${b.seats.join(', ')})`
    }));

    res.json({ success: true, bookings });
  } catch (error) {
    console.error('查詢會員訂位紀錄失敗:', error.message);
    res.status(500).json({ success: false, bookings: [], error: error.message });
  }
});

app.post('/api/bookings', async (req, res) => {
  const {
    memberId, trainId, carNumber, travelDate, travelTime, seats,
    startStationId, endStationId, ticketType, singlePrice
  } = req.body;

  const targetTrainId = parseInt(trainId, 10) || 1;
  const targetCarNumber = parseInt(carNumber, 10) || 6;

  if (targetCarNumber === 7 && ticketType === '學生票') {
    return res.status(400).json({
      success: false,
      message: '商務車廂（第 7 車）僅提供全票，不適用學生票半價優惠！'
    });
  }

  const pool = await poolPromise;
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin();

    const { scheduleId, startStopId, endStopId, normStartSeq, normEndSeq } = await getOrCreateScheduleWithStops(
      transaction, targetTrainId, travelDate, travelTime, startStationId, endStationId
    );

    const bookingRes = await new sql.Request(transaction)
      .input('memberId', sql.Int, memberId)
      .query(`
        INSERT INTO Booking (member_id, booking_time, booking_status)
        OUTPUT INSERTED.booking_id
        VALUES (@memberId, GETDATE(), 'PAID')
      `);
    const newBookingId = bookingRes.recordset[0].booking_id;

    for (const seatNum of seats) {
      const seatRes = await new sql.Request(transaction)
        .input('trainId', sql.Int, targetTrainId)
        .input('carNumber', sql.Int, targetCarNumber)
        .input('seatNum', sql.VarChar, seatNum)
        .query('SELECT TOP 1 seat_id FROM Seat WHERE train_id = @trainId AND car_number = @carNumber AND seat_number = @seatNum');

      if (seatRes.recordset.length === 0) {
        throw new Error(`找不到列車 ${targetTrainId} 第 ${targetCarNumber} 車廂的座位 ${seatNum}！`);
      }
      const targetSeatId = seatRes.recordset[0].seat_id;

      const conflictRes = await new sql.Request(transaction)
        .input('seatId', sql.Int, targetSeatId)
        .input('scheduleId', sql.Int, scheduleId)
        .input('reqStartSeq', sql.Int, normStartSeq)
        .input('reqEndSeq', sql.Int, normEndSeq)
        .query(`
          SELECT COUNT(*) AS conflict_count
          FROM Ticket t WITH (UPDLOCK, HOLDLOCK)
          JOIN ScheduleStop ss_start ON t.boarding_stop_id = ss_start.stop_id
          JOIN ScheduleStop ss_end   ON t.alighting_stop_id = ss_end.stop_id
          WHERE t.seat_id = @seatId
            AND ss_start.schedule_id = @scheduleId
            AND t.ticket_status IN (N'未取票', N'已取票', 'CONFIRMED')
            AND NOT (
              (CASE WHEN ss_start.stop_sequence < ss_end.stop_sequence THEN ss_end.stop_sequence ELSE ss_start.stop_sequence END) <= @reqStartSeq
              OR
              (CASE WHEN ss_start.stop_sequence < ss_end.stop_sequence THEN ss_start.stop_sequence ELSE ss_end.stop_sequence END) >= @reqEndSeq
            )
        `);

      if (conflictRes.recordset[0].conflict_count > 0) {
        throw new Error(`第 ${targetCarNumber} 車廂座位 ${seatNum} 在此乘車區間與已售出區間重疊，已被其他旅客預訂！`);
      }

      await new sql.Request(transaction)
        .input('bookingId', sql.Int, newBookingId)
        .input('seatId', sql.Int, targetSeatId)
        .input('boardingStopId', sql.Int, startStopId)
        .input('alightingStopId', sql.Int, endStopId)
        .input('ticketType', sql.NVarChar, ticketType || '全票')
        .input('singlePrice', sql.Decimal(10, 2), singlePrice)
        .query(`
          INSERT INTO Ticket (
            booking_id, seat_id, boarding_stop_id, alighting_stop_id,
            ticket_type, ticket_price, ticket_status
          ) VALUES (
            @bookingId, @seatId, @boardingStopId, @alightingStopId,
            @ticketType, @singlePrice, N'未取票'
          )
        `);
    }

    await transaction.commit();

    res.json({
      success: true,
      bookingId: newBookingId,
      scheduleId,
      carNumber: targetCarNumber,
      totalAmount: singlePrice * seats.length,
      message: `劃位交易成功寫入第 ${targetCarNumber} 車廂（狀態：未取票）！`
    });
  } catch (error) {
    await transaction.rollback();
    console.error('訂票交易失敗並已回滾:', error.message);
    res.status(400).json({ success: false, message: error.message });
  }
});

app.patch('/api/bookings/:bookingId/pickup', async (req, res) => {
  const bookingId = parseInt(req.params.bookingId, 10);
  try {
    const pool = await poolPromise;
    const check = await pool.request()
      .input('bookingId', sql.Int, bookingId)
      .query(`SELECT COUNT(*) AS cnt FROM Ticket WHERE booking_id = @bookingId AND ticket_status IN (N'未取票', 'CONFIRMED')`);

    if (check.recordset[0].cnt === 0) {
      return res.status(400).json({ success: false, message: '此訂單已取票或已退票，無法重複取票！' });
    }

    await pool.request()
      .input('bookingId', sql.Int, bookingId)
      .query(`
        UPDATE Ticket
        SET ticket_status = N'已取票'
        WHERE booking_id = @bookingId AND ticket_status IN (N'未取票', 'CONFIRMED')
      `);

    res.json({
      success: true,
      bookingId,
      ticketStatus: '已取票',
      message: `訂單 #${bookingId} 已更新為「已取票」！`
    });
  } catch (error) {
    console.error('取票狀態更新失敗:', error.message);
    res.status(500).json({ success: false, message: '取票狀態更新失敗', error: error.message });
  }
});

app.patch('/api/bookings/:bookingId/cancel', async (req, res) => {
  const bookingId = parseInt(req.params.bookingId, 10);
  const pool = await poolPromise;
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin();

    const checkRes = await new sql.Request(transaction)
      .input('bookingId', sql.Int, bookingId)
      .query(`
        SELECT ticket_status
        FROM Ticket WITH (UPDLOCK, HOLDLOCK)
        WHERE booking_id = @bookingId
      `);

    if (checkRes.recordset.length === 0) {
      throw new Error('找不到該筆訂單紀錄！');
    }

    const hasPickedUp = checkRes.recordset.some(r => r.ticket_status === '已取票');
    if (hasPickedUp) {
      throw new Error('此訂單已完成取票（已取票），依規定無法於線上直接退票！');
    }

    const allCancelled = checkRes.recordset.every(r => r.ticket_status === '已退票');
    if (allCancelled) {
      throw new Error('此訂單已完成退票，請勿重複操作！');
    }

    await new sql.Request(transaction)
      .input('bookingId', sql.Int, bookingId)
      .query(`
        UPDATE Booking
        SET booking_status = 'CANCELLED'
        WHERE booking_id = @bookingId;

        UPDATE Ticket
        SET ticket_status = N'已退票'
        WHERE booking_id = @bookingId;
      `);

    await transaction.commit();

    res.json({
      success: true,
      bookingId,
      ticketStatus: '已退票',
      message: `訂單 #${bookingId} 已成功退票，原座位已自動釋出！`
    });
  } catch (error) {
    await transaction.rollback();
    console.error('退票失敗並已回滾:', error.message);
    res.status(400).json({ success: false, message: error.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 台灣高鐵訂位系統後端 API (客服AI滿意度評分版) 已啟動於 Port: ${PORT}`);
});
