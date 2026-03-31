# Модуль ручных замен учителей

## Что добавлено

В проект встроен упрощенный модуль ручных замен:

- фиксация отсутствия учителя на день или часть дня;
- поиск затронутых уроков без пересчета всей школы;
- подбор кандидатов через rules engine, а не через ML;
- фильтрация только по реальным учителям, которые не отмечены как отсутствующие, свободны в слот и подходят по предмету;
- рейтинг кандидатов с понятной расшифровкой причин;
- ручное назначение учителя администратором без автоназначения;
- откат назначения;
- обновление расписания класса, учителя, ученика и родителя после подтверждения;
- асинхронные уведомления и логирование действий.

## Ключевые файлы

### Backend

- `backend/db.js`
- `backend/server.js`
- `backend/routes/absences.js`
- `backend/routes/substitutions.js`
- `backend/routes/substitution-rules.js`
- `backend/routes/notifications.js`
- `backend/routes/teachers.js`
- `backend/routes/schedule.js`
- `backend/routes/parent.js`
- `backend/routes/calendar.js`
- `backend/services/scheduleOverlayService.js`
- `backend/services/substitutions/SubstitutionEngine.js`
- `backend/services/substitutions/CandidateFilterService.js`
- `backend/services/substitutions/CandidateScoringService.js`
- `backend/services/substitutions/SubstitutionRulesService.js`
- `backend/services/substitutions/SubstitutionNotificationService.js`
- `backend/services/substitutions/SubstitutionLogService.js`
- `backend/services/substitutions/constants.js`
- `backend/services/substitutions/utils.js`
- `backend/tests/substitutions.test.js`

### Frontend

- `frontend/admin.html`
- `frontend/teacher.html`
- `frontend/student.html`
- `frontend/parent.html`

## Изменения в БД

Проект уже использовал bootstrap-схему через `backend/db.js`, поэтому отдельный миграционный движок не добавлялся. Вместо этого таблицы и индексы создаются и расширяются в текущем стиле проекта.

Добавлены таблицы:

- `rooms`
- `teacher_subjects`
- `teacher_constraints`
- `teacher_absences`
- `substitution_rules`
- `substitutions`
- `substitution_logs`
- `notifications`

Добавлены индексы на ключевые слоты:

- `substitute_teacher_id + date + lesson_number`
- `room_id + date + lesson_number`
- `class_id + date + lesson_number`
- `subject`
- `status`
- `absence_id`

## API

- `POST /api/absences`
- `GET /api/absences?date=YYYY-MM-DD`
- `GET /api/substitutions/candidates?date=YYYY-MM-DD`
- `GET /api/substitutions/candidates?absence_id=:id`
- `GET /api/substitutions`
- `POST /api/substitutions/assign`
- `GET /api/substitutions/:id`
- `POST /api/substitutions/:id/approve`
- `POST /api/substitutions/:id/select-candidate`
- `POST /api/substitutions/:id/rollback`
- `GET /api/teachers/:id/substitutions`
- `GET /api/substitution-rules`
- `PUT /api/substitution-rules`
- `GET /api/notifications`

## Как запустить

1. Установить зависимости backend, если они еще не установлены.
2. Запустить сервер:

```bash
cd backend
npm start
```

3. Открыть админ-панель и перейти в раздел `Замены`.

## Как проверить вручную

1. Войти под `admin / admin123`.
2. Открыть `Замены`.
3. Создать отсутствие для учителя.
4. Убедиться, что появились карточки выпавших уроков и список кандидатов с рейтингом.
5. Нажать `Назначить` у выбранного учителя.
6. Проверить, что:
   - у класса обновился преподаватель/кабинет в расписании;
   - у назначенного учителя появилась карточка замены;
   - у учителя появилось уведомление;
   - в карточке виден статус `approved`.
7. Выполнить откат и проверить исчезновение overlay-замены.

## Автотесты

```bash
cd backend
npm test
```

Тесты покрывают:

- scoring и прозрачную расшифровку баллов;
- сценарий `absence -> candidates -> manual assign -> overlay -> notifications -> rollback`.
