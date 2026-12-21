import { PRIVATE_PINS, PRIVATE_IDS } from '../src/release-private-data.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { digest, fetch as workerFetch } from '../src/index.js';
import { adminDigest } from '../src/admin.js';

class Statement {
  constructor(db, sql, values = []) { this.db = db; this.sql = sql; this.values = values; }
  bind(...values) { this.values = values; return this; }
  first() { return this.db.sqlite.prepare(this.sql).get(...this.values) || null; }
  all() { return { results: this.db.sqlite.prepare(this.sql).all(...this.values) }; }
  run() { const result = this.db.sqlite.prepare(this.sql).run(...this.values); return { meta: { changes: Number(result.changes) } }; }
}
class TestD1 {
  constructor() { this.sqlite = new DatabaseSync(':memory:'); }
  prepare(sql) { return new Statement(this, sql); }
  batch(statements) { this.sqlite.exec('BEGIN'); try { const rows = statements.map(s => /^\s*SELECT/i.test(s.sql) ? s.all() : s.run()); this.sqlite.exec('COMMIT'); return rows; } catch (error) { this.sqlite.exec('ROLLBACK'); throw error; } }
  migrate() { for (const file of ['0001_initial.sql', '0002_admin_auth.sql', '0003_admin_management.sql', '0004_private_curriculum.sql', '0005_admin_private_documents.sql', '0006_university_catalog.sql', '0007_university_public_filters.sql', '0008_university_admissions_costs.sql', '0009_university_applications_favorites_verification.sql','0010_learner_academic_profiles_outcomes.sql','0011_learner_onboarding_placement.sql','0012_course_certificates.sql','0013_official_certification_standard.sql','0024_university_names_and_source_codes.sql','0025_soy_programme_codes_and_expenses.sql','0027_university_program_photos.sql','0029_university_photo_asset_compat.sql','0033_university_program_catalog_types.sql','0036_supplier_reported_catalogue.sql','0040_university_completeness_v2.sql','0041_university_completeness_source_targets.sql','0046_global_completeness_visibility.sql','0047_private_university_translation_drafts.sql','0049_university_completeness_score_cache.sql']) this.sqlite.exec(readFileSync(resolve('migrations', file), 'utf8')); }
}
const origin = 'https://soyint.test';
const now = Math.floor(Date.now() / 1000);
const env = () => ({ DB: new TestD1(), WEB_ORIGIN: origin, ADMIN_ORIGIN: 'https://admin.soyint.test', REGISTRATION_ENABLED: 'false', LEGAL_APPROVED: 'false', RATE_LIMIT_SECRET: 'r'.repeat(64), ADMIN_MFA_ENCRYPTION_KEY: 'a'.repeat(64), RESEND_API_KEY: 'test-key' });
const request = (path, method = 'GET', body, headers = {}) => new Request(`${origin}${path}`, { method, headers: { Origin: origin, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : value && typeof value === 'object' ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}` : JSON.stringify(value);
const sha = value => createHash('sha256').update(value).digest('hex');
function importBody(sourceSha, operations, action='apply', sourceKind='official') {
  const payloadSha=sha(canonical({schema_version:1,source_sha256:sourceSha,source_kind:sourceKind,operations}));
  const batchId=sha(canonical({schema_version:1,source_sha256:sourceSha,operation_count:operations.length,payload_sha256:payloadSha}));
  return {schema_version:1,action,source_sha256:sourceSha,source_kind:sourceKind,payload_sha256:payloadSha,batch_id:batchId,operations};
}
function seedWorkbookSourceTarget(db, publicId, programCode, sourceRow) {
  const target=db.prepare(`SELECT p.id AS program_id,p.university_id,u.public_id FROM university_program_code_registry cr JOIN university_programs p ON p.id=cr.internal_program_id JOIN admin_universities u ON u.id=p.university_id WHERE cr.soy_program_code=? AND u.public_id=?`).get(programCode,publicId);
  assert.ok(target);
  const mapping=db.prepare('SELECT source_mapping_sha256 FROM university_completeness_source_targets LIMIT 1').get();assert.ok(mapping);
  db.prepare(`INSERT OR IGNORE INTO university_completeness_source_targets(source_sha256,source_mapping_sha256,worksheet,source_row,university_id,program_id,soy_program_code) VALUES(?,?,'Programs',?,?,?,?)`).run(PRIVATE_PINS[25],mapping.source_mapping_sha256,sourceRow,target.university_id,target.program_id,programCode);
}

async function founderSession(bindings, role = 'Founder') {
  const id = `${role.toLowerCase()}-admin`; const token = `${role.toLowerCase()}-session-token`; const csrf = `${role.toLowerCase()}-csrf-token`;
  bindings.DB.sqlite.prepare("INSERT INTO admin_users(id,email,password_hash,password_salt,role,mfa_secret_ciphertext,mfa_enabled,last_totp_counter,active,created_at,updated_at) VALUES(?,?,?,?,?,'ciphertext',1,-1,1,?,?)").run(id, `${role.toLowerCase()}@example.invalid`, 'hash', 'salt', role, now, now);
  bindings.DB.sqlite.prepare('INSERT INTO admin_sessions(session_hash,admin_id,csrf_token,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await adminDigest(token), id, csrf, now, now + 3600, now);
  return { id, cookie: `soyint_admin=${token}`, csrf };
}

test('Founder management APIs enforce roles, CSRF, validation, and audit logging', async () => {
  const bindings = env(); bindings.DB.migrate(); const founder = await founderSession(bindings); const viewer = await founderSession(bindings, 'Viewer');
  bindings.DB.sqlite.prepare('INSERT INTO users(id,email,password_hash,password_salt,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('learner-1', 'student@example.invalid', 'hash', 'salt', 'Student', now, now);
  const header = { Cookie: founder.cookie, 'X-CSRF-Token': founder.csrf };
  let response = await workerFetch(request('/api/v1/admin/dashboard', 'GET', undefined, { Cookie: founder.cookie }), bindings);
  assert.equal(response.status, 200); assert.equal((await response.json()).users.total, 1);
  response = await workerFetch(request('/api/v1/admin/users?q=student', 'GET', undefined, { Cookie: founder.cookie }), bindings);
  assert.equal(response.status, 200); assert.equal((await response.json()).users[0].id, 'learner-1');
  response = await workerFetch(request('/api/v1/admin/users/learner-1/status', 'POST', { active: false }, { Cookie: founder.cookie }), bindings);
  assert.equal(response.status, 403);
  response = await workerFetch(request('/api/v1/admin/users/learner-1/status', 'POST', { active: false }, header), bindings);
  assert.equal(response.status, 200); assert.equal((await response.json()).active, false);
  response = await workerFetch(request('/api/v1/admin/content-drafts', 'POST', { kind: 'translation', canonical_id: 'HSK1-0001', locale: 'en', payload: { translation: 'example' } }, header), bindings);
  assert.equal(response.status, 201); const draft = await response.json();
  response = await workerFetch(request('/api/v1/admin/content-drafts', 'GET', undefined, { Cookie: founder.cookie }), bindings);
  assert.equal(response.status, 200); assert.deepEqual((await response.json()).drafts[0].payload, { translation: 'example' });
  response = await workerFetch(request(`/api/v1/admin/content-drafts/${draft.id}`, 'PUT', { payload: { translation: 'revised' } }, header), bindings);
  assert.equal(response.status, 200);
  response = await workerFetch(request(`/api/v1/admin/content-drafts/${draft.id}`, 'PUT', { status: 'Review' }, header), bindings);
  assert.equal(response.status, 200); assert.equal((await response.json()).status, 'Review');
  response = await workerFetch(request(`/api/v1/admin/content-drafts/${draft.id}/publish`, 'POST', {}, header), bindings);
  assert.equal(response.status, 422);
  response = await workerFetch(request(`/api/v1/admin/content-drafts/${draft.id}/publish`, 'POST', { confirmation: `PUBLISH ${draft.id}` }, header), bindings);
  assert.equal(response.status, 200); assert.equal((await response.json()).publication_note, 'No public export was changed.');
  response = await workerFetch(request('/api/v1/admin/universities', 'POST', { name: 'Example University', city: 'Beijing', payload: { programmes: [] } }, header), bindings);
  assert.equal(response.status, 422);
  response = await workerFetch(request('/api/v1/admin/universities', 'POST', { name: 'Example University', city: 'Beijing', payload: { programs: [] } }, header), bindings);
  assert.equal(response.status, 201); const university = await response.json();
  bindings.DB.sqlite.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,duration_json,instruction_languages_json,status,created_at,updated_at,catalog_type) VALUES('admin-program',?,'Admin managed language program','language','language','{}','[]','Draft',1,1,'language')").run(university.id);
  bindings.DB.sqlite.prepare("UPDATE university_programs SET source_program_code='CONFIDENTIAL-SUPPLIER-77' WHERE id='admin-program'").run();
  response = await workerFetch(request(`/api/v1/admin/university-program-codes?q=${PRIVATE_IDS[1]}`,'GET',undefined,{Cookie:founder.cookie}), bindings);
  assert.equal(response.status,200);const codeSearch=await response.json();assert.equal(codeSearch.codes.length,1);assert.equal(codeSearch.codes[0].program_code,PRIVATE_IDS[2]);assert.equal(codeSearch.codes[0].program_name,'Admin managed language program');assert.equal(JSON.stringify(codeSearch).includes('CONFIDENTIAL-SUPPLIER-77'),false);
  response = await workerFetch(request(`/api/v1/admin/universities/${university.id}/programmes/admin-program/status`, 'POST', { offer_status: 'Closed' }, { Cookie: founder.cookie }), bindings);
  assert.equal(response.status,403);
  response = await workerFetch(request(`/api/v1/admin/universities/${university.id}/programmes/admin-program/status`, 'POST', { offer_status: 'Closed' }, header), bindings);
  assert.equal(response.status, 200);assert.equal((await response.json()).offer_status,'Closed');
  assert.equal(bindings.DB.sqlite.prepare("SELECT offer_status FROM university_programs WHERE id='admin-program'").get().offer_status,'Closed');
  response = await workerFetch(request(`/api/v1/admin/universities/${university.id}/programmes/admin-program/expenses`, 'POST', { expense_type:'registration', cost_class:'mandatory', presence_status:'specified', amount:400, currency:'CNY', fee_period:'one_time', conditions:['Pay to university'], private_source_reference:'source://registration' }, { Cookie: founder.cookie }), bindings);
  assert.equal(response.status,403);
  response = await workerFetch(request(`/api/v1/admin/universities/${university.id}/programmes/admin-program/expenses`, 'POST', { expense_type:'registration', cost_class:'mandatory', presence_status:'specified', amount:400, currency:'CNY', fee_period:'one_time', conditions:['Pay to university'], private_source_reference:'source://registration' }, header), bindings);
  assert.equal(response.status,201);const expense=await response.json();assert.equal(expense.verification_status,'unverified');
  assert.equal(bindings.DB.sqlite.prepare('SELECT currency,amount,source_reference FROM university_program_expenses WHERE id=?').get(expense.id).currency,'CNY');
  response = await workerFetch(request(`/api/v1/admin/universities/${university.id}/programmes/admin-program/expenses/${expense.id}`, 'PUT', { expense_type:'registration', cost_class:'mandatory', presence_status:'specified', amount:400, currency:'USD', fee_period:'one_time', verification_status:'verified' }, header), bindings);
  assert.equal(response.status,422);
  response = await workerFetch(request(`/api/v1/admin/universities/${university.id}/programmes/admin-program/expenses/${expense.id}`, 'PUT', { expense_type:'registration', cost_class:'mandatory', presence_status:'specified', amount:400, currency:'CNY', fee_period:'one_time', verification_status:'verified' }, header), bindings);
  assert.equal(response.status,200);assert.equal((await response.json()).verification_status,'verified');
  response = await workerFetch(request(`/api/v1/admin/universities/${university.id}/programmes/admin-program/status`, 'POST', { offer_status: 'Open' }, header), bindings);
  assert.equal(response.status, 422);
  response = await workerFetch(request('/api/v1/admin/universities', 'GET', undefined, { Cookie: founder.cookie }), bindings);
  assert.equal(response.status, 200); assert.deepEqual((await response.json()).universities[0].payload, { programs: [] });
  response = await workerFetch(request(`/api/v1/admin/universities/${university.id}`, 'PUT', { payload: { programs: [{ name: 'Program A' }] } }, header), bindings);
  assert.equal(response.status, 200);
  response = await workerFetch(request(`/api/v1/admin/university-program-codes?q=${PRIVATE_IDS[4]}`,'GET',undefined,{Cookie:founder.cookie}),bindings);
  assert.equal(response.status,200);const legacyCodes=await response.json();assert.equal(legacyCodes.codes.length,1);assert.equal(legacyCodes.codes[0].source_kind,'legacy');assert.equal(legacyCodes.codes[0].program_name,'Program A');assert.match(legacyCodes.codes[0].program_code,new RegExp(String.raw`^${PRIVATE_IDS[4]}-00-00-\d{3}$`));
  response = await workerFetch(request(`/api/v1/admin/universities/${university.id}/publish`, 'POST', { confirmation: `PUBLISH ${university.id}` }, header), bindings);
  assert.equal(response.status, 200);
  bindings.DB.sqlite.prepare("INSERT INTO university_identity_assessments(university_id,identity_status,evidence_json,evidence_sha256,reviewed_by,reviewed_at,updated_at) VALUES(?,'verified','{\"sources\":[{\"url\":\"https://fixture.example.edu\"},{\"url\":\"https://agency.example.gov\"}],\"note\":\"Synthetic test identity attestation.\"}',?,'founder-admin',?,?)").run(university.id,'e'.repeat(64),now,now);
  response = await workerFetch(request(`/api/v1/admin/universities/${university.id}/public-visibility`, 'POST', { public_visible: true, confirmation: `PUBLISH PUBLIC ${university.id}` }, header), bindings);
  assert.equal(response.status, 409); assert.equal((await response.json()).public_visible, true);
  bindings.DB.sqlite.prepare("UPDATE university_programs SET status='Published',offer_status='Available' WHERE id='admin-program'").run();
  const photoUrl=`/api/v1/admin/universities/${university.id}/programmes/admin-program/photo`;
  const webp=new Uint8Array(30);webp.set(new TextEncoder().encode('RIFF'),0);new DataView(webp.buffer).setUint32(4,22,true);webp.set(new TextEncoder().encode('WEBPVP8 '),8);new DataView(webp.buffer).setUint32(16,10,true);webp[23]=0x9d;webp[24]=1;webp[25]=0x2a;
  const upload=(cookie,csrf)=>new Request(`${origin}${photoUrl}`,{method:'POST',headers:{Origin:origin,Cookie:cookie,'X-CSRF-Token':csrf,'content-type':'image/webp','x-soy-photo-kind':'city'},body:webp});
  response=await workerFetch(upload(viewer.cookie,viewer.csrf),bindings);assert.equal(response.status,403);
  response=await workerFetch(upload(founder.cookie,founder.csrf),bindings);assert.equal(response.status,200);
  let photo=bindings.DB.sqlite.prepare('SELECT publication_status,rights_status,image_kind,verified_by_founder,published,rights_confirmed,asset_sha256 FROM university_program_photos WHERE program_id=?').get('admin-program');
  assert.equal(photo.publication_status,'Draft');assert.equal(photo.image_kind,'city');assert.equal(photo.verified_by_founder,0);assert.ok(photo.asset_sha256);
  const firstAsset=photo.asset_sha256, replacement=new Uint8Array(webp);replacement[29]=1;
  response=await workerFetch(new Request(`${origin}${photoUrl}`,{method:'POST',headers:{Origin:origin,Cookie:founder.cookie,'X-CSRF-Token':founder.csrf,'content-type':'image/webp','x-soy-photo-kind':'campus'},body:replacement}),bindings);assert.equal(response.status,200);
  photo=bindings.DB.sqlite.prepare('SELECT publication_status,rights_status,image_kind,verified_by_founder,published,rights_confirmed,asset_sha256 FROM university_program_photos WHERE program_id=?').get('admin-program');assert.equal(photo.publication_status,'Draft');assert.equal(photo.image_kind,'campus');assert.equal(photo.verified_by_founder,0);assert.notEqual(photo.asset_sha256,firstAsset);assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM university_program_photo_assets WHERE sha256=?').get(firstAsset).n,0);
  response=await workerFetch(request(`/api/v1/admin/universities/${university.id}/programmes/admin-program/photo/publish`,'POST',{confirmation:'PUBLISH PHOTO admin-program',rights_confirmed:true},{Cookie:founder.cookie,'X-CSRF-Token':founder.csrf}),bindings);
  assert.equal(response.status,200);photo=bindings.DB.sqlite.prepare('SELECT publication_status,rights_status,image_kind,asset_sha256 FROM university_program_photos WHERE program_id=?').get('admin-program');assert.equal(photo.publication_status,'Published');assert.equal(photo.rights_status,'founder_confirmed');assert.ok(photo.asset_sha256);
  response=await workerFetch(request('/api/v1/university-program-photos/admin-program'),bindings);assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/webp');
  response=await workerFetch(request(`${photoUrl}`,'DELETE',undefined,{Cookie:founder.cookie,'X-CSRF-Token':founder.csrf}),bindings);assert.equal(response.status,200);assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM university_program_photos WHERE program_id=?').get('admin-program').n,0);assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM university_program_photo_assets WHERE sha256=?').get(photo.asset_sha256).n,0);
  response=await workerFetch(request(`/api/v1/admin/universities/${university.id}/programmes/admin-program/photo`,'POST',undefined,{Cookie:founder.cookie,'X-CSRF-Token':founder.csrf,'content-type':'image/webp','x-soy-photo-kind':'campus'}),bindings);assert.equal(response.status,422);
  response = await workerFetch(request(`/api/v1/admin/universities/${university.id}`, 'PUT', { payload: { programs: [{ name: 'Revised Program', tuition: { amount: 9000, currency: 'CNY' } }] }, status: 'Published' }, header), bindings);
  assert.equal(response.status, 200);
  response = await workerFetch(request(`/api/v1/admin/universities/${university.id}/public-visibility`, 'POST', { public_visible: false, confirmation: `HIDE PUBLIC ${university.id}` }, header), bindings);
  assert.equal(response.status, 409); assert.equal((await response.json()).error, 'visibility_policy_managed');
  const editor = await founderSession(bindings, 'Editor');
  response = await workerFetch(request(`/api/v1/admin/universities/${university.id}/public-visibility`, 'POST', { public_visible: true, confirmation: `PUBLISH PUBLIC ${university.id}` }, { Cookie: editor.cookie, 'X-CSRF-Token': editor.csrf }), bindings);
  assert.equal(response.status, 403);
  response = await workerFetch(request('/api/v1/admin/audit', 'GET', undefined, { Cookie: founder.cookie }), bindings);
  assert.equal(response.status, 200); assert.ok((await response.json()).entries.some(entry => entry.event === 'learner_disabled'));
});

test('separate admin origin receives credentialed CORS only on admin routes', async () => {
  const bindings = env(); bindings.DB.migrate();
  const adminRequest = new Request(`${origin}/api/v1/admin/session`, { headers: { Origin: bindings.ADMIN_ORIGIN } });
  const session = await workerFetch(adminRequest, bindings);
  assert.equal(session.status, 401);
  assert.equal(session.headers.get('access-control-allow-origin'), bindings.ADMIN_ORIGIN);
  const learner = await workerFetch(new Request(`${origin}/api/v1/health`, { headers: { Origin: bindings.ADMIN_ORIGIN } }), bindings);
  assert.equal(learner.status, 403);
  assert.equal(learner.headers.get('access-control-allow-origin'), null);
});

test('private documents require Founder MFA session, CSRF, size and type checks, and are audited', async () => {
  const bindings = env(); bindings.DB.migrate(); const founder = await founderSession(bindings);
  const viewer = await founderSession(bindings, 'Viewer');
  let response = await workerFetch(request('/api/v1/admin/private-documents', 'GET'), bindings);
  assert.equal(response.status, 401);
  response = await workerFetch(request('/api/v1/admin/private-documents', 'GET', undefined, { Cookie: viewer.cookie }), bindings);
  assert.equal(response.status, 403);
  const noCsrfForm = new FormData(); noCsrfForm.append('document', new File(['%PDF-1.4\nprivate fixture'], 'private.pdf', { type: 'application/pdf' }));
  response = await workerFetch(new Request(`${origin}/api/v1/admin/private-documents`, { method: 'POST', headers: { Origin: origin, Cookie: founder.cookie }, body: noCsrfForm }), bindings);
  assert.equal(response.status, 403);
  const form = new FormData(); form.append('document', new File(['%PDF-1.4\nprivate fixture'], 'private.pdf', { type: 'application/pdf' }));
  response = await workerFetch(new Request(`${origin}/api/v1/admin/private-documents`, { method: 'POST', headers: { Origin: origin, Cookie: founder.cookie, 'X-CSRF-Token': founder.csrf }, body: form }), bindings);
  assert.equal(response.status, 201);
  const saved = (await response.json()).document;
  response = await workerFetch(request('/api/v1/admin/private-documents', 'GET', undefined, { Cookie: founder.cookie }), bindings);
  assert.equal(response.status, 200); assert.equal((await response.json()).documents[0].id, saved.id);
  response = await workerFetch(request(`/api/v1/admin/private-documents/${saved.id}`, 'GET', undefined, { Cookie: founder.cookie }), bindings);
  assert.equal(response.status, 200); assert.match(response.headers.get('cache-control'), /private, no-store/); assert.match(await response.text(), /^%PDF-/);
  response = await workerFetch(request(`/api/v1/admin/private-documents/${saved.id}`, 'GET'), bindings);
  assert.equal(response.status, 401);
  response = await workerFetch(request('/api/v1/admin/audit?q=private_document_uploaded', 'GET', undefined, { Cookie: founder.cookie }), bindings);
  assert.ok((await response.json()).entries.some(row => row.event === 'private_document_uploaded'));
});

test('Viewer cannot read management data or mutate content', async () => {
  const bindings = env(); bindings.DB.migrate(); const viewer = await founderSession(bindings, 'Viewer');
  let response = await workerFetch(request('/api/v1/admin/dashboard', 'GET', undefined, { Cookie: viewer.cookie }), bindings);
  assert.equal(response.status, 403);
  response = await workerFetch(request('/api/v1/admin/content-drafts', 'POST', { kind: 'lesson', canonical_id: 'HSK1-L01', locale: 'und', payload: { title: 'x' } }, { Cookie: viewer.cookie, 'X-CSRF-Token': viewer.csrf }), bindings);
  assert.equal(response.status, 403);
});

test('admission statistics require admin CSRF submission and Founder verification before public release', async () => {
  const bindings=env();bindings.DB.migrate();const admin=await founderSession(bindings,'Admin'),founder=await founderSession(bindings,'Founder');
  bindings.DB.sqlite.prepare("INSERT INTO admin_universities(id,public_id,name,city,country,payload_json,status,author_admin_id,created_at,updated_at,public_visible) VALUES('stats-university','SOY-CN-77001','Private identity','City','Country','{}','Published',?,1,1,1)").run(founder.id);
  bindings.DB.sqlite.prepare("INSERT INTO university_identity_assessments(university_id,identity_status,evidence_json,evidence_sha256,reviewed_by,reviewed_at,updated_at) VALUES('stats-university','verified','{\"sources\":[{\"url\":\"https://fixture.example.edu\"},{\"url\":\"https://agency.example.gov\"}] }',? ,?,1,1)").run('d'.repeat(64),founder.id);
  bindings.DB.sqlite.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,duration_json,instruction_languages_json,status,created_at,updated_at,catalog_type) VALUES('stats-program','stats-university','Private program','degree','bachelor','{}','[]','Published',1,1,'bachelor')").run();
  const payload={public_id:'SOY-CN-77001',program_ref:'stats-program',intake_year:2025,applicant_count:25,admitted_count:8,source_name:'Verified aggregate report',methodology:'Count of confirmed applications in the cohort',private_source_reference:'private://admission-report'};
  let response=await workerFetch(request('/api/v1/admin/university-admission-statistics','POST',payload,{Cookie:admin.cookie}),bindings);assert.equal(response.status,403);
  response=await workerFetch(request('/api/v1/admin/university-admission-statistics','POST',payload,{Cookie:admin.cookie,'X-CSRF-Token':admin.csrf}),bindings);assert.equal(response.status,201);const pending=await response.json();
  response=await workerFetch(request('/api/v1/admin/university-admission-statistics','GET',undefined,{Cookie:admin.cookie}),bindings);assert.equal(response.status,403);
  response=await workerFetch(request('/api/v1/admin/university-admission-statistics','GET',undefined,{Cookie:founder.cookie}),bindings);assert.equal(response.status,200);assert.equal((await response.json()).statistics[0].private_source_reference,'private://admission-report');
  response=await workerFetch(request(`/api/v1/admin/university-admission-statistics/${pending.id}/verify`,'POST',{confirmation:`VERIFY ${pending.id}`},{Cookie:admin.cookie,'X-CSRF-Token':admin.csrf}),bindings);assert.equal(response.status,403);
  response=await workerFetch(request(`/api/v1/admin/university-admission-statistics/${pending.id}/verify`,'POST',{confirmation:`VERIFY ${pending.id}`},{Cookie:founder.cookie,'X-CSRF-Token':founder.csrf}),bindings);assert.equal(response.status,200);
  const rows=bindings.DB.sqlite.prepare("SELECT verification_status,public_visible,verified_by FROM university_admission_statistics WHERE id=?").get(pending.id);assert.equal(rows.verification_status,'verified');assert.equal(rows.public_visible,1);assert.equal(rows.verified_by,founder.id);
});

test('university field imports are evidence-bound, idempotent, policy-recalculated, and preserve codes and applications', async () => {
  const bindings=env();bindings.DB.migrate();const founder=await founderSession(bindings);
  bindings.DB.sqlite.prepare("INSERT INTO admin_universities(id,public_id,name,name_en,city,province,country,payload_json,status,author_admin_id,created_at,updated_at) VALUES('import-university','SOY-CN-33001','','','Hangzhou','Zhejiang','China','{}','Published',?,1,1)").run(founder.id);
  bindings.DB.sqlite.prepare("INSERT INTO university_programs(id,university_id,name,name_en,program_type,degree_level,duration_json,instruction_languages_json,status,created_at,updated_at,catalog_type,soy_city_code,soy_intake_month,soy_intake_year) VALUES('import-program','import-university','','','language','language','{}','[\"Chinese\"]','Published',1,1,'language','HGH',3,2027)").run();
  const code=bindings.DB.sqlite.prepare("SELECT soy_program_code FROM university_program_code_registry WHERE internal_program_id='import-program'").get().soy_program_code;
  const learnerToken='existing-applicant-session';
  bindings.DB.sqlite.prepare("INSERT INTO users(id,email,password_hash,password_salt,verified_at,created_at,updated_at) VALUES('existing-applicant','applicant@example.invalid','hash','salt',?,?,?)").run(now,now,now);
  bindings.DB.sqlite.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await digest(learnerToken),'existing-applicant','existing-applicant-csrf',now+3600,now,now);
  const session={cookie:`soyint_session=${learnerToken}`};
  bindings.DB.sqlite.prepare("INSERT INTO university_applications(id,user_id,public_id,program_ref,message,status,created_at,updated_at) VALUES('historic-application','existing-applicant','SOY-CN-33001','import-program','preserve','submitted',1,1)").run();
  const sourceSha='a'.repeat(64),source='https://university.example.edu/program';
  const ops=[
    {entity:'university',public_id:'SOY-CN-33001',field:'name_en',value:'Example Zhejiang University',source_reference:source,source_locator:{kind:'official_page',section:'institution_name'},value_sha256:sha(canonical('Example Zhejiang University'))},
    {entity:'university',public_id:'SOY-CN-33001',field:'source_reference',value:{url:source,title:'Official programme page',verified_at:'2026-12-15T00:00:00Z'},source_reference:source,source_locator:{kind:'official_page',section:'page_metadata'},value_sha256:sha(canonical({url:source,title:'Official programme page',verified_at:'2026-12-15T00:00:00Z'}))},
    {entity:'program',public_id:'SOY-CN-33001',program_code:code,field:'name_en',value:'Spring Chinese Language Programme',source_reference:source,source_locator:{kind:'official_page',section:'programme_name'},value_sha256:sha(canonical('Spring Chinese Language Programme'))},
    {entity:'completeness',public_id:'SOY-CN-33001',program_code:code,field:'type',value:{present:true},source_reference:source,source_locator:{kind:'official_page',section:'programme_type'},value_sha256:sha(canonical({present:true}))},
    {entity:'identity',public_id:'SOY-CN-33001',field:'identity_status',value:{status:'verified',note:'Official institution and programme pages confirm this identity.',sources:[{title:'University programme page',url:source},{title:'Official institution directory',url:'https://directory.example.edu/universities'}]},source_reference:source,source_locator:{kind:'official_page',section:'identity'},value_sha256:sha(canonical({status:'verified',note:'Official institution and programme pages confirm this identity.',sources:[{title:'University programme page',url:source},{title:'Official institution directory',url:'https://directory.example.edu/universities'}]}))}
  ];
  const duplicateCanonicalIdentity={...ops[4],value:{...ops[4].value,sources:[{title:'University programme page',url:source},{title:'Same page with encoded path',url:`${source.replace('/program','/pr%6fgram')}#identity`}]}};
  duplicateCanonicalIdentity.value_sha256=sha(canonical(duplicateCanonicalIdentity.value));
  const header={Cookie:founder.cookie,'X-CSRF-Token':founder.csrf};
  const duplicateSourceResponse=await workerFetch(request('/api/v1/admin/universities/incremental-import','POST',importBody(sourceSha,[duplicateCanonicalIdentity],'dry_run'),header),bindings);
  assert.equal(duplicateSourceResponse.status,422,'verified identity must cite two distinct canonical sources');
  const dry=importBody(sourceSha,ops,'dry_run');
  let response=await workerFetch(request('/api/v1/admin/universities/incremental-import','POST',dry,header),bindings);
  assert.equal(response.status,200);assert.equal((await response.json()).writes,0);
  assert.equal(bindings.DB.sqlite.prepare("SELECT name_en FROM admin_universities WHERE id='import-university'").get().name_en,'');
  const apply=importBody(sourceSha,ops);
  response=await workerFetch(request('/api/v1/admin/universities/incremental-import','POST',apply,header),bindings);
  assert.equal(response.status,200,await response.clone().text());assert.equal((await response.json()).idempotent,false);
  response=await workerFetch(request('/api/v1/admin/universities/incremental-import','POST',apply,header),bindings);
  assert.equal(response.status,200);assert.equal((await response.json()).idempotent,true);
  const stored=bindings.DB.sqlite.prepare("SELECT u.name_en,u.public_visible,p.name_en AS program_name,c.soy_program_code FROM admin_universities u JOIN university_programs p ON p.university_id=u.id JOIN university_program_code_registry c ON c.internal_program_id=p.id WHERE u.id='import-university'").get();
  assert.equal(stored.name_en,'Example Zhejiang University');assert.equal(stored.program_name,'Spring Chinese Language Programme');assert.equal(stored.soy_program_code,code);assert.equal(stored.public_visible,1);
  assert.equal(bindings.DB.sqlite.prepare("SELECT status FROM university_applications WHERE id='historic-application'").get().status,'submitted');
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_field_import_batches').get().n,1);
  assert.equal(bindings.DB.sqlite.prepare('SELECT count(*) AS n FROM university_field_import_provenance').get().n,5);
  const workbookSha=PRIVATE_PINS[25],presenceOperation={entity:'completeness',public_id:'SOY-CN-33001',program_code:code,field:'descriptor',value:{present:true},source_reference:`private:sha256:${workbookSha}`,source_locator:{kind:'workbook',sheet:'Programs',row:72,cell:'C72'},value_sha256:sha(canonical({present:true}))};
  seedWorkbookSourceTarget(bindings.DB.sqlite,'SOY-CN-33001',code,72);
  const presenceBody=importBody(workbookSha,[presenceOperation],'apply','supplier_presence');
  response=await workerFetch(request('/api/v1/admin/universities/incremental-import','POST',presenceBody,header),bindings);
  assert.equal(response.status,200,await response.clone().text());
  assert.equal(bindings.DB.sqlite.prepare("SELECT field_name,present,evidence_kind FROM university_completeness_evidence WHERE university_id='import-university'").get().evidence_kind,'supplier_presence');
  assert.equal(bindings.DB.sqlite.prepare("SELECT value_json FROM university_field_import_provenance WHERE target_type='completeness'").get().value_json,'{"present":true}');
  response=await workerFetch(request('/api/v1/universities','GET',undefined,{Cookie:session.cookie}),bindings);
  assert.equal(response.status,200);const publicBody=await response.json();assert.equal(publicBody.total,1);assert.equal(publicBody.records[0].completeness.score,100);assert.equal(publicBody.records[0].completeness.policy_version,'university-completeness-v2');assert.equal(publicBody.records[0].completeness.visibility,'public');assert.equal(JSON.stringify(publicBody).includes('raw_score'),false);assert.equal(JSON.stringify(publicBody).includes('missing_fields'),false);
  response=await workerFetch(request('/api/v1/admin/universities/completeness','GET',undefined,{Cookie:founder.cookie}),bindings);assert.equal(response.status,200);const completeness=(await response.json()).universities.find(row=>row.public_id==='SOY-CN-33001').completeness;assert.equal(completeness.score,100);assert.equal(completeness.visibility,'public');assert.equal(completeness.field_scores.descriptor,8);assert.ok(completeness.missing_fields.includes('approved_photo'));
  const mismatch={...apply,batch_id:'b'.repeat(64)};
  response=await workerFetch(request('/api/v1/admin/universities/incremental-import','POST',mismatch,header),bindings);assert.equal(response.status,422);
  const wrongTarget=importBody(sourceSha,[{...ops[2],program_code:PRIVATE_IDS[3]}]);
  response=await workerFetch(request('/api/v1/admin/universities/incremental-import','POST',wrongTarget,header),bindings);assert.equal(response.status,409);
});

