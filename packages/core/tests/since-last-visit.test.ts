/** Since last visit: what the comparison of two snapshots reports, and what it stays quiet about. */
import { describe, expect, it } from "vitest";
import * as core from "../src/index.ts";
import {
  LAST_VISIT_MAX_REPOS,
  SINCE_LAST_VISIT_ACTION_LIMIT,
  SINCE_LAST_VISIT_HIGHLIGHT_LIMIT,
  SINCE_LAST_VISIT_KINDS,
  SINCE_LAST_VISIT_LOCALES,
  SINCE_LAST_VISIT_SECTION_LIMIT,
  computeSinceLastVisit,
  createLastVisitSnapshot,
  formatSinceLastVisitMarkdown,
  resolveSinceLastVisitLocale,
  type LastVisitRepo,
  type LastVisitSnapshotInput,
  type SinceLastVisitOptions,
} from "../src/sinceLastVisit.ts";

const NOW = "2026-12-24T12:00:00.000Z";
const daysAgo = (days: number) => new Date(Date.parse(NOW) - days * 86_400_000).toISOString();
const VISIT = daysAgo(7);

const repo = (fullName: string, patch: Partial<LastVisitRepo> = {}): LastVisitRepo => ({
  fullName,
  archived: false,
  stars: 1000,
  license: "MIT",
  pushedAt: daysAgo(10),
  latestRelease: { tagName: "v1.0.0", publishedAt: daysAgo(40) },
  vitality: 70,
  savedAt: daysAgo(100),
  ...patch,
});
const compare = (
  before: LastVisitRepo[] | LastVisitSnapshotInput | null,
  after: LastVisitRepo[],
  options: SinceLastVisitOptions = {},
) =>
  computeSinceLastVisit(Array.isArray(before) ? { visitAt: VISIT, repos: before } : before, after, {
    referenceDate: NOW,
    locale: "en",
    ...options,
  });
/** The single change of one project between two visits. */
const changeOf = (before: Partial<LastVisitRepo>, after: Partial<LastVisitRepo>, visitAt: unknown = VISIT) => {
  const recap = compare({ visitAt: visitAt as string, repos: [repo("acme/one", before)] }, [repo("acme/one", after)]);
  const items = recap.sections.flatMap((section) => section.items);
  expect(items.length).toBeLessThanOrEqual(1);
  return items[0] ? { kind: items[0].kind, detail: items[0].detail } : null;
};

describe("the library itself", () => {
  it("lists what was added and removed, newest star first", () => {
    const recap = compare(
      [repo("acme/stays"), repo("acme/gone")],
      [
        repo("acme/older", { savedAt: daysAgo(5) }),
        repo("acme/stays"),
        repo("acme/newer", { savedAt: daysAgo(1) }),
        repo("acme/undated", { savedAt: "soon" }),
      ],
    );
    expect(recap).toMatchObject({
      status: "changes",
      previousVisitAt: VISIT,
      elapsedDays: 7,
      previousCount: 2,
      currentCount: 4,
      changedProjects: 4,
    });
    expect(recap.sections.map(({ id, total }) => [id, total])).toEqual([["added", 3], ["removed", 1]]);
    expect(recap.sections[0]!.items.map(({ fullName, detail }) => [fullName, detail])).toEqual([
      ["acme/newer", "Saved 2026-12-23"],
      ["acme/older", "Saved 2026-12-19"],
      ["acme/undated", ""],
    ]);
    // The reader did this, so it is no highlight.
    expect(recap.highlights).toEqual([]);
    expect(recap.actions).toEqual([
      { id: "sort_added", title: "Add a note or a tag to 3 new projects", count: 3, fullName: "acme/newer" },
    ]);
  });

  it("matches names without regard to case, and counts a duplicate once", () => {
    const recap = compare(
      [repo("Acme/One"), repo("acme/one", { archived: true, stars: 1 })],
      [repo("ACME/one"), repo("acme/ONE", { archived: true })],
    );
    expect(recap).toMatchObject({ status: "no_changes", previousCount: 1, currentCount: 1 });
  });

  it("does not call everything new when the last snapshot was cut off", () => {
    const before = { visitAt: VISIT, repos: [repo("acme/known")], truncated: true };
    const recap = compare(before, [
      repo("acme/known"),
      repo("acme/was-cut-off", { savedAt: daysAgo(500) }),
      repo("acme/undated", { savedAt: null }),
      repo("acme/new", { savedAt: daysAgo(2) }),
    ]);
    expect(recap.sections.map(({ id, items }) => [id, items.map((item) => item.fullName)])).toEqual([
      ["added", ["acme/new"]],
    ]);
  });
});

