// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  ArticleScoutDialog,
  type ScoutExtractOutput,
  type ScoutedCuratorItem,
  type ScoutedRepoItem,
} from "../src/components/ArticleScoutDialog";

afterEach(cleanup);

function repo(overrides: Partial<ScoutedRepoItem> = {}): ScoutedRepoItem {
  const fullName = overrides.fullName ?? "acme/widget";
  const [owner, name] = fullName.split("/");
  return {
    fullName,
    owner: owner ?? "acme",
    repo: name ?? "widget",
    normalizedUrl: `https://github.com/${fullName}`,
    mentionCount: 1,
    ...overrides,
  };
}

function curator(overrides: Partial<ScoutedCuratorItem> = {}): ScoutedCuratorItem {
  const login = overrides.login ?? "taylor";
  return {
    login,
    profileUrl: `https://github.com/${login}`,
    mentionCount: 1,
    mentionedRepos: [],
    ...overrides,
  };
}

function output(overrides: Partial<ScoutExtractOutput> = {}): ScoutExtractOutput {
  const repos = overrides.repos ?? [repo()];
  const curators = overrides.curators ?? [curator()];
  return {
    repos,
    curators,
    truncated: false,
    stats: {
      totalRepoMentions: repos.reduce((sum, item) => sum + item.mentionCount, 0),
      uniqueRepos: repos.length,
      uniqueCurators: curators.length,
      ignoredCount: 0,
    },
    ...overrides,
  };
}

interface Harness {
  onExtract: ReturnType<typeof vi.fn>;
  onAddRepos: ReturnType<typeof vi.fn>;
  onFollowCurators: ReturnType<typeof vi.fn>;
  onClose: ReturnType<typeof vi.fn>;
}

function renderDialog(
  props: Partial<{
    open: boolean;
    locale: string;
    result: ScoutExtractOutput;
    withAdd: boolean;
    withFollow: boolean;
  }> = {},
): Harness {
  const onExtract = vi.fn((_raw: string) => props.result ?? output());
  const onAddRepos = vi.fn();
  const onFollowCurators = vi.fn();
  const onClose = vi.fn();
  render(
    <ArticleScoutDialog
      open={props.open ?? true}
      locale={props.locale ?? "en"}
      onExtract={onExtract}
      onAddRepos={props.withAdd === false ? undefined : onAddRepos}
      onFollowCurators={props.withFollow === false ? undefined : onFollowCurators}
      onClose={onClose}
    />,
  );
  return { onExtract, onAddRepos, onFollowCurators, onClose };
}

function paste(text: string): void {
  fireEvent.change(screen.getByTestId("article-scout-input"), { target: { value: text } });
}

function isDisabled(testId: string): boolean {
  const element = screen.getByTestId(testId) as HTMLButtonElement;
  return element.disabled === true;
}

