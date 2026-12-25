import { describe, expect, it, vi } from "vitest";
import {
  GIST_SYNC_ERROR_CODES as CODES,
  GIST_SYNC_FILENAME,
  GIST_SYNC_MAX_REMOTE_BYTES,
  GIST_SYNC_MAX_TOMBSTONES,
  buildGistSyncPayload,
  containsSecret,
  mergeGistSyncPayload,
  pullFromPrivateGist,
  pushToPrivateGist,
  redactSecrets,
  scanForSecrets,
  validateGistSyncPayload,
  type GistSyncHttpPort,
  type GistSyncPayload,
  type GistSyncSource,
} from "../src/gistSync.ts";
import type { HttpResponse } from "../src/ports.ts";
import { expectFastest, expectWithin, expectWithinAsync, timeOnce } from "./timing.ts";

const T0 = "1970-01-01T00:00:00.000Z";
const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-02-01T00:00:00.000Z";
const T3 = "2026-03-01T00:00:00.000Z";
const T4 = "2026-04-01T00:00:00.000Z";

const build = (state: GistSyncSource, now = T3) => buildGistSyncPayload(state, { now });
const wire = (payload: GistSyncPayload) => JSON.parse(JSON.stringify(payload)) as GistSyncPayload;
const decision = (repo: string, extra: object = {}) => ({
  [repo]: { repo, decision: "keep", decidedAt: T1, note: "", tags: [], ...extra },
});

/** Both devices pull what the other one uploaded. */
function exchange(a: GistSyncPayload, b: GistSyncPayload) {
  return [mergeGistSyncPayload(a, wire(b)).payload, mergeGistSyncPayload(b, wire(a)).payload] as const;
}

function reply(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse {
  return { status, headers, text: typeof body === "string" ? body : JSON.stringify(body) };
}

function server(...responses: unknown[]) {
  const calls: Array<Parameters<GistSyncHttpPort["request"]>[0]> = [];
  const http: GistSyncHttpPort = {
    async request(req) {
      calls.push(req);
      return responses[Math.min(calls.length, responses.length) - 1] as HttpResponse;
    },
  };
  return { http, calls };
}

const gistWith = (content: unknown, extra: object = {}) =>
  reply(200, {
    public: false,
    files: {
      [GIST_SYNC_FILENAME]: {
        content: typeof content === "string" ? content : JSON.stringify(content),
        ...extra,
      },
    },
  });
const pull = (http: GistSyncHttpPort) => pullFromPrivateGist(http, { gistId: "abc123" });

// Assembled at run time, so that no scanner takes this file for a leak.
const BODY = "aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5";
const TOKENS: Record<string, string> = {
  "classic GitHub token": `ghp_${BODY}`,
  "GitHub app token": `ghs_${BODY}`,
  "fine-grained GitHub token": `github_pat_${BODY}_${BODY}`,
  "OpenAI project key": `sk-proj-${BODY}`,
  "Anthropic key": `sk-ant-api03-${BODY}`,
  "OpenRouter key": `sk-or-v1-${BODY}`,
  "Hugging Face token": `hf_${BODY}`,
  "Groq key": `gsk_${BODY}`,
  "xAI key": `xai-${BODY}`,
  "Stripe key": `sk_live_${BODY}`,
  "Google key": `AIza${BODY}`,
  "JSON Web Token": `eyJ${BODY}.${BODY}.${BODY}`,
};

describe("zero-secret payload", () => {
  it.each(Object.entries(TOKENS))("redacts a %s in every text field", (_name, token) => {
    const text = `before ${token} after`;
    const payload = build({
      config: { tastemakers: [{ login: "alice", note: text }] },
      decisions: decision("a/b", { note: text, tags: [token, "safe"], reasonCode: token }),
      decisionAnnotations: { "c/d": { note: text, tags: [token] } },
      tasteMemory: {
        summary: text,
        preferences: [{ id: "p", label: text, keywords: [token], origin: token }],
      },
      collections: [{ id: "c", name: text, repos: ["a/b"] }],
      usageStatus: [{ repo: "a/b", status: token }],
      smartLists: [{ id: "s", name: text, query: token }],
      savedViews: [{ id: "v", name: text, query: text, icon: token }],
    });
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain(token);
    expect(serialized).not.toContain(BODY.slice(-10));
    expect(payload.decisions[0].note).toBe("before [redacted-secret] after");
    expect(payload.decisions[0].tags).toContain("safe");
    expect(scanForSecrets(payload)).toEqual([]);
  });

  it.each([
    ["U+061C", "\u061c"],
    ["U+200B", "\u200b"],
    ["U+200D", "\u200d"],
    ["U+2060", "\u2060"],
    ["U+FEFF", "\ufeff"],
    ["U+00AD", "\u00ad"],
    ["U+202E", "\u202e"],
    ["U+3164", "\u3164"],
    ["U+FE0F", "\ufe0f"],
    ["U+E0041", "\u{e0041}"],
    ["U+0336", "\u0336"],
    ["U+0000", "\u0000"],
    ["a lone surrogate", "\ud800"],
  ])("finds a token split by %s", (_name, char) => {
    for (const token of [TOKENS["classic GitHub token"], TOKENS["OpenAI project key"]]) {
      for (const split of [
        Array.from(token).join(char),
        token.slice(0, 2) + char + token.slice(2),
        token.slice(0, 12) + char + token.slice(12),
      ]) {
        const { note } = build({ decisions: decision("a/b", { note: `x ${split} y` }) }).decisions[0];
        expect(note).toBe("x [redacted-secret] y");
        expect(scanForSecrets({ note: split })).toEqual(["$.note"]);
        expect(containsSecret(split)).toBe(true);
      }
    }
  });

  it("finds a token written in full-width letters", () => {
    const wide = Array.from(TOKENS["classic GitHub token"], (c) =>
      String.fromCharCode(c.charCodeAt(0) + 0xfee0),
    ).join("");
    expect(redactSecrets(`會議 ${wide}。`)).toEqual({ text: "會議 [redacted-secret]。", redactions: 1 });
  });

  it("keeps emoji, joiners and combining marks around a redaction, and everywhere else", () => {
    const text = "👩‍💻 नमस्ते ❤️ cafe\u0301";
    const { note } = build({
      decisions: decision("a/b", { note: `${text} ${TOKENS["Groq key"]} ${text}` }),
    }).decisions[0];
    expect(note).toBe(`${text} [redacted-secret] ${text}`);
    expect(build({ decisions: decision("a/b", { note: text }) }).decisions[0].note).toBe(text);
  });

  it.each([
    "Authorization: Bearer abcdef1234567890",
    "bearer abcdef1234567890",
    "Authorization: token 0123456789abcdef0123",
    '{"apiKey":"zz-custom-9988776655"}',
    "OPENAI_API_KEY=custom9988776655",
    "ＡＰＩ＿ＫＥＹ＝custom9988776655",
    "api\u200bKey: custom9988776655",
    "github_token = custom9988776655",
    "client_secret: 'custom9988776655'",
    "password: customhorsebattery",
    "密碼：custom9988776655",
    "https://user:custom9988776655@example.com/x",
  ])("redacts the labelled secret in %j", (text) => {
    const serialized = JSON.stringify(build({ decisions: decision("a/b", { note: `use ${text}` }) }));
    expect(serialized).not.toMatch(/custom|abcdef1234567890|0123456789abcdef/);
    expect(serialized).toContain("[redacted-secret]");
  });

  it.each([
    ["C:\\Users\\Jane Doe\\keys\\config.json", /Jane|Doe|config/],
    ["C:/Users/jane/keys.txt", /jane|keys/],
    ["file:///C:/Users/jane/keys.txt", /jane|keys/],
    ["\\\\nas\\jane\\keys.txt", /nas|jane|keys/],
    ["/Users/jane/keys.txt", /jane|keys/],
    ["/home/jane/keys.txt", /jane|keys/],
    ["/mnt/c/Users/jane/keys.txt", /jane|keys/],
    ["~/.ssh/id_rsa", /ssh|id_rsa/],
  ])("redacts the local path %s", (path, leak) => {
    const { note } = build({ decisions: decision("a/b", { note: `see ${path} now` }) }).decisions[0];
    expect(note).not.toMatch(leak);
    expect(note).toBe("see [redacted-path] now");
  });

  it.each([
    "tokenizer: fast and small",
    "token: optional",
    "needs an API key; read the secret: it is slow",
    "sk-learn-extension-toolkit",
    "fixed in 3f786850e387550fdab836ed7e6dc881de23001b",
    "https://example.com/home/page and https://medium.com/@user/post",
    "language:rust stars:>=1000 -is:archived",
    "24/7, and/or, ~50% faster, C: drive",
  ])("leaves the ordinary text %j alone", (note) => {
    expect(build({ decisions: decision("a/b", { note }) }).decisions[0].note).toBe(note);
  });

  it("does not skip a short token or a path without other punctuation", () => {
    // The shortest text each group of patterns can match; guards the cheap test that runs first.
    const shortest = [
      `xoxb-${"a1".repeat(5)}`,
      `xapp-${"a1".repeat(5)}`,
      `AKIA${"A1".repeat(6)}`,
      `ASIA${"A1".repeat(6)}`,
      `sk_live_${"a1".repeat(5)}`,
      `hf_${"a1".repeat(8)}`,
      `sk-${"a1".repeat(8)}`,
      `ghp_${"a1".repeat(8)}`,
      "-----BEGIN PRIVATE KEY-----",
      "bearer a1a1a1a1",
      "/home/x",
      "~/x",
    ];
    for (const text of shortest) expect(scanForSecrets([text]), text).toEqual(["$[0]"]);
  });

  it("does not pass an unparseable date through", () => {
    const leak = "D:\\private\\customer.txt";
    const payload = build({
      config: { tastemakers: [{ login: "alice", addedAt: leak }] },
      decisions: decision("a/b", { decidedAt: leak }),
      tasteMemory: { updatedAt: leak },
      collections: [{ id: "c", updatedAt: leak }],
    });
    expect(JSON.stringify(payload)).not.toContain("customer");
    expect(payload.decisions[0].decidedAt).toBe(T0);
  });

  it("drops private settings and unknown fields on every level", () => {
    const secret = "opaque-value-without-known-format";
    const state = {
      llm: { apiKey: secret, apiKeyEnv: secret },
      headers: { Authorization: secret },
      config: { token: secret, tastemakers: [{ login: "alice", token: secret }] },
      decisions: decision("a/b", { actionId: secret, reason: secret, apiKey: secret }),
      savedViews: [{ id: "v", name: "n", query: "q", token: secret }],
      starHistory: { "a/b": [{ d: "2026-01-01", s: 1, token: secret }] },
      syncQueue: { items: [secret] },
    };
    expect(JSON.stringify(build(state as GistSyncSource))).not.toContain(secret);
  });

  it("drops a row whose identifier is a secret instead of merging redacted rows", () => {
    const token = TOKENS["classic GitHub token"];
    const payload = build({
      decisions: { ...decision(`owner/${token}`), ...decision("a/b") },
      collections: [{ id: token, name: "x" }],
      savedViews: [{ id: token, name: "x", query: "q" }],
    });
    expect(payload.decisions.map((d) => d.repo)).toEqual(["a/b"]);
    expect(payload.collections).toEqual([]);
    expect(payload.savedViews).toEqual([]);
  });

  it("scans keys, survives cycles and never reports a value", () => {
    const token = TOKENS["classic GitHub token"];
    const cyclic: Record<string, unknown> = { [token]: 1, apiKeyEnv: "x", ok: ["fine"] };
    cyclic.self = cyclic;
    const hits = scanForSecrets(cyclic);
    expect(hits).toEqual(["$.[redacted-secret]", "$.apiKeyEnv"]);
  });

  it("never builds a payload that its own upload guard refuses", () => {
    const parts = [...Object.values(TOKENS), "token: ", "password=", "Bearer ", "C:\\Users\\", "://", "@", '"', " ", "\u200b", "[redacted-secret]", "sk-", "/home/"];
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 2000; i++) {
      const note = Array.from({ length: 1 + next(8) }, () => parts[next(parts.length)]).join("");
      const payload = build({ decisions: decision("a/b", { note }) });
      expect(scanForSecrets(payload), JSON.stringify(note)).toEqual([]);
    }
  });
});

