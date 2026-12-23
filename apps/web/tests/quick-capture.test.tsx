import { describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  parseGitHubRepoBatch,
  parseGitHubRepoInput,
  QUICK_CAPTURE_MAX_ITEMS,
} from "../src/lib/repoUrlParser";
import {
  INITIAL_QUICK_CAPTURE_STATE,
  QUICK_CAPTURE_LOCALES,
  QUICK_CAPTURE_MAX_NOTE_LENGTH,
  QUICK_CAPTURE_MAX_TAGS,
  QUICK_CAPTURE_STRINGS,
  QuickCaptureDialog,
  QuickCaptureRejectionList,
  QuickCaptureRepoChips,
  buildQuickCaptureSubmission,
  handleQuickCaptureKeyDown,
  isQuickCaptureSubmitShortcut,
  normalizeExistingFullNames,
  quickCaptureReducer,
  resolveQuickCaptureLocale,
  sanitizeQuickCaptureNote,
  sanitizeQuickCaptureTags,
  selectQuickCapturePreview,
  type QuickCaptureFormState,
} from "../src/components/QuickCaptureDialog";

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

function renderDialog(props: Partial<ComponentProps<typeof QuickCaptureDialog>> = {}) {
  return renderToStaticMarkup(
    <QuickCaptureDialog
      open
      locale="en"
      onClose={() => {}}
      onSubmit={() => {}}
      {...props}
    />,
  );
}

function stateWith(overrides: Partial<QuickCaptureFormState> = {}): QuickCaptureFormState {
  return { ...INITIAL_QUICK_CAPTURE_STATE, ...overrides };
}

/* -------------------------------------------------------------------------- */
/* Parser — happy paths                                                        */
/* -------------------------------------------------------------------------- */

