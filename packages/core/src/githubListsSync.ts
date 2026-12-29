/**
 * Two-way sync between local star collections and GitHub's native Star Lists.
 *
 * Schema facts, checked read-only against api.github.com on 2026-12-22 with `gh api graphql`
 * (`__type` introspection plus one real `viewer { lists }` read; no write was ever executed):
 * - `User.lists(after, before, first, last): UserListConnection!`; the connection exposes
 *   `nodes: [UserList]`, `totalCount` and `pageInfo`.
 * - `UserList { id name slug description isPrivate createdAt updatedAt lastAddedAt user items }`;
 *   `items` is a `UserListItemsConnection` over the union `UserListItems`, whose only possible
 *   type is `Repository`, so members are read as `... on Repository { id nameWithOwner isArchived }`.
 * - `createUserList(input: CreateUserListInput!)` with `{ name: String!, description: String,
 *   isPrivate: Boolean = false }`; payload `{ list, viewer }`.
 * - `updateUserList(input: UpdateUserListInput!)` with `{ listId: ID!, name, description,
 *   isPrivate }`; payload `{ list }`.
 * - `deleteUserList(input: DeleteUserListInput!)` with `{ listId: ID! }`; payload `{ user }`.
 *   Never used here: this sync never deletes a list.
 * - `updateUserListsForItem(input: UpdateUserListsForItemInput!)` with `{ itemId: ID!,
 *   listIds: [ID!]!, suggestedListIds: [ID!] }`; payload `{ item, lists, user }`. `listIds` is
 *   the complete set of lists the item should belong to, so a write replaces the memberships.
 * - Node ids observed in the wild: lists are `UL_…`, repositories `R_…`.
 * - Reading `viewer.lists` worked with a classic token that carries none of the `user` scope
 *   (only `gist`, `read:org`, `repo`, `workflow`), so the read path needs no extra scope.
 *
 * Not checked, because it would need a real write: the scope the mutations demand (expected:
 * classic `user`), fine-grained token support, and whether listing a repo also stars it. Every
 * permission refusal is therefore reported as `missing_scope`, whatever the token type.
 *
 * Safety rules:
 * - `updateUserListsForItem` replaces memberships, so nothing is pushed unless the remote lists
 *   were read completely, and each write carries the union of the old and new memberships.
 * - The merge is a union: nothing is ever removed, on either side.
 * - Nothing throws for upstream failures; the merged local result is always returned.
 */
import { GitHubApiError, GitHubClient } from "./github.ts";
import { GRAPHQL_BATCH_SIZE, parseRepoFullName, type GraphqlResponse } from "./graphql.ts";
import type { HttpPort, HttpRequest, HttpResponse } from "./ports.ts";
import type { StarCollection } from "./smartLists.ts";

/** Lists requested per page. */
export const GITHUB_LISTS_PAGE_SIZE = 32;
/** Repositories requested per page of a list. */
export const GITHUB_LIST_ITEMS_PAGE_SIZE = 100;
export const DEFAULT_MAX_LIST_PAGES = 10;
export const DEFAULT_MAX_ITEM_PAGES = 50;
/** Lists per account. Absent from the public schema, hence overridable. */
export const GITHUB_MAX_LISTS = 32;
/** Characters in a list name. Absent from the public schema, hence overridable. */
export const GITHUB_MAX_LIST_NAME_LENGTH = 32;
/** Never grow a list beyond what the next sync is able to read back in full. */
export const DEFAULT_MAX_REPOS_PER_LIST = DEFAULT_MAX_ITEM_PAGES * GITHUB_LIST_ITEMS_PAGE_SIZE;
/** Maximum number of membership updates in flight. */
export const GITHUB_LISTS_WRITE_CONCURRENCY = 2;

export interface GithubStarList {
  id: string;
  name: string;
  description: string;
  isPrivate: boolean;
  repoFullNames: string[];
  /** GraphQL node id per entry of `repoFullNames`. */
  repoNodeIds?: Record<string, string>;
  /** Members that are archived; left out when there are none. */
  archivedRepoFullNames?: string[];
}

export type GithubListsErrorCode =
  | "unauthorized"
  | "missing_scope"
  | "rate_limit"
  | "network_error"
  | "not_supported"
  | "graphql_error";

export interface GithubListsError {
  code: GithubListsErrorCode;
  /** Developer-facing English text. */
  message: string;
}

