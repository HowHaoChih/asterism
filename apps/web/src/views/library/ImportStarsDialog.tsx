import { useDeferredValue, useMemo, useRef, useState } from "react";
import { BookmarkSimple, ListChecks, ListStar, UploadSimple } from "@phosphor-icons/react";
import {
  DEFAULT_STAR_IMPORT_MAX_BYTES,
  STAR_IMPORT_ERROR_CODES,
  type SupportedLocale,
} from "@asterism/core";
import type { MessageKey } from "../../i18n";
import type { StarImportOutcome } from "../../store/useStarManager";
import { LibraryDialog } from "./LibraryDialog";
import type { StarManagerActions, Translate } from "./model";

const ERROR_KEYS: Record<string, MessageKey> = {
  [STAR_IMPORT_ERROR_CODES.tooLarge]: "library.import.error.tooLarge",
  [STAR_IMPORT_ERROR_CODES.tooManyEntries]: "library.import.error.tooManyEntries",
  [STAR_IMPORT_ERROR_CODES.invalidJson]: "library.import.error.invalidJson",
};

const EMPTY_FILE: Record<SupportedLocale, string> = {
  "zh-TW": "這個檔案是空的，沒有可匯入的內容。請重新匯出後再試一次。",
  "zh-CN": "这个文件是空的，没有可导入的内容。请重新导出后再试一次。",
  en: "This file is empty, so there is nothing to import. Export it again and retry.",
  ja: "このファイルは空のため、インポートできる内容がありません。もう一度エクスポートしてからお試しください。",
  ko: "빈 파일이라 가져올 내용이 없습니다. 다시 내보낸 뒤 시도해 주세요.",
};

const BOOKMARKS_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "匯入瀏覽器書籤 (.html)",
  "zh-CN": "导入浏览器书签 (.html)",
  en: "Import browser bookmarks (.html)",
  ja: "ブラウザのブックマークをインポート (.html)",
  ko: "브라우저 북마크 가져오기 (.html)",
};

const AWESOME_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "從 Awesome List / Markdown 匯入",
  "zh-CN": "从 Awesome List / Markdown 导入",
  en: "Import from an Awesome List / Markdown",
  ja: "Awesome List / Markdown からインポート",
  ko: "Awesome List / Markdown에서 가져오기",
};

const STAR_LISTS_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "匯入 GitHub Star Lists",
  "zh-CN": "导入 GitHub Star Lists",
  en: "Import GitHub Star Lists",
  ja: "GitHub Star Lists をインポート",
  ko: "GitHub Star Lists 가져오기",
};

function errorText(tr: Translate, code: string): string {
  return tr(ERROR_KEYS[code] ?? "library.import.error.unknownFormat");
}

function describeOutcome(tr: Translate, outcome: StarImportOutcome & { ok: true }): string {
  return tr("library.import.done", {
    added: outcome.addedRepos,
    updated: outcome.updatedRepos,
    lists: outcome.newCollections,
    tags: outcome.addedTags,
  });
}

interface ImportStarsDialogProps {
  tr: Translate;
  locale: SupportedLocale;
  starManager: StarManagerActions;
  /** Opens the dialog for browser bookmarks in place of this one. */
  onImportBookmarks?: () => void;
  /** Opens the section-by-section Awesome List dialog in place of this one. */
  onImportAwesomeList?: () => void;
  /** Opens the dialog for named GitHub Star Lists in place of this one. */
  onImportStarLists?: () => void;
  onClose: () => void;
}

