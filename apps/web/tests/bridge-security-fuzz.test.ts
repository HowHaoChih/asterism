/** Red-team requests against the real bridge middleware, over a real HTTP socket. */
import http from "node:http";
import https from "node:https";
import type { AddressInfo, LookupFunction } from "node:net";
import zlib from "node:zlib";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_PROXY_RESPONSE_BYTES,
  MAX_REQUEST_HEADERS,
  createLocalBridgeMiddleware,
  evaluateRedirectPolicy,
  fetchPinned,
  isBlockedIpAddress,
  resolveInjectedAuthHeaders,
  validateProxyTarget,
  validateProxyTargetWithDns,
  type DnsLookupFn,
  type LocalBridgeOptions,
} from "../server/local-bridge";

const GITHUB_TOKEN = "ghp_LOCALBRIDGESECRET0123456789";
const LLM_KEY = "sk-LOCALBRIDGELLMSECRET0123456789";
const API = "https://api.github.com";

interface Reply {
  status: number;
  raw: string;
}

const upstream = vi.fn<typeof fetch>();
let server: http.Server;
let port = 0;

beforeAll(async () => {
  const middleware = createLocalBridgeMiddleware({
    env: { GITHUB_TOKEN, OPENAI_API_KEY: LLM_KEY },
    fetchImpl: upstream,
    dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    getFollowConfig: () => ({ summary: null, referencedEnvVars: [] }),
  });
  server = http.createServer((req, res) => middleware(req, res, () => res.writeHead(404).end()));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as { port: number }).port;
});
afterAll(() => new Promise<void>((resolve) => void server.close(() => resolve())));
beforeEach(() => {
  upstream.mockReset();
  upstream.mockImplementation(async () => new Response("{}", { status: 200 }));
});

