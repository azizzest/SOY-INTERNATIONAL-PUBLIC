import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AppLocale } from "../../platform/locale";
import type { LearningService } from "./learning-service.mjs";
import type { JsonValue } from "../../../contracts/core";
import { createWritingPracticeSubmission } from "./handwriting.mjs";
import { localizedMeaning } from "./curriculum.mjs";
import { type WritingCells } from "./HandwritingPad";
import { HanziQuizPad, type WritingCorrection } from "./HanziQuizPad";
import type { WritingReferenceLoader } from "../../platform/writing-reference";
import type { AudioPort, AudioLevel } from "./audio-port";
import { PronunciationPlayer } from "./PronunciationPlayer";
import { WordExamples, type WordExample } from "./WordExamples";

type MeaningRow = string | { value: string; verification_status?: string };
type LessonWord = {
  word_id: string; hanzi: string; pinyin?: string; examples_en?: WordExample[]; meanings?: Partial<Record<AppLocale, string>>;
  meaning_en?: MeaningRow[]; meaning_ru?: MeaningRow[]; meaning_tg?: MeaningRow[];
};
type SessionRow = {
  id: string; client_key: string; level: number; lesson_id: string; current_word_id: string | null;
  section: string | null; question_position: number; answers: JsonValue[]; status: "in_progress" | "completed"; revision: number;
};
type Receipt = { guided: number; independent: "passed" | "failed" | "skipped" | null };
type FlowState = { status: "loading" | "error" | "ready"; session: SessionRow | null };
type LessonFlowService = Pick<LearningService, "getSession" | "saveSession" | "getWritingPractice" | "createWritingPractice">;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readSession(value: unknown, level: number, lessonId: string): SessionRow | null {
  if (!isRecord(value) || !Array.isArray(value.sessions)) return null;
  const candidate = value.sessions.find((row) => isRecord(row) && row.level === level && row.lesson_id === lessonId);
  if (!isRecord(candidate) || typeof candidate.id !== "string" || typeof candidate.client_key !== "string"
    || !Number.isSafeInteger(candidate.question_position) || !Number.isSafeInteger(candidate.revision)
    || !Array.isArray(candidate.answers) || !["in_progress", "completed"].includes(String(candidate.status))) return null;
  return candidate as unknown as SessionRow;
}

function readReceipts(value: unknown): Record<string, Receipt> | null {
  if (!isRecord(value) || !isRecord(value.receipts)) return null;
  const result: Record<string, Receipt> = {};
  for (const [wordId, receipt] of Object.entries(value.receipts)) {
    const parsed = readReceipt(receipt);
    if (!parsed) return null;
    result[wordId] = parsed;
  }
  return result;
}

function readReceipt(value: unknown): Receipt | null {
  if (!isRecord(value) || !Number.isSafeInteger(value.guided) || Number(value.guided) < 0
    || !(value.independent === null || value.independent === "passed" || value.independent === "failed" || value.independent === "skipped")) return null;
  return { guided: Number(value.guided), independent: value.independent };
}

