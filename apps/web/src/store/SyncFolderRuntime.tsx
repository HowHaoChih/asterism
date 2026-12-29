import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { sameGistSyncContent, type AsterismState, type GistSyncPayload, type SupportedLocale } from "@asterism/core";
import { subscribeOnboarding } from "../lib/onboarding";
import type { AppearancePreferences } from "../lib/appearancePreferences";
import {
  connectSyncFolder, readSyncFolderView, refreshSyncFolder, subscribeSyncFolder, syncFolder,
} from "../lib/desktopSyncFolder";
import { applyPreferences, readPreferences, type PreferenceHandlers } from "../views/settings/preferencesPackAccess";
import { GIST_CONTENT_CHANGE } from "./gistAutoStatus";
import { getGistStudioAccess } from "./gistStudioAccess";
import { readStoredUiLanguage } from "./uiLanguageStorage";

interface Props extends PreferenceHandlers {
  state: AsterismState;
  locale: SupportedLocale;
  appearance: AppearancePreferences;
}

export default function SyncFolderRuntime(props: Props) {
  const latest = useRef(props);
  const observe = useRef<() => void>(() => {});
  useLayoutEffect(() => { latest.current = props; });
  const { status } = useSyncExternalStore(subscribeSyncFolder, readSyncFolderView);
  const automatic = status?.automatic === true;
  const path = status?.path;

  useEffect(() => {
    const disconnect = connectSyncFolder({
      read: () => readPreferences(readStoredUiLanguage() ?? latest.current.locale, latest.current.appearance, latest.current.display),
      apply: (changes) => applyPreferences(changes, latest.current.appearance, latest.current),
    });
    void refreshSyncFolder();
    return disconnect;
  }, []);

  useEffect(() => {
    if (!path || !automatic) return;
    let live = true;
    let seen: GistSyncPayload | undefined;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    let inspection: ReturnType<typeof setTimeout> | undefined;
    const planner = import("./gistStudio");
    const schedule = (delay: number) => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        const view = readSyncFolderView();
        if (!live || !view.status?.automatic || view.status.path !== path) return;
        if (view.busy) schedule(500);
        else void syncFolder(true);
      }, delay);
    };
    const changed = () => {
      clearTimeout(inspection);
      inspection = setTimeout(() => {
        void planner.then(({ readGistAutoContent }) => {
          if (!live) return;
          const current = readGistAutoContent(getGistStudioAccess()?.getState() ?? latest.current.state, {
            read: () => readPreferences(readStoredUiLanguage() ?? latest.current.locale, latest.current.appearance, latest.current.display),
            apply: () => ({ saved: [], failed: [] }),
          });
          if (seen && !sameGistSyncContent(seen, current)) schedule(900);
          seen = current;
        }).catch(() => {});
      }, 0);
    };
    const foreground = () => {
      if (document.visibilityState === "visible") schedule(300);
    };
    observe.current = changed;
    changed();
    schedule(300);
    document.addEventListener("visibilitychange", foreground);
    window.addEventListener("focus", foreground);
    window.addEventListener("storage", changed);
    window.addEventListener(GIST_CONTENT_CHANGE, changed);
    const unsubscribe = subscribeOnboarding(changed);
    return () => {
      live = false;
      clearTimeout(debounce);
      clearTimeout(inspection);
      observe.current = () => {};
      document.removeEventListener("visibilitychange", foreground);
      window.removeEventListener("focus", foreground);
      window.removeEventListener("storage", changed);
      window.removeEventListener(GIST_CONTENT_CHANGE, changed);
      unsubscribe();
    };
  }, [automatic, path]);

  useEffect(() => { observe.current(); }, [props.state, props.locale, props.appearance, props.display.theme, props.display.density]);
  return null;
}
