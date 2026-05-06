const db = require('../db');
const { buildWeekScheduleForClass, buildWeekScheduleForTeacher } = require('./scheduleOverlayService');
const { getProfileByUser, getDefaultStudentForUser } = require('./userContextService');

const DAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_LABELS = {
  monday: 'Понедельник',
  tuesday: 'Вторник',
  wednesday: 'Среда',
  thursday: 'Четверг',
  friday: 'Пятница',
  saturday: 'Суббота',
  sunday: 'Воскресенье',
};
const NUMERIC_GRADES = new Set(['2', '3', '4', '5']);

function clipText(value, maxLength = 220) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, maxLength);
}

function parseReferenceDate(referenceDate) {
  if (referenceDate instanceof Date) return new Date(referenceDate);
  if (typeof referenceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate)) {
    return new Date(`${referenceDate}T12:00:00`);
  }
  return new Date();
}

function formatDateOnly(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getDayKey(date) {
  return DAY_KEYS[date.getDay()];
}

function addDays(date, amount) {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
}

function formatDateLabel(date) {
  return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

function normalizeText(value) {
  return String(value || '').toLowerCase().replace(/ё/g, 'е');
}

function detectSubject(message, subjects) {
  const normalizedMessage = normalizeText(message);
  let winner = '';

  subjects.forEach((subject) => {
    const normalizedSubject = normalizeText(subject);
    const matched = normalizedMessage.includes(normalizedSubject)
      || normalizedSubject.split(/\s+/).some((part) => part.length >= 4 && normalizedMessage.includes(part.slice(0, 4)));

    if (matched && subject.length > winner.length) {
      winner = subject;
    }
  });

  return winner || null;
}

function inferIntent(message) {
  const text = normalizeText(message);
  return {
    wantsToday: /сегодня/.test(text),
    wantsTomorrow: /завтра/.test(text),
    wantsWeek: /недел/.test(text),
    wantsHomework: /дз|домаш|задал|задани/.test(text),
    wantsSchedule: /расписан|урок|кабинет|учител|пары/.test(text),
    wantsGrades: /оцен|успева|балл|проседа|сильн|слаб|хуже|лучше/.test(text),
    wantsEvents: /контроль|самостоятель|олимпиад|мероприят|событи|дедлайн|важн/.test(text),
    wantsPlan: /план|сначала|приоритет|подготов/.test(text),
  };
}

function getStudentDiaryTarget(user) {
  const student = getDefaultStudentForUser(user);
  if (!student) return null;

  return {
    type: 'student',
    student,
    className: student.class_name,
    schoolId: student.school_id,
  };
}

function getTeacherDiaryTarget(user, referenceDate) {
  if (user.role !== 'teacher') return null;
  const profile = getProfileByUser(user);
  return {
    type: 'teacher',
    teacherId: user.personId,
    schoolId: user.schoolId,
    profile,
    schedule: buildWeekScheduleForTeacher(user.schoolId, user.personId, formatDateOnly(referenceDate)),
  };
}

function loadHomeworkRows(className, schoolId) {
  return db.prepare(`
    SELECT h.*, t.full_name AS teacher_name
    FROM homework h
    LEFT JOIN teachers t ON h.teacher_id=t.id
    WHERE h.class_name=?
      AND (h.school_id=? OR h.school_id IS NULL)
    ORDER BY CASE h.due_date
      WHEN 'monday' THEN 1
      WHEN 'tuesday' THEN 2
      WHEN 'wednesday' THEN 3
      WHEN 'thursday' THEN 4
      WHEN 'friday' THEN 5
      WHEN 'saturday' THEN 6
      WHEN 'sunday' THEN 7
      ELSE 8
    END, subject
  `).all(className, schoolId);
}

function loadGrades(studentId) {
  return db.prepare(`
    SELECT subject, grade, date
    FROM grades
    WHERE student_id=?
    ORDER BY date DESC, id DESC
  `).all(studentId);
}

function getUpcomingWeekDayEntries(referenceDate) {
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDays(referenceDate, index);
    const dayKey = getDayKey(date);
    return {
      offset: index,
      date,
      dateLabel: formatDateLabel(date),
      dayKey,
      dayLabel: DAY_LABELS[dayKey],
    };
  });
}

function filterHomeworkByDueDay(rows, dayKey, subject) {
  return rows.filter((row) => row.due_date === dayKey && (!subject || row.subject === subject));
}

function formatHomeworkRows(rows, withDueLabel = false) {
  if (!rows.length) return 'нет данных';
  return rows.slice(0, 5).map((row) => {
    const prefix = withDueLabel && row.__dueLabel ? `${row.__dueLabel}: ` : '';
    return `${prefix}${row.subject}: ${clipText(row.task, 90)}`;
  }).join('; ');
}

function formatLessonRows(rows) {
  if (!rows.length) return 'нет данных';
  return rows.slice(0, 6).map((row) => {
    const teacher = row.teacher_name ? `, ${row.teacher_name}` : '';
    const room = row.room ? `, каб. ${row.room}` : '';
    return `${row.time} ${row.subject}${teacher}${room}`;
  }).join('; ');
}

