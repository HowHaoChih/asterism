// @vitest-environment happy-dom
/** The contribution plan inside the drawer. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import type { Repo } from "@asterism/core";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { preloadLazyViews } from "../src/lib/lazyView";
import { blankRepo } from "../src/store/quickCapture";

const repo = (fullName: string): Repo => ({
  fullName,
  description: "",
  language: "TypeScript",
  stars: 2000,
  topics: [],
  createdAt: "2015-01-01T00:00:00Z",
  pushedAt: new Date(Date.now() - 86_400_000).toISOString(),
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
});
const one = repo("acme/one");
const two = repo("acme/two");

const noop = () => undefined;
const drawer = (patch: Partial<ComponentProps<typeof TriageDrawer>> = {}) => (
  <TriageDrawer
    repo={one}
    brief={null}
    starredBy={[]}
    loading={false}
    llmEnabled={false}
    locale="en"
    repos={{ [one.fullName]: one, [two.fullName]: two }}
    libraryRepos={new Set([one.fullName, two.fullName])}
    onOpenRepo={noop}
    onClose={noop}
    onRefresh={noop}
    onDecide={noop}
    onUndo={noop}
    {...patch}
  />
);
const section = () => screen.getByTestId("contribution-blueprint-section");
const toggle = () => screen.getByTestId("blueprint-toggle");
const readme = () => screen.getByRole<HTMLInputElement>("checkbox", { name: "Read the README" });
const follows = (first: string, second: string) =>
  screen.getByTestId(first).compareDocumentPosition(screen.getByTestId(second)) ===
  Node.DOCUMENT_POSITION_FOLLOWING;

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("contribution blueprint in the drawer", () => {
  it("loads after the drawer itself", async () => {
    render(drawer());
    expect(screen.getByTestId("triage-drawer")).toBeTruthy();
    expect(screen.queryByTestId("contribution-blueprint-section")).toBeNull();
    await waitFor(section, { timeout: 15_000 });
  });

  describe("once loaded", () => {
    beforeAll(async () => {
      await preloadLazyViews();
    });

    it("sits folded between the decision review and the manifest matcher", () => {
      render(drawer());
      expect(follows("decision-revisit-section", "contribution-blueprint-section")).toBe(true);
      expect(follows("contribution-blueprint-section", "stack-manifest-section")).toBe(true);
      expect(toggle().getAttribute("aria-expanded")).toBe("false");
    });

    it("keeps each project apart and folds again for the next one", () => {
      const { rerender } = render(drawer());
      fireEvent.click(toggle());
      fireEvent.click(readme());

      rerender(drawer({ repo: two }));
      expect(toggle().getAttribute("aria-expanded")).toBe("false");
      fireEvent.click(toggle());
      expect(readme().checked).toBe(false);

      rerender(drawer());
      fireEvent.click(toggle());
      expect(readme().checked).toBe(true);
    });

    it("waits until the project was fetched", () => {
      render(drawer({ repo: blankRepo("delta/captured") }));
      expect(screen.getByTestId("decision-revisit-section")).toBeTruthy();
      expect(screen.queryByTestId("contribution-blueprint-section")).toBeNull();
    });

    it("leaves the shortcuts of the drawer and the decision alone", () => {
      const onDecide = vi.fn();
      const onNavigate = vi.fn();
      render(drawer({ onDecide, onNavigate }));
      fireEvent.click(toggle());
      fireEvent.click(readme());
      expect(onDecide).not.toHaveBeenCalled();
      fireEvent.keyDown(toggle(), { key: "j" });
      expect(onNavigate).toHaveBeenCalledWith(1);
    });
  });
});
