import { useState } from "react";
import { Eye, EyeSlash } from "@phosphor-icons/react";
import type { Translator } from "./types";

interface SecretInputProps {
  tr: Translator;
  id?: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  className?: string;
}

/** Masked credential input with explicit show/hide control and password-manager-safe attributes. */
export function SecretInput({
  tr,
  id,
  value,
  onChange,
  onBlur,
  placeholder,
  className,
}: SecretInputProps) {
  const [visible, setVisible] = useState(false);
  const toggleLabel = visible ? tr("settings.secret.hide") : tr("settings.secret.show");

  return (
    <div className="relative">
      <input
        id={id}
        type={visible ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        className={`field-input font-mono-code ${className ?? ""}`}
        style={{ paddingRight: 36 }}
      />
      <button
        type="button"
        // Keep the focus inside the input: moving focus to this button would blur
        // the field and commit a half-typed secret just because the user wanted
        // to look at it.
        onMouseDown={(e) => e.preventDefault()}
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => setVisible((prev) => !prev)}
        aria-label={toggleLabel}
        aria-pressed={visible}
        title={toggleLabel}
        className="btn-press absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center cursor-pointer bg-transparent border-0 p-1.5"
        style={{ color: "var(--ink-muted)" }}
      >
        {visible ? (
          <EyeSlash size={15} weight="regular" />
        ) : (
          <Eye size={15} weight="regular" />
        )}
      </button>
    </div>
  );
}