describe("what happened to a project", () => {
  it("reports a new archive flag, and nothing that follows from it", () => {
    expect(changeOf({}, { archived: true, vitality: 20 })).toEqual({ kind: "archived", detail: "" });
    expect(changeOf({ archived: true }, { archived: true })).toBeNull();
    // Unknown last time: it may have been archived for years.
    expect(changeOf({ archived: null }, { archived: true })).toBeNull();
  });

  it.each([
    ["MIT", "AGPL-3.0", "license_tightened", "MIT → AGPL-3.0"],
    ["Apache-2.0", "BUSL-1.1", "license_tightened", "Apache-2.0 → BUSL-1.1"],
    ["GPL-3.0", "MIT", "license_relaxed", "GPL-3.0 → MIT"],
    ["MIT", "Apache-2.0", "license_changed", "MIT → Apache-2.0"],
    ["MIT", "Custom-Thing", "license_changed", "MIT → Custom-Thing"],
    ["MIT", "", "license_lost", "MIT → no license"],
    ["", "MIT", "license_gained", "no license → MIT"],
  ])("grades the license change %s to %s", (from, to, kind, detail) => {
    expect(changeOf({ license: from }, { license: to })).toEqual({ kind, detail });
  });

  it("ignores a license that is the same or unknown on either side", () => {
    expect(changeOf({ license: "mit" }, { license: "MIT" })).toBeNull();
    expect(changeOf({ license: null }, { license: "MIT" })).toBeNull();
    expect(changeOf({ license: "MIT" }, { license: undefined })).toBeNull();
  });

  it("reports star changes that are large for the project, with the daily pace", () => {
    expect(changeOf({ stars: 1000 }, { stars: 1350 })).toEqual({
      kind: "stars_up",
      detail: "+350 stars (+35%), about 50 a day",
    });
    expect(changeOf({ stars: 1000 }, { stars: 1099 })).toBeNull();
    expect(changeOf({ stars: 10 }, { stars: 29 })).toBeNull();
    expect(changeOf({ stars: 100_000 }, { stars: 103_500 })!.detail).toBe(
      "+3,500 stars (+4%), about 500 a day",
    );
    expect(changeOf({ stars: 1000 }, { stars: 700 })).toEqual({
      kind: "stars_down",
      detail: "−300 stars (−30%)",
    });
    expect(changeOf({ stars: 0 }, { stars: 70 })!.detail).toBe("+70 stars, about 10 a day");
  });

  it("raises the bar for stars with the length of the absence", () => {
    expect(changeOf({ stars: 1000 }, { stars: 1200 }, daysAgo(20))!.kind).toBe("stars_up");
    expect(changeOf({ stars: 1000 }, { stars: 1200 }, daysAgo(300))).toBeNull();
  });

  it("reports a newer release once, and marks a major one", () => {
    const next = { tagName: "v1.1.0", publishedAt: daysAgo(2) };
    expect(changeOf({}, { latestRelease: next })).toEqual({
      kind: "release",
      detail: "v1.1.0, released 2026-12-22",
    });
    expect(changeOf({}, { latestRelease: { ...next, tagName: "v2.0.0", isMajor: true } })!.kind).toBe("release_major");
    // Published before the visit, but only learned about since.
    expect(changeOf({}, { latestRelease: { ...next, publishedAt: daysAgo(9) } })!.kind).toBe("release");
    expect(changeOf({ latestRelease: null }, { latestRelease: { ...next, publishedAt: daysAgo(9) } })).toBeNull();
    expect(changeOf({ latestRelease: null }, { latestRelease: next })!.kind).toBe("release");
    // The latest release was withdrawn, or the date makes no sense.
    expect(changeOf({}, { latestRelease: { tagName: "v0.9.0", publishedAt: daysAgo(80) } })).toBeNull();
    expect(changeOf({}, { latestRelease: { ...next, publishedAt: daysAgo(-9) } })).toBeNull();
    expect(changeOf({}, { latestRelease: null })).toBeNull();
  });

  it("notices a comeback, a project that went quiet and a move of the vitality score", () => {
    expect(changeOf({ pushedAt: daysAgo(400) }, { pushedAt: daysAgo(3) })).toEqual({
      kind: "revived",
      detail: "Pushed again after 397 days",
    });
    expect(changeOf({ pushedAt: daysAgo(366) }, { pushedAt: daysAgo(366) })).toEqual({
      kind: "quiet",
      detail: "Last push 366 days ago",
    });
    // It was quiet before, so the reader has seen that already.
    expect(changeOf({ pushedAt: daysAgo(500) }, { pushedAt: daysAgo(500) })).toBeNull();
    expect(changeOf({ vitality: 70 }, { vitality: 50 })).toEqual({
      kind: "vitality_down",
      detail: "Vitality 70 → 50",
    });
    expect(changeOf({ vitality: 50 }, { vitality: 65 })!.kind).toBe("vitality_up");
    expect(changeOf({ vitality: 70 }, { vitality: 60 })).toBeNull();
    expect(changeOf({ vitality: null }, { vitality: 10 })).toBeNull();
  });

  it("counts projects with new commits, notable or not", () => {
    const recap = compare(
      [repo("a/a"), repo("a/b"), repo("a/c", { pushedAt: null })],
      [repo("a/a", { pushedAt: daysAgo(1) }), repo("a/b"), repo("a/c", { pushedAt: daysAgo(1) })],
    );
    expect(recap).toMatchObject({ status: "no_changes", pushedProjects: 1, changedProjects: 0 });
  });
});

