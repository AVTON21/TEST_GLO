import { useEffect, useMemo, useState } from "react";
import "./App.css";
import api from "./services/api";

const DAYS = {
  monday: "Понедельник",
  tuesday: "Вторник",
  wednesday: "Среда",
  thursday: "Четверг",
  friday: "Пятница",
};

const staticData = {
  student: {
    profile: {
      fullName: "Алексей Иванов",
      className: "11 А",
      email: "alexey.ivanov@school.ru",
      school: "МБОУ СОШ №17",
      phone: "+7 (900) 123-45-67",
      roleLabel: "Ученик",
    },
    schedule: {
      monday: [
        { time: "08:30", subject: "Математика", teacher: "Смирнова И.А.", room: "301" },
        { time: "09:25", subject: "Русский язык", teacher: "Петрова Е.В.", room: "205" },
        { time: "10:20", subject: "Физика", teacher: "Козлов Д.Н.", room: "408" },
        { time: "11:25", subject: "История", teacher: "Николаев С.П.", room: "112" },
      ],
      tuesday: [
        { time: "08:30", subject: "Алгебра", teacher: "Смирнова И.А.", room: "301" },
        { time: "09:25", subject: "География", teacher: "Васильева Т.М.", room: "215" },
        { time: "10:20", subject: "Химия", teacher: "Морозов А.Г.", room: "408" },
        { time: "11:25", subject: "Физкультура", teacher: "Сидоров В.П.", room: "Спортзал" },
      ],
      wednesday: [
        { time: "08:30", subject: "Математика", teacher: "Смирнова И.А.", room: "301" },
        { time: "09:25", subject: "Физика", teacher: "Козлов Д.Н.", room: "408" },
        { time: "10:20", subject: "История", teacher: "Николаев С.П.", room: "112" },
      ],
      thursday: [
        { time: "08:30", subject: "Русский язык", teacher: "Петрова Е.В.", room: "205" },
        { time: "09:25", subject: "Химия", teacher: "Морозов А.Г.", room: "408" },
        { time: "10:20", subject: "Английский язык", teacher: "Фёдорова Н.Л.", room: "167" },
      ],
      friday: [
        { time: "08:30", subject: "Математика", teacher: "Смирнова И.А.", room: "301" },
        { time: "09:25", subject: "Физика", teacher: "Козлов Д.Н.", room: "408" },
        { time: "10:20", subject: "Обществознание", teacher: "Николаев С.П.", room: "112" },
      ],
    },
    homework: {
      monday: [
        { subject: "Математика", task: "№435, 437", due: "Сегодня" },
        { subject: "Русский язык", task: "Упр. 214", due: "Сегодня" },
      ],
      tuesday: [
        { subject: "Алгебра", task: "№215, 216", due: "Завтра" },
        { subject: "География", task: "Контурные карты", due: "Завтра" },
      ],
      wednesday: [
        { subject: "История", task: "Параграф 15, даты", due: "Среда" },
      ],
      thursday: [
        { subject: "Английский язык", task: "Перевод текста", due: "Четверг" },
      ],
      friday: [
        { subject: "Физика", task: "Подготовить лабораторную", due: "Пятница" },
      ],
    },
    alerts: [
      { title: "Новая оценка", text: "Добавлена оценка по физике.", badge: "Новое" },
      { title: "Изменение кабинета", text: "Физика в четверг в кабинете 412.", badge: "Важно" },
      { title: "Напоминание", text: "Завтра срок сдачи перевода по английскому.", badge: "Срок" },
    ],
    events: [
      { date: "25 марта · 18:00", name: "Родительское собрание", priority: "high", note: "Кабинет 210" },
      { date: "5 апреля", name: "Контрольная по математике", priority: "high", note: "Темы 3-5" },
    ],
  },

  teacher: {
    profile: {
      fullName: "Елена Викторовна Петрова",
      className: "Куратор 11 А",
      email: "petrova.ev@school.ru",
      school: "МБОУ СОШ №17",
      phone: "+7 (900) 555-21-34",
      roleLabel: "Учитель",
    },
    tasks: [
      { title: "Проверить сочинения 11 А", text: "Осталось 8 работ", priority: "high" },
      { title: "Выставить оценки за диктант", text: "Русский язык, 10 Б", priority: "medium" },
      { title: "Подготовить материалы к собранию", text: "До 25 марта", priority: "low" },
    ],
    lessonsToday: [
      { time: "08:30", className: "11 А", subject: "Русский язык", room: "205" },
      { time: "10:20", className: "10 Б", subject: "Литература", room: "207" },
    ],
    alerts: [
      { title: "Журнал не заполнен", text: "В 10 Б не закрыты оценки за 4 марта.", badge: "Важно" },
    ],
  },

  parent: {
    profile: {
      fullName: "Марина Сергеевна Иванова",
      className: "Родитель 11 А",
      email: "ivanova.ms@mail.ru",
      school: "МБОУ СОШ №17",
      phone: "+7 (900) 700-80-90",
      roleLabel: "Родитель",
    },
    summary: [
      { label: "Средний балл", value: "4.5", hint: "За текущий месяц" },
      { label: "Пропуски", value: "2", hint: "1 уважительный, 1 без причины" },
      { label: "Долги", value: "1", hint: "Английский язык" },
    ],
    alerts: [
      { title: "Снижение по физике", text: "Последняя оценка - 2.", badge: "Внимание" },
      { title: "Собрание класса", text: "25 марта в 18:00.", badge: "Событие" },
    ],
  },
};

