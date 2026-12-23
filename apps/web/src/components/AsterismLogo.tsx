interface AsterismLogoProps {
  /** Rendered width and height in px. Drawn on a 24px grid, legible down to 16px. */
  size?: number;
  className?: string;
  /** Accessible name. Omit when the wordmark sits next to the mark. */
  title?: string;
}

/**
 * Asterism brand mark: the typographic asterism (⁂) charted as a constellation,
 * three stars joined by tracks that stop short of each node, as on a star chart.
 * Tracks and base stars follow `currentColor`; the lead star is `--starlight`.
 */
export function AsterismLogo({ size = 24, className, title }: AsterismLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      style={{ flexShrink: 0 }}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <path
        d="M9.6 11 6 17M14.4 11 18 17M8 19.4H16"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        opacity="0.5"
      />
      <path
        d="M12 1Q13.21 5.29 17.5 6.5Q13.21 7.71 12 12Q10.79 7.71 6.5 6.5Q10.79 5.29 12 1Z"
        fill="var(--starlight)"
      />
      <circle cx="4.6" cy="19.4" r="2" fill="currentColor" />
      <circle cx="19.4" cy="19.4" r="2" fill="currentColor" />
    </svg>
  );
}
