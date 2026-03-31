const db = require('../../db');
const { scoreCandidate } = require('./CandidateScoringService');
const { parseJson, getParallel, inferCriticality, inferFloor } = require('./utils');

function getSchoolAverageRecentSubstitutions(schoolId, date, rules) {
  const avgRow = db.prepare(`
    SELECT AVG(cnt) AS avg_count
    FROM (
      SELECT COUNT(*) AS cnt
      FROM substitutions
      WHERE status='approved'
        AND date >= date(?, '-7 day')
        AND date <= ?
      GROUP BY substitute_teacher_id
    )
  `).get(date, date);
  return Math.max(Number(avgRow && avgRow.avg_count ? avgRow.avg_count : 0), Number(rules.fairness_floor || 1));
}

function getTeacherConstraint(teacherId) {
  const row = db.prepare('SELECT * FROM teacher_constraints WHERE teacher_id=?').get(teacherId);
  return row || {
    max_substitutions_per_day: 2,
    max_substitutions_per_week: 5,
    blocked_slots_json: '[]',
    preferred_slots_json: '[]',
    allowed_parallels_json: '[]',
    building: 'Главный корпус',
    floor: null,
    allow_self_study: 1,
  };
}

function getTeacherWeeklyLoad(teacherId, schoolId) {
  return db.prepare(`
    SELECT COUNT(*) AS count
    FROM schedule
    WHERE teacher_id=? AND school_id=?
  `).get(teacherId, schoolId).count;
}

function getTeacherDailySlots(teacherId, schoolId, dayKey) {
  return db.prepare(`
    SELECT time
    FROM schedule
    WHERE teacher_id=? AND school_id=? AND day=?
    ORDER BY time
  `).all(teacherId, schoolId, dayKey).map((row) => row.time);
}

function getTeacherRecentSubstitutionCount(teacherId, date) {
  return db.prepare(`
    SELECT COUNT(*) AS count
    FROM substitutions
    WHERE substitute_teacher_id=?
      AND status='approved'
      AND date >= date(?, '-7 day')
      AND date <= ?
  `).get(teacherId, date, date).count;
}

function getTeacherDailySubstitutionCount(teacherId, date) {
  return db.prepare(`
    SELECT COUNT(*) AS count
    FROM substitutions
    WHERE substitute_teacher_id=?
      AND status IN ('suggested','approved')
      AND date=?
  `).get(teacherId, date).count;
}

function getTeacherWeeklySubstitutionCount(teacherId, date) {
  return db.prepare(`
    SELECT COUNT(*) AS count
    FROM substitutions
    WHERE substitute_teacher_id=?
      AND status IN ('suggested','approved')
      AND date >= date(?, '-6 day')
      AND date <= ?
  `).get(teacherId, date, date).count;
}

function teacherHasBlockedSlot(constraint, lessonContext) {
  const blockedSlots = parseJson(constraint.blocked_slots_json, []);
  return blockedSlots.some((slot) => {
    if (slot.date && slot.date === lessonContext.date && Number(slot.lesson_number) === lessonContext.lesson_number) return true;
    return slot.day === lessonContext.day && Number(slot.lesson_number) === lessonContext.lesson_number;
  });
}

function teacherAllowedForParallel(constraint, lessonContext, sameClass, sameParallel) {
  const allowedParallels = parseJson(constraint.allowed_parallels_json, []);
  if (!allowedParallels.length) return true;
  if (sameClass || sameParallel) return true;
  return allowedParallels.map(Number).includes(Number(lessonContext.parallel));
}

function teacherHasBaseLesson(teacherId, schoolId, dayKey, time) {
  return Boolean(db.prepare(`
    SELECT id
    FROM schedule
    WHERE teacher_id=? AND school_id=? AND day=? AND time=?
    LIMIT 1
  `).get(teacherId, schoolId, dayKey, time));
}

function teacherHasApprovedSubstitution(teacherId, date, lessonNumber) {
  return Boolean(db.prepare(`
    SELECT id
    FROM substitutions
    WHERE substitute_teacher_id=?
      AND date=?
      AND lesson_number=?
      AND status='approved'
    LIMIT 1
  `).get(teacherId, date, lessonNumber));
}

