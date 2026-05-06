const express = require('express');
const { authMiddleware } = require('../middleware');
const {
  requestAssistantReply,
  AssistantValidationError,
  AssistantConfigError,
  AssistantProviderError,
} = require('../services/gigachatService');
const {
  listChatsForUser,
  createChatForUser,
  getChatMessagesForUser,
  saveAssistantExchange,
  buildChatMemoryContext,
  resolveChatForUser,
} = require('../services/assistantMemoryService');
const { buildDiaryContext } = require('../services/diaryContextService');

const router = express.Router();

router.get('/chats', authMiddleware, (req, res) => {
  const chats = listChatsForUser(req.user.id);
  res.json({
    chats,
    active_chat_id: chats[0] ? chats[0].id : null,
  });
});

router.post('/chats', authMiddleware, (req, res) => {
  const chat = createChatForUser(req.user.id);
  res.status(201).json({
    chat,
    chats: listChatsForUser(req.user.id),
  });
});

router.get('/chats/:id', authMiddleware, (req, res) => {
  const payload = getChatMessagesForUser(req.user.id, req.params.id);
  if (!payload) {
    return res.status(404).json({ error: 'Чат не найден' });
  }

  res.json(payload);
});

router.post('/chat', authMiddleware, async (req, res) => {
  try {
    const resolvedChat = resolveChatForUser(req.user.id, req.body?.chatId);
    const diaryContext = buildDiaryContext(req.user, req.body?.message, {
      referenceDate: req.body?.referenceDate,
    });
    const memoryContext = buildChatMemoryContext(req.user.id, resolvedChat ? resolvedChat.id : null);
    const reply = await requestAssistantReply({
      message: req.body?.message,
      diaryContext: diaryContext.text,
      memoryContext: memoryContext.text,
    });
    const saved = saveAssistantExchange(
      req.user.id,
      resolvedChat ? resolvedChat.id : null,
      req.body?.message,
      reply
    );

    res.json({
      reply,
      chatId: saved.chat.id,
      chat: saved.chat,
      chats: saved.chats,
      messages: saved.messages,
      hasDiaryData: diaryContext.hasDiaryData,
    });
  } catch (error) {
    if (error instanceof AssistantValidationError) {
      return res.status(400).json({ error: error.message });
    }

    if (error instanceof AssistantConfigError) {
      return res.status(503).json({ error: error.message });
    }

    if (error instanceof AssistantProviderError) {
      return res.status(502).json({ error: 'Помощник временно недоступен. Попробуйте позже.' });
    }

    return res.status(500).json({ error: 'Не удалось обработать сообщение помощнику.' });
  }
});

module.exports = router;