describe("two devices edited offline", () => {
  it("keeps notes and tags written on different repositories", () => {
    const a = build({ decisions: { ...decision("a/a", { note: "from A", tags: ["x"] }), ...decision("s/s") } });
    const b = build({ decisions: { ...decision("b/b", { note: "from B", tags: ["y"] }), ...decision("s/s") } });
    const [onA, onB] = exchange(a, b);
    expect(onA.decisions).toEqual(onB.decisions);
    expect(onA.decisions.map((d) => [d.repo, d.note, d.tags])).toEqual([
      ["a/a", "from A", ["x"]],
      ["b/b", "from B", ["y"]],
      ["s/s", "", []],
    ]);
  });

  it("lets the newer note win on both devices and unites the tags", () => {
    const a = build({ decisions: decision("s/s", { note: "old", tags: ["x"], decidedAt: T1 }) });
    const b = build({ decisions: decision("s/s", { note: "new", tags: ["y"], decidedAt: T2 }) });
    for (const { decisions } of exchange(a, b)) {
      expect(decisions).toMatchObject([{ note: "new", tags: ["x", "y"], decidedAt: T2 }]);
    }
  });

  it("does not attach the skip reason of the older decision to a newer keep", () => {
    const a = build({ decisions: decision("s/s", { decision: "skip", reasonCode: "heavy" }) });
    const b = build({ decisions: decision("s/s", { decidedAt: T2 }) });
    for (const { decisions } of exchange(a, b)) {
      expect(decisions[0]).toMatchObject({ status: "keep", reasonCode: "" });
    }
  });

  it("matches repositories and people ignoring case", () => {
    const a = build({
      config: { tastemakers: [{ login: "Alice", note: "n", addedAt: T1 }] },
      decisions: decision("Own/Repo", { note: "mine" }),
      decisionAnnotations: { "C/C": { note: "c" } },
    });
    const b = build({
      config: { tastemakers: [{ login: "alice", addedAt: T1 }] },
      decisions: decision("own/repo", { tags: ["t"], decidedAt: T2 }),
      decisionAnnotations: { "c/c": { tags: ["u"] } },
    });
    const { payload, diff } = mergeGistSyncPayload(a, wire(b));
    expect(payload.decisions).toMatchObject([{ repo: "Own/Repo", note: "mine", tags: ["t"] }]);
    expect(payload.decisionAnnotations).toEqual([{ repo: "C/C", note: "c", tags: ["u"] }]);
    expect(payload.tastemakers.map((t) => t.login)).toEqual(["Alice"]);
    expect(diff).toMatchObject({ addedDecisions: 0, addedAnnotations: 0, addedTastemakers: 0 });
  });

  it("never replaces a local annotation, which has no date", () => {
    const a = build({ decisionAnnotations: { "a/a": { note: "A" }, "b/b": {} } });
    const b = build({ decisionAnnotations: { "a/a": { note: "B" }, "b/b": { note: "only B" } } });
    const [onA, onB] = exchange(a, b);
    expect(onA.decisionAnnotations.map((x) => x.note)).toEqual(["A", "only B"]);
    expect(onB.decisionAnnotations.map((x) => x.note)).toEqual(["B", "only B"]);
  });

  it("reads collections in the shape of the app state and unites their repositories", () => {
    const list = (repoFullNames: string[], at: string) => ({
      starCollections: [{ id: "c", name: `at ${at}`, createdAt: at, repoFullNames }],
    });
    const [onA, onB] = exchange(build(list(["a/a", "S/s"], T1)), build(list(["b/b", "s/S"], T2)));
    expect(onA.collections).toEqual([
      { id: "c", name: `at ${T2}`, repos: ["S/s", "a/a", "b/b"], updatedAt: T2 },
    ]);
    expect(onB.collections[0].repos.map((r) => r.toLowerCase()).sort()).toEqual(["a/a", "b/b", "s/s"]);
  });

  const view = (id: string, name: string, query: string, at = T1, extra: object = {}) => ({
    id,
    name,
    query,
    createdAt: T1,
    updatedAt: at,
    ...extra,
  });

  it("keeps saved views of both devices and the newer edit of a shared one", () => {
    const a = build({ savedViews: [view("a", "A", "lang:go"), view("s", "S", "old")] });
    const b = build({ savedViews: [view("b", "B", "lang:c"), view("s", "S", "new", T2, { pinned: true, icon: "🔥" })] });
    const [onA, onB] = exchange(a, b);
    const byId = (p: GistSyncPayload) => [...p.savedViews!].sort((x, y) => (x.id < y.id ? -1 : 1));
    expect(byId(onA)).toEqual(byId(onB));
    expect(byId(onA).map((v) => v.id)).toEqual(["a", "b", "s"]);
    expect(byId(onA)[2]).toMatchObject({ query: "new", pinned: true, icon: "🔥" });
    expect(mergeGistSyncPayload(a, wire(b)).diff.addedSavedViews).toBe(1);
  });

  it("numbers a different view with the same name, joins an equal one, and is stable", () => {
    const a = build({ savedViews: [view("a1", "Rust", "lang:rust"), view("a2", "Go", "lang:go")] });
    const b = build({ savedViews: [view("b1", "rust", "topic:rust"), view("b2", "go", "lang:go")] });
    const once = mergeGistSyncPayload(a, wire(b)).payload;
    expect(once.savedViews!.map((v) => [v.id, v.name])).toEqual([
      ["a1", "Rust"],
      ["a2", "Go"],
      ["b1", "rust (2)"],
    ]);
    expect(mergeGistSyncPayload(once, wire(b)).payload.savedViews).toEqual(once.savedViews);
  });

  it("keeps new assets when the other device does not know them yet", () => {
    const old = build({});
    expect(old).not.toHaveProperty("savedViews");
    const current = build({
      savedViews: [view("a", "A", "q")],
      starHistory: { "a/a": [{ d: "2026-01-01", s: 5 }] },
      removedSavedViews: [{ id: "x", removedAt: T1 }],
    });
    for (const merged of exchange(old, current)) {
      expect(merged.savedViews).toHaveLength(1);
      expect(merged.starHistory).toHaveLength(1);
      expect(merged.removedSavedViews).toHaveLength(1);
    }
    expect(mergeGistSyncPayload(old, old).payload).not.toHaveProperty("savedViews");
  });

  it("carries removals of collections and views, but keeps a later edit", () => {
    const a = build({
      collections: [],
      savedViews: [],
      removedCollections: [{ id: "gone", removedAt: T2 }, { id: "edited", removedAt: T2 }],
      removedSavedViews: [{ id: "v", removedAt: T2 }],
    });
    const b = build({
      collections: [
        { id: "gone", name: "g", updatedAt: T1 },
        { id: "edited", name: "e", updatedAt: T3 },
      ],
      savedViews: [view("v", "V", "q", T1)],
    });
    for (const merged of exchange(a, b)) {
      expect(merged.collections.map((c) => c.id)).toEqual(["edited"]);
      expect(merged.savedViews).toEqual([]);
      expect(merged.removedCollections).toHaveLength(2);
    }
  });

  it("carries tastemaker tombstones from the state and honours a later return", () => {
    const a = build({ removedTastemakers: [{ login: "Gone", removedAt: T2 }, { login: "back", removedAt: T2 }] });
    const b = build({
      config: { tastemakers: [{ login: "gone", addedAt: T1 }, { login: "back", addedAt: T3 }] },
    });
    for (const merged of exchange(a, b)) {
      expect(merged.tastemakers.map((t) => t.login)).toEqual(["back"]);
    }
    expect(mergeGistSyncPayload(a, wire(b)).diff.addedTastemakers).toBe(1);
  });

  it("treats an exclusion as a removal unless the person was added after it", () => {
    const a = build({ config: { excludedTastemakers: ["gone", "back"] } }, T2);
    const b = build(
      { config: { tastemakers: [{ login: "Gone" }, { login: "Back", addedAt: T3 }, { login: "new" }] } },
      T4,
    );
    for (const merged of exchange(a, b)) {
      expect(merged.tastemakers.map((t) => t.login)).toEqual(["Back", "new"]);
      expect(merged.excludedTastemakers).toEqual(["gone"]);
    }
  });

  it("does not let an undated old row win because it was uploaded later", () => {
    const dated = build({ config: { tastemakers: [{ login: "a", note: "edited", addedAt: T1 }] } }, T1);
    const undated = build({ config: { tastemakers: [{ login: "a", note: "stale" }] } }, T4);
    for (const merged of exchange(dated, undated)) expect(merged.tastemakers[0].note).toBe("edited");
  });

  it("gives an empty new device the taste memory of the old one", () => {
    const old = build({ tasteMemory: { summary: "likes rust", preferences: [], updatedAt: T1 } }, T1);
    for (const merged of exchange(old, build({}, T4))) {
      expect(merged.tasteMemory).toMatchObject({ summary: "likes rust", updatedAt: T1 });
    }
  });

  it("lets only the newer taste memory switch a preference", () => {
    const memory = (enabled: boolean, updatedAt: string, keyword: string) =>
      build({
        tasteMemory: {
          updatedAt,
          preferences: [{ id: "p", label: `at ${updatedAt}`, kind: "prefer", keywords: [keyword], enabled }],
        },
      });
    for (const merged of exchange(memory(true, T2, "a"), memory(false, T1, "b"))) {
      expect(merged.tasteMemory.preferences).toMatchObject([
        { enabled: true, label: `at ${T2}`, keywords: ["a", "b"] },
      ]);
    }
  });

  it("keeps every preference without an id", () => {
    const prefs = (...labels: string[]) =>
      build({ tasteMemory: { preferences: labels.map((label) => ({ label })) } });
    const { payload } = mergeGistSyncPayload(prefs("a", "b"), wire(prefs("B", "c")));
    expect(payload.tasteMemory.preferences.map((p) => p.label)).toEqual(["a", "b", "c"]);
  });

  it("unites star history by day with the same result on both devices", () => {
    const a = build({ starHistory: { "A/a": [{ d: "2026-01-01", s: 1 }, { d: "2026-01-03", s: 7 }] } });
    const b = build({ starHistory: { "a/a": [{ d: "2026-01-02", s: 4 }, { d: "2026-01-03", s: 9 }], "b/b": [{ d: "2026-01-01", s: 2 }] } });
    const [onA, onB] = exchange(a, b);
    expect(onA.starHistory).toEqual(onB.starHistory);
    expect(onA.starHistory).toEqual([
      { repo: "a/a", points: [{ d: "2026-01-01", s: 1 }, { d: "2026-01-02", s: 4 }, { d: "2026-01-03", s: 9 }] },
      { repo: "b/b", points: [{ d: "2026-01-01", s: 2 }] },
    ]);
  });

  it("changes nothing when the same data is merged again, and does not modify its input", () => {
    const a = build({ decisions: decision("a/a", { note: "A" }), savedViews: [view("a", "A", "q")] });
    const b = build({ decisions: decision("b/b", { note: "B" }), collections: [{ id: "c", name: "C", repos: ["b/b"] }] });
    const before = JSON.stringify([a, b]);
    const once = mergeGistSyncPayload(a, b).payload;
    const again = mergeGistSyncPayload(once, wire(once));
    expect(again.payload).toEqual(once);
    expect(Object.values(again.diff).every((n) => n === 0)).toBe(true);
    expect(JSON.stringify([a, b])).toBe(before);
  });
});

