const db = require('../../db');
const { getRules } = require('./SubstitutionRulesService');
const { buildLessonContext, buildCandidateOptions } = require('./CandidateFilterService');
const { logSubstitutionAction } = require('./SubstitutionLogService');
const { notifyApprovedSubstitution, notifyRolledBackSubstitution } = require('./SubstitutionNotificationService');
const { SUBSTITUTION_TYPE_LABELS } = require('./constants');
const { parseJson, stringifyJson, enumerateDates, getDayKeyFromDate, buildLessonNumberMap, compareLessons } = require('./utils');

function getAbsenceById(absenceId, schoolId) {
  return db.prepare(`
    SELECT a.*, t.full_name AS teacher_name, t.school_id
    FROM teacher_absences a
    JOIN teachers t ON t.id=a.teacher_id
    WHERE a.id=? AND t.school_id=?
  `).get(absenceId, schoolId);
}

function listAbsences(schoolId, filters = {}) {
  const clauses = ['t.school_id=?'];
  const params = [schoolId];
  if (filters.date) {
    clauses.push('a.start_date <= ? AND a.end_date >= ?');
    params.push(filters.date, filters.date);
  }
  if (filters.status) {
    clauses.push('a.status=?');
    params.push(filters.status);
  }

  return db.prepare(`
    SELECT a.*, t.full_name AS teacher_name, t.subject AS teacher_subject
    FROM teacher_absences a
    JOIN teachers t ON t.id=a.teacher_id
    WHERE ${clauses.join(' AND ')}
    ORDER BY a.start_date DESC, t.full_name
  `).all(...params);
}

function buildLessonSnapshot(lessonContext, candidate) {
  return {
    class_name: lessonContext.class_name,
    class_id: lessonContext.class_id,
    subject: lessonContext.subject,
    date: lessonContext.date,
    time: lessonContext.time,
    day: lessonContext.day,
    lesson_number: lessonContext.lesson_number,
    criticality: lessonContext.criticality,
    original_teacher_id: lessonContext.original_teacher_id,
    original_teacher_name: lessonContext.original_teacher_name,
    room_id: lessonContext.room_id,
    room_code: lessonContext.room_code,
    selected_label: candidate ? candidate.label : null,
  };
}

function serializeCandidate(candidate) {
  return {
    key: candidate.key,
    type: candidate.type,
    teacher_id: candidate.teacherId || null,
    teacher_name: candidate.teacherName || null,
    label: candidate.label,
    room_id: candidate.roomId || null,
    room_code: candidate.roomCode || null,
    merged_with_class_name: candidate.mergedWithClassName || null,
    qualification_type: candidate.qualificationType,
    requires_exclusive_slot: Boolean(candidate.requiresExclusiveSlot),
    breakdown: candidate.breakdown,
    meta: candidate.meta || {},
  };
}

function buildSerializedApprovedCandidate(existingRow) {
  if (!existingRow || !existingRow.substitute_teacher_id) return null;
  const teacher = db.prepare('SELECT id, full_name FROM teachers WHERE id=?').get(existingRow.substitute_teacher_id);
  if (!teacher) return null;
  const roomRow = existingRow.room_id ? db.prepare('SELECT code FROM rooms WHERE id=?').get(existingRow.room_id) : null;
  const breakdown = parseJson(existingRow.score_breakdown_json, {});
  return {
    key: existingRow.selected_candidate_key || `approved:${existingRow.id}`,
    type: existingRow.substitution_type,
    teacher_id: teacher.id,
    teacher_name: teacher.full_name,
    label: teacher.full_name,
    room_id: existingRow.room_id || null,
    room_code: roomRow ? roomRow.code : null,
    merged_with_class_name: null,
    qualification_type: existingRow.substitution_type === 'related_subject' ? 'related' : 'direct',
    requires_exclusive_slot: true,
    breakdown,
    meta: {
      approved_assignment: true,
    },
  };
}

