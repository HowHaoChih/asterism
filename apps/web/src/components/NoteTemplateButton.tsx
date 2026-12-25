import { Suspense, useState } from "react";
import { ListChecks } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { lazyView } from "../lib/lazyView";
import { AppErrorBoundary } from "./AppErrorBoundary";

/** The templates and their picker load when somebody asks for them, never with the drawer. */
const NoteTemplateDialog = lazyView(() =>
  import("./NoteTemplateDialog").then((m) => m.NoteTemplateDialog),
);

const LABELS: Record<SupportedLocale, string> = {
  "zh-TW": "使用範本",
  "zh-CN": "使用模板",
  en: "Use a template",
  ja: "テンプレートを使う",
  ko: "템플릿 사용",
};

export interface NoteTemplateButtonProps {
  locale: SupportedLocale;
  /** What the field holds right now, saved or not. */
  note: string;
  /** Gets the whole new note and where its first answer goes. Storing it is up to the field. */
  onApply: (note: string, caret: number) => void;
}

/** Opens the template picker for a note field. */
export function NoteTemplateButton({ locale, note, onApply }: NoteTemplateButtonProps) {
  const [open, setOpen] = useState(false);
  const label = LABELS[locale] ?? LABELS.en;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        data-testid="note-template-open"
        onClick={() => setOpen(true)}
        className="btn-ghost -ml-2 h-7 text-[12.5px] [@media(hover:none)]:h-11"
        style={{ padding: "0 8px" }}
      >
        <ListChecks size={15} aria-hidden="true" />
        {label}
      </button>
      {open && (
        <AppErrorBoundary locale={locale}>
          <Suspense fallback={null}>
            <NoteTemplateDialog
              locale={locale}
              note={note}
              onClose={() => setOpen(false)}
              onApply={(next, caret) => {
                setOpen(false);
                onApply(next, caret);
              }}
            />
          </Suspense>
        </AppErrorBoundary>
      )}
    </>
  );
}