describe("ArticleScoutDialog — rendering and extraction", () => {
  it("renders nothing while closed", () => {
    renderDialog({ open: false });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(screen.queryByTestId("article-scout-dialog")).toBeNull();
  });

  it("renders an accessible modal dialog when open", () => {
    renderDialog();
    const dialog = screen.getByTestId("article-scout-dialog");
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
  });

  it("does not extract from an empty input", () => {
    const { onExtract } = renderDialog();
    expect(onExtract).not.toHaveBeenCalled();
  });

  it("extracts as soon as text is pasted", () => {
    const { onExtract } = renderDialog();
    paste("we love acme/widget");
    expect(onExtract).toHaveBeenCalledTimes(1);
    expect(onExtract).toHaveBeenCalledWith("we love acme/widget");
  });

  it("passes the raw (untrimmed) text to the extractor", () => {
    const { onExtract } = renderDialog();
    paste("  acme/widget  ");
    expect(onExtract).toHaveBeenCalledWith("  acme/widget  ");
  });

  it("re-extracts on every edit", () => {
    const { onExtract } = renderDialog();
    paste("a");
    paste("ab");
    expect(onExtract).toHaveBeenCalledTimes(2);
    expect(onExtract).toHaveBeenLastCalledWith("ab");
  });

  it("summarises how many repos and curators were found", () => {
    renderDialog({
      result: output({ repos: [repo(), repo({ fullName: "acme/other" })], curators: [curator()] }),
    });
    paste("text");
    expect(screen.getByTestId("article-scout-stats-repos").textContent).toBe("2 repos found");
    expect(screen.getByTestId("article-scout-stats-curators").textContent).toBe("1 curators found");
  });

  it("warns gently when the extraction was truncated", () => {
    renderDialog({ result: output({ truncated: true }) });
    paste("text");
    expect(screen.getByTestId("article-scout-truncated")).toBeTruthy();
  });

  it("shows no truncation notice for a complete extraction", () => {
    renderDialog({ result: output({ truncated: false }) });
    paste("text");
    expect(screen.queryByTestId("article-scout-truncated")).toBeNull();
  });

  it("shows the empty state when nothing was found", () => {
    renderDialog({ result: output({ repos: [], curators: [] }) });
    paste("nothing here");
    expect(screen.getByTestId("article-scout-empty-repos")).toBeTruthy();
    expect(screen.getByTestId("article-scout-empty-curators")).toBeTruthy();
  });

  it("reports a parser failure without crashing", () => {
    const onExtract = vi.fn(() => {
      throw new Error("boom");
    });
    render(
      <ArticleScoutDialog open locale="en" onExtract={onExtract as never} onClose={() => undefined} />,
    );
    paste("text");
    expect(screen.getByTestId("article-scout-error")).toBeTruthy();
    expect(screen.getByTestId("article-scout-empty-repos")).toBeTruthy();
  });

  it("lists every extracted repo with its mention badge", () => {
    renderDialog({ result: output({ repos: [repo({ mentionCount: 3 })] }) });
    paste("text");
    expect(screen.getByTestId("article-scout-repo-acme/widget")).toBeTruthy();
    expect(screen.getByTestId("article-scout-repo-mentions-acme/widget").textContent).toBe("3 mentions");
  });

  it("lists curators with their mention count and represented repo count", () => {
    renderDialog({
      result: output({
        curators: [curator({ mentionCount: 4, mentionedRepos: ["acme/widget", "acme/other"] })],
      }),
    });
    paste("text");
    expect(screen.getByTestId("article-scout-curator-mentions-taylor").textContent).toBe("4 mentions");
    expect(screen.getByTestId("article-scout-curator-repos-taylor").textContent).toBe(
      "2 represented repos",
    );
  });

  it("deduplicates repeated repos and curators", () => {
    renderDialog({
      result: output({
        repos: [repo(), repo()],
        curators: [curator(), curator()],
      }),
    });
    paste("text");
    expect(screen.getAllByTestId("article-scout-repo-acme/widget")).toHaveLength(1);
    expect(screen.getAllByTestId("article-scout-curator-taylor")).toHaveLength(1);
  });
});

