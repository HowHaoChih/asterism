// @vitest-environment happy-dom
/** Settings: the health index, and account cards that fold only when nothing needs attention. */
import { useState } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { ensureLocaleLoaded, t } from "../src/i18n";
import { resetDraftCache, writeCachedDraft } from "../src/views/settings/drafts";
import { SettingsView, type SettingsViewProps } from "../src/views/SettingsView";

const LOCALES: SupportedLocale[] = ["en", "zh-TW", "zh-CN", "ja", "ko"];
const GITHUB = "settings-github-form";
const AI = "settings-llm-form";

beforeAll(async () => {
  await Promise.all(LOCALES.map(ensureLocaleLoaded));
});
beforeEach(resetDraftCache);
afterEach(cleanup);

/** A small stand-in for the store, so commits flow back through props. */
function Harness(props: Partial<SettingsViewProps>) {
  const [state, setState] = useState(() => {
    const demo = createDemoState();
    return { ...demo, config: { ...demo.config, mode: "live" as const, me: "octocat" } };
  });
  const [githubToken, setGithubToken] = useState(props.githubToken ?? "github_pat_x");
  const [llmApiKey, setLlmApiKey] = useState(props.llmApiKey ?? "sk-x");
  return (
    <SettingsView
      state={state}
      locale="en"
      llmEnabled={Boolean(llmApiKey)}
      llmUsingLocalEnv={false}
      localBridge={{
        checked: true,
        available: false,
        detectedEnvVars: [],
        ollamaModels: [],
        hasGithubToken: false,
        followConfig: null,
      }}
      onSetUiLanguage={() => {}}
      onUpdateConfig={(update) =>
        setState((s) => ({ ...s, config: update(s.config) }) as typeof s)
      }
      onVerifyGitHub={async () => ({ login: "octocat", remaining: 4999, limit: 5000 })}
      onTestLlm={async () => ({ ok: true, message: "fine" })}
      onSync={() => {}}
      recoveryBackups={[]}
      onExportRecoveryBackup={() => {}}
      onDiscardRecoveryBackup={() => {}}
      onImportJson={() => {}}
      onApplyLocalFollowConfig={() => {}}
      onApplyLocalLlmProfile={() => {}}
      onRefreshLocalBridge={async () => {}}
      onResetDemo={() => {}}
      onNotify={() => {}}
      {...props}
      githubToken={githubToken}
      llmApiKey={llmApiKey}
      onSetGithubToken={async (v) => setGithubToken(v)}
      onSetLlmApiKey={async (v) => setLlmApiKey(v)}
    />
  );
}

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const folded = (id: string) => byId(id).hasAttribute("hidden");
const dot = (view: ReturnType<typeof render>, id: string) =>
  view.getByTestId(`settings-nav-${id}`).querySelector("[data-health]")?.getAttribute("data-health");

