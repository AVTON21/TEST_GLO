const { DAY_INDEX_TO_KEY, DAY_ORDER } = require('./constants');

function parseDateOnly(value) {
  if (value instanceof Date) {
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  }
  if (typeof value === 'string') {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) {
      return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    }
  }
  const parsed = new Date(value);
  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
}

function formatUtcDate(date) {
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

function parseJson(value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function stringifyJson(value, fallback = '{}') {
  try {
    return JSON.stringify(value);
  } catch {
    return fallback;
  }
}

function toIsoDate(date) {
  if (!date) return null;
  return formatUtcDate(parseDateOnly(date));
}

function getDayKeyFromDate(date) {
  return DAY_INDEX_TO_KEY[parseDateOnly(date).getUTCDay()];
}

function getWeekBounds(date) {
  const base = parseDateOnly(date);
  const day = base.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  const monday = new Date(base);
  monday.setUTCDate(base.getUTCDate() + diff);

  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  return {
    start: formatUtcDate(monday),
    end: formatUtcDate(sunday),
  };
}

function enumerateDates(startDate, endDate) {
  const dates = [];
  const current = parseDateOnly(startDate);
  const end = parseDateOnly(endDate);

  while (current <= end) {
    dates.push(formatUtcDate(current));
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return dates;
}

function getParallel(className) {
  const match = String(className || '').match(/^(\d{1,2})/);
  return match ? Number(match[1]) : null;
}

function inferCriticality(subject, classGrade, rules) {
  const normalizedSubject = String(subject || '').trim();
  const criticalSubjects = new Set(rules.critical_subjects || []);
  const flexibleSubjects = new Set(rules.flexible_subjects || []);
  const examGrades = new Set(rules.exam_grades || []);

  if (flexibleSubjects.has(normalizedSubject)) return 'flexible';
  if (criticalSubjects.has(normalizedSubject)) return 'critical';
  if (examGrades.has(classGrade)) return 'critical';
  return 'medium';
}

function buildLessonNumberMap(rows) {
  const times = [...new Set((rows || []).map((row) => row.time).filter(Boolean))].sort();
  return new Map(times.map((time, index) => [time, index + 1]));
}

function getGradeWindowDates(referenceDate) {
  const { start, end } = getWeekBounds(referenceDate);
  return DAY_ORDER.map((dayKey, index) => {
    const current = parseDateOnly(start);
    current.setUTCDate(current.getUTCDate() + index);
    return {
      dayKey,
      date: formatUtcDate(current),
    };
  });
}

function inferFloor(roomCode) {
  const match = String(roomCode || '').match(/^(\d)/);
  return match ? Number(match[1]) : null;
}

function compareLessons(a, b) {
  if (a.date && b.date && a.date !== b.date) return String(a.date).localeCompare(String(b.date));
  if (a.lesson_number && b.lesson_number && a.lesson_number !== b.lesson_number) {
    return a.lesson_number - b.lesson_number;
  }
  return String(a.time || '').localeCompare(String(b.time || ''));
}

module.exports = {
  parseJson,
  parseDateOnly,
  stringifyJson,
  formatUtcDate,
  toIsoDate,
  getDayKeyFromDate,
  getWeekBounds,
  enumerateDates,
  getParallel,
  inferCriticality,
  buildLessonNumberMap,
  getGradeWindowDates,
  inferFloor,
  compareLessons,
};
