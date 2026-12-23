//! Operation allowlist for `POST https://api.github.com/graphql`.
//!
//! Mirrors `apps/web/server/graphql-allowlist.ts` rule for rule: both return the same refusal
//! code for the same body. The cases in the test module below are also read and run by
//! `apps/web/tests/graphql-allowlist.test.ts`.
//!
//! The parser covers the executable part of the GraphQL grammar and fails closed. Input that
//! another JSON or GraphQL parser could read differently (duplicate keys, a lone carriage
//! return, ambiguous block string endings) is refused rather than interpreted.

use std::collections::{HashMap, HashSet};
use std::fmt;

use serde::de::{Deserialize, Deserializer, IgnoredAny, MapAccess, SeqAccess, Visitor};

/// The only mutation root fields Asterism sends, both from `githubListsSync.ts` in core.
pub const ALLOWED_GRAPHQL_MUTATIONS: &[&str] = &["createUserList", "updateUserListsForItem"];

/// UTF-8 bytes. The largest query the app builds is a 40-item batch of a few KB.
pub const MAX_GRAPHQL_QUERY_BYTES: usize = 64 * 1024;
/// Combined nesting of selection sets, list / object values and list types.
pub const MAX_GRAPHQL_DEPTH: usize = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GraphqlRefusal {
    InvalidJson,
    UnexpectedKey,
    MissingQuery,
    QueryTooLarge,
    InvalidOperationName,
    Syntax,
    TooDeep,
    DuplicateName,
    UnknownFragment,
    FragmentCycle,
    Subscription,
    MutationNotAllowed,
}

impl GraphqlRefusal {
    pub fn code(self) -> &'static str {
        match self {
            Self::InvalidJson => "invalid_json",
            Self::UnexpectedKey => "unexpected_key",
            Self::MissingQuery => "missing_query",
            Self::QueryTooLarge => "query_too_large",
            Self::InvalidOperationName => "invalid_operation_name",
            Self::Syntax => "syntax",
            Self::TooDeep => "too_deep",
            Self::DuplicateName => "duplicate_name",
            Self::UnknownFragment => "unknown_fragment",
            Self::FragmentCycle => "fragment_cycle",
            Self::Subscription => "subscription",
            Self::MutationNotAllowed => "mutation_not_allowed",
        }
    }
}

type Checked<T> = Result<T, GraphqlRefusal>;

/* ------------------------------------ body ------------------------------------ */

/// A JSON value of which only strings matter.
#[derive(Default)]
enum Field {
    #[default]
    Null,
    Text(String),
    Other,
}

impl<'de> Deserialize<'de> for Field {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct FieldVisitor;
        impl<'de> Visitor<'de> for FieldVisitor {
            type Value = Field;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a JSON value")
            }
            fn visit_unit<E>(self) -> Result<Field, E> {
                Ok(Field::Null)
            }
            fn visit_str<E>(self, v: &str) -> Result<Field, E> {
                Ok(Field::Text(v.to_owned()))
            }
            fn visit_bool<E>(self, _: bool) -> Result<Field, E> {
                Ok(Field::Other)
            }
            fn visit_i64<E>(self, _: i64) -> Result<Field, E> {
                Ok(Field::Other)
            }
            fn visit_u64<E>(self, _: u64) -> Result<Field, E> {
                Ok(Field::Other)
            }
            fn visit_f64<E>(self, _: f64) -> Result<Field, E> {
                Ok(Field::Other)
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Field, A::Error> {
                while seq.next_element::<IgnoredAny>()?.is_some() {}
                Ok(Field::Other)
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Field, A::Error> {
                while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
                Ok(Field::Other)
            }
        }
        deserializer.deserialize_any(FieldVisitor)
    }
}

/// The outermost object. `serde_json::Value` would silently keep the last of two equal keys.
#[derive(Default)]
struct Body {
    query: Field,
    operation_name: Field,
    unexpected_key: bool,
}

impl<'de> Deserialize<'de> for Body {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct BodyVisitor;
        impl<'de> Visitor<'de> for BodyVisitor {
            type Value = Body;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a JSON object")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Body, A::Error> {
                let mut body = Body::default();
                let mut seen = HashSet::new();
                while let Some(key) = map.next_key::<String>()? {
                    match key.as_str() {
                        "query" => body.query = map.next_value()?,
                        "operationName" => body.operation_name = map.next_value()?,
                        other => {
                            body.unexpected_key |= other != "variables";
                            map.next_value::<IgnoredAny>()?;
                        }
                    }
                    body.unexpected_key |= !seen.insert(key);
                }
                Ok(body)
            }
        }
        deserializer.deserialize_map(BodyVisitor)
    }
}

/// Decides whether a `/graphql` request body may be forwarded.
pub fn check_graphql_body(body: Option<&str>) -> Checked<()> {
    let body: Body = body
        .and_then(|raw| serde_json::from_str(raw).ok())
        .ok_or(GraphqlRefusal::InvalidJson)?;
    if body.unexpected_key {
        return Err(GraphqlRefusal::UnexpectedKey);
    }
    let query = match body.query {
        Field::Text(query) if !query.is_empty() => query,
        _ => return Err(GraphqlRefusal::MissingQuery),
    };
    if query.len() > MAX_GRAPHQL_QUERY_BYTES {
        return Err(GraphqlRefusal::QueryTooLarge);
    }
    let operation_name = match body.operation_name {
        Field::Null => None,
        Field::Text(name) => Some(name),
        Field::Other => return Err(GraphqlRefusal::InvalidOperationName),
    };
    let tokens = tokenize(&query)?;
    check_document(&Parser::parse(&tokens)?, operation_name.as_deref())
}

