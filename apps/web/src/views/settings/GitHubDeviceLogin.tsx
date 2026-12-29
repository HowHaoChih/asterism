import { useEffect, useRef, useState } from "react";
import { GithubLogo } from "@phosphor-icons/react";
import {
  GITHUB_DEVICE_CODE_URL,
  GITHUB_DEVICE_TOKEN_URL,
  GitHubDeviceFlowError,
  githubDeviceScopes,
  pollGitHubDeviceToken,
  requestGitHubDeviceCode,
  type SupportedLocale,
} from "@asterism/core";
import type { GitHubDeviceLoginActions } from "../../adapters/githubDeviceLogin";
import { openGistStudio, registerGistSignIn } from "../../components/gistOnboarding";
import { GistNextStep } from "./GistNextStep";
import { openExternalUrl } from "../../adapters/tauri";
import type { Translator } from "./types";

const DEFAULT_GITHUB_OAUTH_CLIENT_ID =
  import.meta.env.VITE_ASTERISM_GITHUB_CLIENT_ID?.trim() || "Ov23liXH6grqPmnt5gB6";
const CLIENT_ID_KEY = "asterism_github_oauth_client_id";
const PROXY_KEY = "asterism_github_oauth_proxy_origin";

type Challenge = Pick<Awaited<ReturnType<typeof requestGitHubDeviceCode>>,
  "userCode" | "verificationUri" | "expiresAtMs">;
type Step = "idle" | "requesting" | "waiting" | "connecting" | "disconnecting";
type Notice = "cancelled" | "denied" | "expired" | "failed" | "openFailed";

function readPreference(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writePreference(key: string, value: string): void {
  try {
    if (value.trim()) localStorage.setItem(key, value.trim());
    else localStorage.removeItem(key);
  } catch {
    // The field still applies for this session.
  }
}

function httpsOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password && url.href === url.origin + "/") {
      return url.origin;
    }
  } catch {
    return undefined;
  }
}

/** A finished sign-in whose sync goes on as soon as the app uses the new credential. */
interface Continuation {
  token: string;
  forSync: boolean;
  /** The credential in use when the sign-in finished. */
  before: string;
}

