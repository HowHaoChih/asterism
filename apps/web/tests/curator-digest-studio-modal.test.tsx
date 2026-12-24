// @vitest-environment happy-dom
/** The digest studio dialog on its own, with the real publisher behind it. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  buildCuratorDigest,
  DIGEST_FORMATS,
  getDigestCopy,
  SUPPORTED_LOCALES,
  type DigestReleaseInput,
  type DigestRepoInput,
} from "@asterism/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CURATOR_DIGEST_STUDIO_STRINGS,
  CuratorDigestStudioModal,
  digestFilename,
  type CuratorDigestStudioModalProps,
  type DigestIssueRequest,
} from "../src/components/CuratorDigestStudioModal";
import { downloadTextFile } from "../src/lib/download";

vi.mock("../src/lib/download", () => ({ downloadTextFile: vi.fn() }));

const NOW = Date.parse("2026-12-24T09:30:00Z");
const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const NOTE = "ask Dana before publishing";
/** Assembled at runtime, so that no scanner takes the source for a leak. */
const TOKEN = ["gh", "p_", "a1B2".repeat(9)].join("");

const REPOS: DigestRepoInput[] = [
  {
    fullName: "acme/weekly",
    description: "Fresh this week",
    language: "Rust",
    stars: 1200,
    starredAt: daysAgo(2),
    personalNote: NOTE,
  },
  { fullName: "acme/monthly", description: "Two weeks old", stars: 10, starredAt: daysAgo(14) },
];

const writeText = vi.fn<(text: string) => Promise<void>>();
const build = (repos: DigestRepoInput[], releases: DigestReleaseInput[], locale: string) =>
  vi.fn((request: DigestIssueRequest) =>
    buildCuratorDigest({ repos, releases }, { ...request, locale, now: NOW }),
  );

function open({
  repos = REPOS,
  releases = [],
  locale = "en",
  ...props
}: Partial<CuratorDigestStudioModalProps> & {
  repos?: DigestRepoInput[];
  releases?: DigestReleaseInput[];
} = {}) {
  const onBuild = build(repos, releases, locale);
  const onClose = vi.fn();
  render(
    <CuratorDigestStudioModal
      locale={locale}
      handle="octo"
      onBuild={onBuild}
      onClose={onClose}
      {...props}
    />,
  );
  return { onBuild, onClose, dialog: within(screen.getByTestId("curator-digest-studio")) };
}

const preview = () => screen.getByTestId("curator-digest-preview").textContent!;
const status = () => screen.getByTestId("curator-digest-status").textContent;
const tabs = () => screen.getAllByRole("tab");
const click = (testId: string) => fireEvent.click(screen.getByTestId(`curator-digest-${testId}`));
const clickAndSettle = (testId: string) => act(async () => click(testId));

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  vi.mocked(downloadTextFile).mockReset();
  vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText } as unknown as Clipboard);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("issue", () => {
  it("starts with the weekly issue and widens to the monthly one", () => {
    const { onBuild } = open();
    expect((screen.getByTestId("curator-digest-issue-weekly") as HTMLInputElement).checked).toBe(true);
    expect(preview()).toContain("https://github.com/acme/weekly");
    expect(preview()).not.toContain("acme/monthly");
    click("issue-monthly");
    expect(onBuild.mock.lastCall![0].windowDays).toBe(30);
    expect(preview()).toContain("https://github.com/acme/monthly");
    expect(screen.getByTestId("curator-digest-stats").textContent).toContain("Repositories2");
  });

  it("uses the custom title, and the default one while it is blank", () => {
    open();
    const title = screen.getByLabelText("Issue title") as HTMLInputElement;
    expect(title.placeholder).toBe(getDigestCopy("en").defaultTitle(7));
    fireEvent.change(title, { target: { value: "  My *picks*  " } });
    expect(preview().split("\n")[0]).toBe("# My \\*picks\\*");
    fireEvent.change(title, { target: { value: "   " } });
    expect(preview()).toContain(getDigestCopy("en").defaultTitle(7));
  });

  it("stays calm when nothing is new and leads to the monthly issue", () => {
    open({ repos: [REPOS[1]!] });
    expect(screen.getByTestId("curator-digest-empty").textContent).toContain("last 7 days");
    expect(screen.queryByTestId("curator-digest-preview")).toBeNull();
    expect((screen.getByTestId("curator-digest-copy") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("curator-digest-download") as HTMLButtonElement).disabled).toBe(true);
    click("try-monthly");
    expect(document.activeElement).toBe(screen.getByTestId("curator-digest-issue-monthly"));
    expect(preview()).toContain("acme/monthly");
  });

  it("offers no longer issue when the monthly one is empty too", () => {
    open({ repos: [] });
    click("issue-monthly");
    expect(screen.getByTestId("curator-digest-empty").textContent).toContain("last 30 days");
    expect(screen.queryByTestId("curator-digest-try-monthly")).toBeNull();
  });
});

