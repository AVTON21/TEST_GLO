const express = require('express');
const router = express.Router();
const db = require('../db');
const { authMiddleware, teacherOnly } = require('../middleware');
const { getAccessibleStudent, getDefaultStudentForUser } = require('../services/userContextService');

const NUMERIC = ['2', '3', '4', '5'];

const PERIODS = {
  Q1: { start: '2024-09-01', end: '2024-10-31' },
  Q2: { start: '2024-11-01', end: '2024-12-31' },
  Q3: { start: '2025-01-09', end: '2025-03-23' },
  Q4: { start: '2025-04-01', end: '2025-05-31' },
};

// Хелперы ниже отвечают за две вещи:
// 1. единый доступ к данным ученика и предмета;
// 2. одинаковые правила прав доступа для teacher / admin / parent / student.
function getMinForSubject(schoolId, subject) {
  const subjectSetting = db.prepare('SELECT min_grades FROM subject_attestation WHERE school_id=? AND subject=?').get(schoolId, subject);
  if (subjectSetting) return subjectSetting.min_grades;

  const schoolSetting = db.prepare('SELECT min_grades_attestation FROM school_settings WHERE school_id=?').get(schoolId);
  return schoolSetting ? schoolSetting.min_grades_attestation : 5;
}

function canTeacherGrade(teacherId, className, schoolId, subject, teacherSubject) {
  const classroom = db.prepare('SELECT homeroom_teacher_id FROM classes WHERE name=? AND school_id=?').get(className, schoolId);
  if (classroom && Number(classroom.homeroom_teacher_id) === Number(teacherId)) return true;
  return subject === teacherSubject;
}

function generateLessonDates(className, subject, schoolId, periodStart, periodEnd) {
  const dayMap = { monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 0 };
  const lessons = db.prepare(`
    SELECT DISTINCT day
    FROM schedule
    WHERE class_name=? AND subject=? AND school_id=?
  `).all(className, subject, schoolId);

  if (!lessons.length) return [];

  const lessonDays = lessons.map((lesson) => dayMap[lesson.day]);
  const dates = [];
  const current = new Date(periodStart);
  const end = new Date(periodEnd);

  while (current <= end) {
    if (lessonDays.includes(current.getDay())) {
      dates.push(current.toISOString().split('T')[0]);
    }
    current.setDate(current.getDate() + 1);
  }

  return dates;
}

function getTeacherSubject(teacherId) {
  const teacher = db.prepare('SELECT subject FROM teachers WHERE id=?').get(teacherId);
  return teacher ? teacher.subject : null;
}

function resolveStudentForRead(user, requestedStudentId) {
  const fallbackStudent = !requestedStudentId ? getDefaultStudentForUser(user) : null;
  const effectiveStudentId = requestedStudentId || (fallbackStudent ? fallbackStudent.id : null);
  if (!effectiveStudentId) return null;
  return getAccessibleStudent(user, effectiveStudentId);
}

function ensureTeacherCanWorkWithSubject(user, className, subject) {
  if (user.role !== 'teacher') return true;
  return canTeacherGrade(user.personId, className, user.schoolId, subject, getTeacherSubject(user.personId));
}

function getScopedGradeRecord(user, gradeId) {
  const row = db.prepare(`
    SELECT g.*, s.class_name, s.school_id
    FROM grades g
    JOIN students s ON s.id=g.student_id
    WHERE g.id=?
  `).get(gradeId);

  if (!row) return null;
  if (user.role !== 'superadmin' && Number(row.school_id) !== Number(user.schoolId)) return null;
  if (!ensureTeacherCanWorkWithSubject(user, row.class_name, row.subject)) return null;
  return row;
}

function buildSummary(studentId, schoolId, period) {
  const range = period && PERIODS[period] ? PERIODS[period] : null;
  const dateFilter = range ? `AND date >= '${range.start}' AND date <= '${range.end}'` : '';

  const summary = db.prepare(`
    SELECT subject,
      COUNT(*) AS total_count,
      COUNT(CASE WHEN grade IN ('2','3','4','5') THEN 1 END) AS numeric_count,
      ROUND(AVG(CASE WHEN grade IN ('2','3','4','5') THEN CAST(grade AS REAL) END), 2) AS avg_grade
    FROM grades
    WHERE student_id=? ${dateFilter}
    GROUP BY subject
    ORDER BY subject
  `).all(studentId);

  return summary.map((row) => {
    const minGrades = getMinForSubject(schoolId, row.subject);
    return {
      ...row,
      missing_for_attestation: Math.max(0, minGrades - row.numeric_count),
      min_grades: minGrades,
    };
  });
}

