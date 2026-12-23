import { describe, expect, it } from "vitest";
import {
  assessLicense,
  normalizeLicenseId,
  summarizePortfolioLicenses,
  type LicenseTier,
} from "../src/licenseAdvisor.ts";

describe("normalizeLicenseId — SPDX normalization", () => {
  it("normalizes canonical MIT", () => {
    expect(normalizeLicenseId("MIT")).toBe("MIT");
  });

  it("normalizes Apache-2.0 canonical form", () => {
    expect(normalizeLicenseId("Apache-2.0")).toBe("Apache-2.0");
  });

  it("normalizes lowercase mit", () => {
    expect(normalizeLicenseId("mit")).toBe("MIT");
  });

  it("normalizes 'Apache 2.0' with space", () => {
    expect(normalizeLicenseId("Apache 2.0")).toBe("Apache-2.0");
  });

  it("normalizes surrounding whitespace", () => {
    expect(normalizeLicenseId("  MIT  ")).toBe("MIT");
  });

  it("normalizes GPL-3.0-only suffix", () => {
    expect(normalizeLicenseId("GPL-3.0-only")).toBe("GPL-3.0");
  });

  it("normalizes GPL-3.0-or-later suffix", () => {
    expect(normalizeLicenseId("GPL-3.0-or-later")).toBe("GPL-3.0");
  });

  it("normalizes AGPL-3.0-only suffix", () => {
    expect(normalizeLicenseId("AGPL-3.0-only")).toBe("AGPL-3.0");
  });

  it("normalizes LGPL-2.1-or-later suffix", () => {
    expect(normalizeLicenseId("LGPL-2.1-or-later")).toBe("LGPL-2.1");
  });

  it("normalizes BSD variants", () => {
    expect(normalizeLicenseId("BSD-3-Clause")).toBe("BSD-3-Clause");
    expect(normalizeLicenseId("BSD-2-Clause")).toBe("BSD-2-Clause");
  });

  it("returns UNKNOWN for null / undefined / empty", () => {
    expect(normalizeLicenseId(null)).toBe("UNKNOWN");
    expect(normalizeLicenseId(undefined)).toBe("UNKNOWN");
    expect(normalizeLicenseId("")).toBe("UNKNOWN");
    expect(normalizeLicenseId("   ")).toBe("UNKNOWN");
  });

  it("returns UNKNOWN for NOASSERTION and Other", () => {
    expect(normalizeLicenseId("NOASSERTION")).toBe("UNKNOWN");
    expect(normalizeLicenseId("Other")).toBe("UNKNOWN");
  });

  it("returns UNKNOWN for unrecognized strings", () => {
    expect(normalizeLicenseId("Totally-Made-Up-License")).toBe("UNKNOWN");
  });

  it("keeps BSL-1.0 (Boost) distinct from BUSL-1.1 (Business Source)", () => {
    expect(normalizeLicenseId("BSL-1.0")).toBe("BSL-1.0");
    expect(normalizeLicenseId("BUSL-1.1")).toBe("BUSL-1.1");
    expect(normalizeLicenseId("BSL-1.0")).not.toBe(normalizeLicenseId("BUSL-1.1"));
  });
});

