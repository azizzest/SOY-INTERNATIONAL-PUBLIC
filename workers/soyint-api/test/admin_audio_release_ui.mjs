import test from 'node:test';
import assert from 'node:assert/strict';
import { BATCH_SHA, RECEIPT_SHA, findAudioFile, runPracticeRelease } from '../../../admin-site/src/audio-release.js';

test('audio file matching rejects traversal, ambiguity and unrelated files', () => {
  const f = { webkitRelativePath: 'audio/shard/a.mp3' };
  assert.equal(findAudioFile([f], 'audio/shard/a.mp3'), f);
  assert.equal(findAudioFile([f, f], 'audio/shard/a.mp3'), null);
  assert.equal(findAudioFile([f], 'audio/../a.mp3'), null);
  assert.equal(findAudioFile([f], 'audio/shard/b.mp3'), null);
});

test('release follows the protected API sequence and respects rate limiting', async () => {
  const calls = [], sleeps = [], entries = [{ level: 1, word_id: 'WORD-000001', media_type: 'audio/mpeg' }];
  let limited = false;
  const request = async (path, options) => {
    calls.push([path, options]);
    if (!limited) { limited = true; return new Response('{}', { status: 429 }); }
    return Response.json({ ready_to_register: true });
  };
  await runPracticeRelease({ batchText: '{}', entries, files: ['file'], request,
    progress: () => {}, sleep: async ms => sleeps.push(ms) });
  assert.deepEqual(sleeps, [901000]);
  assert.equal(calls.length, 5);
  assert.equal(JSON.parse(calls[1][1].body).r2_upload_receipt_sha256, RECEIPT_SHA);
  assert.equal(JSON.parse(calls[2][1].body).confirmation, 'REGISTER AUDIO MANIFEST ' + BATCH_SHA);
  assert.equal(calls[3][1].method, 'PUT');
  assert.equal(calls[4][0], '/api/v1/admin/audio/manifests/practice-batches/' + BATCH_SHA + '/publish');
});

test('a conflicting dry run stops before registration', async () => {
  let calls = 0;
  await assert.rejects(runPracticeRelease({ batchText: '{}', entries: [], files: [],
    request: async () => { calls++; return Response.json({ ready_to_register: false }); }, progress: () => {} }));
  assert.equal(calls, 1);
});
