import type { RepoUsageStatus } from "@asterism/core";

/** Thirds of the orbit completed: a repository travels from the inbox to reference. */
const STAGE_PROGRESS: Record<RepoUsageStatus, number> = {
  inbox: 0,
  "want-to-try": 1,
  using: 2,
  reference: 3,
};

/** 14px progress orbit of a usage stage: empty, one third, two thirds, full. */
export function StageRing({ stage }: { stage: RepoUsageStatus }) {
  const progress = STAGE_PROGRESS[stage];
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-stage-progress={progress}
      width={14}
      height={14}
      viewBox="0 0 14 14"
      fill="none"
      strokeWidth={1.5}
      className="block shrink-0"
    >
      <circle cx={7} cy={7} r={5.5} stroke="var(--border-strong)" />
      {progress > 0 && (
        <circle
          cx={7}
          cy={7}
          r={5.5}
          stroke="var(--ink-secondary)"
          pathLength={3}
          strokeDasharray={`${progress} 3`}
          transform="rotate(-90 7 7)"
        />
      )}
    </svg>
  );
}
