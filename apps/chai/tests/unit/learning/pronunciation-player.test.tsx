import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AudioPort, AudioLevel, ApprovedAudioManifestEntry, WordId } from "../../../contracts/core";
import { PronunciationPlayer } from "../../../src/features/learning/PronunciationPlayer";
import { isApprovedAudioEntry } from "../../../src/features/learning/audio-port";
import { i18n } from "../../../src/platform/locale";
import "../../../src/features/learning/register";

const wordId = "WORD-000001";
const entry: ApprovedAudioManifestEntry = {
  word_id: wordId as WordId, language: "zh", pronunciation_type: "lexical", sha256: "a".repeat(64),
  bytes: 42, media_type: "audio/mpeg", url: `/api/v1/slm/audio/1/${wordId}`,
};
function makePort(overrides: Partial<AudioPort> = {}): AudioPort {
  return {
    gate: "approved",
    canPlay: vi.fn(() => false),
    loadManifest: vi.fn(async () => ({ ok: true as const, value: [entry] })),
    requestPlayback: vi.fn(async () => ({ ok: true as const, value: entry })),
    ...overrides,
  };
}

describe("manifest-gated pronunciation UI", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("renders nothing and makes no request when the shared audio gate is closed", async () => {
    await i18n.changeLanguage("en");
    const audio = makePort({ gate: "disabled" });
    render(<PronunciationPlayer audio={audio} wordId={wordId} level={1} />);
    expect(screen.queryByRole("button", { name: "Play pronunciation" })).toBeNull();
    expect(audio.loadManifest).not.toHaveBeenCalled();
  });

  it("loads an exact-level published lesson manifest before exposing playback", async () => {
    await i18n.changeLanguage("en");
    let available = false;
    const canPlay = vi.fn(() => available);
    const audio = makePort({ canPlay, loadManifest: vi.fn(async () => {
      available = true;
      return { ok: true as const, value: [entry] };
    }) });
    render(<PronunciationPlayer audio={audio} wordId={wordId} level={2 as AudioLevel} lessonId="hsk-2-v2-lesson-001" />);
    fireEvent.click(screen.getByRole("button", { name: "Play pronunciation" }));
    await waitFor(() => expect(audio.loadManifest).toHaveBeenCalledWith({ level: 2, lesson_id: "hsk-2-v2-lesson-001" }, expect.any(AbortSignal)));
  });

  it("uses exact-level per-word lookup when no lesson manifest is supplied", async () => {
    await i18n.changeLanguage("en");
    let available = false;
    const canPlay = vi.fn(() => available);
    const audio = makePort({ canPlay, loadManifest: vi.fn(async () => {
      available = true;
      return { ok: true as const, value: [entry] };
    }) });
    render(<PronunciationPlayer audio={audio} wordId={wordId} level={3} />);
    fireEvent.click(screen.getByRole("button", { name: "Play pronunciation" }));
    await waitFor(() => expect(audio.loadManifest).toHaveBeenCalledWith({ level: 3, word_id: wordId }, expect.any(AbortSignal)));
  });

  it("requests and plays only the returned manifest URL at the selected speed", async () => {
    await i18n.changeLanguage("en");
    let available = false;
    const canPlay = vi.fn(() => available);
    const audio = makePort({ canPlay, loadManifest: vi.fn(async () => {
      available = true;
      return { ok: true as const, value: [entry] };
    }) });
    const element = { src: "", preload: "", playbackRate: 1, pause: vi.fn(), play: vi.fn(async () => undefined) };
    const createAudio = vi.fn(function AudioMock() { return element as unknown as HTMLAudioElement; });
    vi.stubGlobal("Audio", createAudio as unknown as typeof Audio);
    render(<PronunciationPlayer audio={audio} wordId={wordId} level={1} />);
    fireEvent.click(screen.getByRole("button", { name: "Play pronunciation" }));
    await waitFor(() => expect(audio.requestPlayback).toHaveBeenCalledWith(wordId, 1, expect.any(AbortSignal)));
    expect(createAudio).toHaveBeenCalledWith(entry.url);
    expect(element.playbackRate).toBe(0.8);
    expect(element.play).toHaveBeenCalledOnce();
  });

  it("accepts only the same-origin canonical stream for the matching level and word", () => {
    expect(isApprovedAudioEntry(entry, 1, wordId as WordId, "https://soyint.org")).toBe(true);
    expect(isApprovedAudioEntry({ ...entry, url: "https://attacker.example/file.mp3" }, 1, wordId as WordId, "https://soyint.org")).toBe(false);
    expect(isApprovedAudioEntry({ ...entry, url: "/api/v1/slm/audio/2/WORD-000001" }, 1, wordId as WordId, "https://soyint.org")).toBe(false);
  });

  it("does not reveal a player for a noncanonical word identifier", async () => {
    await i18n.changeLanguage("en");
    const audio = makePort();
    render(<PronunciationPlayer audio={audio} wordId="synthetic-word" level={1} />);
    expect(screen.queryByRole("button", { name: "Play pronunciation" })).toBeNull();
    expect(audio.loadManifest).not.toHaveBeenCalled();
  });
});
