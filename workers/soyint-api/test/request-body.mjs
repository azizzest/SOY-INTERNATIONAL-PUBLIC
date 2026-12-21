import test from 'node:test';
import assert from 'node:assert/strict';
import { readBoundedJson } from '../src/request-body.js';

test('bounded JSON parser accepts a small valid stream without Content-Length', async () => {
  const request = new Request('https://soyint.test/api/test', {
    method: 'POST',
    body: new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('{"ok":true}')); controller.close(); } }),
    duplex: 'half',
  });
  assert.deepEqual(await readBoundedJson(request, 32), { value: { ok: true }, tooLarge: false });
});

test('bounded JSON parser cancels an over-limit stream when Content-Length is absent', async () => {
  let canceled = false;
  const request = new Request('https://soyint.test/api/test', {
    method: 'POST',
    body: new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(9)); },
      cancel() { canceled = true; },
    }, { highWaterMark: 0 }),
    duplex: 'half',
  });
  assert.deepEqual(await readBoundedJson(request, 8), { value: null, tooLarge: true });
  assert.equal(canceled, true);
});

test('bounded JSON parser enforces actual stream bytes despite a false small Content-Length', async () => {
  let canceled = false;
  const request = new Request('https://soyint.test/api/test', {
    method: 'POST',
    headers: { 'Content-Length': '1' },
    body: new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(9)); },
      cancel() { canceled = true; },
    }, { highWaterMark: 0 }),
    duplex: 'half',
  });
  assert.deepEqual(await readBoundedJson(request, 8), { value: null, tooLarge: true });
  assert.equal(canceled, true);
});

test('bounded JSON parser rejects declared oversize before reading the stream', async () => {
  let pulled = false;
  const request = new Request('https://soyint.test/api/test', {
    method: 'POST',
    headers: { 'Content-Length': '1000' },
    body: new ReadableStream({ pull() { pulled = true; } }, { highWaterMark: 0 }),
    duplex: 'half',
  });
  assert.deepEqual(await readBoundedJson(request, 8), { value: null, tooLarge: true });
  assert.equal(pulled, false);
});
