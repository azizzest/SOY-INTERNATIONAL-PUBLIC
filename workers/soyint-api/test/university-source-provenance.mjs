import assert from 'node:assert/strict';
import test from 'node:test';
import { __testValidPrivateSourceProvenance } from '../src/admin.js';

const hash = (letter) => letter.repeat(64);
const identity = {
  source_identity: 'Fixture University',
  status: 'name explicitly present in DOCX; institution identity confirmed from official international college pages',
  scope_note: 'Identity only; offer terms remain independently unverified.',
  official_sources: [{ title: 'Official fixture international admissions', url: 'https://fixture.example.edu/admissions' }],
};
const v1 = {
  schema: 'soy_catalogue_source_provenance_v1', source_record_id: 'source-72',
  source_docx_sha256: hash('a'), source_docx_sha256_status: 'sha verified',
  source_workbook_sha256: null, source_workbook_sha256_status: 'historical source metadata only',
  source_row: 72, source_row_semantics: 'Historical Programs worksheet row, one-based including header.',
  source_row_verification: 'importer mapping checked', source_cell_range: 'A72:P72', source_cell_range_verification: 'historical locator',
  source_to_soy_mapping_sha256: hash('b'), source_to_soy_mapping_sha256_status: 'mapping artifact verified',
  field_sources: { program_name: [{ source_heading_page: 1, source_locator: { rendered_page_number: 1, pdf_text_line_number: 4 }, source_quote_sha256: hash('c'), verification_status: 'source_docx_hash_verified', limitation: null }] },
  identity_evidence: identity,
};
const v2 = {
  ...v1,
  schema: 'soy_catalogue_source_provenance_v2',
  source_workbook_sha256: hash('d'), source_workbook_sha256_status: 'Verified against recovered workbook bytes.',
  source_workbook_worksheet: 'Programs',
  field_sources: { program_name: [{ source_heading_page: null, source_locator: null, source_quote_sha256: null,
    verification_status: 'source_workbook_hash_verified', limitation: 'Supplier-reported title; not independent institution evidence.',
    source_kind: 'workbook', workbook_locator: { worksheet: 'Programs', row: 72, cell_range: 'D72' } }] },
};

test('workbook provenance v2 accepts exact worksheet/cell refs while preserving v1', () => {
  assert.equal(__testValidPrivateSourceProvenance(v1), true);
  assert.equal(__testValidPrivateSourceProvenance(v2), true);
});

test('workbook provenance v2 rejects a mismatched sheet, row, cell, or source digest', () => {
  for (const edit of [
    value => { value.field_sources.program_name[0].workbook_locator.worksheet = 'Other'; },
    value => { value.field_sources.program_name[0].workbook_locator.row = 71; },
    value => { value.field_sources.program_name[0].workbook_locator.cell_range = 'D71'; },
    value => { value.field_sources.program_name[0].workbook_locator.cell_range = 'Z72'; },
    value => { value.source_workbook_sha256 = null; },
    value => { value.field_sources.program_name[0].verification_status = 'source_docx_hash_verified'; },
  ]) {
    const invalid = structuredClone(v2); edit(invalid);
    assert.equal(__testValidPrivateSourceProvenance(invalid), false);
  }
});

test('legacy v1 cannot silently add workbook-locator fields', () => {
  const invalid = structuredClone(v1);
  invalid.field_sources.program_name[0].workbook_locator = { worksheet: 'Programs', row: 72, cell_range: 'D72' };
  assert.equal(__testValidPrivateSourceProvenance(invalid), false);
});
