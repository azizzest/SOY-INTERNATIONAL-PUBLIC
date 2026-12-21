import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { digest, fetch as workerFetch } from '../src/index.js';
import { adminDigest } from '../src/admin.js';
import { validateAcademicProfile, academicProfileCandidate } from '../src/academic-profile.js';
import { annualTuitionCny, publicPopularity, discountedTuition, evaluateEligibility, handleUniversityEligibility, handleUniversityEligibilityOrder, safeIntake, safeProgramPhoto } from '../src/universities.js';

test('annual tuition normalization uses explicit periods and leaves unknown periods unknown',()=>{
  assert.equal(annualTuitionCny(18000,'academic_year'),18000);
  assert.equal(annualTuitionCny(9000,'semester'),18000);
  assert.equal(annualTuitionCny(1500,'month'),18000);
  assert.equal(annualTuitionCny(18000,'one_time'),null);
  assert.equal(annualTuitionCny(0,'year'),0);
});
test('public popularity suppresses low-count and invalid signals',()=>{
  assert.equal(publicPopularity(0),null);assert.equal(publicPopularity(2),null);assert.equal(publicPopularity(3),3);assert.equal(publicPopularity(-1),null);assert.equal(publicPopularity(3.5),null);
});

class Statement {
  constructor(db, sql, values = []) { this.db=db; this.sql=sql; this.values=values; }
  bind(...values) { this.values=values; return this; }
  first() { return this.db.sqlite.prepare(this.sql).get(...this.values)||null; }
  all() { return {results:this.db.sqlite.prepare(this.sql).all(...this.values)}; }
  run() { const result=this.db.sqlite.prepare(this.sql).run(...this.values); return {meta:{changes:Number(result.changes)}}; }
}
class TestD1 {
  constructor() { this.sqlite=new DatabaseSync(':memory:'); }
  prepare(sql) { return new Statement(this,sql); }
  batch(statements) { return statements.map(statement=>statement.all()); }
  migrate() { for (const file of ['0001_initial.sql','0002_admin_auth.sql','0003_admin_management.sql','0004_private_curriculum.sql','0005_admin_private_documents.sql','0006_university_catalog.sql','0007_university_public_filters.sql','0008_university_admissions_costs.sql','0009_university_applications_favorites_verification.sql','0010_learner_academic_profiles_outcomes.sql','0011_learner_onboarding_placement.sql','0012_course_certificates.sql','0013_official_certification_standard.sql','0024_university_names_and_source_codes.sql','0025_soy_programme_codes_and_expenses.sql','0027_university_program_photos.sql','0029_university_photo_asset_compat.sql','0033_university_program_catalog_types.sql','0036_supplier_reported_catalogue.sql','0040_university_completeness_v2.sql','0041_university_completeness_source_targets.sql','0046_global_completeness_visibility.sql','0047_private_university_translation_drafts.sql','0049_university_completeness_score_cache.sql']) this.sqlite.exec(readFileSync(resolve('migrations',file),'utf8')); }
}
const origin='https://soyint.test'; const at=Math.floor(Date.now()/1000);
const env=()=>({DB:new TestD1(),WEB_ORIGIN:origin,REGISTRATION_ENABLED:'false',LEGAL_APPROVED:'false',RATE_LIMIT_SECRET:'unit-test-rate-secret'});
const request=(path,headers={})=>new Request(`${origin}${path}`,{headers:{Origin:origin,'CF-Connecting-IP':'203.0.113.77',...headers}});
async function learner(bindings,{id='learner-1',verified=true,token=`session-${id}`}={}) {
  bindings.DB.sqlite.prepare("INSERT INTO users(id,email,password_hash,password_salt,verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run(id,`${id}@example.invalid`,'hash','salt',verified?at:null,at,at);
  bindings.DB.sqlite.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await digest(token),id,`csrf-${id}`,at+3600,at,at);
  return {cookie:`soyint_session=${token}`};
}
function seedCatalog(db) {
  db.sqlite.prepare("INSERT INTO admin_users(id,email,password_hash,password_salt,role,mfa_secret_ciphertext,created_at,updated_at) VALUES('owner','owner@example.invalid','h','s','Founder','cipher',1,1)").run();
  db.sqlite.prepare("INSERT INTO admin_universities(id,public_id,name,city,province,country,payload_json,status,author_admin_id,created_at,updated_at,public_visible,name_en,name_zh,name_ru,name_tj) VALUES('internal-1','SOY-CN-10001','Private real-name fixture','Fixture City','Fixture Province','Fixture Country','{}','Published','owner',1,1,1,'Public fixture university','测试大学','Тестовый университет','Донишгоҳи санҷишӣ')").run();
  db.sqlite.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,duration_json,instruction_languages_json,status,created_at,updated_at,catalog_type,source_program_code,name_en,name_zh,name_ru,name_tj) VALUES('program-1','internal-1','Fixture degree program','degree','bachelor','{\"value\":4,\"unit\":\"year\"}','[\"English\"]','Published',1,1,'bachelor','SOURCE-PROG-2027','Fixture programme','测试专业','Тестовая программа','Барномаи санҷишӣ')").run();
  db.sqlite.prepare("INSERT INTO university_program_majors(id,program_id,name,created_at,updated_at) VALUES('major-1','program-1','Fixture major',1,1)").run();
  db.sqlite.prepare("INSERT INTO university_academic_fields(id,field_code,labels_json,created_at,updated_at) VALUES('field-1','fixture-field','{\"en\":\"Fixture field\",\"ru\":\"Тестовая область\",\"tj\":\"Соҳаи санҷишӣ\"}',1,1)").run();
  db.sqlite.prepare("INSERT INTO university_major_academic_fields VALUES('major-1','field-1')").run();
  db.sqlite.prepare("INSERT INTO university_admission_requirements(id,program_id,university_id,requirement_type,presence_status,created_at,updated_at) VALUES('req-1','program-1','internal-1','language','unknown',1,1)").run();
  db.sqlite.prepare("INSERT INTO university_scholarships(id,university_id,program_id,scholarship_type,name,availability_status,created_at,updated_at) VALUES('sch-1','internal-1','program-1','fixture','Private scholarship fixture','unknown',1,1)").run();
  db.sqlite.prepare("INSERT INTO admin_universities(id,name,city,province,country,payload_json,status,author_admin_id,created_at,updated_at,public_visible) VALUES('internal-legacy','Private legacy identity','Legacy City','Legacy Province','Fixture Country',?,'Published','owner',1,1,1)").run(JSON.stringify({public_id:'SOY-CN-10002',programs:[{name:'Legacy fixture program',catalog_type:'foundation',degree_level:'foundation',majors:['Legacy major'],academic_fields:[{code:'legacy-field',labels:{en:'Legacy field',ru:'Старая область',tj:'Соҳаи пешина'}}],instruction_languages:['Chinese'],duration_json:{value:1,unit:'year'}}]}));
  db.sqlite.prepare("INSERT INTO admin_universities(id,public_id,name,city,province,country,payload_json,status,author_admin_id,created_at,updated_at) VALUES('internal-approved-only','SOY-CN-99998','Approval only private identity','Hidden City','Hidden Province','Fixture Country','{}','Published','owner',1,1)").run();
  db.sqlite.prepare("INSERT INTO admin_universities(id,public_id,name,city,province,country,payload_json,status,author_admin_id,created_at,updated_at) VALUES('internal-draft','SOY-CN-99999','Hidden draft identity','Hidden City','Hidden Province','Fixture Country','{\"private\":\"hidden private source\"}','Draft','owner',1,1)").run();
  db.sqlite.prepare("INSERT INTO university_private_records(id,payload_json) VALUES('SOY-CN-10001','{\"private_document\":\"private document marker\"}')").run();
  const identity=db.sqlite.prepare("INSERT INTO university_identity_assessments(university_id,identity_status,evidence_json,evidence_sha256,reviewed_by,reviewed_at,updated_at) VALUES(?,'verified','{\"sources\":[{\"url\":\"https://fixture.example.edu\"}]}',?,'owner',?,?)");
  for (const [id,sha] of [['internal-1','a'.repeat(64)],['internal-legacy','b'.repeat(64)],['internal-approved-only','c'.repeat(64)]]) identity.run(id,sha,at,at);
  const scoreBatch='f'.repeat(64),sourceSha='e'.repeat(64);
  db.sqlite.prepare("INSERT INTO university_field_import_batches(batch_id,payload_sha256,source_sha256,source_kind,operation_count,state,created_by,created_at) VALUES(?,?,?,'supplier_presence',36,'applied','owner',?)").run(scoreBatch,'d'.repeat(64),sourceSha,at);
  const scoreEvidence=db.sqlite.prepare("INSERT INTO university_completeness_evidence(batch_id,university_id,program_id,field_name,present,evidence_kind,source_sha256,value_sha256,source_locator_json,created_by,created_at) VALUES(?,?,NULL,?,1,'supplier_presence',?,?,?,'owner',?)");
  const scoreFields=['descriptor','type','location','intake','deadline','duration','tuition','requirements','age','scholarship','accommodation','fees'];
  for(const universityId of ['internal-1','internal-legacy','internal-approved-only']) for(const [index,field] of scoreFields.entries()) scoreEvidence.run(scoreBatch,universityId,field,sourceSha,String(index+1).repeat(64).slice(0,64),JSON.stringify({kind:'fixture',section:field}),at);
}
function seedCompleteness(db,universityId,programId,sourceRow) {
  const batchId=String(sourceRow%10).repeat(64),sourceSha='9'.repeat(64),fields=['descriptor','type','location','intake','deadline','duration','tuition','requirements','age','scholarship','accommodation','fees'];
  db.sqlite.prepare("INSERT INTO university_field_import_batches(batch_id,payload_sha256,source_sha256,source_kind,operation_count,state,created_by,created_at) VALUES(?,?,?,'supplier_presence',?,'applied','owner',?)").run(batchId,'8'.repeat(64),sourceSha,fields.length,at);
  const insert=db.sqlite.prepare("INSERT INTO university_completeness_evidence(batch_id,university_id,program_id,field_name,present,evidence_kind,source_sha256,value_sha256,source_locator_json,created_by,created_at) VALUES(?,?,?,?,1,'supplier_presence',?,?,?,'owner',?)");
  for(const [index,field] of fields.entries())insert.run(batchId,universityId,programId,field,sourceSha,String(index+1).repeat(64).slice(0,64),JSON.stringify({kind:'workbook',sheet:'Programs',row:sourceRow,cell:`${index+1}`} ),at);
}

