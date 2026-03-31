const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer } = require('../server');

const PORT = 5060;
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

    if (body) {
      request.write(JSON.stringify(body));
    }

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
  const { server } = startServer(PORT);

  try {
    await waitForListening(server);

    await runCase('student profile is loaded from DB instead of static JSON', async () => {
      const loginResult = await login('ivanov', '123456');
      const { response, payload } = await api('/api/profile', { token: loginResult.token });

      assert.equal(response.statusCode, 200);
      assert.equal(payload.full_name, 'Иванов Алексей Дмитриевич');
      assert.equal(payload.class_name, '11А');
      assert.equal(payload.role, 'student');
    });

    await runCase('student endpoints infer context without explicit query parameters', async () => {
      const loginResult = await login('ivanov', '123456');

      const schedule = await api('/api/schedule', { token: loginResult.token });
      const homework = await api('/api/homework', { token: loginResult.token });
      const grades = await api('/api/grades', { token: loginResult.token });

      assert.equal(schedule.response.statusCode, 200);
      assert.equal(homework.response.statusCode, 200);
      assert.equal(grades.response.statusCode, 200);
      assert.ok(Object.keys(schedule.payload).length > 0, 'Schedule should not be empty');
      assert.ok(Object.keys(homework.payload).length > 0, 'Homework should not be empty');
      assert.ok(Array.isArray(grades.payload) && grades.payload.length > 0, 'Grades should not be empty');
    });

    await runCase('student cannot edit teacher profile or final grades', async () => {
      const loginResult = await login('ivanov', '123456');

      const teacherUpdate = await api('/api/teachers/1', {
        token: loginResult.token,
        method: 'PUT',
        body: { full_name: 'Недопустимое изменение' },
      });
      const finalUpdate = await api('/api/grades/final', {
        token: loginResult.token,
        method: 'PUT',
        body: { student_id: 1, subject: 'Математика', period: 'Q1', grade: '5' },
      });

      assert.equal(teacherUpdate.response.statusCode, 403);
      assert.equal(finalUpdate.response.statusCode, 403);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  if (process.exitCode) {
    throw new Error('At least one API access test failed');
  }

  console.log('All API access tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
