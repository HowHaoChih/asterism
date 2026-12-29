import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { AsterismState, SupportedLocale } from "@asterism/core";
import { GistSyncDialog, type GistSyncSharedCopy } from "../../components/GistSyncDialog";
import { canSignInForGist } from "../../components/gistOnboarding";
import { searchSyncGists } from "../../components/gistSearch";
import type { AppearancePreferences } from "../../lib/appearancePreferences";
import {
  createGist,
  describeLocalContent,
  previewGist,
  syncGist,
  unlinkGist,
  type GistPreferenceAccess,
} from "../../store/gistStudio";
import { getGistCreateAttempt, getGistCreateStatus } from "../../store/gistCreateRecovery";
import { getGistAuthorizationRevision, getGistDiscoveryRevision, getGistStudioAccess, subscribeGistStudio } from "../../store/gistStudioAccess";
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
  // Another account, or a refused one, takes the candidates off the screen.
  useSyncExternalStore(subscribeGistStudio, getGistDiscoveryRevision);
  const onPreview = useCallback((gistId?: string) => previewGist(gistId, preferences), [preferences]);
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
      session={access?.credentialSignal}
      authorization={`${getGistAuthorizationRevision()}:${access?.getGeneration()}`}
      oauth={isGitHubOAuthToken(access?.token ?? "")}
      canSignIn={canSignInForGist()}
      initialGistId={props.initialGistId}
      autoSync={<GistAutoSyncControl {...props.autoSync} inDialog />}
      history={history}
      showHistory={props.showHistory}
      verifyWrite={!hasVerifiedGistWrite(state.config.gistSync)}
      content={content}
      onFind={searchSyncGists}
      onPreview={onPreview}
      creationStatus={() => getGistCreateStatus(getGistStudioAccess()?.credentialSignal)}
      creationAttempt={() => getGistCreateAttempt(getGistStudioAccess()?.credentialSignal)}
      onCreate={(acceptedAttempt) => createGist(preferences, acceptedAttempt)}
      onSync={(request) => syncGist(request, preferences)}
      onUnlink={unlinkGist}
      onOpenGithubSettings={onOpenGithubSettings}
      onSignIn={props.onSignIn}
      onClose={onClose}
    />
  );
}
