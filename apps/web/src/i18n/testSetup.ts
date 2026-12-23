import { SUPPORTED_LOCALES } from "@asterism/core";
import { ensureLocaleLoaded } from "./index";

// Unit tests exercise every locale synchronously; preload all dictionaries once
// per test worker. Production still loads non-default locales on demand.
await Promise.all(SUPPORTED_LOCALES.map((locale) => ensureLocaleLoaded(locale)));
