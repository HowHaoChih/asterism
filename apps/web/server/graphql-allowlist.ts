/**
 * Operation allowlist for `POST https://api.github.com/graphql`.
 *
 * Mirrors `apps/desktop/src-tauri/src/graphql_allowlist.rs` rule for rule: both return the same
 * refusal code for the same body, and the test suites of both sides share their vectors.
 *
 * The parser covers the executable part of the GraphQL grammar and fails closed. Input that
 * another JSON or GraphQL parser could read differently (duplicate keys, a lone carriage
 * return, ambiguous block string endings) is refused rather than interpreted.
 */

/** The only mutation root fields Asterism sends, both from `githubListsSync.ts` in core. */
export const ALLOWED_GRAPHQL_MUTATIONS: readonly string[] = ["createUserList", "updateUserListsForItem"];

/** UTF-8 bytes. The largest query the app builds is a 40-item batch of a few KB. */
export const MAX_GRAPHQL_QUERY_BYTES = 64 * 1024;
/** Combined nesting of selection sets, list / object values and list types. */
export const MAX_GRAPHQL_DEPTH = 32;

export type GraphqlRefusal =
  | "invalid_json"
  | "unexpected_key"
  | "missing_query"
  | "query_too_large"
  | "invalid_operation_name"
  | "syntax"
  | "too_deep"
  | "duplicate_name"
  | "unknown_fragment"
  | "fragment_cycle"
  | "subscription"
  | "mutation_not_allowed";

class Refused extends Error {
  readonly code: GraphqlRefusal;
  constructor(code: GraphqlRefusal) {
    super(code);
    this.code = code;
  }
}

const BODY_KEYS = new Set(["query", "variables", "operationName"]);
const LONE_SURROGATE_RE = /\p{Surrogate}/u;

/** Keys of the outermost object, duplicates included. `json` must already be valid JSON. */
function topLevelKeys(json: string): string[] {
  const keys: string[] = [];
  let depth = 0;
  let last = "";
  for (let i = 0; i < json.length; i++) {
    const c = json[i];
    if (c === '"') {
      const start = i++;
      while (json[i] !== '"') i += json[i] === "\\" ? 2 : 1;
      if (depth === 1) last = json.slice(start, i + 1);
    } else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") depth--;
    else if (c === ":" && depth === 1) keys.push(JSON.parse(last) as string);
  }
  return keys;
}

/** Returns why a `/graphql` request body must not be forwarded, or null when it may be. */
export function checkGraphqlBody(body: unknown): GraphqlRefusal | null {
  if (typeof body !== "string") return "invalid_json";
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return "invalid_json";
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return "invalid_json";

  const keys = topLevelKeys(body);
  const { query, operationName } = parsed as Record<string, unknown>;
  // Rust strings cannot hold these, so its JSON parser refuses them.
  if ([...keys, query, operationName].some((v) => typeof v === "string" && LONE_SURROGATE_RE.test(v))) {
    return "invalid_json";
  }
  if (new Set(keys).size !== keys.length || keys.some((key) => !BODY_KEYS.has(key))) return "unexpected_key";
  if (typeof query !== "string" || query === "") return "missing_query";
  if (Buffer.byteLength(query, "utf8") > MAX_GRAPHQL_QUERY_BYTES) return "query_too_large";
  if (operationName !== undefined && operationName !== null && typeof operationName !== "string") {
    return "invalid_operation_name";
  }

  try {
    checkDocument(parseDocument(tokenize(query)), operationName ?? null);
    return null;
  } catch (err) {
    if (err instanceof Refused) return err.code;
    throw err;
  }
}

/**
 * The body is checked as UTF-8 JSON, so no header may make GitHub decode it as anything else
 * (a form body, for example, could hide a second `query` inside a JSON string).
 */
export function isAllowedGraphqlHeader(name: string, value: string): boolean {
  const key = name.toLowerCase().replace(/_/g, "-");
  if (key === "content-encoding") return false;
  if (key !== "content-type") return true;
  return /^application\/json(?:; ?charset=utf-8)?$/i.test(value);
}

/* ------------------------------------ lexer ------------------------------------ */

/** Tokens are plain strings: a name or punctuator is itself, literals collapse to one char. */
const NUMBER = "0";
const STRING = '"';