/// The body is checked as UTF-8 JSON, so no header may make GitHub decode it as anything else
/// (a form body, for example, could hide a second `query` inside a JSON string).
pub fn is_allowed_graphql_header(name: &str, value: &str) -> bool {
    match name.to_ascii_lowercase().replace('_', "-").as_str() {
        "content-encoding" => false,
        "content-type" => matches!(
            value.to_ascii_lowercase().as_str(),
            "application/json" | "application/json;charset=utf-8" | "application/json; charset=utf-8"
        ),
        _ => true,
    }
}

/* ------------------------------------ lexer ------------------------------------ */

/// Tokens are plain slices: a name or punctuator is itself, literals collapse to one char.
const NUMBER: &str = "0";
const STRING: &str = "\"";

const TRIPLE_QUOTE: &[u8] = b"\"\"\"";

fn is_name_start(b: u8) -> bool {
    b.is_ascii_alphabetic() || b == b'_'
}

fn is_name_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// Index of the first byte at or after `i` that does not satisfy `pred`.
fn skip_while(src: &[u8], mut i: usize, pred: impl Fn(u8) -> bool) -> usize {
    while src.get(i).is_some_and(|b| pred(*b)) {
        i += 1;
    }
    i
}

fn starts_at(src: &[u8], i: usize, prefix: &[u8]) -> bool {
    src.get(i..).is_some_and(|rest| rest.starts_with(prefix))
}

/// Index after a block string whose content starts at `i`.
fn skip_block_string(src: &[u8], mut i: usize) -> Checked<usize> {
    loop {
        match src.get(i) {
            None => return Err(GraphqlRefusal::Syntax),
            Some(b'"') if starts_at(src, i, TRIPLE_QUOTE) => {
                // `""""` closes one character earlier or later depending on the lexer.
                if src.get(i + 3) == Some(&b'"') {
                    return Err(GraphqlRefusal::Syntax);
                }
                return Ok(i + 3);
            }
            Some(b'\\') => {
                let start = i;
                i = skip_while(src, i, |b| b == b'\\');
                if starts_at(src, i, TRIPLE_QUOTE) {
                    // `\"""` is an escape. After more backslashes, or before another quote,
                    // lexers disagree.
                    if i - start > 1 || src.get(i + 3) == Some(&b'"') {
                        return Err(GraphqlRefusal::Syntax);
                    }
                    i += 3;
                }
            }
            Some(_) => i += 1,
        }
    }
}

/// Index after a quoted string whose content starts at `i`.
fn skip_string(src: &[u8], mut i: usize) -> Checked<usize> {
    loop {
        match src.get(i) {
            Some(b'"') => return Ok(i + 1),
            Some(b'\\') => match src.get(i + 1) {
                Some(b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't') => i += 2,
                Some(b'u')
                    if src
                        .get(i + 2..i + 6)
                        .is_some_and(|hex| hex.iter().all(u8::is_ascii_hexdigit)) =>
                {
                    i += 6;
                }
                _ => return Err(GraphqlRefusal::Syntax),
            },
            None | Some(b'\r' | b'\n') => return Err(GraphqlRefusal::Syntax),
            Some(_) => i += 1,
        }
    }
}

/// Index after a number that starts at `i`.
fn skip_number(src: &[u8], mut i: usize) -> Checked<usize> {
    let digits = |i: usize| {
        let end = skip_while(src, i, |b| b.is_ascii_digit());
        if end > i { Ok(end) } else { Err(GraphqlRefusal::Syntax) }
    };
    if src.get(i) == Some(&b'-') {
        i += 1;
    }
    i = if src.get(i) == Some(&b'0') { i + 1 } else { digits(i)? };
    if src.get(i) == Some(&b'.') {
        i = digits(i + 1)?;
    }
    if matches!(src.get(i), Some(b'e' | b'E')) {
        i += 1;
        if matches!(src.get(i), Some(b'+' | b'-')) {
            i += 1;
        }
        i = digits(i)?;
    }
    // `12abc` or `1.2.3` must not fall apart into several tokens.
    if src.get(i).is_some_and(|b| is_name_byte(*b) || *b == b'.') {
        return Err(GraphqlRefusal::Syntax);
    }
    Ok(i)
}

