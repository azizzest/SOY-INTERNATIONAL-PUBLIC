import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AppLocale } from "../../platform/locale";
import { advanceCard, createFlashcard } from "./flashcards.mjs";
import { HSK_LEVELS, lessonsForLevel, localizedLessonTitle, localizedMeaning } from "./curriculum.mjs";
import { RADICALS, radicalExampleStatus } from "./radicals.mjs";
import type { LearningService } from "./learning-service.mjs";
import type { WritingReferenceLoader } from "../../platform/writing-reference";
import { LessonFlow } from "./LessonFlow";
import { AssessmentFlow } from "./AssessmentFlow";
import { FinalExamFlow } from "./FinalExamFlow";
import type { AudioLevel, AudioPort } from "./audio-port";
import { PronunciationPlayer } from "./PronunciationPlayer";
import { WordExamples, type WordExample } from "./WordExamples";
import { asAudioWordId } from "./audio-port";
import { isListeningAvailable } from "./flags.mjs";
import { ListeningPracticeClips } from "./ListeningPracticeClips";
import "./register";
import "./learning-workspace.css";

type CurriculumWord = {
  word_id: string;
  hanzi: string;
  pinyin?: string;
  examples_en?: WordExample[];
  meanings?: Partial<Record<AppLocale, string>>;
  meaning_en?: Array<string | { value: string; verification_status?: string }>;
  meaning_ru?: Array<string | { value: string; verification_status?: string }>;
  meaning_tg?: Array<string | { value: string; verification_status?: string }>;
};

type WorkspaceState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; pageKey: string; words: CurriculumWord[]; nextCursor?: string | number | boolean; loadingMore: boolean; moreError: boolean };

export type LearningView = "words" | "cards" | "radicals" | "review" | "progress" | "recovery" | "certificates" | "lesson" | "finalExam" | "listening";
type WorkspaceView = LearningView | "assessment";
const unavailableWritingReference: WritingReferenceLoader = async () => { throw new Error("Writing references are not configured."); };

type ProgressRecord = { level: number; word_id: string; state: string; revision: number; updated_at?: string };
type ProgressState = { status: "loading" } | { status: "error" } | { status: "ready"; records: ProgressRecord[]; nextCursor: string | null; more: "idle" | "loading" | "error" };
type CourseCertificate = { verification_id: string; level: number; issued_at: number; status: string; revoked_at?: number | null; award_type?: string; official_hsk_qualification?: boolean };
type SlmCertificate = { id: string; certificate_number: string; level: number; exam_id: string; recipient_name: string; result_json?: unknown; issued_at: number };
type CertificationRequirement = { completed: number; total: number; threshold_percent: number; percent: number | null; available: boolean; met: boolean };
type Certification = { eligible: boolean; policy_version: string; requirements: { vocabulary_mastery: CertificationRequirement; final_exam: CertificationRequirement }; evidence_rules_approved?: boolean; evidence?: { final_exam_format?: string } };
type CertificateBundle = { course: CourseCertificate[]; slm: SlmCertificate[]; requirements: Certification };
type RetentionRecord = { lesson_id: string; status: "scheduled" | "in_progress"; attempt_id: string | null };
type RecoverySummary = { eligible_count: number; regular_lessons_complete: boolean; can_generate: boolean; active: null | { lesson_id: string; status: string } };
type RecoveryAssignment = { lesson: { lesson_id: string; status: string; title: Record<AppLocale, string>; word_ids: string[] }; records: CurriculumWord[] };
type RemoteState<T> = { status: "loading" } | { status: "error" } | { status: "ready"; value: T };

type CurriculumPage = { words: CurriculumWord[]; nextCursor?: string | number | boolean };
type CurriculumService = Pick<LearningService, "getCurriculumWords">
  & Partial<Pick<LearningService,
    | "getLessonWords" | "getProgress" | "getProgressPage" | "saveProgress" | "getRetention" | "getRecovery"
    | "getCourseCertificates" | "getCourseCertificate" | "getCertificationRequirements" | "getSlmCertificates" | "getSlmCertificate" | "issueSlmCertificate"
    | "assignRecovery" | "getRecoveryAssignment"
    | "getSession" | "saveSession" | "getWritingPractice" | "createWritingPractice"
    | "startAssessment" | "getAssessment" | "saveAssessment" | "submitAssessment"
    | "startFinalExam" | "getFinalExam" | "saveFinalExamAnswer" | "submitFinalExam"
  >>;
type RadicalRecord = {
  id: string;
  radical: string;
  pinyin?: string;
  meaning_en?: string;
  meaning_ru?: string;
  meaning_tg?: string;
  verification_status?: string;
};

function readPage(value: unknown): CurriculumPage | null {
  if (!value || typeof value !== "object" || !Array.isArray((value as { records?: unknown }).records)) return null;
  const page = value as { records: unknown[]; next_cursor?: unknown };
  const nextCursor = page.next_cursor;
  if (nextCursor !== null && nextCursor !== undefined && typeof nextCursor !== "string" && typeof nextCursor !== "number" && typeof nextCursor !== "boolean") return null;
  const words = page.records.filter((row): row is CurriculumWord => {
    if (!row || typeof row !== "object") return false;
    const word = row as Record<string, unknown>;
    return typeof word.word_id === "string" && word.word_id.length > 0 && typeof word.hanzi === "string";
  });
  return { words, ...(nextCursor === null || nextCursor === undefined ? {} : { nextCursor }) };
}

function contentLocale(language: string | undefined): AppLocale | null {
  const normalized = language === "tj" ? "tg" : language;
  return normalized === "en" || normalized === "ru" || normalized === "tg" ? normalized : null;
}

function readProgress(value: unknown): ProgressRecord[] | null {
  if (!value || typeof value !== "object" || !Array.isArray((value as { progress?: unknown }).progress)) return null;
  const rows = (value as { progress: unknown[] }).progress;
  const valid = rows.every((row) => {
    if (!row || typeof row !== "object") return false;
    const record = row as Record<string, unknown>;
    return Number.isSafeInteger(record.level) && typeof record.word_id === "string" && record.word_id.length > 0
      && typeof record.state === "string" && Number.isSafeInteger(record.revision) && Number(record.revision) >= 0;
  });
  return valid ? rows as ProgressRecord[] : null;
}

