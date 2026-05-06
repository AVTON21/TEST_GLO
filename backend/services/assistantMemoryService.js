const db = require('../db');

const MAX_CHATS_PER_USER = 2;
const MAX_STORED_MESSAGES_PER_CHAT = 12;
const MAX_CONTEXT_MESSAGES_TOTAL = 8;
const MAX_CONTEXT_MESSAGES_PER_CHAT = 4;

function clipText(value, maxLength = 1200) {
  return String(value || '').trim().slice(0, maxLength);
}

function sanitizeMessageContent(content) {
  return clipText(content, 1500)
    .replace(/(authorization\s*:\s*bearer)\s+[^\s]+/gi, '$1 [скрыто]')
    .replace(/(api[_-]?key|auth[_-]?key|access[_-]?token|refresh[_-]?token|password|пароль)\s*[:=]\s*[^\s,;]+/gi, '$1=[скрыто]');
}

function buildChatTitle(message) {
  const base = sanitizeMessageContent(message).replace(/\s+/g, ' ').trim();
  if (!base) return 'Новый чат';
  return base.slice(0, 60);
}

function getChatById(chatId) {
  return db.prepare('SELECT * FROM assistant_chats WHERE id=?').get(chatId) || null;
}

function getChatForUser(userId, chatId) {
  return db.prepare('SELECT * FROM assistant_chats WHERE id=? AND user_id=?').get(chatId, userId) || null;
}

function trimMessagesForChat(chatId) {
  const rows = db.prepare(`
    SELECT id
    FROM assistant_messages
    WHERE chat_id=?
    ORDER BY created_at DESC, id DESC
  `).all(chatId);

  if (rows.length <= MAX_STORED_MESSAGES_PER_CHAT) return;

  const idsToDelete = rows.slice(MAX_STORED_MESSAGES_PER_CHAT).map((row) => row.id);
  const statement = db.prepare('DELETE FROM assistant_messages WHERE id=?');
  const transaction = db.transaction((ids) => {
    ids.forEach((id) => statement.run(id));
  });
  transaction(idsToDelete);
}

function removeExtraChats(userId) {
  const chats = db.prepare(`
    SELECT id
    FROM assistant_chats
    WHERE user_id=?
    ORDER BY updated_at DESC, id DESC
  `).all(userId);

  if (chats.length <= MAX_CHATS_PER_USER) return;

  const idsToDelete = chats.slice(MAX_CHATS_PER_USER).map((chat) => chat.id);
  const deleteMessages = db.prepare('DELETE FROM assistant_messages WHERE chat_id=?');
  const deleteChats = db.prepare('DELETE FROM assistant_chats WHERE id=?');
  const transaction = db.transaction((ids) => {
    ids.forEach((id) => {
      deleteMessages.run(id);
      deleteChats.run(id);
    });
  });
  transaction(idsToDelete);
}

function summarizeChat(chat) {
  const lastMessage = db.prepare(`
    SELECT role, content, created_at
    FROM assistant_messages
    WHERE chat_id=?
    ORDER BY created_at DESC, id DESC
    LIMIT 1
  `).get(chat.id);
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM assistant_messages WHERE chat_id=?').get(chat.id);

  return {
    id: chat.id,
    title: chat.title || 'Новый чат',
    updated_at: chat.updated_at,
    created_at: chat.created_at,
    preview: lastMessage ? clipText(lastMessage.content, 80) : '',
    message_count: countRow ? countRow.count : 0,
  };
}

function listChatsForUser(userId) {
  return db.prepare(`
    SELECT *
    FROM assistant_chats
    WHERE user_id=?
    ORDER BY updated_at DESC, id DESC
    LIMIT ?
  `).all(userId, MAX_CHATS_PER_USER).map(summarizeChat);
}

function createChatForUser(userId) {
  const result = db.prepare(`
    INSERT INTO assistant_chats (user_id, title)
    VALUES (?, ?)
  `).run(userId, 'Новый чат');

  removeExtraChats(userId);
  return summarizeChat(getChatById(result.lastInsertRowid));
}

