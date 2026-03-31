const express = require('express');
const router = express.Router();
const db = require('../db');
const { authMiddleware } = require('../middleware');
const { buildWeekScheduleForClass } = require('../services/scheduleOverlayService');

function parentOnly(req, res, next) {
  if (req.user.role !== 'parent') return res.status(403).json({ error: 'Только для родителей' });
  next();
}

function getMinForSubject(schoolId, subject) {
  const subjectSetting = db.prepare('SELECT min_grades FROM subject_attestation WHERE school_id=? AND subject=?').get(schoolId, subject);
  if (subjectSetting) return subjectSetting.min_grades;

  const schoolSetting = db.prepare('SELECT min_grades_attestation FROM school_settings WHERE school_id=?').get(schoolId);
  return schoolSetting ? schoolSetting.min_grades_attestation : 5;
}

router.get('/profile', authMiddleware, parentOnly, (req, res) => {
  const p = db.prepare('SELECT * FROM parents WHERE id=?').get(req.user.personId);
  if (!p) return res.status(404).json({ error: 'Не найден' });
  res.json(p);
});

router.put('/profile', authMiddleware, parentOnly, (req, res) => {
  const { full_name, email, phone } = req.body;
  db.prepare('UPDATE parents SET full_name=?, email=?, phone=? WHERE id=?').run(full_name, email, phone, req.user.personId);
  res.json(db.prepare('SELECT * FROM parents WHERE id=?').get(req.user.personId));
});

router.get('/children', authMiddleware, parentOnly, (req, res) => {
  const children = db.prepare(`
    SELECT s.*, ps.relation FROM parent_students ps
    JOIN students s ON ps.student_id = s.id WHERE ps.parent_id=? ORDER BY s.full_name
  `).all(req.user.personId);
  res.json(children);
});

router.get('/grades/:sid', authMiddleware, parentOnly, (req, res) => {
  const link = db.prepare('SELECT id FROM parent_students WHERE parent_id=? AND student_id=?').get(req.user.personId, req.params.sid);
  if (!link) return res.status(403).json({ error: 'Нет доступа' });
  const grades = db.prepare(`SELECT g.*, t.full_name as teacher_name FROM grades g LEFT JOIN teachers t ON g.teacher_id=t.id WHERE g.student_id=? ORDER BY g.date DESC`).all(req.params.sid);
  res.json(grades);
});

router.get('/grades/:sid/summary', authMiddleware, parentOnly, (req, res) => {
  const link = db.prepare('SELECT id FROM parent_students WHERE parent_id=? AND student_id=?').get(req.user.personId, req.params.sid);
  if (!link) return res.status(403).json({ error: 'Нет доступа' });
  const student = db.prepare('SELECT school_id FROM students WHERE id=?').get(req.params.sid);
  const summary = db.prepare(`
    SELECT subject,
      COUNT(CASE WHEN grade IN ('2','3','4','5') THEN 1 END) as numeric_count,
      ROUND(AVG(CASE WHEN grade IN ('2','3','4','5') THEN CAST(grade AS REAL) END), 2) as avg_grade
    FROM grades WHERE student_id=? GROUP BY subject ORDER BY subject
  `).all(req.params.sid);
  res.json(summary.map((row) => {
    const minGrades = getMinForSubject(student ? student.school_id : null, row.subject);
    return { ...row, min_grades: minGrades, missing_for_attestation: Math.max(0, minGrades - row.numeric_count) };
  }));
});

router.get('/schedule/:sid', authMiddleware, parentOnly, (req, res) => {
  const link = db.prepare('SELECT id FROM parent_students WHERE parent_id=? AND student_id=?').get(req.user.personId, req.params.sid);
  if (!link) return res.status(403).json({ error: 'Нет доступа' });
  const student = db.prepare('SELECT class_name, school_id FROM students WHERE id=?').get(req.params.sid);
  if (!student) return res.status(404).json({ error: 'Ученик не найден' });
  const referenceDate = req.query.date || req.query.week_date || new Date().toISOString().split('T')[0];
  res.json(buildWeekScheduleForClass(student.school_id, student.class_name, referenceDate));
});

router.get('/homework/:sid', authMiddleware, parentOnly, (req, res) => {
  const link = db.prepare('SELECT id FROM parent_students WHERE parent_id=? AND student_id=?').get(req.user.personId, req.params.sid);
  if (!link) return res.status(403).json({ error: 'Нет доступа' });
  const student = db.prepare('SELECT class_name, school_id FROM students WHERE id=?').get(req.params.sid);
  if (!student) return res.status(404).json({ error: 'Ученик не найден' });
  const rows = db.prepare(`SELECT h.*, t.full_name as teacher_name FROM homework h LEFT JOIN teachers t ON h.teacher_id=t.id WHERE h.class_name=? AND (h.school_id=? OR h.school_id IS NULL) ORDER BY CASE h.day WHEN 'monday' THEN 1 WHEN 'tuesday' THEN 2 WHEN 'wednesday' THEN 3 WHEN 'thursday' THEN 4 WHEN 'friday' THEN 5 WHEN 'saturday' THEN 6 WHEN 'sunday' THEN 7 END`).all(student.class_name, student.school_id);
  const dn = {monday:'Понедельник',tuesday:'Вторник',wednesday:'Среда',thursday:'Четверг',friday:'Пятница',saturday:'Суббота',sunday:'Воскресенье'};
  const grouped = {};
  for (const day of Object.keys(dn)) { const t = rows.filter(r=>r.day===day); if(t.length) grouped[day]={name:dn[day],tasks:t}; }
  res.json(grouped);
});

module.exports = router;
