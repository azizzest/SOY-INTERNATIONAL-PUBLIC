import test from 'node:test';
import assert from 'node:assert/strict';
import { telegramLinkClaim, telegramLinkRoute } from '../src/telegram-link.js';
import { handleLearnerCourseApi } from '../src/courses.js';

const origin = 'https://soyint.test';
function streamRequest(path, method, maxBytes, contentLength, extraHeaders = {}) {
  let canceled = false;
  const headers = { 'content-type': 'application/json', ...extraHeaders };
  if (contentLength !== null) headers['Content-Length'] = contentLength;
  const request = new Request(`${origin}${path}`, {
    method,
    headers,
    body: new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(maxBytes + 1)); },
      cancel() { canceled = true; },
    }, { highWaterMark: 0 }),
    duplex: 'half',
  });
  return { request, wasCanceled: () => canceled };
}

test('Telegram start, verify, and internal claim cap streamed bytes with missing or understated lengths', async () => {
  const env = {
    WEB_ORIGIN: origin,
    TELEGRAM_LINKING_ENABLED: 'true',
    TELEGRAM_LINK_SECRET: 'bounded-telegram-secret',
    TELEGRAM_BOT_USERNAME: 'soyint_support_bot',
    DB: { prepare() { throw new Error('oversized body reached database'); } },
  };
  const current = { row: { id: 'synthetic-owner', csrf_token: 'csrf' } };
  for (const contentLength of [null, '1']) {
    for (const [path, route, method, status] of [
      ['/api/v1/telegram-link/start', telegramLinkRoute, 'POST', 413],
      ['/api/v1/telegram-link/verify', telegramLinkRoute, 'POST', 413],
      ['/internal/telegram-link/claim', telegramLinkClaim, 'POST', 400],
    ]) {
      const maxBytes = 2048;
      const streamed = streamRequest(path, method, maxBytes, contentLength, path.startsWith('/api/') ? { 'X-CSRF-Token': 'csrf' } : {});
      const url = new URL(streamed.request.url);
      const result = path.startsWith('/internal/')
        ? await route(streamed.request, env, url)
        : await route(streamed.request, env, current, url);
      assert.equal(result.status, status, `${path} Content-Length=${contentLength}`);
      assert.equal(streamed.wasCanceled(), true, `${path} Content-Length=${contentLength}`);
    }
  }
});

test('internal Telegram claim rejects cross-origin browser requests before reading their body', async () => {
  const env = { WEB_ORIGIN: origin, TELEGRAM_LINKING_ENABLED: 'true', TELEGRAM_LINK_SECRET: 'bounded-telegram-secret' };
  const streamed = streamRequest('/internal/telegram-link/claim', 'POST', 2048, null, { Origin: 'https://attacker.invalid', 'Sec-Fetch-Site': 'cross-site' });
  const request = streamed.request;
  const response = await telegramLinkClaim(request, env, new URL(request.url));
  assert.equal(response.status, 403);
  assert.equal(streamed.wasCanceled(), true);
});

test('legacy final-exam submit caps streamed JSON before loading an attempt', async () => {
  const queries = [];
  const db = {
    prepare(sql) {
      queries.push(sql);
      return { bind() { return { first: async () => ({ status: 'completed' }) }; } };
    },
    async batch() { return [{ results: [{ hit_count: 1 }] }, { results: [{ hit_count: 1 }] }]; },
  };
  const env = { DB: db, RATE_LIMIT_SECRET: 'bounded-course-secret' };
  const current = { row: { id: 'synthetic-owner', verified_at: 1, csrf_token: 'csrf', hsk_level: '2' } };
  for (const contentLength of [null, '1']) {
    const streamed = streamRequest('/api/v1/exams/2/submit', 'POST', 4096, contentLength, { 'X-CSRF-Token': 'csrf' });
    const response = await handleLearnerCourseApi(streamed.request, env, current, new URL(streamed.request.url));
    assert.equal(response.status, 413);
    assert.equal(streamed.wasCanceled(), true);
    assert.equal(queries.some(sql => sql.includes('FROM final_exam_attempts')), false);
  }
});
