// Synthetic, non-production source-catalogue fixture.
export const batch = {
  schema_version: 2, batch_id: 'synthetic-batch', source_artifact_sha256: 'a'.repeat(64),
  records: Array.from({ length: 7 }, (_, i) => ({
    id: 'source-v2-synthetic-program-' + i, revision: 1,
    institution_id: 'source-v2-synthetic-institution-' + (i % 6),
    institution_name: 'Synthetic institution ' + (i % 6),
    city: 'Synthetic city', province: 'Synthetic province', country: 'China',
    title: 'Synthetic programme ' + i, catalog_type: 'bachelor', listing_kind: 'informational',
    sources: ['https://fixture.edu.cn/'],
    facts: [{ field: 'duration', text: 'Four years', source_urls: ['https://fixture.edu.cn/'] }],
    fees: [{ type: 'tuition', amount: 1000, period: 'year', source_url: 'https://fixture.edu.cn/' }],
  })),
};
