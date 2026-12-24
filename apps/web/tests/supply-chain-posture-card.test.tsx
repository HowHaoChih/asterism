// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  ADOPTION_VERDICTS,
  SUPPLY_CHAIN_CHECK_IDS,
  SUPPLY_CHAIN_POSTURE_COPY,
  SupplyChainPostureCard,
  buildFallbackTicketMarkdown,
  clampPostureScore,
  escapePostureText,
  formatPostureCount,
  formatPostureScore,
  isSafeRepoFullName,
  normalizeCheckStatus,
  normalizeVerdict,
  postureTicketFilename,
  redactPostureSecrets,
  repoProjectUrl,
  resolveCheckCounts,
  resolvePostureLocale,
  sanitizeRepoFullName,
  supplyChainPostureCopy,
  triggerPostureDownload,
  type PostureCheckItemView,
  type SupplyChainPostureCardProps,
  type SupplyChainPostureReportView,
} from "../src/components/SupplyChainPostureCard";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const DASH = "\u2014";

const SOURCE_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../src/components/SupplyChainPostureCard.tsx",
);
const SOURCE = readFileSync(SOURCE_PATH, "utf8");

/**
 * A credential-shaped string, assembled at runtime so that the repository never
 * holds a literal that push protection would flag.
 */
const FAKE_TOKEN = ["gh", "p", "_", "a".repeat(36)].join("");

const CHECKS: readonly PostureCheckItemView[] = [
  {
    id: "maintenance",
    status: "pass",
    label: "最近 30 天仍有提交",
    detail: "最後一次提交在 3 天前，issue 有回覆。",
  },
  {
    id: "license",
    status: "pass",
    label: "MIT 授權",
    detail: "授權允許商用與修改。",
  },
  {
    id: "security_policy",
    status: "warn",
    label: "沒有 SECURITY.md",
    detail: "未見安全政策文件，漏洞回報流程不明。",
  },
  {
    id: "advisories",
    status: "pass",
    label: "無已知漏洞",
    detail: "GitHub Advisory 沒有列出相關公告。",
  },
  {
    id: "origin_and_docs",
    status: "fail",
    label: "來源與文件不足",
    detail: "沒有 README 章節說明部署方式。",
  },
];

const REPORT: SupplyChainPostureReportView = {
  evaluatedAt: "2026-01-05T00:00:00.000Z",
  fullName: "acme/alpha",
  verdict: "review_needed",
  verdictLabel: "需人工複核",
  score: 72,
  checks: CHECKS,
  passCount: 3,
  warnCount: 1,
  failCount: 1,
  summaryText: "維護與授權沒問題，但缺少安全政策與部署文件。",
};

function renderCard(props: Partial<SupplyChainPostureCardProps> = {}) {
  return render(<SupplyChainPostureCard report={REPORT} locale="en" {...props} />);
}

const card = () => screen.getByTestId("supply-chain-posture-card");
const text = (id: string) => screen.getByTestId(id).textContent ?? "";

/* ========================================================================== */
/* Numbers                                                                    */
/* ========================================================================== */

