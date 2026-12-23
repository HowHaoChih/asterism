import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CURATOR_CARD_LOCALES,
  CURATOR_CARD_MESSAGES,
  CuratorHoverCard,
  CuratorHoverCardPanel,
  buildGitHubProfileUrl,
  clampAffinityPercent,
  createCuratorCardHandlers,
  createCuratorFilterHandler,
  createCuratorHoverMachine,
  createCuratorTriggerHandlers,
  getInitials,
  normalizeCuratorCardLocale,
  resolveAvatarSrc,
  sanitizeGitHubLogin,
  translateCuratorCard,
  type CuratorPreviewInfo,
} from "../src/components/CuratorHoverCard";
import {
  LIST_DENSITY_MESSAGES,
  LIST_DENSITY_ORDER,
  LIST_DENSITY_STORAGE_KEY,
  ListDensityToggle,
  createDensityRadioHandlers,
  nextDensityForKey,
  normalizeListDensityLocale,
  readListDensity,
  translateListDensity,
  writeListDensity,
} from "../src/components/ListDensityToggle";

const CURATOR: CuratorPreviewInfo = {
  login: "octocat",
  name: "Mona Lisa Octocat",
  avatarUrl: "https://avatars.githubusercontent.com/u/583231?v=4",
  bio: "Signal whisperer.",
  topLanguages: ["TypeScript", "Rust", "Go", "Python"],
  sharedStarsCount: 128,
  recentSignalCount: 7,
  affinityPercent: 82,
};

/* ========================================================================== */
/* CuratorHoverCard — sanitizers & derivations                                 */
/* ========================================================================== */

describe("CuratorHoverCard login sanitization", () => {
  it("accepts a well formed GitHub login", () => {
    expect(sanitizeGitHubLogin("octocat")).toBe("octocat");
    expect(sanitizeGitHubLogin("  octo-cat  ")).toBe("octo-cat");
  });

  it("rejects logins with script or path payloads", () => {
    expect(sanitizeGitHubLogin("javascript:alert(1)")).toBeNull();
    expect(sanitizeGitHubLogin("octo cat")).toBeNull();
    expect(sanitizeGitHubLogin("octo/cat")).toBeNull();
    expect(sanitizeGitHubLogin("<script>")).toBeNull();
    expect(sanitizeGitHubLogin("")).toBeNull();
    expect(sanitizeGitHubLogin(undefined)).toBeNull();
  });

  it("rejects logins with leading, trailing or overlong shapes", () => {
    expect(sanitizeGitHubLogin("-octocat")).toBeNull();
    expect(sanitizeGitHubLogin("octocat-")).toBeNull();
    expect(sanitizeGitHubLogin("a".repeat(40))).toBeNull();
    expect(sanitizeGitHubLogin("a".repeat(39))).toBe("a".repeat(39));
  });

  it("builds a GitHub profile url only for valid logins", () => {
    expect(buildGitHubProfileUrl("octocat")).toBe("https://github.com/octocat");
    expect(buildGitHubProfileUrl("javascript:alert(1)")).toBeNull();
    expect(buildGitHubProfileUrl("../../evil")).toBeNull();
  });
});

describe("CuratorHoverCard avatar hardening", () => {
  it("accepts https avatar urls", () => {
    expect(resolveAvatarSrc("https://avatars.githubusercontent.com/u/1?v=4")).toBe(
      "https://avatars.githubusercontent.com/u/1?v=4",
    );
  });

  it("rejects non-https and script protocols", () => {
    expect(resolveAvatarSrc("javascript:alert(1)")).toBeNull();
    expect(resolveAvatarSrc("http://example.com/a.png")).toBeNull();
    expect(resolveAvatarSrc("data:image/png;base64,AAA")).toBeNull();
    expect(resolveAvatarSrc("")).toBeNull();
    expect(resolveAvatarSrc(null)).toBeNull();
  });

  it("derives safe initials for the fallback badge", () => {
    expect(getInitials("Mona Lisa Octocat", "octocat")).toBe("ML");
    expect(getInitials(null, "octocat")).toBe("OC");
    expect(getInitials("", "")).toBe("?");
  });
});

