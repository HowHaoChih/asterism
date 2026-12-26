import { useCallback, useEffect, useMemo, useRef } from "react";
import type { AsterismState, SupportedLocale } from "@asterism/core";
import { GistSyncDialog, type GistSyncSharedCopy } from "../../components/GistSyncDialog";
import type { AppearancePreferences } from "../../lib/appearancePreferences";
import {
  createGist,
  describeLocalContent,
  previewGist,
  syncGist,
  unlinkGist,
  type GistPreferenceAccess,
} from "../../store/gistStudio";
import { getGistStudioAccess } from "../../store/gistStudioAccess";
import { hasVerifiedGistWrite } from "../../store/gistAutoStatus";
import { applyPreferences, readPreferences, type PreferenceHandlers } from "./preferencesPackAccess";
import { GistAutoSyncControl, type GistAutoSyncControlProps } from "./GistAutoSyncControl";

export interface GistSyncHostProps extends PreferenceHandlers {
  state: AsterismState;
  locale: SupportedLocale;
  appearance: AppearancePreferences;
  shared: GistSyncSharedCopy;
  autoSync: GistAutoSyncControlProps;
  onOpenGithubSettings: () => void;
  onClose: () => void;
}

/** Connects the dialog with the store and with the places that keep the preferences. */
export function GistSyncHost(props: GistSyncHostProps) {
  const { state, locale, appearance, shared, onOpenGithubSettings, onClose } = props;
  const { theme, density } = props.display;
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
      hasAuth={getGistStudioAccess()?.hasAuth ?? false}
      autoSync={<GistAutoSyncControl {...props.autoSync} inDialog />}
      verifyWrite={!hasVerifiedGistWrite(state.config.gistSync)}
      content={content}
      onPreview={onPreview}
      onCreate={() => createGist(preferences)}
      onSync={(request) => syncGist(request, preferences)}
      onUnlink={unlinkGist}
      onOpenGithubSettings={onOpenGithubSettings}
      onClose={onClose}
    />
  );
}
