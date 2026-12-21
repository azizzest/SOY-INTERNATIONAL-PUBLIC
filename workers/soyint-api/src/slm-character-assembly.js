// Version 1 requires approved component data. The answer key stays on the server.
export function approvedComponents(word) {
  const item = word?.character_assembly_v1;
  if (!item || !['founder_approved', 'human_approved', 'verified', 'approved'].includes(item.verification_status)) return null;
  if (!Array.isArray(item.components) || item.components.length < 2 || item.components.length > 32 || !item.components.every(c => typeof c === 'string' && c.trim().length > 0 && c.length <= 16)) return null;
  return item.components;
}
// New questions use canonical characters. Saved component questions retain
// their original grading format.
export function assemblyQuestion(word) {
  if (typeof word?.word_id !== 'string' || !word.word_id.trim() ||
      typeof word.hanzi !== 'string' || typeof word.meaning !== 'string' || !word.meaning.trim()) return null;
  const chars = Array.from(word.hanzi);
  if (!chars.length || chars.length > 32 || !chars.every(c => /^[\p{L}\p{N}\p{P}\p{S}]$/u.test(c))) return null;
  const tiles = chars.map(label => ({ id: crypto.randomUUID(), label }));
  const correct_tile_ids = tiles.map(tile => tile.id);
  for (let i=tiles.length-1;i>0;i--) {
    const j=crypto.getRandomValues(new Uint32Array(1))[0]%(i+1);
    [tiles[i],tiles[j]]=[tiles[j],tiles[i]];
  }
  return {word_id:word.word_id,hanzi:word.hanzi,prompt:word.meaning,meaning:word.meaning,
    assembly:{tiles,slots:tiles.length},correct_tile_ids,assembly_version:2};
}

export function validAssemblyAnswer(answer, question) {
  if (!Array.isArray(answer?.tile_ids) || answer.tile_ids.length !== question.assembly.slots) {
    return false;
  }

  const tileIdsSet = new Set(answer.tile_ids);
  if (tileIdsSet.size !== answer.tile_ids.length) {
    return false;
  }

  for (const tileId of tileIdsSet) {
    if (!question.assembly.tiles.some(tile => tile.id === tileId)) {
      return false;
    }
  }

  return true;
}

export function gradeAssembly(answer, question) {
  if (!validAssemblyAnswer(answer, question)) {
    return false;
  }

  if (question.assembly_version === 2) {
    const labels = new Map(question.assembly.tiles.map(tile => [tile.id, tile.label]));
    return typeof question.hanzi === 'string' &&
      answer.tile_ids.map(id => labels.get(id)).join('') === question.hanzi;
  }
  const tileMap = new Map();
  question.assembly.tiles.forEach(tile => {
    tileMap.set(tile.id, tile.label);
  });

  return answer.tile_ids.every((id, i) => tileMap.get(id) === tileMap.get(question.correct_tile_ids[i]));
}
