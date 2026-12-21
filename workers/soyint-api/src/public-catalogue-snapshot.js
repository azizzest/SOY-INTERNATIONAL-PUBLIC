const SQL = "-- Read-only public projection. Run once against the production D1 database;\n-- feed the JSON result to export-public-university-snapshot.mjs.\nWITH eligible_universities AS (\n  SELECT u.id,COALESCE(u.public_id,json_extract(u.payload_json,'$.public_id')) AS public_id,\n    u.name_en,u.name_zh,u.name_ru,u.name_tj,u.city,u.province,u.country,c.score\n  FROM admin_universities u\n  JOIN university_completeness_score_cache c ON c.id=u.id\n  WHERE u.status='Published' AND u.public_visible=1\n    AND c.identity_status='verified' AND c.eligible_public=1\n), eligible_programs AS (\n  SELECT u.public_id,u.name_en AS university_name_en,u.name_zh AS university_name_zh,\n    u.name_ru AS university_name_ru,u.name_tj AS university_name_tj,u.city,u.province,u.country,u.score,\n    p.id AS program_id,cr.soy_program_code,p.offer_status,p.name_en,p.name_zh,p.name_ru,p.name_tj,\n    COALESCE(pct.catalog_type,p.catalog_type) AS catalog_type,p.degree_level,\n    p.instruction_languages_json,p.duration_json\n  FROM eligible_universities u\n  JOIN university_programs p ON p.university_id=u.id\n  JOIN university_program_code_registry cr ON cr.internal_program_id=p.id\n  LEFT JOIN university_program_catalog_types pct ON pct.program_id=p.id\n  WHERE p.status='Published' AND p.offer_status='Available'\n), public_records AS (\n  SELECT json_object(\n    'public_id',p.public_id,'completeness',json_object('score',p.score),\n    'university_name',json_object('en',p.university_name_en,'zh',p.university_name_zh,'ru',p.university_name_ru,'tj',p.university_name_tj),\n    'city',p.city,'province',p.province,'country',p.country,\n    'program',json_object(\n      'program_ref',p.program_id,'soy_program_code',p.soy_program_code,'offer_status',p.offer_status,\n      'name',json_object('en',p.name_en,'zh',p.name_zh,'ru',p.name_ru,'tj',p.name_tj),\n      'catalog_type',p.catalog_type,'degree_level',p.degree_level,\n      'majors',json(COALESCE((SELECT json_group_array(name) FROM (\n        SELECT DISTINCT m.name AS name FROM university_program_majors m WHERE m.program_id=p.program_id ORDER BY m.name\n      )),'[]')),\n      'academic_fields',json(COALESCE((SELECT json_group_array(json(field)) FROM (\n        SELECT DISTINCT json_object('code',f.field_code,'labels',json(CASE WHEN json_valid(f.labels_json) THEN f.labels_json ELSE '{}' END)) AS field\n        FROM university_program_majors m JOIN university_major_academic_fields mf ON mf.major_id=m.id\n        JOIN university_academic_fields f ON f.id=mf.field_id WHERE m.program_id=p.program_id ORDER BY f.field_code\n      )),'[]')),\n      'languages',json(CASE WHEN json_valid(p.instruction_languages_json) THEN p.instruction_languages_json ELSE '[]' END),\n      'duration',json(CASE WHEN json_valid(p.duration_json) THEN p.duration_json ELSE 'null' END),\n      'fees',json(COALESCE((SELECT json_group_array(json(fee)) FROM (\n        SELECT json_object('fee_type',f.fee_type,'cost_class',NULL,'presence_status',f.presence_status,\n          'amount',f.amount,'currency',f.currency,'fee_period',f.fee_period,\n          'conditions',json(CASE WHEN json_valid(f.conditions_json) THEN f.conditions_json ELSE '[]' END)) AS fee\n        FROM university_program_fees f WHERE f.program_id=p.program_id AND f.verification_status='verified'\n        UNION ALL\n        SELECT json_object('fee_type',e.expense_type,'cost_class',e.cost_class,'presence_status',e.presence_status,\n          'amount',e.amount,'currency',e.currency,'fee_period',e.fee_period,\n          'conditions',json(CASE WHEN json_valid(e.conditions_json) THEN e.conditions_json ELSE '[]' END)) AS fee\n        FROM university_program_expenses e WHERE e.program_id=p.program_id AND e.verification_status='verified'\n      )),'[]')),\n      'intakes',json(COALESCE((SELECT json_group_array(json(intake)) FROM (\n        SELECT json_object('intake_label',i.intake_label,'intake_start',i.intake_start,\n          'application_deadline',i.application_deadline,'availability_status',i.availability_status) AS intake\n        FROM university_program_intakes i WHERE i.program_id=p.program_id AND i.verification_status='verified'\n      )),'[]')),\n      'requirements',json(COALESCE((SELECT json_group_array(json(requirement)) FROM (\n        SELECT json_object('requirement_type',r.requirement_type,'presence_status',r.presence_status,\n          'details',json(CASE WHEN json_valid(r.details_json) THEN r.details_json ELSE '{}' END)) AS requirement\n        FROM university_admission_requirements r WHERE r.program_id=p.program_id AND r.verification_status='verified'\n      )),'[]')),\n      'photo_url',NULL,'photo_image_kind',NULL\n    )\n  ) AS record_json,p.public_id,p.program_id\n  FROM eligible_programs p\n), ordered AS (SELECT record_json FROM public_records ORDER BY public_id,program_id), catalog AS (\n  SELECT json_object('records',json(COALESCE((SELECT json_group_array(json(record_json)) FROM ordered),'[]')),\n    'total',(SELECT COUNT(*) FROM public_records),'cursor',0,'limit',(SELECT COUNT(*) FROM public_records),\n    'next_cursor',NULL,'facets',json('{}')) AS payload\n)\nSELECT json_object('schema_version',1,'source_version','soyint-production-public-v1',\n  'as_of',strftime('%Y-%m-%dT%H:%M:%fZ','now'),'catalog',json(payload)) AS public_export\nFROM catalog;\n";

