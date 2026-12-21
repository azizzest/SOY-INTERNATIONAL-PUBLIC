import { academicProfileCandidate } from './academic-profile.js';

const CATALOG_TYPES = new Set(['language', 'foundation', 'bachelor', 'master', 'phd', '1+4']);
const PUBLIC_ID = /^SOY-[A-Z0-9]{2,12}-[A-Z0-9]{3,16}$/;

function parseJson(value, fallback) {
  try { return JSON.parse(value); } catch { return fallback; }
}
function normalized(value) { return String(value ?? '').trim().toLocaleLowerCase(); }
function filterValues(value) {
  const source=String(value||'');
  return (source.includes('|')?source.split('|'):source.split(',')).map(item=>item.trim()).filter(Boolean);
}
function publicLocalizedNames(row, prefix = '') {
  const get = key => {
    const value = row?.[`${prefix}${key}`];
    return typeof value === 'string' && value.trim() ? value.trim().slice(0, 240) : null;
  };
  return { en: get('name_en'), zh: get('name_zh'), ru: get('name_ru'), tj: get('name_tj') };
}
function strings(values) {
  return Array.isArray(values) ? [...new Set(values.map(value => typeof value === 'string' ? value : value && typeof value === 'object' ? (value.name || value.label || value.value) : '').filter(value => typeof value === 'string').map(value => value.trim()).filter(Boolean))] : [];
}
function publicId(row, payload) {
  const value = String(row.public_id || payload.public_id || '').trim().toUpperCase();
  return PUBLIC_ID.test(value) ? value : '';
}
function safeDuration(value) {
  const duration = typeof value === 'string' ? parseJson(value, null) : value;
  if (!duration || typeof duration !== 'object' || Array.isArray(duration)) return null;
  const min = Number(duration.min ?? duration.value);
  const max = Number(duration.max ?? duration.value ?? duration.min);
  const unit = String(duration.unit || '').toLowerCase();
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max < min || max > 100 || !['year','years','month','months'].includes(unit)) return null;
  return { min_years: unit.startsWith('month') ? min / 12 : min, max_years: unit.startsWith('month') ? max / 12 : max };
}
export function safeProgramPhoto(value) {
  const photo = typeof value === 'string' ? { asset_path: value } : value;
  if (!photo || photo.rights_status !== 'founder_confirmed' || photo.publication_status !== 'Published'
    || !['campus','city'].includes(photo.image_kind)
    || !/^assets\/university-photos\/[a-f0-9]{64}\.(?:webp|png|jpe?g)$/.test(photo.asset_path || '')) return null;
  return { asset_path: photo.asset_path, image_kind: photo.image_kind, rights_verified: true };
}
function safeLabels(value) {
  const labels = typeof value === 'string' ? parseJson(value, {}) : value;
  if (!labels || typeof labels !== 'object' || Array.isArray(labels)) return {};
  return Object.fromEntries(Object.entries(labels).filter(([locale, label]) => ['en','ru','tj','tg'].includes(locale) && typeof label === 'string').map(([locale, label]) => [locale, label.slice(0, 160)]));
}
const REQUIREMENT_KEYS = Object.freeze({
  hsk: ['minimum_level','test_version'],
  csca: ['subjects','minimum_score','test_version'],
  ielts: ['minimum_score','test_version'],
  toefl: ['minimum_score','test_version'],
  duolingo: ['minimum_score','test_version'],
  gpa: ['minimum_score','grading_scale'],
  age: ['minimum_age','maximum_age'],
  documents: ['required_documents'],
  language: ['test_name','minimum_score','test_version'],
});
const REQUIREMENT_TYPES = new Set(Object.keys(REQUIREMENT_KEYS));
function safeRequirement(type, status, details, verifiedAt = null) {
  if (!REQUIREMENT_TYPES.has(type) || !['unknown','not_required','specified'].includes(status)) return null;
  if (status !== 'specified') return { requirement_type: type, presence_status: status, details: null, verified_at: safeVerifiedAt(verifiedAt) };
  const value = typeof details === 'string' ? parseJson(details, null) : details;
  const keys = REQUIREMENT_KEYS[type];
  if (!keys || !value || typeof value !== 'object' || Array.isArray(value)) return { requirement_type: type, presence_status: 'unknown', details: null, verified_at: safeVerifiedAt(verifiedAt) };
  const numeric=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))?Number(value):null;
  const clean = {};
  for (const key of keys) {
    if (!(key in value)) continue;
    if (key === 'grading_scale' && value[key] && typeof value[key] === 'object' && !Array.isArray(value[key])) clean[key] = {
      id: String(value[key].id || '').slice(0,80), min: numeric(value[key].min),
      max: numeric(value[key].max), label: String(value[key].label || '').slice(0,120)
    };
    else if (key === 'required_documents' || key === 'subjects') clean[key] = strings(Array.isArray(value[key]) ? value[key] : []).map(item=>item.slice(0,160));
    else if (typeof value[key] === 'string') clean[key] = value[key].slice(0,80);
    else if (typeof value[key] === 'number' && Number.isFinite(value[key])) clean[key] = value[key];
  }
  return Object.keys(clean).length ? { requirement_type: type, presence_status: status, details: clean, verified_at: safeVerifiedAt(verifiedAt) } : { requirement_type: type, presence_status: 'unknown', details: null, verified_at: safeVerifiedAt(verifiedAt) };
}
function safeVerifiedAt(value) {
  if(typeof value!=='string'||value.length>40)return null;
  const dateOnly=/^\d{4}-\d{2}-\d{2}$/.test(value);
  const instant=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value);
  if(!dateOnly&&!instant)return null;
  const time=Date.parse(value);if(!Number.isFinite(time))return null;
  if(dateOnly&&new Date(`${value}T00:00:00Z`).toISOString().slice(0,10)!==value)return null;
  return value;
}
function supplierAnnualFactor(basis) {
  const normalized=String(basis||'').trim().toLowerCase();
  if(/semester|学期/.test(normalized))return 2;
  if(/month|monthly|每月/.test(normalized))return 12;
  if(/year|annual|academic|学年|每年/.test(normalized))return 1;
  return null;
}
function safeFee(row) {
  if (!['tuition','accommodation','insurance','application','registration','other','deposit','financial_guarantee'].includes(row.fee_type)||!['unknown','not_applicable','specified'].includes(row.presence_status)) return null;
  const conditions=parseJson(row.conditions_json,{});
  const amount=Number(row.amount);
  if(row.presence_status==='specified'&&(row.amount===null||row.amount===undefined||row.amount===''||!Number.isFinite(amount)||amount<0||String(row.currency||'').toUpperCase()!=='CNY'||!String(row.fee_period||'').trim()))return {fee_type:row.fee_type,cost_class:row.cost_class||null,presence_status:'unknown',amount:null,currency:null,fee_period:null,conditions:[],verified_at:safeVerifiedAt(row.verified_at)};
  const currency=row.presence_status === 'specified' ? String(row.currency).toUpperCase() : null;
  const period=row.presence_status === 'specified' ? String(row.fee_period).slice(0,80) : null;
  const annual=currency==='CNY'&&row.fee_type==='tuition'?annualTuitionCny(amount,period):null;
  const factor=supplierAnnualFactor(period);
  return { fee_type: row.fee_type, cost_class: ['mandatory','optional','refundable_deposit','financial_guarantee'].includes(row.cost_class) ? row.cost_class : null, presence_status: row.presence_status, amount: row.presence_status === 'specified' ? amount : null, currency, fee_period: period, annual_tuition_cny:annual, annual_comparable_cny:annual, annual_comparable_kind:annual===null?null:factor===1?'source_annual':'normalized_estimate', conditions: Array.isArray(conditions?.conditions) ? strings(conditions?.conditions).map(value=>value.slice(0,200)) : [], verified_at: safeVerifiedAt(row.verified_at) };
}
export function annualTuitionCny(amount, period) {
  if (!Number.isFinite(Number(amount)) || Number(amount)<0) return null;
  const factors={year:1,annual:1,per_year:1,academic_year:1,semester:2,per_semester:2,term:2,month:12,monthly:12,per_month:12};
  const factor=factors[String(period||'').trim().toLowerCase()];
  return factor?Math.round(Number(amount)*factor*100)/100:null;
}
function localDateInZone(at, zone) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(at));
    const get = type => parts.find(part => part.type === type)?.value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch { return null; }
}
export function safeIntake(row, at = Date.now()) {
  if (!['open','closed','upcoming','unconfirmed'].includes(row.availability_status)) return null;
  const date=value=>{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;const parsed=new Date(`${value}T00:00:00Z`);return !Number.isNaN(parsed.valueOf())&&parsed.toISOString().slice(0,10)===value?value:null;};
  const deadline=date(row.application_deadline), zone=typeof row.deadline_timezone==='string'?row.deadline_timezone.slice(0,64):'';
  const localToday=deadline&&zone?localDateInZone(at,zone):null;
  const expired=Boolean(deadline&&localToday&&deadline<localToday&&['open','upcoming'].includes(row.availability_status));
  return { intake_label: String(row.intake_label || '').slice(0,100), intake_start: date(row.intake_start), application_deadline: deadline, deadline_timezone: localToday?zone:null, availability_status: row.availability_status, derived_status: expired?'expired':row.availability_status, expired, verified_at: safeVerifiedAt(row.verified_at) };
}
function safeScholarship(row) {
  const conditions = parseJson(row.eligibility_conditions_json, []);
  const discountValue=row.tuition_discount_value===null?null:Number(row.tuition_discount_value);
  const discountVerified=row.discount_conditions_verified===1&&['amount','percentage','full_waiver'].includes(row.tuition_discount_type)&&(row.tuition_discount_type==='full_waiver'||Number.isFinite(discountValue)&&discountValue>=0)&&(row.tuition_discount_type!=='percentage'||discountValue<=100)&&(row.tuition_discount_type!=='amount'||/^[A-Z]{3}$/i.test(String(row.tuition_discount_currency||'')))&&String(row.tuition_discount_period||'').trim();
  return { scholarship_type: String(row.scholarship_type || '').slice(0,80), name: String(row.name || '').slice(0,160), availability_status: ['available','not_available','unknown'].includes(row.availability_status)?row.availability_status:'unknown', verification_status: 'verified', verified_at: safeVerifiedAt(row.verified_at), eligibility_conditions: Array.isArray(conditions) ? strings(conditions).map(value=>value.slice(0,200)) : [], discount: discountVerified ? { type: row.tuition_discount_type, value: discountValue, currency: row.tuition_discount_currency ? String(row.tuition_discount_currency).toUpperCase() : null, fee_period: String(row.tuition_discount_period), unconditional: Array.isArray(conditions) && conditions.length === 0 } : null };
}
function safeIndicator(row) {
  const value=parseJson(row.value_json,{}); const clean={};
  const year=Number(row.indicator_year);
  if(!row.indicator_code||!row.source_name||!row.methodology||!Number.isInteger(year)||year<1900||year>2200)return null;
  if (typeof value.value==='number'&&Number.isFinite(value.value)||typeof value.value==='string') clean.value=value.value;
  if (typeof value.unit==='string') clean.unit=value.unit.slice(0,40);
  if (typeof value.scale==='string') clean.scale=value.scale.slice(0,80);
  return { indicator_code:String(row.indicator_code||'').slice(0,80), value:clean, source_name:String(row.source_name||'').slice(0,160), source_url:/^https:\/\//i.test(row.source_url||'')?row.source_url:null, methodology:String(row.methodology||'').slice(0,500), year, verified_at: safeVerifiedAt(row.verified_at) };
}
function safeRanking(row) {
  const rank=Number(row.rank_value),year=Number(row.ranking_year);
  if(!row.ranking_source||!row.ranking_scope||!row.methodology||!Number.isInteger(rank)||rank<1||!Number.isInteger(year)||year<1900||year>2200)return null;
  return { source:String(row.ranking_source).slice(0,160), rank, scope:String(row.ranking_scope).slice(0,160), methodology:String(row.methodology).slice(0,500), year, source_url:/^https:\/\//i.test(row.source_url||'')?row.source_url:null, verified_at: safeVerifiedAt(row.verified_at) };
}
export function discountedTuition(tuition, scholarships) {
  if (!tuition || tuition.presence_status !== 'specified' || !Number.isFinite(Number(tuition.amount))) return null;
  const base = Number(tuition.amount); const currency = String(tuition.currency || '').toUpperCase(); const period = String(tuition.fee_period || '');
  const candidates = [];
  for (const scholarship of scholarships || []) {
    const discount = scholarship.discount;
    if (scholarship.availability_status !== 'available' || !discount || !discount.unconditional || !['amount','percentage','full_waiver'].includes(discount.type)) continue;
    if (String(discount.fee_period || '') !== period) continue;
    if (discount.type === 'amount' && String(discount.currency || '').toUpperCase() !== currency) continue;
    const value = Number(discount.value);
    if (discount.type !== 'full_waiver' && (!Number.isFinite(value) || value < 0 || discount.type === 'percentage' && value > 100)) continue;
    const amount = discount.type === 'full_waiver' ? base : discount.type === 'percentage' ? base * value / 100 : value;
    if (!Number.isFinite(amount) || amount < 0 || amount > base) continue;
    candidates.push({ amount: base - amount, currency, fee_period: period, scholarship_name: scholarship.name });
  }
  return candidates.sort((a,b)=>a.amount-b.amount)[0] || null;
}
export function evaluateEligibility(candidate, requirements) {
  const checks=[]; const seen=new Set();
  for (const requirement of requirements || []) {
    seen.add(requirement.requirement_type);
    if (requirement.presence_status === 'unknown') { checks.push({requirement_type:requirement.requirement_type,status:'unknown',reason:'requirement_unknown'}); continue; }
    if (requirement.presence_status === 'not_required') { checks.push({requirement_type:requirement.requirement_type,status:'pass',reason:'not_required'}); continue; }
    const d=requirement.details||{}; let result='unknown', reason='candidate_data_missing';
    const number=(v)=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))?Number(v):null;
    const test=['ielts','toefl','duolingo','csca','language'].includes(requirement.requirement_type);
    const candidateTest=candidate?.tests?.[requirement.requirement_type] || (requirement.requirement_type==='csca'?candidate?.csca:null);
    let actual=null, minimum=null;
    if (requirement.requirement_type==='age') { actual=number(candidate?.age); if(actual!==null){ const low=number(d.minimum_age), high=number(d.maximum_age); result=(low!==null&&actual<low)||(high!==null&&actual>high)?'fail':'pass';reason=result==='fail'?'age_outside_range':'age_within_range';if(low===null&&high===null){result='unknown';reason='requirement_details_incomplete';} } }
    else if (requirement.requirement_type==='hsk') { actual=number(candidate?.hsk_level); minimum=number(d.minimum_level); if(actual!==null&&minimum!==null){ if(d.test_version&&candidate?.hsk_test_version!==d.test_version){result='unknown';reason='test_version_mismatch';}else{result=actual>=minimum?'pass':'fail';reason=result==='pass'?'minimum_met':'minimum_not_met';} }else if(actual!==null){reason='requirement_details_incomplete';} }
    else if (test) { actual=number(candidateTest?.score); minimum=number(d.minimum_score); const versionMismatch=d.test_version&&candidateTest?.test_version!==d.test_version; const missingSubject=requirement.requirement_type==='csca'&&Array.isArray(d.subjects)&&d.subjects.some(subject=>!strings(candidateTest?.subjects).includes(subject)); if(candidateTest&&versionMismatch){result='unknown';reason='test_version_mismatch';}else if(candidateTest&&missingSubject){result='fail';reason='required_subject_missing';}else if(actual!==null&&minimum!==null){result=actual>=minimum?'pass':'fail';reason=result==='pass'?'minimum_met':'minimum_not_met';}else if(candidateTest&&requirement.requirement_type==='csca'&&Array.isArray(d.subjects)&&d.subjects.length){result='pass';reason='requirements_met';}else if(candidateTest&&actual!==null){reason='requirement_details_incomplete';} }
    else if (requirement.requirement_type==='gpa') { actual=number(candidate?.gpa);minimum=number(d.minimum_score);const scale=d.grading_scale||{};if(actual!==null&&minimum!==null){const scaleMin=number(scale.min),scaleMax=number(scale.max),candidateMin=number(candidate?.gpa_scale_min),candidateMax=number(candidate?.gpa_scale_max);const same=scale.id?Boolean(candidate?.gpa_scale_id&&scale.id===candidate.gpa_scale_id):scaleMin!==null&&scaleMax!==null&&candidateMin===scaleMin&&candidateMax===scaleMax;if(!same){result='unknown';reason='grading_scale_mismatch';}else{result=actual>=minimum?'pass':'fail';reason=result==='pass'?'minimum_met':'minimum_not_met';}}else if(actual!==null){reason='requirement_details_incomplete';} }
    else if (requirement.requirement_type==='documents' && Array.isArray(d.required_documents)) { const provided=strings(candidate?.documents);if(!provided.length){result='unknown';reason='candidate_data_missing';}else if(d.required_documents.some(item=>!provided.includes(item))){result='fail';reason='required_document_missing';}else{result='pass';reason='requirements_met';} }
    checks.push({requirement_type:requirement.requirement_type,status:result,reason});
  }
  for (const type of ['hsk','csca','ielts','toefl','duolingo','gpa','age','language','documents']) if (!seen.has(type)) checks.push({requirement_type:type,status:'unknown',reason:'requirement_not_recorded'});
  const status=checks.some(check=>check.status==='fail')?'ineligible':checks.length&&checks.every(check=>check.status==='pass')?'eligible':'unknown';
  return {status, checks, admission_probability:null};
}
function cleanProgram(program) {
  if (!program || typeof program !== 'object' || Array.isArray(program)) return null;
  const category = String(program.catalog_type || '').toLowerCase();
  const fields = Array.isArray(program.academic_fields) ? program.academic_fields.map(field => {
    if (typeof field === 'string') return { code: '', labels: { en: field.slice(0, 160) } };
    if (!field || typeof field !== 'object') return null;
    return { code: String(field.code || '').slice(0, 80), labels: safeLabels(field.labels || field.labels_json) };
  }).filter(Boolean) : [];
  return {
    soy_program_code: String(program.soy_program_code || '').slice(0, 80),
    offer_status: ['Draft','Available','Closed','Archived'].includes(program.offer_status) ? program.offer_status : 'Available',
    name: publicLocalizedNames(program),
    catalog_type: CATALOG_TYPES.has(category) ? category : null,
    degree_level: String(program.degree_level || '').slice(0, 80),
    majors: strings(program.majors).map(value => value.slice(0, 160)),
    academic_fields: fields,
    languages: strings(program.instruction_languages || program.languages).map(value => value.slice(0, 80)),
    duration: safeDuration(program.duration_json || program.duration)
  };
}
function fieldMatches(fields, query) {
  if (!query) return true;
  const needle = normalized(query);
  return fields.some(field => normalized(field.code) === needle || Object.values(field.labels).some(label => normalized(label).includes(needle)));
}
function durationMatches(duration, query) {
  if (!query) return true;
  if (!duration) return false;
  if (query === '5+') return duration.max_years >= 5;
  const years = Number(query);
  return Number.isFinite(years) && duration.min_years <= years && duration.max_years >= years;
}
function matches(record, filters) {
  const queryTerms=String(filters.q||'').split('|').map(normalized).filter(Boolean);
  const majors = record.program.majors;
  const universityNames = Object.values(record.university_name || {}).map(normalized);
  const programNames = Object.values(record.program.name || {}).map(normalized);
  const verifiedTuition=(record.program.fees||[]).find(fee=>fee.fee_type==='tuition'&&fee.presence_status==='specified');
  const tuition=verifiedTuition;
  const annualPrices=(record.program.fees||[]).filter(fee=>fee.fee_type==='tuition'&&fee.presence_status==='specified'&&fee.currency==='CNY').map(fee=>annualTuitionCny(Number(fee.amount),fee.fee_period)).filter(value=>value!==null);
  const annualPrice=annualPrices.length&&new Set(annualPrices).size===1?annualPrices[0]:null;
  const scholarships=record.program.scholarships||[];
  const hasScholarship=scholarships.some(item=>item.availability_status==='available');
  const statuses=(record.program.intakes||[]).map(item=>item.availability_status);
  const selectedIntakes=filterValues(filters.intake);
  const publishedIntakes=(record.program.intakes||[]).filter(item=>['open','upcoming'].includes(item.derived_status||item.availability_status));
  const requirements=record.program.requirements||[];
  const requirementFilters=['hsk','csca','ielts','toefl','duolingo','gpa','age'];
  const requirementMatches=requirementFilters.every(type=>!filters[`${type}_requirement`]||requirements.some(item=>item.requirement_type===type&&item.presence_status===filters[`${type}_requirement`])||filters[`${type}_requirement`]==='unknown'&&!requirements.some(item=>item.requirement_type===type&&['specified','not_required'].includes(item.presence_status)));
  const searchable=[record.public_id,record.city,record.province,record.country,record.program.soy_program_code,...universityNames,...programNames,...majors,...record.program.languages,...record.program.academic_fields.flatMap(field=>[field.code,...Object.values(field.labels||{})])];
  return record.program.offer_status!=='Closed' && (!queryTerms.length || queryTerms.some(term=>searchable.some(value=>normalized(value).includes(term)))) &&
    (!filters.program_ref || record.program._program_id === filters.program_ref || record.program.program_ref === filters.program_ref) &&
    (!filters.country || normalized(record.country) === normalized(filters.country)) &&
    (!filters.province || filterValues(filters.province).some(value=>normalized(record.province)===normalized(value))) &&
    (!filters.city || filterValues(filters.city).some(value=>normalized(record.city)===normalized(value))) &&
    (!filters.program_type || record.program.catalog_type === filters.program_type) &&
    fieldMatches(record.program.academic_fields, filters.academic_field) &&
    (!filters.major || filterValues(filters.major).some(value=>majors.some(major => normalized(major)===normalized(value)))) &&
    (!filters.language || filterValues(filters.language).some(value=>record.program.languages.some(language => normalized(language) === normalized(value)))) &&
    durationMatches(record.program.duration, filters.duration_years) &&
    (!filters.currency || tuition && normalized(tuition.currency)===normalized(filters.currency)) &&
    (!filters.max_tuition || tuition && tuition.amount<=Number(filters.max_tuition)) &&
    (!filters.min_annual_tuition || annualPrice!==null&&annualPrice>=Number(filters.min_annual_tuition)) &&
    (!filters.max_annual_tuition || annualPrice!==null&&annualPrice<=Number(filters.max_annual_tuition)) &&
    (!selectedIntakes.length || selectedIntakes.some(value=>publishedIntakes.some(item=>normalized(item.intake_label)===normalized(value)||normalized(item.intake_start)===normalized(value)||normalized(item.application_deadline)===normalized(value)))) &&
    (!filters.scholarship || filters.scholarship!=='available' || hasScholarship) &&
    (!filters.admission_status || statuses.includes(filters.admission_status)) && requirementMatches;
}

