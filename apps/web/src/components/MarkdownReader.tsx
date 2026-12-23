import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

/** Hard ceiling on the source we are willing to render. Longer READMEs are cut here. */
export const MAX_MARKDOWN_CHARS = 40_000;

/** A backtick, written as an escape so the fence rule stays readable in source. */
const TICK = "\u0060";
const FENCE = TICK + TICK + TICK;

/* -------------------------------------------------------------------------- */
/* URL safety                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Only http(s) may become an anchor. Every other scheme (javascript, data, vbscript,
 * file, ...) degrades to plain text before anything is rendered.
 */
function safeHref(raw: string): string | null {
  const url = raw.trim();
  if (!url) return null;
  for (const char of url) {
    const code = char.codePointAt(0) ?? 0;
    // Control characters could smuggle a second URL past the scheme check.
    if (code < 32 || code === 127) return null;
  }
  const lower = url.toLowerCase();
  if (!lower.startsWith("https://") && !lower.startsWith("http://")) return null;
  return url;
}

/* -------------------------------------------------------------------------- */
/* Inline parsing                                                             */
/* -------------------------------------------------------------------------- */

type InlineNode =
  | { kind: "text"; value: string }
  | { kind: "code"; value: string }
  | { kind: "strong"; children: InlineNode[] }
  | { kind: "em"; children: InlineNode[] }
  | { kind: "link"; href: string; children: InlineNode[] };

type MarkKind = "strong" | "em";

interface MarkToken {
  kind: "mark";
  mark: MarkKind;
  /** The run may open a span: the next character is not a space. */
  opens: boolean;
  /** The run may close a span: the previous character is not a space. */
  closes: boolean;
}

type InlineToken =
  | { kind: "text"; value: string }
  | { kind: "code"; value: string }
  | MarkToken
  | { kind: "link"; href: string; label: string };

/** Tags dropped together with their content: they carry code, not prose. */
const VOIDLESS_DANGEROUS_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "template",
  "noscript",
  "textarea",
  "title",
]);

/** Tags dropped on their own: they pull in a resource. */
const VOID_DANGEROUS_TAGS = new Set([
  "img",
  "link",
  "meta",
  "base",
  "input",
  "source",
  "video",
  "audio",
  "form",
  "button",
]);

const DANGEROUS_TAGS = new Set([...VOIDLESS_DANGEROUS_TAGS, ...VOID_DANGEROUS_TAGS]);

function isSpace(char: string | undefined): boolean {
  return char === undefined || char === " " || char === "\t" || char === "\n";
}

/** For each index, the next index of the given character at or after it, or -1. */
function nextIndexMap(text: string, char: string): Int32Array {
  const map = new Int32Array(text.length + 1).fill(-1);
  let next = -1;
  for (let i = text.length - 1; i >= 0; i--) {
    if (text[i] === char) next = i;
    map[i] = next;
  }
  map[text.length] = -1;
  return map;
}

/** The end of the run of backticks that starts at the given index. */
function runEnd(text: string, from: number): number {
  let end = from;
  while (end < text.length && text[end] === TICK) end++;
  return end;
}

/**
 * Maps the start of every backtick run to the start of the next run of the same length, so an
 * inline code span is found without scanning the rest of the text again.
 */
function pairBackticks(text: string): Map<number, number> {
  const starts: number[] = [];
  for (let i = text.indexOf(TICK); i !== -1; i = text.indexOf(TICK, runEnd(text, i))) {
    starts.push(i);
  }
  const closers = new Map<number, number>();
  const nextOfLength = new Map<number, number>();
  for (let i = starts.length - 1; i >= 0; i--) {
    const length = runEnd(text, starts[i]) - starts[i];
    const closer = nextOfLength.get(length);
    if (closer !== undefined) closers.set(starts[i], closer);
    nextOfLength.set(length, starts[i]);
  }
  return closers;
}

/**
 * Finds the end of a dangerous tag. The whole element goes: the tags that carry code take
 * their content with them, the ones that pull in a resource are dropped alone.
 */
function skipDangerousTag(text: string, lower: string, from: number): number | null {
  let cursor = from + 1;
  if (text[cursor] === "/") cursor++;
  const nameStart = cursor;
  while (cursor < text.length) {
    const char = text[cursor];
    const isWord =
      (char >= "a" && char <= "z") || (char >= "0" && char <= "9") || char === "-";
    if (!isWord) break;
    cursor++;
  }
  if (cursor === nameStart) return null;
  const name = lower.slice(nameStart, cursor);
  if (!DANGEROUS_TAGS.has(name)) return null;
  const close = text.indexOf(">", cursor);
  if (close === -1) return null;
  if (!VOIDLESS_DANGEROUS_TAGS.has(name)) return close + 1;
  const closing = lower.indexOf("</" + name, close + 1);
  if (closing === -1) return text.length;
  const closingEnd = text.indexOf(">", closing);
  return closingEnd === -1 ? text.length : closingEnd + 1;
}

function tokenizeInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const lower = text.toLowerCase();
  const closers = pairBackticks(text);
  const nextBracket = nextIndexMap(text, "]");
  const nextParen = nextIndexMap(text, ")");
  let plainFrom = 0;

  const flush = (to: number): void => {
    if (to > plainFrom) tokens.push({ kind: "text", value: text.slice(plainFrom, to) });
  };

  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === TICK) {
      const end = runEnd(text, i);
      const closer = closers.get(i);
      if (closer !== undefined) {
        flush(i);
        tokens.push({ kind: "code", value: text.slice(end, closer) });
        plainFrom = closer + (end - i);
        i = plainFrom;
        continue;
      }
      i = end;
      continue;
    }
    if (char === "*") {
      let end = i;
      while (end < text.length && text[end] === "*") end++;
      const mark: MarkKind = end - i >= 2 ? "strong" : "em";
      const before = text[i - 1];
      const after = text[end];
      flush(i);
      tokens.push({
        kind: "mark",
        mark,
        opens: !isSpace(after) && !")]}".includes(after),
        closes: !isSpace(before) && !"([{/".includes(before),
      });
      plainFrom = end;
      i = end;
      continue;
    }
    if (char === "[") {
      const closeBracket = nextBracket[i];
      if (closeBracket !== -1 && text[closeBracket + 1] === "(") {
        const open = closeBracket + 1;
        const closeParen = nextParen[open];
        if (closeParen !== -1) {
          const label = text.slice(i + 1, closeBracket);
          const href = safeHref(text.slice(open + 1, closeParen));
          flush(i);
          if (href) {
            tokens.push({ kind: "link", href, label });
          } else {
            // A rejected scheme degrades to plain text: the label stays, the URL is dropped.
            tokens.push({ kind: "text", value: label });
          }
          plainFrom = closeParen + 1;
          i = plainFrom;
          continue;
        }
      }
      i++;
      continue;
    }
    if (char === "<") {
      const skip = skipDangerousTag(text, lower, i);
      if (skip !== null) {
        flush(i);
        plainFrom = skip;
        i = skip;
        continue;
      }
      i++;
      continue;
    }
    i++;
  }
  flush(text.length);
  return tokens;
}

function parseInline(text: string, depth = 0): InlineNode[] {
  const tokens = tokenizeInline(text);
  const root: InlineNode[] = [];
  const stack: Array<{ mark: MarkKind; node: InlineNode; children: InlineNode[] }> = [];
  const current = (): InlineNode[] => (stack.length ? stack[stack.length - 1].children : root);

  for (const token of tokens) {
    if (token.kind === "text" || token.kind === "code") {
      current().push({ kind: token.kind, value: token.value });
      continue;
    }
    if (token.kind === "link") {
      const children =
        depth >= 2
          ? [{ kind: "text" as const, value: token.label }]
          : parseInline(token.label, depth + 1);
      current().push({ kind: "link", href: token.href, children });
      continue;
    }
    const top = stack[stack.length - 1];
    if (top && top.mark === token.mark && token.closes) {
      stack.pop();
      continue;
    }
    if (token.opens) {
      const children: InlineNode[] = [];
      const node = { kind: token.mark, children } as InlineNode;
      current().push(node);
      stack.push({ mark: token.mark, node, children });
      continue;
    }
    current().push({ kind: "text", value: token.mark === "strong" ? "**" : "*" });
  }

  // Marks that were never closed stay the text they are.
  while (stack.length) {
    const open = stack.pop()!;
    const marker = open.mark === "strong" ? "**" : "*";
    const parent = stack.length ? stack[stack.length - 1].children : root;
    const index = parent.indexOf(open.node);
    if (index === -1) open.children.unshift({ kind: "text", value: marker });
    else parent.splice(index, 1, { kind: "text", value: marker }, ...open.children);
  }
  return root;
}

/* -------------------------------------------------------------------------- */
/* Block parsing                                                              */
/* -------------------------------------------------------------------------- */

type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "code"; lang: string; code: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "table"; headers: string[]; rows: string[][] }
  | { kind: "rule" };

function isFence(line: string): boolean {
  return line.trimStart().startsWith(FENCE);
}

