import { SUPPORTED_LOCALES } from "@asterism/core";
import { afterEach } from "vitest";
import { ensureLocaleLoaded } from "./index";
import { clearLibrarySession } from "../views/library/librarySession";

afterEach(clearLibrarySession);

// Unit tests exercise every locale synchronously; preload all dictionaries once
// per test worker. Production still loads non-default locales on demand.
await Promise.all(SUPPORTED_LOCALES.map((locale) => ensureLocaleLoaded(locale)));
