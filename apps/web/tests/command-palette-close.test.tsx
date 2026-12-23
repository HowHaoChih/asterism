// @vitest-environment happy-dom
/** The close button of the palette: its visible label must match its name (WCAG 2.5.3). */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CommandPalette } from "../src/components/CommandPalette";

afterEach(cleanup);

it("draws the Esc keycap from an attribute, so no text competes with the button name", () => {
  const onClose = vi.fn();
  render(
    <CommandPalette
      locale="en"
      mode="live"
      repos={{}}
      events={[]}
      decisions={{}}
      tastemakers={[]}
      me=""
      onClose={onClose}
      onAction={() => {}}
      onOpenRepo={() => {}}
      onSelectTastemaker={() => {}}
    />,
  );
  const close = screen.getByRole("button", { name: "Close command palette" });
  expect(close.textContent).toBe("");
  expect(close.getAttribute("aria-keyshortcuts")).toBe("Escape");
  const keycap = close.querySelector("kbd")!;
  expect(keycap.dataset.key).toBe("Esc");
  expect(keycap.className).toContain("after:content-[attr(data-key)]");

  fireEvent.click(close);
  expect(onClose).toHaveBeenCalledOnce();
});
