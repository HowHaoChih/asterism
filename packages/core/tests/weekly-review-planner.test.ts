import { describe, expect, it } from "vitest";
import * as core from "../src/index.ts";
import {
  WEEKLY_REVIEW_FOCUS_LIMIT,
  WEEKLY_REVIEW_LOCALES,
  WEEKLY_REVIEW_REASONS,
  WEEKLY_REVIEW_SECTIONS,
  WEEKLY_REVIEW_SECTION_LIMITS,
  buildWeeklyReviewPlan,
  computeWeeklyReviewProgress,
  formatWeeklyReviewMarkdown,
  getWeeklyReviewWeek,
  parseWeeklyReviewActionId,
  resolveWeeklyReviewLocale,
  type WeeklyReviewOptions,
  type WeeklyReviewPlan,
  type WeeklyReviewProjectInput,
  type WeeklyReviewQueueInput,
  type WeeklyReviewReleaseInput,
  type WeeklyReviewSectionId,
} from "../src/weeklyReviewPlanner.ts";

/** A Thursday; its week runs from 2026-12-21 to 2026-12-27. */
const NOW = "2026-12-24T12:00:00Z";
const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.parse(NOW) - days * DAY).toISOString();

/** A project that needs nothing: decided, noted, active and in good shape. */
const project = (
  fullName: string,
  patch: Partial<WeeklyReviewProjectInput> = {},
): WeeklyReviewProjectInput => ({
  fullName,
  starredAt: daysAgo(60),
  keptAt: daysAgo(50),
  hasNote: true,
  hasDecision: true,
  usageStatus: "inbox",
  archived: false,
  pushedAt: daysAgo(2),
  createdAt: daysAgo(900),
  description: "A fine project",
  topics: ["one", "two", "three"],
  license: "MIT",
  homepage: "https://example.com",
  stars: 1000,
  forks: 200,
  openIssues: 5,
  ...patch,
});
const queued = (
  fullName: string,
  patch: Partial<WeeklyReviewQueueInput> = {},
): WeeklyReviewQueueInput => ({
  fullName,
  status: "queued",
  addedAt: daysAgo(10),
  updatedAt: daysAgo(10),
  ...patch,
});
const release = (patch: Partial<WeeklyReviewReleaseInput> = {}): WeeklyReviewReleaseInput => ({
  tagName: "v2.0.0",
  publishedAt: daysAgo(3),
  name: "2.0.0",
  excerpt: "A new version",
  isPrerelease: false,
  impact: "major",
  isMajorVersion: true,
  hasBreakingChanges: false,
  ...patch,
});

const plan = (
  projects: readonly WeeklyReviewProjectInput[] = [],
  queue: readonly WeeklyReviewQueueInput[] = [],
  options: WeeklyReviewOptions = {},
) => buildWeeklyReviewPlan({ projects, queue }, { referenceDate: NOW, locale: "en", ...options });
const section = (result: WeeklyReviewPlan, id: WeeklyReviewSectionId) =>
  result.sections.find((entry) => entry.id === id)!;
const ids = (result: WeeklyReviewPlan, id?: WeeklyReviewSectionId) =>
  (id ? section(result, id).actions : result.actions).map((action) => action.id);

describe("the week", () => {
  it.each([
    ["2026-12-24T12:00:00Z", "2026-W52", "2026-12-21", "2026-12-27"],
    ["2026-12-21T00:00:00Z", "2026-W52", "2026-12-21", "2026-12-27"],
    ["2026-12-27T23:59:59Z", "2026-W52", "2026-12-21", "2026-12-27"],
    // The year of an ISO week is that of its Thursday.
    ["2027-01-01", "2026-W53", "2026-12-28", "2027-01-03"],
    ["2027-01-04", "2027-W01", "2027-01-04", "2027-01-10"],
    ["2024-12-30", "2025-W01", "2024-12-30", "2025-01-05"],
    ["2021-01-03", "2020-W53", "2020-12-28", "2021-01-03"],
    // The offset counts: this is still Sunday in UTC.
    ["2026-12-28T07:00:00+08:00", "2026-W52", "2026-12-21", "2026-12-27"],
  ])("puts %s into %s", (date, weekKey, weekStart, weekEnd) => {
    expect(getWeeklyReviewWeek(date)).toEqual({ weekKey, weekStart, weekEnd });
  });

  it("falls back to the current time for an unusable reference date", () => {
    const now = getWeeklyReviewWeek();
    for (const bad of [Number.NaN, Infinity, -5, 9e15, "nonsense", new Date("x"), null, {} as Date]) {
      expect(getWeeklyReviewWeek(bad)).toEqual(now);
      expect(plan([], [], { referenceDate: bad }).weekKey).toBe(now.weekKey);
    }
  });
});