fn tokenize(query: &str) -> Checked<Vec<&str>> {
    let src = query.as_bytes();
    let forbidden = src.iter().enumerate().any(|(i, b)| match b {
        b'\t' | b'\n' => false,
        b'\r' => src.get(i + 1) != Some(&b'\n'),
        _ => b.is_ascii_control(),
    });
    if forbidden {
        return Err(GraphqlRefusal::Syntax);
    }

    let mut tokens = Vec::new();
    let mut i = 0;
    while let Some(&b) = src.get(i) {
        match b {
            b' ' | b'\t' | b'\r' | b'\n' | b',' => i += 1,
            b'#' => i = skip_while(src, i, |b| b != b'\r' && b != b'\n'),
            b'"' => {
                i = if starts_at(src, i, TRIPLE_QUOTE) {
                    skip_block_string(src, i + 3)?
                } else {
                    skip_string(src, i + 1)?
                };
                tokens.push(STRING);
            }
            b'.' if starts_at(src, i, b"...") => {
                tokens.push("...");
                i += 3;
            }
            b'!' | b'$' | b'(' | b')' | b':' | b'=' | b'@' | b'[' | b']' | b'{' | b'}' => {
                tokens.push(query.get(i..=i).ok_or(GraphqlRefusal::Syntax)?);
                i += 1;
            }
            b'-' | b'0'..=b'9' => {
                i = skip_number(src, i)?;
                tokens.push(NUMBER);
            }
            _ if is_name_start(b) => {
                let end = skip_while(src, i, is_name_byte);
                tokens.push(query.get(i..end).ok_or(GraphqlRefusal::Syntax)?);
                i = end;
            }
            _ => return Err(GraphqlRefusal::Syntax),
        }
    }
    Ok(tokens)
}

/* ------------------------------------ parser ------------------------------------ */

/// The fields and fragment spreads that apply directly to one parent object, as an index into
/// `Document::levels`.
type LevelId = usize;

#[derive(Default)]
struct Level<'a> {
    fields: Vec<&'a str>,
    spreads: Vec<&'a str>,
}

struct Fragment<'a> {
    level: LevelId,
    /// Every fragment spread inside the definition, at any depth.
    uses: HashSet<&'a str>,
}

#[derive(Default)]
struct Document<'a> {
    levels: Vec<Level<'a>>,
    /// One entry per operation; `None` for an anonymous one.
    operations: Vec<Option<&'a str>>,
    fragments: HashMap<&'a str, Fragment<'a>>,
    /// Every selection set that applies to the `Mutation` type.
    mutation_roots: Vec<LevelId>,
    /// Fragments spread by the operations.
    uses: HashSet<&'a str>,
}

impl<'a> Document<'a> {
    fn level_mut(&mut self, id: LevelId) -> Checked<&mut Level<'a>> {
        self.levels.get_mut(id).ok_or(GraphqlRefusal::Syntax)
    }

    fn new_level(&mut self) -> LevelId {
        self.levels.push(Level::default());
        self.levels.len() - 1
    }

    /// The level for a type condition; one on `Mutation` is always checked, wherever it is.
    fn level_for(&mut self, condition: &str, parent: LevelId) -> Checked<LevelId> {
        match condition {
            "Subscription" => Err(GraphqlRefusal::Subscription),
            "Mutation" => {
                let level = self.new_level();
                self.mutation_roots.push(level);
                Ok(level)
            }
            _ => Ok(parent),
        }
    }
}

struct Parser<'t, 'a> {
    tokens: &'t [&'a str],
    pos: usize,
    depth: usize,
    /// Fragments spread by the definition being parsed.
    uses: HashSet<&'a str>,
    doc: Document<'a>,
}

