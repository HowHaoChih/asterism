/**
 * supply-chain-posture.test.ts
 *
 * 開源專案供應鏈與企業採用風險檢查清單引擎的測試。
 *
 * 覆蓋：五大檢查的 pass/warn/fail 分支、三級採用建議、授權分級、批次排序與去重、
 * __proto__／NaN／未來日期防護、Markdown 評估單與私人筆記隔離、金鑰遮罩、
 * 五語系與 fallback，以及 5,000 個專案的壓測。
 *
 * 假金鑰刻意在執行期組裝，避免觸發推送保護。
 */

import { describe, expect, it } from "vitest";
import {
  DEFAULT_STALE_THRESHOLD_DAYS,
  SUPPLY_CHAIN_POSTURE_LOCALES,
  SUPPLY_CHAIN_REDACTED,
  clampPostureScore,
  escapePostureMarkdown,
  evaluateSupplyChainBatch,
  evaluateSupplyChainPosture,
  formatSupplyChainTicketMarkdown,
  redactSupplyChainSecrets,
  resolveSupplyChainLocale,
  type SupplyChainPostureOptions,
  type SupplyChainPostureReport,
  type SupplyChainRepoInput,
} from "../src/supplyChainPosture.ts";
import { assessLicense } from "../src/licenseAdvisor.ts";

const NOW = "2026-06-01T00:00:00.000Z";
const RECENT = "2026-05-20T00:00:00.000Z";
const STALE = "2025-01-01T00:00:00.000Z";
const CODE = String.fromCharCode(96);

const FAKE = {
  ghp: ["ghp", "_", "a1b2c3d4e5f6g7h8i9j0"].join(""),
  pat: ["github_pat", "_", "11ABCDEFG0abcdefghij"].join(""),
  sk: ["sk", "-", "abcdEFGH1234ijklMNOP5678"].join(""),
  google: ["AIza", "SyD3xQ0aZb7c9d1e2f3g4h5i6j7k8l9m0n1"].join(""),
  aws: ["AKIA", "IOSFODNN7EXAMPLE"].join(""),
  bearer: ["Bearer", " ", "abcdefghijklmnopqrstuvwxyz012345"].join(""),
};

const NOTE = "PRIVATE-NOTE-MARKER";

const CHECK_ORDER = [
  "maintenance",
  "license",
  "security_policy",
  "advisories",
  "origin_and_docs",
] as const;

function repo(overrides: Partial<SupplyChainRepoInput> = {}): SupplyChainRepoInput {
  return {
    fullName: "acme/widget",
    stars: 1200,
    forks: 42,
    archived: false,
    isFork: false,
    pushedAt: RECENT,
    licenseSpdx: "MIT",
    hasSecurityPolicy: true,
    openSecurityAdvisories: 0,
    hasHomepage: true,
    hasDescription: true,
    ...overrides,
  };
}

function evaluate(
  overrides: Partial<SupplyChainRepoInput> = {},
  options: SupplyChainPostureOptions = {},
): SupplyChainPostureReport {
  return evaluateSupplyChainPosture(repo(overrides), { now: NOW, ...options });
}

function checkOf(report: SupplyChainPostureReport, id: string) {
  const item = report.checks.find((entry) => entry.id === id);
  expect(item, "check " + id + " must exist").toBeDefined();
  return item!;
}