test('completeness coverage deduplicates source rows and provisional identity stays private',async()=>{
  const bindings=env();bindings.DB.migrate();const founder=await founderSession(bindings);const db=bindings.DB.sqlite;
  db.prepare("INSERT INTO admin_universities(id,public_id,name,name_en,city,province,country,payload_json,status,author_admin_id,created_at,updated_at) VALUES('coverage-university','SOY-CN-44001','Candidate','Candidate','','','','{}','Published',?,1,1)").run(founder.id);
  for(const [id,index] of [['coverage-program-a',1],['coverage-program-b',2]])db.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,duration_json,instruction_languages_json,status,created_at,updated_at,catalog_type) VALUES(?,'coverage-university',?,'language','language','{}','[]','Published',1,1,'language')").run(id,`Programme ${index}`);
  db.prepare("INSERT INTO university_identity_assessments(university_id,identity_status,evidence_json,evidence_sha256,reviewed_by,reviewed_at,updated_at) VALUES('coverage-university','provisional','{}',?,?,1,1)").run('c'.repeat(64),founder.id);
  const codes=db.prepare("SELECT p.id,cr.soy_program_code FROM university_programs p JOIN university_program_code_registry cr ON cr.internal_program_id=p.id ORDER BY p.id").all();
  const workbookSha=PRIVATE_PINS[25],sourceRef=`private:sha256:${workbookSha}`;
  const operations=[
    {entity:'completeness',public_id:'SOY-CN-44001',program_code:codes[0].soy_program_code,field:'descriptor',value:{present:true},source_reference:sourceRef,source_locator:{kind:'workbook',sheet:'Programs',row:72,cell:'C72'},value_sha256:sha(canonical({present:true}))},
    {entity:'completeness',public_id:'SOY-CN-44001',program_code:codes[1].soy_program_code,field:'descriptor',value:{present:true},source_reference:sourceRef,source_locator:{kind:'workbook',sheet:'Programs',row:72,cell:'C72'},value_sha256:sha(canonical({present:true}))},
    {entity:'completeness',public_id:'SOY-CN-44001',program_code:codes[1].soy_program_code,field:'descriptor',value:{present:false},source_reference:sourceRef,source_locator:{kind:'workbook',sheet:'Programs',row:73,cell:'C73'},value_sha256:sha(canonical({present:false}))}
  ];
  for(const operation of operations)seedWorkbookSourceTarget(db,operation.public_id,operation.program_code,operation.source_locator.row);
  const body=importBody(workbookSha,operations,'apply','supplier_presence');
  const response=await workerFetch(request('/api/v1/admin/universities/incremental-import','POST',body,{Cookie:founder.cookie,'X-CSRF-Token':founder.csrf}),bindings);
  assert.equal(response.status,200,await response.clone().text());
  const wrongSourceTarget={...operations[0],source_locator:{kind:'workbook',sheet:'Programs',row:74,cell:'C74'}};
  let rejected=await workerFetch(request('/api/v1/admin/universities/incremental-import','POST',importBody(workbookSha,[wrongSourceTarget],'dry_run','supplier_presence'),{Cookie:founder.cookie,'X-CSRF-Token':founder.csrf}),bindings);
  assert.equal(rejected.status,422);assert.equal((await rejected.json()).error,'source_target_mapping_mismatch');
  const mismatchedCell={...operations[0],source_locator:{kind:'workbook',sheet:'Programs',row:74,cell:'C72'}};
  rejected=await workerFetch(request('/api/v1/admin/universities/incremental-import','POST',importBody(workbookSha,[mismatchedCell],'dry_run','supplier_presence'),{Cookie:founder.cookie,'X-CSRF-Token':founder.csrf}),bindings);
  assert.equal(rejected.status,422);assert.equal((await rejected.json()).error,'source_locator_required');
  const row=db.prepare("SELECT identity_status,raw_score,score,eligible_public,field_scores_json,missing_field_slots FROM university_completeness_v2 WHERE id='coverage-university'").get();
  const scores=JSON.parse(row.field_scores_json);assert.equal(row.identity_status,'provisional');assert.equal(scores.identity,8);assert.equal(scores.descriptor,4);assert.equal(row.eligible_public,0);assert.equal(db.prepare("SELECT public_visible FROM admin_universities WHERE id='coverage-university'").get().public_visible,0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM university_completeness_evidence WHERE university_id='coverage-university' AND field_name='descriptor'").get().n,3);
  assert.equal(JSON.stringify(row).includes('Programme 1'),false);
});

