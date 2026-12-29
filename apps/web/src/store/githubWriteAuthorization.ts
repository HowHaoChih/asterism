import { githubListsMutationReceipt, type AppConfig, type HttpPort, type HttpRequest, type HttpResponse, type StarCollection, type SyncQueueItem } from "@asterism/core";
import { isRateLimited, starEndpoint, type StarSyncConfig } from "./githubStarSync";
import { capOutboxState, enqueueOutboxOp, isValidOutboxTarget, MAX_OUTBOX_DEAD_LETTER_ITEMS, MAX_OUTBOX_PENDING_ITEMS, repairOutboxState } from "./offlineSyncQueue";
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
  const hadStorageFault = previous.startsWith("storage:");
  return [newStamp(), interrupted || hadStorageFault ? newStamp() : recovery, hadStorageFault ? newStamp() : fault].join("|");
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
  context: Record<string, JobContext>;
  starClaims: Record<string, string>;
  restAttempts: Record<string, RestAttempt>;
  collections: StarCollection[] | undefined;
}

interface RestAttempt {
  method: "PUT" | "DELETE";
  stamp: string;
}

function restKey(kind: "star" | "follow", target: string) {
  return `${kind}:${target.trim().toLowerCase()}`;
}

function restTarget(kind: GithubWriteKind, path: string) {
  if (kind === "lists") return;
  const target = (kind === "star" ? /^\/user\/starred\/(.+)$/ : /^\/user\/following\/(.+)$/).exec(path)?.[1];
  if (target && isValidOutboxTarget(kind === "star" ? "star_repo" : "follow_user", target)) return restKey(kind, target);
}

function readRestAttempts(value: unknown): AccountJournal["restAttempts"] {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("GitHub write journal unavailable");
  const entries = Object.entries(value);
  if (entries.length > MAX_OUTBOX_PENDING_ITEMS || entries.some(([key, attempt]) =>
    !((key.startsWith("star:") && isValidOutboxTarget("star_repo", key.slice(5))) ||
      (key.startsWith("follow:") && isValidOutboxTarget("follow_user", key.slice(7)))) ||
    !attempt || typeof attempt.stamp !== "string" || (attempt.method !== "PUT" && attempt.method !== "DELETE"))) {
    throw new Error("GitHub write journal unavailable");
  }
  return Object.fromEntries(entries);
}

interface JobContext {
  basis?: string;
  fault?: string;
  grant?: string;
  session?: string;
}

function read(id: number): AccountJournal {
  const raw = localStorage.getItem(STORAGE_PREFIX + id);
  if (raw === null) return { jobs: [], submitted: [], intents: {}, context: {}, starClaims: {}, restAttempts: {}, collections: undefined };
  const value = JSON.parse(raw);
  if (!value || !Array.isArray(value.jobs)) throw new Error("GitHub write journal unavailable");
  if (value.submitted !== undefined && (!Array.isArray(value.submitted) ||
      value.submitted.some((id: unknown) => typeof id !== "string"))) {
    throw new Error("GitHub write journal unavailable");
  }
  const submitted = new Set<string>(value.submitted);
  const jobs = repairOutboxState({ items: value.jobs }, { preserve: submitted }).items.filter(isWriteJob);
  const jobIds = new Set(jobs.map(({ id }) => id));
  if (jobs.filter((job) => job.status === "pending").length > MAX_OUTBOX_PENDING_ITEMS ||
      jobs.filter((job) => job.status === "dead_letter").length > MAX_OUTBOX_DEAD_LETTER_ITEMS ||
      [...submitted].some((id) => !jobIds.has(id))) {
    throw new Error("GitHub write journal unavailable");
  }
  return {
    jobs,
    submitted: jobs.map((job) => job.id).filter((key) => submitted.has(key)),
    intents: Object.fromEntries(jobs.flatMap(({ id }) =>
      typeof value.intents?.[id] === "string" ? [[id, value.intents[id]]] : [])),
    context: Object.fromEntries(jobs.flatMap(({ id }) => {
      const entry = value.context?.[id];
      if (!entry || typeof entry !== "object") return [];
      const context: JobContext = {};
      for (const key of ["basis", "fault", "grant", "session"] as const) {
        if (typeof entry[key] === "string") context[key] = entry[key];
      }
      return [[id, context]];
    })),
    starClaims: Object.fromEntries(Object.entries(value.starClaims ?? {}).filter(([repo, claim]) =>
      isValidOutboxTarget("star_repo", repo) && typeof claim === "string").slice(-500)) as Record<string, string>,
    restAttempts: readRestAttempts(value.restAttempts),
    collections: normalizeStarCollections(value.collections),
  };
}

function permissionsKey(id: number, kind?: GithubWriteKind): string {
  return PERMISSIONS_PREFIX + id + (kind ? `:${kind}` : "");
}

function readPermissions(id: number, recovery: string): { allowed: Permissions; stamp: string } | undefined {
  try {
    const legacy = JSON.parse(localStorage.getItem(permissionsKey(id)) ?? "null");
    const allowed = { ...off };
    const stamps: string[] = [];
    for (const kind of switches) {
      const raw = localStorage.getItem(permissionsKey(id, kind));
      if (raw === null) {
        if (Number.isSafeInteger(legacy?.revision) && legacy.revision > 0 && (legacy.recovery ?? "") === recovery) {
          allowed[kind] = legacy[kind] === true;
          stamps.push(typeof legacy.stamp === "string" ? legacy.stamp : String(legacy.revision));
        } else stamps.push("");
        continue;
      }
      const value = JSON.parse(raw);
      if (!value || typeof value.stamp !== "string" || typeof value.enabled !== "boolean") return undefined;
      allowed[kind] = value.enabled && value.recovery === recovery;
      stamps.push(value.stamp);
    }
    return { allowed, stamp: JSON.stringify(stamps) };
  } catch {
    // An unreadable permission confers no authority.
  }
}

function writePermission(id: number, kind: GithubWriteKind, enabled: boolean, recovery: string) {
  localStorage.setItem(permissionsKey(id, kind), JSON.stringify({ enabled, recovery, stamp: newStamp() }));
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
type WriteStorageIssue = "storage" | "locks";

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
  request(req: HttpRequest, stillWanted?: () => boolean, dispatched?: () => void, observed?: (response: HttpResponse) => void,
    options?: { inspectOnly: boolean }): Promise<HttpResponse>;
  sequence?<T>(target: string, method: RestAttempt["method"], run: (reconcile: boolean) => Promise<T>): Promise<T | undefined>;
}

export interface GithubWriteLease {
  accountId: number;
  signal: AbortSignal;
  token: string;
  grant: string;
  session: string;
  isCurrent: () => boolean;
  http: GithubWriteHttp;
}

export interface GithubCredentialProof {
  accountId?: number;
  revoked?: boolean;
  retryAfterReconnect?: boolean;
}

