const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const db = require('../db');
const { authMiddleware, superadminOnly } = require('../middleware');

function hashPw(p) { return crypto.createHash('sha256').update(p).digest('hex'); }

router.get('/schools', authMiddleware, superadminOnly, (req, res) => {
  const schools = db.prepare(`SELECT s.*, (SELECT COUNT(*) FROM students WHERE school_id=s.id) as students_count, (SELECT COUNT(*) FROM teachers WHERE school_id=s.id) as teachers_count FROM schools s ORDER BY s.name`).all();
  res.json(schools);
});

router.post('/schools', authMiddleware, superadminOnly, (req, res) => {
  const { name, number, address, city } = req.body;
  if (!name) return res.status(400).json({ error: 'Укажите название' });
  const r = db.prepare('INSERT INTO schools (name, number, address, city) VALUES (?, ?, ?, ?)').run(name, number||'', address||'', city||'Москва');
  db.prepare('INSERT INTO school_settings (school_id, min_grades_attestation) VALUES (?, ?)').run(r.lastInsertRowid, 5);
  res.status(201).json({ id: r.lastInsertRowid, name });
});

router.put('/schools/:id', authMiddleware, superadminOnly, (req, res) => {
  const { name, number, address, city } = req.body;
  db.prepare('UPDATE schools SET name=?, number=?, address=?, city=? WHERE id=?').run(name, number, address, city, req.params.id);
  res.json(db.prepare('SELECT * FROM schools WHERE id=?').get(req.params.id));
});

router.delete('/schools/:id', authMiddleware, superadminOnly, (req, res) => {
  db.prepare('DELETE FROM schools WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

router.get('/admins', authMiddleware, superadminOnly, (req, res) => {
  const admins = db.prepare(`SELECT u.*, sc.name as school_name FROM users u LEFT JOIN schools sc ON sc.id=u.school_id WHERE u.role='admin' ORDER BY sc.name`).all();
  res.json(admins);
});

router.post('/admins', authMiddleware, superadminOnly, (req, res) => {
  const { login, password, school_id } = req.body;
  if (!login||!password||!school_id) return res.status(400).json({ error: 'Заполните поля' });
  if (db.prepare('SELECT id FROM users WHERE login=?').get(login)) return res.status(400).json({ error: 'Логин занят' });
  const r = db.prepare('INSERT INTO users (login, password, role, person_id, school_id) VALUES (?, ?, ?, ?, ?)').run(login, hashPw(password), 'admin', null, school_id);
  res.status(201).json({ id: r.lastInsertRowid, login, school_id });
});

router.delete('/admins/:id', authMiddleware, superadminOnly, (req, res) => {
  db.prepare('DELETE FROM users WHERE id=? AND role=?').run(req.params.id, 'admin');
  res.json({ success: true });
});

router.get('/stats', authMiddleware, superadminOnly, (req, res) => {
  res.json({
    schools:  db.prepare('SELECT COUNT(*) as c FROM schools').get().c,
    students: db.prepare('SELECT COUNT(*) as c FROM students').get().c,
    teachers: db.prepare('SELECT COUNT(*) as c FROM teachers').get().c,
    admins:   db.prepare("SELECT COUNT(*) as c FROM users WHERE role='admin'").get().c,
  });
});

module.exports = router;
