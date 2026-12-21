import { PRIVATE_PINS, PRIVATE_IDS } from '../src/release-private-data.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fetch as workerFetch } from '../src/index.js';
import { adminTotpCode, __testRecoveryBatchDigests } from '../src/admin.js';

const origin = 'https://soyint.test';
const bootstrapToken = 'b'.repeat(64);
const workbookSha = PRIVATE_PINS[25];
const mappingSha = PRIVATE_PINS[26];
const docxSha = 'a'.repeat(64), quoteSha = 'c'.repeat(64);
const sourceCandidateSha = 'e'.repeat(64);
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
  constructor() { this.sqlite = new DatabaseSync(':memory:'); }
  prepare(sql) { return new Statement(this, sql); }
  batch(statements) {
    this.beforeNextBatch?.(); this.beforeNextBatch = null;
    this.sqlite.exec('BEGIN');
    try { const results = statements.map(statement => statement.run()); this.sqlite.exec('COMMIT'); return results; }
    catch (error) { this.sqlite.exec('ROLLBACK'); throw error; }
  }
  migrate() {
    for (const file of readdirSync('migrations').filter(file => /^\d+_.*\.sql$/.test(file)).sort()) this.sqlite.exec(readFileSync(resolve('migrations', file), 'utf8'));
  }
}
const approvalKey = 'trusted-test-release-key-for-university-catalogue-v2';
const env = () => ({ DB: new TestD1(), WEB_ORIGIN: origin, REGISTRATION_ENABLED: 'false', LEGAL_APPROVED: 'false', RATE_LIMIT_SECRET: 'r'.repeat(64), ADMIN_MFA_ENCRYPTION_KEY: 'a'.repeat(64), ADMIN_BOOTSTRAP_TOKEN: bootstrapToken, UNIVERSITY_CATALOGUE_RECOVERY_V2_ENABLED: 'true', UNIVERSITY_CATALOGUE_RECOVERY_APPROVAL_KEY: approvalKey });
function request(path, method = 'GET', body, headers = {}) {
  return new Request(`${origin}${path}`, { method, headers: { Origin: origin, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
const canonicalJson = value => Array.isArray(value) ? `[${value.map(canonicalJson).join(',')}]` : value && typeof value === 'object' ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}` : JSON.stringify(value);
const digest = value => createHash('sha256').update(canonicalJson(value)).digest('hex');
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
  return { cookie, csrf: session.csrf_token, founder };
}
function workbookProvenance(row, identityMode) {
  const confirmed = identityMode === 'confirmed';
  return {
    schema: 'soy_catalogue_source_provenance_v2', source_record_id: `fixture-source-${row}`,
    source_docx_sha256: docxSha, source_docx_sha256_status: 'fixture hash bound',
    source_workbook_sha256: workbookSha, source_workbook_sha256_status: 'source_workbook_hash_verified',
    source_workbook_worksheet: 'Programs', source_row: row, source_row_semantics: 'one-based worksheet row including header',
    source_row_verification: 'synthetic fixture locator', source_cell_range: `D${row}:F${row}`, source_cell_range_verification: 'source_workbook_hash_verified',
    source_to_soy_mapping_sha256: mappingSha, source_to_soy_mapping_sha256_status: 'source mapping digest bound',
    field_sources: { program_name: [{ source_heading_page: null, source_locator: null, source_quote_sha256: quoteSha,
      verification_status: 'source_workbook_hash_verified', limitation: 'synthetic test source', source_kind: 'workbook',
      workbook_locator: { worksheet: 'Programs', row, cell_range: `D${row}` } }] },
    identity_evidence: confirmed
      ? { source_identity: 'Fixture University', status: 'name explicitly present in DOCX; institution identity confirmed from official international college pages', scope_note: 'Synthetic fixture only.', official_sources: [{ title: 'Fixture official admissions', url: 'https://fixture.example.edu/admissions' }] }
      : { source_identity: null, status: 'identity_unresolved', scope_note: 'No verified institution binding; synthetic fixture.', official_sources: [] },
  };
}
function fixtureRecord(index, reviewSnapshot) {
  const row = 70 + index;
  const confirmed = reviewSnapshot.identity === 'confirmed';
  return {
    program_id: `stage-program-${index}`, soy_program_code: `${PRIVATE_IDS[6]}-${String(index).padStart(3, '0')}`,
    expected_university_id: 'stage-university',
    supplier_reported: { schema: 'soy_supplier_reported_v1', verification_status: 'unverified', source_label: 'Supplier-reported offer document', facts: { intake_terms: 'Spring 2027' }, prices: [], title: null,
      translations: { program_name: [{ en: 'Synthetic title', ru: 'Тестовое название', tj: 'Номи озмоишӣ', translation_status: 'machine_translation_unreviewed', source_status: 'source-backed draft', source_page: null }] } },
    source_provenance: workbookProvenance(row, confirmed ? 'confirmed' : 'unresolved'),
    review_snapshot: reviewSnapshot,
  };
}
async function makeBatch(records, action = 'dry_run') {
  const body = { schema_version: 2, action, candidate_sha256: sourceCandidateSha, source_workbook_sha256: workbookSha,
    source_mapping_sha256: mappingSha, record_count: records.length, payload_sha256: '0'.repeat(64), batch_id: '0'.repeat(64), records };
  const computed = await __testRecoveryBatchDigests(body);
  body.payload_sha256 = computed.payloadSha; body.batch_id = computed.batchId;
  return body;
}

async function seeded() {
  const bindings = env(); bindings.DB.migrate();
  const session = await founderSession(bindings);
  bindings.DB.sqlite.prepare("INSERT INTO admin_universities(id,name,name_en,name_zh,name_ru,name_tj,city,country,payload_json,status,author_admin_id,created_at,updated_at,public_visible) VALUES('stage-university','测试大学','Fixture University','测试大学','Тестовый университет','Донишгоҳ','Test City','China','{}','Draft',(SELECT id FROM admin_users LIMIT 1),?,?,0)").run(now, now);
  bindings.DB.sqlite.prepare("INSERT INTO university_identity_assessments(university_id,identity_status,evidence_json,evidence_sha256,reviewed_by,reviewed_at,updated_at) VALUES('stage-university','verified','{\"sources\":[{\"url\":\"https://fixture.example.edu\"},{\"url\":\"https://registry.example.gov\"}]}',?,(SELECT id FROM admin_users LIMIT 1),?,?)").run('a'.repeat(64),now,now);
  const insert = bindings.DB.sqlite.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,status,offer_status,created_at,updated_at,catalog_type,soy_type_code,soy_city_code,soy_intake_month,soy_intake_year) VALUES(?, 'stage-university', '', 'language', 'non_degree', 'Draft', 'Draft', ?, ?, 'language','UN','TESTCITY',3,2027)");
  for (let i = 1; i <= 5; i++) insert.run(`stage-program-${i}`, now, now);
  return { bindings, session };
}
const adminHeaders = session => ({ Cookie: session.cookie, 'X-CSRF-Token': session.csrf });
const batchPath = '/api/v1/admin/universities/catalogue-recovery/v2/batches';

test('private source application requires exact workbook targets and never publishes', async () => {
  const { bindings, session } = await seeded();
  const snapshot = { identity:'unresolved', offer:'unverified', localization:'pending', photo:'none', intake:'unsupported' };
  const records = [fixtureRecord(1,snapshot),fixtureRecord(2,snapshot)];
  const body = await makeBatch(records,'register');
  let response = await workerFetch(request(batchPath,'POST',body,adminHeaders(session)),bindings);
  assert.equal(response.status,200);
  const path=`${batchPath}/${body.batch_id}/apply-private`;
  const apply=()=>workerFetch(request(path,'POST',{schema_version:2,action:'apply_private'},adminHeaders(session)),bindings);
  response=await apply();assert.equal(response.status,409,'untrusted payload cannot be applied');
  const trust=bindings.DB.sqlite.prepare('INSERT INTO university_private_source_bindings VALUES(?,?,?,?,?,?,?,?,?,?)');
  for(const record of records) trust.run(sourceCandidateSha,workbookSha,mappingSha,'Programs',record.source_provenance.source_row,
    record.expected_university_id,record.program_id,record.soy_program_code,digest(record.supplier_reported),digest(record.source_provenance));
  assert.throws(()=>bindings.DB.sqlite.exec('UPDATE university_private_source_bindings SET source_row=source_row'),/immutable/);
  assert.throws(()=>bindings.DB.sqlite.exec("UPDATE university_catalogue_recovery_v2_records SET supplier_reported_json='{}'"),/immutable/);
  const insert=bindings.DB.sqlite.prepare('INSERT INTO university_completeness_source_targets(source_sha256,source_mapping_sha256,worksheet,source_row,university_id,program_id,soy_program_code) VALUES(?,?,?,?,?,?,?)');
  insert.run(workbookSha,mappingSha,'Programs',71,'stage-university',records[0].program_id,records[0].soy_program_code);
  response=await apply();assert.equal(response.status,409);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) n FROM university_programs WHERE supplier_reported_json IS NOT NULL').get().n,0,'partial update rolled back');
  insert.run(workbookSha,mappingSha,'Programs',72,'stage-university',records[1].program_id,records[1].soy_program_code);
  const before=bindings.DB.sqlite.prepare('SELECT id,university_id,status,offer_status,name FROM university_programs ORDER BY id').all();
  response=await apply();assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
  assert.equal((await response.json()).records,2);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) n FROM university_program_source_provenance').get().n,2);
  assert.equal(bindings.DB.sqlite.prepare("SELECT count(*) n FROM university_programs WHERE json_extract(supplier_reported_json,'$.verification_status')='unverified'").get().n,2);
  assert.deepEqual(bindings.DB.sqlite.prepare('SELECT id,university_id,status,offer_status,name FROM university_programs ORDER BY id').all(),before);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) n FROM university_applications').get().n,0);
  response=await apply();assert.equal((await response.json()).idempotent,true);
  bindings.DB.sqlite.close();
});

test('private source application rejects altered supplier payloads even from a Founder', async () => {
  const { bindings, session } = await seeded();
  const record=fixtureRecord(1,{identity:'unresolved',offer:'unverified',localization:'pending',photo:'none',intake:'unsupported'});
  const body=await makeBatch([record],'register');
  const registered=await workerFetch(request(batchPath,'POST',body,adminHeaders(session)),bindings);
  assert.equal(registered.status,200);
  bindings.DB.sqlite.prepare('INSERT INTO university_private_source_bindings VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(sourceCandidateSha,workbookSha,mappingSha,'Programs',record.source_provenance.source_row,record.expected_university_id,
      record.program_id,record.soy_program_code,digest({altered:true}),digest(record.source_provenance));
  const response=await workerFetch(request(`${batchPath}/${body.batch_id}/apply-private`,'POST',{schema_version:2,action:'apply_private'},adminHeaders(session)),bindings);
  assert.equal(response.status,409);assert.equal((await response.json()).error,'private_source_binding_mismatch');
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) n FROM university_programs WHERE supplier_reported_json IS NOT NULL').get().n,0);
  bindings.DB.sqlite.close();
});

 test('v2 workbook batches dry-run and register privately with exact digest, idempotency, and no public/history mutation', async () => {
  const { bindings, session } = await seeded();
  const snapshots = [
    { identity: 'unresolved', offer: 'verified', localization: 'human_reviewed', photo: 'none', intake: 'unsupported' },
    { identity: 'confirmed', offer: 'conflicting', localization: 'human_reviewed', photo: 'none', intake: 'verified_current' },
    { identity: 'confirmed', offer: 'verified', localization: 'pending', photo: 'none', intake: 'verified_current' },
    { identity: 'confirmed', offer: 'verified', localization: 'human_reviewed', photo: 'unapproved', intake: 'verified_current' },
    { identity: 'confirmed', offer: 'verified', localization: 'human_reviewed', photo: 'none', intake: 'verified_current' },
  ];
  const records = snapshots.map((snapshot, index) => fixtureRecord(index + 1, snapshot));
  for (const record of records) delete record.expected_university_id; // the worker resolves and stores the linked university from the canonical registry
  const body = await makeBatch(records);
  const programsBefore = bindings.DB.sqlite.prepare('SELECT id,university_id,status,offer_status,name,name_en,name_zh,name_ru,name_tj,supplier_reported_json FROM university_programs ORDER BY id').all();
  const codesBefore = bindings.DB.sqlite.prepare('SELECT * FROM university_program_code_registry ORDER BY internal_program_id').all();
  const applicationsBefore = bindings.DB.sqlite.prepare('SELECT * FROM university_applications ORDER BY id').all();
  let response = await workerFetch(request(batchPath, 'POST', body, adminHeaders(session)), bindings);
  let result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  assert.equal(result.action, 'dry_run'); assert.equal(result.record_count, 5); assert.equal(result.linked_records, 5); assert.equal(result.publishable_records, 0);
  assert.deepEqual(new Set(result.blockers), new Set(['identity_not_confirmed','supplier_offer_conflict','localization_pending_human_review','photo_unapproved','intake_unverified']));
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_catalogue_recovery_v2_batches').get().n, 0, 'dry-run has no writes');

  body.action = 'register';
  response = await workerFetch(request(batchPath, 'POST', body, adminHeaders(session)), bindings);
  result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result)); assert.equal(result.state, 'staged_private'); assert.equal(result.publishable_records, 0);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_catalogue_recovery_v2_batches').get().n, 1);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_catalogue_recovery_v2_records').get().n, 5);
  assert.deepEqual(bindings.DB.sqlite.prepare('SELECT id,university_id,status,offer_status,name,name_en,name_zh,name_ru,name_tj,supplier_reported_json FROM university_programs ORDER BY id').all(), programsBefore);
  assert.deepEqual(bindings.DB.sqlite.prepare('SELECT * FROM university_program_code_registry ORDER BY internal_program_id').all(), codesBefore);
  assert.deepEqual(bindings.DB.sqlite.prepare('SELECT * FROM university_applications ORDER BY id').all(), applicationsBefore);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_program_source_provenance').get().n, 0, 'private source evidence remains in staging only');

  const retry = await (await workerFetch(request(batchPath, 'POST', body, adminHeaders(session)), bindings)).json();
  assert.equal(retry.idempotent, true);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_catalogue_recovery_v2_records').get().n, 5);

  // Each cited blocker is attached to a registered private row; publication is always blocked.
  const publish = await workerFetch(request(`${batchPath}/${body.batch_id}/publish`, 'POST', { schema_version: 2, action: 'publish' }, adminHeaders(session)), bindings);
  const blocked = await publish.json();
  assert.equal(publish.status, 409); assert.equal(blocked.error, 'publication_blocked');
  assert.deepEqual(new Set(blocked.blockers), new Set(['identity_not_confirmed','supplier_offer_conflict','localization_pending_human_review','photo_unapproved','intake_unverified','trusted_release_acceptance_missing']));
  assert.deepEqual(bindings.DB.sqlite.prepare('SELECT id,university_id,status,offer_status,name,name_en,name_zh,name_ru,name_tj,supplier_reported_json FROM university_programs ORDER BY id').all(), programsBefore);
  assert.deepEqual(bindings.DB.sqlite.prepare('SELECT * FROM university_program_code_registry ORDER BY internal_program_id').all(), codesBefore);
  assert.deepEqual(bindings.DB.sqlite.prepare('SELECT * FROM university_applications ORDER BY id').all(), applicationsBefore);
  bindings.DB.sqlite.close();
});

test('v2 digest, workbook provenance, registry identity and feature gate fail closed', async () => {
  const { bindings, session } = await seeded();
  const one = fixtureRecord(1, { identity: 'confirmed', offer: 'unverified', localization: 'pending', photo: 'none', intake: 'unsupported' });
  let body = await makeBatch([one]);
  body.action = 'register';
  const tampered = structuredClone(body); tampered.records[0].supplier_reported.facts.intake_terms = 'different';
  let response = await workerFetch(request(batchPath, 'POST', tampered, adminHeaders(session)), bindings);
  assert.equal(response.status, 422); assert.equal((await response.json()).error, 'recovery_batch_digest_mismatch');
  const wrongWorkbook = structuredClone(body); wrongWorkbook.source_workbook_sha256 = 'f'.repeat(64);
  response = await workerFetch(request(batchPath, 'POST', wrongWorkbook, adminHeaders(session)), bindings);
  assert.equal(response.status, 422);
  const wrongCell = structuredClone(body); wrongCell.records[0].source_provenance.field_sources.program_name[0].workbook_locator.cell_range = 'D69';
  const wrongCellDigest = await makeBatch(wrongCell.records); wrongCellDigest.action = 'register';
  response = await workerFetch(request(batchPath, 'POST', wrongCellDigest, adminHeaders(session)), bindings);
  assert.equal(response.status, 422);
  const wrongCode = structuredClone(body); wrongCode.records[0].soy_program_code = PRIVATE_IDS[7];
  const wrongCodeDigest = await makeBatch(wrongCode.records); wrongCodeDigest.action = 'register';
  response = await workerFetch(request(batchPath, 'POST', wrongCodeDigest, adminHeaders(session)), bindings);
  assert.equal(response.status, 409);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_catalogue_recovery_v2_batches').get().n, 0);
  bindings.DB.sqlite.close();
});

test('v1 fixed recovery import is retired and does not write', async () => {
  const { bindings, session } = await seeded();
  const response = await workerFetch(request('/api/v1/admin/universities/catalogue-recovery/import', 'POST', { candidate_sha256: 'a'.repeat(64), records: [] }, adminHeaders(session)), bindings);
  assert.equal(response.status, 410);
  assert.equal((await response.json()).supported_version, 2);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_programs WHERE supplier_reported_json IS NOT NULL').get().n, 0);
  bindings.DB.sqlite.close();
});

test('only an exact immutable signed acceptance can publish eligible staged records', async () => {
  const { bindings, session } = await seeded();
  bindings.DB.sqlite.prepare("UPDATE admin_universities SET status='Published' WHERE id='stage-university'").run();
  bindings.DB.sqlite.prepare("UPDATE university_programs SET status='Published',offer_status='Available' WHERE id='stage-program-1'").run();
  const record = fixtureRecord(1, { identity: 'confirmed', offer: 'verified', localization: 'english_source_verified', photo: 'none', intake: 'unconfirmed' });
  const body = await makeBatch([record], 'register');
  const registered = await workerFetch(request(batchPath, 'POST', body, adminHeaders(session)), bindings);
  assert.equal(registered.status, 200);
  const publicRecord = {
    name_en: 'Fixture Language Program', name_zh: null, name_ru: null, name_tj: null,
    source_reference: 'https://fixture.example.edu/program', verified_at: new Date().toISOString(),
    intake_label: '2027 entry dates not confirmed', intake_start: null, intake_application_deadline: null, availability_status: 'unconfirmed',
    fees: [
      { fee_type: 'application', amount: 450, currency: 'CNY', fee_period: 'per application', source_kind: 'official', source_reference: 'https://fixture.example.edu/fees' },
      { fee_type: 'tuition', amount: 8500, currency: 'CNY', fee_period: 'per semester', source_kind: 'official', source_reference: 'https://fixture.example.edu/fees' },
    ],
  };
  const evidence = () => ({ reviewer_id: 'qualified-reviewer-01', evidence_sha256: 'd'.repeat(64) });
  const approval = {
    schema_version: 2, criteria_version: 'soy-university-release-v2', batch_id: body.batch_id, payload_sha256: body.payload_sha256,
    approved_at: Math.floor(Date.now() / 1000),
    records: [{ program_id: record.program_id, soy_program_code: record.soy_program_code, expected_university_id: record.expected_university_id,
      gates: { identity: 'confirmed', offer: 'verified', localization: 'english_source_verified', photo: 'none', intake: 'unconfirmed' },
      reviews: { identity: evidence(), offer: evidence(), localization: evidence(), photo: evidence(), intake: evidence() }, public_record: publicRecord }],
  };
  const signature = createHmac('sha256', approvalKey).update(canonicalJson(approval)).digest('hex');
  const acceptancePath = `${batchPath}/${body.batch_id}/acceptance`;
  const forged = await workerFetch(request(acceptancePath, 'POST', { approval, signature: '0'.repeat(64) }, adminHeaders(session)), bindings);
  assert.equal(forged.status, 403);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_catalogue_recovery_v2_approvals').get().n, 0);
  const leakedTranslation = structuredClone(approval);
  leakedTranslation.records[0].public_record.name_ru = 'Машинный перевод';
  const leakedSignature = createHmac('sha256', approvalKey).update(canonicalJson(leakedTranslation)).digest('hex');
  const rejectedTranslation = await workerFetch(request(acceptancePath, 'POST', { approval: leakedTranslation, signature: leakedSignature }, adminHeaders(session)), bindings);
  assert.equal(rejectedTranslation.status, 422, 'English-only acceptance cannot publish pending RU/TJ/ZH text');
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_catalogue_recovery_v2_approvals').get().n, 0);
  const acceptance = await workerFetch(request(acceptancePath, 'POST', { approval, signature }, adminHeaders(session)), bindings);
  assert.equal(acceptance.status, 200, await acceptance.clone().text());
  const approvalRows = bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_catalogue_recovery_v2_approvals').get();
  assert.equal(approvalRows.n, 1);
  assert.throws(() => bindings.DB.sqlite.prepare('UPDATE university_catalogue_recovery_v2_approvals SET signature=?').run('0'.repeat(64)), /immutable/);
  const before = bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_applications').get().n;
  const publishPath = `${batchPath}/${body.batch_id}/publish`;
  bindings.DB.beforeNextBatch = () => bindings.DB.sqlite.prepare("UPDATE university_programs SET status='Archived' WHERE id=?").run(record.program_id);
  const raced = await workerFetch(request(publishPath, 'POST', { schema_version: 2, action: 'publish' }, adminHeaders(session)), bindings);
  assert.equal(raced.status, 409);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_program_intakes WHERE program_id=?').get(record.program_id).n, 0, 'race rollback leaves no intake');
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_program_fees WHERE program_id=?').get(record.program_id).n, 0, 'race rollback leaves no fee');
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_program_source_provenance WHERE program_id=?').get(record.program_id).n, 0, 'race rollback leaves no published provenance');
  assert.equal(bindings.DB.sqlite.prepare('SELECT state FROM university_catalogue_recovery_v2_batches WHERE batch_id=?').get(body.batch_id).state, 'staged_private');
  assert.equal(bindings.DB.sqlite.prepare('SELECT state FROM university_catalogue_recovery_v2_records WHERE batch_id=?').get(body.batch_id).state, 'staged_private');
  bindings.DB.sqlite.prepare("UPDATE university_programs SET status='Published' WHERE id=?").run(record.program_id);
  const published = await workerFetch(request(publishPath, 'POST', { schema_version: 2, action: 'publish' }, adminHeaders(session)), bindings);
  assert.equal(published.status, 200, await published.clone().text());
  const program = bindings.DB.sqlite.prepare('SELECT name,name_en,name_zh,name_ru,name_tj,status,offer_status,supplier_reported_json FROM university_programs WHERE id=?').get(record.program_id);
  assert.equal(program.name, publicRecord.name_en); assert.equal(program.name_ru, null); assert.equal(program.status, 'Published'); assert.equal(program.offer_status, 'Available');
  assert.equal(program.supplier_reported_json, null, 'raw supplier terms remain private after public release');
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_program_intakes WHERE program_id=? AND verification_status=\'unverified\' AND availability_status=\'unconfirmed\'').get(record.program_id).n, 1);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_program_fees WHERE program_id=? AND verification_status=\'verified\'').get(record.program_id).n, 2);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_applications').get().n, before, 'application history is unchanged');
  const replay = await workerFetch(request(publishPath, 'POST', { schema_version: 2, action: 'publish' }, adminHeaders(session)), bindings);
  assert.equal(replay.status, 200); assert.equal((await replay.json()).idempotent, true);
  bindings.DB.sqlite.close();
});

test('private source review is Founder-only and never cacheable', async () => {
  const {bindings,session}=await seeded(), db=bindings.DB.sqlite;
  const code=db.prepare("SELECT soy_program_code FROM university_program_code_registry WHERE internal_program_id='stage-program-1'").get().soy_program_code;
  db.prepare("UPDATE university_programs SET supplier_reported_json=? WHERE id='stage-program-1'").run(JSON.stringify({verification_status:'unverified',facts:{age_terms:'fixture'}}));
  db.prepare("INSERT INTO university_program_source_provenance(program_id,candidate_sha256,provenance_json,updated_at) VALUES('stage-program-1',?,?,1)").run('a'.repeat(64),JSON.stringify({source:'fixture'}));
  db.prepare("INSERT INTO university_private_translation_drafts(program_id,batch_id,field_name,source_text_sha256,bundle_sha256,draft_json,review_status) VALUES('stage-program-1','fixture','requirements_terms',?,?,?,'pending_native_review')").run('b'.repeat(64),'c'.repeat(64),JSON.stringify({text:{status:'machine_translation_unreviewed'}}));
  const path='/api/v1/admin/universities/recovery-record?code='+encodeURIComponent(code);
  let response=await workerFetch(request(path),bindings);assert.equal(response.status,401);
  response=await workerFetch(request(path,'GET',undefined,adminHeaders(session)),bindings);
  assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/private, no-store/);
  const privateRecord=await response.json();
  assert.equal(privateRecord.supplier_reported.verification_status,'unverified');
  assert.equal(privateRecord.translation_drafts[0].review_status,'pending_native_review');
  assert.equal(privateRecord.translation_drafts[0].draft.text.status,'machine_translation_unreviewed');
  db.prepare("UPDATE admin_users SET role='Admin' WHERE role='Founder'").run();
  response=await workerFetch(request(path,'GET',undefined,adminHeaders(session)),bindings);assert.equal(response.status,403);
  db.close();
});
