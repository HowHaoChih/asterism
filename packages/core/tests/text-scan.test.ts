/**
 * The cheap looks at a text may raise a false alarm, but must never say "nothing here" when a rule would
 * have changed the text: a missed credential would end up in a public file.
 */
import { describe, expect, it } from "vitest";
import * as core from "../src/index.ts";
import { publicLine, redactCredentialShapes, redactForPublic } from "../src/awesomeExport.ts";
import { redactSecrets, SECRET_PATTERNS, SECRET_PLACEHOLDER } from "../src/gistSync.ts";
import { evenSpaces, mayContainToken, needsFolding, wellFormed } from "../src/textScan.ts";

/** Put together here, so that no scanner takes the test for a leak. */
const join = (...parts: string[]) => parts.join("");
const A1 = "a1B2".repeat(9);
const TOKENS = [
  join("-----BEGIN ", "PRIVATE KEY-----", A1),
  join("-----BEGIN ", "RSA PRIVATE KEY-----", A1, "-----END ", "RSA PRIVATE KEY-----"),
  ...["p", "o", "u", "s", "r"].map((kind) => join("gh", kind, "_", A1)),
  join("github", "_pat_", A1),
  join("sk-", "ant-", A1),
  join("sk-", A1),
  join("sk-", "proj-", A1),
  ...["sk", "rk", "pk"].flatMap((kind) => [join(kind, "_live_", A1), join(kind, "_test_", A1)]),
  ...["npm", "hf", "gsk", "dop_v1", "r8", "lin_api", "ntn"].map((name) => join(name, "_", A1)),
  ...["xai", "pypi", "tvly", "pplx", "nvapi"].map((name) => join(name, "-", A1)),
  join("AI", "za", A1),
  join("ya", "29.", A1),
  join("AK", "IA", "A1B2C3D4E5F6G7H8"),
  join("AS", "IA", "A1B2C3D4E5F6G7H8"),
  join("SG", ".", A1, ".", A1),
  ...["b", "a", "p", "r", "s"].map((kind) => join("xox", kind, "-", A1)),
  join("xa", "pp-", A1),
  join("glp", "at-", A1),
  join("ey", "J", A1, ".", A1, ".", A1),
  join("https://hooks.", "slack.com/services/", A1),
  join("https://Hooks.", "Slack.com/Services/", A1),
  join("https://discord", ".com/api/webhooks/1/", A1),
  join("https://DiscordApp", ".com/api/webhooks/1/", A1),
];
const matches = (pattern: RegExp, text: string) => text.search(pattern) >= 0;

describe("credentials", () => {
  it("has an example of every token format", () => {
    // A new format fails here until it has an example, and the example fails below without a marker.
    const missing = SECRET_PATTERNS.filter((pattern) => !TOKENS.some((token) => matches(pattern, token)));
    expect(missing).toEqual([]);
  });

  it.each(TOKENS.map((token) => [`${token.slice(0, 10)}…`, token]))("finds a marker in %s", (_, token) => {
    for (const text of [token, `use ${token} here`, `(${token})`, `快速的工具：${token}`, `line\n${token}\n`]) {
      expect(mayContainToken(text)).toBe(true);
      for (const redacted of [redactSecrets(text).text, redactCredentialShapes(text), redactForPublic(text), publicLine(text)]) {
        expect(redacted).toContain(SECRET_PLACEHOLDER);
        expect(redacted).not.toContain(A1);
      }
    }
  });

  it("finds a token that hidden or styled characters split", () => {
    const token = TOKENS[2]!;
    const wide = Array.from(token.slice(0, 4), (c) => String.fromCodePoint(c.codePointAt(0)! + 0xfee0)).join("");
    for (const text of [`${token.slice(0, 2)}\u200b${token.slice(2)}`, `${token.slice(0, 2)}\u200d${token.slice(2)}`, wide + token.slice(4)]) {
      expect(needsFolding(text)).toBe(true);
      expect(redactSecrets(text).text).toBe(SECRET_PLACEHOLDER);
      expect(redactCredentialShapes(text)).toBe(SECRET_PLACEHOLDER);
      expect(publicLine(text)).toBe(SECRET_PLACEHOLDER);
    }
  });

  it("still applies the rules that need no token format", () => {
    const secret = "correct-horse-9";
    for (const label of ["password", "Passwd", "passphrase", "PWD", "client_secret", "token", "api_key", "apikey", "access-key", "private_key", "authkey", "密碼", "密码", "金鑰", "密钥", "パスワード", "비밀번호"]) {
      for (const sign of [":", "=", " = ", "：", "＝"]) {
        expect(redactForPublic(`${label}${sign}${secret}`)).toBe(`${label}${sign}${SECRET_PLACEHOLDER}`);
      }
    }
    expect(redactForPublic("Bearer abcdefgh12345678")).toBe(`Bearer ${SECRET_PLACEHOLDER}`);
    expect(redactForPublic("see BASIC dXNlcjpwYXNzd29yZA==")).toBe(`see BASIC ${SECRET_PLACEHOLDER}`);
    expect(redactForPublic("https://me:pw@example.com/x")).toBe(`https://${SECRET_PLACEHOLDER}@example.com/x`);
    // Opaque runs, also right behind a character that belongs to one rule but not to the other.
    for (const before of ["", "x ", "/", "+", "-", "中"]) {
      expect(redactForPublic(`${before}${"ab12".repeat(8)}`)).toBe(before + SECRET_PLACEHOLDER);
      expect(redactForPublic(`${before} ${"aB1/".repeat(10)}`)).toBe(`${before} ${SECRET_PLACEHOLDER}`);
    }
    expect(redactForPublic("ab12".repeat(8).slice(1))).toBe("ab12".repeat(8).slice(1));
  });

  it("gives ordinary text back unchanged", () => {
    for (const text of ["", "A small tool", "owner/a-rather-long-repository_name.js", "https://docs.example/guide?page=2#top", "快速的開源工具", "naïve café"]) {
      expect(mayContainToken(text)).toBe(false);
      expect(redactCredentialShapes(text)).toBe(text);
      expect(redactForPublic(text)).toBe(text);
      expect(publicLine(text)).toBe(text);
    }
  });
});

describe("characters", () => {
  it("removes halves of a surrogate pair only", () => {
    expect(wellFormed("plain")).toBe("plain");
    expect(wellFormed("a\ud800b\udc00c 😀 𠮷")).toBe("abc 😀 𠮷");
    expect(wellFormed("\udc00\ud83d\ude00\ud83d")).toBe("😀");
  });

  it("evens out every kind of whitespace", () => {
    for (const text of ["a b", " a b ", "a  b", "a\tb", "a\r\n\r\nb", "a\u00a0b", "a\u3000b", "a\u2028b", "a\ufeffb", "   ", ""]) {
      expect(evenSpaces(text)).toBe(text.replace(/\s+/g, " "));
      expect(publicLine(text)).toBe(text.replace(/\ufeff/g, "").replace(/\s+/g, " ").trim());
    }
    expect(publicLine("a\u0000b\u0085c")).toBe("a b c");
  });
});

it("stays internal to the package", () => {
  for (const name of ["mayContainToken", "needsFolding", "wellFormed", "evenSpaces", "isoDay", "isoInstant", "parseUtcInstant"]) {
    expect(core).not.toHaveProperty(name);
  }
});
