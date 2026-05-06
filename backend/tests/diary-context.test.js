const assert = require('node:assert/strict');
const db = require('../db');
const { buildDiaryContext } = require('../services/diaryContextService');

function getIvanovContextUser() {
  const row = db.prepare("SELECT id, role, person_id, school_id FROM users WHERE login='ivanov'").get();
  assert.ok(row, 'Test user ivanov should exist');
  return {
    id: row.id,
    role: row.role,
    personId: row.person_id,
    schoolId: row.school_id,
  };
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
  const user = getIvanovContextUser();
  const referenceDate = '2026-05-06';

  await runCase('context answers "что у меня сегодня?" with today diary data', async () => {
    const context = buildDiaryContext(user, 'что у меня сегодня?', { referenceDate });
    assert.ok(context.text.includes('Сегодня: уроки:'));
    assert.ok(context.text.includes('Математика'));
  });

  await runCase('context answers "что задали на завтра?" with tomorrow homework', async () => {
    const context = buildDiaryContext(user, 'что задали на завтра?', { referenceDate });
    assert.ok(context.text.includes('Домашнее задание:'));
    assert.ok(context.text.includes('на завтра: История'));
  });

  await runCase('context answers "какое дз на неделю?" with nearest week homework', async () => {
    const context = buildDiaryContext(user, 'какое дз на неделю?', { referenceDate });
    assert.ok(context.text.includes('на ближайшую неделю:'));
    assert.ok(context.text.includes('Математика'));
  });

  await runCase('context answers "какие у меня ближайшие мероприятия?" with deadlines or events', async () => {
    const context = buildDiaryContext(user, 'какие у меня ближайшие мероприятия?', { referenceDate });
    assert.ok(context.text.includes('Ближайшие мероприятия:'));
    assert.ok(context.text.includes('Дедлайн ДЗ'));
  });

  await runCase('context answers "по каким предметам у меня хуже всего?" with weak subjects', async () => {
    const context = buildDiaryContext(user, 'по каким предметам у меня хуже всего?', { referenceDate });
    assert.ok(context.text.includes('Слабые предметы:'));
    assert.ok(context.text.includes('Химия'));
  });

  await runCase('context answers "какие оценки по математике?" with subject grades', async () => {
    const context = buildDiaryContext(user, 'какие оценки по математике?', { referenceDate });
    assert.ok(context.text.includes('Математика: средний балл'));
    assert.ok(context.text.includes('2024-09-17'));
  });

  await runCase('context answers "составь план на сегодня по дневнику" with combined sections', async () => {
    const context = buildDiaryContext(user, 'составь план на сегодня по дневнику', { referenceDate });
    assert.ok(context.text.includes('Сегодня:'));
    assert.ok(context.text.includes('Оценки и успеваемость:'));
  });

  await runCase('context answers "что мне лучше сделать сначала?" with prioritized homework context', async () => {
    const context = buildDiaryContext(user, 'что мне лучше сделать сначала?', { referenceDate });
    assert.ok(context.text.includes('Домашнее задание:'));
    assert.ok(context.text.includes('в приоритете на сегодня: Физика'));
  });

  if (process.exitCode) {
    throw new Error('Diary context tests failed');
  }

  console.log('All diary context tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