function ensureApprovedCandidateOption(existingRow, serializedCandidates) {
  if (!existingRow || existingRow.status !== 'approved') return serializedCandidates;
  const approvedCandidate = buildSerializedApprovedCandidate(existingRow);
  if (!approvedCandidate) return serializedCandidates;
  const alreadyPresent = serializedCandidates.some((candidate) =>
    candidate.key === approvedCandidate.key ||
    Number(candidate.teacher_id) === Number(approvedCandidate.teacher_id)
  );
  if (alreadyPresent) return serializedCandidates;
  return [approvedCandidate, ...serializedCandidates];
}

function getLessonContextsForAbsence(absence, rules, filters = {}) {
  const scheduleRows = db.prepare(`
    SELECT *
    FROM schedule
    WHERE teacher_id=? AND school_id=?
  `).all(absence.teacher_id, absence.school_id);
  const classRows = db.prepare('SELECT * FROM classes WHERE school_id=?').all(absence.school_id);
  const classMap = new Map(classRows.map((row) => [row.name, row]));
  const lessonNumberMap = buildLessonNumberMap(scheduleRows);
  const requestedLessonNumbers = new Set(parseJson(absence.lesson_numbers_json, []).map(Number));
  const requestedTimes = new Set(parseJson(absence.affected_slots_json, []));
  const targetDates = filters.date ? [filters.date] : enumerateDates(absence.start_date, absence.end_date);

  return targetDates.flatMap((date) => {
    const dayKey = getDayKeyFromDate(date);
    return scheduleRows
      .filter((row) => row.day === dayKey)
      .map((row) => buildLessonContext(row, classMap.get(row.class_name), absence, date, lessonNumberMap, rules))
      .filter((context) => {
        if (Number(absence.full_day)) return true;
        if (requestedLessonNumbers.size && requestedLessonNumbers.has(context.lesson_number)) return true;
        if (requestedTimes.size && requestedTimes.has(context.time)) return true;
        return false;
      });
  }).sort(compareLessons);
}

