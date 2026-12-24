// @vitest-environment happy-dom
/**
 * Learning path studio: a four-stage reading curriculum for a topic.
 *
 * Covers what a reader can see and do (overview, stage filter, stage queue,
 * copy and download), the safety defaults (untrusted text stays text, only
 * github.com links, credentials masked) and the accessibility contract
 * (dialog, label in name, five locales, no overflow on a narrow screen).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { useState, type ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LEARNING_PATH_LOCALES,
  LEARNING_PATH_REDACTED,
  LEARNING_PATH_STAGE_ORDER,
  LEARNING_PATH_STRINGS,
  LearningPathModal,
  buildLearningPathMarkdown,
  formatLearningPathDuration,
  isLearningPathRepoFullName,
  learningPathFilename,
  learningPathRepoUrl,
  maskLearningPathSecrets,
  resolveLearningPathLocale,
  safeLearningPathNumber,
  type TopicLearningPathReportView,
} from "../src/components/LearningPathModal";
import * as download from "../src/lib/download";

type Props = ComponentProps<typeof LearningPathModal>;

const en = LEARNING_PATH_STRINGS.en;

/**
 * A credential-shaped string, assembled at runtime so that a secret scanner
 * never sees it as one literal token in this file.
 */
const FAKE_TOKEN = ["ghp_", "0123456789abcdef", "0123456789abcdef", "0123456789"].join("");

const REPORT: TopicLearningPathReportView = {
  topicLabel: "Rust",
  totalReposConsidered: 12,
  skippedArchivedCount: 3,
  includedCount: 4,
  totalEstimatedMinutes: 125,
  summaryText: "A four-stage path through the Rust ecosystem.",
  stages: [
    {
      stage: "foundations",
      title: "Foundations",
      description: "Start with the language and its compiler.",
      estimatedMinutes: 30,
      steps: [
        {
          order: 1,
          fullName: "rust-lang/rust",
          stage: "foundations",
          estimatedMinutes: 30,
          stars: 100,
          language: "Rust",
          rationale: "Read the compiler first.",
        },
      ],
    },
    {
      stage: "core",
      title: "Core framework",
      description: "The libraries every Rust project leans on.",
      estimatedMinutes: 60,
      steps: [
        {
          order: 2,
          fullName: "tokio-rs/tokio",
          stage: "core",
          estimatedMinutes: 40,
          stars: 900,
          language: "Rust",
          rationale: "The async runtime behind most services.",
        },
        {
          order: 3,
          fullName: "serde-rs/serde",
          stage: "core",
          estimatedMinutes: 20,
          stars: 800,
          language: "Rust",
          rationale: "Serialization you will write on day one.",
        },
      ],
    },
    {
      stage: "deep_dive",
      title: "Practice and ecosystem",
      description: "Tools you meet in real projects.",
      estimatedMinutes: 35,
      steps: [
        {
          order: 4,
          fullName: "rust-lang/cargo",
          stage: "deep_dive",
          estimatedMinutes: 35,
          stars: 700,
          language: "Rust",
          rationale: "The build tool you will live in.",
        },
      ],
    },
    {
      stage: "emerging",
      title: "Frontier exploration",
      description: "New work at the edge of the ecosystem.",
      estimatedMinutes: 0,
      steps: [],
    },
  ],
};

function makeReport(overrides: Partial<TopicLearningPathReportView> = {}): TopicLearningPathReportView {
  return { ...REPORT, ...overrides };
}

function renderModal(props: Partial<Props> = {}) {
  const onClose = vi.fn();
  const view = render(
    <LearningPathModal
      open
      locale="en"
      report={REPORT}
      onClose={onClose}
      {...props}
    />,
  );
  return { ...view, onClose };
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
  const spy = vi.fn(writeText);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: spy } });
  return spy;
}

const componentSource = (): string => {
  const path = ["src", "apps/web/src"]
    .map((root) => resolve(process.cwd(), root, "components/LearningPathModal.tsx"))
    .find((candidate) => existsSync(candidate));
  return readFileSync(path!, "utf8");
};

const filterButton = (value: string) =>
  document.querySelector<HTMLButtonElement>(`[data-stage-filter="${value}"]`)!;
const steps = () => screen.queryAllByTestId("learning-path-step");
const stageSections = () =>
  LEARNING_PATH_STAGE_ORDER.map((stage) => screen.queryByTestId(`learning-path-stage-${stage}`)).filter(
    (element): element is HTMLElement => Boolean(element),
  );
