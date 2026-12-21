import React from "react";
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { SupportPage } from "../../../src/features/account/AccountActions";
import { i18n } from "../../../src/platform/locale";

it("registers account translations when a standalone AccountActions component is imported", () => {
  expect(i18n.getResourceBundle("en", "account")).toBeDefined();
  render(<SupportPage locale="en" />);
  expect(screen.getByRole("heading", { name: "Support" })).toBeInTheDocument();
  expect(screen.getByText("Support contact is not configured yet.")).toBeInTheDocument();
});
