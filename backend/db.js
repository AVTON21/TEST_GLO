const Database = require('better-sqlite3');
const path = require('path');
const crypto = require('crypto');

const DB_PATH = path.join(__dirname, 'school.db');
const db = new Database(DB_PATH);

function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

function parseJson(value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function tableHasColumn(tableName, columnName) {
  return db.prepare(`PRAGMA table_info(${tableName})`).all().some((column) => column.name === columnName);
}

function ensureColumn(tableName, columnName, definition) {
  if (!tableHasColumn(tableName, columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

function inferFloor(roomCode) {
  const match = String(roomCode || '').match(/^(\d)/);
  return match ? Number(match[1]) : null;
}

function inferRoomType(subjects) {
  const list = Array.isArray(subjects) ? subjects : [];
  if (list.some((subject) => /физик|хими|биолог/i.test(subject))) return 'lab';
  if (list.some((subject) => /англий|немец|француз/i.test(subject))) return 'language';
  if (list.some((subject) => /информат/i.test(subject))) return 'computer';
  if (list.some((subject) => /физкультур/i.test(subject))) return 'sport';
  return 'general';
}

const RELATED_SUBJECTS = {
  'Математика': ['Физика', 'Информатика'],
  'Физика': ['Математика', 'Информатика'],
  'Информатика': ['Математика', 'Физика'],
  'Русский язык': ['Литература', 'История'],
  'Литература': ['Русский язык', 'История'],
  'История': ['Обществознание', 'Русский язык'],
  'Обществознание': ['История'],
  'Химия': ['Биология', 'Физика'],
  'Биология': ['Химия', 'География'],
  'География': ['Биология', 'История'],
  'Английский язык': ['Немецкий язык'],
};

function createTables() {
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`CREATE TABLE IF NOT EXISTS schools (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    number TEXT,
    address TEXT,
    city TEXT DEFAULT 'Москва',
    created_at TEXT DEFAULT (date('now'))
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS school_settings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    school_id INTEGER NOT NULL UNIQUE,
    min_grades_attestation INTEGER DEFAULT 5,
    FOREIGN KEY(school_id) REFERENCES schools(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS subject_attestation (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    school_id INTEGER NOT NULL,
    subject TEXT NOT NULL,
    min_grades INTEGER DEFAULT 5,
    UNIQUE(school_id, subject),
    FOREIGN KEY(school_id) REFERENCES schools(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS classes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    school_id INTEGER NOT NULL,
    grade_number INTEGER,
    letter TEXT,
    homeroom_teacher_id INTEGER,
    academic_year TEXT DEFAULT '2025-2026',
    FOREIGN KEY(school_id) REFERENCES schools(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS holidays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    school_id INTEGER,
    date TEXT NOT NULL,
    name TEXT,
    type TEXT DEFAULT 'holiday'
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS teachers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    subject TEXT,
    email TEXT,
    phone TEXT,
    school_id INTEGER,
    FOREIGN KEY(school_id) REFERENCES schools(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    class_name TEXT,
    email TEXT,
    phone TEXT,
    school TEXT DEFAULT 'МБОУ СОШ №34',
    birth_date TEXT,
    school_id INTEGER,
    FOREIGN KEY(school_id) REFERENCES schools(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS parents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    email TEXT,
    phone TEXT,
    school_id INTEGER,
    FOREIGN KEY(school_id) REFERENCES schools(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS parent_students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parent_id INTEGER NOT NULL,
    student_id INTEGER NOT NULL,
    relation TEXT DEFAULT 'Родитель',
    FOREIGN KEY(parent_id) REFERENCES parents(id),
    FOREIGN KEY(student_id) REFERENCES students(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    login TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('student','teacher','admin','parent','superadmin')),
    person_id INTEGER,
    school_id INTEGER,
    FOREIGN KEY(school_id) REFERENCES schools(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS grades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    subject TEXT NOT NULL,
    grade TEXT NOT NULL,
    date TEXT DEFAULT (date('now')),
    teacher_id INTEGER,
    comment TEXT,
    grade_type TEXT DEFAULT 'regular',
    FOREIGN KEY(student_id) REFERENCES students(id),
    FOREIGN KEY(teacher_id) REFERENCES teachers(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS final_grades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    subject TEXT NOT NULL,
    grade TEXT,
    period TEXT DEFAULT 'Q1',
    teacher_id INTEGER,
    FOREIGN KEY(student_id) REFERENCES students(id),
    FOREIGN KEY(teacher_id) REFERENCES teachers(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS schedule (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    class_name TEXT NOT NULL,
    day TEXT NOT NULL CHECK(day IN ('monday','tuesday','wednesday','thursday','friday','saturday','sunday')),
    time TEXT NOT NULL,
    subject TEXT NOT NULL,
    teacher_id INTEGER,
    room TEXT,
    school_id INTEGER,
    FOREIGN KEY(teacher_id) REFERENCES teachers(id),
    FOREIGN KEY(school_id) REFERENCES schools(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS homework (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    class_name TEXT NOT NULL,
    day TEXT NOT NULL,
    subject TEXT NOT NULL,
    task TEXT NOT NULL,
    due_date TEXT,
    teacher_id INTEGER,
    school_id INTEGER,
    FOREIGN KEY(teacher_id) REFERENCES teachers(id),
    FOREIGN KEY(school_id) REFERENCES schools(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    school_id INTEGER NOT NULL,
    code TEXT NOT NULL,
    building TEXT DEFAULT 'Главный корпус',
    floor INTEGER,
    room_type TEXT DEFAULT 'general',
    capacity INTEGER DEFAULT 30,
    is_active INTEGER DEFAULT 1,
    UNIQUE(school_id, code),
    FOREIGN KEY(school_id) REFERENCES schools(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS teacher_subjects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    teacher_id INTEGER NOT NULL,
    subject TEXT NOT NULL,
    qualification_type TEXT DEFAULT 'direct' CHECK(qualification_type IN ('direct','related','support')),
    can_substitute INTEGER DEFAULT 1,
    priority_weight INTEGER DEFAULT 100,
    UNIQUE(teacher_id, subject, qualification_type),
    FOREIGN KEY(teacher_id) REFERENCES teachers(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS teacher_constraints (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    teacher_id INTEGER NOT NULL UNIQUE,
    max_substitutions_per_day INTEGER DEFAULT 2,
    max_substitutions_per_week INTEGER DEFAULT 5,
    blocked_slots_json TEXT DEFAULT '[]',
    preferred_slots_json TEXT DEFAULT '[]',
    allowed_parallels_json TEXT DEFAULT '[]',
    building TEXT,
    floor INTEGER,
    allow_self_study INTEGER DEFAULT 1,
    FOREIGN KEY(teacher_id) REFERENCES teachers(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS teacher_absences (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    teacher_id INTEGER NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    full_day INTEGER DEFAULT 1,
    lesson_numbers_json TEXT DEFAULT '[]',
    affected_slots_json TEXT DEFAULT '[]',
    reason TEXT,
    status TEXT DEFAULT 'active' CHECK(status IN ('active','cancelled','resolved')),
    created_by INTEGER,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(teacher_id) REFERENCES teachers(id),
    FOREIGN KEY(created_by) REFERENCES users(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS substitution_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    school_id INTEGER NOT NULL,
    rule_key TEXT NOT NULL,
    rule_value TEXT NOT NULL,
    description TEXT,
    UNIQUE(school_id, rule_key),
    FOREIGN KEY(school_id) REFERENCES schools(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS substitutions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    absence_id INTEGER NOT NULL,
    schedule_entry_id INTEGER,
    class_id INTEGER,
    class_name TEXT NOT NULL,
    subject TEXT NOT NULL,
    original_teacher_id INTEGER NOT NULL,
    substitute_teacher_id INTEGER,
    room_id INTEGER,
    date TEXT NOT NULL,
    lesson_number INTEGER NOT NULL,
    substitution_type TEXT DEFAULT 'manual' CHECK(substitution_type IN ('same_subject','related_subject','merge','self_study','manual')),
    status TEXT DEFAULT 'suggested' CHECK(status IN ('suggested','approved','rejected','rolled_back')),
    final_score REAL DEFAULT 0,
    score_breakdown_json TEXT DEFAULT '{}',
    risk_flags_json TEXT DEFAULT '[]',
    candidate_options_json TEXT DEFAULT '[]',
    lesson_snapshot_json TEXT DEFAULT '{}',
    selected_candidate_key TEXT,
    approved_by INTEGER,
    approved_at TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(absence_id) REFERENCES teacher_absences(id),
    FOREIGN KEY(schedule_entry_id) REFERENCES schedule(id),
    FOREIGN KEY(class_id) REFERENCES classes(id),
    FOREIGN KEY(original_teacher_id) REFERENCES teachers(id),
    FOREIGN KEY(substitute_teacher_id) REFERENCES teachers(id),
    FOREIGN KEY(room_id) REFERENCES rooms(id),
    FOREIGN KEY(approved_by) REFERENCES users(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS substitution_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    substitution_id INTEGER NOT NULL,
    action TEXT NOT NULL,
    actor_id INTEGER,
    details_json TEXT DEFAULT '{}',
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(substitution_id) REFERENCES substitutions(id),
    FOREIGN KEY(actor_id) REFERENCES users(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    school_id INTEGER,
    type TEXT DEFAULT 'info',
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    payload_json TEXT DEFAULT '{}',
    is_read INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(school_id) REFERENCES schools(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS assistant_chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT DEFAULT 'Новый чат',
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(user_id) REFERENCES users(id)
  );`);

  db.exec(`CREATE TABLE IF NOT EXISTS assistant_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('user','assistant')),
    content TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY(chat_id) REFERENCES assistant_chats(id) ON DELETE CASCADE
  );`);

  ensureColumn('substitutions', 'class_name', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('substitutions', 'subject', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('substitutions', 'candidate_options_json', "TEXT DEFAULT '[]'");
  ensureColumn('substitutions', 'lesson_snapshot_json', "TEXT DEFAULT '{}'");
  ensureColumn('substitutions', 'selected_candidate_key', 'TEXT');
}

function createIndexes() {
  db.exec(`CREATE INDEX IF NOT EXISTS idx_schedule_teacher_slot ON schedule(teacher_id, day, time);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_schedule_class_slot ON schedule(class_name, day, time);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_schedule_room_slot ON schedule(room, day, time);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_rooms_school_code ON rooms(school_id, code);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_teacher_subjects_teacher_subject ON teacher_subjects(teacher_id, subject);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_teacher_absences_teacher_dates ON teacher_absences(teacher_id, start_date, end_date, status);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_substitutions_teacher_slot ON substitutions(substitute_teacher_id, date, lesson_number);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_substitutions_room_slot ON substitutions(room_id, date, lesson_number);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_substitutions_class_slot ON substitutions(class_id, date, lesson_number);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_substitutions_subject ON substitutions(subject);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_substitutions_status ON substitutions(status);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_substitutions_absence ON substitutions(absence_id);`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_substitutions_unique_lesson ON substitutions(absence_id, schedule_entry_id, date);`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_substitutions_unique_approved_schedule ON substitutions(schedule_entry_id, date) WHERE status='approved';`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_substitutions_unique_approved_teacher_slot ON substitutions(substitute_teacher_id, date, lesson_number) WHERE status='approved' AND substitute_teacher_id IS NOT NULL;`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_substitutions_unique_approved_room_slot ON substitutions(room_id, date, lesson_number) WHERE status='approved' AND room_id IS NOT NULL;`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_assistant_chats_user_updated ON assistant_chats(user_id, updated_at DESC, id DESC);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_assistant_messages_chat_created ON assistant_messages(chat_id, created_at ASC, id ASC);`);
}

function seedBaseData() {
  const usersCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  if (usersCount > 0) return;

  const school34 = db.prepare('INSERT INTO schools (name,number,address,city) VALUES (?,?,?,?)').run('МБОУ СОШ №34', '34', 'ул. Ленина, 15', 'Москва');
  const school1 = db.prepare('INSERT INTO schools (name,number,address,city) VALUES (?,?,?,?)').run('МБОУ СОШ №1', '1', 'ул. Пушкина, 3', 'Москва');
  const school34Id = school34.lastInsertRowid;
  const school1Id = school1.lastInsertRowid;

  db.prepare('INSERT INTO school_settings (school_id,min_grades_attestation) VALUES (?,?)').run(school34Id, 5);
  db.prepare('INSERT INTO school_settings (school_id,min_grades_attestation) VALUES (?,?)').run(school1Id, 4);

  const insertClass = db.prepare('INSERT INTO classes (name,school_id,grade_number,letter,academic_year) VALUES (?,?,?,?,?)');
  const class11a = insertClass.run('11А', school34Id, 11, 'А', '2025-2026');
  insertClass.run('11Б', school34Id, 11, 'Б', '2025-2026');
  const class10b = insertClass.run('10Б', school34Id, 10, 'Б', '2025-2026');
  insertClass.run('9А', school34Id, 9, 'А', '2025-2026');
  insertClass.run('1А', school1Id, 1, 'А', '2025-2026');

  const insertTeacher = db.prepare('INSERT INTO teachers (full_name,subject,email,phone,school_id) VALUES (?,?,?,?,?)');
  const mathTeacher = insertTeacher.run('Смирнова Ирина Александровна', 'Математика', 'smirnova@sch34.ru', '+7(900)111-22-33', school34Id);
  const physicsTeacher = insertTeacher.run('Козлов Дмитрий Николаевич', 'Физика', 'kozlov@sch34.ru', '+7(900)222-33-44', school34Id);
  const russianTeacher = insertTeacher.run('Петрова Елена Викторовна', 'Русский язык', 'petrova@sch34.ru', '+7(900)333-44-55', school34Id);
  const chemistryTeacher = insertTeacher.run('Лебедева Ольга Сергеевна', 'Химия', 'lebedeva@sch34.ru', '+7(900)444-55-66', school34Id);
  const historyTeacher = insertTeacher.run('Морозов Андрей Петрович', 'История', 'morozov@sch34.ru', '+7(900)555-66-77', school34Id);
  const englishTeacher = insertTeacher.run('Захарова Наталья Ивановна', 'Английский язык', 'zaharova@sch34.ru', '+7(900)666-77-88', school34Id);

  db.prepare('UPDATE classes SET homeroom_teacher_id=? WHERE id=?').run(mathTeacher.lastInsertRowid, class11a.lastInsertRowid);
  db.prepare('UPDATE classes SET homeroom_teacher_id=? WHERE id=?').run(physicsTeacher.lastInsertRowid, class10b.lastInsertRowid);

  const insertStudent = db.prepare('INSERT INTO students (full_name,class_name,email,phone,school,birth_date,school_id) VALUES (?,?,?,?,?,?,?)');
  const student1 = insertStudent.run('Иванов Алексей Дмитриевич', '11А', 'ivanov@sch34.ru', '+7(900)123-45-67', 'МБОУ СОШ №34', '2007-05-12', school34Id);
  const student2 = insertStudent.run('Петрова Мария Сергеевна', '11А', 'petrova@sch34.ru', '+7(900)234-56-78', 'МБОУ СОШ №34', '2007-03-22', school34Id);
  const student3 = insertStudent.run('Сидоров Николай Андреевич', '11А', 'sidorov@sch34.ru', '+7(900)345-67-89', 'МБОУ СОШ №34', '2007-08-15', school34Id);
  const student4 = insertStudent.run('Кузнецова Анна Владимировна', '10Б', 'kuzn@sch34.ru', '+7(900)456-78-90', 'МБОУ СОШ №34', '2008-01-30', school34Id);
  const student5 = insertStudent.run('Новиков Павел Игоревич', '10Б', 'novikov@sch34.ru', '+7(900)567-89-01', 'МБОУ СОШ №34', '2008-11-05', school34Id);
  const student6 = insertStudent.run('Зайцева Юлия Романовна', '11А', 'zaitseva@sch34.ru', '+7(900)678-90-12', 'МБОУ СОШ №34', '2007-07-18', school34Id);
  const student7 = insertStudent.run('Морозов Артём Олегович', '11А', 'morozov_s@sch34.ru', '+7(900)789-01-23', 'МБОУ СОШ №34', '2007-02-28', school34Id);
  const student8 = insertStudent.run('Белов Игорь Степанович', '1А', 'belov@sch1.ru', '+7(900)000-00-01', 'МБОУ СОШ №1', '2017-09-01', school1Id);

  const parent1 = db.prepare('INSERT INTO parents (full_name,email,phone,school_id) VALUES (?,?,?,?)').run('Иванова Светлана Николаевна', 'ivanova.mom@mail.ru', '+7(900)111-11-11', school34Id);
  const parent2 = db.prepare('INSERT INTO parents (full_name,email,phone,school_id) VALUES (?,?,?,?)').run('Петров Сергей Александрович', 'petrov.dad@mail.ru', '+7(900)222-22-22', school34Id);
  const insertParentStudent = db.prepare('INSERT INTO parent_students (parent_id,student_id,relation) VALUES (?,?,?)');
  insertParentStudent.run(parent1.lastInsertRowid, student1.lastInsertRowid, 'Мать');
  insertParentStudent.run(parent2.lastInsertRowid, student2.lastInsertRowid, 'Отец');

  const insertUser = db.prepare('INSERT INTO users (login,password,role,person_id,school_id) VALUES (?,?,?,?,?)');
  const defaultPassword = hashPassword('123456');
  insertUser.run('superadmin', hashPassword('super123'), 'superadmin', null, null);
  insertUser.run('admin', hashPassword('admin123'), 'admin', null, school34Id);
  insertUser.run('admin1', hashPassword('admin123'), 'admin', null, school1Id);
  insertUser.run('smirnova', defaultPassword, 'teacher', mathTeacher.lastInsertRowid, school34Id);
  insertUser.run('kozlov', defaultPassword, 'teacher', physicsTeacher.lastInsertRowid, school34Id);
  insertUser.run('petrova_t', defaultPassword, 'teacher', russianTeacher.lastInsertRowid, school34Id);
  insertUser.run('lebedeva', defaultPassword, 'teacher', chemistryTeacher.lastInsertRowid, school34Id);
  insertUser.run('morozov', defaultPassword, 'teacher', historyTeacher.lastInsertRowid, school34Id);
  insertUser.run('zaharova', defaultPassword, 'teacher', englishTeacher.lastInsertRowid, school34Id);
  insertUser.run('ivanov', defaultPassword, 'student', student1.lastInsertRowid, school34Id);
  insertUser.run('petrova_m', defaultPassword, 'student', student2.lastInsertRowid, school34Id);
  insertUser.run('sidorov', defaultPassword, 'student', student3.lastInsertRowid, school34Id);
  insertUser.run('kuznetsova', defaultPassword, 'student', student4.lastInsertRowid, school34Id);
  insertUser.run('novikov', defaultPassword, 'student', student5.lastInsertRowid, school34Id);
  insertUser.run('zaitseva', defaultPassword, 'student', student6.lastInsertRowid, school34Id);
  insertUser.run('morozov_a', defaultPassword, 'student', student7.lastInsertRowid, school34Id);
  insertUser.run('belov', defaultPassword, 'student', student8.lastInsertRowid, school1Id);
  insertUser.run('ivanova_mom', defaultPassword, 'parent', parent1.lastInsertRowid, school34Id);
  insertUser.run('petrov_dad', defaultPassword, 'parent', parent2.lastInsertRowid, school34Id);

  const insertGrade = db.prepare('INSERT INTO grades (student_id,subject,grade,date,teacher_id) VALUES (?,?,?,?,?)');
  const grades = [
    [student1.lastInsertRowid, 'Математика', '5', '2024-09-03', mathTeacher.lastInsertRowid],
    [student1.lastInsertRowid, 'Математика', '4', '2024-09-10', mathTeacher.lastInsertRowid],
    [student1.lastInsertRowid, 'Математика', '5', '2024-09-17', mathTeacher.lastInsertRowid],
    [student1.lastInsertRowid, 'Физика', '4', '2024-09-04', physicsTeacher.lastInsertRowid],
    [student1.lastInsertRowid, 'Физика', '5', '2024-09-11', physicsTeacher.lastInsertRowid],
    [student1.lastInsertRowid, 'Русский язык', '5', '2024-09-05', russianTeacher.lastInsertRowid],
    [student1.lastInsertRowid, 'Русский язык', '4', '2024-09-12', russianTeacher.lastInsertRowid],
    [student1.lastInsertRowid, 'Химия', '3', '2024-09-06', chemistryTeacher.lastInsertRowid],
    [student1.lastInsertRowid, 'История', '5', '2024-09-09', historyTeacher.lastInsertRowid],
    [student1.lastInsertRowid, 'Английский язык', '4', '2024-09-07', englishTeacher.lastInsertRowid],
    [student2.lastInsertRowid, 'Математика', '4', '2024-09-03', mathTeacher.lastInsertRowid],
    [student2.lastInsertRowid, 'Математика', '3', '2024-09-10', mathTeacher.lastInsertRowid],
    [student2.lastInsertRowid, 'Физика', '5', '2024-09-04', physicsTeacher.lastInsertRowid],
    [student2.lastInsertRowid, 'Русский язык', '4', '2024-09-05', russianTeacher.lastInsertRowid],
    [student2.lastInsertRowid, 'Химия', '5', '2024-09-06', chemistryTeacher.lastInsertRowid],
    [student3.lastInsertRowid, 'Математика', '3', '2024-09-03', mathTeacher.lastInsertRowid],
    [student3.lastInsertRowid, 'Физика', '4', '2024-09-04', physicsTeacher.lastInsertRowid],
    [student4.lastInsertRowid, 'Математика', '5', '2024-09-03', mathTeacher.lastInsertRowid],
    [student4.lastInsertRowid, 'Физика', '5', '2024-09-04', physicsTeacher.lastInsertRowid],
    [student5.lastInsertRowid, 'Математика', '2', '2024-09-03', mathTeacher.lastInsertRowid],
    [student5.lastInsertRowid, 'Физика', '3', '2024-09-04', physicsTeacher.lastInsertRowid],
    [student6.lastInsertRowid, 'Математика', '4', '2024-09-03', mathTeacher.lastInsertRowid],
    [student6.lastInsertRowid, 'Математика', '5', '2024-09-10', mathTeacher.lastInsertRowid],
    [student7.lastInsertRowid, 'Математика', '3', '2024-09-03', mathTeacher.lastInsertRowid],
    [student7.lastInsertRowid, 'Математика', 'оп', '2024-09-10', mathTeacher.lastInsertRowid],
  ];
  grades.forEach((grade) => insertGrade.run(...grade));

  const insertSchedule = db.prepare('INSERT INTO schedule (class_name,day,time,subject,teacher_id,room,school_id) VALUES (?,?,?,?,?,?,?)');
  const scheduleRows = [
    ['11А', 'monday', '08:30', 'Математика', mathTeacher.lastInsertRowid, '301', school34Id],
    ['11А', 'monday', '09:25', 'Русский язык', russianTeacher.lastInsertRowid, '205', school34Id],
    ['11А', 'monday', '10:20', 'Физика', physicsTeacher.lastInsertRowid, '408', school34Id],
    ['11А', 'monday', '11:15', 'История', historyTeacher.lastInsertRowid, '102', school34Id],
    ['11А', 'tuesday', '08:30', 'Физика', physicsTeacher.lastInsertRowid, '408', school34Id],
    ['11А', 'tuesday', '09:25', 'Математика', mathTeacher.lastInsertRowid, '301', school34Id],
    ['11А', 'tuesday', '10:20', 'Английский язык', englishTeacher.lastInsertRowid, '114', school34Id],
    ['11А', 'tuesday', '11:15', 'Химия', chemistryTeacher.lastInsertRowid, '215', school34Id],
    ['11А', 'wednesday', '08:30', 'Русский язык', russianTeacher.lastInsertRowid, '205', school34Id],
    ['11А', 'wednesday', '09:25', 'История', historyTeacher.lastInsertRowid, '102', school34Id],
    ['11А', 'wednesday', '10:20', 'Математика', mathTeacher.lastInsertRowid, '301', school34Id],
    ['11А', 'thursday', '08:30', 'Английский язык', englishTeacher.lastInsertRowid, '114', school34Id],
    ['11А', 'thursday', '09:25', 'Химия', chemistryTeacher.lastInsertRowid, '215', school34Id],
    ['11А', 'thursday', '10:20', 'Физика', physicsTeacher.lastInsertRowid, '408', school34Id],
    ['11А', 'friday', '08:30', 'Математика', mathTeacher.lastInsertRowid, '301', school34Id],
    ['11А', 'friday', '09:25', 'Русский язык', russianTeacher.lastInsertRowid, '205', school34Id],
    ['11А', 'friday', '10:20', 'История', historyTeacher.lastInsertRowid, '102', school34Id],
    ['10Б', 'monday', '08:30', 'Физика', physicsTeacher.lastInsertRowid, '408', school34Id],
    ['10Б', 'monday', '09:25', 'Математика', mathTeacher.lastInsertRowid, '301', school34Id],
    ['10Б', 'monday', '10:20', 'Химия', chemistryTeacher.lastInsertRowid, '215', school34Id],
    ['10Б', 'tuesday', '08:30', 'Русский язык', russianTeacher.lastInsertRowid, '205', school34Id],
    ['10Б', 'tuesday', '09:25', 'Английский язык', englishTeacher.lastInsertRowid, '114', school34Id],
    ['10Б', 'wednesday', '08:30', 'Математика', mathTeacher.lastInsertRowid, '301', school34Id],
    ['10Б', 'thursday', '08:30', 'История', historyTeacher.lastInsertRowid, '102', school34Id],
    ['10Б', 'friday', '08:30', 'Русский язык', russianTeacher.lastInsertRowid, '205', school34Id],
    ['10Б', 'friday', '09:25', 'Математика', mathTeacher.lastInsertRowid, '301', school34Id],
  ];
  scheduleRows.forEach((row) => insertSchedule.run(...row));

  const insertHomework = db.prepare('INSERT INTO homework (class_name,day,subject,task,due_date,teacher_id,school_id) VALUES (?,?,?,?,?,?,?)');
  const homeworkRows = [
    ['11А', 'monday', 'Математика', 'Упражнения №435, 437 стр. 89', 'tuesday', mathTeacher.lastInsertRowid, school34Id],
    ['11А', 'monday', 'Русский язык', 'Упражнение 214, выучить правило', 'tuesday', russianTeacher.lastInsertRowid, school34Id],
    ['11А', 'tuesday', 'Физика', 'Параграф 27, конспект, задача 5', 'wednesday', physicsTeacher.lastInsertRowid, school34Id],
    ['11А', 'wednesday', 'История', 'Параграф 15, ответить на вопросы 1-5', 'thursday', historyTeacher.lastInsertRowid, school34Id],
    ['11А', 'thursday', 'Математика', 'Параграф 12, задачи №450-455', 'friday', mathTeacher.lastInsertRowid, school34Id],
    ['10Б', 'monday', 'Физика', 'Параграф 10, стр. 45, вопросы', 'tuesday', physicsTeacher.lastInsertRowid, school34Id],
    ['10Б', 'monday', 'Математика', '№301, 303, 305 стр. 78', 'tuesday', mathTeacher.lastInsertRowid, school34Id],
  ];
  homeworkRows.forEach((row) => insertHomework.run(...row));

  const insertHoliday = db.prepare('INSERT INTO holidays (school_id,date,name,type) VALUES (?,?,?,?)');
  const holidayRows = [
    [null, '2025-01-01', 'Новый год', 'holiday'],
    [null, '2025-02-23', 'День защитника Отечества', 'holiday'],
    [null, '2025-03-08', 'Международный женский день', 'holiday'],
    [null, '2025-05-01', 'Праздник Весны и Труда', 'holiday'],
    [null, '2025-05-09', 'День Победы', 'holiday'],
    [null, '2025-06-12', 'День России', 'holiday'],
    [null, '2025-11-04', 'День народного единства', 'holiday'],
    [school34Id, '2024-10-28', 'Осенние каникулы', 'vacation'],
    [school34Id, '2024-10-29', 'Осенние каникулы', 'vacation'],
    [school34Id, '2024-10-30', 'Осенние каникулы', 'vacation'],
    [school34Id, '2025-03-24', 'Весенние каникулы', 'vacation'],
    [school34Id, '2025-03-25', 'Весенние каникулы', 'vacation'],
    [school34Id, '2025-03-26', 'Весенние каникулы', 'vacation'],
    [school34Id, '2025-03-27', 'Весенние каникулы', 'vacation'],
    [school34Id, '2025-03-28', 'Весенние каникулы', 'vacation'],
  ];
  holidayRows.forEach((row) => insertHoliday.run(...row));

  console.log('✅ База данных инициализирована');
}
function ensureAdditionalTeachers() {
  const school34 = db.prepare("SELECT id FROM schools WHERE number='34'").get();
  if (!school34) return;

  const insertTeacher = db.prepare('INSERT INTO teachers (full_name,subject,email,phone,school_id) VALUES (?,?,?,?,?)');
  const insertUser = db.prepare('INSERT INTO users (login,password,role,person_id,school_id) VALUES (?,?,?,?,?)');
  const defaultPassword = hashPassword('123456');
  const extraTeachers = [
    ['Орлова Светлана Павловна', 'Математика', 'orlova@sch34.ru', '+7(900)777-11-22', 'orlova'],
    ['Власова Марина Игоревна', 'Русский язык', 'vlasova@sch34.ru', '+7(900)777-22-33', 'vlasova'],
    ['Соколов Кирилл Андреевич', 'Информатика', 'sokolov@sch34.ru', '+7(900)777-33-44', 'sokolov'],
  ];

  extraTeachers.forEach(([fullName, subject, email, phone, login]) => {
    let teacher = db.prepare('SELECT id FROM teachers WHERE full_name=? AND school_id=?').get(fullName, school34.id);
    if (!teacher) {
      const created = insertTeacher.run(fullName, subject, email, phone, school34.id);
      teacher = { id: created.lastInsertRowid };
    }
    if (!db.prepare('SELECT id FROM users WHERE login=?').get(login)) {
      insertUser.run(login, defaultPassword, 'teacher', teacher.id, school34.id);
    }
  });
}

function ensureRooms() {
  const insertRoom = db.prepare('INSERT OR IGNORE INTO rooms (school_id, code, building, floor, room_type, capacity) VALUES (?, ?, ?, ?, ?, ?)');
  const roomUsageRows = db.prepare(`
    SELECT school_id, room, GROUP_CONCAT(DISTINCT subject) AS subjects
    FROM schedule
    WHERE room IS NOT NULL AND TRIM(room) <> ''
    GROUP BY school_id, room
  `).all();

  roomUsageRows.forEach((row) => {
    const subjects = String(row.subjects || '')
      .split(',')
      .map((subject) => subject.trim())
      .filter(Boolean);
    insertRoom.run(
      row.school_id,
      row.room,
      'Главный корпус',
      inferFloor(row.room),
      inferRoomType(subjects),
      /спорт/i.test(row.room) ? 60 : 32
    );
  });
}

function ensureTeacherSubjects() {
  const insertQualification = db.prepare(`
    INSERT OR IGNORE INTO teacher_subjects (teacher_id, subject, qualification_type, can_substitute, priority_weight)
    VALUES (?, ?, ?, ?, ?)
  `);
  const teachers = db.prepare('SELECT id, subject FROM teachers').all();
  teachers.forEach((teacher) => {
    if (!teacher.subject) return;
    insertQualification.run(teacher.id, teacher.subject, 'direct', 1, 100);
    const related = RELATED_SUBJECTS[teacher.subject] || [];
    related.forEach((subject) => insertQualification.run(teacher.id, subject, 'related', 1, 65));
  });
}

function ensureTeacherConstraints() {
  const insertConstraint = db.prepare(`
    INSERT OR IGNORE INTO teacher_constraints (
      teacher_id,
      max_substitutions_per_day,
      max_substitutions_per_week,
      blocked_slots_json,
      preferred_slots_json,
      allowed_parallels_json,
      building,
      floor,
      allow_self_study
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const teachers = db.prepare('SELECT id, school_id FROM teachers').all();
  teachers.forEach((teacher) => {
    const parallelRows = db.prepare(`
      SELECT DISTINCT c.grade_number
      FROM schedule s
      JOIN classes c ON c.name=s.class_name AND c.school_id=s.school_id
      WHERE s.teacher_id=? AND s.school_id=? AND c.grade_number IS NOT NULL
      ORDER BY c.grade_number
    `).all(teacher.id, teacher.school_id);
    const roomRow = db.prepare(`
      SELECT room FROM schedule
      WHERE teacher_id=? AND school_id=? AND room IS NOT NULL AND TRIM(room) <> ''
      GROUP BY room
      ORDER BY COUNT(*) DESC, room
      LIMIT 1
    `).get(teacher.id, teacher.school_id);

    insertConstraint.run(
      teacher.id,
      2,
      5,
      '[]',
      JSON.stringify([1, 2, 3, 4]),
      JSON.stringify(parallelRows.map((row) => row.grade_number)),
      'Главный корпус',
      inferFloor(roomRow ? roomRow.room : ''),
      1
    );
  });

  const kozlov = db.prepare("SELECT id FROM teachers WHERE full_name='Козлов Дмитрий Николаевич'").get();
  if (kozlov) {
    const constraint = db.prepare('SELECT blocked_slots_json FROM teacher_constraints WHERE teacher_id=?').get(kozlov.id);
    const blockedSlots = parseJson(constraint ? constraint.blocked_slots_json : '[]', []);
    const exists = blockedSlots.some((slot) => slot.day === 'thursday' && slot.lesson_number === 4);
    if (!exists) {
      blockedSlots.push({ day: 'thursday', lesson_number: 4, reason: 'Лабораторная подготовка' });
      db.prepare('UPDATE teacher_constraints SET blocked_slots_json=? WHERE teacher_id=?').run(JSON.stringify(blockedSlots), kozlov.id);
    }
  }
}

function ensureSubstitutionRules() {
  const insertRule = db.prepare(`
    INSERT OR IGNORE INTO substitution_rules (school_id, rule_key, rule_value, description)
    VALUES (?, ?, ?, ?)
  `);
  const schools = db.prepare('SELECT id FROM schools').all();
  const defaults = [
    ['max_substitutions_per_day', '2', 'Максимум замен на учителя в день'],
    ['max_substitutions_per_week', '5', 'Максимум замен на учителя в неделю'],
    ['high_weekly_load_threshold', '24', 'Недельная нагрузка, после которой включается штраф'],
    ['exam_grades', JSON.stringify([9, 11]), 'Экзаменационные параллели'],
    ['critical_subjects', JSON.stringify(['Математика', 'Русский язык', 'Физика']), 'Критичные предметы'],
    ['flexible_subjects', JSON.stringify(['Классный час', 'Проектная деятельность', 'Внеурочка', 'Повторение', 'Самостоятельная работа']), 'Гибкие уроки'],
    ['related_subjects', JSON.stringify(RELATED_SUBJECTS), 'Матрица смежных предметов'],
    ['max_merge_students', '34', 'Максимум учеников при объединении классов'],
    ['green_score_threshold', '65', 'Порог надёжной замены'],
    ['yellow_score_threshold', '35', 'Порог допустимой замены'],
    ['fairness_floor', '1', 'Минимальное среднее число замен для коэффициента справедливости'],
  ];

  schools.forEach((school) => {
    defaults.forEach(([key, value, description]) => {
      insertRule.run(school.id, key, value, description);
    });
  });
}

function seedSubstitutionSupportData() {
  ensureAdditionalTeachers();
  ensureRooms();
  ensureTeacherSubjects();
  ensureTeacherConstraints();
  ensureSubstitutionRules();
}

function initDatabase() {
  createTables();
  createIndexes();
  seedBaseData();
  seedSubstitutionSupportData();
}

initDatabase();

module.exports = db;
module.exports.hashPassword = hashPassword;