// Чтение оценок поддерживает student / parent без обязательного student_id.
router.get('/', authMiddleware, (req, res) => {
  const student = resolveStudentForRead(req.user, req.query.student_id ? Number(req.query.student_id) : null);
  if (!student) return res.status(400).json({ error: 'Укажите student_id или войдите под учеником/родителем' });

  const grades = db.prepare(`
    SELECT g.*, t.full_name AS teacher_name
    FROM grades g
    LEFT JOIN teachers t ON g.teacher_id=t.id
    JOIN students s ON s.id=g.student_id
    WHERE g.student_id=? AND s.school_id=?
    ORDER BY g.date DESC
  `).all(student.id, student.school_id);

  res.json(grades);
});

router.get('/summary', authMiddleware, (req, res) => {
  const student = resolveStudentForRead(req.user, req.query.student_id ? Number(req.query.student_id) : null);
  if (!student) return res.status(400).json({ error: 'Укажите student_id или войдите под учеником/родителем' });

  res.json(buildSummary(student.id, student.school_id, req.query.period));
});

router.get('/teacher-subjects', authMiddleware, teacherOnly, (req, res) => {
  const { class_name } = req.query;
  if (!class_name) return res.status(400).json({ error: 'Укажите class_name' });

  const classroom = db.prepare('SELECT homeroom_teacher_id FROM classes WHERE name=? AND school_id=?').get(class_name, req.user.schoolId);
  const isHomeroom = classroom && Number(classroom.homeroom_teacher_id) === Number(req.user.personId);

  if (isHomeroom || req.user.role !== 'teacher') {
    const subjects = db.prepare(`
      SELECT DISTINCT subject
      FROM schedule
      WHERE class_name=? AND school_id=?
      ORDER BY subject
    `).all(class_name, req.user.schoolId);

    return res.json({ subjects: subjects.map((item) => item.subject), isHomeroom: true });
  }

  return res.json({ subjects: [getTeacherSubject(req.user.personId) || ''], isHomeroom: false });
});

// Журнал учителя/админа строится из расписания + фактически выставленных оценок.
router.get('/journal', authMiddleware, teacherOnly, (req, res) => {
  const { class_name, subject, period } = req.query;
  if (!class_name || !subject) return res.status(400).json({ error: 'Укажите class_name и subject' });
  if (!ensureTeacherCanWorkWithSubject(req.user, class_name, subject)) {
    return res.status(403).json({ error: 'Нет доступа к этому предмету' });
  }

  const periodKey = period && PERIODS[period] ? period : 'Q1';
  const range = PERIODS[periodKey];

  const students = db.prepare(`
    SELECT id, full_name
    FROM students
    WHERE class_name=? AND school_id=?
    ORDER BY full_name
  `).all(class_name, req.user.schoolId);

  const scheduleDates = generateLessonDates(class_name, subject, req.user.schoolId, range.start, range.end);
  const allGrades = db.prepare(`
    SELECT g.*
    FROM grades g
    JOIN students s ON g.student_id=s.id
    WHERE s.class_name=? AND g.subject=? AND s.school_id=?
      AND g.date >= ? AND g.date <= ?
    ORDER BY g.date
  `).all(class_name, subject, req.user.schoolId, range.start, range.end);

  const allDates = [...new Set([...scheduleDates, ...allGrades.map((grade) => grade.date)])].sort();
  const gradeMap = {};
  students.forEach((student) => { gradeMap[student.id] = {}; });
  allGrades.forEach((grade) => {
    if (gradeMap[grade.student_id]) gradeMap[grade.student_id][grade.date] = { id: grade.id, grade: grade.grade };
  });

  const finals = db.prepare(`
    SELECT f.student_id, f.grade
    FROM final_grades f
    JOIN students s ON f.student_id=s.id
    WHERE s.class_name=? AND f.subject=? AND f.period=? AND s.school_id=?
  `).all(class_name, subject, periodKey, req.user.schoolId);
  const finalMap = {};
  finals.forEach((final) => { finalMap[final.student_id] = final.grade; });

  const minGrades = getMinForSubject(req.user.schoolId, subject);
  students.forEach((student) => {
    const numericGrades = allGrades
      .filter((grade) => grade.student_id === student.id && NUMERIC.includes(grade.grade))
      .map((grade) => Number(grade.grade));

    student.avg = numericGrades.length
      ? (numericGrades.reduce((sum, value) => sum + value, 0) / numericGrades.length).toFixed(1)
      : '—';
    student.missing = Math.max(0, minGrades - numericGrades.length);
    student.minGrades = minGrades;
  });

  res.json({ students, dates: allDates, gradeMap, finalMap, period: periodKey });
});