function buildGradesSummary(grades) {
  const bySubject = new Map();

  grades.forEach((grade) => {
    if (!bySubject.has(grade.subject)) {
      bySubject.set(grade.subject, {
        subject: grade.subject,
        recent: [],
        numeric: [],
      });
    }

    const entry = bySubject.get(grade.subject);
    entry.recent.push(grade);
    if (NUMERIC_GRADES.has(String(grade.grade))) {
      entry.numeric.push(Number(grade.grade));
    }
  });

  return Array.from(bySubject.values()).map((entry) => {
    const avg = entry.numeric.length
      ? Number((entry.numeric.reduce((sum, value) => sum + value, 0) / entry.numeric.length).toFixed(2))
      : null;

    return {
      subject: entry.subject,
      avg,
      recent: entry.recent.slice(0, 5),
      numericCount: entry.numeric.length,
    };
  });
}

function formatGradesSection(summaries, subject) {
  if (!summaries.length) return 'нет данных';

  if (subject) {
    const target = summaries.find((item) => item.subject === subject);
    if (!target) return `${subject}: нет данных`;

    const recent = target.recent.map((item) => `${item.grade} (${item.date})`).join(', ');
    return `${target.subject}: средний балл ${target.avg ?? 'нет данных'}, последние оценки: ${recent || 'нет данных'}`;
  }

  const ranked = summaries.filter((item) => item.avg !== null).sort((left, right) => left.avg - right.avg);
  const weak = ranked.slice(0, 2).map((item) => `${item.subject} (${item.avg})`).join(', ') || 'нет данных';
  const strong = ranked.slice(-2).reverse().map((item) => `${item.subject} (${item.avg})`).join(', ') || 'нет данных';
  return `Слабые предметы: ${weak}. Сильные предметы: ${strong}.`;
}

function formatScheduleWeek(schedule, subject) {
  const rows = Object.values(schedule)
    .flatMap((day) => day.lessons || [])
    .filter((lesson) => !subject || lesson.subject === subject);
  return formatLessonRows(rows);
}

function loadUpcomingHolidays(schoolId, referenceDate) {
  const from = formatDateOnly(referenceDate);
  const to = formatDateOnly(addDays(referenceDate, 21));
  return db.prepare(`
    SELECT date, name, type
    FROM holidays
    WHERE date>=?
      AND date<=?
      AND (school_id IS NULL OR school_id=?)
    ORDER BY date ASC
    LIMIT 5
  `).all(from, to, schoolId);
}

function formatEventSection(holidays, homeworkWeek) {
  const lines = [];

  holidays.forEach((holiday) => {
    lines.push(`${holiday.date}: ${holiday.name}`);
  });

  homeworkWeek.slice(0, 3).forEach((item) => {
    lines.push(`Дедлайн ДЗ ${item.__dueLabel}: ${item.subject}`);
  });

  return lines.length ? lines.join('; ') : 'нет данных';
}

