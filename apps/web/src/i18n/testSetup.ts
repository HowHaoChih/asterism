import { SUPPORTED_LOCALES } from "@asterism/core";
import { afterEach } from "vitest";
import { ensureLocaleLoaded } from "./index";
import { clearLibrarySession } from "../views/library/librarySession";

afterEach(clearLibrarySession);

// happy-dom does not implement the browser's origin-wide exclusive lock queue.
if (typeof window !== "undefined" && !navigator.locks) {
  const pending = new Map<string, Promise<unknown>>();
  const request = (name: string, options: LockOptions | LockGrantedCallback<unknown>, callback?: LockGrantedCallback<unknown>) => {
    const grant = typeof options === "function" ? options : callback!;
    const previous = pending.get(name);
    if (previous && typeof options !== "function" && options.ifAvailable) return Promise.resolve(grant(null));
    const result = Promise.resolve(previous).then(() => grant({ name, mode: "exclusive" }));
    const chain = result.catch(() => undefined);
    pending.set(name, chain);
    void chain.then(() => { if (pending.get(name) === chain) pending.delete(name); });
    return result;
  };
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
}

// Unit tests exercise every locale synchronously; preload all dictionaries once
// per test worker. Production still loads non-default locales on demand.
await Promise.all(SUPPORTED_LOCALES.map((locale) => ensureLocaleLoaded(locale)));