test('trilingual draft completeness deduplicates repeated source phrases and target text by digest only',async()=>{
  const bindings=env();bindings.DB.migrate();const founder=await founderSession(bindings);const db=bindings.DB.sqlite;
  db.prepare("INSERT INTO admin_universities(id,public_id,name,status,author_admin_id,created_at,updated_at) VALUES('translation-university','SOY-CN-44002','Draft identity','Published',?,1,1)").run(founder.id);
  db.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,status,created_at,updated_at,catalog_type) VALUES('translation-program','translation-university','Draft programme','language','language','Published',1,1,'language')").run();
  const code=db.prepare("SELECT soy_program_code FROM university_program_code_registry WHERE internal_program_id='translation-program'").get().soy_program_code;
  const translationSourceSha='b'.repeat(64),sourceReference=`private:sha256:${translationSourceSha}`,phrases=['a'.repeat(64),'c'.repeat(64)];
  const operations=[];
  for(const locale of ['en','ru','tj'])for(let index=0;index<2;index++){
    const target=locale==='ru'?'d'.repeat(64):`${locale==='en'?'e':'f'}${String(index+1).repeat(63)}`;
    const value={locale,present:true,source_phrase_sha256:phrases[index],target_sha256:target};
    operations.push({entity:'completeness',public_id:'SOY-CN-44002',program_code:code,field:'translation',value,source_reference:sourceReference,source_locator:{kind:'workbook',sheet:'Programs',row:72+index,cell:`C${72+index}`},value_sha256:sha(canonical(value))});
  }
  for(const operation of operations){
    seedWorkbookSourceTarget(db,operation.public_id,operation.program_code,operation.source_locator.row);
    db.prepare(`INSERT OR IGNORE INTO university_translation_source_targets(source_sha256,program_id,locale,source_phrase_sha256,target_sha256,source_kind) VALUES(?,?,?,?,?,'draft_translation')`)
      .run(translationSourceSha,'translation-program',operation.value.locale,operation.value.source_phrase_sha256,operation.value.target_sha256);
  }
  const body=importBody(translationSourceSha,operations,'apply','draft_translation');
  const response=await workerFetch(request('/api/v1/admin/universities/incremental-import','POST',body,{Cookie:founder.cookie,'X-CSRF-Token':founder.csrf}),bindings);
  assert.equal(response.status,200,await response.clone().text());
  const forged={...operations[0],value:{...operations[0].value,target_sha256:'1'.repeat(64)}};forged.value_sha256=sha(canonical(forged.value));
  const rejected=await workerFetch(request('/api/v1/admin/universities/incremental-import','POST',importBody(translationSourceSha,[forged],'dry_run','draft_translation'),{Cookie:founder.cookie,'X-CSRF-Token':founder.csrf}),bindings);
  assert.equal(rejected.status,422);assert.equal((await rejected.json()).error,'translation_source_mapping_mismatch');
  const row=db.prepare("SELECT field_scores_json,missing_field_slots FROM university_completeness_v2 WHERE id='translation-university'").get();
  const scores=JSON.parse(row.field_scores_json);assert.equal(scores.translation,10);assert.ok(JSON.parse(row.missing_field_slots).includes('en_ru_tj_program_label_draft'));
  assert.equal(db.prepare("SELECT COUNT(DISTINCT source_phrase_sha256) AS n FROM university_completeness_evidence WHERE university_id='translation-university' AND field_name='translation'").get().n,2);
  const saved=db.prepare("SELECT value_json FROM university_field_import_provenance WHERE target_type='completeness'").all();assert.equal(saved.length,6);assert.ok(saved.every(item=>!item.value_json.includes('translation text')));
});