function isLanguageChar(char: string): boolean {
  return (
    (char >= "a" && char <= "z") ||
    (char >= "A" && char <= "Z") ||
    (char >= "0" && char <= "9") ||
    char === "+" ||
    char === "#" ||
    char === "." ||
    char === "_" ||
    char === "-"
  );
}

function fenceLanguage(info: string): string {
  const word = info.trim().split(/\s+/)[0] ?? "";
  if (!word || word.length > 24) return "";
  for (const char of word) if (!isLanguageChar(char)) return "";
  return word;
}

function parseHeading(line: string): { level: number; text: string } | null {
  let level = 0;
  while (level < line.length && line[level] === "#") level++;
  if (level === 0 || level > 4) return null;
  if (line[level] !== " ") return null;
  return { level, text: line.slice(level + 1).trim() };
}

function isRule(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 3) return false;
  const char = trimmed[0];
  if (char !== "-" && char !== "*" && char !== "_") return false;
  for (const current of trimmed) if (current !== char) return false;
  return true;
}

function parseListItem(line: string): { ordered: boolean; text: string } | null {
  const trimmed = line.trim();
  if (trimmed.length < 2) return null;
  const first = trimmed[0];
  if ((first === "-" || first === "*" || first === "+") && trimmed[1] === " ") {
    return { ordered: false, text: trimmed.slice(2).trim() };
  }
  if (first >= "0" && first <= "9") {
    let index = 1;
    while (index < trimmed.length && trimmed[index] >= "0" && trimmed[index] <= "9") index++;
    if (index < trimmed.length && trimmed[index] === "." && trimmed[index + 1] === " ") {
      return { ordered: true, text: trimmed.slice(index + 2).trim() };
    }
  }
  return null;
}

function splitTableRow(line: string): string[] {
  const cells = line.trim().split("|");
  if (cells.length && cells[0].trim() === "") cells.shift();
  if (cells.length && cells[cells.length - 1].trim() === "") cells.pop();
  return cells.map((cell) => cell.trim());
}

function isDelimiterRow(line: string): boolean {
  if (!line.includes("|")) return false;
  const cells = splitTableRow(line);
  if (!cells.length) return false;
  return cells.every((cell) => {
    let value = cell;
    if (value.startsWith(":")) value = value.slice(1);
    if (value.endsWith(":")) value = value.slice(0, -1);
    if (!value.length) return false;
    for (const char of value) if (char !== "-") return false;
    return true;
  });
}

function startsBlock(line: string, next: string | undefined): boolean {
  if (!line.trim()) return true;
  if (isFence(line)) return true;
  if (parseHeading(line)) return true;
  if (isRule(line)) return true;
  if (parseListItem(line)) return true;
  if (line.trim().startsWith(">")) return true;
  if (line.includes("|") && next !== undefined && isDelimiterRow(next)) return true;
  return false;
}

function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index++;
      continue;
    }

    if (isFence(line)) {
      const info = line.trimStart().slice(FENCE.length);
      const body: string[] = [];
      let cursor = index + 1;
      let closed = false;
      while (cursor < lines.length) {
        if (isFence(lines[cursor])) {
          closed = true;
          cursor++;
          break;
        }
        body.push(lines[cursor]);
        cursor++;
      }
      blocks.push({ kind: "code", lang: fenceLanguage(info), code: body.join("\n") });
      index = cursor;
      if (!closed) break;
      continue;
    }

    const heading = parseHeading(line);
    if (heading) {
      blocks.push({ kind: "heading", level: heading.level, text: heading.text });
      index++;
      continue;
    }

    if (isRule(line)) {
      blocks.push({ kind: "rule" });
      index++;
      continue;
    }

    const item = parseListItem(line);
    if (item) {
      const items: string[] = [item.text];
      let cursor = index + 1;
      while (cursor < lines.length) {
        const next = parseListItem(lines[cursor]);
        if (!next || next.ordered !== item.ordered) break;
        items.push(next.text);
        cursor++;
      }
      blocks.push({ kind: "list", ordered: item.ordered, items });
      index = cursor;
      continue;
    }

    if (line.trim().startsWith(">")) {
      const quoted: string[] = [];
      let cursor = index;
      while (cursor < lines.length && lines[cursor].trim().startsWith(">")) {
        quoted.push(lines[cursor].trim().replace(/^>\s?/, ""));
        cursor++;
      }
      blocks.push({ kind: "quote", text: quoted.join("\n") });
      index = cursor;
      continue;
    }

    const next = lines[index + 1];
    if (line.includes("|") && next !== undefined && isDelimiterRow(next)) {
      const headers = splitTableRow(line);
      const rows: string[][] = [];
      let cursor = index + 2;
      while (cursor < lines.length && lines[cursor].includes("|") && lines[cursor].trim()) {
        rows.push(splitTableRow(lines[cursor]));
        cursor++;
      }
      blocks.push({ kind: "table", headers, rows });
      index = cursor;
      continue;
    }

    const paragraph: string[] = [line];
    let cursor = index + 1;
    while (cursor < lines.length && !startsBlock(lines[cursor], lines[cursor + 1])) {
      paragraph.push(lines[cursor]);
      cursor++;
    }
    blocks.push({ kind: "paragraph", text: paragraph.join("\n") });
    index = cursor;
  }

  return blocks;
}

