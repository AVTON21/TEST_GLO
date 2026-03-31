const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const db = require('../db');
const { authMiddleware, adminOnly } = require('../middleware');

function hashPw(p) { return crypto.createHash('sha256').update(p).digest('hex'); }

function getSchoolScopedEntity(tableName, id, schoolId) {
  return db.prepare(`SELECT * FROM ${tableName} WHERE id=? AND school_id=?`).get(id, schoolId);
}

// ── Stats ─────────────────────────────────────────────────────
router.get('/stats', authMiddleware, adminOnly, (req, res) => {
  const sid = req.user.schoolId;
  res.json({
    students:  db.prepare('SELECT COUNT(*) as c FROM students WHERE school_id=?').get(sid).c,
    teachers:  db.prepare('SELECT COUNT(*) as c FROM teachers WHERE school_id=?').get(sid).c,
    classes:   db.prepare('SELECT COUNT(*) as c FROM classes WHERE school_id=?').get(sid).c,
    grades:    db.prepare('SELECT COUNT(*) as c FROM grades g JOIN students s ON g.student_id=s.id WHERE s.school_id=?').get(sid).c,
  });
});

// ── Settings ──────────────────────────────────────────────────
router.get('/settings', authMiddleware, adminOnly, (req, res) => {
  const s = db.prepare('SELECT * FROM school_settings WHERE school_id=?').get(req.user.schoolId);
  res.json(s || { min_grades_attestation: 5 });
});

router.put('/settings', authMiddleware, adminOnly, (req, res) => {
  const { min_grades_attestation } = req.body;
  const ex = db.prepare('SELECT id FROM school_settings WHERE school_id=?').get(req.user.schoolId);
  if (ex) db.prepare('UPDATE school_settings SET min_grades_attestation=? WHERE school_id=?').run(min_grades_attestation, req.user.schoolId);
  else db.prepare('INSERT INTO school_settings (school_id, min_grades_attestation) VALUES (?, ?)').run(req.user.schoolId, min_grades_attestation);
  res.json({ success: true, min_grades_attestation });
});

// ── Classes ───────────────────────────────────────────────────
router.get('/classes', authMiddleware, adminOnly, (req, res) => {
  const classes = db.prepare(`
    SELECT c.*, COUNT(s.id) as student_count, t.full_name as homeroom_name
    FROM classes c
    LEFT JOIN students s ON s.class_name=c.name AND s.school_id=c.school_id
    LEFT JOIN teachers t ON t.id=c.homeroom_teacher_id
    WHERE c.school_id=? GROUP BY c.id ORDER BY c.grade_number, c.letter
  `).all(req.user.schoolId);
  res.json(classes);
});

router.post('/classes', authMiddleware, adminOnly, (req, res) => {
  const { name, grade_number, letter, academic_year } = req.body;
  if (!name) return res.status(400).json({ error: 'Укажите название класса' });
  const r = db.prepare('INSERT INTO classes (name, school_id, grade_number, letter, academic_year) VALUES (?, ?, ?, ?, ?)').run(name, req.user.schoolId, grade_number||null, letter||null, academic_year||'2025-2026');
  res.status(201).json({ id: r.lastInsertRowid, name });
});

