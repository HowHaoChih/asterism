/** The fast date functions have to agree with the built-in ones on every value, however odd. */
import { describe, expect, it } from "vitest";
import { isoDay, isoInstant, parseUtcInstant } from "../src/isoTime.ts";

const DAY = 86_400_000;
const nativeDay = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);

describe("writing dates", () => {
  it("writes every day of four centuries like toISOString", () => {
    const wrong: number[] = [];
    // 1970 to 2370 has every kind of century and leap year; the last days have the largest year.
    for (let day = 0; day < 146_100; day += 1) if (isoDay(day) !== nativeDay(day)) wrong.push(day);
    for (let day = 2_932_800; day <= 2_932_900; day += 1) if (isoDay(day) !== nativeDay(day)) wrong.push(day);
    expect(wrong).toEqual([]);
  });

  it.each([0, -0, 1, 999, 1000, 59_999, 86_399_999, DAY, 951_782_400_000, 1_798_113_845_007, 253_402_300_799_999])(
    "writes the moment %d like toISOString",
    (ms) => expect(isoInstant(ms)).toBe(new Date(ms).toISOString()),
  );

  it("leaves unusual moments to the built-in function", () => {
    for (const ms of [-1, -0.5, 0.5, 1.7e12 + 0.9, -62_198_755_200_000, 253_402_300_800_000, 8.64e15, -8.64e15]) {
      expect(isoInstant(ms)).toBe(new Date(ms).toISOString());
    }
    for (const day of [-1, -719_529, 2_932_897, 100_000_000]) expect(isoDay(day)).toBe(nativeDay(day));
    for (const invalid of [NaN, Infinity, -Infinity, 8.64e15 + 1]) {
      expect(() => isoInstant(invalid)).toThrow(RangeError);
      expect(() => isoDay(invalid)).toThrow(RangeError);
    }
  });
});

describe("reading dates", () => {
  it("reads the three common forms like Date.parse", () => {
    for (let i = 0; i < 20_000; i += 1) {
      // A step that is no multiple of a day, an hour or a second, from the year 1000 on.
      const iso = new Date(-30_610_224_000_000 + i * 14_193_123_457).toISOString();
      for (const text of [iso, `${iso.slice(0, 19)}Z`, iso.slice(0, 10)]) {
        if (parseUtcInstant(text) !== Date.parse(text)) expect([text, parseUtcInstant(text)]).toEqual([text, Date.parse(text)]);
      }
    }
  });

  it("knows how many days each month has", () => {
    for (const year of [1900, 2000, 2023, 2024, 2100]) {
      for (let month = 1; month <= 12; month += 1) {
        const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
        const text = (day: number) => `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        expect(parseUtcInstant(text(days))).toBe(Date.UTC(year, month - 1, days));
        expect(parseUtcInstant(text(days + 1))).toBeNull();
        expect(parseUtcInstant(text(0))).toBeNull();
      }
    }
  });

  it.each([
    "",
    "2026-12",
    "0999-12-31",
    "2026-00-10",
    "2026-13-10",
    "2026/12/24",
    "2026-12-24T10:00Z",
    "2026-12-24T10:00:00",
    "2026-12-24t10:00:00Z",
    "2026-12-24T10:00:00z",
    "2026-12-24 10:00:00Z",
    "2026-12-24T24:00:00Z",
    "2026-12-24T23:60:00Z",
    "2026-12-24T23:59:60Z",
    "2026-12-24T10:00:00+0",
    "2026-12-24T10:00:00.12Z",
    "2026-12-24T10:00:00.1x3Z",
    "2026-12-24T10:00:00,123Z",
    "2026-12-24T10.00:00.123Z",
    "２026-12-24",
    " 2026-12-2",
    "+2026-12-2",
  ])("leaves %j to the complete rules of the caller", (text) => expect(parseUtcInstant(text)).toBeNull());
});
