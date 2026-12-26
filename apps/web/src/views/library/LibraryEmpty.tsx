import type { ReactNode } from "react";
import {
  CelestialEmptyState,
  type CelestialMarkName,
} from "../../components/CelestialEmptyState";

interface LibraryEmptyProps {
  title: string;
  body?: string;
  /** The way out, e.g. a button that takes the filters back. */
  action?: ReactNode;
  /** Which line mark stands for this empty list. */
  mark?: CelestialMarkName;
}

export function LibraryEmpty({ title, body, action, mark = "archive" }: LibraryEmptyProps) {
  return (
    <CelestialEmptyState
      mark={mark}
      title={title}
      description={body}
      action={action}
      className="library-empty"
    />
  );
}
