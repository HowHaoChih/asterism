import { useId, useState, type ReactNode, type SelectHTMLAttributes, type InputHTMLAttributes } from "react";
import { CaretUpDown, Info } from "@phosphor-icons/react";
import { SETTING, SETTING_DESC, SETTING_LABEL } from "../../lib/settingsSearch";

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
export function Switch({
  containedTarget = false, ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "className"> & { containedTarget?: boolean }) {
  return (
    <span className={`relative inline-flex h-[18px] w-8 shrink-0 ${
      containedTarget ? "[@media(hover:none)]:h-11 [@media(hover:none)]:w-11" : ""
    }`}>
      <input
        {...props}
        type="checkbox"
        className="settings-switch peer absolute z-10 m-0 cursor-pointer opacity-0"
        style={containedTarget ? { ...props.style, inset: 0, width: "100%", height: "100%" } : props.style}
      />
      <span
        aria-hidden
        className={`absolute inset-0 rounded-full bg-[var(--border-strong)] transition-colors duration-150 motion-reduce:transition-none peer-checked:bg-[var(--accent)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--accent)] ${
          containedTarget ? "[@media(hover:none)]:inset-x-1.5 [@media(hover:none)]:inset-y-[13px]" : ""
        }`}
      />
      <span
        aria-hidden
        className={`absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-full bg-[var(--surface)] shadow-[var(--shadow-control)] transition-transform duration-150 peer-checked:translate-x-3.5 motion-reduce:transition-none ${
          containedTarget ? "[@media(hover:none)]:left-2 [@media(hover:none)]:top-[15px]" : ""
        }`}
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
  level = 2,
  children,
}: {
  title?: string;
  desc?: string;
  aside?: ReactNode;
  /** `danger` marks destructive actions with a tinted heading and frame. */
  tone?: "danger";
  /** 2 opens a section of the index, 3 is a further group in it. */
  level?: 2 | 3;
  children: ReactNode;
}) {
  const Title = level === 2 ? "h2" : "h3";
  return (
    <section className="settings-group" {...(title && SETTING)}>
      {title && (
        <div className="mb-2">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <Title
              {...SETTING_LABEL}
              className={level === 2 ? "settings-title" : "settings-subtitle"}
              style={tone ? { color: "var(--status-danger)" } : undefined}
            >
              {title}
            </Title>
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
            <p {...SETTING_DESC} className="m-0 mt-0.5 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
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
  /** Any other small control that stays beside its label on a phone. */
  inline: SWITCH_ROW_CLASS,
};

/** Standard 52px row: label and hint on the left, a right-aligned control on the right. */
export function SettingsRow({
  label,
  htmlFor,
  desc,
  descId,
  detail,
  children,
  testId,
  control = "field",
}: {
  label: ReactNode;
  htmlFor?: string;
  desc?: ReactNode;
  descId?: string;
  /** Supplementary technical information. Keep requirements and warnings in desc. */
  detail?: { text: ReactNode; label: string };
  children?: ReactNode;
  testId?: string;
  control?: keyof typeof ROW_CLASSES;
}) {
  const detailId = useId();
  const [detailOpen, setDetailOpen] = useState(false);
  return (
    <div {...SETTING} className={ROW_CLASSES[control]} data-testid={testId}>
      <div className="min-w-0">
        <div className={detail ? "flex items-center gap-1" : undefined}>
          {htmlFor ? (
            <label {...SETTING_LABEL} htmlFor={htmlFor} className="min-w-0 text-[13px] font-medium">
              {label}
            </label>
          ) : (
            <span {...SETTING_LABEL} className="min-w-0 text-[13px] font-medium">
              {label}
            </span>
          )}
          {detail && (
            <button
              type="button"
              aria-label={detail.label}
              title={detail.label}
              aria-expanded={detailOpen}
              aria-controls={detailId}
              onClick={() => setDetailOpen((open) => !open)}
              className="btn-press inline-grid size-7 shrink-0 place-items-center rounded text-[var(--ink-muted)] hover:text-[var(--ink-primary)] [@media(hover:none)]:size-11"
            >
              <Info size={16} aria-hidden />
            </button>
          )}
        </div>
        {(desc || detail) && (
          <div
            {...SETTING_DESC}
            className="text-[12px] leading-[1.5]"
            style={{ color: "var(--ink-muted)" }}
          >
            {desc && <div id={descId} className="mt-0.5">{desc}</div>}
            {desc && detail && " "}
            {detail && (
              <div id={detailId} hidden={!detailOpen} className="mt-0.5">
                {detail.text}
              </div>
            )}
          </div>
        )}
      </div>
      <div
        className={
          control === "switch" || control === "inline"
            ? "flex"
            : "min-w-0 sm:w-full sm:justify-self-end"
        }
      >
        {children}
      </div>
    </div>
  );
}
