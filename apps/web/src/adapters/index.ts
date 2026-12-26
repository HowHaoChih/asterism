import type { HttpPort, SecretPort, StoragePort } from "@asterism/core";
import { isMobilePlatform, mobilePlatform } from "../lib/platform";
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

const MOBILE_RUNTIME = "mobile-native";

export type RuntimeMode = typeof DESKTOP_RUNTIME | typeof MOBILE_RUNTIME | "web";

export interface RuntimeHttpPort extends HttpPort {
  setBridgeState(next: LocalBridgeState): void;
}

export interface RuntimeAdapters {
  mode: RuntimeMode;
  storage: StoragePort;
  secrets: SecretPort;
  http: RuntimeHttpPort;
  /** Probes capabilities of the Vite local bridge or native shell. */
  bootstrap(): Promise<LocalBridgeState>;
}

/**
 * Single adapter selection point. Inside a Tauri v2 webview every port is native; otherwise the
 * browser + optional Vite local-bridge adapters are used unchanged.
 */
export function createRuntimeAdapters(): RuntimeAdapters {
  if (isTauriRuntime()) {
    let mode: RuntimeMode = mobilePlatform() ? MOBILE_RUNTIME : DESKTOP_RUNTIME;
    const dataset = typeof document === "undefined" ? undefined : document.documentElement.dataset;
    if (dataset) dataset.runtime = mode;

    return {
      get mode() {
        return mode;
      },
      storage: new TauriStoragePort(),
      secrets: new TauriSecretPort(undefined, undefined, () => mode === DESKTOP_RUNTIME),
      http: new TauriHttpPort(),
      bootstrap: () =>
        fetchTauriBootstrap(undefined, ({ platform, runtime }) => {
          if (runtime === MOBILE_RUNTIME || isMobilePlatform(platform)) {
            mode = MOBILE_RUNTIME;
          } else if (runtime === DESKTOP_RUNTIME) {
            mode = DESKTOP_RUNTIME;
          }
          if (dataset) {
            dataset.runtime = mode;
            if (isMobilePlatform(platform)) dataset.platform = platform;
          }
        }),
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
