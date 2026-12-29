import type { AppConfig, HttpPort, HttpRequest, HttpResponse, StarCollection, SyncQueueItem } from "@asterism/core";
import { isRateLimited, type StarSyncConfig } from "./githubStarSync";
import { capOutboxState, enqueueOutboxOp, repairOutboxState } from "./offlineSyncQueue";
import { normalizeStarCollections } from "./stateMigrations";

export type GithubWriteKind = "star" | "follow" | "lists";
export type GithubWriteOp = Exclude<SyncQueueItem["kind"], "push_gist">;
export type GithubWriteJob = SyncQueueItem & { kind: GithubWriteOp };

function isWriteJob(item: SyncQueueItem): item is GithubWriteJob {
  return item.kind !== "push_gist";
}

export function githubWriteKind(op: GithubWriteOp): GithubWriteKind {
  switch (op) {
    case "sync_lists": return "lists";
    case "follow_user":
    case "unfollow_user": return "follow";
    default: return "star";
  }
}

const STORAGE_PREFIX = "asterism:github-write-account:";
const PERMISSIONS_PREFIX = "asterism:github-write-permissions:";
const CREDENTIAL_REVISION = "asterism:github-write-credential-revision";
const INTENT_PREFIX = "asterism:github-write-intent:";
const switches = ["star", "follow", "lists"] as const;
type Permissions = Record<GithubWriteKind, boolean>;
const off: Permissions = { star: false, follow: false, lists: false };

function readCredentialRevision(): string | undefined {
  try {
    return localStorage.getItem(CREDENTIAL_REVISION) ?? "";
  } catch {
    return undefined;
  }
}

export function githubWriteSwitches(config: AppConfig): Permissions {
  return {
    star: (config as StarSyncConfig).syncKeepToGithub === true,
    follow: config.syncFollowToGithub === true,
    lists: config.syncListsToGithub === true,
  };
}

export function githubAccountId(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function listWritePlan(collections: StarCollection[] | undefined): string {
  return JSON.stringify((collections ?? []).map(({ id, name, repoFullNames }) => [id, name, repoFullNames]));
}

interface AccountJournal {
  jobs: GithubWriteJob[];
  /** A mutation was handed to the transport. It is never retried automatically after a reload. */
  submitted: string[];
  intents: Record<string, string>;
  collections: StarCollection[] | undefined;
}

function read(id: number): AccountJournal {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_PREFIX + id) ?? "null");
    if (value && typeof value === "object") {
      const jobs = repairOutboxState({ items: value.jobs }).items.filter(isWriteJob);
      const submitted = new Set(Array.isArray(value.submitted) ? value.submitted : []);
      return {
        jobs,
        submitted: jobs.map((job) => job.id).filter((key) => submitted.has(key)),
        intents: Object.fromEntries(jobs.flatMap(({ id }) =>
          typeof value.intents?.[id] === "string" ? [[id, value.intents[id]]] : [])),
        collections: normalizeStarCollections(value.collections),
      };
    }
  } catch {
    // An unreadable journal confers no authority.
  }
  return { jobs: [], submitted: [], intents: {}, collections: undefined };
}

function readPermissions(id: number): Permissions & { revision: number } {
  try {
    const value = JSON.parse(localStorage.getItem(PERMISSIONS_PREFIX + id) ?? "null");
    if (value && typeof value === "object" && Number.isSafeInteger(value.revision) && value.revision > 0) {
      return { star: value.star === true, follow: value.follow === true, lists: value.lists === true, revision: value.revision };
    }
  } catch {
    // An unreadable permission confers no authority.
  }
  return { ...off, revision: 0 };
}

function writePermissions(id: number, value: Permissions & { revision: number }): boolean {
  const key = PERMISSIONS_PREFIX + id;
  try {
    localStorage.setItem(key, JSON.stringify({ ...value, revision: value.revision + 1 }));
    return true;
  } catch {
    // If replacement failed, discard old grants where storage still permits removal.
    try { localStorage.removeItem(key); } catch { /* No durable storage. */ }
    return false;
  }
}

function write(id: number, journal: AccountJournal): boolean {
  try {
    localStorage.setItem(STORAGE_PREFIX + id, JSON.stringify(journal));
    return true;
  } catch {
    return false;
  }
}

