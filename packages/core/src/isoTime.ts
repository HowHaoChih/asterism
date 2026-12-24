/**
 * Fast paths for the ISO 8601 dates that fill a library. Internal: not exported from the package.
 *
 * An engine reads and writes several dates for each of thousands of projects, and the built-in
 * `toISOString` and a regular expression with a dozen groups are what such a pass spends most of its
 * time on. The functions here give exactly the results of the slower ones and leave every unusual
 * value to them.
 */
const DAY_MS = 86_400_000;
/** 9999-12-31, the last day whose year has four digits. */
const LAST_DAY = 2_932_896;

const TWO_DIGITS: readonly string[] = Array.from({ length: 100 }, (_, value) => String(value).padStart(2, "0"));

/** `new Date(day * 86_400_000).toISOString().slice(0, 10)` for a day counted from 1970-01-01. */
export function isoDay(day: number): string {
  if (!(Number.isInteger(day) && day >= 0 && day <= LAST_DAY)) {
    return new Date(day * DAY_MS).toISOString().slice(0, 10);
  }
  // Counted from 0000-03-01, every leap day is the last day of its year. An era has 400 years.
  const shifted = day + 719_468;
  const dayOfEra = shifted % 146_097;
  const yearOfEra = Math.floor(
    (dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36_524) - Math.floor(dayOfEra / 146_096)) / 365,
  );
  const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const monthFromMarch = Math.floor((5 * dayOfYear + 2) / 153);
  const dayOfMonth = dayOfYear - Math.floor((153 * monthFromMarch + 2) / 5) + 1;
  const month = monthFromMarch < 10 ? monthFromMarch + 3 : monthFromMarch - 9;
  const year = yearOfEra + Math.floor(shifted / 146_097) * 400 + (month <= 2 ? 1 : 0);
  return `${year}-${TWO_DIGITS[month]}-${TWO_DIGITS[dayOfMonth]}`;
}

/** `new Date(ms).toISOString()`, which also throws for a moment that is no valid date. */
export function isoInstant(ms: number): string {
  if (!(Number.isInteger(ms) && ms >= 0 && ms < (LAST_DAY + 1) * DAY_MS)) return new Date(ms).toISOString();
  const day = Math.floor(ms / DAY_MS);
  const time = ms - day * DAY_MS;
  const seconds = Math.floor(time / 1000);
  const minutes = Math.floor(seconds / 60);
  const fraction = time % 1000;
  return `${isoDay(day)}T${TWO_DIGITS[Math.floor(minutes / 60)]}:${TWO_DIGITS[minutes % 60]}:${
    TWO_DIGITS[seconds % 60]
  }.${Math.floor(fraction / 100)}${TWO_DIGITS[fraction % 100]}Z`;
}

/** Two digits as a number, or NaN, which fails every comparison below. */
function twoDigits(text: string, at: number): number {
  const tens = text.charCodeAt(at) - 48;
  const ones = text.charCodeAt(at + 1) - 48;
  return tens >= 0 && tens <= 9 && ones >= 0 && ones <= 9 ? tens * 10 + ones : NaN;
}

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** Days of a common year before each month. */
const DAYS_BEFORE = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

/**
 * Milliseconds of `YYYY-MM-DD`, `YYYY-MM-DDTHH:MM:SSZ` or `YYYY-MM-DDTHH:MM:SS.mmmZ`, the forms GitHub
 * and `toISOString` write. Null means "not one of these", not "no date": the caller then has to
 * use its complete rules, which may know more forms or refuse the value.
 */
export function parseUtcInstant(text: string): number | null {
  const { length } = text;
  if (length !== 20 && length !== 24 && length !== 10) return null;
  const year = twoDigits(text, 0) * 100 + twoDigits(text, 2);
  const month = twoDigits(text, 5);
  const day = twoDigits(text, 8);
  // `Date.UTC` and others read a year before 100 in their own way.
  if (!(year >= 1000 && month >= 1 && month <= 12 && day >= 1)) return null;
  if (text[4] !== "-" || text[7] !== "-") return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  if (day > MONTH_DAYS[month - 1]! + (leap && month === 2 ? 1 : 0)) return null;

  const before = year - 1;
  const days =
    before * 365 +
    Math.floor(before / 4) -
    Math.floor(before / 100) +
    Math.floor(before / 400) +
    DAYS_BEFORE[month - 1]! +
    (leap && month > 2 ? 1 : 0) +
    day -
    719_163;
  if (length === 10) return days * DAY_MS;

  const hour = twoDigits(text, 11);
  const minute = twoDigits(text, 14);
  const second = twoDigits(text, 17);
  if (!(hour <= 23 && minute <= 59 && second <= 59)) return null;
  if (text[10] !== "T" || text[13] !== ":" || text[16] !== ":" || text[length - 1] !== "Z") return null;
  let fraction = 0;
  if (length === 24) {
    const tenths = text.charCodeAt(20) - 48;
    fraction = tenths >= 0 && tenths <= 9 ? tenths * 100 + twoDigits(text, 21) : NaN;
    if (text[19] !== "." || Number.isNaN(fraction)) return null;
  }
  return days * DAY_MS + ((hour * 60 + minute) * 60 + second) * 1000 + fraction;
}
