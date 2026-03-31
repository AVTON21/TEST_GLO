const db = require('../db');

const ROLE_LABELS = {
  student: 'Ученик',
  teacher: 'Учитель',
  parent: 'Родитель',
  admin: 'Администратор',
  superadmin: 'Суперадминистратор',
};

function getSchoolName(schoolId) {
  if (!schoolId) return '';
  const school = db.prepare('SELECT name FROM schools WHERE id=?').get(schoolId);
  return school ? school.name : '';
}

function mapProfileFields(role, record, schoolName) {
  if (!record) return null;

  const fullName = record.full_name || record.login || ROLE_LABELS[role] || 'Пользователь';
  const className = record.class_name || '';
  const subject = record.subject || '';

  return {
    id: record.id ?? null,
    role,
    roleLabel: ROLE_LABELS[role] || role,
    role_label: ROLE_LABELS[role] || role,
    fullName,
    full_name: fullName,
    className,
    class_name: className,
    subject,
    school: schoolName || record.school || '',
    school_id: record.school_id ?? null,
    email: record.email || '',
    phone: record.phone || '',
    birthDate: record.birth_date || '',
    birth_date: record.birth_date || '',
    login: record.login || '',
  };
}

// Возвращает профиль текущего пользователя в одном формате для HTML-страниц и React-приложения.
function getProfileByUser(user) {
  if (!user) return null;

  if (user.role === 'student') {
    const student = db.prepare('SELECT * FROM students WHERE id=?').get(user.personId);
    return mapProfileFields('student', student, student ? student.school : getSchoolName(user.schoolId));
  }

  if (user.role === 'teacher') {
    const teacher = db.prepare('SELECT * FROM teachers WHERE id=?').get(user.personId);
    return mapProfileFields('teacher', teacher, getSchoolName(teacher ? teacher.school_id : user.schoolId));
  }

  if (user.role === 'parent') {
    const parent = db.prepare('SELECT * FROM parents WHERE id=?').get(user.personId);
    return mapProfileFields('parent', parent, getSchoolName(parent ? parent.school_id : user.schoolId));
  }

  const account = db.prepare('SELECT id, login, school_id FROM users WHERE id=?').get(user.id);
  return mapProfileFields(user.role, account || { id: user.id, login: user.role }, getSchoolName(user.schoolId));
}

function getLinkedStudentsForParent(parentId, schoolId) {
  const params = [parentId];
  let schoolFilter = '';

  if (schoolId) {
    schoolFilter = 'AND s.school_id=?';
    params.push(schoolId);
  }

  return db.prepare(`
    SELECT s.*, ps.relation
    FROM parent_students ps
    JOIN students s ON s.id=ps.student_id
    WHERE ps.parent_id=?
      ${schoolFilter}
    ORDER BY s.full_name
  `).all(...params);
}

function getDefaultStudentForUser(user) {
  if (!user) return null;

  if (user.role === 'student') {
    return db.prepare('SELECT * FROM students WHERE id=?').get(user.personId) || null;
  }

  if (user.role === 'parent') {
    return getLinkedStudentsForParent(user.personId, user.schoolId)[0] || null;
  }

  return null;
}

function getDefaultClassContext(user) {
  const student = getDefaultStudentForUser(user);
  if (!student) return null;

  return {
    class_name: student.class_name,
    school_id: student.school_id,
    student,
  };
}

// Централизованная проверка доступа к данным ученика:
// ученик видит только себя, родитель — только привязанных детей, staff — только в своей школе.
function getAccessibleStudent(user, studentId) {
  if (!user || !studentId) return null;

  const student = db.prepare('SELECT * FROM students WHERE id=?').get(studentId);
  if (!student) return null;

  if (user.role === 'superadmin') return student;
  if (student.school_id !== user.schoolId) return null;

  if (user.role === 'student') {
    return Number(user.personId) === Number(student.id) ? student : null;
  }

  if (user.role === 'parent') {
    const link = db.prepare('SELECT id FROM parent_students WHERE parent_id=? AND student_id=?').get(user.personId, student.id);
    return link ? student : null;
  }

  if (['teacher', 'admin'].includes(user.role)) {
    return student;
  }

  return null;
}

function getAccessibleTeacher(user, teacherId) {
  if (!user || !teacherId) return null;

  const teacher = db.prepare('SELECT * FROM teachers WHERE id=?').get(teacherId);
  if (!teacher) return null;

  if (user.role === 'superadmin') return teacher;
  if (teacher.school_id !== user.schoolId) return null;

  if (user.role === 'teacher') {
    return Number(user.personId) === Number(teacher.id) ? teacher : null;
  }

  return ['admin'].includes(user.role) ? teacher : null;
}

module.exports = {
  getProfileByUser,
  getLinkedStudentsForParent,
  getDefaultStudentForUser,
  getDefaultClassContext,
  getAccessibleStudent,
  getAccessibleTeacher,
};