async function click(el: HTMLElement) {
  await act(async () => {
    fireEvent.click(el);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

describe("connected sections fold into one row", () => {
  it("starts folded, stays searchable, and opens from the keyboard-reachable button", async () => {
    const view = render(<Harness />);
    expect(byId(GITHUB).getAttribute("hidden")).toBe("until-found");
    expect(folded(AI)).toBe(true);
    const summary = view.getByTestId(`${GITHUB}-summary`);
    expect(summary.textContent).toContain("@octocat");
    expect(summary.textContent).toContain(t("en", "settings.github.viaPat"));
    expect(view.getByTestId("llm-source-badge").textContent).toBe(
      t("en", "settings.ai.statusManual"),
    );

    const toggle = view.getByTestId(`${GITHUB}-toggle`);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBe(GITHUB);
    await click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(folded(GITHUB)).toBe(false);
    await click(toggle);
    expect(folded(GITHUB)).toBe(true);
  });

  it("opens when find-in-page hits a folded field", () => {
    render(<Harness />);
    act(() => void byId(AI).dispatchEvent(new Event("beforematch")));
    expect(folded(AI)).toBe(false);
  });

  it("stays open without a credential", () => {
    const view = render(<Harness githubToken="" llmApiKey="" />);
    expect(folded(GITHUB)).toBe(false);
    expect(folded(AI)).toBe(false);
    expect(view.queryByTestId(`${GITHUB}-summary`)).toBeNull();
  });

  it("opens on a restored draft and cannot be folded over it", () => {
    writeCachedDraft("settings.github.token", "half-typed");
    writeCachedDraft("settings.llm.manualKey", "half-typed");
    const view = render(<Harness />);
    for (const id of [GITHUB, AI]) {
      expect(folded(id)).toBe(false);
      expect(view.queryByTestId(`${id}-toggle`)).toBeNull();
      expect(view.getByTestId(`${id}-summary`).textContent).toContain(
        t("en", "settings.fold.unsaved"),
      );
    }
  });

  it("does not treat a leading @ as an unsaved change", async () => {
    const view = render(<Harness />);
    await click(view.getByTestId(`${GITHUB}-toggle`));
    fireEvent.change(view.getByTestId("github-login-input"), { target: { value: "@octocat" } });
    expect(view.getByTestId(`${GITHUB}-toggle`)).toBeTruthy();
  });

  it("keeps a failed check in view and turns the dots red", async () => {
    const view = render(
      <Harness
        onVerifyGitHub={async () => {
          throw new Error("bad token");
        }}
        onTestLlm={async () => ({ ok: false, message: "401 from provider" })}
      />,
    );
    await click(view.getByTestId(`${GITHUB}-toggle`));
    await click(view.getByRole("button", { name: t("en", "settings.github.verify") }));
    await click(view.getByTestId(`${AI}-toggle`));
    await click(view.getByTestId("llm-verify"));
    expect(view.getByTestId("llm-key-row").textContent).toContain("401 from provider");
    for (const id of [GITHUB, AI]) {
      expect(folded(id)).toBe(false);
      expect(view.queryByTestId(`${id}-toggle`)).toBeNull();
    }
    expect(dot(view, "github")).toBe("error");
    expect(dot(view, "ai")).toBe("error");
  });

  it("does not move the form when a blur completes the setup, only after the check", async () => {
    const view = render(<Harness githubToken="" />);
    const token = byId<HTMLInputElement>("settings-github-pat");
    act(() => token.focus());
    fireEvent.change(token, { target: { value: "github_pat_new" } });
    await act(async () => token.blur());
    expect(dot(view, "github")).toBe("ok");
    expect(folded(GITHUB)).toBe(false);
    expect(view.queryByTestId(`${GITHUB}-summary`)).toBeNull();

    await click(view.getByRole("button", { name: t("en", "settings.github.verify") }));
    expect(view.getByTestId(`${GITHUB}-summary`).textContent).toContain("4,999");
    expect(folded(GITHUB)).toBe(false);
  });

  it("shows failed queued writes even while folded", () => {
    const view = render(<Harness pendingSyncCount={{ pending: 0, deadLetter: 1, total: 1 }} />);
    expect(folded(GITHUB)).toBe(true);
    expect(view.getByTestId("github-sync-queue-status").closest("[hidden]")).toBeNull();
    expect(dot(view, "github")).toBe("error");
  });
});

describe("AI fields", () => {
  it("keeps protocol, model id and key source in the advanced panel", () => {
    render(<Harness llmApiKey="" />);
    const advanced = (id: string) => Boolean(byId(id).closest("details"));
    expect(advanced("settings-llm-protocol")).toBe(true);
    expect(advanced("settings-llm-model")).toBe(true);
    expect(advanced("settings-llm-preset")).toBe(false);
    expect(advanced("settings-llm-recommended")).toBe(false);
    expect(advanced("settings-llm-manual-key")).toBe(false);
  });

  it("opens the panel and focuses the model id for a custom model", () => {
    const view = render(<Harness llmApiKey="" />);
    fireEvent.change(byId("settings-llm-recommended"), { target: { value: "__custom__" } });
    expect((view.getByTestId("llm-advanced") as HTMLDetailsElement).open).toBe(true);
    expect(document.activeElement?.id).toBe("settings-llm-model");
  });

  it("verifies with the key that was just typed", async () => {
    const view = render(<Harness llmApiKey="" onTestLlm={vi.fn(async () => ({ ok: true, message: "fine" }))} />);
    fireEvent.change(byId("settings-llm-manual-key"), { target: { value: "sk-new" } });
    await click(view.getByTestId("llm-verify"));
    expect(dot(view, "ai")).toBe("ok");
    expect(view.getByTestId(`${AI}-toggle`)).toBeTruthy();
  });
});

describe("health index", () => {
  it.each(LOCALES)("lists every section with a spoken state (%s)", (locale) => {
    const view = render(
      <Harness locale={locale} onPushGistSync={vi.fn()} onPullGistSync={vi.fn()} />,
    );
    const links = [...view.getByTestId("settings-nav").querySelectorAll("a")];
    expect(links).toHaveLength(6);
    for (const link of links) {
      expect(document.querySelector(link.getAttribute("href") ?? "")).toBeTruthy();
    }
    expect(dot(view, "gist")).toBe("off");
    expect(view.getByTestId("settings-nav-gist").textContent).toBe(
      t(locale, "settings.nav.gist") + t(locale, "settings.nav.statusOff"),
    );
  });

  it("draws a dot only where something can be connected or fail", () => {
    const view = render(<Harness onPushGistSync={vi.fn()} onPullGistSync={vi.fn()} />);
    for (const id of ["general", "rules", "data"]) {
      expect(dot(view, id)).toBeUndefined();
      expect(view.getByTestId(`settings-nav-${id}`).textContent).toBe(
        t("en", `settings.nav.${id}` as "settings.nav.general"),
      );
    }
    expect(["github", "gist", "ai"].map((id) => dot(view, id))).toEqual(["ok", "off", "ok"]);
  });

  it("flags unsaved recovery backups", () => {
    const view = render(
      <Harness
        recoveryBackups={[
          {
            id: "a",
            savedAt: Date.parse("2026-12-22T00:00:00.000Z"),
            baseRevision: 1,
            storedRevision: 2,
          },
        ]}
      />,
    );
    expect(dot(view, "data")).toBe("error");
  });
});
