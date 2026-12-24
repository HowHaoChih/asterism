import { describe, expect, it } from "vitest";
import {
  PALETTE_HISTORY_STORAGE_KEY as KEY,
  clearPaletteHistory,
  readPaletteHistory,
  recordPaletteCommand,
} from "../src/lib/paletteHistory";

const KNOWN = ["sync", "theme", "zen", "notes"] as const;
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-25T00:00:00Z");

function memory(initial?: string) {
  const items = new Map<string, string>(initial === undefined ? [] : [[KEY, initial]]);
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}
const blocked = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
  removeItem: () => {
    throw new Error("SecurityError");
  },
};
const saved = (commands: unknown) => memory(JSON.stringify({ version: 1, commands }));

describe("palette history", () => {
  it("puts the most used command first and breaks a tie by the last use", () => {
    const store = memory();
    expect(readPaletteHistory(KNOWN, NOW, store)).toEqual([]);
    for (const id of ["zen", "theme", "zen", "sync"] as const) {
      expect(recordPaletteCommand(id, KNOWN, NOW, store)).toBe(true);
    }
    expect(readPaletteHistory(KNOWN, NOW, store)[0]).toBe("zen");
    recordPaletteCommand("notes", KNOWN, NOW + 1, store);
    expect(readPaletteHistory(KNOWN, NOW + 1, store).slice(0, 2)).toEqual(["zen", "notes"]);
    const tied = saved([
      { id: "sync", score: 1, at: NOW },
      { id: "theme", score: 1, at: NOW + 1 },
    ]);
    // The clock went back: both count as used just now, in the order they were saved.
    expect(readPaletteHistory(KNOWN, NOW, tied)).toEqual(["sync", "theme"]);
  });

  it("lets an old habit fade behind a new one, and forgets it in the end", () => {
    const store = memory();
    for (let i = 0; i < 3; i++) recordPaletteCommand("zen", KNOWN, NOW, store);
    recordPaletteCommand("theme", KNOWN, NOW + 28 * DAY, store);
    expect(readPaletteHistory(KNOWN, NOW + 28 * DAY, store)).toEqual(["theme", "zen"]);
    expect(readPaletteHistory(KNOWN, NOW + 365 * DAY, store)).toEqual([]);
  });

  it("saves the names, scores and times of known commands and nothing else", () => {
    const store = memory();
    recordPaletteCommand("zen", KNOWN, NOW, store);
    recordPaletteCommand("zen", KNOWN, NOW, store);
    expect(JSON.parse(store.items.get(KEY)!)).toEqual({
      version: 1,
      commands: [{ id: "zen", score: 2, at: NOW }],
    });
    expect(recordPaletteCommand("repo:acme/one" as "zen", KNOWN, NOW, store)).toBe(false);
    expect(store.items.get(KEY)).not.toContain("acme");
  });

  it("stays bounded", () => {
    const store = saved([{ id: "zen", score: 1e300, at: NOW }]);
    recordPaletteCommand("zen", KNOWN, NOW, store);
    expect(JSON.parse(store.items.get(KEY)!).commands[0].score).toBe(1000);

    const long = Array.from({ length: 200 }, (_, i) => `c${i}`);
    const many = memory();
    for (const id of long) recordPaletteCommand(id, long, NOW, many);
    expect(readPaletteHistory(long, NOW, many)).toHaveLength(40);
    expect(JSON.parse(many.items.get(KEY)!).commands).toHaveLength(40);
    // Not even parsed.
    const huge = saved([{ id: "zen", score: 1, at: NOW, extra: "x".repeat(20_000) }]);
    expect(readPaletteHistory(KNOWN, NOW, huge)).toEqual([]);
  });

  it.each([
    ["broken JSON", "{"],
    ["null", "null"],
    ["a list", "[]"],
    ["a text", '"zen"'],
    ["no list of commands", '{"commands":{"zen":1}}'],
  ])("reads %s as no history", (_name, text) => {
    expect(readPaletteHistory(KNOWN, NOW, memory(text))).toEqual([]);
  });

  it("drops bad entries one by one", () => {
    const store = saved([
      null,
      7,
      "zen",
      { id: "__proto__", score: 9, at: NOW },
      { id: ["zen"], score: 9, at: NOW },
      { id: "gone", score: 9, at: NOW },
      { id: "zen", score: "9", at: NOW },
      { id: "zen", score: -1, at: NOW },
      { id: "zen", score: 9 },
      { id: "sync", score: 1, at: NOW },
      { id: "sync", score: 99, at: NOW },
      // From a clock that ran ahead: counts as used just now, not as used forever.
      { id: "theme", score: 2, at: NOW + 900 * DAY },
    ]);
    expect(readPaletteHistory(KNOWN, NOW, store)).toEqual(["theme", "sync"]);
    expect(readPaletteHistory(KNOWN, NOW + 100 * DAY, saved([{ id: "sync", score: 1, at: NOW }]))).toEqual([]);
  });

  it("never throws when the browser refuses, and clears", () => {
    expect(readPaletteHistory(KNOWN, NOW, blocked)).toEqual([]);
    expect(recordPaletteCommand("zen", KNOWN, NOW, blocked)).toBe(false);
    expect(clearPaletteHistory(blocked)).toBe(false);
    expect(readPaletteHistory(KNOWN, NOW, null)).toEqual([]);
    expect(recordPaletteCommand("zen", KNOWN, NOW, null)).toBe(false);
    expect(clearPaletteHistory(null)).toBe(false);

    const store = memory();
    recordPaletteCommand("zen", KNOWN, NOW, store);
    expect(clearPaletteHistory(store)).toBe(true);
    expect(store.items.size).toBe(0);
  });
});
