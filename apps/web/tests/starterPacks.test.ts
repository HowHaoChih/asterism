import { describe, expect, it } from "vitest";
import { MemoryStoragePort, GitHubClient } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import {
  buildStarterPackTastemakers,
  fetchFollowingLogins,
  FOLLOWING_IMPORT_ERROR_CODES,
  FollowingImportError,
  followingImportErrorMessage,
  getStarterPack,
  listStarterPacks,
  MAX_FOLLOWING_IMPORT,
  STARTER_PACKS,
  STARTER_PACKS_BY_ID,
} from "../src/store/starterPacks";
import {
  applyFollowingImportState,
  applyStarterPackState,
} from "../src/store/stateTransitions";

describe("starter packs definitions", () => {
  const CLASSIC_IDS = [
    "ai-infra",
    "systems-local-first",
    "frontend-devtools",
    "indie-self-hosted",
  ];

  it("offers at least eight packs and keeps the four classic ids first", () => {
    const ids = STARTER_PACKS.map((p) => p.id);
    expect(ids.length).toBeGreaterThanOrEqual(8);
    expect(ids.slice(0, 4)).toEqual(CLASSIC_IDS);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(STARTER_PACKS_BY_ID)).toEqual(ids);
    expect(listStarterPacks("en").map((p) => p.id)).toEqual(ids);
    expect(getStarterPack("ai-infra")?.authors).toContain("karpathy");
    expect(getStarterPack("unknown")).toBeUndefined();
  });

  it.each(STARTER_PACKS.map((pack) => [pack.id, pack] as const))(
    "%s is dense, unique, localized and fully annotated",
    (_id, pack) => {
      expect(pack.authors.length).toBeGreaterThanOrEqual(15);
      expect(pack.authors.length).toBeLessThanOrEqual(25);
      expect(new Set(pack.authors.map((a) => a.toLowerCase())).size).toBe(pack.authors.length);
      for (const author of pack.authors) {
        expect(author).toMatch(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/);
        expect(author).not.toMatch(/^(Edwardxlai|ADT109119|1314521gjy)$/i);
      }
      expect(pack.members.map((m) => m.login)).toEqual(pack.authors);
      for (const member of pack.members) {
        expect(member.note.trim().length).toBeGreaterThan(0);
        expect(member.weight).toBeGreaterThanOrEqual(1);
        expect(member.weight).toBeLessThanOrEqual(1.4);
      }
      for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"] as const) {
        expect(pack.title[locale].trim().length).toBeGreaterThan(0);
        expect(pack.description[locale].trim().length).toBeGreaterThan(0);
      }
    },
  );

  it("builds tastemakers carrying each curator's note and weight", () => {
    const pack = getStarterPack("frontend-devtools")!;
    const tms = buildStarterPackTastemakers(pack, "en");
    expect(tms.map((tm) => tm.login)).toEqual(pack.authors);
    expect(tms.map((tm) => tm.weight)).toEqual(pack.members.map((m) => m.weight));
    expect(tms[0].note).toContain("Frontend");
    expect(tms[0].note).toContain(pack.members[0].note);
  });
});

describe("GitHub following import", () => {
  it("calls core fetchFollowing, normalizes logins, and caps the result at 50", async () => {
    const calls: Array<{ login: string; maxPages?: number }> = [];
    const mockClient = {
      async fetchFollowing(login: string, maxPages?: number): Promise<string[]> {
        calls.push({ login, maxPages });
        const out: string[] = [];
        for (let i = 0; i < 120; i++) out.push(`user-${i}`);
        out.push("bad login!", "user-0", "https://github.com/url-user/repo");
        return out;
      },
    };
    const res = await fetchFollowingLogins(mockClient, "https://github.com/@my-handle/repo", {
      limit: MAX_FOLLOWING_IMPORT,
      maxPages: 1,
    });
    expect(calls).toEqual([{ login: "my-handle", maxPages: 1 }]);
    expect(res.username).toBe("my-handle");
    expect(res.logins).toHaveLength(50);
    expect(res.truncated).toBe(true);
    expect(new Set(res.logins).size).toBe(50);
    expect(res.totalReturned).toBe(123);
    expect(res.logins.every((login) => /^[A-Za-z0-9-]+$/.test(login))).toBe(true);

    await expect(
      fetchFollowingLogins(mockClient, "bad login!"),
    ).rejects.toThrow();
  });

  it("uses real GitHubClient.fetchFollowing through a mocked HTTP port", async () => {
    const httpCalls: string[] = [];
    const http = {
      async request(req: { url: string }) {
        httpCalls.push(req.url);
        return {
          status: 200,
          headers: {},
          text: JSON.stringify([
            { login: "alice", type: "User" },
            { login: "some-org", type: "Organization" },
            { login: "bob", type: "User" },
          ]),
        };
      },
    };
    const client = new GitHubClient({ http, storage: new MemoryStoragePort(), token: "t" });
    const res = await fetchFollowingLogins(client, "@my-handle");
    expect(httpCalls[0]).toContain("/users/my-handle/following");
    expect(res.logins).toEqual(["alice", "bob"]);
    expect(res.truncated).toBe(false);
  });
});