describe("evaluateSupplyChainPosture：維護狀態檢查", () => {
  it("archived 專案在維護檢查上必定失敗", () => {
    const report = evaluate({ archived: true });
    expect(checkOf(report, "maintenance").status).toBe("fail");
    expect(report.failCount).toBeGreaterThanOrEqual(1);
  });

  it("archived 專案直接落到高度警戒", () => {
    expect(evaluate({ archived: true }).verdict).toBe("high_caution");
  });

  it("超過門檻的停滯專案得到警告", () => {
    const report = evaluate({ pushedAt: STALE });
    expect(checkOf(report, "maintenance").status).toBe("warn");
  });

  it("停滯警告的細節帶上天數與門檻", () => {
    const detail = checkOf(evaluate({ pushedAt: STALE }), "maintenance").detail;
    expect(detail).toContain("516");
    expect(detail).toContain("365");
  });

  it("剛好等於門檻天數時仍是通過", () => {
    const pushedAt = "2026-05-02T00:00:00.000Z";
    const report = evaluate({ pushedAt }, { staleThresholdDays: 30 });
    expect(checkOf(report, "maintenance").status).toBe("pass");
  });

  it("超過門檻一天就變成警告", () => {
    const pushedAt = "2026-05-01T00:00:00.000Z";
    const report = evaluate({ pushedAt }, { staleThresholdDays: 30 });
    expect(checkOf(report, "maintenance").status).toBe("warn");
  });

  it("缺少推送時間時無法確認活躍度", () => {
    const report = evaluate({ pushedAt: null });
    expect(checkOf(report, "maintenance").status).toBe("warn");
  });

  it("推送時間無法解析時同樣只給警告", () => {
    const report = evaluate({ pushedAt: "not-a-date" });
    expect(checkOf(report, "maintenance").status).toBe("warn");
    expect(Number.isFinite(report.score)).toBe(true);
  });

  it("未來時間戳不會產生 NaN 分數", () => {
    const report = evaluate({ pushedAt: "2099-01-01T00:00:00.000Z" });
    expect(checkOf(report, "maintenance").status).toBe("pass");
    expect(Number.isFinite(report.score)).toBe(true);
    expect(Number.isNaN(report.score)).toBe(false);
  });

  it("自訂門檻會覆蓋預設值", () => {
    const recent = evaluate({ pushedAt: RECENT }, { staleThresholdDays: 1 });
    expect(checkOf(recent, "maintenance").status).toBe("warn");
  });

  it("非法門檻值退回預設的 365 天", () => {
    expect(DEFAULT_STALE_THRESHOLD_DAYS).toBe(365);
    const report = evaluate({ pushedAt: STALE }, { staleThresholdDays: 0 });
    expect(checkOf(report, "maintenance").status).toBe("warn");
  });
});

