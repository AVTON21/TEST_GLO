const crypto = require('node:crypto');
const https = require('node:https');

const GIGACHAT_AUTH_URL = 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth';
const GIGACHAT_CHAT_URL = 'https://gigachat.devices.sberbank.ru/api/v1/chat/completions';
const DEFAULT_GIGACHAT_MODEL = 'GigaChat';
const SYSTEM_PROMPT = 'Ты школьный помощник внутри приложения. Используй данные из дневника пользователя: имя, класс, домашние задания, расписание, оценки, успеваемость, ближайшие мероприятия, задачи и заметки. Сначала учитывай информацию на сегодня, потом на завтра, потом на неделю. Учитывай последние 2 чата пользователя как краткий контекст. Не выдумывай данные. Если в дневнике нет информации, честно скажи, что данных нет. Помогай расставлять приоритеты и составляй короткие учебные планы. Отвечай кратко, понятно и по делу. Не пиши длинные вступления. Не повторяй вопрос пользователя. Если можно ответить списком - отвечай списком. Максимум 5-7 коротких пунктов.';
const MAX_MESSAGE_LENGTH = 2000;
const MAX_HISTORY_MESSAGES = 6;
const MAX_HISTORY_MESSAGE_LENGTH = 1000;

class AssistantValidationError extends Error {}
class AssistantConfigError extends Error {}
class AssistantProviderError extends Error {}

let cachedToken = null;
let cachedTokenExpiresAt = 0;

function getConfiguredAuthKey() {
  const authKey = String(process.env.GIGACHAT_AUTH_KEY || '').trim();
  if (!authKey || authKey === 'PASTE_YOUR_GIGACHAT_AUTH_KEY_HERE') {
    throw new AssistantConfigError('Не настроен GIGACHAT_AUTH_KEY в backend/.env.');
  }

  return authKey;
}

function shouldAllowSelfSigned() {
  return String(process.env.GIGACHAT_TLS_INSECURE || '').trim().toLowerCase() === 'true';
}

function normalizeAuthHeader(authKey) {
  const normalized = String(authKey || '').trim();
  if (!normalized) return '';
  if (/^(Basic|Bearer)\s+/i.test(normalized)) return normalized;
  return `Basic ${normalized}`;
}

function clipText(value, maxLength) {
  return String(value || '').trim().slice(0, maxLength);
}

function normalizeHistory(history) {
  if (!Array.isArray(history)) return [];

  return history
    .filter((entry) => entry && ['user', 'assistant'].includes(entry.role))
    .map((entry) => ({
      role: entry.role,
      content: clipText(entry.content, MAX_HISTORY_MESSAGE_LENGTH),
    }))
    .filter((entry) => entry.content)
    .slice(-MAX_HISTORY_MESSAGES);
}

function getTokenExpiry(payload) {
  const fallback = Date.now() + 25 * 60 * 1000;

  if (!payload || !payload.expires_at) return fallback;

  const raw = Number(payload.expires_at);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return raw > 1_000_000_000_000 ? raw : raw * 1000;
}

async function safeJson(response) {
  const text = typeof response.text === 'function' ? await response.text() : String(response.body || '');
  if (!text) return {};

  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

function getResponseText(response) {
  if (!response) return '';
  if (typeof response.body === 'string') return response.body;
  return '';
}

function requestJson(url, { method = 'GET', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const request = https.request(url, {
      method,
      headers,
      rejectUnauthorized: !shouldAllowSelfSigned(),
    }, (response) => {
      let raw = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { raw += chunk; });
      response.on('end', () => {
        resolve({
          ok: response.statusCode >= 200 && response.statusCode < 300,
          status: response.statusCode || 0,
          body: raw,
        });
      });
    });

    request.on('error', (error) => reject(error));
    if (body) request.write(body);
    request.end();
  });
}

