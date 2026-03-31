const assert = require('node:assert/strict');
const { setImmediate: waitForImmediate } = require('node:timers/promises');

const db = require('../db');
const { scoreCandidate } = require('../services/substitutions/CandidateScoringService');
const {
  createAbsence,
  cancelAbsence,
  listAbsences,
  getSuggestions,
  assignSubstitution,
  rollbackSubstitution,
  getTeacherSubstitutions,
} = require('../services/substitutions/SubstitutionEngine');
const {
  buildWeekScheduleForClass,
  buildWeekScheduleForTeacher,
} = require('../services/scheduleOverlayService');

function getUserByLogin(login) {
  const row = db.prepare('SELECT * FROM users WHERE login=?').get(login);
  assert.ok(row, `User ${login} should exist`);
  return {
    id: row.id,
    role: row.role,
    personId: row.person_id,
    schoolId: row.school_id,
  };
}

function parsePayload(json) {
  if (!json) return {};
  return JSON.parse(json);
}

function cleanupAbsenceDate(date) {
  const absenceIds = db.prepare('SELECT id FROM teacher_absences WHERE start_date<=? AND end_date>=?').all(date, date);
  absenceIds.forEach((row) => {
    db.prepare('DELETE FROM substitution_logs WHERE substitution_id IN (SELECT id FROM substitutions WHERE absence_id=?)').run(row.id);
    db.prepare('DELETE FROM substitutions WHERE absence_id=?').run(row.id);
  });
  db.prepare('DELETE FROM teacher_absences WHERE start_date<=? AND end_date>=?').run(date, date);
}

async function runCase(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    console.error(error);
    process.exitCode = 1;
  }
}