function normalizedRecords(rows) {
  const programs = new Map(); const universities = new Map();
  for (const row of rows) {
    const id = publicId(row, parseJson(row.university_payload_json, {}));
    if (!id) continue;
    universities.set(id, { public_id: id, university_name: publicLocalizedNames(row, 'university_'), city: row.city || '', province: row.province || '', country: row.country || '', completeness: { policy_version: 'university-completeness-v2', score: Number(row.completeness_score) || 0, visibility: 'public' } });
    const key = `${id}\u0000${row.program_id}`;
    if (!programs.has(key)) programs.set(key, { public_id: id, university_name: publicLocalizedNames(row, 'university_'), city: row.city || '', province: row.province || '', country: row.country || '', completeness: { policy_version: 'university-completeness-v2', score: Number(row.completeness_score) || 0, visibility: 'public' }, program: { _program_id: row.program_id, soy_program_code: String(row.soy_program_code || '').slice(0,80), offer_status: row.offer_status || 'Available', photo: safeProgramPhoto({ asset_path: row.photo_asset_path, image_kind: row.photo_image_kind, rights_status: row.photo_rights_status, publication_status: row.photo_publication_status }), name: publicLocalizedNames(row), catalog_type: CATALOG_TYPES.has(row.catalog_type) ? row.catalog_type : null, degree_level: row.degree_level || '', majors: [], academic_fields: [], languages: strings(parseJson(row.instruction_languages_json, [])), duration: safeDuration(row.duration_json), photo_url: /^\/api\/v1\/university-program-photos\/[A-Za-z0-9._:-]{1,160}$/.test(row.photo_url||'') ? row.photo_url : null, photo_image_kind: ['city','campus'].includes(row.photo_image_kind) ? row.photo_image_kind : null } });
    const item = programs.get(key);
    if (row.major_name && !item.program.majors.includes(row.major_name)) item.program.majors.push(row.major_name);
    if (row.field_code) {
      const field = { code: row.field_code, labels: safeLabels(row.field_labels_json) };
      if (!item.program.academic_fields.some(existing => existing.code === field.code)) item.program.academic_fields.push(field);
    }
  }
  return { universities, programs };
}

