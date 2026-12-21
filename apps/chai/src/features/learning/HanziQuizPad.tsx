import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { WritingReference, WritingReferenceLoader } from "../../platform/writing-reference";
import { HandwritingPad, type WritingCells } from "./HandwritingPad";

type Point = readonly [number, number];
export type WritingCorrection = { cell: number; stroke: number };
type WriterEvent = { preventDefault(): void; getPoint(): { x: number; y: number } };
type PointerTarget = {
  svg: SVGSVGElement;
  defs: SVGDefsElement;
  createSubRenderTarget(): PointerTarget;
  addPointerStartListener(listener: (event: WriterEvent) => void): void;
  addPointerMoveListener(listener: (event: WriterEvent) => void): void;
  addPointerEndListener(listener: (event: WriterEvent) => void): void;
};
type QuizOptions = {
  quizStartStrokeNum: number;
  showHintAfterMisses: number;
  onMistake(): void;
  onCorrectStroke(event: { strokeNum: number }): void;
  onComplete(): void;
};
type Writer = { quiz(options: QuizOptions): unknown; cancelQuiz(): void; highlightStroke?(strokeNum: number): unknown };
type HanziWriterApi = { create(host: HTMLElement, character: string, options: Record<string, unknown>): Writer };

declare global { interface Window { HanziWriter?: HanziWriterApi } }

let writerScript: Promise<HanziWriterApi> | null = null;
function loadHanziWriter(): Promise<HanziWriterApi> {
  if (window.HanziWriter) return Promise.resolve(window.HanziWriter);
  if (!writerScript) {
    const loading: Promise<HanziWriterApi> = new Promise<HanziWriterApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = new URL("/vendor/hanzi-writer.min.js", window.location.origin).href;
    script.async = true;
    script.onload = () => window.HanziWriter ? resolve(window.HanziWriter) : reject(new Error("writer_unavailable"));
    script.onerror = () => reject(new Error("writer_unavailable"));
    document.head.append(script);
    });
    writerScript = loading.catch((error) => { writerScript = null; throw error; });
  }
  return writerScript!;
}

function makePointerTarget(host: HTMLElement, width: number, height: number, sample: (phase: "start" | "move" | "end", point: Point) => void, cancel: () => void, canInteract: () => boolean): PointerTarget {
  const make = (tag: string) => document.createElementNS("http://www.w3.org/2000/svg", tag);
  const svg = make("svg") as SVGSVGElement;
  const defs = make("defs") as SVGDefsElement;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  svg.append(defs);
  host.replaceChildren(svg);
  let activePointer: number | null = null;
  const rootTarget = (node: SVGElement): PointerTarget => ({
    svg: node as unknown as SVGSVGElement,
    defs,
    createSubRenderTarget() {
      const group = make("g") as SVGGElement;
      node.append(group);
      return rootTarget(group);
    },
    addPointerStartListener(listener) {
      node.addEventListener("pointerdown", (raw) => {
        const event = raw as PointerEvent;
        if (!canInteract() || activePointer !== null || !event.isPrimary || event.button !== 0) return;
        activePointer = event.pointerId;
        event.preventDefault();
        try { svg.setPointerCapture(event.pointerId); } catch { /* capture is unavailable in some embedded browsers */ }
        const point = svg.createSVGPoint(); point.x = event.clientX; point.y = event.clientY;
        const local = point.matrixTransform(svg.getScreenCTM()?.inverse());
        sample("start", [local.x, local.y]);
        listener({ preventDefault: () => event.preventDefault(), getPoint: () => ({ x: local.x, y: local.y }) });
      });
    },
    addPointerMoveListener(listener) {
      node.addEventListener("pointermove", (raw) => {
        const event = raw as PointerEvent;
        if (!canInteract() || activePointer !== event.pointerId || !(event.buttons & 1)) return;
        event.preventDefault();
        const point = svg.createSVGPoint(); point.x = event.clientX; point.y = event.clientY;
        const local = point.matrixTransform(svg.getScreenCTM()?.inverse());
        sample("move", [local.x, local.y]);
        listener({ preventDefault: () => event.preventDefault(), getPoint: () => ({ x: local.x, y: local.y }) });
      });
    },
    addPointerEndListener(listener) {
      node.addEventListener("pointerup", (raw) => {
        const event = raw as PointerEvent;
        if (!canInteract() || activePointer !== event.pointerId) return;
        activePointer = null;
        event.preventDefault();
        const point = svg.createSVGPoint(); point.x = event.clientX; point.y = event.clientY;
        const local = point.matrixTransform(svg.getScreenCTM()?.inverse());
        sample("end", [local.x, local.y]);
        listener({ preventDefault: () => event.preventDefault(), getPoint: () => ({ x: local.x, y: local.y }) });
      });
      const cancelPointer = (raw: Event) => {
        const event = raw as PointerEvent;
        if (!canInteract() || activePointer !== event.pointerId) return;
        activePointer = null;
        cancel();
      };
      node.addEventListener("pointercancel", cancelPointer);
      node.addEventListener("lostpointercapture", cancelPointer);
    },
  });
  return rootTarget(svg);
}