describe("assessLicense — tier classification", () => {
  it("classifies MIT as permissive", () => {
    const a = assessLicense("MIT");
    expect(a.tier).toBe("permissive");
    expect(a.commercialFriendly).toBe(true);
    expect(a.normalizedSpdx).toBe("MIT");
  });

  it("classifies Apache-2.0 as permissive with attribution", () => {
    const a = assessLicense("Apache-2.0");
    expect(a.tier).toBe("permissive");
    expect(a.requiresAttribution).toBe(true);
    expect(a.requiresShareAlike).toBe(false);
  });

  it("classifies ISC / Zlib / 0BSD as permissive", () => {
    expect(assessLicense("ISC").tier).toBe("permissive");
    expect(assessLicense("Zlib").tier).toBe("permissive");
    expect(assessLicense("0BSD").tier).toBe("permissive");
  });

  it("classifies Unlicense / CC0-1.0 as permissive without attribution", () => {
    expect(assessLicense("Unlicense").tier).toBe("permissive");
    expect(assessLicense("Unlicense").requiresAttribution).toBe(false);
    expect(assessLicense("CC0-1.0").requiresAttribution).toBe(false);
  });

  it("classifies BSL-1.0 (Boost) as permissive — key anti-misclassification case", () => {
    const a = assessLicense("BSL-1.0");
    expect(a.tier).toBe("permissive");
    expect(a.commercialFriendly).toBe(true);
    expect(a.networkCopyleft).toBe(false);
  });

  it("classifies BUSL-1.1 (Business Source) as source_available — key anti-misclassification case", () => {
    const a = assessLicense("BUSL-1.1");
    expect(a.tier).toBe("source_available");
    expect(a.commercialFriendly).toBe(false);
    expect(a.networkCopyleft).toBe(false);
  });

  it("classifies LGPL-2.1 / LGPL-3.0 as weak_copyleft", () => {
    const a = assessLicense("LGPL-2.1-only");
    expect(a.tier).toBe("weak_copyleft");
    expect(a.commercialFriendly).toBe(true);
    expect(a.requiresShareAlike).toBe(true);
    expect(assessLicense("LGPL-3.0-or-later").tier).toBe("weak_copyleft");
  });

  it("classifies MPL-2.0 / EPL-2.0 / CDDL-1.0 / EUPL-1.2 as weak_copyleft", () => {
    expect(assessLicense("MPL-2.0").tier).toBe("weak_copyleft");
    expect(assessLicense("EPL-2.0").tier).toBe("weak_copyleft");
    expect(assessLicense("CDDL-1.0").tier).toBe("weak_copyleft");
    expect(assessLicense("EUPL-1.2").tier).toBe("weak_copyleft");
  });

  it("classifies GPL-3.0 as strong_copyleft", () => {
    const a = assessLicense("GPL-3.0");
    expect(a.tier).toBe("strong_copyleft");
    expect(a.commercialFriendly).toBe(false);
    expect(a.requiresShareAlike).toBe(true);
    expect(a.networkCopyleft).toBe(false);
  });

  it("classifies AGPL-3.0 as strong_copyleft with networkCopyleft true", () => {
    const a = assessLicense("AGPL-3.0");
    expect(a.tier).toBe("strong_copyleft");
    expect(a.networkCopyleft).toBe(true);
    expect(a.requiresShareAlike).toBe(true);
  });

  it("classifies SSPL-1.0 as source_available with networkCopyleft true", () => {
    const a = assessLicense("SSPL-1.0");
    expect(a.tier).toBe("source_available");
    expect(a.networkCopyleft).toBe(true);
    expect(a.commercialFriendly).toBe(false);
  });

  it("classifies Elastic-2.0 / Commons-Clause / PolyForm / FSL as source_available", () => {
    expect(assessLicense("Elastic-2.0").tier).toBe("source_available");
    expect(assessLicense("Commons-Clause").tier).toBe("source_available");
    expect(assessLicense("PolyForm-Small-Business-1.0.0").tier).toBe("source_available");
    expect(assessLicense("FSL-1.1-MIT").tier).toBe("source_available");
    expect(assessLicense("FSL-1.1-MIT").normalizedSpdx).toBe("FSL-1.1-MIT");
  });

  it("classifies CC-BY-SA-4.0 as strong_copyleft", () => {
    expect(assessLicense("CC-BY-SA-4.0").tier).toBe("strong_copyleft");
  });

  it("classifies NOASSERTION / Other / null / empty / unknown string as unknown", () => {
    for (const input of ["NOASSERTION", "Other", null, undefined, "", "   ", "???"]) {
      const a = assessLicense(input);
      expect(a.tier).toBe("unknown");
      expect(a.normalizedSpdx).toBe("UNKNOWN");
      expect(a.commercialFriendly).toBe(false);
      expect(a.requiresAttribution).toBe(false);
      expect(a.requiresShareAlike).toBe(false);
      expect(a.networkCopyleft).toBe(false);
    }
  });

  it("keeps rawInput verbatim and null for null input", () => {
    expect(assessLicense("  MIT  ").rawInput).toBe("  MIT  ");
    expect(assessLicense(null).rawInput).toBeNull();
  });
});