test('materialized completeness cache refreshes on evidence changes and uses its primary key for reads', () => {
  const db = new TestD1(); db.migrate();
  db.prepare("INSERT INTO admin_users(id,email,password_hash,password_salt,role,mfa_secret_ciphertext,created_at,updated_at) VALUES('cache-owner','cache@example.invalid','h','s','Founder','cipher',1,1)").run();
  db.prepare("INSERT INTO admin_universities(id,public_id,name,status,public_visible,author_admin_id,created_at,updated_at) VALUES('cache-university','SOY-CN-CACHE','Cache fixture','Draft',0,'cache-owner',1,1)").run();
  db.prepare("INSERT INTO university_identity_assessments(university_id,identity_status,evidence_json,evidence_sha256,updated_at) VALUES('cache-university','provisional',?, ?,1)").bind(JSON.stringify({origin:'pinned_recovery_evidence'}),'b'.repeat(64)).run();
  const view = db.prepare("SELECT identity_status,raw_score,benchmark_score,score,eligible_public,field_scores_json,missing_field_slots FROM university_completeness_v2 WHERE id='cache-university'").first();
  const cached = db.prepare("SELECT identity_status,raw_score,benchmark_score,score,eligible_public,field_scores_json,missing_field_slots FROM university_completeness_score_cache WHERE id='cache-university'").first();
  assert.deepEqual(cached, view);
  db.prepare("UPDATE university_identity_assessments SET identity_status='unverified',updated_at=2 WHERE university_id='cache-university'").run();
  const refreshed = db.prepare("SELECT raw_score,score,field_scores_json FROM university_completeness_score_cache WHERE id='cache-university'").first();
  assert.ok(refreshed.raw_score < cached.raw_score);
  assert.equal(refreshed.raw_score, db.prepare("SELECT raw_score FROM university_completeness_v2 WHERE id='cache-university'").first().raw_score);
  const plan = db.prepare("EXPLAIN QUERY PLAN SELECT score FROM university_completeness_score_cache WHERE id=?").all('cache-university');
  assert.match(plan.results.map(row => row.detail).join(' '), /PRIMARY KEY|USING INDEX/i);
});

