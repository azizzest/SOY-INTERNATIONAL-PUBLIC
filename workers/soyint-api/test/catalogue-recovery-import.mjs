import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { digest as digestSession, fetch as workerFetch } from '../src/index.js';
import { adminTotpCode, __testImportUniversitySupplierRecovery } from '../src/admin.js';

const candidateSha = '6e13a8b074d9e71fa1019b17a767957801ee895126ea489dcf6a50dbd97363c5';
const docxSha = 'a'.repeat(64), mappingSha = 'b'.repeat(64), quoteSha = 'c'.repeat(64);
const origin = 'https://soyint.test';
const bootstrapToken = 'b'.repeat(64);
const now = Math.floor(Date.now() / 1000);

class Statement {
  constructor(db, sql, values = []) { this.db = db; this.sql = sql; this.values = values; }
  bind(...values) { this.values = values; return this; }
  all() { return { results: this.db.sqlite.prepare(this.sql).all(...this.values) }; }
  first() { return this.db.sqlite.prepare(this.sql).get(...this.values) || null; }
  run() {
    const statement = this.db.sqlite.prepare(this.sql);
    if (/\bRETURNING\b/i.test(this.sql)) return { results: statement.all(...this.values), meta: { changes: Number(this.db.sqlite.prepare('SELECT changes() AS changes').get().changes) } };
    const result = statement.run(...this.values); return { meta: { changes: Number(result.changes) } };
  }
}
class TestD1 {
  constructor() { this.sqlite = new DatabaseSync(':memory:'); this.lastBatchSql = null; this.lastBatchBindings = null; this.failAtBatchIndex = null; }
  prepare(sql) { return new Statement(this, sql); }
  batch(statements) {
    this.lastBatchSql = statements.map(statement => statement.sql);
    this.lastBatchBindings = statements.map(statement => [...statement.values]);
    this.sqlite.exec('BEGIN');
    try {
      const results = [];
      for (let index = 0; index < statements.length; index++) {
        if (index === this.failAtBatchIndex) throw new Error('simulated D1 batch failure');
        results.push(statements[index].run());
      }
      this.sqlite.exec('COMMIT'); return results;
    }
    catch (error) { this.sqlite.exec('ROLLBACK'); throw error; }
  }
  migrate() {
    for (const file of readdirSync('migrations').filter(file => /^\d+_.*\.sql$/.test(file)).sort()) this.sqlite.exec(readFileSync(resolve('migrations', file), 'utf8'));
  }
}
const env = () => ({ DB: new TestD1(), WEB_ORIGIN: origin, REGISTRATION_ENABLED: 'false', LEGAL_APPROVED: 'false', RATE_LIMIT_SECRET: 'r'.repeat(64), ADMIN_MFA_ENCRYPTION_KEY: 'a'.repeat(64), ADMIN_BOOTSTRAP_TOKEN: bootstrapToken });
function request(path, method = 'GET', body, headers = {}) {
  return new Request(`${origin}${path}`, { method, headers: { Origin: origin, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
const canonicalJson = value => Array.isArray(value) ? `[${value.map(canonicalJson).join(',')}]` : value && typeof value === 'object' ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}` : JSON.stringify(value);
const digest = body => createHash('sha256').update(canonicalJson(body)).digest('hex');

async function founderSession(bindings) {
  const password = 'a unique and strong founder passphrase';
  const start = await workerFetch(request('/api/v1/admin/bootstrap/start', 'POST', { email: 'founder@example.invalid', password }, { 'X-Admin-Bootstrap-Token': bootstrapToken }), bindings);
  assert.equal(start.status, 200);
  const setup = await start.json();
  const complete = await workerFetch(request('/api/v1/admin/bootstrap/complete', 'POST', { email: setup.email, mfa_code: await adminTotpCode(setup.totp_secret) }, { 'X-Admin-Bootstrap-Token': bootstrapToken }), bindings);
  assert.equal(complete.status, 200);
  const login = await workerFetch(request('/api/v1/admin/login', 'POST', { email: setup.email, password, mfa_code: await adminTotpCode(setup.totp_secret, Date.now() + 30000) }), bindings);
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const session = await (await workerFetch(request('/api/v1/admin/session', 'GET', undefined, { Cookie: cookie }), bindings)).json();
  const founder = bindings.DB.sqlite.prepare('SELECT id,role FROM admin_users LIMIT 1').get();
  return { cookie, csrf: session.csrf_token, founder: { ...founder, csrf_token: session.csrf_token } };
}

function sourceProvenance(i) {
  return {
    schema: 'soy_catalogue_source_provenance_v1', source_record_id: `source-record-${String(i).padStart(3, '0')}`,
    source_docx_sha256: docxSha, source_docx_sha256_status: 'sha256_verified_against_received_docx',
    source_workbook_sha256: null, source_workbook_sha256_status: 'historical_import_report_hash_only_source_workbook_missing',
    source_row: i, source_row_semantics: 'original importer worksheet row (header included); relation to candidate source ordinal verified',
    source_row_verification: 'matched_recovered_importer_record', source_cell_range: 'historical locator retained from importer output',
    source_cell_range_verification: 'not_reverified_against_missing_supplier_workbook',
    source_to_soy_mapping_sha256: mappingSha, source_to_soy_mapping_sha256_status: 'recovered_mapping_registry_pair_reconciled',
    field_sources: { program_name: [{ source_heading_page: i, source_locator: { rendered_page_number: i, pdf_text_line_number: i * 10 }, source_quote_sha256: quoteSha, verification_status: 'source_docx_hash_verified', limitation: null }] },
    identity_evidence: { source_identity: 'Fixture University', status: 'name explicitly present in DOCX; institution identity confirmed from official international college pages', scope_note: 'Institution identity only; offer terms are unverified.', official_sources: [{ title: 'Fixture University International Admissions', url: 'https://fixture.example.edu/admissions' }] },
  };
}

test('recovery payload requires a pinned digest and exact eligible published program/university/code relationships', async () => {
  const bindings = env(); bindings.DB.migrate();
  const session = await founderSession(bindings);
  bindings.DB.sqlite.prepare("INSERT INTO admin_universities(id,name,name_en,name_zh,name_ru,name_tj,city,country,payload_json,status,author_admin_id,created_at,updated_at,public_visible) VALUES('univ-1','测试大学','Fixture University','测试大学','Тестовый университет','Донишгоҳ','Fixture City','China','{}','Published',(SELECT id FROM admin_users LIMIT 1),?,?,1)").run(now, now);
  bindings.DB.sqlite.prepare("INSERT INTO admin_universities(id,name,name_en,name_zh,name_ru,name_tj,city,country,payload_json,status,author_admin_id,created_at,updated_at,public_visible) VALUES('univ-2','Other University','Other University','其他大学','Другой университет','Донишгоҳ дигар','Other City','China','{}','Published',(SELECT id FROM admin_users LIMIT 1),?,?,1)").run(now, now);
  const insert = bindings.DB.sqlite.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,status,offer_status,created_at,updated_at,catalog_type) VALUES(?,?,?,'degree','bachelor','Published','Available',?,?, 'bachelor')");
  for (let i = 1; i <= 3; i++) insert.run(`program-${String(i).padStart(3, '0')}`, 'univ-1', `Fixture ${i}`, now, now);
  insert.run('archived-program-001', 'univ-1', 'Archived fixture', now, now);
  bindings.DB.sqlite.prepare("UPDATE university_programs SET status='Archived',offer_status='Archived' WHERE id='archived-program-001'").run();
  const identity=bindings.DB.sqlite.prepare("INSERT INTO university_identity_assessments(university_id,identity_status,evidence_json,evidence_sha256,reviewed_by,reviewed_at,updated_at) VALUES(?,'verified','{\"sources\":[{\"url\":\"https://fixture.example.edu\"},{\"url\":\"https://registry.example.gov\"}]}',?,(SELECT id FROM admin_users LIMIT 1),?,?)");
  identity.run('univ-1','a'.repeat(64),now,now);identity.run('univ-2','b'.repeat(64),now,now);
  const codeRows = bindings.DB.sqlite.prepare("SELECT internal_program_id,soy_program_code FROM university_program_code_registry WHERE internal_program_id LIKE 'program-%' ORDER BY internal_program_id").all();
  assert.equal(codeRows.length, 3);
  const records = codeRows.map((row, index) => ({
    program_id: row.internal_program_id, soy_program_code: row.soy_program_code, source_provenance: sourceProvenance(index + 1),
    supplier_reported: { schema: 'soy_supplier_reported_v1', source_label: 'Supplier-reported offer document', verification_status: 'unverified', facts: { intake_terms: 'Autumn 2027' }, prices: [{ component: 'tuition', amount: 9000, currency: 'CNY', basis: 'semester', annual_tuition_cny: 18000, source_page: 8, verification_status: 'unverified' }], title: null },
  }));
  const body = { candidate_sha256: candidateSha, records };
  const requestHeaders = { Cookie: session.cookie, 'X-CSRF-Token': session.csrf };
  const path = '/api/v1/admin/universities/catalogue-recovery/import';
  const programStateBefore = bindings.DB.sqlite.prepare('SELECT id,university_id,status,offer_status,name,name_en,name_zh,name_ru,name_tj FROM university_programs ORDER BY id').all();
  const registryBefore = bindings.DB.sqlite.prepare('SELECT * FROM university_program_code_registry ORDER BY internal_program_id').all();
  bindings.DB.sqlite.prepare("INSERT INTO users(id,email,password_hash,password_salt,verified_at,created_at,updated_at) VALUES('student-1','student@example.invalid','hash','salt',?,?,?)").run(now, now, now);
  const learnerToken = 'catalogue-review-learner-session';
  bindings.DB.sqlite.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await digestSession(learnerToken), 'student-1', 'learner-csrf', now + 3600, now, now);
  bindings.DB.sqlite.prepare("INSERT INTO university_applications(id,user_id,public_id,program_ref,message,status,created_at,updated_at) VALUES('app-1','student-1','SOY-TEST-123','program-001','unchanged','submitted',?,?)").run(now, now);
  const applicationBefore = bindings.DB.sqlite.prepare('SELECT * FROM university_applications').all();

  // The production route must reject arbitrary content under the source candidate SHA.
  let response = await workerFetch(request(path, 'POST', body, requestHeaders), bindings);
  assert.equal(response.status, 410);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_program_source_provenance').get().n, 0);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_programs WHERE supplier_reported_json IS NOT NULL').get().n, 0);

  // A payload edited after signing is rejected before any database mutation.
  const canonicalHash = digest(body);
  const tampered = structuredClone(body); tampered.records[0].supplier_reported.facts.intake_terms = 'changed';
  response = await __testImportUniversitySupplierRecovery(request(path, 'POST', tampered, { 'X-CSRF-Token': session.csrf }), bindings, session.founder, canonicalHash);
  assert.equal(response.status, 422);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_programs WHERE supplier_reported_json IS NOT NULL').get().n, 0);
  const reordered = structuredClone(body); reordered.records.reverse();
  response = await __testImportUniversitySupplierRecovery(request(path, 'POST', reordered, { 'X-CSRF-Token': session.csrf }), bindings, session.founder, canonicalHash);
  assert.equal(response.status, 422);
  const spoofedCandidate = structuredClone(body); spoofedCandidate.candidate_sha256 = 'd'.repeat(64);
  response = await __testImportUniversitySupplierRecovery(request(path, 'POST', spoofedCandidate, { 'X-CSRF-Token': session.csrf }), bindings, session.founder, canonicalHash);
  assert.equal(response.status, 422);

  // A signed but incorrect registry tuple, unpublished parent, or archived offer fails closed.
  const wrongCode = structuredClone(body); wrongCode.records[0].soy_program_code = 'SY-INVALID-0000';
  response = await __testImportUniversitySupplierRecovery(request(path, 'POST', wrongCode, { 'X-CSRF-Token': session.csrf }), bindings, session.founder, digest(wrongCode));
  assert.equal(response.status, 409);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_programs WHERE supplier_reported_json IS NOT NULL').get().n, 0);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_program_source_provenance').get().n, 0);
  bindings.DB.sqlite.prepare("UPDATE admin_universities SET public_visible=0 WHERE id='univ-1'").run();
  response = await __testImportUniversitySupplierRecovery(request(path, 'POST', body, { 'X-CSRF-Token': session.csrf }), bindings, session.founder, canonicalHash);
  assert.equal(response.status, 409);
  bindings.DB.sqlite.prepare("UPDATE admin_universities SET public_visible=1 WHERE id='univ-1'").run();
  bindings.DB.sqlite.prepare("UPDATE admin_universities SET name='Other Base',name_en='Other English',name_zh='其他大学',name_ru='Другой вуз',name_tj='Донишгоҳ дигар' WHERE id='univ-1'").run();
  response = await __testImportUniversitySupplierRecovery(request(path, 'POST', body, { 'X-CSRF-Token': session.csrf }), bindings, session.founder, canonicalHash);
  assert.equal(response.status, 409, 'source institution must match one of the linked university localized public names');
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_programs WHERE supplier_reported_json IS NOT NULL').get().n, 0);
  bindings.DB.sqlite.prepare("UPDATE admin_universities SET name='测试大学',name_en='Fixture University',name_zh='测试大学',name_ru='Тестовый университет',name_tj='Донишгоҳ' WHERE id='univ-1'").run();
  const archived = bindings.DB.sqlite.prepare("SELECT soy_program_code FROM university_program_code_registry WHERE internal_program_id='archived-program-001'").get();
  assert.ok(archived?.soy_program_code);
  assert.equal(bindings.DB.sqlite.prepare("SELECT supplier_reported_json FROM university_programs WHERE id='archived-program-001'").get().supplier_reported_json, null);

  // A failure after the first update rolls the entire three-statement batch back.
  bindings.DB.failAtBatchIndex = 1;
  await assert.rejects(() => __testImportUniversitySupplierRecovery(request(path, 'POST', body, { 'X-CSRF-Token': session.csrf }), bindings, session.founder, canonicalHash), /simulated D1 batch failure/);
  bindings.DB.failAtBatchIndex = null;
  assert.equal(bindings.DB.lastBatchSql.length, 3);
  assert.match(bindings.DB.lastBatchSql[0], /UPDATE university_programs AS p SET supplier_reported_json/);
  assert.match(bindings.DB.lastBatchSql[1], /INSERT INTO university_program_source_provenance/);
  assert.match(bindings.DB.lastBatchSql[2], /INSERT OR IGNORE INTO university_catalogue_recovery_batches/);
  assert.equal((bindings.DB.lastBatchSql[0].match(/UPDATE university_programs/g) || []).length, 1);
  assert.deepEqual(bindings.DB.lastBatchSql.map(sql => (sql.match(/\?/g) || []).length), [8, 7, 7]);
  assert.deepEqual(bindings.DB.lastBatchBindings.map(values => values.length), [8, 7, 7]);
  assert.equal(bindings.DB.lastBatchBindings[0][0], JSON.stringify(body.records));
  assert.deepEqual(bindings.DB.lastBatchBindings[0].slice(1, 4), [candidateSha, candidateSha, candidateSha]);
  assert.deepEqual(bindings.DB.lastBatchBindings[0].slice(4), [3, 3, 3, 3]);
  assert.equal(bindings.DB.lastBatchBindings[1][0], JSON.stringify(body.records));
  assert.deepEqual(bindings.DB.lastBatchBindings[1].slice(1, 3), [candidateSha, candidateSha]);
  assert.deepEqual(bindings.DB.lastBatchBindings[1].slice(4), [3, 3, 3]);
  assert.deepEqual(bindings.DB.lastBatchBindings[2].slice(0, 2), [candidateSha, 3]);
  assert.equal(bindings.DB.lastBatchBindings[2][2], session.founder.id);
  assert.deepEqual(bindings.DB.lastBatchBindings[2].slice(4), [candidateSha, candidateSha, 3]);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_programs WHERE supplier_reported_json IS NOT NULL').get().n, 0);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_program_source_provenance').get().n, 0);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_catalogue_recovery_batches').get().n, 0);

  // Exact authorized test payload updates existing published rows atomically and is idempotent.
  response = await __testImportUniversitySupplierRecovery(request(path, 'POST', body, { 'X-CSRF-Token': session.csrf }), bindings, session.founder, canonicalHash);
  const firstBody = await response.json();
  assert.equal(response.status, 200, JSON.stringify(firstBody));
  assert.equal(firstBody.records, 3);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_catalogue_recovery_batches').get().n, 1);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_program_source_provenance').get().n, 3);
  const storedIdentity = JSON.parse(bindings.DB.sqlite.prepare("SELECT provenance_json FROM university_program_source_provenance WHERE program_id='program-001'").get().provenance_json).identity_evidence;
  assert.equal(storedIdentity.source_identity, 'Fixture University');
  assert.equal(storedIdentity.official_sources[0].url, 'https://fixture.example.edu/admissions');
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_programs WHERE json_extract(supplier_reported_json,\'$.verification_status\')=\'unverified\' AND json_extract(supplier_reported_json,\'$.candidate_sha256\')=?').get(candidateSha).n, 3);
  const publicCatalogResponse = await workerFetch(request('/api/v1/universities', 'GET', undefined, { Cookie: `soyint_session=${learnerToken}` }), bindings);
  assert.equal(publicCatalogResponse.status, 200);
  const publicCatalogText = await publicCatalogResponse.text();
  assert.doesNotMatch(publicCatalogText, /identity_evidence|official_sources|fixture\.example\.edu/);
  const retry = await __testImportUniversitySupplierRecovery(request(path, 'POST', body, { 'X-CSRF-Token': session.csrf }), bindings, session.founder, canonicalHash);
  assert.equal(retry.status, 200);
  assert.deepEqual(bindings.DB.sqlite.prepare('SELECT * FROM university_program_code_registry ORDER BY internal_program_id').all(), registryBefore);
  assert.deepEqual(bindings.DB.sqlite.prepare('SELECT * FROM university_applications').all(), applicationBefore);
  assert.deepEqual(bindings.DB.sqlite.prepare('SELECT id,university_id,status,offer_status,name,name_en,name_zh,name_ru,name_tj FROM university_programs ORDER BY id').all(), programStateBefore);

  // Schema rollback archives supplier data before removing the public overlay.
  bindings.DB.sqlite.exec(readFileSync(resolve('migrations/rollback/0036_supplier_reported_catalogue.sql'), 'utf8'));
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_catalogue_recovery_archive').get().n, 3);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM pragma_table_info(\'university_programs\') WHERE name=\'supplier_reported_json\'').get().n, 0);
  assert.deepEqual(bindings.DB.sqlite.prepare('SELECT * FROM university_program_code_registry ORDER BY internal_program_id').all(), registryBefore);
  assert.deepEqual(bindings.DB.sqlite.prepare('SELECT * FROM university_applications').all(), applicationBefore);
  bindings.DB.sqlite.close();
});
