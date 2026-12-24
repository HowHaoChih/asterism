/**
 * Search over the settings on the page. The page itself is the index: every row and group names
 * itself with the attributes below. So the list cannot drift from the page, speaks its language
 * and never offers a row that is not there, while fields in a folded section are found as well.
 */

/** Spread on a row or group, and on the texts that name and explain it. */
export const SETTING = { "data-setting": "" } as const;
export const SETTING_LABEL = { "data-setting-label": "" } as const;
export const SETTING_DESC = { "data-setting-desc": "" } as const;

export interface SettingMatch {
  element: HTMLElement;
  label: string;
  /** Id of the section, as in the index. */
  section: string;
}

const MAX_MATCHES = 8;

const clean = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
/** Full-width letters and upper case are the same word to the reader. */
const fold = (text: string) => clean(text).normalize("NFKC").toLowerCase();

/** The text of `element` itself, not that of a row inside it. */
function ownText(element: HTMLElement, attribute: string): string {
  for (const node of element.querySelectorAll<HTMLElement>(`[${attribute}]`)) {
    if (node.closest("[data-setting]") === element) return clean(node.textContent);
  }
  return "";
}

/** Every word must occur. A hit in the name comes before one in the explanation or the section. */
export function searchSettings(
  root: ParentNode,
  query: string,
  sectionLabel: (id: string) => string,
): SettingMatch[] {
  const words = fold(query).split(" ").filter(Boolean);
  if (words.length === 0) return [];
  const seen = new Set<string>();
  const ranked: Array<SettingMatch & { rank: number }> = [];
  for (const element of root.querySelectorAll<HTMLElement>("[data-section] [data-setting]")) {
    const label = ownText(element, "data-setting-label");
    const section = element.closest<HTMLElement>("[data-section]")?.dataset.section ?? "";
    const key = `${section} ${label}`;
    if (!label || seen.has(key)) continue;
    const name = fold(label);
    const all = `${name} ${fold(ownText(element, "data-setting-desc"))} ${fold(sectionLabel(section))}`;
    if (!words.every((word) => all.includes(word))) continue;
    seen.add(key);
    const rank = name.startsWith(words[0]) ? 0 : words.every((word) => name.includes(word)) ? 1 : 2;
    ranked.push({ element, label, section, rank });
  }
  // The sort is stable, so equal hits stay in page order.
  return ranked
    .sort((a, b) => a.rank - b.rank)
    .slice(0, MAX_MATCHES)
    .map(({ element, label, section }) => ({ element, label, section }));
}

/** Opens whatever is folded over a setting. */
export function unfoldSetting(element: HTMLElement): void {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (node instanceof HTMLDetailsElement) node.open = true;
    // What find-in-page does; SettingsFold listens for it.
    else if (node.hasAttribute("hidden")) node.dispatchEvent(new Event("beforematch"));
  }
}

/** Focus marks the row until the reader moves on; the next Tab goes to its control. */
export function focusSetting(element: HTMLElement): void {
  element.tabIndex = -1;
  element.addEventListener("blur", () => element.removeAttribute("tabindex"), { once: true });
  element.focus({ preventScroll: true });
}