test('verified learners get anonymous published results with combined server filtering and pagination',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const session=await learner(bindings);
  const combined='/api/v1/universities?q=SOY-CN-10001&country=Fixture%20Country&province=Fixture%20Province&city=Fixture%20City&program_type=bachelor&academic_field=fixture-field&major=Fixture%20major&language=English&duration_years=4';
  let response=await workerFetch(request(combined,{Cookie:session.cookie}),bindings);
  assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/private, no-store/);
  const body=await response.json();assert.equal(body.total,1);assert.equal(body.records[0].public_id,'SOY-CN-10001');assert.deepEqual(body.records[0].program.majors,['Fixture major']);assert.equal(body.records[0].university_name.en,'Public fixture university');assert.equal(body.records[0].university_name.zh,'测试大学');assert.equal(body.records[0].program.name.en,'Fixture programme');assert.match(body.records[0].program.soy_program_code,/^SY-UG-UNK-00-00-001$/);assert.equal('source_program_code' in body.records[0].program,false);assert.ok(body.facets.provinces.includes('Fixture Province'));assert.ok(body.facets.cities.includes('Fixture City'));assert.ok(body.facets.majors.includes('Fixture major'));assert.ok(body.facets.languages.includes('English'));
  const serialized=JSON.stringify(body);assert.equal(serialized.includes('SOURCE-PROG-2027'),false);for(const privateValue of ['Private real-name fixture','internal-1','hidden private source','private document marker','Private scholarship fixture']) assert.equal(serialized.includes(privateValue),false);
  const searchBySourceCode=await workerFetch(request('/api/v1/universities?q=SY-UG-UNK-00-00-001',{Cookie:session.cookie}),bindings);assert.equal((await searchBySourceCode.json()).total,1);const partnerCodeSearch=await workerFetch(request('/api/v1/universities?q=SOURCE-PROG-2027',{Cookie:session.cookie}),bindings);assert.equal((await partnerCodeSearch.json()).total,0);
  const searchByName=await workerFetch(request('/api/v1/universities?q=Public%20fixture%20university',{Cookie:session.cookie}),bindings);assert.equal((await searchByName.json()).total,1);
  const cumulative=await workerFetch(request('/api/v1/universities?q=Fixture%20City%7CLegacy%20major',{Cookie:session.cookie}),bindings);assert.equal((await cumulative.json()).total,2);
  const multiLocations=await workerFetch(request('/api/v1/universities?province=Fixture%20Province,Legacy%20Province',{Cookie:session.cookie}),bindings);assert.equal((await multiLocations.json()).total,2);
  const multiMajors=await workerFetch(request('/api/v1/universities?major=Fixture%20major,Legacy%20major',{Cookie:session.cookie}),bindings);assert.equal((await multiMajors.json()).total,2);
  const singleProgram=await workerFetch(request('/api/v1/universities?program_ref=program-1',{Cookie:session.cookie}),bindings);assert.equal((await singleProgram.json()).total,1);
  bindings.DB.sqlite.prepare("INSERT INTO university_program_fees(id,university_id,program_id,fee_type,presence_status,amount,currency,fee_period,verification_status,created_at,updated_at) VALUES('annual-sort-fee','internal-1','program-1','tuition','specified',9000,'CNY','semester','verified',1,1)").run();
  bindings.DB.sqlite.prepare("INSERT INTO university_program_intakes(id,university_id,program_id,intake_label,intake_start,application_deadline,availability_status,verification_status,created_at,updated_at) VALUES('intake-filter','internal-1','program-1','Fall 2027','2027-09-01','2027-06-30','upcoming','verified',1,1)").run();
  const annualSorted=await workerFetch(request('/api/v1/universities?sort=price_asc',{Cookie:session.cookie}),bindings);assert.equal(annualSorted.status,200);const annualBody=await annualSorted.json();assert.equal(annualBody.records[0].program.fees.find(fee=>fee.fee_type==='tuition').annual_comparable_cny,18000);assert.equal(annualBody.records[0].program.fees.find(fee=>fee.fee_type==='tuition').annual_comparable_kind,'normalized_estimate');assert.ok(annualBody.facets.program_types.includes('bachelor'));assert.deepEqual(annualBody.facets.annual_tuition_cny,{min:null,max:null});assert.deepEqual(annualBody.facets.annual_comparable_cny,{min:18000,max:18000});
  const annualRange=await workerFetch(request('/api/v1/universities?min_annual_tuition=17000&max_annual_tuition=19000',{Cookie:session.cookie}),bindings);assert.equal((await annualRange.json()).total,1);
  const outsideAnnualRange=await workerFetch(request('/api/v1/universities?min_annual_tuition=19001',{Cookie:session.cookie}),bindings);assert.equal((await outsideAnnualRange.json()).total,0);
  const intakeByLabel=await workerFetch(request('/api/v1/universities?intake=Fall%202027',{Cookie:session.cookie}),bindings);assert.equal((await intakeByLabel.json()).total,1);
  const intakeByDate=await workerFetch(request('/api/v1/universities?intake=2027-09-01',{Cookie:session.cookie}),bindings);assert.equal((await intakeByDate.json()).total,1);
  for (const [key, value] of Object.entries({
    province:'Fixture Province|No matching province',
    city:'Fixture City|No matching city',
    major:'Fixture major|No matching major',
    language:'English|No matching language',
    intake:'Fall 2027|No matching intake'
  })) {
    const pipeMulti=await workerFetch(request(`/api/v1/universities?${key}=${encodeURIComponent(value)}`,{Cookie:session.cookie}),bindings);
    assert.equal(pipeMulti.status,200,`${key} pipe filter status`);
    assert.equal((await pipeMulti.json()).total,1,`${key} pipe filter result`);
  }
  const unknownIntake=await workerFetch(request('/api/v1/universities?intake=Spring%202030',{Cookie:session.cookie}),bindings);assert.equal((await unknownIntake.json()).total,0);
  response=await workerFetch(request('/api/v1/universities?q=Fixture%20City'),bindings);assert.equal(response.status,401);
  response=await workerFetch(request('/api/v1/universities?city=No%20such%20city',{Cookie:session.cookie}),bindings);assert.equal(response.status,200);assert.deepEqual((await response.json()).records,[]);
  response=await workerFetch(request('/api/v1/universities?program_type=invalid',{Cookie:session.cookie}),bindings);assert.equal(response.status,422);
  response=await workerFetch(request('/api/v1/universities?program_type=1%2B4',{Cookie:session.cookie}),bindings);assert.equal(response.status,200);
  response=await workerFetch(request('/api/v1/universities?program_type=language&language=English',{Cookie:session.cookie}),bindings);assert.equal(response.status,422);
  response=await workerFetch(request('/api/v1/universities?program_type=1%2B4&language=English',{Cookie:session.cookie}),bindings);assert.equal(response.status,422);
  response=await workerFetch(request('/api/v1/universities?limit=1'),bindings);assert.equal(response.status,401);
});

