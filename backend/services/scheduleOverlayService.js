const db = require('../db');
const { DAY_NAMES } = require('./substitutions/constants');
const { getGradeWindowDates, getWeekBounds } = require('./substitutions/utils');

function mapApprovedSubstitutionsByScheduleEntry(schoolId, startDate, endDate) {
  const rows = db.prepare(`
    SELECT s.*, t.full_name AS substitute_teacher_name
    FROM substitutions s
    LEFT JOIN teachers t ON t.id=s.substitute_teacher_id
    WHERE s.status='approved'
      AND s.date >= ?
      AND s.date <= ?
  `).all(startDate, endDate);

  const byScheduleKey = new Map();
  const byTeacher = new Map();
  rows.forEach((row) => {
    const scheduleKey = `${row.schedule_entry_id || 'none'}:${row.date}`;
    byScheduleKey.set(scheduleKey, row);
    if (row.substitute_teacher_id) {
      const teacherKey = `${row.substitute_teacher_id}:${row.date}`;
      const list = byTeacher.get(teacherKey) || [];
      list.push(row);
      byTeacher.set(teacherKey, list);
    }
  });

  return { byScheduleKey, byTeacher };
}

function buildSubstitutionMeta(substitution) {
  if (!substitution) return null;
  const breakdown = substitution.score_breakdown_json ? JSON.parse(substitution.score_breakdown_json) : {};
  const riskFlags = substitution.risk_flags_json ? JSON.parse(substitution.risk_flags_json) : [];
  return {
    id: substitution.id,
    type: substitution.substitution_type,
    status: substitution.status,
    score: substitution.final_score,
    reliability: breakdown.reliability || 'yellow',
    risk_flags: riskFlags,
  };
}

function buildWeekScheduleForClass(schoolId, className, referenceDate) {
  const weekDates = getGradeWindowDates(referenceDate || new Date());
  const { start, end } = getWeekBounds(referenceDate || new Date());
  const { byScheduleKey } = mapApprovedSubstitutionsByScheduleEntry(schoolId, start, end);
  const rows = db.prepare(`
    SELECT s.*, t.full_name AS teacher_name
    FROM schedule s
    LEFT JOIN teachers t ON t.id=s.teacher_id
    WHERE s.class_name=? AND (s.school_id=? OR s.school_id IS NULL)
    ORDER BY s.time
  `).all(className, schoolId);

  const grouped = {};
  weekDates.forEach(({ dayKey, date }) => {
    const lessons = rows
      .filter((row) => row.day === dayKey)
      .map((row) => {
        const substitution = byScheduleKey.get(`${row.id}:${date}`);
        return {
          ...row,
          date,
          teacher_name: substitution
            ? substitution.substitute_teacher_name || (substitution.substitution_type === 'self_study' ? 'Самостоятельная работа' : 'Ручное решение')
            : row.teacher_name,
          room: substitution && substitution.room_id
            ? (db.prepare('SELECT code FROM rooms WHERE id=?').get(substitution.room_id) || {}).code || row.room
            : row.room,
          substitution: buildSubstitutionMeta(substitution),
        };
      });

    if (lessons.length) grouped[dayKey] = { name: DAY_NAMES[dayKey], date, lessons };
  });

  return grouped;
}

function buildWeekScheduleForTeacher(schoolId, teacherId, referenceDate) {
  const weekDates = getGradeWindowDates(referenceDate || new Date());
  const { start, end } = getWeekBounds(referenceDate || new Date());
  const { byScheduleKey, byTeacher } = mapApprovedSubstitutionsByScheduleEntry(schoolId, start, end);
  const baseRows = db.prepare(`
    SELECT s.*, t.full_name AS teacher_name
    FROM schedule s
    LEFT JOIN teachers t ON t.id=s.teacher_id
    WHERE s.teacher_id=? AND (s.school_id=? OR s.school_id IS NULL)
    ORDER BY s.time
  `).all(teacherId, schoolId);

  const grouped = {};

  weekDates.forEach(({ dayKey, date }) => {
    const regularLessons = baseRows
      .filter((row) => row.day === dayKey)
      .filter((row) => {
        const substitution = byScheduleKey.get(`${row.id}:${date}`);
        return !substitution || substitution.substitute_teacher_id === teacherId;
      })
      .map((row) => ({
        ...row,
        date,
        substitution: buildSubstitutionMeta(byScheduleKey.get(`${row.id}:${date}`)),
      }));

    const substitutionLessons = (byTeacher.get(`${teacherId}:${date}`) || []).map((row) => {
      const snapshot = row.lesson_snapshot_json ? JSON.parse(row.lesson_snapshot_json) : {};
      return {
        id: row.id,
        class_name: row.class_name,
        day: snapshot.day || dayKey,
        time: snapshot.time || '',
        subject: row.subject,
        room: row.room_id ? ((db.prepare('SELECT code FROM rooms WHERE id=?').get(row.room_id) || {}).code || snapshot.room_code || '—') : (snapshot.room_code || '—'),
        teacher_id: teacherId,
        teacher_name: 'Замена',
        date,
        substitution: buildSubstitutionMeta(row),
      };
    });

    const lessons = [...regularLessons, ...substitutionLessons].sort((left, right) => String(left.time || '').localeCompare(String(right.time || '')));
    if (lessons.length) grouped[dayKey] = { name: DAY_NAMES[dayKey], date, lessons };
  });

  return grouped;
}

module.exports = {
  buildWeekScheduleForClass,
  buildWeekScheduleForTeacher,
};