router.delete('/classes/:id', authMiddleware, adminOnly, (req, res) => {
  const cls = db.prepare('SELECT * FROM classes WHERE id=? AND school_id=?').get(req.params.id, req.user.schoolId);
  if (!cls) return res.status(404).json({ error: 'Класс не найден' });
  db.prepare('DELETE FROM classes WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// ── Promote classes to next year ──────────────────────────────
router.post('/classes/promote', authMiddleware, adminOnly, (req, res) => {
  const { class_ids, confirm } = req.body;
  if (!confirm) return res.status(400).json({ error: 'Требуется подтверждение' });
  if (class_ids !== undefined && !Array.isArray(class_ids)) {
    return res.status(400).json({ error: 'class_ids должен быть массивом' });
  }
  const normalizedIds = Array.isArray(class_ids)
    ? class_ids
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0)
    : null;
  if (Array.isArray(class_ids) && normalizedIds.length === 0) {
    return res.status(400).json({ error: 'Передайте хотя бы один id класса' });
  }

  let classes;
  if (normalizedIds && normalizedIds.length > 0) {
    classes = db
      .prepare(`SELECT * FROM classes WHERE school_id=? AND id IN (${normalizedIds.map(() => '?').join(',')})`)
      .all(req.user.schoolId, ...normalizedIds);
  } else {
    classes = db.prepare('SELECT * FROM classes WHERE school_id=?').all(req.user.schoolId);
  }

  const promoted = [];
  for (const cls of classes) {
    const newGrade = (cls.grade_number || 0) + 1;
    if (newGrade > 11) {
      // Выпускной класс — архивируем
      db.prepare(`UPDATE classes SET academic_year='archived' WHERE id=?`).run(cls.id);
      promoted.push({ old: cls.name, new: 'Выпущен', id: cls.id });
    } else {
      const newName = newGrade + (cls.letter || '');
      db.prepare('UPDATE classes SET name=?, grade_number=?, academic_year=? WHERE id=?').run(newName, newGrade, '2026-2027', cls.id);
      // Переводим учеников
      db.prepare('UPDATE students SET class_name=? WHERE class_name=? AND school_id=?').run(newName, cls.name, req.user.schoolId);
      promoted.push({ old: cls.name, new: newName, id: cls.id });
    }
  }
  res.json({ success: true, promoted });
});

// ── Students CRUD ─────────────────────────────────────────────
router.get('/students', authMiddleware, adminOnly, (req, res) => {
  const rows = db.prepare(`SELECT s.*, u.login, u.id as user_id FROM students s LEFT JOIN users u ON u.person_id=s.id AND u.role='student' WHERE s.school_id=? ORDER BY s.class_name, s.full_name`).all(req.user.schoolId);
  res.json(rows);
});

router.post('/students', authMiddleware, adminOnly, (req, res) => {
  const { full_name, class_name, email, phone, birth_date, login, password } = req.body;
  if (!full_name||!class_name||!login||!password) return res.status(400).json({ error: 'Заполните обязательные поля' });
  if (db.prepare('SELECT id FROM users WHERE login=?').get(login)) return res.status(400).json({ error: 'Логин занят' });
  const school = db.prepare('SELECT name FROM schools WHERE id=?').get(req.user.schoolId);
  const s = db.prepare('INSERT INTO students (full_name, class_name, email, phone, school, birth_date, school_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(full_name, class_name, email||'', phone||'', school?.name||'', birth_date||'', req.user.schoolId);
  db.prepare('INSERT INTO users (login, password, role, person_id, school_id) VALUES (?, ?, ?, ?, ?)').run(login, hashPw(password), 'student', s.lastInsertRowid, req.user.schoolId);
  res.status(201).json({ id: s.lastInsertRowid, full_name, class_name, login });
});

router.put('/students/:id', authMiddleware, adminOnly, (req, res) => {
  const { full_name, class_name, email, phone, birth_date, login, password } = req.body;
  const s = db.prepare('SELECT * FROM students WHERE id=? AND school_id=?').get(req.params.id, req.user.schoolId);
  if (!s) return res.status(404).json({ error: 'Не найден' });
  db.prepare('UPDATE students SET full_name=?, class_name=?, email=?, phone=?, birth_date=? WHERE id=?').run(full_name||s.full_name, class_name||s.class_name, email??s.email, phone??s.phone, birth_date??s.birth_date, req.params.id);
  const u = db.prepare("SELECT * FROM users WHERE person_id=? AND role='student'").get(req.params.id);
  if (u) {
    if (login && login !== u.login) { if(db.prepare('SELECT id FROM users WHERE login=? AND id!=?').get(login, u.id)) return res.status(400).json({error:'Логин занят'}); db.prepare('UPDATE users SET login=? WHERE id=?').run(login, u.id); }
    if (password) db.prepare('UPDATE users SET password=? WHERE id=?').run(hashPw(password), u.id);
  }
  res.json(db.prepare('SELECT * FROM students WHERE id=?').get(req.params.id));
});

router.delete('/students/:id', authMiddleware, adminOnly, (req, res) => {
  const student = getSchoolScopedEntity('students', req.params.id, req.user.schoolId);
  if (!student) return res.status(404).json({ error: 'Ученик не найден' });
  db.prepare('DELETE FROM grades WHERE student_id=?').run(req.params.id);
  db.prepare("DELETE FROM users WHERE person_id=? AND role='student'").run(req.params.id);
  db.prepare('DELETE FROM students WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// ── Teachers CRUD ─────────────────────────────────────────────
router.get('/teachers', authMiddleware, adminOnly, (req, res) => {
  const rows = db.prepare(`SELECT t.*, u.login FROM teachers t LEFT JOIN users u ON u.person_id=t.id AND u.role='teacher' WHERE t.school_id=? ORDER BY t.full_name`).all(req.user.schoolId);
  res.json(rows);
});

router.post('/teachers', authMiddleware, adminOnly, (req, res) => {
  const { full_name, subject, email, phone, login, password } = req.body;
  if (!full_name||!subject||!login||!password) return res.status(400).json({ error: 'Заполните поля' });
  if (db.prepare('SELECT id FROM users WHERE login=?').get(login)) return res.status(400).json({ error: 'Логин занят' });
  const t = db.prepare('INSERT INTO teachers (full_name, subject, email, phone, school_id) VALUES (?, ?, ?, ?, ?)').run(full_name, subject, email||'', phone||'', req.user.schoolId);
  db.prepare('INSERT INTO users (login, password, role, person_id, school_id) VALUES (?, ?, ?, ?, ?)').run(login, hashPw(password), 'teacher', t.lastInsertRowid, req.user.schoolId);
  res.status(201).json({ id: t.lastInsertRowid, full_name, subject, login });
});

router.put('/teachers/:id', authMiddleware, adminOnly, (req, res) => {
  const { full_name, subject, email, phone, login, password } = req.body;
  const t = db.prepare('SELECT * FROM teachers WHERE id=? AND school_id=?').get(req.params.id, req.user.schoolId);
  if (!t) return res.status(404).json({ error: 'Не найден' });
  db.prepare('UPDATE teachers SET full_name=?, subject=?, email=?, phone=? WHERE id=?').run(full_name||t.full_name, subject||t.subject, email??t.email, phone??t.phone, req.params.id);
  const u = db.prepare("SELECT * FROM users WHERE person_id=? AND role='teacher'").get(req.params.id);
  if (u) {
    if (login && login !== u.login) { if(db.prepare('SELECT id FROM users WHERE login=? AND id!=?').get(login, u.id)) return res.status(400).json({error:'Логин занят'}); db.prepare('UPDATE users SET login=? WHERE id=?').run(login, u.id); }
    if (password) db.prepare('UPDATE users SET password=? WHERE id=?').run(hashPw(password), u.id);
  }
  res.json(db.prepare('SELECT * FROM teachers WHERE id=?').get(req.params.id));
});

router.delete('/teachers/:id', authMiddleware, adminOnly, (req, res) => {
  const teacher = getSchoolScopedEntity('teachers', req.params.id, req.user.schoolId);
  if (!teacher) return res.status(404).json({ error: 'Учитель не найден' });
  db.prepare('DELETE FROM schedule WHERE teacher_id=?').run(req.params.id);
  db.prepare('DELETE FROM homework WHERE teacher_id=?').run(req.params.id);
  db.prepare("DELETE FROM users WHERE person_id=? AND role='teacher'").run(req.params.id);
  db.prepare('DELETE FROM teachers WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// ── Parents CRUD ──────────────────────────────────────────────
router.get('/parents', authMiddleware, adminOnly, (req, res) => {
  const rows = db.prepare(`SELECT p.*, u.login, GROUP_CONCAT(s.full_name,' | ') as children_names, GROUP_CONCAT(s.id,',') as children_ids FROM parents p LEFT JOIN users u ON u.person_id=p.id AND u.role='parent' LEFT JOIN parent_students ps ON ps.parent_id=p.id LEFT JOIN students s ON s.id=ps.student_id WHERE p.school_id=? GROUP BY p.id ORDER BY p.full_name`).all(req.user.schoolId);
  res.json(rows);
});

router.post('/parents', authMiddleware, adminOnly, (req, res) => {
  const { full_name, email, phone, login, password, student_ids } = req.body;
  if (!full_name||!login||!password) return res.status(400).json({ error: 'Заполните поля' });
  if (db.prepare('SELECT id FROM users WHERE login=?').get(login)) return res.status(400).json({ error: 'Логин занят' });
  const p = db.prepare('INSERT INTO parents (full_name, email, phone, school_id) VALUES (?, ?, ?, ?)').run(full_name, email||'', phone||'', req.user.schoolId);
  db.prepare('INSERT INTO users (login, password, role, person_id, school_id) VALUES (?, ?, ?, ?, ?)').run(login, hashPw(password), 'parent', p.lastInsertRowid, req.user.schoolId);
  if (student_ids?.length) { const iPS = db.prepare('INSERT INTO parent_students (parent_id, student_id, relation) VALUES (?, ?, ?)'); for(const sid of student_ids) iPS.run(p.lastInsertRowid, sid, 'Родитель'); }
  res.status(201).json({ id: p.lastInsertRowid, full_name, login });
});

router.put('/parents/:id', authMiddleware, adminOnly, (req, res) => {
  const { full_name, email, phone, login, password, student_ids } = req.body;
  const p = db.prepare('SELECT * FROM parents WHERE id=? AND school_id=?').get(req.params.id, req.user.schoolId);
  if (!p) return res.status(404).json({ error: 'Не найден' });
  db.prepare('UPDATE parents SET full_name=?, email=?, phone=? WHERE id=?').run(full_name||p.full_name, email??p.email, phone??p.phone, req.params.id);
  const u = db.prepare("SELECT * FROM users WHERE person_id=? AND role='parent'").get(req.params.id);
  if (u) {
    if (login && login !== u.login) { if(db.prepare('SELECT id FROM users WHERE login=? AND id!=?').get(login, u.id)) return res.status(400).json({error:'Логин занят'}); db.prepare('UPDATE users SET login=? WHERE id=?').run(login, u.id); }
    if (password) db.prepare('UPDATE users SET password=? WHERE id=?').run(hashPw(password), u.id);
  }
  if (student_ids !== undefined) { db.prepare('DELETE FROM parent_students WHERE parent_id=?').run(req.params.id); if(student_ids?.length) { const iPS=db.prepare('INSERT INTO parent_students (parent_id, student_id, relation) VALUES (?, ?, ?)'); for(const sid of student_ids) iPS.run(req.params.id,sid,'Родитель'); } }
  res.json(db.prepare('SELECT * FROM parents WHERE id=?').get(req.params.id));
});

router.delete('/parents/:id', authMiddleware, adminOnly, (req, res) => {
  const parent = getSchoolScopedEntity('parents', req.params.id, req.user.schoolId);
  if (!parent) return res.status(404).json({ error: 'Родитель не найден' });
  db.prepare('DELETE FROM parent_students WHERE parent_id=?').run(req.params.id);
  db.prepare("DELETE FROM users WHERE person_id=? AND role='parent'").run(req.params.id);
  db.prepare('DELETE FROM parents WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// ── Schedule ──────────────────────────────────────────────────
router.get('/schedule', authMiddleware, adminOnly, (req, res) => {
  const { class_name } = req.query;
  let rows;
  if (class_name) rows = db.prepare(`SELECT s.*, t.full_name as teacher_name FROM schedule s LEFT JOIN teachers t ON s.teacher_id=t.id WHERE s.class_name=? AND s.school_id=? ORDER BY CASE s.day WHEN 'monday' THEN 1 WHEN 'tuesday' THEN 2 WHEN 'wednesday' THEN 3 WHEN 'thursday' THEN 4 WHEN 'friday' THEN 5 WHEN 'saturday' THEN 6 END, s.time`).all(class_name, req.user.schoolId);
  else rows = db.prepare(`SELECT s.*, t.full_name as teacher_name FROM schedule s LEFT JOIN teachers t ON s.teacher_id=t.id WHERE s.school_id=? ORDER BY s.class_name, CASE s.day WHEN 'monday' THEN 1 WHEN 'tuesday' THEN 2 WHEN 'wednesday' THEN 3 WHEN 'thursday' THEN 4 WHEN 'friday' THEN 5 WHEN 'saturday' THEN 6 END, s.time`).all(req.user.schoolId);
  res.json(rows);
});

router.post('/schedule', authMiddleware, adminOnly, (req, res) => {
  const { class_name, day, time, subject, teacher_id, room } = req.body;
  if (!class_name||!day||!time||!subject) return res.status(400).json({ error: 'Заполните поля' });
  const r = db.prepare('INSERT INTO schedule (class_name, day, time, subject, teacher_id, room, school_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(class_name, day, time, subject, teacher_id||null, room||'', req.user.schoolId);
  res.status(201).json({ id: r.lastInsertRowid });
});

router.put('/schedule/:id', authMiddleware, adminOnly, (req, res) => {
  const { class_name, day, time, subject, teacher_id, room } = req.body;
  const ex = db.prepare('SELECT * FROM schedule WHERE id=? AND school_id=?').get(req.params.id, req.user.schoolId);
  if (!ex) return res.status(404).json({ error: 'Не найден' });
  db.prepare('UPDATE schedule SET class_name=?, day=?, time=?, subject=?, teacher_id=?, room=? WHERE id=?').run(class_name||ex.class_name, day||ex.day, time||ex.time, subject||ex.subject, teacher_id??ex.teacher_id, room??ex.room, req.params.id);
  res.json(db.prepare('SELECT * FROM schedule WHERE id=?').get(req.params.id));
});

router.delete('/schedule/:id', authMiddleware, adminOnly, (req, res) => {
  const scheduleItem = db.prepare('SELECT * FROM schedule WHERE id=? AND school_id=?').get(req.params.id, req.user.schoolId);
  if (!scheduleItem) return res.status(404).json({ error: 'Урок не найден' });
  db.prepare('DELETE FROM schedule WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// ── Grades for admin ──────────────────────────────────────────
router.get('/grades/journal', authMiddleware, adminOnly, (req, res) => {
  const { class_name, subject, period } = req.query;
  if (!class_name || !subject) return res.status(400).json({ error: 'Укажите class_name и subject' });

  const PERIODS = {
    Q1:{start:'2024-09-01',end:'2024-10-31'}, Q2:{start:'2024-11-01',end:'2024-12-31'},
    Q3:{start:'2025-01-09',end:'2025-03-23'}, Q4:{start:'2025-04-01',end:'2025-05-31'}
  };
  const p = period && PERIODS[period] ? period : 'Q1';
  const range = PERIODS[p];

  const dayMap = {monday:1,tuesday:2,wednesday:3,thursday:4,friday:5,saturday:6,sunday:0};
  const lessons = db.prepare('SELECT DISTINCT day FROM schedule WHERE class_name=? AND subject=? AND school_id=?').all(class_name, subject, req.user.schoolId);
  const lessonDays = lessons.map(l => dayMap[l.day]);
  const scheduleDates = [];
  const cur = new Date(range.start); const end = new Date(range.end);
  while (cur <= end) {
    if (lessonDays.includes(cur.getDay())) scheduleDates.push(cur.toISOString().split('T')[0]);
    cur.setDate(cur.getDate()+1);
  }

  const students = db.prepare('SELECT id, full_name FROM students WHERE class_name=? AND school_id=? ORDER BY full_name').all(class_name, req.user.schoolId);
  const allGrades = db.prepare('SELECT g.* FROM grades g JOIN students s ON g.student_id=s.id WHERE s.class_name=? AND g.subject=? AND s.school_id=? AND g.date>=? AND g.date<=?').all(class_name, subject, req.user.schoolId, range.start, range.end);
  const extraDates = [...new Set(allGrades.map(g => g.date))];
  const dates = [...new Set([...scheduleDates, ...extraDates])].sort();

  const gradeMap = {};
  for (const s of students) gradeMap[s.id] = {};
  for (const g of allGrades) { if(gradeMap[g.student_id]) gradeMap[g.student_id][g.date]={id:g.id,grade:g.grade}; }

  const finals = db.prepare('SELECT f.student_id, f.grade FROM final_grades f JOIN students s ON f.student_id=s.id WHERE s.class_name=? AND f.subject=? AND f.period=? AND s.school_id=?').all(class_name, subject, p, req.user.schoolId);
  const finalMap = {};
  finals.forEach(f => finalMap[f.student_id] = f.grade);

  const getMin = (subj) => {
    const sa = db.prepare('SELECT min_grades FROM subject_attestation WHERE school_id=? AND subject=?').get(req.user.schoolId, subj);
    if (sa) return sa.min_grades;
    const gs = db.prepare('SELECT min_grades_attestation FROM school_settings WHERE school_id=?').get(req.user.schoolId);
    return gs ? gs.min_grades_attestation : 5;
  };
  const minGrades = getMin(subject);

  for (const s of students) {
    const nums=allGrades.filter(g=>g.student_id===s.id&&['2','3','4','5'].includes(g.grade)).map(g=>parseFloat(g.grade));
    s.avg=nums.length?(nums.reduce((a,b)=>a+b,0)/nums.length).toFixed(1):'—';
    s.missing=Math.max(0, minGrades - nums.length);
  }
  res.json({ students, dates, gradeMap, finalMap, period: p });
});

// ── Subject Attestation ────────────────────────────────────────
router.get('/subject-attestation', authMiddleware, adminOnly, (req, res) => {
  // Вернуть все предметы из расписания с их минимумом
  const settings = db.prepare('SELECT * FROM school_settings WHERE school_id=?').get(req.user.schoolId);
  const globalMin = settings ? settings.min_grades_attestation : 5;
  
  const subjects = db.prepare(`SELECT DISTINCT subject FROM schedule WHERE school_id=? ORDER BY subject`).all(req.user.schoolId);
  const overrides = db.prepare('SELECT * FROM subject_attestation WHERE school_id=?').all(req.user.schoolId);
  const overMap = {};
  overrides.forEach(o => overMap[o.subject] = o.min_grades);
  
  res.json({
    globalMin,
    subjects: subjects.map(s => ({
      subject: s.subject,
      min_grades: overMap[s.subject] !== undefined ? overMap[s.subject] : globalMin,
      is_custom: overMap[s.subject] !== undefined
    }))
  });
});

router.put('/subject-attestation', authMiddleware, adminOnly, (req, res) => {
  const { subject, min_grades } = req.body;
  if (!subject || min_grades === undefined) return res.status(400).json({ error: 'Укажите subject и min_grades' });
  
  const existing = db.prepare('SELECT id FROM subject_attestation WHERE school_id=? AND subject=?').get(req.user.schoolId, subject);
  if (existing) {
    db.prepare('UPDATE subject_attestation SET min_grades=? WHERE id=?').run(min_grades, existing.id);
  } else {
    db.prepare('INSERT INTO subject_attestation (school_id, subject, min_grades) VALUES (?,?,?)').run(req.user.schoolId, subject, min_grades);
  }
  res.json({ success: true, subject, min_grades });
});

router.delete('/subject-attestation/:subject', authMiddleware, adminOnly, (req, res) => {
  db.prepare('DELETE FROM subject_attestation WHERE school_id=? AND subject=?').run(req.user.schoolId, decodeURIComponent(req.params.subject));
  res.json({ success: true });
});

// ── Homeroom Teacher for Class ─────────────────────────────────
router.put('/classes/:id/homeroom', authMiddleware, adminOnly, (req, res) => {
  const { teacher_id } = req.body;
  const cls = db.prepare('SELECT * FROM classes WHERE id=? AND school_id=?').get(req.params.id, req.user.schoolId);
  if (!cls) return res.status(404).json({ error: 'Класс не найден' });
  db.prepare('UPDATE classes SET homeroom_teacher_id=? WHERE id=?').run(teacher_id || null, req.params.id);
  res.json(db.prepare('SELECT c.*, t.full_name as homeroom_name FROM classes c LEFT JOIN teachers t ON t.id=c.homeroom_teacher_id WHERE c.id=?').get(req.params.id));
});

module.exports = router;
