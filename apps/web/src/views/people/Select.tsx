import type { SelectHTMLAttributes } from "react";
import { CaretUpDown } from "@phosphor-icons/react";

/**
 * Native `<select>` with the shared 30px field look and caret.
 */
export function Select({
  className = "",
  wrapperClassName = "",
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { wrapperClassName?: string }) {
  return (
    <span className={`relative inline-flex ${wrapperClassName}`}>
      <select
        {...props}
        className={`field-input h-[30px] cursor-pointer appearance-none py-0 pl-2.5 pr-7 text-[12.5px] ${className}`}
      >
        {children}
      </select>
      <CaretUpDown
        size={12}
        aria-hidden
        className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]"
      />
    </span>
  );
}
