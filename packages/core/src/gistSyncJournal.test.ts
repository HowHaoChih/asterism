import { describe, expect, it } from "vitest";
import { buildGistSyncPayload } from "./gistSync.ts";
import { adoptGistRows, gistConflictId, listGistConflicts } from "./gistSyncConflicts.ts";
import {
  addGistPending,
  appendGistSyncEvent,
  gistRetryDelay,
  isTransientGistFailure,
  parseGistPendingQueue,
  parseGistSyncHistory,
  GIST_SYNC_HISTORY_LIMIT,
  type GistSyncEvent,
} from "./gistSyncJournal.ts";

const NOW = "2026-03-01T00:00:00.000Z";
const TOKEN = `ghp_${"a".repeat(36)}`;
const event = (outcome: GistSyncEvent["outcome"], device = 0): GistSyncEvent =>
  ({ at: NOW, trigger: "edit", outcome, device, gist: 0 });

describe("sync journal", () => {
  it("keeps the newest events up to the limit and folds repeated empty checks", () => {
    let history: GistSyncEvent[] = [];
    for (let i = 0; i < 30; i++) history = appendGistSyncEvent(history, event("merged", i));
    expect(history).toHaveLength(GIST_SYNC_HISTORY_LIMIT);
    expect(history[0].device).toBe(29);
    history = appendGistSyncEvent(appendGistSyncEvent(history, event("unchanged")), event("unchanged"));
    expect(history.map((row) => row.outcome).slice(0, 2)).toEqual(["unchanged", "merged"]);
  });

  it("counts a row once and drops another gist's queue", () => {
    const rows = [{ section: "notes" as const, key: "owner/private-repo" }];
    let queue = addGistPending(null, "abc123def456", rows, NOW);
    queue = addGistPending(queue, "abc123def456", rows, "2026-03-02T00:00:00.000Z");
    expect(queue).toMatchObject({ keys: [expect.any(String)], areas: ["notes"], since: NOW });
    expect(JSON.stringify(queue)).not.toContain("private-repo");
    expect(addGistPending(queue, "fff999eee888", [], NOW).keys).toEqual([]);
  });

  it("rebuilds stored records field by field, so nothing else survives", () => {
    const extra = { token: TOKEN, note: "secret", path: "C:\\Users\\me", reason: `token ${TOKEN}` };
    const queue = parseGistPendingQueue({
      gistId: "abc123def456", since: NOW, areas: ["notes", TOKEN], keys: [TOKEN, "ab12"], attempts: 99, ...extra,
    });
    const history = parseGistSyncHistory([{ ...event("failed"), ...extra }, { ...event("failed"), trigger: TOKEN }]);
    expect(queue).toEqual({ gistId: "abc123def456", areas: ["notes"], keys: ["ab12"], since: NOW, attempts: 6 });
    expect(history).toEqual([event("failed")]);
    expect(parseGistPendingQueue({ gistId: TOKEN, since: NOW })).toBeNull();
  });

  it("retries only network trouble, ever more slowly", () => {
    expect(isTransientGistFailure("gist_sync.network_error")).toBe(true);
    for (const code of ["gist_sync.unauthorized", "gist_sync.missing_scope", "gist_sync.public_gist"]) {
      expect(isTransientGistFailure(code)).toBe(false);
    }
    expect([1, 2, 3, 6, 50].map(gistRetryDelay)).toEqual([30_000, 60_000, 120_000, 900_000, 900_000]);
  });
});

describe("conflicts", () => {
  const payload = (note: string, tags: string[], name: string) =>
    buildGistSyncPayload({
      decisions: { "a/a": { decision: "keep", decidedAt: NOW, note, tags } },
      collections: [{ id: "c1", name, repos: ["a/a"], updatedAt: NOW }],
      preferences: { "appearance.accent": name === "Mine" ? "rose" : "cobalt" },
    }, { now: NOW });
  const local = payload("mine", ["x"], "Mine");
  const remote = payload("theirs", ["y"], "Theirs");

  it("lists every row both sides changed, tags included", () => {
    expect(listGistConflicts(local, remote, () => false).map((row) => [row.section, row.local, row.remote]))
      .toEqual([
        ["notes", "mine", "theirs"],
        ["tags", "x", "y"],
        ["collections", "Mine · a/a", "Theirs · a/a"],
        ["preferences", "rose", "cobalt"],
      ]);
    expect(listGistConflicts(local, remote, (side) => side === "remote")).toEqual([]);
  });

  it("copies exactly the picked rows", () => {
    const rows = listGistConflicts(local, remote, () => false);
    const next = adoptGistRows(remote, local, rows.filter((row) => row.section !== "tags"));
    expect(next.decisions[0]).toMatchObject({ note: "mine", tags: ["y"] });
    expect(next.collections[0].name).toBe("Mine");
    expect(next.preferences).toEqual({ "appearance.accent": "rose" });
    expect(new Set(rows.map(gistConflictId)).size).toBe(rows.length);
  });
});
