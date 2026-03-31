const express = require('express');
const router = express.Router();
const db = require('../db');
const { authMiddleware } = require('../middleware');
const { getAccessibleTeacher } = require('../services/userContextService');
const { getTeacherSubstitutions } = require('../services/substitutions/SubstitutionEngine');

function ensureTeacherDirectoryAccess(req, res, next) {
  if (!['teacher', 'admin', 'superadmin'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Справочник учителей доступен только сотрудникам' });
  }
  next();
}

// Справочник учителей нужен staff-панелям; учащимся и родителям он не требуется.
router.get('/', authMiddleware, ensureTeacherDirectoryAccess, (req, res) => {
  const query = req.user.role === 'superadmin'
    ? 'SELECT * FROM teachers ORDER BY full_name'
    : 'SELECT * FROM teachers WHERE school_id=? ORDER BY full_name';
  const teachers = req.user.role === 'superadmin'
    ? db.prepare(query).all()
    : db.prepare(query).all(req.user.schoolId);

  res.json(teachers);
});

router.get('/:id/substitutions', authMiddleware, ensureTeacherDirectoryAccess, (req, res) => {
  const teacherId = Number(req.params.id);
  if (req.user.role === 'teacher' && Number(req.user.personId) !== teacherId) {
    return res.status(403).json({ error: 'Нет доступа' });
  }

  try {
    res.json(getTeacherSubstitutions(teacherId, req.user.schoolId, {
      date: req.query.date,
      status: req.query.status,
    }));
  } catch (error) {
    res.status(400).json({ error: error.message || 'Не удалось получить замены учителя' });
  }
});

router.get('/:id', authMiddleware, ensureTeacherDirectoryAccess, (req, res) => {
  const teacher = getAccessibleTeacher(req.user, Number(req.params.id));
  if (!teacher) return res.status(404).json({ error: 'Учитель не найден или недоступен' });
  res.json(teacher);
});

// Учитель может менять только свой профиль, администратор — профиль любого учителя своей школы.
router.put('/:id', authMiddleware, ensureTeacherDirectoryAccess, (req, res) => {
  const teacher = getAccessibleTeacher(req.user, Number(req.params.id));
  if (!teacher) return res.status(404).json({ error: 'Учитель не найден или недоступен' });

  const { full_name, email, phone } = req.body;
  db.prepare(`
    UPDATE teachers
    SET full_name=?, email=?, phone=?
    WHERE id=?
  `).run(full_name || teacher.full_name, email ?? teacher.email, phone ?? teacher.phone, teacher.id);

  res.json(db.prepare('SELECT * FROM teachers WHERE id=?').get(teacher.id));
});

module.exports = router;