export type GithubListsWarningCode =
  /** Remote data is missing, so nothing was pushed. */
  | "incomplete_remote"
  | "empty_name"
  | "name_too_long"
  | "too_many_lists"
  | "list_full"
  | "invalid_repo"
  | "repo_unresolved"
  | "create_failed"
  | "update_failed";

export interface GithubListsWarning {
  code: GithubListsWarningCode;
  message: string;
  list?: string;
  repo?: string;
}

export interface GithubListsFetchOptions {
  token?: string;
  /** Set when the HttpPort injects the token itself (local bridge / desktop keychain). */
  authenticated?: boolean;
  signal?: AbortSignal;
  /** Safety cap on the pages of lists. */
  maxListPages?: number;
  /** Safety cap on the pages of repositories read per list. */
  maxItemPages?: number;
}

export interface GithubListsFetchResult {
  /** True when every list and every member was read. */
  ok: boolean;
  /** Everything read, even when the run stopped early. */
  lists: GithubStarList[];
  /** False when a list or member may be missing; writing would then be unsafe. */
  complete: boolean;
  cancelled: boolean;
  error?: GithubListsError;
  warnings: GithubListsWarning[];
}

export interface GithubListsPlanOptions {
  /** Clock override for `createdAt` / `updatedAt`. */
  now?: Date;
  maxLists?: number;
  maxListNameLength?: number;
  maxReposPerList?: number;
}

export interface GithubListToCreate {
  name: string;
  /** Normalized name; `RepoListAssignment.newListKeys` refers to it. */
  key: string;
  repoFullNames: string[];
}

export interface RepoListAssignment {
  repoFullName: string;
  /** Known when the repo is already in a remote list. */
  repoNodeId?: string;
  /** Complete set of existing lists the repo should be in, current memberships included. */
  listIds: string[];
  /** Lists that still have to be created; their ids are appended before the write. */
  newListKeys: string[];
}

export interface GithubListsSyncSummary {
  /** Remote lists that became new local collections. */
  importedLists: number;
  createdRemoteLists: number;
  updatedRepos: number;
  /** Local collections after the merge. */
  totalLists: number;
}

export interface GithubListsSyncPlan {
  mergedCollections: StarCollection[];
  listsToCreateOnGithub: GithubListToCreate[];
  repoListAssignmentsToPush: RepoListAssignment[];
  summary: GithubListsSyncSummary;
  warnings: GithubListsWarning[];
}

export interface GithubListsSyncOptions extends GithubListsFetchOptions, GithubListsPlanOptions {
  /** `pull_only` never writes to GitHub. Defaults to `bidirectional`. */
  mode?: "bidirectional" | "pull_only";
  /** Visibility of lists created on GitHub. Defaults to true, so a sync never publishes. */
  newListsPrivate?: boolean;
}

export interface GithubListsSyncResult {
  ok: boolean;
  /** True when some of the planned work was not done; `mergedCollections` is still usable. */
  partial: boolean;
  cancelled: boolean;
  mergedCollections: StarCollection[];
  /** What was planned; `summary` below counts what actually happened. */
  plan: GithubListsSyncPlan;
  summary: GithubListsSyncSummary;
  error?: GithubListsError;
  warnings: GithubListsWarning[];
}

/** Case- and whitespace-insensitive key that pairs local and remote lists. */
export function normalizeStarListName(name: string): string {
  // Lowercasing can leave a composable sequence behind ("J\u030c" has no composed capital).
  return cleanName(name).toLowerCase().normalize("NFC");
}

/** Control characters count as spaces: they are invisible, so two names could look the same. */
function cleanName(name: unknown): string {
  if (typeof name !== "string") return "";
  return name.normalize("NFC").replace(/[\s\p{Cc}]+/gu, " ").trim();
}

/** The readable members of a stored collection. */
function memberNames(collection: StarCollection): string[] {
  const repos: unknown = collection.repoFullNames;
  return Array.isArray(repos) ? repos.filter((repo) => typeof repo === "string") : [];
}