function App() {
  const [role, setRole] = useState(localStorage.getItem("role") || "student");
  const [page, setPage] = useState(localStorage.getItem("page") || "home");
  const [theme, setTheme] = useState(localStorage.getItem("theme") || "light");
  const [scheduleFilter, setScheduleFilter] = useState("all");
  const [homeworkFilter, setHomeworkFilter] = useState("all");
  const [notes, setNotes] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("notes")) || [];
    } catch {
      return [];
    }
  });

  const [grades, setGrades] = useState([]);
  const [loadingGrades, setLoadingGrades] = useState(true);
const [profileData, setProfileData] = useState(null);
  const [scheduleData, setScheduleData] = useState({});
  const [homeworkData, setHomeworkData] = useState({});
  useEffect(() => {
    document.body.className = theme === "dark" ? "dark" : "";
    localStorage.setItem("theme", theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem("role", role);
  }, [role]);

  useEffect(() => {
    localStorage.setItem("page", page);
  }, [page]);

  useEffect(() => {
    localStorage.setItem("notes", JSON.stringify(notes));
  }, [notes]);

  useEffect(() => {
    setLoadingGrades(true);
    api
      .get("/grades")
      .then((res) => {
        const normalized = (res.data || []).map((item, index) => ({
          subject: item.subject || `Предмет ${index + 1}`,
          teacher: "Преподаватель",
          items: [
            {
              date: "Сегодня",
              value: typeof item.grade === "number" ? item.grade : Number(item.grade),
            },
          ],
        }));
        setGrades(normalized);
      })
      .catch(() => {
        setGrades([
          {
            subject: "Физика",
            teacher: "Козлов Д.Н.",
            items: [
              { date: "26.01", value: 5 },
              { date: "28.01", value: 4 },
              { date: "04.02", status: "Н" },
              { date: "09.02", value: 5 },
              { date: "04.03", value: 2 },
            ],
          },
          {
            subject: "Химия",
            teacher: "Морозов А.Г.",
            items: [
              { date: "28.01", value: 5 },
              { date: "04.02", status: "Осв." },
              { date: "11.02", value: 4 },
            ],
          },
          {
            subject: "Информатика",
            teacher: "Волков Р.М.",
            items: [
              { date: "13.02", value: 5 },
              { date: "20.02", value: 5 },
            ],
          },
        ]);
      })
      .finally(() => {
        setLoadingGrades(false);
      });
        api
    .get("/profile")
    .then((res) => {
      setProfileData(res.data);
    })
    .catch(() => {});

  api
    .get("/schedule")
    .then((res) => {
      setScheduleData(res.data);
    })
    .catch(() => {});

  api
    .get("/homework")
    .then((res) => {
      setHomeworkData(res.data);
    })
    .catch(() => {});
  }, []);

  const profile = staticData[role].profile;

  const currentDate = new Date().toLocaleDateString("ru-RU", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const allNumericGrades = useMemo(() => {
    return grades.flatMap((subject) =>
      subject.items
        .filter((item) => typeof item.value === "number" && !Number.isNaN(item.value))
        .map((item) => item.value)
    );
  }, [grades]);

  const overallAverage = useMemo(() => {
    if (!allNumericGrades.length) return "—";
    return (
      allNumericGrades.reduce((sum, value) => sum + value, 0) / allNumericGrades.length
    ).toFixed(1);
  }, [allNumericGrades]);

  const totalHomework = Object.values(staticData.student.homework).reduce(
    (sum, arr) => sum + arr.length,
    0
  );

  const positivePercent = useMemo(() => {
    if (!allNumericGrades.length) return 0;
    const good = allNumericGrades.filter((x) => x >= 4).length;
    return Math.round((good / allNumericGrades.length) * 100);
  }, [allNumericGrades]);

  const filteredScheduleDays =
    scheduleFilter === "all"
      ? Object.entries(DAYS)
      : DAYS[scheduleFilter]
      ? [[scheduleFilter, DAYS[scheduleFilter]]]
      : [];

  const filteredHomeworkDays =
    homeworkFilter === "all"
      ? Object.entries(DAYS)
      : DAYS[homeworkFilter]
      ? [[homeworkFilter, DAYS[homeworkFilter]]]
      : [];

  function addNote(e) {
    e.preventDefault();
    const form = new FormData(e.target);
    const text = String(form.get("note") || "").trim();
    if (!text) return;

    setNotes((prev) => [
      ...prev,
      {
        id: Date.now(),
        text,
        date: new Date().toLocaleString("ru-RU", {
          day: "2-digit",
          month: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        }),
      },
    ]);

    e.target.reset();
  }

  function deleteNote(id) {
    setNotes((prev) => prev.filter((note) => note.id !== id));
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">Школьный сервис</p>
          <h1>Электронный дневник</h1>
          <p className="subtitle">
            {loadingGrades
              ? "Синхронизация с backend..."
              : "Интерфейс готов к работе"}
          </p>
        </div>

        <div className="topbar-actions">
          <div className="segmented">
            <button
              className={`seg-btn ${role === "student" ? "active" : ""}`}
              onClick={() => setRole("student")}
            >
              Ученик
            </button>
            <button
              className={`seg-btn ${role === "teacher" ? "active" : ""}`}
              onClick={() => setRole("teacher")}
            >
              Учитель
            </button>
            <button
              className={`seg-btn ${role === "parent" ? "active" : ""}`}
              onClick={() => setRole("parent")}
            >
              Родитель
            </button>
          </div>

          <button
            className="primary-btn"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? "Светлая тема" : "Тёмная тема"}
          </button>
        </div>
      </header>

      <section className="status-row">
        <div className="status-chip">{currentDate}</div>
        <div className="status-chip status-chip--primary">
          {profile.roleLabel}: {profile.fullName}
        </div>
        <div className="status-chip">
          {loadingGrades ? "Идёт загрузка данных" : "Данные обновлены"}
        </div>
      </section>

      <nav className="main-nav">
        <button
          className={`nav-btn ${page === "home" ? "active" : ""}`}
          onClick={() => setPage("home")}
        >
          Главная
        </button>
        <button
          className={`nav-btn ${page === "schedule" ? "active" : ""}`}
          onClick={() => setPage("schedule")}
        >
          Расписание
        </button>
        <button
          className={`nav-btn ${page === "grades" ? "active" : ""}`}
          onClick={() => setPage("grades")}
        >
          Оценки
        </button>
        <button
          className={`nav-btn ${page === "homework" ? "active" : ""}`}
          onClick={() => setPage("homework")}
        >
          Домашка
        </button>
        <button
          className={`nav-btn ${page === "profile" ? "active" : ""}`}
          onClick={() => setPage("profile")}
        >
          Профиль
        </button>
      </nav>

      <main>
        {page === "home" && (
          <section>
            <div className="page-header">
              <div>
                <h2 className="page-title">Главная</h2>
                <p className="page-subtitle">
                  Ключевые показатели, уведомления и важные действия.
                </p>
              </div>
            </div>

            {role === "student" && (
              <>
                <div className="grid grid-4">
                  <div className="metric-card">
                    <span className="metric-card__label">Средний балл</span>
                    <div className="metric-card__value">{overallAverage}</div>
                    <div className="metric-card__hint">По полученным оценкам</div>
                  </div>
                  <div className="metric-card">
                    <span className="metric-card__label">Всего отметок</span>
                    <div className="metric-card__value">{allNumericGrades.length}</div>
                    <div className="metric-card__hint">Числовые оценки</div>
                  </div>
                  <div className="metric-card">
                    <span className="metric-card__label">Домашних заданий</span>
                    <div className="metric-card__value">{totalHomework}</div>
                    <div className="metric-card__hint">На этой неделе</div>
                  </div>
                  <div className="metric-card">
                    <span className="metric-card__label">Успешность</span>
                    <div className="metric-card__value">{positivePercent}%</div>
                    <div className="metric-card__hint">Доля оценок 4-5</div>
                  </div>
                </div>

                <div className="grid grid-2">
                  <section className="card">
                    <div className="card-header">
                      <h3 className="card-title">Сегодня</h3>
                      <p className="card-subtitle">Быстрая сводка по ученику.</p>
                    </div>

                    <div className="info-list">
                      <div className="info-row">
                        <div className="item-main">
                          <p className="item-title">Следующий урок</p>
                          <p className="item-desc">
                            {staticData.student.schedule.monday[0].teacher} · кабинет{" "}
                            {staticData.student.schedule.monday[0].room}
                          </p>
                        </div>
                        <span className="badge">
                          {staticData.student.schedule.monday[0].time} ·{" "}
                          {staticData.student.schedule.monday[0].subject}
                        </span>
                      </div>

                      <div className="progress-wrap">
                        <p className="item-title">Прогресс месяца</p>
                        <p className="item-desc">Доля оценок 4-5 от всех числовых отметок</p>
                        <div className="progress-row">
                          <div className="progress-track">
                            <div
                              className="progress-fill"
                              style={{ width: `${positivePercent}%` }}
                            />
                          </div>
                          <span className="badge">{positivePercent}%</span>
                        </div>
                      </div>
                    </div>
                  </section>

                  <section className="card">
                    <div className="card-header">
                      <h3 className="card-title">Уведомления</h3>
                      <p className="card-subtitle">Новые оценки, сроки, изменения.</p>
                    </div>

                    <div className="list">
                      {staticData.student.alerts.map((alert, i) => (
                        <div className="list-item" key={i}>
                          <div className="item-main">
                            <p className="item-title">{alert.title}</p>
                            <p className="item-desc">{alert.text}</p>
                          </div>
                          <span className="badge">{alert.badge}</span>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>

                <div className="grid grid-2">
                  <section className="card">
                    <div className="card-header">
                      <h3 className="card-title">Личные заметки</h3>
                      <p className="card-subtitle">
                        Текст хранится локально и рендерится безопасно.
                      </p>
                    </div>

                    <div className="notes-list">
                      {notes.length === 0 ? (
                        <div className="state-card">
                          <h3 className="state-card__title">Заметок пока нет</h3>
                          <p className="state-card__text">
                            Добавь первую короткую заметку ниже.
                          </p>
                        </div>
                      ) : (
                        [...notes].reverse().map((note) => (
                          <div className="note-item" key={note.id}>
                            <div className="item-main">
                              <div className="note-date">{note.date}</div>
                              <p className="note-text">{note.text}</p>
                            </div>
                            <button
                              className="danger-btn"
                              onClick={() => deleteNote(note.id)}
                            >
                              Удалить
                            </button>
                          </div>
                        ))
                      )}
                    </div>

                    <form className="notes-form" onSubmit={addNote}>
                      <input
                        type="text"
                        name="note"
                        maxLength="180"
                        placeholder="Например: спросить учителя про пересдачу"
                      />
                      <button className="primary-btn" type="submit">
                        Добавить заметку
                      </button>
                    </form>
                  </section>

                  <section className="card">
                    <div className="card-header">
                      <h3 className="card-title">События и дедлайны</h3>
                      <p className="card-subtitle">Что скоро наступает.</p>
                    </div>

                    <div className="list">
                      {staticData.student.events.map((event, i) => (
                        <div className="list-item" key={i}>
                          <div className="item-main">
                            <p className="item-title">{event.name}</p>
                            <p className="item-desc">
                              {event.date} · {event.note}
                            </p>
                          </div>
                          <span className={`priority-badge ${event.priority}`}>
                            {event.priority === "high" ? "Высокий" : "Средний"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              </>
            )}

            {role === "teacher" && (
              <>
                <div className="grid grid-3">
                  <div className="metric-card">
                    <span className="metric-card__label">Уроков сегодня</span>
                    <div className="metric-card__value">
                      {staticData.teacher.lessonsToday.length}
                    </div>
                    <div className="metric-card__hint">По текущему расписанию</div>
                  </div>
                  <div className="metric-card">
                    <span className="metric-card__label">Задач в работе</span>
                    <div className="metric-card__value">{staticData.teacher.tasks.length}</div>
                    <div className="metric-card__hint">Проверка и журнал</div>
                  </div>
                  <div className="metric-card">
                    <span className="metric-card__label">Сигналов</span>
                    <div className="metric-card__value">{staticData.teacher.alerts.length}</div>
                    <div className="metric-card__hint">Требуют внимания</div>
                  </div>
                </div>

                <div className="grid grid-2">
                  <section className="card">
                    <div className="card-header">
                      <h3 className="card-title">Уроки сегодня</h3>
                    </div>
                    <div className="lesson-list">
                      {staticData.teacher.lessonsToday.map((lesson, i) => (
                        <div className="lesson-item" key={i}>
                          <div className="item-main">
                            <p className="item-title">
                              {lesson.className} · {lesson.subject}
                            </p>
                            <p className="item-desc">Кабинет {lesson.room}</p>
                          </div>
                          <span className="badge">{lesson.time}</span>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="card">
                    <div className="card-header">
                      <h3 className="card-title">Задачи</h3>
                    </div>
                    <div className="list">
                      {staticData.teacher.tasks.map((task, i) => (
                        <div className="list-item" key={i}>
                          <div className="item-main">
                            <p className="item-title">{task.title}</p>
                            <p className="item-desc">{task.text}</p>
                          </div>
                          <span className={`priority-badge ${task.priority}`}>
                            {task.priority === "high"
                              ? "Высокий"
                              : task.priority === "medium"
                              ? "Средний"
                              : "Низкий"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              </>
            )}

            {role === "parent" && (
              <>
                <div className="grid grid-3">
                  {staticData.parent.summary.map((item, i) => (
                    <div className="metric-card" key={i}>
                      <span className="metric-card__label">{item.label}</span>
                      <div className="metric-card__value">{item.value}</div>
                      <div className="metric-card__hint">{item.hint}</div>
                    </div>
                  ))}
                </div>

                <section className="card">
                  <div className="card-header">
                    <h3 className="card-title">Уведомления</h3>
                  </div>
                  <div className="list">
                    {staticData.parent.alerts.map((alert, i) => (
                      <div className="list-item" key={i}>
                        <div className="item-main">
                          <p className="item-title">{alert.title}</p>
                          <p className="item-desc">{alert.text}</p>
                        </div>
                        <span className="badge">{alert.badge}</span>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )}
          </section>
        )}

        {page === "schedule" && (
          <section>
            <div className="page-header">
              <div>
                <h2 className="page-title">Расписание</h2>
                <p className="page-subtitle">Фильтр по дням недели.</p>
              </div>
            </div>

            {role !== "student" ? (
              <div className="state-card">
                <h3 className="state-card__title">Раздел доступен в режиме «Ученик»</h3>
                <p className="state-card__text">
                  Для учителя и родителя главное вынесено на главную.
                </p>
              </div>
            ) : (
              <>
                <div className="filter-row">
                  <select
                    className="select-field"
                    value={scheduleFilter}
                    onChange={(e) => setScheduleFilter(e.target.value)}
                  >
                    <option value="all">Вся неделя</option>
                    {Object.entries(DAYS).map(([key, value]) => (
                      <option key={key} value={key}>
                        {value}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-2">
                  {filteredScheduleDays.map(([dayKey, dayLabel]) => (
                    <section className="day-card" key={dayKey}>
                      <h3 className="day-card__title">{dayLabel}</h3>
                      <div className="lesson-list">
                        {(staticData.student.schedule[dayKey] || []).map((lesson, i) => (
                          <div className="lesson-item" key={i}>
                            <div className="item-main">
                              <p className="item-title">{lesson.subject}</p>
                              <p className="item-desc">
                                {lesson.teacher} · кабинет {lesson.room}
                              </p>
                            </div>
                            <span className="badge">{lesson.time}</span>
                          </div>
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {page === "grades" && (
          <section>
            <div className="page-header">
              <div>
                <h2 className="page-title">Оценки</h2>
                <p className="page-subtitle">
                  Эти данные идут из backend, если он запущен.
                </p>
              </div>
            </div>

            {role !== "student" ? (
              <div className="state-card">
                <h3 className="state-card__title">Раздел доступен в режиме «Ученик»</h3>
                <p className="state-card__text">Основные сигналы смотри на главной.</p>
              </div>
            ) : loadingGrades ? (
              <div className="state-card">
                <h3 className="state-card__title">Загружаем оценки</h3>
                <p className="state-card__text">Подключаем backend.</p>
              </div>
            ) : (
              <>
                <div className="grid grid-3">
                  <div className="metric-card">
                    <span className="metric-card__label">Средний балл</span>
                    <div className="metric-card__value">{overallAverage}</div>
                    <div className="metric-card__hint">По всем числовым оценкам</div>
                  </div>
                  <div className="metric-card">
                    <span className="metric-card__label">Всего оценок</span>
                    <div className="metric-card__value">{allNumericGrades.length}</div>
                    <div className="metric-card__hint">Без статусов</div>
                  </div>
                  <div className="metric-card">
                    <span className="metric-card__label">Успешность</span>
                    <div className="metric-card__value">{positivePercent}%</div>
                    <div className="metric-card__hint">Оценки 4 и 5</div>
                  </div>
                </div>

                <div className="grid grid-2">
                  {grades.map((subject, i) => {
                    const nums = subject.items
                      .filter((item) => typeof item.value === "number" && !Number.isNaN(item.value))
                      .map((item) => item.value);

                    const avg = nums.length
                      ? (nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(1)
                      : "—";

                    return (
                      <section className="grade-card" key={i}>
                        <h3 className="grade-card__title">{subject.subject}</h3>
                        <p className="small-text">
                          {subject.teacher} · средний балл {avg}
                        </p>

                        <div className="grade-list">
                          {subject.items.map((item, index) => (
                            <div className="grade-item" key={index}>
                              <div className="item-main">
                                <p className="item-title">{item.date}</p>
                                <p className="item-desc">
                                  {item.status ? "Статус посещения" : "Числовая оценка"}
                                </p>
                              </div>

                              {typeof item.value === "number" ? (
                                <span className={`grade-badge grade-${item.value}`}>
                                  {item.value}
                                </span>
                              ) : item.status ? (
                                <span className="grade-badge grade-status">{item.status}</span>
                              ) : (
                                <span className="grade-badge grade-empty">—</span>
                              )}
                            </div>
                          ))}
                        </div>
                      </section>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        )}

        {page === "homework" && (
          <section>
            <div className="page-header">
              <div>
                <h2 className="page-title">Домашка</h2>
                <p className="page-subtitle">Удобный просмотр по дням.</p>
              </div>
            </div>

            {role !== "student" ? (
              <div className="state-card">
                <h3 className="state-card__title">Раздел доступен в режиме «Ученик»</h3>
                <p className="state-card__text">Для остальных ролей он сейчас скрыт.</p>
              </div>
            ) : (
              <>
                <div className="filter-row">
                  <select
                    className="select-field"
                    value={homeworkFilter}
                    onChange={(e) => setHomeworkFilter(e.target.value)}
                  >
                    <option value="all">Вся неделя</option>
                    {Object.entries(DAYS).map(([key, value]) => (
                      <option key={key} value={key}>
                        {value}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-2">
                  {filteredHomeworkDays.map(([dayKey, dayLabel]) => (
                    <section className="day-card" key={dayKey}>
                      <h3 className="day-card__title">{dayLabel}</h3>
                      <div className="lesson-list">
                        {(staticData.student.homework[dayKey] || []).map((task, i) => (
                          <div className="lesson-item" key={i}>
                            <div className="item-main">
                              <p className="item-title">{task.subject}</p>
                              <p className="item-desc">{task.task}</p>
                            </div>
                            <span className="badge">{task.due}</span>
                          </div>
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {page === "profile" && (
          <section>
            <div className="page-header">
              <div>
                <h2 className="page-title">Профиль</h2>
                <p className="page-subtitle">Минимальный профиль без лишнего мусора.</p>
              </div>
            </div>

            <section className="card">
              <div className="card-header">
                <h3 className="card-title">Основные данные</h3>
              </div>

              <div className="profile-list">
                <div className="profile-row">
                  <div className="profile-label">ФИО</div>
                  <div className="profile-value">{profile.fullName}</div>
                </div>
                <div className="profile-row">
                  <div className="profile-label">Роль</div>
                  <div className="profile-value">{profile.roleLabel}</div>
                </div>
                <div className="profile-row">
                  <div className="profile-label">Класс / группа</div>
                  <div className="profile-value">{profile.className}</div>
                </div>
                <div className="profile-row">
                  <div className="profile-label">Школа</div>
                  <div className="profile-value">{profile.school}</div>
                </div>
                <div className="profile-row">
                  <div className="profile-label">Почта</div>
                  <div className="profile-value">{profile.email}</div>
                </div>
                <div className="profile-row">
                  <div className="profile-label">Телефон</div>
                  <div className="profile-value">{profile.phone}</div>
                </div>
              </div>
            </section>
          </section>
        )}
      </main>
    </div>
  );
}

export default App;