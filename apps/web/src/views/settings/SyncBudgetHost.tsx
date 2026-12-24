import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  evaluateGitHubSyncBudget,
  parseGitHubRateLimit,
  type AsterismState,
  type SupportedLocale,
  type SyncBudgetLocalMetadata,
} from "@asterism/core";
import {
  SyncBudgetPanel,
  type SyncBudgetErrorKind,
  type SyncBudgetPhase,
} from "../../components/SyncBudgetPanel";
import { isDemoSession, resolveLiveLogin } from "../../store/demoCleanup";
import {
  getSyncBudgetState,
  rememberSyncBudget,
  subscribeSyncBudget,
  type SyncBudgetSource,
} from "../../store/syncBudgetSource";

/** Figures this fresh are shown again without asking GitHub. */
const FRESH_MS = 60_000;
/** The countdown has minute steps, so it does not need more. */
const TICK_MS = 10_000;
/** The client waits out a throttle of up to two minutes; nobody should watch a spinner for that. */
const TIMEOUT_MS = 20_000;

export interface SyncBudgetHostProps {
  state: AsterismState;
  locale: SupportedLocale;
  pendingSyncCount?: { pending: number; deadLetter: number };
}

/** The next sync as counts. Null in a demo session, or while there is nobody to sync. */
export function syncBudgetMetadata(
  state: AsterismState,
  pendingSyncCount?: SyncBudgetHostProps["pendingSyncCount"],
): SyncBudgetLocalMetadata | null {
  if (isDemoSession(state)) return null;
  const { config } = state;
  const me = resolveLiveLogin(state, config.me).toLowerCase();
  const trackedPeople = config.tastemakers.filter(({ login }) => login.toLowerCase() !== me).length;
  if (!me && trackedPeople === 0) return null;
  let ownStars = 0;
  if (me) for (const { login } of state.events) if (login.toLowerCase() === me) ownStars++;
  return {
    trackedPeople,
    ownStars: me ? ownStars : null,
    libraryRepos: Object.keys(state.repos).length,
    lastSyncedAt: config.lastSyncedAt,
    pendingWrites: pendingSyncCount?.pending,
    failedWrites: pendingSyncCount?.deadLetter,
  };
}

/** Only the kind of an error is used. Its message might quote the request. */
function errorKind(err: unknown): SyncBudgetErrorKind {
  const kind = (err as { kind?: unknown } | null)?.kind;
  if (kind === "auth" || kind === "network") return kind;
  return kind === "rate_limit" ? "throttled" : "other";
}

function subscribeOnline(listener: () => void): () => void {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}
const isOnline = () => navigator.onLine !== false;

/** Reads the quota when it opens and on request, and keeps the countdown going. */
export function SyncBudgetHost({ state, locale, pendingSyncCount }: SyncBudgetHostProps) {
  const { source, snapshot } = useSyncExternalStore(subscribeSyncBudget, getSyncBudgetState);
  const online = useSyncExternalStore(subscribeOnline, isOnline);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<SyncBudgetErrorKind | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const running = useRef<AbortController | null>(null);

  const read = useCallback(async (from: SyncBudgetSource) => {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, TIMEOUT_MS);
    setLoading(true);
    setError(null);
    try {
      const payload = await from.readRateLimit(controller.signal);
      if (running.current !== controller) return;
      const capturedAt = Date.now();
      const next = parseGitHubRateLimit(payload, { capturedAt, authenticated: from.authenticated });
      setNow(capturedAt);
      if (next) rememberSyncBudget(from, next);
      else setError("other");
    } catch (err) {
      if (running.current !== controller) return;
      setNow(Date.now());
      setError(timedOut ? "network" : errorKind(err));
    } finally {
      window.clearTimeout(timer);
      if (running.current === controller) {
        running.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    setError(null);
    if (!source || !online) return;
    const known = getSyncBudgetState().snapshot;
    const age = Date.now() - Number(known?.capturedAt ?? 0);
    if (!known || age < 0 || age > FRESH_MS) void read(source);
    return () => {
      running.current?.abort();
      running.current = null;
      setLoading(false);
    };
  }, [source, online, read]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, []);

  const pending = pendingSyncCount?.pending;
  const deadLetter = pendingSyncCount?.deadLetter;
  // Counts every star event, so not on each tick.
  const local = useMemo(
    () => syncBudgetMetadata(state, { pending: pending ?? 0, deadLetter: deadLetter ?? 0 }),
    [state, pending, deadLetter],
  );
  const report = useMemo(
    () => (snapshot ? evaluateGitHubSyncBudget(snapshot, { now, locale, local }) : null),
    [snapshot, now, locale, local],
  );

  const phase: SyncBudgetPhase = !source
    ? "unavailable"
    : !online
      ? "offline"
      : error
        ? "error"
        : loading || !snapshot
          ? "loading"
          : "ready";

  return (
    <SyncBudgetPanel
      phase={phase}
      report={report}
      error={error ?? undefined}
      locale={locale}
      onRefresh={source ? () => void read(source) : undefined}
    />
  );
}