function upsertSuggestion(lessonContext, candidateOptions) {
  const existing = db.prepare(`
    SELECT *
    FROM substitutions
    WHERE absence_id=? AND schedule_entry_id=? AND date=?
  `).get(lessonContext.absence_id, lessonContext.schedule_entry_id, lessonContext.date);
  const serializedCandidates = ensureApprovedCandidateOption(existing, candidateOptions.map(serializeCandidate));
  const previewCandidate = candidateOptions[0] || null;

  const payload = {
    absence_id: lessonContext.absence_id,
    schedule_entry_id: lessonContext.schedule_entry_id,
    class_id: lessonContext.class_id,
    class_name: lessonContext.class_name,
    subject: lessonContext.subject,
    original_teacher_id: lessonContext.original_teacher_id,
    substitute_teacher_id: existing && existing.status === 'approved'
      ? existing.substitute_teacher_id
      : null,
    room_id: existing && existing.status === 'approved'
      ? existing.room_id
      : (lessonContext.room_id || null),
    date: lessonContext.date,
    lesson_number: lessonContext.lesson_number,
    substitution_type: existing && existing.status === 'approved'
      ? existing.substitution_type
      : (previewCandidate ? previewCandidate.type : 'manual'),
    status: existing && existing.status === 'approved' ? 'approved' : 'suggested',
    final_score: previewCandidate ? previewCandidate.breakdown.finalScore : 0,
    score_breakdown_json: stringifyJson(previewCandidate ? previewCandidate.breakdown : {}, '{}'),
    risk_flags_json: stringifyJson(previewCandidate ? previewCandidate.breakdown.riskFlags : [], '[]'),
    candidate_options_json: stringifyJson(serializedCandidates, '[]'),
    lesson_snapshot_json: stringifyJson(buildLessonSnapshot(lessonContext, previewCandidate), '{}'),
    selected_candidate_key: existing && existing.status === 'approved'
      ? existing.selected_candidate_key
      : null,
  };

  if (existing) {
    if (existing.status === 'approved') {
      db.prepare(`
        UPDATE substitutions
        SET candidate_options_json=?, updated_at=datetime('now')
        WHERE id=?
      `).run(payload.candidate_options_json, existing.id);
      return existing.id;
    }

    db.prepare(`
      UPDATE substitutions
      SET class_id=?,
          class_name=?,
          subject=?,
          original_teacher_id=?,
          substitute_teacher_id=?,
          room_id=?,
          lesson_number=?,
          substitution_type=?,
          status=?,
          final_score=?,
          score_breakdown_json=?,
          risk_flags_json=?,
          candidate_options_json=?,
          lesson_snapshot_json=?,
          selected_candidate_key=?,
          updated_at=datetime('now')
      WHERE id=?
    `).run(
      payload.class_id,
      payload.class_name,
      payload.subject,
      payload.original_teacher_id,
      payload.substitute_teacher_id,
      payload.room_id,
      payload.lesson_number,
      payload.substitution_type,
      payload.status,
      payload.final_score,
      payload.score_breakdown_json,
      payload.risk_flags_json,
      payload.candidate_options_json,
      payload.lesson_snapshot_json,
      payload.selected_candidate_key,
      existing.id
    );
    return existing.id;
  }

  const result = db.prepare(`
    INSERT INTO substitutions (
      absence_id,
      schedule_entry_id,
      class_id,
      class_name,
      subject,
      original_teacher_id,
      substitute_teacher_id,
      room_id,
      date,
      lesson_number,
      substitution_type,
      status,
      final_score,
      score_breakdown_json,
      risk_flags_json,
      candidate_options_json,
      lesson_snapshot_json,
      selected_candidate_key
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    payload.absence_id,
    payload.schedule_entry_id,
    payload.class_id,
    payload.class_name,
    payload.subject,
    payload.original_teacher_id,
    payload.substitute_teacher_id,
    payload.room_id,
    payload.date,
    payload.lesson_number,
    payload.substitution_type,
    payload.status,
    payload.final_score,
    payload.score_breakdown_json,
    payload.risk_flags_json,
    payload.candidate_options_json,
    payload.lesson_snapshot_json,
    payload.selected_candidate_key
  );

  return result.lastInsertRowid;
}

function mapSubstitutionRow(row) {
  if (!row) return null;
  const roomRow = row.room_id ? db.prepare('SELECT code FROM rooms WHERE id=?').get(row.room_id) : null;
  const originalTeacher = row.original_teacher_id ? db.prepare('SELECT id, full_name, subject FROM teachers WHERE id=?').get(row.original_teacher_id) : null;
  const substituteTeacher = row.substitute_teacher_id ? db.prepare('SELECT id, full_name, subject FROM teachers WHERE id=?').get(row.substitute_teacher_id) : null;
  const absence = row.absence_id ? db.prepare('SELECT * FROM teacher_absences WHERE id=?').get(row.absence_id) : null;

  return {
    ...row,
    room_code: roomRow ? roomRow.code : (parseJson(row.lesson_snapshot_json, {}).room_code || null),
    original_teacher: originalTeacher,
    substitute_teacher: substituteTeacher,
    absence,
    substitution_type_label: SUBSTITUTION_TYPE_LABELS[row.substitution_type] || row.substitution_type,
    breakdown: parseJson(row.score_breakdown_json, {}),
    risk_flags: parseJson(row.risk_flags_json, []),
    candidate_options: parseJson(row.candidate_options_json, []),
    lesson_snapshot: parseJson(row.lesson_snapshot_json, {}),
  };
}

function recalculateAbsenceSuggestions(absence, rules, filters = {}) {
  const lessons = getLessonContextsForAbsence(absence, rules, filters);
  const ids = lessons.map((lessonContext) => {
    const candidates = buildCandidateOptions(lessonContext, rules);
    return upsertSuggestion(lessonContext, candidates);
  });
  return ids.map((id) => getSubstitutionDetails(id, absence.school_id));
}

function createAbsence(user, payload) {
  const teacher = db.prepare('SELECT id, full_name, school_id FROM teachers WHERE id=? AND school_id=?').get(payload.teacher_id, user.schoolId);
  if (!teacher) throw new Error('Учитель не найден');
  if (!payload.start_date || !payload.end_date) throw new Error('Укажите период отсутствия');
  if (payload.start_date > payload.end_date) throw new Error('Дата начала не может быть позже даты окончания');

  const lessonNumbers = Array.isArray(payload.lesson_numbers) ? payload.lesson_numbers.map(Number).filter(Boolean) : [];
  const affectedSlots = Array.isArray(payload.affected_slots) ? payload.affected_slots.filter(Boolean) : [];
  const duplicate = db.prepare(`
    SELECT id
    FROM teacher_absences
    WHERE teacher_id=?
      AND start_date=?
      AND end_date=?
      AND status='active'
      AND full_day=?
      AND lesson_numbers_json=?
  `).get(
    teacher.id,
    payload.start_date,
    payload.end_date,
    payload.full_day ? 1 : 0,
    stringifyJson(lessonNumbers, '[]')
  );
  if (duplicate) {
    return {
      created: false,
      absence: getAbsenceById(duplicate.id, user.schoolId),
      suggestions: getSuggestions(user.schoolId, { absenceId: duplicate.id }),
    };
  }

  const insert = db.prepare(`
    INSERT INTO teacher_absences (
      teacher_id,
      start_date,
      end_date,
      full_day,
      lesson_numbers_json,
      affected_slots_json,
      reason,
      status,
      created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)
  `);

  const result = insert.run(
    teacher.id,
    payload.start_date,
    payload.end_date,
    payload.full_day ? 1 : 0,
    stringifyJson(lessonNumbers, '[]'),
    stringifyJson(affectedSlots, '[]'),
    payload.reason || '',
    user.id
  );

  const absence = getAbsenceById(result.lastInsertRowid, user.schoolId);
  const suggestions = recalculateAbsenceSuggestions(absence, getRules(user.schoolId));
  return {
    created: true,
    absence,
    suggestions,
  };
}

function cancelAbsence(absenceId, user) {
  const absence = getAbsenceById(absenceId, user.schoolId);
  if (!absence) throw new Error('Отсутствие не найдено');
  if (absence.status === 'cancelled') return absence;

  const approvedCount = db.prepare(`
    SELECT COUNT(*) AS count
    FROM substitutions
    WHERE absence_id=?
      AND status='approved'
  `).get(absenceId).count;
  if (approvedCount > 0) {
    throw new Error('Сначала откатите подтвержденные замены по этому отсутствию');
  }

  const tx = db.transaction(() => {
    const suggestedRows = db.prepare(`
      SELECT id
      FROM substitutions
      WHERE absence_id=?
        AND status='suggested'
    `).all(absenceId);

    db.prepare(`
      UPDATE teacher_absences
      SET status='cancelled',
          updated_at=datetime('now')
      WHERE id=?
    `).run(absenceId);

    db.prepare(`
      UPDATE substitutions
      SET status='rolled_back',
          updated_at=datetime('now')
      WHERE absence_id=?
        AND status='suggested'
    `).run(absenceId);

    suggestedRows.forEach((row) => {
      logSubstitutionAction(row.id, 'absence_cancelled', user.id, { absence_id: absenceId });
    });
  });

  tx();
  return getAbsenceById(absenceId, user.schoolId);
}

function getSuggestions(schoolId, filters = {}) {
  const rules = getRules(schoolId);
  if (filters.absenceId) {
    const absence = getAbsenceById(filters.absenceId, schoolId);
    if (!absence) throw new Error('Отсутствие не найдено');
    return recalculateAbsenceSuggestions(absence, rules, { date: filters.date || null });
  }

  const absences = listAbsences(schoolId, { date: filters.date, status: 'active' });
  return absences.flatMap((absence) => recalculateAbsenceSuggestions(absence, rules, { date: filters.date || null }));
}

function getSubstitutionDetails(substitutionId, schoolId) {
  const row = db.prepare(`
    SELECT s.*
    FROM substitutions s
    JOIN teacher_absences a ON a.id=s.absence_id
    JOIN teachers t ON t.id=a.teacher_id
    WHERE s.id=? AND t.school_id=?
  `).get(substitutionId, schoolId);
  if (!row) throw new Error('Замена не найдена');
  return mapSubstitutionRow(row);
}

function listSubstitutions(schoolId, filters = {}) {
  const clauses = ['t.school_id=?'];
  const params = [schoolId];
  if (filters.date) {
    clauses.push('s.date=?');
    params.push(filters.date);
  }
  if (filters.status) {
    clauses.push('s.status=?');
    params.push(filters.status);
  }

  const rows = db.prepare(`
    SELECT s.*
    FROM substitutions s
    JOIN teacher_absences a ON a.id=s.absence_id
    JOIN teachers t ON t.id=a.teacher_id
    WHERE ${clauses.join(' AND ')}
    ORDER BY s.date, s.lesson_number, s.class_name
  `).all(...params);
  return rows.map(mapSubstitutionRow);
}

function resolveCandidateForAssignment(substitution, payload = {}) {
  const candidates = substitution.candidate_options || [];
  if (!candidates.length) throw new Error('Для этого урока нет доступных учителей в школе');

  if (payload.candidate_key) {
    const byKey = candidates.find((candidate) => candidate.key === payload.candidate_key);
    if (!byKey) throw new Error('Кандидат не найден');
    return byKey;
  }

  if (payload.teacher_id) {
    const byTeacherId = candidates.find((candidate) => Number(candidate.teacher_id) === Number(payload.teacher_id));
    if (!byTeacherId) throw new Error('Этого учителя нет в списке доступных кандидатов');
    return byTeacherId;
  }

  if (substitution.selected_candidate_key) {
    const selected = candidates.find((candidate) => candidate.key === substitution.selected_candidate_key);
    if (selected) return selected;
  }

  return candidates[0];
}

function validateAssignmentConflicts(substitutionId, substitution, selectedCandidate) {
  if (!selectedCandidate.teacher_id) throw new Error('Нельзя назначить пустой вариант замены');

  if (substitution.schedule_entry_id) {
    const existingForLesson = db.prepare(`
      SELECT id
      FROM substitutions
      WHERE schedule_entry_id=?
        AND date=?
        AND status='approved'
        AND id != ?
      LIMIT 1
    `).get(substitution.schedule_entry_id, substitution.date, substitutionId);
    if (existingForLesson) throw new Error('Для этого урока уже есть подтвержденная замена');
  }

  const teacherConflict = db.prepare(`
    SELECT id
    FROM substitutions
    WHERE substitute_teacher_id=?
      AND date=?
      AND lesson_number=?
      AND status='approved'
      AND id != ?
    LIMIT 1
  `).get(selectedCandidate.teacher_id, substitution.date, substitution.lesson_number, substitutionId);
  if (teacherConflict) throw new Error('Учитель уже назначен на другой урок в этот слот');

  const roomId = selectedCandidate.room_id || substitution.room_id;
  if (roomId) {
    const roomConflict = db.prepare(`
      SELECT id
      FROM substitutions
      WHERE room_id=?
        AND date=?
        AND lesson_number=?
        AND status='approved'
        AND id != ?
      LIMIT 1
    `).get(roomId, substitution.date, substitution.lesson_number, substitutionId);
    if (roomConflict) throw new Error('Кабинет уже занят в этот слот');
  }
}

function selectCandidate(substitutionId, user, payload) {
  const substitution = getSubstitutionDetails(substitutionId, user.schoolId);
  if (substitution.status === 'rolled_back') throw new Error('Нельзя выбрать кандидата для откатанной замены');
  const selected = resolveCandidateForAssignment(substitution, payload);

  db.prepare(`
    UPDATE substitutions
    SET substitute_teacher_id=?,
        room_id=?,
        substitution_type=?,
        final_score=?,
        score_breakdown_json=?,
        risk_flags_json=?,
        selected_candidate_key=?,
        status='suggested',
        updated_at=datetime('now')
    WHERE id=?
  `).run(
    selected.teacher_id || null,
    selected.room_id || substitution.room_id || null,
    selected.type || 'manual',
    selected.breakdown.finalScore,
    stringifyJson(selected.breakdown, '{}'),
    stringifyJson(selected.breakdown.riskFlags || [], '[]'),
    selected.key,
    substitutionId
  );

  logSubstitutionAction(substitutionId, 'candidate_selected', user.id, {
    candidate_key: selected.key,
    teacher_id: selected.teacher_id,
  });
  return getSubstitutionDetails(substitutionId, user.schoolId);
}

const assignSubstitutionTx = db.transaction((substitutionId, user, payload = {}) => {
  const substitution = getSubstitutionDetails(substitutionId, user.schoolId);
  if (substitution.status === 'approved') return substitutionId;
  if (substitution.status === 'rolled_back') throw new Error('Эта замена уже откатана');

  const selected = resolveCandidateForAssignment(substitution, payload);
  validateAssignmentConflicts(substitutionId, substitution, selected);

  db.prepare(`
    UPDATE substitutions
    SET substitute_teacher_id=?,
        room_id=?,
        substitution_type=?,
        final_score=?,
        score_breakdown_json=?,
        risk_flags_json=?,
        selected_candidate_key=?,
        status='approved',
        approved_by=?,
        approved_at=datetime('now'),
        updated_at=datetime('now')
    WHERE id=?
  `).run(
    selected.teacher_id,
    selected.room_id || substitution.room_id || null,
    selected.type || 'same_subject',
    selected.breakdown.finalScore,
    stringifyJson(selected.breakdown, '{}'),
    stringifyJson(selected.breakdown.riskFlags || [], '[]'),
    selected.key,
    user.id,
    substitutionId
  );

  logSubstitutionAction(substitutionId, 'assigned', user.id, {
    candidate_key: selected.key,
    teacher_id: selected.teacher_id,
  });

  return substitutionId;
});

function assignSubstitution(substitutionId, user, payload = {}) {
  const finalId = assignSubstitutionTx(substitutionId, user, payload);
  const fresh = getSubstitutionDetails(finalId, user.schoolId);
  notifyApprovedSubstitution({
    ...fresh,
    school_id: user.schoolId,
    room_code: fresh.room_code,
  });
  return fresh;
}

function approveSubstitution(substitutionId, user) {
  return assignSubstitution(substitutionId, user);
}

function rollbackSubstitution(substitutionId, user) {
  const substitution = getSubstitutionDetails(substitutionId, user.schoolId);
  if (substitution.status === 'rolled_back') return substitution;

  db.prepare(`
    UPDATE substitutions
    SET status='rolled_back',
        updated_at=datetime('now')
    WHERE id=?
  `).run(substitutionId);

  logSubstitutionAction(substitutionId, 'rolled_back', user.id, { previous_status: substitution.status });
  const fresh = getSubstitutionDetails(substitutionId, user.schoolId);
  notifyRolledBackSubstitution({
    ...fresh,
    school_id: user.schoolId,
  });
  return fresh;
}

function getTeacherSubstitutions(teacherId, schoolId, filters = {}) {
  const clauses = ['substitute_teacher_id=?'];
  const params = [teacherId];
  if (filters.status) {
    clauses.push('status=?');
    params.push(filters.status);
  } else {
    clauses.push("status='approved'");
  }
  if (filters.date) {
    clauses.push('date=?');
    params.push(filters.date);
  } else {
    clauses.push("date >= date('now', '-7 day')");
  }

  const rows = db.prepare(`
    SELECT *
    FROM substitutions
    WHERE ${clauses.join(' AND ')}
    ORDER BY date, lesson_number
  `).all(...params);
  return rows.map(mapSubstitutionRow);
}

module.exports = {
  listAbsences,
  createAbsence,
  cancelAbsence,
  getSuggestions,
  getSubstitutionDetails,
  listSubstitutions,
  selectCandidate,
  assignSubstitution,
  approveSubstitution,
  rollbackSubstitution,
  getTeacherSubstitutions,
};