function repoKey(repo: string): string {
  return repo.trim().toLowerCase();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function limit(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;
}

/* ---------------------------------- requests ---------------------------------- */

type Failure = { cancelled: true } | { cancelled: false; error: GithubListsError; rejected?: boolean };
type ListsMutationField = "createUserList" | "updateUserListsForItem";

interface Answer {
  data: Record<string, unknown> | null;
  /** The most serious GraphQL error of the answer; `data` may still be usable. */
  error?: GithubListsError;
  rejected?: boolean;
}

function validNodeId(value: unknown): value is string {
  return typeof value === "string" && /^\S+$/.test(value);
}

function confirmsListsMutation(field: ListsMutationField, payload: Record<string, unknown> | null, input: Record<string, unknown>): boolean {
  if (field === "createUserList") return validNodeId(asRecord(payload?.list)?.id);
  if (!Array.isArray(payload?.lists) || !Array.isArray(input.listIds)) return false;
  const ids = payload.lists.map((list) => asRecord(list)?.id);
  return ids.every(validNodeId) && input.listIds.every((id) => validNodeId(id) && ids.includes(id));
}

function explicitlyRejected(response: GraphqlResponse): boolean {
  return Array.isArray(response.errors) && response.errors.some((error) => {
    const row = asRecord(error);
    const type = asText(row?.type ?? asRecord(row?.extensions)?.code).toUpperCase();
    return /^(?:FORBIDDEN|UNAUTHENTICATED|INSUFFICIENT_SCOPES|RATE_LIMIT(?:ED)?|NOT_FOUND|UNPROCESSABLE|VALIDATION_FAILED|BAD_USER_INPUT)$/.test(type)
      || classifyGraphqlError(row).code === "not_supported";
  });
}

function rejectedHttpStatus(status: number): boolean {
  return [400, 401, 403, 404, 405, 422, 429].includes(status);
}

/** A transport response can settle a Lists mutation only with a usable receipt or explicit refusal. */
export function githubListsMutationReceipt(req: HttpRequest, res: HttpResponse): "confirmed" | "rejected" | "unknown" {
  if (rejectedHttpStatus(res.status)) return "rejected";
  if (res.status < 200 || res.status >= 300) return "unknown";
  try {
    const request = asRecord(JSON.parse(req.body ?? ""));
    const query = asText(request?.query);
    const field = query.match(/(?:^|\s)(createUserList|updateUserListsForItem)\(/)?.[1] as ListsMutationField | undefined;
    const input = asRecord(asRecord(request?.variables)?.input);
    const response = asRecord(JSON.parse(res.text)) as GraphqlResponse | null;
    if (!field || !input || !response) return "unknown";
    if (confirmsListsMutation(field, asRecord(asRecord(response.data)?.[field]), input)) return "confirmed";
    return explicitlyRejected(response) ? "rejected" : "unknown";
  } catch {
    return "unknown";
  }
}

const SEVERITY: GithubListsErrorCode[] = [
  "rate_limit",
  "missing_scope",
  "not_supported",
  "graphql_error",
];

function classifyGraphqlError(raw: unknown): GithubListsError {
  const err = asRecord(raw);
  const type = asText(err?.type).toUpperCase();
  const message = asText(err?.message) || type || "GitHub GraphQL error.";
  const extension = asText(asRecord(err?.extensions)?.code);
  let code: GithubListsErrorCode = "graphql_error";
  if (/^RATE_LIMIT(?:ED)?$/.test(type) || /\brate limit|submitted too quickly/i.test(message)) {
    code = "rate_limit";
  } else if (
    type === "FORBIDDEN" ||
    type === "INSUFFICIENT_SCOPES" ||
    /required scopes|following scopes|not accessible by/i.test(message)
  ) {
    code = "missing_scope";
  } else if (
    /^(?:undefinedField|undefinedType|argumentNotAccepted)$/.test(extension) ||
    /doesn't exist on type|isn't a defined input type/i.test(message)
  ) {
    code = "not_supported";
  }
  return { code, message };
}

function classifyThrown(err: unknown): GithubListsError {
  const message = err instanceof Error ? err.message : String(err);
  if (!(err instanceof GitHubApiError)) return { code: "network_error", message };
  if (err.kind === "auth") return { code: "unauthorized", message };
  if (err.kind === "rate_limit") return { code: "rate_limit", message };
  if (err.kind === "forbidden") return { code: "missing_scope", message };
  if (err.kind === "network" || err.status >= 500) return { code: "network_error", message };
  return { code: err.status === 404 ? "not_supported" : "graphql_error", message };
}

async function ask(
  client: GitHubClient,
  query: string,
  variables: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Answer | Failure> {
  if (signal?.aborted) return { cancelled: true };
  let response: GraphqlResponse;
  try {
    response = await client.graphql(query, variables, { signal });
  } catch (err) {
    return signal?.aborted ? { cancelled: true } : {
      cancelled: false, error: classifyThrown(err), rejected: err instanceof GitHubApiError && rejectedHttpStatus(err.status),
    };
  }
  const errors = Array.isArray(response.errors) ? response.errors.map(classifyGraphqlError) : [];
  errors.sort((a, b) => SEVERITY.indexOf(a.code) - SEVERITY.indexOf(b.code));
  const data = asRecord(response.data);
  if (!data) {
    return {
      cancelled: false,
      error: errors[0] ?? { code: "graphql_error", message: "GitHub GraphQL returned no data." },
      rejected: explicitlyRejected(response),
    };
  }
  return { data, error: errors[0], rejected: explicitlyRejected(response) };
}

function isFailure(value: Answer | Failure): value is Failure {
  return "cancelled" in value;
}

/* ------------------------------------ fetch ------------------------------------ */

const ITEM_PAGE = `totalCount
      nodes { ... on Repository { id nameWithOwner isArchived } }
      pageInfo { hasNextPage endCursor }`;

const LISTS_QUERY = `query($after: String) {
  viewer { lists(first: ${GITHUB_LISTS_PAGE_SIZE}, after: $after) {
    totalCount
    nodes { id name description isPrivate items(first: ${GITHUB_LIST_ITEMS_PAGE_SIZE}) {
      ${ITEM_PAGE}
    } }
    pageInfo { hasNextPage endCursor }
  } }
}`;

const LIST_ITEMS_QUERY = `query($id: ID!, $after: String) {
  node(id: $id) { ... on UserList { items(first: ${GITHUB_LIST_ITEMS_PAGE_SIZE}, after: $after) {
      ${ITEM_PAGE}
  } } }
}`;

interface Page {
  nodes: unknown[];
  totalCount?: number;
  /** Cursor of the next page; null on the last one, undefined when the answer is malformed. */
  next: string | null | undefined;
}

function parsePage(value: unknown): Page | null {
  const raw = asRecord(value);
  if (!raw || !Array.isArray(raw.nodes)) return null;
  const info = asRecord(raw.pageInfo);
  const next =
    info?.hasNextPage === false
      ? null
      : info?.hasNextPage === true
        ? asText(info.endCursor) || undefined
        : undefined;
  return {
    nodes: raw.nodes,
    next,
    ...(typeof raw.totalCount === "number" ? { totalCount: raw.totalCount } : {}),
  };
}

/** Appends a page of members; returns false when a member could not be read. */
function addMembers(list: GithubStarList, seen: Set<string>, nodes: unknown[]): boolean {
  let readable = true;
  for (const value of nodes) {
    const node = asRecord(value);
    const fullName = asText(node?.nameWithOwner);
    if (!parseRepoFullName(fullName)) {
      readable = false;
      continue;
    }
    if (seen.has(repoKey(fullName))) continue;
    seen.add(repoKey(fullName));
    list.repoFullNames.push(fullName);
    if (node?.isArchived === true) (list.archivedRepoFullNames ??= []).push(fullName);
    const id = asText(node?.id);
    if (id) (list.repoNodeIds ??= {})[fullName] = id;
    // Without it, a write for the same repo under its new name would drop this membership.
    else readable = false;
  }
  return readable;
}

function createClient(http: HttpPort, opts: GithubListsFetchOptions): GitHubClient {
  return new GitHubClient({ http, token: opts.token });
}

async function fetchLists(
  client: GitHubClient,
  opts: GithubListsFetchOptions,
): Promise<GithubListsFetchResult> {
  const result: GithubListsFetchResult = {
    ok: false,
    lists: [],
    complete: true,
    cancelled: false,
    warnings: [],
  };
  if (!client.hasToken && !opts.authenticated) {
    result.complete = false;
    result.error = { code: "unauthorized", message: "GitHub Star Lists need a token." };
    return result;
  }
  const incomplete = (message: string, list?: string) => {
    result.complete = false;
    result.warnings.push({ code: "incomplete_remote", message, ...(list ? { list } : {}) });
  };
  const stop = (failure: Failure) => {
    result.complete = false;
    if (failure.cancelled) result.cancelled = true;
    else result.error = failure.error;
    return result;
  };

  const open: Array<{ list: GithubStarList; seen: Set<string>; first: Page | null }> = [];
  const listIds = new Set<string>();
  const maxListPages = Math.max(1, limit(opts.maxListPages, DEFAULT_MAX_LIST_PAGES));
  const maxItemPages = Math.max(1, limit(opts.maxItemPages, DEFAULT_MAX_ITEM_PAGES));

  let after: string | null = null;
  const listCursors = new Set<string>();
  for (let pageNo = 1; ; pageNo++) {
    const answer: Answer | Failure = await ask(client, LISTS_QUERY, { after }, opts.signal);
    if (isFailure(answer)) return stop(answer);
    const page: Page | null = parsePage(asRecord(answer.data?.viewer)?.lists);
    for (const value of page?.nodes ?? []) {
      const node = asRecord(value);
      const id = asText(node?.id);
      if (!node || !id || typeof node.name !== "string") {
        incomplete("GitHub returned a list that could not be read.");
        continue;
      }
      if (listIds.has(id)) continue;
      listIds.add(id);
      const list: GithubStarList = {
        id,
        name: cleanName(node.name),
        description: asText(node.description),
        isPrivate: node.isPrivate === true,
        repoFullNames: [],
      };
      const seen = new Set<string>();
      const first = parsePage(node.items);
      if (first && !addMembers(list, seen, first.nodes)) {
        incomplete("Some repositories of the list could not be read.", list.name);
      }
      result.lists.push(list);
      open.push({ list, seen, first });
    }
    if (answer.error) return stop({ cancelled: false, error: answer.error });
    if (!page) {
      return stop({
        cancelled: false,
        error: { code: "graphql_error", message: "GitHub returned no readable list page." },
      });
    }
    if (page.next === null) {
      if (page.totalCount !== undefined && page.totalCount > listIds.size) {
        incomplete("GitHub returned fewer lists than it reported.");
      }
      break;
    }
    if (page.next === undefined || listCursors.has(page.next)) {
      incomplete("GitHub returned an unusable cursor for the lists.");
      break;
    }
    if (pageNo >= maxListPages) {
      incomplete(`Stopped after ${maxListPages} pages of lists.`);
      break;
    }
    listCursors.add(page.next);
    after = page.next;
  }

  for (const { list, seen, first } of open) {
    let page = first;
    const cursors = new Set<string>();
    for (let pageNo = 1; ; pageNo++) {
      if (!page) {
        incomplete("The members of the list could not be read.", list.name);
        break;
      }
      if (page.next === null) {
        if (page.totalCount !== undefined && page.totalCount > seen.size) {
          incomplete("GitHub returned fewer repositories than it reported.", list.name);
        }
        break;
      }
      if (page.next === undefined || cursors.has(page.next)) {
        incomplete("GitHub returned an unusable cursor for the list.", list.name);
        break;
      }
      if (pageNo >= maxItemPages) {
        incomplete(`Stopped after ${maxItemPages} pages of the list.`, list.name);
        break;
      }
      cursors.add(page.next);
      const answer = await ask(
        client,
        LIST_ITEMS_QUERY,
        { id: list.id, after: page.next },
        opts.signal,
      );
      if (isFailure(answer)) return stop(answer);
      page = parsePage(asRecord(answer.data?.node)?.items);
      if (page && !addMembers(list, seen, page.nodes)) {
        incomplete("Some repositories of the list could not be read.", list.name);
      }
      if (answer.error) return stop({ cancelled: false, error: answer.error });
    }
  }

  result.ok = result.complete;
  return result;
}

/** Reads every Star List of the authenticated user. Never rejects. */
export async function fetchGithubStarLists(
  http: HttpPort,
  opts: GithubListsFetchOptions = {},
): Promise<GithubListsFetchResult> {
  return fetchLists(createClient(http, opts), opts);
}

/* ------------------------------------- plan ------------------------------------- */

/**
 * Computes the lossless union of both sides without any I/O. `remoteLists` must be the complete
 * remote state for `repoListAssignmentsToPush` to be safe to apply.
 */
export function computeStarListsMergePlan(
  localCollections: readonly StarCollection[],
  remoteLists: readonly GithubStarList[],
  opts: GithubListsPlanOptions = {},
): GithubListsSyncPlan {
  const clock = opts.now && !Number.isNaN(opts.now.getTime()) ? opts.now : new Date();
  const now = clock.toISOString();
  const maxLists = limit(opts.maxLists, GITHUB_MAX_LISTS);
  const maxNameLength = limit(opts.maxListNameLength, GITHUB_MAX_LIST_NAME_LENGTH);
  const maxRepos = limit(opts.maxReposPerList, DEFAULT_MAX_REPOS_PER_LIST);
  const warnings: GithubListsWarning[] = [];

  /** Everything that shares one normalized name, on either side. */
  interface Group {
    name: string;
    remote: GithubStarList[];
    hasLocal: boolean;
    /** Union of the members, keyed by lowercased name; the first casing wins. */
    repos: Map<string, string>;
  }
  const groups = new Map<string, Group>();
  const groupFor = (key: string, name: string): Group => {
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { name, remote: [], hasLocal: false, repos: new Map() }));
    return group;
  };
  const addRepos = (group: Group, repos: readonly string[]) => {
    for (const repo of repos) {
      const key = repoKey(repo);
      if (key && !group.repos.has(key)) group.repos.set(key, repo.trim());
    }
  };

  for (const collection of localCollections) {
    const key = normalizeStarListName(collection.name);
    if (!key) {
      warnings.push({
        code: "empty_name",
        message: `Collection ${collection.id} has no name and was not synced.`,
      });
      continue;
    }
    const group = groupFor(key, cleanName(collection.name));
    group.hasLocal = true;
    addRepos(group, memberNames(collection));
  }

  // Memberships cover every remote list, even unnamed ones: a write must preserve them all.
  const memberships = new Map<string, Set<string>>();
  const nodeIds = new Map<string, string>();
  for (const list of remoteLists) {
    for (const repo of list.repoFullNames) {
      const key = repoKey(repo);
      const ids = memberships.get(key) ?? new Set<string>();
      memberships.set(key, ids.add(list.id));
      const nodeId = list.repoNodeIds?.[repo];
      if (nodeId) nodeIds.set(key, nodeId);
    }
    const key = normalizeStarListName(list.name);
    if (!key) {
      warnings.push({
        code: "empty_name",
        message: `GitHub list ${list.id} has no name and was not imported.`,
      });
      continue;
    }
    const group = groupFor(key, cleanName(list.name));
    group.remote.push(list);
    addRepos(group, list.repoFullNames);
  }

  const mergedCollections = localCollections.map((collection) => {
    const group = groups.get(normalizeStarListName(collection.name));
    if (!group) return collection;
    const own = new Set(memberNames(collection).map(repoKey));
    const added = [...group.repos].filter(([key]) => !own.has(key)).map(([, repo]) => repo);
    if (added.length === 0) return collection;
    return {
      ...collection,
      repoFullNames: [...(collection.repoFullNames ?? []), ...added],
      updatedAt: now,
    };
  });

  const usedIds = new Set(localCollections.map((c) => c.id));
  let importedLists = 0;
  for (const group of groups.values()) {
    if (group.hasLocal) continue;
    const base = `gh-${group.remote[0].id}`;
    let id = base;
    // Taken when an imported collection was renamed locally since.
    for (let n = 2; usedIds.has(id); n++) id = `${base}-${n}`;
    usedIds.add(id);
    mergedCollections.push({
      id,
      name: group.name,
      createdAt: now,
      updatedAt: now,
      repoFullNames: [...group.repos.values()],
    });
    importedLists++;
  }

  const listsToCreateOnGithub: GithubListToCreate[] = [];
  const assignments = new Map<string, RepoListAssignment>();
  const invalidRepos = new Set<string>();
  for (const [key, group] of groups) {
    if (!group.hasLocal) continue;
    const target = group.remote[0];
    if (!target) {
      if ([...group.name].length > maxNameLength) {
        warnings.push({
          code: "name_too_long",
          message: `List names are limited to ${maxNameLength} characters on GitHub.`,
          list: group.name,
        });
        continue;
      }
      if (remoteLists.length + listsToCreateOnGithub.length >= maxLists) {
        warnings.push({
          code: "too_many_lists",
          message: `GitHub allows at most ${maxLists} lists.`,
          list: group.name,
        });
        continue;
      }
    }

    // Several remote lists can share a key; membership in any of them is enough.
    const present = new Set(group.remote.flatMap((list) => list.repoFullNames.map(repoKey)));
    const missing: Array<[string, string]> = [];
    for (const [rKey, repo] of group.repos) {
      if (present.has(rKey)) continue;
      if (parseRepoFullName(repo)) missing.push([rKey, repo]);
      else if (!invalidRepos.has(rKey)) {
        invalidRepos.add(rKey);
        warnings.push({ code: "invalid_repo", message: "Not a valid GitHub repository name.", repo });
      }
    }
    if ((target?.repoFullNames.length ?? 0) + missing.length > maxRepos) {
      warnings.push({
        code: "list_full",
        message: `The list would exceed ${maxRepos} repositories and was not pushed.`,
        list: group.name,
      });
      continue;
    }

    if (!target) {
      listsToCreateOnGithub.push({
        name: group.name,
        key,
        repoFullNames: missing.map(([, repo]) => repo),
      });
    }
    for (const [rKey, repo] of missing) {
      let assignment = assignments.get(rKey);
      if (!assignment) {
        const nodeId = nodeIds.get(rKey);
        assignment = {
          repoFullName: repo,
          ...(nodeId ? { repoNodeId: nodeId } : {}),
          listIds: [...(memberships.get(rKey) ?? [])],
          newListKeys: [],
        };
        assignments.set(rKey, assignment);
      }
      if (target) assignment.listIds.push(target.id);
      else assignment.newListKeys.push(key);
    }
  }

  const repoListAssignmentsToPush = [...assignments.values()];
  return {
    mergedCollections,
    listsToCreateOnGithub,
    repoListAssignmentsToPush,
    summary: {
      importedLists,
      createdRemoteLists: listsToCreateOnGithub.length,
      updatedRepos: repoListAssignmentsToPush.length,
      totalLists: mergedCollections.length,
    },
    warnings,
  };
}

/* ------------------------------------- sync ------------------------------------- */

const CREATE_LIST_MUTATION = `mutation($input: CreateUserListInput!) {
  createUserList(input: $input) { list { id } }
}`;

const UPDATE_ITEM_MUTATION = `mutation($input: UpdateUserListsForItemInput!) {
  updateUserListsForItem(input: $input) { lists { id } }
}`;

/**
 * Pulls the remote lists, merges them, then pushes what GitHub is missing. Never rejects: when
 * the push stops early, the merged collections are still returned with `partial: true`.
 */
export async function syncStarListsBidirectional(
  http: HttpPort,
  localCollections: readonly StarCollection[],
  opts: GithubListsSyncOptions = {},
): Promise<GithubListsSyncResult> {
  const client = createClient(http, opts);
  const remote = await fetchLists(client, opts);
  const plan = computeStarListsMergePlan(localCollections, remote.lists, opts);
  const result: GithubListsSyncResult = {
    ok: remote.ok,
    partial: !remote.complete,
    cancelled: remote.cancelled,
    mergedCollections: plan.mergedCollections,
    plan,
    summary: { ...plan.summary, createdRemoteLists: 0, updatedRepos: 0 },
    ...(remote.error ? { error: remote.error } : {}),
    warnings: [...remote.warnings, ...plan.warnings],
  };
  // A membership we failed to read would be erased by the write, so an incomplete pull ends here.
  if (opts.mode === "pull_only" || !remote.complete) return result;

  /** Records the first reason to stop; later ones are consequences of it. */
  const stop = (failure: Failure) => {
    if (!result.error && !result.cancelled) {
      if (failure.cancelled) result.cancelled = true;
      else result.error = failure.error;
    }
    result.ok = false;
    result.partial = true;
    return result;
  };
  const skip = (warning: GithubListsWarning) => {
    result.warnings.push(warning);
    result.partial = true;
  };
  /** Runs one mutation; a refusal that concerns only this item does not end the run. */
  const mutate = async (
    query: string,
    input: Record<string, unknown>,
    field: ListsMutationField,
  ): Promise<{ payload: Record<string, unknown> } | { rejected: string } | { stopped: Failure }> => {
    const answer = await ask(client, query, { input }, opts.signal);
    const error = isFailure(answer) ? (answer.cancelled ? undefined : answer.error) : answer.error;
    if (error?.code === "graphql_error" && "rejected" in answer && answer.rejected) return { rejected: error.message };
    if (error?.code === "graphql_error") {
      return { stopped: { cancelled: false, error: { code: "network_error", message: "GitHub did not confirm the Lists change." } } };
    }
    if (isFailure(answer)) return { stopped: answer };
    if (error) return { stopped: { cancelled: false, error } };
    const payload = asRecord(answer.data?.[field]);
    return payload && confirmsListsMutation(field, payload, input) ? { payload }
      : { stopped: { cancelled: false, error: { code: "network_error", message: "GitHub did not confirm the Lists change." } } };
  };

  const createdIds = new Map<string, string>();
  for (const list of plan.listsToCreateOnGithub) {
    const outcome = await mutate(
      CREATE_LIST_MUTATION,
      { name: list.name, isPrivate: opts.newListsPrivate ?? true },
      "createUserList",
    );
    if ("stopped" in outcome) return stop(outcome.stopped);
    const id = "payload" in outcome ? asText(asRecord(outcome.payload.list)?.id) : "";
    if (id) {
      createdIds.set(list.key, id);
      result.summary.createdRemoteLists++;
    } else {
      skip({
        code: "create_failed",
        message: "rejected" in outcome ? outcome.rejected : "GitHub returned no id for the list.",
        list: list.name,
      });
    }
  }

  // Repos whose only new list could not be created have nothing left to write.
  const pending = plan.repoListAssignmentsToPush
    .map((assignment) => ({
      ...assignment,
      listIds: [
        ...assignment.listIds,
        ...assignment.newListKeys.flatMap((key) => createdIds.get(key) ?? []),
      ],
    }))
    .filter((a) => a.listIds.length > 0);

  const unresolved = pending.filter((assignment) => !assignment.repoNodeId);
  for (let start = 0; start < unresolved.length; start += GRAPHQL_BATCH_SIZE) {
    const batch = unresolved.slice(start, start + GRAPHQL_BATCH_SIZE);
    const variables: Record<string, string> = {};
    batch.forEach((assignment, i) => {
      const [owner, name] = assignment.repoFullName.split("/");
      variables[`o${i}`] = owner;
      variables[`n${i}`] = name;
    });
    const query = [
      `query(${batch.map((_, i) => `$o${i}: String!, $n${i}: String!`).join(", ")}) {`,
      ...batch.map((_, i) => `  r${i}: repository(owner: $o${i}, name: $n${i}) { id }`),
      "}",
    ].join("\n");
    const answer = await ask(client, query, variables, opts.signal);
    if (isFailure(answer)) return stop(answer);
    if (answer.error?.code === "rate_limit") return stop({ cancelled: false, error: answer.error });
    batch.forEach((assignment, i) => {
      const id = asText(asRecord(answer.data?.[`r${i}`])?.id);
      if (id) assignment.repoNodeId = id;
      else {
        skip({
          code: "repo_unresolved",
          message: "GitHub could not find the repository or refused access to it.",
          repo: assignment.repoFullName,
        });
      }
    });
  }

  // Keyed by node id: a renamed repo is listed remotely under another name than locally, and its
  // current memberships would be lost if names alone were compared.
  const current = new Map<string, Set<string>>();
  for (const list of remote.lists) {
    for (const nodeId of Object.values(list.repoNodeIds ?? {})) {
      current.set(nodeId, (current.get(nodeId) ?? new Set<string>()).add(list.id));
    }
  }
  const writes = new Map<string, { repo: string; listIds: Set<string> }>();
  for (const { repoNodeId, repoFullName, listIds } of pending) {
    if (!repoNodeId) continue;
    const write = writes.get(repoNodeId) ?? {
      repo: repoFullName,
      listIds: new Set(current.get(repoNodeId)),
    };
    for (const id of listIds) write.listIds.add(id);
    writes.set(repoNodeId, write);
  }
  const queue = [...writes].filter(
    ([nodeId, write]) => write.listIds.size > (current.get(nodeId)?.size ?? 0),
  );

  let halted = false;
  const worker = async () => {
    while (!halted) {
      const next = queue.shift();
      if (!next) return;
      const [itemId, write] = next;
      const outcome = await mutate(
        UPDATE_ITEM_MUTATION,
        { itemId, listIds: [...write.listIds] },
        "updateUserListsForItem",
      );
      if ("stopped" in outcome) {
        halted = true;
        stop(outcome.stopped);
      } else if ("rejected" in outcome) {
        skip({ code: "update_failed", message: outcome.rejected, repo: write.repo });
      } else {
        result.summary.updatedRepos++;
      }
    }
  };
  await Promise.all(Array.from({ length: GITHUB_LISTS_WRITE_CONCURRENCY }, worker));
  return result;
}
