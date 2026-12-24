import { describe, expect, it } from "vitest";
import {
  estimateRepoStudyMinutes,
  formatFocusSessionMarkdown,
  planFocusSession,
  type FocusCandidateRepoInput,
  type FocusSessionMode,
  type FocusSessionOptions,
  type FocusSessionPlanReport,
} from "../src/focusSessionPlanner.ts";

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

// Fake credentials, assembled at runtime so no push protection ever sees a real looking token.
const FAKE_GITHUB = ["ghp_", "a1B2c3D4e5F6g7H8i9J0k1L2"].join("");
const FAKE_FINE_GRAINED = ["github_pat_", "11ABCDEFG0abcdefghijklmnopqrstuv"].join("");
const FAKE_OPENAI = ["sk-", "aaaaaaaaaaaaaaaabbbb"].join("");
const FAKE_GOOGLE = ["AIza", "SyA1234567890abcdefghijklmnopqrstuv"].join("");
const FAKE_AWS = ["AKIA", "IOSFODNN7EXAMPLE"].join("");

const plan = (
  candidates: readonly FocusCandidateRepoInput[],
  options: FocusSessionOptions = {},
): FocusSessionPlanReport => planFocusSession(candidates, { locale: "en", ...options });

const names = (report: FocusSessionPlanReport): string[] =>
  report.picks.map((pick) => pick.fullName);

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A large, valuable but ordinary project. */
const huge: FocusCandidateRepoInput = {
  fullName: "acme/huge",
  language: "TypeScript",
  stars: 24000,
  topics: ["cli", "tool", "web", "dev", "infra", "docs"],
  description: "A large project with a lot to read.",
  priority: "normal",
};

/** A short project the reader marked as important. */
const quick: FocusCandidateRepoInput = {
  fullName: "acme/quick",
  language: "Shell",
  stars: 30,
  priority: "high",
};

/** A medium project the reader marked as important. */
const star: FocusCandidateRepoInput = {
  fullName: "acme/star",
  language: "TypeScript",
  stars: 100,
  priority: "high",
};

/** A medium project of ordinary value. */
const mid: FocusCandidateRepoInput = {
  fullName: "acme/mid",
  language: "Python",
  stars: 900,
  topics: ["cli", "tool"],
  priority: "normal",
};

/** A tiny project of low value. */
const tiny: FocusCandidateRepoInput = {
  fullName: "acme/tiny",
  language: "Shell",
  stars: 5,
  priority: "low",
};

/** A project with a security advisory. */
const vuln: FocusCandidateRepoInput = {
  fullName: "acme/vuln",
  language: "Go",
  stars: 400,
  priority: "low",
  hasSecurityNote: true,
};

/** A project that shipped something recently. */
const fresh: FocusCandidateRepoInput = {
  fullName: "acme/fresh",
  language: "Ruby",
  stars: 250,
  priority: "low",
  hasRecentRelease: true,
};

const MIXED: readonly FocusCandidateRepoInput[] = [huge, quick, star, mid, tiny];

// ---------------------------------------------------------------------------
// Empty and malformed input
// ---------------------------------------------------------------------------

