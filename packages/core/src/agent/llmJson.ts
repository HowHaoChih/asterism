/**
 * Tolerant JSON object extraction for model output. Handles reasoning blocks (closed,
 * unclosed or missing their opening tag), surrounding prose, code fences, raw line breaks
 * inside strings, trailing commas and output cut off by a token limit.
 */

/**
 * Removes `<think>` blocks and everything before a closing tag whose opening one is missing
 * (some chat templates swallow it). An unclosed block is dropped unless `keepUnclosed` is set.
 * One pass over the text, however many tags it has.
 */
export function stripReasoning(raw: string, keepUnclosed = false): string {
  let out = "";
  let pos = 0;
  let open = -1;
  for (const tag of raw.matchAll(/<(\/?)think>/gi)) {
    if (!tag[1]) {
      if (open === -1) open = tag.index;
      continue;
    }
    out = open === -1 ? "" : out + raw.slice(pos, open);
    open = -1;
    pos = tag.index + tag[0].length;
  }
  return out + raw.slice(pos, open === -1 || keepUnclosed ? undefined : open);
}

/** `text.indexOf(needle, from)` for ascending `from`: all calls together read the text once. */
export function forwardFinder(text: string, needle: string): (from: number) => number {
  let at = -2;
  return (from) => {
    if (at !== -1 && at < from) at = text.indexOf(needle, from);
    return at;
  };
}

function tryParse(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Building the two syntax errors takes about as long as scanning this many characters. */
const FAILED_PARSE_COST = 5_000;

const QUOTE = 34;
const COMMA = 44;
const BACKSLASH = 92;
const isOpen = (code: number) => code === 123 || code === 91;
const isClose = (code: number) => code === 125 || code === 93;

/** Blanks raw control characters inside strings and drops trailing commas. */
function repair(text: string): string {
  let out = "";
  let copied = 0;
  let inString = false;
  const replace = (at: number, by: string) => {
    out += text.slice(copied, at) + by;
    copied = at + 1;
  };
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (inString) {
      if (code === BACKSLASH) i++;
      else if (code === QUOTE) inString = false;
      else if (code < 32) replace(i, " ");
    } else if (code === QUOTE) {
      inString = true;
    } else if (code === COMMA) {
      let next = i + 1;
      while (text.charCodeAt(next) <= 32) next++;
      if (isClose(text.charCodeAt(next))) replace(i, "");
      i = next - 1;
    }
  }
  return out + text.slice(copied);
}

/**
 * Bracket structure of a text. A scan from one "{" also settles every bracket it meets outside
 * a string, so nested or unclosed ones need no scan of their own.
 */
interface Brackets {
  /** Index after the closing bracket, -1 when it never closes, 0 when not scanned yet. */
  ends: Int32Array;
  /** Last comma directly inside the bracket, or 0. */
  commas: Int32Array;
}

/** Returns the number of characters read. */
function scanBrackets(text: string, start: number, { ends, commas }: Brackets): number {
  const stack: number[] = [];
  let inString = false;
  let i = start;
  for (; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (inString) {
      if (code === BACKSLASH) i++;
      else if (code === QUOTE) inString = false;
    } else if (code === QUOTE) {
      inString = true;
    } else if (code === COMMA) {
      commas[stack[stack.length - 1]] = i;
    } else if (isOpen(code)) {
      stack.push(i);
    } else if (isClose(code)) {
      ends[stack.pop()!] = i + 1;
      if (stack.length === 0) return i + 1 - start;
    }
  }
  for (const open of stack) ends[open] = -1;
  return text.length - start;
}

/**
 * Returns the last object that has one of `keys`, so a draft or example inside the
 * reasoning never wins over the final answer.
 */
export function parseLlmJson(raw: string, keys: readonly string[]): Record<string, unknown> | null {
  const text = stripReasoning(raw, true);
  const brackets: Brackets = { ends: new Int32Array(text.length), commas: new Int32Array(text.length) };
  const finders = keys.map((key) => forwardFinder(text, JSON.stringify(key)));
  // Real answers need a few passes. Text built to need one per bracket must not stall the app.
  let budget = 400_000 + 2 * text.length;
  let found: Record<string, unknown> | null = null;
  let pos = text.indexOf("{");
  while (pos !== -1 && budget > 0) {
    let nextKey = Infinity;
    for (const find of finders) {
      const at = find(pos);
      if (at !== -1 && at < nextKey) nextKey = at;
    }
    if (nextKey === Infinity) break;

    if (brackets.ends[pos] === 0) budget -= scanBrackets(text, pos, brackets);
    const closed = brackets.ends[pos] > 0;
    const end = closed ? brackets.ends[pos] : text.length;
    // A truncated object keeps its complete top-level fields.
    const cut = closed ? end : brackets.commas[pos];
    let value: Record<string, unknown> | null = null;
    if (nextKey < cut) {
      const slice = closed ? text.slice(pos, cut) : `${text.slice(pos, cut)}}`;
      budget -= slice.length;
      value = tryParse(slice) ?? tryParse(repair(slice));
      if (value === null) budget -= FAILED_PARSE_COST;
    }
    const usable = value !== null && keys.some((key) => Object.hasOwn(value, key));
    if (usable) found = value;
    pos = text.indexOf("{", usable ? end : pos + 1);
  }
  return found;
}
