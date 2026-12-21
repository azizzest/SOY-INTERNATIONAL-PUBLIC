import { useEffect, useState } from "react";
import type { JsonValue } from "../../contracts/core";
import { useLocale } from "../platform/LocaleProvider";
import { useSession } from "../platform/SessionProvider";

type Question = { id: string; prompt: string; pinyin: string; options: { id: string; text: string }[] };
type Attempt = { attempt_id: string; questions: Question[] };
const labels = {
  en: ["Set your learning level", "Beginner", "Check my level", "Continue", "Choose an answer", "Placement complete", "Try again"],
  ru: ["Выберите уровень", "Начинающий", "Проверить уровень", "Продолжить", "Выберите ответ", "Проверка завершена", "Попробовать снова"],
  tg: ["Сатҳи худро интихоб кунед", "Навомӯз", "Сатҳро санҷед", "Давом додан", "Ҷавобро интихоб кунед", "Санҷиш анҷом ёфт", "Бори дигар"],
};
const decode = { decode(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Invalid response");
  return value as Record<string, unknown>;
} };

export function LearningOnboarding() {
  const { services, state } = useSession();
  const { locale } = useLocale();
  const t = labels[locale];
  const [level, setLevel] = useState("beginner");
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (state.status !== "authenticated" || state.onboarding?.status !== "test_complete") return;
    const controller = new AbortController();
    void services.api.request("/api/v1/onboarding", { signal: controller.signal }, decode).then(r => {
      if (r.ok) {
        const onboarding = r.value.onboarding as Record<string, unknown> | undefined;
        if (onboarding?.result && typeof onboarding.result === "object") setResult(onboarding.result as Record<string, unknown>);
      }
    });
    return () => controller.abort();
  }, [state.status, state.onboarding?.status, services]);
  if (state.status !== "authenticated" || !state.onboarding?.required) return null;

  async function post(path: `/api/v1/${string}`, body: JsonValue) {
    const r = await services.api.request<Record<string, unknown>>(path, { method: "POST", body }, decode);
    if (!r.ok) throw new Error("request_failed");
    return r.value;
  }
  async function proceed() {
    setBusy(true); setError(false);
    try {
      if (result) {
        await post("/api/v1/onboarding/level", { level: Number(result.recommended_level) });
        await services.session.refresh();
      } else if (attempt) {
        const response = await post("/api/v1/placement/submit", { attempt_id: attempt.attempt_id,
          answers: attempt.questions.map(q => ({ question_id: q.id, choice_id: answers[q.id] })) });
        setResult(response.result as Record<string, unknown>);
      } else {
        if (state.onboarding?.status === "pending") {
          await post("/api/v1/onboarding/proficiency", { proficiency: level });
          if (level === "beginner") { await services.session.refresh(); return; }
        }
        const response = await post("/api/v1/placement/start", {});
        if (typeof response.attempt_id !== "string" || !Array.isArray(response.questions)) throw new Error("invalid_attempt");
        setAttempt(response as unknown as Attempt);
      }
    } catch { setError(true); } finally { setBusy(false); }
  }
  return <section className="study-route-panel" aria-label={t[0]}>
    <h2>{t[0]}</h2>
    {result ? <p>{t[5]} · HSK {String(result.recommended_level)}</p>
      : attempt ? attempt.questions.map(q => <fieldset key={q.id}><legend>{q.prompt} {q.pinyin}</legend>
        <select aria-label={t[4]} value={answers[q.id] ?? ""} onChange={e => setAnswers(old => ({ ...old, [q.id]: e.target.value }))}>
          <option value="">{t[4]}</option>{q.options.map(o => <option key={o.id} value={o.id}>{o.text}</option>)}
        </select></fieldset>)
      : state.onboarding.status === "pending" ? <select aria-label={t[0]} value={level} onChange={e => setLevel(e.target.value)}>
        <option value="beginner">{t[1]}</option>{[1,2,3,4].map(n => <option key={n} value={`hsk${n}`}>HSK {n}</option>)}
      </select> : null}
    <button type="button" disabled={busy || Boolean(attempt && !result && attempt.questions.some(q => !answers[q.id]))} onClick={() => void proceed()}>
      {attempt || result || level === "beginner" ? t[3] : t[2]}
    </button>
    {error ? <p role="alert">{t[6]}</p> : null}
  </section>;
}
