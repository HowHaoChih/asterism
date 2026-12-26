import { describe, expect, it, vi } from "vitest";
import {
  buildGistSyncPayload, GIST_SYNC_FILENAME, pullFromPrivateGist, type GistSyncHttpPort,
} from "../src/gistSync.ts";
import { compareGistSyncBase, isSafeGistAutoMerge } from "../src/gistSyncPreview.ts";

const now = "2026-07-01T12:00:00Z";
const options = { gistId: "0123abcd", token: "dummy-token" };
const payload = (note = "", theme?: "light" | "dark" | "system") => buildGistSyncPayload({
  decisionAnnotations: { "owner/repo": { note } },
  preferences: theme && { "appearance.theme": theme },
}, { now });

describe("conditional private Gist reads", () => {
  it("retains the case-insensitive ETag and returns a body-free 304", async () => {
    const request = vi.fn<GistSyncHttpPort["request"]>()
      .mockResolvedValueOnce({
        status: 200, headers: { ETag: 'W/"revision"' },
        text: JSON.stringify({
          public: false, files: { [GIST_SYNC_FILENAME]: { content: JSON.stringify(payload("note")) } },
        }),
      })
      .mockResolvedValueOnce({
        status: 304, headers: {}, get text(): string { throw new Error("304 body was read"); },
      });
    const fresh = await pullFromPrivateGist({ request }, options);
    expect(fresh).toMatchObject({ ok: true, etag: 'W/"revision"', payload: payload("note") });
    expect(await pullFromPrivateGist({ request }, { ...options, etag: fresh.etag })).toEqual({
      ok: true, notModified: true, etag: 'W/"revision"',
    });
    expect(request.mock.calls[1][0]).toMatchObject({
      url: "https://api.github.com/gists/0123abcd",
      headers: { "if-none-match": 'W/"revision"', authorization: "Bearer dummy-token" },
    });
  });

  it.each([undefined, true])("refuses a 200 without private visibility (%s) despite its ETag", async (visibility) => {
    const request = vi.fn<GistSyncHttpPort["request"]>().mockResolvedValue({
      status: 200, headers: { etag: '"new"' }, text: JSON.stringify({ public: visibility }),
    });
    expect(await pullFromPrivateGist({ request }, { ...options, etag: '"old"' })).toMatchObject({
      ok: false, error: { code: "gist_sync.public_gist" },
    });
    expect(await pullFromPrivateGist({ request }, { ...options, gistId: "../elsewhere" })).toMatchObject({ ok: false });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, "*", '"old", "another"'])("rejects a 304 without a single supplied validator (%s)", async (etag) => {
    const request = vi.fn<GistSyncHttpPort["request"]>().mockResolvedValue({ status: 304, headers: {}, text: "" });
    expect(await pullFromPrivateGist({ request }, { ...options, etag })).toMatchObject({ ok: false });
    expect(request.mock.calls[0][0].headers).not.toHaveProperty("if-none-match");
  });
});

describe("automatic three-way merge safety", () => {
  it("accepts two notes only if the plan preserves both", () => {
    const base = payload("original");
    const local = payload("local note");
    const remote = payload("remote note");
    const joined = payload("remote note\n\n---\n\nlocal note");
    const unchanged = compareGistSyncBase(local, remote, base);
    expect(isSafeGistAutoMerge(local, remote, joined, joined, unchanged, base)).toBe(true);
    expect(isSafeGistAutoMerge(local, remote, joined, local, unchanged, base)).toBe(false);
    expect(isSafeGistAutoMerge(local, remote, remote, joined, unchanged, base)).toBe(false);
  });

  it("accepts a one-sided preference edit and pauses on competing edits", () => {
    const base = payload("", "light");
    const remote = payload("", "dark");
    const local = payload("", "system");
    expect(isSafeGistAutoMerge(base, remote, remote, remote, compareGistSyncBase(base, remote, base), base)).toBe(true);
    expect(isSafeGistAutoMerge(local, remote, remote, remote, compareGistSyncBase(local, remote, base), base)).toBe(false);
  });

  it("pauses when a note was deleted on one side and edited on the other", () => {
    const base = payload("original");
    const local = payload();
    const remote = payload("remote edit");
    expect(isSafeGistAutoMerge(local, remote, remote, remote, compareGistSyncBase(local, remote, base), base)).toBe(false);
  });
});