describe("repoUrlParser — accepted formats", () => {
  it("parses a bare owner/repo input", () => {
    const repo = parseGitHubRepoInput("vercel/next.js");
    expect(repo).not.toBeNull();
    expect(repo?.owner).toBe("vercel");
    expect(repo?.repo).toBe("next.js");
    expect(repo?.fullName).toBe("vercel/next.js");
    expect(repo?.normalizedUrl).toBe("https://github.com/vercel/next.js");
    expect(repo?.sourceInput).toBe("vercel/next.js");
  });

  it("parses https, http and www.github.com URLs", () => {
    expect(parseGitHubRepoInput("https://github.com/sveltejs/svelte")?.fullName).toBe(
      "sveltejs/svelte",
    );
    expect(parseGitHubRepoInput("http://github.com/sveltejs/svelte")?.fullName).toBe(
      "sveltejs/svelte",
    );
    expect(parseGitHubRepoInput("https://www.github.com/sveltejs/svelte")?.fullName).toBe(
      "sveltejs/svelte",
    );
  });

  it("strips a trailing .git suffix", () => {
    expect(parseGitHubRepoInput("https://github.com/owner/repo.git")?.repo).toBe("repo");
    expect(parseGitHubRepoInput("git@github.com:owner/repo.git")?.repo).toBe("repo");
  });

  it("ignores trailing slashes and deep sub paths", () => {
    expect(parseGitHubRepoInput("https://github.com/owner/repo/")?.fullName).toBe(
      "owner/repo",
    );
    expect(parseGitHubRepoInput("https://github.com/owner/repo/tree/main/src")?.fullName).toBe(
      "owner/repo",
    );
    expect(
      parseGitHubRepoInput("https://github.com/owner/repo/blob/main/README.md")?.fullName,
    ).toBe("owner/repo");
    expect(parseGitHubRepoInput("https://github.com/owner/repo/issues/12")?.fullName).toBe(
      "owner/repo",
    );
    expect(parseGitHubRepoInput("https://github.com/owner/repo/releases")?.fullName).toBe(
      "owner/repo",
    );
    expect(parseGitHubRepoInput("https://github.com/owner/repo/pull/5")?.fullName).toBe(
      "owner/repo",
    );
  });

  it("ignores query strings and hashes", () => {
    expect(
      parseGitHubRepoInput("https://github.com/owner/repo?tab=readme-ov-file")?.fullName,
    ).toBe("owner/repo");
    expect(parseGitHubRepoInput("https://github.com/owner/repo#installation")?.fullName).toBe(
      "owner/repo",
    );
  });

  it("parses scp-like SSH remotes", () => {
    expect(parseGitHubRepoInput("git@github.com:owner/repo")?.fullName).toBe("owner/repo");
    expect(parseGitHubRepoInput("git@github.com:owner/repo.git")?.normalizedUrl).toBe(
      "https://github.com/owner/repo",
    );
  });

  it("parses Markdown links and keeps the original source input", () => {
    const repo = parseGitHubRepoInput("[Next.js](https://github.com/vercel/next.js)");
    expect(repo?.fullName).toBe("vercel/next.js");
    expect(repo?.sourceInput).toBe("[Next.js](https://github.com/vercel/next.js)");
  });

  it("parses a multi-line batch and keeps order", () => {
    const { valid, rejected } = parseGitHubRepoBatch(
      ["https://github.com/vercel/next.js", "sveltejs/svelte", "owner/repo.git"].join("\n"),
    );
    expect(rejected).toEqual([]);
    expect(valid.map((item) => item.fullName)).toEqual([
      "vercel/next.js",
      "sveltejs/svelte",
      "owner/repo",
    ]);
  });

  it("de-duplicates case-insensitively inside a batch", () => {
    const { valid, rejected } = parseGitHubRepoBatch(
      ["owner/Repo", "owner/repo", "OWNER/REPO"].join("\n"),
    );
    expect(valid).toHaveLength(1);
    expect(valid[0]?.fullName).toBe("owner/Repo");
    expect(rejected).toEqual([
      { input: "owner/repo", reason: "duplicate" },
      { input: "OWNER/REPO", reason: "duplicate" },
    ]);
  });

  it("ignores blank lines while parsing a batch", () => {
    const { valid, rejected } = parseGitHubRepoBatch("owner/one\n\n   \nowner/two\n");
    expect(valid.map((item) => item.fullName)).toEqual(["owner/one", "owner/two"]);
    expect(rejected).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* Parser — security and rejections                                            */
/* -------------------------------------------------------------------------- */

describe("repoUrlParser — security", () => {
  it("rejects unsafe schemes", () => {
    for (const input of [
      "javascript:alert(1)",
      "javascript:alert(1)//github.com/owner/repo",
      "data:text/html;base64,PHNjcmlwdD4=",
      "file:///C:/Windows/System32/config",
      "ftp://github.com/owner/repo",
      "ssh://git@github.com/owner/repo",
    ]) {
      expect(parseGitHubRepoInput(input)).toBeNull();
    }
    const { rejected } = parseGitHubRepoBatch(
      ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd"].join("\n"),
    );
    expect(rejected.map((item) => item.reason)).toEqual([
      "unsafe_scheme",
      "unsafe_scheme",
      "unsafe_scheme",
    ]);
  });

  it("rejects look-alike hosts and non-github hosts", () => {
    for (const input of [
      "https://github.com.evil.com/owner/repo",
      "https://evilgithub.com/owner/repo",
      "https://gitlab.com/owner/repo",
      "https://127.0.0.1/owner/repo",
      "https://localhost/owner/repo",
      "https://api.github.com/owner/repo",
    ]) {
      expect(parseGitHubRepoInput(input)).toBeNull();
    }
    const { rejected } = parseGitHubRepoBatch(
      ["https://github.com.evil.com/owner/repo", "https://127.0.0.1/owner/repo"].join("\n"),
    );
    expect(rejected.map((item) => item.reason)).toEqual(["invalid_host", "invalid_host"]);
  });

  it("rejects URLs carrying credentials or an explicit port", () => {
    expect(parseGitHubRepoInput("https://evil.com@github.com/owner/repo")).toBeNull();
    expect(parseGitHubRepoInput("https://github.com:8443/owner/repo")).toBeNull();
  });

  it("rejects reserved GitHub routes used as an owner", () => {
    for (const input of [
      "https://github.com/settings/profile",
      "https://github.com/orgs/acme",
      "https://github.com/topics/rust",
      "https://github.com/trending",
      "https://github.com/explore",
      "https://github.com/notifications",
      "https://github.com/marketplace",
      "https://github.com/sponsors",
      "https://github.com/login",
      "https://github.com/signup",
      "https://github.com/new",
      "https://github.com/features",
      "https://github.com/pricing",
      "https://github.com/about",
      "https://github.com/security",
    ]) {
      expect(parseGitHubRepoInput(input)).toBeNull();
    }
  });

  it("rejects path traversal and malformed owner/repo names", () => {
    for (const input of [
      "owner/../etc",
      "owner/..",
      "../owner/repo",
      "owner/repo/../../evil",
      "own--er/repo",
      "-owner/repo",
      "owner-/repo",
      "owner name/repo",
      "owner/repo name",
      "owner",
      "owner/repo/extra/segments",
      "owner/.git",
    ]) {
      expect(parseGitHubRepoInput(input)).toBeNull();
    }
  });

  it("reports an empty rejection for a blank batch", () => {
    const { valid, rejected } = parseGitHubRepoBatch("   \n  ");
    expect(valid).toEqual([]);
    expect(rejected).toEqual([{ input: "", reason: "empty" }]);
  });

  it("truncates a batch past the item limit", () => {
    const lines = Array.from({ length: 13 }, (_, index) => `owner/repo-${index}`);
    const { valid, rejected } = parseGitHubRepoBatch(lines.join("\n"));
    expect(valid).toHaveLength(QUICK_CAPTURE_MAX_ITEMS);
    expect(rejected).toHaveLength(3);
    expect(rejected.every((item) => item.reason === "limit_exceeded")).toBe(true);
  });

  it("honours a custom maxItems limit", () => {
    const { valid, rejected } = parseGitHubRepoBatch("a/one\na/two\na/three", 2);
    expect(valid).toHaveLength(2);
    expect(rejected).toEqual([{ input: "a/three", reason: "limit_exceeded" }]);
  });
});

/* -------------------------------------------------------------------------- */
/* Dialog — rendering                                                          */
/* -------------------------------------------------------------------------- */

describe("QuickCaptureDialog — rendering", () => {
  it("renders nothing when closed", () => {
    const markup = renderDialog({ open: false });
    expect(markup).toBe("");
    expect(markup).not.toContain('role="dialog"');
  });

  it("renders an accessible modal dialog when open", () => {
    const markup = renderDialog();
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('aria-modal="true"');
    expect(markup).toContain("Quick capture GitHub repos");
    expect(markup).toContain('aria-label="Close quick capture"');
  });

  it("labels every interactive control", () => {
    const markup = renderDialog();
    expect(markup).toContain('<label for="quick-capture-input"');
    expect(markup).toContain('id="quick-capture-input"');
    expect(markup).toContain('for="quick-capture-tags"');
    expect(markup).toContain('for="quick-capture-note"');
    expect(markup).toContain('type="radio"');
    expect(markup).toContain('type="submit"');
    expect(markup).toContain('type="button"');
  });

  it("disables the submit button while no valid repository is pasted", () => {
    const markup = renderDialog();
    const submit = markup.slice(markup.indexOf('type="submit"'));
    expect(submit.slice(0, 60)).toContain("disabled");
    expect(markup).toContain("Nothing pasted yet.");
  });

  it("shows the server error message in an alert region", () => {
    const markup = renderDialog({ errorMessage: "GitHub returned 502" });
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("GitHub returned 502");
    expect(markup).toContain("Capture failed");
  });

  it("disables the submit button and shows progress while submitting", () => {
    const markup = renderDialog({ isSubmitting: true });
    expect(markup).toContain("Capturing…");
    const submit = markup.slice(markup.indexOf('type="submit"'));
    expect(submit.slice(0, 60)).toContain("disabled");
  });

  it("switches copy across the five supported locales", () => {
    const zhTw = renderDialog({ locale: "zh-TW" });
    const zhCn = renderDialog({ locale: "zh-CN" });
    const ja = renderDialog({ locale: "ja" });
    const ko = renderDialog({ locale: "ko" });
    expect(zhTw).toContain("快速收錄 GitHub 專案");
    expect(zhCn).toContain("快速收录 GitHub 项目");
    expect(ja).toContain("GitHub リポジトリをクイック追加");
    expect(ko).toContain("GitHub 저장소 빠른 추가");
  });

  it("falls back to English for an unknown locale", () => {
    expect(resolveQuickCaptureLocale("fr-FR")).toBe("en");
    expect(resolveQuickCaptureLocale(undefined)).toBe("en");
    expect(resolveQuickCaptureLocale("")).toBe("en");
    expect(renderDialog({ locale: "fr-FR" })).toContain("Quick capture GitHub repos");
  });

  it("resolves every supported locale to a complete string table", () => {
    const expected = Object.keys(QUICK_CAPTURE_STRINGS["en"]).sort();
    for (const locale of QUICK_CAPTURE_LOCALES) {
      expect(Object.keys(QUICK_CAPTURE_STRINGS[locale]).sort()).toEqual(expected);
      for (const value of Object.values(QUICK_CAPTURE_STRINGS[locale])) {
        expect(value.length).toBeGreaterThan(0);
      }
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Dialog — preview, chips and rejections                                      */
/* -------------------------------------------------------------------------- */

describe("QuickCaptureDialog — live preview", () => {
  it("previews every pasted repository", () => {
    const preview = selectQuickCapturePreview(
      stateWith({ text: "https://github.com/vercel/next.js\nsveltejs/svelte" }),
    );
    expect(preview.valid.map((item) => item.fullName)).toEqual([
      "vercel/next.js",
      "sveltejs/svelte",
    ]);
    expect(preview.newRepos).toHaveLength(2);
    expect(preview.canSubmit).toBe(true);
  });

  it("marks already captured repositories and keeps them out of the submission", () => {
    const preview = selectQuickCapturePreview(
      stateWith({ text: "vercel/next.js\nsveltejs/svelte" }),
      new Set(["vercel/next.js"]),
    );
    expect(preview.capturedRepos.map((item) => item.fullName)).toEqual(["vercel/next.js"]);
    expect(preview.newRepos.map((item) => item.fullName)).toEqual(["sveltejs/svelte"]);
    expect(preview.canSubmit).toBe(true);
  });

  it("cannot submit when every parsed repository is already captured", () => {
    const preview = selectQuickCapturePreview(
      stateWith({ text: "vercel/next.js" }),
      ["Vercel/Next.js"],
    );
    expect(preview.newRepos).toHaveLength(0);
    expect(preview.canSubmit).toBe(false);
  });

  it("cannot submit when nothing valid was pasted", () => {
    const preview = selectQuickCapturePreview(
      stateWith({ text: "javascript:alert(1)\nhttps://github.com.evil.com/a/b" }),
    );
    expect(preview.valid).toHaveLength(0);
    expect(preview.rejected).toHaveLength(2);
    expect(preview.canSubmit).toBe(false);
  });

  it("renders a chip per repository and a captured badge for known ones", () => {
    const markup = renderToStaticMarkup(
      <QuickCaptureRepoChips
        repos={[
          {
            fullName: "vercel/next.js",
            owner: "vercel",
            repo: "next.js",
            normalizedUrl: "https://github.com/vercel/next.js",
            sourceInput: "vercel/next.js",
          },
          {
            fullName: "sveltejs/svelte",
            owner: "sveltejs",
            repo: "svelte",
            normalizedUrl: "https://github.com/sveltejs/svelte",
            sourceInput: "sveltejs/svelte",
          },
        ]}
        existingFullNames={new Set(["vercel/next.js"])}
        locale="en"
      />,
    );
    expect(markup).toContain("vercel/next.js");
    expect(markup).toContain("sveltejs/svelte");
    expect(markup).toContain("Captured");
    expect(markup).toContain('href="https://github.com/vercel/next.js"');
  });

  it("renders a readable message for every rejection reason", () => {
    const markup = renderToStaticMarkup(
      <QuickCaptureRejectionList
        rejected={[
          { input: "javascript:alert(1)", reason: "unsafe_scheme" },
          { input: "https://github.com.evil.com/a/b", reason: "invalid_host" },
          { input: "owner/repo", reason: "duplicate" },
          { input: "owner/other", reason: "limit_exceeded" },
          { input: "settings/profile", reason: "invalid_format" },
          { input: "", reason: "empty" },
        ]}
        locale="en"
      />,
    );
    expect(markup).toContain("Unsafe link");
    expect(markup).toContain("Not a github.com URL");
    expect(markup).toContain("Duplicate entry");
    expect(markup).toContain(`Exceeds the ${QUICK_CAPTURE_MAX_ITEMS} item limit`);
    expect(markup).toContain("Invalid format");
    expect(markup).toContain("Empty entry");
  });
});

/* -------------------------------------------------------------------------- */
/* Dialog — form state, sanitising and submission                              */
/* -------------------------------------------------------------------------- */

describe("QuickCaptureDialog — form behaviour", () => {
  it("reduces user input into form state", () => {
    let state = quickCaptureReducer(INITIAL_QUICK_CAPTURE_STATE, {
      type: "setText",
      value: "owner/repo",
    });
    state = quickCaptureReducer(state, { type: "setDestination", value: "explore" });
    state = quickCaptureReducer(state, { type: "setTags", value: " ai , agent " });
    state = quickCaptureReducer(state, { type: "setNote", value: "why not" });
    expect(state).toEqual({
      text: "owner/repo",
      destination: "explore",
      tags: " ai , agent ",
      note: "why not",
    });
    expect(quickCaptureReducer(state, { type: "reset" })).toEqual(INITIAL_QUICK_CAPTURE_STATE);
  });

  it("trims, de-duplicates and caps tags", () => {
    expect(sanitizeQuickCaptureTags(" ai , agent ,, ai ")).toEqual(["ai", "agent"]);
    expect(sanitizeQuickCaptureTags("")).toEqual([]);
    const many = Array.from({ length: 12 }, (_, index) => `tag-${index}`).join(", ");
    expect(sanitizeQuickCaptureTags(many)).toHaveLength(QUICK_CAPTURE_MAX_TAGS);
  });

  it("trims and caps the private note", () => {
    expect(sanitizeQuickCaptureNote("  hello  ")).toBe("hello");
    expect(sanitizeQuickCaptureNote("x".repeat(900))).toHaveLength(
      QUICK_CAPTURE_MAX_NOTE_LENGTH,
    );
  });

  it("builds a clean submission payload", () => {
    const submission = buildQuickCaptureSubmission(
      stateWith({
        text: "vercel/next.js\nsveltejs/svelte",
        destination: "explore",
        tags: " ai , agent , ai ",
        note: "  worth watching  ",
      }),
    );
    expect(submission).not.toBeNull();
    expect(submission?.repos.map((item) => item.fullName)).toEqual([
      "vercel/next.js",
      "sveltejs/svelte",
    ]);
    expect(submission?.destination).toBe("explore");
    expect(submission?.tags).toEqual(["ai", "agent"]);
    expect(submission?.note).toBe("worth watching");
  });

  it("excludes already captured repositories from the submission", () => {
    const submission = buildQuickCaptureSubmission(
      stateWith({ text: "vercel/next.js\nsveltejs/svelte" }),
      new Set(["vercel/next.js"]),
    );
    expect(submission?.repos.map((item) => item.fullName)).toEqual(["sveltejs/svelte"]);
  });

  it("returns no submission when there is nothing new to capture", () => {
    expect(buildQuickCaptureSubmission(stateWith({ text: "" }))).toBeNull();
    expect(
      buildQuickCaptureSubmission(stateWith({ text: "vercel/next.js" }), ["vercel/next.js"]),
    ).toBeNull();
  });

  it("normalises the existing full name collection", () => {
    const fromSet = normalizeExistingFullNames(new Set([" Owner/Repo "]));
    const fromArray = normalizeExistingFullNames(["Owner/Repo"]);
    expect(fromSet.has("owner/repo")).toBe(true);
    expect(fromArray.has("owner/repo")).toBe(true);
    expect(normalizeExistingFullNames(undefined).size).toBe(0);
  });
});

/* -------------------------------------------------------------------------- */
/* Dialog — keyboard shortcuts                                                 */
/* -------------------------------------------------------------------------- */

describe("QuickCaptureDialog — keyboard", () => {
  it("closes on Escape", () => {
    const onClose = vi.fn();
    const onSubmit = vi.fn();
    const handled = handleQuickCaptureKeyDown(
      { key: "Escape", preventDefault: () => {} },
      { canSubmit: true, isSubmitting: false, onClose, onSubmit },
    );
    expect(handled).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("submits on Ctrl+Enter and on Cmd+Enter", () => {
    const onSubmit = vi.fn();
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
      const handled = handleQuickCaptureKeyDown(
        { key: "Enter", ...modifier, preventDefault: () => {} },
        { canSubmit: true, isSubmitting: false, onClose: () => {}, onSubmit },
      );
      expect(handled).toBe(true);
    }
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("does not submit when there is no new repository or a submit is running", () => {
    const onSubmit = vi.fn();
    const withoutRepos = handleQuickCaptureKeyDown(
      { key: "Enter", ctrlKey: true, preventDefault: () => {} },
      { canSubmit: false, isSubmitting: false, onClose: () => {}, onSubmit },
    );
    const whileSubmitting = handleQuickCaptureKeyDown(
      { key: "Enter", ctrlKey: true, preventDefault: () => {} },
      { canSubmit: true, isSubmitting: true, onClose: () => {}, onSubmit },
    );
    expect(withoutRepos).toBe(false);
    expect(whileSubmitting).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("ignores unrelated keys", () => {
    expect(isQuickCaptureSubmitShortcut({ key: "Enter" })).toBe(false);
    expect(isQuickCaptureSubmitShortcut({ key: "a", ctrlKey: true })).toBe(false);
    expect(
      handleQuickCaptureKeyDown(
        { key: "a" },
        { canSubmit: true, isSubmitting: false, onClose: () => {}, onSubmit: () => {} },
      ),
    ).toBe(false);
  });
});