describe("hostile remote gist", () => {
  const valid = () => wire(build({ decisions: decision("a/b", { note: "ok" }) })) as unknown as Record<string, unknown>;

  it("drops prototype keys and unknown fields", async () => {
    const json = JSON.stringify({
      ...valid(),
      extra: 1,
      collections: ["__proto__", "constructor", "prototype", "ok"].map((id) => ({ id, name: id })),
      savedViews: [{ id: "__proto__", name: "n", query: "q" }],
      starHistory: [{ repo: "__proto__", points: [{ d: "2026-01-01", s: 1 }] }],
      excludedTastemakers: ["__proto__"],
      decisionAnnotations: [{ repo: "__proto__", note: "x" }, { repo: "../..", note: "x" }],
    }).replace("{", '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},');
    const { ok, payload } = await pull(server(gistWith(json)).http);
    expect(ok).toBe(true);
    expect(JSON.stringify(payload)).not.toMatch(/__proto__|constructor|prototype|polluted|extra/);
    expect(payload!.collections.map((c) => c.id)).toEqual(["ok"]);
    const merged = mergeGistSyncPayload(build({}), payload!).payload;
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
  });

  it("isolates malformed rows, so that the merge cannot throw", () => {
    const junk = [null, 5, "x", [], {}, { id: 1, repo: 2, login: 3 }];
    const { ok, payload } = validateGistSyncPayload({
      ...valid(),
      tastemakers: [...junk, { login: "alice", note: { a: 1 }, weight: "9" }],
      removedTastemakers: junk,
      excludedTastemakers: { length: 3 },
      decisionAnnotations: junk,
      tasteMemory: { summary: 5, preferences: junk },
      collections: [...junk, { id: "c", repos: junk }],
      usageStatus: "x",
      smartLists: junk,
      savedViews: junk,
      starHistory: junk,
      removedCollections: junk,
    });
    expect(ok).toBe(true);
    const merged = mergeGistSyncPayload(build({}), payload!).payload;
    expect(merged.tastemakers).toEqual([{ login: "alice", weight: 0, note: "", addedAt: T0 }]);
    expect(merged.collections).toEqual([{ id: "c", name: "", repos: [], updatedAt: T0 }]);
    expect(merged.decisions).toHaveLength(1);
  });

  it("replaces NaN, Infinity and out-of-range numbers", () => {
    const weights = [NaN, Infinity, -5, 1e300];
    const json = JSON.stringify({ ...valid(), tastemakers: weights.map((weight, i) => ({ login: `u${i}`, weight })) })
      .replace('"weight":null', '"weight":1e999');
    const { payload } = validateGistSyncPayload(JSON.parse(json));
    expect(payload!.tastemakers.map((t) => t.weight)).toEqual([0, 0, 0, 1000]);
  });

  it("does not believe dates from the future", () => {
    const forged = { ...valid(), decisions: [{ repo: "a/b", status: "skip", decidedAt: "9999-01-01T00:00:00Z", note: "forged" }] };
    const local = build({ decisions: decision("a/b", { decidedAt: T4, note: "mine" }) });
    const { payload } = validateGistSyncPayload(forged);
    expect(payload!.decisions[0].decidedAt).toBe(T3);
    expect(mergeGistSyncPayload(local, payload!).payload.decisions[0]).toMatchObject({ note: "mine", status: "keep" });
    const both = validateGistSyncPayload({ ...forged, updatedAt: "9999-01-01T00:00:00Z" });
    expect(both.payload!.decisions[0].decidedAt).toBe(T0);
  });

  it.each([0, -1, 2, 99, NaN, Infinity, "1", null, undefined, { valueOf: () => 1 }])(
    "refuses schema version %s",
    (schemaVersion) => {
      expect(validateGistSyncPayload({ ...valid(), schemaVersion })).toEqual({ ok: false, error: "unsupported_schema" });
    },
  );

  it("tells the user to update when the gist comes from a newer version", async () => {
    const newer = await pull(server(gistWith({ ...valid(), schemaVersion: 2 })).http);
    expect(newer).toMatchObject({ ok: false, error: { code: CODES.invalidPayload } });
    expect(newer.error!.message).toContain("newer version");
  });

  it.each([null, 1, "x", [], [valid()]])("refuses %j as a payload", (raw) => {
    expect(validateGistSyncPayload(raw)).toEqual({ ok: false, error: "not_object" });
  });

  it.each([[[]], [null], ["x"]])("refuses %j as taste memory", (tasteMemory) => {
    expect(validateGistSyncPayload({ ...valid(), tasteMemory }).error).toBe("invalid_taste_memory");
  });

  it.each([
    ["an empty gist", reply(200, { public: false, files: {} })],
    ["files: null", reply(200, { public: false, files: null })],
    ["files as a list", reply(200, { public: false, files: [] })],
    ["another file name", reply(200, { public: false, files: { "notes.txt": { content: "{}" } } })],
    ["a null file", reply(200, { public: false, files: { [GIST_SYNC_FILENAME]: null } })],
    ["a file without content", reply(200, { public: false, files: { [GIST_SYNC_FILENAME]: {} } })],
    ["a null response", reply(200, "null")],
    ["an empty body", reply(200, "")],
    ["an HTML page", reply(200, "<html></html>")],
    ["a cut-off response", reply(200, '{"files":{"asterism')],
    ["empty content", gistWith("")],
    ["cut-off content", gistWith('{"schemaVersion":1,"decisions":[')],
    ["null content", gistWith("null")],
  ])("reports %s as an invalid payload", async (_name, response) => {
    const result = await pull(server(response).http);
    expect(result).toMatchObject({ ok: false, error: { code: CODES.invalidPayload, status: 200 } });
    expect(result.error!.message).toBeTruthy();
    expect(result.payload).toBeUndefined();
  });

  it("measures the size in bytes, and refuses a large response before parsing it", async () => {
    const wide = "字".repeat(Math.ceil(GIST_SYNC_MAX_REMOTE_BYTES / 3) + 1);
    expect(wide.length).toBeLessThan(GIST_SYNC_MAX_REMOTE_BYTES);
    const result = await pull(server(gistWith(JSON.stringify(wide))).http);
    expect(result.error!.message).toContain("exceeds");
    const parse = vi.spyOn(JSON, "parse");
    try {
      const huge = await pull(server(reply(200, " ".repeat(4 * GIST_SYNC_MAX_REMOTE_BYTES + 1))).http);
      expect(huge.error!.message).toContain("exceeds");
      expect(parse).not.toHaveBeenCalled();
    } finally {
      parse.mockRestore();
    }
  });

  it("accepts a byte order mark", async () => {
    expect((await pull(server(gistWith(`\ufeff${JSON.stringify(valid())}`)).http)).ok).toBe(true);
  });

  it("downloads a file over 1 MB from GitHub's raw host, without the token", async () => {
    const raw_url = `https://gist.githubusercontent.com/me/abc123/raw/1/${GIST_SYNC_FILENAME}`;
    const { http, calls } = server(
      gistWith('{"schemaVersion":1,"deci', { truncated: true, raw_url, size: 2_000_000 }),
      reply(200, valid()),
    );
    const result = await pullFromPrivateGist(http, { gistId: "abc123", token: TOKENS["classic GitHub token"] });
    expect(result.payload!.decisions).toHaveLength(1);
    expect(calls[1].url).toBe(raw_url);
    expect(JSON.stringify(calls[1])).not.toMatch(/authorization|ghp_/i);
  });

  it("follows no other download address, and reports a failed one", async () => {
    for (const raw_url of [
      undefined,
      "http://gist.githubusercontent.com/x",
      "https://gist.githubusercontent.com.evil.example/x",
      "https://gist.githubusercontent.com:444/x",
      "https://gist.githubusercontent.com@evil.example/x",
      "javascript:alert(1)",
    ]) {
      const { http, calls } = server(gistWith("{", { truncated: true, raw_url }));
      expect(await pull(http)).toMatchObject({ ok: false, error: { code: CODES.invalidPayload } });
      expect(calls).toHaveLength(1);
    }
    const good = "https://gist.githubusercontent.com/x";
    const big = server(gistWith("{", { truncated: true, raw_url: good, size: GIST_SYNC_MAX_REMOTE_BYTES + 1 }));
    expect((await pull(big.http)).error!.message).toContain("exceeds");
    expect(big.calls).toHaveLength(1);
    const broken = server(gistWith("{", { truncated: true, raw_url: good }), reply(502, "bad gateway"));
    expect((await pull(broken.http)).error).toMatchObject({ code: CODES.networkError, status: 502 });
  });

  it("refuses a public gist, whose id would be used for the next upload", async () => {
    const response = reply(200, { public: true, files: { [GIST_SYNC_FILENAME]: { content: JSON.stringify(valid()) } } });
    const result = await pull(server(response).http);
    expect(result).toMatchObject({ ok: false, error: { code: CODES.publicGist } });
    expect(result.error!.message).toContain("public");
  });
});

