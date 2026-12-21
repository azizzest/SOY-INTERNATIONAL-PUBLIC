import test from 'node:test';
import assert from 'node:assert/strict';
import { createUniversityService } from '../../../src/features/universities/service.ts';

const UNIVERSITY_ID = 'university-synthetic-1';
const SESSION = { ok: true, value: { authenticated: true, userId: 'synthetic-learner-a' } };
const UNAUTHENTICATED = { ok: true, value: { authenticated: false } };
const ok = (value) => ({ ok: true, value });
const record = {
  id: UNIVERSITY_ID,
  name: 'Synthetic University',
  country: 'Synthetic Country',
  programs: [{ id: 'program-1', name: 'Synthetic Program' }],
};

function setup(overrides = {}) {
  const calls = { search: [], favorites: 0, add: [], remove: [], inquiry: [] };
  let releaseInquiry;
  const port = {
    search: async (input) => { calls.search.push(input); return ok([record]); },
    listFavorites: async () => { calls.favorites += 1; return ok([]); },
    addFavorite: async (id) => { calls.add.push(id); return ok(undefined); },
    removeFavorite: async (id) => { calls.remove.push(id); return ok(undefined); },
    submitInquiry: async (input) => {
      calls.inquiry.push(input);
      if (overrides.deferInquiry) return new Promise((resolve) => { releaseInquiry = () => resolve(ok({ id: 'inquiry-synthetic-1' })); });
      return ok({ id: 'inquiry-synthetic-1' });
    },
    ...overrides.port,
  };
  const decoder = overrides.decoder ?? { decode: (rows) => rows.map((row) => ({ ...row, id: row.id })) };
  const getSession = overrides.getSession ?? (async () => SESSION);
  return { calls, port, service: createUniversityService(port, decoder, getSession), releaseInquiry: () => releaseInquiry?.() };
}

test('search trims and bounds filters before calling the shared port, then decodes results', async () => {
  const { calls, service } = setup();
  const result = await service.search({ query: '  biology  ', country: ' Example ', page: 2, pageSize: 25 });
  assert.equal(result.ok, true);
  assert.equal(result.value[0].name, 'Synthetic University');
  assert.deepEqual(calls.search, [{ query: 'biology', country: 'Example', page: 2, pageSize: 25 }]);
});

test('search rejects oversized input and invalid pagination without a network request', async () => {
  const { calls, service } = setup();
  assert.equal((await service.search({ query: 'x'.repeat(121) })).ok, false);
  assert.equal((await service.search({ page: 0 })).ok, false);
  assert.equal((await service.search({ pageSize: 51 })).ok, false);
  assert.equal(calls.search.length, 0);
});

test('malformed catalog data fails closed as a decode error', async () => {
  const { service } = setup({ decoder: { decode: () => { throw new TypeError('bad shape'); } } });
  const result = await service.search({});
  assert.deepEqual(result, { ok: false, error: { kind: 'decode', message: 'University results could not be read.' } });
});

test('favorites require an authenticated session and are server-backed', async () => {
  const anonymous = setup({ getSession: async () => UNAUTHENTICATED });
  assert.equal((await anonymous.service.listFavorites()).error.kind, 'unauthenticated');
  assert.equal((await anonymous.service.setFavorite(UNIVERSITY_ID, true)).error.kind, 'unauthenticated');
  assert.equal(anonymous.calls.favorites, 0);
  assert.equal(anonymous.calls.add.length, 0);

  const signedIn = setup();
  assert.deepEqual(await signedIn.service.listFavorites(), ok([]));
  assert.deepEqual(await signedIn.service.setFavorite(UNIVERSITY_ID, true), ok(undefined));
  assert.deepEqual(await signedIn.service.setFavorite(UNIVERSITY_ID, false), ok(undefined));
  assert.equal(signedIn.calls.favorites, 1);
  assert.deepEqual(signedIn.calls.add, [UNIVERSITY_ID]);
  assert.deepEqual(signedIn.calls.remove, [UNIVERSITY_ID]);
});

test('inquiry sends only the minimal allowlisted fields and trims message input', async () => {
  const { calls, service } = setup();
  const hostile = {
    universityId: UNIVERSITY_ID,
    programId: ' program-1 ',
    message: '  Please contact me about this program.  ',
    applicantId: 'attacker-selected-user',
    email: 'learner@example.invalid',
    payment: { card: '4111111111111111' },
    document: 'private/passport.pdf',
  };
  const result = await service.submitInquiry(hostile);
  assert.equal(result.ok, true);
  assert.deepEqual(calls.inquiry, [{ universityId: UNIVERSITY_ID, programId: 'program-1', message: 'Please contact me about this program.' }]);
});

test('inquiry validates length and does not submit when anonymous', async () => {
  const signedIn = setup();
  assert.equal((await signedIn.service.submitInquiry({ universityId: UNIVERSITY_ID, message: 'x'.repeat(501) })).ok, false);
  assert.equal(signedIn.calls.inquiry.length, 0);
  const anonymous = setup({ getSession: async () => UNAUTHENTICATED });
  assert.equal((await anonymous.service.submitInquiry({ universityId: UNIVERSITY_ID })).error.kind, 'unauthenticated');
  assert.equal(anonymous.calls.inquiry.length, 0);
});

test('concurrent duplicate inquiry submits are blocked while the first request is pending', async () => {
  const setupResult = setup({ deferInquiry: true });
  const input = { universityId: UNIVERSITY_ID, programId: 'program-1', message: 'Please follow up.' };
  const first = setupResult.service.submitInquiry(input);
  await new Promise((resolve) => setImmediate(resolve));
  const second = await setupResult.service.submitInquiry(input);
  assert.equal(second.ok, false);
  assert.equal(setupResult.calls.inquiry.length, 1);
  setupResult.releaseInquiry();
  assert.equal((await first).ok, true);
});
