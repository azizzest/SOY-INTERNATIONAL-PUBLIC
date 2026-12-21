import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AppLocale } from "../../platform/locale";
import type { LearningService } from "./learning-service.mjs";
import type { JsonValue } from "../../../contracts/core";
import { HandwritingPad, type WritingCells } from "./HandwritingPad";
import { isValidWritingCellCount } from "./writing-cells";

const ORDER = ["hanzi_translation", "pinyin_hanzi", "independent_writing"] as const;
type Section = (typeof ORDER)[number];
type Question = { word_id: string; prompt: string; meaning?: string; options?: string[]; writing_cells?: number };
type Exam = { attempt_id: string; level: number; status: "in_progress" | "submitted"; revision: number; section: Section; question_position: number; questions: Record<Section, Question[]>; result?: { passed?: boolean; overall?: unknown; sections?: unknown; retry_after?: unknown } | null };
type Service = Pick<LearningService, "startFinalExam" | "getFinalExam" | "saveFinalExamAnswer" | "submitFinalExam">;
function record(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === "object" && !Array.isArray(value); }
export function parseExam(value: unknown): Exam | null {
  if (!record(value) || typeof value.attempt_id !== "string" || !Number.isSafeInteger(value.level) || !["in_progress", "submitted"].includes(String(value.status))
    || !Number.isSafeInteger(value.revision) || !ORDER.includes(value.section as Section) || !Number.isSafeInteger(value.question_position) || !record(value.questions)) return null;
  const questions = {} as Record<Section, Question[]>;
  for (const key of ORDER) {
    const rows = value.questions[key];
    if (!Array.isArray(rows) || rows.some((row) => !record(row) || typeof row.word_id !== "string" || typeof row.prompt !== "string"
      || !isValidWritingCellCount(row.writing_cells)
      || (row.options !== undefined && (!Array.isArray(row.options) || row.options.some((option) => typeof option !== "string"))))) return null;
    questions[key] = rows as Question[];
  }
  const result = value.result === undefined || value.result === null ? null : record(value.result) ? value.result as Exam["result"] : null;
  if (value.status === "submitted" && (!result || typeof result.passed !== "boolean")) return null;
  return { attempt_id: value.attempt_id, level: Number(value.level), status: value.status as Exam["status"], revision: Number(value.revision), section: value.section as Section, question_position: Number(value.question_position), questions, result };
}
function key() { return globalThis.crypto?.randomUUID?.() ?? `final_${Date.now()}_${Math.random().toString(36).slice(2)}`; }