test('annual comparable facets include verified fees on public legacy offers without program references',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const session=await learner(bindings);
  const row=bindings.DB.sqlite.prepare("SELECT payload_json FROM admin_universities WHERE id='internal-legacy'").get();
  const payload=JSON.parse(row.payload_json);
  payload.programs[0].fees=[
    {fee_type:'tuition',presence_status:'specified',amount:6000,currency:'CNY',fee_period:'semester',verification_status:'verified'},
    {fee_type:'tuition',presence_status:'specified',amount:99000,currency:'CNY',fee_period:'year',verification_status:'unverified'}
  ];
  bindings.DB.sqlite.prepare("UPDATE admin_universities SET payload_json=? WHERE id='internal-legacy'").run(JSON.stringify(payload));
  const response=await workerFetch(request('/api/v1/universities',{Cookie:session.cookie}),bindings);assert.equal(response.status,200);
  const body=await response.json(),legacy=body.records.find(record=>record.public_id==='SOY-CN-10002');
  assert.equal(legacy.program.program_ref,null);assert.ok(legacy.program.soy_program_code);
  assert.equal(legacy.program.fees.find(fee=>fee.fee_type==='tuition').annual_tuition_cny,12000);
  assert.deepEqual(body.facets.annual_tuition_cny,{min:null,max:null});
  assert.deepEqual(body.facets.annual_comparable_cny,{min:12000,max:12000});
});

test('private supplier reports never enter public responses, search, filters or facets',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const session=await learner(bindings);
  const report={schema:'soy_supplier_reported_v1',verification_status:'unverified',facts:{intake_terms:'Autumn 2027',location_terms:'Synthetic supplier city',requirements_terms:'Synthetic entry requirement'},prices:[
    {component:'tuition',amount:9000,currency:'CNY',basis:'semester',annual_tuition_cny:18000,source_page:8,verification_status:'unverified'},
    {component:'accommodation',amount:3000,currency:'CNY',basis:'semester',annual_tuition_cny:null,source_page:8,verification_status:'unverified'}
  ],title:{source_title_en:'Supplier source title',source_page:8,ru_draft:'Черновик названия',tj_draft:'Лоиҳаи ном'}};
  bindings.DB.sqlite.prepare("UPDATE university_programs SET supplier_reported_json=? WHERE id='program-1'").run(JSON.stringify(report));
  const response=await workerFetch(request('/api/v1/universities',{Cookie:session.cookie}),bindings);assert.equal(response.status,200);
  const body=await response.json(),record=body.records.find(item=>item.program.program_ref==='program-1');
  assert.ok(record);assert.equal(record.program.program_ref,'program-1');assert.equal(record.program.soy_program_code,'SY-UG-UNK-00-00-001');
  assert.equal(record.program.supplier_reported,undefined);assert.equal(JSON.stringify(body).includes('Supplier source title'),false);assert.equal(JSON.stringify(body).includes('Synthetic entry requirement'),false);
  assert.equal(body.facets.intakes.includes('Autumn 2027'),false);assert.deepEqual(body.facets.annual_tuition_cny,{min:null,max:null});assert.deepEqual(body.facets.annual_comparable_cny,{min:null,max:null});
  const budget=await workerFetch(request('/api/v1/universities?min_annual_tuition=17000&max_annual_tuition=19000',{Cookie:session.cookie}),bindings);assert.equal((await budget.json()).total,0);
  const intake=await workerFetch(request('/api/v1/universities?intake=Autumn%202027',{Cookie:session.cookie}),bindings);assert.equal((await intake.json()).total,0);
  const search=await workerFetch(request('/api/v1/universities?q=Supplier%20source%20title',{Cookie:session.cookie}),bindings);assert.equal((await search.json()).total,0);
  assert.ok(bindings.DB.sqlite.prepare("SELECT supplier_reported_json FROM university_programs WHERE id='program-1'").get().supplier_reported_json);
  assert.equal((await workerFetch(request('/api/v1/universities?min_annual_tuition=19001',{Cookie:session.cookie}),bindings)).status,200);
});

test('recommended sort ranks verified completeness first then lower comparable annual CNY tuition',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const session=await learner(bindings);
  const db=bindings.DB.sqlite;
  for(const [id,name] of [['complete','Most complete expensive'],['lower','Equal completeness lower tuition'],['higher','Equal completeness higher tuition']]){
    db.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,duration_json,instruction_languages_json,status,created_at,updated_at,catalog_type,name_en) VALUES(?,'internal-1',?,'degree','bachelor','{}','[]','Published',1,1,'bachelor',?)").run(id,name,name);
  }
  const fee=(id,program,amount,period)=>db.prepare("INSERT INTO university_program_fees(id,university_id,program_id,fee_type,presence_status,amount,currency,fee_period,verification_status,created_at,updated_at) VALUES(?,'internal-1',?,'tuition','specified',?,'CNY',?,'verified',1,1)").run(id,program,amount,period);
  fee('fee-complete','complete',99000,'academic_year');fee('fee-lower','lower',3000,'semester');fee('fee-higher','higher',8000,'year');
  const intake=(id,program)=>db.prepare("INSERT INTO university_program_intakes(id,university_id,program_id,intake_label,availability_status,verification_status,created_at,updated_at) VALUES(?,'internal-1',?,'Fall','upcoming','verified',1,1)").run(id,program);
  intake('intake-complete','complete');intake('intake-lower','lower');intake('intake-higher','higher');
  db.prepare("INSERT INTO university_admission_requirements(id,program_id,university_id,requirement_type,presence_status,created_at,updated_at,verification_status) VALUES('req-complete','complete','internal-1','hsk','not_required',1,1,'verified')").run();
  const response=await workerFetch(request('/api/v1/universities',{Cookie:session.cookie}),bindings);assert.equal(response.status,200);const body=await response.json();
  assert.deepEqual(body.records.slice(0,3).map(row=>row.program.name.en),['Equal completeness lower tuition','Equal completeness higher tuition','Most complete expensive']);
  assert.equal(body.records[0].program.fees.find(row=>row.fee_type==='tuition').annual_tuition_cny,6000);
  assert.equal(body.records[1].program.fees.find(row=>row.fee_type==='tuition').annual_tuition_cny,8000);
  assert.equal(body.records[2].program.fees.find(row=>row.fee_type==='tuition').annual_tuition_cny,99000);
  assert.ok(body.records.every(row=>row.completeness.policy_version==='university-completeness-v2'&&row.completeness.visibility==='public'));
});