describe("posture figures", () => {
  it("clamps a score into 0..100", () => {
    expect(formatPostureScore(88)).toBe("88");
    expect(formatPostureScore(140)).toBe("100");
    expect(formatPostureScore(-5)).toBe("0");
    expect(formatPostureScore(0)).toBe("0");
    expect(formatPostureScore(100)).toBe("100");
  });

  it("never writes NaN into a score", () => {
    expect(formatPostureScore(Number.NaN)).toBe(DASH);
    expect(formatPostureScore(Number.POSITIVE_INFINITY)).toBe(DASH);
    expect(formatPostureScore(Number.NEGATIVE_INFINITY)).toBe(DASH);
  });

  it("clamps a score for the progress bar", () => {
    expect(clampPostureScore(74)).toBe(74);
    expect(clampPostureScore(140)).toBe(100);
    expect(clampPostureScore(-20)).toBe(0);
    expect(clampPostureScore(Number.NaN)).toBe(0);
    expect(clampPostureScore(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampPostureScore(Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it("formats a count", () => {
    expect(formatPostureCount(4)).toBe("4");
    expect(formatPostureCount(4.6)).toBe("5");
    expect(formatPostureCount(Number.NaN)).toBe(DASH);
  });

  it("never shows a negative count", () => {
    expect(formatPostureCount(-3)).toBe("0");
  });

  it("keeps a known verdict", () => {
    expect(normalizeVerdict("ready")).toBe("ready");
    expect(normalizeVerdict("review_needed")).toBe("review_needed");
    expect(normalizeVerdict("high_caution")).toBe("high_caution");
  });

  it("turns an unknown verdict into a review", () => {
    expect(normalizeVerdict("maybe")).toBe("review_needed");
    expect(normalizeVerdict(undefined)).toBe("review_needed");
    expect(normalizeVerdict(42)).toBe("review_needed");
  });

  it("turns an unknown status into a warning", () => {
    expect(normalizeCheckStatus("pass")).toBe("pass");
    expect(normalizeCheckStatus("warn")).toBe("warn");
    expect(normalizeCheckStatus("fail")).toBe("fail");
    expect(normalizeCheckStatus("unknown")).toBe("warn");
    expect(normalizeCheckStatus(undefined)).toBe("warn");
  });

  it("uses the reported counters", () => {
    expect(resolveCheckCounts(REPORT)).toEqual({ pass: 3, warn: 1, fail: 1 });
  });

  it("derives the counters when the report does not carry them", () => {
    const broken = { ...REPORT, passCount: Number.NaN, warnCount: Number.NaN, failCount: Number.NaN };
    expect(resolveCheckCounts(broken)).toEqual({ pass: 3, warn: 1, fail: 1 });
  });

  it("never shows a negative counter", () => {
    const negative = { ...REPORT, passCount: -2 };
    expect(resolveCheckCounts(negative).pass).toBe(0);
  });

  it("counts nothing for an empty report", () => {
    const empty = { ...REPORT, checks: [], passCount: 0, warnCount: 0, failCount: 0 };
    expect(resolveCheckCounts(empty)).toEqual({ pass: 0, warn: 0, fail: 0 });
  });
});

/* ========================================================================== */
/* Repository names                                                           */
/* ========================================================================== */

describe("repository names", () => {
  it("accepts a plain owner/repo", () => {
    expect(isSafeRepoFullName("acme/alpha")).toBe(true);
    expect(isSafeRepoFullName("acme.io/my_repo.js")).toBe(true);
    expect(isSafeRepoFullName(" acme/alpha ")).toBe(true);
  });

  it("rejects a name that is not owner/repo", () => {
    expect(isSafeRepoFullName("acme")).toBe(false);
    expect(isSafeRepoFullName("acme/alpha/extra")).toBe(false);
    expect(isSafeRepoFullName("acme alpha")).toBe(false);
    expect(isSafeRepoFullName("<img src=x>")).toBe(false);
    expect(isSafeRepoFullName("")).toBe(false);
    expect(isSafeRepoFullName(undefined)).toBe(false);
  });

  it("rejects a reserved name", () => {
    expect(isSafeRepoFullName("__proto__/alpha")).toBe(false);
    expect(isSafeRepoFullName("acme/constructor")).toBe(false);
  });

  it("strips every character a repository name cannot hold", () => {
    expect(sanitizeRepoFullName("acme/alpha")).toBe("acme/alpha");
    expect(sanitizeRepoFullName("acme/ <b>")).toBe("acme/b");
    expect(sanitizeRepoFullName(undefined)).toBe("");
  });

  it("writes a github link only for a safe name", () => {
    expect(repoProjectUrl("acme/alpha")).toBe("https://github.com/acme/alpha");
    expect(repoProjectUrl("not a repo")).toBe("");
  });
});

/* ========================================================================== */
/* Secret masking                                                             */
/* ========================================================================== */

describe("secret masking", () => {
  it("masks a credential-shaped string", () => {
    const masked = redactPostureSecrets("token " + FAKE_TOKEN + " end");
    expect(masked).not.toContain(FAKE_TOKEN);
    expect(masked).toContain("[REDACTED]");
  });

  it("leaves an ordinary string alone", () => {
    expect(redactPostureSecrets("acme/alpha")).toBe("acme/alpha");
    expect(redactPostureSecrets("")).toBe("");
  });

  it("keeps a credential out of one piece of Markdown text", () => {
    const escaped = escapePostureText("use " + FAKE_TOKEN + " now");
    expect(escaped).not.toContain(FAKE_TOKEN);
    expect(escaped).toContain("[REDACTED]");
  });

  it("folds a line break into a space", () => {
    expect(escapePostureText("first\nsecond")).toBe("first second");
  });

  it("escapes the Markdown control characters", () => {
    expect(escapePostureText("a|b")).toBe("a\\|b");
  });

  it("returns an empty string for anything that is not a string", () => {
    expect(escapePostureText(undefined)).toBe("");
    expect(escapePostureText(42)).toBe("");
  });
});

/* ========================================================================== */
/* Localized copy                                                             */
/* ========================================================================== */

describe("localized copy", () => {
  it("falls back to English for an unknown locale", () => {
    expect(supplyChainPostureCopy("fr-FR")).toBe(SUPPLY_CHAIN_POSTURE_COPY.en);
    expect(supplyChainPostureCopy(undefined)).toBe(SUPPLY_CHAIN_POSTURE_COPY.en);
    expect(supplyChainPostureCopy("")).toBe(SUPPLY_CHAIN_POSTURE_COPY.en);
  });

  it("keeps a known locale", () => {
    expect(supplyChainPostureCopy("zh-TW")).toBe(SUPPLY_CHAIN_POSTURE_COPY["zh-TW"]);
    expect(supplyChainPostureCopy("ja")).toBe(SUPPLY_CHAIN_POSTURE_COPY.ja);
  });

  it("has a full copy for every supported locale", () => {
    for (const locale of LOCALES) {
      const copy = SUPPLY_CHAIN_POSTURE_COPY[locale];
      expect(copy).toBeDefined();
      expect(copy.title.length).toBeGreaterThan(0);
      expect(copy.subtitle.length).toBeGreaterThan(0);
      expect(copy.expandLabel.length).toBeGreaterThan(0);
      expect(copy.collapseLabel.length).toBeGreaterThan(0);
      for (const verdict of ADOPTION_VERDICTS) {
        expect(copy.verdicts[verdict].length).toBeGreaterThan(0);
        expect(copy.ticket.advice[verdict].length).toBeGreaterThan(0);
      }
      for (const id of SUPPLY_CHAIN_CHECK_IDS) {
        expect(copy.checkLabels[id].length).toBeGreaterThan(0);
      }
      expect(copy.ticket.title.length).toBeGreaterThan(0);
      expect(copy.ticket.footer.length).toBeGreaterThan(0);
    }
  });

  it("does not repeat the same copy for every locale", () => {
    const titles = LOCALES.map((locale) => SUPPLY_CHAIN_POSTURE_COPY[locale].title);
    expect(new Set(titles).size).toBe(LOCALES.length);
  });

  it("resolves the locale it renders in", () => {
    expect(resolvePostureLocale("zh-TW")).toBe("zh-TW");
    expect(resolvePostureLocale("ja")).toBe("ja");
    expect(resolvePostureLocale("fr")).toBe("en");
    expect(resolvePostureLocale(undefined)).toBe("en");
  });

  it("keeps a Chinese variant instead of dropping it to English", () => {
    expect(resolvePostureLocale("zh-Hant-TW")).toBe("zh-TW");
    expect(resolvePostureLocale("zh-Hans-CN")).toBe("zh-CN");
    expect(resolvePostureLocale("zh")).toBe("zh-TW");
  });
});

/* ========================================================================== */
/* The verdict                                                                */
/* ========================================================================== */

describe("adoption verdict", () => {
  it.each(ADOPTION_VERDICTS)("shows the %s verdict", (verdict) => {
    renderCard({ report: { ...REPORT, verdict, verdictLabel: undefined } });
    expect(card().dataset.verdict).toBe(verdict);
    expect(text("posture-verdict")).toBe(SUPPLY_CHAIN_POSTURE_COPY.en.verdicts[verdict]);
  });

  it("uses the label the engine wrote", () => {
    renderCard();
    expect(text("posture-verdict")).toBe("需人工複核");
  });

  it("falls back to the local verdict when the label is empty", () => {
    renderCard({ report: { ...REPORT, verdictLabel: "   " } });
    expect(text("posture-verdict")).toBe(SUPPLY_CHAIN_POSTURE_COPY.en.verdicts.review_needed);
  });

  it("treats an unknown verdict as a review", () => {
    renderCard({
      report: { ...REPORT, verdict: "bogus" as SupplyChainPostureReportView["verdict"], verdictLabel: undefined },
    });
    expect(card().dataset.verdict).toBe("review_needed");
    expect(text("posture-verdict")).toBe(SUPPLY_CHAIN_POSTURE_COPY.en.verdicts.review_needed);
  });

  it("names the verdict in words, not only in colour", () => {
    renderCard();
    expect(text("posture-verdict").length).toBeGreaterThan(0);
  });
});

/* ========================================================================== */
/* Score and counters                                                         */
/* ========================================================================== */

describe("score and counters", () => {
  it("shows the score", () => {
    renderCard();
    expect(text("posture-score-value")).toContain("72");
  });

  it("draws the score as a progress bar", () => {
    renderCard();
    const bar = screen.getByTestId("posture-score");
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.getAttribute("aria-valuenow")).toBe("72");
  });

  it("clamps a score that is out of range", () => {
    renderCard({ report: { ...REPORT, score: 480 } });
    expect(screen.getByTestId("posture-score").getAttribute("aria-valuenow")).toBe("100");
    expect(text("posture-score-value")).toContain("100");
  });

  it("clamps a negative score", () => {
    renderCard({ report: { ...REPORT, score: -30 } });
    expect(screen.getByTestId("posture-score").getAttribute("aria-valuenow")).toBe("0");
  });

  it("survives a score that is not a number", () => {
    const { container } = renderCard({ report: { ...REPORT, score: Number.NaN } });
    expect(screen.getByTestId("posture-score").getAttribute("aria-valuenow")).toBe("0");
    expect(text("posture-score-value")).toContain(DASH);
    expect(container.innerHTML).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("shows the pass, warning and failure counters", () => {
    renderCard();
    expect(text("posture-count-pass")).toBe("3");
    expect(text("posture-count-warn")).toBe("1");
    expect(text("posture-count-fail")).toBe("1");
  });

  it("derives the counters when the report does not carry them", () => {
    renderCard({
      report: { ...REPORT, passCount: Number.NaN, warnCount: Number.NaN, failCount: Number.NaN },
    });
    expect(text("posture-count-pass")).toBe("3");
    expect(text("posture-count-warn")).toBe("1");
    expect(text("posture-count-fail")).toBe("1");
  });

  it("names the project it checked", () => {
    renderCard();
    expect(text("posture-repo")).toContain("acme/alpha");
  });

  it("shows the evaluation time in the format of the reader", () => {
    renderCard();
    expect(text("posture-evaluated-at")).toMatch(/^Evaluated at Jan \d, 2026/);
    cleanup();
    renderCard({ report: { ...REPORT, evaluatedAt: "last week" } });
    expect(text("posture-evaluated-at")).toBe("Evaluated at last week");
  });

  it("never turns a malformed project name into a link", () => {
    renderCard({ report: { ...REPORT, fullName: "<img src=x onerror=1>" } });
    expect(screen.queryByRole("img")).toBeNull();
    expect(text("posture-repo")).not.toContain("<img");
  });
});

/* ========================================================================== */
/* The five checks                                                            */
/* ========================================================================== */

describe("the five checks", () => {
  it("lists every check the report carries", () => {
    renderCard();
    expect(screen.getAllByTestId(/^posture-check-(maintenance|license|security_policy|advisories|origin_and_docs)$/)).toHaveLength(5);
  });

  it("keeps the order of the engine", () => {
    renderCard();
    const ids = screen.getAllByTestId(/^posture-check-(maintenance|license|security_policy|advisories|origin_and_docs)$/).map((row) => row.dataset.checkId);
    expect(ids).toEqual([...SUPPLY_CHAIN_CHECK_IDS]);
  });

  it("shows a passing check", () => {
    renderCard();
    const row = screen.getByTestId("posture-check-maintenance");
    expect(row.dataset.status).toBe("pass");
    expect(within(row).getByTestId("posture-check-status-maintenance").textContent).toBe("Pass");
    expect(within(row).getByTestId("posture-check-detail-maintenance").textContent).toContain(
      "最後一次提交",
    );
  });

  it("shows a warning check", () => {
    renderCard();
    const row = screen.getByTestId("posture-check-security_policy");
    expect(row.dataset.status).toBe("warn");
    expect(within(row).getByTestId("posture-check-status-security_policy").textContent).toBe("Warning");
  });

  it("shows a failing check", () => {
    renderCard();
    const row = screen.getByTestId("posture-check-origin_and_docs");
    expect(row.dataset.status).toBe("fail");
    expect(within(row).getByTestId("posture-check-status-origin_and_docs").textContent).toBe("Fail");
  });

  it("shows the label of every check", () => {
    renderCard();
    expect(text("posture-check-label-license")).toContain("MIT");
  });

  it("falls back to the local label when the engine wrote none", () => {
    renderCard({
      report: {
        ...REPORT,
        checks: [{ id: "license", status: "pass", label: "  ", detail: "MIT" }],
      },
    });
    expect(text("posture-check-label-license")).toBe(
      SUPPLY_CHAIN_POSTURE_COPY.en.checkLabels.license,
    );
  });

  it("shows a dash when a check has no detail", () => {
    renderCard({
      report: { ...REPORT, checks: [{ id: "license", status: "pass", label: "MIT", detail: "" }] },
    });
    expect(text("posture-check-detail-license")).toBe(DASH);
  });

  it("treats an unknown status as a warning", () => {
    renderCard({
      report: {
        ...REPORT,
        checks: [
          { id: "license", status: "weird" as PostureCheckItemView["status"], label: "MIT", detail: "x" },
        ],
      },
    });
    expect(screen.getByTestId("posture-check-license").dataset.status).toBe("warn");
  });

  it("shows an empty state instead of crashing on an empty check list", () => {
    const { container } = renderCard({ report: { ...REPORT, checks: [] } });
    expect(screen.getByTestId("posture-empty")).toBeTruthy();
    expect(screen.queryAllByTestId(/^posture-check-(maintenance|license|security_policy|advisories|origin_and_docs)$/)).toHaveLength(0);
    expect(container.innerHTML).not.toMatch(/NaN|undefined/);
  });

  it("shows the summary the engine wrote", () => {
    renderCard();
    expect(text("posture-summary")).toContain("維護與授權沒問題");
  });

  it("leaves out a summary that was never written", () => {
    renderCard({ report: { ...REPORT, summaryText: undefined } });
    expect(screen.queryByTestId("posture-summary")).toBeNull();
  });

  it("never renders a check detail as markup", () => {
    renderCard({
      report: {
        ...REPORT,
        checks: [
          {
            id: "license",
            status: "pass",
            label: '<img src="x" onerror="alert(1)">',
            detail: "<b>bold</b>",
          },
        ],
      },
    });
    expect(screen.queryByRole("img")).toBeNull();
    expect(text("posture-check-label-license")).toContain("<img");
  });
});

/* ========================================================================== */
/* Folding                                                                    */
/* ========================================================================== */

describe("folding", () => {
  it("starts expanded", () => {
    renderCard();
    expect(screen.getByTestId("posture-toggle").getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("posture-checks-panel")).toBeTruthy();
  });

  it("starts folded when the host says so", () => {
    renderCard({ defaultExpanded: false });
    expect(screen.getByTestId("posture-toggle").getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("posture-checks-panel")).toBeNull();
  });

  it("folds and unfolds on a click", () => {
    renderCard();
    fireEvent.click(screen.getByTestId("posture-toggle"));
    expect(screen.getByTestId("posture-toggle").getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("posture-checks-panel")).toBeNull();
    fireEvent.click(screen.getByTestId("posture-toggle"));
    expect(screen.getByTestId("posture-toggle").getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("posture-checks-panel")).toBeTruthy();
  });

  it("tells the host about the new state", () => {
    const onToggleExpanded = vi.fn();
    renderCard({ onToggleExpanded });
    fireEvent.click(screen.getByTestId("posture-toggle"));
    expect(onToggleExpanded).toHaveBeenCalledTimes(1);
    expect(onToggleExpanded).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByTestId("posture-toggle"));
    expect(onToggleExpanded).toHaveBeenLastCalledWith(true);
  });

  it("changes the words of the toggle with the state", () => {
    renderCard();
    expect(text("posture-toggle")).toBe(SUPPLY_CHAIN_POSTURE_COPY.en.collapseLabel);
    fireEvent.click(screen.getByTestId("posture-toggle"));
    expect(text("posture-toggle")).toBe(SUPPLY_CHAIN_POSTURE_COPY.en.expandLabel);
  });

  it("folds the ticket export away together with the checks", () => {
    renderCard({ defaultExpanded: false });
    expect(screen.queryByTestId("posture-ticket-section")).toBeNull();
    fireEvent.click(screen.getByTestId("posture-toggle"));
    expect(screen.getByTestId("posture-copy-ticket")).toBeTruthy();
    expect(screen.getByTestId("posture-download-ticket")).toBeTruthy();
  });

  it("follows the host when it changes the default", () => {
    const { rerender } = renderCard();
    expect(screen.getByTestId("posture-toggle").getAttribute("aria-expanded")).toBe("true");
    rerender(<SupplyChainPostureCard report={REPORT} locale="en" defaultExpanded={false} />);
    expect(screen.getByTestId("posture-toggle").getAttribute("aria-expanded")).toBe("false");
  });
});

/* ========================================================================== */
/* The evaluation sheet                                                       */
/* ========================================================================== */

describe("the evaluation sheet", () => {
  it("copies the sheet through the host", () => {
    const onCopyTicket = vi.fn();
    renderCard({ onCopyTicket });
    fireEvent.click(screen.getByTestId("posture-copy-ticket"));
    expect(onCopyTicket).toHaveBeenCalledTimes(1);
    const markdown = String(onCopyTicket.mock.calls[0][0]);
    expect(markdown).toContain("https://github.com/acme/alpha");
    expect(markdown).toContain("acme/alpha");
  });

  it("confirms the copy", async () => {
    renderCard({ onCopyTicket: vi.fn() });
    fireEvent.click(screen.getByTestId("posture-copy-ticket"));
    const status = await screen.findByTestId("posture-copy-status");
    expect(status.textContent ?? "").toContain(SUPPLY_CHAIN_POSTURE_COPY.en.copiedLabel);
  });

  it("reports a failed copy", async () => {
    renderCard({
      onCopyTicket: () => {
        throw new Error("nope");
      },
    });
    fireEvent.click(screen.getByTestId("posture-copy-ticket"));
    const status = await screen.findByTestId("posture-copy-status");
    expect(status.textContent ?? "").toContain(SUPPLY_CHAIN_POSTURE_COPY.en.copyFailedLabel);
  });

  it("uses the clipboard when the host does not copy", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    try {
      renderCard();
      fireEvent.click(screen.getByTestId("posture-copy-ticket"));
      const status = await screen.findByTestId("posture-copy-status");
      expect(status.textContent ?? "").toContain(SUPPLY_CHAIN_POSTURE_COPY.en.copiedLabel);
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(String(writeText.mock.calls[0][0])).toContain("https://github.com/acme/alpha");
    } finally {
      Reflect.deleteProperty(globalThis.navigator as unknown as Record<string, unknown>, "clipboard");
    }
  });

  it("says so when there is no clipboard at all", async () => {
    Object.defineProperty(globalThis.navigator, "clipboard", {
      value: undefined,
      configurable: true,
    });
    try {
      renderCard();
      fireEvent.click(screen.getByTestId("posture-copy-ticket"));
      const status = await screen.findByTestId("posture-copy-status");
      expect(status.textContent ?? "").toContain(
        SUPPLY_CHAIN_POSTURE_COPY.en.copyUnavailableLabel,
      );
    } finally {
      Reflect.deleteProperty(globalThis.navigator as unknown as Record<string, unknown>, "clipboard");
    }
  });

  it("downloads the sheet with a markdown file name", () => {
    const onDownloadTicket = vi.fn();
    renderCard({ onDownloadTicket });
    fireEvent.click(screen.getByTestId("posture-download-ticket"));
    expect(onDownloadTicket).toHaveBeenCalledTimes(1);
    expect(onDownloadTicket.mock.calls[0][1]).toBe("posture-acme-alpha.md");
    expect(String(onDownloadTicket.mock.calls[0][0])).toContain("# ");
  });

  it("saves the file itself when the host does not download", () => {
    const createObjectURL = vi.fn(() => "blob:posture");
    const revokeObjectURL = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeObjectURL, configurable: true });
    try {
      renderCard();
      fireEvent.click(screen.getByTestId("posture-download-ticket"));
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:posture");
    } finally {
      clickSpy.mockRestore();
      Object.defineProperty(URL, "createObjectURL", { value: originalCreate, configurable: true });
      Object.defineProperty(URL, "revokeObjectURL", { value: originalRevoke, configurable: true });
    }
  });

  it("reports honestly when the browser cannot save a file", () => {
    const originalCreate = URL.createObjectURL;
    Object.defineProperty(URL, "createObjectURL", { value: undefined, configurable: true });
    try {
      expect(triggerPostureDownload("# x", "posture-x.md")).toBe(false);
    } finally {
      Object.defineProperty(URL, "createObjectURL", { value: originalCreate, configurable: true });
    }
  });

  it("uses the formatter the host injects", () => {
    const onCopyTicket = vi.fn();
    const onFormatTicketMarkdown = vi.fn(
      (_report: SupplyChainPostureReportView) => "# injected\n\nbody",
    );
    renderCard({ onCopyTicket, onFormatTicketMarkdown });
    fireEvent.click(screen.getByTestId("posture-copy-ticket"));
    expect(onFormatTicketMarkdown).toHaveBeenCalledTimes(1);
    expect(String(onCopyTicket.mock.calls[0][0])).toBe("# injected\n\nbody");
  });

  it("falls back to the built-in generator when the host returns nothing", () => {
    const onCopyTicket = vi.fn();
    const onFormatTicketMarkdown = vi.fn(
      (_report: SupplyChainPostureReportView) => undefined as unknown as string,
    );
    renderCard({ onCopyTicket, onFormatTicketMarkdown });
    fireEvent.click(screen.getByTestId("posture-copy-ticket"));
    expect(String(onCopyTicket.mock.calls[0][0])).toContain(
      "https://github.com/acme/alpha",
    );
  });
});

/* ========================================================================== */
/* The built-in generator                                                     */
/* ========================================================================== */

describe("the built-in evaluation sheet", () => {
  it("writes a heading, the verdict and the score", () => {
    const markdown = buildFallbackTicketMarkdown({ ...REPORT, verdictLabel: undefined });
    expect(markdown).toContain("# Supply chain adoption evaluation sheet");
    expect(markdown).toContain("72 / 100");
    expect(markdown).toContain("Needs a human review");
  });

  it("keeps the label the engine wrote for the verdict", () => {
    const markdown = buildFallbackTicketMarkdown(REPORT);
    expect(markdown).toContain("需人工複核");
  });

  it("lists every check in a table", () => {
    const markdown = buildFallbackTicketMarkdown(REPORT);
    expect(markdown).toContain("| Check | Status | Detail |");
    for (const check of CHECKS) {
      expect(markdown).toContain(check.label);
      expect(markdown).toContain(check.detail);
    }
  });

  it("writes only github project links", () => {
    const markdown = buildFallbackTicketMarkdown(REPORT);
    const links = markdown.match(/https?:\/\/[^\s)|]+/g) ?? [];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link.startsWith("https://github.com/")).toBe(true);
    }
  });

  it("masks a credential that hides in a check detail", () => {
    const leaky: SupplyChainPostureReportView = {
      ...REPORT,
      checks: [
        {
          id: "security_policy",
          status: "fail",
          label: "leak",
          detail: "token " + FAKE_TOKEN,
        },
      ],
    };
    const markdown = buildFallbackTicketMarkdown(leaky);
    expect(markdown).not.toContain(FAKE_TOKEN);
    expect(markdown).toContain("[REDACTED]");
  });

  it("masks a credential that hides in the summary", () => {
    const markdown = buildFallbackTicketMarkdown({
      ...REPORT,
      summaryText: "deploy with " + FAKE_TOKEN,
    });
    expect(markdown).not.toContain(FAKE_TOKEN);
    expect(markdown).toContain("[REDACTED]");
  });

  it("keeps a malformed repository out of the links", () => {
    const markdown = buildFallbackTicketMarkdown({ ...REPORT, fullName: "not a repo" });
    expect(markdown).not.toContain("https://github.com/not");
  });

  it("says so when the engine wrote no summary", () => {
    const markdown = buildFallbackTicketMarkdown({ ...REPORT, summaryText: undefined });
    expect(markdown).toContain(SUPPLY_CHAIN_POSTURE_COPY.en.ticket.noSummary);
  });

  it("writes the advice of the verdict", () => {
    const markdown = buildFallbackTicketMarkdown({ ...REPORT, verdict: "ready" });
    expect(markdown).toContain(SUPPLY_CHAIN_POSTURE_COPY.en.ticket.advice.ready);
  });

  it("builds a file name from the repository", () => {
    expect(postureTicketFilename("acme/alpha")).toBe("posture-acme-alpha.md");
    expect(postureTicketFilename("Acme Corp/Alpha")).toBe("posture-acme-corp-alpha.md");
  });

  it("falls back to a generic file name", () => {
    expect(postureTicketFilename("")).toBe("posture-supply-chain-review.md");
    expect(postureTicketFilename(undefined)).toBe("posture-supply-chain-review.md");
    expect(postureTicketFilename("專案")).toBe("posture-supply-chain-review.md");
  });
});

