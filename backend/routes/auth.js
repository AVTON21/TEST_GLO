const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const db = require('../db');

const JWT_SECRET = process.env.JWT_SECRET || 'school_secret_key_2024';
function hashPw(p) { return crypto.createHash('sha256').update(p).digest('hex'); }

router.post('/login', (req, res) => {
  const { login, password } = req.body;
  if (!login || !password) return res.status(400).json({ error: 'Введите логин и пароль' });

  const user = db.prepare('SELECT * FROM users WHERE login = ?').get(login);
  if (!user || hashPw(password) !== user.password)
    return res.status(401).json({ error: 'Неверный логин или пароль' });

  let profile = null;
  if (user.role === 'student') profile = db.prepare('SELECT * FROM students WHERE id = ?').get(user.person_id);
  else if (user.role === 'teacher') profile = db.prepare('SELECT * FROM teachers WHERE id = ?').get(user.person_id);
  else if (user.role === 'parent')  profile = db.prepare('SELECT * FROM parents WHERE id = ?').get(user.person_id);

  const token = jwt.sign(
    { userId: user.id, role: user.role, personId: user.person_id, schoolId: user.school_id },
    JWT_SECRET, { expiresIn: '7d' }
  );

  res.cookie('school_token', token, { httpOnly: true, maxAge: 7*24*60*60*1000, sameSite: 'strict' });
  res.json({ token, user: { id: user.id, login: user.login, role: user.role, personId: user.person_id, schoolId: user.school_id, profile } });
});

router.post('/logout', (req, res) => {
  res.clearCookie('school_token');
  res.json({ success: true });
});

router.get('/me', (req, res) => {
  const auth = req.headers.authorization;
  if (!auth) return res.status(401).json({ error: 'Не авторизован' });
  try {
    const decoded = jwt.verify(auth.split(' ')[1], JWT_SECRET);
    const user = db.prepare('SELECT id, login, role, person_id, school_id FROM users WHERE id = ?').get(decoded.userId);
    if (!user) return res.status(401).json({ error: 'Не найден' });
    let profile = null;
    if (user.role === 'student') profile = db.prepare('SELECT * FROM students WHERE id = ?').get(user.person_id);
    else if (user.role === 'teacher') profile = db.prepare('SELECT * FROM teachers WHERE id = ?').get(user.person_id);
    else if (user.role === 'parent')  profile = db.prepare('SELECT * FROM parents WHERE id = ?').get(user.person_id);
    res.json({ ...user, profile });
  } catch { res.status(401).json({ error: 'Недействительный токен' }); }
});

module.exports = router;
