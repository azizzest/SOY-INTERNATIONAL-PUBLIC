import { decodeUniversityCatalogV1 } from "./schema.mjs";

// A stale public projection must fall back to the live API after visibility changes.
export function decodePublicSnapshot(input, now = Date.now()) {
  if (!input || input.schema_version !== 1 || !input.catalog || input.catalog.next_cursor != null)
    throw new TypeError("Incomplete public snapshot");
  const asOf = typeof input.as_of === "string" ? Date.parse(input.as_of) : NaN;
  if (!Number.isFinite(asOf) || asOf > now + 300_000 || now - asOf > 86_400_000)
    throw new TypeError("Expired public snapshot");
  const catalog = decodeUniversityCatalogV1(input.catalog);
  if (catalog.records.length !== catalog.total || catalog.records.length !== input.catalog.records.length)
    throw new TypeError("Invalid public snapshot records");
  return {...catalog, records: catalog.records.map(record => ({...record, personalized_match: null})), recommendation_notice: null};
}


const norm = value => String(value ?? '').trim().toLocaleLowerCase();
function annualPrice(program, sourceListing = false) {
  const factors={year:1,annual:1,per_year:1,academic_year:1,semester:2,per_semester:2,term:2,month:12,monthly:12,per_month:12};
  if(sourceListing) { const p=(program.fees||[]).filter(f=>f.fee_type==='tuition'&&f.currency==='CNY'&&f.annual_tuition_cny!=null).map(f=>Number(f.annual_tuition_cny)); return p.length&&new Set(p).size===1?p[0]:null; }
  const prices=(program.fees||[]).filter(f=>f.fee_type==='tuition'&&f.presence_status==='specified'&&f.currency==='CNY')
    .map(f=>factors[norm(f.fee_period)] ? Number(f.amount)*factors[norm(f.fee_period)] : null).filter(v=>v!==null&&Number.isFinite(v));
  return prices.length && new Set(prices).size===1 ? prices[0] : null;
}
// Personalized and popularity ordering still needs the live API.
export function snapshotPage(catalog, filters) {
  if (!['recommended','price_asc','price_desc'].includes(filters.sort)) return null;
  const {cursor,limit}=filters;
  if (!Number.isSafeInteger(cursor)||cursor<0||!Number.isSafeInteger(limit)||limit<1) return null;
  const any=(selected,values)=>!selected.length||selected.some(s=>values.some(v=>norm(v)===norm(s)));
  let records=catalog.records.filter(r=>{
    const p=r.program, price=annualPrice(p,!!r.listing_kind);
    const searchable=[r.public_id,r.city,r.province,r.country,...Object.values(r.location_i18n||{}).flatMap(v=>Object.values(v)),p.soy_program_code,...Object.values(r.university_name||{}),
      ...Object.values(p.name||{}),...(p.majors||[]),...(p.languages||[]),...(p.academic_fields||[]).flatMap(f=>[f.code,...Object.values(f.labels||{})])];
    const intakes=(p.intakes||[]).filter(i=>['open','upcoming'].includes(i.derived_status||i.availability_status))
      .flatMap(i=>[i.intake_label,i.intake_start,i.application_deadline]);
    return p.offer_status!=='Closed' && (!filters.searchTerms.length||filters.searchTerms.some(t=>searchable.some(v=>norm(v).includes(norm(t)))))
      && any(filters.provinces,[r.province]) && any(filters.cities,[r.city])
      && (!filters.programType||p.catalog_type===filters.programType)
      && any(filters.majors,p.majors||[]) && any(filters.languages,p.languages||[]) && any(filters.intake,intakes)
      && (filters.minAnnualCny===null||(price!==null&&price>=filters.minAnnualCny))
      && (filters.maxAnnualCny===null||(price!==null&&price<=filters.maxAnnualCny));
  });
  if (filters.sort!=='recommended') records=[...records].sort((a,b)=>{
    const x=annualPrice(a.program,!!a.listing_kind),y=annualPrice(b.program,!!b.listing_kind);
    if(x===null&&y!==null)return 1;if(y===null&&x!==null)return -1;
    return (x!==null&&y!==null?(filters.sort==='price_asc'?x-y:y-x):0)||a.public_id.localeCompare(b.public_id);
  });
  return {...catalog,records:records.slice(cursor,cursor+limit),total:records.length,cursor,limit,
    next_cursor:cursor+limit<records.length?cursor+limit:null};
}