function legacyRecords(rows, skipPublicIds, codeByInternalId = new Map()) {
  const output = [];
  for (const row of rows) {
    const payload = parseJson(row.payload_json, {});
    const id = publicId(row, payload);
    if (!id || skipPublicIds.has(id) || !Array.isArray(payload.programs)) continue;
    for (const [programIndex, rawProgram] of payload.programs.entries()) {
      if (rawProgram?.status && rawProgram.status !== 'Published') continue;
      const program = cleanProgram(rawProgram);
      if (!program) continue;
      program.fees=(Array.isArray(rawProgram.fees)?rawProgram.fees:[]).filter(item=>item.verification_status==='verified').map(safeFee).filter(Boolean);
      program.requirements=(Array.isArray(rawProgram.requirements)?rawProgram.requirements:[]).filter(item=>item.verification_status==='verified').map(item=>safeRequirement(item.requirement_type,item.presence_status,item.details,item.verified_at)).filter(Boolean);
      program.scholarships=(Array.isArray(rawProgram.scholarships)?rawProgram.scholarships:[]).filter(item=>item.verification_status==='verified').map(safeScholarship);
      program.intakes=(Array.isArray(rawProgram.intakes)?rawProgram.intakes:[]).filter(item=>item.verification_status==='verified').map(safeIntake).filter(Boolean);
      program.quality_indicators=(Array.isArray(rawProgram.quality_indicators)?rawProgram.quality_indicators:[]).filter(item=>item.verification_status==='verified'&&item.source_name&&item.methodology&&item.year).map(safeIndicator);
      program.rankings=(Array.isArray(rawProgram.rankings)?rawProgram.rankings:[]).filter(item=>item.verification_status==='verified'&&item.ranking_source&&item.methodology&&item.year).map(safeRanking);
      program.tuition_after_scholarship=discountedTuition(program.fees.find(item=>item.fee_type==='tuition'),program.scholarships);
      const universityName=publicLocalizedNames(row,'university_'),payloadName=payload.name&&typeof payload.name==='object'?payload.name:{};
      const programName=rawProgram.name&&typeof rawProgram.name==='object'?rawProgram.name:{};
      for(const locale of ['en','zh','ru','tj']){universityName[locale]||=typeof payloadName[locale]==='string'?payloadName[locale].slice(0,240):null;program.name[locale]||=typeof programName[locale]==='string'?programName[locale].slice(0,240):null;}
      program.soy_program_code = codeByInternalId.get(`legacy:${row.id}:${programIndex}`) || '';
      program.offer_status = ['Draft','Available','Closed','Archived'].includes(rawProgram.offer_status) ? rawProgram.offer_status : 'Available';
      program.photo = safeProgramPhoto(rawProgram.photo);
      if (program.offer_status === 'Draft' || program.offer_status === 'Archived') continue;
      output.push({ public_id: id, university_name: universityName, city: String(row.city || payload.city || '').slice(0, 120), province: String(row.province || payload.province || '').slice(0, 120), country: String(row.country || payload.country || '').slice(0, 120), completeness: { policy_version: 'university-completeness-v2', score: Number(row.completeness_score) || 0, visibility: 'public' }, program });
    }
  }
  return output;
}