/** Owns non-Gist authority. App state and backups never supply identity, consent or replayable jobs. */
export function createGithubWriteAuthorization(
  http: HttpPort,
  isLive: () => boolean,
  changed: () => void,
  reportStorageFault: (issue: WriteStorageIssue | null) => void,
  reportRefusal: (kind: GithubWriteKind, reason: WriteRefusal, url: string) => void,
  undoLimit: number,
) {
  let token = "";
  let accountId: number | undefined;
  let access = new AbortController();
  let proof = new AbortController();
  let verification: Promise<void> | undefined;
  let blocked: Permissions = { ...off };
  let revokedToken = false;
  let verificationNeedsReconnect = false;
  let storageFault: WriteStorageIssue | null = null;
  let intentWrites = 0;
  let pruningScheduled = false;
  let listPublication: { plan: string; pending: string; confirmed?: string; done: Promise<string | undefined> } | undefined;
  const pendingEdits = new Map<number, Promise<unknown>>();
  const restOperations = new Map<string, { method: RestAttempt["method"]; checked?: string }>();
  const replacedSkips = new Map<string, { replacement: string; basis: string; stamp: string }>();
  let credentialRevision = readCredentialRevision();
  const ownsCredentialSession = () => credentialRevision !== undefined &&
    !/^(?:pending|storage):/.test(credentialRevision) && credentialRevision === readCredentialRevision();

  const invalidate = () => {
    access.abort();
    access = new AbortController();
    replacedSkips.clear();
  };
  function failStorage(fence = true, issue: WriteStorageIssue = "storage") {
    if (storageFault) return;
    storageFault = issue;
    invalidate();
    const shared = fence ? readCredentialRevision() : undefined;
    if (shared !== undefined && !shared.startsWith("storage:")) {
      try {
        localStorage.setItem(CREDENTIAL_REVISION, `storage:${shared}`);
      } catch {
        // A full store may still allow deletion. Never delete the work itself on an I/O error.
        try {
          if (accountId) {
            localStorage.removeItem(permissionsKey(accountId));
            for (const kind of switches) localStorage.removeItem(permissionsKey(accountId, kind));
          }
        } catch { /* Storage is blocked. */ }
      }
    }
    // A journal can be read from render. Publish the failure after that render.
    queueMicrotask(() => { if (storageFault) { changed(); reportStorageFault(storageFault); } });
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
    verificationNeedsReconnect = false;
    blocked = { ...off };
    credentialRevision = revision;
    token = credential.trim();
    accountId = token && ownsCredentialSession() ? verifiedId : undefined;
    changed();
  };

  const restoreCredential = (
    credential: string, revision: string | undefined, proof?: GithubCredentialProof,
  ) => {
    if (revision === undefined || revision.startsWith("pending:") || revision !== readCredentialRevision()) {
      replace("");
      return false;
    }
    replace(credential, proof?.accountId, revision);
    revokedToken = proof?.revoked ?? false;
    verificationNeedsReconnect = proof?.retryAfterReconnect ?? false;
    if (revision.startsWith("storage:")) failStorage(false);
    return true;
  };

  function finishInterruptedCredential(pending: string) {
    const current = readCredentialRevision();
    if (current === undefined) throw new Error("GitHub credential revision unavailable");
    if (current !== pending) return;
    localStorage.setItem(CREDENTIAL_REVISION, nextCredentialRevision(pending, true));
  }

  async function loadCredential(load: () => Promise<string | null>) {
    let revision = readCredentialRevision();
    const read = async (waited = false) => ({ credential: await load(), revision, waited });
    try {
      if (revision === undefined) throw new Error("GitHub credential revision unavailable");
      if (!revision.startsWith("pending:")) return await read();
      if (!navigator.locks) {
        failStorage(false, "locks");
        return { credential: null, revision: undefined, waited: false };
      }
      return await navigator.locks.request(CREDENTIAL_REVISION, async () => {
        revision = readCredentialRevision();
        if (revision === undefined) throw new Error("GitHub credential revision unavailable");
        if (revision.startsWith("pending:")) finishInterruptedCredential(revision);
        revision = readCredentialRevision();
        return read(true);
      });
    } catch {
      failStorage(false);
      return { credential: null, revision: undefined, waited: false };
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

  const commitCredential = (pending: string, credential: string, proof?: GithubCredentialProof) => {
    const revision = pending.slice("pending:".length);
    if (readCredentialRevision() !== pending) throw new Error("GitHub credential changed");
    try { localStorage.setItem(CREDENTIAL_REVISION, revision); } catch (error) { failStorage(false); throw error; }
    storageFault = null;
    reportStorageFault(null);
    replace(credential, proof?.accountId, revision);
    revokedToken = proof?.revoked ?? false;
    verificationNeedsReconnect = proof?.retryAfterReconnect ?? false;
  };

  const verify = async (explicit = false): Promise<void> => {
    if (!token || accountId || !ownsCredentialSession() ||
        (!explicit && (revokedToken || verificationNeedsReconnect)) || navigator.onLine === false) return;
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
    const saved = readPermissions(accountId, revisionContext(credentialRevision ?? "").recovery)?.allowed;
    if (!saved) { failStorage(); return off; }
    return { star: saved.star && !blocked.star, follow: saved.follow && !blocked.follow, lists: saved.lists && !blocked.lists };
  };

  const setPermissions = (before: Permissions, after: Permissions): boolean => {
    const edited = switches.filter((kind) => before[kind] !== after[kind]);
    if (!edited.length) return true;
    if (storageFault || !accountId || !ownsCredentialSession()) return false;
    if (!navigator.locks) { failStorage(false, "locks"); return false; }
    invalidate();
    const { recovery } = revisionContext(credentialRevision ?? "");
    try {
      // Each switch is one atomic key. An update in another tab cannot restore a stale sibling grant.
      for (const kind of edited) writePermission(accountId, kind, after[kind], recovery);
      for (const kind of edited) blocked[kind] = false;
      changed();
      return true;
    } catch {
      failStorage();
      return false;
    }
  };

  async function settleRestAttempt(id: number, key: string, attempt: RestAttempt, keep?: RestAttempt) {
    return editJournal(id, (journal) => {
      if (journal.restAttempts[key]?.stamp !== attempt.stamp) return false;
      if (keep) journal.restAttempts[key] = keep;
      else delete journal.restAttempts[key];
      write(id, journal);
      return true;
    });
  }

  const capture = (kind: GithubWriteKind, readOnly = false): GithubWriteLease | undefined => {
    const id = accountId;
    const credential = token;
    const signal = access.signal;
    if (storageFault || !id || !ownsCredentialSession() || !isLive()) return;
    if (!navigator.locks) {
      failStorage(false, "locks");
      return;
    }
    const { recovery } = revisionContext(credentialRevision ?? "");
    const settings = readPermissions(id, recovery);
    if (!settings) { failStorage(); return; }
    if (!readOnly && (blocked[kind] || !settings.allowed[kind])) return;
    const isCurrent = () => {
      if (signal.aborted || !ownsCredentialSession() || !isLive() || accountId !== id) return false;
      if (readOnly) return true;
      if (blocked[kind]) return false;
      const active = readPermissions(id, recovery);
      if (!active) { failStorage(); return false; }
      return active.allowed[kind] && active.stamp === settings.stamp;
    };
    return {
      accountId: id, signal, token: credential, isCurrent,
      grant: settings.stamp, session: credentialRevision ?? "",
      http: {
        async request(req, stillWanted, dispatched, observed, options) {
          if (kind === "star") {
            const target = new URL(req.url).pathname.match(/^\/user\/starred\/(.+)$/)?.[1];
            if (target) {
              const key = intentKey("star_repo", target);
              let decision = pendingStarIntents.get(key);
              while (decision) {
                await decision;
                decision = pendingStarIntents.get(key);
              }
            }
          }
          let edit = pendingEdits.get(id);
          while (edit) {
            await edit;
            edit = pendingEdits.get(id);
          }
          const authorized = () => isCurrent() && stillWanted?.() !== false;
          if (!authorized()) {
            throw new DOMException("GitHub write authorization or intent changed", "AbortError");
          }
          if (readOnly && req.method !== "GET" && !(req.method === "POST" && req.url === "https://api.github.com/graphql" && !isGithubMutation(req))) {
            throw new DOMException("GitHub verification cannot write", "AbortError");
          }
          const online = () => navigator.onLine !== false;
          if (!online()) throw new Error("Offline");
          const url = new URL(req.url);
          if (url.origin !== "https://api.github.com") throw new Error("Invalid GitHub API origin");
          const key = restTarget(kind, url.pathname);
          const method = req.method;
          const operation = key ? restOperations.get(`${id}:${key}`) : undefined;
          let probing: RestAttempt | undefined;
          if (key && method === "GET" && !options?.inspectOnly) {
            const journal = readJournal(id);
            if (!journal) throw new DOMException("GitHub write journal unavailable", "AbortError");
            probing = journal.restAttempts[key];
          }
          const headers = Object.fromEntries(Object.entries(req.headers ?? {})
            .filter(([key]) => key.toLowerCase() !== "authorization"));
          const linked = linkWriteSignal(signal, req.signal);
          let response: HttpResponse | undefined;
          let sent = false;
          let reservation: { attempt: RestAttempt; previous?: RestAttempt } | undefined;
          try {
            if (key && (method === "PUT" || method === "DELETE")) {
              reservation = await editJournal(id, (journal) => {
                const previous = journal.restAttempts[key];
                if (!authorized() || operation?.method !== method) return;
                if (previous ? previous.method !== method || operation.checked !== previous.stamp
                  : Object.keys(journal.restAttempts).length >= MAX_OUTBOX_PENDING_ITEMS) return;
                const attempt = { method, stamp: newStamp() };
                journal.restAttempts[key] = attempt;
                write(id, journal);
                return { attempt, previous };
              });
              if (!reservation) throw new Error("GitHub write delivery must be verified");
            }
            if (!authorized()) throw new DOMException("GitHub write authorization or intent changed", "AbortError");
            linked.signal.throwIfAborted();
            if (!online()) throw new Error("Offline");
            dispatched?.();
            sent = true;
            response = await http.request({
              ...req,
              headers: { ...headers, Authorization: `Bearer ${credential}` },
              auth: undefined,
              signal: linked.signal,
            });
            observed?.(response);
            if (!isCurrent()) throw new DOMException("GitHub write authorization changed", "AbortError");
            linked.signal.throwIfAborted();
          } finally {
            linked.detach();
            // A lost response may still take effect on GitHub. Leave the marker
            // for a membership check, even if a newer intent replaced its job.
            if (key && reservation && (!sent || (response && response.status > 0 && response.status !== 502 && response.status !== 504))) {
              const confirmed = sent && (response?.status === 204 || (kind === "follow" && method === "PUT" && response?.status === 200));
              await settleRestAttempt(id, key, reservation.attempt, confirmed ? undefined : reservation.previous);
            }
          }
          const denied = refusal(response);
          if (denied && (!readOnly || denied === "unauthorized")) {
            invalidate();
            try {
              for (const scope of denied === "unauthorized" ? switches : [kind]) {
                blocked[scope] = true;
                writePermission(id, scope, false, recovery);
              }
            } catch { failStorage(); }
            if (denied === "unauthorized") { revokedToken = true; accountId = undefined; }
            changed();
            reportRefusal(kind, denied, req.url);
          }
          if (key && probing && (response.status === 204 || response.status === 404)) {
            const previousEffectObserved = (response.status === 204) === (probing.method === "PUT");
            if (previousEffectObserved) {
              if (!await settleRestAttempt(id, key, probing)) throw new Error("GitHub write delivery must be verified");
            } else if (operation?.method === probing.method) {
              // A same-direction retry has fresh evidence that the desired membership is absent.
              operation.checked = probing.stamp;
            } else if (!operation || !authorized()) {
              throw new DOMException("GitHub write authorization or intent changed", "AbortError");
            }
            // The probe may agree with a newer, opposite intent. Report the observed
            // membership while preserving the older receipt and its write fence.
          }
          return response;
        },
      },
    };
  };

  function foregroundHttp(lease: GithubWriteLease, kind: "star" | "follow", onFull: () => void): GithubWriteHttp {
    return {
      sequence: (target, method, run) => withRestTarget(lease, kind, target, method, run),
      request(req, stillWanted, dispatched, observed) {
        return lease.http.request(req, () => {
          if (stillWanted?.() === false) return false;
          if (!isGithubMutation(req)) return true;
          const journal = readJournal(lease.accountId);
          if (!journal) return false;
          const reserved = new Set(journal.submitted);
          if (journal.jobs.filter(({ status, id }) => status === "pending" && reserved.has(id)).length < MAX_OUTBOX_PENDING_ITEMS) return true;
          onFull();
          return false;
        }, dispatched, observed);
      },
    };
  }

  const intentKey = (kind: GithubWriteOp, target: string) =>
    `${INTENT_PREFIX}${githubWriteKind(kind)}:${target.trim().toLowerCase()}`;
  function starIntent(key: string): { intent: string; decision?: string } {
    const raw = localStorage.getItem(key) ?? "";
    // A local Skip may change the decision without changing a pending explicit unstar.
    // Keep both versions in one storage write so an undo can compare the local action.
    if (!raw.startsWith("{")) return { intent: raw };
    const value = JSON.parse(raw);
    if (typeof value?.intent !== "string" || typeof value.decision !== "string") throw new Error("GitHub star intent unavailable");
    return value;
  }
  const readIntent = (kind: GithubWriteOp, target: string) => {
    const key = intentKey(kind, target);
    return githubWriteKind(kind) === "star" ? starIntent(key).intent : localStorage.getItem(key) ?? "";
  };

  interface IntentDetails {
    stamp?: string;
    basis?: string;
    digest?: string;
    suspended?: string;
    resumed?: string;
    retained?: string;
    restoredKeep?: boolean;
    undo?: boolean;
  }

  function details(raw: string): IntentDetails {
    const body = raw.slice(raw.indexOf(":") + 1);
    if (!body.startsWith("{")) return { stamp: body };
    const value = JSON.parse(body) as IntentDetails;
    if (typeof value?.stamp !== "string") throw new Error("GitHub write intent unavailable");
    return value;
  }

  function pruneUnusedIntents(keep: string) {
    if (++intentWrites % 64 !== 0 || pruningScheduled) return;
    pruningScheduled = true;
    queueMicrotask(() => {
      pruningScheduled = false;
      pruneExpiredIntents(keep);
    });
  }

  function pruneExpiredIntents(keep: string) {
    try {
      const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index) ?? "");
      const expires = Date.now() - 30 * 24 * 60 * 60 * 1000;
      const candidates = new Map<string, string>();
      for (const key of keys) {
        if (!key.startsWith(INTENT_PREFIX) || key === keep || key === intentKey("sync_lists", "global")) continue;
        const raw = localStorage.getItem(key) ?? "";
        const { stamp } = details(key.startsWith(INTENT_PREFIX + "star:") ? starIntent(key).intent : raw);
        const time = Number(stamp?.split("-")[0]);
        if (time > 0 && time < expires) candidates.set(key, raw);
        if (candidates.size === 16) break;
      }
      if (!candidates.size) return;
      for (const key of keys) {
        if (!key.startsWith(STORAGE_PREFIX)) continue;
        const id = githubAccountId(Number(key.slice(STORAGE_PREFIX.length)));
        if (!id) continue;
        const journal = read(id);
        for (const job of journal.jobs) candidates.delete(intentKey(job.kind, job.target));
        for (const repo of Object.keys(journal.starClaims)) candidates.delete(intentKey("star_repo", repo));
      }
      for (const [key, raw] of candidates) if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
    } catch {
      // Optional maintenance must not remove records when a journal cannot be verified.
    }
  }

  type IntentTransition = "suspend" | "resume" | "skip" | "undo";

  function nextIntent(prior: string, kind: GithubWriteOp, basis?: string, transition?: IntentTransition) {
    const previous = details(prior);
    // Skipping never requests a star. Keep the exact authorization and ID of a pending unstar.
    if ((transition === "skip" && !prior) || ((transition === "skip" || transition === "undo") && prior.startsWith("unstar_repo:"))) return prior;
    if (prior.startsWith(kind + ":") && previous.basis === basis && !previous.suspended) return prior;
    const next: IntentDetails = { stamp: newStamp(), basis };
    if ((transition === "suspend" || transition === "skip") && prior.startsWith("star_repo:") && previous.basis) {
      next.suspended = previous.resumed ?? previous.stamp;
      next.basis = previous.basis;
    } else if (transition === "resume" && kind === "star_repo" && basis) {
      next.undo = true;
      if (previous.suspended && previous.basis === basis) next.resumed = previous.suspended;
    }
    return `${kind}:${JSON.stringify(next)}`;
  }

  function storeStarIntent(key: string, intent: string, decision?: string) {
    localStorage.setItem(key, decision === undefined ? intent : JSON.stringify({ intent, decision }));
    pruneUnusedIntents(key);
  }

  function starDecisionBasis(state: ReturnType<typeof starIntent>) {
    return state.decision ?? (state.intent.startsWith("star_repo:") ? details(state.intent).basis : undefined);
  }

  const pendingStarIntents = new Map<string, Promise<unknown>>();
  function withStarIntent<T>(target: string, change: (key: string) => T | Promise<T>): Promise<T | undefined> {
    if (!isValidOutboxTarget("star_repo", target)) return Promise.resolve(undefined);
    const key = intentKey("star_repo", target);
    const operation = (async () => {
      if (!navigator.locks) { failStorage(false, "locks"); return; }
      try { return await navigator.locks.request(key, () => change(key)); }
      catch { failStorage(); }
    })();
    pendingStarIntents.set(key, operation);
    void operation.then(() => { if (pendingStarIntents.get(key) === operation) pendingStarIntents.delete(key); });
    return operation;
  }

  function waitForStarIntents() {
    return pendingStarIntents.size ? Promise.all(pendingStarIntents.values()) : undefined;
  }

  function captureUndoSession() {
    const revision = readCredentialRevision();
    const { signal } = access;
    return () => revision !== undefined && revision === readCredentialRevision() && !signal.aborted;
  }

  function recordStarDecision(target: string, kind: "star_repo" | "unstar_repo", basis: string,
    options: { transition?: IntentTransition; track?: boolean; from?: string } = {}) {
    if (!options.track && !hasSharedStarDecision(target)) return Promise.resolve(undefined);
    const lease = options.track ? capture("star") : undefined;
    return withStarIntent(target, (key) => {
      const prior = starIntent(key);
      const shared = starDecisionBasis(prior);
      if (options.from !== undefined && shared !== undefined && shared !== options.from) return;
      let next = nextIntent(prior.intent, kind, basis, options.transition);
      if (kind === "star_repo" && lease?.isCurrent()) {
        const previous = details(prior.intent);
        if (shared && previous.suspended && previous.basis) {
          // Keep the link through the intermediate Skip for the same undo
          // history and grant, even if another Keep publishes a new intent.
          const historyKey = `${key}\0${shared}`;
          replacedSkips.delete(historyKey);
          replacedSkips.set(historyKey, { replacement: basis, basis: previous.basis, stamp: previous.suspended });
          if (replacedSkips.size > undoLimit) replacedSkips.delete(replacedSkips.keys().next().value!);
        }
        const journal = (prior.intent.startsWith("star_repo:") || previous.suspended) ? readJournal(lease.accountId) : undefined;
        const old = journal && restorableKeep(journal, lease, target, previous);
        if (journal && old) next = `star_repo:${JSON.stringify({ ...details(next), retained: jobStamp(journal, old) })}`;
      }
      storeStarIntent(key, next, basis);
      return intentGuard(kind, target);
    });
  }

  function sameGrant(context: JobContext | undefined, lease: GithubWriteLease) {
    return !!context && context.grant === lease.grant && context.session === lease.session &&
      (context.fault ?? "") === revisionContext(lease.session).fault;
  }

  function jobStamp(journal: AccountJournal, job: GithubWriteJob) {
    const source = details(journal.intents[job.id] ?? "");
    return source.resumed ?? source.stamp;
  }

  function keepContinuation(journal: AccountJournal, job: GithubWriteJob, intent: IntentDetails) {
    if (job.kind !== "star_repo") return;
    const stamp = jobStamp(journal, job);
    if (stamp && intent.resumed === stamp) return "restored";
    if (stamp && intent.retained === stamp) return "replacement";
  }

  function exactKeepDecision(journal: AccountJournal, job: GithubWriteJob, raw: string, intent: IntentDetails) {
    return job.kind === "star_repo" && raw === journal.intents[job.id] && !!(intent.undo || intent.retained);
  }

  function restorableKeep(journal: AccountJournal, lease: GithubWriteLease, target: string, intent: IntentDetails, includeSubmitted = false) {
    const key = target.trim().toLowerCase();
    return journal.jobs.find((job) => {
      if (job.kind !== "star_repo" || job.target !== key || (!includeSubmitted && journal.submitted.includes(job.id)) ||
          !sameGrant(journal.context[job.id], lease)) return false;
      const stamp = jobStamp(journal, job);
      return !!stamp && (stamp === (intent.resumed ?? intent.stamp) || stamp === intent.retained || stamp === intent.suspended);
    });
  }

  function recordExplicitUnstar(target: string, basis: string) {
    return withStarIntent(target, (key) => {
      const prior = starIntent(key);
      storeStarIntent(key, nextIntent(prior.intent, "unstar_repo", basis), prior.decision);
      return intentGuard("unstar_repo", target);
    });
  }

  function hasSharedStarDecision(target: string) {
    const key = intentKey("star_repo", target);
    try { return pendingStarIntents.has(key) || localStorage.getItem(key) !== null; }
    catch { failStorage(); return true; }
  }

  function undoStarDecision(
    target: string, from: string, to: string, kind: "star_repo" | "unstar_repo" | undefined,
    stillLocal: () => boolean, apply: (current?: () => boolean, suspended?: { queued: boolean }) => void, importedSkip: boolean,
    restoreSkip: boolean,
  ) {
    const session = readCredentialRevision();
    const id = ownsCredentialSession() ? accountId : undefined;
    if (!hasSharedStarDecision(target) || (importedSkip && !kind && !navigator.locks)) {
      if (stillLocal()) apply();
      return Promise.resolve(undefined);
    }
    return withStarIntent(target, async (key) => {
      if (session === undefined || session !== readCredentialRevision()) return;
      const prior = starIntent(key);
      const previous = details(prior.intent);
      if (!stillLocal()) return;
      const shared = starDecisionBasis(prior);
      if (shared !== undefined && shared !== from) {
        if (importedSkip && !kind) apply();
        return;
      }
      let next = kind ? nextIntent(prior.intent, kind, to, kind === "star_repo" ? "resume" : "undo") : prior.intent;
      const returningToSkip = kind === "unstar_repo" && restoreSkip;
      const lease = kind === "star_repo" || returningToSkip ? capture("star") : undefined;
      const journal = lease && readJournal(lease.accountId);
      if (lease?.isCurrent() && journal && prior.intent.startsWith("star_repo:") && previous.basis === from) {
        const unresolved = journal.restAttempts[restKey("star", target)];
        const work = restorableKeep(journal, lease, target, previous, unresolved?.method === "PUT");
        if (kind === "star_repo" && work) {
          if (!unresolved || unresolved.method === "PUT") {
            const stamp = jobStamp(journal, work);
            // The same target's unresolved PUT follows the authorized decision
            // for read-only verification, even if the replacement owns the job.
            next = `star_repo:${JSON.stringify({ ...details(next), resumed: stamp, restoredKeep: previous.retained === stamp })}`;
          }
        } else if (returningToSkip) {
          const skip = replacedSkips.get(`${key}\0${to}`);
          if (skip?.replacement === from) {
            const stamp = unresolved?.method === "PUT" && work ? jobStamp(journal, work) : skip.stamp;
            next = `unstar_repo:${JSON.stringify({ ...details(next), suspended: stamp, basis: skip.basis })}`;
          }
        }
      }
      storeStarIntent(key, next, to);
      const current = intentGuard(kind ?? "unstar_repo", target);
      let suspended: { queued: boolean } | undefined;
      if (kind === "star_repo" && previous.suspended && previous.basis === to && lease?.isCurrent() && journal) {
        suspended = { queued: !!restorableKeep(journal, lease, target, details(next), true) };
      }
      apply(kind ? () => {
        try { return current() && starIntent(key).decision === to; }
        catch { failStorage(); return false; }
      } : undefined, suspended);
      if (kind === "unstar_repo" && id && next !== prior.intent) {
        const parked = details(next).suspended;
        await editJournal(id, (journal) => {
          if (accountId !== id || session !== credentialRevision || !ownsCredentialSession()) return;
          const matching = journal.jobs.find((job) => {
            if (job.kind !== "star_repo" || intentKey(job.kind, job.target) !== key || journal.submitted.includes(job.id)) return false;
            if (parked && parked === jobStamp(journal, job)) return false;
            const raw = journal.intents[job.id] ?? "";
            if (raw === prior.intent) return journal.context[job.id]?.basis === from;
            const source = details(raw);
            return !!previous.resumed && previous.basis === from && (source.resumed ?? source.stamp) === previous.resumed;
          });
          if (!matching) return;
          journal.jobs = journal.jobs.filter(({ id }) => id !== matching.id);
          delete journal.intents[matching.id];
          delete journal.context[matching.id];
          write(id, journal);
        });
      }
    });
  }

  function recordIntent(kind: "follow_user" | "unfollow_user", target: string) {
    if (!isValidOutboxTarget(kind, target)) return;
    try {
      const key = intentKey(kind, target);
      const prior = localStorage.getItem(key) ?? "";
      const next = nextIntent(prior, kind);
      if (next === prior) return;
      localStorage.setItem(key, next);
      pruneUnusedIntents(key);
    } catch {
      failStorage();
    }
  }

  function reconcileRestoredKeep(target: string, basis: string) {
    if (!hasSharedStarDecision(target)) return Promise.resolve(undefined);
    return withStarIntent(target, (key) => {
      const { intent, decision } = starIntent(key);
      if (intent && (decision !== basis || details(intent).basis !== basis)) {
        storeStarIntent(key, nextIntent(intent, "star_repo", basis), basis);
      }
    });
  }

  async function planDigest(plan: string) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(plan));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function publishListsPlan(plan: string): Promise<string | undefined> {
    const key = intentKey("sync_lists", "global");
    try {
      const prior = readIntent("sync_lists", "global");
      if (listPublication?.plan === plan && (prior === listPublication.pending || prior === listPublication.confirmed)) {
        return listPublication.done;
      }
      const stamp = newStamp();
      const pending = `sync_lists:${JSON.stringify({ stamp })}`;
      localStorage.setItem(key, pending);
      const publication = { plan, pending, confirmed: undefined as string | undefined, done: planDigest(plan).then((digest) => {
        if (localStorage.getItem(key) !== pending) return;
        const confirmed = `sync_lists:${JSON.stringify({ stamp, digest })}`;
        localStorage.setItem(key, confirmed);
        publication.confirmed = confirmed;
        return confirmed;
      }).catch(() => { failStorage(); return undefined; }) };
      listPublication = publication;
      return publication.done;
    } catch {
      failStorage();
      return Promise.resolve(undefined);
    }
  }

  async function listsPlanGuard(plan: string) {
    try {
      let raw = readIntent("sync_lists", "global");
      if (raw && listPublication?.pending === raw) {
        raw = await listPublication.done ?? "";
        if (!raw) return () => false;
      }
      if (raw) {
        const value = details(raw);
        if (value.digest ? value.digest !== await planDigest(plan) : value.basis !== plan) return () => false;
      }
      return () => {
        try { return readIntent("sync_lists", "global") === raw; } catch { failStorage(); return false; }
      };
    } catch {
      failStorage();
      return () => false;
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

  async function discard(kind: GithubWriteOp, target: string, only?: GithubWriteOp, current = () => true) {
    if (!accountId || !ownsCredentialSession()) return false;
    const id = accountId;
    const scope = githubWriteKind(kind);
    const key = target.trim().toLowerCase();
    const discarded = new Set(readJournal(id)?.jobs.filter((job) =>
      githubWriteKind(job.kind) === scope && job.target === key && (!only || job.kind === only)).map((job) => job.id));
    if (!discarded.size) return false;
    return editJournal(id, (journal) => {
      if (accountId !== id || !ownsCredentialSession() || !current()) return false;
      const jobs = journal.jobs.filter((job) => !discarded.has(job.id));
      if (jobs.length === journal.jobs.length) return false;
      journal.jobs = jobs;
      journal.intents = Object.fromEntries(jobs.flatMap(({ id }) =>
        journal.intents[id] ? [[id, journal.intents[id]]] : []));
      journal.context = Object.fromEntries(jobs.flatMap(({ id }) =>
        journal.context[id] ? [[id, journal.context[id]]] : []));
      journal.submitted = journal.submitted.filter((id) => jobs.some((job) => job.id === id));
      if (!jobs.some(({ kind }) => kind === "sync_lists")) journal.collections = undefined;
      write(id, journal);
      return true;
    });
  }

  function starClaim(lease: GithubWriteLease, repo: string) {
    return readJournal(lease.accountId)?.starClaims[repo.trim().toLowerCase()];
  }

  function hasUnconfirmedStarPut(lease: GithubWriteLease, repo: string) {
    const journal = readJournal(lease.accountId);
    return !journal || journal.restAttempts[restKey("star", repo)]?.method === "PUT";
  }

  function hasPendingUnstar(lease: GithubWriteLease, repo: string) {
    const key = repo.trim().toLowerCase();
    const journal = readJournal(lease.accountId);
    try {
      return journal?.jobs.some((job) => job.kind === "unstar_repo" && job.target === key &&
        journal.intents[job.id] === readIntent(job.kind, key)) ?? false;
    } catch { failStorage(); return true; }
  }

  async function rememberStarClaim(lease: GithubWriteLease, repo: string, stillCurrent: () => boolean) {
    const key = repo.trim().toLowerCase();
    if (!isValidOutboxTarget("star_repo", key)) return;
    return editJournal(lease.accountId, (journal) => {
      if (!lease.isCurrent() || !stillCurrent()) return;
      const claim = newStamp();
      delete journal.starClaims[key];
      journal.starClaims[key] = claim;
      journal.starClaims = Object.fromEntries(Object.entries(journal.starClaims).slice(-500));
      write(lease.accountId, journal);
      return claim;
    });
  }

  function captureStarRemoval(lease: GithubWriteLease, repo: string) {
    const key = repo.trim().toLowerCase();
    const claim = starClaim(lease, key);
    return async () => {
      if (!claim) return;
      await editJournal(lease.accountId, (journal) => {
        if (journal.starClaims[key] !== claim) return;
        delete journal.starClaims[key];
        write(lease.accountId, journal);
      });
    };
  }

  async function enqueue(
    lease: GithubWriteLease, kind: GithubWriteOp, target: string, collections?: StarCollection[],
    options: { replaces?: string; stillPlanned?: () => boolean } = {},
  ) {
    const matches = intentGuard(kind, target);
    if (!lease.isCurrent() || !matches()) return;
    return editJournal(lease.accountId, (journal) => {
      if (!lease.isCurrent() || !matches() || options.stillPlanned?.() === false) return;
      const key = target.trim().toLowerCase();
      const same = journal.jobs.find((job) => job.kind === kind && job.target === key);
      const intent = readIntent(kind, target);
      if (kind === "star_repo" && same && !journal.submitted.includes(same.id) && sameGrant(journal.context[same.id], lease)) {
        const stamp = jobStamp(journal, same);
        if (stamp && details(intent).resumed === stamp) return same;
      }
      if ((same && journal.submitted.includes(same.id) && kind === "sync_lists") ||
          (options.replaces && same?.id !== options.replaces)) return;
      // A new intent always receives a new id, even when its timestamp matches an older one.
      const jobs = journal.jobs.filter((job) => job !== same);
      const next = enqueueOutboxOp({ items: jobs, updatedAt: "" }, { kind, target }, {
        preserve: new Set(journal.submitted),
      }).items.filter(isWriteJob);
      const queued = next.find((job) => job.kind === kind && job.target === key);
      if (!queued) return;
      journal.jobs = next;
      journal.intents = Object.fromEntries(journal.jobs.map(({ id }) =>
        [id, jobs.some((job) => job.id === id) ? journal.intents[id] ?? "" : intent]));
      journal.context = Object.fromEntries(journal.jobs.map(({ id }) => [id, jobs.some((job) => job.id === id)
        ? journal.context[id] ?? {} : {
          basis: details(intent).basis, grant: lease.grant, session: lease.session,
          fault: revisionContext(lease.session).fault,
        }]));
      journal.submitted = journal.submitted.filter((id) => journal.jobs.some((job) => job.id === id));
      if (kind === "sync_lists") journal.collections = collections ?? [];
      write(lease.accountId, journal);
      return queued;
    });
  }

  const jobs = (): GithubWriteJob[] => {
    if (!accountId || !ownsCredentialSession()) return [];
    const journal = readJournal(accountId);
    return journal?.jobs.filter((job) => {
      if (job.kind !== "star_repo") return true;
      try {
        const before = details(journal.intents[job.id] ?? "");
        const latest = details(readIntent(job.kind, job.target));
        return !latest.suspended || latest.suspended !== (before.resumed ?? before.stamp);
      } catch { failStorage(); return false; }
    }).map((job) => {
      if (journal.submitted.includes(job.id)) return { ...job, status: "dead_letter", lastError: "write_unconfirmed" };
      if (job.kind === "star_repo") {
        try {
          const raw = readIntent(job.kind, job.target);
          const intent = details(raw);
          const continuation = keepContinuation(journal, job, intent);
          const receipt = journal.restAttempts[restKey("star", job.target)];
          if (receipt?.method === "PUT" && (continuation || raw === (journal.intents[job.id] ?? ""))) {
            return { ...job, status: "dead_letter", lastError: "write_unconfirmed" };
          }
          const exactDecision = exactKeepDecision(journal, job, raw, intent);
          if (continuation || exactDecision) {
            if (receipt) return { ...job, status: "dead_letter", lastError: "write_unconfirmed" };
            if (intent.restoredKeep || continuation === "replacement" || exactDecision) {
              const lease = capture("star");
              if (!lease || !sameGrant(journal.context[job.id], lease)) {
                return { ...job, status: "dead_letter", ...(!lease ? { lastError: "missing_scope" } : {}) };
              }
            }
          }
        } catch { failStorage(); }
      }
      if ((journal.context[job.id]?.fault ?? "") !== revisionContext(credentialRevision ?? "").fault) {
        return { ...job, status: "dead_letter" };
      }
      return job;
    }) ?? [];
  };

  function needsFreshListsJob(lease: GithubWriteLease, journal: AccountJournal, job: GithubWriteJob) {
    // A new grant can authorize a fresh attempt only if the old plan never reached transport.
    return job.kind === "sync_lists" && !journal.submitted.includes(job.id) &&
      (journal.context[job.id]?.fault ?? "") !== revisionContext(lease.session).fault;
  }

  async function runJob<T>(lease: GithubWriteLease, selected: GithubWriteJob, retryFailed: boolean, run: (job: GithubWriteJob) => Promise<T>,
    options: { exactGrant?: boolean; reauthorizeLists?: () => StarCollection[] | undefined; onTargetBusy?: () => void } = {}) {
    const kind = githubWriteKind(selected.kind);
    const execute = async () => {
      const journal = readJournal(lease.accountId);
      const current = journal?.jobs.find((job) => job.id === selected.id);
      if (!journal || !current || (!retryFailed && (current.status === "dead_letter" || journal.submitted.includes(selected.id)))) return;
      if (current.kind !== selected.kind || current.target !== selected.target) return;
      const context = journal.context[current.id];
      if (options.exactGrant && (context?.grant !== lease.grant || context?.session !== lease.session)) return;
      if (retryFailed && options.reauthorizeLists && needsFreshListsJob(lease, journal, current)) {
        const collections = options.reauthorizeLists() ?? [];
        const plan = listWritePlan(collections);
        if (plan !== listWritePlan(journal.collections)) return;
        const isPlanCurrent = await listsPlanGuard(plan);
        if (!isPlanCurrent()) return;
        const replacement = await enqueue(lease, "sync_lists", "global", collections, { replaces: current.id, stillPlanned: isPlanCurrent });
        return replacement && isPlanCurrent() ? run(replacement) : undefined;
      }
      return run(journal.submitted.includes(selected.id) ? { ...current, status: "dead_letter" } : current);
    };
    return withWriteClaim(lease, kind === "lists" ? "lists" : `job:${selected.id}`, () =>
      kind === "lists" ? execute() : withRestTarget(lease, kind, selected.target,
        selected.kind === "star_repo" || selected.kind === "follow_user" ? "PUT" : "DELETE", execute, options.onTargetBusy));
  }

  async function withRestTarget<T>(
    lease: GithubWriteLease, kind: "star" | "follow", target: string,
    method: RestAttempt["method"], run: (reconcile: boolean) => Promise<T>, onBusy?: () => void,
  ): Promise<T | undefined> {
    if (!lease.isCurrent() || !isValidOutboxTarget(kind === "star" ? "star_repo" : "follow_user", target)) return;
    const key = restKey(kind, target);
    const operationKey = `${lease.accountId}:${key}`;
    const name = `${STORAGE_PREFIX}${operationKey}`;
    const before = readJournal(lease.accountId);
    if (!before) return;
    let entered = false;
    try {
      return await navigator.locks.request(name, onBusy ? { ifAvailable: true } : { signal: lease.signal }, async (lock) => {
        if (!lease.isCurrent()) return;
        if (!lock) { onBusy?.(); return; }
        const journal = readJournal(lease.accountId);
        if (!journal) return;
        entered = true;
        restOperations.set(operationKey, { method });
        try {
          return await run(Boolean(before.restAttempts[key] || journal.restAttempts[key]));
        } finally {
          restOperations.delete(operationKey);
        }
      });
    } catch (error) {
      if (entered) throw error;
      if (!lease.signal.aborted) failStorage();
    }
  }

  async function withWriteClaim<T>(lease: GithubWriteLease, key: string, run: () => Promise<T>) {
    try {
      return await navigator.locks.request(`${STORAGE_PREFIX}${lease.accountId}:${key}`, { ifAvailable: true },
        (lock) => lock && lease.isCurrent() ? run() : undefined);
    } catch {
      failStorage();
    }
  }

  const uncertainListsWork = () => {
    if (!accountId || !ownsCredentialSession()) return;
    const journal = readJournal(accountId);
    const job = journal?.jobs.find((row) => row.kind === "sync_lists" && journal.submitted.includes(row.id));
    if (job) return { id: job.id, accountId, session: credentialRevision };
  };

  async function discardUncertainLists(work: NonNullable<ReturnType<typeof uncertainListsWork>>): Promise<boolean> {
    const lease = capture("lists", true);
    if (!lease || work.accountId !== lease.accountId || work.session !== lease.session) return false;
    return await withWriteClaim(lease, "lists", async () => {
      return await editJournal(lease.accountId, (journal) => {
        if (!lease.isCurrent() || !journal.submitted.includes(work.id) ||
            !journal.jobs.some((job) => job.id === work.id && job.kind === "sync_lists")) return false;
        forgetListsJob(journal, work.id);
        write(lease.accountId, journal);
        return true;
      }) ?? false;
    }) ?? false;
  }

  function forgetListsJob(journal: AccountJournal, jobId: string) {
    journal.jobs = journal.jobs.filter((job) => job.id !== jobId);
    journal.submitted = journal.submitted.filter((id) => id !== jobId);
    delete journal.intents[jobId];
    delete journal.context[jobId];
    if (!journal.jobs.some(({ kind }) => kind === "sync_lists")) journal.collections = undefined;
  }

  async function runListsForeground<T extends { ok: boolean; error?: { code: string } }>(
    lease: GithubWriteLease,
    getCollections: () => StarCollection[] | undefined,
    run: (attempt: ReturnType<typeof openJob>) => Promise<T>,
  ) {
    return withWriteClaim(lease, "lists", async () => {
      const journal = readJournal(lease.accountId);
      if (!journal) return;
      let listJob = journal.jobs.find(({ kind }) => kind === "sync_lists");
      let fresh = !listJob;
      if (listJob && journal.submitted.includes(listJob.id)) return;
      const collections = getCollections() ?? [];
      const isPlanCurrent = await listsPlanGuard(listWritePlan(collections));
      if (!isPlanCurrent()) return;
      if (listJob && needsFreshListsJob(lease, journal, listJob)) {
        listJob = await enqueue(lease, "sync_lists", "global", collections, { replaces: listJob.id, stillPlanned: isPlanCurrent });
        if (!listJob || !isPlanCurrent()) return;
        fresh = true;
      } else if (listJob && listWritePlan(journal.collections) !== listWritePlan(collections)) {
        await openJob(lease, listJob, getCollections, () => true).settle(undefined);
        listJob = readJournal(lease.accountId)?.jobs.find(({ kind }) => kind === "sync_lists");
        if (listJob || !isPlanCurrent()) return;
      }
      listJob ??= await enqueue(lease, "sync_lists", "global", collections, { stillPlanned: isPlanCurrent });
      if (!listJob) return lease.isCurrent() && isPlanCurrent() ? "queue_full" as const : undefined;
      const attempt = openJob(lease, listJob, getCollections, () => true);
      if (!attempt.isCurrent()) return;
      const result = await run(attempt);
      await attempt.settle(!result.ok && (result.error?.code === "network_error" || result.error?.code === "rate_limit") ? listJob : undefined);
      if (fresh && !lease.isCurrent() && (result.error?.code === "missing_scope" || result.error?.code === "unauthorized")) {
        await editJournal(lease.accountId, (entry) => {
          const id = listJob.id;
          if (lease.session !== readCredentialRevision() || entry.submitted.includes(id) || !entry.jobs.some((job) => job.id === id)) return;
          forgetListsJob(entry, id);
          write(lease.accountId, entry);
        });
      }
      return result;
    });
  }

  function openJob(
    lease: GithubWriteLease, job: GithubWriteJob, getCollections: () => StarCollection[] | undefined,
    matchesLocal: (basis?: string) => boolean,
    { reauthorizeKeep = false, manualKeepReview = false } = {},
  ) {
    const id = lease.accountId;
    let submitted = false;
    let uncertainMutation = false;
    let listsMutationsInFlight = 0;
    let settled = false;
    const collections = job.kind === "sync_lists" ? readJournal(id)?.collections : undefined;
    const plan = collections && listWritePlan(collections);
    let effectivePlan: StarCollection[] | undefined;
    let effectiveIntent: string | undefined;
    const samePlan = () => {
      if (job.kind !== "sync_lists") return true;
      const current = listWritePlan(getCollections());
      return current === plan || (!!effectivePlan && current === listWritePlan(effectivePlan));
    };
    const initialJournal = readJournal(id);
    const originalIntent = initialJournal?.intents[job.id] ?? "";
    const originalContext = initialJournal?.context[job.id];
    let basis = originalContext?.basis;
    const wasUnconfirmed = initialJournal?.submitted.includes(job.id) === true;
    const starKey = job.kind === "star_repo" ? restKey("star", job.target) : undefined;
    const starReceipt = starKey ? initialJournal?.restAttempts[starKey] : undefined;
    const reconcileRemoval = starReceipt?.method === "DELETE" && !wasUnconfirmed;
    let starIntentAtOpen: string | undefined;
    let linkedKeep = false;
    let reviewKeep = false;
    if (job.kind === "star_repo") {
      try {
        const raw = readIntent(job.kind, job.target);
        const latest = details(raw);
        // runJob holds the account/target transport lock before opening this
        // job. Any replaced foreground send has finished or lost its page.
        if (initialJournal && keepContinuation(initialJournal, job, latest)) {
          basis = latest.basis;
          linkedKeep = true;
          reviewKeep = wasUnconfirmed || !!starReceipt;
        }
        if (initialJournal && exactKeepDecision(initialJournal, job, raw, latest)) {
          linkedKeep = true;
          reviewKeep = wasUnconfirmed || !!starReceipt;
        }
        if (raw === (initialJournal?.intents[job.id] ?? "") && (wasUnconfirmed || starReceipt?.method === "PUT")) {
          reviewKeep = true;
        }
        starIntentAtOpen = raw;
      } catch { failStorage(); }
    }
    let startingIntent: string | undefined;
    const intentStatus = (journal: AccountJournal): "current" | "withdrawn" | "unknown" => {
      try {
        const intent = readIntent(job.kind, job.target);
        const context = journal.context[job.id];
        const faultMatches = (context?.fault ?? "") === revisionContext(lease.session).fault;
        const original = journal.intents[job.id] ?? "";
        const latest = details(intent);
        const source = details(original);
        const stamp = source.resumed ?? source.stamp;
        const continuation = keepContinuation(journal, job, latest);
        if (effectiveIntent && intent === effectiveIntent) return faultMatches ? "current" : "unknown";
        if (startingIntent !== undefined && intent !== startingIntent) {
          return !intent || latest.suspended || continuation
            ? "unknown" : "withdrawn";
        }
        if (original === intent && (!intent || intent.startsWith(job.kind + ":"))) {
          const needsGrant = exactKeepDecision(journal, job, intent, latest);
          const authorized = faultMatches && (!needsGrant || sameGrant(context, lease) || reauthorizeKeep);
          return authorized ? "current" : "unknown";
        }
        if (!intent || latest.suspended === stamp) return "unknown";
        if (continuation) {
          const renewed = reauthorizeKeep && (latest.restoredKeep || continuation === "replacement") && faultMatches;
          return (sameGrant(context, lease) || renewed) && (!wasUnconfirmed || reviewKeep) ? "current" : "unknown";
        }
        return "withdrawn";
      } catch {
        failStorage();
        return "unknown";
      }
    };
    function isCurrent() {
      if (!lease.isCurrent() || !samePlan() || !matchesLocal(basis)) return false;
      if (settled) {
        try {
          const latest = readIntent(job.kind, job.target);
          return startingIntent === latest || effectiveIntent === latest;
        } catch { failStorage(); return false; }
      }
      const journal = readJournal(id);
      if (!journal?.jobs.some((row) => row.id === job.id) || intentStatus(journal) !== "current") return false;
      try { startingIntent ??= readIntent(job.kind, job.target); } catch { failStorage(); return false; }
      return true;
    }
    function sameStarJob(journal: AccountJournal | undefined): journal is AccountJournal {
      if (!starKey || starIntentAtOpen === undefined || !journal || !lease.isCurrent() || !matchesLocal(basis)) return false;
      if (!journal.jobs.some((row) => row.id === job.id && row.kind === "star_repo" && row.target === job.target)) return false;
      const receipt = journal.restAttempts[starKey];
      if (receipt?.stamp !== starReceipt?.stamp || receipt?.method !== starReceipt?.method) return false;
      try {
        if (readIntent(job.kind, job.target) !== starIntentAtOpen || (journal.intents[job.id] ?? "") !== originalIntent) return false;
        const context = journal.context[job.id];
        return context?.grant === originalContext?.grant && context?.session === originalContext?.session &&
          context?.basis === originalContext?.basis && context?.fault === originalContext?.fault;
      } catch {
        failStorage();
        return false;
      }
    }
    function canReviewKeep(journal: AccountJournal | undefined) {
      if (!sameStarJob(journal) || (!starReceipt && !journal.submitted.includes(job.id))) return false;
      const context = journal.context[job.id];
      try {
        // An absent star only resolves the earlier removal. The current Keep
        // still needs its own grant, and a submitted Keep can only be reviewed.
        if (reconcileRemoval && (!sameGrant(context, lease) || journal.submitted.includes(job.id))) return false;
        if (intentStatus(journal) === "current") return true;
        // The account lock selected this job from the current numeric account's
        // journal. A new grant may verify a recorded PUT without renewing it.
        return manualKeepReview && !!basis && starReceipt?.method === "PUT" && !!context?.grant &&
          context.basis === details(originalIntent).basis &&
          (context.fault ?? "") === revisionContext(lease.session).fault;
      } catch {
        failStorage();
        return false;
      }
    }
    return {
      collections,
      basis,
      wasUnconfirmed,
      reviewKeep,
      needsFreshKeep() {
        // Only offer a fresh decision for the same, still-blocked Keep.
        // Uncertain PUTs have their own read-only review path.
        if (!linkedKeep || !basis || !originalContext?.grant || sameGrant(originalContext, lease) ||
            wasUnconfirmed || starReceipt?.method === "PUT") return false;
        const journal = readJournal(id);
        if (!sameStarJob(journal) || journal.submitted.includes(job.id)) return false;
        return reconcileRemoval || intentStatus(journal) === "unknown";
      },
      async verifyKeep() {
        const url = starEndpoint(job.target);
        const allowed = () => canReviewKeep(readJournal(id));
        if (!reviewKeep || !url || !starKey || !allowed()) return "stale";
        try {
          const response = await lease.http.request({ url, method: "GET", timeoutMs: 20_000 },
            allowed, undefined, undefined, { inspectOnly: true });
          if (isRateLimited(response)) return "rate_limit";
          if (response.status === 204 || (response.status === 404 && reconcileRemoval)) {
            return await withStarIntent(job.target, () => editJournal(id, (journal) => {
              if (!canReviewKeep(journal)) return "stale" as const;
              if (response.status === 404) {
                delete journal.restAttempts[starKey];
                write(id, journal);
                return "ready" as const;
              }
              if (starReceipt?.method === "PUT") delete journal.restAttempts[starKey];
              journal.jobs = journal.jobs.filter((row) => row.id !== job.id);
              journal.submitted = journal.submitted.filter((key) => key !== job.id);
              delete journal.intents[job.id];
              delete journal.context[job.id];
              write(id, journal);
              startingIntent = starIntentAtOpen;
              settled = true;
              return "confirmed" as const;
            })) ?? "stale";
          }
        } catch { /* An unavailable read leaves the delivery record unchanged. */ }
        return allowed() ? "pending" : "stale";
      },
      async verifySubmission(check: (http: HttpPort, snapshot: StarCollection[]) => Promise<boolean>) {
        if (job.kind !== "sync_lists" || !wasUnconfirmed || !collections) return false;
        const canVerify = () => {
          if (!lease.isCurrent()) return false;
          const journal = readJournal(id);
          return !!journal?.submitted.includes(job.id);
        };
        if (!canVerify()) return false;
        const confirmed = await check({ request(req) {
          if (isGithubMutation(req)) throw new DOMException("Verification cannot write", "AbortError");
          return lease.http.request(req, canVerify);
        } }, collections);
        if (!confirmed) return false;
        return await editJournal(id, (journal) => {
          if (!canVerify()) return false;
          forgetListsJob(journal, job.id);
          write(id, journal);
          return true;
        }) ?? false;
      },
      setRetryPlan(next: StarCollection[], intent?: string) { effectivePlan = next; effectiveIntent = intent; },
      isCurrent,
      lease: {
        ...lease,
        isCurrent,
        http: {
          async request(req, stillWanted, dispatched, observed) {
            if (settled || !isCurrent()) throw new DOMException("GitHub write job changed", "AbortError");
            const mutation = isGithubMutation(req);
            if (reviewKeep && mutation) throw new DOMException("Verification cannot write", "AbortError");
            const listsMutation = mutation && job.kind === "sync_lists";
            if (listsMutation) listsMutationsInFlight++;
            let sent = false;
            let receipt: ReturnType<typeof githubListsMutationReceipt> = "unknown";
            try {
              if (mutation && (listsMutation || !submitted)) {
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
              return await lease.http.request(req, () => !settled && (!listsMutation || !uncertainMutation) && isCurrent() && stillWanted?.() !== false,
                () => { sent = true; dispatched?.(); }, (response) => {
                  if (listsMutation) receipt = githubListsMutationReceipt(req, response);
                  observed?.(response);
                });
            } finally {
              if (listsMutation) {
                if (sent && receipt === "unknown") uncertainMutation = true;
                listsMutationsInFlight--;
                if (!listsMutationsInFlight && !uncertainMutation && !wasUnconfirmed) await editJournal(id, (journal) => {
                  if (listsMutationsInFlight || uncertainMutation || !journal.submitted.includes(job.id)) return;
                  journal.submitted = journal.submitted.filter((key) => key !== job.id);
                  write(id, journal);
                });
              }
            }
          },
        } satisfies GithubWriteHttp,
      },
      async settle(result: SyncQueueItem | undefined) {
        await editJournal(id, (journal) => {
          if (!journal.jobs.some((row) => row.id === job.id) || !lease.isCurrent()) return;
          const intent = intentStatus(journal);
          const current = samePlan() && matchesLocal(basis) && intent === "current";
          if (job.kind === "sync_lists" && journal.submitted.includes(job.id) && (!current || uncertainMutation)) return;
          if (!current && intent !== "withdrawn") return;
          settled = current;
          if (!current || !result || !wasUnconfirmed) journal.submitted = journal.submitted.filter((key) => key !== job.id);
          const reserved = new Set(journal.submitted);
          journal.jobs = capOutboxState({
            items: journal.jobs.flatMap((row) => {
              if (row.id !== job.id) return [row];
              if (!result || !current) return [];
              return [reserved.has(row.id) ? { ...result, status: row.status } : result];
            }),
            updatedAt: "",
          }, reserved).items.filter(isWriteJob);
          if (!journal.jobs.some((row) => row.id === job.id)) {
            delete journal.intents[job.id];
            delete journal.context[job.id];
          }
          if (!journal.jobs.some(({ kind }) => kind === "sync_lists")) journal.collections = undefined;
          else if (job.kind === "sync_lists" && current && result && effectivePlan) {
            journal.collections = effectivePlan;
            journal.intents[job.id] = readIntent(job.kind, job.target);
          }
          write(id, journal);
        });
      },
    };
  }

  return {
    replace, restoreCredential, loadCredential, withCredentialChange, commitCredential, verify, invalidate,
    noteOffline() { verificationNeedsReconnect = false; },
    setPermissions, capture, foregroundHttp, recordIntent, recordStarDecision, recordExplicitUnstar, undoStarDecision,
    hasSharedStarDecision, waitForStarIntents, captureUndoSession,
    reconcileRestoredKeep, intentGuard, listsPlanGuard, publishListsPlan, discard, enqueue, jobs, runJob, openJob, runListsForeground,
    starClaim, hasPendingUnstar, hasUnconfirmedStarPut, rememberStarClaim, captureStarRemoval,
    uncertainListsWork, discardUncertainLists,
    observesJournal(key: string | null) { return !!accountId && key === STORAGE_PREFIX + accountId; },
    observeStorage(key: string | null) {
      const changedCredential = (key === CREDENTIAL_REVISION || key === null) && !ownsCredentialSession();
      const changedPermissions = accountId && (key === permissionsKey(accountId) || key?.startsWith(`${permissionsKey(accountId)}:`));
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
    get storageIssue() { return storageFault; },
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