describe("assessLicense — SPDX composite expressions", () => {
  it("takes the friendlier side of an OR dual license (MIT OR Apache-2.0)", () => {
    const a = assessLicense("MIT OR Apache-2.0");
    expect(a.tier).toBe("permissive");
    expect(a.commercialFriendly).toBe(true);
    expect(a.normalizedSpdx).toBe("MIT");
  });

  it("takes the friendlier side of Apache-2.0 OR GPL-3.0", () => {
    const a = assessLicense("Apache-2.0 OR GPL-3.0");
    expect(a.tier).toBe("permissive");
    expect(a.commercialFriendly).toBe(true);
    expect(a.normalizedSpdx).toBe("Apache-2.0");
  });

  it("takes the strictest side of an AND composite license (MIT AND GPL-3.0)", () => {
    const a = assessLicense("MIT AND GPL-3.0");
    expect(a.tier).toBe("strong_copyleft");
    expect(a.commercialFriendly).toBe(false);
    expect(a.requiresShareAlike).toBe(true);
  });

  it("AND with AGPL-3.0 propagates network copyleft", () => {
    const a = assessLicense("MIT AND AGPL-3.0");
    expect(a.tier).toBe("strong_copyleft");
    expect(a.networkCopyleft).toBe(true);
  });

  it("OR with an unknown side still resolves to the known friendly side", () => {
    const a = assessLicense("MIT OR NOASSERTION");
    expect(a.tier).toBe("permissive");
    expect(a.normalizedSpdx).toBe("MIT");
  });

  it("handles a three-way OR expression", () => {
    const a = assessLicense("GPL-3.0 OR MIT OR Apache-2.0");
    expect(a.tier).toBe("permissive");
    expect(a.commercialFriendly).toBe(true);
  });
});

describe("assessLicense — five-locale copy", () => {
  it("renders zh-TW labels and summary", () => {
    const a = assessLicense("GPL-3.0", "zh-TW");
    expect(a.label).toBe("強傳染 Copyleft");
    expect(a.summary).toContain("原始碼");
    expect(a.summary).toContain("非法律意見");
  });

  it("renders zh-CN labels and summary", () => {
    const a = assessLicense("MIT", "zh-CN");
    expect(a.label).toBe("宽松授权");
    expect(a.summary).toContain("非法律意见");
  });

  it("renders en labels and summary", () => {
    const a = assessLicense("MIT", "en");
    expect(a.label).toBe("Permissive");
    expect(a.summary).toContain("not legal advice");
  });

  it("renders ja labels and summary", () => {
    const a = assessLicense("MIT", "ja");
    expect(a.label).toBe("パーミッシブ");
    expect(a.summary).toContain("法的助言ではありません");
  });

  it("renders ko labels and summary", () => {
    const a = assessLicense("MIT", "ko");
    expect(a.label).toBe("퍼미시브");
    expect(a.summary).toContain("법률 자문이 아닙니다");
  });

  it("falls back to en for an unknown locale", () => {
    expect(assessLicense("MIT", "fr-FR").label).toBe("Permissive");
    expect(assessLicense("MIT", "").label).toBe("Permissive");
    expect(assessLicense("MIT").label).toBe("Permissive");
  });

  it("uses distinct labels per tier in zh-TW", () => {
    const labels = new Set(
      (["permissive", "weak_copyleft", "strong_copyleft", "source_available", "unknown"] as LicenseTier[]).map(
        (tier) => assessLicense(tier === "unknown" ? null : tier === "permissive" ? "MIT" : tier === "weak_copyleft" ? "MPL-2.0" : tier === "strong_copyleft" ? "GPL-3.0" : "BUSL-1.1", "zh-TW").label,
      ),
    );
    expect(labels.size).toBe(5);
  });
});