const FORBIDDEN_CHAR_RE = /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]|\r(?!\n)/;
const IGNORED_RE = /(?:[ \t\r\n,]|#[^\r\n]*)+/y;
const PUNCTUATOR_RE = /\.\.\.|[!$():=@[\]{}]/y;
const NAME_RE = /[_A-Za-z][_0-9A-Za-z]*/y;
const NUMBER_RE = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?(?![_0-9A-Za-z.])/y;
const STRING_CHUNK_RE = /[^"\\\r\n]+|\\(?:["\\/bfnrt]|u[0-9A-Fa-f]{4})/y;

/** Index after a block string whose content starts at `i`. */
function skipBlockString(src: string, i: number): number {
  for (;;) {
    const c = src[i];
    if (c === undefined) throw new Refused("syntax");
    if (c === '"' && src.startsWith('"""', i)) {
      // `""""` closes one character earlier or later depending on the lexer.
      if (src[i + 3] === '"') throw new Refused("syntax");
      return i + 3;
    }
    if (c !== "\\") {
      i++;
      continue;
    }
    const start = i;
    while (src[i] === "\\") i++;
    if (src.startsWith('"""', i)) {
      // `\"""` is an escape. After more backslashes, or before another quote, lexers disagree.
      if (i - start > 1 || src[i + 3] === '"') throw new Refused("syntax");
      i += 3;
    }
  }
}

function tokenize(src: string): string[] {
  if (FORBIDDEN_CHAR_RE.test(src)) throw new Refused("syntax");
  const tokens: string[] = [];
  let i = 0;
  const match = (re: RegExp): string => {
    re.lastIndex = i;
    const text = re.exec(src)?.[0] ?? "";
    i += text.length;
    return text;
  };
  for (;;) {
    match(IGNORED_RE);
    if (i >= src.length) return tokens;
    if (src.startsWith('"""', i)) {
      i = skipBlockString(src, i + 3);
      tokens.push(STRING);
    } else if (src[i] === '"') {
      i++;
      while (match(STRING_CHUNK_RE));
      if (src[i++] !== '"') throw new Refused("syntax");
      tokens.push(STRING);
    } else {
      const token = match(PUNCTUATOR_RE) || match(NAME_RE) || (match(NUMBER_RE) && NUMBER);
      if (!token) throw new Refused("syntax");
      tokens.push(token);
    }
  }
}

/* ------------------------------------ parser ------------------------------------ */

/** The fields and fragment spreads that apply directly to one parent object. */
interface Level {
  fields: string[];
  spreads: string[];
}

interface Fragment {
  level: Level;
  /** Every fragment spread inside the definition, at any depth. */
  uses: Set<string>;
}

interface Document {
  /** One entry per operation; null for an anonymous one. */
  operations: (string | null)[];
  fragments: Map<string, Fragment>;
  /** Every selection set that applies to the `Mutation` type. */
  mutationRoots: Level[];
  uses: Set<string>;
}

const isName = (token: string | undefined): token is string => token !== undefined && /^[_A-Za-z]/.test(token);