describe("HTTP errors", () => {
  const payload = build({ decisions: decision("a/b") });

  it.each([
    [400, "", {}, CODES.invalidPayload],
    [401, "", {}, CODES.unauthorized],
    [403, "Resource not accessible by personal access token", {}, CODES.missingScope],
    [403, "Forbidden", {}, CODES.missingScope],
    [403, "You have exceeded a secondary rate limit", {}, CODES.rateLimit],
    [403, "", { "X-RateLimit-Remaining": "0" }, CODES.rateLimit],
    [404, "Not Found", {}, CODES.notFound],
    [404, "Not Found", { "x-ratelimit-remaining": "0" }, CODES.notFound],
    [410, "", {}, CODES.notFound],
    [422, "Validation Failed", {}, CODES.invalidPayload],
    [429, "", {}, CODES.rateLimit],
    [500, "", {}, CODES.networkError],
    [503, "<html>", {}, CODES.networkError],
  ])("maps %i %j %j to a code for reading and writing", async (status, body, headers, code) => {
    const response = reply(status, body, headers);
    const expected = { ok: false, error: { code, status, message: expect.stringMatching(/\w+/) } };
    expect(await pull(server(response).http)).toEqual(expected);
    expect(await pushToPrivateGist(server(response).http, payload, { gistId: "abc123" })).toEqual(expected);
  });

  it.each([undefined, null, {}, { status: 200 }, { status: "200", text: 5 }, { status: 500, headers: null, text: null }])(
    "turns the malformed response %j into an error",
    async (response) => {
      expect(await pull(server(response).http)).toMatchObject({ ok: false, error: { code: expect.any(String) } });
      expect(await pushToPrivateGist(server(response).http, payload)).toMatchObject({ ok: false });
    },
  );

  it("does not repeat a token quoted by the HTTP stack", async () => {
    const token = TOKENS["classic GitHub token"];
    const http: GistSyncHttpPort = {
      request: () => Promise.reject(new Error(`invalid header "Authorization: Bearer ${token}"`)),
    };
    for (const result of [await pull(http), await pushToPrivateGist(http, payload, { token })]) {
      expect(result.error!.code).toBe(CODES.networkError);
      expect(result.error!.message).not.toContain(BODY);
    }
  });

  it("sends nothing for an id that would change the endpoint", async () => {
    for (const gistId of ["..", "../user", "a/b", "a?x=1", " ", "a".repeat(65)]) {
      const { http, calls } = server(reply(200, {}));
      expect(await pullFromPrivateGist(http, { gistId })).toMatchObject({ error: { code: CODES.notFound } });
      expect(await pushToPrivateGist(http, payload, { gistId })).toMatchObject({ error: { code: CODES.notFound } });
      expect(calls).toHaveLength(0);
    }
    expect((await pullFromPrivateGist(server(reply(200, [])).http, { gistId: "" })).ok).toBe(false);
  });
});