/* ========================================================================== */
/* Accessibility and layout                                                   */
/* ========================================================================== */

describe("accessibility and layout", () => {
  it("is a region named by its visible title", () => {
    renderCard();
    expect(screen.getByRole("region", { name: SUPPLY_CHAIN_POSTURE_COPY.en.title })).toBeTruthy();
    expect(screen.getByRole("heading", { name: SUPPLY_CHAIN_POSTURE_COPY.en.title })).toBeTruthy();
  });

  it("keeps the visible words of the toggle inside its accessible name", () => {
    renderCard();
    const toggle = screen.getByTestId("posture-toggle");
    const visible = (toggle.textContent ?? "").trim();
    const label = toggle.getAttribute("aria-label") ?? "";
    expect(visible.length).toBeGreaterThan(0);
    expect(label).toContain(visible);
  });

  it("keeps the accessible name of the toggle inside it after folding", () => {
    renderCard();
    fireEvent.click(screen.getByTestId("posture-toggle"));
    const toggle = screen.getByTestId("posture-toggle");
    const visible = (toggle.textContent ?? "").trim();
    expect(toggle.getAttribute("aria-label") ?? "").toContain(visible);
  });

  it("gives the toggle a target of at least 24 pixels", () => {
    renderCard();
    const style = screen.getByTestId("posture-toggle").getAttribute("style") ?? "";
    expect(style).toContain("min-height: 24px");
  });

  it("labels the progress bar with its score", () => {
    renderCard();
    const bar = screen.getByTestId("posture-score");
    const label = bar.getAttribute("aria-label") ?? "";
    expect(label).toContain(SUPPLY_CHAIN_POSTURE_COPY.en.scoreLabel);
    expect(label).toContain("72");
  });

  it("gives every control an accessible name that contains its visible text", () => {
    renderCard();
    for (const button of within(card()).getAllByRole("button")) {
      const visible = (button.textContent ?? "").trim();
      const label = button.getAttribute("aria-label");
      if (label) {
        expect(label).toContain(visible);
      } else {
        expect(visible.length).toBeGreaterThan(0);
      }
    }
  });

  it("never renders raw HTML", () => {
    expect(SOURCE).not.toContain("dangerouslySetInnerHTML");
    expect(SOURCE).not.toContain("innerHTML");
  });

  it("never hardcodes a colour", () => {
    expect(SOURCE).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(SOURCE).not.toMatch(/\brgba?\(/);
    expect(SOURCE).not.toMatch(/\bhsla?\(/);
  });

  it("keeps the narrow layout free of horizontal overflow", () => {
    expect(SOURCE).toContain("@container min-w-0");
    expect(SOURCE).toContain("flex-wrap");
    expect(SOURCE).toContain("break-words");
    expect(SOURCE).toContain("min-w-0");
  });

  it("renders every locale without a crash", () => {
    for (const locale of LOCALES) {
      const view = render(<SupplyChainPostureCard report={REPORT} locale={locale} />);
      expect(screen.getByTestId("supply-chain-posture-card")).toBeTruthy();
      expect(view.container.textContent).toContain(SUPPLY_CHAIN_POSTURE_COPY[locale].title);
      view.unmount();
    }
  });

  it("falls back to English for an unknown locale", () => {
    render(<SupplyChainPostureCard report={REPORT} locale="fr" />);
    expect(screen.getByRole("heading", { name: SUPPLY_CHAIN_POSTURE_COPY.en.title })).toBeTruthy();
  });

  it("switches language in place", () => {
    const { rerender } = renderCard();
    rerender(<SupplyChainPostureCard report={REPORT} locale="ja" />);
    expect(screen.getByRole("heading", { name: SUPPLY_CHAIN_POSTURE_COPY.ja.title })).toBeTruthy();
  });
});
