import { useEffect, useState } from "react";
import type { NavTab } from "../../components/Sidebar";

export const PHONE_SECTIONS = ["github", "gist", "general", "ai", "rules", "backup", "data"] as const;
export const SETTINGS_SECTIONS = [...PHONE_SECTIONS, "desktop"];

export const LEGACY_GIST_ANCHORS = new Set([
  "settings-section-gist-studio", "settings-gist-studio", "gist-studio", "gist-studio-open",
  "settings-gist-form", "settings-gist-id",
]);

export const sectionAnchorId = (id: string) => `settings-section-${id}`;

/** Recognize settings fragments at the app entry point, before the lazy view mounts. */
function isSettingsLocation(hash: string): boolean {
  const id = hash.slice(1);
  return LEGACY_GIST_ANCHORS.has(id) || /^settings-[a-z0-9-]+$/.test(id);
}

/** Open the lazy settings view for a startup fragment or an in-app fragment change. */
export function useSettingsEntry() {
  const [tab, setTab] = useState<NavTab>(() =>
    isSettingsLocation(window.location.hash) ? "settings" : "explore",
  );
  useEffect(() => {
    const open = () => {
      if (isSettingsLocation(window.location.hash)) setTab("settings");
    };
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  return [tab, setTab] as const;
}
