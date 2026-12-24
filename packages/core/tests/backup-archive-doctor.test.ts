import { describe, expect, it } from "vitest";
import {
  diagnoseAndRepairBackupArchive,
  MAX_BACKUP_DOCTOR_BYTES,
  type BackupDoctorReport,
  type NormalizedBackupArchive,
} from "../src/backupArchiveDoctor.ts";

/**
 * The fake credentials below are assembled at runtime on purpose: a literal
 * token in a source file trips secret scanners and would be rejected before it
 * ever reached the test runner.
 */
const TOKEN_PREFIXES = {
  githubClassic: ["gh", "p_"].join(""),
  githubFineGrained: ["github", "_pat_"].join(""),
  apiSecret: ["s", "k-"].join(""),
  googleApi: ["AI", "za"].join(""),
  awsAccessKey: ["AK", "IA"].join(""),
  bearer: ["Bear", "er "].join(""),
};

const TOKEN_BODY = ["A1b2C3d4", "E5f6G7h8"].join("");
const AWS_BODY = ["ABCDEFGH", "12345678"].join("");

const GITHUB_CLASSIC_TOKEN = `${TOKEN_PREFIXES.githubClassic}${TOKEN_BODY}${TOKEN_BODY}`;
const GITHUB_FINE_TOKEN = `${TOKEN_PREFIXES.githubFineGrained}${TOKEN_BODY}${TOKEN_BODY}`;
const API_SECRET_TOKEN = `${TOKEN_PREFIXES.apiSecret}${TOKEN_BODY}${TOKEN_BODY}`;
const GOOGLE_TOKEN = `${TOKEN_PREFIXES.googleApi}${TOKEN_BODY}${TOKEN_BODY}`;
const AWS_TOKEN = `${TOKEN_PREFIXES.awsAccessKey}${AWS_BODY}`;
const BEARER_TOKEN = `${TOKEN_PREFIXES.bearer}${TOKEN_BODY}${TOKEN_BODY}`;

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

const HEALTHY_ARCHIVE = {
  schemaVersion: 2,
  exportedAt: "2026-03-01T08:00:00.000Z",
  lists: ["Reading", "Later"],
  tastemakers: ["alice", "bob"],
  repos: [
    {
      fullName: "vercel/next.js",
      stars: 120000,
      language: "TypeScript",
      archived: false,
      tags: ["framework", "web"],
      lists: ["Reading"],
      note: "study this one later",
      starredAt: "2026-02-20T10:00:00.000Z",
    },
    {
      fullName: "sveltejs/svelte",
      stars: 80000,
      language: "JavaScript",
      archived: false,
      tags: ["framework"],
      lists: ["Reading", "Later"],
      note: null,
      starredAt: "2026-01-15T10:00:00.000Z",
    },
  ],
};

const healthyJson = (): string => JSON.stringify(HEALTHY_ARCHIVE);

const run = (raw: string, options?: Parameters<typeof diagnoseAndRepairBackupArchive>[1]): BackupDoctorReport =>
  diagnoseAndRepairBackupArchive(raw, options);

const codesOf = (report: BackupDoctorReport): string[] => report.issues.map((issue) => issue.code);

const pathsOf = (report: BackupDoctorReport): string[] => report.issues.map((issue) => issue.path);