impl<'t, 'a> Parser<'t, 'a> {
    fn parse(tokens: &'t [&'a str]) -> Checked<Document<'a>> {
        let mut parser =
            Parser { tokens, pos: 0, depth: 0, uses: HashSet::new(), doc: Document::default() };
        while parser.pos < tokens.len() {
            parser.definition()?;
        }
        if parser.doc.operations.is_empty() {
            return Err(GraphqlRefusal::Syntax);
        }
        Ok(parser.doc)
    }

    fn peek(&self) -> Option<&'a str> {
        self.tokens.get(self.pos).copied()
    }

    fn peek_name(&self) -> Option<&'a str> {
        self.peek().filter(|token| token.bytes().next().is_some_and(is_name_start))
    }

    fn accept(&mut self, token: &str) -> bool {
        let found = self.peek() == Some(token);
        self.pos += usize::from(found);
        found
    }

    fn expect(&mut self, token: &str) -> Checked<()> {
        if self.accept(token) { Ok(()) } else { Err(GraphqlRefusal::Syntax) }
    }

    fn name(&mut self) -> Checked<&'a str> {
        let name = self.peek_name().ok_or(GraphqlRefusal::Syntax)?;
        self.pos += 1;
        Ok(name)
    }

    fn enter(&mut self) -> Checked<()> {
        self.depth += 1;
        if self.depth > MAX_GRAPHQL_DEPTH { Err(GraphqlRefusal::TooDeep) } else { Ok(()) }
    }

    fn value(&mut self) -> Checked<()> {
        if self.accept("$") {
            self.name()?;
        } else if self.accept("[") {
            self.enter()?;
            while !self.accept("]") {
                self.value()?;
            }
            self.depth -= 1;
        } else if self.accept("{") {
            self.enter()?;
            while !self.accept("}") {
                self.name()?;
                self.expect(":")?;
                self.value()?;
            }
            self.depth -= 1;
        } else if !self.accept(NUMBER) && !self.accept(STRING) {
            self.name()?; // boolean, null or enum
        }
        Ok(())
    }

    fn arguments(&mut self) -> Checked<()> {
        if !self.accept("(") {
            return Ok(());
        }
        loop {
            self.name()?;
            self.expect(":")?;
            self.value()?;
            if self.accept(")") {
                return Ok(());
            }
        }
    }

    fn directives(&mut self) -> Checked<()> {
        while self.accept("@") {
            self.name()?;
            self.arguments()?;
        }
        Ok(())
    }

    fn type_reference(&mut self) -> Checked<()> {
        if self.accept("[") {
            self.enter()?;
            self.type_reference()?;
            self.expect("]")?;
            self.depth -= 1;
        } else {
            self.name()?;
        }
        self.accept("!");
        Ok(())
    }

    fn variables(&mut self) -> Checked<()> {
        if !self.accept("(") {
            return Ok(());
        }
        loop {
            self.expect("$")?;
            self.name()?;
            self.expect(":")?;
            self.type_reference()?;
            if self.accept("=") {
                self.value()?;
            }
            self.directives()?;
            if self.accept(")") {
                return Ok(());
            }
        }
    }

    fn selection_set(&mut self, level: LevelId) -> Checked<()> {
        self.expect("{")?;
        self.enter()?;
        loop {
            if self.accept("...") {
                if let Some(spread) = self.peek_name().filter(|name| *name != "on") {
                    self.pos += 1;
                    self.doc.level_mut(level)?.spreads.push(spread);
                    self.uses.insert(spread);
                    self.directives()?;
                } else {
                    let target = if self.accept("on") {
                        let condition = self.name()?;
                        self.doc.level_for(condition, level)?
                    } else {
                        level
                    };
                    self.directives()?;
                    self.selection_set(target)?;
                }
            } else {
                let mut field = self.name()?;
                if self.accept(":") {
                    field = self.name()?; // the first name was only an alias
                }
                self.doc.level_mut(level)?.fields.push(field);
                self.arguments()?;
                self.directives()?;
                if self.peek() == Some("{") {
                    let nested = self.doc.new_level();
                    self.selection_set(nested)?;
                }
            }
            if self.accept("}") {
                self.depth -= 1;
                return Ok(());
            }
        }
    }

    fn definition(&mut self) -> Checked<()> {
        let level = self.doc.new_level();
        if self.peek() == Some("{") {
            self.doc.operations.push(None);
            self.selection_set(level)?;
            self.doc.uses.extend(self.uses.drain());
            return Ok(());
        }
        match self.name()? {
            "subscription" => Err(GraphqlRefusal::Subscription),
            keyword @ ("query" | "mutation") => {
                let name = self.peek_name();
                self.pos += usize::from(name.is_some());
                self.doc.operations.push(name);
                if keyword == "mutation" {
                    self.doc.mutation_roots.push(level);
                }
                self.variables()?;
                self.directives()?;
                self.selection_set(level)?;
                self.doc.uses.extend(self.uses.drain());
                Ok(())
            }
            "fragment" => {
                let name = self.name()?;
                if name == "on" {
                    return Err(GraphqlRefusal::Syntax);
                }
                self.expect("on")?;
                let condition = self.name()?;
                let level = self.doc.level_for(condition, level)?;
                if self.doc.fragments.contains_key(name) {
                    return Err(GraphqlRefusal::DuplicateName);
                }
                self.directives()?;
                self.selection_set(level)?;
                let uses = std::mem::take(&mut self.uses);
                self.doc.fragments.insert(name, Fragment { level, uses });
                Ok(())
            }
            _ => Err(GraphqlRefusal::Syntax), // type system definitions are not executable
        }
    }
}

/* ------------------------------------ rules ------------------------------------ */

fn has_fragment_cycle(fragments: &HashMap<&str, Fragment>) -> bool {
    let mut incoming: HashMap<&str, usize> = HashMap::new();
    for used in fragments.values().flat_map(|f| &f.uses) {
        *incoming.entry(used).or_default() += 1;
    }
    let mut ready: Vec<&str> =
        fragments.keys().copied().filter(|name| !incoming.contains_key(name)).collect();
    let mut resolved = 0;
    while let Some(name) = ready.pop() {
        resolved += 1;
        for used in fragments.get(name).into_iter().flat_map(|f| &f.uses) {
            if let Some(left) = incoming.get_mut(used) {
                *left -= 1;
                if *left == 0 {
                    ready.push(used);
                }
            }
        }
    }
    resolved < fragments.len()
}