describe("highlights and next steps", () => {
  const many = (prefix: string, count: number, patch: Partial<LastVisitRepo> = {}) =>
    Array.from({ length: count }, (_, i) => repo(`${prefix}/r${i}`, patch));
  const recap = compare(
    [...many("archived", 4), ...many("license", 4), ...many("stars", 4), ...many("major", 1), ...many("still", 1)],
    [
      ...many("archived", 4, { archived: true }),
      ...many("license", 4, { license: "AGPL-3.0", archived: true }),
      ...many("stars", 4, { stars: 9000 }),
      ...many("major", 1, { latestRelease: { tagName: "v2", publishedAt: daysAgo(1), isMajor: true } }),
      ...many("still", 1),
      ...many("new", 2, { savedAt: daysAgo(1) }),
    ],
  );

  it("mixes the sections and names a project once", () => {
    expect(recap.highlights).toHaveLength(SINCE_LAST_VISIT_HIGHLIGHT_LIMIT);
    expect(recap.highlights.map(({ kind }) => kind)).toEqual([
      "license_tightened",
      "license_tightened",
      "archived",
      "archived",
      "release_major",
    ]);
    const names = recap.highlights.map(({ fullName }) => fullName);
    expect(new Set(names).size).toBe(names.length);
  });

  it("suggests a few steps, the most pressing first, each with a project to start with", () => {
    expect(recap.actions).toHaveLength(SINCE_LAST_VISIT_ACTION_LIMIT);
    expect(recap.actions.map(({ id, count }) => [id, count])).toEqual([
      ["review_license", 4],
      ["replace_archived", 8],
      ["read_major_release", 1],
      ["sort_added", 2],
    ]);
    expect(recap.actions[2]).toMatchObject({
      title: "Read the notes of 1 major release before you upgrade",
      fullName: "major/r0",
    });
  });

  it("caps long lists and says how much is left out", () => {
    const added = compare([], many("new", 80));
    expect(added.sections[0]).toMatchObject({
      total: 80,
      leftOutCount: 80 - SINCE_LAST_VISIT_SECTION_LIMIT,
      kindCounts: { added: 80 },
    });
    expect(added.sections[0]!.items).toHaveLength(SINCE_LAST_VISIT_SECTION_LIMIT);
    expect(compare([], many("new", 3), { sectionLimit: 1 }).sections[0]!.leftOutCount).toBe(2);
    expect(compare([], many("new", 3), { sectionLimit: Number.NaN }).sections[0]!.leftOutCount).toBe(0);
  });

  it("does not depend on the order of the input", () => {
    const before = [...many("a", 6), ...many("b", 6)];
    const after = [...many("a", 6, { archived: true, stars: 5000 }), ...many("c", 6)];
    expect(compare([...before].reverse(), [...after].reverse())).toEqual(compare(before, after));
  });
});

