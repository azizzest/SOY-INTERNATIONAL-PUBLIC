import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AppLocale } from "../../platform/locale";
import type { LearningService } from "./learning-service.mjs";
import type { JsonValue } from "../../../contracts/core";
import { HandwritingPad, type WritingCells } from "./HandwritingPad";
import { isValidWritingCellCount } from "./writing-cells";

const SECTION_ORDER = ["hanzi_translation", "pinyin_hanzi", "independent_writing"] as const;
type Section = (typeof SECTION_ORDER)[number];
type Question = { word_id: string; prompt: string; meaning?: string; options?: string[]; writing_cells?: number };
type AssessmentView = {
  attempt_id: string; kind: "initial" | "delayed"; lesson_id: string; level: number; status: "in_progress" | "submitted";
  section: Section; question_position: number; revision: number; questions: Record<Section, Question[]>; answers: Record<string, unknown>;
  result: null | { passed: boolean; score?: unknown; word_labels?: unknown[]; completed_at?: number };
};
type Service = Pick<LearningService, "startAssessment" | "getAssessment" | "saveAssessment" | "submitAssessment">;
type Cursor = { section: Section; position: number; question: Question };

function isRecord(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === "object" && !Array.isArray(value); }

export function readView(value: unknown): AssessmentView | null {
  if (!isRecord(value) || typeof value.attempt_id !== "string" || !["initial", "delayed"].includes(String(value.kind))
    || typeof value.lesson_id !== "string" || !Number.isSafeInteger(value.level) || !["in_progress", "submitted"].includes(String(value.status))
    || !SECTION_ORDER.includes(value.section as Section) || !Number.isSafeInteger(value.question_position) || !Number.isSafeInteger(value.revision)
    || !isRecord(value.questions) || !isRecord(value.answers)) return null;
  const questions = {} as Record<Section, Question[]>;
  for (const section of SECTION_ORDER) {
    const rows = value.questions[section];
    if (!Array.isArray(rows) || rows.some((row) => !isRecord(row) || typeof row.word_id !== "string" || typeof row.prompt !== "string"
      || !isValidWritingCellCount(row.writing_cells)
      || (row.options !== undefined && (!Array.isArray(row.options) || row.options.some((option) => typeof option !== "string"))))) return null;
    questions[section] = rows as Question[];
  }
  let result: AssessmentView["result"] = null;
  if (value.result !== null) {
    if (!isRecord(value.result) || typeof value.result.passed !== "boolean") return null;
    result = value.result as AssessmentView["result"];
  }
  return { attempt_id: value.attempt_id, kind: value.kind as AssessmentView["kind"], lesson_id: value.lesson_id, level: Number(value.level), status: value.status as AssessmentView["status"], section: value.section as Section, question_position: Number(value.question_position), revision: Number(value.revision), questions, answers: value.answers, result };
}

function currentCursor(view: AssessmentView): Cursor | null {
  const sectionPosition = SECTION_ORDER.indexOf(view.section);
  const current = view.questions[view.section];
  if (view.question_position < current.length && current[view.question_position]) return { section: view.section, position: view.question_position, question: current[view.question_position]! };
  for (let index = sectionPosition + 1; index < SECTION_ORDER.length; index++) {
    const section = SECTION_ORDER[index];
    if (section && view.questions[section].length && view.questions[section][0]) return { section, position: 0, question: view.questions[section][0]! };
  }
  return null;
}

function idempotencyKey() { return globalThis.crypto?.randomUUID?.() ?? `assessment_${Date.now()}_${Math.random().toString(36).slice(2)}`; }