describe("starter pack and following state transitions", () => {
  it("clears all demo data when applying a starter pack from demo mode", () => {
    const demo = createDemoState();
    expect(demo.events.length).toBeGreaterThan(0);
    expect(Object.keys(demo.repos).length).toBeGreaterThan(0);
    expect(Object.keys(demo.decisions).length).toBeGreaterThan(0);

    const pack = getStarterPack("systems-local-first")!;
    const next = applyStarterPackState(demo, pack, "en");
    expect(next.config.mode).toBe("live");
    expect(next.config.me).toBe("");
    expect(next.events).toEqual([]);
    expect(next.repos).toEqual({});
    expect(next.decisions).toEqual({});
    expect(next.suggestions).toEqual([]);
    expect(next.trending).toEqual({ repoNames: [], updatedAt: null });
    expect(next.config.tastemakers.map((tm) => tm.login)).toEqual(pack.authors);
    expect(next.config.lastSyncedAt).toBeNull();
  });

  it("merges pack authors when already in live mode without dropping existing tastemakers", () => {
    const demo = createDemoState();
    const live = {
      ...demo,
      config: {
        ...demo.config,
        mode: "live" as const,
        tastemakers: [{ login: "existing", note: "", weight: 2 }],
      },
    };
    const pack = getStarterPack("ai-infra")!;
    const next = applyStarterPackState(live, pack, "en");
    expect(next.config.tastemakers[0].login).toBe("existing");
    expect(next.config.tastemakers.map((tm) => tm.login)).toContain("karpathy");
    expect(next.events).toBe(live.events);
  });

  it("imports following into initial tastemakers and clears demo data", () => {
    const demo = createDemoState();
    const logins = Array.from({ length: 60 }, (_, i) => `dev-${i}`);
    logins.push("bad login!", "dev-0");
    const next = applyFollowingImportState(demo, "@my-handle", logins);
    expect(next.config.mode).toBe("live");
    expect(next.config.me).toBe("my-handle");
    expect(next.events).toEqual([]);
    expect(next.repos).toEqual({});
    expect(next.decisions).toEqual({});
    expect(next.trending).toEqual({ repoNames: [], updatedAt: null });
    expect(next.config.tastemakers).toHaveLength(50);
    expect(next.config.tastemakers[0].login).toBe("dev-0");
    expect(next.config.tastemakers.every((tm) => tm.login.startsWith("dev-"))).toBe(true);
  });

  it("dedupes and normalizes imported logins and skips invalid ones", () => {
    const logins = ["Alice", "alice", "@bob", "bad login!", "carol"];
    const imported = (limit?: number) =>
      applyFollowingImportState(createDemoState(), "my-handle", logins, { limit }).config.tastemakers;
    expect(imported().map((tm) => tm.login)).toEqual(["Alice", "bob", "carol"]);
    expect(imported(2).map((tm) => tm.login)).toEqual(["Alice", "bob"]);
    expect(imported().every((tm) => tm.weight === 1)).toBe(true);
  });

  it("merges following into live tastemakers without overriding exclusions", () => {
    const demo = createDemoState();
    const live = {
      ...demo,
      config: {
        ...demo.config,
        mode: "live" as const,
        tastemakers: [{ login: "existing", note: "", weight: 1 }],
        excludedPeople: { "Dev-1": "noisy", other: "keep" },
      },
    };
    const next = applyFollowingImportState(live, "my-handle", ["dev-1", "dev-2"]);
    // "Dev-1" was explicitly excluded, so it stays excluded and is not imported.
    expect(next.config.tastemakers.map((tm) => tm.login)).toEqual(["existing", "dev-2"]);
    expect(next.config.excludedPeople["Dev-1"]).toBe("noisy");
    expect(next.config.excludedPeople.other).toBe("keep");
    expect(next.events).toBe(live.events);
  });

  it("raises a coded, localizable error for an invalid GitHub login", async () => {
    const mockClient = {
      async fetchFollowing() {
        return [];
      },
    };

    const error = await fetchFollowingLogins(mockClient, "bad login!").catch((e) => e);
    expect(error).toBeInstanceOf(FollowingImportError);
    expect(error.code).toBe(FOLLOWING_IMPORT_ERROR_CODES.invalidGithubLogin);
    expect(error.code).toBe("invalidGithubLogin");

    // The message follows the requested locale instead of hard-coded text.
    expect(followingImportErrorMessage("invalidGithubLogin", "en")).toBe(
      "Invalid GitHub username format.",
    );
    expect(followingImportErrorMessage("invalidGithubLogin", "ja")).toBe(
      "GitHub アカウント名の形式が正しくありません。",
    );
    expect(followingImportErrorMessage("invalidGithubLogin", "ko")).toBe(
      "GitHub 아이디 형식이 올바르지 않습니다.",
    );
    expect(followingImportErrorMessage("invalidGithubLogin", "zh-TW")).toBe(
      "GitHub 帳號格式不正確。",
    );

    const localized = await fetchFollowingLogins(mockClient, "bad login!", {
      locale: "en",
    }).catch((e) => e);
    expect(localized.message).toBe("Invalid GitHub username format.");
  });
});
