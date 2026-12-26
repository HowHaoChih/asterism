import { useEffect, useRef } from "react";
import { normalizeSharePayload, type SharePayload } from "@asterism/core";
import { isTauriRuntime } from "../adapters/tauri";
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
    if (!isTauriRuntime()) return;
    let active = true;
    let stop: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(({ listen }) => listen<SharePayload>(SHARE_INTENT_EVENT, ({ payload }) => {
      const draft = normalizeSharePayload(payload ?? {});
      if (active && draft) callback.current(draft);
    })).then((unlisten) => { if (active) stop = unlisten; else unlisten(); }).catch((error: unknown) => console.warn("Share intent listener failed", error));
    return () => { active = false; stop?.(); };
  }, []);
}