describe("upload", () => {
  const payload = () => build({ decisions: decision("a/b", { note: "fine" }) });
  const created = reply(201, { id: "abc123", public: false });

  it("uploads only known fields, compactly", async () => {
    const { http, calls } = server(created);
    const dirty = { ...payload(), cache: { note: "internal" } } as GistSyncPayload;
    expect((await pushToPrivateGist(http, dirty)).ok).toBe(true);
    const { content } = JSON.parse(calls[0].body!).files[GIST_SYNC_FILENAME];
    expect(JSON.parse(content)).toEqual(payload());
    expect(content).not.toContain("\n");
  });

  it("refuses hidden tokens, private fields and local paths added after the build", async () => {
    const notes = [Array.from(TOKENS["classic GitHub token"]).join("\u200b"), "C:\\Users\\jane\\x", "apiKey=abc12345"];
    const dirty = notes.map((note) => ({ ...payload(), decisions: [{ ...payload().decisions[0], note }] }));
    for (const bad of [...dirty, { ...payload(), apiKeyEnv: "X" } as GistSyncPayload]) {
      const { http, calls } = server(created);
      const result = await pushToPrivateGist(http, bad);
      expect(result.error!.code).toBe(CODES.secretDetected);
      expect(result.error!.message).not.toMatch(/ghp_|jane|abc12345/);
      expect(calls).toHaveLength(0);
    }
  });

  it("refuses the token in use even when its format is unknown", async () => {
    const token = "0123456789abcdef0123456789abcdef01234567";
    const { http, calls } = server(created);
    const leaky = build({ decisions: decision("a/b", { note: `${token.slice(0, 20)}\u061c${token.slice(20)}` }) });
    expect(await pushToPrivateGist(http, leaky, { token })).toMatchObject({ error: { code: CODES.secretDetected } });
    expect(calls).toHaveLength(0);
  });

  it("redacts the description", async () => {
    const { http, calls } = server(created);
    await pushToPrivateGist(http, payload(), { description: `mine ${TOKENS["Groq key"]}` });
    expect(JSON.parse(calls[0].body!).description).toBe("mine [redacted-secret]");
  });

  it("refuses what could not be downloaded again", async () => {
    const { http, calls } = server(created);
    const big = build({ decisions: decision("a/b", { note: "字".repeat(1_500_000) }) });
    expect(await pushToPrivateGist(http, big)).toMatchObject({ error: { code: CODES.invalidPayload } });
    expect(calls).toHaveLength(0);
  });

  it("reports a new gist without an id, and a gist that became public during the update", async () => {
    expect(await pushToPrivateGist(server(reply(201, "")).http, payload())).toMatchObject({
      ok: false,
      error: { code: CODES.invalidPayload },
    });
    const known = { gistId: "abc123", knownPrivate: true };
    const open = await pushToPrivateGist(server(reply(200, { id: "abc123", public: true })).http, payload(), known);
    expect(open).toMatchObject({ ok: false, error: { code: CODES.publicGist } });
    expect(open.error!.message).toContain("public");
    expect(await pushToPrivateGist(server(reply(200, "")).http, payload(), known)).toMatchObject({ ok: true, gistId: "abc123" });
  });
});

describe("scale", () => {
  /** Half of the repositories are shared; both devices annotated all of theirs. */
  function library(size: number, offset: number, device: string, at: string): GistSyncSource {
    const repos = Array.from({ length: size }, (_, i) => `owner${(i + offset) % 97}/repo-${i + offset}`);
    return {
      config: { tastemakers: Array.from({ length: size / 25 }, (_, i) => ({ login: `user${i + offset}`, addedAt: at })) },
      decisions: Object.assign({}, ...repos.map((repo) => decision(repo, { note: `${device} 筆記 ${repo}`, tags: [device, "tool"], decidedAt: at }))),
      decisionAnnotations: Object.fromEntries(repos.map((repo) => [repo, { note: device, tags: [device] }])),
      collections: Array.from({ length: 50 }, (_, i) => ({ id: `c${i}`, name: `C${i}`, updatedAt: at, repos: repos.filter((_r, n) => n % 50 === i) })),
      usageStatus: repos.map((repo) => ({ repo, status: "using", updatedAt: at })),
      savedViews: Array.from({ length: 25 }, (_, i) => ({ id: `${device}${i}`, name: `${device} ${i}`, query: `topic:t${i}`, updatedAt: at })),
      starHistory: Object.fromEntries(repos.slice(0, 500).map((repo) => [repo, Array.from({ length: 30 }, (_, d) => ({ d: `2026-01-${String(d + 1).padStart(2, "0")}`, s: d }))])),
    };
  }

  /** Merges the libraries of two devices with this many stars each. */
  function merger(size: number) {
    const a = build(library(size, 0, "A", T1));
    const b = wire(build(library(size, size / 2, "B", T2)));
    return () => mergeGistSyncPayload(a, b);
  }

  it("merges two libraries of 5,000 stars in linear time and loses nothing", () => {
    const merge = merger(5000);
    const mergeQuadruple = merger(20_000);
    const { payload, diff } = merge();
    expect(payload.decisions).toHaveLength(7500);
    expect(diff.addedDecisions).toBe(2500);
    expect(payload.decisions.filter((d) => d.tags.length === 3)).toHaveLength(2500);
    expect(payload.savedViews).toHaveLength(50);
    const { ms, quadruple } = expectFastest(
      () => ({ ms: timeOnce(merge), quadruple: timeOnce(mergeQuadruple) }),
      ({ ms, quadruple }) => {
        expect(ms).toBeLessThan(2000);
        // Quadratic work would take 16 times as long; the constant absorbs noise on a busy machine.
        expect(quadruple).toBeLessThan(ms * 8 + 300);
      },
      { minRounds: 2 },
    );
    console.info(`[gist-sync] merge 5,000 + 5,000 stars: ${ms.toFixed(1)} ms; 20,000 + 20,000: ${quadruple.toFixed(1)} ms`);
  }, 30_000);

  it("builds, uploads, downloads and merges 5,000 stars within the limit", async () => {
    const local = library(5000, 0, "A", T1);
    const { result, ms } = await expectWithinAsync(10_000, async () => {
      const upload = server(reply(201, { id: "abc123" }));
      expect((await pushToPrivateGist(upload.http, build(local))).ok).toBe(true);
      const body = upload.calls[0].body!;
      const { content } = JSON.parse(body).files[GIST_SYNC_FILENAME];
      const { payload } = await pull(server(gistWith(content)).http);
      return { body, merged: mergeGistSyncPayload(build(library(5000, 2500, "B", T2)), payload!).payload };
    });
    console.info(`[gist-sync] full round trip of 5,000 stars: ${ms.toFixed(1)} ms, ${(result.body.length / 1e6).toFixed(2)} MB request`);
    expect(result.merged.decisions).toHaveLength(7500);
  }, 30_000);
});

