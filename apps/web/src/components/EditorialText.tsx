import { Fragment, type ReactElement, type ReactNode } from "react";

type Token =
  | { kind: "text"; value: string }
  | { kind: "code"; value: string }
  /** `**`, with the sides it may stand on. */
  | { kind: "mark"; opens: boolean; closes: boolean };

const isSpace = (char: string | undefined) => char === undefined || /\s/.test(char);

/** End of the run of `char` that starts at `from`. */
function runEnd(text: string, from: number, char: string): number {
  let end = from;
  while (text[end] === char) end++;
  return end;
}

/**
 * For each run of backticks, the start of the next run of the same length. Filled from the right
 * in one pass, so that unclosed backticks never cause a second search through the text.
 */
function pairBackticks(text: string): Map<number, number> {
  const starts: number[] = [];
  for (let i = text.indexOf("`"); i !== -1; i = text.indexOf("`", runEnd(text, i, "`"))) {
    starts.push(i);
  }
  const closers = new Map<number, number>();
  const nextOfLength = new Map<number, number>();
  for (let i = starts.length - 1; i >= 0; i--) {
    const length = runEnd(text, starts[i], "`") - starts[i];
    const closer = nextOfLength.get(length);
    if (closer !== undefined) closers.set(starts[i], closer);
    nextOfLength.set(length, starts[i]);
  }
  return closers;
}

function tokenize(text: string): Token[] {
  const closers = pairBackticks(text);
  const tokens: Token[] = [];
  let plainFrom = 0;
  const push = (token: Token, from: number, to: number) => {
    if (from > plainFrom) tokens.push({ kind: "text", value: text.slice(plainFrom, from) });
    tokens.push(token);
    plainFrom = to;
  };
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char !== "`" && char !== "*") {
      i++;
      continue;
    }
    const end = runEnd(text, i, char);
    if (char === "`") {
      const closer = closers.get(i);
      const code = closer === undefined ? "" : text.slice(end, closer).trim();
      if (closer !== undefined && code) {
        const next = closer + (end - i);
        push({ kind: "code", value: code }, i, next);
        i = next;
        continue;
      }
    } else if (end - i === 2) {
      const before = text[i - 1];
      const after = text[end];
      // Looser than CommonMark, which leaves "**注意：**這是" unformatted; the brackets and the
      // slash still keep `f(**a), g(**b)` and `src/**/*.ts` as they are.
      const opens = !isSpace(after) && !")]}".includes(after);
      const closes = !isSpace(before) && !"([{/".includes(before);
      push({ kind: "mark", opens, closes }, i, end);
    }
    i = end;
  }
  if (plainFrom < text.length) tokens.push({ kind: "text", value: text.slice(plainFrom) });
  return tokens;
}

export interface EditorialTextProps {
  children: string;
  /** Renders the literal parts, for text that needs more than its characters. */
  renderText?: (text: string) => ReactNode;
}

/**
 * Model-written prose with its two inline marks set in type: `code` and **bold**. Everything else,
 * unclosed marks and HTML included, stays the text it is. Runs in linear time.
 */
export function EditorialText({ children: text, renderText = (part) => part }: EditorialTextProps) {
  if (!text.includes("`") && !text.includes("**")) return <>{renderText(text)}</>;

  // Literal parts stay strings until the end, and neighbours become one: a text full of unpaired
  // marks is then a single node instead of thousands.
  let done: Array<string | ReactElement> = [];
  /** What follows a `**` that is still open; null outside of one. */
  let bold: Array<string | ReactElement> | null = null;
  const add = (part: string | ReactElement) => {
    const list = bold ?? done;
    const last = list.at(-1);
    if (typeof part === "string" && typeof last === "string") list[list.length - 1] = last + part;
    else list.push(part);
  };
  const typeset = (parts: Array<string | ReactElement>) =>
    parts.map((part, i) =>
      typeof part === "string" ? <Fragment key={`text-${i}`}>{renderText(part)}</Fragment> : part,
    );

  for (const [key, token] of tokenize(text).entries()) {
    if (token.kind === "text") {
      add(token.value);
    } else if (token.kind === "code") {
      add(
        <code key={key} className="editorial-inline-code">
          {renderText(token.value)}
        </code>,
      );
    } else if (bold && token.closes) {
      const content = typeset(bold);
      bold = null;
      add(
        <strong key={key} className="font-semibold text-[var(--ink-primary)]">
          {content}
        </strong>,
      );
    } else if (!bold && token.opens) {
      bold = [];
    } else {
      add("**");
    }
  }
  // Never closed: the marks are text after all.
  if (bold) done = [...done, "**", ...bold];
  return <>{typeset(done)}</>;
}