describe("visits without a usable snapshot or date", () => {
  it("treats a missing or unreadable snapshot as the first visit", () => {
    for (const before of [
      null,
      undefined,
      {},
      { visitAt: VISIT },
      { visitAt: VISIT, repos: "x" },
      { visitAt: VISIT, repos: [null, 7, { fullName: "no-slash" }] },
    ]) {
      const recap = compare(before as LastVisitSnapshotInput, [repo("a/a")]);
      expect(recap, JSON.stringify(before)).toMatchObject({
        status: "first_visit",
        previousVisitAt: null,
        elapsedDays: null,
        sections: [],
        highlights: [],
        actions: [],
      });
    }
  });

  it("compares with a library that was empty, but not with one that is", () => {
    expect(compare([], [repo("a/a")])).toMatchObject({ status: "changes", previousCount: 0, elapsedDays: 7 });
    const nothing = compare([repo("a/a")], []);
    expect(nothing).toMatchObject({ status: "empty", previousCount: 1, currentCount: 0, sections: [] });
    expect(compare(null, []).status).toBe("empty");
  });

  it("keeps comparing when the date is missing, broken or in the future", () => {
    for (const visitAt of [null, undefined, "", "yesterday", "2026-02-30", Number.NaN, 9e15, {}, daysAgo(-2)]) {
      const recap = compare(
        { visitAt: visitAt as string, repos: [repo("a/a"), repo("a/b", { pushedAt: daysAgo(366) })] },
        [repo("a/a", { stars: 2000 }), repo("a/b", { pushedAt: daysAgo(366) })],
      );
      expect(recap, String(visitAt)).toMatchObject({ previousVisitAt: null, elapsedDays: null });
      // No pace without a duration, and no claim about when a project went quiet.
      expect(recap.sections.flatMap(({ items }) => items.map(({ detail }) => detail))).toEqual([
        "+1,000 stars (+100%)",
      ]);
      expect(formatSinceLastVisitMarkdown(recap)).toContain("Last visit: date unknown");
    }
  });

  it("forgives a clock that is a little ahead, and reads every kind of date", () => {
    const ahead = new Date(Date.parse(NOW) + 60_000).toISOString();
    expect(compare({ visitAt: ahead, repos: [repo("a/a")] }, [repo("a/a")])).toMatchObject({
      previousVisitAt: NOW,
      elapsedDays: 0,
    });
    for (const visitAt of [new Date(VISIT), Date.parse(VISIT)]) {
      expect(compare({ visitAt, repos: [] }, [repo("a/a")]).elapsedDays).toBe(7);
    }
  });

  it("uses the current time without a usable reference date", () => {
    const recap = compare(null, [repo("a/a")], { referenceDate: "never" });
    expect(Math.abs(Date.parse(recap.referenceDate) - Date.now())).toBeLessThan(5000);
  });

  it("survives missing and hostile fields", () => {
    const bare = (fullName: unknown, patch: object = {}) => ({ fullName, ...patch }) as unknown as LastVisitRepo;
    const hostile = [
      bare("a/bare"),
      bare("__proto__/constructor"),
      bare("a/odd", { stars: Number.NaN, archived: "yes", license: 7, pushedAt: {}, latestRelease: [], vitality: -4 }),
      bare("a/inf", { stars: Infinity, vitality: Infinity, latestRelease: { tagName: "", publishedAt: VISIT } }),
      bare(`a/${"x".repeat(500)}`),
      bare("../../etc/passwd"),
      bare("<img src=x>/y"),
      bare(null),
      null as unknown as LastVisitRepo,
    ];
    const recap = compare(hostile, [...hostile, repo("a/new")]);
    expect(recap).toMatchObject({ previousCount: 4, currentCount: 5, changedProjects: 1 });
    expect(JSON.stringify(recap)).not.toMatch(/NaN|undefined|Infinity/);
    expect(({} as { constructor: unknown }).constructor).toBe(Object);
  });

  it("strips invisible characters from licenses and tags", () => {
    const tagName = `v2\u202e\u0000${"9".repeat(500)}`;
    const detail = changeOf({}, { latestRelease: { tagName, publishedAt: daysAgo(1) } })!.detail;
    expect(detail).toBe(`v2${"9".repeat(58)}, released 2026-12-23`);
  });
});