test('public catalogue treats hostile SQL-shaped filters as data and rejects dynamic sort expressions',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const session=await learner(bindings);
  const query=values=>new URLSearchParams(values).toString();
  for(const values of [
    {q:"' OR 1=1 --"},
    {city:"Fixture City' OR '1'='1"},
    {q:"$.public_id') OR json_extract(payload_json,'$.private') IS NOT NULL --"},
    {major:"Fixture major') OR 1=1 --"}
  ]){
    const response=await workerFetch(request(`/api/v1/universities?${query(values)}`,{Cookie:session.cookie}),bindings);
    assert.equal(response.status,200);assert.equal((await response.json()).total,0);
  }
  for(const values of [
    {program_type:"bachelor' OR 1=1 --"},
    {sort:'price_asc,(SELECT 1)'},
    {sort:'price_asc DESC; DROP TABLE admin_universities;--'}
  ]){
    const response=await workerFetch(request(`/api/v1/universities?${query(values)}`,{Cookie:session.cookie}),bindings);
    assert.equal(response.status,422);assert.equal((await response.json()).error,'invalid_filters');
  }
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM admin_universities').get().n,4);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM university_private_records').get().n,1);
  const publicCatalog=await workerFetch(request('/api/v1/universities',{Cookie:session.cookie}),bindings);
  assert.equal(publicCatalog.status,200);const body=await publicCatalog.json();assert.equal(body.total,2);
  assert.deepEqual(body.records.map(row=>row.public_id).sort(),['SOY-CN-10001','SOY-CN-10002']);
});
test('1+4 catalogue type migration preserves programme identities and supports its public projection',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const db=bindings.DB.sqlite,session=await learner(bindings);
  const original=db.prepare("SELECT id,catalog_type FROM university_programs WHERE id='program-1'").get();
  const originalCode=db.prepare("SELECT soy_program_code FROM university_program_code_registry WHERE internal_program_id='program-1'").get().soy_program_code;
  db.exec(readFileSync(resolve('migrations/rollback/0033_university_program_catalog_types.sql'),'utf8'));
  assert.deepEqual(db.prepare("SELECT id,catalog_type FROM university_programs WHERE id='program-1'").get(),original);
  assert.equal(db.prepare("SELECT soy_program_code FROM university_program_code_registry WHERE internal_program_id='program-1'").get().soy_program_code,originalCode);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  db.exec(readFileSync(resolve('migrations/0033_university_program_catalog_types.sql'),'utf8'));
  db.prepare("INSERT INTO university_program_catalog_types(program_id,catalog_type,created_at,updated_at) VALUES('program-1','1+4',1,1)").run();
  const response=await workerFetch(request('/api/v1/universities?program_type=1%2B4',{Cookie:session.cookie}),bindings);assert.equal(response.status,200);
  const body=await response.json();assert.equal(body.total,1);assert.equal(body.records[0].program.program_ref,'program-1');assert.equal(body.records[0].program.catalog_type,'1+4');
  assert.ok(body.facets.majors.includes('Fixture major'));
  const languageFilter=await workerFetch(request('/api/v1/universities?program_type=1%2B4&language=English',{Cookie:session.cookie}),bindings);assert.equal(languageFilter.status,422);
  assert.equal(db.prepare("SELECT count(*) AS n FROM university_programs WHERE id='program-1'").get().n,1);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
});

test('public result filtering supports legacy JSON without exposing names or drafts',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const session=await learner(bindings);
  let response=await workerFetch(request('/api/v1/universities?major=Legacy%20major&program_type=foundation&language=Chinese&duration_years=1'),{...bindings});
  assert.equal(response.status,401);
  response=await workerFetch(request('/api/v1/universities?major=Legacy%20major&program_type=foundation&language=Chinese&duration_years=1',{Cookie:session.cookie}),bindings);
  assert.equal(response.status,200);const body=await response.json();assert.equal(body.total,1);assert.equal(body.records[0].public_id,'SOY-CN-10002');
  assert.match(body.records[0].program.soy_program_code,/^SY-FP-UNK-00-00-001$/);assert.equal(JSON.stringify(body).includes('source_program_code'),false);
  assert.equal(JSON.stringify(body).includes('Private legacy identity'),false);
  response=await workerFetch(request('/api/v1/universities?limit=1',{Cookie:session.cookie}),bindings);const first=await response.json();assert.equal(first.total,2);assert.equal(first.records.length,1);assert.equal(first.next_cursor,1);
  response=await workerFetch(request('/api/v1/universities?limit=1&cursor=1',{Cookie:session.cookie}),bindings);const second=await response.json();assert.equal(second.records.length,1);assert.notEqual(first.records[0].public_id,second.records[0].public_id);
  response=await workerFetch(request('/api/v1/universities?q=SOY-CN-99999',{Cookie:session.cookie}),bindings);assert.equal((await response.json()).total,0);
  response=await workerFetch(request('/api/v1/universities?q=SOY-CN-99998',{Cookie:session.cookie}),bindings);assert.equal((await response.json()).total,0);
});

test('popularity sort uses distinct favorite interests and suppresses small counts',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);
  for(const id of ['interest-one','interest-two','interest-three']){
    await learner(bindings,{id});
    bindings.DB.sqlite.prepare('INSERT INTO university_favorites(id,user_id,public_id,program_ref,created_at) VALUES(?,?,?,?,?)').run(`fav-${id}`,id,'SOY-CN-10001','program-1',at);
  }
  const session=await learner(bindings,{id:'reader'});
  const response=await workerFetch(request('/api/v1/universities?sort=popularity',{Cookie:session.cookie}),bindings);
  assert.equal(response.status,200);const body=await response.json();
  const popular=body.records.find(item=>item.public_id==='SOY-CN-10001');
  assert.equal(popular.popularity_score,3);assert.equal(JSON.stringify(body).includes('interest-one'),false);
});

test('unverified users cannot access the university catalog',async()=>{
  const bindings=env();bindings.DB.migrate();const session=await learner(bindings,{verified:false});
  const response=await workerFetch(request('/api/v1/universities',{Cookie:session.cookie}),bindings);assert.equal(response.status,403);
});

