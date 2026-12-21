import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, authenticate, authorizeRequest, escapeHtml, buildSearchQuery, getOwnedRecord, privateResponseHeaders, sessionCookie, roleAllows, projectPublicCatalog, FixedWindowLimiter, createAttempt, projectQuestions, saveAnswer, submitAttempt, issueCertificate, acceptWebhook, trustedTelegramFileUrl } from './controls.mjs';

const fixture = {
  approvedOrigins: ['https://chai.preview.example'],
  clock: { now: 100 }, users: [{id:'learner-a',active:true}],
  sessions: [
    {token:'synthetic-a',userId:'learner-a',csrf:'synthetic-csrf-a',expiresAt:200},
    {token:'synthetic-b',userId:'learner-b',csrf:'synthetic-csrf-b',expiresAt:200},
    {token:'synthetic-expired',userId:'learner-a',csrf:'synthetic-csrf-c',expiresAt:50}
  ],
  untrustedText: "<script>alert('synthetic')</script>&\"",
  privateRecords: [{id:'progress-a',ownerId:'learner-a',value:'synthetic-progress'}],
  assessment: {id:'attempt-a',ownerId:'learner-a',expiresAt:200,questions:[
    {id:'q1',choices:['choice-wrong','choice-correct'],correctChoiceId:'choice-correct'},
    {id:'q2',choices:['choice-2','choice-no'],correctChoiceId:'choice-2'}
  ]}
};
const origin = fixture.approvedOrigins[0];
const sessions = fixture.sessions.map(row => createSession(row.token, row.userId, row.csrf, row.expiresAt));

test('session tokens are represented by digests and active unexpired sessions authenticate', () => {
  const row = sessions[0];
  assert.notEqual(row.tokenHash, fixture.sessions[0].token);
  assert.equal(Object.hasOwn(row, 'token'), false);
  assert.equal(authenticate({ cookieToken: fixture.sessions[0].token, sessions, users: fixture.users, now: fixture.clock.now })?.userId, 'learner-a');
  assert.equal(authenticate({ cookieToken: fixture.sessions[2].token, sessions, users: fixture.users, now: fixture.clock.now }), null);
  assert.equal(authenticate({ cookieToken: fixture.sessions[0].token, sessions, users: [{ id: 'learner-a', active: false }], now: fixture.clock.now }), null);
  assert.equal(authenticate({ cookieToken: 'wrong-token', sessions, users: fixture.users, now: fixture.clock.now }), null);
});

test('session cookie protects the token from script access and cross-site sending defaults', () => {
  const cookie = sessionCookie('synthetic-token');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Path=\//);
});

test('role hierarchy denies privilege escalation', () => {
  assert.equal(roleAllows('Viewer', 'Viewer'), true);
  assert.equal(roleAllows('Editor', 'Admin'), false);
  assert.equal(roleAllows('Founder', 'Admin'), true);
  assert.equal(roleAllows('unknown', 'Viewer'), false);
});

test('mutations require an approved origin, same-site evidence, session, and matching CSRF token', () => {
  const session = sessions[0];
  const allowed = { method: 'POST', origin, site: 'same-origin', csrf: session.csrf, session, allowedOrigins: fixture.approvedOrigins };
  assert.equal(authorizeRequest(allowed), true);
  for (const bad of [
    { ...allowed, origin: 'null' },
    { ...allowed, origin: 'https://chai.preview.example.attacker.invalid' },
    { ...allowed, origin: 'https://chai.preview.example:444' },
    { ...allowed, site: 'cross-site' },
    { ...allowed, csrf: 'attacker-token' },
    { ...allowed, session: null }
  ]) assert.equal(authorizeRequest(bad), false);
});

test('untrusted HTML is encoded before insertion into an HTML context', () => {
  const escaped = escapeHtml(fixture.untrustedText);
  assert.equal(escaped.includes('<script>'), false);
  assert.equal(escaped, '&lt;script&gt;alert(&#39;synthetic&#39;)&lt;/script&gt;&amp;&quot;');
});

test('SQL search input stays in a bind parameter and query structure is fixed', () => {
  const payload = "%' OR 1=1 --";
  const query = buildSearchQuery(payload);
  assert.equal(query.sql.includes(payload), false);
  assert.deepEqual(query.params, [`%${payload}%`, 20]);
  assert.match(query.sql, /LIKE \? LIMIT \?$/);
});

test('object lookup is owner-scoped and does not disclose another learner record', () => {
  assert.equal(getOwnedRecord(fixture.privateRecords, 'learner-a', 'progress-a')?.value, 'synthetic-progress');
  assert.equal(getOwnedRecord(fixture.privateRecords, 'learner-b', 'progress-a'), null);
  assert.equal(getOwnedRecord(fixture.privateRecords, 'learner-b', 'application-a'), null);
});

test('private media response cannot be shared by a public cache', () => {
  const headers = privateResponseHeaders();
  assert.equal(headers['cache-control'], 'private, no-store');
  assert.equal(headers['x-content-type-options'], 'nosniff');
});

