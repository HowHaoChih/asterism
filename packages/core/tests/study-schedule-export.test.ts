import { describe, expect, it } from "vitest";
import {
  buildStudyScheduleExport,
  escapeIcsText,
  foldIcsLine,
  maskSecrets,
  resolveStudyScheduleLocale,
  sanitizeLinks,
  STUDY_SCHEDULE_REDACTED,
  STUDY_SCHEDULE_REMOVED_LINK,
  type StudyScheduleItemInput,
  type StudyScheduleOptions,
} from "../src/studyScheduleExport.ts";

/**
 * The fake credentials are assembled at runtime on purpose: a literal token in this file
 * would trip the repository push protection.
 */
const FAKE = {
  ghp: ["ghp", "_", "a1b2c3d4e5f6g7h8i9j0"].join(""),
  pat: ["github_pat", "_", "11ABCDEFG0abcdefghij"].join(""),
  sk: ["sk", "-", "abcdEFGH1234ijklMNOP5678"].join(""),
  google: ["AIza", "SyD3xQ0aZb7c9d1e2f3g4h5i6j7k8l9m0n1"].join(""),
  aws: ["AKIA", "IOSFODNN7EXAMPLE"].join(""),
  bearer: ["Bearer", " ", "abcdefghijklmnopqrstuvwxyz012345"].join(""),
};

const START = "2026-12-26T02:00:00Z";

function options(overrides: Partial<StudyScheduleOptions> = {}): StudyScheduleOptions {
  return { startDateUtc: START, ...overrides };
}

function item(
  fullName: string,
  overrides: Partial<StudyScheduleItemInput> = {},
): StudyScheduleItemInput {
  return { fullName, ...overrides };
}

const QUEUE: StudyScheduleItemInput[] = [
  item("acme/vector-db", {
    goalNote: "Read the indexing chapter.",
    language: "Go",
    stars: 5000,
    status: "queued",
  }),
  item("acme/rust-http", {
    goalNote: "Skim the middleware layer.",
    language: "Rust",
    stars: 900,
    status: "reading",
  }),
  item("acme/py-search", { language: "Python", stars: 120, status: "queued" }),
];

/** Splits an ICS body into its content lines. */
function icsLines(ics: string): string[] {
  return ics.split("\r\n");
}

/** UTF-8 length of a string. */
function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

describe("escapeIcsText", () => {
  it("escapes a backslash", () => {
    expect(escapeIcsText("a\\b")).toBe("a\\\\b");
  });

  it("escapes a semicolon", () => {
    expect(escapeIcsText("a;b")).toBe("a\\;b");
  });

  it("escapes a comma", () => {
    expect(escapeIcsText("a,b")).toBe("a\\,b");
  });

  it("turns a CRLF into the literal escape sequence", () => {
    expect(escapeIcsText("a\r\nb")).toBe("a\\nb");
  });

  it("turns a lone LF into the literal escape sequence", () => {
    expect(escapeIcsText("a\nb")).toBe("a\\nb");
  });

  it("drops other control characters", () => {
    expect(escapeIcsText("a\u0007b\u0000c")).toBe("abc");
  });

  it("keeps CJK text untouched", () => {
    expect(escapeIcsText("週末研讀")).toBe("週末研讀");
  });

  it("returns an empty string for an empty value", () => {
    expect(escapeIcsText("")).toBe("");
  });

  it("cannot be used to inject a second property", () => {
    const injected = escapeIcsText("foo\r\nATTACH:http://evil.example");
    expect(injected).not.toContain("\r");
    expect(injected).not.toContain("\n");
    expect(injected).toBe("foo\\nATTACH:http://evil.example");
  });
});

