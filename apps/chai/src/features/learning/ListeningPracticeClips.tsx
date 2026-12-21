import { useEffect, useRef, useState } from "react";
import type { AudioLevel, AudioPort, ListeningPracticeEntry } from "../../../contracts/core";

/** Authenticated, non-graded prompt clips. URLs come only from the validated API. */
export function ListeningPracticeClips({ audio, level, lessonId, label, moreLabel }: {
  audio: AudioPort; level: AudioLevel; lessonId?: string; label: string; moreLabel: string;
}) {
  const [entries, setEntries] = useState<readonly ListeningPracticeEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const load = (next?: string) => {
    if (lessonId ? !audio.loadListeningPractice : !audio.loadListeningCharacters) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    const result = lessonId
      ? audio.loadListeningPractice!({ level, lesson_id: lessonId, ...(next ? { cursor: next } : {}) }, controller.signal)
      : audio.loadListeningCharacters!(next, controller.signal);
    void result
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.ok) {
          setEntries((previous) => next ? [...previous, ...result.value.entries.filter((entry) => !previous.some((old) => old.asset_id === entry.asset_id))] : result.value.entries);
          setCursor(result.value.next_cursor);
        }
      }).catch(() => {}).finally(() => { if (!controller.signal.aborted) setBusy(false); });
  };
  useEffect(() => {
    setEntries([]);
    setCursor(null);
    load();
    return () => request.current?.abort();
    // The parent keys this component by session, level, and lesson.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audio, level, lessonId]);
  if (!entries.length) return null;
  return <div aria-label={label}>
    <ul className="learning-word-list">{entries.map((entry) => <li className="learning-word-row" key={entry.asset_id}>
      <span lang="zh-Hans">{entry.text}</span>
      <audio controls preload="none" src={entry.url} aria-label={label} />
    </li>)}</ul>
    {cursor ? <button type="button" disabled={busy} onClick={() => load(cursor)}>{moreLabel}</button> : null}
  </div>;
}
