import { describe, expect, it } from "vitest";
import type { AsterismState } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import {
  resolveColdStartErrorKey,
  resolveGitHubLogin,
  shouldShowColdStartParts,
} from "./helpers";
import { planFollowingImport } from "../../store/coldStart";

const showsCard = ({ config }: AsterismState): boolean =>
  shouldShowColdStartParts(config.mode, config.tastemakers.length);

describe("cold start view helpers", () => {
  it("shows the cold start card for a demo session", () => {
    const demo = createDemoState();
    expect(showsCard(demo)).toBe(true);
  });

  it("shows the cold start card when no tastemaker is tracked", () => {
    const demo = createDemoState();
    const live = {
      ...demo,
      config: { ...demo.config, mode: "live" as const, tastemakers: [] },
    };
    expect(showsCard(live)).toBe(true);
  });

  it("hides the cold start card once tastemakers are tracked in live mode", () => {
    const demo = createDemoState();
    const live = {
      ...demo,
      config: {
        ...demo.config,
        mode: "live" as const,
        tastemakers: [{ login: "karpathy", note: "", weight: 1 }],
      },
    };
    expect(showsCard(live)).toBe(false);
  });

  it("treats the demo explorer handle as no GitHub login", () => {
    const demo = createDemoState();
    expect(resolveGitHubLogin(demo)).toBe("");
  });

  it("uses the configured login when it is set", () => {
    const demo = createDemoState();
    const live = { ...demo, config: { ...demo.config, mode: "live" as const, me: "octocat" } };
    expect(resolveGitHubLogin(live)).toBe("octocat");
  });
});

describe("following import preview", () => {
  it("counts only the people that would really be added", () => {
    const state = {
      config: {
        mode: "live" as const,
        tastemakers: [{ login: "karpathy", note: "", weight: 2 }],
        excludedPeople: { dhh: "noisy" },
      },
    } as never;

    const plan = planFollowingImport(state, ["karpathy", "dhh", "simonw"]);
    expect(plan.added.map((x) => x.login)).toEqual(["simonw"]);
    expect(plan.skippedExisting).toEqual(["karpathy"]);
    expect(plan.skippedExcluded).toEqual(["dhh"]);
  });
});

describe("cold start error mapping", () => {
  it("maps an invalid-login failure to the dedicated message", () => {
    const err = new Error("GitHub 帳號格式不正確");
    expect(resolveColdStartErrorKey(err, "GitHub 帳號格式不正確")).toBe(
      "coldstart.error.invalidLogin",
    );
  });

  it("maps a machine-readable invalid-login code to the dedicated message", () => {
    expect(
      resolveColdStartErrorKey({ code: "invalidGithubLogin" }, "其他訊息"),
    ).toBe("coldstart.error.invalidLogin");
  });

  it("maps a GitHub rate limit failure to the rate-limit message", () => {
    expect(resolveColdStartErrorKey({ kind: "rate_limit" }, "其他訊息")).toBe(
      "coldstart.error.rateLimit",
    );
  });

  it("falls back to the generic message for unknown failures", () => {
    expect(resolveColdStartErrorKey(new Error("boom"), "其他訊息")).toBe(
      "coldstart.error.generic",
    );
    expect(resolveColdStartErrorKey(undefined, "其他訊息")).toBe(
      "coldstart.error.generic",
    );
  });
});
