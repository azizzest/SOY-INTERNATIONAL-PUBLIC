import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../src/app/App";
import { createCoreServices } from "../../src/platform/services";

const workspaceModules = import.meta.glob("../../src/features/learning/LearningWorkspace.tsx", { eager: true });
const curriculumModules = import.meta.glob("../../src/features/learning/curriculum.mjs", { eager: true });
const curriculum = Object.values(curriculumModules)[0] as { lessonsForLevel?: (level: number) => readonly { lesson_id: string }[] } | undefined;
const workspaceAvailable = Object.keys(workspaceModules).length > 0;

function renderAt(path: string, services = createCoreServices()) {
  window.history.replaceState({}, "", path);
  return render(<App services={services} />);
}

describe("LearningWorkspace route contract", () => {
  it.skipIf(!workspaceAvailable)("passes the HSK query selection and writes subsequent level changes to the URL", async () => {
    renderAt("/learn?level=3");
    const level = await screen.findByRole("combobox", { name: "Choose HSK level" });
    await waitFor(() => expect(level).toHaveValue("3"));

    await userEvent.selectOptions(level, "2");
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/learn?level=2"));
  });

  it.skipIf(!workspaceAvailable)("opens the requested review panel from a dashboard shortcut URL", async () => {
    renderAt("/learn?level=1&view=review");
    await waitFor(() => expect(screen.getByRole("button", { name: "Review" })).toHaveAttribute("aria-pressed", "true"));
    expect(window.location.pathname + window.location.search).toBe("/learn?level=1&view=review");
  });

  it.skipIf(!workspaceAvailable || !curriculum?.lessonsForLevel)("opens only a canonical catalogued lesson from the route", async () => {
    const lesson = curriculum!.lessonsForLevel!(2)[0];
    expect(lesson).toBeDefined();
    renderAt(`/learn/2/lessons/${encodeURIComponent(lesson!.lesson_id)}`);

    expect(await screen.findByRole("combobox", { name: "Choose HSK level" })).toHaveValue("2");
    expect(screen.getByRole("combobox", { name: "Choose a lesson" })).toHaveValue(lesson!.lesson_id);
    expect(window.location.pathname).toBe(`/learn/2/lessons/${encodeURIComponent(lesson!.lesson_id)}`);
  });

  it.skipIf(!workspaceAvailable || !curriculum?.lessonsForLevel)("opens a canonical lesson route in Lesson view without creating attempts or writing progress", async () => {
    const lesson = curriculum!.lessonsForLevel!(2)[0]!;
    const services = createCoreServices();
    expect(services.learning).not.toBeNull();
    const learning = services.learning!;
    const createWritingPractice = vi.spyOn(learning, "createWritingPractice");
    const saveSession = vi.spyOn(learning, "saveSession");
    const startAssessment = vi.spyOn(learning, "startAssessment");
    const saveAssessment = vi.spyOn(learning, "saveAssessment");
    const startFinalExam = vi.spyOn(learning, "startFinalExam");
    renderAt(`/learn/2/lessons/${encodeURIComponent(lesson.lesson_id)}`, services);

    const lessonTab = await screen.findByRole("button", { name: "Lesson", exact: true });
    await waitFor(() => expect(lessonTab).toHaveAttribute("aria-pressed", "true"));
    expect(window.location.pathname).toBe(`/learn/2/lessons/${encodeURIComponent(lesson.lesson_id)}`);
    expect(createWritingPractice).not.toHaveBeenCalled();
    expect(saveSession).not.toHaveBeenCalled();
    expect(startAssessment).not.toHaveBeenCalled();
    expect(saveAssessment).not.toHaveBeenCalled();
    expect(startFinalExam).not.toHaveBeenCalled();
    expect(document.querySelector(".learning-release-gates")).toBeNull();
  });

  it.skipIf(!workspaceAvailable)("shows the release notice only while the final-exam view is selected", async () => {
    renderAt("/learn?level=1&view=radicals");
    const radicalsTab = await screen.findByRole("button", { name: "Radicals" });
    await waitFor(() => expect(radicalsTab).toHaveAttribute("aria-pressed", "true"));
    expect(document.querySelector(".learning-release-gates")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Final exam" }));
    await waitFor(() => expect(document.querySelector(".learning-release-gates")).not.toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Vocabulary" }));
    await waitFor(() => expect(document.querySelector(".learning-release-gates")).toBeNull());
  });

  it.skipIf(!workspaceAvailable)("opens the Listening practice route and scopes its note to that view", async () => {
    renderAt("/learn?level=1&view=listening");
    expect(await screen.findByRole("heading", { name: "Listening" })).toBeVisible();
    expect(document.querySelector(".learning-release-gates")).not.toBeNull();
    expect(screen.getByText(/ungraded practice/i)).toBeVisible();
    expect(screen.queryByText(/Four-part exams remain unavailable/i)).toBeNull();
  });

  it("keeps invalid lesson routes outside LearningWorkspace", async () => {
    renderAt("/learn/2/lessons/not-a-published-id");
    expect(await screen.findByRole("heading", { name: "Lessons" })).toBeVisible();
    expect(window.location.pathname).toBe("/learn/2");
  });
});