const statusText = () => screen.getByTestId("learning-path-status").textContent;
const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element);
  });
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("shell", () => {
  it("renders nothing while closed", () => {
    renderModal({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens as a named modal dialog", () => {
    renderModal();
    const dialog = screen.getByRole("dialog", { name: en.title });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("lang")).toBe("en");
  });

  it("closes on Escape", () => {
    const { onClose } = renderModal();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from the close button and from the backdrop", () => {
    const { onClose } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: en.close }));
    fireEvent.click(document.querySelector(".drawer-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("moves focus into the dialog and gives it back on close", () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open path
          </button>
          <LearningPathModal open={open} locale="en" report={REPORT} onClose={() => setOpen(false)} />
        </>
      );
    }
    render(<Host />);
    const opener = screen.getByRole("button", { name: "Open path" });
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("starts with every stage visible", () => {
    renderModal();
    expect(filterButton("all").getAttribute("aria-pressed")).toBe("true");
    expect(steps()).toHaveLength(4);
  });
});

describe("overview", () => {
  it("shows the topic label", () => {
    renderModal();
    expect(screen.getByTestId("learning-path-topic").textContent).toBe("Rust");
  });

  it("falls back to a placeholder when the topic has no label", () => {
    renderModal({ report: makeReport({ topicLabel: "  " }) });
    expect(screen.getByTestId("learning-path-topic").textContent).toBe(en.topicFallback);
  });

  it("shows how many steps were included", () => {
    renderModal();
    const overview = screen.getByTestId("learning-path-overview");
    expect(within(overview).getByText(en.included).nextElementSibling?.textContent).toBe("4");
  });

  it("shows how many archived repositories were left out", () => {
    renderModal();
    const overview = screen.getByTestId("learning-path-overview");
    expect(within(overview).getByText(en.skipped).nextElementSibling?.textContent).toBe("3");
  });

  it("converts the total reading time into hours and minutes", () => {
    renderModal();
    expect(screen.getByTestId("learning-path-total-time").textContent).toBe(en.duration(2, 5));
  });

  it("never shows a negative duration", () => {
    renderModal({ report: makeReport({ totalEstimatedMinutes: -90 }) });
    expect(screen.getByTestId("learning-path-total-time").textContent).toBe(en.duration(0, 0));
  });

  it("never shows NaN for a broken duration", () => {
    renderModal({ report: makeReport({ totalEstimatedMinutes: Number.NaN }) });
    const text = screen.getByTestId("learning-path-total-time").textContent ?? "";
    expect(text).not.toContain("NaN");
    expect(text).toBe(en.duration(0, 0));
  });

  it("shows the summary of the path", () => {
    renderModal();
    expect(screen.getByTestId("learning-path-summary").textContent).toBe(
      "A four-stage path through the Rust ecosystem.",
    );
  });

  it("omits the summary when the report has none", () => {
    renderModal({ report: makeReport({ summaryText: undefined }) });
    expect(screen.queryByTestId("learning-path-summary")).toBeNull();
  });
});

describe("stage filters", () => {
  it("offers one capsule per stage plus an all capsule", () => {
    renderModal();
    const capsules = Array.from(
      document.querySelectorAll<HTMLButtonElement>("[data-stage-filter]"),
    ).map((button) => button.dataset.stageFilter);
    expect(capsules).toEqual(["all", "foundations", "core", "deep_dive", "emerging"]);
  });

  it("shows how many steps each capsule holds", () => {
    renderModal();
    expect(filterButton("all").textContent).toContain("4");
    expect(filterButton("core").textContent).toContain("2");
    expect(filterButton("emerging").textContent).toContain("0");
  });

  it("marks the chosen capsule as pressed", () => {
    renderModal();
    fireEvent.click(filterButton("core"));
    expect(filterButton("core").getAttribute("aria-pressed")).toBe("true");
    expect(filterButton("all").getAttribute("aria-pressed")).toBe("false");
  });

  it("shows only the steps of the chosen stage", () => {
    renderModal();
    fireEvent.click(filterButton("core"));
    expect(steps()).toHaveLength(2);
    expect(steps().every((step) => step.dataset.stage === "core")).toBe(true);
  });

  it("shows every step again when the all capsule is chosen", () => {
    renderModal();
    fireEvent.click(filterButton("core"));
    fireEvent.click(filterButton("all"));
    expect(steps()).toHaveLength(4);
  });

  it("shows nothing for a stage without steps", () => {
    renderModal();
    fireEvent.click(filterButton("emerging"));
    expect(steps()).toHaveLength(0);
    expect(screen.getByTestId("learning-path-timeline")).toBeTruthy();
  });
});