function mutation(req: HttpRequest): boolean {
  if (req.method === "PUT" || req.method === "DELETE") return true;
  if (req.method !== "POST") return false;
  if (req.url !== "https://api.github.com/graphql") return true;
  try {
    const query: unknown = JSON.parse(req.body ?? "{}").query;
    return typeof query !== "string" || !/^\s*query\b/.test(query);
  } catch {
    return true;
  }
}

function revoked(response: HttpResponse): boolean {
  if (response.status === 401 || (response.status === 403 && !isRateLimited(response))) return true;
  if (response.status !== 200) return false;
  try {
    const errors: unknown = JSON.parse(response.text).errors;
    return Array.isArray(errors) && errors.some((error) =>
      ["FORBIDDEN", "UNAUTHENTICATED", "INSUFFICIENT_SCOPES"].includes(error?.type ?? error?.extensions?.code));
  } catch {
    return false;
  }
}

export interface GithubWriteLease {
  accountId: number;
  signal: AbortSignal;
  token: string;
  isCurrent: () => boolean;
  http: HttpPort;
}

/** Owns non-Gist authority. App state and backups never supply identity, consent or replayable jobs. */
export function createGithubWriteAuthorization(http: HttpPort, isLive: () => boolean, changed: () => void) {
  let token = "";
  let accountId: number | undefined;
  let access = new AbortController();
  let proof = new AbortController();
  let verification: Promise<void> | undefined;
  let blocked: Permissions = { ...off };
  let revokedToken = false;
  let credentialRevision = readCredentialRevision();
  const ownsCredentialSession = () => credentialRevision !== undefined && credentialRevision === readCredentialRevision();

  const invalidate = () => {
    access.abort();
    access = new AbortController();
  };

  const replace = (credential: string, verifiedId?: number, revision = readCredentialRevision()) => {
    invalidate();
    proof.abort();
    proof = new AbortController();
    verification = undefined;
    revokedToken = false;
    blocked = { ...off };
    credentialRevision = revision;
    token = credential.trim();
    accountId = token && ownsCredentialSession() ? verifiedId : undefined;
    changed();
  };

  const restoreCredential = (credential: string, revision: string | undefined) => {
    if (revision === undefined || revision !== readCredentialRevision()) {
      replace("");
      return false;
    }
    replace(credential, undefined, revision);
    return true;
  };

  const commitCredential = (credential: string, verifiedId?: number) => {
    const revision = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try { localStorage.setItem(CREDENTIAL_REVISION, revision); } catch { /* No durable grants. */ }
    replace(credential, verifiedId, revision);
  };

  const verify = async (explicit = false): Promise<void> => {
    if (!token || accountId || !ownsCredentialSession() || (!explicit && revokedToken) || navigator.onLine === false) return;
    if (verification) return verification;
    const signal = proof.signal;
    verification = (async () => {
      try {
        const response = await http.request({
          url: "https://api.github.com/user",
          method: "GET",
          headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
          timeoutMs: 10_000,
          signal,
        });
        if (signal.aborted || !ownsCredentialSession()) return;
        if (response.status === 401) revokedToken = true;
        if (response.status !== 200) return;
        accountId = githubAccountId(JSON.parse(response.text).id);
        revokedToken = false;
        if (accountId) changed();
      } catch {
        // The credential can still be used for reads. Stay unverified until a later attempt.
      } finally {
        if (!signal.aborted) verification = undefined;
      }
    })();
    return verification;
  };

  const permissions = (): Permissions => {
    if (!accountId || !ownsCredentialSession()) return off;
    const saved = readPermissions(accountId);
    return { star: saved.star && !blocked.star, follow: saved.follow && !blocked.follow, lists: saved.lists && !blocked.lists };
  };

  const setPermissions = (before: Permissions, after: Permissions): boolean => {
    const edited = switches.filter((kind) => before[kind] !== after[kind]);
    if (!edited.length) return true;
    if (!accountId || !ownsCredentialSession()) return false;
    invalidate();
    const settings = readPermissions(accountId);
    for (const kind of edited) {
      // A storage failure must not leave a newly disabled permission usable in this session.
      blocked[kind] = true;
      settings[kind] = after[kind];
    }
    const saved = writePermissions(accountId, settings);
    if (saved) for (const kind of edited) blocked[kind] = false;
    changed();
    return saved;
  };

  const capture = (kind: GithubWriteKind): GithubWriteLease | undefined => {
    const id = accountId;
    const credential = token;
    const signal = access.signal;
    if (!id || !ownsCredentialSession() || !isLive()) return;
    const settings = readPermissions(id);
    if (blocked[kind] || !settings[kind]) return;
    const isCurrent = () => {
      if (signal.aborted || !ownsCredentialSession() || !isLive() || blocked[kind]) return false;
      const active = readPermissions(id);
      return active[kind] && active.revision === settings.revision;
    };
    return {
      accountId: id, signal, token: credential, isCurrent,
      http: {
        async request(req) {
          if (!isCurrent()) throw new DOMException("GitHub write authorization changed", "AbortError");
          if (navigator.onLine === false) throw new Error("Offline");
          const scopedSignal = req.signal ? AbortSignal.any([signal, req.signal]) : signal;
          scopedSignal.throwIfAborted();
          if (new URL(req.url).origin !== "https://api.github.com") throw new Error("Invalid GitHub API origin");
          const headers = Object.fromEntries(Object.entries(req.headers ?? {})
            .filter(([key]) => key.toLowerCase() !== "authorization"));
          const response = await http.request({
            ...req,
            headers: { ...headers, Authorization: `Bearer ${credential}` },
            auth: undefined,
            signal: scopedSignal,
          });
          if (!isCurrent()) throw new DOMException("GitHub write authorization changed", "AbortError");
          scopedSignal.throwIfAborted();
          if (revoked(response)) {
            invalidate();
            if (response.status === 401) {
              revokedToken = true;
              accountId = undefined;
            } else {
              blocked[kind] = true;
              const permission = readPermissions(id);
              permission[kind] = false;
              writePermissions(id, permission);
            }
            changed();
          }
          return response;
        },
      },
    };
  };

  const intentKey = (kind: GithubWriteOp, target: string) =>
    `${INTENT_PREFIX}${githubWriteKind(kind)}:${target.trim().toLowerCase()}`;
  const readIntent = (kind: GithubWriteOp, target: string) => localStorage.getItem(intentKey(kind, target)) ?? "";

  function recordIntent(kind: "star_repo" | "unstar_repo" | "follow_user" | "unfollow_user", target: string) {
    try {
      const key = intentKey(kind, target);
      if (localStorage.getItem(key)?.startsWith(kind + ":")) return;
      localStorage.setItem(key, `${kind}:${Date.now()}-${Math.random().toString(36).slice(2)}`);
    } catch {
      invalidate();
    }
  }

  function intentGuard(kind: GithubWriteOp, target: string) {
    try {
      const intent = readIntent(kind, target);
      return () => {
        try {
          return (!intent || intent.startsWith(kind + ":")) && readIntent(kind, target) === intent;
        } catch {
          return false;
        }
      };
    } catch {
      return () => false;
    }
  }

  function discard(kind: GithubWriteOp, target: string) {
    if (!accountId || !ownsCredentialSession()) return false;
    const journal = read(accountId);
    const scope = githubWriteKind(kind);
    const key = target.trim().toLowerCase();
    const jobs = journal.jobs.filter((job) => githubWriteKind(job.kind) !== scope || job.target !== key);
    if (jobs.length === journal.jobs.length) return false;
    journal.jobs = jobs;
    journal.intents = Object.fromEntries(jobs.flatMap(({ id }) =>
      journal.intents[id] ? [[id, journal.intents[id]]] : []));
    journal.submitted = journal.submitted.filter((id) => jobs.some((job) => job.id === id));
    if (!jobs.some(({ kind }) => kind === "sync_lists")) journal.collections = undefined;
    return write(accountId, journal);
  }

  function enqueue(lease: GithubWriteLease, kind: GithubWriteOp, target: string, collections?: StarCollection[]) {
    if (!lease.isCurrent()) return;
    if (!intentGuard(kind, target)()) return;
    const journal = read(lease.accountId);
    // A new intent always receives a new id, even when its target and timestamp match an older one.
    const jobs = journal.jobs.filter((job) => job.kind !== kind || job.target !== target.trim().toLowerCase());
    journal.jobs = enqueueOutboxOp({ items: jobs, updatedAt: "" }, { kind, target }).items.filter(isWriteJob);
    const intent = readIntent(kind, target);
    journal.intents = Object.fromEntries(journal.jobs.map(({ id }) =>
      [id, jobs.some((job) => job.id === id) ? journal.intents[id] ?? "" : intent]));
    journal.submitted = journal.submitted.filter((id) => journal.jobs.some((job) => job.id === id));
    if (kind === "sync_lists") journal.collections = collections ?? [];
    write(lease.accountId, journal);
  }

  const jobs = () => {
    if (!accountId || !ownsCredentialSession()) return [];
    const journal = read(accountId);
    return journal.jobs.filter((job) => !journal.submitted.includes(job.id));
  };

  function openJob(lease: GithubWriteLease, job: GithubWriteJob, getCollections: () => StarCollection[] | undefined, matchesLocal: () => boolean) {
    const id = lease.accountId;
    let submitted = false;
    let settled = false;
    const collections = job.kind === "sync_lists" ? read(id).collections : undefined;
    const plan = collections && listWritePlan(collections);
    const samePlan = () => job.kind !== "sync_lists" || (plan !== undefined && plan === listWritePlan(getCollections()));
    const matchesIntent = (journal: AccountJournal) => {
      try {
        const intent = readIntent(job.kind, job.target);
        return (journal.intents[job.id] ?? "") === intent && (!intent || intent.startsWith(job.kind + ":"));
      } catch {
        return false;
      }
    };
    function isCurrent() {
      if (!lease.isCurrent() || !samePlan() || !matchesLocal()) return false;
      if (settled) return true;
      const journal = read(id);
      return journal.jobs.some((row) => row.id === job.id) && matchesIntent(journal);
    }
    return {
      collections,
      isCurrent,
      lease: {
        ...lease,
        isCurrent,
        http: {
          async request(req: HttpRequest) {
            if (settled || !isCurrent()) throw new DOMException("GitHub write job changed", "AbortError");
            if (mutation(req) && !submitted && navigator.onLine !== false) {
              const journal = read(id);
              if (journal.submitted.includes(job.id)) throw new DOMException("GitHub write job already started", "AbortError");
              journal.submitted.push(job.id);
              if (!write(id, journal)) throw new DOMException("Cannot record GitHub write job", "AbortError");
              submitted = true;
            }
            return lease.http.request(req);
          },
        },
      },
      settle(result: SyncQueueItem | undefined) {
        const journal = read(id);
        if (!journal.jobs.some((row) => row.id === job.id)) return;
        if (journal.submitted.includes(job.id) && !submitted) return;
        if (!lease.isCurrent() && !submitted) return;
        const current = lease.isCurrent() && samePlan() && matchesLocal() && matchesIntent(journal);
        settled = current;
        journal.jobs = capOutboxState({
          items: journal.jobs.flatMap((row) => row.id === job.id ? (result && current ? [result] : []) : [row]),
          updatedAt: "",
        }).items.filter(isWriteJob);
        journal.submitted = journal.submitted.filter((key) => key !== job.id);
        if (!journal.jobs.some((row) => row.id === job.id)) delete journal.intents[job.id];
        if (!journal.jobs.some(({ kind }) => kind === "sync_lists")) journal.collections = undefined;
        write(id, journal);
      },
    };
  }

  return {
    replace, restoreCredential, credentialStamp: readCredentialRevision, commitCredential, verify, invalidate,
    setPermissions, capture, recordIntent, intentGuard, discard, enqueue, jobs, openJob,
    observeStorage(key: string | null) {
      const changedCredential = (key === CREDENTIAL_REVISION || key === null) && !ownsCredentialSession();
      const changedPermissions = accountId && key === PERMISSIONS_PREFIX + accountId;
      if (changedCredential || changedPermissions || key === null) {
        invalidate();
        changed();
      }
    },
    dispose() {
      invalidate();
      proof.abort();
      verification = undefined;
    },
    get signal() { return access.signal; },
    project(config: AppConfig): StarSyncConfig {
      const value = permissions();
      return {
        ...config,
        syncKeepToGithub: value.star,
        syncFollowToGithub: value.follow,
        syncListsToGithub: value.lists,
      };
    },
  };
}
