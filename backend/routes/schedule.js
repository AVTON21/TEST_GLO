const express = require('express');
const router = express.Router();
const db = require('../db');
const { authMiddleware, teacherOnly } = require('../middleware');
const { buildWeekScheduleForClass, buildWeekScheduleForTeacher } = require('../services/scheduleOverlayService');
const { getDefaultClassContext } = require('../services/userContextService');

function resolveScheduleTarget(req) {
  const referenceDate = req.query.date || req.query.week_date || new Date().toISOString().split('T')[0];

  if (req.query.class_name) {
    return { type: 'class', referenceDate, className: req.query.class_name };
  }

  if (req.query.teacher_id) {
    const teacherId = Number(req.query.teacher_id);
    if (!Number.isInteger(teacherId) || teacherId <= 0) {
      throw new Error('teacher_id должен быть положительным числом');
    }
    return { type: 'teacher', referenceDate, teacherId };
  }

  if (req.user.role === 'teacher') {
    return { type: 'teacher', referenceDate, teacherId: req.user.personId };
  }

  if (['student', 'parent'].includes(req.user.role)) {
    const classContext = getDefaultClassContext(req.user);
    if (!classContext) {
      throw new Error('Не удалось определить класс пользователя');
    }
    return { type: 'class', referenceDate, className: classContext.class_name };
  }

  return null;
}

function getEditableScheduleEntry(user, scheduleId) {
  const row = user.role === 'superadmin'
    ? db.prepare('SELECT * FROM schedule WHERE id=?').get(scheduleId)
    : db.prepare('SELECT * FROM schedule WHERE id=? AND school_id=?').get(scheduleId, user.schoolId);

  if (!row) return null;
  if (user.role === 'teacher' && Number(row.teacher_id) !== Number(user.personId)) return null;
  return row;
}

// Чтение расписания умеет работать и в явном режиме (?class_name / ?teacher_id),
// и в режиме "по текущему пользователю" для student / parent / teacher.
router.get('/', authMiddleware, (req, res) => {
  try {
    const target = resolveScheduleTarget(req);
    if (!target) {
      return res.status(400).json({ error: 'Укажите class_name или teacher_id' });
    }

    if (target.type === 'class') {
      return res.json(buildWeekScheduleForClass(req.user.schoolId, target.className, target.referenceDate));
    }

    return res.json(buildWeekScheduleForTeacher(req.user.schoolId, target.teacherId, target.referenceDate));
  } catch (error) {
    return res.status(400).json({ error: error.message || 'Не удалось получить расписание' });
  }
});

// Изменения расписания доступны staff-пользователям, но всегда внутри своей школы.
router.post('/', authMiddleware, teacherOnly, (req, res) => {
  const { class_name, day, time, subject, teacher_id, room } = req.body;
  if (!class_name || !day || !time || !subject) {
    return res.status(400).json({ error: 'Заполните поля' });
  }

  const assignedTeacherId = teacher_id || req.user.personId || null;
  const result = db.prepare(`
    INSERT INTO schedule (class_name, day, time, subject, teacher_id, room, school_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(class_name, day, time, subject, assignedTeacherId, room || '', req.user.schoolId);

  res.status(201).json(
    db.prepare(`
      SELECT s.*, t.full_name AS teacher_name
      FROM schedule s
      LEFT JOIN teachers t ON s.teacher_id=t.id
      WHERE s.id=?
    `).get(result.lastInsertRowid)
  );
});

router.put('/:id', authMiddleware, teacherOnly, (req, res) => {
  const current = getEditableScheduleEntry(req.user, req.params.id);
  if (!current) {
    return res.status(404).json({ error: 'Урок не найден или недоступен для редактирования' });
  }

  const { class_name, day, time, subject, teacher_id, room } = req.body;
  db.prepare(`
    UPDATE schedule
    SET class_name=?, day=?, time=?, subject=?, teacher_id=?, room=?
    WHERE id=?
  `).run(
    class_name || current.class_name,
    day || current.day,
    time || current.time,
    subject || current.subject,
    teacher_id ?? current.teacher_id,
    room ?? current.room,
    req.params.id
  );

  res.json(db.prepare('SELECT * FROM schedule WHERE id=?').get(req.params.id));
});

router.delete('/:id', authMiddleware, teacherOnly, (req, res) => {
  const current = getEditableScheduleEntry(req.user, req.params.id);
  if (!current) {
    return res.status(404).json({ error: 'Урок не найден или недоступен для удаления' });
  }

  db.prepare('DELETE FROM schedule WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

module.exports = router;