fn check_document(doc: &Document, operation_name: Option<&str>) -> Checked<()> {
    let Document { operations, fragments, .. } = doc;
    // An anonymous operation is only valid alone, so two of them count as duplicates as well.
    let distinct: HashSet<_> = operations.iter().collect();
    if operations.len() > 1 && (operations.contains(&None) || distinct.len() < operations.len()) {
        return Err(GraphqlRefusal::DuplicateName);
    }
    let mut uses = doc.uses.iter().chain(fragments.values().flat_map(|f| &f.uses));
    if uses.any(|used| !fragments.contains_key(used)) {
        return Err(GraphqlRefusal::UnknownFragment);
    }
    if has_fragment_cycle(fragments) {
        return Err(GraphqlRefusal::FragmentCycle);
    }

    // Every mutation is checked, not only the one `operationName` selects.
    let mut pending = doc.mutation_roots.clone();
    let mut expanded = HashSet::new();
    while let Some(id) = pending.pop() {
        let level = doc.levels.get(id).ok_or(GraphqlRefusal::Syntax)?;
        if level.fields.iter().any(|f| *f != "__typename" && !ALLOWED_GRAPHQL_MUTATIONS.contains(f)) {
            return Err(GraphqlRefusal::MutationNotAllowed);
        }
        for spread in &level.spreads {
            if expanded.insert(*spread) {
                pending.extend(fragments.get(spread).map(|f| f.level));
            }
        }
    }
    if operation_name.is_some_and(|name| !operations.contains(&Some(name))) {
        return Err(GraphqlRefusal::InvalidOperationName);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn verdict(body: &str) -> &'static str {
        check_graphql_body(Some(body)).map_or_else(GraphqlRefusal::code, |()| "ok")
    }

    fn query_body(query: &str) -> String {
        serde_json::json!({ "query": query, "variables": {} }).to_string()
    }

    // Both tables are parsed by `apps/web/tests/graphql-allowlist.test.ts`, which runs the
    // same cases against the TypeScript implementation. Keep the `name => "code", r##"…"##;`
    // layout.

    /// One test per GraphQL document, sent as `{"query": …, "variables": {}}`.
    macro_rules! query_cases {
        ($($name:ident => $expected:literal, $query:literal;)+) => {
            $(#[test] fn $name() { assert_eq!(verdict(&query_body($query)), $expected); })+
        };
    }

    /// One test per raw request body.
    macro_rules! body_cases {
        ($($name:ident => $expected:literal, $body:literal;)+) => {
            $(#[test] fn $name() { assert_eq!(verdict($body), $expected); })+
        };
    }

    query_cases! {
        // Operations the app sends (the TypeScript suite also captures them from core).
        app_lists_query => "ok", r##"query($after: String) {
  viewer { lists(first: 32, after: $after) {
    totalCount
    nodes { id name description isPrivate items(first: 100) {
      totalCount
      nodes { ... on Repository { id nameWithOwner } }
      pageInfo { hasNextPage endCursor }
    } }
    pageInfo { hasNextPage endCursor }
  } }
}"##;
        app_list_items_query => "ok", r##"query($id: ID!, $after: String) {
  node(id: $id) { ... on UserList { items(first: 100, after: $after) {
      totalCount
      nodes { ... on Repository { id nameWithOwner } }
  } } }
}"##;
        app_resolve_repos_query => "ok", r##"query($o0: String!, $n0: String!, $o1: String!, $n1: String!) {
  r0: repository(owner: $o0, name: $n0) { id }
  r1: repository(owner: $o1, name: $n1) { id }
}"##;
        app_users_query => "ok", r##"query($u0: String!) {
  u0: user(login: $u0) { ...UserFields }
  rateLimit { cost remaining resetAt }
}
fragment UserFields on User { login followers { totalCount } }"##;
        app_release_query => "ok", r##"query($o0: String!, $n0: String!) {
r0: repository(owner: $o0, name: $n0) { latestRelease { tagName name publishedAt url isPrerelease description } }
}"##;
        app_create_list_mutation => "ok", r##"mutation($input: CreateUserListInput!) {
  createUserList(input: $input) { list { id } }
}"##;
        app_update_item_mutation => "ok", r##"mutation($input: UpdateUserListsForItemInput!) {
  updateUserListsForItem(input: $input) { lists { id } }
}"##;

        // Other harmless documents.
        allows_anonymous_shorthand => "ok", r##"{ viewer { login } }"##;
        allows_named_query => "ok", r##"query Me { viewer { login } }"##;
        allows_several_named_queries => "ok", r##"query A { viewer { login } } query B { viewer { id } }"##;
        allows_aliased_and_fragmented_allowed_mutation => "ok", r##"mutation M { deleteRepository: createUserList(input: {name: "x"}) { list { id } } ...F ... on Mutation { __typename } } fragment F on Mutation { updateUserListsForItem(input: {}) { __typename } }"##;
        allows_keywords_in_literals => "ok", r##"{ search(query: "mutation { deleteRepository }", type: REPOSITORY) { a(b: """subscription { x } \""" } mutation { deleteRepository } " "" \ """) } } # mutation { deleteRepository }"##;
        allows_escapes_in_strings => "ok", r##"{ a(b: "\" } mutation { deleteRepository } \\", c: "\u007B\n") }"##;
        allows_keywords_as_names => "ok", r##"query query { mutation: viewer { subscription on fragment } }"##;
        allows_every_value_kind => "ok", r##"query($a: [[Int!]!] = [[1, -2]] @d(x: 1), $b: B = {c: 1.5e+3, d: null, e: [true, ENUM]}) @live { a(b: $a, c: {}, d: [], e: "") @include(if: $b) }"##;
        allows_empty_block_string => "ok", r##"{ a(b: """""") }"##;

        // Mutations outside the allowlist.
        refuses_delete_repository => "mutation_not_allowed", r##"mutation { deleteRepository(input: {repositoryId: "x"}) { clientMutationId } }"##;
        refuses_add_star => "mutation_not_allowed", r##"mutation { addStar(input: {starrableId: "x"}) { clientMutationId } }"##;
        refuses_create_issue => "mutation_not_allowed", r##"mutation X($i: CreateIssueInput!) { createIssue(input: $i) { issue { id } } }"##;
        refuses_transfer_repository => "mutation_not_allowed", r##"mutation { transferRepository }"##;
        refuses_unused_star_list_mutations => "mutation_not_allowed", r##"mutation { deleteUserList(input: {listId: "x"}) { clientMutationId } }"##;
        refuses_update_user_list => "mutation_not_allowed", r##"mutation { updateUserList(input: {listId: "x"}) { clientMutationId } }"##;
        refuses_different_letter_case => "mutation_not_allowed", r##"mutation { CreateUserList }"##;
        refuses_allowed_alias_on_forbidden_field => "mutation_not_allowed", r##"mutation { createUserList: deleteRepository(input: {}) { clientMutationId } }"##;
        refuses_alias_split_by_comments => "mutation_not_allowed", r##"mutation { createUserList #