function filtersFrom(url) {
  const params = url.searchParams;
  const q = String(params.get('q') || '').trim();
  const programRef = String(params.get('program_ref') || '').trim();
  const country = String(params.get('country') || '').trim();
  const province = String(params.get('province') || '').trim();
  const city = String(params.get('city') || '').trim();
  const programType = String(params.get('program_type') || '').trim().toLowerCase();
  const academicField = String(params.get('academic_field') || '').trim();
  const major = String(params.get('major') || '').trim();
  const language = String(params.get('language') || '').trim();
  const durationYears = String(params.get('duration_years') || '').trim();
  const currency=String(params.get('currency')||'').trim().toUpperCase();
  const maxTuition=String(params.get('max_tuition')||'').trim();
  const minAnnualTuition=String(params.get('min_annual_tuition')||'').trim();
  const maxAnnualTuition=String(params.get('max_annual_tuition')||'').trim();
  const intake=String(params.get('intake')||'').trim();
  const scholarship=String(params.get('scholarship')||'').trim();
  const admissionStatus=String(params.get('admission_status')||'').trim();
  const sort=String(params.get('sort')||'').trim();
  const feePeriod=String(params.get('fee_period')||'').trim();
  const requirementFilters=Object.fromEntries(['hsk','csca','ielts','toefl','duolingo','gpa','age'].map(type=>[`${type}_requirement`,String(params.get(`${type}_requirement`)||'').trim()]));
  const cursor = Number(params.get('cursor') || 0);
  const limit = Number(params.get('limit') || 12);
  const terms=q.split('|').map(value=>value.trim()).filter(Boolean);
  const multiFilters=[province,city,major,language,intake].map(filterValues);
  if (q.length>800 || terms.length>8 || terms.some(value=>value.length>100) || [country,academicField].some(value => value.length > 100) || multiFilters.some(values=>values.length>20||values.some(value=>value.length>100)) || programRef.length>80 || Object.values(requirementFilters).some(value=>value&&!['specified','not_required','unknown'].includes(value)) || currency && !/^[A-Z]{3}$/.test(currency) || maxTuition && (!/^\d{1,10}(\.\d{1,2})?$/.test(maxTuition)||!currency) || scholarship && scholarship!=='available' || admissionStatus && !['open','closed','upcoming','unconfirmed'].includes(admissionStatus) ||
    programType && !CATALOG_TYPES.has(programType) || ['language','1+4'].includes(programType)&&Boolean(language) || durationYears && durationYears !== '5+' && !/^[1-4]$/.test(durationYears) ||
    minAnnualTuition&&!/^\d{1,10}(\.\d{1,2})?$/.test(minAnnualTuition) || maxAnnualTuition&&!/^\d{1,10}(\.\d{1,2})?$/.test(maxAnnualTuition) || minAnnualTuition&&maxAnnualTuition&&Number(minAnnualTuition)>Number(maxAnnualTuition) ||
    sort && !['','tuition_asc','quality_desc','intake_asc','eligibility','popularity','price_asc','price_desc'].includes(sort) || feePeriod.length>80 || sort==='tuition_asc'&&(!currency||!feePeriod) ||
    !Number.isSafeInteger(cursor) || cursor < 0 || !Number.isInteger(limit) || limit < 1 || limit > 50) return null;
  return { q, program_ref:programRef, country, province, city, program_type: programType, academic_field: academicField, major, language, intake, duration_years: durationYears, currency, fee_period:feePeriod, sort, max_tuition: maxTuition, min_annual_tuition:minAnnualTuition,max_annual_tuition:maxAnnualTuition, scholarship, admission_status: admissionStatus, ...requirementFilters, cursor, limit };
}