describe("CuratorHoverCard affinity hardening", () => {
  it("clamps out of range values into 0..100", () => {
    expect(clampAffinityPercent(150)).toBe(100);
    expect(clampAffinityPercent(-20)).toBe(0);
    expect(clampAffinityPercent(42.4)).toBe(42);
  });

  it("rejects NaN and Infinity", () => {
    expect(clampAffinityPercent(Number.NaN)).toBeNull();
    expect(clampAffinityPercent(Number.POSITIVE_INFINITY)).toBeNull();
    expect(clampAffinityPercent(undefined)).toBeNull();
  });
});

/* ========================================================================== */
/* CuratorHoverCard — hover intent machine                                     */
/* ========================================================================== */

describe("CuratorHoverCard hover intent machine", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("expands only after the hover intent delay", () => {
    const machine = createCuratorHoverMachine({ hoverDelayMs: 180 });
    machine.scheduleOpen();
    vi.advanceTimersByTime(179);
    expect(machine.isOpen()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(machine.isOpen()).toBe(true);
  });

  it("never expands when the pointer only sweeps across the trigger", () => {
    const machine = createCuratorHoverMachine({ hoverDelayMs: 180 });
    machine.scheduleOpen();
    vi.advanceTimersByTime(90);
    machine.scheduleClose();
    vi.advanceTimersByTime(600);
    expect(machine.isOpen()).toBe(false);
  });

  it("keeps the card open while the pointer moves into the card surface", () => {
    const machine = createCuratorHoverMachine({ hoverDelayMs: 180, closeDelayMs: 140 });
    const trigger = createCuratorTriggerHandlers(machine);
    const card = createCuratorCardHandlers(machine);

    trigger.onMouseEnter();
    vi.advanceTimersByTime(180);
    expect(machine.isOpen()).toBe(true);

    trigger.onMouseLeave();
    vi.advanceTimersByTime(60);
    card.onMouseEnter();
    vi.advanceTimersByTime(600);
    expect(machine.isOpen()).toBe(true);
  });

  it("collapses after the grace delay once the pointer leaves the card", () => {
    const machine = createCuratorHoverMachine({ hoverDelayMs: 180, closeDelayMs: 140 });
    const card = createCuratorCardHandlers(machine);
    machine.openNow();
    card.onMouseLeave();
    vi.advanceTimersByTime(139);
    expect(machine.isOpen()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(machine.isOpen()).toBe(false);
  });

  it("opens immediately on keyboard focus and on click", () => {
    const machine = createCuratorHoverMachine({ hoverDelayMs: 180 });
    const trigger = createCuratorTriggerHandlers(machine);
    trigger.onFocus();
    expect(machine.isOpen()).toBe(true);
    machine.closeNow();
    trigger.onClick();
    expect(machine.isOpen()).toBe(true);
  });

  it("closes instantly on Escape and leaves no pending timer", () => {
    const machine = createCuratorHoverMachine({ hoverDelayMs: 180, closeDelayMs: 140 });
    const trigger = createCuratorTriggerHandlers(machine);
    machine.openNow();
    trigger.onKeyDown({ key: "Escape" });
    expect(machine.isOpen()).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(machine.isOpen()).toBe(false);
  });

  it("expands on Enter and Space", () => {
    const machine = createCuratorHoverMachine();
    const trigger = createCuratorTriggerHandlers(machine);
    trigger.onKeyDown({ key: "Enter" });
    expect(machine.isOpen()).toBe(true);
    machine.closeNow();
    trigger.onKeyDown({ key: " " });
    expect(machine.isOpen()).toBe(true);
  });

  it("clears every pending timer on destroy", () => {
    const machine = createCuratorHoverMachine({ hoverDelayMs: 180 });
    const listener = vi.fn();
    machine.subscribe(listener);
    machine.scheduleOpen();
    machine.destroy();
    vi.advanceTimersByTime(1000);
    expect(machine.isOpen()).toBe(false);
    expect(listener).not.toHaveBeenCalled();
  });

  it("notifies subscribers exactly when the open state flips", () => {
    const machine = createCuratorHoverMachine({ hoverDelayMs: 10 });
    const listener = vi.fn();
    machine.subscribe(listener);
    machine.openNow();
    machine.openNow();
    expect(listener).toHaveBeenCalledTimes(1);
    machine.closeNow();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("does not schedule a close while the card is still closed", () => {
    const machine = createCuratorHoverMachine({ closeDelayMs: 140 });
    machine.scheduleClose();
    vi.advanceTimersByTime(1000);
    expect(machine.isOpen()).toBe(false);
  });
});

describe("CuratorHoverCard action handlers", () => {
  it("passes the sanitized login to the filter callback", () => {
    const onFilter = vi.fn();
    const handler = createCuratorFilterHandler("octocat", onFilter);
    handler();
    expect(onFilter).toHaveBeenCalledWith("octocat");
  });

  it("is safe when no filter callback is provided", () => {
    const handler = createCuratorFilterHandler("octocat");
    expect(() => handler()).not.toThrow();
  });

  it("closes the card and returns focus to the trigger on Escape", () => {
    const machine = createCuratorHoverMachine();
    const focus = vi.fn();
    const card = createCuratorCardHandlers(machine, { onEscape: focus });
    machine.openNow();
    card.onKeyDown({ key: "Escape" });
    expect(machine.isOpen()).toBe(false);
    expect(focus).toHaveBeenCalledTimes(1);
  });
});

/* ========================================================================== */
/* CuratorHoverCard — rendering (static markup)                                */
/* ========================================================================== */

describe("CuratorHoverCard rendering", () => {
  it("renders a collapsed trigger with dialog semantics", () => {
    const html = renderToStaticMarkup(
      <CuratorHoverCard curator={CURATOR}>
        <span>@octocat</span>
      </CuratorHoverCard>,
    );
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain("@octocat");
    expect(html).not.toContain('role="dialog"');
  });

  it("renders the curator identity, affinity and at most three languages", () => {
    const html = renderToStaticMarkup(
      <CuratorHoverCardPanel curator={CURATOR} locale="zh-TW" />,
    );
    expect(html).toContain("@octocat");
    expect(html).toContain("Mona Lisa Octocat");
    expect(html).toContain("82%");
    expect(html).toContain("TypeScript");
    expect(html).toContain("Rust");
    expect(html).toContain("Go");
    expect(html).not.toContain("Python");
    expect(html).toContain("近期共同星標");
  });

  it("uses the https avatar image when the url is safe", () => {
    const html = renderToStaticMarkup(<CuratorHoverCardPanel curator={CURATOR} />);
    expect(html).toContain('<img src="https://avatars.githubusercontent.com/u/583231?v=4"');
  });

  it("falls back to an initials badge for a javascript avatar url", () => {
    const html = renderToStaticMarkup(
      <CuratorHoverCardPanel curator={{ ...CURATOR, avatarUrl: "javascript:alert(1)" }} />,
    );
    expect(html).not.toContain("<img");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("ML");
  });

  it("renders a safe GitHub link for a valid login", () => {
    const html = renderToStaticMarkup(<CuratorHoverCardPanel curator={CURATOR} />);
    expect(html).toContain('href="https://github.com/octocat"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("renders no external link when the login is not a valid GitHub handle", () => {
    const html = renderToStaticMarkup(
      <CuratorHoverCardPanel curator={{ ...CURATOR, login: "javascript:alert(1)" }} />,
    );
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("github.com");
  });

  it("never injects raw html from curator data", () => {
    const html = renderToStaticMarkup(
      <CuratorHoverCardPanel
        curator={{ ...CURATOR, bio: "<img src=x onerror=alert(1)>" }}
      />,
    );
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("guards the affinity badge against NaN and out of range values", () => {
    const nanHtml = renderToStaticMarkup(
      <CuratorHoverCardPanel curator={{ ...CURATOR, affinityPercent: Number.NaN }} locale="en" />,
    );
    expect(nanHtml).not.toContain("NaN");
    expect(nanHtml).toContain("Affinity not measured yet");

    const highHtml = renderToStaticMarkup(
      <CuratorHoverCardPanel curator={{ ...CURATOR, affinityPercent: 150 }} />,
    );
    expect(highHtml).toContain("100%");

    const lowHtml = renderToStaticMarkup(
      <CuratorHoverCardPanel curator={{ ...CURATOR, affinityPercent: -20 }} />,
    );
    expect(lowHtml).toContain("0%");
  });

  it("shows the empty-state copy when no language is tagged", () => {
    const html = renderToStaticMarkup(
      <CuratorHoverCardPanel curator={{ ...CURATOR, topLanguages: [] }} locale="en" />,
    );
    expect(html).toContain("No languages tagged yet");
  });
});

/* ========================================================================== */
/* CuratorHoverCard — i18n                                                     */
/* ========================================================================== */

describe("CuratorHoverCard localization", () => {
  it("ships copy for the five supported locales", () => {
    expect(CURATOR_CARD_LOCALES).toEqual(["zh-TW", "zh-CN", "en", "ja", "ko"]);
    for (const locale of CURATOR_CARD_LOCALES) {
      const copy = CURATOR_CARD_MESSAGES[locale];
      expect(copy["card.filterAction"].length).toBeGreaterThan(0);
      expect(copy["card.githubAction"].length).toBeGreaterThan(0);
      expect(copy["card.title"].length).toBeGreaterThan(0);
    }
  });

  it("gives every locale a distinct filter action label", () => {
    const labels = CURATOR_CARD_LOCALES.map(
      (locale) => CURATOR_CARD_MESSAGES[locale]["card.filterAction"],
    );
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("normalizes regional locale variants", () => {
    expect(normalizeCuratorCardLocale("zh-TW")).toBe("zh-TW");
    expect(normalizeCuratorCardLocale("zh-Hant-TW")).toBe("zh-TW");
    expect(normalizeCuratorCardLocale("zh-CN")).toBe("zh-CN");
    expect(normalizeCuratorCardLocale("zh-Hans")).toBe("zh-CN");
    expect(normalizeCuratorCardLocale("ja-JP")).toBe("ja");
    expect(normalizeCuratorCardLocale("ko-KR")).toBe("ko");
  });

  it("falls back to english for unknown locales", () => {
    expect(normalizeCuratorCardLocale("fr-FR")).toBe("en");
    expect(normalizeCuratorCardLocale(undefined)).toBe("en");
    expect(translateCuratorCard("fr-FR", "card.filterAction")).toBe(
      CURATOR_CARD_MESSAGES.en["card.filterAction"],
    );
  });

  it("renders the card copy in the requested locale", () => {
    const zhTw = renderToStaticMarkup(
      <CuratorHoverCardPanel curator={CURATOR} locale="zh-TW" />,
    );
    const ja = renderToStaticMarkup(<CuratorHoverCardPanel curator={CURATOR} locale="ja" />);
    expect(zhTw).toContain("僅看此伯樂推薦");
    expect(ja).toContain("このキュレーターのおすすめだけ表示");
  });
});

/* ========================================================================== */
/* ListDensityToggle — persistence                                             */
/* ========================================================================== */

describe("ListDensityToggle persistence", () => {
  it("defaults to comfortable when nothing is stored", () => {
    expect(readListDensity(null)).toBe("comfortable");
    expect(readListDensity({ getItem: () => null })).toBe("comfortable");
  });

  it("reads a persisted compact density", () => {
    const storage = {
      getItem: (key: string) => (key === LIST_DENSITY_STORAGE_KEY ? "compact" : null),
    };
    expect(readListDensity(storage)).toBe("compact");
  });

  it("falls back to comfortable for corrupt or unknown stored values", () => {
    expect(readListDensity({ getItem: () => "ultra-dense" })).toBe("comfortable");
    expect(readListDensity({ getItem: () => "" })).toBe("comfortable");
    expect(readListDensity({ getItem: () => "COMFORTABLE" })).toBe("comfortable");
  });

  it("survives a storage that throws on read", () => {
    const storage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(readListDensity(storage)).toBe("comfortable");
  });

  it("writes the density under the documented key", () => {
    const store = new Map<string, string>();
    writeListDensity("compact", {
      setItem: (key: string, value: string) => void store.set(key, value),
    });
    expect(store.get(LIST_DENSITY_STORAGE_KEY)).toBe("compact");
  });

  it("survives a storage that throws on write", () => {
    const storage = {
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(() => writeListDensity("compact", storage)).not.toThrow();
  });

  it("round-trips through a fake storage", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    writeListDensity("compact", storage);
    expect(readListDensity(storage)).toBe("compact");
    writeListDensity("comfortable", storage);
    expect(readListDensity(storage)).toBe("comfortable");
  });

  it("uses the ambient localStorage when no storage is supplied", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
    writeListDensity("compact");
    expect(readListDensity()).toBe("compact");
    vi.unstubAllGlobals();
  });

  it("does not break when localStorage access itself throws", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
    });
    expect(readListDensity()).toBe("comfortable");
    expect(() => writeListDensity("compact")).not.toThrow();
    vi.unstubAllGlobals();
  });
});

/* ========================================================================== */
/* ListDensityToggle — keyboard model                                          */
/* ========================================================================== */

describe("ListDensityToggle keyboard model", () => {
  it("exposes a stable density order", () => {
    expect(LIST_DENSITY_ORDER).toEqual(["comfortable", "compact"]);
  });

  it("moves the selection with the arrow keys", () => {
    expect(nextDensityForKey("ArrowRight", "comfortable")).toBe("compact");
    expect(nextDensityForKey("ArrowRight", "compact")).toBe("comfortable");
    expect(nextDensityForKey("ArrowLeft", "compact")).toBe("comfortable");
    expect(nextDensityForKey("ArrowLeft", "comfortable")).toBe("compact");
  });

  it("ignores unrelated keys", () => {
    expect(nextDensityForKey("a", "comfortable")).toBeNull();
    expect(nextDensityForKey("Tab", "comfortable")).toBeNull();
  });

  it("selects the focused radio on click", () => {
    const onChange = vi.fn();
    const handlers = createDensityRadioHandlers({ value: "comfortable", onChange });
    handlers.onClick("compact")();
    expect(onChange).toHaveBeenCalledWith("compact");
  });

  it("does not fire onChange when the clicked radio is already selected", () => {
    const onChange = vi.fn();
    const handlers = createDensityRadioHandlers({ value: "compact", onChange });
    handlers.onClick("compact")();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("switches density with the arrow keys and moves focus", () => {
    const onChange = vi.fn();
    const onMoveFocus = vi.fn();
    const handlers = createDensityRadioHandlers({
      value: "comfortable",
      onChange,
      onMoveFocus,
    });
    const preventDefault = vi.fn();
    handlers.onKeyDown("comfortable")({ key: "ArrowRight", preventDefault });
    expect(onChange).toHaveBeenCalledWith("compact");
    expect(onMoveFocus).toHaveBeenCalledWith("compact");
    expect(preventDefault).toHaveBeenCalled();
  });

  it("selects the pressed radio with Space or Enter", () => {
    const onChange = vi.fn();
    const handlers = createDensityRadioHandlers({ value: "comfortable", onChange });
    handlers.onKeyDown("compact")({ key: " " });
    expect(onChange).toHaveBeenCalledWith("compact");
    handlers.onKeyDown("compact")({ key: "Enter" });
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});

/* ========================================================================== */
/* ListDensityToggle — rendering                                               */
/* ========================================================================== */

describe("ListDensityToggle rendering", () => {
  it("renders a radiogroup with two radios", () => {
    const html = renderToStaticMarkup(
      <ListDensityToggle value="comfortable" onChange={() => {}} locale="en" />,
    );
    expect(html).toContain('role="radiogroup"');
    expect(html.match(/role="radio"/g)).toHaveLength(2);
    expect(html).toContain('aria-label="List reading density"');
  });

  it("marks only the active radio as checked and keeps a roving tabindex", () => {
    const html = renderToStaticMarkup(
      <ListDensityToggle value="compact" onChange={() => {}} locale="en" />,
    );
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('tabindex="-1"');
  });

  it("renders localized labels", () => {
    const zhTw = renderToStaticMarkup(
      <ListDensityToggle value="comfortable" onChange={() => {}} locale="zh-TW" />,
    );
    const ko = renderToStaticMarkup(
      <ListDensityToggle value="comfortable" onChange={() => {}} locale="ko" />,
    );
    expect(zhTw).toContain("舒適閱讀");
    expect(zhTw).toContain("高密度掃描");
    expect(ko).toContain("조밀하게");
  });

  it("falls back to english for an unknown locale", () => {
    expect(normalizeListDensityLocale("fr-FR")).toBe("en");
    expect(translateListDensity("fr-FR", "toggle.comfortable")).toBe(
      LIST_DENSITY_MESSAGES.en["toggle.comfortable"],
    );
  });

  it("keeps a comfortable touch target for both radios", () => {
    const html = renderToStaticMarkup(
      <ListDensityToggle value="comfortable" onChange={() => {}} locale="en" />,
    );
    expect(html).toContain("min-height:32px");
    expect(html).toContain('type="button"');
  });
});