function teacherIsAbsentOnDate(teacherId, date) {
  return Boolean(db.prepare(`
    SELECT id
    FROM teacher_absences
    WHERE teacher_id=?
      AND status='active'
      AND start_date <= ?
      AND end_date >= ?
    LIMIT 1
  `).get(teacherId, date, date));
}

function teacherIsPresentInSchool(teacherId, schoolId, lessonContext) {
  if (teacherIsAbsentOnDate(teacherId, lessonContext.date)) return false;
  return true;
}

function getRoomRow(schoolId, roomCode) {
  if (!roomCode) return null;
  return db.prepare('SELECT * FROM rooms WHERE school_id=? AND code=?').get(schoolId, roomCode) || null;
}

function getTeacherPrimaryRoom(teacherId, schoolId) {
  const row = db.prepare(`
    SELECT room
    FROM schedule
    WHERE teacher_id=? AND school_id=? AND room IS NOT NULL AND TRIM(room) <> ''
    GROUP BY room
    ORDER BY COUNT(*) DESC, room
    LIMIT 1
  `).get(teacherId, schoolId);
  if (!row || !row.room) return null;
  return getRoomRow(schoolId, row.room) || {
    code: row.room,
    building: 'Главный корпус',
    floor: inferFloor(row.room),
  };
}

function teacherAlreadyTeachesClass(teacherId, schoolId, className) {
  return Boolean(db.prepare(`
    SELECT id
    FROM schedule
    WHERE teacher_id=? AND school_id=? AND class_name=?
    LIMIT 1
  `).get(teacherId, schoolId, className));
}

function teacherAlreadyTeachesParallel(teacherId, schoolId, parallel) {
  return Boolean(db.prepare(`
    SELECT s.id
    FROM schedule s
    JOIN classes c ON c.name=s.class_name AND c.school_id=s.school_id
    WHERE s.teacher_id=? AND s.school_id=? AND c.grade_number=?
    LIMIT 1
  `).get(teacherId, schoolId, parallel));
}

function hasActualWindow(dailySlots, lessonTime) {
  const earlier = dailySlots.some((slot) => String(slot) < String(lessonTime));
  const later = dailySlots.some((slot) => String(slot) > String(lessonTime));
  return earlier && later;
}

function buildTeacherCandidateBase(teacher, lessonContext, constraint, rules) {
  const dailySlots = getTeacherDailySlots(teacher.id, lessonContext.school_id, lessonContext.day);
  const dailySubstitutions = getTeacherDailySubstitutionCount(teacher.id, lessonContext.date);
  const recentSubstitutions = getTeacherRecentSubstitutionCount(teacher.id, lessonContext.date);
  const schoolAverage = getSchoolAverageRecentSubstitutions(lessonContext.school_id, lessonContext.date, rules);
  const primaryRoom = getTeacherPrimaryRoom(teacher.id, lessonContext.school_id);

  return {
    teacherId: teacher.id,
    teacherName: teacher.full_name,
    teacher,
    roomId: lessonContext.room_id || null,
    roomCode: lessonContext.room_code || null,
    inSchool: true,
    slotAvailable: true,
    sameSubject: teacher.qualification_type === 'direct',
    qualificationType: teacher.qualification_type,
    sameClass: teacherAlreadyTeachesClass(teacher.id, lessonContext.school_id, lessonContext.class_name),
    sameParallel: teacherAlreadyTeachesParallel(teacher.id, lessonContext.school_id, lessonContext.parallel),
    hasWindow: hasActualWindow(dailySlots, lessonContext.time),
    sameRoom: Boolean(primaryRoom && primaryRoom.code === lessonContext.room_code),
    fewRecentSubstitutions: recentSubstitutions <= schoolAverage,
    sameBuilding: Boolean(
      primaryRoom && (
        primaryRoom.building === lessonContext.room_building ||
        (primaryRoom.floor !== null && primaryRoom.floor === lessonContext.room_floor)
      )
    ),
    recentSubstitutions,
    fairnessRatio: recentSubstitutions / schoolAverage,
    highDailyLoad: dailySlots.length + dailySubstitutions >= 6,
    highWeeklyLoad: getTeacherWeeklyLoad(teacher.id, lessonContext.school_id) >= Number(rules.high_weekly_load_threshold || 24),
    inconvenientSlot: lessonContext.lesson_number >= 6,
    lessonNumber: lessonContext.lesson_number,
    createsChain: false,
    riskFlags: [],
  };
}