function chunks(values,size=60){const result=[];for(let i=0;i<values.length;i+=size)result.push(values.slice(i,i+size));return result;}
export function publicPopularity(count) { const value=Number(count); return Number.isSafeInteger(value)&&value>=3?value:null; }
async function sortCatalog(env, records, filters, profile = null) {
  const keyOf=row=>row.program?._program_id||`legacy:${row.public_id}:${row.program?.name||''}`;
  if(!filters.sort||filters.sort==='recommended') {
    const ids=[...new Set(records.map(row=>row.program?._program_id).filter(Boolean))],feeRows=[];
    for(const part of chunks(ids,60)){if(!part.length)continue;const marks=part.map(()=>'?').join(',');const fees=await env.DB.prepare(`SELECT program_id,amount,fee_period FROM university_program_fees WHERE program_id IN (${marks}) AND verification_status='verified' AND fee_type='tuition' AND presence_status='specified' AND currency='CNY'`).bind(...part).all();feeRows.push(...(fees.results||[]));}
    const prices=new Map();for(const record of records){const annual=feeRows.filter(item=>item.program_id===record.program?._program_id).map(item=>annualTuitionCny(Number(item.amount),item.fee_period)).filter(value=>value!==null);const unique=[...new Set(annual)];prices.set(keyOf(record),unique.length===1?unique[0]:null);}
    return [...records].sort((a,b)=>{const completeness=(Number(b.completeness?.score)||0)-(Number(a.completeness?.score)||0);if(completeness)return completeness;const av=prices.get(keyOf(a)),bv=prices.get(keyOf(b));if(av===null&&bv!==null)return 1;if(bv===null&&av!==null)return -1;if(av!==null&&bv!==null&&av!==bv)return av-bv;return String(a.public_id).localeCompare(String(b.public_id));});
  }
  if(filters.sort==='price_asc'||filters.sort==='price_desc') {
    const ids=[...new Set(records.map(row=>row.program?._program_id).filter(Boolean))],feeRows=[];
    for(const part of chunks(ids,60)){if(!part.length)continue;const marks=part.map(()=>'?').join(',');const result=await env.DB.prepare(`SELECT program_id,amount,currency,fee_period FROM university_program_fees WHERE program_id IN (${marks}) AND verification_status='verified' AND fee_type='tuition' AND presence_status='specified' AND currency='CNY'`).bind(...part).all();feeRows.push(...(result.results||[]));}
    const annualByKey=new Map();
    for(const record of records){const fees=[...(record.program?.fees||[]),...feeRows.filter(row=>row.program_id===record.program?._program_id).map(row=>({fee_type:'tuition',presence_status:'specified',amount:Number(row.amount),currency:row.currency,fee_period:row.fee_period}))].filter(fee=>fee.fee_type==='tuition'&&fee.presence_status==='specified'&&fee.currency==='CNY').map(fee=>annualTuitionCny(Number(fee.amount),fee.fee_period)).filter(value=>value!==null);const unique=[...new Set(fees)];annualByKey.set(keyOf(record),unique.length===1?unique[0]:null);}
    return [...records].sort((a,b)=>{const av=annualByKey.get(keyOf(a)),bv=annualByKey.get(keyOf(b));if(av===null&&bv!==null)return 1;if(bv===null&&av!==null)return -1;if(av===null)return String(a.public_id).localeCompare(String(b.public_id));return (filters.sort==='price_asc'?av-bv:bv-av)||String(a.public_id).localeCompare(String(b.public_id));});
  }
  if(filters.sort==='popularity') {
    const signals=new Map();
    for(const record of records){
      const publicId=record.public_id, programRef=record.program?.program_ref||record.program?._program_id||'';
      if(!publicId||!programRef)continue;
      const row=await env.DB.prepare('SELECT COUNT(DISTINCT user_id) AS count FROM university_favorites WHERE public_id=? AND program_ref=?').bind(publicId,programRef).first();
      const popularity=publicPopularity(row?.count);signals.set(keyOf(record),popularity);record._popularity=popularity;
    }
    return [...records].sort((a,b)=>{
      const av=signals.get(keyOf(a)),bv=signals.get(keyOf(b));
      if(av===null&&bv!==null)return 1;if(bv===null&&av!==null)return -1;
      return (Number(bv||0)-Number(av||0))||String(a.public_id).localeCompare(String(b.public_id));
    });
  }
  if (filters.sort === 'eligibility') {
    const ids=[...new Set(records.map(row=>row.program?._program_id).filter(Boolean))];
    const requirementRows=[],feeRows=[];
    for(const part of chunks(ids,60)){
      if(!part.length)continue;const marks=part.map(()=>'?').join(',');
      const [requirements,fees]=await env.DB.batch([
        env.DB.prepare(`SELECT r.program_id,r.requirement_type,r.presence_status,r.details_json,r.verification_status,r.verified_at FROM university_admission_requirements r JOIN university_programs p ON p.id=r.program_id JOIN admin_universities u ON u.id=p.university_id WHERE r.program_id IN (${marks}) AND u.status='Published' AND u.public_visible=1 AND p.status='Published' AND r.verification_status='verified'`).bind(...part),
        env.DB.prepare(`SELECT f.program_id,f.amount,f.currency,f.fee_period FROM university_program_fees f JOIN university_programs p ON p.id=f.program_id JOIN admin_universities u ON u.id=p.university_id WHERE f.program_id IN (${marks}) AND u.status='Published' AND u.public_visible=1 AND p.status='Published' AND f.fee_type='tuition' AND f.presence_status='specified' AND f.verification_status='verified'`).bind(...part)
      ]);
      requirementRows.push(...(requirements.results||[]));feeRows.push(...(fees.results||[]));
    }
    const reqByProgram=new Map(),feesByProgram=new Map();
    for(const row of requirementRows){if(!reqByProgram.has(row.program_id))reqByProgram.set(row.program_id,[]);const req=safeRequirement(row.requirement_type,row.presence_status,row.details_json,row.verified_at);if(req)reqByProgram.get(row.program_id).push(req);}
    for(const row of feeRows){if(!feesByProgram.has(row.program_id))feesByProgram.set(row.program_id,[]);feesByProgram.get(row.program_id).push(row);}
    const candidate=academicProfileCandidate(profile||{}),preferences=profile?.preferences||{},preferredFields=(preferences.fields||[]).map(normalized),preferredMajors=(preferences.majors||[]).map(normalized),budget=profile?.budget||null;
    const stateRank={eligible:0,unknown:1,insufficient_information:1,ineligible:2},budgetRank={within_budget:0,not_provided:1,unknown:2,incomparable:2,over_budget:3};
    for(const record of records){
      const id=record.program?._program_id||'';
      const result=evaluateEligibility(candidate,reqByProgram.get(id)||record.program?.requirements||[]);
      const fees=[...(feesByProgram.get(id)||[]),...(record.program?.fees||[]).filter(item=>item.fee_type==='tuition'&&item.presence_status==='specified')];
      const uniqueFees=[...new Map(fees.map(item=>[`${item.amount}|${item.currency}|${item.fee_period}`,item])).values()];
      let budgetStatus='not_provided';
      if(budget){if(!uniqueFees.length)budgetStatus='unknown';else if(uniqueFees.length!==1||uniqueFees[0].currency!==budget.currency||uniqueFees[0].fee_period!==budget.fee_period)budgetStatus='incomparable';else budgetStatus=Number(uniqueFees[0].amount)<=budget.amount?'within_budget':'over_budget';}
      const fields=record.program?.academic_fields||[],majors=(record.program?.majors||[]).map(normalized);
      let preferenceStatus='not_requested';
      if(preferredFields.length||preferredMajors.length){const fieldValues=fields.flatMap(field=>[field.code,...Object.values(field.labels||{})]).map(normalized).filter(Boolean),known=Boolean(fieldValues.length||majors.length),matched=preferredFields.some(value=>fieldValues.includes(value))||preferredMajors.some(value=>majors.includes(value));preferenceStatus=matched?'matched':known?'not_matched':'unknown';}
      record._personalized_match={status:result.status==='unknown'?'insufficient_information':result.status,budget_status:budgetStatus,preference_status:preferenceStatus,checks:result.checks,admission_probability:null,probability_status:'insufficient_data'};
    }
    return [...records].sort((a,b)=>{const am=a._personalized_match,bm=b._personalized_match;return stateRank[am.status]-stateRank[bm.status]||budgetRank[am.budget_status]-budgetRank[bm.budget_status]||(Number(bm.preference_status==='matched')-Number(am.preference_status==='matched'))||String(a.public_id).localeCompare(String(b.public_id))||String(a.program?.program_ref||a.program?._program_id||'').localeCompare(String(b.program?.program_ref||b.program?._program_id||''));});
  }
  const ids=[...new Set(records.map(row=>row.program?._program_id).filter(Boolean))];
  const rows=[];
  for(const part of chunks(ids,60)) {
    if(!part.length)continue;const marks=part.map(()=>'?').join(',');
    const sql=filters.sort==='tuition_asc'
      ? `SELECT program_id,amount FROM university_program_fees WHERE program_id IN (${marks}) AND verification_status='verified' AND fee_type='tuition' AND presence_status='specified' AND currency=? AND fee_period=? ORDER BY amount`
      : filters.sort==='intake_asc'
        ? `SELECT program_id,intake_start,application_deadline,availability_status,deadline_timezone,verified_at FROM university_program_intakes WHERE program_id IN (${marks}) AND verification_status='verified' ORDER BY intake_start`
        : `SELECT program_id,indicator_code,value_json,source_name,methodology,indicator_year,verified_at FROM university_quality_indicators WHERE program_id IN (${marks}) AND verification_status='verified' AND source_name<>'' AND methodology<>'' ORDER BY indicator_year DESC,indicator_code,source_name`;
    const result=await env.DB.prepare(sql).bind(...part,...(filters.sort==='tuition_asc'?[filters.currency,filters.fee_period]:[])).all();rows.push(...(result.results||[]));
  }
  const metrics=new Map();
  for(const record of records) {
    const key=keyOf(record);
    if(filters.sort==='tuition_asc') {
      const legacy=(record.program?.fees||[]).filter(f=>f.fee_type==='tuition'&&f.presence_status==='specified'&&f.currency===filters.currency&&f.fee_period===filters.fee_period).map(f=>Number(f.amount)).filter(Number.isFinite);
      const found=rows.filter(row=>row.program_id===record.program?._program_id).map(row=>Number(row.amount)).filter(Number.isFinite);
      const all=[...legacy,...found];const distinct=[...new Set(all)];if(distinct.length===1)metrics.set(key,distinct[0]);
    } else if(filters.sort==='intake_asc') {
      const intakes=[...(record.program?.intakes||[]),...rows.filter(row=>row.program_id===record.program?._program_id).map(safeIntake).filter(Boolean)];
      const current=intakes.filter(item=>['open','upcoming'].includes(item.derived_status||item.availability_status)&&!item.expired).map(item=>item.intake_start||item.application_deadline).filter(Boolean).sort()[0];
      if(current)metrics.set(key,current);
    }
  }
  if(filters.sort==='tuition_asc'||filters.sort==='intake_asc') {
    return [...records].sort((a,b)=>{
      const av=metrics.get(keyOf(a)),bv=metrics.get(keyOf(b));
      if(av===undefined&&bv!==undefined)return 1;if(av!==undefined&&bv===undefined)return -1;
      if(av===undefined)return String(a.public_id).localeCompare(String(b.public_id));
      return (typeof av==='number'?av-bv:String(av).localeCompare(String(bv)))||String(a.public_id).localeCompare(String(b.public_id));
    });
  }
  // Quality values are compared only within identical indicator/source/method/year/scale cohorts.
  // Cohort slots remain in their original positions so incompatible methods are never ranked against each other.
  const chosen=new Map(),qualityGroups=new Map();
  for(const row of rows){const parsed=parseJson(row.value_json,{}),value=Number(parsed.value);if(!Number.isFinite(value))continue;if(!qualityGroups.has(row.program_id))qualityGroups.set(row.program_id,[]);qualityGroups.get(row.program_id).push({row,parsed,value});}
  for(const [id,items] of qualityGroups){if(items.length!==1)continue;const {row,parsed,value}=items[0],cohort=JSON.stringify([row.indicator_code,parsed.unit||'',parsed.scale||'',row.source_name,row.methodology,Number(row.indicator_year)]);chosen.set(id,{value,cohort});}
  records.forEach(record=>{const id=keyOf(record);if(chosen.has(id))return;const items=(record.program?.quality_indicators||[]).filter(indicator=>typeof indicator.value?.value==='number');if(items.length!==1)return;const item=items[0];chosen.set(id,{value:item.value.value,cohort:JSON.stringify([item.indicator_code,item.value.unit||'',item.value.scale||'',item.source_name,item.methodology,item.year])});});
  const slots=new Map();records.forEach((record,index)=>{const item=chosen.get(keyOf(record));if(item){if(!slots.has(item.cohort))slots.set(item.cohort,[]);slots.get(item.cohort).push(index);}});
  const sorted=[...records];
  for(const [cohort,positions] of slots){const candidates=positions.map(index=>sorted[index]).sort((a,b)=>chosen.get(keyOf(b)).value-chosen.get(keyOf(a)).value);positions.forEach((position,index)=>{sorted[position]=candidates[index];});}
  return sorted;
}
async function enrichProgramDetails(env,records){
  const ids=[...new Set(records.map(record=>record.program._program_id).filter(Boolean))];
  for(const record of records){record.program.fees||=[];record.program.requirements||=[];record.program.scholarships||=[];record.program.intakes||=[];record.program.quality_indicators||=[];record.program.rankings||=[];}
  for(const part of chunks(ids)){
    if(!part.length) continue; const marks=part.map(()=>'?').join(',');
    const visible=`u.status='Published' AND u.public_visible=1 AND p.status='Published' AND p.id IN (${marks})`;
    const [fees,expenses,requirements,scholarships,intakes,quality,rankings]=await env.DB.batch([
      env.DB.prepare(`SELECT f.program_id,f.fee_type,f.presence_status,f.amount,f.currency,f.fee_period,f.conditions_json,f.verified_at FROM university_program_fees f JOIN university_programs p ON p.id=f.program_id JOIN admin_universities u ON u.id=p.university_id WHERE ${visible} AND f.verification_status='verified' ORDER BY f.fee_type`).bind(...part),
      env.DB.prepare(`SELECT e.program_id,e.expense_type AS fee_type,e.cost_class,e.presence_status,e.amount,e.currency,e.fee_period,e.conditions_json,e.updated_at AS verified_at FROM university_program_expenses e JOIN university_programs p ON p.id=e.program_id JOIN admin_universities u ON u.id=p.university_id WHERE ${visible} AND e.verification_status='verified' ORDER BY e.expense_type`).bind(...part),
      env.DB.prepare(`SELECT r.program_id,r.requirement_type,r.presence_status,r.details_json,r.verified_at FROM university_admission_requirements r JOIN university_programs p ON p.id=r.program_id JOIN admin_universities u ON u.id=p.university_id WHERE ${visible} AND r.verification_status='verified' ORDER BY r.requirement_type`).bind(...part),
      env.DB.prepare(`SELECT s.program_id,s.scholarship_type,s.name,s.availability_status,s.verification_status,s.tuition_discount_type,s.tuition_discount_value,s.tuition_discount_currency,s.tuition_discount_period,s.discount_conditions_verified,s.eligibility_conditions_json,s.verified_at FROM university_scholarships s JOIN university_programs p ON p.id=s.program_id JOIN admin_universities u ON u.id=p.university_id WHERE ${visible} AND s.verification_status='verified' ORDER BY s.name`).bind(...part),
      env.DB.prepare(`SELECT i.program_id,i.intake_label,i.intake_start,i.application_deadline,i.availability_status,i.deadline_timezone,i.verified_at FROM university_program_intakes i JOIN university_programs p ON p.id=i.program_id JOIN admin_universities u ON u.id=p.university_id WHERE ${visible} AND i.verification_status='verified' ORDER BY i.intake_start`).bind(...part),
      env.DB.prepare(`SELECT q.program_id,q.indicator_code,q.value_json,q.source_name,q.source_url,q.methodology,q.indicator_year,q.verified_at FROM university_quality_indicators q JOIN university_programs p ON p.id=q.program_id JOIN admin_universities u ON u.id=p.university_id WHERE ${visible} AND q.verification_status='verified' AND q.source_name<>'' AND q.methodology<>'' ORDER BY q.indicator_year DESC`).bind(...part),
      env.DB.prepare(`SELECT r.program_id,r.ranking_source,r.rank_value,r.ranking_scope,r.methodology,r.ranking_year,r.source_url,r.verified_at FROM university_rankings r JOIN university_programs p ON p.id=r.program_id JOIN admin_universities u ON u.id=p.university_id WHERE ${visible} AND r.verification_status='verified' AND r.ranking_source<>'' AND r.methodology<>'' ORDER BY r.ranking_year DESC`).bind(...part)
    ]);
    const byId=new Map(records.map(record=>[record.program._program_id,record.program]));
    for(const row of fees.results||[]){const item=safeFee(row);if(item)byId.get(row.program_id)?.fees.push(item);}
    for(const row of expenses.results||[]){const item=safeFee(row);if(item)byId.get(row.program_id)?.fees.push(item);}
    for(const row of requirements.results||[]){const item=safeRequirement(row.requirement_type,row.presence_status,row.details_json,row.verified_at);if(item)byId.get(row.program_id)?.requirements.push(item);}
    for(const row of scholarships.results||[])byId.get(row.program_id)?.scholarships.push(safeScholarship(row));
    for(const row of intakes.results||[]){const item=safeIntake(row);if(item)byId.get(row.program_id)?.intakes.push(item);}
    for(const row of quality.results||[])byId.get(row.program_id)?.quality_indicators.push(safeIndicator(row));
    for(const row of rankings.results||[])byId.get(row.program_id)?.rankings.push(safeRanking(row));
  }
  for(const record of records)record.program.tuition_after_scholarship=discountedTuition(record.program.fees.find(item=>item.fee_type==='tuition'),record.program.scholarships);
}

