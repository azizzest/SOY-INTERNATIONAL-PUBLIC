import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { HanziQuizPad } from "../../../src/features/learning/HanziQuizPad";
import "../../../src/features/learning/register";

it("accepts keyboard traces for median-only references without inventing outlines", async () => {
  const complete = vi.fn();
  const load = vi.fn(async () => ({ strokes: [], medians: [[[100, 500], [500, 500]]] as [number, number][][] }));
  const { container } = render(<HanziQuizPad characters={["一"]} guided accessibleName="Writing" clearLabel="Clear" loadReference={load} onComplete={complete} />);
  const cell = await screen.findByRole("application");
  expect(container.querySelector(".learning-writing-median-hint")).toBeTruthy();
  fireEvent.keyDown(cell, { key: "Enter" });
  fireEvent.keyDown(cell, { key: "ArrowRight" });
  fireEvent.keyDown(cell, { key: "Enter" });
  const submit = container.querySelector(".median-guided-pad > button")!;
  fireEvent.click(submit);
  await waitFor(() => expect(complete).toHaveBeenCalledOnce());
  expect(complete.mock.calls[0]![0][0][0]).toEqual([[500, 500], [550, 500]]);
});
