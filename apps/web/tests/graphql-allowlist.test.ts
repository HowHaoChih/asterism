/** GitHub GraphQL operation allowlist: shared vectors, real app operations and the bridge. */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GitHubClient,
  fetchReposFreshnessBatch,
  fetchReposSecurityPolicyBatch,
  fetchUsersMetadataBatch,
  scanReleaseRadar,
  syncStarListsBidirectional,
  type HttpPort,
} from "@asterism/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ALLOWED_GRAPHQL_MUTATIONS,
  MAX_GRAPHQL_DEPTH,
  MAX_GRAPHQL_QUERY_BYTES,
  checkGraphqlBody,
  isAllowedGraphqlHeader,
} from "../server/graphql-allowlist";
import { createLocalBridgeMiddleware } from "../server/local-bridge";

const GRAPHQL_URL = "https://api.github.com/graphql";

const queryBody = (query: string) => JSON.stringify({ query, variables: {} });
const verdict = (body: unknown) => checkGraphqlBody(body) ?? "ok";

/** The Rust test module is the single source of the cases both implementations must agree on. */
const RUST_SOURCE = fs
  .readFileSync(
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../desktop/src-tauri/src/graphql_allowlist.rs",
    ),
    "utf-8",
  )
  .replace(/\r\n/g, "\n");