test('public catalog projection strips private partner commercial fields', () => {
  const row = { id: 'offer-1', name: 'Synthetic University', city: 'Test City', country: 'Testland', publicCode: 'SY-TEST', partnerCode: 'PRIVATE-COMMERCIAL-CODE', sourceWorkbook: 'internal.xlsx' };
  assert.deepEqual(projectPublicCatalog(row), { id: 'offer-1', name: 'Synthetic University', city: 'Test City', country: 'Testland', publicCode: 'SY-TEST' });
});

test('rate limiter rejects requests beyond the synthetic window limit', () => {
  const limiter = new FixedWindowLimiter(2, 60);
  assert.equal(limiter.consume('synthetic-ip', 120), true);
  assert.equal(limiter.consume('synthetic-ip', 121), true);
  assert.equal(limiter.consume('synthetic-ip', 122), false);
  assert.equal(limiter.consume('synthetic-ip', 180), true);
});

test('assessment projection omits answer keys and correct-choice identifiers', () => {
  const attempt = createAttempt(fixture.assessment);
  const projection = projectQuestions(attempt);
  assert.deepEqual(projection, [{ id: 'q1', choices: ['choice-wrong', 'choice-correct'] }, { id: 'q2', choices: ['choice-2', 'choice-no'] }]);
  assert.equal(JSON.stringify(projection).includes('correctChoiceId'), false);
});

test('answers are owner- and state-bound; duplicates and invalid question IDs are rejected', () => {
  const attempt = createAttempt(fixture.assessment);
  assert.deepEqual(saveAnswer(attempt, 'learner-b', 'q1', 'choice-correct', fixture.clock.now), { ok: false, error: 'not_found' });
  assert.deepEqual(saveAnswer(attempt, 'learner-a', 'not-a-question', 'choice-correct', fixture.clock.now), { ok: false, error: 'question_unavailable' });
  assert.equal(saveAnswer(attempt, 'learner-a', 'q1', 'choice-correct', fixture.clock.now).ok, true);
  assert.deepEqual(saveAnswer(attempt, 'learner-a', 'q1', 'choice-wrong', fixture.clock.now), { ok: false, error: 'answer_already_saved' });
});

test('server grading ignores client scores and submission replay is idempotent', () => {
  const attempt = createAttempt(fixture.assessment);
  saveAnswer(attempt, 'learner-a', 'q1', 'choice-correct', fixture.clock.now);
  saveAnswer(attempt, 'learner-a', 'q2', 'choice-wrong', fixture.clock.now);
  const first = submitAttempt(attempt, 'learner-a', fixture.clock.now, { score: 100, passed: true });
  assert.deepEqual(first.score, { correct: 1, total: 2, passed: true });
  const replay = submitAttempt(attempt, 'learner-a', fixture.clock.now, { score: 0, passed: false });
  assert.equal(replay.replay, true);
  assert.deepEqual(replay.score, first.score);
  assert.deepEqual(submitAttempt(attempt, 'learner-b', fixture.clock.now), { ok: false, error: 'not_found' });
});

test('expired attempts and incomplete submissions cannot generate a result', () => {
  const attempt = createAttempt({ ...fixture.assessment, expiresAt: 1 });
  assert.deepEqual(saveAnswer(attempt, 'learner-a', 'q1', 'choice-correct', fixture.clock.now), { ok: false, error: 'attempt_unavailable' });
  assert.deepEqual(submitAttempt(attempt, 'learner-a', fixture.clock.now), { ok: false, error: 'attempt_unavailable' });
  const incomplete = createAttempt(fixture.assessment);
  assert.deepEqual(submitAttempt(incomplete, 'learner-a', fixture.clock.now), { ok: false, error: 'assessment_incomplete' });
});

test('certificates require owner and passing submitted attempt and remain idempotent', () => {
  const attempt = createAttempt(fixture.assessment);
  saveAnswer(attempt, 'learner-a', 'q1', 'choice-correct', fixture.clock.now);
  saveAnswer(attempt, 'learner-a', 'q2', 'choice-2', fixture.clock.now);
  submitAttempt(attempt, 'learner-a', fixture.clock.now);
  const records = [];
  const issued = issueCertificate(attempt, 'learner-a', records);
  assert.ok(issued?.id);
  assert.equal(issueCertificate(attempt, 'learner-b', records), null);
  assert.equal(issueCertificate(attempt, 'learner-a', records).id, issued.id);
  assert.equal(records.length, 1);
});

test('pending or failed attempts cannot issue certificates', () => {
  const pending = createAttempt(fixture.assessment);
  assert.equal(issueCertificate(pending, 'learner-a'), null);
  const failed = { ...pending, status: 'submitted', score: { correct: 0, total: 2, passed: false } };
  assert.equal(issueCertificate(failed, 'learner-a'), null);
});

test('webhook update identifiers reject a repeated delivery', () => {
  const seen = new Set();
  assert.equal(acceptWebhook('synthetic-update-1', seen), true);
  assert.equal(acceptWebhook('synthetic-update-1', seen), false);
});

test('provider file paths cannot change the fixed Telegram host or escape its path', () => {
  const valid = trustedTelegramFileUrl('photos/file_1.jpg');
  assert.equal(new URL(valid).origin, 'https://api.telegram.org');
  assert.equal(trustedTelegramFileUrl('https://attacker.invalid/x'), null);
  assert.equal(trustedTelegramFileUrl('../secret'), null);
  assert.equal(trustedTelegramFileUrl('a/../../secret'), null);
});