describe("backup archive doctor", () => {
  describe("healthy archives", () => {
    it("gives a healthy archive a perfect score", () => {
      const report = run(healthyJson());
      expect(report.healthScore).toBe(100);
      expect(report.validJson).toBe(true);
      expect(report.canRecover).toBe(true);
      expect(report.issues).toHaveLength(0);
    });

    it("keeps every counter at zero for a healthy archive", () => {
      const report = run(healthyJson());
      expect(report.countsBySeverity).toEqual({ error: 0, warning: 0, info: 0 });
      expect(report.stats).toEqual({
        inputRepos: 2,
        recoveredRepos: 2,
        droppedRepos: 0,
        duplicatesMerged: 0,
        danglingListsFixed: 0,
        secretsRedacted: 0,
        prototypeKeysStripped: 0,
      });
    });

    it("keeps every field of a healthy archive", () => {
      const report = run(healthyJson());
      expect(report.repaired).not.toBeNull();
      expect(report.repaired?.schemaVersion).toBe(2);
      expect(report.repaired?.exportedAt).toBe("2026-03-01T08:00:00.000Z");
      expect(report.repaired?.repos).toHaveLength(2);
      expect(report.repaired?.repos[0]).toEqual({
        fullName: "vercel/next.js",
        stars: 120000,
        language: "TypeScript",
        archived: false,
        tags: ["framework", "web"],
        lists: ["Reading"],
        note: "study this one later",
        starredAt: "2026-02-20T10:00:00.000Z",
      });
      expect(report.repaired?.tastemakers).toEqual(["alice", "bob"]);
      expect(report.repaired?.lists).toEqual(["Reading", "Later"]);
    });

    it("accepts an archive without repositories", () => {
      const report = run(JSON.stringify({ schemaVersion: 1, repos: [] }));
      expect(report.validJson).toBe(true);
      expect(report.canRecover).toBe(true);
      expect(report.repaired?.repos).toEqual([]);
      expect(report.healthScore).toBe(100);
    });

    it("writes a summary that is not empty", () => {
      const report = run(healthyJson());
      expect(report.summaryText.length).toBeGreaterThan(10);
    });
  });

  describe("size guard", () => {
    it("refuses an archive that is larger than the limit", () => {
      const report = run(healthyJson(), { maxBytes: 32 });
      expect(report.canRecover).toBe(false);
      expect(report.repaired).toBeNull();
      expect(codesOf(report)).toContain("size_exceeded");
      expect(report.countsBySeverity.error).toBe(1);
      expect(report.healthScore).toBe(0);
    });

    it("never parses an archive it refuses", () => {
      const report = run(healthyJson(), { maxBytes: 32 });
      expect(report.validJson).toBe(false);
      expect(report.stats.inputRepos).toBe(0);
    });

    it("reports the byte size of the refused archive", () => {
      const report = run(healthyJson(), { maxBytes: 32 });
      const issue = report.issues.find((entry) => entry.code === "size_exceeded");
      expect(issue?.message).toContain(String(healthyJson().length));
    });

    it("defaults to a 32 MiB limit", () => {
      expect(MAX_BACKUP_DOCTOR_BYTES).toBe(32 * 1024 * 1024);
    });

    it("accepts an archive right below the limit", () => {
      const report = run(healthyJson(), { maxBytes: healthyJson().length });
      expect(report.canRecover).toBe(true);
      expect(codesOf(report)).not.toContain("size_exceeded");
    });

    it("measures size in bytes, not characters", () => {
      const wide = JSON.stringify({ repos: [], note: "中文字".repeat(100) });
      const report = run(wide, { maxBytes: wide.length });
      expect(report.canRecover).toBe(false);
    });
  });

  describe("broken files", () => {
    it("reports a file that is not valid JSON", () => {
      const report = run("{ not json");
      expect(report.validJson).toBe(false);
      expect(report.canRecover).toBe(false);
      expect(codesOf(report)).toEqual(["invalid_json"]);
      expect(report.healthScore).toBe(0);
    });

    it("never throws on a broken file", () => {
      expect(() => run("{{{")).not.toThrow();
      expect(() => run("")).not.toThrow();
      expect(() => run("undefined")).not.toThrow();
    });

    it("rejects a list as the root of the archive", () => {
      const report = run("[1,2,3]");
      expect(report.validJson).toBe(true);
      expect(report.canRecover).toBe(false);
      expect(codesOf(report)).toEqual(["invalid_root"]);
    });

    it("rejects a string as the root of the archive", () => {
      const report = run('"hello"');
      expect(codesOf(report)).toEqual(["invalid_root"]);
    });

    it("rejects a number as the root of the archive", () => {
      const report = run("42");
      expect(codesOf(report)).toEqual(["invalid_root"]);
    });

    it("rejects null as the root of the archive", () => {
      const report = run("null");
      expect(codesOf(report)).toEqual(["invalid_root"]);
    });

    it("rejects an empty file", () => {
      const report = run("");
      expect(codesOf(report)).toEqual(["invalid_json"]);
    });

    it("rejects a file that only holds whitespace", () => {
      const report = run("   \n\t ");
      expect(codesOf(report)).toEqual(["invalid_json"]);
    });

    it("explains why a broken file cannot be recovered", () => {
      const report = run("{ broken");
      expect(report.summaryText.length).toBeGreaterThan(20);
      expect(report.summaryText).toContain(report.issues[0].message);
    });

    it("explains why an oversized file cannot be recovered", () => {
      const report = run(healthyJson(), { maxBytes: 16 });
      expect(report.summaryText).toContain(report.issues[0].message);
    });
  });

  describe("prototype pollution", () => {
    const malicious = `{"__proto__":{"polluted":"yes"},"repos":[]}`;

    it("strips the __proto__ key and reports it", () => {
      const report = run(malicious);
      expect(codesOf(report)).toContain("prototype_key_stripped");
      expect(report.stats.prototypeKeysStripped).toBe(1);
    });

    it("strips the constructor key", () => {
      const report = run('{"constructor":{"x":1},"repos":[]}');
      expect(codesOf(report)).toContain("prototype_key_stripped");
    });

    it("strips the prototype key", () => {
      const report = run('{"prototype":{"x":1},"repos":[]}');
      expect(codesOf(report)).toContain("prototype_key_stripped");
    });

    it("strips a forbidden key nested inside a repository", () => {
      const report = run('{"repos":[{"fullName":"a/b","__proto__":{"polluted":"yes"}}]}');
      expect(codesOf(report)).toContain("prototype_key_stripped");
      expect(report.stats.prototypeKeysStripped).toBe(1);
    });

    it("strips a forbidden key used as a map key", () => {
      const report = run('{"repos":{"__proto__":{"fullName":"a/b"}}}');
      expect(codesOf(report)).toContain("prototype_key_stripped");
    });

    it("never touches the global prototype", () => {
      run(malicious);
      run('{"repos":[{"fullName":"a/b","constructor":{"prototype":{"polluted":"yes"}}}]}');
      expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });

    it("keeps forbidden keys out of the repaired archive", () => {
      const report = run(malicious);
      expect(JSON.stringify(report.repaired)).not.toContain("__proto__");
      expect(Object.keys(report.repaired ?? {})).toEqual([
        "schemaVersion",
        "exportedAt",
        "repos",
        "tastemakers",
        "lists",
      ]);
    });

    it("keeps a repository that only lost its unsafe field", () => {
      const report = run('{"repos":[{"fullName":"a/b","stars":3,"__proto__":{"x":1}}]}');
      expect(report.stats.recoveredRepos).toBe(1);
      expect(report.stats.droppedRepos).toBe(0);
      expect(report.repaired?.repos[0].fullName).toBe("a/b");
    });
  });

  describe("repository shapes", () => {
    it("accepts repositories stored as a list", () => {
      const report = run('{"repos":[{"fullName":"a/b","stars":1}]}');
      expect(report.stats.recoveredRepos).toBe(1);
      expect(report.repaired?.repos[0].fullName).toBe("a/b");
    });

    it("accepts repositories stored as a map keyed by full name", () => {
      const report = run('{"repos":{"a/b":{"stars":4},"c/d":{"stars":9}}}');
      expect(report.stats.recoveredRepos).toBe(2);
      expect(report.repaired?.repos.map((repo) => repo.fullName)).toEqual(["a/b", "c/d"]);
    });

    it("falls back to the map key when the entry has no full name", () => {
      const report = run('{"repos":{"a/b":{"stars":4}}}');
      expect(report.repaired?.repos[0].fullName).toBe("a/b");
    });

    it("accepts a map of repositories at the root of the document", () => {
      const report = run('{"a/b":{"fullName":"a/b","stars":2}}');
      expect(report.stats.recoveredRepos).toBe(1);
      expect(report.repaired?.repos[0].fullName).toBe("a/b");
    });

    it("keeps tastemakers and lists while normalising them", () => {
      const report = run('{"repos":[],"tastemakers":["a","a",""],"lists":["x","x"]}');
      expect(report.repaired?.tastemakers).toEqual(["a"]);
      expect(report.repaired?.lists).toEqual(["x"]);
    });
  });

  describe("invalid entries", () => {
    it("drops an entry that is not an object", () => {
      const report = run('{"repos":["just a string",{"fullName":"a/b"}]}');
      expect(codesOf(report)).toContain("invalid_repo_entry");
      expect(report.stats.droppedRepos).toBe(1);
      expect(report.stats.recoveredRepos).toBe(1);
    });

    it("drops an entry without a full name", () => {
      const report = run('{"repos":[{"stars":3}]}');
      expect(codesOf(report)).toContain("invalid_repo_entry");
      expect(report.stats.droppedRepos).toBe(1);
    });

    it("drops an entry whose name has no owner", () => {
      const report = run('{"repos":[{"fullName":"/repo"},{"fullName":"a/b"}]}');
      expect(report.stats.droppedRepos).toBe(1);
      expect(report.stats.recoveredRepos).toBe(1);
    });

    it("drops an entry whose name has no repository", () => {
      const report = run('{"repos":[{"fullName":"owner/"}]}');
      expect(report.stats.droppedRepos).toBe(1);
    });

    it("drops an entry whose name has too many segments", () => {
      const report = run('{"repos":[{"fullName":"a/b/c"}]}');
      expect(report.stats.droppedRepos).toBe(1);
    });

    it("reports a repository container that cannot be understood", () => {
      const report = run('{"repos":42}');
      expect(codesOf(report)).toContain("invalid_repo_entry");
    });

    it("counts every dropped entry", () => {
      const report = run('{"repos":[1,"two",null,{"fullName":"a/b"}]}');
      expect(report.stats.inputRepos).toBe(4);
      expect(report.stats.droppedRepos).toBe(3);
      expect(report.stats.recoveredRepos).toBe(1);
    });
  });

  describe("duplicate repositories", () => {
    const duplicated = `{"repos":[
      {"fullName":"Owner/Repo","stars":10,"tags":["a"],"lists":["Reading"],"note":"keep me"},
      {"fullName":"owner/repo","stars":25,"tags":["b"],"lists":["Later"],"note":null}
    ]}`;

    it("merges repositories that only differ in letter case", () => {
      const report = run(duplicated);
      expect(report.stats.recoveredRepos).toBe(1);
      expect(report.stats.duplicatesMerged).toBe(1);
      expect(codesOf(report)).toContain("duplicate_repo_merged");
    });

    it("keeps the higher star count of a merged pair", () => {
      const report = run(duplicated);
      expect(report.repaired?.repos[0].stars).toBe(25);
    });

    it("unions the tags and lists of a merged pair", () => {
      const report = run(duplicated);
      expect(report.repaired?.repos[0].tags).toEqual(["a", "b"]);
      expect(report.repaired?.repos[0].lists).toEqual(["Reading", "Later"]);
    });

    it("keeps the note that is not empty", () => {
      const report = run(duplicated);
      expect(report.repaired?.repos[0].note).toBe("keep me");
    });

    it("keeps the first full name spelling", () => {
      const report = run(duplicated);
      expect(report.repaired?.repos[0].fullName).toBe("Owner/Repo");
    });

    it("merges three copies into one record", () => {
      const report = run(
        '{"repos":[{"fullName":"a/b"},{"fullName":"A/B"},{"fullName":"a/B"}]}',
      );
      expect(report.stats.recoveredRepos).toBe(1);
      expect(report.stats.duplicatesMerged).toBe(2);
    });
  });

  describe("numbers and timestamps", () => {
    it("turns a negative star count into zero", () => {
      const report = run('{"repos":[{"fullName":"a/b","stars":-12}]}');
      expect(report.repaired?.repos[0].stars).toBe(0);
      expect(codesOf(report)).toContain("invalid_star_count");
    });

    it("turns an infinite star count into zero", () => {
      const report = run('{"repos":[{"fullName":"a/b","stars":1e999}]}');
      expect(report.repaired?.repos[0].stars).toBe(0);
      expect(codesOf(report)).toContain("invalid_star_count");
    });

    it("turns a star count that is not a number into zero", () => {
      const report = run('{"repos":[{"fullName":"a/b","stars":{"nope":1}}]}');
      expect(report.repaired?.repos[0].stars).toBe(0);
      expect(codesOf(report)).toContain("invalid_star_count");
    });

    it("reads a star count that was stored as text", () => {
      const report = run('{"repos":[{"fullName":"a/b","stars":"42"}]}');
      expect(report.repaired?.repos[0].stars).toBe(42);
      expect(codesOf(report)).not.toContain("invalid_star_count");
    });

    it("clears a timestamp that cannot be read", () => {
      const report = run('{"repos":[{"fullName":"a/b","starredAt":"not a date"}]}');
      expect(report.repaired?.repos[0].starredAt).toBeNull();
      expect(codesOf(report)).toContain("invalid_timestamp");
    });

    it("leaves a missing timestamp alone without a finding", () => {
      const report = run('{"repos":[{"fullName":"a/b"}]}');
      expect(report.repaired?.repos[0].starredAt).toBeNull();
      expect(codesOf(report)).not.toContain("invalid_timestamp");
    });

    it("normalises a readable timestamp to ISO 8601", () => {
      const report = run('{"repos":[{"fullName":"a/b","starredAt":"2026-02-20T10:00:00+02:00"}]}');
      expect(report.repaired?.repos[0].starredAt).toBe("2026-02-20T08:00:00.000Z");
    });

    it("clears an export timestamp that cannot be read", () => {
      const report = run('{"exportedAt":"whenever","repos":[]}');
      expect(report.repaired?.exportedAt).toBeNull();
      expect(codesOf(report)).toContain("invalid_timestamp");
    });
  });

  describe("dangling list references", () => {
    it("removes a reference to a list that does not exist", () => {
      const report = run(
        '{"lists":["Reading"],"repos":[{"fullName":"a/b","lists":["Reading","Ghost"]}]}',
      );
      expect(report.repaired?.repos[0].lists).toEqual(["Reading"]);
      expect(codesOf(report)).toContain("dangling_list_reference");
    });

    it("counts every removed reference", () => {
      const report = run(
        '{"lists":[],"repos":[{"fullName":"a/b","lists":["Ghost","Phantom"]}]}',
      );
      expect(report.stats.danglingListsFixed).toBe(2);
    });

    it("keeps references when the archive has no lists at all", () => {
      const report = run('{"repos":[{"fullName":"a/b","lists":["Reading"]}]}');
      expect(report.repaired?.repos[0].lists).toEqual(["Reading"]);
      expect(codesOf(report)).not.toContain("dangling_list_reference");
    });

    it("keeps a reference that points at an existing list", () => {
      const report = run('{"lists":["Reading"],"repos":[{"fullName":"a/b","lists":["Reading"]}]}');
      expect(codesOf(report)).not.toContain("dangling_list_reference");
      expect(report.healthScore).toBe(100);
    });
  });

  describe("credentials", () => {
    const noteWith = (token: string): string =>
      JSON.stringify({ repos: [{ fullName: "a/b", note: `my token is ${token} thanks` }] });

    it("detects and masks a GitHub token", () => {
      const report = run(noteWith(GITHUB_CLASSIC_TOKEN));
      expect(codesOf(report)).toContain("suspected_secret_detected");
      expect(report.stats.secretsRedacted).toBe(1);
      expect(report.repaired?.repos[0].note).toContain("[REDACTED]");
      expect(report.repaired?.repos[0].note).not.toContain(GITHUB_CLASSIC_TOKEN);
    });

    it("detects and masks a fine grained GitHub token", () => {
      const report = run(noteWith(GITHUB_FINE_TOKEN));
      expect(codesOf(report)).toContain("suspected_secret_detected");
      expect(report.repaired?.repos[0].note).not.toContain(GITHUB_FINE_TOKEN);
    });

    it("detects and masks an API secret key", () => {
      const report = run(noteWith(API_SECRET_TOKEN));
      expect(codesOf(report)).toContain("suspected_secret_detected");
      expect(report.repaired?.repos[0].note).not.toContain(API_SECRET_TOKEN);
    });

    it("detects and masks a Google API key", () => {
      const report = run(noteWith(GOOGLE_TOKEN));
      expect(codesOf(report)).toContain("suspected_secret_detected");
      expect(report.repaired?.repos[0].note).not.toContain(GOOGLE_TOKEN);
    });

    it("detects and masks an AWS access key", () => {
      const report = run(noteWith(AWS_TOKEN));
      expect(codesOf(report)).toContain("suspected_secret_detected");
      expect(report.repaired?.repos[0].note).not.toContain(AWS_TOKEN);
    });

    it("detects and masks a bearer token", () => {
      const report = run(noteWith(BEARER_TOKEN));
      expect(codesOf(report)).toContain("suspected_secret_detected");
      expect(report.repaired?.repos[0].note).not.toContain(BEARER_TOKEN);
    });

    it("never repeats the credential in a message", () => {
      const report = run(noteWith(GITHUB_CLASSIC_TOKEN));
      const issue = report.issues.find((entry) => entry.code === "suspected_secret_detected");
      expect(issue?.message).not.toContain(GITHUB_CLASSIC_TOKEN);
      expect(issue?.message).not.toContain(GITHUB_CLASSIC_TOKEN.slice(0, 8));
      expect(report.summaryText).not.toContain(GITHUB_CLASSIC_TOKEN);
    });

    it("never repeats the credential in any language", () => {
      for (const locale of LOCALES) {
        const report = run(noteWith(GITHUB_CLASSIC_TOKEN), { locale });
        for (const issue of report.issues) {
          expect(issue.message).not.toContain(GITHUB_CLASSIC_TOKEN);
        }
        expect(report.summaryText).not.toContain(GITHUB_CLASSIC_TOKEN);
      }
    });

    it("keeps the note untouched when redaction is switched off", () => {
      const report = run(noteWith(GITHUB_CLASSIC_TOKEN), { redactSecrets: false });
      expect(codesOf(report)).toContain("suspected_secret_detected");
      expect(report.repaired?.repos[0].note).toContain(GITHUB_CLASSIC_TOKEN);
      expect(report.stats.secretsRedacted).toBe(0);
    });

    it("still reports the credential when redaction is switched off", () => {
      const report = run(noteWith(GITHUB_CLASSIC_TOKEN), { redactSecrets: false });
      expect(report.issues.some((issue) => issue.code === "suspected_secret_detected")).toBe(true);
    });

    it("masks every credential that appears in one note", () => {
      const report = run(noteWith(`${GITHUB_CLASSIC_TOKEN} and ${GOOGLE_TOKEN}`));
      expect(report.stats.secretsRedacted).toBe(2);
      expect(report.repaired?.repos[0].note).not.toContain(GITHUB_CLASSIC_TOKEN);
      expect(report.repaired?.repos[0].note).not.toContain(GOOGLE_TOKEN);
    });

    it("leaves an ordinary note alone", () => {
      const report = run('{"repos":[{"fullName":"a/b","note":"a plain note about a library"}]}');
      expect(codesOf(report)).not.toContain("suspected_secret_detected");
      expect(report.repaired?.repos[0].note).toBe("a plain note about a library");
    });

    it("does not mistake an ordinary word for a credential", () => {
      const report = run('{"repos":[{"fullName":"a/b","note":"the risk-analysis-key file"}]}');
      expect(codesOf(report)).not.toContain("suspected_secret_detected");
    });
  });

  describe("languages", () => {
    const broken = '{"repos":[{"fullName":"bad","stars":-1}]}';

    it("writes the report in traditional Chinese", () => {
      const report = run(broken, { locale: "zh-TW" });
      expect(report.locale).toBe("zh-TW");
      expect(report.issues[0].message).toMatch(/[\u4e00-\u9fff]/);
    });

    it("writes the report in simplified Chinese", () => {
      const report = run(broken, { locale: "zh-CN" });
      expect(report.locale).toBe("zh-CN");
      expect(report.issues[0].message).toMatch(/[\u4e00-\u9fff]/);
    });

    it("writes the report in Japanese", () => {
      const report = run(broken, { locale: "ja" });
      expect(report.locale).toBe("ja");
      expect(report.issues[0].message).toMatch(/[\u3040-\u30ff]/);
    });

    it("writes the report in Korean", () => {
      const report = run(broken, { locale: "ko" });
      expect(report.locale).toBe("ko");
      expect(report.issues[0].message).toMatch(/[\uac00-\ud7af]/);
    });

    it("falls back to English for an unknown language", () => {
      const report = run(broken, { locale: "fr-FR" });
      expect(report.locale).toBe("en");
      expect(report.issues[0].message).toMatch(/[A-Za-z]/);
    });

    it("falls back to English when no language is given", () => {
      expect(run(broken).locale).toBe("en");
    });

    it("writes five different summaries", () => {
      const summaries = LOCALES.map((locale) => run(broken, { locale }).summaryText);
      expect(new Set(summaries).size).toBe(5);
    });

    it("never leaks an internal code name into a message", () => {
      const internalNames = [
        "size_exceeded",
        "invalid_json",
        "invalid_root",
        "prototype_key_stripped",
        "invalid_repo_entry",
        "duplicate_repo_merged",
        "invalid_star_count",
        "invalid_timestamp",
        "dangling_list_reference",
        "suspected_secret_detected",
      ];
      for (const locale of LOCALES) {
        const report = run(broken, { locale });
        for (const issue of report.issues) {
          for (const name of internalNames) {
            expect(issue.message).not.toContain(name);
          }
        }
      }
    });

    it("never leaks an internal code name into the summary", () => {
      for (const locale of LOCALES) {
        const report = run(broken, { locale });
        expect(report.summaryText).not.toContain("invalid_repo_entry");
        expect(report.summaryText).not.toContain("suspected_secret_detected");
      }
    });
  });

  describe("report shape", () => {
    it("sorts the findings by severity and then by path", () => {
      const report = run(
        '{"lists":[],"repos":[{"fullName":"a/b","stars":-1,"lists":["Ghost"]},{"fullName":"A/B"}]}',
      );
      const severities = report.issues.map((issue) => issue.severity);
      expect(severities).toEqual(["warning", "info", "info"]);
      expect(pathsOf(report)).toEqual(["repos[0].stars", "repos[0].lists", "repos[1]"]);
    });

    it("counts the findings it keeps", () => {
      const report = run('{"repos":[{"fullName":"a/b","stars":-1}]}');
      const counted = report.issues.filter((issue) => issue.severity === "warning").length;
      expect(report.countsBySeverity.warning).toBe(counted);
    });

    it("keeps the finding list within the requested limit", () => {
      const repos = Array.from({ length: 20 }, () => '{"fullName":"a/b","stars":-1}').join(",");
      const report = run(`{"repos":[${repos}]}`, { maxIssues: 5 });
      expect(report.issues.length).toBe(5);
    });

    it("keeps the counters consistent with the work it did", () => {
      const report = run(
        '{"lists":["Reading"],"repos":[{"fullName":"a/b","stars":-1},{"fullName":"A/B","lists":["Ghost"]},{"bad":1}]}',
      );
      expect(report.stats.inputRepos).toBe(
        report.stats.recoveredRepos + report.stats.droppedRepos + report.stats.duplicatesMerged,
      );
    });

    it("keeps the health score inside 0 and 100", () => {
      const report = run('{"repos":[{"fullName":"a/b","stars":-1}]}');
      expect(Number.isInteger(report.healthScore)).toBe(true);
      expect(report.healthScore).toBeGreaterThanOrEqual(0);
      expect(report.healthScore).toBeLessThanOrEqual(100);
    });

    it("gives every finding the severity its kind deserves", () => {
      const severityOf = (code: string): string | undefined =>
        run(
          '{"lists":[],"repos":[{"fullName":"a/b","stars":-1,"starredAt":"nope","lists":["Ghost"]},{"fullName":"A/B"}]}',
        ).issues.find((issue) => issue.code === code)?.severity;

      expect(severityOf("invalid_star_count")).toBe("warning");
      expect(severityOf("invalid_timestamp")).toBe("warning");
      expect(severityOf("duplicate_repo_merged")).toBe("info");
      expect(severityOf("dangling_list_reference")).toBe("info");
    });

    it("gives a broken file the worst severity", () => {
      const report = run("nonsense");
      expect(report.issues[0].severity).toBe("error");
      expect(report.issues[0].code).toBe("invalid_json");
    });

    it("describes a path for every finding", () => {
      const report = run('{"repos":[{"fullName":"a/b","stars":-1}]}');
      for (const issue of report.issues) {
        expect(issue.path.length).toBeGreaterThan(0);
      }
    });

    it("keeps the repaired archive free of unexpected keys", () => {
      const report = run(healthyJson());
      const archive = report.repaired as NormalizedBackupArchive;
      expect(Object.keys(archive).sort()).toEqual([
        "exportedAt",
        "lists",
        "repos",
        "schemaVersion",
        "tastemakers",
      ]);
    });
  });

  describe("performance", () => {
    it("checks and repairs a five thousand repository archive quickly", () => {
      const repos = Array.from({ length: 5000 }, (_unused, index) => ({
        fullName: `owner-${index % 50}/repo-${index}`,
        stars: index % 900,
        language: "TypeScript",
        archived: false,
        tags: ["ai", "tools"],
        lists: ["Reading"],
        note: `note for repository ${index}`,
        starredAt: "2026-01-01T00:00:00.000Z",
      }));
      const json = JSON.stringify({
        schemaVersion: 1,
        exportedAt: "2026-01-02T00:00:00.000Z",
        lists: ["Reading"],
        tastemakers: ["alice"],
        repos,
      });

      const started = performance.now();
      const report = diagnoseAndRepairBackupArchive(json, { locale: "en" });
      const elapsed = performance.now() - started;

      console.log(`five thousand repository archive: ${elapsed.toFixed(1)} ms`);

      expect(report.stats.recoveredRepos).toBe(5000);
      expect(report.healthScore).toBe(100);
      // A regression guard, not a benchmark: shared CI runners are several times slower.
      expect(elapsed).toBeLessThan(1000);
    });
  });

  describe("full backups of the app", () => {
    const token = ["gh", "p_", "A1b2".repeat(9)].join("");
    const key = ["s", "k-", "x9Y8".repeat(6)].join("");
    const backup = (patch: Record<string, unknown> = {}) => ({
      version: 2,
      config: { mode: "live", me: "ann", tastemakers: [{ login: "bob", note: "", weight: 1 }] },
      repos: {
        "acme/One": { fullName: "acme/One", description: "a tool", stars: 5, topics: ["cli"], archived: false },
      },
      events: [{ login: "bob", repo: "acme/One", starredAt: "2026-01-02T00:00:00.000Z", starsWhenSeen: 4 }],
      decisions: { "acme/One": { repo: "acme/One", decision: "keep", note: "try it", tags: ["x"] } },
      ...patch,
    });

    it("returns a healthy backup unchanged, with every section", () => {
      const report = run(JSON.stringify(backup()));
      expect(report.healthScore).toBe(100);
      expect(report.repairedState).toEqual(backup());
    });

    it("leaves a plain archive to `repaired`", () => {
      expect(run('{"repos":[{"fullName":"a/b"}]}').repairedState).toBeNull();
      expect(run("{oops").repairedState).toBeNull();
    });

    it("masks and reports credentials outside the repositories", () => {
      const raw = JSON.stringify(
        backup({
          decisions: { "acme/One": { repo: "acme/One", decision: "keep", note: `use ${token}` } },
          tasteMemory: { summary: `key ${key}` },
        }),
      );
      const report = run(raw);
      expect(JSON.stringify(report)).not.toContain(token);
      expect(JSON.stringify(report)).not.toContain(key);
      expect(report.stats.secretsRedacted).toBe(2);
      expect(pathsOf(report)).toEqual(["decisions.acme/One.note", "tasteMemory.summary"]);

      const kept = run(raw, { redactSecrets: false });
      expect(JSON.stringify(kept.repairedState)).toContain(token);
      expect(kept.stats.secretsRedacted).toBe(0);
      expect(kept.issues).toHaveLength(2);
      expect(JSON.stringify(kept.issues)).not.toContain(token);
    });

    it("counts a credential in a description once", () => {
      const report = run(
        JSON.stringify(backup({ repos: { "a/b": { fullName: "a/b", stars: 1, description: token } } })),
      );
      expect(report.stats.secretsRedacted).toBe(1);
      expect(pathsOf(report)).toEqual(['repos["a/b"].description']);
      expect(JSON.stringify(report)).not.toContain(token);
    });

    it("does not mistake a repository name for a key", () => {
      const name = "acme/sk-learn-extras-2024";
      const state = backup({
        repos: { [name]: { fullName: name, stars: 1, archived: false, htmlUrl: `https://github.com/${name}` } },
        exploreCaptures: [name],
      });
      const report = run(JSON.stringify(state));
      expect(report.issues).toEqual([]);
      expect(report.repairedState).toEqual(state);
    });

    it("merges duplicates and keeps the references to them", () => {
      const report = run(
        JSON.stringify(
          backup({
            repos: {
              "acme/One": { fullName: "acme/One", stars: -4, topics: ["cli"] },
              "ACME/one": { fullName: "ACME/one", stars: 7, language: "Go" },
              "broken entry": { stars: 1 },
            },
            events: [{ login: "bob", repo: "ACME/one", starredAt: "2026-01-02T00:00:00.000Z" }],
            decisions: { "ACME/one": { repo: "ACME/one", decision: "keep", note: "mine" } },
          }),
        ),
      );
      const state = report.repairedState as Record<string, any>;
      expect(state.repos).toEqual({
        "acme/One": { fullName: "acme/One", stars: 7, topics: ["cli"], language: "Go", archived: false },
      });
      expect(state.events[0].repo).toBe("acme/One");
      expect(state.decisions["acme/One"]).toMatchObject({ repo: "acme/One", note: "mine" });
      expect(report.stats).toMatchObject({ duplicatesMerged: 1, droppedRepos: 1 });
    });

    it("strips unsafe keys at every depth", () => {
      const raw = JSON.stringify(backup()).replace('"mode":"live"', '"mode":"live","__proto__":{"polluted":1}');
      const report = run(raw);
      expect(JSON.stringify(report.repairedState)).not.toContain("polluted");
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(report.stats.prototypeKeysStripped).toBe(1);
    });
  });
});