test('approved photo changes automatically recalculate relative visibility',async()=>{
  const bindings=env();bindings.DB.migrate();const founder=await founderSession(bindings);const db=bindings.DB.sqlite;
  for(const [id,publicId] of [['photo-benchmark','SOY-CN-44003'],['photo-candidate','SOY-CN-44004']])
    db.prepare("INSERT INTO admin_universities(id,public_id,name,status,author_admin_id,created_at,updated_at) VALUES(?,?,?,'Published',?,1,1)").run(id,publicId,id,founder.id);
  for(const id of ['photo-benchmark','photo-candidate'])
    db.prepare("INSERT INTO university_identity_assessments(university_id,identity_status,evidence_json,evidence_sha256,reviewed_by,reviewed_at,updated_at) VALUES(?,'verified','{}',?,?,1,1)").run(id,sha(id),founder.id);
  const addEvidence=(universityId,field,index)=>{
    const sourceSha=sha(`source-${universityId}-${field}`),valueSha=sha(`value-${universityId}-${field}`),batchId=sha(`batch-${universityId}-${field}`),locator=JSON.stringify({kind:'test',section:field,index});
    db.prepare("INSERT INTO university_field_import_batches(batch_id,payload_sha256,source_sha256,source_kind,operation_count,state,created_by,created_at) VALUES(?,?,?,'official',1,'applied',?,1)").run(batchId,sha(`payload-${batchId}`),sourceSha,founder.id);
    db.prepare("INSERT INTO university_completeness_evidence(batch_id,university_id,field_name,present,evidence_kind,source_sha256,value_sha256,source_locator_json,created_by,created_at) VALUES(?,?,?,1,'official_verified',?,?,?,?,1)").run(batchId,universityId,field,sourceSha,valueSha,locator,founder.id);
  };
  for(const [index,field] of ['descriptor','type','location','intake','deadline','duration','tuition','requirements','age','scholarship','fees'].entries()) addEvidence('photo-benchmark',field,index);
  for(const [index,field] of ['descriptor','location','intake'].entries()) addEvidence('photo-candidate',field,index);
  db.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,status,created_at,updated_at,catalog_type) VALUES('photo-candidate-program','photo-candidate','Candidate','language','language','Published',1,1,'language')").run();
  let score=db.prepare("SELECT raw_score,benchmark_score,eligible_public FROM university_completeness_v2 WHERE id='photo-candidate'").get();
  assert.equal(score.raw_score,39);assert.equal(score.benchmark_score,82);assert.equal(score.eligible_public,0);assert.equal(db.prepare("SELECT public_visible FROM admin_universities WHERE id='photo-candidate'").get().public_visible,0);
  const photoSha='f'.repeat(64);db.prepare("INSERT INTO university_program_photo_assets(sha256,mime_type,bytes,created_at) VALUES(?,'image/webp',?,1)").run(photoSha,new Uint8Array([1]));
  db.prepare("INSERT INTO university_program_photos(id,university_id,program_id,asset_path,image_kind,rights_status,publication_status,created_by,created_at,updated_at) VALUES('candidate-photo','photo-candidate','photo-candidate-program','assets/university-photos/candidate.webp','campus','unverified','Draft',?,1,1)").run(founder.id);
  assert.equal(db.prepare("SELECT public_visible FROM admin_universities WHERE id='photo-candidate'").get().public_visible,0);
  db.prepare("UPDATE university_program_photos SET asset_sha256=?,rights_status='founder_confirmed',publication_status='Published',verified_by_founder=1,published=1,rights_confirmed=1,approved_by=? WHERE id='candidate-photo'").run(photoSha,founder.id);
  score=db.prepare("SELECT raw_score,benchmark_score,score,eligible_public FROM university_completeness_v2 WHERE id='photo-candidate'").get();
  assert.equal(score.raw_score,41);assert.equal(score.score,50);assert.equal(score.eligible_public,1);assert.equal(db.prepare("SELECT public_visible FROM admin_universities WHERE id='photo-candidate'").get().public_visible,1);
  db.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,status,created_at,updated_at,catalog_type) VALUES('photo-benchmark-program','photo-benchmark','Benchmark','language','language','Published',1,1,'language')").run();
  db.prepare("INSERT INTO university_program_photo_assets(sha256,mime_type,bytes,created_at) VALUES(?,'image/webp',?,1)").run('e'.repeat(64),new Uint8Array([1]));
  db.prepare("INSERT INTO university_program_photos(id,university_id,program_id,asset_path,image_kind,rights_status,publication_status,created_by,created_at,updated_at) VALUES('benchmark-photo','photo-benchmark','photo-benchmark-program','assets/university-photos/benchmark.webp','campus','unverified','Draft',?,1,1)").run(founder.id);
  db.prepare("UPDATE university_program_photos SET asset_sha256=?,rights_status='founder_confirmed',publication_status='Published',verified_by_founder=1,published=1,rights_confirmed=1,approved_by=? WHERE id='benchmark-photo'").run('e'.repeat(64),founder.id);
  assert.equal(db.prepare("SELECT public_visible FROM admin_universities WHERE id='photo-candidate'").get().public_visible,0,'benchmark changes affect other universities');
  db.prepare("DELETE FROM university_program_photos WHERE id='benchmark-photo'").run();
  assert.equal(db.prepare("SELECT public_visible FROM admin_universities WHERE id='photo-candidate'").get().public_visible,1,'benchmark decrease restores visibility');
  db.prepare("UPDATE university_program_photos SET publication_status='Archived' WHERE id='candidate-photo'").run();
  assert.equal(db.prepare("SELECT public_visible FROM admin_universities WHERE id='photo-candidate'").get().public_visible,0);
});
