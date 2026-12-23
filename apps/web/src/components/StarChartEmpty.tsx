import type { ReactNode } from "react";

export type StarChartEmptyVariant = "radar" | "clusters" | "triage-complete";

export interface StarChartEmptyStat {
  label: string;
  value: number | string;
}

export interface StarChartEmptyProps {
  variant: StarChartEmptyVariant;
  title: string;
  description: string;
  /** The button needs both `actionLabel` and `onAction`. */
  actionLabel?: string;
  onAction?: () => void;
  /** Short tallies under the copy, such as saved and skipped after a triage session. */
  stats?: readonly StarChartEmptyStat[];
  className?: string;
}

type Star = readonly [x: number, y: number, r: number];

function Stars({ stars, fill }: { stars: readonly Star[]; fill: string }) {
  return stars.map(([cx, cy, r]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} fill={fill} />);
}

/** The one amber star of each chart, on a soft halo. */
function AmberStar({ cx, cy }: { cx: number; cy: number }) {
  return (
    <>
      <circle cx={cx} cy={cy} r={9} fill="var(--starlight-soft)" />
      <circle data-star="amber" cx={cx} cy={cy} r={3.5} fill="var(--starlight)" />
    </>
  );
}

const ORBIT = { fill: "none", stroke: "var(--border-strong)", strokeWidth: 1 } as const;
const DASH = "2 4";

/** Range arcs over a horizon with bearing ticks, and one sweep line that has found a star. */
function RadarChart() {
  const bearings = [0, 30, 60, 90, 120, 150, 180];
  const at = (degrees: number, radius: number) => {
    const angle = (degrees * Math.PI) / 180;
    return [100 + radius * Math.cos(angle), 106 - radius * Math.sin(angle)].map((n) =>
      Number(n.toFixed(2)),
    );
  };
  const [sweepX, sweepY] = at(52, 92);
  const [starX, starY] = at(52, 64);
  return (
    <>
      <path d="M64 106a36 36 0 0 1 72 0" {...ORBIT} />
      <path d="M36 106a64 64 0 0 1 128 0" {...ORBIT} strokeDasharray={DASH} />
      <path d="M8 106a92 92 0 0 1 184 0" {...ORBIT} />
      <path d="M4 106H196" {...ORBIT} />
      {bearings.map((degrees) => {
        const [x1, y1] = at(degrees, 88);
        const [x2, y2] = at(degrees, 92);
        return <line key={degrees} x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--ink-faint)" />;
      })}
      <line x1={100} y1={106} x2={sweepX} y2={sweepY} stroke="var(--ink-muted)" strokeWidth={0.75} />
      <circle cx={100} cy={106} r={2.5} fill="var(--ink-muted)" />
      <Stars stars={[[58, 57, 1.75], [84, 32, 1.5], [122, 78, 1.75], [160, 84, 1.5]]} fill="var(--ink-faint)" />
      <AmberStar cx={starX} cy={starY} />
    </>
  );
}

/** Two small constellations on their own orbits, with nothing joining them yet. */
function ClustersChart() {
  return (
    <>
      <ellipse cx={56} cy={66} rx={44} ry={34} {...ORBIT} strokeDasharray={DASH} />
      <ellipse cx={146} cy={54} rx={44} ry={34} {...ORBIT} strokeDasharray={DASH} />
      <path d="M34 58L56 72L74 48" {...ORBIT} />
      <path d="M128 66L148 42L168 62" {...ORBIT} />
      <Stars stars={[[34, 58, 2.5], [74, 48, 2], [50, 90, 1.5]]} fill="var(--ink-faint)" />
      <Stars stars={[[128, 66, 2], [148, 42, 3], [168, 62, 2.5], [140, 78, 1.5]]} fill="var(--ink-faint)" />
      <AmberStar cx={56} cy={72} />
    </>
  );
}

/** One finished constellation: every star lit and joined along its orbit. */
function TriageCompleteChart() {
  const stars: readonly Star[] = [
    [26, 78, 2.5],
    [54, 48, 3],
    [82, 62, 2.5],
    [140, 54, 3],
    [172, 30, 2.5],
    [150, 88, 2],
  ];
  return (
    <>
      <ellipse cx={100} cy={60} rx={92} ry={48} {...ORBIT} strokeDasharray={DASH} />
      <ellipse cx={100} cy={60} rx={56} ry={28} {...ORBIT} strokeDasharray={DASH} />
      <path d="M26 78L54 48L82 62L108 34L140 54L172 30M140 54L150 88" {...ORBIT} />
      {stars.map(([cx, cy, r]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r + 4} fill="var(--accent-soft)" />
      ))}
      <Stars stars={stars} fill="var(--ink-secondary)" />
      <AmberStar cx={108} cy={34} />
    </>
  );
}

const CHARTS: Record<StarChartEmptyVariant, () => ReactNode> = {
  radar: RadarChart,
  clusters: ClustersChart,
  "triage-complete": TriageCompleteChart,
};

/** Empty state with a small, still star chart. Copy arrives translated from the caller. */
export function StarChartEmpty({
  variant,
  title,
  description,
  actionLabel,
  onAction,
  stats,
  className = "",
}: StarChartEmptyProps) {
  const Chart = CHARTS[variant];
  return (
    <div className={`mx-auto flex max-w-[360px] flex-col items-center py-12 text-center ${className}`}>
      <svg
        aria-hidden="true"
        focusable="false"
        data-star-chart={variant}
        width={200}
        height={120}
        viewBox="0 0 200 120"
        className="block max-w-full"
      >
        <Chart />
      </svg>
      <p className="m-0 mt-5 text-[15px] leading-[1.4] font-semibold tracking-[-0.012em] text-balance text-[var(--ink)]">
        {title}
      </p>
      <p className="m-0 mt-1.5 text-[13px] leading-[1.6] text-pretty text-[var(--ink-muted)]">
        {description}
      </p>
      {stats && stats.length > 0 && (
        <dl className="m-0 mt-4 flex flex-wrap items-baseline justify-center gap-x-5 gap-y-1.5">
          {stats.map(({ label, value }) => (
            <div key={label} className="flex items-baseline gap-1.5">
              <dt className="text-[12px] text-[var(--ink-muted)]">{label}</dt>
              <dd className="tabular m-0 text-[13px] font-semibold text-[var(--ink)]">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {actionLabel && onAction && (
        <button type="button" className="btn-secondary mt-5" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}
