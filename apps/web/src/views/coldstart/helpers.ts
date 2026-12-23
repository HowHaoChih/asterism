import type { AsterismState } from "@asterism/core";
import { isDemoAccountLogin } from "../../store/demoCleanup";

/**
 * Pure view-model helpers for the cold-start UI.
 *
 * They are extracted from the components so the "when do we show the cold
 * start card" and "what does the preview say" rules can be unit-tested without
 * a DOM.
 *
 * The `*Parts` variants take the individual fields instead of the whole state so a
 * memoized view can rebuild them without depending on the state object identity.
 */

/** True when the session is the demo session (demo seed + demo mode). */
export function isDemoSessionParts(
  mode: "demo" | "live",
  demoSeed: boolean | undefined,
): boolean {
  if (mode !== "demo") return false;
  // A legacy state without the explicit flag falls back to the mode.
  return typeof demoSeed === "boolean" ? demoSeed : true;
}

/** The cold-start card is shown for demo sessions and for empty tastemaker lists. */
export function shouldShowColdStartParts(
  mode: "demo" | "live",
  tastemakerCount: number,
): boolean {
  return mode === "demo" || tastemakerCount === 0;
}

/**
 * The GitHub login usable for a following import ("" when not configured yet).
 *
 * The demo account name is only a placeholder in demo mode. A live user whose
 * own GitHub login equals the demo account name keeps it.
 */
export function resolveGitHubLoginParts(
  me: string | undefined,
  isDemoSession: boolean,
): string {
  const login = me?.trim() ?? "";
  if (!login) return "";
  if (isDemoSession && isDemoAccountLogin(login)) return "";
  return login;
}

/**
 * The GitHub login usable for a following import ("" when not configured yet).
 *
 * The demo account name is only a placeholder in demo mode. A live user whose
 * own GitHub login equals the demo account name keeps it.
 */
export function resolveGitHubLogin(state: AsterismState): string {
  const demoSeed = (state as AsterismState & { demoSeed?: boolean }).demoSeed;
  return resolveGitHubLoginParts(
    state.config.me,
    isDemoSessionParts(state.config.mode, demoSeed),
  );
}

/**
 * Cold-start error mapping.
 *
 * Errors that reach the cold-start card come from the store (a plain Error
 * carrying an already-localized message) or from the GitHub client (a
 * structured error with a `kind`). Both are mapped to a localized message so
 * the error state never leaks a hardcoded, non-localized string into the UI.
 */

/** Compares two messages ignoring trailing punctuation and surrounding whitespace. */
function sameMessage(a: string, b: string): boolean {
  const normalize = (value: string): string => value.trim().replace(/[.。!！]+$/u, "");
  return normalize(a) === normalize(b);
}

/**
 * Resolves the localized message key for a cold-start failure.
 *
 * @param err The thrown value.
 * @param invalidLoginText The store's localized "invalid GitHub login" text; matched so the
 *   card can show the specific message instead of the generic one.
 */
export function resolveColdStartErrorKey(
  err: unknown,
  invalidLoginText: string,
): "coldstart.error.invalidLogin" | "coldstart.error.rateLimit" | "coldstart.error.generic" {
  const candidate = err as { code?: unknown; kind?: unknown; message?: unknown } | null;
  const code = typeof candidate?.code === "string" ? candidate.code : "";
  const kind = typeof candidate?.kind === "string" ? candidate.kind : "";
  const message = typeof candidate?.message === "string" ? candidate.message : "";

  if (code === "invalidGithubLogin" || code === "invalidLogin") return "coldstart.error.invalidLogin";
  if (code === "rateLimit" || code === "rate_limit" || kind === "rate_limit") {
    return "coldstart.error.rateLimit";
  }
  if (invalidLoginText && sameMessage(message, invalidLoginText)) {
    return "coldstart.error.invalidLogin";
  }
  return "coldstart.error.generic";
}