describe("removals inside a row (tombstones)", () => {
  const T5 = "2026-05-01T00:00:00.000Z";
  const at = (n: number) => new Date(Date.parse(T1) + n * 60_000).toISOString();
  const merge = (a: GistSyncPayload, b: GistSyncPayload) => mergeGistSyncPayload(a, wire(b)).payload;

  const undone = (repo: string, removedAt: string) => ({ decisionRemovedAt: [{ repo, removedAt }] });
  const untagged = (repo: string, tag: string, removedAt: string) => ({ tagRemovedAt: [{ repo, tag, removedAt }] });
  const takenOut = (collectionId: string, repo: string, removedAt: string) => ({
    collectionMemberRemovedAt: [{ collectionId, repo, removedAt }],
  });
  const list = (repos: string[], updatedAt: string, id = "c") => ({ collections: [{ id, name: "List", repos, updatedAt }] });
  const tagged = (tags: string[], decidedAt: string, repo = "a/b") => ({ decisions: decision(repo, { tags, decidedAt }) });

  const tagsOf = (p: GistSyncPayload) => p.decisions.map((d) => d.tags);
  const membersOf = (p: GistSyncPayload) => p.collections.map((c) => c.repos);

  /** The laws of the merge: order does not matter, and repeating it changes nothing. */
  function expectConverged(a: GistSyncPayload, b: GistSyncPayload, message?: string): GistSyncPayload {
    const ab = merge(a, b);
    expect(merge(b, a), message).toEqual(ab);
    expect(merge(ab, b), message).toEqual(ab);
    expect(merge(ab, a), message).toEqual(ab);
    expect(merge(ab, ab), message).toEqual(ab);
    return ab;
  }

  describe("undone decisions", () => {
    it("does not bring back a decision the other device still has", () => {
      const merged = expectConverged(build(undone("a/b", T2)), build(decisionState("a/b", T1)));
      expect(merged.decisions).toEqual([]);
      expect(merged.decisionRemovedAt).toEqual([{ repo: "a/b", removedAt: T2 }]);
    });

    it("keeps a decision made again later and drops the obsolete tombstone", () => {
      const merged = expectConverged(build(undone("a/b", T2)), build(decisionState("a/b", T3)));
      expect(merged.decisions).toMatchObject([{ repo: "a/b", decidedAt: T3 }]);
      expect(merged.decisionRemovedAt).toEqual([]);
    });

    it("lets the removal win when both happened at the same time", () => {
      expect(expectConverged(build(undone("a/b", T2)), build(decisionState("a/b", T2))).decisions).toEqual([]);
    });

    it("removes the decision of this device when the other one undid it", () => {
      const { payload, diff } = mergeGistSyncPayload(build(decisionState("a/b", T1)), wire(build(undone("a/b", T2))));
      expect(payload.decisions).toEqual([]);
      expect(diff).toMatchObject({ addedDecisions: 0, updatedDecisions: 0, updatedNotes: 0, mergedTags: 0 });
    });

    it("does not count an undone remote decision as added", () => {
      const { diff } = mergeGistSyncPayload(build(undone("a/b", T2)), wire(build(decisionState("a/b", T1))));
      expect(diff.addedDecisions).toBe(0);
    });

    it("matches the repository ignoring case and leaves others alone", () => {
      const b = build({ decisions: { ...decision("Own/Repo"), ...decision("own/repo2") } });
      expect(expectConverged(build(undone("OWN/repo", T2)), b).decisions.map((d) => d.repo)).toEqual(["own/repo2"]);
    });

    it("applies the later of two removals", () => {
      const a = build(undone("a/b", T2));
      const b = build({ ...decisionState("a/b", T3), ...undone("A/B", T4) });
      const merged = expectConverged(a, b);
      expect(merged.decisions).toEqual([]);
      expect(merged.decisionRemovedAt).toEqual([{ repo: "a/b", removedAt: T4 }]);
    });

    it("removes a decision without a date", () => {
      const b = build(decisionState("a/b", "unknown"));
      expect(expectConverged(build(undone("a/b", T1)), b).decisions).toEqual([]);
    });

    it("reaches a third device that was offline for a long time", () => {
      const gist = merge(build(undone("a/b", T2)), build(decisionState("x/y", T3)));
      expect(expectConverged(gist, build(decisionState("a/b", T1))).decisions.map((d) => d.repo)).toEqual(["x/y"]);
    });

    it("survives undo, decide again and undo once more", () => {
      let gist = merge(build(decisionState("a/b", T1)), build(undone("a/b", T2)));
      gist = merge(gist, build(decisionState("a/b", T3)));
      expect(gist.decisions).toHaveLength(1);
      gist = merge(gist, build(undone("a/b", T4)));
      expect(gist.decisions).toEqual([]);
      gist = merge(gist, build(decisionState("a/b", T3)));
      expect(gist.decisions).toEqual([]);
      expect(merge(gist, build(decisionState("a/b", T5))).decisions).toHaveLength(1);
    });
  });

  describe("removed tags", () => {
    it("does not bring back a tag the other device still has", () => {
      const a = build({ ...tagged(["cli"], T2), ...untagged("a/b", "rust", T2) });
      const merged = expectConverged(a, build(tagged(["cli", "rust"], T1)));
      expect(tagsOf(merged)).toEqual([["cli"]]);
      expect(merged.tagRemovedAt).toEqual([{ repo: "a/b", tag: "rust", removedAt: T2 }]);
    });

    it("keeps a tag added again later and drops the obsolete tombstone", () => {
      const a = build({ ...tagged(["cli"], T2), ...untagged("a/b", "rust", T2) });
      const merged = expectConverged(a, build(tagged(["rust"], T3)));
      expect(tagsOf(merged)).toEqual([["cli", "rust"]]);
      expect(merged.tagRemovedAt).toEqual([]);
    });

    it("keeps the tombstone when the row changed later without the tag", () => {
      const a = build({ ...tagged([], T2), ...untagged("a/b", "rust", T2) });
      const gist = expectConverged(a, build(tagged(["cli"], T3)));
      expect(gist.tagRemovedAt).toHaveLength(1);
      expect(tagsOf(expectConverged(gist, build(tagged(["rust"], T1))))).toEqual([["cli"]]);
    });

    it("compares the removal with the row that has the tag, not with the merged one", () => {
      // The row of A is newer than the removal, but the tag comes from the old row of B.
      const a = build({ ...tagged([], T4), ...untagged("a/b", "rust", T2) });
      expect(tagsOf(expectConverged(a, build(tagged(["rust"], T1))))).toEqual([[]]);
    });

    it("lets the removal win when both happened at the same time", () => {
      const a = build({ ...tagged([], T2), ...untagged("a/b", "rust", T2) });
      expect(tagsOf(expectConverged(a, build(tagged(["rust"], T2))))).toEqual([[]]);
    });

    it("matches repository and tag ignoring case", () => {
      const a = build(untagged("A/B", "RUST", T2));
      expect(a.tagRemovedAt).toEqual([{ repo: "a/b", tag: "rust", removedAt: T2 }]);
      expect(tagsOf(expectConverged(a, build(tagged(["Rust", "Go"], T1, "a/B"))))).toEqual([["Go"]]);
    });

    it("removes the tag from the named repository only", () => {
      const b = build({ decisions: { ...decision("a/b", { tags: ["x"] }), ...decision("a/c", { tags: ["x"] }) } });
      expect(tagsOf(expectConverged(build(untagged("a/b", "x", T2)), b))).toEqual([[], ["x"]]);
    });

    it("handles tags in any script and with spaces or line breaks", () => {
      const tags = ["機器學習", "two words", "line\nbreak", "🔥"];
      const a = build({ tagRemovedAt: tags.map((tag) => ({ repo: "a/b", tag, removedAt: T2 })) });
      expect(a.tagRemovedAt).toHaveLength(4);
      expect(tagsOf(expectConverged(a, build(tagged([...tags, "stay"], T1))))).toEqual([["stay"]]);
    });

    it("keeps note, status and reason of the row it takes a tag from", () => {
      const row = { decision: "skip", reasonCode: "heavy", note: "mine", tags: ["x"] };
      const merged = expectConverged(build(untagged("a/b", "x", T2)), build({ decisions: decision("a/b", row) }));
      expect(merged.decisions).toEqual([
        { repo: "a/b", status: "skip", reasonCode: "heavy", note: "mine", tags: [], decidedAt: T1 },
      ]);
    });

    it("counts only tags that were really added", () => {
      const a = build({ ...tagged(["cli"], T2), ...untagged("a/b", "rust", T2) });
      expect(mergeGistSyncPayload(a, wire(build(tagged(["rust"], T1)))).diff.mergedTags).toBe(0);
      expect(mergeGistSyncPayload(a, wire(build(tagged(["rust"], T3)))).diff.mergedTags).toBe(1);
    });

    it("keeps the tombstone while the decision with the tag is undone itself", () => {
      const a = build({ ...undone("a/b", T4), ...untagged("a/b", "x", T2) });
      const merged = expectConverged(a, build(tagged(["x"], T3)));
      expect(merged.decisions).toEqual([]);
      expect(merged.tagRemovedAt).toHaveLength(1);
    });

    it("leaves the tags of annotations alone, which have no date", () => {
      const b = build({ decisionAnnotations: { "a/b": { tags: ["x"] } } });
      expect(expectConverged(build(untagged("a/b", "x", T2)), b).decisionAnnotations[0].tags).toEqual(["x"]);
    });
  });

  describe("removed collection members", () => {
    it("does not bring back a member the other device still has", () => {
      const a = build({ ...list(["a/a"], T2), ...takenOut("c", "b/b", T2) });
      const merged = expectConverged(a, build(list(["a/a", "b/b"], T1)));
      expect(membersOf(merged)).toEqual([["a/a"]]);
      expect(merged.collectionMemberRemovedAt).toEqual([{ collectionId: "c", repo: "b/b", removedAt: T2 }]);
    });

    it("keeps a member added again later and drops the obsolete tombstone", () => {
      const a = build({ ...list(["a/a"], T2), ...takenOut("c", "b/b", T2) });
      const merged = expectConverged(a, build(list(["b/b"], T3)));
      expect(membersOf(merged)).toEqual([["a/a", "b/b"]]);
      expect(merged.collectionMemberRemovedAt).toEqual([]);
    });

    it("lets the removal win when both happened at the same time", () => {
      const a = build({ ...list([], T2), ...takenOut("c", "b/b", T2) });
      expect(membersOf(expectConverged(a, build(list(["b/b"], T2))))).toEqual([[]]);
    });

    it("ignores the case of the repository but not that of the collection id", () => {
      const b = build({ collections: [...list(["Own/Repo"], T1, "c").collections, ...list(["Own/Repo"], T1, "C").collections] });
      const merged = expectConverged(build(takenOut("c", "OWN/REPO", T2)), b);
      expect(merged.collections.map((c) => [c.id, c.repos])).toEqual([["C", ["Own/Repo"]], ["c", []]]);
    });

    it("removes the member of this device when the other one took it out", () => {
      const { payload } = mergeGistSyncPayload(build(list(["a/a", "b/b"], T1)), wire(build(takenOut("c", "a/a", T2))));
      expect(membersOf(payload)).toEqual([["b/b"]]);
    });

    it("works together with the removal of the whole collection", () => {
      const a = build({ removedCollections: [{ id: "c", removedAt: T4 }], ...takenOut("c", "b/b", T2) });
      const merged = expectConverged(a, build(list(["b/b"], T3)));
      expect(merged.collections).toEqual([]);
      expect(merged.collectionMemberRemovedAt).toHaveLength(1);
      expect(membersOf(expectConverged(merged, build(list(["b/b"], T5))))).toEqual([["b/b"]]);
    });
  });

  describe("laws of the merge", () => {
    it("is commutative and idempotent for 500 pairs of random histories", () => {
      let seed = 11;
      const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
      const pick = <T,>(items: T[]) => items.filter(() => next(2) === 0);
      const repos = ["a/a", "b/b", "c/c"];
      const tags = ["x", "y", "z"];
      let revived = 0;
      let removed = 0;
      // The dates of rows differ between devices: for equal ones the local note wins by design.
      const device = (parity: number) => {
        const rowDate = () => at(2 * next(10) + parity);
        return build({
          decisions: Object.assign({}, ...pick(repos).map((repo) => decision(repo, { decidedAt: rowDate(), tags: pick(tags), note: next(2) ? `n${parity}` : "" }))),
          collections: pick(["c", "d"]).map((id) => ({ id, name: `${id}${parity}`, repos: pick(repos), updatedAt: rowDate() })),
          removedCollections: pick(["c", "d"]).map((id) => ({ id, removedAt: at(next(20)) })),
          decisionRemovedAt: pick(repos).map((repo) => ({ repo, removedAt: at(next(20)) })),
          tagRemovedAt: repos.flatMap((repo) => pick(tags).map((tag) => ({ repo, tag, removedAt: at(next(20)) }))),
          collectionMemberRemovedAt: ["c", "d"].flatMap((collectionId) => pick(repos).map((repo) => ({ collectionId, repo, removedAt: at(next(20)) }))),
        });
      };
      for (let i = 0; i < 500; i++) {
        const [a, b] = [device(0), device(1)];
        const merged = expectConverged(a, b, `pair ${i}`);
        const gone = new Set(merged.decisionRemovedAt!.map((t) => t.repo));
        for (const d of merged.decisions) expect(gone.has(d.repo)).toBe(false);
        removed += gone.size;
        revived += merged.decisions.length;
      }
      expect(removed).toBeGreaterThan(100);
      expect(revived).toBeGreaterThan(100);
    });

    it("stays idempotent when obsolete tombstones and the limit meet", () => {
      const limit = GIST_SYNC_MAX_TOMBSTONES;
      const repo = (n: number) => `o/r${String(n).padStart(5, "0")}`;
      const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
      const tombs = (from: number, to: number) => range(from, to).map((n) => ({ repo: repo(n), removedAt: at(n) }));
      const rows = (numbers: number[], date: (n: number) => string) =>
        Object.assign({}, ...numbers.map((n) => decision(repo(n), { decidedAt: date(n) })));
      // B decided 100 of the newest again, so older tombstones move up into the free places.
      const a = build({ decisionRemovedAt: tombs(limit, 2 * limit) });
      const b = build({
        decisionRemovedAt: tombs(0, limit),
        decisions: { ...rows(range(2 * limit - 100, 2 * limit), () => T5), ...rows(range(0, 200), () => T1) },
      });
      const merged = expectConverged(a, b);
      expect(merged.decisionRemovedAt).toHaveLength(limit);
      expect(merged.decisionRemovedAt![0].repo).toBe(repo(limit - 100));
    });

    it("does not modify its input", () => {
      const a = build({ ...tagged(["x", "y"], T1), ...list(["a/a"], T1) });
      const b = build({ ...untagged("a/b", "x", T2), ...takenOut("c", "a/a", T2), ...undone("z/z", T2) });
      const before = JSON.stringify([a, b]);
      mergeGistSyncPayload(a, b);
      expect(JSON.stringify([a, b])).toBe(before);
    });
  });

  describe("gists of older versions", () => {
    const fields = ["decisionRemovedAt", "tagRemovedAt", "collectionMemberRemovedAt"] as const;
    const old = () => build({ ...tagged(["x"], T1), ...list(["a/a"], T1) });

    it("reads and merges them without adding the new fields", () => {
      const { ok, payload } = validateGistSyncPayload(wire(old()));
      expect(ok).toBe(true);
      expect(payload).toEqual(old());
      const merged = expectConverged(old(), payload!);
      expect(merged).toEqual(old());
      for (const field of fields) expect(merged).not.toHaveProperty(field);
    });

    it("reads one from before every optional field", () => {
      const first = { schemaVersion: 1, updatedAt: T1, decisions: [{ repo: "a/b", status: "keep", decidedAt: T1, tags: ["x"] }], tastemakers: [], tasteMemory: {} };
      const { payload } = validateGistSyncPayload(first);
      expect(tagsOf(merge(build(untagged("a/b", "x", T2)), payload!))).toEqual([[]]);
    });

    it("keeps the tombstones when an older version uploads without them", () => {
      const a = build({ ...undone("q/q", T2), ...untagged("a/b", "x", T2), ...takenOut("c", "a/a", T2) });
      const merged = expectConverged(a, old());
      for (const field of fields) expect(merged[field]).toHaveLength(1);
      expect(tagsOf(merged)).toEqual([[]]);
      expect(membersOf(merged)).toEqual([[]]);
    });

    it.each([null, 5, "x", {}, { "a/b": T2 }])("ignores %j in place of a list", (value) => {
      const { ok, payload } = validateGistSyncPayload({ ...wire(old()), decisionRemovedAt: value, tagRemovedAt: value, collectionMemberRemovedAt: value });
      expect(ok).toBe(true);
      expect(payload).toEqual(old());
    });
  });

  describe("hostile and private values", () => {
    it("drops prototype keys and malformed rows", () => {
      const names = ["__proto__", "constructor", "prototype", "../..", "", 5, null, { a: 1 }];
      const removedAt = T2;
      const raw = JSON.parse(
        JSON.stringify({
          ...wire(build({})),
          decisionRemovedAt: [null, [], "x", ...names.map((repo) => ({ repo, removedAt })), { repo: "a/b", removedAt, extra: 1 }],
          tagRemovedAt: [...names.map((repo) => ({ repo, tag: "x", removedAt })), { repo: "a/b", tag: "__proto__", removedAt }, { repo: "a/b", tag: "ok", removedAt }],
          collectionMemberRemovedAt: [...names.map((id) => ({ collectionId: id, repo: "a/b", removedAt })).filter((r) => r.collectionId !== "../.."), { collectionId: "ok", repo: "a/b", removedAt }],
        }).replaceAll('{"repo":"a/b"', '{"__proto__":{"polluted":true},"repo":"a/b"'),
      );
      const { payload } = validateGistSyncPayload(raw);
      const merged = merge(build({}), payload!);
      for (const p of [payload!, merged]) {
        expect(p.decisionRemovedAt).toEqual([{ repo: "a/b", removedAt }]);
        expect(p.tagRemovedAt).toEqual([{ repo: "a/b", tag: "ok", removedAt }]);
        expect(p.collectionMemberRemovedAt).toEqual([{ collectionId: "ok", repo: "a/b", removedAt }]);
        expect(JSON.stringify(p)).not.toMatch(/__proto__|constructor|prototype|polluted|extra/);
      }
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });

    it("accepts the ordinary tag names constructor and prototype", () => {
      const a = build({ tagRemovedAt: ["constructor", "prototype"].map((tag) => ({ repo: "a/b", tag, removedAt: T2 })) });
      expect(tagsOf(expectConverged(a, build(tagged(["constructor", "prototype", "x"], T1))))).toEqual([["x"]]);
    });

    it("limits dates from the future to the upload time", () => {
      const removedAt = "9999-01-01T00:00:00Z";
      const forged = {
        ...wire(build({})), // uploaded at T3
        ...undone("a/b", removedAt),
        ...untagged("x/y", "t", removedAt),
        ...takenOut("c", "a/a", removedAt),
      };
      const { payload } = validateGistSyncPayload(forged);
      expect(payload!.decisionRemovedAt![0].removedAt).toBe(T3);
      expect(payload!.tagRemovedAt![0].removedAt).toBe(T3);
      expect(payload!.collectionMemberRemovedAt![0].removedAt).toBe(T3);
      const local = build({
        decisions: { ...decision("a/b", { decidedAt: T4 }), ...decision("x/y", { decidedAt: T4, tags: ["t"] }) },
        ...list(["a/a"], T4),
      });
      expect(merge(local, payload!)).toMatchObject({ decisions: local.decisions, collections: local.collections });
    });

    it("drops tombstones without a believable date", () => {
      const rows = ["9999-01-01T00:00:00Z", "soon", "", 5, null, undefined].map((removedAt) => ({ repo: "a/b", removedAt }));
      const { payload } = validateGistSyncPayload({ ...wire(build({})), updatedAt: "9999-01-01T00:00:00Z", decisionRemovedAt: rows });
      expect(payload!.decisionRemovedAt).toEqual([]);
    });

    it.each(Object.entries(TOKENS))("never lets a %s into a tombstone", (_name, token) => {
      for (const text of [token, token.toUpperCase(), `C:\\Users\\jane\\${token}`]) {
        const payload = build({
          decisionRemovedAt: [{ repo: `a/${token}`, removedAt: T2 }, { repo: "a/b", removedAt: text }],
          tagRemovedAt: [{ repo: "a/b", tag: token, removedAt: T2 }, { repo: `a/${token}`, tag: "x", removedAt: T2 }],
          collectionMemberRemovedAt: [{ collectionId: token, repo: "a/b", removedAt: T2 }, { collectionId: "c", repo: `a/${token}`, removedAt: T2 }],
        });
        expect(JSON.stringify(payload).toLowerCase()).not.toContain(BODY.slice(-10).toLowerCase());
        expect(scanForSecrets(payload)).toEqual([]);
      }
    });

    it("does not create a token pattern by lowercasing, which would block the upload", () => {
      const shouted = `GHP_${BODY.toUpperCase()}`;
      const payload = build({ tagRemovedAt: [{ repo: "a/b", tag: shouted, removedAt: T2 }], ...undone(`a/${shouted}`, T2) });
      expect(scanForSecrets(payload)).toEqual([]);
    });

    it("uploads and downloads them, also for repositories named like a secret", async () => {
      const payload = build({
        ...undone("x/secret-scanner", T2),
        ...untagged("x/api-key-token", "password", T2),
        ...takenOut("c", "x/credential", T2),
      });
      const dirty = { ...payload, decisionRemovedAt: payload.decisionRemovedAt!.map((t) => ({ ...t, internal: 1 })) };
      const { http, calls } = server(reply(201, { id: "abc123", public: false }));
      expect((await pushToPrivateGist(http, dirty)).ok).toBe(true);
      const { content } = JSON.parse(calls[0].body!).files[GIST_SYNC_FILENAME];
      expect(content).not.toContain("internal");
      expect((await pull(server(gistWith(content)).http)).payload).toEqual(payload);
    });

    it("refuses to upload a token put into a tombstone after the build", async () => {
      const { http, calls } = server(reply(201, { id: "abc123" }));
      const bad = { ...build({}), ...untagged("a/b", TOKENS["Groq key"], T2) };
      expect(await pushToPrivateGist(http, bad)).toMatchObject({ error: { code: CODES.secretDetected } });
      expect(calls).toHaveLength(0);
    });
  });

  describe("limit and scale", () => {
    it("keeps the newest tombstones of each list, one per item", () => {
      const n = GIST_SYNC_MAX_TOMBSTONES + 500;
      const rows = Array.from({ length: n }, (_, i) => ({ repo: `o/r${i}`, tag: "t", collectionId: "c", removedAt: at(i) }));
      const state = { decisionRemovedAt: rows, tagRemovedAt: rows, collectionMemberRemovedAt: rows };
      for (const p of [build(state), validateGistSyncPayload({ ...wire(build({})), ...state }).payload!]) {
        for (const kept of [p.decisionRemovedAt!, p.tagRemovedAt!, p.collectionMemberRemovedAt!]) {
          expect(kept).toHaveLength(GIST_SYNC_MAX_TOMBSTONES);
          expect(Math.min(...kept.map((t) => Date.parse(t.removedAt)))).toBe(Date.parse(at(500)));
        }
      }
      const twice = build({ decisionRemovedAt: [T2, T4, T3].map((removedAt, i) => ({ repo: i ? "A/b" : "a/B", removedAt })) });
      expect(twice.decisionRemovedAt).toEqual([{ repo: "a/b", removedAt: T4 }]);
    });

    it("cuts equal dates off in the same way on both devices", () => {
      const rows = (prefix: string) =>
        Array.from({ length: GIST_SYNC_MAX_TOMBSTONES }, (_, i) => ({ repo: `${prefix}/r${i}`, removedAt: T2 }));
      const merged = expectConverged(build({ decisionRemovedAt: rows("a") }), build({ decisionRemovedAt: rows("b") }));
      expect(merged.decisionRemovedAt).toHaveLength(GIST_SYNC_MAX_TOMBSTONES);
    });

    it("merges 5,000 stars with full tombstone lists quickly", () => {
      const repos = Array.from({ length: 5000 }, (_, i) => `owner${i % 97}/repo-${i}`);
      const gone = repos.slice(0, GIST_SYNC_MAX_TOMBSTONES);
      const kept = repos.slice(GIST_SYNC_MAX_TOMBSTONES);
      const stale = build({
        decisions: Object.assign({}, ...repos.map((repo) => decision(repo, { tags: ["old", "tool"] }))),
        ...list(repos, T1),
      });
      const current = build({
        decisions: Object.assign({}, ...kept.map((repo) => decision(repo, { tags: ["tool"], decidedAt: T2 }))),
        ...list(kept, T2),
        decisionRemovedAt: gone.map((repo) => ({ repo, removedAt: T2 })),
        tagRemovedAt: kept.slice(0, GIST_SYNC_MAX_TOMBSTONES).map((repo) => ({ repo, tag: "old", removedAt: T2 })),
        collectionMemberRemovedAt: gone.map((repo) => ({ collectionId: "c", repo, removedAt: T2 })),
      });
      const remote = wire(stale);
      const { result, ms } = expectWithin(2000, () => mergeGistSyncPayload(current, remote));
      const { payload } = result;
      console.info(`[gist-sync] merge 5,000 stars with 6,000 tombstones: ${ms.toFixed(1)} ms`);
      expect(payload.decisions).toHaveLength(3000);
      expect(payload.decisions.filter((d) => d.tags.includes("old"))).toHaveLength(1000);
      expect(payload.collections[0].repos).toHaveLength(3000);
    });
  });

  function decisionState(repo: string, decidedAt: string): GistSyncSource {
    return { decisions: decision(repo, { decidedAt }) };
  }
});

