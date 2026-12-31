import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiFetch } from '../../utils/api.js';

test('apiFetch times out with a clear retry message instead of hanging', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (url, options) =>
    new Promise((_, reject) => {
      options.signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  try {
    await assert.rejects(
      () => apiFetch('/api/auth/login', { method: 'POST', body: {}, timeoutMs: 20 }),
      (err) => err.code === 'TIMEOUT' && /taking too long/i.test(err.message)
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('apiFetch passes through success and API errors unchanged', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ user: { name: 'Demo' } }),
  });
  try {
    assert.deepEqual(await apiFetch('/api/auth/me'), { user: { name: 'Demo' } });
  } finally {
    globalThis.fetch = originalFetch;
  }

  globalThis.fetch = async () => ({
    ok: false,
    status: 401,
    json: async () => ({ error: 'Incorrect email or password.' }),
  });
  try {
    await assert.rejects(
      () => apiFetch('/api/auth/login', { method: 'POST', body: {} }),
      (err) => err.status === 401 && err.message === 'Incorrect email or password.'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
