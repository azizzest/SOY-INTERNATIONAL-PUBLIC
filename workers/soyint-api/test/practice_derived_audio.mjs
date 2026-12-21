import assert from 'node:assert/strict';
import test from 'node:test';
import { DERIVED_PINS, DERIVED_MANIFEST_SHA256 } from '../src/practice-derived-pins.js';
import { derivedKey, derivedRowValid, validDerivedWav, importDerivedAudio, handleDerivedCharacter, serveDerivedAudio } from '../src/practice-derived-audio.js';
import { gradedAssessmentAudioIsValid } from '../src/audio-manifest.js';

function wav() {
  const bytes = new Uint8Array(48), view = new DataView(bytes.buffer);
  const tag = (offset, value) => bytes.set(new TextEncoder().encode(value), offset);
  tag(0, 'RIFF'); view.setUint32(4, 40, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 24000, true); view.setUint32(28, 48000, true); view.setUint16(32, 2, true);
  view.setUint16(34, 16, true); tag(36, 'data'); view.setUint32(40, 4, true);
  return bytes;
}
function row(pin) {
  return { asset_id: pin.asset_id, level: pin.level, word_id: pin.word_id, character_codepoint: pin.character_codepoint,
    storage_key: derivedKey(pin), content_sha256: pin.sha256, byte_length: pin.bytes,
    source_sha256: pin.source_sha256, manifest_sha256: DERIVED_MANIFEST_SHA256 };
}
test('only pinned PCM format and exact pinned rows are recognized', () => {
  assert.equal(DERIVED_PINS.length, 9);
  assert.equal(validDerivedWav(wav()), true);
  const corrupt = wav(); corrupt[22] = 2;
  assert.equal(validDerivedWav(corrupt), false);
  for (const pin of DERIVED_PINS) {
    const value = row(pin);
    assert.equal(derivedRowValid(value), true);
    assert.equal(derivedRowValid({ ...value, content_sha256: '0'.repeat(64) }), false);
    assert.equal(gradedAssessmentAudioIsValid(value, pin.level, pin.word_id), false);
  }
});
test('import requires the narrow flag and existing infrastructure token', async () => {
  const request = () => new Request('https://example.test/import', { method: 'PUT', headers: { 'content-type': 'audio/wav' }, body: wav() });
  assert.equal((await importDerivedAudio(request(), {}, DERIVED_PINS[0].asset_id)).status, 404);
  assert.equal((await importDerivedAudio(request(), { AUDIO_PRACTICE_DERIVED_IMPORT_ENABLED: 'true',
    AUDIO_PRACTICE_EXPANSION_IMPORT_TOKEN: 'x'.repeat(32) }, DERIVED_PINS[0].asset_id)).status, 401);
  const authorized = new Request('https://example.test/import', { method: 'PUT',
    headers: { 'content-type': 'audio/wav', authorization: 'Bearer ' + 'x'.repeat(32) }, body: wav() });
  assert.equal((await importDerivedAudio(authorized, { AUDIO_PRACTICE_DERIVED_IMPORT_ENABLED: 'true',
    AUDIO_PRACTICE_EXPANSION_IMPORT_TOKEN: 'x'.repeat(32), DB: {}, AUDIO: {} }, DERIVED_PINS[0].asset_id)).status, 422);
});
test('character playback requires verified session and both practice gates', async () => {
  const pin = DERIVED_PINS.find(p => p.character_codepoint);
  const url = new URL('https://example.test/api/v1/slm/derived-character-audio/' + pin.asset_id);
  const response = await handleDerivedCharacter(new Request(url), { AUDIO_PRACTICE_PLAYBACK_ENABLED: 'true',
    AUDIO_PRACTICE_DERIVED_PLAYBACK_ENABLED: 'true' }, { row: {} }, url);
  assert.equal(response.status, 404);
});
test('stream rejects mismatched private object metadata', async () => {
  const pin = DERIVED_PINS[0], value = row(pin);
  const bucket = { async get() { return { size: pin.bytes, customMetadata: { sha256: '0'.repeat(64) } }; } };
  assert.equal(await serveDerivedAudio(new Request('https://example.test/audio'), bucket, value), null);
});
