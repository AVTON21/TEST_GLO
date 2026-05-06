(function () {
  const MAX_MESSAGE_LENGTH = 2000;
  const state = {
    chats: [],
    messages: [],
    activeChatId: null,
    sending: false,
    initialized: false,
  };

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function ensureToolbar() {
    const shell = document.querySelector('#page-assistant .assistant-shell');
    if (!shell || document.getElementById('assistantToolbar')) return;

    const toolbar = document.createElement('div');
    toolbar.id = 'assistantToolbar';
    toolbar.className = 'assistant-toolbar';
    toolbar.innerHTML = `
      <div id="assistantChats" class="assistant-chat-list"></div>
      <button class="btn btn-secondary btn-sm" id="assistantNewChatBtn" type="button">Новый чат</button>
    `;

    shell.insertBefore(toolbar, shell.firstChild);
  }

  function getElements() {
    ensureToolbar();
    return {
      root: document.getElementById('page-assistant'),
      chats: document.getElementById('assistantChats'),
      newChatButton: document.getElementById('assistantNewChatBtn'),
      history: document.getElementById('assistantHistory'),
      input: document.getElementById('assistantInput'),
      button: document.getElementById('assistantSendBtn'),
      error: document.getElementById('assistantError'),
      counter: document.getElementById('assistantCounter'),
    };
  }

  function setError(message) {
    const { error } = getElements();
    if (!error) return;

    if (!message) {
      error.style.display = 'none';
      error.textContent = '';
      return;
    }

    error.textContent = message;
    error.style.display = 'block';
  }

  function updateCounter(input, counter) {
    if (!input || !counter) return;
    counter.textContent = String(input.value.length);
  }

  function renderChats() {
    const { chats } = getElements();
    if (!chats) return;

    if (!state.chats.length) {
      chats.innerHTML = '<div class="assistant-counter">Сохранены только 2 последних чата.</div>';
      return;
    }

    chats.innerHTML = state.chats.map((chat) => `
      <button class="assistant-chat-tab${Number(chat.id) === Number(state.activeChatId) ? ' active' : ''}" type="button" data-chat-id="${chat.id}">
        <div class="assistant-chat-title">${escapeHtml(chat.title || 'Новый чат')}</div>
        <div class="assistant-chat-preview">${escapeHtml(chat.preview || 'Без сообщений')}</div>
      </button>
    `).join('');

    chats.querySelectorAll('[data-chat-id]').forEach((button) => {
      button.addEventListener('click', () => loadChat(button.getAttribute('data-chat-id')));
    });
  }

  function renderMessages() {
    const { history } = getElements();
    if (!history) return;

    if (!state.messages.length) {
      history.innerHTML = `
        <div class="assistant-empty">
          <div class="empty-icon">🤖</div>
          <p>Помощник использует данные дневника и помнит 2 последних чата.</p>
        </div>`;
      return;
    }

    history.innerHTML = state.messages.map((message) => `
      <div class="assistant-message ${message.role}">
        <div class="assistant-bubble">${escapeHtml(message.content)}</div>
      </div>
    `).join('');
    history.scrollTop = history.scrollHeight;
  }

  function setSending(isSending) {
    state.sending = isSending;
    const { button, input, newChatButton } = getElements();
    if (button) {
      button.disabled = isSending;
      button.textContent = isSending ? 'Отправка...' : 'Отправить';
    }
    if (input) input.disabled = isSending;
    if (newChatButton) newChatButton.disabled = isSending;
  }

  async function requestJson(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${localStorage.getItem('token') || ''}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || 'Помощник временно недоступен. Попробуйте позже.');
    }

    return payload;
  }

  async function loadChat(chatId) {
    const payload = await requestJson(`/api/assistant/chats/${chatId}`);
    state.activeChatId = payload.chat.id;
    state.messages = Array.isArray(payload.messages) ? payload.messages : [];
    renderChats();
    renderMessages();
  }

  async function loadChats() {
    const payload = await requestJson('/api/assistant/chats');
    state.chats = Array.isArray(payload.chats) ? payload.chats : [];
    state.activeChatId = payload.active_chat_id || (state.chats[0] ? state.chats[0].id : null);
    renderChats();

    if (state.activeChatId) {
      await loadChat(state.activeChatId);
    } else {
      state.messages = [];
      renderMessages();
    }
  }

  async function createChat() {
    const payload = await requestJson('/api/assistant/chats', { method: 'POST' });
    state.chats = Array.isArray(payload.chats) ? payload.chats : [];
    state.activeChatId = payload.chat.id;
    state.messages = [];
    renderChats();
    renderMessages();
    setError('');
    const { input } = getElements();
    if (input) input.focus();
  }

  async function sendMessage() {
    const { input } = getElements();
    if (!input || state.sending) return;

    const message = input.value.trim();
    if (!message) {
      setError('Введите сообщение для помощника.');
      return;
    }

    if (message.length > MAX_MESSAGE_LENGTH) {
      setError(`Сообщение слишком длинное. Максимум ${MAX_MESSAGE_LENGTH} символов.`);
      return;
    }

    const previousMessages = state.messages.slice();
    state.messages = [...state.messages, { role: 'user', content: message }];
    renderMessages();
    setError('');
    setSending(true);

    try {
      const payload = await requestJson('/api/assistant/chat', {
        method: 'POST',
        body: JSON.stringify({
          chatId: state.activeChatId,
          message,
        }),
      });

      state.activeChatId = payload.chatId;
      state.chats = Array.isArray(payload.chats) ? payload.chats : [];
      state.messages = Array.isArray(payload.messages) ? payload.messages : [];
      input.value = '';
      updateCounter(input, getElements().counter);
      renderChats();
      renderMessages();
      input.focus();
    } catch (error) {
      state.messages = previousMessages;
      renderMessages();
      setError(error.message || 'Помощник временно недоступен. Попробуйте позже.');
    } finally {
      setSending(false);
    }
  }

  function bind() {
    if (state.initialized) return;

    const { root, input, button, counter, newChatButton } = getElements();
    if (!root || !input || !button || !counter) return;

    state.initialized = true;
    updateCounter(input, counter);

    input.addEventListener('input', () => updateCounter(input, counter));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendMessage();
      }
    });
    button.addEventListener('click', sendMessage);
    if (newChatButton) newChatButton.addEventListener('click', createChat);

    loadChats().catch((error) => {
      setError(error.message || 'Не удалось загрузить чаты помощника.');
      renderMessages();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind, { once: true });
  } else {
    bind();
  }
})();