describe("stages and steps", () => {
  it("shows the four stages in reading order", () => {
    renderModal();
    const ids = stageSections().map((section) => section.dataset.testid);
    expect(ids).toEqual([
      "learning-path-stage-foundations",
      "learning-path-stage-core",
      "learning-path-stage-deep_dive",
    ]);
  });

  it("leaves out a stage without steps", () => {
    renderModal();
    expect(screen.queryByTestId("learning-path-stage-emerging")).toBeNull();
  });

  it("shows the stage title and its description", () => {
    renderModal();
    const section = screen.getByTestId("learning-path-stage-foundations");
    expect(within(section).getByText("Foundations")).toBeTruthy();
    expect(within(section).getByText("Start with the language and its compiler.")).toBeTruthy();
  });

  it("shows the estimated time of a stage", () => {
    renderModal();
    const section = screen.getByTestId("learning-path-stage-core");
    expect(section.textContent).toContain(en.duration(1, 0));
  });

  it("numbers the steps from one to the last one", () => {
    renderModal();
    expect(steps().map((step) => step.textContent?.match(/#\d+/)?.[0])).toEqual([
      "#1",
      "#2",
      "#3",
      "#4",
    ]);
  });

  it("shows the language of a step", () => {
    renderModal();
    expect(steps()[0].textContent).toContain("Rust");
  });

  it("shows an unknown language when the step has none", () => {
    const report = makeReport({
      stages: [
        {
          ...REPORT.stages[0],
          steps: [{ ...REPORT.stages[0].steps[0], language: null }],
        },
      ],
    });
    renderModal({ report });
    expect(steps()[0].textContent).toContain(en.unknownLanguage);
  });

  it("shows how many stars a step has", () => {
    renderModal();
    expect(steps()[0].textContent).toContain(en.stars(100));
  });

  it("shows the estimated minutes of a step", () => {
    renderModal();
    expect(steps()[0].textContent).toContain(en.minutes(30));
  });

  it("shows the recommendation of a step", () => {
    renderModal();
    expect(steps()[0].textContent).toContain("Read the compiler first.");
  });

  it("guards a broken step duration", () => {
    const report = makeReport({
      stages: [
        {
          ...REPORT.stages[0],
          steps: [{ ...REPORT.stages[0].steps[0], estimatedMinutes: Number.NaN }],
        },
      ],
    });
    renderModal({ report });
    expect(steps()[0].textContent).not.toContain("NaN");
    expect(steps()[0].textContent).toContain(en.minutes(0));
  });
});

describe("callbacks", () => {
  it("hands the repository of a clicked step to the host", () => {
    const onSelectRepo = vi.fn();
    renderModal({ onSelectRepo });
    fireEvent.click(screen.getByRole("button", { name: en.repoLabel("rust-lang/rust") }));
    expect(onSelectRepo).toHaveBeenCalledWith("rust-lang/rust");
  });

  it("shows a repository without a handler as plain text", () => {
    renderModal();
    expect(screen.queryByRole("button", { name: en.repoLabel("rust-lang/rust") })).toBeNull();
    expect(steps()[0].textContent).toContain("rust-lang/rust");
  });

  it("never calls back for a repository name that is not usable", () => {
    const onSelectRepo = vi.fn();
    const report = makeReport({
      stages: [
        {
          ...REPORT.stages[0],
          steps: [
            { ...REPORT.stages[0].steps[0], fullName: "not a repo name" },
            { ...REPORT.stages[0].steps[0], fullName: "owner/" },
            { ...REPORT.stages[0].steps[0], fullName: "acme/tool" },
          ],
        },
      ],
    });
    renderModal({ report, onSelectRepo });
    expect(screen.getByRole("button", { name: en.repoLabel("acme/tool") })).toBeTruthy();
    expect(screen.queryByRole("button", { name: en.repoLabel("not a repo name") })).toBeNull();
    expect(screen.queryByRole("button", { name: en.repoLabel("owner/") })).toBeNull();
  });

  it("hands a stage and its repositories to the reading queue", () => {
    const onAddStageToQueue = vi.fn();
    renderModal({ onAddStageToQueue });
    fireEvent.click(screen.getByTestId("learning-path-queue-core"));
    expect(onAddStageToQueue).toHaveBeenCalledWith("core", ["tokio-rs/tokio", "serde-rs/serde"]);
  });

  it("leaves unusable repository names out of the queue payload", () => {
    const onAddStageToQueue = vi.fn();
    const report = makeReport({
      stages: [
        {
          ...REPORT.stages[0],
          steps: [
            { ...REPORT.stages[0].steps[0], fullName: "not a repo name" },
            { ...REPORT.stages[0].steps[0], fullName: "acme/tool" },
          ],
        },
      ],
    });
    renderModal({ report, onAddStageToQueue });
    fireEvent.click(screen.getByTestId("learning-path-queue-foundations"));
    expect(onAddStageToQueue).toHaveBeenCalledWith("foundations", ["acme/tool"]);
  });

  it("confirms that a stage joined the reading queue", () => {
    renderModal({ onAddStageToQueue: vi.fn() });
    fireEvent.click(screen.getByTestId("learning-path-queue-foundations"));
    expect(screen.getByTestId("learning-path-queued").textContent).toBe(en.queued);
  });

  it("hides the queue button when the host cannot queue a stage", () => {
    renderModal();
    expect(screen.queryByTestId("learning-path-queue-foundations")).toBeNull();
  });
});

describe("empty path", () => {
  it("shows a friendly state when nothing was included", () => {
    renderModal({ report: makeReport({ includedCount: 0, stages: [] }) });
    expect(screen.getByTestId("learning-path-empty").textContent).toContain(en.empty);
    expect(screen.queryByTestId("learning-path-timeline")).toBeNull();
  });

  it("disables both actions when there is nothing to export", () => {
    renderModal({ report: makeReport({ includedCount: 0, stages: [] }) });
    expect((screen.getByTestId("learning-path-copy") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("learning-path-download") as HTMLButtonElement).disabled).toBe(true);
  });

  it("never shows NaN in the empty state", () => {
    renderModal({
      report: makeReport({
        includedCount: 0,
        stages: [],
        totalEstimatedMinutes: Number.NaN,
        skippedArchivedCount: Number.NaN,
      }),
    });
    expect(document.body.textContent).not.toContain("NaN");
  });

  it("keeps the stage filters usable in the empty state", () => {
    renderModal({ report: makeReport({ includedCount: 0, stages: [] }) });
    expect(filterButton("all").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("markdown", () => {
  it("copies the built-in curriculum to the clipboard", async () => {
    const writeText = stubClipboard(async () => undefined);
    renderModal();
    await click(screen.getByTestId("learning-path-copy"));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain("# Rust");
    expect(statusText()).toBe(en.copied);
  });

  it("uses the markdown the host formatted", async () => {
    const onCopyMarkdown = vi.fn();
    const onFormatMarkdown = vi.fn(() => "# Host curriculum");
    renderModal({ onCopyMarkdown, onFormatMarkdown });
    await click(screen.getByTestId("learning-path-copy"));
    expect(onFormatMarkdown).toHaveBeenCalledWith(REPORT);
    expect(onCopyMarkdown).toHaveBeenCalledWith("# Host curriculum");
  });

  it("falls back to the built-in curriculum when the host formatter throws", async () => {
    const writeText = stubClipboard(async () => undefined);
    renderModal({
      onFormatMarkdown: () => {
        throw new Error("boom");
      },
    });
    await click(screen.getByTestId("learning-path-copy"));
    expect(writeText.mock.calls[0][0]).toContain("# Rust");
  });

  it("explains a refused clipboard", async () => {
    stubClipboard(async () => {
      throw new Error("denied");
    });
    renderModal();
    await click(screen.getByTestId("learning-path-copy"));
    expect(statusText()).toBe(en.copyFailed);
  });

  it("hands the markdown and a file name to the host on download", () => {
    const onDownloadMarkdown = vi.fn();
    renderModal({ onDownloadMarkdown });
    fireEvent.click(screen.getByTestId("learning-path-download"));
    expect(onDownloadMarkdown).toHaveBeenCalledTimes(1);
    const [markdown, filename] = onDownloadMarkdown.mock.calls[0];
    expect(markdown).toContain("# Rust");
    expect(filename).toBe("Rust-learning-path.md");
    expect(statusText()).toBe(en.downloaded);
  });

  it("downloads the curriculum itself when the host does not", () => {
    const fallback = vi.spyOn(download, "downloadTextFile").mockImplementation(() => undefined);
    renderModal();
    fireEvent.click(screen.getByTestId("learning-path-download"));
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(fallback.mock.calls[0][0].filename).toBe("Rust-learning-path.md");
    expect(fallback.mock.calls[0][0].content).toContain("# Rust");
  });

  it("reports a failed download", () => {
    renderModal({
      onDownloadMarkdown: () => {
        throw new Error("disk full");
      },
    });
    fireEvent.click(screen.getByTestId("learning-path-download"));
    expect(statusText()).toBe(en.downloadFailed);
  });

  it("links only to github.com in the built-in curriculum", () => {
    const markdown = buildLearningPathMarkdown(REPORT, "en");
    const links = markdown.match(/\]\(([^)]+)\)/g) ?? [];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toMatch(/^\]\(https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\)$/);
    }
  });

  it("masks a credential that hides in the prose", () => {
    const report = makeReport({
      summaryText: `do not share ${FAKE_TOKEN} with anybody`,
    });
    const markdown = buildLearningPathMarkdown(report, "en");
    expect(markdown).not.toContain(FAKE_TOKEN);
    expect(markdown).toContain(LEARNING_PATH_REDACTED);
  });

  it("escapes markdown syntax in untrusted prose", () => {
    const report = makeReport({
      summaryText: "read [the docs](https://example.com) *now*",
    });
    const markdown = buildLearningPathMarkdown(report, "en");
    expect(markdown).not.toContain("](https://example.com)");
    expect(markdown).toContain("\\[the docs\\]");
  });

  it("writes the four stages and every step of the path", () => {
    const markdown = buildLearningPathMarkdown(REPORT, "en");
    expect(markdown).toContain("## Foundations");
    expect(markdown).toContain("## Core framework");
    expect(markdown).toContain("## Practice and ecosystem");
    expect(markdown).not.toContain("## Frontier exploration");
    expect(markdown).toContain("rust-lang/rust");
    expect(markdown).toContain("serde-rs/serde");
  });

  it("builds a safe file name from any topic label", () => {
    expect(learningPathFilename('../..\\a:b*?"<c>|')).not.toMatch(/[<>:"/\\|?*]/);
    expect(learningPathFilename("   ")).toBe("asterism-learning-path.md");
    expect(learningPathFilename("Rust")).toBe("Rust-learning-path.md");
  });
});

describe("helpers", () => {
  it("counts only whole, positive numbers", () => {
    expect(safeLearningPathNumber(4)).toBe(4);
    expect(safeLearningPathNumber(4.7)).toBe(4);
    expect(safeLearningPathNumber(-1)).toBe(0);
    expect(safeLearningPathNumber(Number.NaN)).toBe(0);
    expect(safeLearningPathNumber(undefined)).toBe(0);
  });

  it("splits minutes into hours and minutes", () => {
    expect(formatLearningPathDuration(125)).toEqual({ hours: 2, minutes: 5 });
    expect(formatLearningPathDuration(45)).toEqual({ hours: 0, minutes: 45 });
    expect(formatLearningPathDuration(Number.NaN)).toEqual({ hours: 0, minutes: 0 });
  });

  it("accepts only usable repository names", () => {
    expect(isLearningPathRepoFullName("rust-lang/rust")).toBe(true);
    expect(isLearningPathRepoFullName("not a repo")).toBe(false);
    expect(isLearningPathRepoFullName("owner/")).toBe(false);
    expect(isLearningPathRepoFullName("owner/..")).toBe(false);
  });

  it("builds a github link only for usable names", () => {
    expect(learningPathRepoUrl("rust-lang/rust")).toBe("https://github.com/rust-lang/rust");
    expect(learningPathRepoUrl("not a repo")).toBeNull();
  });

  it("masks credential-shaped text", () => {
    expect(maskLearningPathSecrets(`token ${FAKE_TOKEN}`)).toContain(LEARNING_PATH_REDACTED);
    expect(maskLearningPathSecrets("nothing to hide")).toBe("nothing to hide");
  });
});

describe("locales", () => {
  it.each(LEARNING_PATH_LOCALES)("renders the whole dialog in %s", (locale) => {
    const copy = LEARNING_PATH_STRINGS[locale];
    renderModal({ locale });
    expect(screen.getByRole("dialog", { name: copy.title }).lang).toBe(locale);
    expect(screen.getByTestId("learning-path-copy").textContent).toContain(copy.copyMarkdown);
    expect(screen.getByTestId("learning-path-download").textContent).toContain(copy.downloadMarkdown);
    expect(screen.getByTestId("learning-path-topic").textContent).toBe("Rust");
    expect(screen.getByTestId("learning-path-summary").textContent).toBe(
      "A four-stage path through the Rust ecosystem.",
    );
  });

  it("has the same wording in every locale", () => {
    for (const locale of LEARNING_PATH_LOCALES) {
      const copy = LEARNING_PATH_STRINGS[locale];
      expect(Object.keys(copy).sort()).toEqual(Object.keys(en).sort());
      for (const [key, value] of Object.entries(copy)) {
        if (typeof value === "string") expect(value.trim(), `${locale}.${key}`).not.toBe("");
        if (typeof value === "function") expect(value(2, 5), `${locale}.${key}`).not.toBe("");
      }
      for (const stage of LEARNING_PATH_STAGE_ORDER) {
        expect(copy.stageName[stage].trim()).not.toBe("");
      }
    }
  });

  it("falls back to English for unknown locales", () => {
    renderModal({ locale: "fr-FR" });
    expect(screen.getByRole("dialog", { name: en.title })).toBeTruthy();
    expect(resolveLearningPathLocale(undefined)).toBe("en");
    expect(resolveLearningPathLocale("")).toBe("en");
  });

  it("understands regional and script tags", () => {
    expect(resolveLearningPathLocale("zh_Hant_HK")).toBe("zh-TW");
    expect(resolveLearningPathLocale("zh-Hans-TW")).toBe("zh-CN");
    expect(resolveLearningPathLocale("ja-JP")).toBe("ja");
    expect(resolveLearningPathLocale("ko-KR")).toBe("ko");
  });
});

describe("safety and accessibility", () => {
  it("never injects HTML", () => {
    const source = componentSource();
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/);
  });

  it("renders untrusted text as plain text", () => {
    const hostile = '<img src=x onerror="alert(1)"><script>alert(1)</script>';
    const report = makeReport({
      summaryText: hostile,
      stages: [
        {
          ...REPORT.stages[0],
          description: hostile,
          steps: [{ ...REPORT.stages[0].steps[0], rationale: hostile }],
        },
      ],
    });
    renderModal({ report });
    expect(document.querySelector("img, script")).toBeNull();
    expect(screen.getByTestId("learning-path-summary").textContent).toBe(hostile);
  });

  it("keeps the visible label inside every accessible name (WCAG 2.5.3)", () => {
    renderModal({ onSelectRepo: vi.fn(), onAddStageToQueue: vi.fn() });
    const labelled = document.querySelectorAll(
      "button[aria-label], a[aria-label], [role='button'][aria-label], [role='link'][aria-label]",
    );
    expect(labelled.length).toBeGreaterThan(0);
    for (const element of labelled) {
      const visible = (element.textContent ?? "").trim();
      expect(element.getAttribute("aria-label") ?? "").toContain(visible);
    }
  });

  it("gives every button an explicit type", () => {
    renderModal({ onSelectRepo: vi.fn(), onAddStageToQueue: vi.fn() });
    const buttons = screen.getAllByRole("button");
    expect(buttons.length).toBeGreaterThan(4);
    for (const element of buttons) expect(element.getAttribute("type")).toBe("button");
  });

  it("uses no hardcoded colors", () => {
    const source = componentSource();
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(source).not.toMatch(/rgba?\(/);
  });

  it("keeps the layout inside a narrow screen", () => {
    renderModal();
    const dialog = screen.getByRole("dialog");
    const scroller = dialog.querySelector(".overflow-y-auto");
    expect(scroller?.className).toContain("overflow-x-hidden");
    expect(scroller?.className).toContain("min-w-0");
    const wide = Array.from(dialog.querySelectorAll<HTMLElement>("*")).filter((element) => {
      const style = element.getAttribute("style") ?? "";
      return /min-width:\s*(\d+)px/.test(style) && Number(RegExp.$1) > 390;
    });
    expect(wide).toHaveLength(0);
    expect(dialog.className).toContain("max-w-[960px]");
    expect(dialog.className).toContain("w-full");
  });

  it("lets long repository names wrap instead of pushing the layout", () => {
    renderModal({ onSelectRepo: vi.fn() });
    const repo = screen.getByRole("button", { name: en.repoLabel("rust-lang/rust") });
    expect(repo.className).toContain("break-all");
  });

  it("keeps the stage filter row reachable and labelled", () => {
    renderModal();
    const group = screen.getByRole("group", { name: en.filterLabel });
    expect(group.getAttribute("data-testid")).toBe("learning-path-filters");
  });
});