test('verified normalized admissions and costs are safely projected with anonymous identity',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const session=await learner(bindings);
  const db=bindings.DB.sqlite;
  db.prepare("UPDATE university_admission_requirements SET requirement_type='hsk',presence_status='specified',details_json=?,verification_status='verified' WHERE id='req-1'").run(JSON.stringify({minimum_level:4,test_version:'HSK 3.0'}));
  db.prepare("UPDATE university_scholarships SET availability_status='available',verification_status='verified',tuition_discount_type='percentage',tuition_discount_value=25,tuition_discount_period='year',discount_conditions_verified=1,eligibility_conditions_json='[]' WHERE id='sch-1'").run();
  db.prepare("INSERT INTO university_program_fees(id,university_id,program_id,fee_type,presence_status,amount,currency,fee_period,verification_status,conditions_json,source_reference,created_at,updated_at) VALUES('fee-1','internal-1','program-1','tuition','specified',10000,'CNY','year','verified','{\"conditions\":[]}','private-fee-source',1,1)").run();
  db.prepare("INSERT INTO university_program_expenses(id,university_id,program_id,expense_type,cost_class,presence_status,amount,currency,fee_period,conditions_json,verification_status,source_reference,verified_at,created_at,updated_at) VALUES('expense-1','internal-1','program-1','registration','mandatory','specified',500,'CNY','one_time','{\"conditions\":[\"Paid at enrollment\"]}','verified','private-registration-source','2026-11-20',1,1)").run();
  db.prepare("INSERT INTO university_program_intakes(id,university_id,program_id,intake_label,intake_start,application_deadline,availability_status,verification_status,source_reference,created_at,updated_at) VALUES('intake-1','internal-1','program-1','Fall 2027','2027-09-01','2027-06-30','upcoming','verified','private-intake-source',1,1)").run();
  db.prepare("INSERT INTO university_quality_indicators(id,university_id,program_id,indicator_code,value_json,source_name,source_url,methodology,indicator_year,verification_status,source_reference,created_at,updated_at) VALUES('quality-1','internal-1','program-1','student-support','{\"value\":4,\"scale\":\"5-point\"}','Fixture source','https://example.invalid/quality','Fixture method',2025,'verified','private-quality-source',1,1)").run();
  db.prepare("INSERT INTO university_rankings(id,university_id,program_id,ranking_source,rank_value,ranking_scope,methodology,ranking_year,source_url,verification_status,source_reference,created_at,updated_at) VALUES('rank-1','internal-1','program-1','Fixture ranking',12,'Regional','Fixture methodology',2025,'https://example.invalid/rank','verified','private-rank-source',1,1)").run();
  let response=await workerFetch(request('/api/v1/universities',{Cookie:session.cookie}),bindings);assert.equal(response.status,200);const body=await response.json();
  const record=body.records.find(item=>item.public_id==='SOY-CN-10001');const p=record.program;
  assert.equal(p.program_ref,'program-1');assert.equal(p.fees[0].fee_period,'year');assert.equal(p.tuition_after_scholarship.amount,7500);assert.equal(p.tuition_after_scholarship.currency,'CNY');
  assert.ok(p.fees.some(fee=>fee.fee_type==='registration'&&fee.amount===500&&fee.currency==='CNY'&&fee.cost_class==='mandatory'&&fee.conditions[0]==='Paid at enrollment'));
  assert.equal(p.intakes[0].availability_status,'upcoming');assert.equal(p.quality_indicators[0].methodology,'Fixture method');assert.equal(p.rankings[0].year,2025);
  response=await workerFetch(request('/api/v1/universities?currency=CNY&max_tuition=11000&scholarship=available&admission_status=upcoming',{Cookie:session.cookie}),bindings);assert.equal(response.status,200);assert.equal((await response.json()).total,1);
  response=await workerFetch(request('/api/v1/universities?hsk_requirement=specified',{Cookie:session.cookie}),bindings);assert.equal(response.status,200);assert.equal((await response.json()).total,1);
  response=await workerFetch(request('/api/v1/universities?ielts_requirement=invalid',{Cookie:session.cookie}),bindings);assert.equal(response.status,422);
  response=await workerFetch(request('/api/v1/universities?max_tuition=11000',{Cookie:session.cookie}),bindings);assert.equal(response.status,422);
  const serialized=JSON.stringify(record);for(const marker of ['Private real-name fixture','internal-1','private-fee-source','private-intake-source','private-quality-source','private-rank-source'])assert.equal(serialized.includes(marker),false);
});

test('eligibility endpoint requires verified learner CSRF, uses verified requirements and fails closed on unknowns',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const session=await learner(bindings);
  bindings.DB.sqlite.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,status,created_at,updated_at,catalog_type) VALUES('program-other','internal-approved-only','Other fixture program','degree','bachelor','Published',1,1,'bachelor')").run();
  seedCompleteness(bindings.DB,'internal-approved-only','program-other',201);
  bindings.DB.sqlite.prepare("UPDATE university_admission_requirements SET requirement_type='hsk',presence_status='specified',details_json=?,verification_status='verified' WHERE id='req-1'").run(JSON.stringify({minimum_level:4,test_version:'HSK 3.0'}));
  const path='/api/v1/universities/eligibility';const payload={public_id:'SOY-CN-10001',program_ref:'program-1',candidate:{age:22,hsk_level:5,hsk_test_version:'HSK 3.0'}};
  let response=await workerFetch(new Request(`${origin}${path}`,{method:'POST',headers:{Origin:origin,'CF-Connecting-IP':'203.0.113.77','content-type':'application/json',Cookie:session.cookie},body:JSON.stringify(payload)}),bindings);assert.equal(response.status,403);
  response=await workerFetch(new Request(`${origin}${path}`,{method:'POST',headers:{Origin:origin,'CF-Connecting-IP':'203.0.113.77','content-type':'application/json',Cookie:session.cookie,'X-CSRF-Token':'csrf-learner-1'},body:JSON.stringify(payload)}),bindings);assert.equal(response.status,200);
  const result=(await response.json()).result;assert.equal(result.status,'unknown');assert.equal(result.admission_probability,null);assert.equal(result.checks.find(item=>item.requirement_type==='hsk').reason,'minimum_met',JSON.stringify(result));
  assert.equal((await (await handleUniversityEligibility(bindings,payload)).json()).result.checks.find(item=>item.requirement_type==='hsk').reason,'minimum_met');
  payload.candidate.hsk_test_version='';response=await workerFetch(new Request(`${origin}${path}`,{method:'POST',headers:{Origin:origin,'CF-Connecting-IP':'203.0.113.77','content-type':'application/json',Cookie:session.cookie,'X-CSRF-Token':'csrf-learner-1'},body:JSON.stringify(payload)}),bindings);const secondResult=(await response.json()).result;assert.equal(secondResult.checks.find(item=>item.requirement_type==='hsk').reason,'test_version_mismatch',JSON.stringify(secondResult));
  payload.program_ref='missing';response=await workerFetch(new Request(`${origin}${path}`,{method:'POST',headers:{Origin:origin,'CF-Connecting-IP':'203.0.113.77','content-type':'application/json',Cookie:session.cookie,'X-CSRF-Token':'csrf-learner-1'},body:JSON.stringify(payload)}),bindings);assert.equal(response.status,404);
  const secondUniversityPayload={public_id:'SOY-CN-99998',program_ref:'program-other',candidate:{}};
  assert.equal((await handleUniversityEligibility(bindings,secondUniversityPayload)).status,200);
  assert.equal((await handleUniversityEligibility(bindings,{...secondUniversityPayload,program_ref:'program-1'})).status,404);
  assert.equal((await handleUniversityEligibility(bindings,{...secondUniversityPayload,public_id:'SOY-CN-10001',program_ref:'program-other'})).status,404);
  payload.program_ref='program-1';for(let i=0;i<17;i++){response=await workerFetch(new Request(`${origin}${path}`,{method:'POST',headers:{Origin:origin,'CF-Connecting-IP':'203.0.113.77','content-type':'application/json',Cookie:session.cookie,'X-CSRF-Token':'csrf-learner-1'},body:JSON.stringify(payload)}),bindings);assert.equal(response.status,200);}
  response=await workerFetch(new Request(`${origin}${path}`,{method:'POST',headers:{Origin:origin,'CF-Connecting-IP':'203.0.113.77','content-type':'application/json',Cookie:session.cookie,'X-CSRF-Token':'csrf-learner-1'},body:JSON.stringify(payload)}),bindings);assert.equal(response.status,429);
});

test('unverified learner cannot submit eligibility candidate details',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const session=await learner(bindings,{id:'unverified-learner',verified:false});
  const response=await workerFetch(new Request(`${origin}/api/v1/universities/eligibility`,{method:'POST',headers:{Origin:origin,'CF-Connecting-IP':'203.0.113.77','content-type':'application/json',Cookie:session.cookie,'X-CSRF-Token':'csrf-unverified-learner'},body:JSON.stringify({public_id:'SOY-CN-10001',program_ref:'program-1',candidate:{age:22}})}),bindings);
  assert.equal(response.status,403);assert.equal((await response.json()).error,'email_not_verified');
});

test('eligibility IP rate limit applies across separate learner accounts',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);let last;
  for(let i=1;i<=31;i++){
    const id=`ip-limiter-${i}`;const session=await learner(bindings,{id});
    last=await workerFetch(new Request(`${origin}/api/v1/universities/eligibility`,{method:'POST',headers:{Origin:origin,'content-type':'application/json','CF-Connecting-IP':'203.0.113.77',Cookie:session.cookie,'X-CSRF-Token':`csrf-${id}`},body:JSON.stringify({public_id:'SOY-CN-10001',program_ref:'program-1',candidate:{}})}),bindings);
    assert.equal(last.status,i<=30?200:429);
  }
});

