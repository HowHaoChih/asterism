import { useId } from "react";

export const WEIGHT_STEPS = [0.5, 1, 1.5, 2] as const;

/** Four ticks from 0.5× to 2×, filled up to the current weight. One click sets a new one. */
export function WeightTicks({
  label,
  weight,
  onChange,
}: {
  label: string;
  weight: number;
  onChange: (weight: number) => void;
}) {
  const name = useId();
  // Starter Packs assign weights such as 1.3 that sit between two ticks.
  const between = !WEIGHT_STEPS.some((step) => step === weight);
  return (
    <span role="radiogroup" aria-label={between ? `${label}: ${weight}×` : label} className="rt-weight">
      {between && (
        <span className="tabular mr-1 text-[12px] text-[var(--ink-secondary)]">{weight}</span>
      )}
      {WEIGHT_STEPS.map((step) => (
        <label
          key={step}
          className="rt-tick"
          title={`${step}×`}
          data-filled={step <= weight ? "" : undefined}
        >
          <input
            type="radio"
            name={name}
            value={step}
            checked={step === weight}
            onChange={() => onChange(step)}
            aria-label={`${step}×`}
          />
          <span />
        </label>
      ))}
    </span>
  );
}
