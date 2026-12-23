/**
 * One or more GitHub emoji shortcodes in a row, such as ":books:" or ":rocket::memo:".
 *
 * A code cannot start right after a Latin letter, digit, ":", "/" or ".", which keeps
 * "12:30:45", "https://host/:id:" and "std::vector". Codes made of digits only are ports or
 * times, except for the few that are real shortcodes.
 */
const SHORTCODES =
  "(?<![A-Za-z0-9_:/.])(?::(?:[+-]1|100|1234|(?=[0-9_+-]*[a-z])[a-z0-9_+-]+):)+(?!:)";

/** Private-use characters, such as Apple's logo, show up as an empty box on other systems. */
const PRIVATE_USE = "[\\uE000-\\uF8FF]+";

const NOISE = `(?:${SHORTCODES}|${PRIVATE_USE})`;
/** Noise before punctuation leaves no space behind: "Fast :rocket:, small" → "Fast, small". */
const NOISE_BEFORE_PUNCTUATION = new RegExp(
  `\\s*${NOISE}\\s*(?=[,;!?，。、；！？]|\\.(?:\\s|$))`,
  "g",
);
const NOISE_ANYWHERE = new RegExp(NOISE, "g");

/**
 * Repository description as shown on screen: no emoji shortcodes, no private-use characters,
 * single spaces. For display only; stored data keeps the original text.
 */
export function cleanRepoDescription(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .replace(NOISE_BEFORE_PUNCTUATION, "")
    .replace(NOISE_ANYWHERE, " ")
    .replace(/\s+/g, " ")
    .trim();
}