export function GitHubDeviceLogin({ tr, locale, linkedGistId, actions, connectedLogin, credential }: {
  tr: Translator;
  locale: SupportedLocale;
  linkedGistId?: string;
  actions: GitHubDeviceLoginActions;
  connectedLogin: string | null;
  /** The device sign-in the app uses now, empty without one. */
  credential: string;
}) {
  const [clientIdDraft, setClientIdDraft] = useState(() => readPreference(CLIENT_ID_KEY));
  const [proxyDraft, setProxyDraft] = useState(() => readPreference(PROXY_KEY));
  const [includeGist, setIncludeGist] = useState(true);
  const [step, setStep] = useState<Step>("idle");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [now, setNow] = useState(Date.now);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** Signed in just now, with access to gists: the sync is the next step. */
  const [syncNext, setSyncNext] = useState(false);
  /** Holds the token only until the app has taken it over, or something else happened. */
  const [continuation, setContinuation] = useState<Continuation | null>(null);
  const [startedWith, setStartedWith] = useState(credential);
  const attempt = useRef<AbortController | null>(null);
  const latestCredential = useRef(credential);
  const connected = connectedLogin !== null;
  const busy = step !== "idle";
  const finishing = step === "connecting" || continuation !== null;
  const working = step === "requesting" || (finishing && !(connected && credential !== startedWith));
  /** One message at a time: the account in use is no news while a new sign-in runs. */
  const announceAccount = !working && !notice && (finishing || step === "idle");
  const canCancel = step === "requesting" || step === "waiting";
  const proxy = httpsOrigin(proxyDraft.trim());
  const clientId = clientIdDraft.trim() || DEFAULT_GITHUB_OAUTH_CLIENT_ID;
  const ready = (actions.native || Boolean(proxy)) && /^[a-z0-9_]+$/i.test(clientId);

  useEffect(() => () => attempt.current?.abort(), []);
  useEffect(() => {
    latestCredential.current = credential;
    if (!continuation) return;
    if (credential === continuation.token) {
      setContinuation(null);
      // Back to where an expired sign-in interrupted the sync.
      if (!continuation.forSync || !openGistStudio()) setSyncNext(true);
    } else if (credential !== continuation.before) setContinuation(null);
  }, [continuation, credential]);
  useEffect(() => {
    if (!challenge) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [challenge]);

  const start = async (forSync = false) => {
    if (attempt.current || !ready) return;
    const controller = new AbortController();
    attempt.current = controller;
    const withGist = forSync || includeGist;
    setNotice(null);
    setSyncNext(false);
    setContinuation(null);
    setStartedWith(credential);
    setStep("requesting");
    const fetchImpl = actions.native ? actions.nativeFetch : globalThis.fetch;
    const endpoint = (url: string) => proxy && !actions.native ? proxy + "/github" + new URL(url).pathname : url;
    try {
      const code = await requestGitHubDeviceCode({
        clientId, scopes: githubDeviceScopes(withGist), fetchImpl, signal: controller.signal,
        endpoint: endpoint(GITHUB_DEVICE_CODE_URL),
      });
      controller.signal.throwIfAborted();
      setNow(Date.now());
      setChallenge({
        userCode: code.userCode, verificationUri: code.verificationUri, expiresAtMs: code.expiresAtMs,
      });
      setStep("waiting");
      const { accessToken } = await pollGitHubDeviceToken({
        clientId, deviceCode: code.deviceCode, intervalSeconds: code.intervalSeconds,
        expiresAtMs: code.expiresAtMs, signal: controller.signal, fetchImpl,
        endpoint: endpoint(GITHUB_DEVICE_TOKEN_URL),
      });
      controller.signal.throwIfAborted();
      setChallenge(null);
      setStep("connecting");
      await actions.connect(accessToken, controller.signal);
      controller.signal.throwIfAborted();
      if (withGist) setContinuation({ token: accessToken, forSync, before: latestCredential.current });
      setNotice(null);
    } catch (error) {
      const code = error instanceof GitHubDeviceFlowError ? error.code : null;
      setNotice(controller.signal.aborted ? "cancelled" : code === "access_denied" ? "denied" :
        code === "expired_token" ? "expired" : "failed");
    } finally {
      attempt.current = null;
      setChallenge(null);
      setStep("idle");
    }
  };

  const startRef = useRef(start);
  useEffect(() => {
    startRef.current = start;
  });
  useEffect(() => (ready ? registerGistSignIn(() => void startRef.current(true)) : undefined), [ready]);

  const disconnect = async () => {
    setNotice(null);
    setSyncNext(false);
    setContinuation(null);
    setStep("disconnecting");
    try {
      await actions.disconnect();
    } catch {
      setNotice("failed");
    } finally {
      setStep("idle");
    }
  };

  const seconds = challenge ? Math.max(0, Math.ceil((challenge.expiresAtMs - now) / 1_000)) : 0;
  const countdown = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const copyCode = (code: string) => {
    void navigator.clipboard?.writeText(code).catch(() => undefined);
  };

  return (
    <div className="min-w-0 space-y-3 border-b border-[var(--divider)] px-4 py-4" data-testid="github-device-login">
      <div className="flex flex-wrap items-center gap-2">
        {connected ? (
          <>
            <span role={announceAccount ? "status" : undefined} className="min-w-0 break-all text-[13px] text-[var(--status-ok)]">
              {tr("settings.github.oauth.connected", { login: connectedLogin })}
            </span>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => void disconnect()}>
              {tr("settings.github.oauth.disconnect")}
            </button>
          </>
        ) : (
          <button type="button" className="btn-primary inline-flex max-w-full items-center gap-2"
            onClick={() => void start()} disabled={busy || continuation !== null || !ready}>
            <GithubLogo size={16} className="shrink-0" />
            {tr("settings.github.oauth.start")}
          </button>
        )}
        {canCancel && (
          <button type="button" className="btn-secondary" onClick={() => attempt.current?.abort()}>
            {tr("settings.github.oauth.cancel")}
          </button>
        )}
      </div>
      {!connected && (
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[13px]">
          <input type="checkbox" className="peer sr-only" checked={includeGist} disabled={busy}
            onChange={(event) => setIncludeGist(event.target.checked)} />
          <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-current peer-focus-visible:outline peer-focus-visible:outline-2 peer-disabled:opacity-50">
            {includeGist ? "✓" : ""}
          </span>
          {tr("settings.github.oauth.gist")}
        </label>
      )}
      {challenge && (
        <div className="min-w-0 space-y-2 rounded-lg border border-[var(--divider)] p-3">
          <p className="m-0 text-[13px]">{tr("settings.github.oauth.enterCode")}</p>
          <p className="m-0 font-mono-code text-[clamp(1.25rem,6vw,2rem)] tabular-nums" data-testid="github-device-code">
            {challenge.userCode}
          </p>
          <p className="m-0 text-[12px] tabular-nums text-[var(--ink-muted)]">
            {tr("settings.github.oauth.remaining", { time: countdown })}
          </p>
          {actions.native ? (
            <button type="button" className="btn-secondary max-w-full whitespace-normal" onClick={() => {
              copyCode(challenge.userCode);
              const activeAttempt = attempt.current;
              void openExternalUrl(challenge.verificationUri).then((opened) => {
                if (!opened && activeAttempt && attempt.current === activeAttempt) setNotice("openFailed");
              });
            }}>
              {tr("settings.github.oauth.open")}
            </button>
          ) : (
            <a href={challenge.verificationUri} target="_blank" rel="noopener noreferrer"
              className="btn-secondary inline-flex max-w-full whitespace-normal"
              onClick={() => copyCode(challenge.userCode)}>
              {tr("settings.github.oauth.open")}
            </a>
          )}
        </div>
      )}
      {working && (
        <p role="status" className="m-0 text-[13px]">{tr("settings.github.oauth.working")}</p>
      )}
      {notice && (
        <p role="status" className="m-0 break-words text-[13px]">
          {tr(`settings.github.oauth.${notice}`, { url: challenge?.verificationUri ?? "" })}
        </p>
      )}
      {!actions.native && !proxy && (
        <p className="m-0 text-[12px] text-[var(--ink-muted)]">{tr("settings.github.oauth.proxyRequired")}</p>
      )}
      {syncNext && connected && <GistNextStep tr={tr} locale={locale} linkedGistId={linkedGistId} />}
      <details className="min-w-0 text-[12px] text-[var(--ink-muted)]">
        <summary className="min-h-11 cursor-pointer py-3">{tr("settings.github.oauth.advanced")}</summary>
        <label className="mt-2 block">
          {tr("settings.github.oauth.clientId")}
          <input className="field-input mt-1 w-full min-w-0 font-mono-code" value={clientIdDraft}
            autoComplete="off" spellCheck={false} disabled={busy} maxLength={128}
            onChange={(event) => {
              setClientIdDraft(event.target.value);
              writePreference(CLIENT_ID_KEY, event.target.value);
            }} />
        </label>
        <p className="my-2">{tr("settings.github.oauth.clientIdHelp")}</p>
        {!actions.native && (
          <label className="block">
            {tr("settings.github.oauth.proxy")}
            <input className="field-input mt-1 w-full min-w-0 font-mono-code" value={proxyDraft}
              inputMode="url" spellCheck={false} autoComplete="off" disabled={busy}
              onChange={(event) => {
                setProxyDraft(event.target.value);
                writePreference(PROXY_KEY, event.target.value);
              }} />
          </label>
        )}
      </details>
    </div>
  );
}