, : # createUserList
 deleteRepository }"##;
        refuses_second_field => "mutation_not_allowed", r##"mutation { createUserList(input: {}) { list { id } } deleteRepository }"##;
        refuses_inline_fragment => "mutation_not_allowed", r##"mutation { ... on Mutation { deleteRepository(input: {}) { clientMutationId } } }"##;
        refuses_inline_fragment_without_type => "mutation_not_allowed", r##"mutation { ... { ... @include(if: true) { deleteRepository } } }"##;
        refuses_named_fragment => "mutation_not_allowed", r##"fragment F on Mutation { deleteRepository(input: {}) { clientMutationId } } mutation { ...F }"##;
        refuses_nested_fragments => "mutation_not_allowed", r##"mutation { ...A } fragment A on Mutation { ... { ...B } } fragment B on Mutation { createUserList: deleteRepository }"##;
        refuses_fragment_on_another_type => "mutation_not_allowed", r##"mutation { ...A } fragment A on Node { deleteRepository }"##;
        refuses_unused_mutation_fragment => "mutation_not_allowed", r##"{ viewer { login } } fragment F on Mutation { deleteRepository }"##;
        refuses_mutation_condition_in_query => "mutation_not_allowed", r##"{ viewer { ... on Mutation { deleteRepository } } }"##;
        refuses_mutation_next_to_query => "mutation_not_allowed", r##"query Ok { viewer { login } } mutation Bad { deleteRepository }"##;
        refuses_directive_disguise => "mutation_not_allowed", r##"mutation @x(a: "{ createUserList }") { deleteRepository @skip(if: true) }"##;
        refuses_mutation_after_comment => "mutation_not_allowed", r##"# query { viewer }
mutation # {
{ deleteRepository }"##;
        refuses_mutation_after_block_string => "mutation_not_allowed", r##"query A { a(b: """ \""" """) } mutation B { deleteRepository }"##;
        refuses_introspection_in_mutation => "mutation_not_allowed", r##"mutation { __schema { types { name } } }"##;

        // Subscriptions.
        refuses_subscription => "subscription", r##"subscription { x }"##;
        refuses_named_subscription_after_query => "subscription", r##"query A { viewer { login } } subscription B { x }"##;
        refuses_subscription_fragment => "subscription", r##"{ a } fragment F on Subscription { x }"##;

        // Fragments and names.
        refuses_self_cycle => "fragment_cycle", r##"{ ...A } fragment A on Query { ...A }"##;
        refuses_long_cycle => "fragment_cycle", r##"mutation { ...A } fragment A on Mutation { ...B } fragment B on Mutation { ...C } fragment C on Mutation { ...A }"##;
        refuses_nested_unused_cycle => "fragment_cycle", r##"{ a } fragment A on X { b { ...B } } fragment B on X { c { d { ...A } } }"##;
        refuses_unknown_fragment => "unknown_fragment", r##"mutation { ...Missing }"##;
        refuses_unknown_nested_fragment => "unknown_fragment", r##"{ a { b { ...Missing } } }"##;
        refuses_duplicate_fragments => "duplicate_name", r##"mutation { ...F } fragment F on Mutation { createUserList } fragment F on Mutation { createUserList }"##;
        refuses_duplicate_operations => "duplicate_name", r##"query A { a } query A { b }"##;
        refuses_anonymous_next_to_named => "duplicate_name", r##"{ a } query A { b }"##;

        // Malformed documents.
        refuses_unclosed_brace => "syntax", r##"{ viewer { login }"##;
        refuses_extra_brace => "syntax", r##"{ viewer { login } } }"##;
        refuses_mismatched_brackets => "syntax", r##"{ a(b: [1)] }"##;
        refuses_unclosed_string => "syntax", r##"{ a(b: "x) }"##;
        refuses_string_across_lines => "syntax", r##"{ a(b: "x
