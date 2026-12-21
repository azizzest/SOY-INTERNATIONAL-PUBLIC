import { PRIVATE_PINS } from './release-private-data.js';
import { handleListeningPracticeImport } from './listening-practice-import.js';
import { practiceExpansionTokenValid } from './practice-expansion-import.js';
import { importDerivedAudio } from './practice-derived-audio.js';
import { readBoundedJson } from './request-body.js';
import { handleAudioManifestAdmin } from './admin-audio-manifest.js';

const SESSION_TTL = 8 * 60 * 60;
const PASSWORD_ITERATIONS = 100000;
const encoder = new TextEncoder();
const ROLES = Object.freeze({ Viewer: 1, Editor: 2, Admin: 3, Founder: 4 });
const SOCIAL_HOSTS = Object.freeze({
  instagram: ['instagram.com'], telegram: ['t.me'], tiktok: ['tiktok.com'],
  youtube: ['youtube.com', 'youtu.be'], linkedin: ['linkedin.com'], facebook: ['facebook.com', 'fb.com'],
  support_bot: ['t.me']
});
const UNIVERSITY_RECOVERY_SOURCE_WORKBOOK_SHA256 = PRIVATE_PINS[25];
const UNIVERSITY_RECOVERY_SOURCE_MAPPING_SHA256 = PRIVATE_PINS[26];
const UNIVERSITY_RECOVERY_V2_MAX_RECORDS = 25;
// D1 batches are atomic. Defer global visibility scoring until the final
// statement so a multi-field import performs one catalogue-wide refresh.
async function universityWriteBatch(env, statements) {
  const results=await env.DB.batch([
    env.DB.prepare('UPDATE university_completeness_refresh SET suspended=1 WHERE id=1'),
    ...statements,
    env.DB.prepare('UPDATE university_completeness_refresh SET suspended=0,revision=revision+1 WHERE id=1')
  ]);
  return results.slice(1,-1);
}
const SUPPLIER_FACT_KEYS = new Set(['location_terms','program_type','teaching_languages','intake_terms','start_date','duration_terms','duration_value','duration_unit','application_deadline_terms','application_deadline','tuition_terms','accommodation_terms','mandatory_fees_terms','scholarship_terms','other_costs_terms','requirements_terms','age_terms']);
const SOURCE_PROVENANCE_KEYS = new Set(['schema','source_record_id','source_docx_sha256','source_docx_sha256_status','source_workbook_sha256','source_workbook_sha256_status','source_row','source_row_semantics','source_row_verification','source_cell_range','source_cell_range_verification','source_to_soy_mapping_sha256','source_to_soy_mapping_sha256_status','field_sources','identity_evidence']);
const SOURCE_PROVENANCE_V2_KEYS = new Set([...SOURCE_PROVENANCE_KEYS, 'source_workbook_worksheet']);
const SOURCE_PROVENANCE_FIELDS = new Set(['program_name','location_terms','program_type','teaching_languages','intake_terms','start_date','duration_terms','application_deadline_terms','tuition_terms','accommodation_terms','mandatory_fees_terms','scholarship_terms','other_costs_terms','requirements_terms','age_terms']);
const SUPPLIER_TRANSLATION_FIELDS = new Set(['program_name','location_terms','program_type','teaching_languages','intake_terms','start_date','duration_terms','application_deadline_terms','tuition_terms','accommodation_terms','mandatory_fees_terms','scholarship_terms','other_costs_terms','requirements_terms','age_terms']);
function validSupplierTranslations(value) {
  if (value === undefined) return true;
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(field => !SUPPLIER_TRANSLATION_FIELDS.has(field))) return false;
  let total = 0;
  for (const entries of Object.values(value)) {
    if (!Array.isArray(entries) || entries.length > 100) return false;
    total += entries.length;
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).some(key => !['en','ru','tj','translation_status','source_status','source_page'].includes(key)) || entry.translation_status !== 'machine_translation_unreviewed') return false;
      if (['en','ru','tj'].some(locale => entry[locale] !== null && (typeof entry[locale] !== 'string' || entry[locale].length > 2400))) return false;
      if (!['en','ru','tj'].some(locale => typeof entry[locale] === 'string' && entry[locale].trim())) return false;
      if (entry.source_status !== null && (typeof entry.source_status !== 'string' || entry.source_status.length > 100)) return false;
      if (entry.source_page !== null && (!Number.isInteger(entry.source_page) || entry.source_page < 1 || entry.source_page > 200)) return false;
    }
  }
  return total <= 500;
}
function validSupplierRecoveryReport(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report) || report.schema !== 'soy_supplier_reported_v1' || report.verification_status !== 'unverified' || report.source_label !== 'Supplier-reported offer document') return false;
  if (Object.keys(report).some(key => !['schema','verification_status','source_label','facts','prices','title','translations'].includes(key))) return false;
  if (!report.facts || typeof report.facts !== 'object' || Array.isArray(report.facts) || Object.keys(report.facts).some(key => !SUPPLIER_FACT_KEYS.has(key))) return false;
  for (const [key,value] of Object.entries(report.facts)) {
    if (key === 'teaching_languages') { if (!Array.isArray(value) || value.length > 30 || value.some(item => typeof item !== 'string' || item.length > 100)) return false; }
    else if (key === 'duration_value') { if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) return false; }
    else if (typeof value !== 'string' || value.length > 2400) return false;
  }
  if (!Array.isArray(report.prices) || report.prices.length > 20 || report.prices.some(price => !price || typeof price !== 'object' || Object.keys(price).some(key => !['component','amount','currency','basis','annual_tuition_cny','source_page','verification_status'].includes(key)) || !['tuition','accommodation','other_fees'].includes(price.component) || typeof price.amount !== 'number' || !Number.isFinite(price.amount) || price.amount < 0 || !/^[A-Z]{3}$/.test(price.currency) || typeof price.basis !== 'string' || price.basis.length > 80 || price.verification_status !== 'unverified' || price.annual_tuition_cny !== supplierAnnualComparable(price.component, price.amount, price.basis) || price.source_page !== null && (!Number.isInteger(price.source_page) || price.source_page < 1 || price.source_page > 200))) return false;
  if (report.title !== null) {
    const title = report.title;
    if (!title || typeof title !== 'object' || Object.keys(title).some(key => !['source_title','source_page','translation_drafts'].includes(key)) || typeof title.source_title !== 'string' || title.source_title.length > 240 || title.source_page !== null && (!Number.isInteger(title.source_page) || title.source_page < 1 || title.source_page > 200) || !title.translation_drafts || Object.keys(title.translation_drafts).some(key => !['en','ru','tj','verification_status'].includes(key)) || title.translation_drafts.verification_status !== 'machine_translation_unreviewed' || ['en','ru','tj'].some(locale => title.translation_drafts[locale] !== null && (typeof title.translation_drafts[locale] !== 'string' || title.translation_drafts[locale].length > 240))) return false;
  }
  return validSupplierTranslations(report.translations);
}
function stableCanonicalJson(value, depth = 0) {
  if (depth > 16) throw new TypeError('payload_too_deep');
  if (Array.isArray(value)) return `[${value.map(item => stableCanonicalJson(item, depth + 1)).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableCanonicalJson(value[key], depth + 1)}`).join(',')}}`;
  return JSON.stringify(value);
}
function supplierAnnualComparable(component, amount, basis) {
  if (component !== 'tuition') return null;
  const normalized = String(basis || '').trim().toLowerCase();
  const factor = /semester|学期/.test(normalized) ? 2
      : /month|monthly|每月/.test(normalized) ? 12 : null;
  const annualFactor = factor ?? (/year|annual|academic|学年|每年/.test(normalized) ? 1 : null);
  return annualFactor === null ? null : Math.round(Number(amount) * annualFactor * 100) / 100;
}
async function sha256Hex(value) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
  return [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
function spreadsheetColumnIndex(value) {
  return [...String(value)].reduce((result, char) => result * 26 + char.charCodeAt(0) - 64, 0);
}
function workbookCellRangeWithinRow(range, rowRange, row) {
  const parse = value => {
    const parts = String(value || '').match(/^([A-Z]{1,3})(\d+)(?::([A-Z]{1,3})(\d+))?$/);
    if (!parts) return null;
    const startRow = Number(parts[2]), endRow = Number(parts[4] || parts[2]);
    return { startColumn: spreadsheetColumnIndex(parts[1]), endColumn: spreadsheetColumnIndex(parts[3] || parts[1]), startRow, endRow };
  };
  const fields = parse(range), fullRow = parse(rowRange);
  return Boolean(fields && fullRow && fields.startRow === row && fields.endRow === row &&
    fullRow.startRow === row && fullRow.endRow === row && fields.startColumn >= fullRow.startColumn && fields.endColumn <= fullRow.endColumn);
}
function validPrivateSourceProvenance(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const isV2 = value.schema === 'soy_catalogue_source_provenance_v2';
  const allowedTopLevel = isV2 ? SOURCE_PROVENANCE_V2_KEYS : SOURCE_PROVENANCE_KEYS;
  if (Object.keys(value).some(key => !allowedTopLevel.has(key)) || (!isV2 && value.schema !== 'soy_catalogue_source_provenance_v1')) return false;
  if (typeof value.source_record_id !== 'string' || value.source_record_id.length < 1 || value.source_record_id.length > 100) return false;
  if (!/^[a-f0-9]{64}$/.test(value.source_docx_sha256 || '') || typeof value.source_docx_sha256_status !== 'string' || value.source_docx_sha256_status.length > 100) return false;
  if (value.source_workbook_sha256 !== null && !/^[a-f0-9]{64}$/.test(value.source_workbook_sha256 || '') || typeof value.source_workbook_sha256_status !== 'string' || value.source_workbook_sha256_status.length > 120) return false;
  if (value.source_row !== null && (!Number.isInteger(value.source_row) || value.source_row < 1 || value.source_row > 10000)) return false;
  if (isV2 && (typeof value.source_workbook_worksheet !== 'string' || !/^[A-Za-z0-9 _-]{1,80}$/.test(value.source_workbook_worksheet) || !/^[a-f0-9]{64}$/.test(value.source_workbook_sha256 || '') || !Number.isInteger(value.source_row))) return false;
  for (const key of ['source_row_semantics','source_row_verification','source_cell_range','source_cell_range_verification','source_to_soy_mapping_sha256_status']) {
    if (value[key] !== null && (typeof value[key] !== 'string' || value[key].length > 240)) return false;
  }
  if (!/^[a-f0-9]{64}$/.test(value.source_to_soy_mapping_sha256 || '') || !value.field_sources || typeof value.field_sources !== 'object' || Array.isArray(value.field_sources)) return false;
  for (const [field, refs] of Object.entries(value.field_sources)) {
    if (!SOURCE_PROVENANCE_FIELDS.has(field) || !Array.isArray(refs) || refs.length > 20) return false;
    for (const ref of refs) {
      const allowedRefKeys = isV2
        ? ['source_heading_page','source_locator','source_quote_sha256','verification_status','limitation','source_kind','workbook_locator']
        : ['source_heading_page','source_locator','source_quote_sha256','verification_status','limitation'];
      if (!ref || typeof ref !== 'object' || Array.isArray(ref) || Object.keys(ref).some(key => !allowedRefKeys.includes(key))) return false;
      if (ref.source_heading_page !== null && (!Number.isInteger(ref.source_heading_page) || ref.source_heading_page < 1 || ref.source_heading_page > 200)) return false;
      if (ref.source_quote_sha256 !== null && !/^[a-f0-9]{64}$/.test(ref.source_quote_sha256)) return false;
      const acceptedVerification = ['historical_source_reference_unverified_against_missing_supplier_workbook','source_docx_hash_verified'];
      if (isV2) acceptedVerification.push('source_workbook_hash_verified');
      if (!acceptedVerification.includes(ref.verification_status)) return false;
      if (ref.limitation !== null && (typeof ref.limitation !== 'string' || ref.limitation.length > 240)) return false;
      if (ref.source_locator !== null && (typeof ref.source_locator !== 'object' || Array.isArray(ref.source_locator) || Object.keys(ref.source_locator).some(key => !['rendered_page_number','pdf_text_line_number'].includes(key)))) return false;
      if (isV2 && ref.workbook_locator !== undefined) {
        const locator = ref.workbook_locator;
        if (ref.source_kind !== 'workbook' || !locator || typeof locator !== 'object' || Array.isArray(locator) ||
            Object.keys(locator).some(key => !['worksheet','row','cell_range'].includes(key)) ||
            locator.worksheet !== value.source_workbook_worksheet || locator.row !== value.source_row ||
            !Number.isInteger(locator.row) || !workbookCellRangeWithinRow(locator.cell_range, value.source_cell_range, value.source_row) ||
            ref.source_locator !== null || ref.source_heading_page !== null || ref.verification_status !== 'source_workbook_hash_verified') return false;
      } else if (isV2 && ref.source_kind === 'workbook') return false;
      else if (isV2 && ref.source_kind !== undefined && ref.source_kind !== 'docx') return false;
    }
  }
  const identity = value.identity_evidence;
  const confirmedStatuses = new Set([
    'name explicitly present in DOCX; institution identity confirmed from official international college pages',
    'name explicitly present in DOCX; institution identity confirmed from official CIE admissions pages'
  ]);
  const pendingV2Statuses = new Set(['identity_unresolved', 'identity_candidate_pending_confirmation', 'high_confidence_match_pending_offer_binding']);
  if (!identity || typeof identity !== 'object' || Array.isArray(identity) || Object.keys(identity).some(key => !['source_identity','status','scope_note','official_sources'].includes(key))) return false;
  const isPendingIdentity = isV2 && pendingV2Statuses.has(identity.status);
  const identityNameValid = typeof identity.source_identity === 'string'
    ? identity.source_identity.trim().length >= 2 && identity.source_identity.length <= 240
    : isPendingIdentity && identity.source_identity === null;
  if (!identityNameValid || !(confirmedStatuses.has(identity.status) || isPendingIdentity) || typeof identity.scope_note !== 'string' || identity.scope_note.length > 500 || !Array.isArray(identity.official_sources) || identity.official_sources.length > 10 || (confirmedStatuses.has(identity.status) && identity.official_sources.length < 1)) return false;
  for (const source of identity.official_sources) {
    if (!source || typeof source !== 'object' || Array.isArray(source) || Object.keys(source).some(key => !['title','url'].includes(key)) || typeof source.title !== 'string' || !source.title.trim() || source.title.length > 240 || typeof source.url !== 'string' || source.url.length > 500) return false;
    try {
      const url = new URL(source.url);
      if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
    } catch { return false; }
  }
  if (!isV2 && !confirmedStatuses.has(identity.status)) return false;
  return true;
}
export function __testValidPrivateSourceProvenance(value) {
  return validPrivateSourceProvenance(value);
}
function validSocialUrl(platform, value) {
  if (typeof value !== 'string' || !value.trim()) return value === '' ? '' : null;
  if (value.length > 400) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (!SOCIAL_HOSTS[platform]?.includes(host)) return null;
    return url.toString();
  } catch { return null; }
}
async function listSocialLinks(env) {
  const result = await env.DB.prepare('SELECT platform,url FROM social_links ORDER BY platform').all();
  return Object.fromEntries((result.results || []).filter(row => row.url).map(row => [row.platform, row.url]));
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...headers
  }});
}

function b64url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function unb64url(text) {
  const value = String(text).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - String(text).length % 4) % 4);
  return Uint8Array.from(atob(value), ch => ch.charCodeAt(0));
}
export async function adminDigest(value) {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(String(value)))));
}
function equal(a, b) {
  const left = encoder.encode(String(a)); const right = encoder.encode(String(b));
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let i = 0; i < left.length; i++) mismatch |= left[i] ^ right[i];
  return mismatch === 0;
}
function now() { return Math.floor(Date.now() / 1000); }
function apiPath(path) { return path.startsWith('/api/v1/admin/'); }
function parseCookie(header, name) {
  for (const item of String(header || '').split(';')) {
    const index = item.indexOf('=');
    if (index > 0 && item.slice(0, index).trim() === name) return item.slice(index + 1).trim();
  }
  return '';
}
function cookie(token, maxAge = SESSION_TTL) {
  return `soyint_admin=${token}; Max-Age=${maxAge}; Path=/api/v1/admin; HttpOnly; Secure; SameSite=Strict`;
}
async function readBody(request) {
  return (await readBoundedJson(request, 16000)).value;
}
function keyBytes(env) {
  const value = String(env.ADMIN_MFA_ENCRYPTION_KEY || '');
  if (!/^[0-9a-fA-F]{64}$/.test(value)) return null;
  return Uint8Array.from(value.match(/.{2}/g), byte => parseInt(byte, 16));
}
async function encryptionKey(env) {
  const raw = keyBytes(env);
  return raw ? crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) : null;
}
async function encryptSecret(env, secret) {
  const key = await encryptionKey(env);
  if (!key) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode('soyint-admin-totp-v1') }, key, encoder.encode(secret));
  const packed = new Uint8Array(iv.length + cipher.byteLength); packed.set(iv); packed.set(new Uint8Array(cipher), iv.length);
  return b64url(packed);
}
async function decryptSecret(env, packedValue) {
  const key = await encryptionKey(env); const packed = unb64url(packedValue);
  if (!key || packed.length < 29) return null;
  try {
    const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: packed.slice(0, 12), additionalData: encoder.encode('soyint-admin-totp-v1') }, key, packed.slice(12));
    return new TextDecoder().decode(clear);
  } catch { return null; }
}
function base32(bytes) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0; let value = 0; let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { output += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}
function fromBase32(text) {
  const source = String(text || '').toUpperCase().replace(/=+$/g, '');
  if (!/^[A-Z2-7]{32}$/.test(source)) return null;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0; let value = 0; const out = [];
  for (const ch of source) {
    value = (value << 5) | alphabet.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Uint8Array.from(out);
}
async function totpAt(secret, counter) {
  const keyBytesValue = fromBase32(secret);
  if (!keyBytesValue) return null;
  const key = await crypto.subtle.importKey('raw', keyBytesValue, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const message = new Uint8Array(8); let n = BigInt(counter);
  for (let i = 7; i >= 0; i--) { message[i] = Number(n & 255n); n >>= 8n; }
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
  const offset = signature[signature.length - 1] & 15;
  const binary = ((signature[offset] & 127) << 24) | ((signature[offset + 1] & 255) << 16) | ((signature[offset + 2] & 255) << 8) | (signature[offset + 3] & 255);
  return String(binary % 1000000).padStart(6, '0');
}
export async function adminTotpCode(secret, atMs = Date.now()) {
  return totpAt(secret, Math.floor(atMs / 30000));
}
export async function verifyAdminTotp(secret, code, previousCounter = -1, atMs = Date.now()) {
  if (!/^\d{6}$/.test(String(code || ''))) return null;
  const current = Math.floor(atMs / 30000);
  for (const counter of [current - 1, current, current + 1]) {
    if (counter > Number(previousCounter) && equal(await totpAt(secret, counter), code)) return counter;
  }
  return null;
}
async function derivePassword(password, salt) {
  const raw = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64url(salt), iterations: PASSWORD_ITERATIONS }, raw, 256);
  return b64url(new Uint8Array(bits));
}
export async function hashAdminPassword(password) {
  if (typeof password !== 'string' || password.length < 14 || password.length > 1024) throw new TypeError('password_policy');
  const salt = b64url(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, hash: await derivePassword(password, salt) };
}
export async function verifyAdminPassword(password, salt, expected) {
  try { return equal(await derivePassword(String(password || ''), salt), expected); } catch { return false; }
}
export function adminRoleAllows(role, minimum) {
  return (ROLES[role] || 0) >= (ROLES[minimum] || Infinity);
}
async function rateAllowed(request, env, label, limit, windowSeconds) {
  const secret = String(env.RATE_LIMIT_SECRET || '').trim();
  if (!secret || /^(configure-me|REPLACE_)/i.test(secret)) return null;
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const key = await adminDigest(`${secret}:${label}:${ip}`); const at = now();
  const result = await env.DB.prepare(`INSERT INTO rate_limits(key,window_start,hit_count) VALUES(?,?,1)
    ON CONFLICT(key) DO UPDATE SET
      window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END,
      hit_count=CASE WHEN window_start<=? THEN 1 ELSE hit_count+1 END
    RETURNING hit_count`).bind(`admin:${key}`, at, at-windowSeconds, at-windowSeconds).first();
  return Number(result?.hit_count) <= limit;
}
async function audit(env, adminId, event, metadata = {}) {
  // Metadata is deliberately limited to operation identifiers and never
  // includes credentials, learner emails, or draft body text.
  await env.DB.prepare('INSERT INTO admin_audit_events(admin_id,event,created_at,metadata_json) VALUES(?,?,?,?)')
    .bind(adminId || null, event, now(), JSON.stringify(metadata)).run();
}
async function session(request, env) {
  const raw = parseCookie(request.headers.get('Cookie'), 'soyint_admin');
  if (!raw) return null;
  return env.DB.prepare(`SELECT a.id,a.email,a.role,s.csrf_token,s.expires_at
    FROM admin_sessions s JOIN admin_users a ON a.id=s.admin_id
    WHERE s.session_hash=? AND s.expires_at>? AND a.active=1 AND a.mfa_enabled=1`)
    .bind(await adminDigest(raw), now()).first();
}
function csrf(request, current) {
  return Boolean(current && equal(request.headers.get('X-CSRF-Token') || '', current.csrf_token));
}
function setupTokenValid(request, env) {
  const expected = String(env.ADMIN_BOOTSTRAP_TOKEN || '');
  const given = request.headers.get('X-Admin-Bootstrap-Token') || '';
  return expected.length >= 43 && equal(expected, given);
}
function adminMutationAllowed(request, current) { return Boolean(current && csrf(request, current)); }
function validTargetId(value) { return /^[A-Za-z0-9._:-]{1,160}$/.test(String(value || '')); }
function validStatus(value) { return ['Draft', 'Review', 'Published', 'Archived'].includes(value); }
function safePayload(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const encoded = JSON.stringify(value);
  return encoded.length <= 16000 ? encoded : null;
}
function safeUniversityPayload(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.programs) || value.programs.length > 100 || value.programs.some(program => !program || typeof program !== 'object' || Array.isArray(program))) return null;
  return safePayload(value);
}
function isRole(current, minimum) { return Boolean(current && adminRoleAllows(current.role, minimum)); }
function decodeId(value) { try { return decodeURIComponent(value); } catch { return ''; } }
function listLimit(value) { return Math.max(1, Math.min(100, Number(value || 50) || 50)); }

async function dashboard(env) {
  const [users, progress, events, drafts, universities] = await env.DB.batch([
    env.DB.prepare('SELECT COUNT(*) AS total, SUM(CASE WHEN active=1 THEN 1 ELSE 0 END) AS active, SUM(CASE WHEN verified_at IS NOT NULL THEN 1 ELSE 0 END) AS verified FROM users'),
    env.DB.prepare('SELECT COUNT(*) AS total FROM progress'),
    env.DB.prepare('SELECT COUNT(*) AS total FROM audit_events'),
    env.DB.prepare("SELECT status,COUNT(*) AS count FROM admin_content_drafts GROUP BY status"),
    env.DB.prepare("SELECT status,COUNT(*) AS count FROM admin_universities GROUP BY status")
  ]);
  const first = result => result?.results?.[0] || {};
  return {
    users: { total: Number(first(users).total || 0), active: Number(first(users).active || 0), verified: Number(first(users).verified || 0) },
    progress_records: Number(first(progress).total || 0),
    learner_events: Number(first(events).total || 0),
    content_drafts: drafts.results || [],
    universities: universities.results || []
  };
}
async function usersList(env, url) {
  const query = String(url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 120);
  const status = url.searchParams.get('status'); const limit = listLimit(url.searchParams.get('limit'));
  const clauses = []; const values = [];
  if (query) { clauses.push('(lower(email) LIKE ? OR lower(display_name) LIKE ?)'); values.push(`%${query}%`, `%${query}%`); }
  if (status === 'active') clauses.push('active=1');
  if (status === 'disabled') clauses.push('active=0');
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const result = await env.DB.prepare(`SELECT id,email,display_name,verified_at,active,created_at,updated_at FROM users ${where} ORDER BY created_at DESC LIMIT ?`).bind(...values, limit).all();
  return result.results || [];
}
async function updateUserStatus(request, env, current, userId) {
  if (!isRole(current, 'Founder')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  const body = await readBody(request);
  if (!body || typeof body.active !== 'boolean' || !validTargetId(userId)) return json({ error: 'invalid_request' }, 422);
  const result = await env.DB.prepare('UPDATE users SET active=?,updated_at=? WHERE id=?').bind(body.active ? 1 : 0, now(), userId).run();
  if (!result.meta.changes) return json({ error: 'not_found' }, 404);
  if (!body.active) await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(userId).run();
  await audit(env, current.id, body.active ? 'learner_enabled' : 'learner_disabled', { target_id: userId });
  return json({ ok: true, active: body.active });
}
async function contentList(env, url) {
  const status = url.searchParams.get('status'); const limit = listLimit(url.searchParams.get('limit'));
  const result = status && validStatus(status)
    ? await env.DB.prepare('SELECT id,kind,canonical_id,locale,payload_json,status,author_admin_id,created_at,updated_at,published_at FROM admin_content_drafts WHERE status=? ORDER BY updated_at DESC LIMIT ?').bind(status, limit).all()
    : await env.DB.prepare('SELECT id,kind,canonical_id,locale,payload_json,status,author_admin_id,created_at,updated_at,published_at FROM admin_content_drafts ORDER BY updated_at DESC LIMIT ?').bind(limit).all();
  return (result.results || []).map(row => ({ ...row, payload: JSON.parse(row.payload_json || '{}') }));
}
async function createContent(request, env, current) {
  if (!isRole(current, 'Editor')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  const body = await readBody(request); const payload = safePayload(body?.payload);
  if (!body || !['vocabulary','example','translation','lesson'].includes(body.kind) || !validTargetId(body.canonical_id) || !['und','en','ru','tj'].includes(body.locale || 'und') || !payload) return json({ error: 'invalid_content_draft' }, 422);
  const id = crypto.randomUUID(); const at = now();
  await env.DB.prepare('INSERT INTO admin_content_drafts(id,kind,canonical_id,locale,payload_json,status,author_admin_id,created_at,updated_at) VALUES(?,?,?,?,?,' + "'Draft'" + ',?,?,?)')
    .bind(id, body.kind, body.canonical_id, body.locale || 'und', payload, current.id, at, at).run();
  await audit(env, current.id, 'content_draft_created', { target_id: id, canonical_id: body.canonical_id });
  return json({ ok: true, id, status: 'Draft' }, 201);
}
async function updateContent(request, env, current, id, publish = false) {
  if (!isRole(current, publish ? 'Founder' : 'Editor')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  const body = await readBody(request);
  if (!validTargetId(id) || !body) return json({ error: 'invalid_request' }, 422);
  const row = await env.DB.prepare('SELECT id,author_admin_id,status FROM admin_content_drafts WHERE id=?').bind(id).first();
  if (!row) return json({ error: 'not_found' }, 404);
  if (!isRole(current, 'Admin') && row.author_admin_id !== current.id) return json({ error: 'forbidden' }, 403);
  if (publish) {
    if (body.confirmation !== `PUBLISH ${id}`) return json({ error: 'founder_confirmation_required' }, 422);
    await env.DB.prepare("UPDATE admin_content_drafts SET status='Published',published_at=?,updated_at=? WHERE id=?").bind(now(), now(), id).run();
    await audit(env, current.id, 'content_draft_marked_published', { target_id: id });
    return json({ ok: true, status: 'Published', publication_note: 'No public export was changed.' });
  }
  const payload = body.payload === undefined ? null : safePayload(body.payload);
  const status = body.status === undefined ? row.status : body.status;
  if ((body.payload !== undefined && !payload) || !['Draft','Review','Archived'].includes(status)) return json({ error: 'invalid_content_draft' }, 422);
  await env.DB.prepare('UPDATE admin_content_drafts SET payload_json=COALESCE(?,payload_json),status=?,updated_at=? WHERE id=?').bind(payload, status, now(), id).run();
  await audit(env, current.id, 'content_draft_updated', { target_id: id, status });
  return json({ ok: true, status });
}
async function universitiesList(env, url) {
  const status = url.searchParams.get('status'); const limit = listLimit(url.searchParams.get('limit'));
  const result = status && validStatus(status)
    ? await env.DB.prepare(`SELECT u.id,u.name,u.name_en,u.city,u.country,u.payload_json,u.status,u.public_visible,u.author_admin_id,u.created_at,u.updated_at,u.published_at,c.identity_status,c.score,c.raw_score,c.field_scores_json,c.missing_field_slots,c.eligible_public FROM admin_universities u JOIN university_completeness_score_cache c ON c.id=u.id WHERE u.status=? ORDER BY CASE WHEN c.score IS NULL THEN -1 ELSE c.score END DESC,u.updated_at DESC LIMIT ?`).bind(status, limit).all()
    : await env.DB.prepare(`SELECT u.id,u.name,u.name_en,u.city,u.country,u.payload_json,u.status,u.public_visible,u.author_admin_id,u.created_at,u.updated_at,u.published_at,c.identity_status,c.score,c.raw_score,c.field_scores_json,c.missing_field_slots,c.eligible_public FROM admin_universities u JOIN university_completeness_score_cache c ON c.id=u.id ORDER BY CASE WHEN c.score IS NULL THEN -1 ELSE c.score END DESC,u.updated_at DESC LIMIT ?`).bind(limit).all();
  return (result.results || []).map(row => ({ ...row, payload: JSON.parse(row.payload_json || '{}'), completeness: { policy_version: 'university-completeness-v2', score: row.score === null ? null : Number(row.score), raw_score: Number(row.raw_score) || 0, identity_status: row.identity_status, visibility: row.eligible_public ? 'public' : 'private', field_scores: JSON.parse(row.field_scores_json || '{}'), missing_fields: (JSON.parse(row.missing_field_slots || '[]') || []).filter(Boolean) } }));
}
const UNIVERSITY_IMPORT_FIELDS = Object.freeze({
  university: Object.freeze({
    name: 'name', name_en: 'name_en', name_zh: 'name_zh', name_ru: 'name_ru', name_tj: 'name_tj',
    city: 'city', province: 'province', country: 'country', source_reference: 'source_reference_json'
  }),
  program: Object.freeze({
    name: 'name', name_en: 'name_en', name_zh: 'name_zh', name_ru: 'name_ru', name_tj: 'name_tj',
    program_type: 'program_type', degree_level: 'degree_level', catalog_type: 'catalog_type',
    duration: 'duration_json', instruction_languages: 'instruction_languages_json', source_reference: 'source_reference_json'
  })
});
function canonicalUniversityEvidenceUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return null;
    url.hash = '';
    url.search = '';
    url.pathname=url.pathname.replace(/%([a-f0-9]{2})/gi,(_,hex)=>{
      const character=String.fromCharCode(parseInt(hex,16));
      return /^[A-Za-z0-9._~-]$/.test(character)?character:`%${hex.toUpperCase()}`;
    });
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
    return `${url.origin.toLowerCase()}${url.pathname}`;
  } catch { return null; }
}
function validUniversityImportValue(operation) {
  const { entity, field, value, source_kind } = operation;
  if (entity === 'identity') {
    if (field !== 'identity_status' || !value || typeof value !== 'object' || Array.isArray(value) || !['unverified','provisional','verified','disputed'].includes(value.status)) return false;
    if (value.status === 'unverified' || value.status === 'disputed') return Object.keys(value).every(key => ['status','note'].includes(key));
    const minSources=value.status==='verified'?2:1;
    if (!(source_kind==='official' && Object.keys(value).every(key => ['status','note','sources'].includes(key)) && typeof value.note === 'string' && value.note.trim().length >= 12 && value.note.length <= 500 && Array.isArray(value.sources) && value.sources.length >= minSources && value.sources.length <= 8 && value.sources.every(source => source && typeof source === 'object' && typeof source.title === 'string' && source.title.trim().length > 0 && source.title.length <= 180 && typeof source.url === 'string' && source.url.length <= 600 && canonicalUniversityEvidenceUrl(source.url)))) return false;
    return new Set(value.sources.map(source => canonicalUniversityEvidenceUrl(source.url))).size >= minSources;
  }
  if (!Object.hasOwn(UNIVERSITY_IMPORT_FIELDS[entity] || {}, field)) return false;
  if (field === 'source_reference') return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => ['url','title','verified_at'].includes(key)) && /^https:\/\//.test(value.url || '') && typeof value.title === 'string' && value.title.trim().length > 0 && value.title.length <= 180 && typeof value.verified_at === 'string' && Number.isFinite(Date.parse(value.verified_at)) && source_kind === 'official';
  if (['name','name_en','name_zh','name_ru','name_tj','city','province','country','program_type','degree_level','catalog_type'].includes(field)) return typeof value === 'string' && value.trim().length > 0 && value.length <= (field.startsWith('name') ? 240 : 180) && (['name_ru','name_tj','name_zh'].includes(field) ? source_kind === 'reviewed_translation' : source_kind === 'official');
  if (field === 'duration') return source_kind === 'official' && value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => ['min','max','value','unit'].includes(key)) && ['min','max','value'].some(key => Number.isFinite(Number(value[key]))) && ['month','months','year','years'].includes(String(value.unit || '').toLowerCase());
  if (field === 'instruction_languages') return source_kind === 'official' && Array.isArray(value) && value.length > 0 && value.length <= 12 && value.every(item => typeof item === 'string' && item.trim().length > 0 && item.length <= 60);
  return false;
}
async function universityCompletenessList(env, url) {
  const limit = listLimit(url.searchParams.get('limit'));
  const offset = Math.max(0, Math.min(10000, Number(url.searchParams.get('offset') || 0) || 0));
  const result = await env.DB.prepare(`SELECT u.id,u.public_id,u.name_en,u.status,c.identity_status,c.raw_score,c.score,c.eligible_public,c.field_scores_json,c.missing_field_slots
    FROM university_completeness_score_cache c JOIN admin_universities u ON u.id=c.id
    ORDER BY CASE WHEN c.score IS NULL THEN -1 ELSE c.score END DESC,u.public_id ASC LIMIT ? OFFSET ?`).bind(limit, offset).all();
  return (result.results || []).map(row => ({
    public_id: row.public_id || '', name: row.name_en || '', status: row.status,
    completeness: { policy_version: 'university-completeness-v2', score: row.score === null ? null : Number(row.score), raw_score: Number(row.raw_score) || 0,
      identity_status: row.identity_status, visibility: row.eligible_public ? 'public' : 'private',
      missing_fields: (JSON.parse(row.missing_field_slots || '[]') || []).filter(Boolean),
      field_scores: JSON.parse(row.field_scores_json || '{}') }
  }));
}
async function privateUniversityRecoveryRecord(env, current, url) {
  if (!isRole(current, 'Founder')) return json({ error:'forbidden' },403);
  const code=String(url.searchParams.get('code')||'').trim();
  if (!/^SY-[A-Z0-9-]{8,76}$/.test(code)) return json({error:'invalid_code'},422);
  const row=await env.DB.prepare(`SELECT cr.soy_program_code,p.supplier_reported_json,s.provenance_json
    FROM university_program_code_registry cr JOIN university_programs p
      ON p.id=cr.internal_program_id AND p.university_id=cr.university_id
    LEFT JOIN university_program_source_provenance s ON s.program_id=p.id
    WHERE cr.soy_program_code=? AND p.status!='Archived'`).bind(code).first();
  if (!row?.supplier_reported_json || !row.provenance_json) return json({error:'not_found'},404);
  const drafts=await env.DB.prepare(`SELECT field_name,source_text_sha256,draft_json,review_status
    FROM university_private_translation_drafts WHERE program_id=(
      SELECT internal_program_id FROM university_program_code_registry WHERE soy_program_code=?
    )`).bind(code).all();
  await audit(env,current.id,'university_private_source_viewed',{program_code:code});
  return json({program_code:row.soy_program_code, supplier_reported:JSON.parse(row.supplier_reported_json),
    provenance:JSON.parse(row.provenance_json), translation_drafts:(drafts.results||[]).map(d=>({
      field:d.field_name,source_text_sha256:d.source_text_sha256,review_status:d.review_status,
      draft:JSON.parse(d.draft_json)
    }))},200,{'cache-control':'private, no-store'});
}
const UNIVERSITY_COMPLETENESS_FIELDS = new Set(['descriptor','type','location','intake','deadline','duration','tuition','requirements','age','scholarship','accommodation','fees','translation','photo']);
function validUniversityCompletenessEvidence(operation, sourceKind) {
  const { field, value } = operation;
  if (!UNIVERSITY_COMPLETENESS_FIELDS.has(field) || !value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (sourceKind === 'supplier_presence') return !['type','location','translation','photo'].includes(field) && Object.keys(value).length === 1 && typeof value.present === 'boolean';
  if (['draft_translation','reviewed_translation'].includes(sourceKind)) return field === 'translation' && Object.keys(value).sort().join(',') === 'locale,present,source_phrase_sha256,target_sha256' && ['en','ru','tj'].includes(value.locale) && /^[a-f0-9]{64}$/.test(value.source_phrase_sha256||'') && typeof value.present==='boolean' && (value.present ? /^[a-f0-9]{64}$/.test(value.target_sha256||'') : value.target_sha256===null);
  if (sourceKind === 'approved_image') return false; // Photo points come only from existing approved photo records.
  if (sourceKind === 'official') return field !== 'translation' && field !== 'photo' && Object.keys(value).length === 1 && typeof value.present === 'boolean';
  if (sourceKind === 'reviewed_translation') return field === 'translation' && Object.keys(value).length === 1 && value.present === true;
  return false;
}
async function universityFieldImportDigests(body) {
  const payloadSha = await sha256Hex(stableCanonicalJson({ schema_version: 1, source_sha256: body.source_sha256, source_kind: body.source_kind, operations: body.operations }));
  const batchId = await sha256Hex(stableCanonicalJson({ schema_version: 1, source_sha256: body.source_sha256, operation_count: body.operations.length, payload_sha256: payloadSha }));
  return { payloadSha, batchId };
}
async function universityFieldImport(request, env, current) {
  if (!isRole(current, 'Founder')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  const parsed = await readBoundedJson(request, 524288);
  if (parsed.tooLarge) return json({ error: 'request_too_large' }, 413);
  const body = parsed.value;
  if (!body || Object.keys(body).some(key => !['schema_version','action','source_sha256','source_kind','payload_sha256','batch_id','operations'].includes(key)) || body.schema_version !== 1 || !['dry_run','apply'].includes(body.action) || !/^[a-f0-9]{64}$/.test(body.source_sha256 || '') || !['official','reviewed_translation','supplier_presence','draft_translation','approved_image'].includes(body.source_kind) || !Array.isArray(body.operations) || !body.operations.length || body.operations.length > 500) return json({ error: 'invalid_university_import' }, 422);
  const digests = await universityFieldImportDigests(body);
  if (body.payload_sha256 !== digests.payloadSha || body.batch_id !== digests.batchId) return json({ error: 'import_digest_mismatch' }, 422);
  const prepared = [];
  const unique = new Set();
  for (const operation of body.operations) {
    const completenessOperation = operation?.entity === 'completeness';
    const sourceReferenceValid = completenessOperation && ['supplier_presence','draft_translation','reviewed_translation'].includes(body.source_kind)
      ? operation.source_reference === `private:sha256:${body.source_sha256}`
      : typeof operation?.source_reference === 'string' && /^https:\/\//.test(operation.source_reference);
    if (!operation || typeof operation !== 'object' || Array.isArray(operation) || Object.keys(operation).some(key => !['entity','public_id','program_code','field','value','source_reference','source_locator','value_sha256'].includes(key)) || !['university','program','identity','completeness'].includes(operation.entity) || !/^SOY-[A-Z0-9]{2,12}-[A-Z0-9]{3,16}$/.test(operation.public_id || '') || !(completenessOperation ? validUniversityCompletenessEvidence(operation,body.source_kind) : validUniversityImportValue({ ...operation, source_kind: body.source_kind })) || !sourceReferenceValid || operation.source_reference.length > 600 || !operation.source_locator || typeof operation.source_locator !== 'object' || Array.isArray(operation.source_locator) || Object.keys(operation.source_locator).some(key => !['kind','sheet','row','cell','section','paragraph'].includes(key)) || Object.keys(operation.source_locator).length < 1 || Object.keys(operation.source_locator).length > 6 || stableCanonicalJson(operation.source_locator).length > 1024 || Object.entries(operation.source_locator).some(([key,value]) => key === 'row' ? !Number.isInteger(value) || value < 1 : typeof value !== 'string' || !value.trim() || value.length > 240) || !/^[a-f0-9]{64}$/.test(operation.value_sha256 || '')) return json({ error: 'invalid_import_operation' }, 422);
    if (completenessOperation && body.source_kind === 'supplier_presence') {
      const expectedCell={descriptor:'C',intake:'E',deadline:'F',duration:'G',age:'H',tuition:'I',accommodation:'J',scholarship:'L',requirements:'N'}[operation.field];
      const match=/^([A-Z]+)([1-9][0-9]*)$/.exec(String(operation.source_locator?.cell||''));
      const column=match?.[1]||'';
      const cellRow=match?Number(match[2]):null;
      const feeCell=operation.field==='fees'&&['K','M'].includes(column);
      if (body.source_sha256!==UNIVERSITY_RECOVERY_SOURCE_WORKBOOK_SHA256 || operation.source_locator.kind!=='workbook' || operation.source_locator.sheet!=='Programs' || operation.source_locator.row<2 || operation.source_locator.row>83 || cellRow!==operation.source_locator.row || expectedCell&&column!==expectedCell || operation.field==='fees'&&!feeCell || !expectedCell&&operation.field!=='fees') return json({ error: 'source_locator_required' }, 422);
    }
    if (completenessOperation && ['draft_translation','reviewed_translation'].includes(body.source_kind)) {
      const match=/^([A-Z]+)([1-9][0-9]*)$/.exec(String(operation.source_locator?.cell||''));
      if (operation.source_locator.kind!=='workbook' || operation.source_locator.sheet!=='Programs' || operation.source_locator.row<2 || operation.source_locator.row>83 || match?.[1]!=='C' || Number(match?.[2])!==operation.source_locator.row) return json({ error: 'translation_source_locator_required' }, 422);
    }
    if (operation.entity === 'university' && operation.field === 'source_reference' && operation.value?.url !== operation.source_reference) return json({ error: 'source_reference_mismatch' }, 422);
    if (operation.entity === 'identity' && ['verified','provisional'].includes(operation.value.status) && !operation.value.sources.some(source => source.url === operation.source_reference)) return json({ error: 'identity_source_mismatch' }, 422);
    if (operation.entity !== 'university' && operation.entity !== 'identity' && !/^[A-Z0-9][A-Z0-9-]{5,79}$/.test(operation.program_code || '')) return json({ error: 'invalid_import_target' }, 422);
    if (operation.entity === 'university' && operation.program_code !== undefined || operation.entity === 'identity' && operation.program_code !== undefined) return json({ error: 'invalid_import_target' }, 422);
    const key = `${operation.entity}:${operation.public_id}:${operation.program_code || ''}:${operation.field}:${completenessOperation?`${operation.value.locale||''}:${stableCanonicalJson(operation.source_locator)}`:''}`;
    if (unique.has(key)) return json({ error: 'duplicate_import_field' }, 422);
    unique.add(key);
    const valueJson = stableCanonicalJson(operation.value);
    if (await sha256Hex(valueJson) !== operation.value_sha256) return json({ error: 'import_value_digest_mismatch' }, 422);
    let target;
    if (operation.entity === 'university' || operation.entity === 'identity') {
      target = await env.DB.prepare('SELECT id FROM admin_universities WHERE public_id=?').bind(operation.public_id).first();
    } else {
      target = await env.DB.prepare(`SELECT p.id,p.university_id FROM university_program_code_registry cr JOIN university_programs p ON p.id=cr.internal_program_id JOIN admin_universities u ON u.id=p.university_id WHERE cr.soy_program_code=? AND u.public_id=?`).bind(operation.program_code, operation.public_id).first();
    }
    if (!target) return json({ error: 'import_target_not_found', public_id: operation.public_id }, 409);
    if (completenessOperation && ['supplier_presence','draft_translation','reviewed_translation'].includes(body.source_kind)) {
      const mappedSourceSha=body.source_kind==='supplier_presence'?body.source_sha256:UNIVERSITY_RECOVERY_SOURCE_WORKBOOK_SHA256;
      const mapped = await env.DB.prepare(`SELECT 1 AS ok FROM university_completeness_source_targets WHERE source_sha256=? AND worksheet=? AND source_row=? AND university_id=? AND program_id=? AND soy_program_code=? LIMIT 1`)
        .bind(mappedSourceSha,operation.source_locator.sheet,operation.source_locator.row,target.university_id,target.id,operation.program_code).first();
      if (!mapped) return json({ error: 'source_target_mapping_mismatch' }, 422);
      if (['draft_translation','reviewed_translation'].includes(body.source_kind)) {
        const translation=await env.DB.prepare(`SELECT 1 AS ok FROM university_translation_source_targets WHERE source_sha256=? AND program_id=? AND locale=? AND source_phrase_sha256=? AND target_sha256=? AND source_kind=? LIMIT 1`)
          .bind(body.source_sha256,target.id,operation.value.locale,operation.value.source_phrase_sha256,operation.value.target_sha256,body.source_kind).first();
        if (!translation) return json({ error: 'translation_source_mapping_mismatch' }, 422);
      }
    }
    prepared.push({ operation, target, valueJson });
  }
  if (body.action === 'dry_run') return json({ action: 'dry_run', batch_id: digests.batchId, payload_sha256: digests.payloadSha, operation_count: prepared.length, targets_resolved: prepared.length, writes: 0 });
  const prior = await env.DB.prepare('SELECT payload_sha256,operation_count FROM university_field_import_batches WHERE batch_id=?').bind(digests.batchId).first();
  if (prior) return prior.payload_sha256 === digests.payloadSha && Number(prior.operation_count) === prepared.length
    ? json({ ok: true, batch_id: digests.batchId, payload_sha256: digests.payloadSha, operation_count: prepared.length, idempotent: true })
    : json({ error: 'batch_id_conflict' }, 409);
  const at = now();
  const statements = [env.DB.prepare(`INSERT INTO university_field_import_batches(batch_id,payload_sha256,source_sha256,source_kind,operation_count,state,created_by,created_at) VALUES(?,?,?,?,?,'applied',?,?)`).bind(digests.batchId,digests.payloadSha,body.source_sha256,body.source_kind,prepared.length,current.id,at)];
  for (const { operation, target, valueJson } of prepared) {
    const verifiedStatus = body.source_kind === 'official' ? 'official_verified' : body.source_kind;
    if (operation.entity === 'completeness') {
      const evidenceKind = body.source_kind === 'official' ? 'official_verified' : body.source_kind === 'reviewed_translation' ? 'draft_translation' : body.source_kind;
      const locale=operation.field==='translation'?operation.value.locale:null;
      statements.push(env.DB.prepare(`INSERT INTO university_completeness_evidence(batch_id,university_id,program_id,field_name,locale,source_phrase_sha256,target_sha256,present,evidence_kind,source_sha256,value_sha256,source_locator_json,created_by,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(digests.batchId,target.university_id,target.id,operation.field,locale,operation.value.source_phrase_sha256||null,operation.value.target_sha256||null,operation.value.present ? 1 : 0,evidenceKind,body.source_sha256,operation.value_sha256,stableCanonicalJson(operation.source_locator),current.id,at));
      const provenanceTargetId=`${target.university_id}:${target.id}:${operation.source_locator.sheet||''}:${operation.source_locator.row||''}:${operation.source_locator.cell||operation.source_locator.section||''}:${locale||''}`;
      statements.push(env.DB.prepare(`INSERT INTO university_field_import_provenance(batch_id,target_type,target_id,field_name,value_sha256,source_locator_json,value_json,source_reference,verified_status,created_at) VALUES(?,'completeness',?,?,?,?,?,?,?,?)`)
        .bind(digests.batchId,provenanceTargetId,locale?`${operation.field}:${locale}`:operation.field,operation.value_sha256,stableCanonicalJson(operation.source_locator),valueJson,operation.source_reference,verifiedStatus,at));
      continue;
    }
    if (operation.entity === 'identity') {
      const sources = operation.value.sources || [];
      if (['verified','provisional'].includes(operation.value.status) && (body.source_kind !== 'official' || sources.length < (operation.value.status==='verified'?2:1))) return json({ error: 'identity_evidence_required' }, 422);
      statements.push(env.DB.prepare(`INSERT INTO university_identity_assessments(university_id,identity_status,evidence_json,evidence_sha256,reviewed_by,reviewed_at,updated_at)
        VALUES(?,?,?,?,?,?,?) ON CONFLICT(university_id) DO UPDATE SET identity_status=excluded.identity_status,evidence_json=excluded.evidence_json,evidence_sha256=excluded.evidence_sha256,reviewed_by=excluded.reviewed_by,reviewed_at=excluded.reviewed_at,updated_at=excluded.updated_at`)
        .bind(target.id,operation.value.status,valueJson,operation.value_sha256,current.id,at,at));
      statements.push(env.DB.prepare(`INSERT INTO university_field_import_provenance(batch_id,target_type,target_id,field_name,value_sha256,source_locator_json,value_json,source_reference,verified_status,created_at) VALUES(?,'identity',?,'identity_status',?,?,?,?,?,?)`)
        .bind(digests.batchId,target.id,operation.value_sha256,stableCanonicalJson(operation.source_locator),valueJson,operation.source_reference,verifiedStatus,at));
      continue;
    }
    const fieldMap = UNIVERSITY_IMPORT_FIELDS[operation.entity];
    const column = fieldMap[operation.field];
    let value = operation.value;
    if (operation.field === 'source_reference') value = stableCanonicalJson(operation.value);
    else if (operation.field === 'duration') { value = valueJson; }
    else if (operation.field === 'instruction_languages') { value = valueJson; }
    const table = operation.entity === 'university' ? 'admin_universities' : 'university_programs';
    const scope = operation.entity === 'university' ? 'id=? AND public_id=?' : 'id=? AND university_id=?';
    const scopeValues = operation.entity === 'university' ? [target.id,operation.public_id] : [target.id,target.university_id];
    const statement = env.DB.prepare(`UPDATE ${table} SET ${column}=?,updated_at=? WHERE ${scope}`).bind(value,at,...scopeValues);
    statements.push(statement);
    statements.push(env.DB.prepare(`INSERT INTO university_field_import_provenance(batch_id,target_type,target_id,field_name,value_sha256,source_locator_json,value_json,source_reference,verified_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`)
      .bind(digests.batchId,operation.entity,target.id,operation.field,operation.value_sha256,stableCanonicalJson(operation.source_locator),valueJson,operation.source_reference,verifiedStatus,at));
  }
  statements.push(env.DB.prepare('INSERT INTO admin_audit_events(admin_id,event,created_at,metadata_json) VALUES(?,?,?,?)').bind(current.id,'university_field_import_applied',at,JSON.stringify({ batch_id: digests.batchId, operation_count: prepared.length })));
  await universityWriteBatch(env, statements);
  return json({ ok: true, batch_id: digests.batchId, payload_sha256: digests.payloadSha, operation_count: prepared.length, idempotent: false });
}
async function universityApplicationsList(env,url) {
  const status=String(url.searchParams.get('status')||'').trim();const query=String(url.searchParams.get('q')||'').trim().slice(0,80);const limit=listLimit(url.searchParams.get('limit'));
  const clauses=[];const values=[];
  if(['submitted','in_review','contacted','withdrawn'].includes(status)){clauses.push('a.status=?');values.push(status);}
  if(query){clauses.push('(a.public_id LIKE ? OR u.email LIKE ? OR u.display_name LIKE ?)');values.push(`%${query}%`,`%${query}%`,`%${query}%`);}
  const where=clauses.length?`WHERE ${clauses.join(' AND ')}`:'';
  const result=await env.DB.prepare(`SELECT a.id,a.user_id,a.public_id,a.program_ref,p.name AS program_name,a.message,a.status,a.created_at,a.updated_at,u.email,u.display_name
    FROM university_applications a JOIN users u ON u.id=a.user_id LEFT JOIN university_programs p ON p.id=a.program_ref ${where} ORDER BY a.created_at DESC LIMIT ?`).bind(...values,limit).all();
  return result.results||[];
}
async function auditList(env, url) {
  const query = String(url.searchParams.get('q') || '').trim().slice(0, 120);
  const limit = listLimit(url.searchParams.get('limit'));
  const result = query
    ? await env.DB.prepare('SELECT event,created_at,metadata_json FROM admin_audit_events WHERE event LIKE ? ORDER BY id DESC LIMIT ?').bind(`%${query}%`, limit).all()
    : await env.DB.prepare('SELECT event,created_at,metadata_json FROM admin_audit_events ORDER BY id DESC LIMIT ?').bind(limit).all();
  return result.results.map(item => ({ event: item.event, created_at: item.created_at, metadata: JSON.parse(item.metadata_json || '{}') }));
}
const PRIVATE_DOCUMENT_MAX_BYTES = 1024 * 1024;
function safeFilename(value) {
  const normalized = String(value || '').replaceAll('\\', '/').split('/').pop().replace(/[\u0000-\u001f\u007f";]/g, '_').trim();
  return normalized.slice(0, 180) || 'private-document';
}
async function privateDocuments(request, env, current, id = '') {
  if (!isRole(current, 'Founder')) return json({ error: 'forbidden' }, 403);
  if (request.method === 'GET' && !id) {
    const rows = await env.DB.prepare('SELECT id,original_filename,content_type,byte_count,sha256,created_at FROM admin_private_documents ORDER BY created_at DESC LIMIT 100').all();
    return json({ documents: rows.results || [] });
  }
  if (request.method === 'GET' && id) {
    if (!validTargetId(id)) return json({ error: 'not_found' }, 404);
    const row = await env.DB.prepare('SELECT original_filename,content_type,sha256,document_bytes FROM admin_private_documents WHERE id=?').bind(id).first();
    if (!row) return json({ error: 'not_found' }, 404);
    return new Response(row.document_bytes, { headers: { 'content-type': row.content_type, 'content-disposition': `attachment; filename="${safeFilename(row.original_filename)}"`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-document-sha256': row.sha256 } });
  }
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared > PRIVATE_DOCUMENT_MAX_BYTES + 16 * 1024) return json({ error: 'document_too_large' }, 413);
  const allowed = await rateAllowed(request, env, 'admin-private-document-upload', 5, 3600);
  if (allowed === null) return json({ error: 'admin_security_configuration_unavailable' }, 503);
  if (!allowed) return json({ error: 'rate_limited' }, 429);
  let form;
  try { form = await request.formData(); } catch { return json({ error: 'invalid_document' }, 400); }
  const file = form.get('document');
  if (!(file instanceof File) || file.size < 1 || file.size > PRIVATE_DOCUMENT_MAX_BYTES) return json({ error: 'invalid_document' }, 422);
  const filename = safeFilename(file.name);
  const extension = filename.toLowerCase().split('.').pop();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pdf = extension === 'pdf' && file.type === 'application/pdf' && new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-';
  const docxType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const docx = extension === 'docx' && file.type === docxType && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (!pdf && !docx) return json({ error: 'unsupported_document_type' }, 415);
  const docId = crypto.randomUUID(); const at = now(); const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), value => value.toString(16).padStart(2, '0')).join('');
  await env.DB.prepare('INSERT INTO admin_private_documents(id,original_filename,content_type,byte_count,sha256,document_bytes,uploaded_by_admin_id,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(docId, filename, pdf ? 'application/pdf' : docxType, bytes.byteLength, hash, bytes, current.id, at).run();
  await audit(env, current.id, 'private_document_uploaded', { target_id: docId, byte_count: bytes.byteLength });
  return json({ ok: true, document: { id: docId, original_filename: filename, byte_count: bytes.byteLength, sha256: hash, created_at: at } }, 201);
}
async function createUniversity(request, env, current) {
  if (!isRole(current, 'Editor')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  const body = await readBody(request); const payload = safeUniversityPayload(body?.payload);
  const name = String(body?.name || '').trim(); const city = String(body?.city || '').trim(); const country = String(body?.country || 'China').trim();
  if (!payload || !name || name.length > 240 || city.length > 160 || country.length > 120) return json({ error: 'invalid_university' }, 422);
  const id = crypto.randomUUID(); const at = now();
  await env.DB.prepare("INSERT INTO admin_universities(id,name,city,country,payload_json,status,author_admin_id,created_at,updated_at) VALUES(?,?,?,?,?,'Draft',?,?,?)").bind(id, name, city, country, payload, current.id, at, at).run();
  await audit(env, current.id, 'university_draft_created', { target_id: id });
  return json({ ok: true, id, status: 'Draft' }, 201);
}
async function updateUniversity(request, env, current, id, publish = false) {
  if (!isRole(current, publish ? 'Founder' : 'Editor')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  const body = await readBody(request); if (!body || !validTargetId(id)) return json({ error: 'invalid_request' }, 422);
  const row = await env.DB.prepare('SELECT id,author_admin_id,status,public_visible FROM admin_universities WHERE id=?').bind(id).first();
  if (!row) return json({ error: 'not_found' }, 404);
  if (!isRole(current, 'Admin') && row.author_admin_id !== current.id) return json({ error: 'forbidden' }, 403);
  if (publish) {
    if (body.confirmation !== `PUBLISH ${id}`) return json({ error: 'founder_confirmation_required' }, 422);
    await env.DB.prepare("UPDATE admin_universities SET status='Published',published_at=?,updated_at=? WHERE id=?").bind(now(), now(), id).run();
    await audit(env, current.id, 'university_marked_published', { target_id: id });
    return json({ ok: true, status: 'Published', publication_note: 'No public website export was changed.' });
  }
  const payload = body.payload === undefined ? null : safeUniversityPayload(body.payload);
  const name = body.name === undefined ? null : String(body.name || '').trim(); const city = body.city === undefined ? null : String(body.city || '').trim(); const country = body.country === undefined ? null : String(body.country || '').trim();
  const status = body.status === undefined ? row.status : body.status;
  if ((body.payload !== undefined && !payload) || (name !== null && (!name || name.length > 240)) || (city !== null && city.length > 160) || (country !== null && (!country || country.length > 120)) || !['Draft','Review','Published','Archived'].includes(status) || (status === 'Published' && row.status !== 'Published')) return json({ error: 'invalid_university' }, 422);
  await env.DB.prepare('UPDATE admin_universities SET name=COALESCE(?,name),city=COALESCE(?,city),country=COALESCE(?,country),payload_json=COALESCE(?,payload_json),status=?,updated_at=? WHERE id=?').bind(name, city, country, payload, status, now(), id).run();
  await audit(env, current.id, 'university_updated', { target_id: id, status });
  return json({ ok: true, status });
}
async function updateUniversityProgramOfferStatus(request, env, current, universityId, programId) {
  if (!isRole(current, 'Editor')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  const body = await readBody(request);
  if (!validTargetId(universityId) || !validTargetId(programId) || !body || !['Draft','Available','Closed','Archived'].includes(body.offer_status)) return json({ error: 'invalid_request' }, 422);
  const owner = await env.DB.prepare('SELECT author_admin_id FROM admin_universities WHERE id=?').bind(universityId).first();
  if (!owner) return json({ error: 'not_found' }, 404);
  if (!isRole(current, 'Admin') && owner.author_admin_id !== current.id) return json({ error: 'forbidden' }, 403);
  const updated = await env.DB.prepare('UPDATE university_programs SET offer_status=?,updated_at=? WHERE id=? AND university_id=?').bind(body.offer_status, now(), programId, universityId).run();
  if (!updated.meta.changes) return json({ error: 'not_found' }, 404);
  await audit(env, current.id, 'university_program_offer_status_updated', { target_id: programId, status: body.offer_status });
  return json({ ok: true, offer_status: body.offer_status });
}
async function saveUniversityProgramPhoto(request, env, current, universityId, programId) {
  if (!isRole(current, 'Editor')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  const body = await readBody(request);
  const assetPath = String(body?.asset_path || ''), kind = body?.image_kind;
  const requestedStatus = body?.publication_status || 'Draft';
  if (!validTargetId(universityId) || !validTargetId(programId)
    || !/^assets\/university-photos\/[a-f0-9]{64}\.(?:webp|png|jpe?g)$/.test(assetPath)
    || !['campus','city'].includes(kind) || !['Draft','Published','Archived'].includes(requestedStatus)) return json({ error: 'invalid_photo' }, 422);
  if (requestedStatus === 'Published' && (!isRole(current, 'Founder') || body.confirmation !== `PUBLISH PHOTO ${programId}` || body.rights_confirmed !== true)) return json({ error: 'founder_photo_confirmation_required' }, 403);
  const row = await env.DB.prepare(`SELECT u.author_admin_id,u.status AS university_status,u.public_visible,p.status AS program_status,p.offer_status
    FROM admin_universities u JOIN university_programs p ON p.university_id=u.id WHERE u.id=? AND p.id=?`).bind(universityId, programId).first();
  if (!row) return json({ error: 'not_found' }, 404);
  if (!isRole(current, 'Admin') && row.author_admin_id !== current.id) return json({ error: 'forbidden' }, 403);
  if (requestedStatus === 'Published' && (row.university_status !== 'Published' || Number(row.public_visible) !== 1 || row.program_status !== 'Published' || row.offer_status !== 'Available')) return json({ error: 'programme_not_public' }, 409);
  const prior = await env.DB.prepare('SELECT id,created_by,created_at FROM university_program_photos WHERE program_id=?').bind(programId).first();
  const photoId = prior?.id || crypto.randomUUID(), at = now();
  const rights = isRole(current, 'Founder') && body.rights_confirmed === true ? 'founder_confirmed' : 'unverified';
  await env.DB.prepare(`INSERT INTO university_program_photos(id,university_id,program_id,asset_path,image_kind,rights_status,publication_status,created_by,approved_by,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(program_id) DO UPDATE SET asset_path=excluded.asset_path,image_kind=excluded.image_kind,rights_status=excluded.rights_status,publication_status=excluded.publication_status,approved_by=excluded.approved_by,updated_at=excluded.updated_at`)
    .bind(photoId, universityId, programId, assetPath, kind, rights, requestedStatus, prior?.created_by || current.id, requestedStatus === 'Published' ? current.id : null, prior?.created_at || at, at).run();
  await audit(env, current.id, requestedStatus === 'Published' ? 'university_program_photo_published' : 'university_program_photo_saved', { target_id: programId, photo_id: photoId, image_kind: kind, rights_status: rights, publication_status: requestedStatus });
  return json({ ok: true, photo_id: photoId, rights_status: rights, publication_status: requestedStatus });
}
async function saveUniversityProgramExpense(request, env, current, universityId, programId, expenseId = '') {
  if (!isRole(current, 'Editor')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  const body = await readBody(request);
  const expenseTypes = ['registration','other','deposit','financial_guarantee'];
  const costClasses = ['mandatory','optional','refundable_deposit','financial_guarantee'];
  const presence = body?.presence_status;
  const amount = body?.amount === null || body?.amount === undefined || body?.amount === '' ? null : Number(body.amount);
  const period = String(body?.fee_period || '').trim();
  const specified = presence === 'specified';
  if (!validTargetId(universityId) || !validTargetId(programId) || !body || !expenseTypes.includes(body.expense_type) || !costClasses.includes(body.cost_class) || !['unknown','not_applicable','specified'].includes(presence) || specified && (!Number.isFinite(amount) || amount < 0 || String(body.currency || '').toUpperCase() !== 'CNY' || !period || period.length > 80) || !specified && (amount !== null || body.currency || period)) return json({ error: 'invalid_expense' }, 422);
  const conditions = Array.isArray(body.conditions) ? body.conditions.filter(item => typeof item === 'string').slice(0,10).map(item => item.slice(0,250)) : [];
  if (Array.isArray(body.conditions) && conditions.length !== body.conditions.length) return json({ error: 'invalid_expense' }, 422);
  const verification = body.verification_status === 'verified' ? 'verified' : body.verification_status === undefined ? 'unverified' : null;
  if (!verification || verification === 'verified' && !isRole(current, 'Admin')) return json({ error: 'forbidden' }, verification ? 403 : 422);
  const owner = await env.DB.prepare('SELECT author_admin_id FROM admin_universities WHERE id=?').bind(universityId).first();
  if (!owner) return json({ error: 'not_found' }, 404);
  if (!isRole(current, 'Admin') && owner.author_admin_id !== current.id) return json({ error: 'forbidden' }, 403);
  const program = await env.DB.prepare('SELECT 1 AS ok FROM university_programs WHERE id=? AND university_id=?').bind(programId, universityId).first();
  if (!program) return json({ error: 'not_found' }, 404);
  const id = expenseId || crypto.randomUUID();
  if (expenseId && !validTargetId(expenseId)) return json({ error: 'invalid_expense' }, 422);
  const at = now(), verifiedAt = verification === 'verified' ? new Date(at * 1000).toISOString() : null;
  const fields = [body.expense_type,body.cost_class,presence,specified ? amount : null,specified ? 'CNY' : null,specified ? period : null,JSON.stringify({conditions}),verification,String(body.private_source_reference || '').slice(0,500),verifiedAt,at];
  if (expenseId) {
    const updated = await env.DB.prepare(`UPDATE university_program_expenses SET expense_type=?,cost_class=?,presence_status=?,amount=?,currency=?,fee_period=?,conditions_json=?,verification_status=?,source_reference=?,verified_at=?,updated_at=? WHERE id=? AND program_id=? AND university_id=?`).bind(...fields,id,programId,universityId).run();
    if (!updated.meta.changes) return json({ error: 'not_found' }, 404);
  } else {
    await env.DB.prepare(`INSERT INTO university_program_expenses(id,university_id,program_id,expense_type,cost_class,presence_status,amount,currency,fee_period,conditions_json,verification_status,source_reference,verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,universityId,programId,...fields,at).run();
  }
  await audit(env,current.id,expenseId?'university_program_expense_updated':'university_program_expense_created',{target_id:id,status:verification});
  return json({ok:true,id,verification_status:verification},expenseId?200:201);
}
async function setUniversityPublicVisibility(request, env, current, id) {
  if (!isRole(current, 'Founder')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  const body = await readBody(request);
  if (!body || !validTargetId(id) || typeof body.public_visible !== 'boolean') return json({ error: 'invalid_request' }, 422);
  const row = await env.DB.prepare(`SELECT c.identity_status,c.score,c.eligible_public,u.public_visible FROM university_completeness_score_cache c JOIN admin_universities u ON u.id=c.id WHERE u.id=?`).bind(id).first();
  if (!row) return json({ error: 'not_found' }, 404);
  return json({ error: 'visibility_policy_managed', identity_status: row.identity_status, score: row.score === null ? null : Number(row.score), public_visible: Boolean(row.eligible_public) }, 409);
}
function newRecoveryCode() {
  return b64url(crypto.getRandomValues(new Uint8Array(18)));
}
async function bootstrapStart(request, env) {
  if (!setupTokenValid(request, env)) return json({ error: 'bootstrap_unavailable' }, 404);
  if (!env.DB || !keyBytes(env)) return json({ error: 'admin_setup_unavailable' }, 503);
  const allowed = await rateAllowed(request, env, 'admin-bootstrap', 3, 3600);
  if (allowed === null) return json({ error: 'admin_security_configuration_unavailable' }, 503);
  if (!allowed) return json({ error: 'rate_limited' }, 429);
  const body = await readBody(request); const email = String(body?.email || '').trim().toLowerCase(); const password = String(body?.password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320 || password.length < 14 || password.length > 1024) return json({ error: 'invalid_setup' }, 422);
  const existing = await env.DB.prepare('SELECT admin_id FROM admin_setup_state WHERE id=1').first();
  if (existing) {
    const pending = await env.DB.prepare('SELECT email,mfa_secret_ciphertext FROM admin_users WHERE id=? AND role=\'Founder\' AND active=0 AND mfa_enabled=0').bind(existing.admin_id).first();
    if (!pending || pending.email !== email) return json({ error: 'bootstrap_already_used' }, 409);
    const pendingSecret = await decryptSecret(env, pending.mfa_secret_ciphertext);
    if (!pendingSecret) return json({ error: 'admin_setup_unavailable' }, 503);
    const pendingLabel = encodeURIComponent(`SOY INTERNATIONAL Founder:${email}`);
    return json({ ok: true, email, totp_secret: pendingSecret, provisioning_uri: `otpauth://totp/${pendingLabel}?secret=${pendingSecret}&issuer=SOY%20INTERNATIONAL&algorithm=SHA1&digits=6&period=30` });
  }
  const id = crypto.randomUUID(); const { salt, hash } = await hashAdminPassword(password);
  const secret = base32(crypto.getRandomValues(new Uint8Array(20)));
  const sealed = await encryptSecret(env, secret);
  if (!sealed) return json({ error: 'admin_setup_unavailable' }, 503);
  const at = now();
  const results = await env.DB.batch([
    env.DB.prepare('INSERT INTO admin_setup_state(id,admin_id,created_at) SELECT 1,?,? WHERE NOT EXISTS(SELECT 1 FROM admin_setup_state)').bind(id, at),
    env.DB.prepare(`INSERT INTO admin_users(id,email,password_hash,password_salt,role,mfa_secret_ciphertext,mfa_enabled,last_totp_counter,active,created_at,updated_at)
      SELECT ?,?,?,?,'Founder',?,0,-1,0,?,? WHERE EXISTS(SELECT 1 FROM admin_setup_state WHERE id=1 AND admin_id=?)`).bind(id, email, hash, salt, sealed, at, at, id)
  ]);
  if (!results[0]?.meta?.changes || !results[1]?.meta?.changes) return json({ error: 'bootstrap_already_used' }, 409);
  const label = encodeURIComponent(`SOY INTERNATIONAL Founder:${email}`);
  return json({ ok: true, email, totp_secret: secret, provisioning_uri: `otpauth://totp/${label}?secret=${secret}&issuer=SOY%20INTERNATIONAL&algorithm=SHA1&digits=6&period=30` });
}
async function bootstrapComplete(request, env) {
  if (!setupTokenValid(request, env)) return json({ error: 'bootstrap_unavailable' }, 404);
  const allowed = await rateAllowed(request, env, 'admin-bootstrap-complete', 6, 3600);
  if (allowed === null) return json({ error: 'admin_security_configuration_unavailable' }, 503);
  if (!allowed) return json({ error: 'rate_limited' }, 429);
  const body = await readBody(request); const email = String(body?.email || '').trim().toLowerCase();
  const row = await env.DB.prepare(`SELECT id,mfa_secret_ciphertext FROM admin_users WHERE email=? AND role='Founder' AND active=0 AND mfa_enabled=0`).bind(email).first();
  if (!row) return json({ error: 'bootstrap_unavailable' }, 404);
  const secret = await decryptSecret(env, row.mfa_secret_ciphertext);
  const counter = secret && await verifyAdminTotp(secret, body?.mfa_code, -1);
  if (counter === null || counter === false) return json({ error: 'invalid_mfa_code' }, 401);
  const codes = Array.from({ length: 10 }, newRecoveryCode);
  const statements = [env.DB.prepare(`UPDATE admin_users SET mfa_enabled=1,active=1,last_totp_counter=?,updated_at=? WHERE id=? AND active=0 AND mfa_enabled=0`).bind(counter, now(), row.id)];
  for (const code of codes) statements.push(env.DB.prepare('INSERT INTO admin_recovery_codes(admin_id,code_hash,created_at) VALUES(?,?,?)').bind(row.id, await adminDigest(code), now()));
  const results = await env.DB.batch(statements);
  if (!results[0]?.meta?.changes) return json({ error: 'bootstrap_unavailable' }, 409);
  await audit(env, row.id, 'admin_mfa_bootstrapped');
  return json({ ok: true, role: 'Founder', recovery_codes: codes });
}
async function login(request, env) {
  const allowed = await rateAllowed(request, env, 'admin-login', 8, 900);
  if (allowed === null) return json({ error: 'admin_security_configuration_unavailable' }, 503);
  if (!allowed) return json({ error: 'rate_limited' }, 429);
  if (!env.DB || !keyBytes(env)) return json({ error: 'admin_security_configuration_unavailable' }, 503);
  const body = await readBody(request); if (!body) return json({ error: 'invalid_request' }, 400);
  const email = String(body.email || '').trim().toLowerCase(); const password = String(body.password || '');
  const row = await env.DB.prepare(`SELECT id,email,password_hash,password_salt,role,mfa_secret_ciphertext,mfa_enabled,last_totp_counter,active
    FROM admin_users WHERE email=?`).bind(email).first();
  const dummySalt = b64url(new Uint8Array(16));
  const passwordOk = await verifyAdminPassword(password, row?.password_salt || dummySalt, row?.password_hash || '');
  if (!row || !row.active || !row.mfa_enabled || !passwordOk) return json({ error: 'invalid_credentials' }, 401);
  let counter = null;
  if (body.mfa_code) {
    const secret = await decryptSecret(env, row.mfa_secret_ciphertext);
    if (secret) counter = await verifyAdminTotp(secret, body.mfa_code, row.last_totp_counter);
    if (counter !== null) {
      const used = await env.DB.prepare('UPDATE admin_users SET last_totp_counter=?,updated_at=? WHERE id=? AND active=1 AND mfa_enabled=1 AND last_totp_counter<?').bind(counter, now(), row.id, counter).run();
      if (!used.meta.changes) counter = null;
    }
  }
  if (counter === null) {
    const code = String(body.recovery_code || '');
    if (!code) return json({ error: 'invalid_credentials' }, 401);
    const consumed = await env.DB.prepare('DELETE FROM admin_recovery_codes WHERE admin_id=? AND code_hash=?').bind(row.id, await adminDigest(code)).run();
    if (!consumed.meta.changes) return json({ error: 'invalid_credentials' }, 401);
    await audit(env, row.id, 'admin_recovery_code_used');
  }
  const token = b64url(crypto.getRandomValues(new Uint8Array(32))); const csrfToken = b64url(crypto.getRandomValues(new Uint8Array(24))); const at = now();
  await env.DB.prepare('INSERT INTO admin_sessions(session_hash,admin_id,csrf_token,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?,?)').bind(await adminDigest(token), row.id, csrfToken, at, at + SESSION_TTL, at).run();
  await audit(env, row.id, 'admin_login');
  return json({ ok: true, role: row.role, csrf_token: csrfToken }, 200, { 'set-cookie': cookie(token) });
}
async function logout(request, env, current) {
  if (!current || !csrf(request, current)) return json({ error: 'csrf_failed' }, 403);
  const token = parseCookie(request.headers.get('Cookie'), 'soyint_admin');
  await env.DB.prepare('DELETE FROM admin_sessions WHERE session_hash=?').bind(await adminDigest(token)).run();
  await audit(env, current.id, 'admin_logout');
  return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
}

async function universityAdmissionStats(env, url) {
  const status = url.searchParams.get('status') === 'verified' ? 'verified' : 'pending_review';
  const result = await env.DB.prepare(`SELECT id,public_id,program_ref,intake_year,applicant_count,admitted_count,source_name,methodology,private_source_reference,verification_status,public_visible,created_at,verified_at FROM university_admission_statistics WHERE verification_status=? ORDER BY intake_year DESC,created_at DESC LIMIT 100`).bind(status).all();
  return result.results || [];
}
async function createUniversityAdmissionStats(request, env, current) {
  if (!isRole(current, 'Admin')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  const body = await readBody(request);
  const publicId = String(body?.public_id || '').toUpperCase(), programRef = String(body?.program_ref || ''), year = Number(body?.intake_year);
  const applicants = Number(body?.applicant_count), admitted = Number(body?.admitted_count);
  const source = String(body?.source_name || '').trim().slice(0,160), methodology = String(body?.methodology || '').trim().slice(0,1000), reference = String(body?.private_source_reference || '').trim().slice(0,500);
  if (!body || !/^SOY-[A-Z0-9]{2,12}-[A-Z0-9]{3,16}$/.test(publicId) || programRef.length > 80 || !Number.isInteger(year) || year < 1900 || year > 2200 || !Number.isInteger(applicants) || applicants < 1 || applicants > 100000000 || !Number.isInteger(admitted) || admitted < 0 || admitted > applicants || !source || !methodology || !reference) return json({ error: 'invalid_admission_statistics' }, 422);
  const offer = programRef
    ? await env.DB.prepare("SELECT 1 AS ok FROM admin_universities u JOIN university_programs p ON p.university_id=u.id WHERE u.public_id=? AND u.status='Published' AND u.public_visible=1 AND p.id=? AND p.status='Published'").bind(publicId,programRef).first()
    : await env.DB.prepare("SELECT 1 AS ok FROM admin_universities WHERE public_id=? AND status='Published' AND public_visible=1").bind(publicId).first();
  if (!offer) return json({ error: 'published_offer_not_found' }, 404);
  const id = crypto.randomUUID(), at = now();
  try {
    await env.DB.prepare("INSERT INTO university_admission_statistics(id,public_id,program_ref,intake_year,applicant_count,admitted_count,source_name,methodology,private_source_reference,verification_status,public_visible,submitted_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,'pending_review',0,?,?)").bind(id,publicId,programRef,year,applicants,admitted,source,methodology,reference,current.id,at).run();
  } catch { return json({ error: 'duplicate_or_invalid_statistics' }, 409); }
  await audit(env,current.id,'university_admission_statistics_submitted',{target_id:id,public_id:publicId,intake_year:year});
  return json({ ok:true,id,verification_status:'pending_review',public_visible:false },201);
}
async function verifyUniversityAdmissionStats(request, env, current, id) {
  if (!isRole(current, 'Founder')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  const body = await readBody(request), row = await env.DB.prepare('SELECT id,applicant_count,admitted_count,source_name,methodology,private_source_reference,verification_status FROM university_admission_statistics WHERE id=?').bind(id).first();
  if (!row) return json({ error:'not_found' },404);
  if (body?.confirmation !== `VERIFY ${id}` || row.verification_status !== 'pending_review' || Number(row.applicant_count) < 10 || Number(row.admitted_count) > Number(row.applicant_count) || !row.source_name || !row.methodology || !row.private_source_reference) return json({ error:'verification_requirements_not_met' },422);
  await env.DB.prepare("UPDATE university_admission_statistics SET verification_status='verified',public_visible=1,verified_by=?,verified_at=? WHERE id=? AND verification_status='pending_review'").bind(current.id,new Date().toISOString(),id).run();
  await audit(env,current.id,'university_admission_statistics_verified',{target_id:id});
  return json({ ok:true,verification_status:'verified',public_visible:true });
}

async function listCertificates(env,url){
  const search=String(url.searchParams.get('q')||'').trim().slice(0,80),status=url.searchParams.get('status');
  if(status&&!['issued','revoked'].includes(status))return null;
  const clauses=[],values=[];
  if(search){clauses.push('(c.verification_id LIKE ? OR c.user_id LIKE ?)');values.push(`%${search}%`,`%${search}%`);}
  if(status){clauses.push('c.status=?');values.push(status);}
  const where=clauses.length?`WHERE ${clauses.join(' AND ')}`:'';
  const limit=listLimit(url.searchParams.get('limit'));
  const rows=await env.DB.prepare(`SELECT c.verification_id,c.level,c.issued_at,c.status,c.revoked_at,c.revocation_reason,u.display_name
    FROM learner_certificates c JOIN users u ON u.id=c.user_id ${where} ORDER BY c.issued_at DESC LIMIT ?`).bind(...values,limit).all();
  return rows.results||[];
}
async function coursePolicies(env){
  const rows=await env.DB.prepare('SELECT level,lesson_completion_percent,vocabulary_mastery_percent,writing_mastery_percent,final_exam_percent,policy_version,approval_source,approved_by_admin_id,approved_at FROM course_certification_policies ORDER BY level').all();
  return rows.results||[];
}
async function courseEvidenceRules(env){
  const rows=await env.DB.prepare('SELECT level,rule_version,status,rules_json,approved_by_admin_id,approved_at FROM course_evidence_rule_policies ORDER BY level').all();
  return(rows.results||[]).map(row=>({...row,rules:JSON.parse(row.rules_json)}));
}
async function approveCourseEvidenceRules(request,env,current,level){
  if(!isRole(current,'Founder'))return json({error:'forbidden'},403);
  if(!adminMutationAllowed(request,current))return json({error:'csrf_failed'},403);
  const allowed=await rateAllowed(request,env,'course-evidence-rules-approve',8,300);if(allowed===null)return json({error:'service_unavailable'},503);if(!allowed)return json({error:'rate_limited'},429);
  const body=await readBody(request);if(!body)return json({error:'invalid_request'},400);
  const row=await env.DB.prepare('SELECT rule_version,status,rules_json FROM course_evidence_rule_policies WHERE level=?').bind(level).first();if(!row)return json({error:'evidence_rules_not_found'},404);
  const confirmation=`APPROVE SOY-INT CERTIFICATION EVIDENCE RULES ${row.rule_version} FOR HSK ${level}`;
  if(row.status!=='pending_founder_approval')return json({error:'evidence_rules_already_approved'},409);
  if(body.confirmation!==confirmation)return json({error:'approval_confirmation_required',required_confirmation:confirmation},422);
  const at=now(),metadata=JSON.stringify({level,rule_version:row.rule_version});
  const writes=await env.DB.batch([
    env.DB.prepare("UPDATE course_evidence_rule_policies SET status='founder_approved',approved_by_admin_id=?,approved_at=? WHERE level=? AND status='pending_founder_approval' AND rule_version=?").bind(current.id,at,level,row.rule_version),
    env.DB.prepare("INSERT INTO course_evidence_rule_history(id,level,rule_version,status,rules_json,actor_admin_id,created_at) SELECT ?,?,?,'founder_approved',?,?,? WHERE changes()=1").bind(crypto.randomUUID(),level,row.rule_version,row.rules_json,current.id,at),
    env.DB.prepare("INSERT INTO admin_audit_events(admin_id,event,created_at,metadata_json) SELECT ?,'course_evidence_rules_approved',?,? WHERE changes()=1").bind(current.id,at,metadata)
  ]);
  if(!Number(writes[0]?.meta?.changes||0))return json({error:'evidence_rules_already_approved'},409);
  return json({ok:true,level,rule_version:row.rule_version,status:'founder_approved',approved_by_admin_id:current.id,approved_at:at});
}
async function updateCoursePolicy(request,env,current,level,remove=false){
  if(!isRole(current,'Founder'))return json({error:'forbidden'},403);
  if(!adminMutationAllowed(request,current))return json({error:'csrf_failed'},403);
  const allowed=await rateAllowed(request,env,'course-policy-write',8,300);if(allowed===null)return json({error:'service_unavailable'},503);if(!allowed)return json({error:'rate_limited'},429);
  const body=await readBody(request);if(!body)return json({error:'invalid_request'},400);
  if(remove){
    return json({error:'approved_certification_standard_cannot_be_removed'},409);
  }
  const values={lesson_completion_percent:Number(body.lesson_completion_percent),vocabulary_mastery_percent:Number(body.vocabulary_mastery_percent),writing_mastery_percent:Number(body.writing_mastery_percent),final_exam_percent:Number(body.final_exam_percent)};
  const version=String(body.policy_version||'');
  const newer=(next,previous)=>{const a=next.match(/^(\d+)\.(\d+)$/),b=previous.match(/^(\d+)\.(\d+)$/);return Boolean(a&&b&&(Number(a[1])>Number(b[1])||(Number(a[1])===Number(b[1])&&Number(a[2])>Number(b[2]))));};
  if(Object.values(values).some(value=>!Number.isInteger(value)||value<0||value>100)||!/^\d+\.\d+$/.test(version))return json({error:'invalid_certification_standard'},422);
  const previous=await env.DB.prepare('SELECT policy_version FROM course_certification_policies WHERE level=?').bind(level).first();
  if(!previous)return json({error:'policy_not_found'},404);
  const confirmation=`UPDATE HSK ${level} CERTIFICATION STANDARD TO VERSION ${version}`;
  if(!newer(version,String(previous.policy_version))||body.confirmation!==confirmation)return json({error:'approval_confirmation_required'},422);
  const at=now(),policyJson=JSON.stringify(values),metadata=JSON.stringify({level,policy_version:version,...values});
  const writes=await env.DB.batch([
    env.DB.prepare(`UPDATE course_certification_policies SET lesson_completion_percent=?,vocabulary_mastery_percent=?,writing_mastery_percent=?,final_exam_percent=?,policy_version=?,approval_source='Founder MFA approval',approved_by_admin_id=?,approved_at=? WHERE level=? AND policy_version=?`).bind(values.lesson_completion_percent,values.vocabulary_mastery_percent,values.writing_mastery_percent,values.final_exam_percent,version,current.id,at,level,previous.policy_version),
    env.DB.prepare("INSERT INTO course_certification_policy_history(id,level,policy_version,policy_json,event,approval_source,actor_admin_id,created_at) SELECT ?,?,?,?,'founder_updated','Founder MFA approval',?,? WHERE changes()=1").bind(crypto.randomUUID(),level,version,policyJson,current.id,at),
    env.DB.prepare("INSERT INTO admin_audit_events(admin_id,event,created_at,metadata_json) SELECT ?,'course_certification_policy_updated',?,? WHERE changes()=1").bind(current.id,at,metadata)
  ]);
  if(!Number(writes[0]?.meta?.changes||0))return json({error:'policy_update_failed'},503);
  return json({ok:true,level,policy_version:version,...values,approved_by_admin_id:current.id,approved_at:at});
}
async function revokeCertificate(request,env,current,verificationId){
  if(!isRole(current,'Founder'))return json({error:'forbidden'},403);
  if(!adminMutationAllowed(request,current))return json({error:'csrf_failed'},403);
  const allowed=await rateAllowed(request,env,'certificate-revoke',8,300);if(allowed===null)return json({error:'service_unavailable'},503);if(!allowed)return json({error:'rate_limited'},429);
  const body=await readBody(request),reason=String(body?.reason||'').trim();
  if(body?.confirmation!==`REVOKE ${verificationId}`||reason.length<10||reason.length>500)return json({error:'revocation_confirmation_required'},422);
  const row=await env.DB.prepare("SELECT id,status FROM learner_certificates WHERE verification_id=?").bind(verificationId).first();if(!row)return json({error:'not_found'},404);if(row.status!=='issued')return json({error:'already_revoked'},409);
  const at=now(),eventId=crypto.randomUUID(),metadata=JSON.stringify({target_id:verificationId});
  const writes=await env.DB.batch([
    env.DB.prepare("UPDATE learner_certificates SET status='revoked',revoked_at=?,revoked_by=?,revocation_reason=? WHERE id=? AND status='issued'").bind(at,current.id,reason,row.id),
    env.DB.prepare("INSERT INTO certificate_events(id,certificate_id,actor_admin_id,event,reason,created_at) SELECT ?,id,?,'revoked',?,? FROM learner_certificates WHERE id=? AND status='revoked' AND revoked_at=? AND revoked_by=?").bind(eventId,current.id,reason,at,row.id,at,current.id),
    env.DB.prepare("INSERT INTO admin_audit_events(admin_id,event,created_at,metadata_json) SELECT ?,'certificate_revoked',?,? WHERE EXISTS (SELECT 1 FROM learner_certificates WHERE id=? AND status='revoked' AND revoked_at=? AND revoked_by=?)").bind(current.id,at,metadata,row.id,at,current.id)
  ]);
  if(!Number(writes[0]?.meta?.changes||0))return json({error:'already_revoked'},409);
  return json({ok:true,verification_id:verificationId,status:'revoked',revoked_at:at});
}
async function manageUniversityPhoto(request,env,current,universityId,programId,operation){
  if(!isRole(current,'Editor'))return json({error:'forbidden'},403);
  const owner=await env.DB.prepare('SELECT u.author_admin_id FROM admin_universities u JOIN university_programs p ON p.university_id=u.id WHERE u.id=? AND p.id=?').bind(universityId,programId).first();
  if(!owner)return json({error:'not_found'},404);
  if(!isRole(current,'Admin')&&owner.author_admin_id!==current.id)return json({error:'forbidden'},403);
  if(operation==='preview'&&request.method==='GET'){

    const row=await env.DB.prepare(`SELECT a.bytes FROM university_program_photo_assets a JOIN university_program_photos p ON p.asset_sha256=a.sha256 JOIN university_programs g ON g.id=p.program_id WHERE g.id=? AND g.university_id=?`).bind(programId,universityId).first();
    return row?new Response(row.bytes,{headers:{'content-type':'image/webp','cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox"}}):json({error:'not_found'},404);
  }
  if(operation==='publish'&&request.method==='POST'){
    if(!isRole(current,'Founder'))return json({error:'forbidden'},403);
    if(!adminMutationAllowed(request,current))return json({error:'csrf_failed'},403);
    const body=await readBody(request);if(body?.confirmation!==`PUBLISH PHOTO ${programId}`||body?.rights_confirmed!==true)return json({error:'photo_approval_confirmation_required'},422);
    const updated=await env.DB.prepare("UPDATE university_program_photos SET verified_by_founder=1,published=1,rights_confirmed=1,rights_status='founder_confirmed',publication_status='Published',approved_by=?,updated_at=? WHERE program_id=? AND university_id=? AND EXISTS(SELECT 1 FROM university_programs WHERE id=? AND university_id=?)").bind(current.id,now(),programId,universityId,programId,universityId).run();
    if(!updated.meta.changes)return json({error:'not_found'},404);
    await audit(env,current.id,'university_photo_published',{target_id:programId});return json({ok:true,published:true});
  }
  if(request.method==='DELETE'){
    if(!adminMutationAllowed(request,current))return json({error:'csrf_failed'},403);
    const photo=await env.DB.prepare('SELECT asset_sha256 FROM university_program_photos WHERE program_id=?').bind(programId).first();
    if(!photo)return json({ok:true});
    await env.DB.batch([
      env.DB.prepare('DELETE FROM university_program_photos WHERE program_id=? AND EXISTS(SELECT 1 FROM university_programs WHERE id=? AND university_id=?)').bind(programId,programId,universityId),
      env.DB.prepare('DELETE FROM university_program_photo_assets WHERE sha256=? AND NOT EXISTS(SELECT 1 FROM university_program_photos WHERE asset_sha256=?)').bind(photo.asset_sha256,photo.asset_sha256),
      env.DB.prepare('INSERT INTO admin_audit_events(admin_id,event,created_at,metadata_json) VALUES(?,?,?,?)').bind(current.id,'university_photo_removed',now(),JSON.stringify({program_id:programId}))
    ]);
    return json({ok:true});
  }
  if(request.method!=='POST')return json({error:'method_not_allowed'},405);
  if(!adminMutationAllowed(request,current))return json({error:'csrf_failed'},403);
  const kind=request.headers.get('x-soy-photo-kind');if(!['campus','city'].includes(kind))return json({error:'invalid_image_kind'},422);
  const lengthHeader=request.headers.get('content-length');const length=lengthHeader===null?null:Number(lengthHeader);
  if(length!==null&&(!Number.isSafeInteger(length)||length<16||length>524288)||request.headers.get('content-type')!=='image/webp')return json({error:'invalid_image'},422);
  const allowed=await rateAllowed(request,env,'university-photo-upload',12,300);if(allowed===null)return json({error:'service_unavailable'},503);if(!allowed)return json({error:'rate_limited'},429);
  const bytes=new Uint8Array(await request.arrayBuffer());
  if(bytes.length<25||bytes.length>524288||String.fromCharCode(...bytes.slice(0,4))!=='RIFF'||new DataView(bytes.buffer,bytes.byteOffset+4,4).getUint32(0,true)!==bytes.length-8||String.fromCharCode(...bytes.slice(8,12))!=='WEBP')return json({error:'invalid_image'},422);
  // Reject metadata-bearing WebP chunks; the browser re-encodes images before upload.
  let hasImageChunk=false;for(let offset=12;offset+8<=bytes.length;){const kind=String.fromCharCode(...bytes.slice(offset,offset+4));const size=new DataView(bytes.buffer,bytes.byteOffset+offset+4,4).getUint32(0,true);if(['EXIF','XMP ','ICCP'].includes(kind))return json({error:'image_metadata_not_allowed'},422);if(offset+8+size>bytes.length)return json({error:'invalid_image'},422);if((kind==='VP8 '&&size>=10)||(kind==='VP8L'&&size>=5)||(kind==='VP8X'&&size>=10))hasImageChunk=true;offset+=8+size+(size%2);}
  if(!hasImageChunk)return json({error:'invalid_image'},422);
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));const sha=[...digest].map(v=>v.toString(16).padStart(2,'0')).join('');
  const parent=await env.DB.prepare("SELECT id FROM university_programs WHERE id=? AND university_id=? AND status!='Archived'").bind(programId,universityId).first();if(!parent)return json({error:'not_found'},404);
  const at=now();
  const previous=await env.DB.prepare('SELECT asset_sha256 FROM university_program_photos WHERE program_id=?').bind(programId).first();
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO university_program_photo_assets(sha256,mime_type,bytes,created_at) VALUES(?,'image/webp',?,?)").bind(sha,bytes,at),
    env.DB.prepare("INSERT INTO university_program_photos(id,university_id,program_id,asset_path,image_kind,rights_status,publication_status,created_by,created_at,updated_at,asset_sha256,verified_by_founder,published,rights_confirmed) VALUES(?,?,?,?,?,'unverified','Draft',?,?,?, ?,0,0,0) ON CONFLICT(program_id) DO UPDATE SET asset_path=excluded.asset_path,image_kind=excluded.image_kind,rights_status='unverified',publication_status='Draft',approved_by=NULL,updated_at=excluded.updated_at,asset_sha256=excluded.asset_sha256,verified_by_founder=0,published=0,rights_confirmed=0").bind(crypto.randomUUID(),universityId,programId,`assets/university-photos/${sha}.webp`,kind,current.id,at,at,sha),
    env.DB.prepare('DELETE FROM university_program_photo_assets WHERE sha256=? AND ? IS NOT NULL AND sha256<>? AND NOT EXISTS(SELECT 1 FROM university_program_photos WHERE asset_sha256=?)').bind(previous?.asset_sha256||'',previous?.asset_sha256||null,sha,previous?.asset_sha256||''),
    env.DB.prepare('INSERT INTO admin_audit_events(admin_id,event,created_at,metadata_json) VALUES(?,?,?,?)').bind(current.id,'university_photo_uploaded',at,JSON.stringify({program_id:programId,sha256:sha}))
  ]);
  return json({ok:true,preview_url:`/api/v1/admin/universities/${encodeURIComponent(universityId)}/programmes/${encodeURIComponent(programId)}/photo/preview`,sha256:sha});
}

async function importLegacyUniversitySupplierRecoveryForTests(request, env, current, expectedCandidateSha256, expectedPayloadSha256, expectedRecordCount) {
  if (!isRole(current, 'Founder')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  const parsed = await readBoundedJson(request, 2_000_000);
  if (parsed.tooLarge) return json({ error: 'request_too_large' }, 413);
  const body = parsed.value;
  if (!body || body.candidate_sha256 !== expectedCandidateSha256 || !/^[a-f0-9]{64}$/.test(expectedCandidateSha256 || '') || !Array.isArray(body.records) || !Number.isInteger(expectedRecordCount) || body.records.length !== expectedRecordCount) return json({ error: 'invalid_recovery_candidate' }, 422);
  const programIds = new Set(), publicCodes = new Set();
  for (const row of body.records) {
    if (!row || Object.keys(row).some(key => !['program_id','soy_program_code','source_provenance','supplier_reported'].includes(key)) || typeof row.program_id !== 'string' || row.program_id.length < 1 || row.program_id.length > 120 || !/^[A-Z0-9][A-Z0-9-]{5,79}$/.test(row.soy_program_code) || programIds.has(row.program_id) || publicCodes.has(row.soy_program_code) || !validSupplierRecoveryReport(row.supplier_reported) || !validPrivateSourceProvenance(row.source_provenance)) return json({ error: 'invalid_recovery_record' }, 422);
    programIds.add(row.program_id); publicCodes.add(row.soy_program_code);
  }
  let submittedPayloadSha256;
  try { submittedPayloadSha256 = await sha256Hex(stableCanonicalJson({ candidate_sha256: body.candidate_sha256, records: body.records })); }
  catch { return json({ error: 'invalid_recovery_payload' }, 422); }
  if (!/^[a-f0-9]{64}$/.test(expectedPayloadSha256) || submittedPayloadSha256 !== expectedPayloadSha256) return json({ error: 'recovery_payload_digest_mismatch' }, 422);
  const input = JSON.stringify(body.records);
  const updateSql = `WITH incoming(payload) AS (VALUES (?)),
    candidate_rows AS (SELECT value,json_extract(value,'$.program_id') AS program_id,json_extract(value,'$.soy_program_code') AS soy_program_code FROM incoming,json_each(incoming.payload)),
    validation AS (SELECT count(*) AS row_count,count(DISTINCT r.program_id) AS program_count,count(DISTINCT r.soy_program_code) AS code_count,
      sum(CASE WHEN p.id IS NOT NULL AND cr.internal_program_id IS NOT NULL AND cr.university_id=p.university_id AND u.id=p.university_id AND lower(trim(json_extract(r.value,'$.source_provenance.identity_evidence.source_identity'))) IN (lower(trim(u.name)),lower(trim(u.name_en)),lower(trim(u.name_zh)),lower(trim(u.name_ru)),lower(trim(u.name_tj))) AND u.status='Published' AND u.public_visible=1 AND p.status='Published' AND p.offer_status='Available' AND (p.supplier_reported_json IS NULL OR json_extract(p.supplier_reported_json,'$.candidate_sha256')=?) AND (sp.program_id IS NULL OR sp.candidate_sha256=?) THEN 1 ELSE 0 END) AS valid_count
      FROM candidate_rows r LEFT JOIN university_programs p ON p.id=r.program_id LEFT JOIN university_program_code_registry cr ON cr.internal_program_id=p.id AND cr.soy_program_code=r.soy_program_code LEFT JOIN admin_universities u ON u.id=p.university_id LEFT JOIN university_program_source_provenance sp ON sp.program_id=p.id)
    UPDATE university_programs AS p SET supplier_reported_json=json_set((SELECT json_extract(r.value,'$.supplier_reported') FROM candidate_rows r WHERE r.program_id=p.id),'$.candidate_sha256',?)
    WHERE p.id IN (SELECT program_id FROM candidate_rows) AND (SELECT row_count=? AND program_count=? AND code_count=? AND valid_count=? FROM validation) RETURNING id`;
  const provenanceSql = `WITH incoming(payload) AS (VALUES (?)), candidate_rows AS (SELECT value,json_extract(value,'$.program_id') AS program_id FROM incoming,json_each(incoming.payload)),
    validation AS (SELECT count(*) AS row_count,count(DISTINCT r.program_id) AS program_count,
      sum(CASE WHEN p.id IS NOT NULL AND cr.internal_program_id IS NOT NULL AND cr.soy_program_code=json_extract(r.value,'$.soy_program_code') AND cr.university_id=p.university_id AND u.id=p.university_id AND lower(trim(json_extract(r.value,'$.source_provenance.identity_evidence.source_identity'))) IN (lower(trim(u.name)),lower(trim(u.name_en)),lower(trim(u.name_zh)),lower(trim(u.name_ru)),lower(trim(u.name_tj))) AND u.status='Published' AND u.public_visible=1 AND p.status='Published' AND p.offer_status='Available' THEN 1 ELSE 0 END) AS valid_count
      FROM candidate_rows r LEFT JOIN university_programs p ON p.id=r.program_id LEFT JOIN university_program_code_registry cr ON cr.internal_program_id=p.id LEFT JOIN admin_universities u ON u.id=p.university_id)
    INSERT INTO university_program_source_provenance(program_id,candidate_sha256,provenance_json,updated_at)
    SELECT r.program_id,?,json_set(json_extract(r.value,'$.source_provenance'),'$.candidate_sha256',?),?
    FROM candidate_rows r WHERE (SELECT row_count=? AND program_count=? AND valid_count=? FROM validation)
    ON CONFLICT(program_id) DO UPDATE SET candidate_sha256=excluded.candidate_sha256,provenance_json=excluded.provenance_json,updated_at=excluded.updated_at
    WHERE university_program_source_provenance.candidate_sha256=excluded.candidate_sha256`;
  const at = now();
  const auditSql = `INSERT OR IGNORE INTO university_catalogue_recovery_batches(candidate_sha256,expected_records,applied_records,created_by,created_at)
    SELECT ?,?,count(*),?,? FROM university_programs p JOIN university_program_source_provenance sp ON sp.program_id=p.id WHERE json_extract(p.supplier_reported_json,'$.candidate_sha256')=? AND sp.candidate_sha256=? HAVING count(*)=?`;
  const [updated] = await env.DB.batch([
    env.DB.prepare(updateSql).bind(input, body.candidate_sha256, body.candidate_sha256, body.candidate_sha256, expectedRecordCount, expectedRecordCount, expectedRecordCount, expectedRecordCount),
    env.DB.prepare(provenanceSql).bind(input, body.candidate_sha256, body.candidate_sha256, at, expectedRecordCount, expectedRecordCount, expectedRecordCount),
    env.DB.prepare(auditSql).bind(body.candidate_sha256, expectedRecordCount, current.id, at, body.candidate_sha256, body.candidate_sha256, expectedRecordCount),
  ]);
  const applied = Number(updated.meta?.changes) || (Array.isArray(updated.results) ? updated.results.length : 0);
  if (applied !== expectedRecordCount) return json({ error: 'recovery_precondition_failed' }, 409);
  await audit(env, current.id, 'university_supplier_recovery_imported', { candidate_sha256: body.candidate_sha256, records: applied });
  return json({ ok: true, candidate_sha256: body.candidate_sha256, records: applied, status: 'supplier_reported_unverified' });
}

export async function __testImportUniversitySupplierRecovery(request, env, current, expectedPayloadSha256, expectedRecordCount) {
  const body = await request.clone().json().catch(() => null);
  return importLegacyUniversitySupplierRecoveryForTests(request, env, current, body?.candidate_sha256, expectedPayloadSha256, expectedRecordCount ?? body?.records?.length);
}

const RECOVERY_V2_GATE_VALUES = Object.freeze({
  identity: new Set(['confirmed', 'high_confidence_pending', 'unresolved']),
  offer: new Set(['verified', 'unverified', 'conflicting']),
  localization: new Set(['human_reviewed', 'english_source_verified', 'pending']),
  photo: new Set(['none', 'unapproved']),
  intake: new Set(['verified_current', 'verified_closed', 'unconfirmed', 'expired', 'unsupported', 'conflicting'])
});
function validRecoveryReviewSnapshot(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 5 && Object.keys(RECOVERY_V2_GATE_VALUES).every(key =>
      Object.hasOwn(value, key) && RECOVERY_V2_GATE_VALUES[key].has(value[key])));
}
function recoveryBatchDigests(body) {
  const payload = {
    schema_version: 2,
    candidate_sha256: body.candidate_sha256,
    source_workbook_sha256: body.source_workbook_sha256,
    source_mapping_sha256: body.source_mapping_sha256,
    records: body.records
  };
  return sha256Hex(stableCanonicalJson(payload)).then(payloadSha => sha256Hex(stableCanonicalJson({
    schema_version: 2,
    candidate_sha256: body.candidate_sha256,
    source_workbook_sha256: body.source_workbook_sha256,
    source_mapping_sha256: body.source_mapping_sha256,
    record_count: body.records.length,
    payload_sha256: payloadSha
  })).then(batchId => ({ payloadSha, batchId })));
}
function validWorkbookV2Record(record, body) {
  if (!record || typeof record !== 'object' || Array.isArray(record) ||
      Object.keys(record).some(key => !['program_id','soy_program_code','expected_university_id','supplier_reported','source_provenance','review_snapshot'].includes(key)) ||
      typeof record.program_id !== 'string' || record.program_id.length < 1 || record.program_id.length > 120 ||
      record.expected_university_id !== undefined && (typeof record.expected_university_id !== 'string' || record.expected_university_id.length < 1 || record.expected_university_id.length > 120) ||
      !/^[A-Z0-9][A-Z0-9-]{5,79}$/.test(record.soy_program_code || '') ||
      !validSupplierRecoveryReport(record.supplier_reported) || !validPrivateSourceProvenance(record.source_provenance) ||
      !validRecoveryReviewSnapshot(record.review_snapshot)) return false;
  const provenance = record.source_provenance;
  if (provenance.schema !== 'soy_catalogue_source_provenance_v2' ||
      provenance.source_workbook_sha256 !== body.source_workbook_sha256 ||
      provenance.source_to_soy_mapping_sha256 !== body.source_mapping_sha256 ||
      provenance.source_workbook_worksheet !== 'Programs' ||
      provenance.source_workbook_sha256_status !== 'source_workbook_hash_verified') return false;
  const workbookRefs = Object.values(provenance.field_sources).flat().filter(ref => ref?.source_kind === 'workbook' && ref.verification_status === 'source_workbook_hash_verified');
  if (workbookRefs.length === 0) return false;
  const identity = provenance.identity_evidence;
  const confirmedIdentityStatuses = new Set([
    'name explicitly present in DOCX; institution identity confirmed from official international college pages',
    'name explicitly present in DOCX; institution identity confirmed from official CIE admissions pages'
  ]);
  if (record.review_snapshot.identity === 'confirmed' && !confirmedIdentityStatuses.has(identity.status)) return false;
  if (record.review_snapshot.identity !== 'confirmed' && confirmedIdentityStatuses.has(identity.status)) return false;
  return true;
}
async function recoveryRegistryMatches(env, records) {
  const input = JSON.stringify(records);
  const sql = `WITH incoming(payload) AS (VALUES (?)), rows AS (
    SELECT value,json_extract(value,'$.program_id') AS program_id,json_extract(value,'$.soy_program_code') AS code,
      json_extract(value,'$.expected_university_id') AS expected_university_id,
      json_extract(value,'$.review_snapshot.identity') AS identity_status,
      lower(trim(json_extract(value,'$.source_provenance.identity_evidence.source_identity'))) AS source_identity
    FROM incoming,json_each(incoming.payload))
    SELECT r.program_id,r.code,r.expected_university_id,p.university_id AS resolved_university_id,
      CASE WHEN p.id IS NOT NULL AND cr.internal_program_id=p.id AND cr.soy_program_code=r.code AND cr.university_id=p.university_id
        AND (r.expected_university_id IS NULL OR p.university_id=r.expected_university_id) AND u.id=p.university_id AND u.status!='Archived' AND p.status!='Archived'
        AND (r.identity_status!='confirmed' OR r.source_identity IN (lower(trim(u.name)),lower(trim(u.name_en)),lower(trim(u.name_zh)),lower(trim(u.name_ru)),lower(trim(u.name_tj))))
        THEN 1 ELSE 0 END AS linked
    FROM rows r LEFT JOIN university_programs p ON p.id=r.program_id
      LEFT JOIN university_program_code_registry cr ON cr.internal_program_id=p.id AND cr.soy_program_code=r.code
      LEFT JOIN admin_universities u ON u.id=p.university_id`;
  const result = await env.DB.prepare(sql).bind(input).all();
  return { rows: result.results || [], row_count: result.results?.length || 0, linked_count: (result.results || []).filter(row => Number(row.linked) === 1).length };
}
function recoverySnapshotBlockers(snapshot) {
  const blockers = [];
  if (snapshot.identity !== 'confirmed') blockers.push('identity_not_confirmed');
  if (snapshot.offer !== 'verified') blockers.push(snapshot.offer === 'conflicting' ? 'supplier_offer_conflict' : 'supplier_offer_unverified');
  if (!['human_reviewed','english_source_verified'].includes(snapshot.localization)) blockers.push('localization_pending_human_review');
  if (snapshot.photo === 'unapproved') blockers.push('photo_unapproved');
  if (['unsupported','conflicting'].includes(snapshot.intake)) blockers.push(snapshot.intake === 'conflicting' ? 'intake_conflict' : 'intake_unverified');
  return blockers;
}
function fromHex(value) {
  if (!/^(?:[a-f0-9]{2})+$/i.test(value || '')) return null;
  return Uint8Array.from(value.match(/.{2}/g), byte => Number.parseInt(byte, 16));
}
async function recoveryApprovalSignatureValid(env, approval, signature) {
  if (typeof env.UNIVERSITY_CATALOGUE_RECOVERY_APPROVAL_KEY !== 'string' || env.UNIVERSITY_CATALOGUE_RECOVERY_APPROVAL_KEY.length < 32) return false;
  const supplied = fromHex(signature);
  if (!supplied || supplied.length !== 32) return false;
  try {
    const key = await crypto.subtle.importKey('raw', encoder.encode(env.UNIVERSITY_CATALOGUE_RECOVERY_APPROVAL_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify('HMAC', key, supplied, encoder.encode(stableCanonicalJson(approval)));
  } catch { return false; }
}
function validRecoveryApproval(approval, batch, stagedRows) {
  if (!approval || typeof approval !== 'object' || Array.isArray(approval) ||
      Object.keys(approval).sort().join(',') !== 'approved_at,batch_id,criteria_version,payload_sha256,records,schema_version' ||
      approval.schema_version !== 2 || approval.criteria_version !== 'soy-university-release-v2' ||
      approval.batch_id !== batch.batch_id || approval.payload_sha256 !== batch.payload_sha256 ||
      !Number.isInteger(approval.approved_at) || approval.approved_at < now() - 90 * 86400 || approval.approved_at > now() + 300 ||
      !Array.isArray(approval.records) || approval.records.length !== stagedRows.length) return false;
  const byId = new Map(stagedRows.map(row => [row.program_id, row]));
  const seen = new Set();
  for (const item of approval.records) {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        Object.keys(item).sort().join(',') !== 'expected_university_id,gates,program_id,public_record,reviews,soy_program_code' ||
        seen.has(item.program_id)) return false;
    seen.add(item.program_id);
    const staged = byId.get(item.program_id);
    if (!staged || item.soy_program_code !== staged.soy_program_code || item.expected_university_id !== staged.expected_university_id) return false;
    if (!item.gates || Object.keys(item.gates).sort().join(',') !== 'identity,intake,localization,offer,photo' ||
        Object.entries(item.gates).some(([key, value]) => !RECOVERY_V2_GATE_VALUES[key]?.has(value)) ||
        item.gates.identity !== 'confirmed' || item.gates.offer !== 'verified' || !['human_reviewed','english_source_verified'].includes(item.gates.localization) || item.gates.photo !== 'none' || ['unsupported','conflicting'].includes(item.gates.intake)) return false;
    if (!item.reviews || Object.keys(item.reviews).sort().join(',') !== 'identity,intake,localization,offer,photo') return false;
    for (const category of ['identity', 'offer', 'localization', 'intake', 'photo']) {
      const review = item.reviews[category];
      if (!review || Object.keys(review).sort().join(',') !== 'evidence_sha256,reviewer_id' ||
          typeof review.reviewer_id !== 'string' || !/^[A-Za-z0-9._@-]{3,160}$/.test(review.reviewer_id) ||
          !/^[a-f0-9]{64}$/.test(review.evidence_sha256 || '')) return false;
    }
    const publicRecord = item.public_record;
    if (!publicRecord || Object.keys(publicRecord).sort().join(',') !== 'availability_status,fees,intake_application_deadline,intake_label,intake_start,name_en,name_ru,name_tj,name_zh,source_reference,verified_at' ||
        typeof publicRecord.name_en !== 'string' || !publicRecord.name_en.trim() || publicRecord.name_en.length > 240 ||
        ['name_zh','name_ru','name_tj'].some(key => publicRecord[key] !== null && (typeof publicRecord[key] !== 'string' || publicRecord[key].length > 240)) ||
        item.gates.localization === 'english_source_verified' && ['name_zh','name_ru','name_tj'].some(key => publicRecord[key] !== null) ||
        ['intake_label','source_reference'].some(key => typeof publicRecord[key] !== 'string' || !publicRecord[key].trim() || publicRecord[key].length > 600) ||
        !['open','closed','upcoming','unconfirmed'].includes(publicRecord.availability_status) ||
        !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z)?$/.test(publicRecord.verified_at || '') ||
        publicRecord.intake_start !== null && !/^\d{4}-\d{2}(?:-\d{2})?$/.test(publicRecord.intake_start) ||
        publicRecord.intake_application_deadline !== null && !/^\d{4}-\d{2}-\d{2}$/.test(publicRecord.intake_application_deadline) ||
        !Array.isArray(publicRecord.fees) || publicRecord.fees.length < 2 || publicRecord.fees.length > 10) return false;
    const feeTypes = new Set();
    for (const fee of publicRecord.fees) {
      if (!fee || Object.keys(fee).sort().join(',') !== 'amount,currency,fee_period,fee_type,source_kind,source_reference' ||
          !['application','tuition','accommodation','insurance'].includes(fee.fee_type) || feeTypes.has(fee.fee_type) ||
          typeof fee.amount !== 'number' || !Number.isFinite(fee.amount) || fee.amount < 0 || !/^[A-Z]{3}$/.test(fee.currency || '') ||
          typeof fee.fee_period !== 'string' || !fee.fee_period.trim() || fee.fee_period.length > 120 ||
          !['official','supplier'].includes(fee.source_kind) || typeof fee.source_reference !== 'string' || !/^https:\/\//.test(fee.source_reference) || fee.source_reference.length > 600) return false;
      feeTypes.add(fee.fee_type);
    }
    if (!feeTypes.has('application') || !feeTypes.has('tuition')) return false;
    if (publicRecord.availability_status === 'open' && (!publicRecord.intake_application_deadline || publicRecord.intake_application_deadline < new Date().toISOString().slice(0, 10))) return false;
  }
  return seen.size === stagedRows.length;
}
async function submitUniversityRecoveryAcceptance(request, env, current, batchId) {
  if (!isRole(current, 'Founder')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  if (env.UNIVERSITY_CATALOGUE_RECOVERY_V2_ENABLED !== 'true') return json({ error: 'recovery_v2_disabled' }, 404);
  const parsed = await readBoundedJson(request, 512_000);
  if (parsed.tooLarge) return json({ error: 'request_too_large' }, 413);
  const body = parsed.value;
  if (!body || Object.keys(body).sort().join(',') !== 'approval,signature' || typeof body.signature !== 'string') return json({ error: 'invalid_recovery_acceptance' }, 422);
  const batch = await env.DB.prepare('SELECT batch_id,payload_sha256,record_count,state FROM university_catalogue_recovery_v2_batches WHERE batch_id=?').bind(batchId).first();
  if (!batch) return json({ error: 'recovery_batch_not_found' }, 404);
  const stagedRows = await env.DB.prepare('SELECT program_id,soy_program_code,expected_university_id,review_snapshot_json FROM university_catalogue_recovery_v2_records WHERE batch_id=? ORDER BY program_id').bind(batchId).all();
  if (Number(batch.record_count) !== stagedRows.results.length || !validRecoveryApproval(body.approval, batch, stagedRows.results)) return json({ error: 'invalid_recovery_acceptance' }, 422);
  for (const row of stagedRows.results) {
    const snapshot = JSON.parse(row.review_snapshot_json);
    const approved = body.approval.records.find(item => item.program_id === row.program_id);
    if (Object.entries(approved.gates).some(([key, value]) => value !== snapshot[key])) return json({ error: 'recovery_acceptance_snapshot_mismatch' }, 409);
    if (recoverySnapshotBlockers(snapshot).length) return json({ error: 'recovery_record_not_eligible' }, 409);
  }
  if (!await recoveryApprovalSignatureValid(env, body.approval, body.signature)) return json({ error: 'trusted_acceptance_signature_invalid' }, 403);
  const approvalSha = await sha256Hex(stableCanonicalJson(body.approval));
  try {
    await env.DB.prepare('INSERT INTO university_catalogue_recovery_v2_approvals(batch_id,payload_sha256,approval_sha256,approval_json,signature,approved_by,approved_at) VALUES(?,?,?,?,?,?,?)')
      .bind(batchId, batch.payload_sha256, approvalSha, stableCanonicalJson(body.approval), body.signature, current.id, body.approval.approved_at).run();
  } catch {
    const existing = await env.DB.prepare('SELECT approval_sha256 FROM university_catalogue_recovery_v2_approvals WHERE batch_id=?').bind(batchId).first();
    if (existing?.approval_sha256 === approvalSha) return json({ ok: true, batch_id: batchId, approval_sha256: approvalSha, idempotent: true });
    return json({ error: 'recovery_acceptance_already_registered' }, 409);
  }
  await audit(env, current.id, 'university_recovery_v2_acceptance_registered', { batch_id: batchId, approval_sha256: approvalSha });
  return json({ ok: true, batch_id: batchId, approval_sha256: approvalSha, idempotent: false });
}
async function handleUniversityRecoveryBatchV2(request, env, current) {
  if (!isRole(current, 'Founder')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  if (env.UNIVERSITY_CATALOGUE_RECOVERY_V2_ENABLED !== 'true') return json({ error: 'recovery_v2_disabled' }, 404);
  const parsed = await readBoundedJson(request, 2_000_000);
  if (parsed.tooLarge) return json({ error: 'request_too_large' }, 413);
  const body = parsed.value;
  const allowedTop = ['schema_version','action','candidate_sha256','source_workbook_sha256','source_mapping_sha256','record_count','payload_sha256','batch_id','records'];
  if (!body || Object.keys(body).some(key => !allowedTop.includes(key)) || body.schema_version !== 2 || !['dry_run','register'].includes(body.action) ||
      !/^[a-f0-9]{64}$/.test(body.candidate_sha256 || '') || body.source_workbook_sha256 !== UNIVERSITY_RECOVERY_SOURCE_WORKBOOK_SHA256 ||
      body.source_mapping_sha256 !== UNIVERSITY_RECOVERY_SOURCE_MAPPING_SHA256 || !Array.isArray(body.records) ||
      !Number.isInteger(body.record_count) || body.record_count !== body.records.length || body.record_count < 1 || body.record_count > UNIVERSITY_RECOVERY_V2_MAX_RECORDS ||
      !/^[a-f0-9]{64}$/.test(body.payload_sha256 || '') || !/^[a-f0-9]{64}$/.test(body.batch_id || '')) return json({ error: 'invalid_recovery_batch' }, 422);
  const programIds = new Set(), publicCodes = new Set();
  for (const record of body.records) {
    if (!validWorkbookV2Record(record, body) || programIds.has(record.program_id) || publicCodes.has(record.soy_program_code)) return json({ error: 'invalid_recovery_record' }, 422);
    programIds.add(record.program_id); publicCodes.add(record.soy_program_code);
  }
  let digests;
  try { digests = await recoveryBatchDigests(body); } catch { return json({ error: 'invalid_recovery_payload' }, 422); }
  if (body.payload_sha256 !== digests.payloadSha || body.batch_id !== digests.batchId) return json({ error: 'recovery_batch_digest_mismatch' }, 422);
  const linked = await recoveryRegistryMatches(env, body.records);
  if (Number(linked?.row_count) !== body.record_count || Number(linked?.linked_count) !== body.record_count) return json({ error: 'recovery_registry_link_mismatch' }, 409);
  const resolvedUniversityIds = new Map(linked.rows.map(row => [row.program_id, row.resolved_university_id]));
  const blockers = [...new Set(body.records.flatMap(record => recoverySnapshotBlockers(record.review_snapshot)))];
  if (body.action === 'dry_run') return json({
    ok: true, schema_version: 2, action: 'dry_run', batch_id: body.batch_id, payload_sha256: body.payload_sha256,
    record_count: body.record_count, linked_records: Number(linked.linked_count), staged_private_records: 0,
    publishable_records: 0, blockers: blockers.length ? blockers : ['trusted_release_acceptance_missing']
  });
  const existing = await env.DB.prepare('SELECT batch_id,payload_sha256,record_count,state FROM university_catalogue_recovery_v2_batches WHERE batch_id=?').bind(body.batch_id).first();
  if (existing) {
    const storedCount = await env.DB.prepare('SELECT count(*) AS n FROM university_catalogue_recovery_v2_records WHERE batch_id=?').bind(body.batch_id).first();
    if (existing.payload_sha256 !== body.payload_sha256 || Number(existing.record_count) !== body.record_count || Number(storedCount?.n) !== body.record_count) return json({ error: 'recovery_batch_id_conflict' }, 409);
    return json({ ok: true, schema_version: 2, action: 'register', batch_id: body.batch_id, record_count: body.record_count, state: existing.state, idempotent: true, publishable_records: 0 });
  }
  const overlap = await env.DB.prepare(`SELECT count(*) AS n FROM university_catalogue_recovery_v2_records staged
    JOIN json_each(?) incoming ON staged.program_id=json_extract(incoming.value,'$.program_id')
    WHERE staged.source_candidate_sha256=?`).bind(JSON.stringify(body.records), body.candidate_sha256).first();
  if (Number(overlap?.n)) return json({ error: 'recovery_record_already_staged' }, 409);
  const at = now();
  const statements = [env.DB.prepare(`INSERT INTO university_catalogue_recovery_v2_batches
    (batch_id,payload_sha256,source_candidate_sha256,source_workbook_sha256,source_mapping_sha256,record_count,state,created_by,created_at)
    VALUES(?,?,?,?,?,?,'staged_private',?,?)`).bind(body.batch_id, body.payload_sha256, body.candidate_sha256, body.source_workbook_sha256, body.source_mapping_sha256, body.record_count, current.id, at)];
  for (const record of body.records) statements.push(env.DB.prepare(`INSERT INTO university_catalogue_recovery_v2_records
    (batch_id,source_candidate_sha256,program_id,soy_program_code,expected_university_id,supplier_reported_json,provenance_json,review_snapshot_json,state,created_at)
    VALUES(?,?,?,?,?,?,?,?,'staged_private',?)`).bind(body.batch_id, body.candidate_sha256, record.program_id, record.soy_program_code, resolvedUniversityIds.get(record.program_id),
      JSON.stringify(record.supplier_reported), JSON.stringify(record.source_provenance), JSON.stringify(record.review_snapshot), at));
  await env.DB.batch(statements);
  await audit(env, current.id, 'university_recovery_v2_batch_staged', { batch_id: body.batch_id, candidate_sha256: body.candidate_sha256, records: body.record_count });
  return json({ ok: true, schema_version: 2, action: 'register', batch_id: body.batch_id, payload_sha256: body.payload_sha256,
    record_count: body.record_count, state: 'staged_private', idempotent: false, publishable_records: 0, blockers: blockers.length ? blockers : ['trusted_release_acceptance_missing'] });
}
// Copy the already registered workbook evidence into private columns. This does
// not change programme names, publication state, fees, intakes or visibility.
async function applyUniversityRecoveryPrivateV2(request, env, current, batchId) {
  if (!isRole(current, 'Founder')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  if (env.UNIVERSITY_CATALOGUE_RECOVERY_V2_ENABLED !== 'true') return json({ error: 'recovery_v2_disabled' }, 404);
  const parsed = await readBoundedJson(request, 4096);
  if (parsed.tooLarge) return json({ error: 'request_too_large' }, 413);
  const body = parsed.value;
  if (!body || body.schema_version !== 2 || body.action !== 'apply_private' || Object.keys(body).some(key => !['schema_version','action'].includes(key))) return json({ error: 'invalid_private_apply_request' }, 422);
  const batch = await env.DB.prepare('SELECT * FROM university_catalogue_recovery_v2_batches WHERE batch_id=?').bind(batchId).first();
  if (!batch) return json({ error: 'recovery_batch_not_found' }, 404);
  const prior = await env.DB.prepare('SELECT payload_sha256,record_count FROM university_private_source_applications WHERE batch_id=?').bind(batchId).first();
  if (prior) return prior.payload_sha256 === batch.payload_sha256 && Number(prior.record_count) === Number(batch.record_count)
    ? json({ ok: true, batch_id: batchId, records: Number(prior.record_count), state: 'private_source_applied', idempotent: true })
    : json({ error: 'private_source_receipt_conflict' }, 409);
  if (batch.state !== 'staged_private' || batch.source_workbook_sha256 !== UNIVERSITY_RECOVERY_SOURCE_WORKBOOK_SHA256 || batch.source_mapping_sha256 !== UNIVERSITY_RECOVERY_SOURCE_MAPPING_SHA256) return json({ error: 'private_source_precondition_failed' }, 409);
  const rows = (await env.DB.prepare('SELECT * FROM university_catalogue_recovery_v2_records WHERE batch_id=? ORDER BY program_id').bind(batchId).all()).results || [];
  if (!rows.length || rows.length !== Number(batch.record_count) || rows.some(row => {
    try {
      return row.state !== 'staged_private' || !validWorkbookV2Record({ program_id: row.program_id, soy_program_code: row.soy_program_code,
        expected_university_id: row.expected_university_id, supplier_reported: JSON.parse(row.supplier_reported_json),
        source_provenance: JSON.parse(row.provenance_json), review_snapshot: JSON.parse(row.review_snapshot_json) }, batch);
    } catch { return true; }
  })) return json({ error: 'private_source_precondition_failed' }, 409);
  const trustedRows = (await env.DB.prepare(`SELECT * FROM university_private_source_bindings WHERE candidate_sha256=?
    AND program_id IN (SELECT program_id FROM university_catalogue_recovery_v2_records WHERE batch_id=?)`)
    .bind(batch.source_candidate_sha256,batchId).all()).results || [];
  const trusted = new Map(trustedRows.map(row => [row.program_id,row]));
  for (const row of rows) {
    const binding=trusted.get(row.program_id), provenance=JSON.parse(row.provenance_json);
    if (!binding || binding.workbook_sha256 !== batch.source_workbook_sha256 || binding.mapping_sha256 !== batch.source_mapping_sha256 ||
        binding.worksheet !== provenance.source_workbook_worksheet || Number(binding.source_row) !== provenance.source_row ||
        binding.university_id !== row.expected_university_id || binding.soy_program_code !== row.soy_program_code ||
        binding.supplier_sha256 !== await sha256Hex(stableCanonicalJson(JSON.parse(row.supplier_reported_json))) ||
        binding.provenance_sha256 !== await sha256Hex(stableCanonicalJson(provenance))) return json({ error:'private_source_binding_mismatch' },409);
  }
  const at = now();
  const statements = [
    env.DB.prepare(`UPDATE university_programs AS p SET supplier_reported_json=json_set((
      SELECT r.supplier_reported_json FROM university_catalogue_recovery_v2_records r WHERE r.batch_id=? AND r.program_id=p.id
    ),'$.candidate_sha256',?) WHERE p.supplier_reported_json IS NULL AND p.status!='Archived'
      AND NOT EXISTS (SELECT 1 FROM university_program_source_provenance sp WHERE sp.program_id=p.id)
      AND p.id IN (SELECT r.program_id FROM university_catalogue_recovery_v2_records r
        JOIN university_catalogue_recovery_v2_batches b ON b.batch_id=r.batch_id AND b.state='staged_private'
        JOIN university_programs target ON target.id=r.program_id AND target.university_id=r.expected_university_id
        JOIN admin_universities u ON u.id=target.university_id AND u.status!='Archived'
        JOIN university_program_code_registry cr ON cr.internal_program_id=target.id AND cr.soy_program_code=r.soy_program_code AND cr.university_id=target.university_id
        WHERE r.batch_id=? AND r.state='staged_private' AND EXISTS (
          SELECT 1 FROM university_completeness_source_targets s WHERE s.source_sha256=b.source_workbook_sha256
          AND s.worksheet=json_extract(r.provenance_json,'$.source_workbook_worksheet')
          AND s.source_row=json_extract(r.provenance_json,'$.source_row') AND s.university_id=target.university_id
          AND s.program_id=target.id AND s.soy_program_code=r.soy_program_code))`).bind(batchId,batch.source_candidate_sha256,batchId),
    env.DB.prepare(`INSERT INTO university_catalogue_recovery_v2_publish_guard(batch_id,program_id,ok)
      SELECT ?,'__private_programs__',CASE WHEN changes()=? THEN 1 ELSE 0 END`).bind(batchId,batch.record_count),
    env.DB.prepare(`INSERT INTO university_program_source_provenance(program_id,candidate_sha256,provenance_json,updated_at)
      SELECT r.program_id,?,json_set(r.provenance_json,'$.candidate_sha256',?),? FROM university_catalogue_recovery_v2_records r WHERE r.batch_id=?`)
      .bind(batch.source_candidate_sha256,batch.source_candidate_sha256,at,batchId),
    env.DB.prepare(`INSERT INTO university_catalogue_recovery_v2_publish_guard(batch_id,program_id,ok)
      SELECT ?,'__private_provenance__',CASE WHEN changes()=? THEN 1 ELSE 0 END`).bind(batchId,batch.record_count),
    env.DB.prepare(`INSERT INTO university_private_source_applications(batch_id,payload_sha256,record_count,applied_by,applied_at) VALUES(?,?,?,?,?)`)
      .bind(batchId,batch.payload_sha256,batch.record_count,current.id,at),
    env.DB.prepare('DELETE FROM university_catalogue_recovery_v2_publish_guard WHERE batch_id=?').bind(batchId)
  ];
  try { await env.DB.batch(statements); }
  catch { return json({ error: 'private_source_precondition_failed' }, 409); }
  await audit(env,current.id,'university_private_source_applied',{ batch_id:batchId,records:Number(batch.record_count) });
  return json({ ok:true,batch_id:batchId,records:Number(batch.record_count),state:'private_source_applied',idempotent:false });
}

async function publishUniversityRecoveryBatchV2(request, env, current, batchId) {
  if (!isRole(current, 'Founder')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  if (env.UNIVERSITY_CATALOGUE_RECOVERY_V2_ENABLED !== 'true') return json({ error: 'recovery_v2_disabled' }, 404);
  const parsed = await readBoundedJson(request, 4096);
  if (parsed.tooLarge) return json({ error: 'request_too_large' }, 413);
  const body = parsed.value;
  if (!body || body.schema_version !== 2 || body.action !== 'publish' || Object.keys(body).some(key => !['schema_version','action'].includes(key))) return json({ error: 'invalid_recovery_publish_request' }, 422);
  const batch = await env.DB.prepare('SELECT batch_id,payload_sha256,record_count,state,source_candidate_sha256 FROM university_catalogue_recovery_v2_batches WHERE batch_id=?').bind(batchId).first();
  if (!batch) return json({ error: 'recovery_batch_not_found' }, 404);
  if (batch.state === 'published') return json({ ok: true, batch_id: batchId, records: Number(batch.record_count), state: 'published', idempotent: true });
  const rows = await env.DB.prepare(`SELECT r.program_id,r.soy_program_code,r.expected_university_id,r.supplier_reported_json,r.provenance_json,r.review_snapshot_json,
      p.status AS program_status,p.offer_status,u.status AS university_status,u.public_visible,p.university_id,
      cr.soy_program_code AS registry_code,cr.university_id AS registry_university_id
    FROM university_catalogue_recovery_v2_records r
    JOIN university_programs p ON p.id=r.program_id
    JOIN admin_universities u ON u.id=p.university_id
    JOIN university_program_code_registry cr ON cr.internal_program_id=p.id AND cr.soy_program_code=r.soy_program_code
    WHERE r.batch_id=? ORDER BY r.program_id`).bind(batchId).all();
  if (Number(batch.record_count) !== rows.results.length || !rows.results.length) return json({ error: 'recovery_batch_record_mismatch' }, 409);
  const registered = await env.DB.prepare('SELECT payload_sha256,approval_sha256,approval_json,signature FROM university_catalogue_recovery_v2_approvals WHERE batch_id=?').bind(batchId).first();
  if (!registered) {
    const blockers = new Set(['trusted_release_acceptance_missing']);
    for (const row of rows.results) for (const blocker of recoverySnapshotBlockers(JSON.parse(row.review_snapshot_json))) blockers.add(blocker);
    return json({ error: 'publication_blocked', batch_id: batchId, records: rows.results.length, blockers: [...blockers] }, 409);
  }
  if (registered.payload_sha256 !== batch.payload_sha256 || !await recoveryApprovalSignatureValid(env, JSON.parse(registered.approval_json), registered.signature) ||
      await sha256Hex(registered.approval_json) !== registered.approval_sha256) return json({ error: 'trusted_acceptance_integrity_failed' }, 409);
  const approval = JSON.parse(registered.approval_json);
  if (!validRecoveryApproval(approval, batch, rows.results) || approval.records.some(item => recoverySnapshotBlockers(item.gates).length)) return json({ error: 'trusted_acceptance_invalid' }, 409);
  for (const row of rows.results) {
    if (row.university_id !== row.expected_university_id || row.registry_university_id !== row.expected_university_id || row.registry_code !== row.soy_program_code ||
        row.university_status !== 'Published' || Number(row.public_visible) !== 1 || !['Draft','Published'].includes(row.program_status) ||
        !['Draft','Available','Closed'].includes(row.offer_status)) return json({ error: 'publication_precondition_failed', program_id: row.program_id }, 409);
    if (recoverySnapshotBlockers(JSON.parse(row.review_snapshot_json)).length) return json({ error: 'staged_record_not_eligible', program_id: row.program_id }, 409);
  }
  const provenanceConflict = await env.DB.prepare(`SELECT count(*) AS n FROM university_program_source_provenance sp
    JOIN university_catalogue_recovery_v2_records r ON r.program_id=sp.program_id
    WHERE r.batch_id=? AND sp.candidate_sha256<>?`).bind(batchId, batch.source_candidate_sha256).first();
  if (Number(provenanceConflict?.n)) return json({ error: 'source_provenance_conflict' }, 409);
  const at = now();
  const statements = [];
  const programUpdateIndexes = [];
  for (const item of approval.records) {
    const staged = rows.results.find(row => row.program_id === item.program_id);
    const record = item.public_record;
    const provenance = JSON.parse(staged.provenance_json);
    programUpdateIndexes.push(statements.length);
    statements.push(env.DB.prepare(`UPDATE university_programs SET name=?,name_en=?,name_zh=?,name_ru=?,name_tj=?,source_reference_json=?,status='Published',offer_status=CASE WHEN ?='closed' THEN 'Closed' WHEN ?='unconfirmed' THEN offer_status ELSE 'Available' END,updated_at=?
      WHERE id=? AND university_id=? AND status IN ('Draft','Published') AND EXISTS(SELECT 1 FROM admin_universities u WHERE u.id=university_programs.university_id AND u.status='Published' AND u.public_visible=1)`)
      .bind(record.name_en, record.name_en, record.name_zh ?? null, record.name_ru ?? null, record.name_tj ?? null,
        JSON.stringify({ kind: 'verified_recovery_release', source_reference: record.source_reference, verified_at: record.verified_at, approval_sha256: registered.approval_sha256 }),
        record.availability_status, record.availability_status, at, item.program_id, item.expected_university_id));
    statements.push(env.DB.prepare('INSERT INTO university_catalogue_recovery_v2_publish_guard(batch_id,program_id,ok) SELECT ?,?,changes()').bind(batchId, item.program_id));
    statements.push(env.DB.prepare(`INSERT INTO university_program_source_provenance(program_id,candidate_sha256,provenance_json,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(program_id) DO UPDATE SET candidate_sha256=excluded.candidate_sha256,provenance_json=excluded.provenance_json,updated_at=excluded.updated_at
      WHERE university_program_source_provenance.candidate_sha256=excluded.candidate_sha256`)
      .bind(item.program_id, batch.source_candidate_sha256, JSON.stringify({ ...provenance, candidate_sha256: batch.source_candidate_sha256, approval_sha256: registered.approval_sha256 }), at));
    statements.push(env.DB.prepare(`INSERT INTO university_program_intakes(id,university_id,program_id,intake_label,intake_start,application_deadline,availability_status,verification_status,source_reference,created_at,updated_at,verified_at,deadline_timezone)
      SELECT ?,?,?, ?,?,?,?,?,?,?,?,?,'Asia/Shanghai' WHERE NOT EXISTS(SELECT 1 FROM university_program_intakes WHERE program_id=? AND intake_label=? AND intake_start IS ? AND application_deadline IS ? AND source_reference=?)`)
      .bind(crypto.randomUUID(), item.expected_university_id, item.program_id, record.intake_label, record.intake_start, record.intake_application_deadline,
        record.availability_status, ['verified_current','verified_closed','expired'].includes(item.gates.intake) ? 'verified' : 'unverified', record.source_reference, at, at, record.verified_at,
        item.program_id, record.intake_label, record.intake_start, record.intake_application_deadline, record.source_reference));
    for (const fee of record.fees) statements.push(env.DB.prepare(`INSERT INTO university_program_fees(id,university_id,program_id,fee_type,presence_status,amount,currency,fee_period,verification_status,conditions_json,source_reference,created_at,updated_at)
      SELECT ?,?,?,?,'specified',?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM university_program_fees WHERE program_id=? AND fee_type=? AND amount=? AND currency=? AND fee_period=? AND source_reference=?)`)
      .bind(crypto.randomUUID(), item.expected_university_id, item.program_id, fee.fee_type, fee.amount, fee.currency, fee.fee_period,
        fee.source_kind === 'official' ? 'verified' : 'unverified',
        JSON.stringify({ source_kind: fee.source_kind, recovery_approval_sha256: registered.approval_sha256 }), fee.source_reference, at, at,
        item.program_id, fee.fee_type, fee.amount, fee.currency, fee.fee_period, fee.source_reference));
  }
  statements.push(env.DB.prepare("UPDATE university_catalogue_recovery_v2_records SET state='published' WHERE batch_id=? AND state='staged_private'").bind(batchId));
  statements.push(env.DB.prepare('INSERT INTO university_catalogue_recovery_v2_publish_guard(batch_id,program_id,ok) SELECT ?,\'__records__\',CASE WHEN changes()=? THEN 1 ELSE 0 END').bind(batchId, batch.record_count));
  statements.push(env.DB.prepare("UPDATE university_catalogue_recovery_v2_batches SET state='published' WHERE batch_id=? AND state='staged_private'").bind(batchId));
  statements.push(env.DB.prepare('INSERT INTO university_catalogue_recovery_v2_publish_guard(batch_id,program_id,ok) SELECT ?,\'__batch__\',CASE WHEN changes()=1 THEN 1 ELSE 0 END').bind(batchId));
  statements.push(env.DB.prepare('DELETE FROM university_catalogue_recovery_v2_publish_guard WHERE batch_id=?').bind(batchId));
  let results;
  try { results = await universityWriteBatch(env, statements); }
  catch { return json({ error: 'publication_precondition_failed' }, 409); }
  if (programUpdateIndexes.some(index => Number(results[index]?.meta?.changes || 0) !== 1)) return json({ error: 'publication_precondition_failed' }, 409);
  await audit(env, current.id, 'university_recovery_v2_batch_published', { batch_id: batchId, approval_sha256: registered.approval_sha256, records: approval.records.length });
  return json({ ok: true, batch_id: batchId, records: approval.records.length, state: 'published', approval_sha256: registered.approval_sha256 });
}
export async function __testRecoveryBatchDigests(body) {
  return recoveryBatchDigests(body);
}
export async function __testImportUniversityRecoveryBatchV2(request, env, current) {
  return handleUniversityRecoveryBatchV2(request, env, current);
}
export async function __testPublishUniversityRecoveryBatchV2(request, env, current, batchId) {
  return publishUniversityRecoveryBatchV2(request, env, current, batchId);
}
export async function __testSubmitUniversityRecoveryAcceptance(request, env, current, batchId) {
  return submitUniversityRecoveryAcceptance(request, env, current, batchId);
}

const QA_SYNTHETIC_ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const QA_SYNTHETIC_SESSION_TTL = 60 * 60;
const QA_SYNTHETIC_CONFIRMATION = 'PROVISION ONE SYNTHETIC WRITING QA LEARNER';

async function provisionSyntheticWritingLearner(request, env, current) {
  if (env.QA_SYNTHETIC_PROVISIONING_ENABLED !== 'true') return json({ error: 'not_found' }, 404);
  if (!isRole(current, 'Founder')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  if (!String(request.headers.get('CF-Connecting-IP') || '').trim()) return json({ error: 'rate_limit_unavailable' }, 503);
  const allowed = await rateAllowed(request, env, 'synthetic-writing-qa-provision', 3, 600);
  if (allowed === null) return json({ error: 'service_unavailable' }, 503);
  if (!allowed) return json({ error: 'rate_limited' }, 429);
  const parsed = await readBoundedJson(request, 4096);
  if (parsed.tooLarge) return json({ error: 'request_too_large' }, 413);
  const body = parsed.value;
  if (!body || typeof body !== 'object' || Array.isArray(body) || body.confirmation !== QA_SYNTHETIC_CONFIRMATION) return json({ error: 'invalid_qa_provision_request' }, 422);
  const requestId = body.request_id == null || body.request_id === '' ? null : String(body.request_id).toLowerCase();
  if (requestId && !QA_SYNTHETIC_ACCOUNT_ID.test(requestId)) return json({ error: 'invalid_qa_provision_request' }, 422);

  const activeSynthetic = await env.DB.prepare('SELECT id FROM users WHERE synthetic_qa=1 AND active=1 LIMIT 1').first();
  if (activeSynthetic && requestId && requestId !== String(activeSynthetic.id).toLowerCase()) return json({ error: 'qa_account_already_active' }, 409);
  const accountId = String(activeSynthetic?.id || requestId || crypto.randomUUID()).toLowerCase();
  const at = now();
  const sessionToken = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const csrfToken = b64url(crypto.getRandomValues(new Uint8Array(24)));
  const sessionExpiry = at + QA_SYNTHETIC_SESSION_TTL;
  const passphrase = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const password = await hashAdminPassword(passphrase);
  const existing = await env.DB.prepare('SELECT id,synthetic_qa,active FROM users WHERE id=?').bind(accountId).first();
  if (existing && (Number(existing.synthetic_qa) !== 1 || Number(existing.active) !== 1)) return json({ error: 'qa_request_unavailable' }, 409);

  if (existing) {
    const writes = await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(accountId),
      env.DB.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').bind(await adminDigest(sessionToken), accountId, csrfToken, sessionExpiry, at, at),
      env.DB.prepare("INSERT INTO admin_audit_events(admin_id,event,created_at,metadata_json) VALUES(?,'synthetic_qa_session_renewed',?,?)").bind(current.id, at, JSON.stringify({ account_id: accountId, session_ttl_seconds: QA_SYNTHETIC_SESSION_TTL }))
    ]);
    if (!Number(writes[1]?.meta?.changes)) return json({ error: 'qa_request_unavailable' }, 409);
  } else {
    const active = await env.DB.prepare('SELECT 1 AS active FROM users WHERE synthetic_qa=1 AND active=1 LIMIT 1').first();
    if (active) return json({ error: 'qa_account_already_active' }, 409);
    try {
      const writes = await env.DB.batch([
        env.DB.prepare(`INSERT INTO users(id,email,password_hash,password_salt,display_name,language,hsk_level,verified_at,active,created_at,updated_at,synthetic_qa)
          SELECT ?,?,?,?,'SOY Writing QA Learner','en','1',?,1,?,?,1
          WHERE NOT EXISTS (SELECT 1 FROM users WHERE synthetic_qa=1 AND active=1)`).bind(accountId, `qa-writing-${accountId}@example.invalid`, password.hash, password.salt, at, at, at),
        env.DB.prepare("INSERT INTO learner_onboarding(user_id,status,current_level,created_at,updated_at) SELECT ?,'pending',1,?,? WHERE EXISTS (SELECT 1 FROM users WHERE id=? AND synthetic_qa=1 AND active=1)").bind(accountId, at, at, accountId),
        env.DB.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM users WHERE id=? AND synthetic_qa=1 AND active=1)').bind(await adminDigest(sessionToken), accountId, csrfToken, sessionExpiry, at, at, accountId),
        env.DB.prepare("INSERT INTO audit_events(user_id,event,created_at,metadata_json) SELECT ?,'qa_synthetic_account_provisioned',?,'{\"source\":\"founder_mfa_operator\",\"purpose\":\"writing_qa\"}' WHERE EXISTS (SELECT 1 FROM users WHERE id=? AND synthetic_qa=1 AND active=1)").bind(accountId, at, accountId),
        env.DB.prepare("INSERT INTO admin_audit_events(admin_id,event,created_at,metadata_json) SELECT ?,'synthetic_qa_account_provisioned',?,? WHERE EXISTS (SELECT 1 FROM users WHERE id=? AND synthetic_qa=1 AND active=1)").bind(current.id, at, JSON.stringify({ account_id: accountId, purpose: 'writing_qa', email_provider_called: false }), accountId)
      ]);
      if (!Number(writes[0]?.meta?.changes)) return json({ error: 'qa_account_already_active' }, 409);
    } catch {
      const active = await env.DB.prepare('SELECT 1 AS active FROM users WHERE synthetic_qa=1 AND active=1 LIMIT 1').first();
      if (active) return json({ error: 'qa_account_already_active' }, 409);
      return json({ error: 'qa_provision_unavailable' }, 503);
    }
  }
  return json({ ok: true, synthetic: true, account_id: accountId, expires_at: sessionExpiry }, 201, {
    'set-cookie': `soyint_qa_session=${sessionToken}; Max-Age=${QA_SYNTHETIC_SESSION_TTL}; Domain=soyint.org; Path=/; HttpOnly; Secure; SameSite=Lax`
  });
}

async function revokeSyntheticWritingLearner(request, env, current, accountId) {
  if (env.QA_SYNTHETIC_PROVISIONING_ENABLED !== 'true') return json({ error: 'not_found' }, 404);
  if (!isRole(current, 'Founder')) return json({ error: 'forbidden' }, 403);
  if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
  if (!String(request.headers.get('CF-Connecting-IP') || '').trim()) return json({ error: 'rate_limit_unavailable' }, 503);
  const allowed = await rateAllowed(request, env, 'synthetic-writing-qa-revoke', 3, 600);
  if (allowed === null) return json({ error: 'service_unavailable' }, 503);
  if (!allowed) return json({ error: 'rate_limited' }, 429);
  if (!QA_SYNTHETIC_ACCOUNT_ID.test(accountId)) return json({ error: 'not_found' }, 404);
  const parsed = await readBoundedJson(request, 4096);
  if (parsed.tooLarge) return json({ error: 'request_too_large' }, 413);
  if (parsed.value?.confirmation !== `DELETE SYNTHETIC QA ${accountId}`) return json({ error: 'confirmation_required' }, 422);
  const row = await env.DB.prepare('SELECT id FROM users WHERE id=? AND synthetic_qa=1 AND active=1').bind(accountId).first();
  if (!row) return json({ error: 'not_found' }, 404);
  const at = now();
  const writes = await env.DB.batch([
    env.DB.prepare("INSERT INTO audit_events(user_id,event,created_at,metadata_json) VALUES(?,'qa_synthetic_account_deleted',?,'{\"source\":\"founder_mfa_operator\"}')").bind(accountId, at),
    env.DB.prepare("INSERT INTO admin_audit_events(admin_id,event,created_at,metadata_json) VALUES(?,'synthetic_qa_account_deleted',?,?)").bind(current.id, at, JSON.stringify({ account_id: accountId, purpose: 'writing_qa' })),
    env.DB.prepare('DELETE FROM users WHERE id=? AND synthetic_qa=1 AND active=1').bind(accountId)
  ]);
  if (!Number(writes[2]?.meta?.changes)) return json({ error: 'not_found' }, 404);
  return json({ ok: true, deleted: true, account_id: accountId }, 200, {
    'set-cookie': 'soyint_qa_session=; Max-Age=0; Domain=soyint.org; Path=/; HttpOnly; Secure; SameSite=Lax'
  });
}

export async function handleAdminApi(request, env, url) {
  if (url.pathname === '/api/v1/social-links' && request.method === 'GET') {
    try { return json({ links: await listSocialLinks(env) }); }
    catch { return json({ error: 'social_links_unavailable' }, 503); }
  }
  if (!apiPath(url.pathname)) return null;
  try {
    const path = url.pathname;
    const derived = /^\/api\/v1\/admin\/audio\/infrastructure-derived\/([a-f0-9]{32})$/.exec(path);
    if (derived) {
      if (!practiceExpansionTokenValid(request, env)) return await importDerivedAudio(request, env, derived[1]);
      const allowed = await rateAllowed(request, env, 'audio-practice-derived', 30, 900);
      if (allowed === null) return json({ error: 'service_unavailable' }, 503);
      if (!allowed) return json({ error: 'rate_limited' }, 429);
      return await importDerivedAudio(request, env, derived[1]);
    }
    if (path === '/api/v1/admin/audio/infrastructure-listening' && request.method === 'POST') {
      if (!practiceExpansionTokenValid(request, env)) return await handleListeningPracticeImport(request, env);
      const allowed = await rateAllowed(request, env, 'audio-practice-expansion', 30, 900);
      if (allowed === null) return json({ error: 'service_unavailable' }, 503);
      if (!allowed) return json({ error: 'rate_limited' }, 429);
      return await handleListeningPracticeImport(request, env);
    }
    if (path === '/api/v1/admin/bootstrap/start' && request.method === 'POST') return await bootstrapStart(request, env);
    if (path === '/api/v1/admin/bootstrap/complete' && request.method === 'POST') return await bootstrapComplete(request, env);
    if (path === '/api/v1/admin/login' && request.method === 'POST') return await login(request, env);
    const current = await session(request, env);
    if (path === '/api/v1/admin/social-links' && ['GET', 'PUT'].includes(request.method)) {
      if (!isRole(current, 'Admin')) return json({ error: current ? 'forbidden' : 'authentication_required' }, current ? 403 : 401);
      if (request.method === 'GET') return json({ links: await listSocialLinks(env) });
      if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
      const body = (await readBoundedJson(request, 4096)).value;
      if (!body || !body.links || typeof body.links !== 'object' || Array.isArray(body.links)) return json({ error: 'invalid_social_links' }, 422);
      const allowed = Object.keys(SOCIAL_HOSTS);
      if (Object.keys(body.links).some(key => !allowed.includes(key))) return json({ error: 'invalid_social_links' }, 422);
      const values = {};
      for (const platform of allowed) {
        const input = Object.hasOwn(body.links, platform) ? body.links[platform] : '';
        const value = validSocialUrl(platform, input);
        if (value === null) return json({ error: 'invalid_social_link', platform }, 422);
        values[platform] = value;
      }
      const statements = allowed.map(platform => env.DB.prepare(`INSERT INTO social_links(platform,url,updated_at,updated_by)
        VALUES(?,?,?,?) ON CONFLICT(platform) DO UPDATE SET url=excluded.url,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
        .bind(platform, values[platform], now(), current.id));
      await env.DB.batch(statements);
      await audit(env, current.id, 'social_links_updated', { platforms: allowed });
      return json({ links: await listSocialLinks(env) });
    }
    if (path === '/api/v1/admin/session' && request.method === 'GET') {
      if (!current) return json({ error: 'authentication_required' }, 401);
      return json({ email: current.email, role: current.role, csrf_token: current.csrf_token });
    }
    if (!current) return json({ error: 'authentication_required' }, 401);
    if (path.startsWith('/api/v1/admin/audio/manifests')) {
      if (!isRole(current, 'Founder')) return json({ error: 'forbidden' }, 403);
      if (!adminMutationAllowed(request, current)) return json({ error: 'csrf_failed' }, 403);
      if (env.AUDIO_MANIFEST_INGEST_ENABLED !== 'true') return json({ error: 'audio_manifest_ingest_disabled' }, 404);
      const allowed = await rateAllowed(request, env, 'audio-manifest-ingest', 20, 900);
      if (allowed === null) return json({ error: 'service_unavailable' }, 503);
      if (!allowed) return json({ error: 'rate_limited' }, 429);
      return await handleAudioManifestAdmin(request, env, url, current);
    }
    if (path === '/api/v1/admin/qa/synthetic-learners' && request.method === 'POST') return await provisionSyntheticWritingLearner(request, env, current);
    const syntheticQa = path.match(/^\/api\/v1\/admin\/qa\/synthetic-learners\/([^/]+)$/);
    if (syntheticQa && request.method === 'DELETE') return await revokeSyntheticWritingLearner(request, env, current, decodeId(syntheticQa[1]));
    if (path === '/api/v1/admin/universities/catalogue-recovery/import' && request.method === 'POST') return json({ error: 'unsupported_version', supported_version: 2 }, 410);
    if (path === '/api/v1/admin/universities/catalogue-recovery/v2/batches' && request.method === 'POST') return await handleUniversityRecoveryBatchV2(request, env, current);
    const recoveryBatchPrivate = path.match(/^\/api\/v1\/admin\/universities\/catalogue-recovery\/v2\/batches\/([a-f0-9]{64})\/apply-private$/);
    if (recoveryBatchPrivate && request.method === 'POST') return await applyUniversityRecoveryPrivateV2(request, env, current, recoveryBatchPrivate[1]);
    const recoveryBatchAcceptance = path.match(/^\/api\/v1\/admin\/universities\/catalogue-recovery\/v2\/batches\/([a-f0-9]{64})\/acceptance$/);
    if (recoveryBatchAcceptance && request.method === 'POST') return await submitUniversityRecoveryAcceptance(request, env, current, recoveryBatchAcceptance[1]);
    const recoveryBatchPublish = path.match(/^\/api\/v1\/admin\/universities\/catalogue-recovery\/v2\/batches\/([a-f0-9]{64})\/publish$/);
    if (recoveryBatchPublish && request.method === 'POST') return await publishUniversityRecoveryBatchV2(request, env, current, recoveryBatchPublish[1]);
    if(path==='/api/v1/admin/university-program-codes'&&request.method==='GET'){
      if(!isRole(current,'Editor'))return json({error:'forbidden'},403);
      const query=String(url.searchParams.get('q')||'').trim();
      if(query.length<2||query.length>100)return json({error:'invalid_search'},422);
      const like=`%${query}%`, ownerClause=isRole(current,'Admin')?'':' AND u.author_admin_id=?';
      const statement=env.DB.prepare(`SELECT cr.soy_program_code,cr.source_kind,u.public_id,COALESCE(NULLIF(u.name_en,''),u.name) AS university_name_en,u.city,
        COALESCE(NULLIF(p.name_en,''),NULLIF(p.name,''),json_extract(j.value,'$.name.en'),json_extract(j.value,'$.name')) AS program_name_en,
        COALESCE(p.status,json_extract(j.value,'$.status'),u.status) AS program_status,u.public_visible
        FROM university_program_code_registry cr JOIN admin_universities u ON u.id=cr.university_id
        LEFT JOIN university_programs p ON p.id=cr.internal_program_id
        LEFT JOIN json_each(u.payload_json,'$.programs') j ON cr.source_kind='legacy' AND cr.internal_program_id='legacy:'||u.id||':'||j.key
        WHERE u.status!='Archived'${ownerClause}
          AND (cr.soy_program_code LIKE ? OR COALESCE(NULLIF(u.name_en,''),u.name) LIKE ? OR u.name_zh LIKE ? OR u.name_ru LIKE ? OR u.name_tj LIKE ? OR u.city LIKE ? OR p.name_en LIKE ? OR p.name_zh LIKE ? OR p.name_ru LIKE ? OR p.name_tj LIKE ? OR json_extract(j.value,'$.name.en') LIKE ? OR json_extract(j.value,'$.name.zh') LIKE ? OR json_extract(j.value,'$.name.ru') LIKE ? OR json_extract(j.value,'$.name.tj') LIKE ?)
        ORDER BY cr.soy_program_code LIMIT 100`);
      const params=[like,like,like,like,like,like,like,like,like,like,like,like,like,like];
      const rows=isRole(current,'Admin')?await statement.bind(...params).all():await statement.bind(current.id,...params).all();
      return json({codes:(rows.results||[]).map(row=>({program_code:row.soy_program_code||'',source_kind:row.source_kind,public_id:row.public_id||'',university_name:row.university_name_en||'',city:row.city||'',program_name:typeof row.program_name_en==='string'?row.program_name_en:'',status:row.program_status||'',public_visible:Boolean(row.public_visible)}))});
    }
    if(path==='/api/v1/admin/university-photo-targets'&&request.method==='GET'){
      if(!isRole(current,'Editor'))return json({error:'forbidden'},403);
      const ownerClause=isRole(current,'Admin')?'':' AND u.author_admin_id=?';
      const statement=env.DB.prepare(`SELECT u.id AS university_id,u.public_id,u.city,p.id AS program_id,p.name_en,cr.soy_program_code,EXISTS(SELECT 1 FROM university_program_photos ph WHERE ph.program_id=p.id) AS has_photo FROM admin_universities u JOIN university_programs p ON p.university_id=u.id JOIN university_program_code_registry cr ON cr.internal_program_id=p.id WHERE u.status='Published' AND u.public_visible=1 AND p.status='Published' AND p.offer_status IN ('Available','Closed')${ownerClause} ORDER BY u.city,cr.soy_program_code LIMIT 250`);
      const rows=isRole(current,'Admin')?await statement.all():await statement.bind(current.id).all();
      return json({offers:(rows.results||[]).map(row=>({university_id:row.university_id,public_id:row.public_id,city:row.city||'',program_id:row.program_id,program_code:row.soy_program_code||'',name_en:row.name_en||'',has_photo:Boolean(row.has_photo)}))});
    }
    const photo=path.match(/^\/api\/v1\/admin\/universities\/([^/]+)\/programmes\/([^/]+)\/photo(?:\/(preview|publish))?$/);
    if(photo)return await manageUniversityPhoto(request,env,current,decodeId(photo[1]),decodeId(photo[2]),photo[3]||'');
    if (path === '/api/v1/admin/logout' && request.method === 'POST') return await logout(request, env, current);
    if (path === '/api/v1/admin/audit' && request.method === 'GET') {
      if (!current) return json({ error: 'authentication_required' }, 401);
      if (!adminRoleAllows(current.role, 'Admin')) return json({ error: 'forbidden' }, 403);
      return json({ entries: await auditList(env, url) });
    }
    if (path === '/api/v1/admin/dashboard' && request.method === 'GET') {
      if (!isRole(current, 'Admin')) return json({ error: 'forbidden' }, 403);
      return json(await dashboard(env));
    }
    if (path === '/api/v1/admin/settings' && request.method === 'GET') {
      if (!isRole(current, 'Admin')) return json({ error: 'forbidden' }, 403);
      return json({ registration_enabled: env.REGISTRATION_ENABLED === 'true', legal_approved: env.LEGAL_APPROVED === 'true', email_provider_configured: Boolean(env.RESEND_API_KEY), payments_enabled: false });
    }
    if(path==='/api/v1/admin/course-completion-policies'&&request.method==='GET'){
      if(!isRole(current,'Founder'))return json({error:'forbidden'},403);
      return json({policies:await coursePolicies(env),notice:'No threshold is active until explicitly approved by the Founder.'});
    }
    if(path==='/api/v1/admin/course-evidence-rules'&&request.method==='GET'){
      if(!isRole(current,'Founder'))return json({error:'forbidden'},403);
      return json({rules:await courseEvidenceRules(env),notice:'Evidence semantics are pending explicit Founder approval; thresholds alone do not approve them.'});
    }
    const evidenceRule=path.match(/^\/api\/v1\/admin\/course-evidence-rules\/([1-4])\/approve$/);
    if(evidenceRule&&request.method==='POST')return await approveCourseEvidenceRules(request,env,current,Number(evidenceRule[1]));
    const coursePolicy=path.match(/^\/api\/v1\/admin\/course-completion-policies\/([1-4])$/);
    if(coursePolicy&&request.method==='PUT')return await updateCoursePolicy(request,env,current,Number(coursePolicy[1]));
    if(coursePolicy&&request.method==='DELETE')return await updateCoursePolicy(request,env,current,Number(coursePolicy[1]),true);
    if(path==='/api/v1/admin/certificates'&&request.method==='GET'){
      if(!isRole(current,'Admin'))return json({error:'forbidden'},403);
      const certificates=await listCertificates(env,url);if(!certificates)return json({error:'invalid_status'},422);
      return json({certificates:certificates.map(row=>({verification_id:row.verification_id,level:Number(row.level),issued_at:Number(row.issued_at),status:row.status,revoked_at:row.revoked_at===null?null:Number(row.revoked_at),revocation_reason:row.revocation_reason||null,display_name:row.display_name||'SOY-INT Student'}))});
    }
    const certificateRevoke=path.match(/^\/api\/v1\/admin\/certificates\/(SOY-CERT-[A-Za-z0-9_-]{43})\/revoke$/);
    if(certificateRevoke&&request.method==='POST')return await revokeCertificate(request,env,current,certificateRevoke[1]);
    if (path === '/api/v1/admin/users' && request.method === 'GET') {
      if (!isRole(current, 'Admin')) return json({ error: 'forbidden' }, 403);
      return json({ users: await usersList(env, url) });
    }
    const userStatus = path.match(/^\/api\/v1\/admin\/users\/([^/]+)\/status$/);
    if (userStatus && request.method === 'POST') return await updateUserStatus(request, env, current, decodeId(userStatus[1]));
    if (path === '/api/v1/admin/content-drafts' && request.method === 'GET') {
      if (!isRole(current, 'Editor')) return json({ error: 'forbidden' }, 403);
      return json({ drafts: await contentList(env, url) });
    }
    if (path === '/api/v1/admin/content-drafts' && request.method === 'POST') return await createContent(request, env, current);
    const contentPublish = path.match(/^\/api\/v1\/admin\/content-drafts\/([^/]+)\/publish$/);
    if (contentPublish && request.method === 'POST') return await updateContent(request, env, current, decodeId(contentPublish[1]), true);
    const contentDraft = path.match(/^\/api\/v1\/admin\/content-drafts\/([^/]+)$/);
    if (contentDraft && request.method === 'PUT') return await updateContent(request, env, current, decodeId(contentDraft[1]));
    if (path === '/api/v1/admin/university-private/SOY-CN-49776' && request.method === 'GET') {
      if (!isRole(current, 'Founder')) return json({ error: 'forbidden' }, 403);
      const record = await env.DB.prepare('SELECT payload_json FROM university_private_records WHERE id=?').bind('SOY-CN-49776').first();
      return record ? json({record:JSON.parse(record.payload_json)}) : json({error:'not_found'},404);
    }
    if (path === '/api/v1/admin/private-documents' && ['GET','POST'].includes(request.method)) return await privateDocuments(request, env, current);
    const privateDocument = path.match(/^\/api\/v1\/admin\/private-documents\/([^/]+)$/);
    if (privateDocument && request.method === 'GET') return await privateDocuments(request, env, current, decodeId(privateDocument[1]));
    if (path === '/api/v1/admin/universities' && request.method === 'GET') {
      if (!isRole(current, 'Editor')) return json({ error: 'forbidden' }, 403);
      return json({ universities: await universitiesList(env, url) });
    }
    if (path === '/api/v1/admin/universities/completeness' && request.method === 'GET') {
      if (!isRole(current, 'Editor')) return json({ error: 'forbidden' }, 403);
      return json({ universities: await universityCompletenessList(env, url), policy_version: 'university-completeness-v2', benchmark: 'maximum raw score across verified university identities', public_threshold: 50 });
    }
    if (path === '/api/v1/admin/universities/recovery-record' && request.method === 'GET')
      return await privateUniversityRecoveryRecord(env,current,url);
    if (path === '/api/v1/admin/universities/incremental-import' && request.method === 'POST') return await universityFieldImport(request, env, current);
    if(path==='/api/v1/admin/university-applications'&&request.method==='GET'){
      if(!isRole(current,'Admin'))return json({error:'forbidden'},403);
      return json({applications:await universityApplicationsList(env,url)});
    }
    if(path==='/api/v1/admin/university-admission-statistics'&&request.method==='GET'){
      if(!isRole(current,'Founder'))return json({error:'forbidden'},403);
      return json({statistics:await universityAdmissionStats(env,url)});
    }
    if(path==='/api/v1/admin/university-admission-statistics'&&request.method==='POST')return await createUniversityAdmissionStats(request,env,current);
    const outcomeVerification=path.match(/^\/api\/v1\/admin\/university-admission-statistics\/([A-Za-z0-9-]+)\/verify$/);
    if(outcomeVerification&&request.method==='POST')return await verifyUniversityAdmissionStats(request,env,current,decodeId(outcomeVerification[1]));
    if (path === '/api/v1/admin/universities' && request.method === 'POST') return await createUniversity(request, env, current);
    const universityProgramStatus = path.match(/^\/api\/v1\/admin\/universities\/([^/]+)\/programmes\/([^/]+)\/status$/);
    if (universityProgramStatus && request.method === 'POST') return await updateUniversityProgramOfferStatus(request, env, current, decodeId(universityProgramStatus[1]), decodeId(universityProgramStatus[2]));
    const universityProgramPhoto = path.match(/^\/api\/v1\/admin\/universities\/([^/]+)\/programmes\/([^/]+)\/photo$/);
    if (universityProgramPhoto && request.method === 'POST') return await saveUniversityProgramPhoto(request, env, current, decodeId(universityProgramPhoto[1]), decodeId(universityProgramPhoto[2]));
    const universityProgramExpenses = path.match(/^\/api\/v1\/admin\/universities\/([^/]+)\/programmes\/([^/]+)\/expenses(?:\/([^/]+))?$/);
    if (universityProgramExpenses && ['POST','PUT'].includes(request.method)) return await saveUniversityProgramExpense(request, env, current, decodeId(universityProgramExpenses[1]), decodeId(universityProgramExpenses[2]), decodeId(universityProgramExpenses[3] || ''));
    const universityPublish = path.match(/^\/api\/v1\/admin\/universities\/([^/]+)\/publish$/);
    if (universityPublish && request.method === 'POST') return await updateUniversity(request, env, current, decodeId(universityPublish[1]), true);
    const universityVisibility = path.match(/^\/api\/v1\/admin\/universities\/([^/]+)\/public-visibility$/);
    if (universityVisibility && request.method === 'POST') return await setUniversityPublicVisibility(request, env, current, decodeId(universityVisibility[1]));
    const university = path.match(/^\/api\/v1\/admin\/universities\/([^/]+)$/);
    if (university && request.method === 'PUT') return await updateUniversity(request, env, current, decodeId(university[1]));
    return json({ error: 'not_found' }, 404);
  } catch {
    return json({ error: 'admin_service_unavailable' }, 503);
  }
}