/** Legacy three-section HSK final exam; all eligibility, sampling, scoring, and retry policy stay in SOY. */
export function FinalExamFlow({ service, level, locale, onClose }: { service: Service | null; level: number; locale: AppLocale | null; onClose: () => void }) {
  const { t } = useTranslation("learning");
  const [exam, setExam] = useState<Exam | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "saving" | "submitting" | "error">("idle");
  const [option, setOption] = useState<number | null>(null);
  const [cells, setCells] = useState<WritingCells>([]);
  const [padVersion, setPadVersion] = useState(0);
  const storageKey = `chai-learning-final-exam-${level}`;
  const [attemptId, setAttemptId] = useState<string | null>(() => {
    try { return globalThis.sessionStorage?.getItem(storageKey) ?? null; } catch { return null; }
  });
  const [retry, setRetry] = useState(0);
  const startKey = useRef<string | null>(null);
  const cursor = useMemo(() => {
    if (!exam) return null;
    const sectionIndex = ORDER.indexOf(exam.section);
    const currentRows = exam.questions[exam.section];
    const currentQuestion = currentRows[exam.question_position];
    if (exam.question_position < currentRows.length && currentQuestion) return { section: exam.section, position: exam.question_position, question: currentQuestion };
    for (let index = sectionIndex + 1; index < ORDER.length; index++) {
      const section = ORDER[index];
      const question = section ? exam.questions[section][0] : undefined;
      if (section && question) return { section, position: 0, question };
    }
    return null;
  }, [exam]);

  useEffect(() => {
    if (!attemptId || !service) return;
    const controller = new AbortController(); let live = true; setState("loading");
    void service.getFinalExam({ attempt_id: attemptId, signal: controller.signal }).then((response) => {
      if (!live) return;
      const parsed = response.ok ? parseExam(response.value) : null;
      if (parsed?.attempt_id !== attemptId) setState("error"); else { setExam(parsed); setState("idle"); }
    }).catch(() => { if (live) setState("error"); });
    return () => { live = false; controller.abort(); };
  }, [attemptId, retry, service]);

  async function start() {
    if (!service || state === "loading") return;
    setState("loading");
    try {
      startKey.current ??= key();
      const response = await service.startFinalExam({ level, language: locale ?? "en", idempotency_key: startKey.current });
      const parsed = response.ok ? parseExam(response.value) : null;
      if (!parsed) throw new Error("final_exam_start_failed");
      startKey.current = null; setExam(parsed); setAttemptId(parsed.attempt_id);
      try { globalThis.sessionStorage?.setItem(storageKey, parsed.attempt_id); } catch { /* session resume remains available in memory */ }
      setState("idle");
    } catch { setState("error"); }
  }
  async function save() {
    if (!service || !exam || !cursor || state === "saving") return;
    const answer = cursor.section === "independent_writing" ? (cells.length && cells.some((cell) => cell.some((stroke) => stroke.length > 1)) ? { cells } : null) : option;
    if (answer === null) return;
    const sectionIndex = ORDER.indexOf(cursor.section);
    const nextInSection = exam.questions[cursor.section][cursor.position + 1];
    let nextSection: Section | undefined = nextInSection ? cursor.section : undefined;
    let nextPosition = nextInSection ? cursor.position + 1 : cursor.position + 1;
    if (!nextSection) for (let index = sectionIndex + 1; index < ORDER.length; index++) {
      const candidate = ORDER[index];
      if (candidate && exam.questions[candidate].length) { nextSection = candidate; nextPosition = 0; break; }
    }
    nextSection ??= cursor.section;
    setState("saving");
    try {
      const wireAnswer = cursor.section === "independent_writing" ? answer : option;
      const response = await service.saveFinalExamAnswer({ attempt_id: exam.attempt_id, expected_revision: exam.revision, section: cursor.section, word_id: cursor.question.word_id, answer: wireAnswer as JsonValue, cursor_section: nextSection, cursor_position: nextPosition });
      if (!response.ok || !record(response.value) || response.value.ok !== true || !Number.isSafeInteger(response.value.revision)) throw new Error("final_exam_save_failed");
      const returned = response.value;
      if (typeof returned.section !== "string" || !ORDER.includes(returned.section as Section) || !Number.isSafeInteger(returned.question_position)) throw new Error("final_exam_cursor_invalid");
      setExam({ ...exam, revision: Number(returned.revision), section: returned.section as Section, question_position: Number(returned.question_position) });
      setOption(null); setCells([]); setPadVersion((v) => v + 1); setState("idle");
    } catch { setState("error"); }
  }
  async function submit() {
    if (!service || !exam || cursor || state === "submitting") return;
    setState("submitting");
    try {
      const response = await service.submitFinalExam({ attempt_id: exam.attempt_id });
      const parsed = response.ok ? parseExam(response.value) : null;
      if (!parsed || parsed.attempt_id !== exam.attempt_id || parsed.status !== "submitted") throw new Error("final_exam_submit_failed");
      setExam(parsed); setState("idle");
    } catch { setState("error"); }
  }

  if (!service) return <p role="alert">{t("common.adapterUnavailable")}</p>;
  if (!exam) return <section className="learning-assessment-flow" aria-label={t("finalExam.label")}><p className="learning-panel-note">{t("finalExam.serverNotice")}</p>{state === "error" ? <p role="alert">{t("finalExam.unavailable")}</p> : null}<button className="learning-primary-action" type="button" disabled={state === "loading"} onClick={() => attemptId ? setRetry((v) => v + 1) : void start()}>{state === "loading" ? t("finalExam.starting") : attemptId ? t("common.retry") : t("finalExam.start")}</button></section>;
  if (exam.status === "submitted") return <section className="learning-assessment-flow" aria-label={t("assessment.result")}><h3>{t("assessment.result")}</h3><p role="status">{exam.result?.passed ? t("assessment.passed") : t("assessment.notPassed")}</p><p>{t("finalExam.serverNotice")}</p><button type="button" onClick={() => { try { globalThis.sessionStorage?.removeItem(storageKey); } catch { /* ignored */ } onClose(); }}>{t("common.close")}</button><button type="button" onClick={() => { try { globalThis.sessionStorage?.removeItem(storageKey); } catch { /* ignored */ } setAttemptId(null); setExam(null); startKey.current = null; }}>{t("assessment.retry")}</button></section>;
  if (!cursor) return <section className="learning-assessment-flow" aria-label={t("finalExam.label")}><p>{t("assessment.allAnswered")}</p>{state === "error" ? <p role="alert">{t("finalExam.unavailable")}</p> : null}<button className="learning-primary-action" disabled={state === "submitting"} onClick={() => void submit()}>{state === "submitting" ? t("finalExam.submitting") : t("finalExam.submit")}</button></section>;
  const question = cursor.question;
  return <section className="learning-assessment-flow" aria-label={t("finalExam.label")}><p className="learning-panel-note">{t("finalExam.serverNotice")}</p><p>{t(`assessment.sections.${cursor.section}`)}</p><p className="learning-assessment-prompt">{question.prompt}</p>{question.meaning ? <p>{question.meaning}</p> : null}
    {cursor.section === "independent_writing" ? <HandwritingPad key={`${question.word_id}:${padVersion}`} cellCount={Math.max(1, Number(question.writing_cells) || 1)} accessibleName={t("accessibility.writingCanvas")} clearLabel={t("writing.clear")} onChange={setCells} /> : question.options ? <fieldset className="learning-assessment-options"><legend>{t("assessment.chooseAnswer")}</legend>{question.options.map((item, index) => <label key={`${index}:${item}`}><input type="radio" name="final-answer" checked={option === index} onChange={() => setOption(index)} />{item}</label>)}</fieldset> : null}
    {state === "error" ? <p role="alert">{t("finalExam.unavailable")}</p> : null}<button className="learning-primary-action" disabled={state === "saving" || (cursor.section === "independent_writing" ? !cells.some((cell) => cell.some((stroke) => stroke.length > 1)) : option === null)} onClick={() => void save()}>{state === "saving" ? t("finalExam.saving") : t("finalExam.saveAnswer")}</button></section>;
}
