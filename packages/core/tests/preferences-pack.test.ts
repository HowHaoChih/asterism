import { describe, expect, it } from "vitest";
import * as core from "../src/index.ts";
import { SUPPORTED_LOCALES } from "../src/i18n.ts";
import {
  buildPreferencesPack,
  describePreferencesPackError,
  diffPreferencesPack,
  formatPreferencesPack,
  formatPreferenceValue,
  isPreferencesPackTooLarge,
  isPreferenceValue,
  MAX_PREFERENCES_PACK_BYTES,
  normalizePreferenceSnapshot,
  planPreferencesPack,
  PREFERENCE_KEYS,
  PREFERENCE_SPECS,
  preferenceLabel,
  PREFERENCES_PACK_SCHEMA,
  preferencesPackFilename,
  readPreferencesPack,
  summarizePreferencesPackDiff,
  type PreferencesPackError,
  type PreferencesPackReading,
  type PreferenceValues,
} from "../src/preferencesPack.ts";

const FULL: PreferenceValues = {
  "general.language": "ja",
  "appearance.theme": "dark",
  "appearance.accent": "cobalt",
  "appearance.readingSize": "comfortable",
  "appearance.motion": "reduce",
  "lists.density": "compact",
  "goals.newStars": 7,
  "goals.notesWritten": 4,
  "goals.queueReviews": 1,
  "checklist.collapsed": true,
  "checklist.dismissed": false,
};
const DAY = "2026-12-25";
const ERRORS: PreferencesPackError[] = [
  "empty",
  "too_large",
  "not_json",
  "not_a_pack",
  "newer_version",
  "no_preferences",
];

const packText = (preferences: unknown, extra: object = {}) =>
  JSON.stringify({ schema: PREFERENCES_PACK_SCHEMA, preferences, ...extra });
const errorOf = (text: unknown) => {
  const reading = readPreferencesPack(text as string);
  return reading.ok ? null : reading.error;
};
function read(text: string): Extract<PreferencesPackReading, { ok: true }> {
  const reading = readPreferencesPack(text);
  if (!reading.ok) throw new Error(reading.error);
  return reading;
}

describe("export", () => {
  it("holds every preference and survives a round trip", () => {
    const text = formatPreferencesPack(buildPreferencesPack(FULL, DAY));
    expect(JSON.parse(text)).toEqual({ schema: PREFERENCES_PACK_SCHEMA, exportedOn: DAY, preferences: FULL });
    expect(read(text)).toEqual({
      ok: true,
      pack: { schema: PREFERENCES_PACK_SCHEMA, exportedOn: DAY, preferences: FULL },
      invalid: [],
      ignored: 0,
    });
    expect(new TextEncoder().encode(text).length).toBeLessThan(1024);
  });

  it("does not depend on the order of the source", () => {
    const reversed = Object.fromEntries(Object.entries(FULL).reverse());
    expect(formatPreferencesPack(buildPreferencesPack(reversed, DAY))).toBe(
      formatPreferencesPack(buildPreferencesPack(FULL, DAY)),
    );
    expect(Object.keys(buildPreferencesPack(reversed).preferences)).toEqual(PREFERENCE_KEYS);
  });

  it("leaves out what was never set and days that do not exist", () => {
    expect(buildPreferencesPack({ "appearance.accent": "rose" }, "2026-02-30")).toEqual({
      schema: PREFERENCES_PACK_SCHEMA,
      preferences: { "appearance.accent": "rose" },
    });
    expect(buildPreferencesPack(null).preferences).toEqual({});
  });

  it("never lets a secret or personal content out", () => {
    const token = `ghp_${"a".repeat(36)}`;
    const text = formatPreferencesPack(
      buildPreferencesPack(
        {
          ...FULL,
          // Under an allowed key, a value outside the vocabulary is dropped as well.
          "appearance.accent": token,
          "goals.newStars": token,
          token,
          githubToken: token,
          asterism_secret_github_token: token,
          notes: { "acme/one": "private note" },
          starCollections: [{ name: "Secret list" }],
          "general.me": "octocat",
        },
        token,
      ),
    );
    expect(text).not.toMatch(/ghp_|private note|Secret list|octocat|acme/);
    expect(Object.keys(JSON.parse(text).preferences)).toEqual(
      PREFERENCE_KEYS.filter((key) => key !== "appearance.accent" && key !== "goals.newStars"),
    );
  });

  it("checks a pack again when it is written", () => {
    const forged = { schema: PREFERENCES_PACK_SCHEMA, note: "x", preferences: { ...FULL, note: "x" } };
    expect(formatPreferencesPack(forged as never)).not.toContain("note\"");
  });

  it("names the file after a real day only", () => {
    expect(preferencesPackFilename(DAY)).toBe("asterism-preferences-2026-12-25.json");
    for (const day of [undefined, "", "../../etc/passwd", "2026-13-01", "2026-12-25/../x", "25.12.2026"]) {
      expect(preferencesPackFilename(day)).toBe("asterism-preferences.json");
    }
  });
});