describe("curation rules", () => {
  const rule = (id: string, extra: object = {}) => ({
    id,
    name: `Rule ${id}`,
    enabled: true,
    conditions: { languages: ["Rust"] },
    actions: { addTags: ["rust"] },
    ...extra,
  });
  const rules = (...curationRules: unknown[]) => build({ curationRules });
  const ids = (p: GistSyncPayload) => p.curationRules?.map((r) => r.id);

  it("travel through a gist unchanged and in order", async () => {
    const full = rule("b", {
      stopOnMatch: true,
      conditions: { minStars: 5, keywordsAny: ["cli"], negate: true },
      actions: { addCollections: ["CLI"], priorityDelta: -5, flagCleanup: true },
    });
    const { http, calls } = server(reply(201, { id: "abc123", public: false }));
    expect((await pushToPrivateGist(http, rules(full, rule("a")))).ok).toBe(true);
    const { content } = JSON.parse(calls[0].body!).files[GIST_SYNC_FILENAME];
    const { payload } = await pull(server(gistWith(content)).http);
    expect(payload!.curationRules).toEqual([full, rule("a")]);
  });

  it("are united by id: local rules first, and the local one of two with the same id", () => {
    const a = rules(rule("shared", { name: "A" }), rule("a"));
    const b = rules(rule("b"), rule("shared", { name: "B" }));
    const [onA, onB] = exchange(a, b);
    expect(onA.curationRules).toEqual([rule("shared", { name: "A" }), rule("a"), rule("b")]);
    expect(onB.curationRules).toEqual([rule("b"), rule("shared", { name: "B" }), rule("a")]);
    expect(mergeGistSyncPayload(onA, wire(b)).payload).toEqual(onA);
  });

  it("never push a local rule out at the limit", () => {
    const many = (prefix: string) => Array.from({ length: 80 }, (_, i) => rule(`${prefix}${i}`));
    const merged = mergeGistSyncPayload(rules(...many("a")), wire(rules(...many("b")))).payload;
    expect(merged.curationRules).toHaveLength(100);
    expect(ids(merged)!.slice(0, 80)).toEqual(many("a").map((r) => r.id));
  });

  it("stay absent when no device knows them, and survive an older version", () => {
    expect(build({})).not.toHaveProperty("curationRules");
    expect(mergeGistSyncPayload(build({}), wire(build({}))).payload).not.toHaveProperty("curationRules");
    for (const merged of exchange(rules(rule("r")), build({}))) expect(ids(merged)).toEqual(["r"]);
  });

  it("drop damaged rows and unknown fields of a remote gist", () => {
    const remote = [null, 5, { id: "__proto__" }, rule("bad", { conditions: { unknown: 1 } }), rule("ok", { extra: 1 })];
    const { ok, payload } = validateGistSyncPayload({ ...wire(build({})), curationRules: remote });
    expect(ok).toBe(true);
    expect(payload!.curationRules).toEqual([rule("ok")]);
    expect(validateGistSyncPayload({ ...wire(build({})), curationRules: "x" }).payload).not.toHaveProperty("curationRules");
  });

  it.each(Object.entries(TOKENS))("are not uploaded with a %s in any field", (_name, token) => {
    const payload = rules(
      rule("name", { name: token }),
      rule("condition", { conditions: { keywordsAny: [token] } }),
      rule("tag", { actions: { addTags: [token] } }),
      rule("list", { actions: { addCollections: [token] } }),
      rule(token.slice(0, 64)),
      rule("ok"),
    );
    // A label over the length limit is dropped by itself; the rest of its rule is harmless.
    expect(JSON.stringify(payload)).not.toContain(token.slice(0, 40));
    expect(ids(payload)).toContain("ok");
    expect(scanForSecrets(payload)).toEqual([]);
  });

  it("refuse the upload when a token was added after the build", async () => {
    const payload = rules(rule("r"));
    payload.curationRules![0].name = TOKENS["classic GitHub token"];
    const { http, calls } = server(reply(200, { id: "abc123" }));
    expect(await pushToPrivateGist(http, payload)).toMatchObject({ ok: false, error: { code: CODES.secretDetected } });
    expect(calls).toHaveLength(0);
  });
});
