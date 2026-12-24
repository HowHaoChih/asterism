// @vitest-environment happy-dom
/** The review reminder of one decision: the real engine and storage, at a fixed time. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Decision, DecisionReviewState, Repo, SupportedLocale } from "@asterism/core";
import { DecisionRevisitSection } from "../src/components/DecisionRevisitSection";
import {
  DECISION_REVIEW_STORAGE_KEY,
  MAX_DECISION_REVIEWS,
  readDecisionReview,
  writeDecisionReview,
} from "../src/lib/decisionReviewStorage";
import { blankRepo } from "../src/store/quickCapture";

const LOCALES: SupportedLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];
const NOW = Date.UTC(2026, 11, 16, 12);
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

/** As the public star list reports it: license, homepage and counts are not known yet. */
const repo: Repo = {
  fullName: "Acme/Tool",
  description: "",
  language: "Rust",
  stars: 2000,
  topics: [],
  createdAt: "2020-01-01T00:00:00Z",
  pushedAt: ago(100),
  archived: false,
  htmlUrl: "https://github.com/Acme/Tool",
};
const kept = (days: number, patch: Partial<Decision> = {}): Decision => ({
  repo: repo.fullName,
  decision: "keep",
  decidedAt: ago(days),
  note: "private words",
  ...patch,
});

