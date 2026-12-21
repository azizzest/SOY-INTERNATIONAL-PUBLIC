import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ActionButton, DataRow, GatePanel, HeadingBlock, HeroCard, StatePanel, StatTile, StatusBadge, Surface } from "../../src/app/components";

describe("shared Concept A components", () => {
  it("exposes the common action, surface, and page heading primitives semantically", () => {
    render(<>
      <HeadingBlock eyebrow="HSK 1" title="Vocabulary" description="Practice approved words." />
      <Surface aria-label="Vocabulary surface"><p>Source-backed content</p></Surface>
      <ActionButton type="button" disabled>Continue</ActionButton>
    </>);
    expect(screen.getByRole("heading", { level: 1, name: "Vocabulary" })).toBeVisible();
    expect(screen.getByText("HSK 1")).toBeVisible();
    expect(screen.getByRole("region", { name: "Vocabulary surface" })).toHaveTextContent("Source-backed content");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("renders text-first state and status patterns with explicit state semantics", () => {
    render(<>
      <StatePanel state="error" title="Catalog unavailable" action={<button type="button">Retry</button>}>
        Search could not be completed.
      </StatePanel>
      <StatusBadge tone="milestone">Certificate issued</StatusBadge>
    </>);
    expect(screen.getByRole("alert", { name: "Catalog unavailable" })).toHaveTextContent("Search could not be completed.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
    expect(screen.getByText("Certificate issued")).toHaveAttribute("data-tone", "milestone");
  });

  it("provides semantic hero, metric, data-row, and gated capability patterns", () => {
    render(<>
      <HeroCard title="Continue learning" eyebrow="HSK 1" description="Resume from your saved lesson." action={<button type="button">Continue</button>} />
      <StatTile label="Completed lessons" value="3" detail="From your account record" />
      <DataRow label="Certificate status" value="Issued" detail="Verified by the service" />
      <GatePanel title="Listening unavailable">Audio approval is pending.</GatePanel>
    </>);
    expect(screen.getByRole("heading", { level: 2, name: "Continue learning" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Continue" })).toBeVisible();
    expect(screen.getByText("3").closest("dd")).toHaveTextContent("3");
    expect(screen.getByText("Certificate status").tagName).toBe("DT");
    expect(screen.getByText("Issued").tagName).toBe("DD");
    expect(screen.getByRole("status", { name: "Listening unavailable" })).toHaveTextContent("Audio approval is pending.");
  });
});
