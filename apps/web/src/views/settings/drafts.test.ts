import { describe, expect, it } from "vitest";
import {
  clearCachedDraft,
  isDraftDirty,
  readCachedDraft,
  resetDraftCache,
  writeCachedDraft,
} from "./drafts";

describe("draft cache", () => {
  it("falls back to the committed value when no draft is cached", () => {
    resetDraftCache();
    expect(readCachedDraft("missing", "committed")).toBe("committed");
  });

  it("keeps an uncommitted draft instead of dropping it", () => {
    resetDraftCache();
    writeCachedDraft("settings.github.token", "ghp_partial");
    expect(readCachedDraft("settings.github.token", "committed")).toBe("ghp_partial");
    clearCachedDraft("settings.github.token");
    expect(readCachedDraft("settings.github.token", "committed")).toBe("committed");
  });

  it("marks a draft dirty only when it differs from the committed value", () => {
    expect(isDraftDirty("ghp_partial", "ghp_full")).toBe(true);
    expect(isDraftDirty("ghp_full", "ghp_full")).toBe(false);
  });
});