function idempotencyKey() {
  return globalThis.crypto?.randomUUID?.() ?? `write_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

/** Resumable Worker-owned lesson progression with Worker-graded writing receipts. */
export function LessonFlow({
  service, audio, audioSessionIdentity, loadWritingReference, level, lessonId, words, contentLoading = false, locale, lessonTitle, onStartAssessment,
}: {
  service: LessonFlowService | null;
  audio?: AudioPort | null;
  audioSessionIdentity?: string;
  loadWritingReference: WritingReferenceLoader;
  level: number;
  lessonId: string;
  words: readonly LessonWord[];
  contentLoading?: boolean;
  locale: AppLocale | null;
  lessonTitle: string;
  onStartAssessment: () => void;
}) {
  const { t } = useTranslation("learning");
  const clientKey = `learning_v1_${level}_${lessonId}`;
  const [flow, setFlow] = useState<FlowState>({ status: "loading", session: null });
  const [receipts, setReceipts] = useState<Record<string, Receipt>>({});
  const [cells, setCells] = useState<WritingCells>([]);
  const [writingState, setWritingState] = useState<"idle" | "saving" | "passed" | "failed" | "repeated" | "error">("idle");
  const [saving, setSaving] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [padVersion, setPadVersion] = useState(0);
  const [correction, setCorrection] = useState<WritingCorrection | null>(null);
  const [retrySubmission, setRetrySubmission] = useState(false);
  const [advanceRetry, setAdvanceRetry] = useState(false);
  const pendingWritingRequest = useRef<JsonValue | null>(null);
  const advancing = useRef(false);
  const attemptedAdvance = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setFlow({ status: "loading", session: null });
    setReceipts({});
    if (!service) {
      setFlow({ status: "error", session: null });
      return () => { active = false; controller.abort(); };
    }
    void service.getSession({ client_key: clientKey }, controller.signal).then(async (result) => {
      if (!active) return;
      if (!result.ok) { setFlow({ status: "error", session: null }); return; }
      const session = readSession(result.value, level, lessonId);
      if (isRecord(result.value) && Array.isArray(result.value.sessions) && result.value.sessions.length && !session) {
        setFlow({ status: "error", session: null });
        return;
      }
      setFlow({ status: "ready", session });
      if (session) {
        try {
          const receiptResult = await service.getWritingPractice({ session_id: session.id, word_id: session.current_word_id ?? undefined, signal: controller.signal });
          if (!active) return;
          const parsed = receiptResult.ok ? readReceipts(receiptResult.value) : null;
          if (parsed) setReceipts(parsed);
          else if (receiptResult.ok) setFlow({ status: "error", session: null });
        } catch {
          if (active) setFlow({ status: "error", session: null });
        }
      }
    }).catch(() => { if (active) setFlow({ status: "error", session: null }); });
    return () => { active = false; controller.abort(); };
  }, [clientKey, lessonId, level, retryKey, service]);

  const session = flow.session;
  const currentIndex = useMemo(() => {
    if (!session || !session.current_word_id) return 0;
    return words.findIndex((word) => word.word_id === session.current_word_id);
  }, [session, words]);
  const word = currentIndex >= 0 ? words[currentIndex] : undefined;
  const receipt = word ? receipts[word.word_id] ?? { guided: 0, independent: null } : null;
  const characters = useMemo(() => word ? [...word.hanzi].filter((char) => /\p{Unified_Ideograph}/u.test(char)) : [], [word?.hanzi]);
  async function refreshReceipts(sessionId: string): Promise<Record<string, Receipt>> {
    if (!service) throw new Error("writing_receipts_unavailable");
    const result = await service.getWritingPractice({ session_id: sessionId, word_id: words[0]?.word_id });
    if (!result.ok) throw new Error("writing_receipts_unavailable");
    const parsed = readReceipts(result.value);
    if (!parsed) throw new Error("writing_receipts_invalid");
    setReceipts(parsed);
    return parsed;
  }

  async function begin() {
    const firstWord = words[0];
    if (!service || !firstWord || saving) return;
    setSaving(true);
    try {
      const result = await service.saveSession({
        client_key: clientKey, level, lesson_id: lessonId, current_word_id: firstWord.word_id,
        section: null, question_position: 0, answers: [], expected_revision: 0,
      });
      if (!result.ok || !isRecord(result.value) || typeof result.value.id !== "string" || !Number.isSafeInteger(result.value.revision)) {
        throw new Error("lesson_session_save_failed");
      }
      const created: SessionRow = {
        id: result.value.id, client_key: clientKey, level, lesson_id: lessonId,
        current_word_id: firstWord.word_id, section: null, question_position: 0, answers: [], status: "in_progress",
        revision: Number(result.value.revision),
      };
      setFlow({ status: "ready", session: created });
      await refreshReceipts(created.id);
    } catch {
      setWritingState("error");
    } finally { setSaving(false); }
  }

  const advance = useCallback(async (confirmedReceipt?: Receipt) => {
    if (!service || !session || saving || advancing.current || !word || ((confirmedReceipt ?? receipt)?.guided ?? 0) < 3) return;
    const isLast = currentIndex === words.length - 1;
    const nextWord = isLast ? word : words[currentIndex + 1];
    if (!nextWord) return;
    advancing.current = true;
    setSaving(true);
    try {
      if (!isLast) {
        const nextReceipt = await service.getWritingPractice({ session_id: session.id, word_id: nextWord.word_id });
        const parsed = nextReceipt.ok ? readReceipts(nextReceipt.value) : null;
        if (!parsed) throw new Error("writing_receipts_unavailable");
        setReceipts(previous => ({ ...previous, ...parsed }));
      }
      const result = await service.saveSession({
        client_key: session.client_key, level, lesson_id: lessonId,
        current_word_id: nextWord.word_id,
        section: null,
        question_position: isLast ? currentIndex : currentIndex + 1,
        answers: isLast ? [...session.answers, { phase: "complete" }] : session.answers,
        expected_revision: session.revision,
      });
      if (!result.ok || !isRecord(result.value) || !Number.isSafeInteger(result.value.revision)) throw new Error("lesson_advance_failed");
      setFlow({ status: "ready", session: { ...session, current_word_id: nextWord.word_id, question_position: isLast ? currentIndex : currentIndex + 1, answers: isLast ? [...session.answers, { phase: "complete" }] : session.answers, revision: Number(result.value.revision), status: isLast ? "completed" : "in_progress" } });
      setWritingState("idle");
      setAdvanceRetry(false);
      setCells([]);
      setCorrection(null);
      setPadVersion((value) => value + 1);
    } catch {
      // The writing POST already succeeded. Reconcile Worker state and keep a
      // separate retry that can only save the session position, never resubmit ink.
      attemptedAdvance.current = null;
      setAdvanceRetry(true);
      setWritingState("error");
      try {
        const [latestSessionResult, latestReceiptResult] = await Promise.all([
          service.getSession({ client_key: session.client_key }),
          service.getWritingPractice({ session_id: session.id, word_id: session.current_word_id ?? undefined }),
        ]);
        const latestSession = latestSessionResult.ok ? readSession(latestSessionResult.value, level, lessonId) : null;
        if (latestSession) {
          const alreadyAdvanced = latestSession.current_word_id !== session.current_word_id || latestSession.status === "completed";
          setFlow({ status: "ready", session: latestSession });
          if (alreadyAdvanced) { setAdvanceRetry(false); setWritingState("idle"); }
        }
        if (latestReceiptResult.ok) {
          const latestReceipts = readReceipts(latestReceiptResult.value);
          if (latestReceipts) setReceipts(previous => ({ ...previous, ...latestReceipts }));
        }
      } catch { /* keep the session-save-only retry available */ }
    }
    finally { advancing.current = false; setSaving(false); }
  }, [currentIndex, level, lessonId, receipt, saving, service, session, word, words]);

  useEffect(() => {
    if (flow.status !== "ready" || advanceRetry || !session || session.status !== "in_progress" || !word || !receipt || receipt.guided < 3) return;
    const key = `${session.id}:${session.revision}:${word.word_id}`;
    if (attemptedAdvance.current === key) return;
    attemptedAdvance.current = key;
    void advance(receipt);
  }, [advance, advanceRetry, flow.status, receipt, session, word]);

  const submitWriting = useCallback(async (submittedCells: WritingCells = cells, retry = false) => {
    if (!service || !session || !word || (!retry && (retrySubmission || !submittedCells.length)) || writingState === "saving") return;
    if (retry && !pendingWritingRequest.current) return;
    setWritingState("saving");
    let serverResponded = false;
    try {
      const request = retry ? pendingWritingRequest.current! : createWritingPracticeSubmission({
          level, sessionId: session.id, wordId: word.word_id, mode: "guided",
          idempotencyKey: idempotencyKey(), cells: submittedCells,
        }) as unknown as JsonValue;
      if (!retry) pendingWritingRequest.current = request;
      const result = await service.createWritingPractice(request as unknown as JsonValue);
      if (!result.ok) {
        if (result.error.status === 409 && result.error.code === "writing_trace_reused") {
          pendingWritingRequest.current = null;
          setRetrySubmission(false);
          setCells([]);
          setPadVersion(value => value + 1);
          setWritingState("repeated");
          return;
        }
        if (["network", "unavailable", "aborted"].includes(result.error.kind)) setRetrySubmission(true);
        else {
          pendingWritingRequest.current = null;
          setRetrySubmission(false);
          if (result.error.status === 409 || result.error.status === 422) {
            try {
              const [latestSessionResult, latestReceiptResult] = await Promise.all([
                service.getSession({ client_key: session.client_key }),
                service.getWritingPractice({ session_id: session.id, word_id: word.word_id }),
              ]);
              if (latestSessionResult.ok) {
                const latestSession = readSession(latestSessionResult.value, level, lessonId);
                if (latestSession) setFlow({ status: "ready", session: latestSession });
              }
              if (latestReceiptResult.ok) {
                const latestReceipts = readReceipts(latestReceiptResult.value);
                if (latestReceipts) setReceipts(previous => ({ ...previous, ...latestReceipts }));
              }
            } catch { /* retain the rejected state; never infer a pass */ }
          }
        }
        throw new Error("writing_attempt_failed");
      }
      serverResponded = true;
      const grade = isRecord(result.value) && isRecord(result.value.grade) ? result.value.grade : null;
      const outcome = grade?.outcome;
      if (outcome !== "passed" && outcome !== "failed") {
        setRetrySubmission(true);
        throw new Error("writing_grade_missing");
      }
      const expectedGuided = (receipts[word.word_id]?.guided ?? 0) + (outcome === "passed" ? 1 : 0);
      const updatedReceipt = isRecord(result.value) ? readReceipt(result.value.receipt) : null;
      let currentReceipts: Record<string, Receipt>;
      if (updatedReceipt && updatedReceipt.guided >= expectedGuided) {
        currentReceipts = { ...receipts, [word.word_id]: updatedReceipt };
        setReceipts(currentReceipts);
      } else {
        // A successful grade is not enough to advance local progress: the
        // server receipt must confirm the expected monotonic guided count.
        // The GET can briefly lag the write, so replay the exact idempotent
        // POST once to recover its authoritative duplicate receipt.
        let refreshed: Record<string, Receipt> | null = null;
        try {
          const receiptResult = await service.getWritingPractice({ session_id: session.id, word_id: word.word_id });
          const parsed = receiptResult.ok ? readReceipts(receiptResult.value) : null;
          const candidate = parsed?.[word.word_id];
          if (candidate && candidate.guided >= expectedGuided) refreshed = parsed;
        } catch { /* idempotent POST replay below can recover the committed receipt */ }
        if (refreshed) {
          currentReceipts = refreshed;
          setReceipts(refreshed);
        } else {
          const replay = await service.createWritingPractice(request as unknown as JsonValue);
          if (!replay.ok) throw new Error("writing_receipt_recovery_failed");
          const replayGrade = isRecord(replay.value) && isRecord(replay.value.grade) ? replay.value.grade : null;
          const replayReceipt = isRecord(replay.value) ? readReceipt(replay.value.receipt) : null;
          if (replayGrade?.outcome !== outcome || !replayReceipt || replayReceipt.guided < expectedGuided) {
            throw new Error("writing_receipt_not_confirmed");
          }
          currentReceipts = { ...receipts, [word.word_id]: replayReceipt };
          setReceipts(currentReceipts);
        }
      }
      pendingWritingRequest.current = null;
      setRetrySubmission(false);
      setWritingState(outcome);
      setCells([]);
      const failedCell = grade?.cell;
      const failedStroke = grade?.stroke;
      setCorrection(outcome === "failed" && Number.isSafeInteger(failedCell) && Number.isSafeInteger(failedStroke)
        && Number(failedCell) >= 0 && Number(failedCell) < characters.length && Number(failedStroke) >= 0
        ? { cell: Number(failedCell), stroke: Number(failedStroke) } : null);
      setPadVersion((value) => value + 1);
      if (outcome === "passed" && (currentReceipts[word.word_id]?.guided ?? 0) >= 3) {
        await advance(currentReceipts[word.word_id]);
      }
    } catch {
      if (serverResponded) setRetrySubmission(true);
      setWritingState("error");
    }
  }, [advance, cells, characters.length, level, receipts, service, session, word, writingState, retrySubmission, lessonId]);
  const onQuizComplete = useCallback((completedCells: WritingCells) => {
    setCells(completedCells);
    void submitWriting(completedCells, false);
  }, [submitWriting]);


  if (flow.status === "loading") return <p className="learning-state" role="status">{t("lessonFlow.loading")}</p>;
  if (flow.status === "error") return <div className="learning-state learning-state-error" role="alert"><span>{t("lessonFlow.unavailable")}</span><button type="button" onClick={() => setRetryKey((value) => value + 1)}>{t("common.retry")}</button></div>;
  if (contentLoading) return <p className="learning-state" role="status">{t("lessonFlow.loading")}</p>;
  if (!words.length) return <p className="learning-state" role="status">{t("lessonFlow.wordsUnavailable")}</p>;
  if (!session) return (
    <section className="learning-lesson-flow" aria-label={lessonTitle}>
      <p>{t("lessonFlow.intro", { lesson: lessonTitle, count: words.length })}</p>
      <button className="learning-primary-action" type="button" disabled={saving} onClick={() => void begin()}>{saving ? t("lessonFlow.starting") : t("lessonFlow.start")}</button>
      {writingState === "error" ? <p role="alert">{t("lessonFlow.saveError")}</p> : null}
    </section>
  );
  if (session.status === "completed") return (
    <section className="learning-lesson-flow" aria-label={lessonTitle}>
      <p role="status">{t("lessonFlow.completed", { lesson: lessonTitle })}</p>
      <button className="learning-primary-action" type="button" onClick={onStartAssessment}>{t("assessment.start")}</button>
    </section>
  );
  if (!word || currentIndex < 0 || !receipt) return <p className="learning-state learning-state-error" role="alert">{t("lessonFlow.positionError")}</p>;

  const meaning = locale ? localizedMeaning(word, locale) : null;
  return (
    <section className="learning-lesson-flow" aria-label={lessonTitle}>
      <div className="learning-lesson-progress"><p className="learning-eyebrow">{lessonTitle}</p><p>{t("lessonFlow.position", { current: currentIndex + 1, total: words.length })}</p></div>
      <article className="learning-lesson-word">
        <strong className="learning-lesson-hanzi" lang="zh-Hans">{word.hanzi}</strong>
        {word.pinyin ? <span className="learning-pinyin" lang="zh-Latn-pinyin">{word.pinyin}</span> : null}
        {meaning ? <span className="learning-meaning">{meaning}</span> : null}
        <PronunciationPlayer key={`${audioSessionIdentity ?? "session"}:${word.word_id}`} audio={audio} wordId={word.word_id} level={level as AudioLevel} lessonId={lessonId} />
        <span className="learning-progress-state">{t("lessonFlow.guidedCount", { count: receipt.guided, required: 3 })}</span>
        <WordExamples key={`${audioSessionIdentity ?? "session"}:${word.word_id}:examples`} examples={word.examples_en} wordId={word.word_id} level={level as AudioLevel} locale={locale} audio={audio} />
      </article>
      <HanziQuizPad key={`${word.word_id}:${padVersion}`} characters={characters} guided hintStage={Math.min(3, receipt.guided)} accessibleName={t("accessibility.writingCanvas")} clearLabel={t("writing.clear")} loadReference={loadWritingReference} disabled={writingState === "saving" || retrySubmission || advanceRetry} resumeFrom={correction} onComplete={onQuizComplete} />
      {writingState === "saving" ? <p role="status">{t("writing.submitting")}</p> : null}
      {writingState === "error" ? <p role="alert">{t("writing.error")}</p> : null}
      {writingState === "repeated" ? <p role="alert">{t("writing.traceReused")}</p> : null}
      {retrySubmission ? <button type="button" disabled={writingState === "saving"} onClick={() => void submitWriting(cells, true)}>{t("writing.retry")}</button> : null}
      {advanceRetry && receipt.guided >= 3 ? <button type="button" disabled={saving} onClick={() => { setAdvanceRetry(false); void advance(receipt); }}>{t("common.retry")}</button> : null}
      {writingState === "passed" ? <p role="status">{t("lessonFlow.writingPassed")}</p> : null}
      {writingState === "failed" ? <p role="status">{t("lessonFlow.writingFailed")}</p> : null}
    </section>
  );
}