") }"##;
        refuses_bad_string_escape => "syntax", r##"{ a(b: "\x") }"##;
        refuses_unclosed_block_string => "syntax", r##"{ a(b: """x\""") }"##;
        refuses_ambiguous_block_string_backslashes => "syntax", r##"query A { a(b: """x\\""") } mutation B { deleteRepository } # """) }"##;
        refuses_ambiguous_block_string_quotes => "syntax", r##"{ a(b: """x"""") }"##;
        refuses_ambiguous_block_string_escape => "syntax", r##"{ a(b: """x\"""" """) }"##;
        refuses_top_level_block_string => "syntax", r##""""mutation""" { a }"##;
        refuses_empty_selection => "syntax", r##"mutation { }"##;
        refuses_empty_arguments => "syntax", r##"{ a() }"##;
        refuses_missing_selection => "syntax", r##"query A"##;
        refuses_comment_only => "syntax", r##"# nothing"##;
        refuses_fragment_only => "syntax", r##"fragment F on User { login }"##;
        refuses_type_definitions => "syntax", r##"extend type Mutation { a: Int }"##;
        refuses_unknown_keyword => "syntax", r##"Mutation { createUserList }"##;
        refuses_fullwidth_letters => "syntax", r##"ｍutation { deleteRepository }"##;
        refuses_two_dots => "syntax", r##"{ ..A }"##;
        refuses_malformed_numbers => "syntax", r##"{ a(b: 012) }"##;
        refuses_number_glued_to_name => "syntax", r##"{ a(b: 1c: 2) }"##;
        refuses_fragment_named_on => "syntax", r##"{ a } fragment on on User { login }"##;
    }

    body_cases! {
        body_with_operation_name => "ok", r##"{"query":"query A { a } query B { b }","operationName":"B","variables":{"x":[1e999,"\ud800"]}}"##;
        body_with_null_operation_name => "ok", r##" {"operationName":null,"query":"{ a }","variables":null} "##;
        body_with_escaped_key => "ok", r##"{"qu\u0065ry":"{ a }"}"##;
        body_with_crlf => "ok", r##"{"query":"{\r\n\ta # x\r\n}"}"##;
        body_with_unicode_text => "ok", r##"{"query":"{ a(b: \"星 😀 \u2028\") } # \ud83d\ude00"}"##;
        body_selecting_unknown_operation => "invalid_operation_name", r##"{"query":"query A { a }","operationName":"B"}"##;
        body_with_empty_operation_name => "invalid_operation_name", r##"{"query":"{ a }","operationName":""}"##;
        body_with_non_string_operation_name => "invalid_operation_name", r##"{"query":"{ a }","operationName":["A"]}"##;
        body_selecting_query_hides_mutation => "mutation_not_allowed", r##"{"query":"query A { a } mutation B { deleteRepository }","operationName":"A"}"##;
        body_selecting_mutation => "mutation_not_allowed", r##"{"query":"query A { a } mutation B { deleteRepository }","operationName":"B"}"##;
        body_with_escaped_mutation => "mutation_not_allowed", r##"{"query":"\u006dutation{\u0064eleteRepository}"}"##;
        body_with_duplicate_query => "unexpected_key", r##"{"query":"mutation { deleteRepository }","query":"{ a }"}"##;
        body_with_escaped_duplicate_query => "unexpected_key", r##"{"query":"{ a }","\u0071uery":"mutation { deleteRepository }"}"##;
        body_with_persisted_query => "unexpected_key", r##"{"query":"{ a }","extensions":{"persistedQuery":{"version":1}}}"##;
        body_with_proto_key => "unexpected_key", r##"{"query":"{ a }","__proto__":{"query":"x"}}"##;
        body_with_other_letter_case => "unexpected_key", r##"{"Query":"{ a }"}"##;
        body_without_query => "missing_query", r##"{"variables":{"query":"{ a }"}}"##;
        body_with_empty_query => "missing_query", r##"{"query":""}"##;
        body_with_object_query => "missing_query", r##"{"query":{"query":"{ a }"}}"##;
        body_empty_object => "missing_query", r##"{}"##;
        body_empty => "invalid_json", r##""##;
        body_raw_graphql => "invalid_json", r##"{ viewer { login } }"##;
        body_batch => "invalid_json", r##"[{"query":"{ a }"}]"##;
        body_json_string => "invalid_json", r##""{ a }""##;
        body_truncated => "invalid_json", r##"{"query":"{ a }""##;
        body_trailing_document => "invalid_json", r##"{"query":"{ a }"}{"query":"mutation { x }"}"##;
        body_with_lone_surrogate => "invalid_json", r##"{"query":"{ a } # \ud800"}"##;
        body_with_lone_carriage_return => "syntax", r##"{"query":"{ a } # x\rmutation { deleteRepository }"}"##;
        body_with_nul => "syntax", r##"{"query":"{ a } # \u0000"}"##;
        body_with_line_separator => "syntax", r##"{"query":"{ a }\u2028"}"##;
        body_with_byte_order_mark => "syntax", r##"{"query":"\ufeff{ a }"}"##;
        body_with_blank_query => "syntax", r##"{"query":" \n,"}"##;
    }

    #[test]
    fn missing_body_is_refused() {
        assert_eq!(check_graphql_body(None), Err(GraphqlRefusal::InvalidJson));
    }

    #[test]
    fn query_size_is_limited_in_bytes() {
        let pad = |n: usize, c: &str| verdict(&query_body(&format!("{{a}}#{}", c.repeat(n))));
        assert_eq!(pad(MAX_GRAPHQL_QUERY_BYTES - 4, "x"), "ok");
        assert_eq!(pad(MAX_GRAPHQL_QUERY_BYTES - 3, "x"), "query_too_large");
        assert_eq!(pad(MAX_GRAPHQL_QUERY_BYTES / 3, "星"), "query_too_large");
    }

    #[test]
    fn nesting_is_limited_without_overflowing_the_stack() {
        let nested = |open: &str, close: &str, n: usize| format!("{}{}", open.repeat(n), close.repeat(n));
        let limit = MAX_GRAPHQL_DEPTH;
        assert_eq!(verdict(&query_body(&format!("{{a{}}}", nested("{a", "}", limit - 1)))), "ok");
        for n in [limit + 1, 10_000] {
            assert_eq!(verdict(&query_body(&format!("{{a{}}}", nested("{a", "}", n)))), "too_deep");
            assert_eq!(verdict(&query_body(&format!("{{...{}}}", nested("{...", "}", n)))), "too_deep");
            assert_eq!(verdict(&query_body(&format!("{{a(b:{})}}", nested("[", "]", n)))), "too_deep");
            assert_eq!(verdict(&query_body(&format!("query($a:{}){{a}}", nested("[", "]", n)))), "too_deep");
        }
        assert_eq!(verdict(&query_body(&format!("{{a(b:{}", "{c:".repeat(20_000)))), "too_deep");
        // Nesting outside the query is irrelevant and must not overflow either.
        let deep = nested("[", "]", 200_000);
        assert_eq!(verdict(&format!(r#"{{"query":"{{a}}","variables":{deep}}}"#)), "ok");
    }

    #[test]
    fn long_and_wide_fragment_graphs_stay_cheap() {
        // Expanding every spread would visit 2^900 selection sets.
        let mut query = String::from("mutation { ...F0 }");
        for i in 0..900 {
            let next = i + 1;
            query.push_str(&format!(" fragment F{i} on Mutation {{ ...F{next} ... {{ ...F{next} }} }}"));
        }
        let start = std::time::Instant::now();
        let end = |field: &str| verdict(&query_body(&format!("{query} fragment F900 on Mutation {{ {field} }}")));
        assert_eq!(end("createUserList"), "ok");
        assert_eq!(end("deleteRepository"), "mutation_not_allowed");
        assert_eq!(end("...F0"), "fragment_cycle");
        assert!(start.elapsed().as_secs() < 5);
    }

    #[test]
    fn only_utf8_json_headers_are_allowed() {
        for (name, value) in [
            ("Content-Type", "application/json"),
            ("content-type", "Application/JSON; charset=UTF-8"),
            ("Content-Type", "application/json;charset=utf-8"),
            ("Accept", "text/plain"),
        ] {
            assert!(is_allowed_graphql_header(name, value), "{name}: {value}");
        }
        for (name, value) in [
            ("Content-Type", "application/x-www-form-urlencoded"),
            ("Content-Type", "application/graphql"),
            ("Content-Type", "application/json; charset=utf-16"),
            ("Content-Type", "application/json, text/plain"),
            ("Content_Type", "text/plain"),
            ("Content-Type", ""),
            ("Content-Encoding", "gzip"),
            ("content_encoding", "identity"),
        ] {
            assert!(!is_allowed_graphql_header(name, value), "{name}: {value}");
        }
    }

    /// Runs the same pseudo-random documents as the TypeScript suite and compares a digest of
    /// all verdicts, so any divergence between the two parsers fails one of the suites.
    #[test]
    fn differential_fuzz_digest_matches_the_web_bridge() {
        const PARTS: &[&str] = &[
            "{", "}", "{", "}", "{ a }", "(", ")", "(b: 1)", "[", "]", ":", "$v", "$", "!", "=", "@d", "...", "... on ",
            "...F ", "...G ", "query ", "mutation ", "mutation { ", "subscription ", "fragment F on Mutation ",
            "fragment G on Query ", "fragment ", "on ", "a ", "b ", "createUserList ", "updateUserListsForItem ",
            "deleteRepository ", "Mutation ", "__typename ", "x: ", "\"", "\"s\"", "\"\"\"", "\"\"\"t\"\"\"", "\\", "\\\"",
            "#", "# c\n", "\n", "\r\n", "\r", ",", "0", "-1.5e3", "01", ".", "&", "星", "\u{feff}", "\u{7f}",
        ];
        let mut seed: u64 = 1;
        let mut next = |n: usize| {
            seed = seed * 48_271 % 2_147_483_647;
            seed as usize % n
        };
        let mut digest: u32 = 0x811c_9dc5;
        let mut accepted = 0;
        for _ in 0..60_000 {
            let mut query = String::from(["", "{ ", "mutation { ", "query A { a } "][next(4)]);
            for _ in 0..next(9) {
                query.push_str(PARTS[next(PARTS.len())]);
            }
            query.push_str(["", "}", " }", "{ a }"][next(4)]);
            let code = verdict(&query_body(&query));
            accepted += u32::from(code == "ok");
            for b in code.bytes() {
                digest = (digest ^ u32::from(b)).wrapping_mul(0x0100_0193);
            }
        }
        assert_eq!((digest, accepted), (FUZZ_DIGEST, FUZZ_ACCEPTED));
    }

    // Also read by the TypeScript suite.
    const FUZZ_DIGEST: u32 = 1_170_755_125;
    const FUZZ_ACCEPTED: u32 = 1_594;
}