test('discounted tuition requires verified, matching-period and applicable conditions',()=>{
  const tuition={presence_status:'specified',amount:12000,currency:'CNY',fee_period:'year'};
  const valid={availability_status:'available',name:'Verified fixture',discount:{type:'percentage',value:25,fee_period:'year',unconditional:true}};
  assert.equal(discountedTuition(tuition,[valid]).amount,9000);
  assert.equal(discountedTuition(tuition,[{...valid,discount:{...valid.discount,fee_period:'semester'}}]),null);
  assert.equal(discountedTuition(tuition,[{...valid,discount:{...valid.discount,unconditional:false}}]),null);
  assert.equal(discountedTuition({presence_status:'unknown'},[valid]),null);
  const evaluation=evaluateEligibility({age:20},[{requirement_type:'age',presence_status:'unknown'}]);assert.equal(evaluation.status,'unknown');
  const missing=evaluateEligibility({age:null},[{requirement_type:'age',presence_status:'specified',details:{minimum_age:18,maximum_age:30}}]);assert.equal(missing.status,'unknown');assert.equal(missing.checks[0].reason,'candidate_data_missing');
  const scale=evaluateEligibility({gpa:3.5},[{requirement_type:'gpa',presence_status:'specified',details:{minimum_score:3,grading_scale:{id:'4.0',min:0,max:4}}}]);assert.equal(scale.status,'unknown');assert.equal(scale.checks[0].reason,'grading_scale_mismatch');
  assert.equal(evaluation.admission_probability,null);
});

test('programme photos require Founder rights and publication status and expose only approved hashed paths',()=>{
  const good={asset_path:`assets/university-photos/${'a'.repeat(64)}.jpg`,image_kind:'city',rights_status:'founder_confirmed',publication_status:'Published'};
  assert.deepEqual(safeProgramPhoto(good),{asset_path:good.asset_path,image_kind:'city',rights_verified:true});
  assert.equal(safeProgramPhoto({...good,rights_status:'unverified'}),null);
  assert.equal(safeProgramPhoto({...good,publication_status:'Draft'}),null);
  assert.equal(safeProgramPhoto({...good,image_kind:'unknown'}),null);
  assert.equal(safeProgramPhoto({...good,asset_path:'https://example.invalid/photo.jpg'}),null);
});

test('migration 0009 is additive and creates isolated favorites and internal applications',()=>{
  const db=new TestD1();db.migrate();seedCatalog(db);
  assert.equal(db.sqlite.prepare("SELECT name FROM admin_universities WHERE id='internal-1'").get().name,'Private real-name fixture');
  assert.equal(db.sqlite.prepare('SELECT verified_at FROM university_program_fees LIMIT 1').get(),undefined);
  const cols=db.sqlite.prepare('PRAGMA table_info(university_program_intakes)').all().map(row=>row.name);
  assert.ok(cols.includes('deadline_timezone'));assert.ok(cols.includes('verified_at'));
  assert.deepEqual(db.sqlite.prepare('PRAGMA foreign_key_list(university_favorites)').all().map(row=>row.table),['users']);
});

test('migration 0024 preserves existing university and programme records',()=>{
  const db=new TestD1();
  for(const file of ['0001_initial.sql','0002_admin_auth.sql','0003_admin_management.sql','0004_private_curriculum.sql','0005_admin_private_documents.sql','0006_university_catalog.sql','0007_university_public_filters.sql','0008_university_admissions_costs.sql','0009_university_applications_favorites_verification.sql','0010_learner_academic_profiles_outcomes.sql','0011_learner_onboarding_placement.sql','0012_course_certificates.sql','0013_official_certification_standard.sql'])db.sqlite.exec(readFileSync(resolve('migrations',file),'utf8'));
  db.sqlite.prepare("INSERT INTO admin_users(id,email,password_hash,password_salt,role,mfa_secret_ciphertext,created_at,updated_at) VALUES('legacy-admin','legacy@example.invalid','hash','salt','Editor','cipher',1,1)").run();
  db.sqlite.prepare("INSERT INTO admin_universities(id,public_id,name,city,country,payload_json,status,author_admin_id,created_at,updated_at) VALUES('legacy-u','SOY-CN-LEGACY','Legacy university','Legacy City','China','{}','Draft','legacy-admin',1,2)").run();
  db.sqlite.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,duration_json,instruction_languages_json,status,created_at,updated_at,catalog_type) VALUES('legacy-p','legacy-u','Legacy programme','degree','bachelor','{}','[]','Draft',1,2,'bachelor')").run();
  db.sqlite.exec(readFileSync(resolve('migrations','0024_university_names_and_source_codes.sql'),'utf8'));
  db.sqlite.exec(readFileSync(resolve('migrations','0025_soy_programme_codes_and_expenses.sql'),'utf8'));
  assert.equal(db.sqlite.prepare("SELECT name FROM admin_universities WHERE id='legacy-u'").get().name,'Legacy university');
  assert.equal(db.sqlite.prepare("SELECT name FROM university_programs WHERE id='legacy-p'").get().name,'Legacy programme');
  assert.equal(db.sqlite.prepare("SELECT name_en FROM admin_universities WHERE id='legacy-u'").get().name_en,null);
  assert.match(db.sqlite.prepare("SELECT soy_program_code FROM university_program_code_registry WHERE internal_program_id='legacy-p'").get().soy_program_code,/^SY-UG-UNK-00-00-001$/);
});

test('SOY programme codes are unique, immutable, and never reused',()=>{
  const db=new TestD1();db.migrate();seedCatalog(db);
  const insert=id=>db.sqlite.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,duration_json,instruction_languages_json,status,created_at,updated_at,catalog_type) VALUES(?, 'internal-1', 'Program '||?, 'degree','bachelor','{}','[]','Draft',1,1,'bachelor')").run(id,id);
  insert('program-2');insert('program-3');
  const codes=db.sqlite.prepare("SELECT soy_program_code FROM university_program_code_registry WHERE internal_program_id IN ('program-1','program-2','program-3') ORDER BY soy_program_code").all().map(row=>row.soy_program_code);
  assert.deepEqual(codes,['SY-UG-UNK-00-00-001','SY-UG-UNK-00-00-002','SY-UG-UNK-00-00-003']);
  assert.throws(()=>db.sqlite.prepare("UPDATE university_program_code_registry SET soy_program_code='SY-UG-UNK-00-00-099' WHERE internal_program_id='program-1'").run(),/permanent/);
  assert.throws(()=>db.sqlite.prepare("DELETE FROM university_program_code_registry WHERE internal_program_id='program-2'").run(),/permanent/);
  insert('program-4');
  assert.equal(db.sqlite.prepare("SELECT soy_program_code FROM university_program_code_registry WHERE internal_program_id='program-4'").get().soy_program_code,'SY-UG-UNK-00-00-004');
});

test('deadline expiry is derived only for a verified date with an explicit valid IANA timezone',()=>{
  const base={intake_label:'Fall',intake_start:null,application_deadline:'2026-11-25',availability_status:'open',verified_at:'2026-01-01'};
  assert.equal(safeIntake({...base,deadline_timezone:'Asia/Shanghai'},Date.parse('2026-11-25T15:59:00Z')).expired,false);
  assert.equal(safeIntake({...base,deadline_timezone:'Asia/Shanghai'},Date.parse('2026-11-25T16:01:00Z')).derived_status,'expired');
  assert.equal(safeIntake({...base,deadline_timezone:null},Date.parse('2026-11-26T00:00:00Z')).expired,false);
  assert.equal(safeIntake({...base,deadline_timezone:'Not/AZone'},Date.parse('2026-11-26T00:00:00Z')).expired,false);
});