describe("summarizePortfolioLicenses", () => {
  it("returns an all-zero structure for an empty portfolio", () => {
    const s = summarizePortfolioLicenses([]);
    expect(s.totalRepos).toBe(0);
    expect(s.topLicenses).toEqual([]);
    expect(s.attentionRepos).toEqual([]);
    expect(s.tierCounts).toEqual({
      permissive: 0,
      weak_copyleft: 0,
      strong_copyleft: 0,
      source_available: 0,
      unknown: 0,
    });
  });

  it("counts tiers across a mixed portfolio", () => {
    const s = summarizePortfolioLicenses([
      { fullName: "acme/one", license: "MIT" },
      { fullName: "acme/two", license: "MPL-2.0" },
      { fullName: "acme/three", license: "GPL-3.0" },
      { fullName: "acme/four", license: "BUSL-1.1" },
      { fullName: "acme/five", license: null },
    ]);
    expect(s.totalRepos).toBe(5);
    expect(s.tierCounts.permissive).toBe(1);
    expect(s.tierCounts.weak_copyleft).toBe(1);
    expect(s.tierCounts.strong_copyleft).toBe(1);
    expect(s.tierCounts.source_available).toBe(1);
    expect(s.tierCounts.unknown).toBe(1);
  });

  it("deduplicates repositories case-insensitively by fullName", () => {
    const s = summarizePortfolioLicenses([
      { fullName: "Acme/One", license: "MIT" },
      { fullName: "acme/one", license: "Apache-2.0" },
      { fullName: "acme/two", license: "MIT" },
    ]);
    expect(s.totalRepos).toBe(2);
    expect(s.tierCounts.permissive).toBe(2);
  });

  it("computes percentages without NaN and summing to 100", () => {
    const s = summarizePortfolioLicenses([
      { fullName: "acme/one", license: "MIT" },
      { fullName: "acme/two", license: "MIT" },
      { fullName: "acme/three", license: "GPL-3.0" },
      { fullName: "acme/four", license: null },
    ]);
    for (const entry of s.topLicenses) {
      expect(Number.isFinite(entry.percentage)).toBe(true);
      expect(entry.percentage).toBeGreaterThan(0);
    }
    const total = s.topLicenses.reduce((sum, e) => sum + e.percentage, 0);
    expect(Math.round(total)).toBe(100);
    const mit = s.topLicenses.find((e) => e.spdx === "MIT");
    expect(mit?.count).toBe(2);
    expect(mit?.percentage).toBe(50);
  });

  it("sorts topLicenses by count desc then alphabetically", () => {
    const s = summarizePortfolioLicenses([
      { fullName: "acme/a", license: "MIT" },
      { fullName: "acme/b", license: "ISC" },
      { fullName: "acme/c", license: "Zlib" },
      { fullName: "acme/d", license: "MIT" },
      { fullName: "acme/e", license: "Zlib" },
    ]);
    expect(s.topLicenses.map((e) => e.spdx)).toEqual(["MIT", "Zlib", "ISC"]);
    expect(s.topLicenses.map((e) => e.count)).toEqual([2, 2, 1]);
  });

  it("collects attentionRepos for strong copyleft, source available and unknown", () => {
    const s = summarizePortfolioLicenses([
      { fullName: "acme/gpl", license: "GPL-3.0" },
      { fullName: "acme/agpl", license: "AGPL-3.0" },
      { fullName: "acme/busl", license: "BUSL-1.1" },
      { fullName: "acme/none", license: null },
      { fullName: "acme/mit", license: "MIT" },
    ]);
    expect(s.attentionRepos.map((r) => r.fullName)).toEqual(["acme/agpl", "acme/busl", "acme/gpl", "acme/none"]);
    expect(s.attentionRepos.map((r) => r.tier)).toEqual([
      "strong_copyleft",
      "source_available",
      "strong_copyleft",
      "unknown",
    ]);
    expect(s.attentionRepos.find((r) => r.fullName === "acme/agpl")?.spdx).toBe("AGPL-3.0");
    expect(s.attentionRepos.find((r) => r.fullName === "acme/none")?.spdx).toBe("UNKNOWN");
  });

  it("never reports a permissive or weak copyleft repo as needing attention", () => {
    const s = summarizePortfolioLicenses([
      { fullName: "acme/mit", license: "MIT" },
      { fullName: "acme/mpl", license: "MPL-2.0" },
    ]);
    expect(s.attentionRepos).toEqual([]);
  });

  it("groups composite licenses under their representative SPDX id", () => {
    const s = summarizePortfolioLicenses([
      { fullName: "acme/a", license: "Apache-2.0 OR GPL-3.0" },
      { fullName: "acme/b", license: "Apache-2.0 OR GPL-3.0" },
    ]);
    expect(s.totalRepos).toBe(2);
    expect(s.tierCounts.permissive).toBe(2);
    expect(s.topLicenses[0]).toEqual({ spdx: "Apache-2.0", tier: "permissive", count: 2, percentage: 100 });
  });
});
