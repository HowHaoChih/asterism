import { PATH_PLACEHOLDER, redactForPublic, type Repo, type SupportedLocale, type TriageBrief } from "@asterism/core";
import { formatStars, languageColor } from "../lib/format";
import { cleanRepoDescription } from "../lib/repoText";

/**
 * The visual share card: one 1200×630 SVG as a plain string, without DOM or dependencies.
 * Text is redacted, measured with cautious glyph widths, wrapped, then escaped, in that order.
 * An SVG shown as an image cannot load web fonts, so the card names system fonts only.
 */

export const SHARE_CARD_WIDTH = 1200;
export const SHARE_CARD_HEIGHT = 630;

export const SHARE_CARD_THEMES = ["observatory", "paper", "constellation"] as const;
export type ShareCardTheme = (typeof SHARE_CARD_THEMES)[number];

export interface ShareCardSvgInput {
  repo: Pick<Repo, "fullName" | "description" | "language" | "stars">;
  brief?: Pick<TriageBrief, "oneLiner" | "whyTrending" | "highlights"> | null;
  starredBy?: ReadonlyArray<{ login: string }>;
  /** Picks the font order: Han characters are drawn differently in each language. */
  locale?: SupportedLocale;
}

export interface ShareCardSvgOptions {
  theme?: ShareCardTheme;
  /** Multiplies the intrinsic size, so that a PNG export is drawn sharp instead of enlarged. */
  scale?: number;
}

/* ------------------------------------------------------------------ *
 * Safe text
 * ------------------------------------------------------------------ */

/** Everything XML 1.0 forbids, C1 controls, and marks that hide or reorder text. */
const FORBIDDEN =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u0084\u0086-\u009f\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\ufffe\uffff]|\p{Surrogate}/gu;