describe("the sections", () => {
  it("leaves a healthy library alone", () => {
    const result = plan([project("acme/fine")]);
    expect(result).toMatchObject({ isEmpty: false, projectCount: 1, actions: [], focus: [], estimatedMinutes: 0 });
    // The section for spaced reviews needs their data; see weekly-review-spaced.test.ts.
    expect(result.sections.map(({ id }) => id)).toEqual(WEEKLY_REVIEW_SECTIONS.filter((id) => id !== "review"));
  });

  it("takes queue entries that are due before the week ends", () => {
    const result = plan([], [
      queued("acme/waits-long", { addedAt: daysAgo(30) }),
      queued("acme/due-sunday", { addedAt: "2026-12-20T10:00:00Z" }),
      queued("acme/due-monday", { addedAt: "2026-12-21T10:00:00Z" }),
      queued("acme/idle-reading", { status: "reading", updatedAt: daysAgo(4) }),
      queued("acme/busy-reading", { status: "reading", updatedAt: NOW }),
      queued("acme/finished", { status: "done" }),
    ]);
    expect(ids(result, "queue")).toEqual([
      "queue_reading:acme/idle-reading",
      "queue_waiting:acme/waits-long",
      // Read today: due again on Sunday, so it comes behind what is late already.
      "queue_reading:acme/busy-reading",
    ]);
    expect(section(result, "queue").actions[1]!.detail).toBe("Waiting for 30 days");
    expect(section(result, "queue")).toMatchObject({ totalCandidates: 4, leftOutCount: 1 });
  });

  it("prefers an explicit due date, and shows entries that lost their dates", () => {
    const epoch = "1970-01-01T00:00:00.000Z";
    const result = plan([], [
      queued("acme/later", { dueAt: "2027-02-01" }),
      queued("acme/now", { addedAt: NOW, dueAt: "2026-12-26" }),
      queued("acme/lost", { addedAt: epoch, updatedAt: "garbage" }),
    ]);
    expect(section(result, "queue").actions.map(({ fullName, detail }) => [fullName, detail])).toEqual([
      ["acme/lost", "Date added unknown"],
      ["acme/now", "Due 2026-12-26"],
    ]);
  });

  it("asks for a decision first and for a note afterwards", () => {
    const result = plan([
      project("acme/undecided", { hasDecision: false, hasNote: false }),
      project("acme/undecided-with-note", { hasDecision: false }),
      project("acme/kept", { hasNote: false }),
      project("acme/staged", { hasDecision: false, hasNote: false, usageStatus: "reference" }),
    ]);
    expect(new Set(ids(result, "notes"))).toEqual(
      new Set([
        "missing_decision:acme/undecided",
        "missing_decision:acme/undecided-with-note",
        "missing_note:acme/kept",
        "missing_note:acme/staged",
      ]),
    );
  });

  it("puts fresh stars and projects in use first, then the newest", () => {
    const bare = { hasNote: false, hasDecision: false, keptAt: null };
    const result = plan([
      project("acme/old", { ...bare, starredAt: daysAgo(400) }),
      project("acme/recent", { ...bare, starredAt: daysAgo(20) }),
      project("acme/used", { ...bare, starredAt: daysAgo(500), usageStatus: "using" }),
      project("acme/this-week", { ...bare, starredAt: daysAgo(1) }),
    ]);
    expect(section(result, "notes").actions.map((action) => action.fullName)).toEqual([
      "acme/this-week",
      "acme/used",
      "acme/recent",
      "acme/old",
    ]);
  });

  it("raises archived, deprecated and stale projects once, and asks nothing else about them", () => {
    const bare = { hasNote: false, hasDecision: false };
    const result = plan([
      project("acme/archived", { ...bare, archived: true, pushedAt: daysAgo(900) }),
      project("acme/deprecated", { ...bare, description: "Deprecated, use acme/new instead" }),
      project("acme/silent", { ...bare, pushedAt: daysAgo(365) }),
      project("acme/almost", { pushedAt: daysAgo(364) }),
    ]);
    expect(ids(result)).toEqual([
      "archived:acme/archived",
      "deprecated:acme/deprecated",
      "stale:acme/silent",
    ]);
    expect(section(result, "stale").actions[2]!.detail).toBe("No push for 365 days");
  });

  it("does not guess about projects without a push date", () => {
    for (const pushedAt of ["", null, undefined, "not a date", "2026-02-30"]) {
      expect(plan([project("acme/unknown", { pushedAt, license: null, topics: [] })]).actions).toEqual([]);
    }
  });

  it("finds security and breaking releases, and ignores the rest", () => {
    const result = plan([
      project("acme/secure", {
        releases: [
          release({ publishedAt: daysAgo(1) }),
          release({ tagName: "v1.9.1", publishedAt: daysAgo(4), impact: "patch", isMajorVersion: false, excerpt: "Security: fixes CVE-2026-12345" }),
        ],
      }),
      project("acme/major", { releases: [release()] }),
      project("acme/minor", { releases: [release({ impact: "minor", isMajorVersion: false })] }),
      project("acme/beta", { releases: [release({ isPrerelease: true })] }),
      project("acme/ancient", { releases: [release({ publishedAt: daysAgo(40) })] }),
      project("acme/future", { releases: [release({ publishedAt: "2030-01-01" })] }),
      project("acme/undated", { releases: [release({ publishedAt: "soon" })] }),
    ]);
    expect(ids(result, "risk")).toEqual([
      "security_release:acme/secure@2026-12-20",
      "breaking_release:acme/major@2026-12-21",
    ]);
    expect(section(result, "risk").actions[0]!.releaseTag).toBe("v1.9.1");
  });

  it("keeps the release window still from Monday to Sunday", () => {
    const projects = [project("acme/major", { releases: [release({ publishedAt: "2026-12-07T01:00:00Z" })] })];
    for (const referenceDate of ["2026-12-21T00:00:00Z", "2026-12-27T23:00:00Z"]) {
      expect(ids(plan(projects, [], { referenceDate }), "risk")).toHaveLength(1);
    }
    expect(ids(plan(projects, [], { referenceDate: "2026-12-28T00:00:00Z" }), "risk")).toHaveLength(0);
  });

  it("flags low vitality only for projects that still have a pulse", () => {
    const weak = { license: null, topics: [], description: "", homepage: "", forks: 0, openIssues: 900 };
    const result = plan([
      project("acme/weak", { ...weak, pushedAt: daysAgo(300) }),
      project("acme/gone", { ...weak, pushedAt: daysAgo(700) }),
    ]);
    expect(ids(result, "risk")).toEqual(["low_vitality:acme/weak"]);
    expect(section(result, "risk").actions[0]!.detail).toMatch(/^Vitality \d+ \/ 100$/);
    expect(ids(result, "stale")).toEqual(["stale:acme/gone"]);
  });
});