describe("empty and malformed input", () => {
  it("schedules nothing for an empty list", () => {
    const report = plan([]);
    expect(report.picks).toEqual([]);
    expect(report.plannedMinutes).toBe(0);
    expect(report.deferredCount).toBe(0);
    expect(report.totalCandidates).toBe(0);
  });

  it("keeps the whole budget when nothing is scheduled", () => {
    const report = plan([], { budgetMinutes: 60 });
    expect(report.budgetMinutes).toBe(60);
    expect(report.remainingMinutes).toBe(60);
    expect(report.utilizationPercent).toBe(0);
  });

  it("still writes a summary for an empty list", () => {
    const report = plan([]);
    expect(report.summaryText.length).toBeGreaterThan(0);
    expect(report.modeLabel.length).toBeGreaterThan(0);
  });

  it("falls back to English for an unknown locale", () => {
    const report = planFocusSession([], { locale: "kl-KL" });
    expect(report.locale).toBe("en");
    expect(report.modeLabel).toBe(planFocusSession([]).modeLabel);
  });

  it("reads all five supported locales", () => {
    for (const locale of LOCALES) {
      expect(planFocusSession([], { locale }).locale).toBe(locale);
    }
  });

  it("ignores candidates without a usable name", () => {
    const report = plan([
      { fullName: "" },
      { fullName: "   " },
      { fullName: "no-slash" },
      { fullName: "a/b/c" },
      { fullName: "owner/" },
      { fullName: "/repo" },
      { fullName: "owner/repo with space" },
    ]);
    expect(report.totalCandidates).toBe(0);
    expect(report.picks).toEqual([]);
  });

  it("ignores a candidate that is not an object", () => {
    const report = planFocusSession([
      null as unknown as FocusCandidateRepoInput,
      undefined as unknown as FocusCandidateRepoInput,
      "owner/repo" as unknown as FocusCandidateRepoInput,
    ]);
    expect(report.totalCandidates).toBe(0);
    expect(report.picks).toEqual([]);
  });

  it("ignores a project called __proto__", () => {
    const report = plan([{ fullName: "__proto__" }, { fullName: "__proto__/repo" }]);
    expect(report.totalCandidates).toBe(0);
  });

  it("ignores a project called constructor or prototype", () => {
    const report = plan([
      { fullName: "constructor" },
      { fullName: "prototype" },
      { fullName: "constructor/prototype" },
      { fullName: "owner/prototype" },
    ]);
    expect(report.totalCandidates).toBe(0);
  });

  it("never writes to Object.prototype", () => {
    plan([{ fullName: "__proto__/repo" }, { fullName: "constructor/prototype" }]);
    const polluted = {} as Record<string, unknown>;
    expect(polluted.polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("refuses a name that looks like a credential", () => {
    const report = plan([
      { fullName: FAKE_GITHUB + "/repo" },
      { fullName: FAKE_FINE_GRAINED + "/repo" },
      { fullName: FAKE_GOOGLE + "/repo" },
      { fullName: FAKE_AWS + "/repo" },
      { fullName: "owner/" + FAKE_OPENAI },
    ]);
    expect(report.totalCandidates).toBe(0);
    expect(report.picks).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

describe("done, archived and duplicates", () => {
  it("skips finished projects and counts them", () => {
    const report = plan([quick, { ...mid, done: true }]);
    expect(report.skippedDoneCount).toBe(1);
    expect(names(report)).toEqual(["acme/quick"]);
  });

  it("skips archived projects and counts them", () => {
    const report = plan([quick, { ...mid, archived: true }]);
    expect(report.skippedArchivedCount).toBe(1);
    expect(names(report)).toEqual(["acme/quick"]);
  });

  it("keeps archived projects when they are asked for", () => {
    const report = plan([{ ...mid, archived: true }], { includeArchived: true });
    expect(report.skippedArchivedCount).toBe(0);
    expect(names(report)).toEqual(["acme/mid"]);
  });

  it("counts a finished project once even when it is archived too", () => {
    const report = plan([{ ...mid, done: true, archived: true }]);
    expect(report.skippedDoneCount).toBe(1);
    expect(report.skippedArchivedCount).toBe(0);
  });

  it("counts only the projects that could be scheduled", () => {
    const report = plan([huge, quick, { ...mid, done: true }, { ...star, archived: true }]);
    expect(report.totalCandidates).toBe(2);
    expect(report.skippedDoneCount).toBe(1);
    expect(report.skippedArchivedCount).toBe(1);
  });

  it("defers every project that did not fit", () => {
    const report = plan(MIXED, { budgetMinutes: 30 });
    expect(report.deferredCount).toBe(report.totalCandidates - report.picks.length);
    expect(report.deferredCount).toBeGreaterThan(0);
  });

  it("treats the same project in two spellings as one project", () => {
    const report = plan([quick, { ...quick, fullName: "ACME/QUICK" }, { ...quick, fullName: "acme/quick" }]);
    expect(report.totalCandidates).toBe(1);
    expect(report.picks).toHaveLength(1);
  });

  it("keeps the first spelling of a duplicated project", () => {
    const report = plan([{ fullName: "acme/quick" }, { fullName: "ACME/Quick" }]);
    expect(names(report)).toEqual(["acme/quick"]);
  });
});

// ---------------------------------------------------------------------------
// Budget and offsets
// ---------------------------------------------------------------------------

describe("budget and offsets", () => {
  it("clamps a budget below the minimum", () => {
    expect(plan(MIXED, { budgetMinutes: 0 }).budgetMinutes).toBe(10);
    expect(plan(MIXED, { budgetMinutes: -100 }).budgetMinutes).toBe(10);
  });

  it("clamps a budget above the maximum", () => {
    expect(plan(MIXED, { budgetMinutes: 100000 }).budgetMinutes).toBe(480);
  });

  it("falls back to the default budget for an unreadable number", () => {
    expect(plan(MIXED, { budgetMinutes: Number.NaN }).budgetMinutes).toBe(45);
    expect(plan(MIXED, { budgetMinutes: Number.POSITIVE_INFINITY }).budgetMinutes).toBe(45);
  });

  it("never plans more than the budget", () => {
    for (const budget of [10, 15, 30, 45, 60, 90, 120, 480]) {
      const report = plan(MIXED, { budgetMinutes: budget });
      expect(report.plannedMinutes).toBeLessThanOrEqual(report.budgetMinutes);
    }
  });

  it("keeps the remaining minutes equal to the budget minus the plan", () => {
    const report = plan(MIXED, { budgetMinutes: 60 });
    expect(report.remainingMinutes).toBe(report.budgetMinutes - report.plannedMinutes);
  });

  it("keeps the utilization between 0 and 100", () => {
    for (const budget of [10, 45, 60, 480]) {
      const report = plan(MIXED, { budgetMinutes: budget });
      expect(report.utilizationPercent).toBeGreaterThanOrEqual(0);
      expect(report.utilizationPercent).toBeLessThanOrEqual(100);
    }
  });

  it("keeps the utilization a whole number", () => {
    const report = plan(MIXED, { budgetMinutes: 45 });
    expect(Number.isInteger(report.utilizationPercent)).toBe(true);
  });

  it("lays the slots out without a gap", () => {
    const report = plan(MIXED, { budgetMinutes: 120 });
    let cursor = 0;
    for (const pick of report.picks) {
      expect(pick.startOffsetMinutes).toBe(cursor);
      expect(pick.endOffsetMinutes).toBe(cursor + pick.estimatedMinutes);
      cursor = pick.endOffsetMinutes;
    }
  });

  it("ends the last slot exactly at the planned minutes", () => {
    const report = plan(MIXED, { budgetMinutes: 120 });
    const last = report.picks[report.picks.length - 1];
    expect(last?.endOffsetMinutes).toBe(report.plannedMinutes);
  });

  it("numbers the slots from one", () => {
    const report = plan(MIXED, { budgetMinutes: 120 });
    report.picks.forEach((pick, index) => {
      expect(pick.slotOrder).toBe(index + 1);
    });
  });

  it("caps the number of slots", () => {
    const report = plan(MIXED, { budgetMinutes: 480, maxPicks: 2 });
    expect(report.picks.length).toBeLessThanOrEqual(2);
  });

  it("still allows one slot when the caller asks for none", () => {
    const report = plan(MIXED, { budgetMinutes: 120, maxPicks: 0 });
    expect(report.picks.length).toBe(1);
  });

  it("clamps the slot limit to its ceiling", () => {
    const many: FocusCandidateRepoInput[] = [];
    for (let index = 0; index < 300; index += 1) {
      many.push({ fullName: "acme/repo-" + String(index), language: "Shell", priority: "low" });
    }
    const report = plan(many, { budgetMinutes: 480, maxPicks: 100000 });
    expect(report.picks.length).toBeLessThanOrEqual(240);
  });
});

// ---------------------------------------------------------------------------
// Estimates
// ---------------------------------------------------------------------------

describe("estimates", () => {
  it("keeps every estimate inside 5..240", () => {
    for (const candidate of MIXED) {
      const minutes = estimateRepoStudyMinutes(candidate);
      expect(minutes).toBeGreaterThanOrEqual(5);
      expect(minutes).toBeLessThanOrEqual(240);
      expect(Number.isInteger(minutes)).toBe(true);
    }
  });

  it("gives the same answer for the same project", () => {
    expect(estimateRepoStudyMinutes(huge)).toBe(estimateRepoStudyMinutes(huge));
  });

  it("lets the reader override the estimate", () => {
    const repo: FocusCandidateRepoInput = { ...huge, estimatedMinutesOverride: 45 };
    expect(estimateRepoStudyMinutes(repo)).toBe(45);
  });

  it("clamps an override to the minimum", () => {
    expect(estimateRepoStudyMinutes({ ...huge, estimatedMinutesOverride: 0 })).toBe(5);
    expect(estimateRepoStudyMinutes({ ...huge, estimatedMinutesOverride: -30 })).toBe(5);
  });

  it("clamps an override to the maximum", () => {
    expect(estimateRepoStudyMinutes({ ...huge, estimatedMinutesOverride: 99999 })).toBe(240);
  });

  it("ignores an override that cannot be read", () => {
    const computed = estimateRepoStudyMinutes(huge);
    expect(estimateRepoStudyMinutes({ ...huge, estimatedMinutesOverride: Number.NaN })).toBe(computed);
    expect(estimateRepoStudyMinutes({ ...huge, estimatedMinutesOverride: null })).toBe(computed);
  });

  it("never reads the private note", () => {
    const withNote = estimateRepoStudyMinutes({ ...huge, personalNote: "a private thought" });
    expect(withNote).toBe(estimateRepoStudyMinutes(huge));
  });

  it("gives a bigger community a longer reading time", () => {
    const small = estimateRepoStudyMinutes({ ...huge, stars: 10 });
    const large = estimateRepoStudyMinutes({ ...huge, stars: 30000 });
    expect(large).toBeGreaterThan(small);
  });

  it("survives a project with an unreadable star count", () => {
    const minutes = estimateRepoStudyMinutes({ ...huge, stars: Number.NaN });
    expect(Number.isFinite(minutes)).toBe(true);
    expect(minutes).toBeGreaterThanOrEqual(5);
  });
});

// ---------------------------------------------------------------------------
// Modes
// ---------------------------------------------------------------------------

describe("the four modes", () => {
  const planMode = (mode: FocusSessionMode, budget = 90): FocusSessionPlanReport =>
    plan(MIXED, { budgetMinutes: budget, mode });

  it("starts the balanced plan with the important project", () => {
    expect(names(planMode("balanced"))[0]).toBe("acme/quick");
  });

  it("starts the deep dive plan with the core project", () => {
    expect(names(planMode("deep_dive"))[0]).toBe("acme/huge");
  });

  it("keeps the core project in the balanced plan", () => {
    expect(names(planMode("balanced"))).toContain("acme/huge");
  });

  it("leaves the long project out of the quick wins plan", () => {
    expect(names(planMode("quick_wins"))).not.toContain("acme/huge");
  });

  it("clears more projects with quick wins than with a deep dive", () => {
    expect(planMode("quick_wins").picks.length).toBeGreaterThan(planMode("deep_dive").picks.length);
  });

  it("orders the balanced plan and the deep dive plan differently", () => {
    expect(names(planMode("balanced"))).not.toEqual(names(planMode("deep_dive")));
  });

  it("starts the fresh release plan with the security note", () => {
    const report = plan([quick, vuln, fresh], { budgetMinutes: 90, mode: "fresh_releases" });
    expect(names(report)[0]).toBe("acme/vuln");
  });

  it("puts the recent release next in the fresh release plan", () => {
    const report = plan([quick, vuln, fresh], { budgetMinutes: 90, mode: "fresh_releases" });
    expect(names(report)).toContain("acme/fresh");
  });

  it("does not start the balanced plan with the security note", () => {
    const report = plan([quick, vuln], { budgetMinutes: 90, mode: "balanced" });
    expect(names(report)[0]).toBe("acme/quick");
  });

  it("falls back to the balanced mode for an unknown mode", () => {
    const report = planFocusSession(MIXED, { mode: "turbo" as FocusSessionMode, budgetMinutes: 90 });
    expect(report.mode).toBe("balanced");
  });

  it("writes a different label for every mode", () => {
    const labels = (["balanced", "quick_wins", "deep_dive", "fresh_releases"] as const).map(
      (mode) => plan(MIXED, { mode }).modeLabel,
    );
    expect(new Set(labels).size).toBe(4);
  });

  it("writes the mode label in the language of the report", () => {
    const english = plan(MIXED, { mode: "quick_wins" }).modeLabel;
    const traditional = planFocusSession(MIXED, { mode: "quick_wins", locale: "zh-TW" }).modeLabel;
    expect(traditional).not.toBe(english);
    expect(traditional).not.toMatch(/[A-Za-z]/);
  });
});

// ---------------------------------------------------------------------------
// Reasons
// ---------------------------------------------------------------------------

describe("the reason of a slot", () => {
  it("gives every slot a reason", () => {
    const report = plan(MIXED, { budgetMinutes: 120 });
    for (const pick of report.picks) {
      expect(pick.reasonText.length).toBeGreaterThan(0);
    }
  });

  it("writes one single sentence", () => {
    const report = plan(MIXED, { budgetMinutes: 120 });
    for (const pick of report.picks) {
      const stops = pick.reasonText.split(".").length - 1 + pick.reasonText.split("。").length - 1;
      expect(stops).toBe(1);
      expect(/[.。]$/.test(pick.reasonText)).toBe(true);
    }
  });

  it("writes the reason in the language of the report", () => {
    const english = plan(MIXED, { budgetMinutes: 120 });
    const traditional = planFocusSession(MIXED, { budgetMinutes: 120, locale: "zh-TW" });
    expect(traditional.picks[0]?.reasonText).not.toBe(english.picks[0]?.reasonText);
    expect(traditional.picks[0]?.reasonText).not.toMatch(/[A-Za-z]/);
  });

  it("writes the reason in every supported language", () => {
    for (const locale of LOCALES) {
      const report = planFocusSession(MIXED, { budgetMinutes: 120, locale });
      expect(report.picks[0]?.reasonText.length).toBeGreaterThan(0);
    }
  });

  it("names the security note in the fresh release plan", () => {
    const flagged = plan([vuln, tiny], { budgetMinutes: 90, mode: "fresh_releases" });
    const plain = plan([tiny], { budgetMinutes: 90, mode: "fresh_releases" });
    expect(names(flagged)[0]).toBe("acme/vuln");
    expect(flagged.picks[0]?.reasonText).not.toBe(plain.picks[0]?.reasonText);
    expect(flagged.picks[0]?.reasonText.length).toBeGreaterThan(10);
  });

  it("gives the deep dive plan its own reason", () => {
    const report = plan(MIXED, { budgetMinutes: 90, mode: "deep_dive" });
    const balanced = plan(MIXED, { budgetMinutes: 90, mode: "balanced" });
    expect(report.picks[0]?.reasonText).not.toBe(balanced.picks[0]?.reasonText);
  });
});

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

describe("the Markdown plan", () => {
  const markdown = (report: FocusSessionPlanReport): string => formatFocusSessionMarkdown(report);

  it("writes the title of the plan", () => {
    expect(markdown(plan(MIXED))).toContain("# ");
    expect(markdown(plan(MIXED))).toContain("Focus session plan");
  });

  it("writes one GitHub link for every slot", () => {
    const report = plan(MIXED, { budgetMinutes: 120 });
    const links = markdown(report).split("https://github.com/").length - 1;
    expect(links).toBe(report.picks.length);
  });

  it("writes no other link", () => {
    const text = markdown(plan(MIXED, { budgetMinutes: 120 }));
    const urls = text.match(/https?:\/\/[^\s)]+/g) ?? [];
    for (const url of urls) {
      expect(url.startsWith("https://github.com/")).toBe(true);
    }
  });

  it("writes the numbers of the plan", () => {
    const report = plan(MIXED, { budgetMinutes: 60 });
    const text = markdown(report);
    expect(text).toContain(String(report.budgetMinutes));
    expect(text).toContain(String(report.plannedMinutes));
    expect(text).toContain(String(report.remainingMinutes));
    expect(text).toContain(String(report.utilizationPercent) + "%");
  });

  it("never writes the private note", () => {
    const report = plan([{ ...quick, personalNote: "my private reading plan" }]);
    expect(markdown(report)).not.toContain("my private reading plan");
  });

  it("never writes the description", () => {
    const report = plan([{ ...quick, description: "a description nobody asked for" }]);
    expect(markdown(report)).not.toContain("a description nobody asked for");
  });

  it("never writes a credential that hides in a private note", () => {
    const report = plan([{ ...quick, personalNote: "token " + FAKE_GITHUB }]);
    expect(markdown(report)).not.toContain(FAKE_GITHUB);
  });

  it("never writes a credential that hides in a description", () => {
    const report = plan([{ ...quick, description: "key " + FAKE_FINE_GRAINED }]);
    expect(markdown(report)).not.toContain(FAKE_FINE_GRAINED);
  });

  it("never writes a credential that hides in a name", () => {
    const report = plan([{ fullName: "owner/" + FAKE_OPENAI }]);
    expect(markdown(report)).not.toContain(FAKE_OPENAI);
    expect(markdown(report)).not.toContain(FAKE_GOOGLE);
    expect(markdown(report)).not.toContain(FAKE_AWS);
  });

  it("never writes an internal code", () => {
    const text = markdown(plan(MIXED, { mode: "quick_wins" }));
    expect(text).not.toContain("quick_wins");
    expect(text).not.toContain("deep_dive");
    expect(text).not.toContain("fresh_releases");
    expect(text).not.toContain("balanced");
  });

  it("writes the plan in every supported language", () => {
    const titles = LOCALES.map((locale) =>
      markdown(planFocusSession(MIXED, { budgetMinutes: 120, locale })).split("\n")[0],
    );
    expect(new Set(titles).size).toBe(LOCALES.length);
  });

  it("writes a placeholder for an empty plan", () => {
    const text = markdown(plan([]));
    expect(text).toContain("There is nothing ready for a focus session yet.");
    expect(text).not.toContain("https://github.com/");
  });

  it("writes the same bytes for the same plan", () => {
    const report = plan(MIXED, { budgetMinutes: 120 });
    expect(markdown(report)).toBe(markdown(report));
  });

  it("survives a report that is not complete", () => {
    const broken = {} as FocusSessionPlanReport;
    expect(typeof markdown(broken)).toBe("string");
    expect(markdown(broken).length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Performance
// ---------------------------------------------------------------------------

describe("performance", () => {
  it("plans two thousand projects in well under a second", () => {
    const many: FocusCandidateRepoInput[] = [];
    for (let index = 0; index < 2000; index += 1) {
      many.push({
        fullName: "acme/repo-" + String(index),
        language: index % 3 === 0 ? "TypeScript" : index % 3 === 1 ? "Python" : "Shell",
        stars: index * 7,
        topics: ["cli", "tool"],
        priority: index % 5 === 0 ? "high" : index % 7 === 0 ? "low" : "normal",
        hasRecentRelease: index % 11 === 0,
        hasSecurityNote: index % 13 === 0,
      });
    }

    const started = performance.now();
    const report = planFocusSession(many, { locale: "en", budgetMinutes: 120, mode: "balanced" });
    const elapsed = performance.now() - started;

    console.log("focus session planner: 2000 candidates planned in " + elapsed.toFixed(2) + " ms");
    expect(elapsed).toBeLessThan(250);
    expect(report.totalCandidates).toBe(2000);
    expect(report.plannedMinutes).toBeLessThanOrEqual(report.budgetMinutes);
    expect(report.picks.length).toBeGreaterThan(0);
    expect(report.deferredCount).toBe(report.totalCandidates - report.picks.length);
    const last = report.picks[report.picks.length - 1];
    expect(last?.endOffsetMinutes).toBe(report.plannedMinutes);
  });
});
