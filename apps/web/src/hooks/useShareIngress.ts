import { useEffect, useRef } from "react";
import { normalizeSharePayload, type SharePayload } from "@asterism/core";
import { isTauriRuntime, loadTauriInvoke } from "../adapters/tauri";
import { mobilePlatform } from "../lib/platform";
export const SHARE_INTENT_EVENT = "asterism://share-intent";
export function useShareIngress(onShare: (draft: string) => void): void {
  const callback = useRef(onShare);
  callback.current = onShare;
  useEffect(() => {
    const url = new URL(window.location.href);
    if (["asterism_share", "share_title", "share_text", "share_url"].some((key) => url.searchParams.has(key))) {
      const draft = normalizeSharePayload({ title: url.searchParams.get("share_title") ?? undefined, text: url.searchParams.get("share_text") ?? undefined, url: url.searchParams.get("share_url") ?? undefined });
      for (const key of ["asterism_share", "share_title", "share_text", "share_url"]) url.searchParams.delete(key);
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
      if (draft) callback.current(draft);
    }
    const platform = mobilePlatform();
    if (!isTauriRuntime() || platform === "ios") return;
    let active = true;
    let stop: (() => void) | undefined;
    const deliver = (payload: SharePayload | null, receive = callback.current) => {
      const draft = normalizeSharePayload(payload ?? {});
      if (active && draft) receive(draft);
    };
    let pendingRead = Promise.resolve();
    const takePending = () => {
      if (platform !== "android") return;
      // Whoever was there when the share came in: the account may change before it is read.
      const receive = callback.current;
      pendingRead = pendingRead.then(async () => {
        const invoke = await loadTauriInvoke();
        if (active) deliver(await invoke<SharePayload | null>("take_pending_share_intent"), receive);
      }).catch((error: unknown) => console.warn("Pending share intent unavailable", error));
    };
    void import("@tauri-apps/api/event").then(({ listen }) => listen<SharePayload | null>(SHARE_INTENT_EVENT, ({ payload }) => {
      if (payload == null) takePending();
      else deliver(payload);
    })).then((unlisten) => {
      if (!active) {
        unlisten();
        return;
      }
      stop = unlisten;
      // Subscribe first so a share arriving during startup is covered by either read.
      takePending();
    }).catch((error: unknown) => console.warn("Share intent listener failed", error));
    return () => { active = false; stop?.(); };
  }, []);
}