function readProgressPage(value: unknown): { records: ProgressRecord[]; nextCursor: string | null } | null {
  const records = readProgress(value);
  if (!records || !value || typeof value !== "object") return null;
  const cursor = (value as { next_cursor?: unknown }).next_cursor;
  if (cursor !== null && (typeof cursor !== "string" || !cursor || records.at(-1)?.word_id !== cursor)) return null;
  return { records, nextCursor: cursor };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readRetention(value: unknown): RetentionRecord[] | null {
  if (!isRecord(value) || !Array.isArray(value.available)) return null;
  const valid = value.available.every((row) => isRecord(row) && typeof row.lesson_id === "string"
    && (row.status === "scheduled" || row.status === "in_progress")
    && (row.attempt_id === null || typeof row.attempt_id === "string"));
  return valid ? value.available as RetentionRecord[] : null;
}

function readRecoverySummary(value: unknown): RecoverySummary | null {
  if (!isRecord(value) || !Number.isSafeInteger(value.eligible_count) || typeof value.regular_lessons_complete !== "boolean"
    || typeof value.can_generate !== "boolean" || !(value.active === null || (isRecord(value.active) && typeof value.active.lesson_id === "string" && typeof value.active.status === "string"))) return null;
  return value as unknown as RecoverySummary;
}

function readCourseCertificates(value: unknown): CourseCertificate[] | null {
  if (!isRecord(value) || !Array.isArray(value.certificates) || value.certificates.some((row) => !isRecord(row) || typeof row.verification_id !== "string" || !Number.isSafeInteger(row.level) || !Number.isSafeInteger(row.issued_at) || typeof row.status !== "string")) return null;
  return value.certificates as CourseCertificate[];
}

function readSlmCertificates(value: unknown): SlmCertificate[] | null {
  if (!isRecord(value) || !Array.isArray(value.certificates) || value.certificates.some((row) => !isRecord(row) || typeof row.id !== "string" || typeof row.certificate_number !== "string" || !Number.isSafeInteger(row.level) || typeof row.exam_id !== "string" || typeof row.recipient_name !== "string" || !Number.isSafeInteger(row.issued_at))) return null;
  return value.certificates as SlmCertificate[];
}

function readCertification(value: unknown): Certification | null {
  if (!isRecord(value) || !isRecord(value.certification)) return null;
  const cert = value.certification;
  if (typeof cert.eligible !== "boolean" || typeof cert.policy_version !== "string" || !isRecord(cert.requirements)) return null;
  const requirements = cert.requirements;
  const validRequirement = (row: unknown): row is CertificationRequirement => isRecord(row) && Number.isSafeInteger(row.completed)
    && Number.isSafeInteger(row.total) && typeof row.threshold_percent === "number" && (row.percent === null || typeof row.percent === "number")
    && typeof row.available === "boolean" && typeof row.met === "boolean";
  if (!validRequirement(requirements.vocabulary_mastery) || !validRequirement(requirements.final_exam)) return null;
  return cert as unknown as Certification;
}

function readRecoveryAssignment(value: unknown): RecoveryAssignment | null {
  if (!isRecord(value) || !isRecord(value.lesson) || !Array.isArray(value.lesson.word_ids) || !Array.isArray(value.records)) return null;
  const lesson = value.lesson;
  if (typeof lesson.lesson_id !== "string" || typeof lesson.status !== "string" || !isRecord(lesson.title)) return null;
  const title = lesson.title;
  if (!["en", "ru", "tg"].every((locale) => typeof title[locale] === "string")) return null;
  const records = value.records.filter((row): row is CurriculumWord => isRecord(row) && typeof row.word_id === "string" && typeof row.hanzi === "string");
  const wordIds = lesson.word_ids as unknown as unknown[];
  if (!lesson.lesson_id.startsWith("recovery-") || records.length !== value.records.length || wordIds.length !== records.length || wordIds.some((id) => typeof id !== "string")
    || new Set(wordIds).size !== wordIds.length || records.some((record, index) => record.word_id !== wordIds[index])) return null;
  return { lesson: lesson as unknown as RecoveryAssignment["lesson"], records };
}

function readCertificateDetail(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value) || !isRecord(value.certificate)) return null;
  const certificate = value.certificate;
  if (!Number.isSafeInteger(certificate.level) || !Number.isSafeInteger(certificate.issued_at)
    || !(typeof certificate.verification_id === "string" || typeof certificate.id === "string")) return null;
  return certificate;
}

/**
 * Replaceable Concept A presentation for service-backed vocabulary. It owns
 * only ephemeral view selection; learner progress and grades remain remote.
 */
