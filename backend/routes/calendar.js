const express = require('express');
const router = express.Router();
const db = require('../db');
const { authMiddleware } = require('../middleware');
const { buildWeekScheduleForClass } = require('../services/scheduleOverlayService');
const { parseDateOnly, formatUtcDate } = require('../services/substitutions/utils');

// GET /api/calendar/week?date=2025-03-10&class_name=11А
router.get('/week', authMiddleware, (req, res) => {
  const { date, class_name } = req.query;
  const base = date ? parseDateOnly(date) : parseDateOnly(new Date());
  // Начало недели (понедельник)
  const day = base.getUTCDay();
  const diff = (day === 0 ? -6 : 1 - day);
  const monday = new Date(base);
  monday.setUTCDate(base.getUTCDate() + diff);

  const days = [];
  const DAY_KEYS = ['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
  const DAY_NAMES = ['Понедельник','Вторник','Среда','Четверг','Пятница','Суббота','Воскресенье'];
  const weekSchedule = class_name ? buildWeekScheduleForClass(req.user.schoolId, class_name, date || new Date().toISOString().split('T')[0]) : {};

  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setUTCDate(monday.getUTCDate() + i);
    const dateStr = formatUtcDate(d);
    const dayKey = DAY_KEYS[i];

    // Праздники/каникулы
    const holiday = db.prepare('SELECT * FROM holidays WHERE date=? AND (school_id IS NULL OR school_id=?)').get(dateStr, req.user.schoolId);

    // Расписание
    const lessons = class_name ? ((weekSchedule[dayKey] && weekSchedule[dayKey].lessons) || []) : [];

    // ДЗ на этот день
    let homework = [];
    if (class_name) {
      homework = db.prepare(`SELECT h.*, t.full_name as teacher_name FROM homework h LEFT JOIN teachers t ON h.teacher_id=t.id WHERE h.class_name=? AND h.due_date=? AND (h.school_id=? OR h.school_id IS NULL)`).all(class_name, dayKey, req.user.schoolId);
    }

    days.push({
      date: dateStr,
      dayKey,
      dayName: DAY_NAMES[i],
      dayNum: d.getUTCDate(),
      month: d.getUTCMonth() + 1,
      isWeekend: i >= 5,
      isToday: dateStr === formatUtcDate(new Date()),
      holiday: holiday || null,
      lessons,
      homework
    });
  }

  const weekStart = formatUtcDate(monday);
  const weekEnd = new Date(monday); weekEnd.setUTCDate(monday.getUTCDate() + 6);

  res.json({
    weekStart,
    weekEnd: formatUtcDate(weekEnd),
    days
  });
});

// GET /api/calendar/holidays
router.get('/holidays', authMiddleware, (req, res) => {
  const holidays = db.prepare('SELECT * FROM holidays WHERE school_id IS NULL OR school_id=? ORDER BY date').all(req.user.schoolId);
  res.json(holidays);
});

router.post('/holidays', authMiddleware, (req, res) => {
  if (!['admin','superadmin'].includes(req.user.role)) return res.status(403).json({error:'Нет доступа'});
  const { date, name, type } = req.body;
  if (!date||!name) return res.status(400).json({error:'Укажите дату и название'});
  const r = db.prepare('INSERT INTO holidays (school_id, date, name, type) VALUES (?, ?, ?, ?)').run(req.user.schoolId, date, name, type||'holiday');
  res.status(201).json({id: r.lastInsertRowid, date, name, type});
});

router.delete('/holidays/:id', authMiddleware, (req, res) => {
  if (!['admin','superadmin'].includes(req.user.role)) return res.status(403).json({error:'Нет доступа'});
  db.prepare('DELETE FROM holidays WHERE id=?').run(req.params.id);
  res.json({success:true});
});

module.exports = router;
