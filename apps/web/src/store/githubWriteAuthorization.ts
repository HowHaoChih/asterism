import type { AppConfig, HttpPort, HttpRequest, HttpResponse, StarCollection, SyncQueueItem } from "@asterism/core";
import { isRateLimited, type StarSyncConfig } from "./githubStarSync";
import { capOutboxState, enqueueOutboxOp, isValidOutboxTarget, repairOutboxState } from "./offlineSyncQueue";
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

function newStamp(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function revisionContext(revision: string) {
  const [, recovery = "", fault = ""] = revision.split("|");
  return { recovery, fault };
}

function nextCredentialRevision(previous: string, interrupted = false): string {
  const { recovery, fault } = revisionContext(previous);
  return [newStamp(), interrupted ? newStamp() : recovery, previous.startsWith("storage:") ? newStamp() : fault].join("|");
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

export function listWritePlan(collections: readonly StarCollection[] | undefined): string {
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
  const raw = localStorage.getItem(STORAGE_PREFIX + id);
  if (raw === null) return { jobs: [], submitted: [], intents: {}, collections: undefined };
  const value = JSON.parse(raw);
  if (!value || !Array.isArray(value.jobs)) throw new Error("GitHub write journal unavailable");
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

type PermissionRevision = Permissions & { revision: number; stamp?: string; recovery?: string };
function readPermissions(id: number): PermissionRevision {
  try {
    const value = JSON.parse(localStorage.getItem(PERMISSIONS_PREFIX + id) ?? "null");
    if (value && typeof value === "object" && Number.isSafeInteger(value.revision) && value.revision > 0) {
      return {
        star: value.star === true, follow: value.follow === true, lists: value.lists === true, revision: value.revision,
        stamp: typeof value.stamp === "string" ? value.stamp : undefined,
        recovery: typeof value.recovery === "string" ? value.recovery : undefined,
      };
    }
  } catch {
    // An unreadable permission confers no authority.
  }
  return { ...off, revision: 0 };
}

function writePermissions(id: number, value: PermissionRevision): boolean {
  const key = PERMISSIONS_PREFIX + id;
  try {
    localStorage.setItem(key, JSON.stringify({
      ...value, revision: value.revision + 1, stamp: newStamp(),
    }));
    return true;
  } catch {
    // If replacement failed, discard old grants where storage still permits removal.
    try { localStorage.removeItem(key); } catch { /* No durable storage. */ }
    return false;
  }
}

function write(id: number, journal: AccountJournal) {
  localStorage.setItem(STORAGE_PREFIX + id, JSON.stringify(journal));
}

export function isGithubMutation(req: HttpRequest): boolean {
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

export function linkWriteSignal(signal: AbortSignal, other?: AbortSignal) {
  if (!other || signal === other) return { signal, detach: () => {} };
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted || other.aborted) abort();
  else {
    signal.addEventListener("abort", abort, { once: true });
    other.addEventListener("abort", abort, { once: true });
  }
  return {
    signal: controller.signal,
    detach() {
      signal.removeEventListener("abort", abort);
      other.removeEventListener("abort", abort);
    },
  };
}

type WriteRefusal = "unauthorized" | "missing_scope";

function refusal(response: HttpResponse): WriteRefusal | undefined {
  if (response.status === 401) return "unauthorized";
  if (response.status === 403 && !isRateLimited(response)) return "missing_scope";
  if (response.status !== 200) return;
  try {
    const errors: unknown = JSON.parse(response.text).errors;
    if (!Array.isArray(errors)) return;
    const types = errors.map((error) => error?.type ?? error?.extensions?.code);
    if (types.includes("UNAUTHENTICATED")) return "unauthorized";
    if (types.includes("INSUFFICIENT_SCOPES") || types.includes("FORBIDDEN")) return "missing_scope";
  } catch { /* Some responses have no JSON body. */ }
}

export interface GithubWriteHttp extends HttpPort {
  request(req: HttpRequest, stillWanted?: () => boolean): Promise<HttpResponse>;
}

export interface GithubWriteLease {
  accountId: number;
  signal: AbortSignal;
  token: string;
  isCurrent: () => boolean;
  http: GithubWriteHttp;
}

/** Owns non-Gist authority. App state and backups never supply identity, consent or replayable jobs. */
export function createGithubWriteAuthorization(
  http: HttpPort,
  isLive: () => boolean,
  changed: () => void,
  reportStorageFault: (blocked: boolean) => void,
  reportRefusal: (kind: GithubWriteKind, reason: WriteRefusal, url: string) => void,
) {
  let token = "";
  let accountId: number | undefined;
  let access = new AbortController();
  let proof = new AbortController();
  let verification: Promise<void> | undefined;
  let blocked: Permissions = { ...off };
  let revokedToken = false;
  let storageFault = false;
  const pendingEdits = new Map<number, Promise<unknown>>();
  let credentialRevision = readCredentialRevision();
  const ownsCredentialSession = () => credentialRevision !== undefined &&
    !/^(?:pending|storage):/.test(credentialRevision) && credentialRevision === readCredentialRevision();

  const invalidate = () => {
    access.abort();
    access = new AbortController();
  };
  function failStorage(fence = true) {
    if (storageFault) return;
    storageFault = true;
    invalidate();
    if (fence && ownsCredentialSession()) {
      try {
        localStorage.setItem(CREDENTIAL_REVISION, `storage:${credentialRevision}`);
      } catch {
        // A full store may still allow deletion. Never delete the work itself on an I/O error.
        try { if (accountId) localStorage.removeItem(PERMISSIONS_PREFIX + accountId); } catch { /* Storage is blocked. */ }
      }
    }
    // A journal can be read from render. Publish the failure after that render.
    queueMicrotask(() => { if (storageFault) { changed(); reportStorageFault(true); } });
  }

  function readJournal(id: number): AccountJournal | undefined {
    if (storageFault) return;
    try { return read(id); } catch { failStorage(); }
  }

  function editJournal<T>(id: number, edit: (journal: AccountJournal) => T): Promise<T | undefined> {
    const operation = (async () => {
      try {
        const locks = navigator.locks;
        if (!locks) throw new Error("GitHub write journal requires shared locks");
        return await locks.request(`${STORAGE_PREFIX}${id}`, () => {
          const journal = readJournal(id);
          return journal && edit(journal);
        });
      } catch {
        failStorage();
      }
    })();
    pendingEdits.set(id, operation);
    void operation.then(() => { if (pendingEdits.get(id) === operation) pendingEdits.delete(id); });
    return operation;
  }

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
    if (revision === undefined || revision.startsWith("pending:") || revision !== readCredentialRevision()) {
      replace("");
      return false;
    }
    replace(credential, undefined, revision);
    if (revision.startsWith("storage:")) failStorage(false);
    return true;
  };

  function finishInterruptedCredential(pending: string) {
    if (readCredentialRevision() !== pending) return;
    localStorage.setItem(CREDENTIAL_REVISION, nextCredentialRevision(pending, true));
  }

  async function loadCredential(load: () => Promise<string | null>) {
    let revision = readCredentialRevision();
    const read = async () => ({ credential: await load(), revision });
    try {
      if (revision === undefined) throw new Error("GitHub credential revision unavailable");
      if (!revision.startsWith("pending:")) return await read();
      if (!navigator.locks) throw new Error("GitHub credential recovery requires shared locks");
      return await navigator.locks.request(CREDENTIAL_REVISION, async () => {
        revision = readCredentialRevision();
        if (revision === undefined) throw new Error("GitHub credential revision unavailable");
        if (revision.startsWith("pending:")) finishInterruptedCredential(revision);
        revision = readCredentialRevision();
        return read();
      });
    } catch {
      failStorage(false);
      return { credential: null, revision: undefined };
    }
  }

  const withCredentialChange = async (save: (revision: string) => Promise<void>) => {
    const reserve = async () => {
      const previous = readCredentialRevision();
      if (previous === undefined) { failStorage(); throw new Error("GitHub credential revision unavailable"); }
      const pending = `pending:${nextCredentialRevision(previous, previous.startsWith("pending:"))}`;
      try { localStorage.setItem(CREDENTIAL_REVISION, pending); } catch (error) { failStorage(); throw error; }
      try {
        await save(pending);
      } finally {
        try { finishInterruptedCredential(pending); } catch { failStorage(false); }
      }
    };
    if (navigator.locks) await navigator.locks.request(CREDENTIAL_REVISION, reserve);
    else await reserve();
  };

  const commitCredential = (pending: string, credential: string, verifiedId?: number) => {
    const revision = pending.slice("pending:".length);
    if (readCredentialRevision() !== pending) throw new Error("GitHub credential changed");
    try { localStorage.setItem(CREDENTIAL_REVISION, revision); } catch (error) { failStorage(false); throw error; }
    storageFault = false;
    reportStorageFault(false);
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
    if (storageFault || !accountId || !ownsCredentialSession()) return off;
    const saved = readPermissions(accountId);
    if ((saved.recovery ?? "") !== revisionContext(credentialRevision ?? "").recovery) return off;
    return { star: saved.star && !blocked.star, follow: saved.follow && !blocked.follow, lists: saved.lists && !blocked.lists };
  };

  const setPermissions = (before: Permissions, after: Permissions): boolean => {
    const edited = switches.filter((kind) => before[kind] !== after[kind]);
    if (!edited.length) return true;
    if (storageFault || !accountId || !ownsCredentialSession()) return false;
    invalidate();
    const settings = readPermissions(accountId);
    const { recovery } = revisionContext(credentialRevision ?? "");
    if ((settings.recovery ?? "") !== recovery) Object.assign(settings, off, { recovery });
    for (const kind of edited) {
      // A storage failure must not leave a newly disabled permission usable in this session.
      blocked[kind] = true;
      settings[kind] = after[kind];
    }
    const saved = writePermissions(accountId, settings);
    if (saved) for (const kind of edited) blocked[kind] = false;
    else failStorage();
    changed();
    return saved;
  };

  const capture = (kind: GithubWriteKind): GithubWriteLease | undefined => {
    const id = accountId;
    const credential = token;
    const signal = access.signal;
    if (storageFault || !id || !ownsCredentialSession() || !isLive()) return;
    if (!navigator.locks) {
      failStorage(false);
      return;
    }
    const settings = readPermissions(id);
    if (blocked[kind] || !settings[kind] || (settings.recovery ?? "") !== revisionContext(credentialRevision ?? "").recovery) return;
    const isCurrent = () => {
      if (signal.aborted || !ownsCredentialSession() || !isLive() || blocked[kind]) return false;
      const active = readPermissions(id);
      return active[kind] && active.revision === settings.revision && active.stamp === settings.stamp;
    };
    return {
      accountId: id, signal, token: credential, isCurrent,
      http: {
        async request(req, stillWanted) {
          let edit = pendingEdits.get(id);
          while (edit) {
            await edit;
            edit = pendingEdits.get(id);
          }
          if (!isCurrent() || stillWanted?.() === false) {
            throw new DOMException("GitHub write authorization or intent changed", "AbortError");
          }
          if (navigator.onLine === false) throw new Error("Offline");
          if (new URL(req.url).origin !== "https://api.github.com") throw new Error("Invalid GitHub API origin");
          const headers = Object.fromEntries(Object.entries(req.headers ?? {})
            .filter(([key]) => key.toLowerCase() !== "authorization"));
          const linked = linkWriteSignal(signal, req.signal);
          let response;
          try {
            linked.signal.throwIfAborted();
            response = await http.request({
              ...req,
              headers: { ...headers, Authorization: `Bearer ${credential}` },
              auth: undefined,
              signal: linked.signal,
            });
            if (!isCurrent()) throw new DOMException("GitHub write authorization changed", "AbortError");
            linked.signal.throwIfAborted();
          } finally {
            linked.detach();
          }
          const denied = refusal(response);
          if (denied) {
            invalidate();
            if (denied === "unauthorized") {
              if (!writePermissions(id, { ...readPermissions(id), ...off })) failStorage();
              revokedToken = true;
              accountId = undefined;
            } else {
              blocked[kind] = true;
              const permission = readPermissions(id);
              permission[kind] = false;
              if (!writePermissions(id, permission)) failStorage();
            }
            changed();
            reportRefusal(kind, denied, req.url);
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
    if (!isValidOutboxTarget(kind, target)) return;
    try {
      const key = intentKey(kind, target);
      if (localStorage.getItem(key)?.startsWith(kind + ":")) return;
      localStorage.setItem(key, `${kind}:${Date.now()}-${Math.random().toString(36).slice(2)}`);
    } catch {
      failStorage();
    }
  }

  function intentGuard(kind: GithubWriteOp, target: string) {
    try {
      const intent = readIntent(kind, target);
      return () => {
        try {
          return (!intent || intent.startsWith(kind + ":")) && readIntent(kind, target) === intent;
        } catch {
          failStorage();
          return false;
        }
      };
    } catch {
      failStorage();
      return () => false;
    }
  }

  async function discard(kind: GithubWriteOp, target: string) {
    if (!accountId || !ownsCredentialSession()) return false;
    const id = accountId;
    const scope = githubWriteKind(kind);
    const key = target.trim().toLowerCase();
    const discarded = new Set(readJournal(id)?.jobs.filter((job) =>
      githubWriteKind(job.kind) === scope && job.target === key).map((job) => job.id));
    if (!discarded.size) return false;
    return editJournal(id, (journal) => {
      if (accountId !== id || !ownsCredentialSession()) return false;
      const jobs = journal.jobs.filter((job) => !discarded.has(job.id));
      if (jobs.length === journal.jobs.length) return false;
      journal.jobs = jobs;
      journal.intents = Object.fromEntries(jobs.flatMap(({ id }) =>
        journal.intents[id] ? [[id, journal.intents[id]]] : []));
      journal.submitted = journal.submitted.filter((id) => jobs.some((job) => job.id === id));
      if (!jobs.some(({ kind }) => kind === "sync_lists")) journal.collections = undefined;
      write(id, journal);
      return true;
    });
  }

  async function enqueue(lease: GithubWriteLease, kind: GithubWriteOp, target: string, collections?: StarCollection[]) {
    const matches = intentGuard(kind, target);
    if (!lease.isCurrent() || !matches()) return;
    await editJournal(lease.accountId, (journal) => {
      if (!lease.isCurrent() || !matches()) return;
      // A new intent always receives a new id, even when its timestamp matches an older one.
      const jobs = journal.jobs.filter((job) => job.kind !== kind || job.target !== target.trim().toLowerCase());
      journal.jobs = enqueueOutboxOp({ items: jobs, updatedAt: "" }, { kind, target }).items.filter(isWriteJob);
      const intent = readIntent(kind, target);
      journal.intents = Object.fromEntries(journal.jobs.map(({ id }) =>
        [id, jobs.some((job) => job.id === id) ? journal.intents[id] ?? "" : intent]));
      journal.submitted = journal.submitted.filter((id) => journal.jobs.some((job) => job.id === id));
      if (kind === "sync_lists") journal.collections = collections ?? [];
      write(lease.accountId, journal);
    });
  }

  const jobs = (): GithubWriteJob[] => {
    if (!accountId || !ownsCredentialSession()) return [];
    const journal = readJournal(accountId);
    return journal?.jobs.map((job) => journal.submitted.includes(job.id)
      ? { ...job, status: "dead_letter", lastError: "write_unconfirmed" } : job) ?? [];
  };

  async function runJob<T>(lease: GithubWriteLease, selected: GithubWriteJob, retryFailed: boolean, run: (job: GithubWriteJob) => Promise<T>) {
    try {
      return await navigator.locks.request(`${STORAGE_PREFIX}${lease.accountId}:job:${selected.id}`, { ifAvailable: true }, (lock) => {
        if (!lock || !lease.isCurrent()) return;
        const journal = readJournal(lease.accountId);
        const current = journal?.jobs.find((job) => job.id === selected.id);
        if (!current || (!retryFailed && (current.status === "dead_letter" || journal?.submitted.includes(selected.id)))) return;
        return run(journal?.submitted.includes(selected.id) ? { ...current, status: "dead_letter" } : current);
      });
    } catch {
      failStorage();
    }
  }

  function openJob(lease: GithubWriteLease, job: GithubWriteJob, getCollections: () => StarCollection[] | undefined, matchesLocal: () => boolean) {
    const id = lease.accountId;
    let submitted = false;
    let settled = false;
    const collections = job.kind === "sync_lists" ? readJournal(id)?.collections : undefined;
    const plan = collections && listWritePlan(collections);
    let effectivePlan: StarCollection[] | undefined;
    const samePlan = () => {
      if (job.kind !== "sync_lists") return true;
      const current = listWritePlan(getCollections());
      return current === plan || (!!effectivePlan && current === listWritePlan(effectivePlan));
    };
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
      const journal = readJournal(id);
      return !!journal?.jobs.some((row) => row.id === job.id) && matchesIntent(journal);
    }
    return {
      collections,
      setRetryPlan(next: StarCollection[]) { effectivePlan = next; },
      isCurrent,
      lease: {
        ...lease,
        isCurrent,
        http: {
          async request(req: HttpRequest, stillWanted?: () => boolean) {
            if (settled || !isCurrent()) throw new DOMException("GitHub write job changed", "AbortError");
            if (isGithubMutation(req) && !submitted && navigator.onLine !== false) {
              const claimed = await editJournal(id, (journal) => {
                if (!isCurrent()) return false;
                if (!journal.submitted.includes(job.id)) {
                  journal.submitted.push(job.id);
                  write(id, journal);
                }
                return true;
              });
              if (!claimed) throw new DOMException("Cannot record GitHub write job", "AbortError");
              submitted = true;
            }
            if (!isCurrent()) throw new DOMException("GitHub write job changed", "AbortError");
            return lease.http.request(req, () => !settled && isCurrent() && stillWanted?.() !== false);
          },
        },
      },
      async settle(result: SyncQueueItem | undefined) {
        await editJournal(id, (journal) => {
          if (!journal.jobs.some((row) => row.id === job.id) || !lease.isCurrent()) return;
          const current = samePlan() && matchesLocal() && matchesIntent(journal);
          settled = current;
          journal.jobs = capOutboxState({
            items: journal.jobs.flatMap((row) => row.id === job.id ? (result && current ? [result] : []) : [row]),
            updatedAt: "",
          }).items.filter(isWriteJob);
          journal.submitted = journal.submitted.filter((key) => key !== job.id);
          if (!journal.jobs.some((row) => row.id === job.id)) delete journal.intents[job.id];
          if (!journal.jobs.some(({ kind }) => kind === "sync_lists")) journal.collections = undefined;
          else if (job.kind === "sync_lists" && current && result && effectivePlan) journal.collections = effectivePlan;
          write(id, journal);
        });
      },
    };
  }

  return {
    replace, restoreCredential, loadCredential, withCredentialChange, commitCredential, verify, invalidate,
    setPermissions, capture, recordIntent, intentGuard, discard, enqueue, jobs, runJob, openJob,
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
    get hasStorageFault() { return storageFault; },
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
