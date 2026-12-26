import { afterEach, describe, expect, it } from "vitest";
import {
  clearLibrarySession,
  restoreLibrarySession,
  saveLibrarySession,
  type LibrarySessionIdentity,
  type LibrarySessionSnapshot,
} from "./librarySession";

const identity: LibrarySessionIdentity = { me: "octocat", mode: "live" };
const snapshot: LibrarySessionSnapshot = {
  subTab: "skipped",
  scope: { kind: "collection", id: "work" },
  queryInput: "language:typescript",
  tag: "important",
  skippedTag: "later",
  sort: "stars",
};

afterEach(() => clearLibrarySession());

describe("Library session", () => {
  it("restores only the filter snapshot in memory", () => {
    saveLibrarySession(identity, snapshot);
    const restored = restoreLibrarySession(identity);

    expect(restored).toEqual(snapshot);
    expect(restored).not.toBe(snapshot);
    expect(restored?.scope).not.toBe(snapshot.scope);
  });

  it("clears the snapshot when the account or mode changes", () => {
    saveLibrarySession(identity, snapshot);

    expect(restoreLibrarySession({ me: "someone-else", mode: "live" })).toBeNull();
    expect(restoreLibrarySession(identity)).toBeNull();

    saveLibrarySession(identity, snapshot);
    expect(restoreLibrarySession({ me: "octocat", mode: "demo" })).toBeNull();
    expect(restoreLibrarySession(identity)).toBeNull();
  });

  it("does not restore or retain a snapshot without a known account and mode", () => {
    saveLibrarySession(identity, snapshot);

    expect(restoreLibrarySession({ me: "", mode: "live" })).toBeNull();
    expect(restoreLibrarySession(identity)).toBeNull();

    saveLibrarySession(identity, snapshot);
    expect(restoreLibrarySession({ me: "octocat", mode: undefined as never })).toBeNull();
    expect(restoreLibrarySession(identity)).toBeNull();
  });

  it("normalizes account casing and trims surrounding whitespace", () => {
    saveLibrarySession(identity, snapshot);

    expect(restoreLibrarySession({ me: " OctoCat ", mode: "live" })).toEqual(snapshot);
  });

  it("does not retain references to caller-owned filter objects", () => {
    const callerSnapshot = { ...snapshot, scope: { ...snapshot.scope } };
    saveLibrarySession(identity, callerSnapshot);
    callerSnapshot.queryInput = "changed";
    callerSnapshot.scope.id = "changed";

    expect(restoreLibrarySession(identity)).toEqual(snapshot);
  });
});
