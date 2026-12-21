/** Stateless card projection; recall grading and review scheduling stay remote. */
export function createFlashcard(word, locale, face = "hanzi") {
  if (!word || typeof word.word_id !== "string") {
    throw new TypeError("A canonical word row is required to create a flashcard.");
  }
  const meaning = word.meanings?.[locale] ?? null;
  const fronts = {
    hanzi: word.hanzi,
    pinyin: word.pinyin,
    meaning,
  };
  const backs = {
    hanzi: word.hanzi,
    pinyin: word.pinyin,
    meaning,
  };
  if (!(face in fronts)) throw new RangeError(`Unsupported flashcard face: ${face}`);
  return Object.freeze({
    word_id: word.word_id,
    level_memberships: word.memberships,
    front: fronts[face] ?? null,
    back: Object.freeze(backs),
  });
}

/** Ephemeral navigation state only; it never writes learner progress. */
export function advanceCard(index, delta, cardCount) {
  if (!Number.isInteger(index) || !Number.isInteger(delta) || cardCount < 0) {
    throw new TypeError("Card navigation requires integer indexes and a nonnegative count.");
  }
  if (cardCount === 0) return 0;
  return Math.max(0, Math.min(cardCount - 1, index + delta));
}
