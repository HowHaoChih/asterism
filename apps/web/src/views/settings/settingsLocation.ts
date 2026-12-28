export const PHONE_SECTIONS = ["github", "gist", "general", "ai", "rules", "backup", "data"] as const;
export const SETTINGS_SECTIONS = [...PHONE_SECTIONS, "desktop"];

export const LEGACY_GIST_ANCHORS = new Set([
  "settings-section-gist-studio", "settings-gist-studio", "gist-studio", "gist-studio-open",
  "settings-gist-form", "settings-gist-id",
]);

export const sectionAnchorId = (id: string) => `settings-section-${id}`;

/** Recognize settings fragments at the app entry point, before the lazy view mounts. */
export function isSettingsLocation(hash: string): boolean {
  const id = hash.slice(1);
  return LEGACY_GIST_ANCHORS.has(id) || /^settings-[a-z0-9-]+$/.test(id);
}