function toProviderError(error, fallbackMessage) {
  if (error && error.code === 'SELF_SIGNED_CERT_IN_CHAIN') {
    return new AssistantProviderError('TLS-сертификат GigaChat не доверен Node.js. Добавьте GIGACHAT_TLS_INSECURE=true в backend/.env или настройте доверенный сертификат.');
  }

  return new AssistantProviderError(fallbackMessage);
}

async function requestAccessToken() {
  const authKey = getConfiguredAuthKey();
  const scope = String(process.env.GIGACHAT_SCOPE || 'GIGACHAT_API_PERS').trim();
  const body = new URLSearchParams({ scope }).toString();

  let response;
  try {
    response = await requestJson(GIGACHAT_AUTH_URL, {
      method: 'POST',
      headers: {
        Authorization: normalizeAuthHeader(authKey),
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        RqUID: crypto.randomUUID(),
        'Content-Length': Buffer.byteLength(body),
      },
      body,
    });
  } catch (error) {
    throw toProviderError(error, 'Не удалось авторизовать помощника.');
  }

  const payload = await safeJson(response);
  if (!response.ok || !payload.access_token) {
    throw new AssistantProviderError('Не удалось авторизовать помощника.');
  }

  cachedToken = payload.access_token;
  cachedTokenExpiresAt = getTokenExpiry(payload);
  return cachedToken;
}

async function getAccessToken() {
  if (cachedToken && Date.now() + 60_000 < cachedTokenExpiresAt) {
    return cachedToken;
  }

  return requestAccessToken();
}

function validateMessage(message) {
  const text = String(message || '').trim();
  if (!text) {
    throw new AssistantValidationError('Введите сообщение для помощника.');
  }

  if (text.length > MAX_MESSAGE_LENGTH) {
    throw new AssistantValidationError(`Сообщение слишком длинное. Максимум ${MAX_MESSAGE_LENGTH} символов.`);
  }

  return text;
}

async function requestAssistantReply({ message, diaryContext, memoryContext }) {
  const userMessage = validateMessage(message);
  const configuredModel = String(process.env.GIGACHAT_MODEL || '').trim();
  const combinedSystemPrompt = [
    SYSTEM_PROMPT,
    diaryContext ? clipText(diaryContext, 4200) : '',
    memoryContext ? clipText(memoryContext, 2200) : '',
  ].filter(Boolean).join('\n\n');
  const buildRequestBody = (model) => ({
    model: model || DEFAULT_GIGACHAT_MODEL,
    messages: [
      { role: 'system', content: combinedSystemPrompt },
      { role: 'user', content: userMessage },
    ],
    temperature: 0.2,
    max_tokens: 400,
    top_p: 0.8,
  });

  const doChatRequest = async (token, model) => {
    const body = JSON.stringify(buildRequestBody(model));
    try {
      return await requestJson(GIGACHAT_CHAT_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
        body,
      });
    } catch (error) {
      throw toProviderError(error, 'Не удалось получить ответ помощника.');
    }
  };

  const token = await getAccessToken();
  let response = await doChatRequest(token, configuredModel || DEFAULT_GIGACHAT_MODEL);
  if (response.status === 401) {
    cachedToken = null;
    cachedTokenExpiresAt = 0;
    response = await doChatRequest(await getAccessToken(), configuredModel || DEFAULT_GIGACHAT_MODEL);
  }

  if (configuredModel && response.status === 404 && /No such model/i.test(getResponseText(response))) {
    response = await doChatRequest(await getAccessToken(), DEFAULT_GIGACHAT_MODEL);
  }

  const payload = await safeJson(response);
  const content = payload?.choices?.[0]?.message?.content;

  if (!response.ok || !String(content || '').trim()) {
    throw new AssistantProviderError('Не удалось получить ответ помощника.');
  }

  return String(content).trim();
}

module.exports = {
  requestAssistantReply,
  AssistantValidationError,
  AssistantConfigError,
  AssistantProviderError,
  MAX_HISTORY_MESSAGES,
  MAX_MESSAGE_LENGTH,
};
