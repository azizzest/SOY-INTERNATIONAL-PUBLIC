import test from 'node:test';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { registrationPayload, validateRegistration, accountAreaForPath, readPreferences, writePreferences, friendlyAuthFailure, canUseEmailDelivery } from '../../../src/features/account/model.ts';

const valid = { email: 'learner@example.test', password: randomBytes(18).toString('base64url'), ageConfirmed: true, termsAccepted: true, privacyAcknowledged: true, termsVersion: 'terms-test-v1', privacyVersion: 'privacy-test-v1' };
test('registration requires 18+ declaration, consents, legal versions and 12-character password', () => {
  assert.deepEqual(validateRegistration(valid), []);
  const bad = validateRegistration({ ...valid, password: 'short', ageConfirmed: false, termsAccepted: false, privacyAcknowledged: false, termsVersion: '', privacyVersion: '' });
  assert.deepEqual(bad, ['password_too_short', 'age_required', 'terms_required', 'privacy_required', 'legal_version_missing']);
});
test('registration payload carries only explicit consent and supplied legal versions', () => {
  const out = registrationPayload({ ...valid, email: ' learner@example.test ', displayName: ' Mei ' });
  assert.equal(out.ok, true);
  assert.deepEqual(out.value, { email: 'learner@example.test', password: valid.password, displayName: 'Mei', ageConfirmed: true, termsAccepted: true, privacyAcknowledged: true, termsVersion: valid.termsVersion, privacyVersion: valid.privacyVersion });
  assert.equal(registrationPayload({ ...valid, ageConfirmed: false }).ok, false);
});
test('account controls and general preferences remain separate route areas', () => {
  assert.equal(accountAreaForPath('/account/security'), 'account');
  assert.equal(accountAreaForPath('/settings/theme'), 'preferences');
});
test('preferences persist only locale and theme and reject corrupt values', () => {
  let saved;
  const storage = { setItem: (_key, value) => { saved = value; }, getItem: () => saved };
  writePreferences(storage, { locale: 'tg', theme: 'dark' });
  assert.deepEqual(readPreferences(storage), { locale: 'tg', theme: 'dark' });
  saved = '{bad';
  assert.deepEqual(readPreferences(storage), { locale: 'en', theme: 'system' });
});
test('public auth failure copy does not disclose account existence', () => {
  assert.match(friendlyAuthFailure(), /could not complete/i);
  assert.doesNotMatch(friendlyAuthFailure(), /not found|does not exist/i);
});

test('email-producing account actions stay gated until approved CHAI mail is configured', () => {
  assert.equal(canUseEmailDelivery(undefined), false);
  assert.equal(canUseEmailDelivery('disabled'), false);
  assert.equal(canUseEmailDelivery('approved-chai'), true);
});