async function main() {
  await runCase('scoreCandidate builds transparent breakdown with fairness penalty', async () => {
    const breakdown = scoreCandidate(
      {
        sameSubject: true,
        sameClass: true,
        sameParallel: true,
        hasWindow: true,
        sameRoom: true,
        fewRecentSubstitutions: true,
        sameBuilding: true,
        fairnessRatio: 1.5,
        qualificationType: 'direct',
        type: 'same_subject',
        riskFlags: [],
      },
      {
        lesson_number: 2,
        criticality: 'critical',
      },
      {
        green_score_threshold: 65,
        yellow_score_threshold: 35,
      }
    );

    assert.equal(breakdown.qualityScore, 111);
    assert.equal(breakdown.costScore, 0);
    assert.equal(breakdown.riskScore, 0);
    assert.equal(breakdown.fairnessPenalty, 1.5);
    assert.equal(breakdown.finalScore, 109.5);
    assert.equal(breakdown.reliability, 'green');
    assert.deepEqual(
      breakdown.quality.map((item) => item.label),
      [
        'Тот же предмет',
        'Уже ведет этот класс',
        'Работает с той же параллелью',
        'Есть окно в этот слот',
        'Подходит кабинет без переноса',
        'Низкая нагрузка по заменам за неделю',
        'Тот же корпус или этаж',
      ]
    );
  });

  await runCase('substitution engine supports manual assign, overlays, notifications and rollback', async () => {
    const admin = getUserByLogin('admin');
    const mathTeacher = db.prepare("SELECT id FROM teachers WHERE full_name='Смирнова Ирина Александровна'").get();
    assert.ok(mathTeacher, 'Base math teacher should exist');
    cleanupAbsenceDate('2026-04-15');

    const absenceResult = createAbsence(admin, {
      teacher_id: mathTeacher.id,
      start_date: '2026-04-15',
      end_date: '2026-04-15',
      full_day: true,
      lesson_numbers: [],
      reason: 'Automated test absence',
    });

    const suggestions = getSuggestions(admin.schoolId, { absenceId: absenceResult.absence.id });
    assert.ok(suggestions.length >= 1, 'Expected at least one substitution suggestion');

    const substitution = suggestions.find((item) => (item.candidate_options || []).length > 0) || suggestions[0];
    assert.ok(substitution, 'A concrete substitution should be available');
    assert.ok((substitution.candidate_options || []).length > 0, 'Manual substitution should have at least one teacher candidate');

    const topCandidate = substitution.candidate_options[0];
    assert.ok(topCandidate.teacher_id, 'Top candidate should reference a teacher');

    const approved = assignSubstitution(substitution.id, admin, { candidate_key: topCandidate.key });
    assert.equal(approved.status, 'approved');
    assert.ok(approved.substitute_teacher?.id, 'Approved substitution should have a teacher');

    const classSchedule = buildWeekScheduleForClass(admin.schoolId, approved.class_name, approved.date);
    const classDay = Object.values(classSchedule).find((day) => day.date === approved.date);
    const classOverlay = classDay?.lessons.find((lesson) => lesson.substitution?.id === approved.id);
    assert.ok(classOverlay, 'Approved substitution should be visible in class schedule');
    assert.equal(classOverlay.teacher_name, approved.substitute_teacher.full_name);

    const teacherSchedule = buildWeekScheduleForTeacher(admin.schoolId, approved.substitute_teacher.id, approved.date);
    const teacherDay = Object.values(teacherSchedule).find((day) => day.date === approved.date);
    const teacherOverlay = teacherDay?.lessons.find((lesson) => lesson.substitution?.id === approved.id);
    assert.ok(teacherOverlay, 'Approved substitution should be visible in teacher schedule');

    const teacherSubstitutions = getTeacherSubstitutions(approved.substitute_teacher.id, admin.schoolId, { date: approved.date });
    assert.ok(
      teacherSubstitutions.some((item) => item.id === approved.id),
      'Teacher substitution feed should include approved substitution'
    );

    const substituteUser = db.prepare("SELECT id FROM users WHERE role='teacher' AND person_id=?").get(approved.substitute_teacher.id);
    assert.ok(substituteUser, 'Substitute teacher should have a user account');

    await waitForImmediate();
    const assignedNotification = db.prepare(`
      SELECT *
      FROM notifications
      WHERE user_id=?
        AND type='substitution_assigned'
      ORDER BY id DESC
      LIMIT 1
    `).get(substituteUser.id);
    assert.ok(assignedNotification, 'Substitute teacher should receive assignment notification');
    assert.equal(parsePayload(assignedNotification.payload_json).substitution_id, approved.id);

    const rolledBack = rollbackSubstitution(substitution.id, admin);
    assert.equal(rolledBack.status, 'rolled_back');

    await waitForImmediate();
    const rollbackNotification = db.prepare(`
      SELECT *
      FROM notifications
      WHERE user_id=?
        AND type='substitution_rolled_back'
      ORDER BY id DESC
      LIMIT 1
    `).get(substituteUser.id);
    assert.ok(rollbackNotification, 'Substitute teacher should receive rollback notification');
    assert.equal(parsePayload(rollbackNotification.payload_json).substitution_id, approved.id);

    const classScheduleAfterRollback = buildWeekScheduleForClass(admin.schoolId, approved.class_name, approved.date);
    const classDayAfterRollback = Object.values(classScheduleAfterRollback).find((day) => day.date === approved.date);
    assert.equal(
      Boolean(classDayAfterRollback?.lessons.find((lesson) => lesson.substitution?.id === approved.id)),
      false,
      'Rolled back substitution should disappear from class overlay schedule'
    );
  });

  await runCase('absence can be cancelled when teacher returned', async () => {
    const admin = getUserByLogin('admin');
    const mathTeacher = db.prepare("SELECT id FROM teachers WHERE full_name='Смирнова Ирина Александровна'").get();
    assert.ok(mathTeacher, 'Base math teacher should exist');
    cleanupAbsenceDate('2026-04-20');

    const absenceResult = createAbsence(admin, {
      teacher_id: mathTeacher.id,
      start_date: '2026-04-20',
      end_date: '2026-04-20',
      full_day: true,
      lesson_numbers: [],
      reason: 'Teacher returned test',
    });

    const suggestions = getSuggestions(admin.schoolId, { absenceId: absenceResult.absence.id });
    assert.ok(suggestions.length >= 1, 'Expected suggestions before absence cancellation');

    const cancelled = cancelAbsence(absenceResult.absence.id, admin);
    assert.equal(cancelled.status, 'cancelled');

    const activeAbsences = listAbsences(admin.schoolId, { date: '2026-04-20', status: 'active' });
    assert.equal(
      activeAbsences.some((item) => item.id === absenceResult.absence.id),
      false,
      'Cancelled absence should disappear from active list'
    );

    const relatedSubstitutions = db.prepare(`
      SELECT status
      FROM substitutions
      WHERE absence_id=?
    `).all(absenceResult.absence.id);
    assert.ok(relatedSubstitutions.length >= 1, 'Expected generated substitutions for cancelled absence');
    assert.equal(
      relatedSubstitutions.every((item) => item.status === 'rolled_back'),
      true,
      'Suggested substitutions should be rolled back after absence cancellation'
    );
  });

  await runCase('approved substitution keeps assigned teacher visible after candidate recalculation', async () => {
    const admin = getUserByLogin('admin');
    const mathTeacher = db.prepare("SELECT id FROM teachers WHERE full_name='Смирнова Ирина Александровна'").get();
    assert.ok(mathTeacher, 'Base math teacher should exist');
    cleanupAbsenceDate('2026-04-27');

    const sourceAbsence = createAbsence(admin, {
      teacher_id: mathTeacher.id,
      start_date: '2026-04-27',
      end_date: '2026-04-27',
      full_day: true,
      lesson_numbers: [],
      reason: 'Approved candidate persistence test',
    });

    const sourceSuggestions = getSuggestions(admin.schoolId, { absenceId: sourceAbsence.absence.id });
    const substitution = sourceSuggestions.find((item) => (item.candidate_options || []).length > 0) || sourceSuggestions[0];
    assert.ok(substitution, 'Expected substitution row for persistence test');
    const topCandidate = substitution.candidate_options[0];
    assert.ok(topCandidate.teacher_id, 'Top candidate should exist for persistence test');

    const approved = assignSubstitution(substitution.id, admin, { candidate_key: topCandidate.key });
    assert.equal(approved.status, 'approved');

    createAbsence(admin, {
      teacher_id: approved.substitute_teacher.id,
      start_date: approved.date,
      end_date: approved.date,
      full_day: true,
      lesson_numbers: [],
      reason: 'Recalculation conflict test',
    });

    const recalculated = getSuggestions(admin.schoolId, { absenceId: sourceAbsence.absence.id });
    const sameRow = recalculated.find((item) => item.id === approved.id);
    assert.ok(sameRow, 'Recalculated substitution row should still exist');
    assert.equal(sameRow.status, 'approved');
    assert.ok(
      (sameRow.candidate_options || []).some((item) => Number(item.teacher_id) === Number(approved.substitute_teacher.id)),
      'Approved teacher should remain in candidate list for confirmed substitution'
    );

    rollbackSubstitution(approved.id, admin);
  });

  if (process.exitCode) {
    throw new Error('At least one substitution test failed');
  }

  console.log('All substitution tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