const view = (decision?: Decision, locale: SupportedLocale = "en", shown = repo) => (
  <DecisionRevisitSection repo={shown} decision={decision} locale={locale} />
);
const get = (id: string) => screen.getByTestId(`revisit-${id}`);
const query = (id: string) => screen.queryByTestId(`revisit-${id}`);
const click = (id: string) => {
  get(id).focus();
  fireEvent.click(get(id));
};
const section = () => screen.getByTestId("decision-revisit-section");
const status = () => [section().dataset.status, get("status").textContent];
const stored = () => JSON.parse(localStorage.getItem(DECISION_REVIEW_STORAGE_KEY) ?? "null");
function open(decision?: Decision) {
  const result = render(view(decision));
  click("toggle");
  return result;
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("decision revisit section", () => {
  it("shows the countdown while folded, and the rest on request", () => {
    render(view(kept(10)));
    expect(status()).toEqual(["upcoming", "Next review in 80 days"]);
    const panel = document.getElementById(get("toggle").getAttribute("aria-controls")!)!;
    expect(get("toggle").getAttribute("aria-expanded")).toBe("false");
    expect(panel.hidden).toBe(true);
    expect(panel.childElementCount).toBe(0);

    click("toggle");
    expect(get("toggle").getAttribute("aria-expanded")).toBe("true");
    expect(panel.hidden).toBe(false);
    expect(get("date").textContent).toBe("Review date: Mar 6, 2027, every 90 days.");
    expect(within(get("reasons")).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "You saved it 10 days ago and have not reviewed it yet.",
    ]);
    // Nothing to put off yet.
    expect(query("snooze")).toBeNull();
    expect(section().textContent).not.toContain("private words");
    expect(stored()).toBeNull();
  });

  it("stays calm without a decision to review", () => {
    for (const decision of [undefined, kept(400, { decision: "skip" })]) {
      const { unmount } = open(decision);
      expect(section().dataset.status).toBe("none");
      expect(get("empty").textContent).toContain("Save this project");
      for (const id of ["date", "review", "snooze", "interval-auto"]) expect(query(id)).toBeNull();
      unmount();
    }
  });

  it("starts the schedule as soon as the project is saved", () => {
    const { rerender } = open();
    rerender(view(kept(0)));
    expect(status()).toEqual(["upcoming", "Next review in 90 days"]);
    expect(query("empty")).toBeNull();
  });

  it("marks a review as done and takes it back, without losing the focus", () => {
    open(kept(120));
    expect(status()).toEqual(["overdue", "Review overdue by 30 days"]);
    click("review");
    expect(status()).toEqual(["upcoming", "Next review in 90 days"]);
    expect(stored()).toEqual({
      "acme/tool": { interval: "auto", lastReviewedAt: ago(0), snoozedUntil: null },
    });
    expect(get("review").textContent).toBe("Undo the review");
    expect(document.activeElement).toBe(get("review"));

    click("review");
    expect(status()).toEqual(["overdue", "Review overdue by 30 days"]);
    expect(stored()).toEqual({});
    expect(get("review").textContent).toBe("Mark as reviewed");
    expect(document.activeElement).toBe(get("review"));
  });

  it("snoozes a due review and ends the snooze with the same button", () => {
    open(kept(92));
    expect(status()).toEqual(["due", "Review due, 2 days past the date"]);
    click("snooze");
    expect(status()).toEqual(["paused", "Snoozed, back in 7 days"]);
    expect(get("date").textContent).toBe("The reminder returns on Dec 23, 2026.");
    expect(get("snooze").textContent).toBe("End the snooze");
    expect(document.activeElement).toBe(get("snooze"));
    click("snooze");
    expect(section().dataset.status).toBe("due");
    expect(stored()).toEqual({});
  });

  it("changes the interval and remembers it for this project only", () => {
    const { unmount } = open(kept(60));
    const pressed = () =>
      ["auto", "30", "90", "180"].filter((id) => get(`interval-${id}`).getAttribute("aria-pressed") === "true");
    expect(pressed()).toEqual(["auto"]);
    click("interval-30");
    expect(pressed()).toEqual(["30"]);
    expect(status()[1]).toBe("Review overdue by 30 days");
    click("interval-180");
    expect(status()[1]).toBe("Next review in 120 days");
    unmount();

    render(view(kept(60)));
    expect(status()[1]).toBe("Next review in 120 days");
    cleanup();
    render(view(kept(60), "en", { ...repo, fullName: "acme/other" }));
    expect(status()[1]).toBe("Next review in 30 days");
  });

  it("explains a shorter interval with the health of the project", () => {
    render(view(kept(60), "en", { ...repo, archived: true }));
    click("toggle");
    expect(status()[1]).toBe("Review overdue by 30 days");
    expect(get("reasons").textContent).toContain("archived");
  });

  it("judges the health only from data that GitHub reported", () => {
    const countdown = (shown: Repo) => {
      const { unmount } = render(view(kept(10), "en", shown));
      const text = status()[1];
      unmount();
      return text;
    };
    const synced = { ...repo, license: undefined, homepage: "", forks: 0, openIssues: 900, pushedAt: ago(300) };
    const healthy = {
      ...repo, license: "MIT", homepage: "https://acme.dev", description: "A tool", topics: ["a", "b", "c"],
      forks: 600, openIssues: 10, pushedAt: ago(2),
    };
    expect(countdown(repo)).toBe("Next review in 80 days");
    expect(countdown(blankRepo("delta/captured"))).toBe("Next review in 80 days");
    expect(countdown(synced)).toBe("Next review in 20 days");
    expect(countdown(healthy)).toBe("Next review in 170 days");
  });

  it("keeps working and says so when nothing can be stored", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      clear: () => undefined,
    });
    open(kept(120));
    expect(query("unsaved")).toBeNull();
    click("review");
    expect(section().dataset.status).toBe("upcoming");
    expect(get("unsaved").getAttribute("role")).toBe("alert");
  });

  it("speaks all five languages, and English for any other", () => {
    const texts = new Map<string, string>();
    const read = (locale: string) => {
      const { unmount } = render(view(kept(92), locale as SupportedLocale));
      click("toggle");
      const result = [section().lang, section().textContent!] as const;
      unmount();
      return result;
    };
    for (const locale of LOCALES) {
      const [lang, text] = read(locale);
      expect(lang).toBe(locale);
      texts.set(locale, text);
    }
    expect(new Set(texts.values()).size).toBe(LOCALES.length);
    expect(read("fr")).toEqual(["en", texts.get("en")]);
  });

  it("labels its controls", () => {
    open(kept(92));
    expect(screen.getByRole("group", { name: "Review interval" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Why" })).toBeTruthy();
    expect(screen.getByRole("status")).toBe(get("status"));
    expect(screen.getByRole("button", { name: "Hide review — Decision review" })).toBe(get("toggle"));
    for (const button of screen.getAllByRole("button")) expect(button.getAttribute("type")).toBe("button");
  });

  it("uses theme colors and never injects HTML", () => {
    const source = readFileSync(resolve(__dirname, "../src/components/DecisionRevisitSection.tsx"), "utf8");
    expect(source).not.toMatch(/dangerouslySetInnerHTML|#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i);
  });
});

describe("review storage", () => {
  const EMPTY: DecisionReviewState = { interval: "auto", lastReviewedAt: null, snoozedUntil: null };
  const REVIEWED: DecisionReviewState = { ...EMPTY, lastReviewedAt: "2026-12-01T00:00:00.000Z" };
  const store = (value: string) => localStorage.setItem(DECISION_REVIEW_STORAGE_KEY, value);

  it("ignores the case of the name", () => {
    expect(writeDecisionReview("Acme/Tool", REVIEWED)).toBe(true);
    expect(readDecisionReview("acme/tool")).toEqual(REVIEWED);
    expect(readDecisionReview("acme/other")).toEqual(EMPTY);
  });

  it.each(["", "{", "null", "7", '"x"', "[]", '{"acme/tool":5}', '{"acme/tool":[]}', '{"__proto__":{"interval":30}}'])(
    "reads %j as empty and can be written afterwards",
    (payload) => {
      store(payload);
      expect(readDecisionReview("acme/tool")).toEqual(EMPTY);
      expect(readDecisionReview("__proto__")).toEqual(EMPTY);
      expect(writeDecisionReview("acme/tool", REVIEWED)).toBe(true);
      expect(readDecisionReview("acme/tool")).toEqual(REVIEWED);
      expect(({} as Record<string, unknown>).interval).toBeUndefined();
    },
  );

  it("drops broken fields one by one", () => {
    store('{"acme/tool":{"interval":45,"lastReviewedAt":"2026-12-01","snoozedUntil":"2026-02-31","note":"x"}}');
    expect(readDecisionReview("acme/tool")).toEqual({ ...EMPTY, lastReviewedAt: "2026-12-01" });
  });

  it("keeps the other projects, and drops the oldest change above the limit", () => {
    const many = Array.from({ length: MAX_DECISION_REVIEWS }, (_, i) => [`acme/tool-${i}`, REVIEWED]);
    store(JSON.stringify(Object.fromEntries(many)));
    writeDecisionReview("acme/new", REVIEWED);
    const names = Object.keys(stored());
    expect(names).toHaveLength(MAX_DECISION_REVIEWS);
    expect([names[0], names.at(-1)]).toEqual(["acme/tool-1", "acme/new"]);
  });

  it("never throws without a usable storage", () => {
    const blocked = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(readDecisionReview("acme/tool", blocked)).toEqual(EMPTY);
    expect(writeDecisionReview("acme/tool", REVIEWED, blocked)).toBe(false);
    expect(readDecisionReview("acme/tool", null)).toEqual(EMPTY);
    expect(writeDecisionReview("acme/tool", REVIEWED, null)).toBe(false);
    vi.stubGlobal("localStorage", undefined);
    expect(writeDecisionReview("acme/tool", REVIEWED)).toBe(false);
    vi.unstubAllGlobals();
  });
});
