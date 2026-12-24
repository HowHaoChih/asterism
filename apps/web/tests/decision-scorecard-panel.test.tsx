// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  DECISION_SCORECARD_COPY,
  DecisionScorecardPanel,
  SCORECARD_DIMENSION_ORDER,
  SCORECARD_PRESET_ORDER,
  SCORECARD_PRESET_WEIGHTS,
  adrFilename,
  buildFallbackAdrMarkdown,
  clampScore,
  compareCandidates,
  decisionScorecardCopy,
  formatCount,
  formatScore,
  formatWeightPercent,
  isSafeRepoFullName,
  normalizeWeights,
  redactScorecardSecrets,
  repoProjectUrl,
  sanitizeRepoFullName,
  triggerAdrDownload,
  type CandidateScoreBreakdownView,
  type DecisionScorecardPanelProps,
  type DecisionScorecardReportView,
  type ScorecardPresetId,
} from "../src/components/DecisionScorecardPanel";

afterEach(cleanup);

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const DASH = "\u2014";

const SOURCE_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../src/components/DecisionScorecardPanel.tsx",
);
const SOURCE = readFileSync(SOURCE_PATH, "utf8");

/**
 * A credential-shaped string, assembled at runtime so that the repository never
 * holds a literal that push protection would flag.
 */
const FAKE_TOKEN = ["gh", "p", "_", "a".repeat(36)].join("");

const ALPHA: CandidateScoreBreakdownView = {
  fullName: "acme/alpha",
  totalScore: 82,
  rank: 1,
  dimensions: {
    maintenance: 90,
    maturity: 80,
    license: 70,
    documentation: 60,
    endorsement: 50,
  },
  strengths: ["維護活躍，最近仍有提交", "寬鬆授權，商用導入障礙低"],
  risks: ["社群規模尚小，支援資源有限"],
  archived: false,
  licenseSpdx: "MIT",
};

const BETA: CandidateScoreBreakdownView = {
  fullName: "acme/beta",
  totalScore: 78,
  rank: 2,
  dimensions: {
    maintenance: 40,
    maturity: 55,
    license: 90,
    documentation: 35,
    endorsement: 20,
  },
  strengths: [],
  risks: ["專案已封存，維護與安全更新皆已停止"],
  archived: true,
  licenseSpdx: null,
};

const REPORT: DecisionScorecardReportView = {
  preset: "balanced",
  presetLabel: "均衡",
  normalizedWeights: {
    maintenance: 20,
    maturity: 25,
    license: 20,
    documentation: 15,
    endorsement: 20,
  },
  evaluatedAt: "2026-01-05T00:00:00.000Z",
  candidates: [ALPHA, BETA],
  winnerFullName: "acme/alpha",
  leadMargin: 4,
  isCloseCall: true,
  summaryText: "兩個候選方案的分數很接近。",
};

function renderPanel(props: Partial<DecisionScorecardPanelProps> = {}) {
  return render(<DecisionScorecardPanel report={REPORT} locale="en" {...props} />);
}

const panel = () => screen.getByTestId("decision-scorecard-panel");
const candidates = () => screen.getAllByTestId("scorecard-candidate");

/* ========================================================================== */
/* Numbers                                                                    */
/* ========================================================================== */