function buildStudentDiaryContext(user, message, referenceDate) {
  const target = getStudentDiaryTarget(user);
  if (!target) return null;

  const profile = getProfileByUser(user);
  const intent = inferIntent(message);
  const weekEntries = getUpcomingWeekDayEntries(referenceDate);
  const todayEntry = weekEntries[0];
  const tomorrowEntry = weekEntries[1];
  const homeworkRows = loadHomeworkRows(target.className, target.schoolId);
  const grades = loadGrades(target.student.id);
  const gradeSummaries = buildGradesSummary(grades);
  const subjects = [...new Set([
    ...homeworkRows.map((row) => row.subject),
    ...gradeSummaries.map((row) => row.subject),
  ])].sort();
  const subject = detectSubject(message, subjects);
  const schedule = buildWeekScheduleForClass(target.schoolId, target.className, formatDateOnly(referenceDate));

  const todayHomework = filterHomeworkByDueDay(homeworkRows, todayEntry.dayKey, subject);
  const tomorrowHomework = filterHomeworkByDueDay(homeworkRows, tomorrowEntry.dayKey, subject);
  const weekHomework = weekEntries
    .flatMap((entry) => filterHomeworkByDueDay(homeworkRows, entry.dayKey, subject).map((row) => ({ ...row, __dueLabel: entry.dayLabel })))
    .slice(0, 6);

  const todayLessons = ((schedule[todayEntry.dayKey] && schedule[todayEntry.dayKey].lessons) || []).filter((lesson) => !subject || lesson.subject === subject);
  const tomorrowLessons = ((schedule[tomorrowEntry.dayKey] && schedule[tomorrowEntry.dayKey].lessons) || []).filter((lesson) => !subject || lesson.subject === subject);
  const holidays = loadUpcomingHolidays(target.schoolId, referenceDate);

  const homeworkSection = intent.wantsHomework || intent.wantsToday || intent.wantsTomorrow || intent.wantsWeek
    ? [
      `на сегодня: ${formatHomeworkRows(todayHomework)}`,
      `на завтра: ${formatHomeworkRows(tomorrowHomework)}`,
      `на ближайшую неделю: ${formatHomeworkRows(weekHomework, true)}`,
    ].join(' | ')
    : (todayHomework.length
      ? `в приоритете на сегодня: ${formatHomeworkRows(todayHomework)}`
      : tomorrowHomework.length
      ? `ближайшее на завтра: ${formatHomeworkRows(tomorrowHomework)}`
      : weekHomework.length
      ? `ближайшее на неделю: ${formatHomeworkRows(weekHomework, true)}`
      : 'нет данных');

  const todaySummaryParts = [];
  if (todayLessons.length) todaySummaryParts.push(`уроки: ${formatLessonRows(todayLessons)}`);
  if (todayHomework.length) todaySummaryParts.push(`дз: ${formatHomeworkRows(todayHomework)}`);

  const tomorrowSummaryParts = [];
  if (tomorrowLessons.length) tomorrowSummaryParts.push(`уроки: ${formatLessonRows(tomorrowLessons)}`);
  if (tomorrowHomework.length) tomorrowSummaryParts.push(`дз: ${formatHomeworkRows(tomorrowHomework)}`);

  return {
    text: [
      'Контекст дневника:',
      `Пользователь: ${profile.full_name || profile.fullName || 'Пользователь'}; роль: ${profile.roleLabel || profile.role || 'Пользователь'}; класс: ${target.student.class_name || 'нет данных'}; школа: ${profile.school || 'нет данных'}.`,
      `Сегодня: ${todaySummaryParts.length ? todaySummaryParts.join(' | ') : 'нет данных'}.`,
      `Завтра: ${tomorrowSummaryParts.length ? tomorrowSummaryParts.join(' | ') : 'нет данных'}.`,
      `Домашнее задание: ${homeworkSection || 'нет данных'}.`,
      `Оценки и успеваемость: ${formatGradesSection(gradeSummaries, subject)}.`,
      `Расписание: сегодня ${formatLessonRows(todayLessons)} | завтра ${formatLessonRows(tomorrowLessons)} | неделя ${intent.wantsWeek || intent.wantsSchedule ? formatScheduleWeek(schedule, subject) : formatScheduleWeek(schedule, subject).slice(0, 240) || 'нет данных'}.`,
      `Ближайшие мероприятия: ${formatEventSection(holidays, weekHomework)}.`,
      'Задачи и заметки: нет данных.',
    ].join('\n').slice(0, 4200),
    hasDiaryData: Boolean(todayLessons.length || tomorrowLessons.length || todayHomework.length || tomorrowHomework.length || weekHomework.length || gradeSummaries.length || holidays.length),
  };
}

function buildTeacherDiaryContext(user, referenceDate) {
  const target = getTeacherDiaryTarget(user, referenceDate);
  if (!target) return null;

  const todayKey = getDayKey(referenceDate);
  const tomorrowKey = getDayKey(addDays(referenceDate, 1));
  const todayLessons = (target.schedule[todayKey] && target.schedule[todayKey].lessons) || [];
  const tomorrowLessons = (target.schedule[tomorrowKey] && target.schedule[tomorrowKey].lessons) || [];

  return {
    text: [
      'Контекст дневника:',
      `Пользователь: ${target.profile.full_name || target.profile.fullName || 'Пользователь'}; роль: ${target.profile.roleLabel || 'Учитель'}; предмет: ${target.profile.subject || 'нет данных'}; школа: ${target.profile.school || 'нет данных'}.`,
      `Сегодня: ${todayLessons.length ? `уроки: ${formatLessonRows(todayLessons)}` : 'нет данных'}.`,
      `Завтра: ${tomorrowLessons.length ? `уроки: ${formatLessonRows(tomorrowLessons)}` : 'нет данных'}.`,
      'Домашнее задание: нет данных.',
      'Оценки и успеваемость: нет данных.',
      `Расписание: неделя ${formatScheduleWeek(target.schedule)}.`,
      'Ближайшие мероприятия: нет данных.',
      'Задачи и заметки: нет данных.',
    ].join('\n').slice(0, 3200),
    hasDiaryData: Boolean(todayLessons.length || tomorrowLessons.length),
  };
}

function buildDiaryContext(user, message, options = {}) {
  const referenceDate = parseReferenceDate(options.referenceDate);
  return buildStudentDiaryContext(user, message, referenceDate)
    || buildTeacherDiaryContext(user, referenceDate)
    || {
      text: [
        'Контекст дневника:',
        `Пользователь: ${(getProfileByUser(user) || {}).full_name || 'Пользователь'}.`,
        'Сегодня: нет данных.',
        'Завтра: нет данных.',
        'Домашнее задание: нет данных.',
        'Оценки и успеваемость: нет данных.',
        'Расписание: нет данных.',
        'Ближайшие мероприятия: нет данных.',
        'Задачи и заметки: нет данных.',
      ].join('\n'),
      hasDiaryData: false,
    };
}

module.exports = {
  buildDiaryContext,
};
