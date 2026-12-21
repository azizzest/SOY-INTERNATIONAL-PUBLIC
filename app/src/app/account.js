// Optional learner API client. The static build has no API origin configured,
// so account actions remain disabled until a reviewed staging config is
// injected at runtime. No tokens or secrets are stored in this module.
import { buildGuestMigrationPayload } from './sync.js?v=p0-20261127-1';

function config() { return globalThis.__SOYINT_ACCOUNT_API__ || {}; }
export function accountApiAvailable() { const value = config(); return value.enabled === true && typeof value.origin === 'string' && /^https:\/\//.test(value.origin); }
function origin() { return String(config().origin || '').replace(/\/$/, ''); }
async function request(path, options = {}) {
  if (!accountApiAvailable()) throw new Error('account_api_unavailable');
  const response = await fetch(`${origin()}${path}`, { credentials: 'include', ...options, headers: { 'content-type': 'application/json', ...(options.headers || {}) } });
  return readResponse(response);
}
async function readResponse(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || 'account_request_failed'), { data, status: response.status });
  return data;
}
export function registerAccount(payload) { return request('/api/v1/auth/register', { method: 'POST', body: JSON.stringify(payload) }); }
export function loginAccount(email, password, rememberMe = false) { return request('/api/v1/auth/login', { method: 'POST', body: JSON.stringify({ email, password, rememberMe }) }); }
export function logoutAccount(csrf) { return request('/api/v1/auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': csrf } }); }
export function requestPasswordReset(email) { return request('/api/v1/auth/request-reset', { method: 'POST', body: JSON.stringify({ email }) }); }
export function verifyEmail(token) { return request('/api/v1/auth/verify', { method: 'POST', credentials: 'omit', body: JSON.stringify({ token }) }); }
export function resendVerification(email) { return request('/api/v1/auth/resend-verification', { method: 'POST', body: JSON.stringify({ email }) }); }
export function resetPassword(token, password, confirmation) { return request('/api/v1/auth/reset', { method: 'POST', body: JSON.stringify({ token, password, confirmation }) }); }
let accountRequest;
export function currentAccount() {
  const initial = globalThis.__SOYINT_INITIAL_SESSION__;
  delete globalThis.__SOYINT_INITIAL_SESSION__;
  accountRequest ||= (async () => {
    const response = await initial;
    // A consumed or skipped prefetch still needs a session check, for example
    // on a protected deep link or immediately after signing in.
    const account = initial === undefined
      ? await request('/api/v1/me', { method: 'GET', cache: 'no-store', signal: AbortSignal.timeout(8000) })
      : response ? await readResponse(response) : { user: null, onboarding: { required: false } };
    if (account.renewal_due) {
      await request('/api/v1/auth/renew', { method: 'POST', signal: AbortSignal.timeout(8000), headers: { 'X-CSRF-Token': account.csrf_token } })
        .catch(error => { if (error.status === 401) throw error; });
    }
    return account;
  })().finally(() => { accountRequest = undefined; });
  return accountRequest;
}
export function updateAccount(csrf, payload) { return request('/api/v1/me', { method: 'PUT', headers: { 'X-CSRF-Token': csrf }, body: JSON.stringify(payload) }); }
export function deleteAccount(csrf) { return request('/api/v1/account', { method: 'DELETE', headers: { 'X-CSRF-Token': csrf } }); }
export function syncGuestProgress(csrf, records = buildGuestMigrationPayload()) { return request('/api/v1/progress', { method: 'POST', headers: { 'X-CSRF-Token': csrf }, body: JSON.stringify({ records }) }); }
export function learningStreak() { return request('/api/v1/me/streak', { method: 'GET', cache: 'no-store' }); }
export function updateLearningTimezone(csrf, timezone) { return request('/api/v1/me/timezone', { method: 'PUT', headers: { 'X-CSRF-Token': csrf }, body: JSON.stringify({ timezone }) }); }
export function startReviewTest(level, csrf) { return request(`/api/v1/review-tests/${encodeURIComponent(level)}/start`, { method: 'POST', headers: { 'X-CSRF-Token': csrf }, body: '{}' }); }
export function submitReviewTest(level, csrf, attemptId, answers) { return request(`/api/v1/review-tests/${encodeURIComponent(level)}/submit`, { method: 'POST', headers: { 'X-CSRF-Token': csrf }, body: JSON.stringify({ attempt_id: attemptId, answers }) }); }
export function friendsMe() { return request('/api/v1/friends/me'); }
export function friendsList() { return request('/api/v1/friends'); }
export function findFriend(code) { return request(`/api/v1/friends/find?code=${encodeURIComponent(code)}`); }
export function friendStats(code) { return request(`/api/v1/friends/${encodeURIComponent(code)}/stats`); }
export function friendProfile(code) { return request(`/api/v1/friends/${encodeURIComponent(code)}/profile`); }
export function friendsWrite(csrf, path, payload = {}) { return request(`/api/v1/friends/${path}`, { method: 'POST', headers: { 'X-CSRF-Token': csrf }, body: JSON.stringify(payload) }); }
export function friendsPreferences(csrf, payload) { return request('/api/v1/friends/preferences', { method: 'PUT', headers: { 'X-CSRF-Token': csrf }, body: JSON.stringify(payload) }); }
export function telegramLinkStatus() { return request('/api/v1/telegram-link/status'); }
export function startTelegramLink(csrf, username) { return request('/api/v1/telegram-link/start', { method:'POST', headers:{'X-CSRF-Token':csrf}, body:JSON.stringify({username}) }); }
export function verifyTelegramLink(csrf, challengeId, code) { return request('/api/v1/telegram-link/verify', { method:'POST', headers:{'X-CSRF-Token':csrf}, body:JSON.stringify({challenge_id:challengeId,code}) }); }
export function unlinkTelegram(csrf) { return request('/api/v1/telegram-link/unlink', { method:'POST', headers:{'X-CSRF-Token':csrf}, body:'{}' }); }


export async function verifiedVocabularyProgress() {
  const { roadmap } = await request('/api/v1/me/roadmap', { method: 'GET', cache: 'no-store' });
  const levels = new Map();
  for (const item of roadmap.levels || []) {
    const level = Number(item.level);
    const vocabulary = item.certification?.requirements?.vocabulary_mastery;
    if (!Number.isInteger(level) || level < 1 || level > 4 || !vocabulary) continue;
    const total = Number(vocabulary.total);
    const completed = Number(vocabulary.completed);
    if (!Number.isInteger(total) || total < 0 || !Number.isInteger(completed) || completed < 0 || completed > total) continue;
    levels.set(String(level), { completed, total, percent: total ? Math.round(completed / total * 1000) / 10 : 0 });
  }
  if (levels.size !== 4) throw new Error('verified_vocabulary_progress_unavailable');
  const totals = [...levels.values()];
  const completed = totals.reduce((sum, item) => sum + item.completed, 0);
  const total = totals.reduce((sum, item) => sum + item.total, 0);
  return { levels, completed, total, percent: total ? Math.round(completed / total * 1000) / 10 : 0 };
}