describe("scorecard figures", () => {
  it("clamps a score into 0..100", () => {
    expect(formatScore(88)).toBe("88");
    expect(formatScore(140)).toBe("100");
    expect(formatScore(-5)).toBe("0");
    expect(formatScore(0)).toBe("0");
    expect(formatScore(100)).toBe("100");
  });

  it("never writes NaN into a score", () => {
    expect(formatScore(Number.NaN)).toBe(DASH);
    expect(formatScore(Number.POSITIVE_INFINITY)).toBe(DASH);
    expect(formatScore(Number.NEGATIVE_INFINITY)).toBe(DASH);
  });

  it("clamps a score for the progress bar", () => {
    expect(clampScore(74)).toBe(74);
    expect(clampScore(140)).toBe(100);
    expect(clampScore(-20)).toBe(0);
    expect(clampScore(Number.NaN)).toBe(0);
    // An infinite figure is not a figure: the bar stays empty instead of guessing.
    expect(clampScore(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampScore(Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it("formats a weight as a percentage", () => {
    expect(formatWeightPercent(20)).toBe("20%");
    expect(formatWeightPercent(33.4)).toBe("33%");
    expect(formatWeightPercent(-4)).toBe("0%");
    expect(formatWeightPercent(140)).toBe("100%");
    expect(formatWeightPercent(Number.NaN)).toBe(DASH);
  });

  it("formats a count", () => {
    expect(formatCount(4)).toBe("4");
    expect(formatCount(4.6)).toBe("5");
    expect(formatCount(Number.NaN)).toBe(DASH);
  });

  it("normalizes the weights to one hundred", () => {
    const normalized = normalizeWeights({
      maintenance: 10,
      maturity: 10,
      license: 10,
      documentation: 10,
      endorsement: 10,
    });
    const sum = SCORECARD_DIMENSION_ORDER.reduce((acc, key) => acc + normalized[key], 0);
    expect(sum).toBeCloseTo(100, 6);
    expect(normalized.maintenance).toBeCloseTo(20, 6);
  });

  it("treats a broken weight as zero", () => {
    const normalized = normalizeWeights({
      maintenance: Number.NaN,
      maturity: 20,
      license: 20,
      documentation: 20,
      endorsement: 20,
    });
    expect(normalized.maintenance).toBe(0);
    const sum = SCORECARD_DIMENSION_ORDER.reduce((acc, key) => acc + normalized[key], 0);
    expect(sum).toBeCloseTo(100, 6);
  });

  it("falls back to the balanced weights when every weight is broken", () => {
    const normalized = normalizeWeights({
      maintenance: Number.NaN,
      maturity: Number.NaN,
      license: Number.NaN,
      documentation: Number.NaN,
      endorsement: Number.NaN,
    });
    expect(normalized.maintenance).toBe(20);
    expect(normalized.endorsement).toBe(20);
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
/* Ordering                                                                   */
/* ========================================================================== */

describe("candidate ordering", () => {
  it("puts the best rank first", () => {
    const sorted = [BETA, ALPHA].sort(compareCandidates);
    expect(sorted.map((c) => c.fullName)).toEqual(["acme/alpha", "acme/beta"]);
  });

  it("falls back to the total score when the rank is unusable", () => {
    const a: CandidateScoreBreakdownView = { ...ALPHA, rank: 0 };
    const b: CandidateScoreBreakdownView = { ...BETA, rank: 0 };
    expect([b, a].sort(compareCandidates)[0].fullName).toBe("acme/alpha");
  });
});

/* ========================================================================== */
/* Redaction                                                                  */
/* ========================================================================== */

describe("secret masking", () => {
  it("masks a credential-shaped string", () => {
    const masked = redactScorecardSecrets("token " + FAKE_TOKEN + " end");
    expect(masked).not.toContain(FAKE_TOKEN);
    expect(masked).toContain("[REDACTED]");
  });

  it("leaves an ordinary string alone", () => {
    expect(redactScorecardSecrets("acme/alpha")).toBe("acme/alpha");
    expect(redactScorecardSecrets("")).toBe("");
  });
});

/* ========================================================================== */
/* Copy                                                                       */
/* ========================================================================== */

describe("localized copy", () => {
  it("falls back to English for an unknown locale", () => {
    expect(decisionScorecardCopy("fr-FR")).toBe(DECISION_SCORECARD_COPY.en);
    expect(decisionScorecardCopy(undefined)).toBe(DECISION_SCORECARD_COPY.en);
    expect(decisionScorecardCopy("")).toBe(DECISION_SCORECARD_COPY.en);
  });

  it("keeps a known locale", () => {
    expect(decisionScorecardCopy("zh-TW")).toBe(DECISION_SCORECARD_COPY["zh-TW"]);
    expect(decisionScorecardCopy("ja")).toBe(DECISION_SCORECARD_COPY.ja);
  });

  it("has a full copy for every supported locale", () => {
    for (const locale of LOCALES) {
      const copy = DECISION_SCORECARD_COPY[locale];
      expect(copy).toBeDefined();
      expect(copy.title.length).toBeGreaterThan(0);
      for (const preset of SCORECARD_PRESET_ORDER) {
        expect(copy.presets[preset].length).toBeGreaterThan(0);
      }
      for (const key of SCORECARD_DIMENSION_ORDER) {
        expect(copy.dimensions[key].length).toBeGreaterThan(0);
      }
      expect(copy.adr.title.length).toBeGreaterThan(0);
      expect(copy.adr.notes.length).toBeGreaterThan(0);
    }
  });
});

/* ========================================================================== */
/* Preset switcher                                                            */
/* ========================================================================== */

describe("weight preset switcher", () => {
  it("shows the four presets", () => {
    renderPanel();
    for (const preset of SCORECARD_PRESET_ORDER) {
      expect(screen.getByTestId(`scorecard-preset-${preset}`)).toBeTruthy();
    }
    expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(1);
  });

  it("marks the reported preset as pressed", () => {
    renderPanel();
    const pressed = screen.getByTestId("scorecard-preset-balanced");
    expect(pressed.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("scorecard-preset-bleeding_edge").getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("asks the host for another preset", () => {
    const onPresetChange = vi.fn();
    renderPanel({ onPresetChange });
    fireEvent.click(screen.getByTestId("scorecard-preset-production_stability"));
    expect(onPresetChange).toHaveBeenCalledTimes(1);
    expect(onPresetChange).toHaveBeenCalledWith("production_stability");
  });

  it("asks for every preset by name", () => {
    const onPresetChange = vi.fn();
    renderPanel({ onPresetChange });
    for (const preset of SCORECARD_PRESET_ORDER) {
      fireEvent.click(screen.getByTestId(`scorecard-preset-${preset}`));
    }
    expect(onPresetChange.mock.calls.map((call) => call[0])).toEqual([
      "balanced",
      "production_stability",
      "bleeding_edge",
      "commercial_safe",
    ] as ScorecardPresetId[]);
  });

  it("shows the five normalized weights", () => {
    renderPanel();
    expect(screen.getByTestId("scorecard-weight-maintenance").getAttribute("data-weight")).toBe("20");
    expect(screen.getByTestId("scorecard-weight-maturity").getAttribute("data-weight")).toBe("25");
    expect(screen.getByTestId("scorecard-weight-license").getAttribute("data-weight")).toBe("20");
    expect(screen.getByTestId("scorecard-weight-documentation").getAttribute("data-weight")).toBe(
      "15",
    );
    expect(screen.getByTestId("scorecard-weight-endorsement").getAttribute("data-weight")).toBe("20");
  });

  it("moves the weights when another preset is pressed", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("scorecard-preset-bleeding_edge"));
    expect(screen.getByTestId("scorecard-weight-endorsement").getAttribute("data-weight")).toBe("40");
    expect(screen.getByTestId("scorecard-weight-maintenance").getAttribute("data-weight")).toBe("15");
    expect(screen.getByTestId("scorecard-preset-bleeding_edge").getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("keeps the balanced weights of the balanced preset", () => {
    renderPanel();
    expect(SCORECARD_PRESET_WEIGHTS.balanced.maintenance).toBe(20);
    expect(SCORECARD_PRESET_WEIGHTS.commercial_safe.license).toBe(40);
    expect(SCORECARD_PRESET_WEIGHTS.production_stability.maintenance).toBe(35);
  });
});

/* ========================================================================== */
/* Winner banner                                                              */
/* ========================================================================== */

describe("winner banner", () => {
  it("shows the leader and its score", () => {
    renderPanel();
    expect(screen.getByTestId("scorecard-winner-total").textContent).toContain("82");
    expect(panel().textContent).toContain("acme/alpha");
  });

  it("shows the lead margin", () => {
    renderPanel();
    expect(screen.getByTestId("scorecard-lead-margin").textContent).toContain("4");
  });

  it("warns about a close call", () => {
    renderPanel();
    const call = screen.getByTestId("scorecard-close-call");
    expect(call.textContent).toContain("Close Call");
  });

  it("stays quiet when the winner is clear", () => {
    renderPanel({ report: { ...REPORT, isCloseCall: false } });
    expect(screen.queryByTestId("scorecard-close-call")).toBeNull();
  });

  it("shows the summary when the engine wrote one", () => {
    renderPanel();
    expect(screen.getByTestId("scorecard-summary").textContent).toContain("候選方案");
  });
});

/* ========================================================================== */
/* Candidate cards                                                            */
/* ========================================================================== */

describe("candidate scorecards", () => {
  it("lists the candidates by rank", () => {
    renderPanel();
    const rows = candidates();
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute("data-full-name")).toBe("acme/alpha");
    expect(rows[1].getAttribute("data-full-name")).toBe("acme/beta");
    expect(rows[0].getAttribute("data-rank")).toBe("1");
    expect(rows[1].getAttribute("data-rank")).toBe("2");
  });

  it("shows the total score of a candidate", () => {
    renderPanel();
    expect(screen.getAllByTestId("scorecard-candidate-total")[0].textContent).toContain("82");
    expect(screen.getAllByTestId("scorecard-candidate-total")[1].textContent).toContain("78");
  });

  it("opens a valid repository through the host", () => {
    const onSelectCandidate = vi.fn();
    renderPanel({ onSelectCandidate });
    fireEvent.click(screen.getAllByTestId("scorecard-candidate-link")[0]);
    expect(onSelectCandidate).toHaveBeenCalledTimes(1);
    expect(onSelectCandidate).toHaveBeenCalledWith("acme/alpha");
  });

  it("never turns a malformed repository into a control", () => {
    const onSelectCandidate = vi.fn();
    const broken: CandidateScoreBreakdownView = { ...BETA, fullName: "<img src=x onerror=1>" };
    renderPanel({
      onSelectCandidate,
      report: { ...REPORT, candidates: [broken] },
    });
    expect(screen.queryByTestId("scorecard-candidate-link")).toBeNull();
    const unsafe = screen.getByTestId("scorecard-candidate-unsafe");
    expect(unsafe.getAttribute("data-unsafe-name")).toBe("true");
    expect(unsafe.querySelector("img")).toBeNull();
    fireEvent.click(unsafe);
    expect(onSelectCandidate).not.toHaveBeenCalled();
  });

  it("shows the license badge", () => {
    renderPanel();
    expect(screen.getAllByTestId("scorecard-license")[0].textContent).toContain("MIT");
  });

  it("says when no license is declared", () => {
    renderPanel();
    expect(screen.getAllByTestId("scorecard-license")[1].textContent).toContain(
      DECISION_SCORECARD_COPY.en.noLicenseLabel,
    );
  });

  it("shows the archived badge only for an archived repository", () => {
    renderPanel();
    const badges = screen.getAllByTestId("scorecard-archived");
    expect(badges).toHaveLength(1);
    expect(badges[0].textContent).toBe(DECISION_SCORECARD_COPY.en.archivedLabel);
  });

  it("lists the strengths", () => {
    renderPanel();
    const strengths = within(candidates()[0]).getByTestId("scorecard-strengths");
    expect(within(strengths).getAllByRole("listitem")).toHaveLength(2);
    expect(strengths.textContent).toContain("維護活躍");
  });

  it("lists the risks", () => {
    renderPanel();
    const risks = within(candidates()[0]).getByTestId("scorecard-risks");
    expect(within(risks).getAllByRole("listitem")).toHaveLength(1);
    expect(risks.textContent).toContain("社群規模");
  });

  it("says when there is no strength to report", () => {
    renderPanel();
    const row = candidates()[1];
    expect(within(row).getByTestId("scorecard-strength-empty").textContent).toBe(
      DECISION_SCORECARD_COPY.en.noStrengths,
    );
    expect(within(row).getByTestId("scorecard-risks").textContent).toContain("已封存");
  });

  it("says when there is no risk to report", () => {
    const calm: CandidateScoreBreakdownView = { ...ALPHA, risks: [] };
    renderPanel({ report: { ...REPORT, candidates: [calm] } });
    const row = candidates()[0];
    expect(within(row).getByTestId("scorecard-risk-empty").textContent).toBe(
      DECISION_SCORECARD_COPY.en.noRisks,
    );
    expect(within(row).getByTestId("scorecard-strengths").textContent).toContain("維護活躍");
  });

  it("draws the five dimension bars", () => {
    renderPanel();
    const row = candidates()[0];
    for (const key of SCORECARD_DIMENSION_ORDER) {
      const bar = within(row).getByTestId(`scorecard-dimension-${key}`);
      expect(bar.getAttribute("role")).toBe("progressbar");
      expect(bar.getAttribute("aria-valuemin")).toBe("0");
      expect(bar.getAttribute("aria-valuemax")).toBe("100");
    }
    expect(within(row).getByTestId("scorecard-dimension-maintenance").getAttribute("aria-valuenow")).toBe(
      "90",
    );
  });

  it("clamps a dimension that is out of range", () => {
    const wild: CandidateScoreBreakdownView = {
      ...ALPHA,
      dimensions: {
        maintenance: 420,
        maturity: -30,
        license: 100,
        documentation: 55,
        endorsement: 20,
      },
    };
    renderPanel({ report: { ...REPORT, candidates: [wild] } });
    const row = candidates()[0];
    expect(within(row).getByTestId("scorecard-dimension-maintenance").getAttribute("aria-valuenow")).toBe(
      "100",
    );
    expect(within(row).getByTestId("scorecard-dimension-maturity").getAttribute("aria-valuenow")).toBe("0");
    expect(within(row).getByTestId("scorecard-dimension-maturity-value").textContent).toBe("0");
  });

  it("survives a dimension that is not a number", () => {
    const broken: CandidateScoreBreakdownView = {
      ...ALPHA,
      dimensions: {
        maintenance: Number.NaN,
        maturity: Number.POSITIVE_INFINITY,
        license: 50,
        documentation: 50,
        endorsement: 50,
      },
    };
    renderPanel({ report: { ...REPORT, candidates: [broken] } });
    const row = candidates()[0];
    expect(within(row).getByTestId("scorecard-dimension-maintenance").getAttribute("aria-valuenow")).toBe(
      "0",
    );
    expect(within(row).getByTestId("scorecard-dimension-maturity").getAttribute("aria-valuenow")).toBe(
      "0",
    );
    expect(within(row).getByTestId("scorecard-dimension-maintenance-value").textContent).toBe(DASH);
    expect(within(row).getByTestId("scorecard-dimension-maturity-value").textContent).toBe(DASH);
  });

  it("never renders a strength as markup", () => {
    const nasty: CandidateScoreBreakdownView = {
      ...ALPHA,
      strengths: ['<img src="x" onerror="alert(1)">'],
    };
    renderPanel({ report: { ...REPORT, candidates: [nasty] } });
    expect(screen.queryByRole("img")).toBeNull();
    expect(within(candidates()[0]).getByTestId("scorecard-strengths").textContent).toContain(
      "<img",
    );
  });
});

/* ========================================================================== */
/* Empty state                                                                */
/* ========================================================================== */

describe("empty report", () => {
  const EMPTY: DecisionScorecardReportView = {
    ...REPORT,
    candidates: [],
    winnerFullName: null,
    leadMargin: 0,
    isCloseCall: false,
  };

  it("shows an empty state", () => {
    renderPanel({ report: EMPTY });
    expect(screen.getByTestId("scorecard-empty")).toBeTruthy();
    expect(screen.queryAllByTestId("scorecard-candidate")).toHaveLength(0);
  });

  it("disables the ADR actions", () => {
    renderPanel({ report: EMPTY });
    expect((screen.getByTestId("scorecard-copy-adr") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("scorecard-download-adr") as HTMLButtonElement).disabled).toBe(true);
  });

  it("does not call the host when the actions are disabled", () => {
    const onCopyAdr = vi.fn();
    const onDownloadAdr = vi.fn();
    renderPanel({ report: EMPTY, onCopyAdr, onDownloadAdr });
    fireEvent.click(screen.getByTestId("scorecard-copy-adr"));
    fireEvent.click(screen.getByTestId("scorecard-download-adr"));
    expect(onCopyAdr).not.toHaveBeenCalled();
    expect(onDownloadAdr).not.toHaveBeenCalled();
  });
});

/* ========================================================================== */
/* ADR export                                                                 */
/* ========================================================================== */

describe("ADR export", () => {
  it("takes an optional decision title", () => {
    renderPanel();
    const input = screen.getByTestId("scorecard-adr-title-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "2026 Q3 cache selection" } });
    expect(input.value).toBe("2026 Q3 cache selection");
  });

  it("copies the ADR through the host", async () => {
    const onCopyAdr = vi.fn();
    renderPanel({ onCopyAdr });
    fireEvent.click(screen.getByTestId("scorecard-copy-adr"));
    expect(onCopyAdr).toHaveBeenCalledTimes(1);
    const markdown = String(onCopyAdr.mock.calls[0][0]);
    expect(markdown).toContain("https://github.com/acme/alpha");
    expect(markdown).toContain("acme/beta");
  });

  it("confirms the copy", async () => {
    renderPanel({ onCopyAdr: vi.fn() });
    fireEvent.click(screen.getByTestId("scorecard-copy-adr"));
    const status = await screen.findByTestId("scorecard-copy-status");
    expect(status.textContent ?? "").toContain(DECISION_SCORECARD_COPY.en.copiedLabel);
  });

  it("reports a failed copy", async () => {
    renderPanel({
      onCopyAdr: () => {
        throw new Error("nope");
      },
    });
    fireEvent.click(screen.getByTestId("scorecard-copy-adr"));
    const status = await screen.findByTestId("scorecard-copy-status");
    expect(status.textContent ?? "").toContain(DECISION_SCORECARD_COPY.en.copyFailedLabel);
  });

  it("downloads the ADR with a markdown file name", () => {
    const onDownloadAdr = vi.fn();
    renderPanel({ onDownloadAdr });
    fireEvent.change(screen.getByTestId("scorecard-adr-title-input"), {
      target: { value: "Vendor A" },
    });
    fireEvent.click(screen.getByTestId("scorecard-download-adr"));
    expect(onDownloadAdr).toHaveBeenCalledTimes(1);
    expect(onDownloadAdr.mock.calls[0][1]).toBe("adr-vendor-a.md");
    expect(String(onDownloadAdr.mock.calls[0][0])).toContain("# ");
  });

  it("builds a file name even without a title", () => {
    expect(adrFilename("")).toBe("adr-decision-scorecard.md");
    expect(adrFilename(undefined)).toBe("adr-decision-scorecard.md");
    expect(adrFilename("評選方案")).toBe("adr-decision-scorecard.md");
    expect(adrFilename("Vendor A")).toBe("adr-vendor-a.md");
  });

  it("uses the formatter the host injects", () => {
    const onCopyAdr = vi.fn();
    const onFormatAdrMarkdown = vi.fn(
      (_report: DecisionScorecardReportView, _contextTitle?: string) => "# injected\n\nbody",
    );
    renderPanel({ onCopyAdr, onFormatAdrMarkdown });
    fireEvent.click(screen.getByTestId("scorecard-copy-adr"));
    expect(onFormatAdrMarkdown).toHaveBeenCalledTimes(1);
    expect(String(onCopyAdr.mock.calls[0][0])).toBe("# injected\n\nbody");
  });

  it("passes the decision title to the formatter", () => {
    const onCopyAdr = vi.fn();
    const onFormatAdrMarkdown = vi.fn(
      (_report: DecisionScorecardReportView, _contextTitle?: string) => "# x",
    );
    renderPanel({ onCopyAdr, onFormatAdrMarkdown });
    fireEvent.change(screen.getByTestId("scorecard-adr-title-input"), {
      target: { value: "Cache choice" },
    });
    fireEvent.click(screen.getByTestId("scorecard-copy-adr"));
    expect(onFormatAdrMarkdown.mock.calls[0][1]).toBe("Cache choice");
  });

  it("falls back to the built-in generator", () => {
    const markdown = buildFallbackAdrMarkdown(REPORT, "Cache choice");
    expect(markdown).toContain("# Architecture Decision Record: Cache choice");
    expect(markdown).toContain("https://github.com/acme/alpha");
    expect(markdown).toContain("| Rank |");
  });

  it("writes only github project links", () => {
    const markdown = buildFallbackAdrMarkdown(REPORT);
    const links = markdown.match(/https?:\/\/[^\s)|]+/g) ?? [];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link.startsWith("https://github.com/")).toBe(true);
    }
  });

  it("masks a credential that hides in the decision title", () => {
    const markdown = buildFallbackAdrMarkdown(REPORT, "use " + FAKE_TOKEN + " now");
    expect(markdown).not.toContain(FAKE_TOKEN);
    expect(markdown).toContain("[REDACTED]");
  });

  it("masks a credential that hides in a strength", () => {
    const leaky: CandidateScoreBreakdownView = {
      ...ALPHA,
      strengths: ["token " + FAKE_TOKEN],
    };
    const markdown = buildFallbackAdrMarkdown({ ...REPORT, candidates: [leaky] });
    expect(markdown).not.toContain(FAKE_TOKEN);
    expect(markdown).toContain("[REDACTED]");
  });

  it("keeps a malformed repository out of the links", () => {
    const broken: CandidateScoreBreakdownView = { ...ALPHA, fullName: "not a repo" };
    const markdown = buildFallbackAdrMarkdown({ ...REPORT, candidates: [broken] });
    expect(markdown).not.toContain("https://github.com/not");
  });

  it("writes an empty decision when there is no candidate", () => {
    const markdown = buildFallbackAdrMarkdown({ ...REPORT, candidates: [] });
    expect(markdown).toContain(DECISION_SCORECARD_COPY.en.adr.noCandidates);
    expect(markdown).not.toContain("https://github.com/");
  });

  it("uses the clipboard when the host does not copy", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    try {
      renderPanel();
      fireEvent.click(screen.getByTestId("scorecard-copy-adr"));
      const status = await screen.findByTestId("scorecard-copy-status");
      expect(status.textContent ?? "").toContain(DECISION_SCORECARD_COPY.en.copiedLabel);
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
      renderPanel();
      fireEvent.click(screen.getByTestId("scorecard-copy-adr"));
      const status = await screen.findByTestId("scorecard-copy-status");
      expect(status.textContent ?? "").toContain(DECISION_SCORECARD_COPY.en.copyUnavailableLabel);
    } finally {
      Reflect.deleteProperty(globalThis.navigator as unknown as Record<string, unknown>, "clipboard");
    }
  });

  it("saves the file itself when the host does not download", () => {
    const createObjectURL = vi.fn(() => "blob:adr");
    const revokeObjectURL = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeObjectURL, configurable: true });
    try {
      renderPanel();
      fireEvent.click(screen.getByTestId("scorecard-download-adr"));
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:adr");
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
      expect(triggerAdrDownload("# x", "adr-x.md")).toBe(false);
    } finally {
      Object.defineProperty(URL, "createObjectURL", { value: originalCreate, configurable: true });
    }
  });
});

/* ========================================================================== */
/* Accessibility and layout                                                   */
/* ========================================================================== */

describe("accessibility", () => {
  it("gives every control an accessible name that contains its visible text", () => {
    renderPanel();
    for (const button of within(panel()).getAllByRole("button")) {
      const visible = (button.textContent ?? "").trim();
      const label = button.getAttribute("aria-label");
      if (label) {
        expect(label).toContain(visible);
      } else {
        expect(visible.length).toBeGreaterThan(0);
      }
    }
  });

  it("labels the progress bars with their dimension and value", () => {
    renderPanel();
    const bar = within(candidates()[0]).getByTestId("scorecard-dimension-license");
    const label = bar.getAttribute("aria-label") ?? "";
    expect(label).toContain(DECISION_SCORECARD_COPY.en.dimensions.license);
    expect(label).toContain("70");
  });

  it("labels the decision title input", () => {
    renderPanel();
    const input = screen.getByTestId("scorecard-adr-title-input");
    expect(input.getAttribute("aria-label")).toBe(DECISION_SCORECARD_COPY.en.adrContextLabel);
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
    expect(SOURCE).toContain('@container min-w-0');
    expect(SOURCE).toContain("flex-wrap");
    expect(SOURCE).toContain("break-words");
    expect(SOURCE).toContain("truncate");
  });

  it("renders every locale without a crash", () => {
    for (const locale of LOCALES) {
      const view = render(<DecisionScorecardPanel report={REPORT} locale={locale} />);
      expect(screen.getByTestId("decision-scorecard-panel")).toBeTruthy();
      expect(view.container.textContent).toContain(
        DECISION_SCORECARD_COPY[locale].presets.balanced,
      );
      view.unmount();
    }
  });
});
