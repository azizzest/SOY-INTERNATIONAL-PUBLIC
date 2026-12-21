// Local-first guest/account hand-off helpers. This module never sends data by
// itself; a reviewed authenticated API must call buildGuestMigrationPayload().
const STORAGE_KEY = 'soyint.learning.v1';

export function readGuestStudyState(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage?.getItem(STORAGE_KEY) || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

export function buildGuestMigrationPayload(state = readGuestStudyState()) {
  const records = [];
  const updatedAt = Number(state.updatedAt || Date.now());
  const push = (itemId, mode, payload) => {
    if (!itemId || !payload || typeof payload !== 'object') return;
    records.push({ item_id: String(itemId), mode, payload, updated_at: updatedAt });
  };
  for (const [id, value] of Object.entries(state.words || {})) push(id, 'flashcard', value);
  for (const [id, value] of Object.entries(state.writingProgress || {})) push(id, 'writing', value);
  for (const [id, value] of Object.entries(state.keyProgress?.byId || {})) push(id, 'radical', value);
  return records;
}

export function describeGuestMigration(localRecords, remoteRecords = []) {
  const remote = new Map((remoteRecords || []).map(row => [`${row.item_id}:${row.mode}`, row]));
  const conflicts = [];
  const safe = [];
  for (const record of localRecords || []) {
    const key = `${record.item_id}:${record.mode}`;
    const existing = remote.get(key);
    if (existing && Number(existing.updated_at || 0) >= Number(record.updated_at || 0)) conflicts.push({ ...record, reason: 'server_newer' });
    else safe.push(record);
  }
  return { safe, conflicts, requiresConfirmation: conflicts.length > 0 };
}