describe("the snapshot", () => {
  it("keeps the compared fields only, checked and without duplicates", () => {
    const input = { ...repo("acme/one"), note: "private" } as LastVisitRepo;
    const snapshot = createLastVisitSnapshot([input, repo("ACME/one"), repo("bad")], NOW);
    expect(snapshot).toMatchObject({ visitAt: NOW, truncated: false });
    expect(snapshot.repos).toHaveLength(1);
    expect(Object.keys(snapshot.repos[0]!).sort()).toEqual([
      "archived", "fullName", "latestRelease", "license", "pushedAt", "savedAt", "stars", "vitality",
    ]);
    expect(compare(snapshot, [input]).status).toBe("no_changes");
    expect(createLastVisitSnapshot(null, "nonsense")).toEqual({ visitAt: null, repos: [], truncated: false });
  });

  it("is bounded, and says when it was cut off", () => {
    const repos = Array.from({ length: LAST_VISIT_MAX_REPOS + 1 }, (_, i) => repo(`a/r${i}`));
    const cut = createLastVisitSnapshot(repos, NOW);
    expect(cut).toMatchObject({ truncated: true });
    expect(cut.repos).toHaveLength(LAST_VISIT_MAX_REPOS);
    expect(compare(cut, repos).status).toBe("no_changes");
    expect(createLastVisitSnapshot(repos.slice(1), NOW).truncated).toBe(false);
  });
});

