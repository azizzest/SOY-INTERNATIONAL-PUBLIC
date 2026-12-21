import { createHash, randomBytes } from 'node:crypto';

const sha256 = value => createHash('sha256').update(String(value)).digest('hex');

export function createSession(token, userId, csrf, expiresAt) {
  return { tokenHash: sha256(token), userId, csrf, expiresAt };
}

export function authenticate({ cookieToken, sessions, users, now }) {
  if (!cookieToken) return null;
  const digest = sha256(cookieToken);
  const session = sessions.find(item => item.tokenHash === digest && item.expiresAt > now);
  if (!session || !users.find(user => user.id === session.userId && user.active)) return null;
  return session;
}

export function authorizeRequest({ method, origin, site, csrf, session, allowedOrigins }) {
  if (origin && !allowedOrigins.includes(origin)) return false;
  if (['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) return !origin || allowedOrigins.includes(origin);
  return Boolean(session && origin && allowedOrigins.includes(origin) && site !== 'cross-site' && csrf === session.csrf);
}

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

export function buildSearchQuery(term) {
  return { sql: 'SELECT id, display_name FROM public_catalog WHERE display_name LIKE ? LIMIT ?', params: [`%${String(term)}%`, 20] };
}

export function getOwnedRecord(records, ownerId, recordId) {
  return records.find(record => record.id === recordId && record.ownerId === ownerId) ?? null;
}

export function privateResponseHeaders() {
  return { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' };
}

export function sessionCookie(token) {
  return `soyint_session=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

export function roleAllows(role, requiredRole) {
  const rank = { Viewer: 1, Editor: 2, Admin: 3, Founder: 4 };
  return Number.isInteger(rank[role]) && Number.isInteger(rank[requiredRole]) && rank[role] >= rank[requiredRole];
}

export function projectPublicCatalog(record) {
  const { id, name, city, country, publicCode } = record;
  return { id, name, city, country, publicCode };
}

export function FixedWindowLimiter(limit, windowSeconds) {
  this.limit = limit;
  this.windowSeconds = windowSeconds;
  this.windows = new Map();
}
FixedWindowLimiter.prototype.consume = function (key, now) {
  const windowStart = Math.floor(now / this.windowSeconds) * this.windowSeconds;
  const current = this.windows.get(key);
  const count = current?.windowStart === windowStart ? current.count + 1 : 1;
  this.windows.set(key, { windowStart, count });
  return count <= this.limit;
};

export function createAttempt({ id, ownerId, expiresAt, questions }) {
  return { id, ownerId, expiresAt, questions: structuredClone(questions), answers: {}, status: 'in_progress', score: null };
}

export function projectQuestions(attempt) {
  return attempt.questions.map(({ id, choices }) => ({ id, choices }));
}

export function saveAnswer(attempt, ownerId, questionId, choiceId, now) {
  if (attempt.ownerId !== ownerId) return { ok: false, error: 'not_found' };
  if (attempt.status !== 'in_progress' || attempt.expiresAt <= now) return { ok: false, error: 'attempt_unavailable' };
  if (!attempt.questions.some(question => question.id === questionId)) return { ok: false, error: 'question_unavailable' };
  if (Object.hasOwn(attempt.answers, questionId)) return { ok: false, error: 'answer_already_saved' };
  attempt.answers[questionId] = choiceId;
  return { ok: true };
}

export function submitAttempt(attempt, ownerId, now, _clientResult = {}) {
  if (attempt.ownerId !== ownerId) return { ok: false, error: 'not_found' };
  if (attempt.status === 'submitted') return { ok: true, replay: true, score: attempt.score };
  if (attempt.status !== 'in_progress' || attempt.expiresAt <= now) return { ok: false, error: 'attempt_unavailable' };
  if (attempt.questions.some(question => !Object.hasOwn(attempt.answers, question.id))) return { ok: false, error: 'assessment_incomplete' };
  const correct = attempt.questions.reduce((total, question) => total + Number(attempt.answers[question.id] === question.correctChoiceId), 0);
  attempt.score = { correct, total: attempt.questions.length, passed: correct / attempt.questions.length >= 0.5 };
  attempt.status = 'submitted';
  return { ok: true, replay: false, score: attempt.score };
}

export function issueCertificate(attempt, requesterId, certificates = []) {
  if (attempt.ownerId !== requesterId || attempt.status !== 'submitted' || !attempt.score?.passed) return null;
  const existing = certificates.find(cert => cert.attemptId === attempt.id);
  if (existing) return existing;
  const certificate = { id: `cert-${randomBytes(8).toString('hex')}`, ownerId: requesterId, attemptId: attempt.id, score: attempt.score.correct };
  certificates.push(certificate);
  return certificate;
}

export function acceptWebhook(updateId, seenIds) {
  if (seenIds.has(updateId)) return false;
  seenIds.add(updateId);
  return true;
}

export function trustedTelegramFileUrl(filePath) {
  if (typeof filePath !== 'string' || !/^[A-Za-z0-9_./-]{1,256}$/.test(filePath) || filePath.split('/').includes('..')) return null;
  return new URL(`/file/botSYNTHETIC/${filePath}`, 'https://api.telegram.org').toString();
}