function parseDocument(tokens: string[]): Document {
  const doc: Document = { operations: [], fragments: new Map(), mutationRoots: [], uses: new Set() };
  let pos = 0;
  let depth = 0;
  let uses = doc.uses;

  const accept = (token: string): boolean => {
    if (tokens[pos] !== token) return false;
    pos++;
    return true;
  };
  const expect = (token: string): void => {
    if (!accept(token)) throw new Refused("syntax");
  };
  const name = (): string => {
    const token = tokens[pos];
    if (!isName(token)) throw new Refused("syntax");
    pos++;
    return token;
  };
  const enter = (): void => {
    if (++depth > MAX_GRAPHQL_DEPTH) throw new Refused("too_deep");
  };

  const value = (): void => {
    if (accept("$")) {
      name();
    } else if (accept("[")) {
      enter();
      while (!accept("]")) value();
      depth--;
    } else if (accept("{")) {
      enter();
      while (!accept("}")) {
        name();
        expect(":");
        value();
      }
      depth--;
    } else if (!accept(NUMBER) && !accept(STRING)) {
      name(); // boolean, null or enum
    }
  };
  const args = (): void => {
    if (!accept("(")) return;
    do {
      name();
      expect(":");
      value();
    } while (!accept(")"));
  };
  const directives = (): void => {
    while (accept("@")) {
      name();
      args();
    }
  };
  const type = (): void => {
    if (accept("[")) {
      enter();
      type();
      expect("]");
      depth--;
    } else {
      name();
    }
    accept("!");
  };
  const variables = (): void => {
    if (!accept("(")) return;
    do {
      expect("$");
      name();
      expect(":");
      type();
      if (accept("=")) value();
      directives();
    } while (!accept(")"));
  };

  /** The level for a type condition; one on `Mutation` is always checked, wherever it is. */
  const levelFor = (condition: string, parent: Level): Level => {
    if (condition === "Subscription") throw new Refused("subscription");
    if (condition !== "Mutation") return parent;
    const level: Level = { fields: [], spreads: [] };
    doc.mutationRoots.push(level);
    return level;
  };

  const selectionSet = (level: Level): void => {
    expect("{");
    enter();
    do {
      if (accept("...")) {
        if (isName(tokens[pos]) && tokens[pos] !== "on") {
          const spread = name();
          level.spreads.push(spread);
          uses.add(spread);
          directives();
        } else {
          const target = accept("on") ? levelFor(name(), level) : level;
          directives();
          selectionSet(target);
        }
      } else {
        let field = name();
        if (accept(":")) field = name(); // the first name was only an alias
        level.fields.push(field);
        args();
        directives();
        if (tokens[pos] === "{") selectionSet({ fields: [], spreads: [] });
      }
    } while (!accept("}"));
    depth--;
  };

  while (pos < tokens.length) {
    const level: Level = { fields: [], spreads: [] };
    if (tokens[pos] === "{") {
      doc.operations.push(null);
      selectionSet(level);
      continue;
    }
    const keyword = name();
    if (keyword === "subscription") throw new Refused("subscription");
    if (keyword === "query" || keyword === "mutation") {
      doc.operations.push(isName(tokens[pos]) ? name() : null);
      if (keyword === "mutation") doc.mutationRoots.push(level);
      variables();
      directives();
      selectionSet(level);
    } else if (keyword === "fragment") {
      const fragmentName = name();
      if (fragmentName === "on") throw new Refused("syntax");
      expect("on");
      const target = levelFor(name(), level);
      if (doc.fragments.has(fragmentName)) throw new Refused("duplicate_name");
      const fragment: Fragment = { level: target, uses: new Set() };
      doc.fragments.set(fragmentName, fragment);
      uses = fragment.uses;
      directives();
      selectionSet(target);
      uses = doc.uses;
    } else {
      throw new Refused("syntax"); // type system definitions are not executable
    }
  }
  if (doc.operations.length === 0) throw new Refused("syntax");
  return doc;
}

/* ------------------------------------ rules ------------------------------------ */

function hasFragmentCycle(fragments: Map<string, Fragment>): boolean {
  const incoming = new Map<string, number>();
  for (const { uses } of fragments.values()) {
    for (const used of uses) incoming.set(used, (incoming.get(used) ?? 0) + 1);
  }
  const ready = [...fragments.keys()].filter((key) => !incoming.has(key));
  let resolved = 0;
  for (let key = ready.pop(); key !== undefined; key = ready.pop()) {
    resolved++;
    for (const used of fragments.get(key)?.uses ?? []) {
      const left = (incoming.get(used) ?? 0) - 1;
      incoming.set(used, left);
      if (left === 0) ready.push(used);
    }
  }
  return resolved < fragments.size;
}

function checkDocument(doc: Document, operationName: string | null): void {
  const { operations, fragments } = doc;
  // An anonymous operation is only valid alone, so two of them count as duplicates as well.
  if (operations.length > 1 && (operations.includes(null) || new Set(operations).size < operations.length)) {
    throw new Refused("duplicate_name");
  }
  for (const uses of [doc.uses, ...[...fragments.values()].map((f) => f.uses)]) {
    for (const used of uses) if (!fragments.has(used)) throw new Refused("unknown_fragment");
  }
  if (hasFragmentCycle(fragments)) throw new Refused("fragment_cycle");

  // Every mutation is checked, not only the one `operationName` selects.
  const pending = [...doc.mutationRoots];
  const expanded = new Set<string>();
  for (let level = pending.pop(); level; level = pending.pop()) {
    for (const field of level.fields) {
      if (field !== "__typename" && !ALLOWED_GRAPHQL_MUTATIONS.includes(field)) {
        throw new Refused("mutation_not_allowed");
      }
    }
    for (const spread of level.spreads) {
      const fragment = fragments.get(spread);
      if (!fragment || expanded.has(spread)) continue;
      expanded.add(spread);
      pending.push(fragment.level);
    }
  }
  if (operationName !== null && !operations.includes(operationName)) throw new Refused("invalid_operation_name");
}