describe("values", () => {
  it("accepts every listed choice and nothing close to it", () => {
    for (const key of PREFERENCE_KEYS) {
      const spec = PREFERENCE_SPECS[key];
      if (spec.kind === "choice") {
        for (const option of spec.options) expect(isPreferenceValue(key, option)).toBe(true);
        for (const bad of ["", "DARK", " dark", "__proto__", "constructor", 1, true, null, ["dark"], {}]) {
          expect(isPreferenceValue(key, bad), `${key} ${String(bad)}`).toBe(false);
        }
      } else if (spec.kind === "count") {
        for (const good of [1, 50, 100]) expect(isPreferenceValue(key, good)).toBe(true);
        for (const bad of [0, 101, -1, 1.5, Number.NaN, Infinity, "5", true, null]) {
          expect(isPreferenceValue(key, bad), `${key} ${String(bad)}`).toBe(false);
        }
      } else {
        for (const good of [true, false]) expect(isPreferenceValue(key, good)).toBe(true);
        for (const bad of [0, 1, "true", null, undefined]) expect(isPreferenceValue(key, bad)).toBe(false);
      }
    }
    expect(isPreferenceValue("toString" as never, "x")).toBe(false);
  });

  it("reads own data only: no prototype and no getter", () => {
    let ran = false;
    const source = Object.create({ "appearance.theme": "dark" }, {
      "appearance.accent": {
        enumerable: true,
        get() {
          ran = true;
          return "rose";
        },
      },
    });
    expect(normalizePreferenceSnapshot(source)).toEqual({});
    expect(ran).toBe(false);
    for (const odd of [undefined, null, 1, "x", [], () => {}]) expect(normalizePreferenceSnapshot(odd)).toEqual({});
  });
});

