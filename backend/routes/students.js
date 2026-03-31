const express = require('express');
const router = express.Router();
const db = require('../db');
const { authMiddleware } = require('../middleware');
const { getAccessibleStudent } = require('../services/userContextService');

function ensureStudentDirectoryAccess(req, res, next) {
  if (!['teacher', 'admin', 'superadmin'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Список учеников доступен только сотрудникам' });
  }
  next();
}

// Общий справочник нужен teacher/admin-панелям для журналов и привязок.
router.get('/', authMiddleware, ensureStudentDirectoryAccess, (req, res) => {
  const query = req.user.role === 'superadmin'
    ? 'SELECT * FROM students ORDER BY class_name, full_name'
    : 'SELECT * FROM students WHERE school_id=? ORDER BY class_name, full_name';
  const students = req.user.role === 'superadmin'
    ? db.prepare(query).all()
    : db.prepare(query).all(req.user.schoolId);

  res.json(students);
});

router.get('/:id', authMiddleware, (req, res) => {
  const student = getAccessibleStudent(req.user, Number(req.params.id));
  if (!student) return res.status(404).json({ error: 'Ученик не найден или недоступен' });
  res.json(student);
});

module.exports = router;