describe("ArticleScoutDialog — link safety", () => {
  it("links a repo to its https://github.com page with safe rel/target", () => {
    renderDialog({ result: output({ repos: [repo({ fullName: "acme/widget" })] }) });
    paste("text");
    const link = screen.getByTestId("article-scout-repo-link-acme/widget");
    expect(link.getAttribute("href")).toBe("https://github.com/acme/widget");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("links a curator to its https://github.com profile", () => {
    renderDialog({ result: output({ curators: [curator({ login: "taylor" })] }) });
    paste("text");
    const link = screen.getByTestId("article-scout-curator-link-taylor");
    expect(link.getAttribute("href")).toBe("https://github.com/taylor");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("refuses a javascript: repo url and renders plain text instead", () => {
    renderDialog({
      result: output({
        repos: [repo({ fullName: "acme/widget", normalizedUrl: "javascript:alert(1)" })],
      }),
    });
    paste("text");
    expect(screen.queryByTestId("article-scout-repo-link-acme/widget")).toBeNull();
    expect(screen.getByTestId("article-scout-repo-name-acme/widget")).toBeTruthy();
  });

  it("refuses a non-github host for both repos and curators", () => {
    renderDialog({
      result: output({
        repos: [repo({ fullName: "acme/widget", normalizedUrl: "https://evil.example.com/acme/widget" })],
        curators: [curator({ login: "taylor", profileUrl: "https://evil.example.com/taylor" })],
      }),
    });
    paste("text");
    expect(screen.queryByTestId("article-scout-repo-link-acme/widget")).toBeNull();
    expect(screen.queryByTestId("article-scout-curator-link-taylor")).toBeNull();
  });

  it("never links a url whose path does not match the item", () => {
    renderDialog({
      result: output({
        repos: [repo({ fullName: "acme/widget", normalizedUrl: "https://github.com/other/thing" })],
        curators: [curator({ login: "taylor", profileUrl: "https://github.com/someone-else" })],
      }),
    });
    paste("text");
    expect(screen.queryByTestId("article-scout-repo-link-acme/widget")).toBeNull();
    expect(screen.getByTestId("article-scout-repo-name-acme/widget")).toBeTruthy();
    expect(screen.queryByTestId("article-scout-curator-link-taylor")).toBeNull();
    expect(screen.getByTestId("article-scout-curator-name-taylor")).toBeTruthy();
  });

  it("never renders a non-github href anywhere in the dialog", () => {
    renderDialog({
      result: output({
        repos: [repo({ fullName: "acme/widget", normalizedUrl: "javascript:alert(1)" })],
        curators: [curator({ login: "taylor", profileUrl: "https://evil.example.com/taylor" })],
      }),
    });
    paste("text");
    for (const anchor of Array.from(document.querySelectorAll("a"))) {
      const href = anchor.getAttribute("href") ?? "";
      expect(href.startsWith("https://github.com/")).toBe(true);
    }
  });

  it("escapes hostile names instead of injecting markup", () => {
    const hostile = '<img src=x onerror="alert(1)">';
    renderDialog({ result: output({ repos: [repo({ fullName: hostile })] }) });
    paste("text");
    const row = screen.getByTestId(`article-scout-repo-${hostile}`);
    expect(row.textContent).toContain(hostile);
    expect(row.querySelector("img")).toBeNull();
    expect(document.querySelector("img")).toBeNull();
  });

  it("never uses dangerouslySetInnerHTML", () => {
    renderDialog();
    paste("text");
    const source = document.body.innerHTML;
    expect(source).not.toContain("dangerouslySetInnerHTML");
    expect(source).not.toContain("<script");
  });
});

describe("ArticleScoutDialog — selection", () => {
  it("starts with nothing selected and disables the primary actions", () => {
    renderDialog();
    paste("text");
    expect(isDisabled("article-scout-add-repos")).toBe(true);
    expect(isDisabled("article-scout-follow-curators")).toBe(true);
  });

  it("enables the add action after a single repo is checked", () => {
    renderDialog();
    paste("text");
    fireEvent.click(screen.getByTestId("article-scout-repo-checkbox-acme/widget"));
    expect(isDisabled("article-scout-add-repos")).toBe(false);
    expect(screen.getByTestId("article-scout-add-repos").textContent).toBe("Add selected repos (1)");
  });

  it("un-checks a repo when its checkbox is clicked again", () => {
    renderDialog();
    paste("text");
    const box = screen.getByTestId("article-scout-repo-checkbox-acme/widget") as HTMLInputElement;
    fireEvent.click(box);
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(box.checked).toBe(false);
    expect(isDisabled("article-scout-add-repos")).toBe(true);
  });

  it("selects every repo of the active tab at once", () => {
    renderDialog({ result: output({ repos: [repo(), repo({ fullName: "acme/other" })] }) });
    paste("text");
    fireEvent.click(screen.getByTestId("article-scout-select-all"));
    expect(screen.getByTestId("article-scout-add-repos").textContent).toBe("Add selected repos (2)");
  });

  it("deselects everything again", () => {
    renderDialog({ result: output({ repos: [repo(), repo({ fullName: "acme/other" })] }) });
    paste("text");
    fireEvent.click(screen.getByTestId("article-scout-select-all"));
    fireEvent.click(screen.getByTestId("article-scout-deselect-all"));
    expect(isDisabled("article-scout-add-repos")).toBe(true);
  });

  it("selects curators from the curators tab", () => {
    renderDialog();
    paste("text");
    fireEvent.click(screen.getByTestId("article-scout-tab-curators"));
    fireEvent.click(screen.getByTestId("article-scout-select-all"));
    expect(screen.getByTestId("article-scout-follow-curators").textContent).toBe(
      "Follow selected curators (1)",
    );
  });

  it("drops the previous selection when the text changes", () => {
    renderDialog();
    paste("first");
    fireEvent.click(screen.getByTestId("article-scout-repo-checkbox-acme/widget"));
    expect(isDisabled("article-scout-add-repos")).toBe(false);
    paste("second");
    expect(isDisabled("article-scout-add-repos")).toBe(true);
  });
});

describe("ArticleScoutDialog — tabs and keyboard", () => {
  it("switches tabs on click", () => {
    renderDialog();
    paste("text");
    expect(screen.getByTestId("article-scout-tab-repos").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByTestId("article-scout-tab-curators"));
    expect(screen.getByTestId("article-scout-tab-curators").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("article-scout-tab-repos").getAttribute("aria-selected")).toBe("false");
  });

  it("moves to the curators tab with ArrowRight", () => {
    renderDialog();
    paste("text");
    fireEvent.keyDown(screen.getByTestId("article-scout-tab-repos"), { key: "ArrowRight" });
    expect(screen.getByTestId("article-scout-tab-curators").getAttribute("aria-selected")).toBe("true");
  });

  it("moves back to the repos tab with ArrowLeft", () => {
    renderDialog();
    paste("text");
    fireEvent.click(screen.getByTestId("article-scout-tab-curators"));
    fireEvent.keyDown(screen.getByTestId("article-scout-tab-curators"), { key: "ArrowLeft" });
    expect(screen.getByTestId("article-scout-tab-repos").getAttribute("aria-selected")).toBe("true");
  });

  it("keeps only the selected tab reachable by keyboard", () => {
    renderDialog();
    paste("text");
    expect(screen.getByTestId("article-scout-tab-repos").getAttribute("tabindex")).toBe("0");
    expect(screen.getByTestId("article-scout-tab-curators").getAttribute("tabindex")).toBe("-1");
  });

  it("closes on Escape", () => {
    const { onClose } = renderDialog();
    paste("text");
    fireEvent.keyDown(screen.getByTestId("article-scout-dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on the close button", () => {
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByTestId("article-scout-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes when the backdrop is clicked", () => {
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByTestId("article-scout-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not close when the panel itself is clicked", () => {
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByTestId("article-scout-dialog"));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("ArticleScoutDialog — submitting", () => {
  it("adds the selected repos", () => {
    const { onAddRepos } = renderDialog();
    paste("text");
    fireEvent.click(screen.getByTestId("article-scout-repo-checkbox-acme/widget"));
    fireEvent.click(screen.getByTestId("article-scout-add-repos"));
    expect(onAddRepos).toHaveBeenCalledTimes(1);
    expect(onAddRepos).toHaveBeenCalledWith(["acme/widget"]);
  });

  it("follows the selected curators", () => {
    const { onFollowCurators } = renderDialog();
    paste("text");
    fireEvent.click(screen.getByTestId("article-scout-tab-curators"));
    fireEvent.click(screen.getByTestId("article-scout-curator-checkbox-taylor"));
    fireEvent.click(screen.getByTestId("article-scout-follow-curators"));
    expect(onFollowCurators).toHaveBeenCalledTimes(1);
    expect(onFollowCurators).toHaveBeenCalledWith(["taylor"]);
  });

  it("disables the add action when no callback is wired", () => {
    renderDialog({ withAdd: false });
    paste("text");
    fireEvent.click(screen.getByTestId("article-scout-repo-checkbox-acme/widget"));
    expect(isDisabled("article-scout-add-repos")).toBe(true);
  });

  it("disables the follow action when no callback is wired", () => {
    renderDialog({ withFollow: false });
    paste("text");
    fireEvent.click(screen.getByTestId("article-scout-tab-curators"));
    fireEvent.click(screen.getByTestId("article-scout-curator-checkbox-taylor"));
    expect(isDisabled("article-scout-follow-curators")).toBe(true);
  });

  it("never submits an empty selection", () => {
    const { onAddRepos, onFollowCurators } = renderDialog();
    paste("text");
    fireEvent.click(screen.getByTestId("article-scout-add-repos"));
    fireEvent.click(screen.getByTestId("article-scout-follow-curators"));
    expect(onAddRepos).not.toHaveBeenCalled();
    expect(onFollowCurators).not.toHaveBeenCalled();
  });

  it("submits only once while the first submit is still pending", async () => {
    const pending: { release: (() => void) | null } = { release: null };
    const onAddRepos = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          pending.release = resolve;
        }),
    );
    render(
      <ArticleScoutDialog
        open
        locale="en"
        onExtract={() => output()}
        onAddRepos={onAddRepos}
        onClose={() => undefined}
      />,
    );
    paste("text");
    fireEvent.click(screen.getByTestId("article-scout-repo-checkbox-acme/widget"));
    fireEvent.click(screen.getByTestId("article-scout-add-repos"));
    fireEvent.click(screen.getByTestId("article-scout-add-repos"));
    expect(onAddRepos).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.release?.();
    });
  });
});

describe("ArticleScoutDialog — reset, accessibility and locales", () => {
  it("resets the textarea and the results with the clear button", () => {
    renderDialog();
    paste("text");
    fireEvent.click(screen.getByTestId("article-scout-repo-checkbox-acme/widget"));
    fireEvent.click(screen.getByTestId("article-scout-clear"));
    expect((screen.getByTestId("article-scout-input") as HTMLTextAreaElement).value).toBe("");
    expect(screen.queryByTestId("article-scout-repo-acme/widget")).toBeNull();
    expect(isDisabled("article-scout-add-repos")).toBe(true);
  });

  it("gives every button an explicit type", () => {
    renderDialog();
    paste("text");
    const buttons = Array.from(document.querySelectorAll("button"));
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.getAttribute("type")).toBe("button");
    }
  });

  it("keeps the accessible name of each control inside its visible label", () => {
    renderDialog({ result: output({ repos: [repo({ fullName: "acme/widget" })] }) });
    paste("text");
    const link = screen.getByTestId("article-scout-repo-link-acme/widget");
    const visible = link.textContent ?? "";
    expect(visible.length).toBeGreaterThan(0);
    expect(link.getAttribute("aria-label") ?? "").toContain(visible);
    const addButton = screen.getByTestId("article-scout-add-repos");
    expect(addButton.textContent ?? "").toContain("Add selected repos");
  });

  it("names every checkbox with the item it toggles", () => {
    renderDialog();
    paste("text");
    expect(
      screen.getByTestId("article-scout-repo-checkbox-acme/widget").getAttribute("aria-label"),
    ).toContain("acme/widget");
    expect(
      screen.getByTestId("article-scout-curator-checkbox-taylor").getAttribute("aria-label"),
    ).toContain("taylor");
  });

  it("keeps the long names readable through a title attribute", () => {
    renderDialog();
    paste("text");
    expect(screen.getByTestId("article-scout-repo-link-acme/widget").getAttribute("title")).toBe(
      "acme/widget",
    );
    expect(screen.getByTestId("article-scout-curator-link-taylor").getAttribute("title")).toBe("taylor");
  });

  it("lays the panel out without horizontal overflow on a 390px phone", () => {
    renderDialog();
    const panel = screen.getByTestId("article-scout-dialog");
    expect(panel.className).toContain("w-full");
    expect(panel.className).toContain("min-w-0");
    expect(panel.className).toContain("overflow-hidden");
    const textarea = screen.getByTestId("article-scout-input");
    expect(textarea.className).toContain("max-w-full");
  });

  it("speaks Traditional Chinese by default in the given locale", () => {
    renderDialog({ locale: "zh-TW" });
    expect(screen.getByTestId("article-scout-dialog").textContent).toContain("文章偵察");
  });

  it("speaks Simplified Chinese", () => {
    renderDialog({ locale: "zh-CN" });
    expect(screen.getByTestId("article-scout-dialog").textContent).toContain("文章侦察");
  });

  it("speaks English", () => {
    renderDialog({ locale: "en" });
    expect(screen.getByTestId("article-scout-dialog").textContent).toContain("Article Scout");
  });

  it("speaks Japanese", () => {
    renderDialog({ locale: "ja" });
    expect(screen.getByTestId("article-scout-dialog").textContent).toContain("記事スカウト");
  });

  it("speaks Korean", () => {
    renderDialog({ locale: "ko" });
    expect(screen.getByTestId("article-scout-dialog").textContent).toContain("아티클 스카우트");
  });

  it("falls back to English for an unknown locale", () => {
    renderDialog({ locale: "fr-FR" });
    expect(screen.getByTestId("article-scout-dialog").textContent).toContain("Article Scout");
  });

  it("resolves a regional variant of a known locale", () => {
    renderDialog({ locale: "ja-JP" });
    expect(screen.getByTestId("article-scout-dialog").textContent).toContain("記事スカウト");
  });
});
