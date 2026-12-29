import type { SecretPort } from "@asterism/core";
import { isGitHubOAuthToken } from "../adapters/githubDeviceLogin";
import { BrowserSecretPort } from "../adapters/browser";
import { TauriSecretPort } from "../adapters/tauri";

const KEY = "github_token";
// Browser OAuth is session-only. This marker blocks implicit account fallback after a reload.
const DEVICE_SESSION_KEY = "github_device_session";
const DEVICE_SESSION_MARKER = "1";

export type GithubCredentialSource = "manual" | "device";

export function createGithubCredentialStore(secrets: SecretPort) {
  const native = secrets instanceof TauriSecretPort ? secrets : undefined;
  let pendingWrite: Promise<void> = Promise.resolve();
  const read = (key: string) => native ? native.getSecret(key, true)
    : secrets instanceof BrowserSecretPort ? secrets.getDurableSecret(key) : secrets.getSecret(key);

  const load = async (): Promise<string | null> => {
    if (native) return (await read(KEY)).trim();
    const token = (await read(KEY)).trim();
    if (isGitHubOAuthToken(token)) {
      // Remove a plaintext OAuth credential left by an older browser install.
      await secrets.clearSecret(KEY);
      await secrets.setSecret(DEVICE_SESSION_KEY, DEVICE_SESSION_MARKER);
      return null;
    }
    if (!token && await read(DEVICE_SESSION_KEY) === DEVICE_SESSION_MARKER) return null;
    return token;
  };

  const save = (
    token: string,
    source: GithubCredentialSource,
    checkCurrent: () => void,
    commit: () => void,
    beforePersist?: () => void,
  ): Promise<void> => {
    const write = pendingWrite.then(async () => {
      checkCurrent();
      const secure = source === "device" || isGitHubOAuthToken(token);
      const stored = () => read(KEY);
      const previous = await stored();
      const persistedToken = native || !secure ? token : "";
      const persist = (value: string) => {
        if (native) return native.setSecret(KEY, value, true);
        if (secure && !value) return secrets.clearSecret(KEY);
        return secrets.setSecret(KEY, value);
      };
      checkCurrent();
      const previousMarker = !native && secure ? await read(DEVICE_SESSION_KEY) : undefined;
      checkCurrent();
      beforePersist?.();
      try {
        if (previousMarker !== undefined) {
          await secrets.setSecret(DEVICE_SESSION_KEY, DEVICE_SESSION_MARKER);
          if (await read(DEVICE_SESSION_KEY) !== DEVICE_SESSION_MARKER) {
            throw new Error("Credential storage failed.");
          }
          checkCurrent();
        }
        await persist(persistedToken);
        if (await stored() !== persistedToken) throw new Error("Credential storage failed.");
        checkCurrent();
      } catch {
        // Native writes cannot be cancelled in mid-flight. Restore the prior durable value
        // before another queued mutation can begin.
        const restore = native || !isGitHubOAuthToken(previous) ? previous : "";
        await persist(restore).catch(() => undefined);
        if (previousMarker !== undefined) {
          await secrets.setSecret(DEVICE_SESSION_KEY, previousMarker).catch(() => undefined);
        }
        checkCurrent();
        throw new Error("Credential storage failed.");
      }
      commit();
    });
    pendingWrite = write.catch(() => undefined);
    return write;
  };

  return { load, save };
}