router.get('/student-finals', authMiddleware, (req, res) => {
  const student = resolveStudentForRead(req.user, req.query.student_id ? Number(req.query.student_id) : null);
  if (!student) return res.status(400).json({ error: 'Укажите student_id или войдите под учеником/родителем' });

  const finals = db.prepare(`
    SELECT f.subject, f.period, f.grade
    FROM final_grades f
    JOIN students s ON s.id=f.student_id
    WHERE f.student_id=? AND s.school_id=?
    ORDER BY f.subject, f.period
  `).all(student.id, student.school_id);

  const map = {};
  finals.forEach((final) => {
    if (!map[final.subject]) map[final.subject] = {};
    map[final.subject][final.period] = final.grade;
  });

  res.json(map);
});

router.get('/final', authMiddleware, teacherOnly, (req, res) => {
  const { class_name, subject, period } = req.query;
  if (!class_name || !subject || !period) {
    return res.status(400).json({ error: 'Укажите class_name, subject, period' });
  }
  if (!ensureTeacherCanWorkWithSubject(req.user, class_name, subject)) {
    return res.status(403).json({ error: 'Нет доступа к этому предмету' });
  }

  const finals = db.prepare(`
    SELECT f.student_id, f.grade
    FROM final_grades f
    JOIN students s ON f.student_id = s.id
    WHERE s.class_name = ? AND f.subject = ? AND f.period = ? AND s.school_id = ?
  `).all(class_name, subject, period, req.user.schoolId);

  const finalMap = {};
  finals.forEach((final) => { finalMap[final.student_id] = final.grade; });
  res.json({ finalMap });
});

router.put('/journal/cell', authMiddleware, teacherOnly, (req, res) => {
  const { student_id, subject, date, grade } = req.body;
  if (!student_id || !subject || !date) return res.status(400).json({ error: 'Укажите student_id, subject, date' });

  const student = getAccessibleStudent(req.user, Number(student_id));
  if (!student) return res.status(404).json({ error: 'Ученик не найден или недоступен' });
  if (!ensureTeacherCanWorkWithSubject(req.user, student.class_name, subject)) {
    return res.status(403).json({ error: 'Нет доступа к этому предмету' });
  }

  const existing = db.prepare('SELECT id FROM grades WHERE student_id=? AND subject=? AND date=?').get(student.id, subject, date);
  if (!grade || grade === '') {
    if (existing) db.prepare('DELETE FROM grades WHERE id=?').run(existing.id);
    return res.json({ deleted: true });
  }

  const teacherId = req.user.personId || null;
  if (existing) {
    db.prepare('UPDATE grades SET grade=?, teacher_id=? WHERE id=?').run(grade, teacherId, existing.id);
    return res.json(db.prepare('SELECT * FROM grades WHERE id=?').get(existing.id));
  }

  const result = db.prepare(`
    INSERT INTO grades (student_id, subject, grade, date, teacher_id)
    VALUES (?, ?, ?, ?, ?)
  `).run(student.id, subject, grade, date, teacherId);

  return res.status(201).json({ id: result.lastInsertRowid, student_id: student.id, subject, grade, date });
});

router.put('/final', authMiddleware, teacherOnly, (req, res) => {
  const { student_id, subject, period, grade } = req.body;
  if (!student_id || !subject || !period) return res.status(400).json({ error: 'Заполните поля' });

  const student = getAccessibleStudent(req.user, Number(student_id));
  if (!student) return res.status(404).json({ error: 'Ученик не найден или недоступен' });
  if (!ensureTeacherCanWorkWithSubject(req.user, student.class_name, subject)) {
    return res.status(403).json({ error: 'Нет доступа' });
  }

  const existing = db.prepare(`
    SELECT id
    FROM final_grades
    WHERE student_id=? AND subject=? AND period=?
  `).get(student.id, subject, period);

  if (!grade || grade === '') {
    if (existing) db.prepare('DELETE FROM final_grades WHERE id=?').run(existing.id);
    return res.json({ deleted: true });
  }

  const teacherId = req.user.personId || null;
  if (existing) {
    db.prepare('UPDATE final_grades SET grade=?, teacher_id=? WHERE id=?').run(grade, teacherId, existing.id);
  } else {
    db.prepare(`
      INSERT INTO final_grades (student_id, subject, grade, period, teacher_id)
      VALUES (?, ?, ?, ?, ?)
    `).run(student.id, subject, grade, period, teacherId);
  }

  res.json({ success: true, student_id: student.id, subject, period, grade });
});

