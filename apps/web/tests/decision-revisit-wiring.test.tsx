// @vitest-environment happy-dom
/** The review reminder inside the drawer. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import type { Decision, Repo } from "@asterism/core";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { preloadLazyViews } from "../src/lib/lazyView";
import { blankRepo } from "../src/store/quickCapture";

const DAY = 86_400_000;
const repo = (fullName: string): Repo => ({
  fullName,
  description: "",
  language: "TypeScript",
  stars: 2000,
  topics: [],
  createdAt: "2015-01-01T00:00:00Z",
  pushedAt: new Date(Date.now() - 100 * DAY).toISOString(),
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
});
const one = repo("acme/one");
const two = repo("acme/two");
const kept = ({ fullName }: Repo): Decision => ({
  repo: fullName,
  decision: "keep",
  decidedAt: new Date(Date.now() - 120 * DAY).toISOString(),
});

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
const section = () => screen.getByTestId("decision-revisit-section");
const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));
const follows = (first: string, second: string) =>
  screen.getByTestId(first).compareDocumentPosition(screen.getByTestId(second)) ===
  Node.DOCUMENT_POSITION_FOLLOWING;

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("decision review in the drawer", () => {
  it("loads after the drawer itself", async () => {
    render(drawer({ decision: kept(one) }));
    expect(screen.getByTestId("triage-drawer")).toBeTruthy();
    expect(screen.queryByTestId("decision-revisit-section")).toBeNull();
    await waitFor(section, { timeout: 15_000 });
  });

  describe("once loaded", () => {
    beforeAll(async () => {
      await preloadLazyViews();
    });

    it("sits folded between the scorecard and the manifest matcher", () => {
      render(drawer({ decision: kept(one) }));
      expect(follows("decision-scorecard-section", "decision-revisit-section")).toBe(true);
      expect(follows("decision-revisit-section", "stack-manifest-section")).toBe(true);
      expect(screen.getByTestId("revisit-toggle").getAttribute("aria-expanded")).toBe("false");
      expect(section().dataset.status).toBe("overdue");
    });

    it("keeps each project apart and folds again for the next one", () => {
      const { rerender } = render(drawer({ decision: kept(one) }));
      click("revisit-toggle");
      click("revisit-review");
      expect(section().dataset.status).toBe("upcoming");

      rerender(drawer({ repo: two, decision: kept(two) }));
      expect(section().dataset.status).toBe("overdue");
      expect(screen.getByTestId("revisit-toggle").getAttribute("aria-expanded")).toBe("false");

      rerender(drawer({ decision: kept(one) }));
      expect(section().dataset.status).toBe("upcoming");
      click("revisit-toggle");
      // Taking a review back is offered right after it, not on a later visit.
      expect(screen.getByTestId("revisit-review").textContent).toBe("Mark as reviewed");
    });

    it("follows the decision, also for a project without any data", () => {
      const { rerender } = render(drawer());
      expect(section().dataset.status).toBe("none");
      rerender(drawer({ decision: kept(one) }));
      expect(section().dataset.status).toBe("overdue");

      const captured = blankRepo("delta/captured");
      rerender(drawer({ repo: captured, decision: kept(captured) }));
      expect(section().dataset.status).toBe("overdue");
      expect(screen.queryByTestId("decision-scorecard-section")).toBeNull();
    });

    it("leaves the shortcuts of the drawer and the decision alone", () => {
      const onDecide = vi.fn();
      const onUndo = vi.fn();
      const onNavigate = vi.fn();
      render(drawer({ decision: kept(one), onDecide, onUndo, onNavigate }));
      click("revisit-toggle");
      for (const id of ["revisit-snooze", "revisit-interval-30", "revisit-review"]) click(id);
      expect(onDecide).not.toHaveBeenCalled();
      expect(onUndo).not.toHaveBeenCalled();
      fireEvent.keyDown(screen.getByTestId("revisit-review"), { key: "j" });
      expect(onNavigate).toHaveBeenCalledWith(1);
    });
  });
});