describe("evaluateSupplyChainPosture：授權檢查", () => {
  const permissive = ["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "Unlicense", "0BSD", "Zlib", "BSL-1.0"];
  for (const spdx of permissive) {
    it("寬鬆商業授權 " + spdx + " 視為通過", () => {
      expect(checkOf(evaluate({ licenseSpdx: spdx }), "license").status).toBe("pass");
    });
  }

  const weak = ["MPL-2.0", "LGPL-2.1", "LGPL-3.0", "EPL-1.0", "EPL-2.0"];
  for (const spdx of weak) {
    it("弱 Copyleft 授權 " + spdx + " 視為警告", () => {
      expect(checkOf(evaluate({ licenseSpdx: spdx }), "license").status).toBe("warn");
    });
  }

  const strict = ["GPL-2.0", "GPL-3.0", "AGPL-3.0", "BUSL-1.1", "SSPL-1.0"];
  for (const spdx of strict) {
    it("強 Copyleft 或 Source-Available 授權 " + spdx + " 視為失敗", () => {
      expect(checkOf(evaluate({ licenseSpdx: spdx }), "license").status).toBe("fail");
    });
  }

  it("缺少授權時視為失敗", () => {
    expect(checkOf(evaluate({ licenseSpdx: null }), "license").status).toBe("fail");
  });

  it("NOASSERTION 視為失敗", () => {
    expect(checkOf(evaluate({ licenseSpdx: "NOASSERTION" }), "license").status).toBe("fail");
  });

  it("還不知道授權時只給警告，不說成沒有授權", () => {
    for (const locale of SUPPLY_CHAIN_POSTURE_LOCALES) {
      const unknown = checkOf(evaluate({ licenseSpdx: undefined }, { locale }), "license");
      const none = checkOf(evaluate({ licenseSpdx: null }, { locale }), "license");
      expect(unknown.status).toBe("warn");
      expect(unknown.detail).not.toBe(none.detail);
    }
  });

  it("授權分級與授權徽章用的引擎一致", () => {
    const expected = { permissive: "pass", weak_copyleft: "warn", strong_copyleft: "fail", source_available: "fail" };
    const ids = ["CC0-1.0", "PostgreSQL", "Artistic-2.0", "CDDL-1.0", "EUPL-1.2", "Elastic-2.0", "MIT OR GPL-3.0"];
    for (const spdx of ids) {
      const { tier } = assessLicense(spdx);
      expect(checkOf(evaluate({ licenseSpdx: spdx }), "license").status, spdx).toBe(
        expected[tier as keyof typeof expected],
      );
    }
  });

  it("授權徽章沒列出的同家族授權仍依家族分級", () => {
    expect(checkOf(evaluate({ licenseSpdx: "MIT-0" }), "license").status).toBe("pass");
    expect(checkOf(evaluate({ licenseSpdx: "BSD-4-Clause" }), "license").status).toBe("pass");
    expect(checkOf(evaluate({ licenseSpdx: "LGPL-2.0" }), "license").status).toBe("warn");
    expect(checkOf(evaluate({ licenseSpdx: "AGPL-1.0" }), "license").status).toBe("fail");
  });

  it("無法辨識的授權視為失敗", () => {
    expect(checkOf(evaluate({ licenseSpdx: "Proprietary-Internal" }), "license").status).toBe("fail");
  });

  it("授權大小寫不敏感", () => {
    expect(checkOf(evaluate({ licenseSpdx: "mit" }), "license").status).toBe("pass");
    expect(checkOf(evaluate({ licenseSpdx: "apache-2.0" }), "license").status).toBe("pass");
  });

  it("授權空白正規化成標準代號", () => {
    expect(checkOf(evaluate({ licenseSpdx: "Apache 2.0" }), "license").status).toBe("pass");
  });

  it("授權 -only 與 -or-later 後綴仍歸在強 Copyleft", () => {
    expect(checkOf(evaluate({ licenseSpdx: "GPL-3.0-only" }), "license").status).toBe("fail");
    expect(checkOf(evaluate({ licenseSpdx: "GPL-3.0-or-later" }), "license").status).toBe("fail");
  });

  it("授權失敗會拉高整體警戒層級", () => {
    expect(evaluate({ licenseSpdx: "AGPL-3.0" }).verdict).toBe("high_caution");
  });

  it("單一弱 Copyleft 警告只扣一半分數且不構成失敗", () => {
    const report = evaluate({ licenseSpdx: "MPL-2.0" });
    expect(report.failCount).toBe(0);
    expect(report.warnCount).toBe(1);
    expect(report.score).toBe(88);
    expect(report.verdict).toBe("ready");
  });

  it("弱 Copyleft 加上一個警告就落入需人工審查", () => {
    const report = evaluate({ licenseSpdx: "MPL-2.0", hasSecurityPolicy: undefined });
    expect(report.warnCount).toBe(2);
    expect(report.verdict).toBe("review_needed");
  });
});

describe("evaluateSupplyChainPosture：安全政策與資安警示", () => {
  it("有安全政策時視為通過", () => {
    expect(checkOf(evaluate({ hasSecurityPolicy: true }), "security_policy").status).toBe("pass");
  });

  it("明確沒有安全政策時視為失敗", () => {
    expect(checkOf(evaluate({ hasSecurityPolicy: false }), "security_policy").status).toBe("fail");
  });

  it("不知道有沒有安全政策時只給警告，不說成有或沒有", () => {
    const junk = ["true", "false", 0, 1, {}, []] as unknown as boolean[];
    for (const locale of SUPPLY_CHAIN_POSTURE_LOCALES) {
      const known = [true, false].map(
        (value) => checkOf(evaluate({ hasSecurityPolicy: value }, { locale }), "security_policy").detail,
      );
      for (const value of [undefined, null, ...junk]) {
        const item = checkOf(evaluate({ hasSecurityPolicy: value }, { locale }), "security_policy");
        expect(item.status).toBe("warn");
        expect(known).not.toContain(item.detail);
      }
    }
  });

  it("只缺安全政策時需人工審查：不可直接採用，也不到高度警戒", () => {
    const report = evaluate({ hasSecurityPolicy: false });
    expect(report).toMatchObject({ verdict: "review_needed", score: 84, failCount: 1, warnCount: 0 });
  });

  it("安全政策補不了其他失敗，缺少時也不會蓋過其他失敗", () => {
    for (const hasSecurityPolicy of [true, false, undefined]) {
      for (const broken of [{ archived: true }, { licenseSpdx: null }, { openSecurityAdvisories: 1 }]) {
        expect(evaluate({ hasSecurityPolicy, ...broken }).verdict).toBe("high_caution");
      }
    }
  });

  it("沒查過警示時，有安全政策才可能直接採用，而且警告仍然留著", () => {
    const verdictFor = (hasSecurityPolicy: boolean | undefined) =>
      evaluate({ hasSecurityPolicy, openSecurityAdvisories: undefined });
    expect(verdictFor(true)).toMatchObject({ verdict: "ready", score: 88, warnCount: 1 });
    expect(checkOf(verdictFor(true), "advisories").status).toBe("warn");
    expect(verdictFor(false).verdict).toBe("review_needed");
    expect(verdictFor(undefined).verdict).toBe("review_needed");
  });

  it("沒有未處理警示時視為通過", () => {
    expect(checkOf(evaluate({ openSecurityAdvisories: 0 }), "advisories").status).toBe("pass");
  });

  it("存在未處理警示時視為失敗", () => {
    expect(checkOf(evaluate({ openSecurityAdvisories: 2 }), "advisories").status).toBe("fail");
  });

  it("警示數量為 NaN 時不會污染評分", () => {
    const report = evaluate({ openSecurityAdvisories: Number.NaN });
    expect(checkOf(report, "advisories").status).toBe("warn");
    expect(Number.isFinite(report.score)).toBe(true);
  });

  it("沒查過警示時只給警告，不說成沒有警示", () => {
    for (const locale of SUPPLY_CHAIN_POSTURE_LOCALES) {
      const clear = checkOf(evaluate({ openSecurityAdvisories: 0 }, { locale }), "advisories");
      for (const value of [undefined, null]) {
        const item = checkOf(evaluate({ openSecurityAdvisories: value }, { locale }), "advisories");
        expect(item.status).toBe("warn");
        expect(item.detail).not.toBe(clear.detail);
      }
    }
  });

  it("警示數量為負數時視為沒有警示", () => {
    expect(checkOf(evaluate({ openSecurityAdvisories: -3 }), "advisories").status).toBe("pass");
  });

  it("警示數量為零值以外的正數時必定失敗", () => {
    expect(evaluate({ openSecurityAdvisories: 1 }).verdict).toBe("high_caution");
  });
});

describe("evaluateSupplyChainPosture：來源與文件", () => {
  it("fork 專案視為警告", () => {
    expect(checkOf(evaluate({ isFork: true }), "origin_and_docs").status).toBe("warn");
  });

  it("不知道是不是 fork 時只給警告，不說成原始專案", () => {
    for (const locale of SUPPLY_CHAIN_POSTURE_LOCALES) {
      const unknown = checkOf(evaluate({ isFork: undefined }, { locale }), "origin_and_docs");
      expect(unknown.status).toBe("warn");
      expect(unknown.detail).not.toBe(checkOf(evaluate({}, { locale }), "origin_and_docs").detail);
    }
  });

  it("非 fork 且有描述時視為通過", () => {
    expect(checkOf(evaluate({ isFork: false, hasDescription: true }), "origin_and_docs").status).toBe("pass");
  });

  it("非 fork 且只有官網時視為通過", () => {
    expect(checkOf(evaluate({ isFork: false, hasDescription: false, hasHomepage: true }), "origin_and_docs").status).toBe("pass");
  });

  it("既非 fork 又沒有描述或官網時視為警告", () => {
    const report = evaluate({ isFork: false, hasDescription: false, hasHomepage: false });
    expect(checkOf(report, "origin_and_docs").status).toBe("warn");
  });
});

describe("evaluateSupplyChainPosture：採用建議與評分", () => {
  it("五項全數通過時分數為 100 且建議為可直接採用", () => {
    const report = evaluate();
    expect(report.score).toBe(100);
    expect(report.verdict).toBe("ready");
    expect(report.passCount).toBe(5);
    expect(report.warnCount).toBe(0);
    expect(report.failCount).toBe(0);
  });

  it("只有一項警告時仍可直接採用", () => {
    const report = evaluate({ hasSecurityPolicy: undefined });
    expect(report.warnCount).toBe(1);
    expect(report.failCount).toBe(0);
    expect(report.verdict).toBe("ready");
  });

  it("兩項警告時建議為需人工審查", () => {
    const report = evaluate({ hasSecurityPolicy: undefined, isFork: true });
    expect(report.warnCount).toBe(2);
    expect(report.verdict).toBe("review_needed");
  });

  it("分數低於門檻時建議為需人工審查", () => {
    const report = evaluate({ hasSecurityPolicy: undefined, isFork: true, licenseSpdx: "MPL-2.0" });
    expect(report.warnCount).toBe(3);
    expect(report.score).toBeLessThan(80);
    expect(report.verdict).toBe("review_needed");
  });

  it("安全政策以外的任一失敗即為高度警戒", () => {
    const report = evaluate({ archived: true });
    expect(report.failCount).toBe(1);
    expect(report.verdict).toBe("high_caution");
  });

  it("分數低於 55 時必定是高度警戒", () => {
    const report = evaluate({ licenseSpdx: "AGPL-3.0", openSecurityAdvisories: 3 });
    expect(report.score).toBeLessThan(55);
    expect(report.verdict).toBe("high_caution");
  });

  it("分數永遠是 0..100 的整數", () => {
    const cases = [
      evaluate(),
      evaluate({ archived: true }),
      evaluate({ licenseSpdx: "GPL-3.0", openSecurityAdvisories: 5 }),
      evaluate({ pushedAt: null, hasSecurityPolicy: undefined }),
    ];
    for (const report of cases) {
      expect(Number.isInteger(report.score)).toBe(true);
      expect(report.score).toBeGreaterThanOrEqual(0);
      expect(report.score).toBeLessThanOrEqual(100);
    }
  });

  it("檢查清單固定為五項且順序固定", () => {
    const report = evaluate();
    expect(report.checks).toHaveLength(5);
    expect(report.checks.map((entry) => entry.id)).toEqual([...CHECK_ORDER]);
  });

  it("同一輸入永遠得到同一份輸出", () => {
    const first = evaluate();
    const second = evaluate();
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it("評估時間由注入的 now 決定", () => {
    const report = evaluate({}, { now: "2026-01-02T03:04:05.000Z" });
    expect(report.evaluatedAt).toBe("2026-01-02T03:04:05.000Z");
  });

  it("now 也能接受 Date 物件", () => {
    const report = evaluateSupplyChainPosture(repo(), { now: new Date(Date.parse(NOW)) });
    expect(report.evaluatedAt).toBe(NOW);
  });

  it("摘要文字會帶上分數、統計與採用建議", () => {
    const report = evaluate();
    expect(report.summaryText).toContain("100");
    expect(report.summaryText).toContain("acme/widget");
    expect(report.summaryText).toContain(report.verdictLabel);
  });
});

describe("evaluateSupplyChainBatch：批次評估", () => {
  it("大小寫不同的同一個專案只算一次", () => {
    const batch = evaluateSupplyChainBatch(
      [repo({ fullName: "acme/widget" }), repo({ fullName: "ACME/Widget" })],
      { now: NOW },
    );
    expect(batch.totalRepos).toBe(1);
    expect(batch.reports).toHaveLength(1);
  });

  it("非法 owner/repo 會被忽略", () => {
    const batch = evaluateSupplyChainBatch(
      [
        repo({ fullName: "not-a-repo" }),
        repo({ fullName: "a/b/c" }),
        repo({ fullName: "owner/" }),
        repo({ fullName: "/repo" }),
        repo(),
      ],
      { now: NOW },
    );
    expect(batch.totalRepos).toBe(1);
  });

  it("保留字樣的儲存庫名稱會被忽略", () => {
    const batch = evaluateSupplyChainBatch(
      [
        repo({ fullName: "__proto__/polluted" }),
        repo({ fullName: "owner/__proto__" }),
        repo({ fullName: "constructor/thing" }),
        repo(),
      ],
      { now: NOW },
    );
    expect(batch.totalRepos).toBe(1);
    expect(batch.reports[0].fullName).toBe("acme/widget");
  });

  it("報告依採用建議分組排序", () => {
    const batch = evaluateSupplyChainBatch(
      [
        repo({ fullName: "acme/ready" }),
        repo({ fullName: "acme/warn", hasSecurityPolicy: false, isFork: true }),
        repo({ fullName: "acme/fail", archived: true }),
      ],
      { now: NOW },
    );
    expect(batch.reports.map((entry) => entry.verdict)).toEqual([
      "high_caution",
      "review_needed",
      "ready",
    ]);
  });

  it("同一組建議內依分數升冪排序", () => {
    const batch = evaluateSupplyChainBatch(
      [
        repo({ fullName: "acme/perfect" }),
        repo({ fullName: "acme/onewarn", hasSecurityPolicy: undefined }),
      ],
      { now: NOW },
    );
    expect(batch.reports.map((entry) => entry.score)).toEqual([92, 100]);
  });

  it("各級採用建議的數量統計正確", () => {
    const batch = evaluateSupplyChainBatch(
      [
        repo({ fullName: "acme/ready" }),
        repo({ fullName: "acme/warn", hasSecurityPolicy: false, isFork: true }),
        repo({ fullName: "acme/fail", archived: true }),
      ],
      { now: NOW },
    );
    expect(batch.countsByVerdict.ready).toBe(1);
    expect(batch.countsByVerdict.review_needed).toBe(1);
    expect(batch.countsByVerdict.high_caution).toBe(1);
    expect(
      batch.countsByVerdict.ready +
        batch.countsByVerdict.review_needed +
        batch.countsByVerdict.high_caution,
    ).toBe(batch.totalRepos);
  });

  it("空批次回傳空的摘要", () => {
    const batch = evaluateSupplyChainBatch([], { now: NOW });
    expect(batch.totalRepos).toBe(0);
    expect(batch.reports).toHaveLength(0);
    expect(batch.summaryText.length).toBeGreaterThan(0);
  });

  it("批次摘要會帶上總數與各級數量", () => {
    const batch = evaluateSupplyChainBatch(
      [repo({ fullName: "acme/ready" }), repo({ fullName: "acme/fail", archived: true })],
      { now: NOW, locale: "en" },
    );
    expect(batch.summaryText).toContain("2");
    expect(batch.summaryText).toContain("1");
  });

  it("批次評估是確定性的", () => {
    const inputs = [repo({ fullName: "acme/b" }), repo({ fullName: "acme/a" })];
    const first = evaluateSupplyChainBatch(inputs, { now: NOW });
    const second = evaluateSupplyChainBatch(inputs, { now: NOW });
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it("批次會沿用指定的語系", () => {
    const batch = evaluateSupplyChainBatch([repo()], { now: NOW, locale: "ja" });
    expect(batch.locale).toBe("ja");
    expect(batch.reports[0].locale).toBe("ja");
  });
});

describe("安全不變量", () => {
  it("__proto__ 形式的專案名稱不會污染物件原型", () => {
    evaluateSupplyChainBatch(
      [repo({ fullName: "__proto__/polluted" }), repo({ fullName: "acme/widget" })],
      { now: NOW },
    );
    expect(({} as Record<string, unknown>).ready).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty("ready");
    expect(Object.prototype).not.toHaveProperty("polluted");
  });

  it("統計物件只帶三個已知鍵", () => {
    const batch = evaluateSupplyChainBatch([repo()], { now: NOW });
    expect(Object.keys(batch.countsByVerdict).sort()).toEqual(["high_caution", "ready", "review_needed"]);
  });

  it("分數夾在 0..100 之間", () => {
    expect(clampPostureScore(-50)).toBe(0);
    expect(clampPostureScore(1000)).toBe(100);
    expect(clampPostureScore(Number.NaN)).toBe(0);
    expect(clampPostureScore(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampPostureScore(42.4)).toBe(42);
  });

  it("私人筆記永遠不會進入評估輸出", () => {
    const report = evaluate({ personalNote: NOTE });
    expect(JSON.stringify(report)).not.toContain(NOTE);
  });

  it("私人筆記不會進入 Markdown 評估單", () => {
    const report = evaluate({ personalNote: NOTE });
    expect(formatSupplyChainTicketMarkdown(report)).not.toContain(NOTE);
  });

  it("未知的語系退回英文", () => {
    expect(resolveSupplyChainLocale("klingon")).toBe("en");
    expect(resolveSupplyChainLocale(undefined)).toBe("en");
    expect(evaluate({}, { locale: "klingon" }).locale).toBe("en");
  });

  it("語系字串會被正規化", () => {
    expect(resolveSupplyChainLocale("zh-TW")).toBe("zh-TW");
    expect(resolveSupplyChainLocale("zh_CN")).toBe("zh-CN");
    expect(resolveSupplyChainLocale("JA")).toBe("ja");
    expect(resolveSupplyChainLocale(" ko-KR ")).toBe("ko");
  });

  it("空的專案輸入不會讓評估爆掉", () => {
    const report = evaluateSupplyChainPosture({} as SupplyChainRepoInput, { now: NOW });
    expect(report.checks).toHaveLength(5);
    expect(Number.isFinite(report.score)).toBe(true);
  });

  it("所有已知的金鑰形狀都會被遮罩", () => {
    for (const value of [FAKE.ghp, FAKE.pat, FAKE.sk, FAKE.google, FAKE.aws, FAKE.bearer]) {
      const masked = redactSupplyChainSecrets("prefix " + value + " suffix");
      expect(masked).not.toContain(value);
      expect(masked).toContain(SUPPLY_CHAIN_REDACTED);
    }
  });

  it("遮罩後的佔位符不會被 Markdown 跳脫", () => {
    const escaped = escapePostureMarkdown("token " + FAKE.ghp);
    expect(escaped).toContain(SUPPLY_CHAIN_REDACTED);
    expect(escaped).not.toContain("\\[");
  });

  it("Markdown 跳脫會處理控制字元與特殊符號", () => {
    const escaped = escapePostureMarkdown("a|b\nc");
    expect(escaped).toContain("\\|");
    expect(escaped).not.toContain("\n");
  });
});

describe("formatSupplyChainTicketMarkdown：評估單", () => {
  it("輸出的標題帶有專案名稱", () => {
    const md = formatSupplyChainTicketMarkdown(evaluate());
    expect(md.startsWith("# ")).toBe(true);
    expect(md).toContain(CODE + "acme/widget" + CODE);
  });

  it("只輸出 github.com 的專案連結", () => {
    const md = formatSupplyChainTicketMarkdown(evaluate());
    expect(md).toContain("https://github.com/acme/widget");
    expect(md).not.toContain("http://");
  });

  it("評估單包含採用建議與分數", () => {
    const md = formatSupplyChainTicketMarkdown(evaluate({}, { locale: "zh-TW" }));
    expect(md).toContain("100");
    expect(md).toContain("可直接採用");
  });

  it("評估單的採用建議會跟著語系切換", () => {
    const english = formatSupplyChainTicketMarkdown(evaluate({}, { locale: "en" }));
    expect(english).toContain("Ready to adopt");
    const japanese = formatSupplyChainTicketMarkdown(evaluate({}, { locale: "ja" }));
    expect(japanese).toContain("採用可");
  });

  it("評估單包含五列檢查表", () => {
    const md = formatSupplyChainTicketMarkdown(evaluate());
    const rows = md.split("\n").filter((line) => line.startsWith("| ") && !line.includes("---"));
    expect(rows.length).toBeGreaterThanOrEqual(6);
  });

  it("評估單使用在地化的檢查標題", () => {
    const report = evaluate();
    const md = formatSupplyChainTicketMarkdown(report);
    for (const check of report.checks) {
      expect(md).toContain(check.label);
    }
  });

  it("評估單不會洩漏內部代號", () => {
    const md = formatSupplyChainTicketMarkdown(evaluate());
    expect(md).not.toContain("security_policy");
    expect(md).not.toContain("origin_and_docs");
    expect(md).not.toContain("review_needed");
    expect(md).not.toContain("high_caution");
  });

  it("動態組裝的假金鑰會被遮罩", () => {
    const report = evaluate();
    const forged: SupplyChainPostureReport = {
      ...report,
      checks: report.checks.map((check, index) =>
        index === 0 ? { ...check, detail: check.detail + " " + FAKE.ghp } : check,
      ),
    };
    const md = formatSupplyChainTicketMarkdown(forged);
    expect(md).not.toContain(FAKE.ghp);
    expect(md).toContain(SUPPLY_CHAIN_REDACTED);
  });

  it("非法專案名稱不會變成連結", () => {
    const report = evaluate({ fullName: "not a repo" }, { locale: "zh-TW" });
    const md = formatSupplyChainTicketMarkdown(report);
    expect(md).not.toContain("https://github.com/");
    expect(md).toContain("未提供有效的 owner/repo");
  });

  it("英文評估單不含中日韓字元", () => {
    const md = formatSupplyChainTicketMarkdown(evaluate({}, { locale: "en" }));
    expect(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(md)).toBe(false);
  });

  it("評估單可被重複產生且內容一致", () => {
    const report = evaluate();
    expect(formatSupplyChainTicketMarkdown(report)).toBe(formatSupplyChainTicketMarkdown(report));
  });
});

describe("五語系在地化", () => {
  it("支援的五個語系都被列出", () => {
    expect([...SUPPLY_CHAIN_POSTURE_LOCALES]).toEqual(["zh-TW", "zh-CN", "en", "ja", "ko"]);
  });

  it("每個語系都有五項帶標題與細節的檢查", () => {
    for (const locale of SUPPLY_CHAIN_POSTURE_LOCALES) {
      const report = evaluate({}, { locale });
      expect(report.checks).toHaveLength(5);
      for (const check of report.checks) {
        expect(check.label.length).toBeGreaterThan(0);
        expect(check.detail.length).toBeGreaterThan(0);
      }
    }
  });

  it("各語系的檢查標題互不相同", () => {
    const labels = SUPPLY_CHAIN_POSTURE_LOCALES.map(
      (locale) => checkOf(evaluate({}, { locale }), "maintenance").label,
    );
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("各語系的採用建議標籤互不相同", () => {
    const labels = SUPPLY_CHAIN_POSTURE_LOCALES.map((locale) => evaluate({}, { locale }).verdictLabel);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("繁中、簡中、日文與韓文各用自己的文字", () => {
    expect(checkOf(evaluate({}, { locale: "zh-TW" }), "maintenance").label).toContain("維護");
    expect(checkOf(evaluate({}, { locale: "zh-CN" }), "maintenance").label).toContain("维护");
    expect(checkOf(evaluate({}, { locale: "ja" }), "maintenance").label).toContain("メンテナンス");
    expect(checkOf(evaluate({}, { locale: "ko" }), "maintenance").label).toContain("유지보수");
  });

  it("英文版使用英文標題", () => {
    expect(checkOf(evaluate({}, { locale: "en" }), "maintenance").label).toContain("Maintenance");
  });

  it("未知語系的評估單退回英文", () => {
    const md = formatSupplyChainTicketMarkdown(evaluate({}, { locale: "fr-FR" }));
    expect(md).toContain("Adoption recommendation");
  });

  it("每個語系的細節都會填入實際數值", () => {
    for (const locale of SUPPLY_CHAIN_POSTURE_LOCALES) {
      const detail = checkOf(evaluate({ pushedAt: STALE }, { locale }), "maintenance").detail;
      expect(detail).toContain("516");
      expect(detail).not.toContain("{days}");
      expect(detail).not.toContain("{threshold}");
    }
  });

  it("每個語系的評估單都不含內部代號", () => {
    for (const locale of SUPPLY_CHAIN_POSTURE_LOCALES) {
      const md = formatSupplyChainTicketMarkdown(evaluate({}, { locale }));
      expect(md).not.toContain("security_policy");
      expect(md).not.toContain("origin_and_docs");
      expect(md).not.toContain("review_needed");
      expect(md).not.toContain("high_caution");
    }
  });
});

describe("壓測：5,000 個專案", () => {
  function buildRepos(count: number): SupplyChainRepoInput[] {
    const list: SupplyChainRepoInput[] = [];
    for (let index = 0; index < count; index += 1) {
      list.push(
        repo({
          fullName: "org" + index + "/repo" + index,
          stars: index,
          forks: index % 97,
          archived: index % 23 === 0,
          isFork: index % 17 === 0,
          pushedAt: index % 11 === 0 ? STALE : RECENT,
          licenseSpdx: index % 7 === 0 ? "GPL-3.0" : index % 5 === 0 ? "MPL-2.0" : "MIT",
          hasSecurityPolicy: index % 3 !== 0,
          openSecurityAdvisories: index % 31 === 0 ? 2 : 0,
          hasDescription: index % 13 !== 0,
          hasHomepage: index % 19 !== 0,
        }),
      );
    }
    return list;
  }

  it("5,000 個專案的批次評估在毫秒級完成", () => {
    const inputs = buildRepos(5000);
    // 取三次中最快的一次：其他測試同時占用 CPU 時，量到的是排程而不是引擎本身。
    let elapsed = Number.POSITIVE_INFINITY;
    let batch = evaluateSupplyChainBatch(inputs, { now: NOW });
    for (let round = 0; round < 3; round += 1) {
      const started = performance.now();
      batch = evaluateSupplyChainBatch(inputs, { now: NOW });
      const roundElapsed = performance.now() - started;
      if (roundElapsed < elapsed) elapsed = roundElapsed;
    }
    console.log("supply-chain-posture: 5,000 repos evaluated in " + elapsed.toFixed(2) + " ms");
    expect(batch.totalRepos).toBe(5000);
    expect(batch.reports).toHaveLength(5000);
    expect(elapsed).toBeLessThan(250);
  });

  it("5,000 個專案的評估結果是確定性的", () => {
    const inputs = buildRepos(5000);
    const first = evaluateSupplyChainBatch(inputs, { now: NOW });
    const second = evaluateSupplyChainBatch(inputs, { now: NOW });
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it("5,000 個專案的批次裡每份評分都在合法區間", () => {
    const batch = evaluateSupplyChainBatch(buildRepos(5000), { now: NOW });
    for (const report of batch.reports) {
      expect(Number.isInteger(report.score)).toBe(true);
      expect(report.score).toBeGreaterThanOrEqual(0);
      expect(report.score).toBeLessThanOrEqual(100);
      expect(report.checks).toHaveLength(5);
    }
  });
});
