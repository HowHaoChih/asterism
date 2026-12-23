import type { SupportedLocale } from "@asterism/core";
import { t, type MessageKey } from "./index";

/**
 * import error codes owned by the web layer.
 *
 * Core/store validation emits developer-facing codes or legacy zh-TW strings.
 * The UI only shows localized copy; raw parser details stay separate so they
 * can be placed in a technical-details section instead of the main message.
 */
export type ImportErrorCode =
  | "empty"
  | "tooLarge"
  | "syntax"
  | "notObject"
  | "backupVersion"
  | "backupInvalid"
  | "unrecognized";

const CODE_TO_MESSAGE_KEY: Record<ImportErrorCode, MessageKey> = {
  empty: "importError.empty",
  tooLarge: "importError.tooLarge",
  syntax: "importError.syntax",
  notObject: "importError.notObject",
  backupVersion: "importError.backupVersion",
  backupInvalid: "importError.backupInvalid",
  unrecognized: "importError.unrecognized",
};

const CODE_ALIASES: Record<string, ImportErrorCode> = {
  empty: "empty",
  tooLarge: "tooLarge",
  "import.empty": "empty",
  "import.too_large": "tooLarge",
  "import.syntax": "syntax",
  "import.not_object": "notObject",
  "import.backup_version": "backupVersion",
  "import.backup_invalid": "backupInvalid",
  "import.unrecognized": "unrecognized",
};

export interface ParsedImportError {
  code: ImportErrorCode;
  /** Developer-facing parser/validation detail, never shown as the main sentence. */
  detail: string | null;
}

function detailAfterColon(text: string): string | null {
  const idx = text.search(/[：:]/);
  if (idx < 0) return null;
  const detail = text.slice(idx + 1).trim();
  return detail.length > 0 ? detail : null;
}

/** Classifies a raw import error string (or a stable code) into a web error code. */
export function classifyImportError(raw: string | null | undefined): ParsedImportError {
  const text = (raw ?? "").trim();
  if (!text) return { code: "unrecognized", detail: null };

  const alias = CODE_ALIASES[text];
  if (alias) return { code: alias, detail: null };

  if (text === "匯入內容為空") return { code: "empty", detail: null };
  if (text.startsWith("匯入檔案超過 64 MB 上限")) return { code: "tooLarge", detail: null };
  if (text.startsWith("JSON 語法錯誤")) {
    return { code: "syntax", detail: detailAfterColon(text) };
  }
  if (
    text === "匯入資料最外層必須是 JSON 物件" ||
    text === "備份資料最外層必須是 JSON 物件"
  ) {
    return { code: "notObject", detail: null };
  }
  if (text.startsWith("備份資料 version 必須是 2")) {
    return { code: "backupVersion", detail: null };
  }
  if (text.startsWith("備份資料格式錯誤")) {
    return { code: "backupInvalid", detail: detailAfterColon(text) };
  }
  if (text.includes("無法辨識的 JSON 格式")) {
    return { code: "unrecognized", detail: null };
  }
  return { code: "unrecognized", detail: text };
}

/** Returns the localized main message for an import error. */
export function localizeImportError(
  locale: SupportedLocale,
  rawOrCode: string | null | undefined,
): string {
  const { code } = classifyImportError(rawOrCode);
  return t(locale, CODE_TO_MESSAGE_KEY[code]);
}
