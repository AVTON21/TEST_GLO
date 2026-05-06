const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer } = require('../server');

const PORT = 5061;
const BASE_URL = `http://127.0.0.1:${PORT}`;

async function waitForListening(server) {
  if (server.listening) return;
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
}

async function api(pathname, { token, method = 'GET', body } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(`${BASE_URL}${pathname}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
    }, (response) => {
      let raw = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { raw += chunk; });
      response.on('end', () => {
        let payload = {};
        try {
          payload = raw ? JSON.parse(raw) : {};
        } catch {
          payload = {};
        }

        resolve({ response, payload });
      });
    });

    request.on('error', reject);
    if (body) request.write(JSON.stringify(body));
    request.end();
  });
}

async function login(loginValue, password) {
  const { response, payload } = await api('/api/auth/login', {
    method: 'POST',
    body: { login: loginValue, password },
  });

  assert.equal(response.statusCode, 200, `Login should succeed for ${loginValue}`);
  assert.ok(payload.token, 'Login response should contain token');
  return payload;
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
  delete process.env.GIGACHAT_AUTH_KEY;

  const { server } = startServer(PORT);

  try {
    await waitForListening(server);
    const loginResult = await login('ivanov', '123456');

    await runCase('assistant requires auth', async () => {
      const { response, payload } = await api('/api/assistant/chat', {
        method: 'POST',
        body: { message: 'Привет' },
      });

      assert.equal(response.statusCode, 401);
      assert.equal(payload.error, 'Не авторизован');
    });

    await runCase('assistant rejects empty messages', async () => {
      const { response, payload } = await api('/api/assistant/chat', {
        token: loginResult.token,
        method: 'POST',
        body: { message: '   ' },
      });

      assert.equal(response.statusCode, 400);
      assert.equal(payload.error, 'Введите сообщение для помощника.');
    });

    await runCase('assistant rejects too long messages', async () => {
      const { response, payload } = await api('/api/assistant/chat', {
        token: loginResult.token,
        method: 'POST',
        body: { message: 'x'.repeat(2001) },
      });

      assert.equal(response.statusCode, 400);
      assert.equal(payload.error, 'Сообщение слишком длинное. Максимум 2000 символов.');
    });

    await runCase('assistant reports missing backend configuration', async () => {
      const { response, payload } = await api('/api/assistant/chat', {
        token: loginResult.token,
        method: 'POST',
        body: { message: 'Помоги с проектом' },
      });

      assert.equal(response.statusCode, 503);
      assert.equal(payload.error, 'Не настроен GIGACHAT_AUTH_KEY в backend/.env.');
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  if (process.exitCode) {
    throw new Error('Assistant API tests failed');
  }

  console.log('All assistant API tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