/** Paste or upload an export of another tool, check what it would add, then merge it. */
export function ImportStarsDialog({
  tr,
  locale,
  starManager,
  onImportBookmarks,
  onImportAwesomeList,
  onImportStarLists,
  onClose,
}: ImportStarsDialogProps) {
  const [text, setText] = useState("");
  // File contents stay out of the text field, which would choke on a few megabytes.
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const latestFile = useRef<File | null>(null);

  const raw = file?.text ?? text;
  const deferredRaw = useDeferredValue(raw);
  const { previewExternalStars } = starManager;
  const plan = useMemo(
    () => (deferredRaw.trim() ? previewExternalStars(deferredRaw) : null),
    [deferredRaw, previewExternalStars],
  );
  const problem =
    error ||
    (plan?.result.error
      ? errorText(tr, plan.result.error)
      : plan && plan.result.entries.length === 0
        ? tr("library.import.noRepos")
        : file && !file.text.trim()
          ? EMPTY_FILE[locale]
          : "");
  const ready = Boolean(plan) && !problem && raw === deferredRaw;

  const readFile = async (picked: File | undefined) => {
    if (!picked) return;
    latestFile.current = picked;
    setError("");
    setFile(null);
    if (picked.size > DEFAULT_STAR_IMPORT_MAX_BYTES) {
      setError(errorText(tr, STAR_IMPORT_ERROR_CODES.tooLarge));
      return;
    }
    try {
      const contents = await picked.text();
      if (latestFile.current === picked) setFile({ name: picked.name, text: contents });
    } catch {
      if (latestFile.current === picked) setError(tr("library.import.error.unreadable"));
    }
  };

  const submit = () => {
    const outcome = starManager.importExternalStars(raw);
    if (outcome.ok) setDone(describeOutcome(tr, outcome));
    else setError(errorText(tr, outcome.code));
  };

  if (done) {
    return (
      <LibraryDialog
        tr={tr}
        title={tr("library.import.title")}
        testId="library-import-dialog"
        maxWidth={520}
        onClose={onClose}
        footer={
          <button type="button" onClick={onClose} className="btn-primary">
            {tr("app.close")}
          </button>
        }
      >
        <p role="status" className="m-0 leading-relaxed">
          {done}
        </p>
      </LibraryDialog>
    );
  }

  return (
    <LibraryDialog
      tr={tr}
      title={tr("library.import.title")}
      testId="library-import-dialog"
      maxWidth={520}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn-ghost">
            {tr("library.cancel")}
          </button>
          <button type="button" disabled={!ready} onClick={submit} className="btn-primary">
            {tr("library.import.confirm")}
          </button>
        </>
      }
    >
      <p className="m-0 mb-3 leading-relaxed text-[var(--ink-secondary)]">
        {tr("library.import.intro")}
      </p>
      <div className="mb-3 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <input
          ref={inputRef}
          type="file"
          accept=".json,.md,.markdown,.html,.htm,.csv,.tsv,.opml"
          aria-label={tr("library.import.chooseFile")}
          className="hidden"
          onChange={(event) => {
            void readFile(event.target.files?.[0]);
            // Allows picking the same file again after editing it.
            event.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="btn-secondary shrink-0"
        >
          <UploadSimple size={14} weight="regular" />
          {tr("library.import.chooseFile")}
        </button>
        {onImportBookmarks && (
          <button
            type="button"
            data-testid="library-import-bookmarks"
            aria-haspopup="dialog"
            onClick={onImportBookmarks}
            className="btn-secondary min-w-0"
          >
            <BookmarkSimple size={14} weight="regular" aria-hidden="true" className="shrink-0" />
            <span className="truncate">{BOOKMARKS_LABEL[locale]}</span>
          </button>
        )}
        {onImportAwesomeList && (
          <button
            type="button"
            data-testid="library-import-awesome"
            aria-haspopup="dialog"
            onClick={onImportAwesomeList}
            className="btn-secondary min-w-0"
          >
            <ListStar size={14} weight="regular" aria-hidden="true" className="shrink-0" />
            <span className="truncate">{AWESOME_LABEL[locale]}</span>
          </button>
        )}
        {onImportStarLists && (
          <button
            type="button"
            data-testid="library-import-star-lists"
            aria-haspopup="dialog"
            onClick={onImportStarLists}
            className="btn-secondary min-w-0"
          >
            <ListChecks size={14} weight="regular" aria-hidden="true" className="shrink-0" />
            <span className="truncate">{STAR_LISTS_LABEL[locale]}</span>
          </button>
        )}
        {file && (
          <span className="min-w-0 truncate text-[12.5px] text-[var(--ink-secondary)]">
            {file.name}
          </span>
        )}
      </div>
      <textarea
        value={text}
        onChange={(event) => {
          latestFile.current = null;
          setFile(null);
          setError("");
          setText(event.target.value);
        }}
        rows={6}
        spellCheck={false}
        aria-label={tr("library.import.paste")}
        placeholder={tr("library.import.paste")}
        className="field-input block resize-y font-mono-code text-[12.5px]"
      />
      <div aria-live="polite" className="mt-3 min-h-[44px] text-[12.5px]">
        {problem ? (
          <p className="m-0 text-[var(--status-danger)]">{problem}</p>
        ) : (
          plan && (
            <div data-testid="library-import-preview">
              <p className="m-0 font-medium tabular">
                {tr("library.import.preview", {
                  repos: plan.preview.newReposCount,
                  lists: plan.preview.newCollections.length,
                  tags: plan.preview.totalTags,
                })}
              </p>
              <p className="m-0 mt-0.5 tabular text-[var(--ink-muted)]">
                {tr("library.import.previewDetail", {
                  existing: plan.result.entries.length - plan.preview.newReposCount,
                  skipped: plan.result.skippedCount,
                })}
              </p>
            </div>
          )
        )}
      </div>
    </LibraryDialog>
  );
}