describe("languages and the summary", () => {
  /** A pair of libraries in which every kind of change happens. */
  const release = (tagName: string, isMajor = false) => ({ tagName, publishedAt: daysAgo(1), isMajor });
  const pairs: Array<[Partial<LastVisitRepo> | null, Partial<LastVisitRepo> | null]> = [
    [{}, { archived: true }],
    [{}, { license: "AGPL-3.0" }],
    [{}, { license: "" }],
    [{}, { license: "ISC" }],
    [{ license: "GPL-3.0" }, {}],
    [{ license: "" }, {}],
    [{}, { latestRelease: release("v2.0.0-secret", true) }],
    [{}, { latestRelease: release("v1.1.0-secret") }],
    [{}, { stars: 5000 }],
    [{}, { stars: 100 }],
    [{ pushedAt: daysAgo(366) }, { pushedAt: daysAgo(366) }],
    [{}, { vitality: 20 }],
    [{ pushedAt: daysAgo(400) }, { pushedAt: daysAgo(1) }],
    [{}, { vitality: 95 }],
    [null, {}],
    [{}, null],
  ];
  const side = (index: 0 | 1) =>
    pairs.flatMap((pair, i) => (pair[index] ? [repo(`secret-owner/secret-${i}`, pair[index]!)] : []));

  it.each(SINCE_LAST_VISIT_LOCALES)("words every kind and redacts the summary in %s", (locale) => {
    const recap = compare(side(0), side(1), { locale });
    expect(recap.locale).toBe(locale);
    const items = recap.sections.flatMap((section) => section.items);
    expect(new Set(items.map(({ kind }) => kind))).toEqual(new Set(SINCE_LAST_VISIT_KINDS));
    const english = compare(side(0), side(1)).sections.flatMap((section) => section.items);
    for (const [i, item] of items.entries()) {
      expect(item.label).toBeTruthy();
      if (locale !== "en") expect(item.label).not.toBe(english[i]!.label);
    }
    const markdown = formatSinceLastVisitMarkdown(recap);
    expect(markdown).toMatch(/^# .+\n/);
    expect(markdown).toContain("2026-12-17");
    expect(markdown).not.toMatch(/secret|MIT|GPL|v[12]\.|undefined|NaN|\[object/);
    // Every section is counted, and every step is a check box.
    for (const { title, total } of recap.sections) expect(markdown).toMatch(new RegExp(`- ${title}(: |：)${total}\\n`));
    expect(markdown.match(/^- \[ \] /gm)).toHaveLength(recap.actions.length);
  });

  it.each(SINCE_LAST_VISIT_LOCALES)("says why there is nothing to show in %s", (locale) => {
    const texts = [compare(null, [repo("a/a")], { locale }), compare(null, [], { locale }), compare([repo("a/a")], [repo("a/a")], { locale })]
      .map(formatSinceLastVisitMarkdown);
    expect(new Set(texts).size).toBe(3);
    for (const text of texts) expect(text).not.toMatch(/a\/a|undefined/);
  });

  it("reads well in English", () => {
    expect(
      formatSinceLastVisitMarkdown(
        compare({ visitAt: daysAgo(1), repos: [repo("a/a"), repo("a/b")] }, [
          repo("a/a", { license: "AGPL-3.0", pushedAt: daysAgo(0) }),
          repo("a/b", { archived: true }),
          repo("a/c"),
        ]),
      ),
    ).toBe(`# Since your last visit

- Last visit: 2026-12-23 (1 day ago)
- Library: 2 → 3 projects
- Projects with new commits: 1

## Changes

- Newly archived: 1
- License changes: 1
  - License became stricter: 1
- Added to your library: 1

## Suggested next steps

- [ ] Check that the new license of 1 project still suits your use
- [ ] Find an alternative to 1 archived project, or note why to keep it
- [ ] Add a note or a tag to 1 new project

_Counts and dates only. No project names, notes or account names._
`);
  });

  it("falls back to English", () => {
    expect(resolveSinceLastVisitLocale("zh-Hant-TW")).toBe("zh-TW");
    for (const locale of ["fr", "", null, undefined, "__proto__"]) {
      expect(resolveSinceLastVisitLocale(locale)).toBe("en");
      expect(formatSinceLastVisitMarkdown(compare(null, [], { locale }))).toContain("# Since your last visit");
    }
  });
});

it("compares 5,000 projects within 250 ms", () => {
  const library = (visit: 0 | 1) =>
    Array.from({ length: 5000 }, (_, i) =>
      repo(`owner-${i % 700}/repo-${i + (visit && i % 25 === 0 ? 10_000 : 0)}`, {
        stars: 100 + i * (visit && i % 7 === 0 ? 3 : 1),
        archived: visit === 1 && i % 40 === 0,
        license: visit && i % 11 === 0 ? "AGPL-3.0" : "MIT",
        pushedAt: daysAgo((i % 800) + (visit ? 0 : 7)),
        vitality: (i * (visit ? 3 : 1)) % 100,
        latestRelease: { tagName: `v${visit}`, publishedAt: daysAgo(visit ? 1 : 30) },
      }),
    );
  const [before, after] = [library(0), library(1)];
  // The best of a few runs, so that a busy machine does not decide.
  const elapsed = Math.min(
    ...Array.from({ length: 5 }, () => {
      const started = performance.now();
      formatSinceLastVisitMarkdown(compare(createLastVisitSnapshot(before, VISIT), after));
      return performance.now() - started;
    }),
  );
  expect(compare(before, after)).toMatchObject({ previousCount: 5000, currentCount: 5000 });
  expect(elapsed).toBeLessThan(250);
});

it("is exported from the package without replacing anything", () => {
  expect(core.computeSinceLastVisit).toBe(computeSinceLastVisit);
  expect(core.formatSinceLastVisitMarkdown).toBe(formatSinceLastVisitMarkdown);
  expect(core.createLastVisitSnapshot).toBe(createLastVisitSnapshot);
  expect(typeof core.buildWeeklyReviewPlan).toBe("function");
  expect(typeof core.computeStateSnapshotDiff).toBe("function");
});
