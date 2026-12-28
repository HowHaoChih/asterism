import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { AsterismState, SupportedLocale } from "@asterism/core";
import { GistSyncDialog, type GistSyncSharedCopy } from "../../components/GistSyncDialog";
import { canSignInForGist } from "../../components/gistOnboarding";
import {
  captureGistSession,
  findSyncGists,
  isGistCreationUnsure,
  mayHaveCreatedGist,
  rememberGistCreation,
} from "../../components/gistSearch";
import type { AppearancePreferences } from "../../lib/appearancePreferences";
import {
  createGist,
  describeLocalContent,
  previewGist,
  syncGist,
  unlinkGist,
  type GistStudioFailure,
  type GistPreferenceAccess,
} from "../../store/gistStudio";
import { getGistStudioAccess } from "../../store/gistStudioAccess";
import { hasVerifiedGistWrite } from "../../store/gistAutoStatus";
import { readGistSyncJournal, subscribeGistSyncJournal } from "../../store/gistSyncJournal";
import { isGitHubOAuthToken } from "../../adapters/githubDeviceLogin";
import { applyPreferences, readPreferences, type PreferenceHandlers } from "./preferencesPackAccess";
import { GistAutoSyncControl, type GistAutoSyncControlProps } from "./GistAutoSyncControl";

export interface GistSyncHostProps extends PreferenceHandlers {
  state: AsterismState;
  locale: SupportedLocale;
  appearance: AppearancePreferences;
  shared: GistSyncSharedCopy;
  autoSync: GistAutoSyncControlProps;
  onOpenGithubSettings: () => void;
  onSignIn: () => void;
  /** Picked on the sign-in card already. */
  initialGistId?: string;
  onClose: () => void;
  showHistory?: boolean;
}

/** Connects the dialog with the store and with the places that keep the preferences. */
export function GistSyncHost(props: GistSyncHostProps) {
  const { state, locale, appearance, shared, onOpenGithubSettings, onClose } = props;
  const { theme, density } = props.display;
  const access = getGistStudioAccess();
  const { history } = useSyncExternalStore(subscribeGistSyncJournal, readGistSyncJournal);
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  // Stable, and always about the preferences in use at the moment of the call.
  const preferences = useMemo<GistPreferenceAccess>(
    () => ({
      read: () => readPreferences(latest.current.locale, latest.current.appearance, latest.current.display),
      apply: (changes) =>
        applyPreferences(changes, latest.current.appearance, latest.current).failed.length === 0,
    }),
    [],
  );
  // Everything on screen belongs to the account it was found with. A click or an answer that comes
  // after another one signed in does nothing; only a new search starts over.
  const session = useRef<(() => boolean) | null>(null);
  session.current ??= captureGistSession();
  const inSession = useCallback(async <T,>(task: () => Promise<T>): Promise<T | GistStudioFailure> => {
    const isCurrent = session.current;
    if (!isCurrent?.()) return { ok: false, code: "gist_sync.superseded" };
    const result = await task();
    return isCurrent() ? result : { ok: false, code: "gist_sync.superseded" };
  }, []);
  const onFind = useCallback(() => {
    session.current = captureGistSession();
    return findSyncGists();
  }, []);
  const onPreview = useCallback(
    (gistId?: string) => inSession(() => previewGist(gistId, preferences)),
    [inSession, preferences],
  );
  const content = useMemo(
    () => describeLocalContent(state, readPreferences(locale, appearance, { theme, density })),
    [appearance, density, locale, state, theme],
  );

  return (
    <GistSyncDialog
      locale={locale}
      shared={shared}
      linkedId={state.config.gistSync?.gistId}
      hasAuth={access?.hasAuth ?? false}
      oauth={isGitHubOAuthToken(access?.token ?? "")}
      canSignIn={canSignInForGist()}
      initialGistId={props.initialGistId}
      autoSync={<GistAutoSyncControl {...props.autoSync} inDialog />}
      history={history}
      showHistory={props.showHistory}
      verifyWrite={!hasVerifiedGistWrite(state.config.gistSync)}
      content={content}
      onFind={onFind}
      onPreview={onPreview}
      creationUnsure={isGistCreationUnsure()}
      onCreate={() =>
        inSession(async () => {
          const token = getGistStudioAccess()?.token ?? "";
          // Until GitHub has answered, closing the page or changing the account leaves it open.
          rememberGistCreation(token, true);
          const result = await createGist(preferences);
          rememberGistCreation(token, !result.ok && mayHaveCreatedGist(result.code));
          return result;
        })
      }
      onSync={(request) => inSession(() => syncGist(request, preferences))}
      onUnlink={() => inSession(unlinkGist)}
      onOpenGithubSettings={onOpenGithubSettings}
      onSignIn={props.onSignIn}
      onClose={onClose}
    />
  );
}
