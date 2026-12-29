import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { SupportedLocale } from "@asterism/core";
import { canSignInForGist, openGistStudio, signInForGist } from "../../components/gistOnboarding";
import { gistProblem, GIST_ONBOARDING_STRINGS } from "../../components/gistOnboardingStrings";
import { currentSearch, searchSyncGists, type GistSearchResult } from "../../components/gistSearch";
import { getGistDiscoveryRevision, subscribeGistStudio } from "../../store/gistStudioAccess";
import type { Translator } from "./types";

/** Follows a sign-in: says whether the account has sync data, and leads to the one next step. */
export function GistNextStep({ tr, locale, linkedGistId }: {
  tr: Translator;
  locale: SupportedLocale;
  linkedGistId?: string;
}) {
  const s = GIST_ONBOARDING_STRINGS[locale];
  const [found, setResult] = useState<GistSearchResult | null>(null);
  useSyncExternalStore(subscribeGistStudio, getGistDiscoveryRevision);
  const result = currentSearch(found);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Only the latest search may show its result. An earlier one can still answer after it. */
  const latest = useRef(0);
  const search = useCallback(async () => {
    const id = ++latest.current;
    setResult(null);
    const next = await searchSyncGists();
    if (mounted.current && id === latest.current) setResult(next);
  }, []);
  /** Only leads on. The dialog searches for itself, compares, and links after a yes. */
  const open = (gistId?: string) => {
    if (currentSearch(found)?.ok) openGistStudio(gistId);
    else void search();
  };
  const linked = Boolean(linkedGistId);
  /** Strict mode runs the effect twice in development; one search is enough. */
  const started = useRef(false);
  useEffect(() => {
    if (linked) {
      started.current = false;
      latest.current++;
    } else if (!started.current) {
      started.current = true;
      void search();
    }
  }, [linked, search]);

  let title = s.searching;
  let hint: string | undefined;
  let action: { label: string; run: () => void } | null = null;
  if (linked) {
    title = s.linked;
    action = { label: s.compare, run: () => openGistStudio() };
  } else if (result && !result.ok) {
    title = s.searchFailed;
    const kind = gistProblem(result.code);
    hint = result.code === "gist_sync.superseded" ? tr("settings.gist.error.superseded") : s.problems[kind];
    action = (kind === "signIn" || kind === "permission") && canSignInForGist()
      ? { label: kind === "signIn" ? s.signInAgain : s.authorize, run: signInForGist }
      : { label: s.retry, run: () => void search() };
  } else if (result?.ok) {
    const [first] = result.gists;
    if (!first) {
      title = s.noneTitle;
      action = { label: s.setUp, run: () => open() };
    } else if (result.gists.length === 1) {
      const time = first.updatedAt ? new Date(first.updatedAt).toLocaleString(locale) : "—";
      title = tr("settings.gist.discover.foundOne", { time });
      action = { label: s.preview, run: () => open(first.id) };
    } else {
      title = tr("settings.gist.discover.foundMany", { count: result.gists.length });
      action = { label: tr("settings.gist.discover.choose"), run: () => open() };
    }
  }
  return (
    <div
      data-testid="gist-next-step"
      aria-live="polite"
      className="min-w-0 rounded-[var(--radius-md)] border border-solid border-[var(--border)] p-3"
    >
      <p className="m-0 text-[13px] font-medium leading-[1.5] text-[var(--ink)]">{title}</p>
      {hint && <p className="m-0 mt-0.5 text-[12.5px] leading-[1.6] text-[var(--ink-muted)]">{hint}</p>}
      {action && (
        <button
          type="button"
          data-testid="gist-next-step-action"
          onClick={action.run}
          className="btn-primary mt-3 max-w-full max-sm:w-full [@media(hover:none)]:h-11"
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
