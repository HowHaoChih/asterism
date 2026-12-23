import { memo, useMemo } from "react";
import { buildMiniConstellation, MINI_SIZE } from "./packConstellation";

/**
 * The star sign of one Starter Pack. Its lines brighten while the surrounding
 * `.card-interactive` is hovered, and stay lit once the pack is applied.
 */
export const MiniConstellation = memo(function MiniConstellation({
  seed,
  lit = false,
}: {
  seed: string;
  lit?: boolean;
}) {
  const { stars, lines } = useMemo(() => buildMiniConstellation(seed), [seed]);
  const [lead, ...others] = stars;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={MINI_SIZE}
      height={MINI_SIZE}
      viewBox={`0 0 ${MINI_SIZE} ${MINI_SIZE}`}
      className="mc-root shrink-0"
      data-constellation={seed}
      data-lit={lit ? "" : undefined}
    >
      <g className="mc-lines" stroke="var(--ink-secondary)" strokeWidth={1} strokeLinecap="round">
        {lines.map(([a, b]) => (
          <line key={`${a}-${b}`} x1={stars[a].x} y1={stars[a].y} x2={stars[b].x} y2={stars[b].y} />
        ))}
      </g>
      {others.map((star) => (
        <circle
          key={`${star.x}-${star.y}`}
          cx={star.x}
          cy={star.y}
          r={star.r}
          fill={lit ? "var(--ink)" : "var(--ink-muted)"}
        />
      ))}
      <circle cx={lead.x} cy={lead.y} r={7} fill="var(--starlight-soft)" />
      <circle data-star="amber" cx={lead.x} cy={lead.y} r={lead.r} fill="var(--starlight)" />
    </svg>
  );
});