function buildRegularTeacherCandidates(lessonContext, rules) {
  const teachers = db.prepare(`
    SELECT t.id, t.full_name, t.subject, ts.qualification_type, ts.priority_weight
    FROM teacher_subjects ts
    JOIN teachers t ON t.id=ts.teacher_id
    WHERE t.school_id=?
      AND ts.subject=?
      AND ts.can_substitute=1
      AND t.id != ?
    ORDER BY ts.priority_weight DESC, t.full_name
  `).all(lessonContext.school_id, lessonContext.subject, lessonContext.original_teacher_id);

  const candidates = [];
  teachers.forEach((teacher) => {
    const constraint = getTeacherConstraint(teacher.id);
    if (!teacherIsPresentInSchool(teacher.id, lessonContext.school_id, lessonContext)) return;

    const base = buildTeacherCandidateBase(teacher, lessonContext, constraint, rules);
    if (teacherHasBaseLesson(teacher.id, lessonContext.school_id, lessonContext.day, lessonContext.time)) return;
    if (teacherHasApprovedSubstitution(teacher.id, lessonContext.date, lessonContext.lesson_number)) return;
    if (teacherHasBlockedSlot(constraint, lessonContext)) return;
    if (getTeacherDailySubstitutionCount(teacher.id, lessonContext.date) >= Number(constraint.max_substitutions_per_day || rules.max_substitutions_per_day)) return;
    if (getTeacherWeeklySubstitutionCount(teacher.id, lessonContext.date) >= Number(constraint.max_substitutions_per_week || rules.max_substitutions_per_week)) return;
    if (!teacherAllowedForParallel(constraint, lessonContext, base.sameClass, base.sameParallel)) return;

    const scored = scoreCandidate({
      ...base,
      type: teacher.qualification_type === 'direct' ? 'same_subject' : 'related_subject',
    }, lessonContext, rules);

    candidates.push({
      key: `${teacher.qualification_type}:${teacher.id}:${lessonContext.lesson_number}`,
      type: teacher.qualification_type === 'direct' ? 'same_subject' : 'related_subject',
      teacherId: teacher.id,
      teacherName: teacher.full_name,
      roomId: lessonContext.room_id || null,
      roomCode: lessonContext.room_code || null,
      mergedWithClassName: null,
      breakdown: scored,
      label: `${teacher.full_name}${teacher.qualification_type === 'related' ? ' (смежный предмет)' : ''}`,
      qualificationType: teacher.qualification_type,
      requiresExclusiveSlot: true,
      meta: {
        inSchool: true,
        sameClass: base.sameClass,
        sameParallel: base.sameParallel,
      },
    });
  });

  return candidates;
}

function buildLessonContext(scheduleEntry, classRow, absence, date, lessonNumberMap, rules) {
  const roomRow = getRoomRow(scheduleEntry.school_id, scheduleEntry.room);
  const parallel = classRow ? classRow.grade_number : getParallel(scheduleEntry.class_name);
  return {
    absence_id: absence.id,
    schedule_entry_id: scheduleEntry.id,
    class_id: classRow ? classRow.id : null,
    class_name: scheduleEntry.class_name,
    subject: scheduleEntry.subject,
    original_teacher_id: scheduleEntry.teacher_id,
    original_teacher_name: absence.teacher_name,
    school_id: scheduleEntry.school_id,
    date,
    day: scheduleEntry.day,
    time: scheduleEntry.time,
    lesson_number: lessonNumberMap.get(scheduleEntry.time) || 0,
    parallel,
    room_id: roomRow ? roomRow.id : null,
    room_code: scheduleEntry.room || null,
    room_building: roomRow ? roomRow.building : 'Главный корпус',
    room_floor: roomRow ? roomRow.floor : inferFloor(scheduleEntry.room),
    criticality: inferCriticality(scheduleEntry.subject, parallel, rules),
  };
}

function buildCandidateOptions(lessonContext, rules) {
  return buildRegularTeacherCandidates(lessonContext, rules)
    .sort((left, right) => right.breakdown.finalScore - left.breakdown.finalScore || left.label.localeCompare(right.label));
}

module.exports = {
  buildLessonContext,
  buildCandidateOptions,
  teacherIsPresentInSchool,
};
