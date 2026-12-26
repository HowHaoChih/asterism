import type { ReactNode } from "react";

/**
 * One line-drawn instrument or star path per empty state. Each mark is a single 96x96 SVG with
 * `currentColor` strokes, so it follows the surrounding text colour in both themes. The one
 * accent star uses `--starlight`, the same amber as the star charts.
 */
export type CelestialMarkName = "telescope" | "constellation" | "archive" | "signal";

const STROKE = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.25,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

function TelescopeMark() {
  return (
    <>
      <path {...STROKE} d="M20 62 L46 40 L58 52 L32 74 Z" />
      <path {...STROKE} d="M46 40 L70 18 M58 52 L80 36" />
      <path {...STROKE} d="M26 80 L38 62 M70 78 L58 66" />
      <circle {...STROKE} cx={76} cy={20} r={2.5} />
      <circle data-star="amber" cx={76} cy={20} r={1} fill="var(--starlight)" stroke="none" />
    </>
  );
}

function ConstellationMark() {
  return (
    <>
      <path {...STROKE} d="M18 34 L38 22 L54 40 L76 28 M54 40 L62 66 L84 74" strokeDasharray="2 3" />
      <circle {...STROKE} cx={18} cy={34} r={2.5} />
      <circle {...STROKE} cx={38} cy={22} r={2.5} />
      <circle {...STROKE} cx={76} cy={28} r={2.5} />
      <circle {...STROKE} cx={62} cy={66} r={2.5} />
      <circle {...STROKE} cx={84} cy={74} r={2.5} />
      <circle data-star="amber" cx={54} cy={40} r={3.5} fill="var(--starlight)" stroke="none" />
    </>
  );
}

function ArchiveMark() {
  return (
    <>
      <rect {...STROKE} x={18} y={28} width={60} height={14} rx={2} />
      <path {...STROKE} d="M24 42 V72 H72 V42" />
      <path {...STROKE} d="M40 52 H56" />
      <path {...STROKE} d="M30 20 H66" strokeDasharray="2 3" />
    </>
  );
}

function SignalMark() {
  return (
    <>
      <path {...STROKE} d="M28 66 A24 24 0 0 1 68 66" />
      <path {...STROKE} d="M18 66 A34 34 0 0 1 78 66" strokeDasharray="2 3" />
      <path {...STROKE} d="M8 66 A44 44 0 0 1 88 66" />
      <path {...STROKE} d="M16 78 H80" />
      <circle data-star="amber" cx={48} cy={66} r={3.5} fill="var(--starlight)" stroke="none" />
    </>
  );
}

const MARKS: Record<CelestialMarkName, () => ReactNode> = {
  telescope: TelescopeMark,
  constellation: ConstellationMark,
  archive: ArchiveMark,
  signal: SignalMark,
};

export interface CelestialEmptyStateProps {
  mark: CelestialMarkName;
  title: string;
  description?: string;
  /** One primary way out. Pass a single element, usually a button. */
  action?: ReactNode;
  /** Render the title as a heading when the surrounding page has none. */
  titleAs?: "p" | "h2";
  className?: string;
  "data-testid"?: string;
}

/**
 * Quiet, line-drawn empty state. It keeps the caller's test ids, roles and copy, and it adds
 * no motion of its own: the entrance is a short opacity fade that reduced-motion users skip.
 */
export function CelestialEmptyState({
  mark,
  title,
  description,
  action,
  titleAs = "p",
  className = "",
  "data-testid": testId,
}: CelestialEmptyStateProps) {
  const Mark = MARKS[mark];
  const Heading = titleAs;
  return (
    <div
      className={`celestial-empty ${className}`.trim()}
      data-mark={mark}
      data-testid={testId}
    >
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 96 96"
        width={48}
        height={48}
        className="celestial-empty__mark"
      >
        <Mark />
      </svg>
      <Heading className="celestial-empty__title">{title}</Heading>
      {description && <p className="celestial-empty__body">{description}</p>}
      {action && <div className="celestial-empty__action">{action}</div>}
    </div>
  );
}
