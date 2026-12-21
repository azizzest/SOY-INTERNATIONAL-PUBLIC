import { useEffect, useRef, useState } from "react";
import type { AppLocale } from "../../platform/locale";
import type { AudioLevel, AudioPort } from "./audio-port";
import { asAudioWordId } from "./audio-port";

export type WordExample = {
  example_zh?: string; example_en?: string; pinyin?: string;
  translation_ru?: string; translation_tg?: string;
};

const labels = {
  en: { title: "Examples", play: "Play example", unavailable: "Example audio is unavailable." },
  ru: { title: "Примеры", play: "Прослушать пример", unavailable: "Аудио примера недоступно." },
  tg: { title: "Мисолҳо", play: "Гӯш кардани мисол", unavailable: "Аудиои мисол дастрас нест." },
};

function ExamplePlayback({ text, wordId, level, audio, locale }: {
  text: string; wordId: string; level: AudioLevel; audio: AudioPort; locale: AppLocale;
}) {
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const request = useRef<AbortController | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const t = labels[locale];
  useEffect(() => () => {
    request.current?.abort();
    player.current?.pause();
  }, [audio, wordId, level, text]);

  async function play() {
    const id = asAudioWordId(wordId);
    if (!id || !audio.loadListeningPractice) return;
    request.current?.abort();
    player.current?.pause();
    const controller = new AbortController();
    request.current = controller;
    setStatus("loading");
    try {
      let cursor: string | undefined;
      const seen = new Set<string>();
      do {
        const result = await audio.loadListeningPractice({ level, word_id: id, ...(cursor ? { cursor } : {}) }, controller.signal);
        if (controller.signal.aborted) return;
        if (!result.ok) break;
        const match = result.value.entries.find(e => e.kind === "sentence" && e.text.normalize("NFC").trim() === text.normalize("NFC").trim() && e.word_ids.includes(id));
        if (match) {
          const element = new Audio(match.url);
          player.current = element;
          await element.play();
          if (!controller.signal.aborted) setStatus("idle");
          return;
        }
        const next = result.value.next_cursor;
        if (!next || seen.has(next)) break;
        seen.add(next);
        cursor = next;
      } while (seen.size < 10);
      if (!controller.signal.aborted) setStatus("error");
    } catch { if (!controller.signal.aborted) setStatus("error"); }
  }
  return <span className="learning-example-audio">
    <button type="button" className="learning-audio-action" disabled={status === "loading"} onClick={() => void play()}>{t.play}</button>
    {status === "error" ? <span role="status">{t.unavailable}</span> : null}
  </span>;
}

export function WordExamples({ examples, wordId, level, locale, audio }: {
  examples?: WordExample[]; wordId: string; level: AudioLevel; locale: AppLocale | null; audio?: AudioPort | null;
}) {
  const language = locale ?? "en";
  const rows = Array.isArray(examples) ? examples.filter(e => e && typeof e.example_zh === "string" && e.example_zh.trim()) : [];
  if (!rows.length) return null;
  return <section className="learning-word-examples" aria-label={labels[language].title}>
    <ul>{rows.map((e, i) => {
      const translation = language === "ru" ? e.translation_ru : language === "tg" ? e.translation_tg : e.example_en;
      return <li key={i}>
        <span lang="zh-Hans">{e.example_zh}</span>
        {e.pinyin ? <span className="learning-pinyin" lang="zh-Latn-pinyin">{e.pinyin}</span> : null}
        {translation ? <span className="learning-meaning" lang={language}>{translation}</span> : null}
        {audio?.gate === "approved" && audio.loadListeningPractice
          ? <ExamplePlayback text={e.example_zh!} wordId={wordId} level={level} audio={audio} locale={language} /> : null}
      </li>;
    })}</ul>
  </section>;
}
