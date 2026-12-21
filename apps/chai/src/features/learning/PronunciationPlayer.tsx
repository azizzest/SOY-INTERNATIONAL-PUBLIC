import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AudioLevel, AudioPort } from "./audio-port";
import { asAudioWordId, isApprovedAudioEntry } from "./audio-port";

export function PronunciationPlayer({
  audio, wordId, level, lessonId,
}: {
  audio?: AudioPort | null;
  wordId: string;
  level: AudioLevel;
  lessonId?: string;
}) {
  const { t } = useTranslation("learning");
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "unavailable" | "error">("idle");
  const [speed, setSpeed] = useState(0.8);
  const request = useRef<AbortController | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const canonicalWordId = asAudioWordId(wordId);

  useEffect(() => {
    request.current?.abort();
    request.current = null;
    player.current?.pause();
    if (player.current) player.current.src = "";
    setStatus(canonicalWordId && audio?.gate === "approved" && audio.canPlay(canonicalWordId, level) ? "ready" : "idle");
    return () => {
      request.current?.abort();
      player.current?.pause();
      if (player.current) player.current.src = "";
    };
  }, [audio, canonicalWordId, level, lessonId]);

  if (!audio || audio.gate !== "approved" || !canonicalWordId) return null;

  const play = async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setStatus("loading");
    try {
      if (!audio.canPlay(canonicalWordId, level)) {
        const query = lessonId ? { level, lesson_id: lessonId } as const : { level, word_id: canonicalWordId } as const;
        const manifest = await audio.loadManifest(query, controller.signal);
        if (controller.signal.aborted) return;
        if (!manifest.ok || !audio.canPlay(canonicalWordId, level)) { setStatus("unavailable"); return; }
      }
      const result = await audio.requestPlayback(canonicalWordId, level, controller.signal);
      if (controller.signal.aborted) return;
      if (!result.ok || !isApprovedAudioEntry(result.value, level, canonicalWordId, window.location.origin)) {
        setStatus("unavailable"); return;
      }
      const element = new Audio(result.value.url);
      element.preload = "none";
      element.playbackRate = speed;
      player.current = element;
      await element.play();
      if (!controller.signal.aborted) setStatus("ready");
    } catch { if (!controller.signal.aborted) setStatus("error"); }
  };

  return (
    <div className="learning-pronunciation" role="group" aria-label={t("audio.label")}>
      <button type="button" className="learning-audio-action" disabled={status === "loading"} onClick={() => void play()}>
        {status === "loading" ? t("audio.loading") : t("audio.play")}
      </button>
      {status === "unavailable" ? <span role="status">{t("audio.unavailable")}</span> : null}
      {status === "error" ? <span role="alert">{t("audio.error")}</span> : null}
      {status === "ready" ? <label className="learning-audio-speed"><span>{t("audio.speed")}</span>
        <select value={speed} onChange={(event) => { const next = Number(event.currentTarget.value); setSpeed(next); if (player.current) player.current.playbackRate = next; }}>
          <option value="0.6">0.6×</option><option value="0.8">0.8×</option><option value="1">1×</option>
        </select>
      </label> : null}
    </div>
  );
}