describe("hostile and broken input", () => {
  it("handles an empty library", () => {
    for (const snapshot of [undefined, null, {}, { projects: null, queue: null }, { projects: [], queue: [] }]) {
      const result = buildWeeklyReviewPlan(snapshot, { referenceDate: NOW });
      expect(result).toMatchObject({ isEmpty: true, projectCount: 0, actions: [], focus: [] });
      expect(computeWeeklyReviewProgress(result)).toMatchObject({ total: 0, done: 0, percent: 0 });
    }
  });

  it("drops malformed records and names", () => {
    const result = buildWeeklyReviewPlan(
      {
        projects: [null, 7, "x", {}, { fullName: 3 }, { fullName: "no-slash" }, { fullName: "a/b/c" }, { fullName: "a/.." }, { fullName: "a b/c" }, { fullName: `a/${"x".repeat(200)}` }] as unknown as WeeklyReviewProjectInput[],
        queue: [undefined, { fullName: "" }, { fullName: "evil\u202e/repo" }] as unknown as WeeklyReviewQueueInput[],
      },
      { referenceDate: NOW },
    );
    expect(result.isEmpty).toBe(true);
  });

  it("merges duplicates whatever their case", () => {
    const result = plan(
      [
        project("Acme/One", { hasNote: false, hasDecision: true }),
        project("acme/one", { hasNote: true, hasDecision: false }),
        project("acme/two", { hasNote: false }),
        project("ACME/TWO", { hasNote: false }),
      ],
      [queued("acme/One"), queued("ACME/one", { status: "reading" })],
    );
    expect(result.projectCount).toBe(2);
    expect(ids(result)).toEqual(["queue_waiting:acme/one", "missing_note:acme/two"]);
    expect(result.actions[0]!.fullName).toBe("Acme/One");
  });

  it("never yields NaN, whatever the numbers and dates are", () => {
    const bad = { stars: Number.NaN, forks: -1, openIssues: Infinity, starredAt: "NaN", keptAt: "9999-99-99", createdAt: "x" };
    const result = plan(
      [
        project("acme/a", { ...bad, hasNote: false, pushedAt: daysAgo(200), license: null, topics: null }),
        project("acme/b", { ...bad, archived: true, pushedAt: "x", description: null }),
        project("__proto__x/constructor", { ...bad, hasDecision: false }),
        project("acme/__proto__", { ...bad, hasDecision: false, pushedAt: "2099-01-01" }),
      ],
      [queued("acme/c", { addedAt: "2099-01-01", updatedAt: "x" }), queued("acme/d", { addedAt: "x", updatedAt: "x" })],
    );
    expect(result.actions.length).toBeGreaterThan(2);
    expect(JSON.stringify(result)).not.toMatch(/NaN|Infinity|:null,"priority"|undefined/);
    for (const action of result.actions) {
      expect(action.priority).toBeGreaterThanOrEqual(1);
      expect(action.priority).toBeLessThanOrEqual(100);
      expect(Number.isInteger(action.estimatedMinutes)).toBe(true);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("cleans what a release tag could hide", () => {
    const result = plan([
      project("acme/major", { releases: [release({ tagName: `v2\u202e\u0007${"9".repeat(100)}` })] }),
    ]);
    expect(section(result, "risk").actions[0]!.releaseTag).toBe(`v2${"9".repeat(58)}`);
  });
});

describe("limits, focus and determinism", () => {
  const crowd = () => [
    ...Array.from({ length: 12 }, (_, i) => project(`acme/archived-${i}`, { archived: true })),
    ...Array.from({ length: 12 }, (_, i) => project(`acme/bare-${i}`, { hasNote: false })),
    ...Array.from({ length: 6 }, (_, i) => project(`acme/major-${i}`, { releases: [release()] })),
  ];
  const line = () => Array.from({ length: 9 }, (_, i) => queued(`acme/archived-${i}`));

  it("caps every section and counts what is left out", () => {
    const result = plan(crowd(), line());
    for (const entry of result.sections) {
      expect(entry.actions).toHaveLength(WEEKLY_REVIEW_SECTION_LIMITS[entry.id]);
      expect(entry.leftOutCount).toBe(entry.totalCandidates - entry.actions.length);
      expect(entry.leftOutCount).toBeGreaterThan(0);
    }
    expect(result.estimatedMinutes).toBe(3 * 15 + 5 * 4 + 5 * 5 + 3 * 12);
  });

  it("builds a mixed focus list with one entry per project", () => {
    const { focus } = plan(crowd(), line());
    expect(focus).toHaveLength(WEEKLY_REVIEW_FOCUS_LIMIT);
    expect(new Set(focus.map((action) => action.fullName)).size).toBe(focus.length);
    expect(new Set(focus.map((action) => action.section)).size).toBeGreaterThanOrEqual(3);
    const priorities = focus.map((action) => action.priority);
    expect(priorities).toEqual([...priorities].sort((a, b) => b - a));
    // With nothing else to offer, one section may fill the list.
    expect(plan(crowd().slice(0, 12)).focus.map(({ section: id }) => id)).toEqual(Array(5).fill("stale"));
  });

  it("gives the same plan for the same input in any order, and changes no input", () => {
    const projects = crowd();
    const queue = line();
    const before = JSON.stringify([projects, queue]);
    const first = plan(projects, queue);
    expect(plan([...projects].reverse(), [...queue].reverse())).toEqual(first);
    expect(JSON.stringify([projects, queue])).toBe(before);
  });

  it("writes unique ids that can be read back", () => {
    const all = ids(plan(crowd(), line()));
    expect(new Set(all).size).toBe(all.length);
    for (const id of all) expect(parseWeeklyReviewActionId(id)).not.toBeNull();
    for (const bad of [null, 4, "", "x", "stale:nope", "stale:A/b", "other:a/b", "stale:a/b@yesterday", "stale:a/b ", "stale:a/../b", `stale:a/${"b".repeat(300)}`]) {
      expect(parseWeeklyReviewActionId(bad)).toBeNull();
    }
  });
});

describe("carrying a plan through the week", () => {
  const bare = (count: number, from = 0) =>
    Array.from({ length: count }, (_, i) =>
      project(`acme/p${i + from}`, { hasNote: false, keptAt: daysAgo(100 + i + from) }),
    );
  const carry = (from: WeeklyReviewPlan): WeeklyReviewOptions => ({
    plannedActionIds: ids(from),
    focusActionIds: from.focus.map((action) => action.id),
  });

  it("counts a written note as done instead of pulling in the next project", () => {
    const monday = plan(bare(10));
    expect(ids(monday)).toHaveLength(5);
    const projects = bare(10);
    projects[1]!.hasNote = true;
    const later = plan(projects, [], carry(monday));
    expect(ids(later)).toEqual(ids(monday));
    expect(later.actions.map((action) => action.resolved)).toEqual([false, true, false, false, false]);
    expect(later.actions[1]).toMatchObject({ fullName: "acme/p1", detail: "No longer needs attention" });
    expect(later.focus.map((action) => action.id)).toEqual(monday.focus.map((action) => action.id));
    expect(computeWeeklyReviewProgress(later)).toMatchObject({ total: 5, done: 1, percent: 20, remainingMinutes: 16 });
    // Four of the nine projects still open are planned.
    expect(section(later, "notes")).toMatchObject({ totalCandidates: 9, leftOutCount: 5 });
  });

  it("is stable when a plan is carried over again and again", () => {
    let current = plan(bare(10), [queued("acme/q")]);
    const first = current;
    for (let i = 0; i < 3; i += 1) current = plan(bare(10), [queued("acme/q")], carry(current));
    expect(current).toEqual(first);
  });

  it("fills free places, and always makes room for a security release", () => {
    const monday = plan(bare(2));
    expect(ids(plan(bare(4), [], carry(monday)))).toEqual([
      ...ids(monday),
      "missing_note:acme/p2",
      "missing_note:acme/p3",
    ]);

    const majors = Array.from({ length: 4 }, (_, i) => project(`acme/m${i}`, { releases: [release()] }));
    const full = plan(majors);
    expect(ids(full, "risk")).toHaveLength(3);
    const urgent = project("acme/urgent", { releases: [release({ excerpt: "Fixes CVE-2026-0001, a security vulnerability" })] });
    const updated = plan([...majors, urgent], [], carry(full));
    expect(ids(updated, "risk")).toEqual([...ids(full, "risk"), "security_release:acme/urgent@2026-12-21"]);
  });

  it("replaces a planned release with a newer one of the same project", () => {
    const monday = plan([project("acme/m", { releases: [release()] })]);
    const newer = release({ tagName: "v3.0.0", publishedAt: daysAgo(0) });
    expect(ids(plan([project("acme/m", { releases: [newer, release()] })], [], carry(monday)))).toEqual([
      "breaking_release:acme/m@2026-12-24",
    ]);
  });

  it("ignores broken ids, and shows nothing carried over for an empty library", () => {
    const broken = ["", "x", "stale:nope", null, 5] as unknown as string[];
    expect(plan(bare(1), [], { plannedActionIds: broken, focusActionIds: broken })).toEqual(plan(bare(1)));
    expect(plan([], [], { plannedActionIds: ["stale:acme/one"] }).actions).toEqual([]);
    const many = Array.from({ length: 500 }, (_, i) => `stale:acme/gone-${i}`);
    expect(plan(bare(1), [], { plannedActionIds: many }).actions).toHaveLength(11);
  });

  it("moves advice from recent weeks behind everything else", () => {
    const projects = Array.from({ length: 7 }, (_, i) =>
      project(`acme/a${i}`, { archived: true, pushedAt: daysAgo(900 - i) }),
    );
    const lastWeek = plan(projects);
    expect(ids(lastWeek)).toEqual([0, 1, 2, 3, 4].map((i) => `archived:acme/a${i}`));
    const thisWeek = plan(projects, [], { recentlyDoneActionIds: ids(lastWeek) });
    expect(ids(thisWeek)).toEqual([5, 6, 0, 1, 2].map((i) => `archived:acme/a${i}`));
    expect(thisWeek.focus[0]!.fullName).toBe("acme/a5");
  });
});

describe("progress", () => {
  it("counts checked actions, and 100% only when everything is done", () => {
    const result = plan(
      Array.from({ length: 3 }, (_, i) => project(`acme/a${i}`, { archived: true })),
      [queued("acme/q")],
    );
    const all = ids(result);
    expect(computeWeeklyReviewProgress(result, ["unknown", all[0]!, all[0]!])).toMatchObject({
      total: 4,
      done: 1,
      percent: 25,
      totalMinutes: 30,
      remainingMinutes: 15,
      sections: { queue: { total: 1, done: 1, percent: 100 }, stale: { total: 3, done: 0 }, notes: { total: 0, percent: 0 } },
      focus: { total: 4, done: 1 },
    });
    expect(computeWeeklyReviewProgress(result, new Set(all))).toMatchObject({ percent: 100, remainingMinutes: 0 });
  });
});

describe("locales and the Markdown summary", () => {
  const SECRET = `ghp_${"a1B2".repeat(9)}`;
  const projects = [
    project("secret-owner/secret-repo", { archived: true, description: "secret description" }),
    project("secret-owner/noted", { hasNote: false }),
    project("secret-owner/major", { releases: [release({ tagName: `v2-${SECRET}`, excerpt: SECRET })] }),
  ];
  const queue = [queued("secret-owner/queue")];

  it.each(WEEKLY_REVIEW_LOCALES)("writes a complete, redacted summary in %s", (locale) => {
    const result = plan(projects, queue, { locale });
    expect(result.locale).toBe(locale);
    const markdown = formatWeeklyReviewMarkdown(result, [result.focus[0]!.id]);
    expect(markdown).toContain("2026-W52");
    expect(markdown).toMatch(/1 \/ 4.*25%/);
    expect(markdown.match(/^- \[x\] /gm)).toHaveLength(1);
    expect(markdown.match(/^- \[ \] /gm)).toHaveLength(3);
    expect(markdown.match(/^# /gm)).toHaveLength(1);
    expect(markdown.match(/^## /gm)).toHaveLength(5);
    expect(markdown).not.toMatch(/secret|ghp_|v2|undefined|null/i);
    expect(markdown).not.toContain("NaN");
    expect(markdown.endsWith("\n")).toBe(true);
    // The text of a section never names a project either.
    for (const action of result.actions) expect(action.title + action.detail).not.toMatch(/secret/i);
  });

  it("has its own wording in every language", () => {
    const texts = WEEKLY_REVIEW_LOCALES.map((locale) => {
      const result = plan(projects, queue, { locale });
      return formatWeeklyReviewMarkdown(result) + JSON.stringify(result.sections);
    });
    expect(new Set(texts).size).toBe(WEEKLY_REVIEW_LOCALES.length);
    expect(texts[2]).not.toMatch(/[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/);
  });

  it("says so when there is nothing to do", () => {
    expect(formatWeeklyReviewMarkdown(plan())).toContain("The library is still empty");
    expect(formatWeeklyReviewMarkdown(plan([project("acme/fine")]))).toContain("Nothing needs attention this week.");
  });

  it("falls back to English", () => {
    expect(resolveWeeklyReviewLocale("zh-Hant-TW")).toBe("zh-TW");
    for (const locale of ["fr", "", null, undefined, "__proto__"]) {
      expect(resolveWeeklyReviewLocale(locale)).toBe("en");
      expect(plan([], [], { locale }).sections[0]!.title).toBe("Reading due");
    }
  });
});

it("plans 5,000 stars within 250 ms", () => {
  const projects = Array.from({ length: 5000 }, (_, i) =>
    project(`owner-${i % 700}/repo-${i}`, {
      hasNote: i % 3 === 0,
      hasDecision: i % 2 === 0,
      archived: i % 40 === 0,
      pushedAt: daysAgo(i % 800),
      starredAt: daysAgo(i % 1500),
      description: i % 60 === 0 ? "No longer maintained" : "A tool for reading and moving data",
      releases: i % 10 === 0 ? [release({ excerpt: "Security fixes and breaking changes" })] : [],
    }),
  );
  const queue = Array.from({ length: 25 }, (_, i) => queued(`owner-${i}/repo-${i}`));
  // The best of a few runs, so that a busy machine does not decide.
  const elapsed = Math.min(
    ...Array.from({ length: 5 }, () => {
      const started = performance.now();
      plan(projects, queue);
      return performance.now() - started;
    }),
  );
  expect(plan(projects, queue).projectCount).toBe(5000);
  expect(elapsed).toBeLessThan(250);
});

it("is exported from the package without replacing anything", () => {
  expect(core.buildWeeklyReviewPlan).toBe(buildWeeklyReviewPlan);
  expect(core.formatWeeklyReviewMarkdown).toBe(formatWeeklyReviewMarkdown);
  expect(core.WEEKLY_REVIEW_REASONS).toBe(WEEKLY_REVIEW_REASONS);
  expect(typeof core.computeCurationHabitGoals).toBe("function");
  expect(typeof core.computeLibraryGrowthTimeline).toBe("function");
});
