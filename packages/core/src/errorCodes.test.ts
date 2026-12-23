import { describe, expect, it } from "vitest";
import {
  GITHUB_ERROR_CODES,
  SYNC_PROGRESS_CODES,
  type GithubErrorCode,
} from "./errorCodes.ts";

describe("errorCodes catalogue", () => {
  it("exposes unique, namespaced GitHub error codes", () => {
    const codes = Object.values(GITHUB_ERROR_CODES) as GithubErrorCode[];
    expect(codes.length).toBeGreaterThan(0);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) {
      expect(code.startsWith("github.")).toBe(true);
    }
  });

  it("exposes unique, namespaced sync progress codes", () => {
    const codes = Object.values(SYNC_PROGRESS_CODES);
    expect(codes.length).toBeGreaterThan(0);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) {
      expect(code.startsWith("sync.progress.")).toBe(true);
    }
  });

  it("keeps the GitHub error and sync progress namespaces disjoint", () => {
    const github = new Set<string>(Object.values(GITHUB_ERROR_CODES));
    for (const code of Object.values(SYNC_PROGRESS_CODES)) {
      expect(github.has(code)).toBe(false);
    }
  });
});