/** Same rules as the public feed exports in core, which keeps its list private. */
const LOCAL_PATHS: readonly RegExp[] = [
  /\bfile:\/\/[^\s"'<>|]+/gi,
  // Windows drives. An account name may contain spaces when a separator follows it.
  /(?<![A-Za-z0-9])[A-Za-z]:[\\/](?!\/)(?:Users[\\/]+[^\\/\n"'<>|]{1,64}(?=[\\/]))?[^\s"'<>|]*/gi,
  /(?<![\\\w])\\\\[\w.$-]+\\[^\s"'<>|]+/g,
  // macOS and Linux homes. The lookbehind keeps the path of a web address.
  /(?<![\w.~:/%-])(?:\/mnt\/[a-z])?\/(?:home|Users)\/[^\s"'<>|]+/g,
  /(?<![\w.~:/%-])\/root\/[^\s"'<>|]+/g,
  /(?<![\w/])~\/\.(?:ssh|aws|gnupg|kube|docker|netrc|npmrc|config)\b[^\s"'<>|]*/g,
];

function redact(text: string): string {
  let out = text;
  for (const path of LOCAL_PATHS) out = out.replace(path, PATH_PLACEHOLDER);
  return redactForPublic(out);
}

/** One line of raw (not yet escaped) text without credentials, local paths or hidden characters. */
export function redactShareText(value: string | null | undefined): string {
  if (typeof value !== "string") return "";
  let text = value.replace(FORBIDDEN, "");
  // Joiners are legitimate in emoji and some scripts, unless they split a token or a path.
  const joined = text.replace(/[\u200c\u200d]/g, "");
  if (joined !== text && redact(joined) !== joined) text = joined;
  return redact(text).replace(/\s+/g, " ").trim();
}

/** Model prose with its `code` and **bold** marks removed; the card has one text style. */
function prose(value: string | null | undefined): string {
  return redactShareText(value)
    .replace(/\*\*(\S(?:[^*]*\S)?)\*\*/g, "$1")
    .replace(/`+([^`]+)`+/g, "$1");
}

const XML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

export function escapeXml(text: string): string {
  return text.replace(FORBIDDEN, "").replace(/[&<>"']/g, (char) => XML_ENTITIES[char]);
}

/* ------------------------------------------------------------------ *
 * Measuring and wrapping
 * ------------------------------------------------------------------ */

const segmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

function graphemes(text: string): string[] {
  return segmenter ? Array.from(segmenter.segment(text), (part) => part.segment) : Array.from(text);
}

/** Han, kana, CJK punctuation and full-width forms: a line may break on either side. */
const IDEOGRAPHIC = /^[\u2e80-\u303f\u3040-\u30ff\u3100-\u312f\u31a0-\u4dbf\u4e00-\u9fff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;
const HANGUL = /^[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/;
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;

/** Width in em. Rounded up from the widest of the named fonts, so lines never outgrow the card. */
function glyphWidth(glyph: string): number {
  if (/^[\u00a9\u00ae\u2122]$/.test(glyph)) return 0.9;
  if (EMOJI.test(glyph)) return 1.4;
  if (IDEOGRAPHIC.test(glyph) || HANGUL.test(glyph)) return 1.02;
  if (/^[ ijlI.,:;'|!`]/.test(glyph)) return 0.32;
  if (/^[frt()[\]{}/\\"*-]/.test(glyph)) return 0.44;
  if (/^[mwMW@%]/.test(glyph)) return 0.98;
  if (/^[A-Z&+=<>~#_$]/.test(glyph)) return 0.74;
  if (/^[\u2014\u2026]/.test(glyph)) return 1.02;
  if (/^[\u0021-\u024f]/.test(glyph)) return 0.6;
  // Other scripts vary a lot; combining marks are part of the grapheme already.
  return 0.8;
}

export function measureText(text: string, fontSize: number): number {
  let em = 0;
  for (const glyph of graphemes(text)) em += glyphWidth(glyph);
  return em * fontSize;
}

function truncate(text: string, fontSize: number, maxWidth: number): string {
  if (measureText(text, fontSize) <= maxWidth) return text;
  return withEllipsis(text, fontSize, maxWidth);
}

function withEllipsis(text: string, fontSize: number, maxWidth: number): string {
  const room = maxWidth - measureText("…", fontSize);
  let width = 0;
  let out = "";
  for (const glyph of graphemes(text)) {
    width += glyphWidth(glyph) * fontSize;
    if (width > room) break;
    out += glyph;
  }
  return `${out.replace(/[\s,.;:、，。；：]+$/u, "")}…`;
}

/** Closing marks never start a line, opening marks never end one. */
const NO_LINE_START = /^[、。，．！？：；）」』】〉》〕｝”’…‥ーぁぃぅぇぉっゃゅょァィゥェォッャュョ,.!?:;)\]}%]/;
const NO_LINE_END = /[（「『【〈《〔｛“‘([{]$/;

/** Pieces a line may break between: words with their trailing space, or single ideographs. */
function breakable(text: string): string[] {
  const pieces: string[] = [];
  let open = false;
  for (const glyph of graphemes(text)) {
    const last = pieces.length - 1;
    const wide = IDEOGRAPHIC.test(glyph);
    const glue =
      last >= 0 &&
      (glyph === " " ||
        (NO_LINE_START.test(glyph) && !pieces[last].endsWith(" ")) ||
        NO_LINE_END.test(pieces[last]) ||
        (open && !wide));
    if (glue) pieces[last] += glyph;
    else pieces.push(glyph);
    // A Latin or Hangul word keeps growing until a space or an ideograph.
    open = glyph !== " " && !wide;
  }
  return pieces;
}

/** Wraps to at most `maxLines` lines that fit `maxWidth`; an ellipsis marks what is left out. */
export function wrapText(
  text: string,
  fontSize: number,
  maxWidth: number,
  maxLines: number,
): string[] {
  const lines: string[] = [];
  let line = "";
  const fits = (value: string) => measureText(value.trimEnd(), fontSize) <= maxWidth;

  for (const piece of breakable(text)) {
    if (fits(line + piece)) {
      line += piece;
    } else {
      if (line.trim()) lines.push(line.trimEnd());
      line = "";
      // A URL or an identifier longer than a line is cut between characters.
      for (const glyph of fits(piece) ? [piece] : graphemes(piece)) {
        if (!fits(line + glyph)) {
          lines.push(line.trimEnd());
          line = "";
        }
        line += glyph;
      }
    }
    if (lines.length > maxLines) break;
  }
  if (line.trim()) lines.push(line.trimEnd());
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = withEllipsis(kept[maxLines - 1], fontSize, maxWidth);
  return kept;
}

/* ------------------------------------------------------------------ *
 * Themes
 * ------------------------------------------------------------------ */

const CJK_FONTS: Record<SupportedLocale, string> = {
  "zh-TW": "'PingFang TC', 'Microsoft JhengHei UI', 'Microsoft JhengHei', 'Noto Sans TC', 'Noto Sans CJK TC'",
  "zh-CN": "'PingFang SC', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Noto Sans SC', 'Noto Sans CJK SC'",
  ja: "'Hiragino Sans', 'Yu Gothic UI', Meiryo, 'Noto Sans JP', 'Noto Sans CJK JP'",
  ko: "'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', 'Noto Sans CJK KR'",
  en: "'PingFang TC', 'Microsoft JhengHei UI', 'Hiragino Sans', 'Malgun Gothic', 'Noto Sans CJK TC'",
};
const LATIN_SANS = "'Segoe UI', 'Helvetica Neue', Helvetica, Arial, 'Liberation Sans'";
const LATIN_SERIF = "Georgia, 'Times New Roman', 'Liberation Serif'";

interface Palette {
  ink: string;
  soft: string;
  accent: string;
  line: string;
  badge: string;
  /** Outline of the language dot: some language colours match a background. */
  dotRing: string;
  serif?: boolean;
  defs: string;
  backdrop: string;
}

/** Four-pointed star, the Asterism mark. */
function star(x: number, y: number, r: number, attributes: string): string {
  const w = Math.round(r * 16) / 100;
  return `<path d="M${x} ${y - r}L${x + w} ${y - w}L${x + r} ${y}L${x + w} ${y + w}L${x} ${y + r}L${x - w} ${y + w}L${x - r} ${y}L${x - w} ${y - w}Z" ${attributes}/>`;
}

const dots = (points: ReadonlyArray<readonly [number, number, number]>, fill: string) =>
  points.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`).join("");

const FILL = `width="${SHARE_CARD_WIDTH}" height="${SHARE_CARD_HEIGHT}"`;

const PALETTES: Record<ShareCardTheme, Palette> = {
  observatory: {
    ink: "#f4f2ec",
    soft: "#b3b0a7",
    accent: "#f5b041",
    line: "#2b2e38",
    badge: "#191c24",
    dotRing: "#6b6f7b",
    defs:
      '<radialGradient id="glow" cx="1096" cy="104" r="520" gradientUnits="userSpaceOnUse">' +
      '<stop offset="0" stop-color="#f5b041" stop-opacity="0.3"/><stop offset="0.3" stop-color="#f5b041" stop-opacity="0.09"/>' +
      '<stop offset="1" stop-color="#f5b041" stop-opacity="0"/></radialGradient>' +
      '<pattern id="grid" width="30" height="30" patternUnits="userSpaceOnUse">' +
      '<circle cx="15" cy="15" r="1" fill="#ffffff" fill-opacity="0.09"/></pattern>',
    backdrop:
      `<rect ${FILL} fill="#0a0b0f"/><rect ${FILL} fill="url(#grid)"/><rect ${FILL} fill="url(#glow)"/>` +
      dots([[930, 45, 1.6], [1005, 165, 1.4], [1155, 210, 1.8], [1170, 45, 1.3], [585, 45, 1.4], [255, 30, 1.2]], "#f7dca8") +
      '<circle cx="1096" cy="104" r="46" fill="none" stroke="#f5b041" stroke-opacity="0.28"/>' +
      star(1096, 104, 32, 'fill="#f5b041"'),
  },
  paper: {
    ink: "#1b1a17",
    soft: "#5d584d",
    accent: "#9a4508",
    line: "#cfc6b4",
    badge: "#ede6d8",
    dotRing: "#8b8372",
    serif: true,
    defs: "",
    backdrop:
      `<rect ${FILL} fill="#f8f4eb"/>` +
      '<rect x="24.5" y="24.5" width="1151" height="581" fill="none" stroke="#cfc6b4"/>' +
      '<rect x="31.5" y="31.5" width="1137" height="567" fill="none" stroke="#e4dccb"/>' +
      star(1096, 104, 28, 'fill="none" stroke="#1b1a17" stroke-width="1.5" stroke-linejoin="round"') +
      star(1096, 104, 9, 'fill="#9a4508"'),
  },
  constellation: {
    ink: "#fffaf0",
    soft: "#d9d3dc",
    accent: "#ffc766",
    line: "#6d6480",
    badge: "#262a55",
    dotRing: "#a9a5c4",
    defs:
      '<linearGradient id="dusk" x1="0" y1="0" x2="1200" y2="630" gradientUnits="userSpaceOnUse">' +
      '<stop offset="0" stop-color="#0d1233"/><stop offset="0.48" stop-color="#23234f"/>' +
      '<stop offset="0.78" stop-color="#573650"/><stop offset="1" stop-color="#93511f"/></linearGradient>',
    backdrop:
      `<rect ${FILL} fill="url(#dusk)"/>` +
      '<g fill="none" stroke="#ffd58a" stroke-opacity="0.15">' +
      [150, 250, 360, 480, 610].map((r) => `<circle cx="1096" cy="104" r="${r}"/>`).join("") +
      "</g>" +
      '<path d="M946 104L1006 38L1096 104L1172 212" fill="none" stroke="#ffd58a" stroke-opacity="0.45"/>' +
      dots([[946, 104, 3.5], [1006, 38, 3], [1172, 212, 4], [746, 32, 2.5]], "#ffd58a") +
      star(1096, 104, 34, 'fill="#ffc766"'),
  },
};

/* ------------------------------------------------------------------ *
 * Layout
 * ------------------------------------------------------------------ */

const LEFT = 72;
const RIGHT = SHARE_CARD_WIDTH - LEFT;
const TEXT_WIDTH = RIGHT - LEFT;
/** The title stops short of the star in the top right corner. */
const TITLE_WIDTH = 850;
const FOOTER_LINE = 526;
const FOOTER_BASELINE = 569;
const BODY_GAP = 32;

interface TextStyle {
  size: number;
  fill: string;
  weight?: number;
  anchor?: "middle" | "end";
  font?: string;
  spacing?: number;
}

function textAttributes({ size, fill, weight = 400, anchor, font, spacing }: TextStyle): string {
  return Object.entries({
    "font-size": size,
    "font-weight": weight,
    fill,
    "text-anchor": anchor,
    "font-family": font,
    "letter-spacing": spacing,
  })
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${name}="${value}"`)
    .join(" ");
}

function textLine(x: number, y: number, content: string, style: TextStyle): string {
  return `<text x="${x}" y="${y}" ${textAttributes(style)}>${escapeXml(content)}</text>`;
}

function starredByLine(logins: readonly string[], fontSize: number, maxWidth: number): string {
  const unique = new Map<string, string>();
  for (const raw of logins) {
    const login = redactShareText(raw).replace(/^@/, "");
    if (login && !unique.has(login.toLowerCase())) unique.set(login.toLowerCase(), login);
  }
  const handles = [...unique.values()].map((login) => `@${login}`);
  if (handles.length === 0) return "";
  for (let shown = Math.min(handles.length, 4); shown > 0; shown--) {
    const rest = handles.length - shown;
    const line = `Starred by ${handles.slice(0, shown).join(", ")}${rest > 0 ? ` +${rest}` : ""}`;
    if (measureText(line, fontSize) <= maxWidth) return line;
  }
  return truncate(`Starred by ${handles[0]}`, fontSize, maxWidth);
}

/** Builds the card. Pure: the same input always gives the same string. */
export function buildShareCardSvg(
  { repo, brief, starredBy = [], locale = "en" }: ShareCardSvgInput,
  { theme = "observatory", scale = 1 }: ShareCardSvgOptions = {},
): string {
  const palette = PALETTES[theme];
  const sans = `${LATIN_SANS}, ${CJK_FONTS[locale]}, sans-serif`;
  const display = palette.serif ? `${LATIN_SERIF}, ${CJK_FONTS[locale]}, serif` : sans;
  const parts: string[] = [];

  // Title: one line while it stays large, otherwise the owner moves to a line of its own.
  const fullName = redactShareText(repo.fullName);
  const slash = fullName.indexOf("/");
  const owner = slash > 0 ? fullName.slice(0, slash).trim() : "";
  const name = fullName.slice(slash + 1).trim();
  const prefix = owner ? `${owner} / ` : "";
  const fitting = (text: string, sizes: readonly number[]) =>
    sizes.find((size) => measureText(text, size) <= TITLE_WIDTH);
  const oneLineSize = fitting(prefix + name, [62, 56, 50, 46]);
  const compact = oneLineSize === undefined;
  let y: number;
  if (oneLineSize) {
    y = 122;
    parts.push(
      `<text x="${LEFT}" y="${y}" ${textAttributes({ size: oneLineSize, weight: 700, fill: palette.ink, font: display })}>` +
        (prefix ? `<tspan ${textAttributes({ size: oneLineSize, fill: palette.soft })}>${escapeXml(prefix)}</tspan>` : "") +
        `${escapeXml(name)}</text>`,
    );
  } else {
    const size = fitting(name, [54, 48, 42, 36]) ?? 36;
    parts.push(
      textLine(LEFT, 90, truncate(`${owner} /`, 28, TITLE_WIDTH), {
        size: 28,
        fill: palette.soft,
        font: display,
      }),
    );
    y = 144;
    parts.push(
      textLine(LEFT, y, truncate(name, size, TITLE_WIDTH), {
        size,
        weight: 700,
        fill: palette.ink,
        font: display,
      }),
    );
  }

  // Badges: stars, then language.
  const badgeTop = y + (compact ? 24 : 32);
  const badgeBase = badgeTop + 27;
  const stars = formatStars(Math.max(0, Math.round(Number(repo.stars) || 0)));
  // A cautious width would leave a gap on the right; the padding covers the difference.
  const pillWidth = (label: string) => Math.ceil(measureText(label, 20) * 0.88) + 58;
  const starsWidth = pillWidth(stars);
  const pill = (x: number, width: number) =>
    `<rect x="${x}" y="${badgeTop}" width="${width}" height="40" rx="20" fill="${palette.badge}" stroke="${palette.line}"/>`;
  parts.push(
    pill(LEFT, starsWidth),
    star(LEFT + 25, badgeTop + 20, 9, `fill="${palette.accent}"`),
    textLine(LEFT + 42, badgeBase, stars, { size: 20, weight: 600, fill: palette.ink }),
  );
  const language = truncate(redactShareText(repo.language), 20, 320);
  if (language) {
    const x = LEFT + starsWidth + 12;
    parts.push(
      pill(x, pillWidth(language)),
      `<circle cx="${x + 24}" cy="${badgeTop + 20}" r="7" fill="${languageColor(language)}" stroke="${palette.dotRing}"/>`,
      textLine(x + 41, badgeBase, language, { size: 20, fill: palette.ink }),
    );
  }

  // The highlight stands on the footer line; the lead is centred in what is left between.
  const description = redactShareText(cleanRepoDescription(repo.description));
  const lead = prose(brief?.oneLiner) || description;
  const why = prose(brief?.whyTrending);
  const point = why || prose(brief?.highlights?.[0]);
  let bodyBottom = FOOTER_LINE - BODY_GAP;
  if (point && point !== lead) {
    const lines = wrapText(point, 23, TEXT_WIDTH - 28, 2);
    const height = 34 + lines.length * 33;
    const top = bodyBottom - height;
    parts.push(
      `<rect x="${LEFT}" y="${top}" width="3" height="${height}" rx="1.5" fill="${palette.accent}"/>`,
      textLine(LEFT + 28, top + 17, why ? "Why It's Trending" : "Highlight", {
        size: 18,
        weight: 700,
        fill: palette.accent,
        spacing: 0.3,
      }),
      ...lines.map((line, i) =>
        textLine(LEFT + 28, top + 34 + i * 33 + 24, line, { size: 23, fill: palette.soft }),
      ),
    );
    bodyBottom = top - BODY_GAP;
  }
  if (lead) {
    const top = badgeTop + 40 + BODY_GAP - 4;
    const room = bodyBottom - top;
    // Larger type for a short lead; the smallest size always has room for three lines.
    const [size, lineHeight, maxLines] = (
      [
        [44, 58, 2],
        [38, 51, 2],
        [32, 43, 3],
      ] as const
    ).find(
      ([s, h, n]) =>
        !compact && n * h <= room && wrapText(lead, s, TEXT_WIDTH, n + 1).length <= n,
    ) ?? [compact ? 28 : 32, compact ? 38 : 43, 3];
    const lines = wrapText(lead, size, TEXT_WIDTH, maxLines);
    const offset = Math.max(0, (room - lines.length * lineHeight) / 2);
    lines.forEach((line, i) => {
      const baseline = Math.round(top + offset + i * lineHeight + lineHeight * 0.75);
      parts.push(
        textLine(LEFT, baseline, line, { size, fill: palette.ink, font: display }),
      );
    });
  }

  // Footer.
  const source =
    starredByLine(starredBy.map((person) => person.login), 21, 740) ||
    truncate(`github.com/${fullName}`, 21, 740);
  parts.push(
    `<path d="M${LEFT} ${FOOTER_LINE}.5H${RIGHT}" stroke="${palette.line}"/>`,
    textLine(LEFT, FOOTER_BASELINE, source, { size: 21, weight: 600, fill: palette.ink }),
    textLine(RIGHT, FOOTER_BASELINE, "Curated with Asterism", {
      size: 19,
      fill: palette.soft,
      anchor: "end",
    }),
  );

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xml:lang="${locale}" width="${SHARE_CARD_WIDTH * scale}" height="${SHARE_CARD_HEIGHT * scale}" ` +
    `viewBox="0 0 ${SHARE_CARD_WIDTH} ${SHARE_CARD_HEIGHT}" role="img" font-family="${sans}">` +
    `<title>${escapeXml(fullName)}</title>` +
    (palette.defs ? `<defs>${palette.defs}</defs>` : "") +
    palette.backdrop +
    parts.join("") +
    "</svg>"
  );
}

/** `asterism-owner-repo-theme.svg`, limited to characters every file system accepts. */
export function shareCardFilename(
  repoFullName: string,
  theme: ShareCardTheme,
  extension: "svg" | "png",
): string {
  const slug = redactShareText(repoFullName)
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 120);
  return `asterism-${slug || "repo"}-${theme}.${extension}`;
}
