import { describe, expect, it } from "vitest";
import {
  buildRepoSemanticText,
  buildSemanticIdf,
  clusterSimilarRepos,
  computeSparseFeatureVector,
  cosineSimilarityDense,
  cosineSimilaritySparse,
  fetchOllamaEmbeddings,
  findSimilarRepos,
} from "../src/embeddings.ts";
import type { HttpPort, HttpRequest, HttpResponse } from "../src/ports.ts";
import { buildCorpusIdf } from "../src/signals.ts";
import type { Repo } from "../src/types.ts";

function repo(fullName: string, description: string, language = "", topics: string[] = [], stars = 100): Repo {
  return {
    fullName,
    description,
    language,
    stars,
    topics,
    createdAt: "2024-01-01T00:00:00Z",
    pushedAt: "2026-12-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  };
}

function record(...list: Repo[]): Record<string, Repo> {
  return Object.fromEntries(list.map((r) => [r.fullName, r]));
}

const LANDSCAPE = record(
  repo("alacritty/alacritty", "A cross-platform, OpenGL terminal emulator.", "Rust", ["opengl", "terminal", "terminal-emulators", "gpu"], 60_000),
  repo("wez/wezterm", "A GPU-accelerated terminal emulator and multiplexer", "Rust", ["terminal", "gpu", "multiplexer", "opengl"], 20_000),
  repo("raphamorim/rio", "A hardware-accelerated GPU terminal emulator", "Rust", ["terminal", "gpu", "webgpu"], 5_000),
  repo("open-webui/open-webui", "User-friendly LLM chat interface for Ollama", "Svelte", ["llm", "ollama", "chat", "llm-ui"], 120_000),
  repo("lobehub/lobe-chat", "LLM chat UI with Ollama support", "TypeScript", ["llm", "chat", "ollama", "chatgpt"], 70_000),
  repo("sqlfluff/sqlfluff", "A modular SQL linter and auto-formatter", "Python", ["sql", "linter", "formatter"], 9_000),
  repo("BurntSushi/ripgrep", "Recursively searches directories for a regex pattern", "Rust", ["grep", "regex", "search"], 50_000),
  repo("Stirling-Tools/Stirling-PDF", "Edit PDF documents", "Java", ["pdf", "pdf-merger"], 90_000),
);

describe("repo semantic features", () => {
  it("builds a text with name, description, normalized topics and language", () => {
    const text = buildRepoSemanticText(
      repo("acme/vector-store", "Fast  search https://acme.dev", "Rust", ["MCP-Server", "mcp", "hacktoberfest"]),
    );
    expect(text).toBe("vector store\nFast search\nTopics: mcp\nLanguage: Rust");
    expect(buildRepoSemanticText(repo("acme/bare", ""))).toBe("bare");
  });

  it("produces a normalized vector with technical compounds", () => {
    const vector = computeSparseFeatureVector(
      repo("acme/thing", "A local-first vector db for every coding agent. Rust powered", "Rust"),
    );
    expect(vector.has("local-first")).toBe(true);
    expect(vector.has("vector-database")).toBe(true);
    expect(vector.has("code-agent")).toBe(true);
    expect(vector.has("for")).toBe(false);
    const norm = Math.sqrt([...vector.values()].reduce((sum, w) => sum + w * w, 0));
    expect(norm).toBeCloseTo(1, 10);
  });

  it("recognizes compounds however they are written, but not across punctuation", () => {
    const has = (description: string, term: string) =>
      computeSparseFeatureVector(repo("a/x", description)).has(term);
    expect(has("local first notes", "local-first")).toBe(true);
    expect(has("vector databases", "vector-database")).toBe(true);
    expect(has("terminal emulator", "terminal-emulator")).toBe(true);
    expect(has("terminal, emulator", "terminal-emulator")).toBe(false);
  });

  it("weighs rare terms above common ones", () => {
    const idf = buildSemanticIdf(LANDSCAPE);
    expect(idf.get("sql")!).toBeGreaterThan(idf.get("terminal")!);
    const vector = computeSparseFeatureVector(repo("a/x", "sql terminal"), idf);
    expect(vector.get("sql")!).toBeGreaterThan(vector.get("terminal")!);
  });

  it("handles repos without any usable text", () => {
    const empty = computeSparseFeatureVector(repo("a/the", ""));
    expect(empty.size).toBe(0);
    expect(cosineSimilaritySparse(empty, empty)).toBe(0);
  });
});

describe("cosine similarity", () => {
  it("handles sparse vectors, including unnormalized ones", () => {
    const a = new Map([["x", 3], ["y", 4]]);
    expect(cosineSimilaritySparse(a, new Map([["x", 6], ["y", 8]]))).toBeCloseTo(1);
    expect(cosineSimilaritySparse(a, new Map([["x", 1]]))).toBeCloseTo(0.6);
    expect(cosineSimilaritySparse(a, new Map([["z", 1]]))).toBe(0);
  });

  it("handles dense vectors and rejects incomparable ones", () => {
    expect(cosineSimilarityDense([1, 0], [2, 0])).toBeCloseTo(1);
    expect(cosineSimilarityDense([1, 0], [-1, 0])).toBeCloseTo(-1);
    expect(cosineSimilarityDense([1, 0], [0, 1])).toBe(0);
    expect(cosineSimilarityDense([1, 0], [1, 0, 0])).toBe(0);
    expect(cosineSimilarityDense([0, 0], [1, 0])).toBe(0);
    expect(cosineSimilarityDense([], [])).toBe(0);
  });
});

describe("findSimilarRepos", () => {
  it("ranks same-category projects and leaves out unrelated ones", () => {
    const found = findSimilarRepos("alacritty/alacritty", LANDSCAPE);
    expect(found.map((f) => f.repo).sort()).toEqual(["raphamorim/rio", "wez/wezterm"]);
    expect(found[0].similarity).toBeGreaterThanOrEqual(found[1].similarity);
    expect(found[0].sharedTerms.join(" ")).toContain("terminal");
  });

  it("does not treat a shared language as similarity, even without a cut-off", () => {
    const names = findSimilarRepos("alacritty/alacritty", LANDSCAPE, { minSimilarity: 0, topK: 50 }).map((f) => f.repo);
    expect(names).not.toContain("BurntSushi/ripgrep");
    expect(names).not.toContain("alacritty/alacritty");
  });

  it("respects topK and minSimilarity and resolves names case-insensitively", () => {
    expect(findSimilarRepos("ALACRITTY/Alacritty", LANDSCAPE, { topK: 1 })).toHaveLength(1);
    expect(findSimilarRepos("alacritty/alacritty", LANDSCAPE, { topK: 0 })).toEqual([]);
    expect(findSimilarRepos("alacritty/alacritty", LANDSCAPE, { minSimilarity: 0.99 })).toEqual([]);
    expect(findSimilarRepos("nobody/nothing", LANDSCAPE)).toEqual([]);
  });

  it("accepts the IDF table from signals.ts", () => {
    const found = findSimilarRepos("wez/wezterm", LANDSCAPE, { corpusIdf: buildCorpusIdf(LANDSCAPE) });
    expect(found.map((f) => f.repo).sort()).toEqual(["alacritty/alacritty", "raphamorim/rio"]);
  });

  it("prefers dense vectors and falls back per pair when they are not comparable", () => {
    const found = findSimilarRepos("alacritty/alacritty", LANDSCAPE, {
      denseVectors: {
        "alacritty/alacritty": [1, 0, 0],
        "sqlfluff/sqlfluff": [0.9, 0.1, 0],
        "wez/wezterm": [0, 1, 0],
        "raphamorim/rio": [1, 0],
      },
    });
    // sqlfluff wins on dense, wezterm loses on dense, rio (other dimension) is sparse.
    expect(found.map((f) => f.repo)).toEqual(["sqlfluff/sqlfluff", "raphamorim/rio"]);
    expect(found[0].sharedTerms).toEqual([]);
  });

  it("uses the sparse engine when the target has no dense vector", () => {
    const found = findSimilarRepos("alacritty/alacritty", LANDSCAPE, {
      denseVectors: { "sqlfluff/sqlfluff": [1, 0] },
    });
    expect(found).toEqual(findSimilarRepos("alacritty/alacritty", LANDSCAPE));
  });
});

describe("clusterSimilarRepos", () => {
  it("groups competitors without mixing in unrelated tools", () => {
    const clusters = clusterSimilarRepos(LANDSCAPE);
    expect(clusters.map((c) => c.repos)).toEqual([
      ["alacritty/alacritty", "wez/wezterm", "raphamorim/rio"],
      ["open-webui/open-webui", "lobehub/lobe-chat"],
    ]);
    expect(clusters.map((c) => c.representative)).toEqual(["alacritty/alacritty", "open-webui/open-webui"]);
    expect(clusters[0].labelTerms.join(" ")).toContain("terminal");
    expect(clusters[1].labelTerms.join(" ")).toContain("ollama");
  });

  it("does not depend on key order", () => {
    const reversed = Object.fromEntries(Object.entries(LANDSCAPE).reverse());
    expect(clusterSimilarRepos(reversed)).toEqual(clusterSimilarRepos(LANDSCAPE));
  });

  it("honours minClusterSize and threshold", () => {
    expect(clusterSimilarRepos(LANDSCAPE, { minClusterSize: 3 })).toHaveLength(1);
    expect(clusterSimilarRepos(LANDSCAPE, { threshold: 1.01 })).toEqual([]);
    expect(clusterSimilarRepos({})).toEqual([]);
  });

  it("does not link repos over one coincidental word", () => {
    const repos = record(repo("a/kernel", "Linux kernel compiled", "C"), repo("b/widgets", "Compiled widgets", "Zig"));
    expect(clusterSimilarRepos(repos, { threshold: 0.01 })).toEqual([]);
  });

  it("prefers a maintained representative over a more starred archived one", () => {
    const repos = { ...LANDSCAPE };
    repos["alacritty/alacritty"] = { ...repos["alacritty/alacritty"], archived: true };
    expect(clusterSimilarRepos(repos)[0].representative).toBe("wez/wezterm");
  });

  it("uses dense vectors and does not chain A~B~C into one group", () => {
    const repos = record(repo("x/a", "", "", [], 3), repo("x/b", "", "", [], 2), repo("x/c", "", "", [], 1), repo("x/d", ""));
    const at = (degrees: number) => [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
    // Neighbours are 30 degrees apart; only adjacent ones reach cos 0.8.
    const denseVectors = { "x/a": at(0), "x/b": at(30), "x/c": at(60), "x/d": at(90) };
    const clusters = clusterSimilarRepos(repos, { denseVectors, threshold: 0.8 });
    expect(clusters.map((c) => c.repos)).toEqual([["x/a", "x/b", "x/c"]]);
    expect(clusters[0].labelTerms).toEqual([]);
  });
});

class FakeHttp implements HttpPort {
  calls: Array<{ url: string; body: Record<string, unknown>; req: HttpRequest }> = [];
  constructor(private readonly handler: (url: string, body: Record<string, unknown>) => HttpResponse | Promise<HttpResponse>) {}
  async request(req: HttpRequest): Promise<HttpResponse> {
    const body = JSON.parse(req.body ?? "{}") as Record<string, unknown>;
    this.calls.push({ url: req.url, body, req });
    return this.handler(req.url, body);
  }
}

const reply = (status: number, body: unknown): HttpResponse => ({
  status,
  headers: {},
  text: typeof body === "string" ? body : JSON.stringify(body),
});

describe("fetchOllamaEmbeddings", () => {
  const base = { baseUrl: "http://127.0.0.1:11434", model: "nomic-embed-text" };
  const inputs = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));

  it("batches /api/embed calls by 16 and keeps input order", async () => {
    const http = new FakeHttp((_url, body) =>
      reply(200, { embeddings: (body.input as string[]).map((text) => [Number(text), 1]) }),
    );
    const result = await fetchOllamaEmbeddings(http, { ...base, inputs: inputs(35), timeoutMs: 5_000 });
    expect(result).toEqual({ ok: true, vectors: inputs(35).map((text) => [Number(text), 1]) });
    expect(http.calls.map((c) => (c.body.input as string[]).length)).toEqual([16, 16, 3]);
    expect(http.calls[0].url).toBe("http://127.0.0.1:11434/api/embed");
    expect(http.calls[0].body.model).toBe("nomic-embed-text");
    expect(http.calls[0].req.timeoutMs).toBe(5_000);
  });

  it.each(["/", "/v1", "/v1/", "/api", "/api/embed", "/api/chat"])("normalizes a base URL ending in %s", async (suffix) => {
    const http = new FakeHttp(() => reply(200, { embeddings: [[1]] }));
    await fetchOllamaEmbeddings(http, { ...base, baseUrl: base.baseUrl + suffix, inputs: ["a"] });
    expect(http.calls[0].url).toBe("http://127.0.0.1:11434/api/embed");
  });

  it("falls back to /api/embeddings and does not retry the missing route", async () => {
    const http = new FakeHttp((url, body) =>
      url.endsWith("/api/embed") ? reply(404, "404 page not found") : reply(200, { embedding: [Number(body.prompt), 2] }),
    );
    const result = await fetchOllamaEmbeddings(http, { ...base, inputs: inputs(18) });
    expect(result).toEqual({ ok: true, vectors: inputs(18).map((text) => [Number(text), 2]) });
    expect(http.calls.filter((c) => c.url.endsWith("/api/embed"))).toHaveLength(1);
    expect(http.calls.filter((c) => c.url.endsWith("/api/embeddings"))).toHaveLength(18);
  });

  it("reports a missing model without trying the legacy endpoint", async () => {
    const http = new FakeHttp(() => reply(404, { error: 'model "nope" not found, try pulling it first' }));
    const result = await fetchOllamaEmbeddings(http, { ...base, inputs: ["a"] });
    expect(result).toMatchObject({ ok: false, code: "model_not_found", status: 404 });
    expect(http.calls).toHaveLength(1);
  });

  it("returns errors for network and server failures", async () => {
    const offline = new FakeHttp(() => Promise.reject(new TypeError("fetch failed")));
    expect(await fetchOllamaEmbeddings(offline, { ...base, inputs: ["a"] })).toEqual({
      ok: false,
      code: "network",
      message: "fetch failed",
    });
    const broken = new FakeHttp(() => reply(500, { error: "out of memory" }));
    expect(await fetchOllamaEmbeddings(broken, { ...base, inputs: ["a"] })).toEqual({
      ok: false,
      code: "http_error",
      message: "out of memory",
      status: 500,
    });
  });

  it("times out even when the port never settles, and aborts the request", async () => {
    const http = new FakeHttp(() => new Promise(() => {}));
    const result = await fetchOllamaEmbeddings(http, { ...base, inputs: ["a"], timeoutMs: 20 });
    expect(result).toMatchObject({ ok: false, code: "timeout" });
    expect(http.calls[0].req.signal?.aborted).toBe(true);
  });

  it("maps an abort raised by the port's own timer to a timeout", async () => {
    const http = new FakeHttp(() => Promise.reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    expect(await fetchOllamaEmbeddings(http, { ...base, inputs: ["a"] })).toMatchObject({ ok: false, code: "timeout" });
  });

  it("honours caller cancellation before and during a request", async () => {
    const http = new FakeHttp(() => new Promise(() => {}));
    const controller = new AbortController();
    const pending = fetchOllamaEmbeddings(http, { ...base, inputs: ["a"], signal: controller.signal });
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, code: "aborted" });
    expect(await fetchOllamaEmbeddings(http, { ...base, inputs: ["a"], signal: controller.signal })).toMatchObject({
      ok: false,
      code: "aborted",
    });
    expect(http.calls).toHaveLength(1);
  });

  it.each([
    ["non-JSON", "<html>"],
    ["wrong count", { embeddings: [[1], [2]] }],
    ["empty vector", { embeddings: [[]] }],
    ["non-numeric values", { embeddings: [[1, null]] }],
  ])("rejects a malformed response: %s", async (_label, body) => {
    const http = new FakeHttp(() => reply(200, body));
    expect(await fetchOllamaEmbeddings(http, { ...base, inputs: ["a"] })).toMatchObject({
      ok: false,
      code: "invalid_response",
    });
  });

  it("rejects mixed dimensions, missing config, and skips empty input", async () => {
    const http = new FakeHttp(() => reply(200, { embeddings: [[1], [1, 2]] }));
    expect(await fetchOllamaEmbeddings(http, { ...base, inputs: ["a", "b"] })).toMatchObject({ code: "invalid_response" });
    expect(await fetchOllamaEmbeddings(http, { ...base, model: " ", inputs: ["a"] })).toMatchObject({ code: "invalid_config" });
    expect(await fetchOllamaEmbeddings(http, { ...base, inputs: [] })).toEqual({ ok: true, vectors: [] });
    expect(http.calls).toHaveLength(1);
  });
});