test('tuition sorting requires a matching currency and period; verified sort values are projected',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const session=await learner(bindings);
  bindings.DB.sqlite.prepare("INSERT INTO university_program_fees(id,university_id,program_id,fee_type,presence_status,amount,currency,fee_period,verification_status,created_at,updated_at,verified_at) VALUES('fee-1','internal-1','program-1','tuition','specified',5000,'USD','academic_year','verified',1,1,'2026-11-20')").run();
  const invalid=await workerFetch(request('/api/v1/universities?sort=tuition_asc&currency=USD',{Cookie:session.cookie}),bindings);assert.equal(invalid.status,422);
  const response=await workerFetch(request('/api/v1/universities?sort=tuition_asc&currency=USD&fee_period=academic_year',{Cookie:session.cookie}),bindings);assert.equal(response.status,200);
  const body=await response.json();assert.equal(body.total,2);assert.equal(body.records[0].public_id,'SOY-CN-10001');assert.equal(body.records[0].program.fees[0].verified_at,'2026-11-20');assert.equal(body.records[0].program.fees[0].presence_status,'unknown');assert.equal(body.records[0].program.fees[0].currency,null);assert.equal(body.records[1].public_id,'SOY-CN-10002');
});

test('quality sorting only reorders records sharing the same verified comparison methodology',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const session=await learner(bindings);
  bindings.DB.sqlite.prepare("INSERT INTO admin_universities(id,public_id,name,city,country,payload_json,status,author_admin_id,created_at,updated_at,public_visible) VALUES('internal-2','SOY-CN-10003','Private second identity','Second City','Fixture Country','{}','Published','owner',1,2,1)").run();
  bindings.DB.sqlite.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,duration_json,instruction_languages_json,status,created_at,updated_at,catalog_type) VALUES('program-2','internal-2','Other degree program','degree','bachelor','{\"value\":4,\"unit\":\"year\"}','[\"English\"]','Published',1,2,'bachelor')").run();
  bindings.DB.sqlite.prepare("INSERT INTO university_identity_assessments(university_id,identity_status,evidence_json,evidence_sha256,reviewed_by,reviewed_at,updated_at) VALUES('internal-2','verified','{\"sources\":[{\"url\":\"https://fixture2.example.edu\"}]}',?,'owner',2,2)").run('d'.repeat(64));
  seedCompleteness(bindings.DB,'internal-2','program-2',202);
  for(const [id,program,value,source,method] of [['q-1','program-1',2,'Same source','Same method'],['q-2','program-2',9,'Same source','Same method']])bindings.DB.sqlite.prepare("INSERT INTO university_quality_indicators(id,university_id,program_id,indicator_code,value_json,source_name,methodology,indicator_year,verification_status,created_at,updated_at,verified_at) VALUES(?,?,?,'completion_rate',?,?,?,2025,'verified',1,1,'2026-11-20')").run(id,program==='program-1'?'internal-1':'internal-2',program,JSON.stringify({value,unit:'percent',scale:'0-100'}),source,method);
  const response=await workerFetch(request('/api/v1/universities?sort=quality_desc',{Cookie:session.cookie}),bindings);assert.equal(response.status,200);
  const body=await response.json();assert.deepEqual(body.records.slice(0,2).map(row=>row.public_id),['SOY-CN-10003','SOY-CN-10001']);assert.equal(body.records[0].program.quality_indicators[0].verified_at,'2026-11-20');
});

test('favorites and internal applications require verified learner CSRF and are isolated per account',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const one=await learner(bindings,{id:'learner-one'});const two=await learner(bindings,{id:'learner-two'});
  const call=async(path,session,method='GET',body)=>workerFetch(new Request(`${origin}${path}`,{method,headers:{Origin:origin,'CF-Connecting-IP':'203.0.113.77',Cookie:session.cookie,...(body?{'content-type':'application/json','X-CSRF-Token':`csrf-${session.cookie.match(/session-([^;]+)/)?.[1]}`}:{})},...(body?{body:JSON.stringify(body)}:{})}),bindings);
  assert.equal((await call('/api/v1/university-favorites',one,'POST',{public_id:'SOY-CN-10001'})).status,200);
  assert.equal((await (await call('/api/v1/university-favorites',one)).json()).favorites.length,1);
  assert.equal((await (await call('/api/v1/university-favorites',two)).json()).favorites.length,0);
  const missingCsrf=await workerFetch(new Request(`${origin}/api/v1/university-favorites`,{method:'POST',headers:{Origin:origin,Cookie:one.cookie,'content-type':'application/json'},body:JSON.stringify({public_id:'SOY-CN-10002'})}),bindings);assert.equal(missingCsrf.status,403);
  assert.equal((await call('/api/v1/university-favorites',one,'POST',{public_id:'SOY-CN-99999'})).status,404);
  const missingProgram=await call('/api/v1/university-applications',one,'POST',{public_id:'SOY-CN-10001'});assert.equal(missingProgram.status,422);
  const submitted=await call('/api/v1/university-applications',one,'POST',{public_id:'SOY-CN-10001',program_ref:'program-1',message:'Please contact me about this offer.'});assert.equal(submitted.status,201);
  bindings.DB.sqlite.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,duration_json,instruction_languages_json,status,created_at,updated_at,catalog_type,offer_status) VALUES('program-closed','internal-1','Closed programme','language','language','{}','[]','Published',1,1,'language','Closed')").run();
  assert.equal((await call('/api/v1/university-applications',two,'POST',{public_id:'SOY-CN-10001',program_ref:'program-closed'})).status,404);
  assert.equal((await call('/api/v1/university-applications',one,'POST',{public_id:'SOY-CN-10001',program_ref:'program-1'})).status,409);
  assert.equal((await (await call('/api/v1/university-applications',two)).json()).applications.length,0);
  const anonymous=await workerFetch(request('/api/v1/university-favorites'),bindings);assert.equal(anonymous.status,401);
  const adminAccess=await workerFetch(request('/api/v1/admin/university-applications',{Cookie:one.cookie}),bindings);assert.equal(adminAccess.status,401);
  bindings.DB.sqlite.prepare("UPDATE admin_users SET active=1,mfa_enabled=1 WHERE id='owner'").run();
  const adminToken='founder-mfa-session';bindings.DB.sqlite.prepare('INSERT INTO admin_sessions(session_hash,admin_id,csrf_token,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await adminDigest(adminToken),'owner','admin-csrf',at,at+3600,at);
  const adminResponse=await workerFetch(request('/api/v1/admin/university-applications',{Cookie:`soyint_admin=${adminToken}`}),bindings);assert.equal(adminResponse.status,200);const adminBody=await adminResponse.json();assert.equal(adminBody.applications.length,1);assert.equal(adminBody.applications[0].public_id,'SOY-CN-10001');assert.equal(adminBody.applications[0].program_ref,'program-1');assert.equal(adminBody.applications[0].program_name,'Fixture degree program');assert.equal(adminBody.applications[0].email,'learner-one@example.invalid');assert.equal(JSON.stringify(adminBody).includes('Private real-name fixture'),false);
});

test('eligibility sort is bounded and returns only authorized published program references',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);
  const response=await handleUniversityEligibilityOrder(bindings,{items:[{public_id:'SOY-CN-10001',program_ref:'program-1'},{public_id:'SOY-CN-99999',program_ref:'hidden'}],candidate:{age:20}});
  assert.equal(response.status,200);const body=await response.json();assert.equal(body.items.length,1);assert.equal(body.items[0].status,'unknown');
  const invalid=await handleUniversityEligibilityOrder(bindings,{items:Array.from({length:51},()=>({public_id:'SOY-CN-10001',program_ref:'program-1'})),candidate:{}});assert.equal(invalid.status,422);
});

