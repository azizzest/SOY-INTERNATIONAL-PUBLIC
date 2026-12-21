import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HanziQuizPad } from "../../../src/features/learning/HanziQuizPad";
import type { WritingReference } from "../../../src/platform/writing-reference";
import "../../../src/features/learning/register";

type MockQuiz = { character: string; createOptions: Record<string, unknown>; quizOptions: Record<string, (...args: never[]) => void>; quizStartStrokeNum: number; svg: SVGSVGElement };
const references: Record<string, WritingReference> = {
  三: { strokes: ["M 0 0 L 1 1", "M 0 0 L 1 1"], medians: [[[300, 655], [500, 650]], [[330, 420], [670, 420]]] },
  你: { strokes: ["M 0 0 L 1 1"], medians: [[[250, 200], [430, 500]]] },
};
let quizzes: MockQuiz[];
let loadReference: (character: string) => Promise<WritingReference>;
let highlightStroke: ReturnType<typeof vi.fn>;

function dispatchPointer(svg: SVGSVGElement, type: "pointerdown" | "pointermove" | "pointerup", x: number, y: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    isPrimary: { value: true }, button: { value: 0 }, buttons: { value: type === "pointerup" ? 0 : 1 }, pointerId: { value: 1 },
    clientX: { value: x }, clientY: { value: y },
  });
  svg.dispatchEvent(event);
}

function traceFromMedian(median: readonly (readonly [number, number])[]) {
  const scale = 280 / 1024;
  const yOrigin = 320 - (20 + 124 * scale);
  const points = median.map(([x, y]) => [20 + x * scale, yOrigin - y * scale] as const);
  const svg = quizzes.at(-1)!.svg;
  const first = points[0]!;
  dispatchPointer(svg, "pointerdown", first[0], first[1]);
  for (const point of points.slice(1)) dispatchPointer(svg, "pointermove", point[0], point[1]);
  const last = points.at(-1)!;
  dispatchPointer(svg, "pointerup", last[0], last[1]);
}

beforeEach(() => {
  quizzes = [];
  highlightStroke = vi.fn();
  loadReference = vi.fn(async (character: string) => references[character]!);
  window.HanziWriter = {
    create(host, character, createOptions) {
      const renderer = createOptions.rendererOverride as { createRenderTarget(host: HTMLElement, width: number, height: number): { svg: SVGSVGElement; addPointerStartListener(listener: (...args: never[]) => void): void; addPointerMoveListener(listener: (...args: never[]) => void): void; addPointerEndListener(listener: (...args: never[]) => void): void } };
      const target = renderer.createRenderTarget(host, 320, 320);
      Object.defineProperty(target.svg, "createSVGPoint", { configurable: true, value: () => {
        const point = { x: 0, y: 0, matrixTransform: () => ({ x: point.x, y: point.y }) };
        return point;
      } });
      Object.defineProperty(target.svg, "getScreenCTM", { configurable: true, value: () => ({ inverse: () => ({}) }) });
      target.addPointerStartListener(() => {});
      target.addPointerMoveListener(() => {});
      target.addPointerEndListener(() => {});
      return {
        quiz(quizOptions: Record<string, (...args: never[]) => void>) { quizzes.push({ character, createOptions, quizOptions, quizStartStrokeNum: Number(quizOptions.quizStartStrokeNum), svg: target.svg }); },
        cancelQuiz() {},
        highlightStroke,
      };
    },
  };
});

afterEach(() => { cleanup(); delete window.HanziWriter; });