describe("performance with 500 repos", () => {
  // Generous ceilings: they catch complexity regressions, not slow CI machines.
  const CATEGORIES = ["terminal emulator gpu", "vector database embedding", "kubernetes cluster monitor", "markdown note editor", "video codec player"];
  const many = record(
    ...Array.from({ length: 500 }, (_, i) =>
      repo(`org${i}/proj${i}`, `${CATEGORIES[i % 5]} variant${i} feature${i % 37}`, ["Rust", "Go"][i % 2], [CATEGORIES[i % 5].split(" ")[0]], i),
    ),
  );

  it("finds and clusters quickly, without crossing categories", () => {
    const started = performance.now();
    const similar = findSimilarRepos("org0/proj0", many, { topK: 10 });
    const clusters = clusterSimilarRepos(many);
    expect(performance.now() - started).toBeLessThan(4_000);

    const categoryOf = (name: string) => Number(name.split("proj")[1]) % 5;
    expect(similar).toHaveLength(10);
    expect(similar.every((s) => categoryOf(s.repo) === 0)).toBe(true);
    expect(clusters.length).toBeGreaterThanOrEqual(5);
    for (const cluster of clusters) expect(new Set(cluster.repos.map(categoryOf)).size).toBe(1);
    const assigned = clusters.flatMap((c) => c.repos);
    expect(new Set(assigned).size).toBe(assigned.length);
  });

  it("stays bounded when every repo shares the same terms", () => {
    const same = record(...Array.from({ length: 500 }, (_, i) => repo(`o${i}/clone`, "terminal emulator gpu")));
    const started = performance.now();
    const clusters = clusterSimilarRepos(same);
    expect(performance.now() - started).toBeLessThan(4_000);
    expect(clusters.flatMap((c) => c.repos)).toHaveLength(500);
  });
});
