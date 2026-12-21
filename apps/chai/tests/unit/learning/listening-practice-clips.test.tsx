import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AudioPort, ListeningPracticeEntry } from "../../../contracts/core";
import { ListeningPracticeClips } from "../../../src/features/learning/ListeningPracticeClips";

describe("non-graded listening clips", () => {
  it("loads more on request and aborts on unmount", async () => {
    const clip = (id: string): ListeningPracticeEntry => ({ asset_id: id, kind: "character", text: "中", word_ids: [], character_codepoints: ["U+4E2D"], sha256: "a".repeat(64), bytes: 42, media_type: "audio/mpeg", url: `/api/v1/slm/listening-practice/${id}` });
    const load = vi.fn().mockResolvedValueOnce({ ok: true, value: { entries: [clip("b".repeat(32))], next_cursor: "b".repeat(32) } })
      .mockResolvedValueOnce({ ok: true, value: { entries: [clip("c".repeat(32))], next_cursor: null } });
    const audio = { gate: "approved", loadListeningCharacters: load } as unknown as AudioPort;
    const view = render(<ListeningPracticeClips audio={audio} level={1} label="Listening" moreLabel="More" />);
    await screen.findByRole("button", { name: "More" });
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    await waitFor(() => expect(view.container.querySelectorAll("audio")).toHaveLength(2));
    expect(load.mock.calls[1][0]).toBe("b".repeat(32));
    const signal = load.mock.calls[1][1] as AbortSignal;
    view.unmount();
    expect(signal.aborted).toBe(true);
  });
});