const KEY = 'public-catalogue/v1/universities.json';
const unique = xs => [...new Set(xs.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()))].sort((a,b)=>a.localeCompare(b));
export function completeSnapshot(snapshot) {
  const records = snapshot?.catalog?.records;
  if (snapshot?.schema_version !== 1 || !Array.isArray(records) || records.length !== snapshot.catalog.total || !Number.isFinite(Date.parse(snapshot.as_of))) throw Error('invalid_snapshot');
  const programs=records.map(r=>r.program);
  const fees=programs.flatMap(p=>p.fees||[]).filter(f=>f.fee_type==='tuition'&&f.presence_status==='specified'&&f.currency==='CNY'&&['year','annual','per_year','academic_year'].includes(f.fee_period)).map(f=>Number(f.amount)).filter(Number.isFinite);
  snapshot.catalog.facets={
    provinces:unique(records.map(r=>r.province)),cities:unique(records.map(r=>r.city)),
    program_types:unique(programs.map(p=>p.catalog_type)),
    majors:unique(programs.filter(p=>['bachelor','master','phd','1+4'].includes(p.catalog_type)).flatMap(p=>p.majors||[])),
    languages:unique(programs.filter(p=>['bachelor','master','phd'].includes(p.catalog_type)).flatMap(p=>p.languages||[])),
    intakes:unique(programs.flatMap(p=>(p.intakes||[]).filter(i=>['open','upcoming'].includes(i.availability_status)&&!i.expired).flatMap(i=>[i.intake_label,i.intake_start]))),
    annual_tuition_cny:{min:fees.length?Math.min(...fees):null,max:fees.length?Math.max(...fees):null}
  };
  return snapshot;
}
export async function refreshPublicCatalogue(env) {
  if (!env.DB || !env.AUDIO) throw Error('bindings_unavailable');
  const result=await env.DB.prepare(SQL).first();
  const snapshot=completeSnapshot(JSON.parse(result.public_export));
  const bytes=new TextEncoder().encode(JSON.stringify(snapshot));
  if (bytes.byteLength>4000000) throw Error('snapshot_too_large');
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const sha256=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
  await env.AUDIO.put(KEY,bytes,{sha256:digest,httpMetadata:{contentType:'application/json'},
    customMetadata:{schema:'1',sha256,as_of:snapshot.as_of}});
  // One R2 read per scheduled refresh verifies the published object without another D1 query.
  const stored=await env.AUDIO.head(KEY);
  if (!stored || stored.size!==bytes.byteLength || stored.customMetadata?.sha256!==sha256
      || stored.customMetadata?.as_of!==snapshot.as_of) throw Error('snapshot_readback_failed');
}
export async function servePublicCatalogue(env, request) {
  const cache=globalThis.caches?.default;
  const cacheKey=new Request(new URL('/api/v1/public-catalogue/v1', request.url));
  let cached;
  try { cached=cache && await cache.match(cacheKey); } catch {}
  if (cached) return cached;
  const object=await env.AUDIO.get(KEY);
  if (!object) return new Response(null,{status:503,headers:{'cache-control':'no-store'}});
  const response=new Response(object.body,{headers:{'content-type':'application/json','cache-control':'public, max-age=300','x-content-type-options':'nosniff'}});
  try { if (cache) await cache.put(cacheKey,response.clone()); } catch {}
  return response;
}