router.post('/final/auto', authMiddleware, teacherOnly, (req, res) => {
  const { class_name, subject, period, dry_run } = req.body;
  if (!class_name || !subject || !period) return res.status(400).json({ error: 'Заполните поля' });
  if (!ensureTeacherCanWorkWithSubject(req.user, class_name, subject)) {
    return res.status(403).json({ error: 'Нет доступа к этому предмету' });
  }

  const range = PERIODS[period];
  if (!range) return res.status(400).json({ error: 'Неверная четверть' });

  const students = db.prepare(`
    SELECT s.*
    FROM students s
    WHERE s.class_name=? AND s.school_id=?
    ORDER BY s.full_name
  `).all(class_name, req.user.schoolId);

  const minGrades = getMinForSubject(req.user.schoolId, subject);
  const results = [];
  const notAttested = [];

  students.forEach((student) => {
    const grades = db.prepare(`
      SELECT grade
      FROM grades
      WHERE student_id=? AND subject=? AND date>=? AND date<=?
    `).all(student.id, subject, range.start, range.end);

    const numericGrades = grades
      .filter((item) => NUMERIC.includes(item.grade))
      .map((item) => Number(item.grade));

    if (numericGrades.length < minGrades) {
      notAttested.push({ student_id: student.id, full_name: student.full_name, has: numericGrades.length, need: minGrades });
      return;
    }

    const avg = numericGrades.reduce((sum, value) => sum + value, 0) / numericGrades.length;
    const finalGrade = String(Math.max(2, Math.min(5, Math.round(avg))));

    if (!dry_run) {
      const existing = db.prepare(`
        SELECT id
        FROM final_grades
        WHERE student_id=? AND subject=? AND period=?
      `).get(student.id, subject, period);

      if (existing) {
        db.prepare('UPDATE final_grades SET grade=?, teacher_id=? WHERE id=?').run(finalGrade, req.user.personId || null, existing.id);
      } else {
        db.prepare(`
          INSERT INTO final_grades (student_id, subject, grade, period, teacher_id)
          VALUES (?, ?, ?, ?, ?)
        `).run(student.id, subject, finalGrade, period, req.user.personId || null);
      }
    }

    results.push({ student_id: student.id, full_name: student.full_name, grade: finalGrade, avg: avg.toFixed(2) });
  });

  res.json({ set: results, not_attested: notAttested, minGrades });
});

router.post('/', authMiddleware, teacherOnly, (req, res) => {
  const { student_id, subject, grade, date, comment } = req.body;
  if (!student_id || !subject || !grade) return res.status(400).json({ error: 'Заполните поля' });

  const student = getAccessibleStudent(req.user, Number(student_id));
  if (!student) return res.status(404).json({ error: 'Ученик не найден или недоступен' });
  if (!ensureTeacherCanWorkWithSubject(req.user, student.class_name, subject)) {
    return res.status(403).json({ error: 'Вы можете ставить оценки только по своему предмету' });
  }

  const result = db.prepare(`
    INSERT INTO grades (student_id, subject, grade, date, teacher_id, comment)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    student.id,
    subject,
    grade,
    date || new Date().toISOString().split('T')[0],
    req.user.personId || null,
    comment || ''
  );

  res.status(201).json({ id: result.lastInsertRowid, student_id: student.id, subject, grade });
});

router.put('/:id', authMiddleware, teacherOnly, (req, res) => {
  const current = getScopedGradeRecord(req.user, req.params.id);
  if (!current) return res.status(404).json({ error: 'Оценка не найдена или недоступна для изменения' });

  const { grade, comment } = req.body;
  db.prepare('UPDATE grades SET grade=?, comment=? WHERE id=?').run(grade, comment || '', req.params.id);
  res.json(db.prepare('SELECT * FROM grades WHERE id=?').get(req.params.id));
});

router.delete('/:id', authMiddleware, teacherOnly, (req, res) => {
  const current = getScopedGradeRecord(req.user, req.params.id);
  if (!current) return res.status(404).json({ error: 'Оценка не найдена или недоступна для удаления' });

  db.prepare('DELETE FROM grades WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

module.exports = router;
