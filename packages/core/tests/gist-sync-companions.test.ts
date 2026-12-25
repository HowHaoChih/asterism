import { describe, expect, it } from "vitest";
import {
  GIST_SYNC_API_URL,
  GIST_SYNC_ERROR_CODES as CODES,
  GIST_SYNC_FILENAME,
  GIST_SYNC_MAX_COMPANION_ROWS,
  buildGistSyncPayload,
  isGistApiUrl,
  joinGistNotes,
  mergeGistCompanions,
  mergeGistSyncPayload,
  parseGistReference,
  pullFromPrivateGist,
  pushToPrivateGist,
  scanForSecrets,
  validateGistSyncPayload,
  type GistSyncCompanions,
  type GistSyncHttpPort,
  type GistSyncReadingItem,
  type GistSyncSource,
} from "../src/gistSync.ts";
import type { HttpResponse } from "../src/ports.ts";
import { PREFERENCE_KEYS, PREFERENCE_SPECS } from "../src/preferencesPack.ts";
import {
  MAX_SMART_COLLECTION_NAME,
  MAX_SMART_COLLECTION_STARS,
  MAX_SMART_COLLECTION_VALUE_LENGTH,
  MAX_SMART_COLLECTION_VALUES,
  normalizeSmartCollection,
  SMART_COLLECTION_CONDITIONS,
  type SmartCollectionRules,
} from "../src/smartCollectionRules.ts";

const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-02-01T00:00:00.000Z";
const T3 = "2026-03-01T00:00:00.000Z";

// Assembled at run time, so that no scanner takes this file for a leak.
const BODY = "aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5";
const SECRETS = [
  `ghp_${BODY}`,
  `github_pat_${BODY}_${BODY}`,
  `sk-ant-api03-${BODY}`,
  `sk-proj-${BODY}`,
  `AIza${BODY}`,
  `client_secret=${BODY}`,
  `Authorization: Bearer ${BODY}`,
  "C:\\Users\\jane\\vault",
  "/home/jane/.ssh/id_rsa",
];

const item = (repo: string, over: Partial<GistSyncReadingItem> = {}): GistSyncReadingItem => ({
  repo,
  status: "queued",
  goalNote: "",
  addedAt: T1,
  updatedAt: T1,
  ...over,
});
const smart = (id: string, minStars = 100, name = `Rule ${id}`) => ({ id, name, rules: { minStars } });
const build = (state: GistSyncSource) => buildGistSyncPayload(state, { now: T3 });
const repos = (merged: GistSyncCompanions) => merged.readingQueue!.map((row) => row.repo);

function server(respond: (req: Parameters<GistSyncHttpPort["request"]>[0]) => HttpResponse) {
  const calls: Array<Parameters<GistSyncHttpPort["request"]>[0]> = [];
  const http: GistSyncHttpPort = {
    async request(req) {
      calls.push(req);
      return respond(req);
    },
  };
  return { http, calls };
}
const reply = (body: unknown, status = 200): HttpResponse => ({ status, headers: {}, text: JSON.stringify(body) });