async function enrichAdmissionOutcomes(env, records) {
  const rows=[];
  for(const part of chunks(records.map(record=>({public_id:record.public_id,program_ref:record.program?.program_ref||record.program?._program_id||''})),40)){
    if(!part.length)continue;
    const clause=part.map(()=>'(public_id=? AND program_ref=?)').join(' OR ');
    const result=await env.DB.prepare(`SELECT public_id,program_ref,intake_year,applicant_count,admitted_count,verified_at FROM university_admission_statistics WHERE verification_status='verified' AND public_visible=1 AND applicant_count>=10 AND (${clause}) ORDER BY intake_year DESC`).bind(...part.flatMap(item=>[item.public_id,item.program_ref])).all();
    rows.push(...(result.results||[]));
  }
  const map=new Map();
  for(const row of rows){const key=`${row.public_id}\0${row.program_ref}`;if(!map.has(key))map.set(key,[]);map.get(key).push({intake_year:Number(row.intake_year),applicant_count:Number(row.applicant_count),admitted_count:Number(row.admitted_count),historical_rate:Number((100*row.admitted_count/row.applicant_count).toFixed(1)),verified:true,verified_at:safeVerifiedAt(row.verified_at)});}
  for(const record of records){const key=`${record.public_id}\0${record.program?.program_ref||record.program?._program_id||''}`;record.admission_outcomes=map.get(key)||[];record.admission_outcomes_status=record.admission_outcomes.length?'verified_historical_data':'insufficient_data';}
}