describe("import", () => {
  it.each([
    ["", "empty"],
    [" \n\t\uFEFF ", "empty"],
    [undefined, "empty"],
    ["{", "not_json"],
    [`${packText(FULL)} trailing`, "not_json"],
    ["ghp_not_json", "not_json"],
    ["null", "not_a_pack"],
    ["[]", "not_a_pack"],
    ["42", "not_a_pack"],
    ['{"version":3,"config":{},"repos":{}}', "not_a_pack"],
    ['{"schema":"asterism.followpack.v1","preferences":{}}', "not_a_pack"],
    ['{"schema":"asterism.preferences.v0","preferences":{}}', "not_a_pack"],
    ['{"schema":"asterism.preferences.v1 ","preferences":{}}', "not_a_pack"],
    ['{"schema":1,"preferences":{}}', "not_a_pack"],
    ['{"schema":["asterism.preferences.v1"],"preferences":{}}', "not_a_pack"],
    ['{"schema":"asterism.preferences.v2","preferences":{}}', "newer_version"],
    ['{"schema":"asterism.preferences.v10"}', "newer_version"],
    ['{"schema":"asterism.preferences.v1"}', "no_preferences"],
    ['{"schema":"asterism.preferences.v1","preferences":[]}', "no_preferences"],
    ['{"schema":"asterism.preferences.v1","preferences":{}}', "no_preferences"],
    ['{"schema":"asterism.preferences.v1","preferences":{"future":1}}', "no_preferences"],
  ])("refuses %j as %s", (text, error) => {
    expect(errorOf(text)).toBe(error);
  });

  it("measures the size in bytes before it parses", () => {
    const pad = (text: string, bytes: number) => text + " ".repeat(bytes - text.length);
    expect(errorOf(pad(packText(FULL), MAX_PREFERENCES_PACK_BYTES))).toBeNull();
    expect(errorOf(pad(packText(FULL), MAX_PREFERENCES_PACK_BYTES + 1))).toBe("too_large");
    expect(isPreferencesPackTooLarge("字".repeat(MAX_PREFERENCES_PACK_BYTES / 2))).toBe(true);
    expect(errorOf("[".repeat(MAX_PREFERENCES_PACK_BYTES))).toBe("not_json");
    expect(errorOf("[".repeat(20_000_000))).toBe("too_large");
  });

  it("reads a pack behind a byte order mark", () => {
    expect(errorOf(`\uFEFF${packText(FULL)}`)).toBeNull();
  });

  it("keeps the usable values, names the unusable ones and only counts the unknown", () => {
    const reading = read(
      packText(
        { "future.thing": "<img onerror=x>", ...FULL, "goals.newStars": 500, "appearance.accent": "#ff0000" },
        { exportedOn: "yesterday", token: "ghp_x" },
      ),
    );
    expect(reading.invalid).toEqual(["appearance.accent", "goals.newStars"]);
    expect(reading.ignored).toBe(1);
    expect(reading.pack.exportedOn).toBeUndefined();
    expect(JSON.stringify(reading)).not.toMatch(/onerror|ff0000|ghp_|future/);
  });

  it("does not touch a prototype", () => {
    const reading = read(
      `{"schema":"${PREFERENCES_PACK_SCHEMA}","preferences":{"__proto__":{"polluted":true},"constructor":1,"lists.density":"compact"}}`,
    );
    expect(reading.pack.preferences).toEqual({ "lists.density": "compact" });
    expect(reading.ignored).toBe(2);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("preview and plan", () => {
  const reading = read(
    packText({
      "checklist.dismissed": true,
      "goals.notesWritten": 0,
      "appearance.accent": "rose",
      "appearance.theme": "dark",
      other: 1,
    }),
  );
  const diff = diffPreferencesPack(reading, { "appearance.theme": "dark", "appearance.accent": "ink" });

  it("compares in the fixed order", () => {
    expect(diff).toEqual({
      rows: [
        { key: "appearance.theme", status: "unchanged", current: "dark", next: "dark" },
        { key: "appearance.accent", status: "changed", current: "ink", next: "rose" },
        { key: "goals.notesWritten", status: "invalid", current: undefined, next: undefined },
        { key: "checklist.dismissed", status: "changed", current: undefined, next: true },
      ],
      counts: { changed: 2, unchanged: 1, invalid: 1 },
      ignored: 1,
    });
  });

  it("plans the changed values only", () => {
    expect(planPreferencesPack(diff)).toEqual({ "appearance.accent": "rose", "checklist.dismissed": true });
    expect(planPreferencesPack(diffPreferencesPack(reading, { ...FULL, ...reading.pack.preferences }))).toEqual({});
  });

  it("checks a row once more before it is written", () => {
    const forged = { ...diff, rows: [{ key: "appearance.accent", status: "changed", next: "url(x)" }] };
    expect(planPreferencesPack(forged as never)).toEqual({});
  });

  it("is empty for the pack of the same device", () => {
    const own = diffPreferencesPack(read(formatPreferencesPack(buildPreferencesPack(FULL))), FULL);
    expect(own.counts).toEqual({ changed: 0, unchanged: PREFERENCE_KEYS.length, invalid: 0 });
  });

  it("puts the counts in one sentence", () => {
    expect(summarizePreferencesPackDiff(diff, "en")).toBe(
      "2 to change, 1 already the same, 1 with a value that cannot be used, 1 unknown entry skipped.",
    );
    expect(summarizePreferencesPackDiff(diff, "zh-TW")).toBe(
      "2 項會變更，1 項相同，1 項的值無效，略過 1 個不認得的項目。",
    );
    const none = { rows: [], counts: { changed: 0, unchanged: 3, invalid: 0 }, ignored: 0 };
    expect(summarizePreferencesPackDiff(none, "en")).toBe("0 to change, 3 already the same.");
  });
});

describe("copy", () => {
  it("names every preference, value and error in the five languages", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const labels = PREFERENCE_KEYS.map((key) => preferenceLabel(key, locale));
      expect(new Set(labels).size).toBe(PREFERENCE_KEYS.length);
      const errors = ERRORS.map((error) => describePreferencesPackError(error, locale));
      expect(new Set(errors).size).toBe(ERRORS.length);
      for (const key of PREFERENCE_KEYS) {
        const spec = PREFERENCE_SPECS[key];
        const unset = formatPreferenceValue(key, undefined, locale);
        const values: unknown[] =
          spec.kind === "choice" ? [...spec.options] : spec.kind === "count" ? [1, 100] : [true, false];
        const shown = values.map((value) => formatPreferenceValue(key, value as never, locale));
        expect(new Set([...shown, unset]).size, `${locale} ${key}`).toBe(values.length + 1);
        for (const text of [...labels, ...errors, ...shown]) expect(text).toMatch(/\S/);
      }
    }
  });

  it("falls back to English and never echoes an unusable value", () => {
    for (const locale of [undefined, null, "", "fr", "xx-YY"]) {
      expect(preferenceLabel("appearance.theme", locale)).toBe("Theme");
      expect(describePreferencesPackError("empty", locale)).toBe(describePreferencesPackError("empty", "en"));
    }
    expect(formatPreferenceValue("appearance.accent", "<b>" as never, "en")).toBe("Not set");
  });
});

it("is part of the public entry", () => {
  expect(core.readPreferencesPack).toBe(readPreferencesPack);
  expect(core.PREFERENCES_PACK_SCHEMA).toBe("asterism.preferences.v1");
});
