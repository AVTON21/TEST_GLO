const db = require('../../db');
const { stringifyJson } = require('./utils');

function insertNotification(userId, schoolId, type, title, message, payload) {
  if (!userId) return;
  db.prepare(`
    INSERT INTO notifications (user_id, school_id, type, title, message, payload_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(userId, schoolId || null, type || 'info', title, message, stringifyJson(payload, '{}'));
}

function notifyApprovedSubstitution(substitution) {
  setImmediate(() => {
    const substituteUser = substitution.substitute_teacher_id
      ? db.prepare("SELECT id FROM users WHERE role='teacher' AND person_id=?").get(substitution.substitute_teacher_id)
      : null;
    const originalUser = substitution.original_teacher_id
      ? db.prepare("SELECT id FROM users WHERE role='teacher' AND person_id=?").get(substitution.original_teacher_id)
      : null;

    const payload = {
      substitution_id: substitution.id,
      date: substitution.date,
      lesson_number: substitution.lesson_number,
      time: substitution.lesson_snapshot && substitution.lesson_snapshot.time ? substitution.lesson_snapshot.time : null,
      class_name: substitution.class_name,
      subject: substitution.subject,
      room_code: substitution.room_code,
      substitution_type: substitution.substitution_type,
      original_teacher_name: substitution.original_teacher && substitution.original_teacher.full_name
        ? substitution.original_teacher.full_name
        : (substitution.lesson_snapshot && substitution.lesson_snapshot.original_teacher_name) || null,
    };

    if (substituteUser) {
      insertNotification(
        substituteUser.id,
        substitution.school_id,
        'substitution_assigned',
        'Назначена замена',
        `${substitution.date} · урок ${substitution.lesson_number} · ${substitution.class_name} · ${substitution.subject} · кабинет ${substitution.room_code || '—'}`,
        payload
      );
    }

    if (originalUser) {
      insertNotification(
        originalUser.id,
        substitution.school_id,
        'substitution_confirmed',
        'По вашему уроку подтверждена замена',
        `${substitution.date} · ${substitution.class_name} · ${substitution.subject}`,
        payload
      );
    }
  });
}

function notifyRolledBackSubstitution(substitution) {
  setImmediate(() => {
    const substituteUser = substitution.substitute_teacher_id
      ? db.prepare("SELECT id FROM users WHERE role='teacher' AND person_id=?").get(substitution.substitute_teacher_id)
      : null;
    if (!substituteUser) return;

    insertNotification(
      substituteUser.id,
      substitution.school_id,
      'substitution_rolled_back',
      'Замена отменена',
      `${substitution.date} · ${substitution.class_name} · ${substitution.subject}`,
      {
        substitution_id: substitution.id,
        date: substitution.date,
      }
    );
  });
}

module.exports = {
  notifyApprovedSubstitution,
  notifyRolledBackSubstitution,
};
