const assert = require('node:assert/strict');
const db = require('../db');
const {
  createChatForUser,
  listChatsForUser,
  getChatMessagesForUser,
  saveAssistantExchange,
  buildChatMemoryContext,
} = require('../services/assistantMemoryService');

function getIvanovUser() {
  const row = db.prepare("SELECT id FROM users WHERE login='ivanov'").get();
  assert.ok(row, 'Test user ivanov should exist');
  return row;
}

function cleanupUserChats(userId) {
  const chatIds = db.prepare('SELECT id FROM assistant_chats WHERE user_id=?').all(userId).map((row) => row.id);
  const deleteMessages = db.prepare('DELETE FROM assistant_messages WHERE chat_id=?');
  const deleteChats = db.prepare('DELETE FROM assistant_chats WHERE id=?');
  const transaction = db.transaction(() => {
    chatIds.forEach((chatId) => {
      deleteMessages.run(chatId);
      deleteChats.run(chatId);
    });
  });
  transaction();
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
  const user = getIvanovUser();
  cleanupUserChats(user.id);

  try {
    await runCase('assistant keeps only latest two chats', async () => {
      const first = createChatForUser(user.id);
      saveAssistantExchange(user.id, first.id, 'Первый диалог', 'Ответ 1');

      const second = createChatForUser(user.id);
      saveAssistantExchange(user.id, second.id, 'Второй диалог', 'Ответ 2');

      const third = createChatForUser(user.id);
      saveAssistantExchange(user.id, third.id, 'Третий диалог', 'Ответ 3');

      const chats = listChatsForUser(user.id);
      assert.equal(chats.length, 2);
      assert.deepEqual(chats.map((chat) => chat.id), [third.id, second.id]);
      assert.equal(getChatMessagesForUser(user.id, first.id), null);
    });

    await runCase('assistant memory redacts secrets and limits context', async () => {
      const chats = listChatsForUser(user.id);
      const current = chats[0];
      saveAssistantExchange(
        user.id,
        current.id,
        'access_token=supersecret123 и пароль=123456',
        'Ответ без секрета'
      );

      const payload = getChatMessagesForUser(user.id, current.id);
      assert.ok(payload.messages.some((message) => message.content.includes('access_token=[скрыто]')));
      assert.ok(payload.messages.some((message) => message.content.includes('пароль=[скрыто]')));

      const memory = buildChatMemoryContext(user.id, current.id);
      assert.ok(memory.text.includes('Контекст последних 2 чатов:'));
      assert.ok(memory.message_count <= 8);
    });
  } finally {
    cleanupUserChats(user.id);
  }

  if (process.exitCode) {
    throw new Error('Assistant memory tests failed');
  }

  console.log('All assistant memory tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