export async function handlePublicUniversities(env, url, academicProfile = null) {
  const filters = filtersFrom(url);
  if (!filters) return Response.json({ error: 'invalid_filters' }, { status: 422, headers: { 'cache-control': 'no-store' } });
  const dynamicClauses=[];const dynamicValues=[];
  if(filters.max_tuition||filters.currency&&filters.sort!=='tuition_asc'){
    let condition="f.program_id=p.id AND f.fee_type='tuition' AND f.presence_status='specified' AND f.verification_status='verified'";
    if(filters.currency){condition+=' AND f.currency=?';dynamicValues.push(filters.currency);}
    if(filters.max_tuition){condition+=' AND f.amount<=?';dynamicValues.push(Number(filters.max_tuition));}
    dynamicClauses.push(`EXISTS(SELECT 1 FROM university_program_fees f WHERE ${condition})`);
  }
  if(filters.min_annual_tuition||filters.max_annual_tuition){
    const annual="(f.amount*CASE lower(f.fee_period) WHEN 'year' THEN 1 WHEN 'annual' THEN 1 WHEN 'per_year' THEN 1 WHEN 'academic_year' THEN 1 WHEN 'semester' THEN 2 WHEN 'per_semester' THEN 2 WHEN 'term' THEN 2 WHEN 'month' THEN 12 WHEN 'monthly' THEN 12 WHEN 'per_month' THEN 12 ELSE NULL END)";
    let condition=`f.program_id=p.id AND f.fee_type='tuition' AND f.presence_status='specified' AND f.verification_status='verified' AND f.currency='CNY' AND ${annual} IS NOT NULL`;
    if(filters.min_annual_tuition){condition+=` AND ${annual}>=?`;dynamicValues.push(Number(filters.min_annual_tuition));}
    if(filters.max_annual_tuition){condition+=` AND ${annual}<=?`;dynamicValues.push(Number(filters.max_annual_tuition));}
    dynamicClauses.push(`EXISTS(SELECT 1 FROM university_program_fees f WHERE ${condition})`);
  }
  if(filters.scholarship==='available')dynamicClauses.push("EXISTS(SELECT 1 FROM university_scholarships s WHERE s.program_id=p.id AND s.verification_status='verified' AND s.availability_status='available')");
  if(filters.admission_status){dynamicClauses.push("EXISTS(SELECT 1 FROM university_program_intakes i WHERE i.program_id=p.id AND i.verification_status='verified' AND i.availability_status=?)");dynamicValues.push(filters.admission_status);}
  if(filters.intake){const intakes=filterValues(filters.intake);const match=intakes.map(()=>`(i.intake_label=? COLLATE NOCASE OR i.intake_start=? OR i.application_deadline=?)`).join(' OR ');dynamicClauses.push(`EXISTS(SELECT 1 FROM university_program_intakes i WHERE i.program_id=p.id AND i.verification_status='verified' AND i.availability_status IN ('open','upcoming') AND (${match}))`);for(const value of intakes)dynamicValues.push(value,value,value);}
  for(const type of ['hsk','csca','ielts','toefl','duolingo','gpa','age']){
    const status=filters[`${type}_requirement`];if(!status)continue;
    if(status==='unknown')dynamicClauses.push("NOT EXISTS(SELECT 1 FROM university_admission_requirements r WHERE r.program_id=p.id AND r.requirement_type=? AND r.verification_status='verified' AND r.presence_status IN ('specified','not_required'))");
    else {dynamicClauses.push("EXISTS(SELECT 1 FROM university_admission_requirements r WHERE r.program_id=p.id AND r.requirement_type=? AND r.verification_status='verified' AND r.presence_status=?)");dynamicValues.push(type,status);continue;}
    dynamicValues.push(type);
  }
  const detailsWhere=dynamicClauses.length?` AND ${dynamicClauses.join(' AND ')}`:'';
    const [base, structured] = await env.DB.batch([
    env.DB.prepare("SELECT u.id,u.public_id,u.name_en AS university_name_en,u.name_zh AS university_name_zh,u.name_ru AS university_name_ru,u.name_tj AS university_name_tj,u.city,u.province,u.country,u.payload_json,c.score AS completeness_score,EXISTS(SELECT 1 FROM university_programs p WHERE p.university_id=u.id) AS has_structured_catalog FROM admin_universities u JOIN university_completeness_score_cache c ON c.id=u.id WHERE u.status='Published' AND u.public_visible=1 AND c.identity_status='verified' AND c.eligible_public=1 ORDER BY u.updated_at DESC"),
    env.DB.prepare(`SELECT u.public_id,u.name_en AS university_name_en,u.name_zh AS university_name_zh,u.name_ru AS university_name_ru,u.name_tj AS university_name_tj,u.payload_json AS university_payload_json,u.city,u.province,u.country,c.score AS completeness_score,p.id AS program_id,cr.soy_program_code,p.offer_status,p.name_en,p.name_zh,p.name_ru,p.name_tj,COALESCE(pct.catalog_type,p.catalog_type) AS catalog_type,p.degree_level,p.instruction_languages_json,p.duration_json,m.name AS major_name,f.field_code,f.labels_json AS field_labels_json,
      (SELECT CASE WHEN ph.publication_status='Published' AND ph.rights_status='founder_confirmed' AND ph.published=1 AND ph.verified_by_founder=1 AND ph.rights_confirmed=1 AND ph.asset_sha256 IS NOT NULL THEN '/api/v1/university-program-photos/'||p.id ELSE NULL END FROM university_program_photos ph WHERE ph.program_id=p.id ORDER BY ph.created_at,ph.id LIMIT 1) AS photo_url,
      (SELECT ph.image_kind FROM university_program_photos ph WHERE ph.program_id=p.id AND ph.publication_status='Published' AND ph.rights_status='founder_confirmed' AND ph.published=1 AND ph.verified_by_founder=1 AND ph.rights_confirmed=1 AND ph.asset_sha256 IS NOT NULL ORDER BY ph.created_at,ph.id LIMIT 1) AS photo_image_kind
      FROM admin_universities u JOIN university_programs p ON p.university_id=u.id
      LEFT JOIN university_program_catalog_types pct ON pct.program_id=p.id
      JOIN university_program_code_registry cr ON cr.internal_program_id=p.id
      LEFT JOIN university_program_majors m ON m.program_id=p.id
      LEFT JOIN university_major_academic_fields mf ON mf.major_id=m.id
      LEFT JOIN university_academic_fields f ON f.id=mf.field_id
      JOIN university_completeness_score_cache c ON c.id=u.id
      WHERE u.status='Published' AND u.public_visible=1 AND c.identity_status='verified' AND c.eligible_public=1 AND p.status='Published' AND p.offer_status IN ('Available','Closed') AND COALESCE(u.public_id,json_extract(u.payload_json,'$.public_id')) IS NOT NULL${detailsWhere}
      ORDER BY u.public_id,p.name`).bind(...dynamicValues)
  ]);
  const structuredData = normalizedRecords(structured.results || []);
  const rows = base.results || [];
  const publishedIds = new Set(rows.filter(row=>row.has_structured_catalog).map(row=>publicId(row,parseJson(row.payload_json,{}))).filter(Boolean));
  // Structured programmes already carry their code. Look up only legacy rows
  // actually being projected, rather than reading the entire code registry.
  const legacyKeys = [];
  for (const row of rows) {
    const payload = parseJson(row.payload_json, {});
    if (publishedIds.has(publicId(row, payload)) || !Array.isArray(payload.programs)) continue;
    for (const [index] of payload.programs.entries()) legacyKeys.push(`legacy:${row.id}:${index}`);
  }
  const codeByInternalId = new Map();
  for (const part of chunks(legacyKeys, 60)) {
    if (!part.length) continue;
    const result = await env.DB.prepare(`SELECT internal_program_id,soy_program_code FROM university_program_code_registry WHERE internal_program_id IN (${part.map(() => '?').join(',')})`).bind(...part).all();
    for (const row of result.results || []) codeByInternalId.set(row.internal_program_id, row.soy_program_code);
  }
  const legacy = legacyRecords(rows, publishedIds, codeByInternalId);
  const normalized = [...structuredData.programs.values()];
  const withoutDetailFilters={...filters,currency:'',max_tuition:'',min_annual_tuition:'',max_annual_tuition:'',intake:'',scholarship:'',admission_status:'',...Object.fromEntries(['hsk','csca','ielts','toefl','duolingo','gpa','age'].map(type=>[`${type}_requirement`,'']))};
  const legacyFilters=filters.sort==='tuition_asc'&&!filters.max_tuition?{...filters,currency:''}:filters;
  let eligible = [...normalized.filter(record=>matches(record,withoutDetailFilters)),...legacy.filter(record=>matches(record,legacyFilters))];
  eligible=await sortCatalog(env,eligible,filters,academicProfile);
  const facetUnique=values=>[...new Set(values.map(value=>String(value||'').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
  const facetRecords=[...normalized,...legacy].filter(record=>record.program?.offer_status==='Available');
  const eligibleIds=[...new Set(facetRecords.map(record=>record.program?._program_id).filter(Boolean))],intakeRows=[];
  for(const part of chunks(eligibleIds,60)){if(!part.length)continue;const marks=part.map(()=>'?').join(',');const result=await env.DB.prepare(`SELECT DISTINCT i.intake_label,i.intake_start FROM university_program_intakes i JOIN university_programs p ON p.id=i.program_id JOIN admin_universities u ON u.id=p.university_id WHERE i.program_id IN (${marks}) AND i.verification_status='verified' AND i.availability_status IN ('open','upcoming') AND u.status='Published' AND u.public_visible=1 AND p.status='Published' AND p.offer_status='Available'`).bind(...part).all();intakeRows.push(...(result.results||[]));}
  const annualTuitionValues=[],annualComparableValues=[];
  for(const part of chunks(eligibleIds,60)){
    if(!part.length)continue;
    const marks=part.map(()=>'?').join(',');
    const result=await env.DB.prepare(`SELECT amount,fee_period FROM university_program_fees
      WHERE program_id IN (${marks}) AND fee_type='tuition' AND presence_status='specified'
        AND verification_status='verified' AND currency='CNY'`).bind(...part).all();
    for(const row of result.results||[]){const annual=annualTuitionCny(Number(row.amount),row.fee_period);if(annual!==null){annualComparableValues.push(annual);if(supplierAnnualFactor(row.fee_period)===1)annualTuitionValues.push(annual);}}
  }
  for(const record of facetRecords){
    if(record.program?._program_id)continue;
    for(const fee of record.program?.fees||[]){
      if(fee.fee_type!=='tuition'||fee.presence_status!=='specified'||fee.currency!=='CNY')continue;
      const annual=annualTuitionCny(Number(fee.amount),fee.fee_period);
      if(annual!==null){annualComparableValues.push(annual);if(supplierAnnualFactor(fee.fee_period)===1)annualTuitionValues.push(annual);}
    }
  }
  const facets={provinces:facetUnique(facetRecords.map(record=>record.province)),cities:facetUnique(facetRecords.map(record=>record.city)),program_types:facetUnique(facetRecords.map(record=>record.program?.catalog_type).filter(type=>CATALOG_TYPES.has(type))),majors:facetUnique(facetRecords.filter(record=>['bachelor','master','phd','1+4'].includes(record.program?.catalog_type)).flatMap(record=>record.program?.majors||[])),languages:facetUnique(facetRecords.filter(record=>['bachelor','master','phd'].includes(record.program?.catalog_type)).flatMap(record=>record.program?.languages||[])),intakes:facetUnique([...intakeRows.flatMap(row=>[row.intake_label,row.intake_start]),...facetRecords.flatMap(record=>(record.program?.intakes||[]).filter(item=>['open','upcoming'].includes(item.derived_status||item.availability_status)).flatMap(item=>[item.intake_label,item.intake_start]))]),annual_tuition_cny:{min:annualTuitionValues.length?Math.min(...annualTuitionValues):null,max:annualTuitionValues.length?Math.max(...annualTuitionValues):null},annual_comparable_cny:{min:annualComparableValues.length?Math.min(...annualComparableValues):null,max:annualComparableValues.length?Math.max(...annualComparableValues):null}};
  const total = eligible.length;
  const page = eligible.slice(filters.cursor, filters.cursor + filters.limit);
  await enrichProgramDetails(env,page);
  const records=page.map(record=>{const { _program_id, ...program }=record.program;const { _personalized_match, _popularity, ...safeRecord }=record;const verified=[...(program.fees||[]),...(program.requirements||[]),...(program.scholarships||[]),...(program.intakes||[]),...(program.quality_indicators||[]),...(program.rankings||[])].map(item=>item.verified_at).filter(Boolean).sort((a,b)=>Date.parse(b)-Date.parse(a));return {...safeRecord,...(_popularity!==null&&_popularity!==undefined?{popularity_score:_popularity}:{}),last_verified_at:verified[0]||null,personalized_match:_personalized_match||null,program:{...program,program_ref:_program_id||null}};});
  await enrichAdmissionOutcomes(env,records);
  return Response.json({ records, total, facets, cursor: filters.cursor, limit: filters.limit, next_cursor: filters.cursor + page.length < total ? filters.cursor + page.length : null, ...(filters.sort==='eligibility'?{recommendation_notice:academicProfile?'profile_match_not_admission_probability':'academic_profile_not_saved'}:{}) }, { headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
}

export async function handleUniversityEligibility(env, data) {
  if(!data||typeof data!=='object'||typeof data.public_id!=='string'||typeof data.program_ref!=='string'||!PUBLIC_ID.test(data.public_id)||data.program_ref.length>80)return Response.json({error:'invalid_candidate'}, {status:422,headers:{'cache-control':'no-store'}});
  const found=await env.DB.prepare(`SELECT r.requirement_type,r.presence_status,r.details_json,r.verification_status
    FROM university_programs p JOIN admin_universities u ON u.id=p.university_id
    LEFT JOIN university_admission_requirements r ON r.program_id=p.id
    WHERE u.public_id=? AND u.status='Published' AND u.public_visible=1 AND p.id=? AND p.status='Published'`).bind(data.public_id,data.program_ref).all();
  if(!found.results?.length)return Response.json({error:'program_not_found'}, {status:404,headers:{'cache-control':'no-store'}});
  const requirements=found.results.filter(row=>row.requirement_type&&row.verification_status==='verified').map(row=>safeRequirement(row.requirement_type,row.presence_status,row.details_json)).filter(Boolean);
  const candidate=data.candidate&&typeof data.candidate==='object'?data.candidate:{};
  const tests={};
  for(const type of ['csca','ielts','toefl','duolingo','language'])if(candidate.tests?.[type]&&typeof candidate.tests[type]==='object')tests[type]={score:Number(candidate.tests[type].score),test_version:String(candidate.tests[type].test_version||'').slice(0,80),subjects:strings(candidate.tests[type].subjects).slice(0,20)};
  const numeric=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))?Number(value):null;
  const clean={age:numeric(candidate.age),hsk_level:numeric(candidate.hsk_level),hsk_test_version:String(candidate.hsk_test_version||'').slice(0,80),gpa:numeric(candidate.gpa),gpa_scale_id:String(candidate.gpa_scale_id||'').slice(0,80),gpa_scale_min:numeric(candidate.gpa_scale_min),gpa_scale_max:numeric(candidate.gpa_scale_max),tests,documents:strings(candidate.documents).slice(0,50)};
  return Response.json({result:evaluateEligibility(clean,requirements)}, {headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff'}});
}

function cleanCandidate(candidate) {
  const tests={};
  for(const type of ['csca','ielts','toefl','duolingo','language'])if(candidate?.tests?.[type]&&typeof candidate.tests[type]==='object')tests[type]={score:Number(candidate.tests[type].score),test_version:String(candidate.tests[type].test_version||'').slice(0,80),subjects:strings(candidate.tests[type].subjects).slice(0,20)};
  const numeric=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))?Number(value):null;
  return {age:numeric(candidate?.age),hsk_level:numeric(candidate?.hsk_level),hsk_test_version:String(candidate?.hsk_test_version||'').slice(0,80),gpa:numeric(candidate?.gpa),gpa_scale_id:String(candidate?.gpa_scale_id||'').slice(0,80),gpa_scale_min:numeric(candidate?.gpa_scale_min),gpa_scale_max:numeric(candidate?.gpa_scale_max),tests,documents:strings(candidate?.documents).slice(0,50)};
}

export async function handleUniversityEligibilityOrder(env,data) {
  if(!data||!Array.isArray(data.items)||data.items.length<1||data.items.length>50)return Response.json({error:'invalid_items'},{status:422,headers:{'cache-control':'no-store'}});
  const items=[];const seen=new Set();
  for(const item of data.items){if(!item||typeof item.public_id!=='string'||typeof item.program_ref!=='string'||!PUBLIC_ID.test(item.public_id)||item.program_ref.length>80)return Response.json({error:'invalid_items'},{status:422,headers:{'cache-control':'no-store'}});const key=`${item.public_id}\0${item.program_ref}`;if(!seen.has(key)){seen.add(key);items.push({public_id:item.public_id,program_ref:item.program_ref,key});}}
  const predicates=items.map(()=>'(u.public_id=? AND p.id=?)').join(' OR ');
  const values=items.flatMap(item=>[item.public_id,item.program_ref]);
  const result=await env.DB.prepare(`SELECT p.id AS program_ref,u.public_id,r.requirement_type,r.presence_status,r.details_json,r.verification_status
    FROM university_programs p JOIN admin_universities u ON u.id=p.university_id
    LEFT JOIN university_admission_requirements r ON r.program_id=p.id
    WHERE u.status='Published' AND u.public_visible=1 AND p.status='Published' AND (${predicates})`).bind(...values).all();
  const rowsByKey=new Map();
  for(const row of result.results||[]){const key=`${row.public_id}\0${row.program_ref}`;if(!rowsByKey.has(key))rowsByKey.set(key,[]);if(row.requirement_type&&row.verification_status==='verified'){const req=safeRequirement(row.requirement_type,row.presence_status,row.details_json,row.verified_at);if(req)rowsByKey.get(key).push(req);}}
  const candidate=cleanCandidate(data.candidate);
  const ranked=items.filter(item=>rowsByKey.has(item.key)).map(item=>({public_id:item.public_id,program_ref:item.program_ref,...evaluateEligibility(candidate,rowsByKey.get(item.key))}));
  const order={eligible:0,unknown:1,ineligible:2};ranked.sort((a,b)=>order[a.status]-order[b.status]||a.public_id.localeCompare(b.public_id));
  return Response.json({items:ranked},{headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff'} });
}

export async function handleUniversityProgramPhoto(env, pathname) {
  const match = pathname.match(/^\/api\/v1\/university-program-photos\/([A-Za-z0-9._:-]{1,160})$/);
  if (!match) return null;
  const row = await env.DB.prepare(`SELECT a.bytes FROM university_program_photo_assets a
    JOIN university_program_photos ph ON ph.asset_sha256=a.sha256
    JOIN university_programs p ON p.id=ph.program_id
    JOIN admin_universities u ON u.id=p.university_id
    WHERE p.id=? AND u.status='Published' AND u.public_visible=1
      AND p.status='Published' AND p.offer_status='Available'
      AND ph.publication_status='Published' AND ph.rights_status='founder_confirmed'
      AND ph.published=1 AND ph.verified_by_founder=1 AND ph.rights_confirmed=1`).bind(match[1]).first();
  return row
    ? new Response(row.bytes, { headers: { 'content-type': 'image/webp', 'cache-control': 'public, max-age=3600, immutable', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" } })
    : new Response(null, { status: 404, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}