/* -------------------------------------------------------------------------- */
/* Rendering                                                                  */
/* -------------------------------------------------------------------------- */

const INLINE_CODE_CLASS =
  "rounded-[var(--radius-xs)] bg-[var(--well-bg)] px-1 py-0.5 font-mono text-[0.85em] text-[var(--ink-primary)]";

const LINK_CLASS =
  "text-[var(--signal-accent)] underline decoration-[var(--border-strong)] underline-offset-2 hover:decoration-[var(--signal-accent)]";

function renderInline(nodes: InlineNode[], keyPrefix: string): ReactNode[] {
  return nodes.map((node, index) => {
    const key = keyPrefix + "-" + index;
    if (node.kind === "text") {
      const parts = node.value.split("\n");
      return (
        <Fragment key={key}>
          {parts.map((part, partIndex) => (
            <Fragment key={key + "-t" + partIndex}>
              {partIndex > 0 ? <br /> : null}
              {part}
            </Fragment>
          ))}
        </Fragment>
      );
    }
    if (node.kind === "code") {
      return (
        <code key={key} className={INLINE_CODE_CLASS}>
          {node.value}
        </code>
      );
    }
    if (node.kind === "strong") {
      return (
        <strong key={key} className="font-semibold text-[var(--ink-primary)]">
          {renderInline(node.children, key)}
        </strong>
      );
    }
    if (node.kind === "em") {
      return (
        <em key={key} className="italic text-[var(--ink-primary)]">
          {renderInline(node.children, key)}
        </em>
      );
    }
    return (
      <a key={key} href={node.href} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
        {renderInline(node.children, key)}
      </a>
    );
  });
}

const HEADING_CLASS: Record<number, string> = {
  1: "mt-6 mb-3 text-xl font-semibold tracking-tight text-[var(--ink-primary)]",
  2: "mt-6 mb-2 text-lg font-semibold tracking-tight text-[var(--ink-primary)]",
  3: "mt-5 mb-2 text-base font-semibold text-[var(--ink-primary)]",
  4: "mt-4 mb-2 text-sm font-semibold text-[var(--ink-primary)]",
};

export interface MarkdownReaderLabels {
  copy: string;
  copied: string;
  copyFailed: string;
  /** Accessible name of the copy button; the visible text alone does not say what is copied. */
  copyCode: string;
  truncated: string;
  /** Names of the scrollable regions, which keyboard users can focus. */
  table: string;
  code: string;
}

const DEFAULT_LABELS: MarkdownReaderLabels = {
  copy: "Copy",
  copied: "Copied",
  copyFailed: "Copy failed",
  copyCode: "Copy code",
  truncated: "Content truncated for performance.",
  table: "Table",
  code: "Code",
};

function CodeBlock({
  lang,
  code,
  labels,
}: {
  lang: string;
  code: string;
  labels: MarkdownReaderLabels;
}) {
  const [state, setState] = useState<"idle" | "copied" | "error">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async (): Promise<void> => {
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    if (!clipboard?.writeText) {
      setState("error");
      return;
    }
    try {
      await clipboard.writeText(code);
      setState("copied");
    } catch {
      setState("error");
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 1800);
  };

  return (
    <figure className="my-3 overflow-hidden rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--field-bg)]">
      <figcaption className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-1.5">
        <span className="font-mono text-[11px] uppercase tracking-wide text-[var(--ink-muted)]">
          {lang || "text"}
        </span>
        <button
          type="button"
          onClick={() => {
            void copy();
          }}
          aria-label={state === "copied" ? labels.copied : labels.copyCode}
          className="rounded-[var(--radius-xs)] border border-[var(--border)] px-2 py-1 text-[11px] text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
        >
          <span aria-live="polite">
            {state === "copied" ? labels.copied : state === "error" ? labels.copyFailed : labels.copy}
          </span>
        </button>
      </figcaption>
      <pre
        tabIndex={0}
        role="region"
        aria-label={lang ? `${labels.code} · ${lang}` : labels.code}
        className="overflow-x-auto px-3 py-2.5 font-mono text-[13px] leading-relaxed text-[var(--ink-primary)]"
      >
        <code>{code}</code>
      </pre>
    </figure>
  );
}