describe("foldIcsLine", () => {
  it("leaves a short line alone", () => {
    expect(foldIcsLine("SUMMARY:read")).toBe("SUMMARY:read");
  });

  it("leaves an empty line alone", () => {
    expect(foldIcsLine("")).toBe("");
  });

  it("folds a long ASCII line", () => {
    const folded = foldIcsLine("DESCRIPTION:" + "x".repeat(200));
    for (const line of folded.split("\r\n")) {
      expect(utf8Length(line)).toBeLessThanOrEqual(75);
    }
  });

  it("starts every continuation line with a space", () => {
    const folded = foldIcsLine("DESCRIPTION:" + "x".repeat(200));
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts.slice(1)) {
      expect(part.startsWith(" ")).toBe(true);
    }
  });

  it("never cuts a multi-byte character in half", () => {
    const source = "研讀".repeat(60);
    const folded = foldIcsLine("DESCRIPTION:" + source);
    for (const line of folded.split("\r\n")) {
      expect(utf8Length(line)).toBeLessThanOrEqual(75);
      expect(line.includes("\ufffd")).toBe(false);
    }
    const unfolded = folded
      .split("\r\n")
      .map((line, index) => (index === 0 ? line : line.slice(1)))
      .join("");
    expect(unfolded).toBe("DESCRIPTION:" + source);
  });

  it("keeps the text of a folded line recoverable", () => {
    const source = "a".repeat(300);
    const folded = foldIcsLine("DESCRIPTION:" + source);
    const unfolded = folded.split("\r\n").map((line, index) => (index === 0 ? line : line.slice(1))).join("");
    expect(unfolded).toBe("DESCRIPTION:" + source);
  });
});

