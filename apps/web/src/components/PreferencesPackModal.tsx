/**
 * Preferences Pack: the interface preferences of this device as a small file, and the way back in.
 *
 * The file, its checks and the comparison come from the core engine; the owner reads and writes the
 * preferences. Nothing is written before "Apply", and then only the rows shown as changes.
 */
import { useEffect, useId, useRef, useState, type ClipboardEvent } from "react";
import { createPortal } from "react-dom";
import {
  ArrowClockwise,
  ArrowRight,
  Check,
  Copy,
  DownloadSimple,
  FileArrowUp,
  Warning,
  X,
} from "@phosphor-icons/react";
import {
  buildPreferencesPack,
  describePreferencesPackError,
  diffPreferencesPack,
  formatPreferencesPack,
  formatPreferenceValue,
  isPreferencesPackTooLarge,
  MAX_PREFERENCES_PACK_BYTES,
  normalizeLocale,
  planPreferencesPack,
  PREFERENCE_KEYS,
  preferenceLabel,
  preferencesPackFilename,
  readPreferencesPack,
  summarizePreferencesPackDiff,
  type PreferenceKey,
  type PreferenceDiffRow,
  type PreferenceSnapshot,
  type PreferencesPackError,
  type PreferencesPackReading,
  type SupportedLocale,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { downloadTextFile } from "../lib/download";
import { TabList, tabPanelProps } from "./TabList";

export interface PreferencesPackStrings {
  title: string;
  close: string;
  modes: string;
  exportTab: string;
  importTab: string;
  exportIntro: string;
  included: string;
  file: string;
  copy: string;
  download: string;
  copied: string;
  copyFailed: string;
  downloaded: (file: string) => string;
  importIntro: string;
  chooseFile: string;
  pasteLabel: string;
  preview: string;
  unreadable: string;
  previewTitle: string;
  changes: string;
  invalid: string;
  invalidHint: string;
  unchanged: (count: number) => string;
  /** Read out instead of the arrow. */
  fromTo: (from: string, to: string) => string;
  another: string;
  cancel: string;
  apply: (count: number) => string;
  nothing: string;
  doneTitle: (count: number) => string;
  failedTitle: string;
  failed: (names: string) => string;
  reloadHint: (names: string) => string;
  reload: string;
  done: string;
  list: (names: readonly string[]) => string;
}

export const PREFERENCES_PACK_STRINGS: Record<SupportedLocale, PreferencesPackStrings> = {
  "zh-TW": {
    title: "偏好設定包",
    close: "關閉偏好設定包",
    modes: "匯出或匯入",
    exportTab: "匯出",
    importTab: "匯入",
    exportIntro: "把這台裝置的介面偏好帶到另一台裝置或瀏覽器。檔案不含金鑰、筆記、星標、清單，也不含你追蹤的人。",
    included: "包含的偏好設定",
    file: "檔案內容",
    copy: "複製",
    download: "下載 JSON",
    copied: "已複製到剪貼簿。",
    copyFailed: "無法複製，請允許剪貼簿權限或改用下載。",
    downloaded: (file) => `已下載 ${file}。`,
    importIntro: "貼上或選擇另一台裝置匯出的檔案。套用之前會先列出差異。",
    chooseFile: "選擇檔案",
    pasteLabel: "或貼上內容",
    preview: "預覽變更",
    unreadable: "無法讀取這個檔案，請再選一次。",
    previewTitle: "預覽",
    changes: "會變更",
    invalid: "無法使用",
    invalidHint: "這些值不在 Asterism 的選項內，會維持這台裝置目前的設定。",
    unchanged: (count) => `已經相同（${count}）`,
    fromTo: (from, to) => `從「${from}」改為「${to}」`,
    another: "換一份",
    cancel: "取消",
    apply: (count) => `套用 ${count} 項變更`,
    nothing: "沒有要變更的項目",
    doneTitle: (count) => `已套用 ${count} 項偏好設定`,
    failedTitle: "無法儲存偏好設定",
    failed: (names) => `瀏覽器沒有存下：${names}。請確認儲存空間與隱私模式後再試一次。`,
    reloadHint: (names) => `重新載入後才會看到：${names}。`,
    reload: "立即重新載入",
    done: "完成",
    list: (names) => names.join("、"),
  },
  "zh-CN": {
    title: "偏好设置包",
    close: "关闭偏好设置包",
    modes: "导出或导入",
    exportTab: "导出",
    importTab: "导入",
    exportIntro: "把这台设备的界面偏好带到另一台设备或浏览器。文件不含密钥、笔记、星标、清单，也不含你关注的人。",
    included: "包含的偏好设置",
    file: "文件内容",
    copy: "复制",
    download: "下载 JSON",
    copied: "已复制到剪贴板。",
    copyFailed: "无法复制，请允许剪贴板权限或改用下载。",
    downloaded: (file) => `已下载 ${file}。`,
    importIntro: "粘贴或选择另一台设备导出的文件。应用之前会先列出差异。",
    chooseFile: "选择文件",
    pasteLabel: "或粘贴内容",
    preview: "预览更改",
    unreadable: "无法读取这个文件，请重新选择。",
    previewTitle: "预览",
    changes: "会更改",
    invalid: "无法使用",
    invalidHint: "这些值不在 Asterism 的选项内，会保持这台设备目前的设置。",
    unchanged: (count) => `已经相同（${count}）`,
    fromTo: (from, to) => `从“${from}”改为“${to}”`,
    another: "换一份",
    cancel: "取消",
    apply: (count) => `应用 ${count} 项更改`,
    nothing: "没有要更改的项目",
    doneTitle: (count) => `已应用 ${count} 项偏好设置`,
    failedTitle: "无法保存偏好设置",
    failed: (names) => `浏览器没有存下：${names}。请确认存储空间与隐私模式后再试一次。`,
    reloadHint: (names) => `重新加载后才会看到：${names}。`,
    reload: "立即重新加载",
    done: "完成",
    list: (names) => names.join("、"),
  },
  en: {
    title: "Preferences Pack",
    close: "Close Preferences Pack",
    modes: "Export or import",
    exportTab: "Export",
    importTab: "Import",
    exportIntro:
      "Take the interface preferences of this device to another device or browser. The file holds no keys, notes, stars, lists or people you follow.",
    included: "Preferences included",
    file: "File contents",
    copy: "Copy",
    download: "Download JSON",
    copied: "Copied to the clipboard.",
    copyFailed: "Could not copy. Allow clipboard access or download the file instead.",
    downloaded: (file) => `Downloaded ${file}.`,
    importIntro: "Paste or choose a file exported on another device. You see the differences before anything is applied.",
    chooseFile: "Choose file",
    pasteLabel: "Or paste the contents",
    preview: "Preview changes",
    unreadable: "This file could not be read. Choose it again.",
    previewTitle: "Preview",
    changes: "Will change",
    invalid: "Cannot be used",
    invalidHint: "These values are not options in Asterism, so this device keeps its own.",
    unchanged: (count) => `Already the same (${count})`,
    fromTo: (from, to) => `from ${from} to ${to}`,
    another: "Use another pack",
    cancel: "Cancel",
    apply: (count) => `Apply ${count} ${count === 1 ? "change" : "changes"}`,
    nothing: "Nothing to change",
    doneTitle: (count) => `${count} ${count === 1 ? "preference" : "preferences"} applied`,
    failedTitle: "Preferences could not be saved",
    failed: (names) =>
      `The browser did not keep: ${names}. Check the storage space and private mode, then try again.`,
    reloadHint: (names) => `Shows after a reload: ${names}.`,
    reload: "Reload now",
    done: "Done",
    list: (names) => names.join(", "),
  },
  ja: {
    title: "設定パック",
    close: "設定パックを閉じる",
    modes: "書き出しまたは読み込み",
    exportTab: "書き出し",
    importTab: "読み込み",
    exportIntro:
      "この端末の表示設定を、別の端末やブラウザに移せます。キー、メモ、スター、リスト、フォロー中の人は含まれません。",
    included: "含まれる設定",
    file: "ファイルの内容",
    copy: "コピー",
    download: "JSON をダウンロード",
    copied: "クリップボードにコピーしました。",
    copyFailed: "コピーできませんでした。クリップボードを許可するか、ダウンロードしてください。",
    downloaded: (file) => `${file} をダウンロードしました。`,
    importIntro: "別の端末で書き出したファイルを貼り付けるか選んでください。適用する前に違いを確認できます。",
    chooseFile: "ファイルを選択",
    pasteLabel: "または内容を貼り付け",
    preview: "変更をプレビュー",
    unreadable: "このファイルを読み込めませんでした。もう一度選んでください。",
    previewTitle: "プレビュー",
    changes: "変更される設定",
    invalid: "使えない設定",
    invalidHint: "Asterism の選択肢にない値のため、この端末の今の設定を保ちます。",
    unchanged: (count) => `同じ設定（${count}）`,
    fromTo: (from, to) => `「${from}」から「${to}」へ`,
    another: "別のパックを使う",
    cancel: "キャンセル",
    apply: (count) => `${count} 件の変更を適用`,
    nothing: "変更する設定はありません",
    doneTitle: (count) => `${count} 件の設定を適用しました`,
    failedTitle: "設定を保存できませんでした",
    failed: (names) =>
      `ブラウザに保存されなかった設定：${names}。空き容量とプライベートモードを確認して、もう一度お試しください。`,
    reloadHint: (names) => `再読み込み後に反映される設定：${names}。`,
    reload: "今すぐ再読み込み",
    done: "完了",
    list: (names) => names.join("、"),
  },
  ko: {
    title: "환경설정 팩",
    close: "환경설정 팩 닫기",
    modes: "내보내기 또는 가져오기",
    exportTab: "내보내기",
    importTab: "가져오기",
    exportIntro:
      "이 기기의 화면 환경설정을 다른 기기나 브라우저로 옮깁니다. 키, 메모, 스타, 목록, 팔로우하는 사람은 파일에 담기지 않습니다.",
    included: "포함된 환경설정",
    file: "파일 내용",
    copy: "복사",
    download: "JSON 다운로드",
    copied: "클립보드에 복사했습니다.",
    copyFailed: "복사하지 못했습니다. 클립보드 접근을 허용하거나 다운로드하세요.",
    downloaded: (file) => `${file} 파일을 다운로드했습니다.`,
    importIntro: "다른 기기에서 내보낸 파일을 붙여넣거나 선택하세요. 적용하기 전에 차이를 보여 줍니다.",
    chooseFile: "파일 선택",
    pasteLabel: "또는 내용 붙여넣기",
    preview: "변경 사항 미리보기",
    unreadable: "이 파일을 읽지 못했습니다. 다시 선택하세요.",
    previewTitle: "미리보기",
    changes: "변경됨",
    invalid: "사용할 수 없음",
    invalidHint: "Asterism의 선택지에 없는 값이므로 이 기기의 현재 설정을 유지합니다.",
    unchanged: (count) => `이미 동일함 (${count})`,
    fromTo: (from, to) => `‘${from}’에서 ‘${to}’(으)로`,
    another: "다른 팩 사용",
    cancel: "취소",
    apply: (count) => `변경 사항 ${count}개 적용`,
    nothing: "변경할 항목 없음",
    doneTitle: (count) => `환경설정 ${count}개를 적용했습니다`,
    failedTitle: "환경설정을 저장하지 못했습니다",
    failed: (names) =>
      `브라우저에 저장되지 않은 항목: ${names}. 저장 공간과 비공개 모드를 확인한 뒤 다시 시도하세요.`,
    reloadHint: (names) => `다시 불러온 뒤 반영되는 항목: ${names}.`,
    reload: "지금 다시 불러오기",
    done: "완료",
    list: (names) => names.join(", "),
  },
};

export interface PreferencesPackResult {
  /** Preferences this browser now keeps. */
  saved: PreferenceKey[];
  /** Preferences the storage refused; some of them hold until the app is closed. */
  failed: PreferenceKey[];
  /** Saved preferences that show only after a reload. */
  afterReload: PreferenceKey[];
}

export interface PreferencesPackModalProps {
  open: boolean;
  /** Unknown languages fall back to English. */
  locale?: string;
  /** The preferences in use on this device. */
  current: PreferenceSnapshot;
  /** Today as `YYYY-MM-DD`, for the file and its name. */
  day?: string;
  onApply: (changes: PreferenceSnapshot) => PreferencesPackResult;
  onReload: () => void;
  onClose: () => void;
}

export function PreferencesPackModal({ open, ...rest }: PreferencesPackModalProps) {
  return open ? <PreferencesPackPanel {...rest} /> : null;
}

const TITLE = "m-0 text-[13px] font-semibold text-[var(--ink)]";
const HINT = "m-0 text-[12.5px] leading-[1.6] text-[var(--ink-muted)]";
const CARD =
  "m-0 list-none divide-y divide-[var(--divider)] rounded-[var(--radius-md)] border border-solid border-[var(--border)] p-0";
const ROW =
  "grid gap-x-4 gap-y-0.5 px-3 py-2 text-[12.5px] leading-[1.5] [overflow-wrap:anywhere] sm:grid-cols-2";
const BUTTON = "h-9 max-w-full max-sm:w-full [@media(hover:none)]:h-11";
const BODY = "min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6";
const FOOTER = "shrink-0 border-0 border-t border-solid border-[var(--divider)] px-4 py-3 sm:px-6";

type Mode = "export" | "import";

function PreferencesPackPanel({
  locale,
  current,
  day,
  onApply,
  onReload,
  onClose,
}: Omit<PreferencesPackModalProps, "open">) {
  const lang = normalizeLocale(locale, "en");
  const t = PREFERENCES_PACK_STRINGS[lang];
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const [mode, setMode] = useState<Mode>("export");

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6" lang={lang}>
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        data-testid="preferences-pack-modal"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full max-w-[640px] flex-col overflow-hidden"
      >
        <div className="flex min-h-12 shrink-0 items-center gap-3 pl-4 pr-3 sm:pl-6">
          <h2
            id={`${id}-title`}
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {t.title}
          </h2>
          <button
            type="button"
            data-testid="preferences-pack-close"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
            style={{ padding: 0 }}
            aria-label={t.close}
            title={t.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
        <TabList<Mode>
          ariaLabel={t.modes}
          items={[
            { id: "export", label: t.exportTab },
            { id: "import", label: t.importTab },
          ]}
          activeId={mode}
          onSelect={setMode}
          panelIdPrefix={id}
          className="flex shrink-0 gap-x-5 border-0 border-b border-solid border-[var(--divider)] px-4 sm:px-6"
        />
        <div {...tabPanelProps(id, mode)} className="flex min-h-0 flex-1 flex-col">
          {mode === "export" ? (
            <ExportPane t={t} lang={lang} current={current} day={day} />
          ) : (
            <ImportPane
              t={t}
              lang={lang}
              id={id}
              current={current}
              onApply={onApply}
              onReload={onReload}
              onClose={onClose}
            />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

interface PaneProps {
  t: PreferencesPackStrings;
  lang: SupportedLocale;
  current: PreferenceSnapshot;
}

function ExportPane({ t, lang, current, day }: PaneProps & { day?: string }) {
  const text = formatPreferencesPack(buildPreferencesPack(current, day));
  const mounted = useRef(true);
  const [status, setStatus] = useState<{ kind: "copied" | "failed" } | { kind: "saved"; file: string } | null>(
    null,
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!status || status.kind === "failed") return;
    const timer = window.setTimeout(() => setStatus(null), 4000);
    return () => window.clearTimeout(timer);
  }, [status]);

  const copy = async () => {
    let kind: "copied" | "failed" = "copied";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      kind = "failed";
    }
    if (mounted.current) setStatus({ kind });
  };
  const download = () => {
    const file = preferencesPackFilename(day);
    downloadTextFile({ filename: file, content: text, mimeType: "application/json;charset=utf-8" });
    setStatus({ kind: "saved", file });
  };

  return (
    <>
      <div className={BODY}>
        <p className={HINT}>{t.exportIntro}</p>
        <h3 className={`${TITLE} mt-4`}>{t.included}</h3>
        <dl data-testid="preferences-pack-included" className={`${CARD} mt-2`}>
          {PREFERENCE_KEYS.filter((key) => current[key] !== undefined).map((key) => (
            <div key={key} data-preference={key} className={ROW}>
              <dt className="text-[var(--ink-muted)]">{preferenceLabel(key, lang)}</dt>
              <dd className="m-0 text-[var(--ink)]">{formatPreferenceValue(key, current[key], lang)}</dd>
            </div>
          ))}
        </dl>
        <h3 className={`${TITLE} mt-4`}>{t.file}</h3>
        <pre
          data-testid="preferences-pack-json"
          role="region"
          aria-label={t.file}
          tabIndex={0}
          className="m-0 mt-2 max-h-[36vh] overflow-y-auto whitespace-pre-wrap rounded-[var(--radius-md)] border border-solid border-[var(--border)] bg-[var(--surface-subtle)] p-3 font-mono-code text-[12px] leading-[1.6] text-[var(--ink)] [overflow-wrap:anywhere]"
        >
          <code>{text}</code>
        </pre>
      </div>
      <div className={FOOTER}>
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            data-testid="preferences-pack-copy"
            onClick={() => void copy()}
            className={`btn-secondary ${BUTTON}`}
          >
            {status?.kind === "copied" ? (
              <Check size={15} weight="bold" aria-hidden="true" />
            ) : (
              <Copy size={15} aria-hidden="true" />
            )}
            {t.copy}
          </button>
          <button
            type="button"
            data-testid="preferences-pack-download"
            onClick={download}
            className={`btn-primary ${BUTTON}`}
          >
            <DownloadSimple size={15} aria-hidden="true" />
            {t.download}
          </button>
        </div>
        <p
          role="status"
          data-testid="preferences-pack-status"
          className="m-0 mt-1.5 min-h-[18px] text-[12px] leading-[1.5] [overflow-wrap:anywhere] sm:text-right"
          style={{ color: status?.kind === "failed" ? "var(--status-danger)" : "var(--ink-muted)" }}
        >
          {status &&
            (status.kind === "saved"
              ? t.downloaded(status.file)
              : status.kind === "copied"
                ? t.copied
                : t.copyFailed)}
        </p>
      </div>
    </>
  );
}

type Reading = Extract<PreferencesPackReading, { ok: true }>;

function ImportPane({
  t,
  lang,
  id,
  current,
  onApply,
  onReload,
  onClose,
}: PaneProps & Pick<PreferencesPackModalProps, "onApply" | "onReload" | "onClose"> & { id: string }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<PreferencesPackError | "unreadable" | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const [result, setResult] = useState<PreferencesPackResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** Goes up with every new input, so a slow file cannot replace a later one. */
  const attempt = useRef(0);
  const diff = reading && diffPreferencesPack(reading, current);

  // The control that led here is gone with its step, so the focus moves to the new one.
  const step = result ? "done" : reading ? "preview" : "input";
  const lastStep = useRef(step);
  useEffect(() => {
    if (lastStep.current === step) return;
    lastStep.current = step;
    (step === "input" ? textRef : headingRef).current?.focus();
  }, [step]);
  useEffect(
    () => () => {
      attempt.current += 1;
    },
    [],
  );

  const take = (input: string) => {
    attempt.current += 1;
    const next = readPreferencesPack(input);
    setProblem(next.ok ? null : next.error);
    setReading(next.ok ? next : null);
  };
  const takeFile = async (file: File) => {
    const mine = ++attempt.current;
    // Before it is read: the wrong file can be of any size.
    if (file.size > MAX_PREFERENCES_PACK_BYTES) return setProblem("too_large");
    const content = await file.text().catch(() => null);
    if (attempt.current !== mine) return;
    if (content === null) setProblem("unreadable");
    else take(content);
  };
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = event.clipboardData.getData("text");
    // A whole pack goes straight to the preview, and a huge text never reaches the field.
    const huge = isPreferencesPackTooLarge(pasted);
    if (text.trim() !== "" && !huge) return;
    event.preventDefault();
    if (!huge) setText(pasted);
    take(pasted);
  };
  const names = (keys: readonly PreferenceKey[]) => t.list(keys.map((key) => preferenceLabel(key, lang)));

  if (result) {
    const { saved, failed, afterReload } = result;
    return (
      <>
        <div className={`${BODY} flex flex-col gap-2`} data-testid="preferences-pack-done">
          <h3 ref={headingRef} tabIndex={-1} className={`${TITLE} flex items-center gap-2 outline-none`}>
            {saved.length > 0 ? (
              <Check size={16} weight="bold" aria-hidden="true" className="shrink-0 text-[var(--status-ok)]" />
            ) : (
              <Warning size={16} aria-hidden="true" className="shrink-0 text-[var(--status-danger)]" />
            )}
            {saved.length > 0 ? t.doneTitle(saved.length) : t.failedTitle}
          </h3>
          {failed.length > 0 && (
            <p
              data-testid="preferences-pack-failed"
              className="m-0 text-[12.5px] leading-[1.6] text-[var(--status-danger)]"
            >
              {t.failed(names(failed))}
            </p>
          )}
          {afterReload.length > 0 && (
            <p data-testid="preferences-pack-reload-hint" className={HINT}>
              {t.reloadHint(names(afterReload))}
            </p>
          )}
        </div>
        <div className={`${FOOTER} flex flex-col gap-2 sm:flex-row sm:justify-end`}>
          {afterReload.length > 0 && (
            <button
              type="button"
              data-testid="preferences-pack-reload"
              onClick={onReload}
              className={`btn-secondary ${BUTTON}`}
            >
              <ArrowClockwise size={15} aria-hidden="true" />
              {t.reload}
            </button>
          )}
          <button
            type="button"
            data-testid="preferences-pack-finish"
            onClick={onClose}
            className={`btn-primary ${BUTTON}`}
          >
            {t.done}
          </button>
        </div>
      </>
    );
  }

  if (diff) {
    const rows = (status: PreferenceDiffRow["status"]) => diff.rows.filter((row) => row.status === status);
    const { changed, unchanged, invalid } = diff.counts;
    return (
      <>
        <div className={BODY} data-testid="preferences-pack-preview">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h3 ref={headingRef} tabIndex={-1} className={`${TITLE} outline-none`}>
              {t.previewTitle}
            </h3>
            <button
              type="button"
              data-testid="preferences-pack-another"
              onClick={() => {
                setReading(null);
                setText("");
              }}
              className="btn-ghost h-8 [@media(hover:none)]:h-11"
            >
              {t.another}
            </button>
          </div>
          <p data-testid="preferences-pack-summary" className={HINT}>
            {summarizePreferencesPackDiff(diff, lang)}
          </p>

          {changed > 0 && (
            <>
              <h4 className={`${TITLE} mt-4`}>{t.changes}</h4>
              <ul data-testid="preferences-pack-changed" className={`${CARD} mt-2`}>
                {rows("changed").map(({ key, current: from, next }) => {
                  const [before, after] = [from, next].map((value) => formatPreferenceValue(key, value, lang));
                  return (
                    <li key={key} data-preference={key} className={ROW}>
                      <span className="text-[var(--ink-muted)]">{preferenceLabel(key, lang)}</span>
                      <span className="sr-only">{t.fromTo(before, after)}</span>
                      <span aria-hidden="true" className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                        <span className="text-[var(--ink-muted)]">{before}</span>
                        <ArrowRight size={12} className="shrink-0 text-[var(--ink-muted)]" />
                        <span className="font-medium text-[var(--ink)]">{after}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          {invalid > 0 && (
            <>
              <h4 className={`${TITLE} mt-4`}>{t.invalid}</h4>
              <p className={HINT}>{t.invalidHint}</p>
              <ul data-testid="preferences-pack-invalid" className={`${CARD} mt-2`}>
                {rows("invalid").map(({ key }) => (
                  <li key={key} data-preference={key} className={`${ROW} text-[var(--ink-secondary)]`}>
                    {preferenceLabel(key, lang)}
                  </li>
                ))}
              </ul>
            </>
          )}

          {unchanged > 0 && (
            <details className="mt-4" data-testid="preferences-pack-unchanged">
              <summary className="cursor-pointer py-1 text-[12.5px] text-[var(--ink-secondary)] [@media(hover:none)]:py-3">
                {t.unchanged(unchanged)}
              </summary>
              <ul className={`${CARD} mt-1`}>
                {rows("unchanged").map(({ key, next }) => (
                  <li key={key} data-preference={key} className={ROW}>
                    <span className="text-[var(--ink-muted)]">{preferenceLabel(key, lang)}</span>
                    <span className="text-[var(--ink)]">{formatPreferenceValue(key, next, lang)}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <div className={`${FOOTER} flex flex-col gap-2 sm:flex-row sm:justify-end`}>
          <button
            type="button"
            data-testid="preferences-pack-cancel"
            onClick={onClose}
            className={`btn-secondary ${BUTTON}`}
          >
            {t.cancel}
          </button>
          <button
            type="button"
            data-testid="preferences-pack-apply"
            disabled={changed === 0}
            onClick={() => setResult(onApply(planPreferencesPack(diff)))}
            className={`btn-primary ${BUTTON}`}
          >
            {changed === 0 ? t.nothing : t.apply(changed)}
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <div className={BODY}>
        <p className={HINT}>{t.importIntro}</p>
        <button
          type="button"
          data-testid="preferences-pack-choose"
          onClick={() => fileRef.current?.click()}
          className={`btn-secondary mt-3 ${BUTTON}`}
        >
          <FileArrowUp size={15} aria-hidden="true" />
          {t.chooseFile}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          data-testid="preferences-pack-file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void takeFile(file);
            // Lets the same file be chosen again after an error.
            event.target.value = "";
          }}
        />
        <label
          htmlFor={`${id}-text`}
          className="mt-4 block text-[12.5px] font-medium text-[var(--ink-secondary)]"
        >
          {t.pasteLabel}
        </label>
        <textarea
          ref={textRef}
          id={`${id}-text`}
          data-testid="preferences-pack-text"
          value={text}
          rows={8}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          aria-invalid={problem !== null || undefined}
          aria-describedby={problem ? `${id}-problem` : undefined}
          onPaste={onPaste}
          onChange={(event) => {
            setText(event.target.value);
            setProblem(null);
          }}
          className="field-input mt-1.5 block w-full min-w-0 resize-y px-2.5 py-2 font-mono-code text-[12px] [@media(hover:none)]:text-[16px]"
        />
        <div role="alert" className="mt-1.5 min-h-[20px]">
          {problem && (
            <p
              id={`${id}-problem`}
              data-testid="preferences-pack-problem"
              className="m-0 text-[12.5px] leading-[1.6] text-[var(--status-danger)]"
            >
              {problem === "unreadable" ? t.unreadable : describePreferencesPackError(problem, lang)}
            </p>
          )}
        </div>
      </div>
      <div className={`${FOOTER} flex flex-col gap-2 sm:flex-row sm:justify-end`}>
        <button
          type="button"
          data-testid="preferences-pack-cancel"
          onClick={onClose}
          className={`btn-secondary ${BUTTON}`}
        >
          {t.cancel}
        </button>
        <button
          type="button"
          data-testid="preferences-pack-read"
          onClick={() => take(text)}
          className={`btn-primary ${BUTTON}`}
        >
          {t.preview}
        </button>
      </div>
    </>
  );
}
