import { catalogueTranslations } from './source-catalogue-translations.js';

const locales = ['en','ru','tj','zh'];
const publicText = value => Object.fromEntries(locales
  .filter(locale => typeof value?.[locale] === 'string' && value[locale].trim())
  .map(locale => [locale, value[locale]]));
const sameEnglish = (a,b) => typeof a?.en === 'string' && a.en.length > 0 && a.en === b?.en;
const merge = (current, existing) => sameEnglish(current,existing)
  ? {...publicText(existing), ...publicText(current)} : current;
const lookup = (map, key) => typeof key === 'string' && Object.hasOwn(map,key) ? map[key] : undefined;

// Translations are bound to the exact published identity, programme code and
// English text. Existing public translations take precedence over the overlay.
export async function localizeSourceRecords(records, publicRecords = []) {
  const institutions = new Map(), programs = new Map();
  for (const record of publicRecords) {
    if (!record?.public_id) continue;
    institutions.set(record.public_id, record);
    const code = record.program?.soy_program_code;
    if (code) programs.set(JSON.stringify([record.public_id, code]), record);
  }
  const digests = new Map();
  const factDigest = text => {
    if (!digests.has(text)) digests.set(text, crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
      .then(bytes=>[...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,'0')).join('')));
    return digests.get(text);
  };
  return Promise.all(records.map(async record => {
    const institution = institutions.get(record.public_id);
    const program = programs.get(JSON.stringify([record.public_id, record.program?.soy_program_code]));
    const translatedInstitution = lookup(catalogueTranslations.institutions,record.public_id);
    const candidate = lookup(catalogueTranslations.programmes,record.program?.soy_program_code);
    const translatedProgram = candidate?.id === record.public_id && sameEnglish(record.program?.name,candidate) ? candidate : null;
    const location = {};
    for (const kind of ['city','province','country']) {
      const current = record.location_i18n?.[kind], existing = institution?.location_i18n?.[kind];
      const label = lookup(catalogueTranslations.locations,record[kind]);
      const translated = label && {en:record[kind],...label};
      const value = current?.en === record[kind] ? current
        : existing?.en === record[kind] ? existing : translated;
      if (value) location[kind] = publicText(value);
    }
    const facts = new Map((program?.source_facts || []).map(f => [JSON.stringify([f.field,f.text]), f]));
    return {
      ...record,
      university_name: merge(merge(record.university_name,institution?.university_name),translatedInstitution),
      program: record.program && {...record.program, name:merge(merge(record.program.name,program?.program?.name),translatedProgram)},
      location_i18n: location,
      source_facts: record.source_facts && await Promise.all(record.source_facts.map(async f => {
        const existing = facts.get(JSON.stringify([f.field,f.text]));
        const current = f.text_i18n;
        const reviewed = translatedProgram && lookup(catalogueTranslations.facts,await factDigest(f.text));
        const translated = current?.en === f.text ? current
          : existing?.text_i18n?.en === f.text ? existing.text_i18n
          : reviewed ? {en:f.text,...reviewed} : null;
        return translated ? {...f,text_i18n:publicText(translated)} : f;
      }))
    };
  }));
}
export async function localizeSourceSnapshot(snapshot, publicRecords = []) {
  if (snapshot?.schema_version !== 2 || !Array.isArray(snapshot.records)) throw Error('invalid_snapshot');
  return {...snapshot,records:await localizeSourceRecords(snapshot.records,publicRecords)};
}
// Facet values remain canonical; labels are display-only and never filter keys.
export function catalogueLocationLabels(records) {
  const labels = Object.create(null);
  for (const record of records) for (const kind of ['city','province','country']) {
    const value = record[kind], translation = record.location_i18n?.[kind];
    if (typeof value === 'string' && translation?.en === value) labels[value] = publicText(translation);
  }
  return labels;
}