export function LearningWorkspace({ service, audio, audioSessionIdentity, loadWritingReference, initialLevel = 1, initialLessonId, initialView = "words", onSelectionChange, onViewChange }: {
  service: CurriculumService | null;
  audio?: AudioPort | null;
  audioSessionIdentity?: string;
  loadWritingReference?: WritingReferenceLoader;
  initialLevel?: number;
  initialLessonId?: string;
  initialView?: LearningView | "flashcards";
  onSelectionChange?: (selection: { level: number; lessonId: string | null }) => void;
  onViewChange?: (view: LearningView) => void;
}) {
  const referenceLoader = loadWritingReference ?? unavailableWritingReference;
  const { t, i18n } = useTranslation("learning");
  const [level, setLevel] = useState(HSK_LEVELS.includes(initialLevel) ? initialLevel : 1);
  const [selectedLessonId, setSelectedLessonId] = useState<string | null>(initialLessonId ?? null);
  const [state, setState] = useState<WorkspaceState>({ status: "loading" });
  const [view, setView] = useState<WorkspaceView>(initialView === "flashcards" ? "cards" : initialView);
  useEffect(() => {
    const routeView = initialView === "flashcards" ? "cards" : initialView;
    setView(routeView === "lesson" && !initialLessonId ? "words" : routeView);
  }, [initialLessonId, initialView]);
  function selectView(next: LearningView) {
    setView(next);
    onViewChange?.(next);
  }
  const [activeAssessment, setActiveAssessment] = useState<{ kind: "initial" | "delayed"; lessonId: string; attemptId?: string | null } | null>(null);
  const [cardIndex, setCardIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [radicalQuery, setRadicalQuery] = useState("");
  const [selectedRadicalId, setSelectedRadicalId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [progressReload, setProgressReload] = useState(0);
  const [progressState, setProgressState] = useState<ProgressState>({ status: "loading" });
  const progressPageRequest = useRef<AbortController | null>(null);
  const [progressNotice, setProgressNotice] = useState<"saved" | "conflict" | "error" | null>(null);
  const [savingWordId, setSavingWordId] = useState<string | null>(null);
  const [panelReload, setPanelReload] = useState(0);
  const [reviewState, setReviewState] = useState<RemoteState<RetentionRecord[]>>({ status: "loading" });
  const [recoveryState, setRecoveryState] = useState<RemoteState<RecoverySummary>>({ status: "loading" });
  const [certificateState, setCertificateState] = useState<RemoteState<CertificateBundle>>({ status: "loading" });
  const [recoveryAssignmentState, setRecoveryAssignmentState] = useState<RemoteState<RecoveryAssignment>>({ status: "loading" });
  const [recoveryAction, setRecoveryAction] = useState<"idle" | "saving" | "error">("idle");
  const [recoveryReload, setRecoveryReload] = useState(0);
  const [activeRecovery, setActiveRecovery] = useState<RecoveryAssignment | null>(null);
  const [certificateSelection, setCertificateSelection] = useState<{ type: "course" | "slm"; id: string } | null>(null);
  const [certificateDetailState, setCertificateDetailState] = useState<RemoteState<Record<string, unknown>>>({ status: "loading" });
  const [listeningStatus, setListeningStatus] = useState<"idle" | "loading" | "ready" | "unavailable">("idle");
  const [showListeningCharacters, setShowListeningCharacters] = useState(false);
  const requestGeneration = useRef(0);
  const pageRequest = useRef<AbortController | null>(null);
  const locale = contentLocale(i18n.resolvedLanguage ?? i18n.language);
  const availableLessons = useMemo(() => lessonsForLevel(level), [level]);
  const selectedLesson = availableLessons.find((lesson) => lesson.lesson_id === selectedLessonId) ?? null;
  const requestedPageKey = selectedLesson ? `lesson:${level}:${selectedLesson.lesson_id}` : `words:${level}`;
  const pageIsCurrent = state.status === "ready" && state.pageKey === requestedPageKey;
  const audioLevel = level as AudioLevel;
  const pageStatus = state.status === "ready" && !pageIsCurrent ? "loading" : state.status;
  useEffect(() => {
    if (view !== "listening" || !isListeningAvailable() || audio?.gate !== "approved" || !selectedLesson || !pageIsCurrent || state.status !== "ready" || state.words.length === 0) { setListeningStatus("idle"); return; }
    const controller = new AbortController();
    setListeningStatus("loading");
    void audio.loadManifest({ level: audioLevel, lesson_id: selectedLesson.lesson_id }, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setListeningStatus(result.ok ? "ready" : "unavailable");
    }).catch(() => { if (!controller.signal.aborted) setListeningStatus("unavailable"); });
    return () => controller.abort();
  }, [audio, audioLevel, audioSessionIdentity, pageIsCurrent, selectedLesson, state, view]);
  const reviewRows = reviewState.status === "ready" ? reviewState.value : [];
  const lessonService = service && typeof service.getSession === "function" && typeof service.saveSession === "function"
    && typeof service.getWritingPractice === "function" && typeof service.createWritingPractice === "function" ? service as Pick<LearningService, "getSession" | "saveSession" | "getWritingPractice" | "createWritingPractice"> : null;
  const assessmentService = service && typeof service.startAssessment === "function" && typeof service.getAssessment === "function"
    && typeof service.saveAssessment === "function" && typeof service.submitAssessment === "function" ? service as Pick<LearningService, "startAssessment" | "getAssessment" | "saveAssessment" | "submitAssessment"> : null;
  const finalExamService = service && typeof service.startFinalExam === "function" && typeof service.getFinalExam === "function"
    && typeof service.saveFinalExamAnswer === "function" && typeof service.submitFinalExam === "function" ? service as Pick<LearningService, "startFinalExam" | "getFinalExam" | "saveFinalExamAnswer" | "submitFinalExam"> : null;
  const assessmentCatalogLesson = activeAssessment ? lessonsForLevel(level).find((lesson) => lesson.lesson_id === activeAssessment.lessonId) : null;
  const assessmentTitle = activeRecovery && activeAssessment?.lessonId === activeRecovery.lesson.lesson_id
    ? (locale ? activeRecovery.lesson.title[locale] : activeRecovery.lesson.lesson_id)
    : assessmentCatalogLesson && locale ? localizedLessonTitle(assessmentCatalogLesson, locale) ?? activeAssessment?.lessonId ?? "" : activeAssessment?.lessonId ?? "";

  useEffect(() => {
    setLevel(HSK_LEVELS.includes(initialLevel) ? initialLevel : 1);
  }, [initialLevel]);

  useEffect(() => {
    if (initialLessonId === undefined) return;
    setSelectedLessonId(lessonsForLevel(level).some((lesson) => lesson.lesson_id === initialLessonId) ? initialLessonId : null);
  }, [initialLessonId, level]);

  useEffect(() => {
    onSelectionChange?.({ level, lessonId: selectedLessonId });
  }, [level, onSelectionChange, selectedLessonId]);

  useEffect(() => {
    const controller = new AbortController();
    pageRequest.current?.abort();
    pageRequest.current = controller;
    const generation = ++requestGeneration.current;
    let active = true;
    setState({ status: "loading" });
    setCardIndex(0);
    setRevealed(false);
    if (!service) {
      setState({ status: "error" });
      return () => { active = false; };
    }
    if (selectedLesson && typeof service.getLessonWords !== "function") {
      setState({ status: "error" });
      return () => { active = false; controller.abort(); };
    }
    const pageResult = selectedLesson
      ? service.getLessonWords!({ level, lessonId: selectedLesson.lesson_id, signal: controller.signal })
      : service.getCurriculumWords({ level, limit: 50 }, controller.signal);
    void pageResult.then((result) => {
      if (!active || requestGeneration.current !== generation) return;
      if (!result.ok) {
        setState({ status: "error" });
        return;
      }
      const page = readPage(result.value);
      setState(page ? { status: "ready", pageKey: requestedPageKey, ...page, loadingMore: false, moreError: false } : { status: "error" });
    }).catch(() => {
      if (active && requestGeneration.current === generation) setState({ status: "error" });
    });
    return () => {
      active = false;
      controller.abort();
      pageRequest.current?.abort();
      pageRequest.current = null;
      if (requestGeneration.current === generation) requestGeneration.current++;
    };
  }, [level, reloadKey, requestedPageKey, selectedLesson, service]);

  useEffect(() => {
    if (view !== "progress") return;
    const controller = new AbortController();
    let active = true;
    setProgressState({ status: "loading" });
    if (typeof service?.getProgress !== "function") {
      setProgressState({ status: "error" });
      return () => { active = false; controller.abort(); };
    }
    const request = service.getProgressPage
      ? service.getProgressPage({ level, signal: controller.signal })
      : service.getProgress({ level, signal: controller.signal });
    void request.then((result) => {
      if (!active) return;
      if (!result.ok) {
        setProgressState({ status: "error" });
        return;
      }
      const page = service.getProgressPage ? readProgressPage(result.value)
        : { records: readProgress(result.value), nextCursor: null };
      setProgressState(page?.records ? { status: "ready", records: page.records, nextCursor: page.nextCursor, more: "idle" } : { status: "error" });
    }).catch(() => {
      if (active) setProgressState({ status: "error" });
    });
    return () => { active = false; controller.abort(); progressPageRequest.current?.abort(); progressPageRequest.current = null; };
  }, [level, progressReload, service, view]);

  useEffect(() => {
    if (view !== "review") return;
    const controller = new AbortController();
    let active = true;
    setReviewState({ status: "loading" });
    if (typeof service?.getRetention !== "function") {
      setReviewState({ status: "error" });
      return () => { active = false; controller.abort(); };
    }
    void service.getRetention({ level, signal: controller.signal }).then((result) => {
      if (!active) return;
      if (!result.ok) { setReviewState({ status: "error" }); return; }
      const records = readRetention(result.value);
      setReviewState(records ? { status: "ready", value: records } : { status: "error" });
    }).catch(() => { if (active) setReviewState({ status: "error" }); });
    return () => { active = false; controller.abort(); };
  }, [level, panelReload, service, view]);

  useEffect(() => {
    if (view !== "recovery") return;
    const controller = new AbortController();
    let active = true;
    setRecoveryState({ status: "loading" });
    if (typeof service?.getRecovery !== "function") {
      setRecoveryState({ status: "error" });
      return () => { active = false; controller.abort(); };
    }
    void service.getRecovery({ level, signal: controller.signal }).then((result) => {
      if (!active) return;
      if (!result.ok) { setRecoveryState({ status: "error" }); return; }
      const summary = readRecoverySummary(result.value);
      setRecoveryState(summary ? { status: "ready", value: summary } : { status: "error" });
    }).catch(() => { if (active) setRecoveryState({ status: "error" }); });
    return () => { active = false; controller.abort(); };
  }, [level, panelReload, recoveryReload, service, view]);

  useEffect(() => {
    if (view !== "recovery" || recoveryState.status !== "ready" || !recoveryState.value.active) return;
    const controller = new AbortController();
    let active = true;
    const lessonId = recoveryState.value.active.lesson_id;
    setRecoveryAssignmentState({ status: "loading" });
    if (typeof service?.getRecoveryAssignment !== "function") {
      setRecoveryAssignmentState({ status: "error" });
      return () => { active = false; controller.abort(); };
    }
    void service.getRecoveryAssignment({ lessonId, level, signal: controller.signal }).then((result) => {
      if (!active) return;
      const assignment = result.ok ? readRecoveryAssignment(result.value) : null;
      setRecoveryAssignmentState(assignment?.lesson.lesson_id === lessonId ? { status: "ready", value: assignment } : { status: "error" });
    }).catch(() => { if (active) setRecoveryAssignmentState({ status: "error" }); });
    return () => { active = false; controller.abort(); };
  }, [level, recoveryReload, recoveryState, service, view]);

  useEffect(() => {
    if (view !== "certificates") return;
    const controller = new AbortController();
    let active = true;
    setCertificateState({ status: "loading" });
    const { getCourseCertificates, getSlmCertificates, getCertificationRequirements } = service ?? {};
    if (typeof getCourseCertificates !== "function" || typeof getSlmCertificates !== "function" || typeof getCertificationRequirements !== "function") {
      setCertificateState({ status: "error" });
      return () => { active = false; controller.abort(); };
    }
    void Promise.all([
      getCourseCertificates(controller.signal),
      getSlmCertificates(controller.signal),
      getCertificationRequirements({ level, signal: controller.signal }),
    ]).then(([courseResult, slmResult, requirementsResult]) => {
      if (!active) return;
      if (!courseResult.ok || !slmResult.ok || !requirementsResult.ok) { setCertificateState({ status: "error" }); return; }
      const course = readCourseCertificates(courseResult.value);
      const slm = readSlmCertificates(slmResult.value);
      const requirements = readCertification(requirementsResult.value);
      setCertificateState(course && slm && requirements
        ? { status: "ready", value: { course, slm, requirements } }
        : { status: "error" });
    }).catch(() => { if (active) setCertificateState({ status: "error" }); });
    return () => { active = false; controller.abort(); };
  }, [level, panelReload, service, view]);


  useEffect(() => {
    if (view !== "certificates" || !certificateSelection) return;
    const controller = new AbortController();
    let active = true;
    setCertificateDetailState({ status: "loading" });
    const request = certificateSelection.type === "course"
      ? service?.getCourseCertificate?.({ verification_id: certificateSelection.id, signal: controller.signal })
      : service?.getSlmCertificate?.({ certificateId: certificateSelection.id, signal: controller.signal });
    if (!request) {
      setCertificateDetailState({ status: "error" });
      return () => { active = false; controller.abort(); };
    }
    void request.then((result) => {
      if (!active) return;
      const detail = result.ok ? readCertificateDetail(result.value) : null;
      const hasId = detail && (certificateSelection.type === "course" ? detail.verification_id === certificateSelection.id : detail.id === certificateSelection.id);
      setCertificateDetailState(hasId ? { status: "ready", value: detail } : { status: "error" });
    }).catch(() => { if (active) setCertificateDetailState({ status: "error" }); });
    return () => { active = false; controller.abort(); };
  }, [certificateSelection, service, view]);

  async function loadMore() {
    if (!service || selectedLesson || !pageIsCurrent || state.status !== "ready" || state.nextCursor === undefined || state.loadingMore) return;
    const generation = requestGeneration.current;
    const controller = new AbortController();
    pageRequest.current?.abort();
    pageRequest.current = controller;
    const cursor = state.nextCursor;
    setState({ ...state, loadingMore: true, moreError: false });
    try {
      const result = await service.getCurriculumWords({ level, cursor, limit: 50 }, controller.signal);
      if (requestGeneration.current !== generation) return;
      if (!result.ok) {
        setState((current) => current.status === "ready" ? { ...current, loadingMore: false, moreError: true } : current);
        return;
      }
      const page = readPage(result.value);
      if (!page) {
        setState((current) => current.status === "ready" ? { ...current, loadingMore: false, moreError: true } : current);
        return;
      }
      setState((current) => current.status === "ready"
        ? { ...current, words: [...current.words, ...page.words], nextCursor: page.nextCursor, loadingMore: false, moreError: false }
        : current);
    } catch {
      if (requestGeneration.current === generation) {
        setState((current) => current.status === "ready" ? { ...current, loadingMore: false, moreError: true } : current);
      }
    }
  }

  async function loadMoreProgress() {
    if (!service?.getProgressPage || progressState.status !== "ready" || !progressState.nextCursor || progressPageRequest.current) return;
    const cursor = progressState.nextCursor;
    const controller = new AbortController();
    progressPageRequest.current = controller;
    setProgressState({ ...progressState, more: "loading" });
    try {
      const result = await service.getProgressPage({ level, cursor, signal: controller.signal });
      if (controller.signal.aborted) return;
      const page = result.ok ? readProgressPage(result.value) : null;
      if (!page || page.nextCursor === cursor || page.records.some(row => row.level !== level || row.word_id <= cursor)) {
        setProgressState(current => current.status === "ready" ? { ...current, more: "error" } : current);
        return;
      }
      setProgressState(current => current.status === "ready"
        ? { status: "ready", records: [...current.records, ...page.records], nextCursor: page.nextCursor, more: "idle" } : current);
    } catch {
      if (!controller.signal.aborted) setProgressState(current => current.status === "ready" ? { ...current, more: "error" } : current);
    } finally {
      if (progressPageRequest.current === controller) progressPageRequest.current = null;
    }
  }

  async function markLearning(record: ProgressRecord) {
    if (typeof service?.saveProgress !== "function" || savingWordId) return;
    setSavingWordId(record.word_id);
    setProgressNotice(null);
    try {
      const result = await service.saveProgress({
        level: record.level,
        word_id: record.word_id,
        state: "LEARNING",
        expected_revision: record.revision,
      });
      if (!result.ok) {
        setProgressNotice(result.error.status === 409 ? "conflict" : "error");
        return;
      }
      setProgressNotice("saved");
      setProgressReload((value) => value + 1);
    } catch {
      setProgressNotice("error");
    } finally {
      setSavingWordId(null);
    }
  }

  async function createRecoveryAssignment() {
    if (typeof service?.assignRecovery !== "function" || typeof service.getRecoveryAssignment !== "function" || recoveryAction === "saving") return;
    setRecoveryAction("saving");
    setRecoveryAssignmentState({ status: "loading" });
    try {
      const created = await service.assignRecovery({ level });
      if (!created.ok || !isRecord(created.value) || typeof created.value.lesson_id !== "string" || !created.value.lesson_id.startsWith("recovery-")) throw new Error("recovery_creation_failed");
      const lessonId = created.value.lesson_id;
      const detailResult = await service.getRecoveryAssignment({ lessonId, level });
      const assignment = detailResult.ok ? readRecoveryAssignment(detailResult.value) : null;
      if (!assignment || assignment.lesson.lesson_id !== lessonId) throw new Error("recovery_detail_failed");
      setRecoveryAssignmentState({ status: "ready", value: assignment });
      setRecoveryReload((value) => value + 1);
      setRecoveryAction("idle");
    } catch {
      setRecoveryAssignmentState({ status: "error" });
      setRecoveryAction("error");
    }
  }

  const words = pageIsCurrent ? state.words : [];
  const currentWord = words[cardIndex];
  const card = useMemo(() => currentWord && locale ? createFlashcard(currentWord, locale) : null, [currentWord, locale]);
  const cardPosition = t("cards.position", { current: cardIndex + 1, total: words.length });
  const radicalRows = RADICALS as RadicalRecord[];
  const visibleRadicals = useMemo(() => {
    const query = radicalQuery.trim().toLocaleLowerCase(locale ?? undefined);
    if (!query) return radicalRows;
    return radicalRows.filter((radical) => [radical.id, radical.radical, radical.pinyin, radical.meaning_en, radical.meaning_ru, radical.meaning_tg]
      .some((value) => typeof value === "string" && value.toLocaleLowerCase(locale ?? undefined).includes(query)));
  }, [radicalQuery, locale, radicalRows]);
  const selectedRadical = visibleRadicals.find((radical) => radical.id === selectedRadicalId) ?? visibleRadicals[0] ?? null;
  const lessonFlowLessonId = activeRecovery?.lesson.lesson_id ?? selectedLesson?.lesson_id ?? null;
  const lessonFlowTitle = activeRecovery ? (locale ? activeRecovery.lesson.title[locale] : activeRecovery.lesson.lesson_id)
    : selectedLesson ? (locale ? localizedLessonTitle(selectedLesson, locale) ?? selectedLesson.lesson_id : selectedLesson.lesson_id) : "";
  const lessonFlowWords = activeRecovery ? activeRecovery.records : pageIsCurrent ? state.words : [];

  function radicalMeaning(radical: RadicalRecord) {
    if (locale === "en") return radical.meaning_en ?? null;
    if (locale === "ru") return radical.meaning_ru ?? null;
    if (locale === "tg") return radical.meaning_tg ?? null;
    return null;
  }

  return (
    <section className="learning-workspace" aria-labelledby="learning-title">
      <header className="learning-page-header">
        <div>
          <h1 id="learning-title">{t("page.title")}</h1>
          <p className="learning-page-description">{t("page.description")}</p>
        </div>
        <label className="learning-level-control">
          <span>{t("levels.label")}</span>
          <select
            value={level}
            aria-label={t("accessibility.levelSelect")}
            onChange={(event) => { setSelectedLessonId(null); setActiveAssessment(null); setActiveRecovery(null); setLevel(Number(event.currentTarget.value)); }}
          >
            {HSK_LEVELS.map((value) => <option value={value} key={value}>{t("levels.option", { level: value })}</option>)}
          </select>
        </label>
        <label className="learning-lesson-control">
          <span>{t("lessons.label")}</span>
          <select
            value={selectedLessonId ?? ""}
            aria-label={t("accessibility.lessonSelect")}
            disabled={!locale}
            onChange={(event) => { setSelectedLessonId(event.currentTarget.value || null); setActiveAssessment(null); setActiveRecovery(null); selectView("words"); }}
          >
            <option value="">{t("lessons.select")}</option>
            {availableLessons.map((lesson) => (
              <option value={lesson.lesson_id} key={lesson.lesson_id}>
                {locale ? localizedLessonTitle(lesson, locale) ?? lesson.lesson_id : lesson.lesson_id}
              </option>
            ))}
          </select>
        </label>
      </header>

      <p className="learning-ownership-note">{t("page.ownershipNotice")}</p>

      <section className="learning-content-card" aria-labelledby="learning-vocabulary-title">
        <div className="learning-content-heading">
          <div>
            {view !== "radicals" ? <p className="learning-eyebrow">{t("levels.option", { level })}</p> : null}
            <h2 id="learning-vocabulary-title">{view === "radicals" ? t("radicals.label") : view === "cards" ? t("cards.label") : view === "progress" ? t("progress.label") : view === "review" ? t("review.label") : view === "recovery" ? t("recovery.label") : view === "certificates" ? t("certificates.label") : view === "lesson" ? t("lessonFlow.label") : view === "assessment" ? t("assessment.label") : view === "finalExam" ? t("finalExam.label") : view === "listening" ? t("listening.label") : t("words.label")}</h2>
          </div>
          <div className="learning-view-switch" role="group" aria-label={t("page.title")}>
            <button type="button" aria-pressed={view === "words"} onClick={() => selectView("words")}>
              {t("words.label")}
            </button>
            <button type="button" aria-pressed={view === "cards"} onClick={() => { selectView("cards"); setRevealed(false); }}>
              {t("cards.label")}
            </button>
            <button type="button" aria-pressed={view === "radicals"} onClick={() => selectView("radicals")}>
              {t("radicals.label")}
            </button>
            <button type="button" aria-pressed={view === "progress"} onClick={() => { setProgressNotice(null); selectView("progress"); }}>
              {t("progress.label")}
            </button>
            <button type="button" aria-pressed={view === "review"} onClick={() => selectView("review")}>
              {t("review.label")}
            </button>
            <button type="button" aria-pressed={view === "recovery"} onClick={() => selectView("recovery")}>
              {t("recovery.label")}
            </button>
            <button type="button" aria-pressed={view === "certificates"} onClick={() => selectView("certificates")}>
              {t("certificates.label")}
            </button>
            <button type="button" aria-pressed={view === "finalExam"} onClick={() => selectView("finalExam")}>{t("finalExam.label")}</button>
            {isListeningAvailable() && audio?.gate === "approved" && selectedLesson && pageIsCurrent && words.length > 0 ? <button type="button" aria-pressed={view === "listening"} onClick={() => selectView("listening")}>{t("listening.label")}</button> : null}
            {selectedLesson || activeRecovery ? <button type="button" aria-pressed={view === "lesson"} onClick={() => selectView("lesson")}>{t("lessonFlow.label")}</button> : null}
            {activeAssessment ? <button type="button" aria-pressed={view === "assessment"} onClick={() => setView("assessment")}>{t("assessment.label")}</button> : null}
          </div>
        </div>

        {(view === "words" || view === "cards") && pageStatus === "loading" ? <p className="learning-state" role="status">{t("words.loading")}</p> : null}
        {(view === "words" || view === "cards") && pageStatus === "error" ? (
          <div className="learning-state learning-state-error" role="alert">
            <span>{t(service ? "common.unavailable" : "common.adapterUnavailable")}</span>
            {service ? <button type="button" onClick={() => setReloadKey((key) => key + 1)}>{t("common.retry")}</button> : null}
          </div>
        ) : null}
        {(view === "words" || view === "cards") && pageIsCurrent && words.length === 0 ? <p className="learning-state" role="status">{t("words.empty")}</p> : null}

        {view === "lesson" && lessonFlowLessonId && (activeRecovery || pageIsCurrent || (selectedLesson && lessonService && pageStatus === "loading")) ? (
          <LessonFlow
            service={lessonService}
            audio={audio}
            audioSessionIdentity={audioSessionIdentity}
            loadWritingReference={referenceLoader}
            level={level}
            lessonId={lessonFlowLessonId}
            lessonTitle={lessonFlowTitle}
            words={lessonFlowWords}
            contentLoading={!activeRecovery && pageStatus === "loading"}
            locale={locale}
            onStartAssessment={() => { setActiveAssessment({ kind: "initial", lessonId: lessonFlowLessonId }); setView("assessment"); }}
          />
        ) : null}
        {view === "lesson" && !activeRecovery && pageStatus === "loading" && !(selectedLesson && lessonService) ? <p className="learning-state" role="status">{t("words.loading")}</p> : null}
        {view === "lesson" && !activeRecovery && pageStatus === "error" ? <p className="learning-state learning-state-error" role="alert">{t("common.unavailable")}</p> : null}
        {view === "assessment" && activeAssessment ? (
          <AssessmentFlow
            service={assessmentService}
            level={level}
            lessonId={activeAssessment.lessonId}
            lessonTitle={assessmentTitle}
            kind={activeAssessment.kind}
            initialAttemptId={activeAssessment.attemptId}
            locale={locale}
            onClose={() => { selectView(activeAssessment.kind === "delayed" ? "review" : "lesson"); setActiveAssessment(null); }}
          />
        ) : null}
        {view === "finalExam" ? <FinalExamFlow key={level} service={finalExamService} level={level} locale={locale} onClose={() => selectView("words")} /> : null}
        {view === "listening" && isListeningAvailable() && audio?.gate === "approved" ? (
          <section className="learning-domain-panel" aria-label={t("listening.label")}>
            {!selectedLesson ? <p role="status">{t("listening.chooseLesson")}</p> : listeningStatus === "loading" ? <p role="status">{t("listening.loading")}</p> : listeningStatus === "unavailable" ? <p role="status">{t("listening.empty")}</p> : listeningStatus === "ready" ? (
              <ul className="learning-word-list">{lessonFlowWords.filter((word) => { const id = asAudioWordId(word.word_id); return id !== null && audio.canPlay(id, audioLevel); }).length === 0 ? <li className="learning-state" role="status">{t("listening.empty")}</li> : lessonFlowWords.filter((word) => { const id = asAudioWordId(word.word_id); return id !== null && audio.canPlay(id, audioLevel); }).map((word) => <li className="learning-word-row" key={word.word_id}><span className="learning-hanzi" lang="zh-Hans">{word.hanzi}</span><span className="learning-word-details">{word.pinyin ? <span className="learning-pinyin">{word.pinyin}</span> : null}<PronunciationPlayer key={`${audioSessionIdentity ?? "session"}:${word.word_id}`} audio={audio} wordId={word.word_id} level={audioLevel} lessonId={selectedLesson?.lesson_id} /></span></li>)}</ul>
            ) : null}
            {selectedLesson && pageIsCurrent ? <ListeningPracticeClips key={`${audioSessionIdentity ?? "session"}:${level}:${selectedLesson.lesson_id}`} audio={audio} level={audioLevel} lessonId={selectedLesson.lesson_id} label={t("listening.label")} moreLabel={t("listening.more")} /> : null}
            <button type="button" aria-expanded={showListeningCharacters} onClick={() => setShowListeningCharacters(value => !value)}>{t("listening.characters")}</button>
            {showListeningCharacters ? <ListeningPracticeClips key={`${audioSessionIdentity ?? "session"}:characters`} audio={audio} level={audioLevel} label={t("listening.characters")} moreLabel={t("listening.more")} /> : null}
          </section>
        ) : null}

        {pageIsCurrent && words.length > 0 && view === "words" ? (
          <ul className="learning-word-list" aria-label={t("accessibility.vocabularyList")}>
            {words.map((word) => {
              const meaning = locale ? localizedMeaning(word, locale) : null;
              return (
                <li className="learning-word-row" key={word.word_id} data-word-id={word.word_id}>
                  <span className="learning-hanzi" lang="zh-Hans">{word.hanzi}</span>
                  <span className="learning-word-details">
                    {word.pinyin ? <span className="learning-pinyin" lang="zh-Latn-pinyin">{word.pinyin}</span> : null}
                    {meaning ? <span className="learning-meaning">{meaning}</span> : null}
                    <PronunciationPlayer key={`${audioSessionIdentity ?? "session"}:${word.word_id}`} audio={audio} wordId={word.word_id} level={audioLevel} />
                    <WordExamples key={`${audioSessionIdentity ?? "session"}:${word.word_id}:examples`} examples={word.examples_en} wordId={word.word_id} level={audioLevel} locale={locale} audio={audio} />
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}

        {pageIsCurrent && words.length > 0 && view === "cards" && currentWord && card ? (
          <div className="learning-flashcard-stage">
            <article className="learning-flashcard" aria-live="polite" data-word-id={currentWord.word_id}>
              <p className="learning-eyebrow">{cardPosition}</p>
              <strong className="learning-flashcard-hanzi" lang="zh-Hans">{String(card.front ?? "")}</strong>
              {revealed ? (
                <div className="learning-flashcard-answer">
                  <span className="learning-pinyin" lang="zh-Latn-pinyin">{String(card.back.pinyin ?? "")}</span>
                  {card.back.meaning ? <span className="learning-meaning">{String(card.back.meaning)}</span> : null}
                  <PronunciationPlayer key={`${audioSessionIdentity ?? "session"}:${currentWord.word_id}`} audio={audio} wordId={currentWord.word_id} level={audioLevel} />
                  <WordExamples key={`${audioSessionIdentity ?? "session"}:${currentWord.word_id}:examples`} examples={currentWord.examples_en} wordId={currentWord.word_id} level={audioLevel} locale={locale} audio={audio} />
                </div>
              ) : null}
              <button className="learning-primary-action" type="button" onClick={() => setRevealed((value) => !value)}>
                {revealed ? t("cards.close") : t("cards.reveal")}
              </button>
            </article>
            <nav className="learning-card-navigation" aria-label={t("cards.label")}>
              <button type="button" disabled={cardIndex === 0} onClick={() => { setCardIndex((index) => advanceCard(index, -1, words.length)); setRevealed(false); }}>
                {t("cards.previous")}
              </button>
              <span aria-live="polite">{cardPosition}</span>
              <button type="button" disabled={cardIndex >= words.length - 1} onClick={() => { setCardIndex((index) => advanceCard(index, 1, words.length)); setRevealed(false); }}>
                {t("cards.next")}
              </button>
            </nav>
          </div>
        ) : null}

        {view === "radicals" ? (
          <section className="learning-radical-browser" aria-label={t("radicals.label")}>
            <div className="learning-radical-search-row">
              <label className="learning-radical-search">
                <span>{t("radicals.search")}</span>
                <input value={radicalQuery} onChange={(event) => setRadicalQuery(event.currentTarget.value)} />
              </label>
              <p className="learning-radical-count" aria-live="polite">{t("radicals.count", { count: visibleRadicals.length })}</p>
            </div>
            <div className="learning-radical-layout">
              <ul className="learning-radical-list" aria-label={t("radicals.label")}>
                {visibleRadicals.map((radical) => {
                  const meaning = radicalMeaning(radical);
                  return (
                    <li key={radical.id}>
                      <button
                        className="learning-radical-choice"
                        type="button"
                        aria-pressed={selectedRadical?.id === radical.id}
                        aria-label={[radical.radical, radical.pinyin, meaning].filter(Boolean).join(", ")}
                        data-radical-id={radical.id}
                        onClick={() => setSelectedRadicalId(radical.id)}
                      >
                        <span lang="zh-Hans">{radical.radical}</span>
                        {meaning ? <small>{meaning}</small> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {selectedRadical ? (
                <article className="learning-radical-detail">
                  <strong className="learning-radical-glyph" lang="zh-Hans">{selectedRadical.radical}</strong>
                  {selectedRadical.pinyin ? <span className="learning-pinyin" lang="zh-Latn-pinyin">{selectedRadical.pinyin}</span> : null}
                  {radicalMeaning(selectedRadical) ? <span className="learning-meaning">{radicalMeaning(selectedRadical)}</span> : null}
                  {!radicalExampleStatus(selectedRadical).mayLabelHumanApproved ? <p className="learning-radical-review-note">{t("radicals.review")}</p> : null}
                  {locale === "tg" ? <p className="learning-radical-review-note">{t("radicals.tajikPending")}</p> : null}
                </article>
              ) : <p className="learning-state" role="status">{t("radicals.empty")}</p>}
            </div>
          </section>
        ) : null}

        {view === "review" ? (
          <section className="learning-domain-panel" aria-label={t("accessibility.reviewQueue")}>
            <p className="learning-panel-note">{t("review.serverNotice")}</p>
            {reviewState.status === "loading" ? <p className="learning-state" role="status">{t("review.loading")}</p> : null}
            {reviewState.status === "error" ? (
              <div className="learning-state learning-state-error" role="alert">
                <span>{t(service?.getRetention ? "common.unavailable" : "common.adapterUnavailable")}</span>
                {service?.getRetention ? <button type="button" onClick={() => setPanelReload((value) => value + 1)}>{t("common.retry")}</button> : null}
              </div>
            ) : null}
            {reviewState.status === "ready" && reviewRows.length === 0 ? <p className="learning-state" role="status">{t("review.empty")}</p> : null}
            {reviewState.status === "ready" && reviewRows.length > 0 ? (
              <>
                <p role="status">{t("review.queueCount", { count: reviewRows.length })}</p>
                <ul className="learning-domain-list">
                  {reviewRows.map((row) => {
                    const sourceLesson = lessonsForLevel(level).find((lesson) => lesson.lesson_id === row.lesson_id);
                    const title = sourceLesson && locale ? localizedLessonTitle(sourceLesson, locale) ?? row.lesson_id : row.lesson_id;
                    return <li className="learning-domain-row" key={row.lesson_id} data-lesson-id={row.lesson_id}>
                      <div><strong>{title}</strong><span>{t("review.status", { status: row.status })}</span></div>
                      <button type="button" onClick={() => { setSelectedLessonId(row.lesson_id); setActiveRecovery(null); setActiveAssessment({ kind: "delayed", lessonId: row.lesson_id, attemptId: row.attempt_id }); setView("assessment"); }}>
                        {row.status === "in_progress" ? t("review.resume") : t("review.start")}
                      </button>
                    </li>;
                  })}
                </ul>
              </>
            ) : null}
          </section>
        ) : null}

        {view === "recovery" ? (
          <section className="learning-domain-panel" aria-label={t("recovery.label")}>
            <p className="learning-panel-note">{t("recovery.serverNotice")}</p>
            {recoveryState.status === "loading" ? <p className="learning-state" role="status">{t("recovery.loading")}</p> : null}
            {recoveryState.status === "error" ? (
              <div className="learning-state learning-state-error" role="alert">
                <span>{t(service?.getRecovery ? "common.unavailable" : "common.adapterUnavailable")}</span>
                {service?.getRecovery ? <button type="button" onClick={() => setPanelReload((value) => value + 1)}>{t("common.retry")}</button> : null}
              </div>
            ) : null}
            {recoveryState.status === "ready" ? (
              <div className="learning-recovery-summary">
                <p role="status">{t("recovery.eligibleCount", { count: recoveryState.value.eligible_count })}</p>
                <p>{t(recoveryState.value.regular_lessons_complete ? "recovery.regularComplete" : "recovery.regularIncomplete")}</p>
                {recoveryState.value.active ? <p>{t("recovery.active")}</p> : null}
                {recoveryState.value.can_generate && !recoveryState.value.active ? (
                  <button className="learning-primary-action" type="button" disabled={recoveryAction === "saving"} onClick={() => void createRecoveryAssignment()}>
                    {recoveryAction === "saving" ? t("recovery.assigning") : t("recovery.assign")}
                  </button>
                ) : null}
                {!recoveryState.value.can_generate && !recoveryState.value.active ? <p>{t("recovery.notAvailable")}</p> : null}
                {recoveryAction === "error" ? <p role="alert">{t("recovery.assignmentError")}</p> : null}
                {recoveryState.value.active ? (
                  <>
                    {recoveryAssignmentState.status === "loading" ? <p role="status">{t("recovery.loadingAssignment")}</p> : null}
                    {recoveryAssignmentState.status === "error" ? <p role="alert">{t("recovery.assignmentError")}</p> : null}
                  </>
                ) : null}
                {recoveryAssignmentState.status === "ready" ? (
                  <section className="learning-recovery-assignment" aria-label={t("recovery.assignmentWords")}>
                    <h3>{locale ? recoveryAssignmentState.value.lesson.title[locale] : recoveryAssignmentState.value.lesson.lesson_id}</h3>
                    <p>{t("recovery.assignmentLesson", { lessonId: recoveryAssignmentState.value.lesson.lesson_id })}</p>
                    <p>{t("recovery.wordCount", { count: recoveryAssignmentState.value.records.length })}</p>
                    <ul className="learning-word-list">
                      {recoveryAssignmentState.value.records.map((word) => <li className="learning-word-row" data-word-id={word.word_id} key={word.word_id}>
                        <span className="learning-hanzi" lang="zh-Hans">{word.hanzi}</span>
                        <span className="learning-word-details"><span>{word.word_id}</span>{word.pinyin ? <span className="learning-pinyin" lang="zh-Latn-pinyin">{word.pinyin}</span> : null}{locale ? localizedMeaning(word, locale) : null}</span>
                      </li>)}
                    </ul>
                    <button className="learning-primary-action" type="button" onClick={() => { setActiveRecovery(recoveryAssignmentState.value); setSelectedLessonId(null); setActiveAssessment(null); selectView("lesson"); }}>{t("recovery.openLesson")}</button>
                  </section>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        {view === "certificates" ? (
          <section className="learning-domain-panel" aria-label={t("accessibility.certificateList")}>
            {certificateState.status === "loading" ? <p className="learning-state" role="status">{t("certificates.loading")}</p> : null}
            {certificateState.status === "error" ? (
              <div className="learning-state learning-state-error" role="alert">
                <span>{t(service?.getCourseCertificates && service?.getSlmCertificates && service?.getCertificationRequirements ? "common.unavailable" : "common.adapterUnavailable")}</span>
                {service?.getCourseCertificates ? <button type="button" onClick={() => setPanelReload((value) => value + 1)}>{t("common.retry")}</button> : null}
              </div>
            ) : null}
            {certificateState.status === "ready" ? (
              <>
                <section className="learning-requirements" aria-label={t("certificates.requirements")}>
                  <h3>{t("certificates.requirements")}</h3>
                  <p>{t("levels.option", { level })}</p>
                  <p role="status">{certificateState.value.requirements.eligible ? t("certificates.eligible") : t("certificates.notEligible")}</p>
                  {(["vocabulary_mastery", "final_exam"] as const).map((key) => {
                    const requirement = certificateState.value.requirements.requirements[key];
                    return <p key={key} data-requirement={key}>
                      {t(key === "vocabulary_mastery" ? "certificates.vocabularyRequirement" : "certificates.finalExamRequirement")}: {t("certificates.requirementProgress", { completed: requirement.completed, total: requirement.total, threshold: requirement.threshold_percent })}
                    </p>;
                  })}
                  {certificateState.value.requirements.evidence?.final_exam_format === "legacy_exam_not_eligible_for_new_award" ? <p>{t("certificates.legacyExamFormat")}</p> : null}
                  <p className="learning-panel-note">{t("certificates.serverNotice")}</p>
                </section>
                <div className="learning-certificate-columns">
                  <section aria-label={t("certificates.courseList")}>
                    <h3>{t("certificates.courseList")}</h3>
                    <p>{t("certificates.recordCount", { count: certificateState.value.course.length })}</p>
                    {certificateState.value.course.length === 0 ? <p>{t("certificates.empty")}</p> : null}
                    <ul className="learning-domain-list">
                      {certificateState.value.course.map((certificate) => <li className="learning-domain-row" key={certificate.verification_id} data-certificate-id={certificate.verification_id}>
                        <div><strong>{t("levels.option", { level: certificate.level })}</strong><span>{t("certificates.status", { status: certificate.status })}</span><span>{t("certificates.identifier")}: {certificate.verification_id}</span></div>
                        <button type="button" onClick={() => setCertificateSelection({ type: "course", id: certificate.verification_id })}>{t("certificates.details")}</button>
                      </li>)}
                    </ul>
                  </section>
                  <section aria-label={t("certificates.slmList")}>
                    <h3>{t("certificates.slmList")}</h3>
                    <p>{t("certificates.recordCount", { count: certificateState.value.slm.length })}</p>
                    {certificateState.value.slm.length === 0 ? <p>{t("certificates.empty")}</p> : null}
                    <ul className="learning-domain-list">
                      {certificateState.value.slm.map((certificate) => <li className="learning-domain-row" key={certificate.id} data-certificate-id={certificate.id}>
                        <div><strong>{t("levels.option", { level: certificate.level })}</strong><span>{t("certificates.certificateNumber", { value: certificate.certificate_number })}</span><span>{t("certificates.recipient", { name: certificate.recipient_name })}</span></div>
                        <button type="button" onClick={() => setCertificateSelection({ type: "slm", id: certificate.id })}>{t("certificates.details")}</button>
                      </li>)}
                    </ul>
                  </section>
                </div>
                <section className="learning-certificate-detail" aria-label={t("certificates.detail")}>
                  <h3>{t("certificates.detail")}</h3>
                  {!certificateSelection ? <p role="status">{t("certificates.selectDetail")}</p> : null}
                  {certificateDetailState.status === "loading" && certificateSelection ? <p role="status">{t("certificates.detailLoading")}</p> : null}
                  {certificateDetailState.status === "error" && certificateSelection ? <p role="alert">{t("certificates.detailError")}</p> : null}
                  {certificateDetailState.status === "ready" ? (
                    <dl>
                      {typeof certificateDetailState.value.verification_id === "string" ? <><dt>{t("certificates.identifier")}</dt><dd>{certificateDetailState.value.verification_id}</dd></> : null}
                      {typeof certificateDetailState.value.certificate_number === "string" ? <><dt>{t("certificates.certificateNumberLabel")}</dt><dd>{certificateDetailState.value.certificate_number}</dd></> : null}
                      <dt>{t("levels.label")}</dt><dd>{t("levels.option", { level: certificateDetailState.value.level })}</dd>
                      {typeof certificateDetailState.value.status === "string" ? <><dt>{t("certificates.statusLabel")}</dt><dd>{certificateDetailState.value.status}</dd></> : null}
                      {typeof certificateDetailState.value.issued_to === "string" ? <><dt>{t("certificates.issuedToLabel")}</dt><dd>{certificateDetailState.value.issued_to}</dd></> : null}
                      {typeof certificateDetailState.value.recipient_name === "string" ? <><dt>{t("certificates.recipientLabel")}</dt><dd>{certificateDetailState.value.recipient_name}</dd></> : null}
                      {typeof certificateDetailState.value.exam_id === "string" ? <><dt>{t("certificates.examIdentifierLabel")}</dt><dd>{certificateDetailState.value.exam_id}</dd></> : null}
                      {typeof certificateDetailState.value.award_type === "string" ? <><dt>{t("certificates.awardTypeLabel")}</dt><dd>{certificateDetailState.value.award_type}</dd></> : null}
                      {typeof certificateDetailState.value.official_hsk_qualification === "boolean" ? <><dt>{t("certificates.officialQualificationLabel")}</dt><dd>{t(certificateDetailState.value.official_hsk_qualification ? "common.yes" : "common.no")}</dd></> : null}
                    </dl>
                  ) : null}
                  {certificateDetailState.status === "ready" && typeof certificateDetailState.value.verification_url === "string" && certificateDetailState.value.verification_url.startsWith("https://soyint.org/") ? <a href={certificateDetailState.value.verification_url} target="_blank" rel="noreferrer noopener">{t("certificates.verificationLink")}</a> : null}
                </section>
              </>
            ) : null}
          </section>
        ) : null}

        {view === "progress" ? (
          <section aria-label={t("accessibility.progressSummary")}>
            {progressState.status === "loading" ? <p className="learning-state" role="status">{t("progress.loading")}</p> : null}
            {progressState.status === "error" ? (
              <div className="learning-state learning-state-error" role="alert">
                <span>{t(service?.getProgress ? "common.unavailable" : "common.adapterUnavailable")}</span>
                {service?.getProgress ? <button type="button" onClick={() => setProgressReload((value) => value + 1)}>{t("common.retry")}</button> : null}
              </div>
            ) : null}
            {progressState.status === "ready" && progressState.records.length === 0 ? <p className="learning-state" role="status">{t("progress.empty")}</p> : null}
            {progressState.status === "ready" && progressState.records.length > 0 ? (
              <ul className="learning-progress-list">
                {progressState.records.map((record) => (
                  <li className="learning-progress-row" key={`${record.level}:${record.word_id}`} data-word-id={record.word_id}>
                    <div>
                      <span className="learning-progress-word-id">{record.word_id}</span>
                      <span className="learning-progress-state">{record.state}</span>
                    </div>
                    {record.state === "NOT_STARTED" ? (
                      <button type="button" disabled={savingWordId !== null} onClick={() => void markLearning(record)}>
                        {savingWordId === record.word_id ? t("progress.saving") : t("progress.markLearning")}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {progressState.status === "ready" && progressState.nextCursor ? (
              <div>
                {progressState.more === "error" ? <p role="alert">{t("common.unavailable")}</p> : null}
                <button className="learning-load-more" type="button" disabled={progressState.more === "loading"} onClick={() => void loadMoreProgress()}>
                  {progressState.more === "loading" ? t("progress.loadingMore") : t("progress.loadMore")}
                </button>
              </div>
            ) : null}
            {progressNotice ? <p className="learning-progress-notice" role={progressNotice === "error" || progressNotice === "conflict" ? "alert" : "status"}>{t(`progress.${progressNotice}`)}</p> : null}
          </section>
        ) : null}

        {(view === "words" || view === "cards") && pageIsCurrent && state.status === "ready" && state.moreError ? (
          <div className="learning-page-more-error" role="alert">
            <span>{t("common.error")}</span>
            <button type="button" onClick={() => void loadMore()}>{t("common.retry")}</button>
          </div>
        ) : null}
        {(view === "words" || view === "cards") && pageIsCurrent && state.status === "ready" && state.nextCursor !== undefined ? (
          <button className="learning-load-more" type="button" disabled={state.loadingMore} onClick={() => void loadMore()}>
            {state.loadingMore ? t("words.loadingMore") : t("words.loadMore")}
          </button>
        ) : null}
      </section>
    </section>
  );
}