function rustCases(macro: string): [name: string, expected: string, input: string][] {
  const start = RUST_SOURCE.indexOf(`\n    ${macro}! {\n`);
  const table = RUST_SOURCE.slice(start, RUST_SOURCE.indexOf("\n    }\n", start));
  return [...table.matchAll(/^ {8}(\w+) => "(\w+)", r##"([\s\S]*?)"##;$/gm)].map((m) => [m[1], m[2], m[3]]);
}

const rustNumber = (name: string) =>
  Number(new RegExp(`const ${name}: u32 = ([0-9_]+);`).exec(RUST_SOURCE)?.[1].replaceAll("_", ""));

describe("vectors shared with the Rust proxy", () => {
  const queries = rustCases("query_cases");
  const bodies = rustCases("body_cases");

  it("finds every case of the Rust tables", () => {
    expect(queries.length + bodies.length).toBe(RUST_SOURCE.match(/^ {8}\w+ => "/gm)?.length);
    expect(queries.length).toBeGreaterThan(60);
    expect(bodies.length).toBeGreaterThan(30);
  });

  it.each(queries)("document %s: %s", (_name, expected, query) => {
    expect(verdict(queryBody(query))).toBe(expected);
  });

  it.each(bodies)("%s: %s", (_name, expected, body) => {
    expect(verdict(body)).toBe(expected);
  });

  it("agrees with Rust on pseudo-random documents", () => {
    const parts = [
      "{", "}", "{", "}", "{ a }", "(", ")", "(b: 1)", "[", "]", ":", "$v", "$", "!", "=", "@d", "...", "... on ",
      "...F ", "...G ", "query ", "mutation ", "mutation { ", "subscription ", "fragment F on Mutation ",
      "fragment G on Query ", "fragment ", "on ", "a ", "b ", "createUserList ", "updateUserListsForItem ",
      "deleteRepository ", "Mutation ", "__typename ", "x: ", '"', '"s"', '"""', '"""t"""', "\\", '\\"',
      "#", "# c\n", "\n", "\r\n", "\r", ",", "0", "-1.5e3", "01", ".", "&", "星", "\ufeff", "\x7f",
    ];
    let seed = 1;
    const next = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
    let digest = 0x811c9dc5;
    let accepted = 0;
    for (let i = 0; i < 60_000; i++) {
      let query = ["", "{ ", "mutation { ", "query A { a } "][next(4)];
      for (let n = next(9); n > 0; n--) query += parts[next(parts.length)];
      query += ["", "}", " }", "{ a }"][next(4)];
      const code = verdict(queryBody(query));
      if (code === "ok") accepted++;
      for (const c of code) digest = Math.imul(digest ^ c.charCodeAt(0), 0x01000193) >>> 0;
    }
    expect({ digest, accepted }).toEqual({
      digest: rustNumber("FUZZ_DIGEST"),
      accepted: rustNumber("FUZZ_ACCEPTED"),
    });
  });
});

describe("limits", () => {
  it.each([undefined, null, 1, {}, { query: "{ a }" }])("refuses the non-string body %j", (body) => {
    expect(verdict(body)).toBe("invalid_json");
  });

  it("limits the query size in bytes", () => {
    const pad = (n: number, c = "x") => verdict(queryBody(`{a}#${c.repeat(n)}`));
    expect(pad(MAX_GRAPHQL_QUERY_BYTES - 4)).toBe("ok");
    expect(pad(MAX_GRAPHQL_QUERY_BYTES - 3)).toBe("query_too_large");
    expect(pad(Math.floor(MAX_GRAPHQL_QUERY_BYTES / 3), "星")).toBe("query_too_large");
  });

  it("limits nesting without overflowing the stack", () => {
    const nested = (open: string, close: string, n: number) => open.repeat(n) + close.repeat(n);
    expect(verdict(queryBody(`{a${nested("{a", "}", MAX_GRAPHQL_DEPTH - 1)}}`))).toBe("ok");
    for (const n of [MAX_GRAPHQL_DEPTH + 1, 10_000]) {
      expect(verdict(queryBody(`{a${nested("{a", "}", n)}}`))).toBe("too_deep");
      expect(verdict(queryBody(`{...${nested("{...", "}", n)}}`))).toBe("too_deep");
      expect(verdict(queryBody(`{a(b:${nested("[", "]", n)})}`))).toBe("too_deep");
      expect(verdict(queryBody(`query($a:${nested("[", "]", n)}){a}`))).toBe("too_deep");
    }
    expect(verdict(queryBody(`{a(b:${"{c:".repeat(20_000)}`))).toBe("too_deep");
    expect(verdict(`{"query":"{a}","variables":${nested("[", "]", 200_000)}}`)).toBe("ok");
  });

  it("does not expand shared fragments repeatedly", () => {
    let query = "mutation { ...F0 }";
    for (let i = 0; i < 900; i++) query += ` fragment F${i} on Mutation { ...F${i + 1} ... { ...F${i + 1} } }`;
    const end = (field: string) => verdict(queryBody(`${query} fragment F900 on Mutation { ${field} }`));
    expect(end("createUserList")).toBe("ok");
    expect(end("deleteRepository")).toBe("mutation_not_allowed");
    expect(end("...F0")).toBe("fragment_cycle");
  });

  it.each([
    ["Content-Type", "application/json", true],
    ["content-type", "Application/JSON; charset=UTF-8", true],
    ["Content-Type", "application/json;charset=utf-8", true],
    ["Accept", "text/plain", true],
    ["Content-Type", "application/x-www-form-urlencoded", false],
    ["Content-Type", "application/graphql", false],
    ["Content-Type", "application/json; charset=utf-16", false],
    ["Content-Type", "application/json, text/plain", false],
    ["Content-Type", "application/json\n", false],
    ["Content_Type", "text/plain", false],
    ["Content-Type", "", false],
    ["Content-Encoding", "gzip", false],
    ["content_encoding", "identity", false],
  ])("header %s: %j allowed: %s", (name, value, allowed) => {
    expect(isAllowedGraphqlHeader(name, value)).toBe(allowed);
  });
});

describe("operations sent by the app", () => {
  /** Answers like GitHub would, so the real core code runs through all of its operations. */
  async function captureAppRequests() {
    const sent: { body: string; headers: Record<string, string> }[] = [];
    const page = (nodes: unknown[], more = false) => ({
      totalCount: nodes.length + (more ? 1 : 0),
      nodes,
      pageInfo: { hasNextPage: more, endCursor: more ? "c1" : null },
    });
    const http: HttpPort = {
      async request(req) {
        const reply = (data: unknown) => ({ status: 200, headers: {}, text: JSON.stringify({ data }) });
        if (req.url !== GRAPHQL_URL) return { status: 404, headers: {}, text: "{}" };
        sent.push({ body: req.body ?? "", headers: req.headers ?? {} });
        const query = (JSON.parse(req.body ?? "") as { query: string }).query;
        const repo = (id: string) => ({ id, nameWithOwner: `o/${id}` });
        if (query.includes("viewer")) {
          const items = page([repo("r1")], true);
          return reply({ viewer: { lists: page([{ id: "L1", name: "Old", isPrivate: true, items }]) } });
        }
        if (query.includes("node(id")) return reply({ node: { items: page([repo("r2")]) } });
        if (query.includes("createUserList")) return reply({ createUserList: { list: { id: "L2" } } });
        if (query.includes("updateUserLists")) return reply({ updateUserListsForItem: { lists: [{ id: "L2" }] } });
        return reply(Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`r${i}`, { id: `R${i}` }])));
      },
    };
    const names = Array.from({ length: 40 }, (_, i) => `${"o".repeat(30)}${i}/${"n".repeat(60)}${i}`);
    const client = new GitHubClient({ http, token: "t" });
    await fetchUsersMetadataBatch(client, Array.from({ length: 40 }, (_, i) => `user-${i}`));
    await fetchReposFreshnessBatch(client, names);
    await fetchReposSecurityPolicyBatch(client, names);
    await scanReleaseRadar(names.map((fullName) => ({ fullName })), { http, token: "t" });
    const createdAt = "2026-01-01T00:00:00.000Z";
    await syncStarListsBidirectional(http, [{ id: "n", name: "New", createdAt, repoFullNames: names }], { token: "t" });
    return sent;
  }

  it("accepts every query and mutation core builds, and they use the whole allowlist", async () => {
    const sent = await captureAppRequests();
    for (const { body, headers } of sent) {
      expect(verdict(body), body).toBe("ok");
      for (const [name, value] of Object.entries(headers)) expect(isAllowedGraphqlHeader(name, value), name).toBe(true);
    }
    const queries = sent.map((s) => (JSON.parse(s.body) as { query: string }).query);
    for (const marker of [
      "...UserFields", "...RepoFields", "...PolicyFields", "latestRelease", "lists(first", "on UserList", "{ id }",
      ...ALLOWED_GRAPHQL_MUTATIONS,
    ]) {
      expect(queries.some((q) => q.includes(marker)), marker).toBe(true);
    }
    const mutations = queries.filter((q) => q.startsWith("mutation")).map((q) => /\{\s*(\w+)/.exec(q)?.[1]);
    expect([...new Set(mutations)].sort()).toEqual([...ALLOWED_GRAPHQL_MUTATIONS].sort());
  });
});

describe("local bridge", () => {
  const TOKEN = "ghp_GRAPHQLBRIDGESECRET0123456789";
  const upstream = vi.fn<typeof fetch>();
  let server: http.Server;
  let base = "";

  beforeAll(async () => {
    const middleware = createLocalBridgeMiddleware({
      env: { GITHUB_TOKEN: TOKEN },
      fetchImpl: upstream,
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
      getFollowConfig: () => ({ summary: null, referencedEnvVars: [] }),
    });
    server = http.createServer((req, res) => middleware(req, res, () => res.writeHead(404).end()));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => void server.close(() => resolve())));
  beforeEach(() => {
    upstream.mockReset();
    upstream.mockImplementation(async () => new Response("{}", { status: 200 }));
  });

  const proxy = (payload: Record<string, unknown>) =>
    new Promise<{ status: number; text: string }>((resolve, reject) => {
      const req = http.request(
        `${base}/api/local/proxy`,
        { method: "POST", headers: { "Content-Type": "application/json" } },
        (res) => {
          let text = "";
          res.setEncoding("utf-8").on("data", (chunk: string) => (text += chunk));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
        },
      );
      req.on("error", reject);
      req.end(JSON.stringify({ url: GRAPHQL_URL, method: "POST", auth: { kind: "github" }, ...payload }));
    });

  it("forwards an allowed mutation unchanged, with the token", async () => {
    const body = queryBody("mutation { createUserList(input: {}) { list { id } } }");
    const res = await proxy({ body, headers: { "Content-Type": "application/json" } });
    expect(res.status).toBe(200);
    expect(upstream.mock.calls[0][1]).toMatchObject({
      body,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    });
  });

  it.each([
    ["mutation_not_allowed", queryBody("mutation { createUserList: deleteRepository }")],
    ["mutation_not_allowed", queryBody("query A { a } mutation B { deleteRepository }")],
    ["subscription", queryBody("subscription { x }")],
    ["syntax", queryBody("{ a ")],
    ["invalid_json", "{ viewer { login } }"],
    ["invalid_json", undefined],
    ["invalid_json", { query: "{ a }" }],
  ])("answers 403 (%s) to %j without contacting GitHub", async (code, body) => {
    for (const over of [{}, { auth: undefined }, { method: "post" }]) {
      const res = await proxy({ body, ...over });
      expect(res).toEqual({ status: 403, text: JSON.stringify({ error: `GitHub GraphQL request refused: ${code}.` }) });
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ["Content-Type", "application/x-www-form-urlencoded"],
    ["content_encoding", "gzip"],
  ])("answers 403 to the header %s: %s", async (name, value) => {
    expect((await proxy({ body: queryBody("{ a }"), headers: { [name]: value } })).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });
});
