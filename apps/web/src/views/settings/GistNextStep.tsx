import { useCallback, useEffect, useRef, useState } from "react";
import type { SupportedLocale } from "@asterism/core";
import { canSignInForGist, openGistStudio, signInForGist } from "../../components/gistOnboarding";
import { gistProblem, GIST_ONBOARDING_STRINGS } from "../../components/gistOnboardingStrings";
import { captureGistSession, findSyncGists, type GistSearchResult } from "../../components/gistSearch";
import type { Translator } from "./types";

/** Follows a sign-in: says whether the account has sync data, and leads to the one next step. */
export function GistNextStep({ tr, locale, linkedGistId }: {
  tr: Translator;
  locale: SupportedLocale;
  linkedGistId?: string;
}) {
  const s = GIST_ONBOARDING_STRINGS[locale];
  const [result, setResult] = useState<GistSearchResult | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const isCurrent = useRef<() => boolean>(() => true);
  const search = useCallback(async () => {
    setResult(null);
    isCurrent.current = captureGistSession();
    const next = await findSyncGists();
    if (mounted.current) setResult(next);
  }, []);
  /** Candidates of an account that is no longer signed in are looked up again instead. */
  const open = (gistId?: string) => {
    if (isCurrent.current()) openGistStudio(gistId);
    else void search();
  };
  const linked = Boolean(linkedGistId);
  useEffect(() => {
    if (!linked) void search();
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
    hint = s.problems[kind];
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
