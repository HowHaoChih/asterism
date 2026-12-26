import { useEffect, useLayoutEffect, useRef } from "react";
import {
  compareGistSyncPayloads, sameGistSyncContent,
  type AsterismState, type GistSyncPayload, type SupportedLocale,
} from "@asterism/core";
import { LIST_DENSITY_STORAGE_KEY } from "../components/ListDensityToggle";
import { APPEARANCE_STORAGE_KEY, type AppearancePreferences } from "../lib/appearancePreferences";
import { CURATION_HABIT_GOALS_STORAGE_KEY } from "../lib/curationHabitStorage";
import { subscribeOnboarding } from "../lib/onboarding";
import { READING_QUEUE_STORAGE_KEY } from "../lib/readingQueue";
import { SMART_COLLECTIONS_STORAGE_KEY } from "../lib/smartCollectionStorage";
import { THEME_STORAGE_KEY } from "../lib/themePreference";
import { applyPreferences, readPreferences, type PreferenceHandlers } from "../views/settings/preferencesPackAccess";
import {
  GIST_AUTO_CHECK, GIST_AUTO_QUEUE, GIST_AUTO_RETRY, GIST_CONTENT_CHANGE, gistAutoNeedsHistoryReview, gistAutoPending,
  publishGistAutoStatus, rememberGistAutoHistoryReview, rememberGistAutoPending,
} from "./gistAutoStatus";
import { createGistAutoScheduler } from "./gistAutoScheduler";
import { readGistAutoContent, syncGistAutomatically, type GistPreferenceAccess } from "./gistStudio";
import { getGistStudioAccess } from "./gistStudioAccess";
import { noteGistPending, noteGistRetry, readGistSyncJournal } from "./gistSyncJournal";
import { readStoredUiLanguage, UI_LANGUAGE_STORAGE_KEY } from "./uiLanguageStorage";

const COMPANION_KEYS: ReadonlySet<string> = new Set([
  READING_QUEUE_STORAGE_KEY, SMART_COLLECTIONS_STORAGE_KEY, CURATION_HABIT_GOALS_STORAGE_KEY,
  THEME_STORAGE_KEY, APPEARANCE_STORAGE_KEY, LIST_DENSITY_STORAGE_KEY, UI_LANGUAGE_STORAGE_KEY,
]);

interface Props extends PreferenceHandlers {
  gistId: string;
  state: AsterismState;
  locale: SupportedLocale;
  appearance: AppearancePreferences;
}

/** Remains mounted while auto-sync is enabled, independently of the Settings view. */
export function GistAutoSyncRuntime(props: Props) {
  const { gistId } = props;
  const latest = useRef(props);
  const observe = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    const preferences: GistPreferenceAccess = {
      read: () => readPreferences(
        readStoredUiLanguage() ?? latest.current.locale, latest.current.appearance, latest.current.display,
      ),
      apply: (changes) => applyPreferences(changes, latest.current.appearance, latest.current).failed.length === 0,
    };
    const read = () => readGistAutoContent(getGistStudioAccess()?.getState() ?? latest.current.state, preferences);
    let seen: GistSyncPayload = read();
    let observeTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduler = createGistAutoScheduler({
      online: () => navigator.onLine !== false,
      dirty: gistAutoPending(gistId),
      initialError: gistAutoNeedsHistoryReview(gistId) ? "concurrent_write" : undefined,
      remember: (dirty) => rememberGistAutoPending(dirty ? gistId : undefined),
      publish: publishGistAutoStatus,
      attempts: readGistSyncJournal().queue?.attempts,
      retrying: noteGistRetry,
      sync: (attempt) => syncGistAutomatically({
        ...attempt,
        gistId,
        canPush: () => {
          observeNow();
          return attempt.canPush();
        },
        onApply: (content) => { seen = content; },
      }, preferences),
    });

    function observeNow() {
      const current = read();
      if (sameGistSyncContent(seen, current)) return;
      noteGistPending(gistId, compareGistSyncPayloads(seen, current).differences);
      seen = current;
      scheduler.edit();
    }

    // Read after both the app's state commit and any same-tab storage writes.
    const changed = () => {
      clearTimeout(observeTimer);
      observeTimer = setTimeout(observeNow, 0);
    };
    observe.current = changed;
    const foreground = () => {
      if (document.visibilityState === "visible") {
        changed();
        scheduler.wake();
      }
    };
    const online = () => scheduler.wake(true, "offline");
    const check = () => {
      changed();
      scheduler.wake(true, "manual");
    };
    const retry = () => {
      rememberGistAutoHistoryReview();
      scheduler.retry();
    };
    const storage = (event: StorageEvent) => {
      if (event.key === null || COMPANION_KEYS.has(event.key)) changed();
    };
    document.addEventListener("visibilitychange", foreground);
    window.addEventListener("focus", foreground);
    window.addEventListener("online", online);
    window.addEventListener("offline", scheduler.offline);
    window.addEventListener("storage", storage);
    window.addEventListener(GIST_CONTENT_CHANGE, changed);
    window.addEventListener(GIST_AUTO_QUEUE, scheduler.edit);
    window.addEventListener(GIST_AUTO_RETRY, retry);
    window.addEventListener(GIST_AUTO_CHECK, check);
    const unsubscribeOnboarding = subscribeOnboarding(changed);
    scheduler.wake(true, "startup");
    return () => {
      scheduler.stop();
      clearTimeout(observeTimer);
      observe.current = () => {};
      document.removeEventListener("visibilitychange", foreground);
      window.removeEventListener("focus", foreground);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", scheduler.offline);
      window.removeEventListener("storage", storage);
      window.removeEventListener(GIST_CONTENT_CHANGE, changed);
      window.removeEventListener(GIST_AUTO_QUEUE, scheduler.edit);
      window.removeEventListener(GIST_AUTO_RETRY, retry);
      window.removeEventListener(GIST_AUTO_CHECK, check);
      unsubscribeOnboarding();
      publishGistAutoStatus();
    };
  }, [gistId]);

  useEffect(() => {
    observe.current();
  }, [props.state, props.locale, props.appearance, props.display.theme, props.display.density]);
  return null;
}