const clamp = (value: number) => Math.max(0, Math.min(1000, Math.round(value)));

function canonicalCell(reference: WritingReference, strokeCount: number): Point[][] {
  return reference.medians.slice(0, strokeCount).map((stroke) => stroke.map(([x, y]) => [
    clamp(x / 1024 * 1000), clamp((900 - y) / 1024 * 1000),
  ] as const));
}

/** Maps the legacy 320px Hanzi Writer drawing surface to the Worker cell format. */
export function normalizeLegacyStroke(points: readonly Point[]): Point[] {
  if (points.length < 2) return [];
  const scale = 280 / 1024;
  const yOrigin = 320 - (20 + 124 * scale);
  const sampled = points.length <= 40 ? points : Array.from({ length: 40 }, (_, index) => points[Math.round(index * (points.length - 1) / 39)]!);
  return sampled.map(([x, y]) => {
    const hanziX = (x - 20) / scale;
    const hanziY = (yOrigin - y) / scale;
    return [clamp(hanziX / 1024 * 1000), clamp((900 - hanziY) / 1024 * 1000)];
  });
}

function makeQuizWriter(
  api: HanziWriterApi, host: HTMLElement, character: string, reference: WritingReference, guided: boolean,
  startStrokeNum: number,
  onMistake: () => void, onCorrectStroke: (strokeNum: number, stroke: Point[]) => void, onComplete: () => void, canInteract: () => boolean,
): Writer {
  const currentTrace: Point[] = [];
  let pointerActive = false;
  const writer = api.create(host, character, {
    width: 320,
    height: 320,
    showOutline: false,
    showCharacter: false,
    charDataLoader: () => reference,
    rendererOverride: {
      createRenderTarget(targetHost: HTMLElement, width: number, height: number) {
        return makePointerTarget(targetHost, width, height, (phase, point) => {
          if (phase === "start") { currentTrace.length = 0; pointerActive = true; }
          if (!pointerActive) return;
          const previous = currentTrace.at(-1);
          if (currentTrace.length < 256 && (phase === "start" || previous?.[0] !== point[0] || previous?.[1] !== point[1])) currentTrace.push(point);
          if (phase === "end") pointerActive = false;
        }, () => { currentTrace.length = 0; pointerActive = false; }, canInteract);
      },
    },
  });
  writer.quiz({
    quizStartStrokeNum: startStrokeNum,
    showHintAfterMisses: guided ? 1 : 3,
    onMistake() { currentTrace.length = 0; pointerActive = false; onMistake(); },
    onCorrectStroke(event) { onCorrectStroke(event.strokeNum, normalizeLegacyStroke(currentTrace)); currentTrace.length = 0; pointerActive = false; },
    onComplete,
  });
  return writer;
}