/** Worker-scored legacy assessment lifecycle; answer keys and scores are never computed here. */
export function AssessmentFlow({
  service, level, lessonId, lessonTitle, kind, locale, initialAttemptId,
  onClose,
}: {
  service: Service | null;
  level: number;
  lessonId: string;
  lessonTitle: string;
  kind: "initial" | "delayed";
  locale: AppLocale | null;
  initialAttemptId?: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation("learning");
  const [view, setView] = useState<AssessmentView | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "error" | "saving" | "submitting">(initialAttemptId ? "loading" : "idle");
  const [result, setResult] = useState<{ passed: boolean } | null>(null);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [cells, setCells] = useState<WritingCells>([]);
  const [padVersion, setPadVersion] = useState(0);
  const [retryKey, setRetryKey] = useState(0);
  const startKey = useRef<string | null>(null);
  const cursor = useMemo(() => view ? currentCursor(view) : null, [view]);

  useEffect(() => {
    if (!initialAttemptId || !service) return;
    const controller = new AbortController();
    let active = true;
    setStatus("loading");
    void service.getAssessment({ attempt_id: initialAttemptId, signal: controller.signal }).then((response) => {
      if (!active) return;
      const parsed = response.ok ? readView(response.value) : null;
      if (!parsed) setStatus("error");
      else { setView(parsed); setResult(parsed.result ? { passed: parsed.result.passed } : null); setStatus("idle"); }
    }).catch(() => { if (active) setStatus("error"); });
    return () => { active = false; controller.abort(); };
  }, [initialAttemptId, retryKey, service]);

  async function start() {
    if (!service || status === "loading") return;
    setStatus("loading");
    try {
      startKey.current ??= idempotencyKey();
      const response = await service.startAssessment({ level, lesson_id: lessonId, kind, idempotency_key: startKey.current, ...(locale ? { language: locale } : {}) });
      const parsed = response.ok ? readView(response.value) : null;
      if (!parsed) throw new Error("assessment_start_failed");
      startKey.current = null;
      setView(parsed); setResult(parsed.result ? { passed: parsed.result.passed } : null); setStatus("idle");
    } catch { setStatus("error"); }
  }

  async function saveAnswer(skip = false) {
    if (!service || !view || !cursor || status === "saving") return;
    let answer: unknown;
    if (cursor.section === "independent_writing") {
      if (skip) answer = { skip: true };
      else {
        if (!cells.length || !cells.some((cell) => cell.some((stroke) => stroke.length > 1))) return;
        answer = { cells };
      }
    } else {
      if (selectedOption === null) return;
      answer = selectedOption;
    }
    setStatus("saving");
    try {
      const response = await service.saveAssessment({
        attempt_id: view.attempt_id, expected_revision: view.revision, section: cursor.section,
        word_id: cursor.question.word_id, answer: answer as JsonValue, question_position: cursor.position + 1,
      });
      const parsed = response.ok ? readView(response.value) : null;
      if (!parsed) throw new Error("assessment_answer_save_failed");
      setView(parsed); setSelectedOption(null); setCells([]); setPadVersion((value) => value + 1); setStatus("idle");
    } catch { setStatus("error"); }
  }

  async function submit() {
    if (!service || !view || cursor || status === "submitting") return;
    setStatus("submitting");
    try {
      const response = await service.submitAssessment({ attempt_id: view.attempt_id });
      if (!response.ok || !isRecord(response.value) || typeof response.value.passed !== "boolean") throw new Error("assessment_submit_failed");
      setResult({ passed: response.value.passed }); setStatus("idle");
    } catch { setStatus("error"); }
  }

  if (!service) return <p className="learning-state learning-state-error" role="alert">{t("common.adapterUnavailable")}</p>;
  if (!view) return (
    <section className="learning-assessment-flow" aria-label={t("assessment.label")}>
      <p className="learning-panel-note">{t("assessment.serverNotice")}</p>
      {status === "error" ? <p role="alert">{t("assessment.unavailable")}</p> : null}
      <button className="learning-primary-action" type="button" disabled={status === "loading"} onClick={() => initialAttemptId ? setRetryKey((value) => value + 1) : void start()}>
        {status === "loading" ? t("assessment.starting") : initialAttemptId ? t("common.retry") : kind === "delayed" ? t("review.start") : t("assessment.start")}
      </button>
    </section>
  );
  if (result) return (
    <section className="learning-assessment-flow" aria-label={t("assessment.result")}>
      <p className="learning-eyebrow">{lessonTitle}</p>
      <h3>{t("assessment.result")}</h3>
      <p role="status">{result.passed ? t("assessment.passed") : t("assessment.notPassed")}</p>
      <p className="learning-panel-note">{t("assessment.serverNotice")}</p>
      <button type="button" onClick={onClose}>{t("common.close")}</button>
    </section>
  );
  if (view.status === "submitted") return <section className="learning-assessment-flow"><p className="learning-state" role="status">{view.result?.passed ? t("assessment.passed") : t("assessment.notPassed")}</p><button type="button" onClick={onClose}>{t("common.close")}</button></section>;
  if (!cursor) return (
    <section className="learning-assessment-flow" aria-label={t("assessment.label")}>
      <p>{t("assessment.allAnswered")}</p>
      {status === "error" ? <p role="alert">{t("assessment.unavailable")}</p> : null}
      <button className="learning-primary-action" type="button" disabled={status === "submitting"} onClick={() => void submit()}>{status === "submitting" ? t("assessment.submitting") : t("assessment.submit")}</button>
    </section>
  );
  const question = cursor.question;
  return (
    <section className="learning-assessment-flow" aria-label={t("assessment.label")}>
      <p className="learning-eyebrow">{lessonTitle}</p>
      <p className="learning-panel-note">{t("assessment.serverNotice")}</p>
      <p>{t(`assessment.sections.${cursor.section}`)}</p>
      <p className="learning-assessment-prompt" lang={cursor.section === "pinyin_hanzi" || cursor.section === "independent_writing" ? "zh-Latn-pinyin" : undefined}>{question.prompt}</p>
      {question.meaning ? <p className="learning-meaning">{question.meaning}</p> : null}
      {cursor.section !== "independent_writing" && question.options ? (
        <fieldset className="learning-assessment-options">
          <legend>{t("assessment.chooseAnswer")}</legend>
          {question.options.map((option, index) => (
            <label key={`${index}:${option}`}><input type="radio" name="learning-answer" value={index} checked={selectedOption === index} onChange={() => setSelectedOption(index)} />{option}</label>
          ))}
        </fieldset>
      ) : null}
      {cursor.section === "independent_writing" ? <HandwritingPad key={`${question.word_id}:${padVersion}`} cellCount={Math.max(1, Number(question.writing_cells) || 1)} accessibleName={t("accessibility.writingCanvas")} clearLabel={t("writing.clear")} onChange={setCells} /> : null}
      {status === "error" ? <p role="alert">{t("assessment.unavailable")}</p> : null}
      <p className="learning-progress-state">{t("assessment.questionPosition", { current: cursor.position + 1, total: view.questions[cursor.section].length })}</p>
      <button className="learning-primary-action" type="button" disabled={status === "saving" || (cursor.section === "independent_writing" ? !cells.some((cell) => cell.some((stroke) => stroke.length > 1)) : selectedOption === null)} onClick={() => void saveAnswer()}>
        {status === "saving" ? t("assessment.saving") : t("assessment.saveAnswer")}
      </button>
      {cursor.section === "independent_writing" ? <button type="button" disabled={status === "saving"} onClick={() => void saveAnswer(true)}>{t("assessment.skipWriting")}</button> : null}
    </section>
  );
}
