import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { readView } from "../../../src/features/learning/AssessmentFlow";
import { parseExam } from "../../../src/features/learning/FinalExamFlow";
import { HandwritingPad } from "../../../src/features/learning/HandwritingPad";

const independentQuestion = (writing_cells: number) => ({ word_id: "canonical-word", prompt: "你", writing_cells });
const assessment = (writing_cells: number) => ({
  attempt_id: "assessment-attempt", kind: "initial", lesson_id: "lesson-001", level: 1, status: "in_progress",
  section: "independent_writing", question_position: 0, revision: 1,
  questions: { hanzi_translation: [], pinyin_hanzi: [], independent_writing: [independentQuestion(writing_cells)] },
  answers: {}, result: null,
});
const finalExam = (writing_cells: number) => ({
  attempt_id: "exam-attempt", level: 1, status: "in_progress", revision: 1,
  section: "independent_writing", question_position: 0,
  questions: { hanzi_translation: [], pinyin_hanzi: [], independent_writing: [independentQuestion(writing_cells)] },
  answers: {}, result: null,
});

describe("bounded handwriting-cell payloads", () => {
  it.each([65, Number.MAX_SAFE_INTEGER, 1.5, 0])("rejects assessment questions with writing_cells=%s", (count) => {
    expect(readView(assessment(count))).toBeNull();
  });

  it.each([65, Number.MAX_SAFE_INTEGER, 1.5, 0])("rejects final-exam questions with writing_cells=%s", (count) => {
    expect(parseExam(finalExam(count))).toBeNull();
  });

  it("accepts the maximum bounded size in both public response decoders", () => {
    expect(readView(assessment(64))).not.toBeNull();
    expect(parseExam(finalExam(64))).not.toBeNull();
  });

  it("caps direct component input before creating SVG handwriting cells", () => {
    const onChange = vi.fn();
    const { container, getByRole } = render(<HandwritingPad cellCount={10_000} accessibleName="Writing area" clearLabel="Clear" onChange={onChange} />);
    expect(container.querySelectorAll("svg.learning-writing-cell")).toHaveLength(64);
    fireEvent.click(getByRole("button", { name: "Clear" }));
    expect(onChange).toHaveBeenCalledWith(expect.any(Array));
    expect(onChange.mock.calls.at(-1)?.[0]).toHaveLength(64);
  });
});