describe("formats", () => {
  it("switches with the arrows, Home and End, and moves the focus along", () => {
    open();
    const selected = () => tabs().findIndex((tab) => tab.getAttribute("aria-selected") === "true");
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    expect(tabs()).toHaveLength(3);
    tabs()[0]!.focus();
    for (const [key, index] of [
      ["ArrowRight", 1],
      ["End", 2],
      ["ArrowRight", 0],
      ["ArrowLeft", 2],
      ["Home", 0],
    ] as const) {
      press(key);
      expect(selected(), key).toBe(index);
      expect(document.activeElement).toBe(tabs()[index]);
      expect(tabs().map((tab) => tab.tabIndex)).toEqual([0, 1, 2].map((i) => (i === index ? 0 : -1)));
      const panel = screen.getByRole("tabpanel");
      expect(tabs()[index]!.getAttribute("aria-controls")).toBe(panel.id);
      expect(panel.getAttribute("aria-labelledby")).toBe(tabs()[index]!.id);
    }
  });

  it("renders three different texts of the same issue", () => {
    open();
    const texts = tabs().map((tab) => {
      fireEvent.click(tab);
      expect(preview()).toContain("https://github.com/acme/weekly");
      return preview();
    });
    expect(new Set(texts).size).toBe(3);
    expect(texts[0]).toMatch(/^# /);
    expect(texts[1]).toMatch(/^\*/);
    expect(texts[2]).not.toMatch(/[*#`]/);
  });
});

describe("privacy", () => {
  it("keeps the note and the handle out of every format until both are asked for", () => {
    const { onBuild } = open();
    for (const tab of tabs()) {
      fireEvent.click(tab);
      expect(preview()).not.toContain(NOTE);
      expect(preview()).not.toContain("@octo");
    }
    expect(onBuild.mock.lastCall![0]).toMatchObject({ curatorHandle: "", includePersonalNotes: false });

    click("notes");
    click("sign");
    fireEvent.click(tabs()[0]!);
    expect(preview()).toContain(NOTE);
    expect(preview()).toContain("@octo");
    expect(screen.queryByTestId("curator-digest-notes-chat")).toBeNull();
    fireEvent.click(tabs()[1]!);
    expect(preview()).not.toContain(NOTE);
    expect(screen.getByTestId("curator-digest-notes-chat")).toBeTruthy();
    click("notes");
    fireEvent.click(tabs()[2]!);
    expect(preview()).not.toContain(NOTE);
  });

  it("forgets the choices of the last opening", () => {
    open();
    click("notes");
    click("sign");
    cleanup();
    open();
    expect(screen.getAllByRole("checkbox").map((box) => (box as HTMLInputElement).checked)).toEqual([false, false]);
  });

  it("offers no signature without a login", () => {
    open({ handle: undefined });
    expect(screen.queryByTestId("curator-digest-sign")).toBeNull();
  });

  it("masks credentials everywhere and says so", async () => {
    open({
      repos: [{ ...REPOS[0]!, description: `key ${TOKEN}`, personalNote: `mine ${TOKEN}` }],
    });
    expect(screen.getByTestId("curator-digest-masked").textContent).toContain("1");
    click("notes");
    expect(screen.getByTestId("curator-digest-masked").textContent).toContain("2");
    fireEvent.change(screen.getByLabelText("Issue title"), { target: { value: TOKEN } });
    for (const tab of tabs()) {
      fireEvent.click(tab);
      expect(preview()).toContain("[REDACTED]");
      expect(preview()).not.toContain(TOKEN);
    }
    await clickAndSettle("copy");
    expect(writeText.mock.lastCall![0]).not.toContain(TOKEN);
  });
});

describe("untrusted text", () => {
  it("drops invalid names and foreign links, and never creates an element", () => {
    open({
      repos: [
        ...REPOS,
        { fullName: "../../etc/passwd", stars: 1, starredAt: daysAgo(1) },
        { fullName: "https://evil.example/a", stars: 1, starredAt: daysAgo(1) },
        {
          fullName: "acme/hostile",
          description: "<img src=x onerror=alert(1)> javascript:alert(1) see https://evil.example/x",
          starredAt: daysAgo(1),
        },
      ],
      releases: [{ repoFullName: "not a repo", tagName: "v1", publishedAt: daysAgo(1) }],
    });
    for (const tab of tabs()) {
      fireEvent.click(tab);
      expect(preview()).not.toMatch(/evil\.example|javascript:|onerror=|<img|passwd|not a repo/);
      for (const link of preview().match(/https?:\/\/\S+/g)!) {
        expect(link).toMatch(/^https:\/\/github\.com\/acme\/[a-z]+$/);
      }
      expect(screen.getByTestId("curator-digest-preview").children).toHaveLength(0);
    }
  });

  it("uses theme tokens only and never injects markup", () => {
    const source = readFileSync(
      resolve(__dirname, "../src/components/CuratorDigestStudioModal.tsx"),
      "utf8",
    );
    expect(source).not.toContain("dangerouslySetInnerHTML");
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i);
  });
});

describe("copy and download", () => {
  it("hands over exactly what the preview shows, under a safe name", async () => {
    open();
    fireEvent.change(screen.getByLabelText("Issue title"), { target: { value: "../../evil\\name" } });
    const names = [];
    for (const tab of tabs()) {
      fireEvent.click(tab);
      await clickAndSettle("copy");
      expect(writeText.mock.lastCall![0]).toBe(preview());
      expect(status()).toBe("Copied");
      click("download");
      const file = vi.mocked(downloadTextFile).mock.lastCall![0];
      expect(file.content).toBe(preview());
      expect(status()).toBe("Download started");
      names.push(file.filename);
    }
    expect(names).toEqual([
      "asterism-digest-weekly-2026-12-24.md",
      "asterism-digest-weekly-2026-12-24-chat.txt",
      "asterism-digest-weekly-2026-12-24.txt",
    ]);
  });

  it("builds a safe name even from a broken date", () => {
    expect(digestFilename("monthly", "plain_text", "../../x")).toBe("asterism-digest-monthly.txt");
  });

  it("reports failures and drops the message once the text changes", async () => {
    open();
    writeText.mockRejectedValueOnce(new Error("denied"));
    await clickAndSettle("copy");
    expect(status()).toContain("Could not copy");
    fireEvent.click(tabs()[1]!);
    expect(status()).toBe("");
    vi.mocked(downloadTextFile).mockImplementationOnce(() => {
      throw new Error("blocked");
    });
    click("download");
    expect(status()).toContain("download failed");
  });

  it("does not claim a copy of a text that changed meanwhile", async () => {
    let finish!: () => void;
    writeText.mockReturnValueOnce(new Promise((done) => (finish = done)));
    open();
    click("copy");
    click("issue-monthly");
    await act(async () => finish());
    expect(status()).toBe("");
  });
});

describe("dialog", () => {
  it("takes the focus, and closes on Escape, the backdrop and the button", () => {
    const { onClose, dialog } = open();
    const panel = screen.getByRole("dialog", { name: "Curator digest studio" });
    expect(document.activeElement).toBe(panel);
    fireEvent.keyDown(panel, { key: "Escape" });
    fireEvent.click(document.querySelector(".drawer-backdrop")!);
    fireEvent.click(dialog.getByRole("button", { name: "Close curator digest studio" }));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("speaks five languages and falls back to English", () => {
    const keys = Object.keys(CURATOR_DIGEST_STUDIO_STRINGS.en).sort();
    const titles = SUPPORTED_LOCALES.map((locale) => {
      const t = CURATOR_DIGEST_STUDIO_STRINGS[locale];
      expect(Object.keys(t).sort()).toEqual(keys);
      for (const format of DIGEST_FORMATS) expect(t.formats[format]).toBeTruthy();
      open({ locale });
      expect(screen.getByRole("dialog").lang).toBe(locale);
      expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(t.title);
      expect(preview()).toContain(getDigestCopy(locale).labels.period);
      cleanup();
      return t.title;
    });
    expect(new Set(titles).size).toBe(5);
    open({ locale: "fr-FR" });
    expect(screen.getByRole("dialog").lang).toBe("en");
    expect(preview()).toContain("Period");
  });
});
