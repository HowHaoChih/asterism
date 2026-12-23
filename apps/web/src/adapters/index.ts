import type { HttpPort, SecretPort, StoragePort } from "@asterism/core";
import { BrowserSecretPort, BrowserStoragePort } from "./browser";
import { BridgeHttpPort, fetchLocalBootstrap, type LocalBridgeState } from "./bridge";
import {
  DESKTOP_RUNTIME,
  fetchTauriBootstrap,
  isTauriRuntime,
  TauriHttpPort,
  TauriSecretPort,
  TauriStoragePort,
} from "./tauri";

export { isTauriRuntime } from "./tauri";

export type RuntimeMode = typeof DESKTOP_RUNTIME | "web";

export interface RuntimeHttpPort extends HttpPort {
  setBridgeState(next: LocalBridgeState): void;
}

export interface RuntimeAdapters {
  mode: RuntimeMode;
  storage: StoragePort;
  secrets: SecretPort;
  http: RuntimeHttpPort;
  /** Probes local environment capabilities (Vite local bridge or native desktop shell). */
  bootstrap(): Promise<LocalBridgeState>;
}

/**
 * Single adapter selection point. Inside a Tauri v2 webview every port is native; otherwise the
 * browser + optional Vite local-bridge adapters are used unchanged.
 */
export function createRuntimeAdapters(): RuntimeAdapters {
  if (isTauriRuntime()) {
    if (typeof document !== "undefined") {
      document.documentElement.dataset.runtime = DESKTOP_RUNTIME;
    }
    return {
      mode: DESKTOP_RUNTIME,
      storage: new TauriStoragePort(),
      secrets: new TauriSecretPort(),
      http: new TauriHttpPort(),
      bootstrap: () => fetchTauriBootstrap(),
    };
  }
  return {
    mode: "web",
    storage: new BrowserStoragePort(),
    secrets: new BrowserSecretPort(),
    http: new BridgeHttpPort(),
    bootstrap: fetchLocalBootstrap,
  };
}