function send(body: string, over: { method?: string; path?: string; headers?: Record<string, string>; port?: number } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: over.port ?? port,
        method: over.method ?? "POST",
        path: over.path ?? "/api/local/proxy",
        headers: { "Content-Type": "application/json", ...over.headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf-8");
          resolve({ status: res.statusCode ?? 0, raw: JSON.stringify(res.headers) + text });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

const proxy = (payload: Record<string, unknown>) => send(JSON.stringify({ auth: { kind: "github" }, ...payload }));

/** Refused by the bridge itself, before anything is sent, and without echoing a secret. */
function expectRefused(reply: Reply, label?: string): void {
  expect(reply.status, label).toBeGreaterThanOrEqual(400);
  expect(reply.status, label).toBeLessThan(500);
  expect(reply.raw, label).not.toContain(GITHUB_TOKEN);
  expect(reply.raw, label).not.toContain(LLM_KEY);
  expect(upstream, label).not.toHaveBeenCalled();
}

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];

describe("SSRF and URL parser confusion", () => {
  const TARGETS = [
    "https://api.github.com@evil.com/user",
    "https://api.github.com:pass@evil.com/user",
    "https://api.github.com%40evil.com/user",
    "https://api.github.com.evil.com/user",
    "https://evil.com#api.github.com",
    "https://evil.com?https://api.github.com/user",
    "https://evil.com/api.github.com/user",
    "https://evil.com\\@api.github.com/user",
    "https://api.github.com\\@evil.com/user",
    "https://user@api.github.com/user",
    "https://user:pass@api.github.com/user",
    "https://:pass@api.github.com/user",
    "https://api.github.com:8443/user",
    "https://api.github.com:443/user",
    "https://api.github.com:80/user",
    "https://api.github.com:/user",
    "https://api.github.com:99999/user",
    "https://api.github.com./user",
    "https://api.github.com。evil.com/user",
    "http://api.github.com/user",
    "//api.github.com/user",
    "https:api.github.com/user",
    "https:\\\\api.github.com\\user",
    "https:///api.github.com/user",
    "javascript:alert(1)//api.github.com/user",
    "file:///etc/passwd",
    "ftp://api.github.com/user",
    "https://127.0.0.1/user",
    "https://2130706433/user",
    "https://0x7f.1/user",
    "https://[::ffff:169.254.169.254]/latest/meta-data",
    "http://169.254.169.254/latest/meta-data",
    "http://localhost:11434/api/tags",
  ];
  it.each(TARGETS)("refuses %s with every method", async (url) => {
    for (const method of METHODS) expectRefused(await proxy({ url, method }), method);
  });

  const PATHS = [
    "/users/../user",
    "/users/./x",
    "/users/x/..",
    "/users/%2e%2e/user",
    "/users/%2E%2e/user",
    "/users/.%2e/user",
    "/users/%2e/x",
    "/users/%2e%2e%2fuser",
    "/users/a%2fb",
    "/users/a%2Fb",
    "/users/a%5cb",
    "/users/a%252fb",
    "/users/%252e%252e/user",
    "/users/a\\..\\user",
    "\\users\\x",
    "/user\\",
    "/users/%00",
    "/users/x%0d%0aX-Evil:1",
  ];
  it.each(PATHS)("refuses the path %s with every method", async (path) => {
    for (const method of METHODS) expectRefused(await proxy({ url: API + path, method }), method);
  });

  it.each([
    " https://api.github.com/user",
    "https://api.github.com/user ",
    "\thttps://api.github.com/user",
    "https://api.github.com/user\r\nX-Evil: 1",
    "https://api.github.com/user HTTP/1.1\r\nHost: evil.com",
    "https://api.git\nhub.com/user",
    "https://api.github.com/us\ter",
    "ht\ntps://api.github.com/user",
    "https://api.github.com/user\u0000",
  ])("refuses whitespace and control characters in %j", async (url) => {
    for (const method of METHODS) expectRefused(await proxy({ url, method }), method);
  });

  it("still forwards the reads the app performs", async () => {
    for (const path of [
      "/user",
      "/users/antfu/starred?per_page=100&sort=created&direction=desc",
      "/repos/a/.github/contents/docs/..readme.md",
      "/repos/a/b/contents/my file.md",
      "/search/repositories?q=a%2Fb+stars%3A%3E10&sort=stars",
      "/users/antfu/starred?after=..%2F",
    ]) {
      upstream.mockClear();
      expect((await proxy({ url: API + path })).status, path).toBe(200);
      const [, init] = upstream.mock.calls[0];
      expect(init?.headers).toEqual({ Authorization: `Bearer ${GITHUB_TOKEN}` });
    }
  });

  it("agrees with itself for random mixtures: the token only goes to one spelling of the API", () => {
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const parts = ["https:", "//", "/", "\\", "@", ":", "443", "api.github.com", ".evil.com", "evil.com", "#", "?", "..", "%2e", "%2f", " ", "\n", "user"];
    for (let i = 0; i < 20_000; i++) {
      const tail = Array.from({ length: 1 + next(6) }, () => parts[next(parts.length)]).join("");
      const url = (i % 2 ? API : "") + tail;
      const check = validateProxyTarget(url, "github");
      if (!check.ok) continue;
      expect(check.url.origin, url).toBe(API);
      expect(url, url).toMatch(/^https:\/\/api\.github\.com(?:[/?#]|$)/);
      expect(url.split(/[?#]/)[0], url).not.toMatch(/[\\\n]|\/(?:\.|%2e){1,2}(?:\/|$)|%2f/i);
    }
  });
});

describe("write allowlist", () => {
  it.each([
    ["DELETE", "/repos/a/b"],
    ["PUT", "/repos/a/b/contents/x"],
    ["POST", "/user/repos"],
    ["PATCH", "/repos/a/b"],
    ["PATCH", "/user"],
    ["DELETE", "/user/starred"],
    ["PUT", "/user/starred/a/b/../../../../repos/a/b"],
    ["PUT", "/user/starred/a/%2e%2e"],
    ["PUT", "/user/starred/a%2fb/c"],
    ["DELETE", "/user/starred/a/b?_method=PUT"],
    ["DELETE", "/gists/aa5a315d61ae9438b18d"],
    ["POST", "/graphql/"],
    ["POST", "/graphql?x=1"],
    ["POST", "/GraphQL"],
    ["POST", "/repos/a/b/issues"],
    ["PUT", "//user/starred/a/b"],
  ])("refuses %s %s, in any letter case", async (method, path) => {
    for (const variant of [method, method.toLowerCase(), method[0] + method.slice(1).toLowerCase()]) {
      expectRefused(await proxy({ url: API + path, method: variant }), variant);
      expectRefused(await proxy({ url: API + path, method: variant, auth: undefined }), `${variant} without auth`);
    }
  });

  it.each([
    "a/b", "..", ".", "a..b", "../starred", "%2e%2e", "a%2fb", "a%252fb", "a\\b", "a b", "a\r\nb", "", "a".repeat(40),
    "-abc", "abc-", "-", "a_b", "ａｂｃ", "a?x", "a#x", "a;b", "__proto__",
  ])("refuses to follow the invalid username %j", async (name) => {
    for (const method of ["PUT", "DELETE"]) {
      expectRefused(await proxy({ url: `${API}/user/following/${name}`, method }), method);
    }
  });
});

describe("header attacks", () => {
  it("drops method and URL overrides in any spelling", async () => {
    const names = [
      "x-http-method-override", "X-HTTP-Method-Override", "X-HTTP-METHOD", "X-Method-Override", "x-mEtHoD-oVeRrIdE",
      "X-Original-URL", "x-original-url", "X-Rewrite-URL", "X-REWRITE-URL", "X_HTTP_Method_Override", "X_Original_URL",
      "Host", "Cookie", "Transfer-Encoding", "Content-Length", "Connection",
    ];
    for (const name of names) {
      upstream.mockClear();
      const reply = await proxy({
        url: `${API}/graphql`,
        method: "POST",
        body: JSON.stringify({ query: "{ viewer { login } }" }),
        headers: { [name]: name.toLowerCase().endsWith("url") ? "/repos/a/b" : "DELETE" },
      });
      expect(reply.status, name).toBe(200);
      expect(reply.raw, name).not.toContain(GITHUB_TOKEN);
      expect(upstream.mock.calls[0][1]?.headers, name).toEqual({ Authorization: `Bearer ${GITHUB_TOKEN}` });
    }
  });

  it.each([
    ["X-A", "1\r\nX-HTTP-Method-Override: DELETE"],
    ["X-A", "1\nHost: evil.com"],
    ["X-A", "1\rx"],
    ["X-A", "1\u0000"],
    ["X-A\r\nX-HTTP-Method-Override", "DELETE"],
    ["X-HTTP-Method-Override ", "DELETE"],
    ["X-A:", "1"],
    ["X A", "1"],
    ["", "1"],
  ])("refuses the header %j: %j", async (name, value) => {
    expectRefused(await proxy({ url: `${API}/user`, headers: { [name]: value } }));
  });

  it.each<Record<string, string>>([
    { Host: "evil.com" },
    { Host: "127.0.0.1.evil.com" },
    { Host: "localhost@evil.com" },
    { Origin: "https://evil.com" },
    { Origin: "http://localhost.evil.com" },
    { Origin: "null" },
    { "Sec-Fetch-Site": "cross-site" },
    { "Sec-Fetch-Site": "same-site" },
  ])("refuses a foreign page sending %j", async (headers) => {
    expectRefused(await send(JSON.stringify({ url: `${API}/user`, auth: { kind: "github" } }), { headers }));
    expectRefused(await send("", { method: "GET", path: "/api/local/bootstrap", headers }));
  });
});

describe("malformed payloads", () => {
  it.each([
    "null", "[]", "5", '"x"', "{", "{}", '{"url":null}', '{"url":["https://api.github.com/user"]}', '{"url":" "}',
    '{"__proto__":{"url":"https://api.github.com/user","auth":{"kind":"github"}}}', "[".repeat(100_000), "\u0000",
  ])("refuses the payload %#", async (body) => {
    expectRefused(await send(body));
  });

  it.each([5, {}, [], true])("refuses the env var name %j", async (envVar) => {
    expectRefused(await proxy({ url: "https://api.openai.com/v1/models", auth: { kind: "llm", envVar } }));
  });

  it.each(["GITHUB_TOKEN", "GH_TOKEN", " GITHUB_TOKEN ", "PATH", "__proto__", "constructor", "OPENAI_API_KEY"])(
    "refuses to send %s to another origin",
    async (envVar) => {
      expectRefused(await proxy({ url: "https://evil.com/v1", method: "POST", auth: { kind: "llm", envVar } }));
    },
  );

  it("never injects a token for an unknown auth kind", async () => {
    for (const kind of ["GitHub", "GITHUB", "github ", "__proto__", 1, null]) {
      upstream.mockClear();
      const reply = await proxy({ url: `${API}/user`, auth: { kind } });
      expect(reply.raw).not.toContain(GITHUB_TOKEN);
      for (const [, init] of upstream.mock.calls) expect(init?.headers).toEqual({});
    }
  });

  it("answers an oversized body with a 4xx instead of dropping the connection", async () => {
    // Only gist writes may exceed 2 MB, and never 8 MB.
    for (const [mib, path] of [[2.1, "graphql"], [6, "graphql"], [8.1, "gists"]] as const) {
      const body = JSON.stringify({ url: `${API}/${path}`, method: "POST", body: "x".repeat(mib * 1024 * 1024), auth: { kind: "github" } });
      expectRefused(await send(body), `${mib} MiB`);
      // The connection is pooled, so a destroyed socket would break the next request.
      expect((await proxy({ url: `${API}/user` })).status, `after ${mib} MiB`).toBe(200);
      upstream.mockClear();
    }
  });
});

describe("token containment", () => {
  it("masks a token echoed by the upstream or by a network error", async () => {
    upstream.mockResolvedValueOnce(new Response(`bad ${GITHUB_TOKEN}`, { status: 401, headers: { "x-echo": `Bearer ${GITHUB_TOKEN}` } }));
    const echoed = await proxy({ url: `${API}/user` });
    expect(echoed.raw).toContain("[REDACTED]");
    expect(echoed.raw).not.toContain(GITHUB_TOKEN);
    upstream.mockRejectedValueOnce(new Error(`connect failed for ${GITHUB_TOKEN}`));
    const failed = await proxy({ url: `${API}/user` });
    expect(failed.status).toBe(502);
    expect(failed.raw).not.toContain(GITHUB_TOKEN);
  });

  it("drops the token on every redirect that leaves the API origin", async () => {
    for (const location of ["https://evil.com/", "//evil.com/", "https://api.github.com.evil.com/", "https://api.github.com:8443/", "/\\evil.com/"]) {
      upstream.mockReset();
      upstream.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location } }));
      upstream.mockImplementation(async () => new Response("{}"));
      await proxy({ url: `${API}/user`, headers: { Accept: "x" } });
      expect(upstream, location).toHaveBeenCalledTimes(2);
      expect(upstream.mock.calls[1][1]?.headers, location).toEqual({ Accept: "x" });
    }
    const url = new URL(`${API}/user`);
    expect(evaluateRedirectPolicy({ initialUrl: url, currentUrl: url, location: "http://api.github.com/", hasAuth: true, ollama: false }).ok).toBe(false);
  });

  it("does not reveal secrets through bootstrap", async () => {
    const reply = await send("", { method: "GET", path: "/api/local/bootstrap" });
    expect(reply.status).toBe(200);
    expect(reply.raw).not.toContain(GITHUB_TOKEN);
    expect(reply.raw).not.toContain(LLM_KEY);
  });
});

// The ranges below are checked by the desktop shell too (`security.rs`, "Red team").

describe("SSRF address ranges", () => {
  const REFUSED: Array<[string, string[]]> = [
    ["this network", ["0.0.0.0", "0.255.255.255"]],
    ["private and shared IPv4", ["10.255.255.255", "172.31.255.255", "192.168.0.0", "100.127.255.255"]],
    ["IPv4 loopback and link-local", ["127.255.255.255", "169.254.170.2"]],
    ["TEST-NET-1", ["192.0.2.0", "192.0.2.255"]],
    ["TEST-NET-2", ["198.51.100.0", "198.51.100.255"]],
    ["TEST-NET-3", ["203.0.113.0", "203.0.113.255"]],
    ["protocol assignments", ["192.0.0.0", "192.0.0.171", "192.0.0.255"]],
    ["Oracle Cloud metadata", ["192.0.0.192", "[::ffff:192.0.0.192]"]],
    ["6to4 relays", ["192.88.99.0", "192.88.99.255"]],
    ["benchmarking and fake-ip", ["198.18.0.0", "198.19.255.255"]],
    ["the Azure host endpoint", ["168.63.129.16", "[::ffff:168.63.129.16]"]],
    ["IPv4 multicast, reserved and broadcast", ["224.0.0.0", "240.0.0.0", "255.255.255.255"]],
    ["IPv6 unspecified and loopback", ["[::]", "[::1]", "[0:0:0:0:0:0:0:1]"]],
    ["IPv6 link-local", ["[fe80::]", "[febf:ffff::1]"]],
    ["IPv6 site-local", ["[fec0::1]", "[feff:ffff::1]"]],
    ["IPv6 unique-local and metadata", ["[fc00::]", "[fdff:ffff::1]", "[fd00:ec2::254]", "[fd20:ce::254]"]],
    ["IPv6 multicast", ["[ff00::]", "[ff02::1]"]],
    ["IPv6 documentation", ["[2001:db8::1]", "[2001:db8:ffff::1]", "[3fff::1]", "[3fff:fff::1]"]],
    ["IPv6 protocol assignments", ["[2001:2::1]", "[2001:10::1]", "[2001:20::1]", "[2001:1ff:ffff::1]"]],
    ["IPv6 outside global unicast", ["[100::1]", "[5f00::1]", "[1fff:ffff::1]", "[4000::1]", "[::1:0:0:1]"]],
    ["Teredo", ["[2001::]", "[2001::1]", "[2001:0:4136:e378:8000:63bf:80ff:fffe]"]],
    ["6to4 to a private host", ["[2002:7f00:1::]", "[2002:a9fe:a9fe::1]", "[2002:a00:1::1]", "[2002:c0a8:101:1::1]"]],
    ["IPv4-mapped", ["[::ffff:10.0.0.1]", "[::ffff:198.18.0.1]", "[::FFFF:7F00:1]"]],
    ["IPv4-compatible", ["[::127.0.0.1]", "[::169.254.169.254]", "[::2]"]],
    ["IPv4-translated", ["[::ffff:0:127.0.0.1]", "[::ffff:0:a9fe:a9fe]"]],
    ["NAT64 to a private host", ["[64:ff9b::127.0.0.1]", "[64:ff9b::a9fe:a9fe]"]],
    ["local-use NAT64", ["[64:ff9b:1::8.8.8.8]", "[64:ff9b:1::1]"]],
    ["ISATAP to a private host", ["[2606:4700::5efe:10.0.0.1]", "[2606:4700::200:5efe:192.168.0.1]", "[2002:808:808::5efe:127.0.0.1]"]],
  ];
  it.each(REFUSED)("refuses %s", async (_name, hosts) => {
    for (const host of hosts) {
      expect(isBlockedIpAddress(host), host).toBe(true);
      for (const scheme of ["http", "https"]) {
        expect(validateProxyTarget(`${scheme}://${host}/`).ok, host).toBe(false);
        expectRefused(await proxy({ url: `${scheme}://${host}/`, auth: undefined }), host);
      }
    }
  });

  it.each([
    ["localhost.localdomain", "LOCALHOST.LocalDomain.", "localdomain", "a.localdomain"],
    ["ip6-localhost", "ip6-loopback", "localhost.", "localhost..", "a.b.localhost."],
    ["metadata.", "METADATA.Google.Internal", "instance-data.ec2.internal", "Printer.LOCAL.", ".", ".."],
    ["192.0.2.1.", "0xc0.0.0.192", "168.4161808", "3405803777", "0300.0.2.1", "２０３.0.113.1"],
  ])("refuses the internal names and spellings %s, %s, ...", async (...hosts) => {
    for (const host of hosts) expectRefused(await proxy({ url: `http://${host}/`, auth: undefined }), host);
  });

  it("keeps the public neighbours of every range reachable", () => {
    for (const host of [
      "1.0.0.0", "9.255.255.255", "11.0.0.0", "100.63.255.255", "100.128.0.0", "169.253.255.255", "172.32.0.0",
      "191.255.255.255", "192.0.1.255", "192.0.3.0", "192.88.98.255", "192.88.100.0", "198.17.255.255", "198.20.0.0",
      "198.51.99.255", "198.51.101.0", "203.0.112.255", "203.0.114.0", "168.63.129.15", "168.63.129.17", "223.255.255.255",
      "[2606:4700:4700::1111]", "[2001:4860:4860::8888]", "[2001:200::1]", "[2001:db7::1]", "[2001:db9::1]", "[3fff:1000::1]",
      "[2002:808:808::1]", "[64:ff9b::140.82.121.6]", "[::ffff:8.8.8.8]", "[::ffff:0:8.8.8.8]", "[2606:4700::5efe:8.8.8.8]",
      "notlocalhost", "mylocaldomain", "localdomain.example", "internal.example.com",
    ]) {
      expect(validateProxyTarget(`https://${host}/`).ok, host).toBe(true);
    }
  });

  it("matches the special-purpose registry for every IPv4 /16, also when embedded in IPv6", () => {
    // [network, prefix length], written independently of the implementation.
    const special: Array<[number[], number]> = [
      [[0, 0, 0, 0], 8], [[10, 0, 0, 0], 8], [[100, 64, 0, 0], 10], [[127, 0, 0, 0], 8], [[169, 254, 0, 0], 16],
      [[172, 16, 0, 0], 12], [[192, 0, 0, 0], 24], [[192, 0, 2, 0], 24], [[192, 88, 99, 0], 24], [[192, 168, 0, 0], 16],
      [[198, 18, 0, 0], 15], [[198, 51, 100, 0], 24], [[203, 0, 113, 0], 24], [[224, 0, 0, 0], 3],
    ];
    const toInt = ([a, b, c, d]: number[]) => ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
    const wrong: string[] = [];
    for (let prefix = 0; prefix <= 0xffff; prefix++) {
      const [a, b] = [prefix >> 8, prefix & 0xff];
      const split = special.some(([net, len]) => len > 16 && net[0] === a && net[1] === b);
      for (let c = 0; c <= 255; c += split ? 1 : 255) {
        const expected = special.some(([net, len]) => (toInt([a, b, c, 9]) ^ toInt(net)) >>> (32 - len) === 0);
        const [high, low] = [prefix.toString(16), ((c << 8) | 9).toString(16)];
        for (const ip of [
          `${a}.${b}.${c}.9`, `::ffff:${high}:${low}`, `::ffff:0:${high}:${low}`, `64:ff9b::${high}:${low}`, `2002:${high}:${low}::1`,
        ]) {
          if (isBlockedIpAddress(ip) !== expected) wrong.push(ip);
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe("DNS answers", () => {
  const resolveTo = (...addresses: string[]) =>
    validateProxyTargetWithDns("https://host.example/", {
      env: {},
      dnsLookup: async () => addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
    });

  it.each([
    "192.0.2.1", "198.51.100.1", "203.0.113.1", "192.0.0.192", "192.88.99.1", "168.63.129.16", "100.64.0.1",
    "2002:7f00:1::", "2001::1", "::ffff:0:10.0.0.1", "::ffff:198.18.0.1", "64:ff9b:1::1", "fec0::1", "fe80::1%eth0",
    "2606:4700::5efe:10.0.0.1", "", "host.example", "010.8.8.8",
  ])("refuses the answer %j, even next to a public address", async (answer) => {
    expect(await resolveTo("93.184.216.34", answer)).toMatchObject({ ok: false, status: 403 });
    expect(await resolveTo(answer, "93.184.216.34")).toMatchObject({ ok: false, status: 403 });
  });

  it("accepts fake-ip answers from Clash and Surge, but not the same address in a URL", async () => {
    for (const address of ["198.18.0.5", "198.19.255.254"]) {
      expect(await resolveTo(address), address).toMatchObject({ ok: true, addresses: [address] });
      expect(await resolveTo(address, "10.0.0.1"), address).toMatchObject({ ok: false });
      expect(validateProxyTarget(`https://${address}/`).ok, address).toBe(false);
    }
  });

  it("returns every accepted address to connect to, and none when nothing was resolved", async () => {
    expect(await resolveTo("93.184.216.34", "2606:4700::1111")).toMatchObject({ addresses: ["93.184.216.34", "2606:4700::1111"] });
    const dnsLookup = vi.fn<DnsLookupFn>();
    for (const url of ["https://8.8.8.8/", "https://[2606:4700::1111]/", "http://127.0.0.1:11434/api/chat"]) {
      expect(await validateProxyTargetWithDns(url, { env: {}, dnsLookup }), url).toMatchObject({ ok: true, addresses: [] });
    }
    expect(dnsLookup).not.toHaveBeenCalled();
  });
});

const closers: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const close of closers.splice(0)) close();
});

async function listen(handler: http.RequestListener): Promise<number> {
  const local = http.createServer(handler);
  await new Promise<void>((resolve) => local.listen(0, "127.0.0.1", resolve));
  closers.push(() => {
    local.closeAllConnections();
    local.close();
  });
  return (local.address() as AddressInfo).port;
}

const listenBridge = (options: LocalBridgeOptions) => {
  const middleware = createLocalBridgeMiddleware({ env: {}, getFollowConfig: () => ({ summary: null, referencedEnvVars: [] }), ...options });
  return listen((req, res) => middleware(req, res, () => res.writeHead(404).end()));
};

describe("DNS pinning", () => {
  const PUBLIC = "93.184.216.34";

  /** Answers every connection of the bridge from `upstreamPort`, and records where it wanted to go. */
  function interceptConnections(upstreamPort: number) {
    const hops: Array<{ host: string; addresses: unknown; servername?: string }> = [];
    const original = http.request;
    const intercept = (url: URL, options: https.RequestOptions, onResponse: (res: http.IncomingMessage) => void) => {
      const lookup = options.lookup as LookupFunction;
      lookup(url.hostname, { all: true }, (_err, addresses) => {
        hops.push({ host: url.hostname, addresses, servername: options.servername });
      });
      return original(
        { host: "127.0.0.1", port: upstreamPort, path: url.pathname, method: options.method, headers: { host: url.host, ...(options.headers as object) } },
        onResponse,
      );
    };
    const pick = (real: (...args: never[]) => unknown) => (...args: unknown[]) =>
      args[0] instanceof URL ? intercept(...(args as Parameters<typeof intercept>)) : real(...(args as never[]));
    vi.spyOn(http, "request").mockImplementation(pick(original) as typeof http.request);
    vi.spyOn(https, "request").mockImplementation(pick(https.request) as typeof https.request);
    return hops;
  }

  /** A hostile resolver: a public address first, loopback from then on. */
  const rebinding = () =>
    vi.fn<DnsLookupFn>(async () => [{ address: "127.0.0.1", family: 4 }]).mockResolvedValueOnce([{ address: PUBLIC, family: 4 }]);

  it.each(["http", "https"])("resolves an %s host once and connects to the checked address", async (scheme) => {
    const hops = interceptConnections(await listen((req, res) => res.end(req.headers.host)));
    const dnsLookup = rebinding();
    const bridge = await listenBridge({ dnsLookup });
    const reply = await send(JSON.stringify({ url: `${scheme}://rebind.example/x` }), { port: bridge });
    expect(reply.status).toBe(200);
    expect(reply.raw).toContain("rebind.example");
    expect(dnsLookup).toHaveBeenCalledTimes(1);
    expect(hops).toEqual([{ host: "rebind.example", addresses: [{ address: PUBLIC, family: 4 }], servername: "rebind.example" }]);
  });

  it("checks and pins every redirect hop separately", async () => {
    const hops = interceptConnections(
      await listen((req, res) => (req.url === "/a" ? res.writeHead(302, { location: "https://second.example/b" }).end() : res.end("done"))),
    );
    const answers: Record<string, string> = { "first.example": PUBLIC, "second.example": "2606:4700::1111" };
    const bridge = await listenBridge({ dnsLookup: async (host) => [{ address: answers[host], family: 0 }] });
    expect((await send(JSON.stringify({ url: "https://first.example/a" }), { port: bridge })).raw).toContain("done");
    expect(hops.map((hop) => hop.addresses)).toEqual([[{ address: PUBLIC, family: 4 }], [{ address: "2606:4700::1111", family: 6 }]]);
  });

  it("refuses a host that rebinds to loopback between two hops", async () => {
    const hops = interceptConnections(await listen((_req, res) => res.writeHead(302, { location: "/b" }).end()));
    const bridge = await listenBridge({ dnsLookup: rebinding() });
    expect((await send(JSON.stringify({ url: "https://rebind.example/a" }), { port: bridge })).status).toBe(403);
    expect(hops).toHaveLength(1);
  });

  it("reaches an unresolvable name through its pinned address, with the original Host header", async () => {
    let seen: http.IncomingHttpHeaders = {};
    const upstreamPort = await listen((req, res) => {
      seen = req.headers;
      res.setHeader("X-Test", "1").end("pinned");
    });
    // `.invalid` never resolves, so only the pinned address can answer.
    const target = `http://Rebind.invalid:${upstreamPort}/`;
    const res = await fetchPinned(target, { headers: { Accept: "a/b" } }, ["127.0.0.1"]);
    expect([res.status, res.headers.get("x-test"), await res.text()]).toEqual([200, "1", "pinned"]);
    expect(seen).toMatchObject({ host: `rebind.invalid:${upstreamPort}`, accept: "a/b", "user-agent": "node" });
    await expect(fetchPinned(target, {}, [])).rejects.toThrow();
  });

  it("sends bodies, never follows redirects, and decodes compressed answers", async () => {
    const upstreamPort = await listen((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const text = `${req.method} ${req.headers["content-length"]} ${Buffer.concat(chunks).toString()}`;
        if (req.url === "/gzip") res.setHeader("Content-Encoding", "gzip").end(zlib.gzipSync(text));
        else if (req.url === "/br") res.setHeader("Content-Encoding", "br").end(zlib.brotliCompressSync(text));
        else if (req.url === "/empty") res.setHeader("Content-Encoding", "gzip").end();
        else if (req.url === "/204") res.writeHead(204).end();
        else res.writeHead(307, { location: "http://127.0.0.1/" }).end(text);
      });
    });
    const call = async (path: string, init: Parameters<typeof fetchPinned>[1]) => {
      const res = await fetchPinned(`http://a.invalid:${upstreamPort}${path}`, init, ["127.0.0.1"]);
      return [res.status, await res.text()];
    };
    expect(await call("/gzip", { method: "POST", body: "星" })).toEqual([200, "POST 3 星"]);
    expect(await call("/br", { method: "PATCH", body: "x" })).toEqual([200, "PATCH 1 x"]);
    expect(await call("/", { method: "PUT" })).toEqual([307, "PUT 0 "]);
    expect(await call("/empty", {})).toEqual([200, ""]);
    expect(await call("/204", { method: "DELETE" })).toEqual([204, ""]);
  });

  it("stops a compressed answer that grows past the size limit", async () => {
    const bomb = zlib.gzipSync(Buffer.alloc(MAX_PROXY_RESPONSE_BYTES * 4));
    interceptConnections(await listen((_req, res) => res.setHeader("Content-Encoding", "gzip").end(bomb)));
    const bridge = await listenBridge({ dnsLookup: rebinding() });
    const reply = await send(JSON.stringify({ url: "https://bomb.example/" }), { port: bridge });
    expect(reply.status).toBe(502);
    expect(reply.raw).toContain("exceeds size limit");
  });

  it("reports a refused connection, an impossible status and a hop-by-hop header as errors", async () => {
    const upstreamPort = await listen((_req, res) => res.writeHead(999).end("x"));
    const target = `http://a.invalid:${upstreamPort}/`;
    await expect(fetchPinned(target, {}, ["127.0.0.1"])).rejects.toThrow();
    await expect(fetchPinned("http://a.invalid:1/", {}, ["127.0.0.1"])).rejects.toThrow();
    for (const name of ["Transfer-Encoding", "Upgrade", "Expect", "Keep-Alive"]) {
      await expect(fetchPinned(target, { headers: { [name]: "x" } }, ["127.0.0.1"]), name).rejects.toThrow("cannot be sent");
    }
  });
});

describe("resource limits", () => {
  const headers = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`x-h${i}`, "v"]));

  it("forwards as many headers as the limit allows", async () => {
    expect((await proxy({ url: `${API}/user`, headers: headers(MAX_REQUEST_HEADERS) })).status).toBe(200);
    expect(Object.keys(upstream.mock.calls[0][1]?.headers ?? {})).toHaveLength(MAX_REQUEST_HEADERS + 1);
  });

  it.each([MAX_REQUEST_HEADERS + 1, 40_000])("refuses %i headers", async (count) => {
    const reply = await proxy({ url: `${API}/user`, headers: headers(count) });
    expectRefused(reply);
    expect(reply.raw).toContain("Too many request headers.");
  });

  it("counts headers that would be dropped anyway", async () => {
    expectRefused(await proxy({ url: `${API}/user`, headers: { ...headers(MAX_REQUEST_HEADERS), Cookie: "a" } }));
  });

  const models = async (respond: () => Response) => {
    upstream.mockImplementation(async () => respond());
    const reply = await send("", { method: "GET", path: "/api/local/bootstrap" });
    expect(reply.status).toBe(200);
    return JSON.parse(reply.raw.slice(reply.raw.indexOf("}{") + 1)).ollamaModels;
  };
  const LIST = '{"models":[{"name":"a"},{"name":"a"},{"model":"b"},{"name":7},null]}';

  it("lists Ollama models from a normal answer", async () => {
    expect(await models(() => new Response(LIST))).toEqual(["a", "b"]);
    expect(await models(() => new Response(LIST.padEnd(MAX_PROXY_RESPONSE_BYTES)))).toEqual(["a", "b"]);
  });

  it("ignores an Ollama answer that is larger than the limit", async () => {
    expect(await models(() => new Response(LIST.padEnd(MAX_PROXY_RESPONSE_BYTES + 1)))).toEqual([]);
    const declared = { "content-length": String(MAX_PROXY_RESPONSE_BYTES + 1) };
    expect(await models(() => new Response(LIST, { headers: declared }))).toEqual([]);
  });

  it("stops reading an endless Ollama answer at the limit", async () => {
    let sent = 0;
    const chunk = new Uint8Array(1024 * 1024).fill(32);
    const endless = () => new ReadableStream({ pull: (controller) => (sent++, controller.enqueue(chunk)) });
    expect(await models(() => new Response(endless()))).toEqual([]);
    expect(sent).toBeLessThan(12);
  });

  it.each(["\xff\xfe not json", "null", "[]", '{"models":{}}'])("ignores the Ollama answer %j", async (text) => {
    expect(await models(() => new Response(text))).toEqual([]);
  });
});

describe("a key pasted as the environment variable name", () => {
  it.each([
    "sk-proj-Secret1234567890", "ghp_abcdefSECRET0123456789", "AIzaSyD-secret_value", "鍵", "A B", "sk-ant\r\nX: 1", "K".repeat(65),
    // Shaped like a variable name.
    "AKIAIOSFODNN7EXAMPLE", "GSK_0123456789ABCDEF",
  ])("is not echoed: %j", async (pasted) => {
    for (const url of ["https://api.openai.com/v1/models", "https://custom.example/v1"]) {
      const reply = await proxy({ url, auth: { kind: "llm", envVar: pasted } });
      expectRefused(reply);
      expect(reply.status).toBe(403);
      expect(reply.raw).not.toContain(JSON.stringify(pasted).slice(1, -1));
      const direct = resolveInjectedAuthHeaders({
        target: new URL(url), auth: { kind: "llm", envVar: ` ${pasted} ` }, hasCallerAuth: false, followConfig: null, env: {},
      });
      expect(direct.ok ? "" : direct.error).toMatch(/^The .*environment variable/);
      expect(JSON.stringify(direct)).not.toContain(pasted);
    }
  });
});
