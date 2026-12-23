import { useState, type CSSProperties } from "react";

/**
 * GitHub's public avatar link. It redirects to the image CDN and does not touch the
 * REST API, so it costs no API quota and needs no token.
 */
export function getGithubAvatarUrl(login: string, size: number): string {
  return `https://github.com/${encodeURIComponent(login)}.png?size=${Math.max(64, size * 2)}`;
}

const TONE_COUNT = 6;

/** 1-based index of the `--avatar-N-*` token pair; stable for a login, whatever its case. */
export function avatarTone(login: string): number {
  let hash = 0;
  for (const char of login.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return (hash % TONE_COUNT) + 1;
}

/** Best source first. Stored URLs can come from an imported file, so only https is used. */
function avatarSources(login: string, avatarUrl: string | undefined, size: number): string[] {
  const sources: string[] = [];
  if (avatarUrl && /^https:\/\//i.test(avatarUrl)) sources.push(avatarUrl);
  if (login) sources.push(getGithubAvatarUrl(login, size));
  return sources;
}

export interface UserAvatarProps {
  login: string;
  /** Known avatar address; the public GitHub link is used without it or when it fails. */
  avatarUrl?: string;
  /** Diameter in px. */
  size?: number;
  className?: string;
  style?: CSSProperties;
}

/**
 * Round GitHub avatar over a tinted monogram. The monogram shows while the picture
 * loads and stays when it cannot (offline, 404). Decorative: put the login next to it.
 */
export function UserAvatar({ login, avatarUrl, size = 24, className = "", style }: UserAvatarProps) {
  const name = login.trim().replace(/^@/, "");
  const sources = avatarSources(name, avatarUrl, size);
  // Keyed by address, so a row reused for another person starts over by itself.
  const [failed, setFailed] = useState<readonly string[]>([]);
  const [loaded, setLoaded] = useState<string | null>(null);
  const src = sources.find((source) => !failed.includes(source));
  const tone = avatarTone(name);

  return (
    <span
      aria-hidden="true"
      data-avatar={name}
      // Drawn by CSS: as text it would count as part of the visible label of the button around it.
      data-initial={(Array.from(name)[0] ?? "?").toUpperCase()}
      className={`avatar ${className}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(9, Math.round(size * 0.44)),
        backgroundColor: `var(--avatar-${tone}-bg)`,
        color: `var(--avatar-${tone}-ink)`,
        ...style,
      }}
    >
      {src && (
        <img
          key={src}
          // Set before `src`, otherwise the browser has already started the request.
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          src={src}
          alt=""
          width={size}
          height={size}
          draggable={false}
          className="avatar-image"
          data-loaded={loaded === src}
          onLoad={() => setLoaded(src)}
          onError={() => setFailed((prev) => [...prev, src])}
        />
      )}
    </span>
  );
}

export interface AvatarStackProps {
  items: Array<{ login: string; avatarUrl?: string }>;
  /** Faces shown before the rest collapse into `+N`. */
  max?: number;
  /** Diameter in px. */
  size?: number;
  className?: string;
  /** Off where something better than a native tooltip names the people. */
  tooltip?: boolean;
}

/**
 * Overlapping avatars, announced as one image that names everybody, hidden people included.
 * Earlier faces lie on top, and the overlap stays clear of the next monogram.
 * The cut-out ring is `--surface`; set `--avatar-cut` when the stack sits on another colour.
 */
export function AvatarStack({
  items,
  max = 3,
  size = 20,
  className = "",
  tooltip = true,
}: AvatarStackProps) {
  if (items.length === 0) return null;
  const shown = items.slice(0, Math.max(1, max));
  const rest = items.length - shown.length;
  const names = items.map((item) => `@${item.login}`).join(", ");
  const ring = "ring-[1.5px] ring-[var(--avatar-cut,var(--surface))]";

  return (
    <span
      role="img"
      aria-label={names}
      title={tooltip ? names : undefined}
      className={`isolate inline-flex shrink-0 items-center -space-x-1 ${className}`}
    >
      {shown.map((item, i) => (
        <UserAvatar
          key={item.login}
          login={item.login}
          avatarUrl={item.avatarUrl}
          size={size}
          className={ring}
          style={{ zIndex: shown.length - i }}
        />
      ))}
      {rest > 0 && (
        <span
          aria-hidden="true"
          data-avatar-rest={items[shown.length].login}
          className={`avatar tabular ${ring}`}
          style={{
            minWidth: size,
            height: size,
            // The face before it covers the first few pixels.
            padding: "0 4px 0 8px",
            fontSize: Math.max(9, Math.round(size * 0.46)),
            backgroundColor: "var(--surface-subtle)",
            color: "var(--ink-secondary)",
          }}
        >
          +{rest}
        </span>
      )}
    </span>
  );
}