describe("maskSecrets and sanitizeLinks", () => {
  it("masks a GitHub token", () => {
    expect(maskSecrets("token " + FAKE.ghp)).toContain(STUDY_SCHEDULE_REDACTED);
  });

  it("masks every common credential shape", () => {
    for (const secret of Object.values(FAKE)) {
      expect(maskSecrets("x " + secret)).toContain(STUDY_SCHEDULE_REDACTED);
    }
  });

  it("keeps a GitHub repository link", () => {
    expect(sanitizeLinks("see https://github.com/acme/toolkit")).toContain("https://github.com/acme/toolkit");
  });

  it("removes any other link", () => {
    expect(sanitizeLinks("see https://evil.example/x")).toContain(STUDY_SCHEDULE_REMOVED_LINK);
  });
});
describe("buildStudyScheduleExport: calendar structure", () => {
  it("writes a VCALENDAR body", () => {
    const out = buildStudyScheduleExport(QUEUE, options());
    expect(out.ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(out.ics.trimEnd().endsWith("END:VCALENDAR")).toBe(true);
  });

  it("uses CRLF as the only line break", () => {
    const out = buildStudyScheduleExport(QUEUE, options());
    expect(out.ics).toContain("\r\n");
    expect(out.ics.replace(/\r\n/g, "")).not.toContain("\n");
    expect(out.ics.replace(/\r\n/g, "")).not.toContain("\r");
  });

  it("writes a version and a product id", () => {
    const out = buildStudyScheduleExport(QUEUE, options());
    expect(out.ics).toContain("VERSION:2.0\r\n");
    expect(out.ics).toContain("PRODID:");
  });

  it("writes one VEVENT per scheduled project", () => {
    const out = buildStudyScheduleExport(QUEUE, options());
    expect(out.eventCount).toBe(3);
    expect(out.ics.match(/BEGIN:VEVENT\r\n/g)?.length).toBe(3);
    expect(out.ics.match(/END:VEVENT\r\n/g)?.length).toBe(3);
  });

  it("keeps every content line within 75 octets", () => {
    const out = buildStudyScheduleExport(
      [item("acme/very-long-repository-name", { goalNote: "研讀".repeat(200) })],
      options(),
    );
    for (const line of icsLines(out.ics)) {
      expect(utf8Length(line)).toBeLessThanOrEqual(75);
    }
  });

  it("gives every event a start, an end and a stamp", () => {
    const out = buildStudyScheduleExport(QUEUE, options());
    expect(out.ics).toContain("DTSTART:20261226T020000Z\r\n");
    expect(out.ics).toContain("DTEND:20261226T024500Z\r\n");
    expect(out.ics).toContain("DTSTAMP:20261226T020000Z\r\n");
  });

  it("gives every event a unique UID", () => {
    const out = buildStudyScheduleExport(QUEUE, options());
    const uids = [...out.ics.matchAll(/UID:([^\r\n]+)/g)].map((m) => m[1]);
    expect(uids.length).toBe(3);
    expect(new Set(uids).size).toBe(3);
  });

  it("spaces the sessions by daysBetweenSessions", () => {
    const out = buildStudyScheduleExport(QUEUE, options({ daysBetweenSessions: 7 }));
    expect(out.ics).toContain("DTSTART:20261226T020000Z\r\n");
    expect(out.ics).toContain("DTSTART:20270102T020000Z\r\n");
    expect(out.ics).toContain("DTSTART:20270109T020000Z\r\n");
  });

  it("honors a custom session length", () => {
    const out = buildStudyScheduleExport(QUEUE, options({ sessionMinutes: 30 }));
    expect(out.ics).toContain("DTEND:20261226T023000Z\r\n");
  });

  it("points the URL only at GitHub", () => {
    const out = buildStudyScheduleExport(QUEUE, options());
    expect(out.ics).toContain("URL:https://github.com/acme/vector-db\r\n");
    expect(out.ics).not.toContain("http://");
  });

  it("summarizes every project by name", () => {
    const out = buildStudyScheduleExport(QUEUE, options());
    expect(out.ics).toContain("SUMMARY:Study session: acme/vector-db\r\n");
  });
});

describe("buildStudyScheduleExport: filtering", () => {
  it("skips a finished project by default", () => {
    const out = buildStudyScheduleExport(
      [item("acme/done-one", { status: "done" }), item("acme/open-one")],
      options(),
    );
    expect(out.eventCount).toBe(1);
    expect(out.skippedDoneCount).toBe(1);
    expect(out.ics).not.toContain("acme/done-one");
  });

  it("keeps a finished project when includeDone is set", () => {
    const out = buildStudyScheduleExport(
      [item("acme/done-one", { status: "done" }), item("acme/open-one")],
      options({ includeDone: true }),
    );
    expect(out.eventCount).toBe(2);
    expect(out.skippedDoneCount).toBe(0);
    expect(out.ics).toContain("acme/done-one");
  });

  it("removes a duplicate that differs only in case", () => {
    const out = buildStudyScheduleExport(
      [item("Acme/Vector-DB"), item("acme/vector-db")],
      options(),
    );
    expect(out.eventCount).toBe(1);
  });

  it("drops a name that is not owner/repo", () => {
    const out = buildStudyScheduleExport(
      [item("no-slash"), item("too/many/parts"), item("has space/repo"), item("")],
      options(),
    );
    expect(out.eventCount).toBe(0);
  });

  it("drops a name that carries a credential", () => {
    const out = buildStudyScheduleExport([item("acme/" + FAKE.ghp)], options());
    expect(out.eventCount).toBe(0);
    expect(out.ics).not.toContain(FAKE.ghp);
  });

  it("stops at maxEvents", () => {
    const many = Array.from({ length: 30 }, (_, i) => item("acme/repo-" + i));
    const out = buildStudyScheduleExport(many, options({ maxEvents: 5 }));
    expect(out.eventCount).toBe(5);
    expect(out.ics.match(/BEGIN:VEVENT\r\n/g)?.length).toBe(5);
  });

  it("clamps the session length into range", () => {
    expect(buildStudyScheduleExport(QUEUE, options({ sessionMinutes: 1 })).ics).toContain("DTEND:20261226T021500Z");
    expect(buildStudyScheduleExport(QUEUE, options({ sessionMinutes: 9999 })).ics).toContain("DTEND:20261226T060000Z");
  });

  it("clamps the gap between sessions into range", () => {
    const tight = buildStudyScheduleExport(QUEUE, options({ daysBetweenSessions: 0 }));
    expect(tight.ics).toContain("DTSTART:20261227T020000Z");
    const loose = buildStudyScheduleExport(QUEUE, options({ daysBetweenSessions: 900 }));
    expect(loose.ics).toContain("DTSTART:20270125T020000Z");
  });
  it("survives an empty queue", () => {
    const out = buildStudyScheduleExport([], options());
    expect(out.eventCount).toBe(0);
    expect(out.skippedDoneCount).toBe(0);
    expect(out.ics).toContain("BEGIN:VCALENDAR");
    expect(out.ics).not.toContain("BEGIN:VEVENT");
  });

  it("survives an unusable start date", () => {
    const out = buildStudyScheduleExport(QUEUE, options({ startDateUtc: "not-a-date" }));
    expect(out.eventCount).toBe(3);
    expect(out.ics).toContain("DTSTART:20260101T000000Z");
  });

  it("survives a start date without a zone", () => {
    const out = buildStudyScheduleExport(QUEUE, options({ startDateUtc: "2026-12-26T02:00:00" }));
    expect(out.ics).toContain("DTSTART:20261226T020000Z");
  });
});
describe("buildStudyScheduleExport: secret and injection safety", () => {
  it("masks a credential that sits in a goal note", () => {
    const out = buildStudyScheduleExport(
      [item("acme/vector-db", { goalNote: "token " + FAKE.ghp })],
      options(),
    );
    expect(out.ics).not.toContain(FAKE.ghp);
    expect(out.ics).toContain(STUDY_SCHEDULE_REDACTED);
    expect(out.markdown).not.toContain(FAKE.ghp);
  });

  it("masks every common credential shape in one pass", () => {
    for (const secret of Object.values(FAKE)) {
      const out = buildStudyScheduleExport(
        [item("acme/vector-db", { goalNote: "leak " + secret })],
        options(),
      );
      expect(out.ics).not.toContain(secret);
      expect(out.markdown).not.toContain(secret);
    }
  });

  it("does not let a note inject a second property", () => {
    const out = buildStudyScheduleExport(
      [item("acme/vector-db", { goalNote: "foo\r\nATTACH:http://evil.example" })],
      options(),
    );
    for (const line of icsLines(out.ics)) {
      expect(line.startsWith("ATTACH:")).toBe(false);
    }
    // The text may stay inside the description, but it must never become a property.
    expect(out.ics.match(/^ATTACH:/gm)?.length ?? 0).toBe(0);
  });

  it("keeps a note from breaking the Markdown checklist", () => {
    const out = buildStudyScheduleExport(
      [item("acme/vector-db", { goalNote: "line one\n- [ ] line two" })],
      options(),
    );
    expect(out.markdown.match(/^- \[ \]/gm)?.length).toBe(1);
  });

  it("removes a foreign link that hides in a note", () => {
    const out = buildStudyScheduleExport(
      [item("acme/vector-db", { goalNote: "see https://evil.example/payload" })],
      options(),
    );
    expect(out.ics).not.toContain("evil.example");
    expect(out.markdown).not.toContain("evil.example");
  });

  it("drops the goal note when includeGoalNotes is off", () => {
    const out = buildStudyScheduleExport(
      [item("acme/vector-db", { goalNote: "PRIVATE-NOTE-MARKER" })],
      options({ includeGoalNotes: false }),
    );
    expect(out.ics).not.toContain("PRIVATE-NOTE-MARKER");
    expect(out.markdown).not.toContain("PRIVATE-NOTE-MARKER");
  });

  it("keeps the goal note when includeGoalNotes is on", () => {
    const out = buildStudyScheduleExport(
      [item("acme/vector-db", { goalNote: "PRIVATE-NOTE-MARKER" })],
      options(),
    );
    expect(out.ics).toContain("PRIVATE-NOTE-MARKER");
    expect(out.markdown).toContain("PRIVATE-NOTE-MARKER");
  });
});

describe("buildStudyScheduleExport: markdown checklist", () => {
  it("writes one checkbox per session", () => {
    const out = buildStudyScheduleExport(QUEUE, options());
    expect(out.markdown.match(/- \[ \]/g)?.length).toBe(3);
  });

  it("lists every project and its link", () => {
    const out = buildStudyScheduleExport(QUEUE, options());
    expect(out.markdown).toContain("acme/vector-db");
    expect(out.markdown).toContain("acme/rust-http");
    expect(out.markdown).toContain("acme/py-search");
    expect(out.markdown).toContain("https://github.com/acme/vector-db");
  });

  it("shows the language and the star count", () => {
    const out = buildStudyScheduleExport(QUEUE, options());
    expect(out.markdown).toContain("Go");
    expect(out.markdown).toContain("5000");
  });

  it("states the start date and the cadence", () => {
    const out = buildStudyScheduleExport(QUEUE, options());
    expect(out.markdown).toContain("2026-12-26 02:00 UTC");
    expect(out.markdown).toContain("45");
  });

  it("says so when the queue is empty", () => {
    const out = buildStudyScheduleExport([], options());
    expect(out.markdown).toContain("No projects in the queue yet.");
    expect(out.markdown).not.toContain("- [ ]");
  });

  it("does not fold the Markdown", () => {
    const out = buildStudyScheduleExport(QUEUE, options());
    expect(out.markdown).toContain("\n");
    expect(out.markdown).not.toContain("\r");
  });
});

describe("buildStudyScheduleExport: locales", () => {
  it("writes a different title per locale", () => {
    const titles = ["zh-TW", "zh-CN", "en", "ja", "ko"].map(
      (locale) => buildStudyScheduleExport(QUEUE, options({ locale })).markdown.split("\n")[0],
    );
    expect(new Set(titles).size).toBe(5);
  });

  it("uses the Traditional Chinese title", () => {
    const out = buildStudyScheduleExport(QUEUE, options({ locale: "zh-TW" }));
    expect(out.markdown).toContain("週末研讀計畫");
  });

  it("uses the Japanese title", () => {
    const out = buildStudyScheduleExport(QUEUE, options({ locale: "ja" }));
    expect(out.markdown).toContain("週末学習プラン");
  });

  it("uses the Korean title", () => {
    const out = buildStudyScheduleExport(QUEUE, options({ locale: "ko" }));
    expect(out.markdown).toContain("주말 학습 계획");
  });

  it("falls back to English for an unknown locale", () => {
    expect(resolveStudyScheduleLocale("xx")).toBe("en");
    expect(resolveStudyScheduleLocale(undefined)).toBe("en");
    const out = buildStudyScheduleExport(QUEUE, options({ locale: "xx" }));
    expect(out.markdown).toContain("Weekend Study Plan");
  });

  it("accepts a regional locale", () => {
    expect(resolveStudyScheduleLocale("zh-Hant-TW")).toBe("zh-TW");
    expect(resolveStudyScheduleLocale("zh-Hans-CN")).toBe("zh-CN");
    expect(resolveStudyScheduleLocale("en-US")).toBe("en");
  });
});

describe("buildStudyScheduleExport: determinism", () => {
  it("writes the same bytes for the same input", () => {
    const first = buildStudyScheduleExport(QUEUE, options());
    const second = buildStudyScheduleExport(QUEUE, options());
    expect(first.ics).toBe(second.ics);
    expect(first.markdown).toBe(second.markdown);
  });

  it("does not depend on the order of equal items", () => {
    const a = buildStudyScheduleExport(QUEUE, options());
    const b = buildStudyScheduleExport([...QUEUE].reverse(), options());
    expect(b.eventCount).toBe(a.eventCount);
  });
});