function resolveChatForUser(userId, chatId) {
  if (chatId) {
    const chat = getChatForUser(userId, Number(chatId));
    if (chat) return chat;
  }

  return db.prepare(`
    SELECT *
    FROM assistant_chats
    WHERE user_id=?
    ORDER BY updated_at DESC, id DESC
    LIMIT 1
  `).get(userId) || null;
}

function getChatMessagesForUser(userId, chatId) {
  const chat = getChatForUser(userId, Number(chatId));
  if (!chat) return null;

  const messages = db.prepare(`
    SELECT role, content, created_at
    FROM assistant_messages
    WHERE chat_id=?
    ORDER BY created_at ASC, id ASC
  `).all(chat.id);

  return {
    chat: summarizeChat(chat),
    messages,
  };
}

function saveAssistantExchange(userId, chatId, userMessage, assistantMessage) {
  const transaction = db.transaction(() => {
    const existingChat = resolveChatForUser(userId, chatId);
    const currentChat = existingChat || getChatById(createChatForUser(userId).id);
    const safeUserMessage = sanitizeMessageContent(userMessage);
    const safeAssistantMessage = sanitizeMessageContent(assistantMessage);
    const title = buildChatTitle(safeUserMessage);

    db.prepare('INSERT INTO assistant_messages (chat_id, role, content) VALUES (?, ?, ?)').run(currentChat.id, 'user', safeUserMessage);
    db.prepare('INSERT INTO assistant_messages (chat_id, role, content) VALUES (?, ?, ?)').run(currentChat.id, 'assistant', safeAssistantMessage);
    db.prepare(`
      UPDATE assistant_chats
      SET title=?, updated_at=datetime('now')
      WHERE id=?
    `).run(title || currentChat.title || 'Новый чат', currentChat.id);

    trimMessagesForChat(currentChat.id);
    removeExtraChats(userId);

    return currentChat.id;
  });

  const savedChatId = transaction();
  return {
    chat: summarizeChat(getChatById(savedChatId)),
    chats: listChatsForUser(userId),
    messages: getChatMessagesForUser(userId, savedChatId).messages,
  };
}

function buildChatMemoryContext(userId, activeChatId) {
  const chats = db.prepare(`
    SELECT *
    FROM assistant_chats
    WHERE user_id=?
    ORDER BY updated_at DESC, id DESC
    LIMIT ?
  `).all(userId, MAX_CHATS_PER_USER);

  if (!chats.length) {
    return {
      text: 'Контекст последних 2 чатов: нет данных.',
      message_count: 0,
    };
  }

  let totalMessages = 0;
  const sections = chats.map((chat, index) => {
    const messages = db.prepare(`
      SELECT role, content
      FROM assistant_messages
      WHERE chat_id=?
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `).all(chat.id, MAX_CONTEXT_MESSAGES_PER_CHAT).reverse();

    totalMessages += messages.length;
    const label = Number(chat.id) === Number(activeChatId)
      ? 'Текущий чат'
      : (index === 0 ? 'Последний чат' : 'Предыдущий чат');
    const body = messages.length
      ? messages.map((message) => `${message.role === 'user' ? 'Пользователь' : 'Помощник'}: ${clipText(message.content, 180)}`).join(' | ')
      : 'нет данных';

    return `${label}: ${body}`;
  });

  return {
    text: `Контекст последних 2 чатов: ${sections.join(' || ')}`.slice(0, 2200),
    message_count: Math.min(totalMessages, MAX_CONTEXT_MESSAGES_TOTAL),
  };
}

module.exports = {
  MAX_CHATS_PER_USER,
  MAX_CONTEXT_MESSAGES_TOTAL,
  listChatsForUser,
  createChatForUser,
  resolveChatForUser,
  getChatMessagesForUser,
  saveAssistantExchange,
  buildChatMemoryContext,
  sanitizeMessageContent,
};