describe("legacy Hanzi Writer quiz mechanics", () => {
  it("keeps the square writing boundary and direction guides visible in guided mode", async () => {
    const { container } = render(<HanziQuizPad characters={["你"]} guided accessibleName="Writing area" clearLabel="Clear" loadReference={loadReference} onComplete={vi.fn()} />);
    await screen.findByText("Character 1 of 1");
    const guides = container.querySelector(".learning-hanzi-quiz-guides");
    expect(guides).toBeInTheDocument();
    expect(guides?.querySelector("rect")).toBeInTheDocument();
    expect(guides?.querySelector("path")?.getAttribute("d")).toContain("M 500 8 V 992");
  });

  it("reserves mobile scroll clearance for the fixed navigation", () => {
    const css = readFileSync("src/features/learning/learning-workspace.css", "utf8");
    const mobile = css.match(/@media \(max-width: 720px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(mobile).toMatch(/\.learning-workspace\s*\{[^}]*padding:\s*22px 15px calc\(124px \+ env\(safe-area-inset-bottom\)\)/s);
  });

  it("loads the writer runtime while private stroke references are still in flight", async () => {
    window.HanziWriter = undefined;
    let resolveReference: ((value: WritingReference) => void) | undefined;
    const pendingReference = new Promise<WritingReference>((resolve) => { resolveReference = resolve; });
    const deferredLoader = vi.fn(() => pendingReference);
    const append = vi.spyOn(document.head, "append").mockImplementation((...nodes) => {
      const script = nodes[0] as HTMLScriptElement;
      window.HanziWriter = { create: () => ({ quiz() {}, cancelQuiz() {} }) };
      queueMicrotask(() => script.onload?.call(script, new Event("load")));
    });
    render(<HanziQuizPad characters={["你"]} guided accessibleName="Writing area" clearLabel="Clear" loadReference={deferredLoader} onComplete={vi.fn()} />);
    expect(deferredLoader).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Character 1 of 1")).toBeNull();
    resolveReference?.(references["你"]!);
    expect(await screen.findByText("Character 1 of 1")).toBeVisible();
    append.mockRestore();
  });

  it("resumes from the server-rejected stroke and snaps the accepted prefix to canonical medians", async () => {
    const onComplete = vi.fn();
    render(<HanziQuizPad characters={["三"]} guided resumeFrom={{ cell: 0, stroke: 1 }} accessibleName="Writing area" clearLabel="Clear" loadReference={loadReference} onComplete={onComplete} />);
    const quiz = await vi.waitFor(() => { expect(quizzes).toHaveLength(1); return quizzes[0]!; });
    expect(quiz.quizStartStrokeNum).toBe(1);
    expect(screen.getByText("Character 1 of 1")).toBeVisible();
    expect(document.querySelector(".learning-hanzi-quiz-accepted")).toBeInTheDocument();
    act(() => { quiz.quizOptions.onCorrectStroke({ strokeNum: 1 } as never); quiz.quizOptions.onComplete(); });
    const cells = onComplete.mock.calls[0]![0] as number[][][][];
    expect(cells[0]![0]).toEqual([[293, 239], [488, 244]]);
  });

  it("rejects a mistaken stroke locally, keeps only accepted ordered strokes, and submits a normalized cell after completion", async () => {
    const onComplete = vi.fn();
    const { container } = render(<HanziQuizPad characters={["三"]} guided accessibleName="Writing area" clearLabel="Clear" loadReference={loadReference} onComplete={onComplete} />);
    const quiz = await vi.waitFor(() => { expect(quizzes).toHaveLength(1); return quizzes[0]!; });
    expect(quiz.createOptions.showOutline).toBe(false);
    expect(container.querySelectorAll(".learning-hanzi-quiz-hints path")).toHaveLength(2);
    expect(container.querySelector(".learning-hanzi-quiz-hints path")?.getAttribute("opacity")).toBe("0.42");
    expect(quiz.quizOptions.showHintAfterMisses).toBe(1);

    dispatchPointer(quiz.svg, "pointerdown", 55, 55);
    dispatchPointer(quiz.svg, "pointermove", 100, 100);
    dispatchPointer(quiz.svg, "pointerup", 100, 100);
    act(() => quiz.quizOptions.onMistake());
    expect(screen.getByText("That stroke did not match. Try its direction and order again.")).toBeVisible();

    traceFromMedian(references["三"]!.medians[0]!);
    act(() => {
      quiz.quizOptions.onCorrectStroke({ strokeNum: 0 } as never);
      quiz.quizOptions.onComplete();
    });
    expect(container.querySelectorAll(".learning-hanzi-quiz-hints path:not(.learning-hanzi-quiz-accepted)")).toHaveLength(1);
    expect(onComplete).toHaveBeenCalledTimes(1);
    const cells = onComplete.mock.calls[0]![0] as number[][][][];
    expect(cells).toHaveLength(1);
    expect(cells[0]).toHaveLength(1);
    expect(cells[0]![0]!.length).toBeGreaterThanOrEqual(2);
    expect(cells[0]![0]![0]).toEqual([293, 239]);
  });

  it("blocks pointer input and completion while an ambiguous submission is awaiting retry", async () => {
    const onComplete = vi.fn();
    const characters = ["三"] as const;
    const { container, rerender } = render(<HanziQuizPad characters={characters} guided accessibleName="Writing area" clearLabel="Clear" loadReference={loadReference} onComplete={onComplete} />);
    const quiz = await vi.waitFor(() => { expect(quizzes).toHaveLength(1); return quizzes[0]!; });
    rerender(<HanziQuizPad characters={characters} guided accessibleName="Writing area" clearLabel="Clear" loadReference={loadReference} onComplete={onComplete} disabled />);
    dispatchPointer(quiz.svg, "pointerdown", 30, 30);
    dispatchPointer(quiz.svg, "pointermove", 80, 80);
    dispatchPointer(quiz.svg, "pointerup", 80, 80);
    act(() => { quiz.quizOptions.onCorrectStroke({ strokeNum: 0 } as never); quiz.quizOptions.onComplete(); });
    expect(onComplete).not.toHaveBeenCalled();
    expect(container.querySelector(".learning-writing-pad")).toHaveAttribute("aria-disabled", "true");
  });

  it("keeps independent prompts hidden and restores progressive hints after three misses", async () => {
    render(<HanziQuizPad characters={["你"]} guided={false} accessibleName="Writing area" clearLabel="Clear" loadReference={loadReference} onComplete={vi.fn()} />);
    const quiz = await vi.waitFor(() => { expect(quizzes).toHaveLength(1); return quizzes[0]!; });
    expect(quiz.createOptions.showOutline).toBe(false);
    expect(quiz.createOptions.showCharacter).toBe(false);
    expect(quiz.quizOptions.showHintAfterMisses).toBe(3);
    expect(loadReference).toHaveBeenCalledWith("你", expect.any(AbortSignal));
  });

  it("fades the guided stroke reference after each server-confirmed repetition", async () => {
    const characters = ["三"] as const;
    const { container, rerender } = render(<HanziQuizPad characters={characters} guided hintStage={1} accessibleName="Writing area" clearLabel="Clear" loadReference={loadReference} onComplete={vi.fn()} />);
    await vi.waitFor(() => expect(quizzes).toHaveLength(1));
    expect(container.querySelector(".learning-hanzi-quiz-hints path")?.getAttribute("opacity")).toBe("0.24");
    rerender(<HanziQuizPad characters={characters} guided hintStage={2} accessibleName="Writing area" clearLabel="Clear" loadReference={loadReference} onComplete={vi.fn()} />);
    expect(container.querySelector(".learning-hanzi-quiz-hints path")?.getAttribute("opacity")).toBe("0.12");
    rerender(<HanziQuizPad characters={characters} guided hintStage={3} accessibleName="Writing area" clearLabel="Clear" loadReference={loadReference} onComplete={vi.fn()} />);
    expect(container.querySelector(".learning-hanzi-quiz-hints")).toBeNull();
  });

  it("exposes an on-demand hint for the current stroke without completing the attempt", async () => {
    const onComplete = vi.fn();
    render(<HanziQuizPad characters={["三"]} guided accessibleName="Writing area" clearLabel="Clear" loadReference={loadReference} onComplete={onComplete} />);
    const quiz = await vi.waitFor(() => { expect(quizzes).toHaveLength(1); return quizzes[0]!; });
    const hint = screen.getByRole("button", { name: "Show stroke hint" });
    fireEvent.click(hint);
    expect(highlightStroke).toHaveBeenLastCalledWith(0);

    act(() => quiz.quizOptions.onCorrectStroke({ strokeNum: 0 } as never));
    fireEvent.click(hint);
    expect(highlightStroke).toHaveBeenLastCalledWith(1);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("runs the bundled Hanzi Writer quiz with the legacy renderer contract", async () => {
    const source = readFileSync("public/vendor/hanzi-writer.min.js", "utf8");
    window.HanziWriter = undefined;
    window.eval(source);
    const data: WritingReference = { strokes: ["M 300 655 Q 400 650 500 650"], medians: [[[300, 655], [400, 650], [500, 650]]] };
    const onComplete = vi.fn();
    const { container } = render(<HanziQuizPad characters={["一"]} guided accessibleName="Writing area" clearLabel="Clear" loadReference={async () => data} onComplete={onComplete} />);
    await screen.findByText("Character 1 of 1");
    const svg = await vi.waitFor(() => {
      const mounted = container.querySelector(".learning-hanzi-quiz-canvas > svg") as SVGSVGElement | null;
      expect(mounted).not.toBeNull();
      return mounted;
    });
    Object.defineProperty(svg, "createSVGPoint", { configurable: true, value: () => {
      const point = { x: 0, y: 0, matrixTransform: () => ({ x: point.x, y: point.y }) };
      return point;
    } });
    Object.defineProperty(svg, "getScreenCTM", { configurable: true, value: () => ({ inverse: () => ({}) }) });
    const scale = 280 / 1024;
    const yOrigin = 320 - (20 + 124 * scale);
    const points = data.medians[0]!.map(([x, y]) => [20 + x * scale, yOrigin - y * scale] as const);
    const first = points[0]!;
    const last = points.at(-1)!;
    dispatchPointer(svg!, "pointerdown", first[0], first[1]);
    for (const point of points.slice(1)) dispatchPointer(svg!, "pointermove", point[0], point[1]);
    dispatchPointer(svg!, "pointerup", last[0], last[1]);
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1), { timeout: 2_000 });
    expect(onComplete.mock.calls[0]![0]).toEqual([[[[293, 239], [391, 244], [488, 244]]]]);
  });
});