describe("reading queue, smart collections and preferences in the payload", () => {
  const full = {
    readingQueue: [item("b/b", { status: "reading", goalNote: "read the parser" }), item("a/a")],
    smartCollections: [smart("sc-1"), smart("sc-2")],
    preferences: { "appearance.theme": "dark", "goals.newStars": 7, "checklist.dismissed": true },
  };

  it("carries them, keeps the reader's order and survives a round trip", () => {
    const payload = build(full);
    expect(payload.readingQueue).toEqual(full.readingQueue);
    expect(payload.smartCollections).toEqual(full.smartCollections);
    expect(payload.preferences).toEqual(full.preferences);
    expect(validateGistSyncPayload(JSON.parse(JSON.stringify(payload))).payload).toEqual(payload);
    expect(scanForSecrets(payload)).toEqual([]);
  });

  it("leaves a section out when this device did not read it, which is not the same as empty", () => {
    const none = build({});
    expect(["readingQueue", "smartCollections", "preferences"].filter((key) => key in none)).toEqual([]);
    expect(build({ readingQueue: [], smartCollections: [], preferences: {} })).toMatchObject({
      readingQueue: [],
      smartCollections: [],
      preferences: {},
    });
  });

  it("gives the same file for the same data in another order", () => {
    const decisions = Object.fromEntries(
      ["c/c", "a/a", "b/b"].map((repo) => [repo, { repo, decision: "keep", decidedAt: T1, tags: ["z", "a"] }]),
    );
    const people = [{ login: "zoe" }, { login: "adam" }];
    const reversed = <T>(rows: Record<string, T>) => Object.fromEntries(Object.entries(rows).reverse());
    const a = build({ decisions, config: { tastemakers: people }, preferences: full.preferences });
    const b = build({
      decisions: reversed(decisions),
      config: { tastemakers: [...people].reverse() },
      preferences: reversed<unknown>(full.preferences),
    });
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  it.each(SECRETS)("never lets %s out through one of them", (secret) => {
    const payload = build({
      readingQueue: [
        { ...item("a/a", { goalNote: `use ${secret}` }), token: secret },
        { ...item("b/b"), repo: secret },
      ],
      smartCollections: [smart("sc-1", 1, `mine ${secret}`), { ...smart("sc-2"), apiKey: secret }, smart("sc-3")],
      preferences: { "appearance.theme": secret, "general.language": "en", githubToken: secret, "goals.newStars": secret },
    });
    const text = JSON.stringify(payload);
    expect(text).not.toContain(BODY.slice(4, 24));
    expect(text).not.toContain("jane");
    expect(text).not.toMatch(/githubToken|apiKey|"token"/);
    expect(scanForSecrets(payload)).toEqual([]);
    expect(payload.readingQueue!.map((row) => row.repo)).toEqual(["a/a"]);
    expect(payload.smartCollections!.map((row) => row.id)).toContain("sc-3");
    expect(payload.preferences).toEqual({ "general.language": "en" });
  });

  it("reads nothing but the listed fields of a whole app state", async () => {
    const token = `ghp_${BODY}`;
    const state = {
      githubToken: token,
      secrets: { llm: token },
      oauth: { client_secret: BODY },
      localBridge: { path: "C:\\Users\\jane\\asterism", credential: BODY },
      config: {
        tastemakers: [{ login: "alice", token }],
        excludedTastemakers: ["bot"],
        llm: { apiKey: token, apiKeyEnv: "OPENAI_API_KEY", baseUrl: "https://api.openai.com" },
      },
      ...full,
    } as unknown as GistSyncSource;
    const { http, calls } = server(() => reply({ id: "abc123", public: false }, 201));
    expect((await pushToPrivateGist(http, build(state), { token })).ok).toBe(true);
    expect(calls[0].body).not.toContain(BODY.slice(0, 20));
    expect(calls[0].body).not.toMatch(/jane|OPENAI|openai\.com|llm|oauth|localBridge/);
    expect(calls[0].headers!.authorization).toBe(`Bearer ${token}`);
  });

  it("accepts exactly the preferences and values of the app", () => {
    for (const key of PREFERENCE_KEYS) {
      const spec = PREFERENCE_SPECS[key] as { kind: string; options?: readonly unknown[]; max?: number };
      const values = spec.kind === "choice" ? spec.options! : spec.kind === "flag" ? [true, false] : [0, spec.max];
      for (const value of values) {
        expect(build({ preferences: { [key]: value } }).preferences, `${key} ${value}`).toEqual({ [key]: value });
      }
    }
    expect(build({ preferences: { "lists.density": "x".repeat(17), "goals.newStars": 1.5, "sync.auto": true } }).preferences).toEqual({});
  });

  it("accepts every collection the app can store, and drops one with a condition it does not know", () => {
    const words = Array.from({ length: MAX_SMART_COLLECTION_VALUES }, (_, i) => `${i}-`.padEnd(MAX_SMART_COLLECTION_VALUE_LENGTH, "w"));
    const rules: Required<SmartCollectionRules> = {
      topicsAny: words,
      topicsAll: ["cli"],
      languagesIn: ["Rust"],
      languagesExclude: ["C"],
      licenseGroups: ["permissive"],
      archived: false,
      minStars: 1,
      maxStars: MAX_SMART_COLLECTION_STARS,
      pushedWithinDays: 30,
      hasNote: true,
      kept: true,
      tagsAny: ["t"],
      listsAny: ["l"],
    };
    expect(Object.keys(rules)).toEqual([...SMART_COLLECTION_CONDITIONS]);
    const stored = normalizeSmartCollection({ id: "all", name: "🦀".repeat(MAX_SMART_COLLECTION_NAME), rules })!;
    expect(build({ smartCollections: [stored] }).smartCollections).toEqual([stored]);
    for (const broken of [{ ...rules, fromLater: 1 }, { ...rules, minStars: "1" }, { ...rules, tagsAny: [1] }, {}]) {
      expect(build({ smartCollections: [{ ...stored, rules: broken }] }).smartCollections).toEqual([]);
    }
  });

  it("drops damaged and repeated rows, and limits the queue", () => {
    const payload = build({
      readingQueue: [null, "x", item("a/a"), item("A/A", { goalNote: "again" }), item("../x"), { repo: "c/c", status: "lost", goalNote: 5 }, item("d/d", { goalNote: "字".repeat(300) })],
      smartCollections: [null, { id: "x" }, { id: "bad id", name: "n", rules: { minStars: 1 } }],
    });
    expect(payload.readingQueue!.map((row) => [row.repo, row.status])).toEqual([["a/a", "queued"], ["c/c", "queued"], ["d/d", "queued"]]);
    expect(payload.readingQueue![2].goalNote).toHaveLength(200);
    expect(payload.smartCollections).toEqual([]);
    const many = Array.from({ length: 500 }, (_, i) => item(`o/r${i}`));
    expect(build({ readingQueue: many }).readingQueue).toHaveLength(GIST_SYNC_MAX_COMPANION_ROWS);
    const rules = Array.from({ length: 500 }, (_, i) => smart(`s${i}`));
    expect(build({ smartCollections: rules }).smartCollections).toHaveLength(GIST_SYNC_MAX_COMPANION_ROWS);
  });
});

describe("three-way merge", () => {
  const base: GistSyncCompanions = {
    readingQueue: [item("a/a"), item("b/b")],
    smartCollections: [smart("s1"), smart("s2")],
    preferences: { "appearance.theme": "light", "goals.newStars": 5 },
  };

  it("takes the side that changed, in both directions", () => {
    const changed: GistSyncCompanions = {
      readingQueue: [item("a/a", { status: "done" }), item("b/b")],
      smartCollections: [smart("s1", 999), smart("s2")],
      preferences: { "appearance.theme": "dark", "goals.newStars": 5 },
    };
    // The date plays no part: only one side changed.
    expect(mergeGistCompanions(base, changed, { base })).toEqual(changed);
    expect(mergeGistCompanions(changed, base, { base })).toEqual(changed);
  });

  it("unites changes to different rows, the local order first", () => {
    const merged = mergeGistCompanions(
      { ...base, readingQueue: [item("n/here"), ...base.readingQueue!] },
      { ...base, readingQueue: [item("n/there"), ...base.readingQueue!] },
      { base },
    );
    expect(repos(merged)).toEqual(["n/here", "a/a", "b/b", "n/there"]);
  });

  it("passes a removal on, but never removes a row that was edited", () => {
    const less = { ...base, readingQueue: [item("b/b")], smartCollections: [smart("s2")] };
    expect(repos(mergeGistCompanions(less, base, { base }))).toEqual(["b/b"]);
    expect(mergeGistCompanions(base, less, { base }).smartCollections).toEqual([smart("s2")]);
    const edited = { ...base, readingQueue: [item("a/a", { goalNote: "why" }), item("b/b")] };
    expect(repos(mergeGistCompanions(edited, less, { base }))).toEqual(["a/a", "b/b"]);
    expect(repos(mergeGistCompanions(less, edited, { base }))).toEqual(["b/b", "a/a"]);
  });

  it("removes nothing without a record of the last sync", () => {
    expect(repos(mergeGistCompanions({ readingQueue: [item("a/a")] }, { readingQueue: [item("b/b")] }))).toEqual(["a/a", "b/b"]);
  });

  it("takes the gist as the backup when a whole section is gone here", () => {
    const empty = { readingQueue: [], smartCollections: [], preferences: {} };
    expect(mergeGistCompanions(empty, base, { base })).toEqual(base);
  });

  it("leaves a section alone that the other side does not know", () => {
    expect(mergeGistCompanions(base, {}, { base })).toEqual(base);
    expect(mergeGistCompanions({}, base)).toEqual(base);
    expect(mergeGistCompanions({}, {})).toEqual({});
  });

  it("keeps both research goals when both sides wrote one, with the newer stage", () => {
    const here = { readingQueue: [item("a/a", { goalNote: "from here", status: "reading", updatedAt: T2 })] };
    const there = { readingQueue: [item("A/A", { goalNote: "from there", status: "done", updatedAt: T3 })] };
    const [row] = mergeGistCompanions(here, there, { base }).readingQueue!;
    expect(row).toMatchObject({ repo: "a/a", status: "done" });
    expect(row.goalNote).toContain("from here");
    expect(row.goalNote).toContain("from there");
    // The other device comes to a text that holds both as well, and then nothing changes any more.
    const back = mergeGistCompanions(there, { readingQueue: [row] }).readingQueue![0];
    expect(back.goalNote).toBe(row.goalNote);
  });

  it("keeps the local goal when both do not fit", () => {
    const [mine, theirs] = ["m".repeat(150), "t".repeat(150)];
    const merged = mergeGistCompanions(
      { readingQueue: [item("a/a", { goalNote: mine })] },
      { readingQueue: [item("a/a", { goalNote: theirs, updatedAt: T3 })] },
    );
    expect(merged.readingQueue![0].goalNote).toBe(mine);
  });

  it("keeps the local rule and preference in a conflict, or the gist's when asked to", () => {
    const here = { smartCollections: [smart("s1", 1)], preferences: { "goals.newStars": 1 } };
    const there = { smartCollections: [smart("s1", 2)], preferences: { "goals.newStars": 2 } };
    expect(mergeGistCompanions(here, there, { base })).toEqual(here);
    expect(mergeGistCompanions(here, there, { base, prefer: "gist" })).toEqual(there);
  });

  it("prefers the gist without dropping what only this device has", () => {
    const here = {
      readingQueue: [item("a/a", { goalNote: "unsaved", status: "reading", updatedAt: T3 }), item("n/new")],
      preferences: { "appearance.theme": "dark" as const, "lists.density": "compact" as const },
    };
    const merged = mergeGistCompanions(here, base, { base, prefer: "gist" });
    expect(merged.readingQueue).toEqual([
      // An empty goal in the gist does not erase the one written here.
      item("a/a", { goalNote: "unsaved" }),
      item("n/new"),
      item("b/b"),
    ]);
    expect(merged.preferences).toEqual({ "appearance.theme": "light", "goals.newStars": 5, "lists.density": "compact" });
  });

  it("is part of the whole merge, and merging again changes nothing", () => {
    const local = build({ readingQueue: [item("a/a")], smartCollections: [smart("s1")] });
    const remote = build({ readingQueue: [item("b/b")], preferences: { "goals.newStars": 3 } });
    const { payload } = mergeGistSyncPayload(local, remote);
    expect(repos(payload)).toEqual(["a/a", "b/b"]);
    expect(payload.smartCollections).toEqual([smart("s1")]);
    expect(payload.preferences).toEqual({ "goals.newStars": 3 });
    expect(mergeGistSyncPayload(payload, remote).payload).toEqual(payload);
    expect(mergeGistSyncPayload(build({}), build({})).payload).not.toHaveProperty("readingQueue");
  });
});

describe("joinGistNotes", () => {
  it.each([
    ["mine", "theirs", "mine\n\n---\n\ntheirs"],
    ["mine", "", "mine"],
    ["", "theirs", "theirs"],
    ["same", " same ", "same"],
    ["a longer same text", "same", "a longer same text"],
    ["same", "a longer same text", "a longer same text"],
  ])("joins %j and %j", (a, b, expected) => {
    expect(joinGistNotes(a, b)).toBe(expected);
    const joined = joinGistNotes(a, b);
    expect(joinGistNotes(joined, b)).toBe(joined);
    expect(joinGistNotes(b, joined)).toBe(joined);
  });
});

describe("address of the gist API", () => {
  it("is fixed and accepts nothing but gists", () => {
    expect(GIST_SYNC_API_URL).toBe("https://api.github.com/gists");
    expect(isGistApiUrl(GIST_SYNC_API_URL)).toBe(true);
    expect(isGistApiUrl(`${GIST_SYNC_API_URL}/aa5a315d61ae9438b18d`)).toBe(true);
    for (const url of [
      "http://api.github.com/gists",
      "https://api.github.com:444/gists",
      "https://api.github.com.evil.example/gists",
      "https://evil.example/https://api.github.com/gists",
      "https://me@api.github.com/gists",
      "https://api.github.com/gists?public=true",
      "https://api.github.com/gists/abc123/comments",
      "https://api.github.com/gists/../user",
      "https://api.github.com/gists/%2e%2e",
      "https://api.github.com/gists/public/",
      "https://api.github.com/user",
      "https://api.github.com/gists\n",
      "http://169.254.169.254/latest/meta-data",
      "http://127.0.0.1:11434/gists",
      "file:///etc/passwd",
      "",
    ]) {
      expect(isGistApiUrl(url), url).toBe(false);
    }
  });

  it("cannot be changed by an option", async () => {
    const evil = { gistId: "abc123", token: `ghp_${BODY}`, baseUrl: "https://evil.example", apiUrl: "https://evil.example" };
    const { http, calls } = server(() => reply({ id: "abc123", public: false, files: {} }));
    await pushToPrivateGist(http, build({}), evil);
    await pushToPrivateGist(http, build({}), { ...evil, gistId: undefined });
    await pullFromPrivateGist(http, evil);
    expect(calls).toHaveLength(4);
    expect(calls.every((call) => isGistApiUrl(call.url))).toBe(true);
  });
});

describe("public gists", () => {
  const payload = build({ readingQueue: [item("a/a", { goalNote: "private thought" })] });

  it.each([
    ["public", true],
    ["of unknown visibility", undefined],
    ["public in a strange way", "false"],
  ])("writes nothing to a gist that is %s", async (_name, value) => {
    const { http, calls } = server(() => reply({ id: "abc123", public: value, files: {} }));
    const result = await pushToPrivateGist(http, payload, { gistId: "abc123", token: "t" });
    expect(result).toMatchObject({ ok: false, error: { code: CODES.publicGist } });
    expect(calls.map((call) => call.method)).toEqual(["GET"]);
    expect(JSON.stringify(calls)).not.toContain("private thought");
    expect(await pullFromPrivateGist(http, { gistId: "abc123" })).toMatchObject({ ok: false, error: { code: CODES.publicGist } });
  });

  it("writes to a private one after the check, and always asks for a private one", async () => {
    const { http, calls } = server(() => reply({ id: "abc123", public: false }));
    expect((await pushToPrivateGist(http, payload, { gistId: "abc123" })).ok).toBe(true);
    expect((await pushToPrivateGist(http, payload)).ok).toBe(true);
    expect(calls.map((call) => call.method)).toEqual(["GET", "PATCH", "POST"]);
    for (const call of calls.slice(1)) {
      const body = JSON.parse(call.body!) as { public: unknown; files: object };
      expect(body.public).toBe(false);
      expect(Object.keys(body.files)).toEqual([GIST_SYNC_FILENAME]);
    }
  });

  it("does not write when the check fails", async () => {
    const { http, calls } = server(() => reply({}, 404));
    expect(await pushToPrivateGist(http, payload, { gistId: "abc123" })).toMatchObject({ error: { code: CODES.notFound } });
    expect(calls).toHaveLength(1);
  });
});

describe("parseGistReference", () => {
  const ID = "aa5a315d61ae9438b18d";
  it.each([
    ID,
    `  ${ID}\n`,
    `https://gist.github.com/${ID}`,
    `https://gist.github.com/octocat/${ID}`,
    `https://gist.github.com/octocat/${ID}/`,
    `https://gist.github.com/octocat/${ID}.git`,
    `https://gist.github.com/${ID}.git`,
    `https://gist.github.com/octocat/${ID}/0123456789abcdef0123456789abcdef01234567`,
    `https://gist.github.com/octocat/${ID}#file-asterism-sync-v1-json`,
    `https://gist.github.com/octocat/${ID}?permalink_comment_id=1`,
    `gist.github.com/octocat/${ID}`,
    `https://api.github.com/gists/${ID}`,
  ])("finds the id in %j", (input) => {
    expect(parseGistReference(input)).toBe(ID);
  });

  it.each([
    "",
    "   ",
    "abc",
    "a".repeat(65),
    "../user",
    `${ID}/../../user`,
    "https://gist.github.com/",
    "https://gist.github.com/octocat",
    `http://gist.github.com/octocat/${ID}`,
    `https://gist.github.com:444/octocat/${ID}`,
    `https://me:pw@gist.github.com/octocat/${ID}`,
    `https://gist.github.com.evil.example/octocat/${ID}`,
    `https://evil.example/${ID}`,
    `https://github.com/octocat/${ID}`,
    `https://api.github.com/users/${ID}`,
    `javascript:alert("${ID}")`,
  ])("refuses %j", (input) => {
    expect(parseGistReference(input)).toBeNull();
  });
});
