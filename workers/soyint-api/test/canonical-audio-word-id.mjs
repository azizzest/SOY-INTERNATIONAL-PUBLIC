import { PRIVATE_IDS } from '../src/release-private-data.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { CANONICAL_AUDIO_WORD_ID } from '../src/canonical-audio-word-id.js';

test('accepts exact canonical audio IDs without rewriting', () => {
  for (const id of ['WORD-000001', PRIVATE_IDS[0], 'BOOKVOC-0123456789abcdef01234567'])
    assert.equal(CANONICAL_AUDIO_WORD_ID.test(id), true);
  for (const id of ['BOOKVOC-0123456789abcdef0123456', 'BOOKVOC-0123456789ABCDEF01234567', '../WORD-000001'])
    assert.equal(CANONICAL_AUDIO_WORD_ID.test(id), false);
});
