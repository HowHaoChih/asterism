import { describe, expect, it, vi } from "vitest";
import { hasAuthHeader, headerValue, parseRetryAfterMs } from "./http.ts";

describe("headerValue", () => {
  it("finds headers case-insensitively", () => {
    expect(headerValue({ "X-RateLimit-Reset": "1770000000" }, "x-ratelimit-reset")).toBe(
      "1770000000",
    );
    expect(headerValue({ "RETRY-AFTER": " 2 " }, "Retry-After")).toBe(" 2 ");
  });

  it("returns undefined for missing headers", () => {
    expect(headerValue(undefined, "retry-after")).toBeUndefined();
    expect(headerValue({}, "x-ratelimit-remaining")).toBeUndefined();
    expect(headerValue({ "x-ratelimit-remaining": "10" }, "x-ratelimit-reset")).toBeUndefined();
  });
});

describe("parseRetryAfterMs", () => {
  it("parses numeric seconds, rounds them and caps at 120 seconds", () => {
    expect(parseRetryAfterMs({ "retry-after": "2" })).toBe(2000);
    expect(parseRetryAfterMs({ "Retry-After": "1.2346" })).toBe(1235);
    expect(parseRetryAfterMs({ "retry-after": "60" })).toBe(60_000);
    expect(parseRetryAfterMs({ "RETRY-AFTER": "120" })).toBe(120_000);
    expect(parseRetryAfterMs({ "retry-after": "121" })).toBe(120_000);
    expect(parseRetryAfterMs({ "retry-after": "99999" })).toBe(120_000);
  });

  it("parses HTTP-date values relative to the clock", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-02-02T02:40:00.000Z"));
      expect(
        parseRetryAfterMs({ "retry-after": "Mon, 02 Feb 2026 02:40:02 GMT" }),
      ).toBe(2000);
      expect(
        parseRetryAfterMs({ "Retry-After": "Mon, 02 Feb 2026 02:39:55 GMT" }),
      ).toBe(0);
      expect(
        parseRetryAfterMs({ "retry-after": "Mon, 02 Feb 2026 02:41:00 GMT" }),
      ).toBe(60_000);
      expect(
        parseRetryAfterMs({ "retry-after": "Mon, 02 Feb 2026 03:40:00 GMT" }),
      ).toBe(120_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns null when the header is missing, blank or invalid", () => {
    expect(parseRetryAfterMs(undefined)).toBeNull();
    expect(parseRetryAfterMs({})).toBeNull();
    expect(parseRetryAfterMs({ "retry-after": "" })).toBeNull();
    expect(parseRetryAfterMs({ "retry-after": "   " })).toBeNull();
    expect(parseRetryAfterMs({ "retry-after": "soon" })).toBeNull();
    expect(parseRetryAfterMs({ "retry-after": "not-a-date" })).toBeNull();
  });
});

describe("hasAuthHeader", () => {
  it("detects known auth headers case-insensitively with non-blank values", () => {
    expect(hasAuthHeader({ Authorization: "Bearer token" })).toBe(true);
    expect(hasAuthHeader({ authorization: "Basic abc" })).toBe(true);
    expect(hasAuthHeader({ "X-API-Key": "key" })).toBe(true);
    expect(hasAuthHeader({ "x-goog-api-key": "key" })).toBe(true);
  });

  it("ignores blank values, unrelated headers and missing headers", () => {
    expect(hasAuthHeader(undefined)).toBe(false);
    expect(hasAuthHeader({})).toBe(false);
    expect(hasAuthHeader({ Authorization: "   " })).toBe(false);
    expect(hasAuthHeader({ "x-api-key": "" })).toBe(false);
    expect(hasAuthHeader({ "Content-Type": "application/json" })).toBe(false);
  });
});
