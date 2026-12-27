import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GITHUB_DEVICE_CODE_URL,
  GITHUB_DEVICE_TOKEN_URL,
  githubDeviceScopes,
  pollGitHubDeviceToken,
  requestGitHubDeviceCode,
} from "../src/githubDeviceFlow";

const code = {
  device_code: "opaque-device-secret",
  user_code: "ABCD-1234",
  verification_uri: "https://github.com/login/device",
  expires_in: 45,
  interval: 5,
};
const token = { access_token: "mock-access-secret", token_type: "bearer", scope: "read:user,gist" };
const clientId = "public-client";

beforeEach(() => vi.useFakeTimers({ now: 0 }));
afterEach(() => vi.useRealTimers());

function poll(fetchImpl: typeof fetch, options: Partial<Parameters<typeof pollGitHubDeviceToken>[0]> = {}) {
  return pollGitHubDeviceToken({
    clientId,
    deviceCode: code.device_code,
    intervalSeconds: 5,
    expiresAtMs: 45_000,
    fetchImpl,
    ...options,
  });
}

describe("GitHub device flow", () => {
  it("requests the challenge with exact scopes and no credentials", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json(code));
    const result = await requestGitHubDeviceCode({ clientId, fetchImpl });
    expect(result).toEqual({
      userCode: "ABCD-1234", deviceCode: code.device_code, verificationUri: code.verification_uri,
      expiresAtMs: 45_000, intervalSeconds: 5,
    });
    expect(fetchImpl).toHaveBeenCalledWith(GITHUB_DEVICE_CODE_URL, expect.objectContaining({
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: "client_id=public-client&scope=read%3Auser+gist",
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
    }));
    expect(githubDeviceScopes(false)).toEqual(["read:user"]);
  });

  it.each([
    "http://github.com/login/device",
    "https://github.com.evil.example/login/device",
    "https://github.com@evil.example/login/device",
    "https://github.com/login/device?next=https://evil.example/",
    "https://github.com:444/login/device",
  ])("rejects verification URL %s", async (verification_uri) => {
    const fetchImpl: typeof fetch = async () => Response.json({ ...code, verification_uri });
    await expect(requestGitHubDeviceCode({ clientId, fetchImpl })).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("waits for the interval, handles pending and increases the delay on slow_down", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ error: "authorization_pending" }))
      .mockResolvedValueOnce(Response.json({ error: "slow_down", interval: 12 }))
      .mockResolvedValueOnce(Response.json(token));
    const onStatus = vi.fn();
    const result = poll(fetch, { onStatus });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(fetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(7_001);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch).toHaveBeenLastCalledWith(GITHUB_DEVICE_TOKEN_URL, expect.objectContaining({
      body: "client_id=public-client&device_code=opaque-device-secret&grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code",
    }));
    expect(onStatus.mock.calls).toEqual([["authorization_pending"], ["slow_down"]]);
    await expect(result).resolves.toEqual({ accessToken: token.access_token, tokenType: "bearer", scope: token.scope });
  });

  it("adds at least five seconds even when GitHub reports a shorter interval", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: "slow_down", interval: 2 }))
      .mockResolvedValueOnce(Response.json(token));
    const result = poll(fetchImpl);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toMatchObject({ accessToken: token.access_token });
  });

  it.each(["access_denied", "expired_token", "incorrect_device_code", "unsupported_grant_type"])(
    "stops on %s with a sanitized error", async (error) => {
      const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({
        error, error_description: code.device_code, access_token: token.access_token,
      }, { status: 400 }));
      const result = expect(poll(fetchImpl)).rejects.toMatchObject({ code: error, message: error });
      await vi.advanceTimersByTimeAsync(45_000);
      await result;
      expect(fetchImpl).toHaveBeenCalledOnce();
    },
  );

  it.each(["cancelled", "expired_token"])("aborts an active fetch on %s", async (reason) => {
    const controller = new AbortController();
    const fetchImpl = vi.fn<typeof fetch>(() => new Promise(() => {}));
    const result = expect(poll(fetchImpl, { signal: controller.signal })).rejects.toMatchObject({ code: reason });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchImpl).toHaveBeenCalledOnce();
    if (reason === "cancelled") controller.abort(code.device_code);
    else await vi.advanceTimersByTimeAsync(40_000);
    await result;
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never sends a poll after the deadline or exposes a transport exception", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error(token.access_token));
    const expired = expect(poll(fetchImpl, { expiresAtMs: 1_000 })).rejects.toMatchObject({ code: "expired_token" });
    await vi.advanceTimersByTimeAsync(1_000);
    await expired;
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(requestGitHubDeviceCode({ clientId, fetchImpl })).rejects.toMatchObject({
      code: "network", message: "network",
    });
  });
});