export function HanziQuizPad({
  characters, guided, hintStage = guided ? 0 : 3, accessibleName, clearLabel, loadReference, disabled = false, resumeFrom = null, onComplete,
}: {
  characters: readonly string[];
  guided: boolean;
  hintStage?: number;
  accessibleName: string;
  clearLabel: string;
  loadReference: WritingReferenceLoader;
  disabled?: boolean;
  resumeFrom?: WritingCorrection | null;
  onComplete(cells: WritingCells): void;
}) {
  const { t } = useTranslation("learning");
  const host = useRef<HTMLDivElement>(null);
  const writerRef = useRef<Writer | null>(null);
  const acceptedRef = useRef<Point[][][]>([]);
  const onCompleteRef = useRef(onComplete);
  const disabledRef = useRef(disabled);
  onCompleteRef.current = onComplete;
  disabledRef.current = disabled;
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [references, setReferences] = useState<WritingReference[]>([]);
  const [characterIndex, setCharacterIndex] = useState(0);
  const [currentStroke, setCurrentStroke] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoadState("loading");
    if (!characters.length) { setLoadState("error"); return () => { active = false; controller.abort(); }; }
    const referencesRequest = Promise.all(characters.map((character) => loadReference(character, controller.signal)));
      const writerRequest = loadHanziWriter();
    void writerRequest.catch(() => {});
    void referencesRequest
      .then(async (loaded) => {
        if (loaded.every((ref) => ref.strokes.length)) await writerRequest;
        if (!active) return;
        setReferences(loaded as WritingReference[]);
        const correction = resumeFrom && Number.isSafeInteger(resumeFrom.cell) && Number.isSafeInteger(resumeFrom.stroke)
          && resumeFrom.cell >= 0 && resumeFrom.cell < characters.length
          && resumeFrom.stroke >= 0 && resumeFrom.stroke < (loaded[resumeFrom.cell]?.strokes.length ?? 0)
          ? resumeFrom : null;
        acceptedRef.current = characters.map((_, index) => {
          const acceptedCount = correction ? (index < correction.cell ? loaded[index]!.strokes.length : index === correction.cell ? correction.stroke : 0) : 0;
          return canonicalCell(loaded[index]!, acceptedCount);
        });
        setCharacterIndex(correction?.cell ?? 0);
        setCurrentStroke(correction?.stroke ?? 0);
        setFeedback("");
        setLoadState("ready");
      })
      .catch(() => { if (active) setLoadState("error"); });
    return () => { active = false; controller.abort(); };
  }, [characters, loadReference, retry, resumeFrom?.cell, resumeFrom?.stroke]);

  useEffect(() => {
    if (loadState !== "ready" || references.some((ref) => !ref.strokes.length) || !host.current || !references[characterIndex]) return;
    let active = true;
    const startStrokeNum = characterIndex === resumeFrom?.cell ? resumeFrom.stroke : 0;
    let completedStrokes = startStrokeNum;
    const reference = references[characterIndex]!;
    void loadHanziWriter().then((api) => {
      if (!active || !host.current) return;
      writerRef.current = makeQuizWriter(api, host.current, characters[characterIndex]!, reference, guided, startStrokeNum,
        () => { if (!disabledRef.current) setFeedback(t("writing.strokeMistake")); },
        (strokeNum, stroke) => {
          if (disabledRef.current) return;
          if (stroke.length >= 2) acceptedRef.current[characterIndex]!.push(stroke);
          setCurrentStroke(strokeNum + 1);
          completedStrokes++;
          setFeedback(t("writing.strokeAccepted", { count: completedStrokes, total: reference.strokes.length }));
        },
        () => {
          if (!active || disabledRef.current) return;
          const nextIndex = characterIndex + 1;
          if (nextIndex < characters.length) {
            setCurrentStroke(0);
            setCharacterIndex(nextIndex);
            return;
          }
          const cells = acceptedRef.current.map((strokes) => strokes.map((stroke) => stroke.map(([x, y]) => [x, y] as const)));
          onCompleteRef.current(cells);
        }, () => !disabledRef.current);
    }).catch(() => { if (active) setLoadState("error"); });
    return () => { active = false; writerRef.current?.cancelQuiz(); writerRef.current = null; };
  }, [characters, characterIndex, guided, loadState, references, resumeFrom?.cell, resumeFrom?.stroke, t]);

  if (loadState === "ready" && references.some((ref) => !ref.strokes.length)) {
    return <MedianPracticePad key={characters.join("") + ":" + (resumeFrom?.cell ?? "") + ":" + (resumeFrom?.stroke ?? "")}
      references={references} guided={guided && hintStage < 3} accessibleName={accessibleName}
      clearLabel={clearLabel} disabled={disabled} onComplete={onComplete} />;
  }
  if (loadState === "loading") return <p className="learning-state" role="status">{t("writing.referenceLoading")}</p>;
  if (loadState === "error") return <div className="learning-state learning-state-error" role="alert"><span>{t("writing.referenceError")}</span><button type="button" disabled={disabled} onClick={() => setRetry((value) => value + 1)}>{t("common.retry")}</button></div>;
  return (
    <div className={`learning-writing-pad${disabled ? " learning-writing-pad-is-disabled" : ""}`} aria-disabled={disabled || undefined}>
      <p className="learning-eyebrow" aria-label={accessibleName}>{t("writing.characterPosition", { current: characterIndex + 1, total: characters.length })}</p>
      <div className="learning-hanzi-quiz" aria-label={accessibleName}>
        <svg className="learning-hanzi-quiz-guides" viewBox="0 0 1000 1000" aria-hidden="true" focusable="false">
          <rect x="8" y="8" width="984" height="984" />
          <path d="M 500 8 V 992 M 8 500 H 992 M 8 8 L 992 992 M 992 8 L 8 992" />
        </svg>
        {references[characterIndex] && (currentStroke > 0 || (guided && hintStage < 3)) ? (
          <svg className="learning-hanzi-quiz-hints" viewBox="0 0 1024 1024" aria-hidden="true" focusable="false">
            <g transform="translate(0 900) scale(1 -1)">
              {references[characterIndex]!.strokes.map((path, index) => {
                if (index < currentStroke) return <path key={`${characterIndex}:${index}`} d={path} className="learning-hanzi-quiz-accepted" opacity="0.78" />;
                if (!guided || hintStage >= 3) return null;
                const opacity = hintStage <= 0 ? 0.42 : hintStage === 1 ? 0.24 : 0.12;
                return <path key={`${characterIndex}:${index}`} d={path} opacity={index === currentStroke ? opacity : opacity * 0.35} />;
              })}
            </g>
          </svg>
        ) : null}
        <div ref={host} className="learning-hanzi-quiz-canvas" />
      </div>
      <p className="learning-writing-feedback" role="status" aria-live="polite">{feedback}</p>
      <button type="button" className="learning-writing-hint" disabled={disabled || currentStroke >= (references[characterIndex]?.strokes.length ?? 0)} onClick={() => {
        if (!disabledRef.current) writerRef.current?.highlightStroke?.(currentStroke);
      }}>{t("writing.hint")}</button>
      <button type="button" className="learning-writing-clear" disabled={disabled} onClick={() => setRetry((value) => value + 1)}>{clearLabel}</button>
    </div>
  );
}

function MedianPracticePad({ references, guided, accessibleName, clearLabel, disabled, onComplete }: {
  references: WritingReference[]; guided: boolean; accessibleName: string; clearLabel: string;
  disabled: boolean; onComplete(cells: WritingCells): void;
}) {
  const { t } = useTranslation("learning");
  const [cells, setCells] = useState<WritingCells>([]);
  return <div className="median-guided-pad">
    <HandwritingPad cellCount={references.length} accessibleName={accessibleName} clearLabel={clearLabel}
      keyboardHint={t("writing.keyboardHint")} medianGuides={guided ? references.map((ref) => ref.medians) : undefined}
      onChange={(value) => { if (!disabled) setCells(value); }} />
    <button type="button" disabled={disabled || cells.length !== references.length || cells.some((cell) => !cell.length || cell.some((stroke) => stroke.length < 2))}
      onClick={() => { if (!disabled) onComplete(cells); }}>{t("writing.submit")}</button>
  </div>;
}