export interface MarkdownReaderProps {
  /** The Markdown source. Anything that is not Markdown stays plain text. */
  markdown: string;
  className?: string;
  /** Overrides the truncation ceiling. */
  maxChars?: number;
  /** Localized interface texts; English by default. */
  labels?: MarkdownReaderLabels;
  /** Lowers every heading by this many levels (at most h6), below the page's own headings. */
  headingOffset?: number;
}

/**
 * A Markdown reader that never trusts its input: no HTML is ever injected, links outside
 * http(s) are not links, and scripts are dropped before anything is rendered.
 */
export function MarkdownReader({
  markdown,
  className,
  maxChars = MAX_MARKDOWN_CHARS,
  labels = DEFAULT_LABELS,
  headingOffset = 0,
}: MarkdownReaderProps) {
  const source = typeof markdown === "string" ? markdown : "";
  const { blocks, truncated } = useMemo(() => {
    const cut = source.length > maxChars ? source.slice(0, maxChars) : source;
    return {
      blocks: parseBlocks(cut.split(/\r\n|\r|\n/)),
      truncated: source.length > maxChars,
    };
  }, [source, maxChars]);

  return (
    <div
      className={(
        "min-w-0 text-[14px] leading-relaxed text-[var(--ink-secondary)] " + (className ?? "")
      ).trim()}
    >
      {blocks.map((block, index) => {
        const key = "block-" + index;
        if (block.kind === "heading") {
          const Tag = ("h" + Math.min(6, block.level + headingOffset)) as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
          return (
            <Tag key={key} className={HEADING_CLASS[block.level]}>
              {renderInline(parseInline(block.text), key)}
            </Tag>
          );
        }
        if (block.kind === "paragraph") {
          return (
            <p key={key} className="my-2 break-words whitespace-pre-wrap">
              {renderInline(parseInline(block.text), key)}
            </p>
          );
        }
        if (block.kind === "code") {
          return <CodeBlock key={key} lang={block.lang} code={block.code} labels={labels} />;
        }
        if (block.kind === "list") {
          const items = block.items.map((entry, itemIndex) => (
            <li key={key + "-" + itemIndex} className="my-1 break-words">
              {renderInline(parseInline(entry), key + "-" + itemIndex)}
            </li>
          ));
          return block.ordered ? (
            <ol
              key={key}
              className="my-2 list-decimal space-y-1 pl-5 marker:text-[var(--ink-muted)]"
            >
              {items}
            </ol>
          ) : (
            <ul key={key} className="my-2 list-disc space-y-1 pl-5 marker:text-[var(--ink-muted)]">
              {items}
            </ul>
          );
        }
        if (block.kind === "quote") {
          return (
            <blockquote
              key={key}
              className="my-3 border-l-2 border-[var(--border-strong)] pl-3 text-[var(--ink-muted)]"
            >
              {renderInline(parseInline(block.text), key)}
            </blockquote>
          );
        }
        if (block.kind === "table") {
          return (
            <div
              key={key}
              tabIndex={0}
              role="region"
              aria-label={labels.table}
              className="my-3 overflow-x-auto rounded-[var(--radius-md)] border border-[var(--border)]"
            >
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-[var(--border)] bg-[var(--well-bg)]">
                    {block.headers.map((header, headerIndex) => (
                      <th
                        key={key + "-h" + headerIndex}
                        className="px-3 py-2 text-[12px] font-semibold text-[var(--ink-primary)]"
                      >
                        {renderInline(parseInline(header), key + "-h" + headerIndex)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rowIndex) => (
                    <tr
                      key={key + "-r" + rowIndex}
                      className="border-b border-[var(--divider)] last:border-0"
                    >
                      {block.headers.map((_, cellIndex) => {
                        const cellKey = key + "-r" + rowIndex + "c" + cellIndex;
                        return (
                          <td
                            key={cellKey}
                            className="px-3 py-2 align-top text-[var(--ink-secondary)]"
                          >
                            {renderInline(parseInline(row[cellIndex] ?? ""), cellKey)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return <hr key={key} className="my-4 border-[var(--divider)]" />;
      })}
      {truncated ? (
        <p role="status" className="my-3 text-[12px] italic text-[var(--ink-faint)]">
          {labels.truncated}
        </p>
      ) : null}
    </div>
  );
}

export default MarkdownReader;
