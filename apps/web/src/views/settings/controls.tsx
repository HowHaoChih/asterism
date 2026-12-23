import type { ReactNode, SelectHTMLAttributes, InputHTMLAttributes } from "react";
import { CaretUpDown } from "@phosphor-icons/react";

/** Native select with one shared caret and padding recipe. `className` sizes the control. */
export function SelectField({
  className = "h-8 py-0",
  wrapperClassName = "w-full",
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { wrapperClassName?: string }) {
  return (
    <span className={`relative inline-flex ${wrapperClassName}`}>
      <select {...props} className={`field-input cursor-pointer appearance-none pr-7 ${className}`}>
        {children}
      </select>
      <CaretUpDown
        size={12}
        aria-hidden
        className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
        style={{ color: "var(--ink-muted)" }}
      />
    </span>
  );
}

/** A native checkbox drawn as a 32×18 switch; keyboard and semantics stay native. */
export function Switch(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "className">) {
  return (
    <span className="relative inline-flex h-[18px] w-8 shrink-0">
      <input
        {...props}
        type="checkbox"
        className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0"
      />
      <span
        aria-hidden
        className="absolute inset-0 rounded-full bg-[var(--border-strong)] transition-colors duration-150 peer-checked:bg-[var(--accent)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--accent)]"
      />
      <span
        aria-hidden
        className="absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-full bg-[var(--surface)] shadow-[var(--shadow-control)] transition-transform duration-150 peer-checked:translate-x-3.5 motion-reduce:transition-none"
      />
    </span>
  );
}

/** Grouped preference card: the title sits outside, rows are hairline-divided inside. */
export function SettingsGroup({
  title,
  desc,
  aside,
  tone,
  children,
}: {
  title?: string;
  desc?: string;
  aside?: ReactNode;
  /** `danger` marks destructive actions with a tinted heading and frame. */
  tone?: "danger";
  children: ReactNode;
}) {
  return (
    <section>
      {title && (
        <div className="mb-2">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h2
              className="settings-title"
              style={tone ? { color: "var(--status-danger)" } : undefined}
            >
              {title}
            </h2>
            {aside && (
              <div
                className="inline-flex items-center gap-2 text-[12px]"
                style={{ color: "var(--ink-muted)" }}
              >
                {aside}
              </div>
            )}
          </div>
          {desc && (
            <p className="m-0 mt-0.5 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
              {desc}
            </p>
          )}
        </div>
      )}
      <div
        className={`card-surface divide-y divide-[var(--divider)] overflow-hidden ${
          tone ? "border border-[color-mix(in_srgb,var(--status-danger)_35%,transparent)]" : ""
        }`}
      >
        {children}
      </div>
    </section>
  );
}

export const SETTINGS_ROW_CLASS =
  "grid min-h-[52px] gap-x-6 gap-y-2 px-4 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(200px,44%)] sm:items-center";

/** The control takes only the width it needs, e.g. one or two buttons. */
const FIT_ROW_CLASS =
  "grid min-h-[52px] gap-x-6 gap-y-2 px-4 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center";

/** A row whose control is only a switch: the text keeps the rest of the width at every size. */
const SWITCH_ROW_CLASS =
  "grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 px-4 py-2.5";

const ROW_CLASSES = {
  field: SETTINGS_ROW_CLASS,
  fit: FIT_ROW_CLASS,
  switch: SWITCH_ROW_CLASS,
};

/** Standard 52px row: label and hint on the left, a right-aligned control on the right. */
export function SettingsRow({
  label,
  htmlFor,
  desc,
  descId,
  children,
  testId,
  control = "field",
}: {
  label: ReactNode;
  htmlFor?: string;
  desc?: ReactNode;
  descId?: string;
  children?: ReactNode;
  testId?: string;
  control?: keyof typeof ROW_CLASSES;
}) {
  return (
    <div className={ROW_CLASSES[control]} data-testid={testId}>
      <div className="min-w-0">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="text-[13px] font-medium">
            {label}
          </label>
        ) : (
          <span className="text-[13px] font-medium">{label}</span>
        )}
        {desc && (
          <div
            id={descId}
            className="mt-0.5 text-[12px] leading-[1.5]"
            style={{ color: "var(--ink-muted)" }}
          >
            {desc}
          </div>
        )}
      </div>
      <div
        className={control === "switch" ? "flex" : "min-w-0 sm:w-full sm:justify-self-end"}
      >
        {children}
      </div>
    </div>
  );
}