test('academic profile validation preserves original scale and examination versions',()=>{
  const profile=validateAcademicProfile({education:{highest_completed:'Secondary'},gpa:{score:3.6,scale_id:'scale-4',label:'0 to 4',min:0,max:4},exams:{hsk:[{level:5,test_version:'HSK-2025',taken_at:'2026-05-10',score:240}],ielts:[{score:7,test_version:'IELTS-2024',taken_at:'2025-10-01'}],csca:[{score:88,test_version:'CSCA-v1',taken_at:'2026-02-01',subjects:['Mathematics']}]},budget:{amount:12000,currency:'USD',fee_period:'academic_year'},preferences:{fields:['engineering'],majors:['computer science']}});
  assert.equal(profile.gpa.scale_id,'scale-4');assert.equal(profile.exams.hsk[0].test_version,'HSK-2025');assert.equal(profile.exams.ielts[0].test_version,'IELTS-2024');assert.equal(profile.exams.csca[0].subjects[0],'Mathematics');
  const candidate=academicProfileCandidate(profile);assert.equal(candidate.gpa,3.6);assert.equal(candidate.hsk_level,5);assert.equal(candidate.tests.ielts.test_version,'IELTS-2024');
  assert.equal(validateAcademicProfile({...profile,gpa:{score:5,scale_id:'scale-4',min:0,max:4}}),null);
  assert.equal(validateAcademicProfile({...profile,budget:{amount:100,currency:'US',fee_period:'year'}}),null);
});

test('academic profile is private to its verified account, revisioned, CSRF protected, and deletable',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const one=await learner(bindings,{id:'profile-one'}),two=await learner(bindings,{id:'profile-two'}),unverified=await learner(bindings,{id:'profile-unverified',verified:false});
  const call=(path,session,method='GET',body,csrf=true)=>workerFetch(new Request(`${origin}${path}`,{method,headers:{Origin:origin,'CF-Connecting-IP':'203.0.113.77',Cookie:session.cookie,...(body?{'content-type':'application/json'}:{}),...(csrf&&method!=='GET'?{'X-CSRF-Token':`csrf-${session.cookie.match(/session-([^;]+)/)?.[1]}`}:{})},...(body?{body:JSON.stringify(body)}:{})}),bindings);
  assert.equal((await workerFetch(request('/api/v1/me/academic-profile'),bindings)).status,401);
  assert.equal((await call('/api/v1/me/academic-profile',unverified)).status,403);
  const profile={education:{highest_completed:'Secondary'},gpa:{score:3.5,scale_id:'scale-4',label:'0-4',min:0,max:4},exams:{hsk:[{level:5,test_version:'HSK-v2',taken_at:'2026-01-01',score:245}],ielts:[],toefl:[],duolingo:[],csca:[]},budget:{amount:9000,currency:'USD',fee_period:'academic_year'},preferences:{fields:['engineering'],majors:['computer science']}};
  assert.equal((await call('/api/v1/me/academic-profile',one,'PUT',{profile,expected_revision:0},false)).status,403);
  const saved=await call('/api/v1/me/academic-profile',one,'PUT',{profile,expected_revision:0});assert.equal(saved.status,200);assert.equal((await saved.json()).revision,1);
  const catalog=await call('/api/v1/universities?limit=1',one);const publicJson=await catalog.text();assert.equal(publicJson.includes('scale-4'),false);assert.equal(publicJson.includes('engineering'),false);assert.equal(publicJson.includes('profile-one@example.invalid'),false);
  assert.equal((await (await call('/api/v1/me/academic-profile',two)).json()).profile,null);
  assert.equal((await call('/api/v1/me/academic-profile',one,'PUT',{profile,expected_revision:0})).status,409);
  assert.equal((await call('/api/v1/me/academic-profile',one,'DELETE',{expected_revision:1})).status,200);
  assert.equal(bindings.DB.sqlite.prepare('SELECT 1 FROM learner_academic_profiles WHERE user_id=?').get('profile-one'),undefined);
});

test('eligibility sorting evaluates the complete filtered catalog before pagination and returns insufficient-data probability',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const session=await learner(bindings,{id:'profile-sort'});
  bindings.DB.sqlite.prepare("INSERT INTO admin_universities(id,public_id,name,city,country,payload_json,status,author_admin_id,created_at,updated_at,public_visible) VALUES('internal-2','SOY-CN-10003','Private second identity','Second City','Fixture Country','{}','Published','owner',1,2,1)").run();
  bindings.DB.sqlite.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,duration_json,instruction_languages_json,status,created_at,updated_at,catalog_type) VALUES('program-2','internal-2','Second degree program','degree','bachelor','{\"value\":4,\"unit\":\"year\"}','[\"English\"]','Published',1,2,'bachelor')").run();
  bindings.DB.sqlite.prepare("INSERT INTO university_identity_assessments(university_id,identity_status,evidence_json,evidence_sha256,reviewed_by,reviewed_at,updated_at) VALUES('internal-2','verified','{\"sources\":[{\"url\":\"https://fixture2.example.edu\"}]}',?,'owner',2,2)").run('d'.repeat(64));
  seedCompleteness(bindings.DB,'internal-2','program-2',203);
  let req=0;for(const type of ['hsk','csca','ielts','toefl','duolingo','age','language','documents'])bindings.DB.sqlite.prepare("INSERT INTO university_admission_requirements(id,program_id,university_id,requirement_type,presence_status,created_at,updated_at,verification_status) VALUES(?, 'program-2','internal-2',?,'not_required',1,2,'verified')").run(`req2-${++req}`,type);
  bindings.DB.sqlite.prepare("INSERT INTO university_admission_requirements(id,program_id,university_id,requirement_type,presence_status,details_json,created_at,updated_at,verification_status) VALUES('req2-gpa','program-2','internal-2','gpa','specified','{\"minimum_score\":3,\"grading_scale\":{\"id\":\"scale-4\",\"min\":0,\"max\":4}}',1,2,'verified')").run();
  const profile={education:{highest_completed:''},gpa:{score:3.5,scale_id:'scale-4',label:'0-4',min:0,max:4},exams:{hsk:[],ielts:[],toefl:[],duolingo:[],csca:[]},budget:null,preferences:{fields:[],majors:[]}};
  const put=await workerFetch(new Request(`${origin}/api/v1/me/academic-profile`,{method:'PUT',headers:{Origin:origin,'CF-Connecting-IP':'203.0.113.77',Cookie:session.cookie,'Content-Type':'application/json','X-CSRF-Token':'csrf-profile-sort'},body:JSON.stringify({profile,expected_revision:0})}),bindings);assert.equal(put.status,200);
  const first=await workerFetch(request('/api/v1/universities?sort=eligibility&limit=1',{Cookie:session.cookie}),bindings);assert.equal(first.status,200);const a=await first.json();assert.equal(a.total,3);assert.equal(a.records[0].public_id,'SOY-CN-10003');assert.equal(a.records[0].personalized_match.status,'eligible');assert.equal(a.records[0].personalized_match.admission_probability,null);assert.equal(a.records[0].personalized_match.probability_status,'insufficient_data');
  const second=await workerFetch(request('/api/v1/universities?sort=eligibility&limit=1&cursor=1',{Cookie:session.cookie}),bindings);const b=await second.json();assert.equal(b.records[0].personalized_match.status,'insufficient_information');
});

test('public outcomes expose only verified aggregate records and never admission probability',async()=>{
  const bindings=env();bindings.DB.migrate();seedCatalog(bindings.DB);const session=await learner(bindings);
  const before=await workerFetch(request('/api/v1/universities?limit=1&program_ref=program-1',{Cookie:session.cookie}),bindings);assert.equal(before.status,200);assert.equal((await before.json()).records[0].admission_outcomes_status,'insufficient_data');
  bindings.DB.sqlite.prepare("INSERT INTO university_admission_statistics(id,public_id,program_ref,intake_year,applicant_count,admitted_count,source_name,methodology,private_source_reference,verification_status,public_visible,submitted_by,verified_by,created_at,verified_at) VALUES('stat-1','SOY-CN-10001','program-1',2025,100,24,'Verified report','Published cohort totals','private://evidence','verified',1,'owner','owner',1,'2026-11-20')").run();
  const response=await workerFetch(request('/api/v1/universities?limit=1&program_ref=program-1',{Cookie:session.cookie}),bindings);const body=await response.json();assert.equal(body.records[0].admission_outcomes[0].historical_rate,24);assert.equal(JSON.stringify(body).includes('private://evidence'),false);assert.equal(JSON.stringify(body).includes('Verified report'),false);assert.equal(JSON.stringify(body).toLowerCase().includes('probability'),false);
});
