/**
 * Cheap looks at a text that spare it the expensive rules. Internal: not exported from the package.
 *
 * Exports and reports clean every description, topic and name of a library of thousands of projects,
 * and almost none of them has anything to clean. Each test here says "no" only when the rule it
 * stands for could not change the text; a false alarm just costs the time of the full rule.
 */

/**
 * Every token format in `SECRET_PATTERNS` (gistSync.ts) and `TOKEN_SHAPES` (awesomeExport.ts)
 * contains one of these fixed pieces. They are wider than the formats: they ignore the case and what
 * is around them. A new format needs its marker here, or it is never looked for; the tests check that.
 */
const TOKEN_MARKER =
  /-----BEGIN |gh[pousr]_|github_pat_|sk-|[srp]k_(?:live|test)_|(?:npm|hf|gsk|dop_v1|r8|lin_api|ntn)_|(?:xai|pypi|tvly|pplx|nvapi)-|AIza|ya29\.|A[KS]IA|SG\.|xox[baprs]-|xapp-|glpat-|eyJ|hooks\.slack\.com|discord(?:app)?\.com/i;

/** False only for text that no token format matches. It must be folded, see `needsFolding`. */
export const mayContainToken = (text: string): boolean => TOKEN_MARKER.test(text);

/** Characters that render as nothing (or onto their neighbour) and can split a token. */
export const HIDDEN_CHARACTERS = String.raw`\p{Default_Ignorable_Code_Point}\p{Cf}\p{Mn}\p{Me}\p{Cs}\p{Co}\u2800\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f`;
/** Full-width and styled Latin letters. */
export const STYLED_CHARACTERS = String.raw`\u2100-\u214f\u2460-\u24ff\uff00-\uffef\u{1d400}-\u{1d7ff}`;
const NEEDS_FOLDING = new RegExp(`[${HIDDEN_CHARACTERS}${STYLED_CHARACTERS}]`, "u");

/** True when a reader sees something else than the characters of the text, which can hide a token. */
export const needsFolding = (text: string): boolean => NEEDS_FOLDING.test(text);

const SURROGATE = /[\ud800-\udfff]/;

/** Without halves of a surrogate pair, which have no UTF-8 form. */
export const wellFormed = (text: string): string =>
  SURROGATE.test(text) ? text.replace(/\p{Cs}/gu, "") : text;

/** Any whitespace that is not already one plain space. */
const UNEVEN_SPACE = /[^\S ]| {2}/;

/** Every run of whitespace becomes one space. */
export const evenSpaces = (text: string): string => (UNEVEN_SPACE.test(text) ? text.replace(/\s+/g, " ") : text);
