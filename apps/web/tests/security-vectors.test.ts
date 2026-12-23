import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  MAX_PROXY_RESPONSE_BYTES,
  MAX_REDIRECT_HOPS,
  evaluateRedirectPolicy,
  redactSecrets,
  SECRET_REDACTION_PLACEHOLDER,
  validateProxyTargetWithDns,
  type DnsLookupFn,
} from "../server/local-bridge";

/**
 * Cross-runtime security vectors. The very same file is read by the desktop shell
 * (`apps/desktop/src-tauri/src/security.rs`), so a divergence between the web bridge and
 * the native port fails one of the two test suites.
 */
const VECTORS_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../shared/security-vectors.json",
);

interface TargetVector {
  id: string;
  url: string;
  auth: "none" | "github" | "llm";
  dns: string[];
  expect: "allow" | "block";
}

interface RedirectVector {
  id: string;
  initial: string;
  location: string;
  auth: "none" | "github" | "llm";
  ollama: boolean;
  expect: "allow" | "block";
  stripAuth?: boolean;
}

interface VectorFile {
  version: number;
  limits: { maxResponseBytes: number; maxRedirectHops: number };
  targets: TargetVector[];
  redirects: RedirectVector[];
}

const vectors: VectorFile = JSON.parse(fs.readFileSync(VECTORS_PATH, "utf-8"));

function fakeDns(addresses: string[]): DnsLookupFn {
  return async () =>
    addresses.map((address) => ({
      address,
      family: address.includes(":") ? 6 : 4,
    }));
}

describe("shared security vectors", () => {
  it("keeps the bridge limits in sync with the shared vectors", () => {
    expect(vectors.limits.maxResponseBytes).toBe(MAX_PROXY_RESPONSE_BYTES);
    expect(vectors.limits.maxRedirectHops).toBe(MAX_REDIRECT_HOPS);
  });

  it.each(vectors.targets.map((t) => [t.id, t] as const))(
    "enforces the target rules for %s",
    async (_id, target) => {
      const result = await validateProxyTargetWithDns(target.url, {
        authKind: target.auth === "none" ? undefined : target.auth,
        allowOllama: true,
        dnsLookup: fakeDns(target.dns),
      });
      const allowed = result.ok;
      expect(allowed, `${target.id} (${target.url})`).toBe(target.expect === "allow");
    },
  );

  it.each(vectors.redirects.map((r) => [r.id, r] as const))(
    "enforces the redirect rules for %s",
    (_id, redirect) => {
      const initial = new URL(redirect.initial);
      const decision = evaluateRedirectPolicy({
        initialUrl: initial,
        currentUrl: initial,
        location: redirect.location,
        hasAuth: redirect.auth !== "none",
        ollama: redirect.ollama,
      });
      expect(decision.ok, redirect.id).toBe(redirect.expect === "allow");
      if (redirect.stripAuth !== undefined) {
        expect(decision.stripAuth, `${redirect.id} stripAuth`).toBe(redirect.stripAuth);
      }
    },
  );
});

describe("secret redaction", () => {
  it("terminates when the secret is a substring of the placeholder", () => {
    // The previous implementation looped forever for this input.
    expect(redactSecrets("value REDACTED here", ["REDACTED"])).toBe(
      `value ${SECRET_REDACTION_PLACEHOLDER} here`,
    );
  });

  it("redacts every occurrence of a credential", () => {
    expect(redactSecrets("a sk-secret-value-1 b sk-secret-value-1", ["sk-secret-value-1"])).toBe(
      `a ${SECRET_REDACTION_PLACEHOLDER} b ${SECRET_REDACTION_PLACEHOLDER}`,
    );
  });
});
