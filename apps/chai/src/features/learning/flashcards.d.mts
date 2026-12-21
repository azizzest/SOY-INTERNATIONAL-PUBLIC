export interface FlashcardWord {
  readonly word_id: string;
  readonly hanzi?: string;
  readonly pinyin?: string;
  readonly meanings?: Partial<Record<"en" | "ru" | "tg", string>>;
  readonly memberships?: readonly unknown[];
}

export interface Flashcard {
  readonly word_id: string;
  readonly level_memberships?: readonly unknown[];
  readonly front: string | null;
  readonly back: Readonly<{
    hanzi?: string;
    pinyin?: string;
    meaning: string | null;
  }>;
}

export function createFlashcard(word: FlashcardWord, locale: "en" | "ru" | "tg", face?: "hanzi" | "pinyin" | "meaning"): Flashcard;
export function advanceCard(index: number, delta: number, cardCount: number): number;
