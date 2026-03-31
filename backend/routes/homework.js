const express = require('express');
const router = express.Router();
const db = require('../db');
const { authMiddleware, teacherOnly } = require('../middleware');
const { getDefaultClassContext } = require('../services/userContextService');

const DAY_NAMES = {
  monday: 'Понедельник',
  tuesday: 'Вторник',
  wednesday: 'Среда',
  thursday: 'Четверг',
  friday: 'Пятница',
  saturday: 'Суббота',
  sunday: 'Воскресенье',
};
const DAY_ORDER = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

function resolveHomeworkClass(req) {
  if (req.query.class_name) return req.query.class_name;

  if (['student', 'parent'].includes(req.user.role)) {
    const classContext = getDefaultClassContext(req.user);
    return classContext ? classContext.class_name : null;
  }

  return null;
}

function getEditableHomework(user, homeworkId) {
  const row = user.role === 'superadmin'
    ? db.prepare('SELECT * FROM homework WHERE id=?').get(homeworkId)
    : db.prepare('SELECT * FROM homework WHERE id=? AND school_id=?').get(homeworkId, user.schoolId);

  if (!row) return null;
  if (user.role === 'teacher' && Number(row.teacher_id) !== Number(user.personId)) return null;
  return row;
}

// Для student / parent класс вычисляется из текущего пользователя, для учителя и администратора остаётся явный query-параметр.
router.get('/', authMiddleware, (req, res) => {
  const className = resolveHomeworkClass(req);
  if (!className) return res.status(400).json({ error: 'Укажите class_name' });

  const rows = db.prepare(`
    SELECT h.*, t.full_name AS teacher_name
    FROM homework h
    LEFT JOIN teachers t ON h.teacher_id = t.id
    WHERE h.class_name=?
      AND (h.school_id=? OR h.school_id IS NULL)
    ORDER BY CASE h.day
      WHEN 'monday' THEN 1
      WHEN 'tuesday' THEN 2
      WHEN 'wednesday' THEN 3
      WHEN 'thursday' THEN 4
      WHEN 'friday' THEN 5
      WHEN 'saturday' THEN 6
      WHEN 'sunday' THEN 7
    END
  `).all(className, req.user.schoolId);

  const grouped = {};
  for (const day of DAY_ORDER) {
    const tasks = rows.filter((row) => row.day === day);
    if (tasks.length) grouped[day] = { name: DAY_NAMES[day], tasks };
  }

  res.json(grouped);
});

router.post('/', authMiddleware, teacherOnly, (req, res) => {
  const { class_name, day, subject, task, due_date } = req.body;
  if (!class_name || !day || !subject || !task) {
    return res.status(400).json({ error: 'Заполните поля' });
  }

  const result = db.prepare(`
    INSERT INTO homework (class_name, day, subject, task, due_date, teacher_id, school_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(class_name, day, subject, task, due_date || '', req.user.personId, req.user.schoolId);

  res.status(201).json({ id: result.lastInsertRowid, class_name, day, subject, task, due_date: due_date || '' });
});

router.delete('/:id', authMiddleware, teacherOnly, (req, res) => {
  const current = getEditableHomework(req.user, req.params.id);
  if (!current) {
    return res.status(404).json({ error: 'Домашнее задание не найдено или недоступно для удаления' });
  }

  db.prepare('DELETE FROM homework WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

module.exports = router;
