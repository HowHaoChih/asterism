/**
 * Curator digest studio: turns what was curated lately into a weekly or monthly issue, shows it
 * in three publishable formats and hands the chosen one to the clipboard or to a file.
 *
 * Masking, escaping and link checks belong to the core publisher. The preview is plain text in a
 * `<pre>`, exactly the bytes that are copied, so nothing in it can run. Private notes and the
 * reader's own handle stay out until they are asked for, and every opening starts that way again.
 */
import { useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, DownloadSimple, ShieldCheck, X } from "@phosphor-icons/react";
import {
  DIGEST_FORMATS,
  getDigestCopy,
  renderCuratorDigest,
  type CuratorDigestReport,
  type DigestFormat,
  type DigestLocale,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import "./mobile-tool-workspace.css";
import { downloadTextFile } from "../lib/download";
import { TabList, tabPanelProps } from "./TabList";

export type DigestIssue = "weekly" | "monthly";

export const DIGEST_ISSUE_DAYS = { weekly: 7, monthly: 30 } as const satisfies Record<
  DigestIssue,
  number
>;

const ISSUES = Object.keys(DIGEST_ISSUE_DAYS) as DigestIssue[];

/** What the dialog asks its host for. */
export interface DigestIssueRequest {
  windowDays: number;
  /** Blank for the default title. */
  title: string;
  /** Blank while the issue stays anonymous. */
  curatorHandle: string;
  includePersonalNotes: boolean;
}

interface StudioStrings {
  title: string;
  subtitle: string;
  close: string;
  issueLabel: string;
  issues: Record<DigestIssue, string>;
  titleLabel: string;
  sign: (handle: string) => string;
  signHint: string;
  notes: string;
  notesHint: string;
  notesNotInChat: string;
  formatLabel: string;
  formats: Record<DigestFormat, string>;
  previewLabel: string;
  repos: string;
  releases: string;
  minutes: string;
  masked: (count: number) => string;
  empty: Record<DigestIssue, string>;
  emptyHint: string;
  tryMonthly: string;
  copy: string;
  copied: string;
  copyFailed: string;
  download: string;
  downloaded: string;
  downloadFailed: string;
}

export const CURATOR_DIGEST_STUDIO_STRINGS: Record<DigestLocale, StudioStrings> = {
  "zh-TW": {
    title: "策展電子報工作室",
    subtitle: "把最近加星與保留的專案整理成一期刊物，預覽後複製或下載。",
    close: "關閉策展電子報工作室",
    issueLabel: "期別",
    issues: { weekly: "週報（7 天）", monthly: "月報（30 天）" },
    titleLabel: "本期標題",
    sign: (handle) => `以 @${handle} 署名`,
    signHint: "未勾選時保持匿名。",
    notes: "包含我的私人筆記",
    notesHint: "預設不會匯出。勾選後會寫進內容，疑似金鑰的文字仍會遮罩。",
    notesNotInChat: "團隊聊天格式不會包含筆記。",
    formatLabel: "輸出格式",
    formats: { editorial_markdown: "編輯 Markdown", team_chat: "團隊聊天", plain_text: "純文字" },
    previewLabel: "本期預覽",
    repos: "專案",
    releases: "版本發布",
    minutes: "閱讀分鐘",
    masked: (count) => `已遮罩疑似金鑰的文字：${count}`,
    empty: { weekly: "過去 7 天沒有新的策展項目", monthly: "過去 30 天沒有新的策展項目" },
    emptyHint: "替專案加星，或在探索中保留專案，之後就會出現在這裡。",
    tryMonthly: "改看月報",
    copy: "複製",
    copied: "已複製",
    copyFailed: "無法複製，請改用下載。",
    download: "下載",
    downloaded: "已開始下載",
    downloadFailed: "下載失敗，請再試一次。",
  },
  "zh-CN": {
    title: "策展通讯工作室",
    subtitle: "把最近加星与保留的项目整理成一期通讯，预览后复制或下载。",
    close: "关闭策展通讯工作室",
    issueLabel: "期别",
    issues: { weekly: "周报（7 天）", monthly: "月报（30 天）" },
    titleLabel: "本期标题",
    sign: (handle) => `以 @${handle} 署名`,
    signHint: "未勾选时保持匿名。",
    notes: "包含我的私人笔记",
    notesHint: "默认不会导出。勾选后会写进内容，疑似密钥的文字仍会遮盖。",
    notesNotInChat: "团队聊天格式不会包含笔记。",
    formatLabel: "输出格式",
    formats: { editorial_markdown: "编辑 Markdown", team_chat: "团队聊天", plain_text: "纯文本" },
    previewLabel: "本期预览",
    repos: "项目",
    releases: "版本发布",
    minutes: "阅读分钟",
    masked: (count) => `已遮盖疑似密钥的文字：${count}`,
    empty: { weekly: "过去 7 天没有新的策展项目", monthly: "过去 30 天没有新的策展项目" },
    emptyHint: "给项目加星，或在探索中保留项目，之后就会出现在这里。",
    tryMonthly: "改看月报",
    copy: "复制",
    copied: "已复制",
    copyFailed: "无法复制，请改用下载。",
    download: "下载",
    downloaded: "已开始下载",
    downloadFailed: "下载失败，请重试。",
  },
  en: {
    title: "Curator digest studio",
    subtitle: "Turn what you starred and kept lately into an issue, then copy or download it.",
    close: "Close curator digest studio",
    issueLabel: "Issue",
    issues: { weekly: "Weekly (7 days)", monthly: "Monthly (30 days)" },
    titleLabel: "Issue title",
    sign: (handle) => `Sign as @${handle}`,
    signHint: "The issue stays anonymous while this is off.",
    notes: "Include my private notes",
    notesHint: "Never exported by default. When on, text that looks like a key is still masked.",
    notesNotInChat: "The team chat format never contains notes.",
    formatLabel: "Output format",
    formats: {
      editorial_markdown: "Editorial Markdown",
      team_chat: "Team chat",
      plain_text: "Plain text",
    },
    previewLabel: "Issue preview",
    repos: "Repositories",
    releases: "Releases",
    minutes: "Minutes to read",
    masked: (count) => `Masked text that looks like a key: ${count}`,
    empty: {
      weekly: "Nothing new curated in the last 7 days",
      monthly: "Nothing new curated in the last 30 days",
    },
    emptyHint: "Star a repository, or keep one in Explore, and it will show up here.",
    tryMonthly: "Try the monthly issue",
    copy: "Copy",
    copied: "Copied",
    copyFailed: "Could not copy. Download the file instead.",
    download: "Download",
    downloaded: "Download started",
    downloadFailed: "The download failed. Try again.",
  },
  ja: {
    title: "キュレーションダイジェスト工房",
    subtitle: "最近スターや保存をしたプロジェクトを 1 号にまとめ、コピーまたはダウンロードします。",
    close: "キュレーションダイジェスト工房を閉じる",
    issueLabel: "号の種類",
    issues: { weekly: "週刊（7 日間）", monthly: "月刊（30 日間）" },
    titleLabel: "号のタイトル",
    sign: (handle) => `@${handle} として署名する`,
    signHint: "オフのときは匿名のままです。",
    notes: "個人メモを含める",
    notesHint: "初期設定では書き出しません。オンにしても、鍵のような文字列は伏せられます。",
    notesNotInChat: "チームチャット形式にメモは含まれません。",
    formatLabel: "出力形式",
    formats: {
      editorial_markdown: "編集用 Markdown",
      team_chat: "チームチャット",
      plain_text: "プレーンテキスト",
    },
    previewLabel: "この号のプレビュー",
    repos: "プロジェクト",
    releases: "リリース",
    minutes: "読了目安（分）",
    masked: (count) => `伏せた鍵のような文字列：${count}`,
    empty: {
      weekly: "直近 7 日間に新しい項目はありません",
      monthly: "直近 30 日間に新しい項目はありません",
    },
    emptyHint: "プロジェクトにスターを付けるか、探索で保存すると、ここに表示されます。",
    tryMonthly: "月刊を見る",
    copy: "コピー",
    copied: "コピーしました",
    copyFailed: "コピーできませんでした。ダウンロードしてください。",
    download: "ダウンロード",
    downloaded: "ダウンロードを開始しました",
    downloadFailed: "ダウンロードに失敗しました。もう一度お試しください。",
  },
  ko: {
    title: "큐레이션 다이제스트 스튜디오",
    subtitle: "최근 스타하거나 보관한 프로젝트를 한 호로 엮어 복사하거나 다운로드하세요.",
    close: "큐레이션 다이제스트 스튜디오 닫기",
    issueLabel: "발행 주기",
    issues: { weekly: "주간(7일)", monthly: "월간(30일)" },
    titleLabel: "이번 호 제목",
    sign: (handle) => `@${handle} 이름으로 서명`,
    signHint: "꺼져 있으면 익명으로 유지됩니다.",
    notes: "내 비공개 메모 포함",
    notesHint: "기본적으로 내보내지 않습니다. 켜더라도 키처럼 보이는 글자는 가려집니다.",
    notesNotInChat: "팀 채팅 형식에는 메모가 포함되지 않습니다.",
    formatLabel: "출력 형식",
    formats: {
      editorial_markdown: "편집용 Markdown",
      team_chat: "팀 채팅",
      plain_text: "일반 텍스트",
    },
    previewLabel: "이번 호 미리보기",
    repos: "프로젝트",
    releases: "릴리스",
    minutes: "읽는 시간(분)",
    masked: (count) => `가려진 키 형태의 글자: ${count}`,
    empty: {
      weekly: "최근 7일 동안 새로 큐레이션한 항목이 없습니다",
      monthly: "최근 30일 동안 새로 큐레이션한 항목이 없습니다",
    },
    emptyHint: "프로젝트에 스타를 주거나 탐색에서 보관하면 여기에 나타납니다.",
    tryMonthly: "월간 호 보기",
    copy: "복사",
    copied: "복사했습니다",
    copyFailed: "복사할 수 없습니다. 파일로 다운로드하세요.",
    download: "다운로드",
    downloaded: "다운로드를 시작했습니다",
    downloadFailed: "다운로드하지 못했습니다. 다시 시도하세요.",
  },
};

const FILE: Record<DigestFormat, { suffix: string; mimeType: string }> = {
  editorial_markdown: { suffix: ".md", mimeType: "text/markdown;charset=utf-8" },
  team_chat: { suffix: "-chat.txt", mimeType: "text/plain;charset=utf-8" },
  plain_text: { suffix: ".txt", mimeType: "text/plain;charset=utf-8" },
};

/** Built from the issue and its last day only, so no title can put a path into a file name. */
export function digestFilename(
  issue: DigestIssue,
  format: DigestFormat,
  periodEndIso: string,
): string {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(periodEndIso)?.[0];
  return `asterism-digest-${issue}${day ? `-${day}` : ""}${FILE[format].suffix}`;
}

type Status = "copied" | "copyFailed" | "downloaded" | "downloadFailed";

export interface CuratorDigestStudioModalProps {
  /** Any locale; one without texts falls back to English. */
  locale: string;
  /** The reader's login, offered as the signature. Without one the choice is left out. */
  handle?: string;
  onBuild: (request: DigestIssueRequest) => CuratorDigestReport;
  onClose: () => void;
}

/** Mounted once per opening, which also restores the private defaults. */
export function CuratorDigestStudioModal({
  locale,
  handle,
  onBuild,
  onClose,
}: CuratorDigestStudioModalProps) {
  const digestCopy = getDigestCopy(locale);
  const t = CURATOR_DIGEST_STUDIO_STRINGS[digestCopy.locale];
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });

  const [issue, setIssue] = useState<DigestIssue>("weekly");
  const [title, setTitle] = useState("");
  const [signed, setSigned] = useState(false);
  const [includePersonalNotes, setIncludePersonalNotes] = useState(false);
  const [format, setFormat] = useState<DigestFormat>("editorial_markdown");
  /** Belongs to one text: any change of the issue makes it outdated. */
  const [result, setResult] = useState<{ status: Status; text: string } | null>(null);

  const windowDays = DIGEST_ISSUE_DAYS[issue];
  const report = useMemo(
    () =>
      onBuild({
        windowDays,
        title: title.trim(),
        curatorHandle: signed && handle ? handle : "",
        includePersonalNotes,
      }),
    [onBuild, windowDays, title, signed, handle, includePersonalNotes],
  );
  const text = useMemo(
    () => renderCuratorDigest(report, format, { includePersonalNotes }),
    [report, format, includePersonalNotes],
  );
  const isEmpty = report.includedRepoCount + report.includedReleaseCount === 0;
  const status = result?.text === text ? result.status : null;

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult({ status: "copied", text });
    } catch {
      setResult({ status: "copyFailed", text });
    }
  };

  const download = () => {
    try {
      downloadTextFile({
        filename: digestFilename(issue, format, report.periodEndIso),
        content: text,
        mimeType: FILE[format].mimeType,
      });
      setResult({ status: "downloaded", text });
    } catch {
      setResult({ status: "downloadFailed", text });
    }
  };

  const issueRef = useRef<HTMLDivElement>(null);
  const showMonthly = () => {
    setIssue("monthly");
    // The button leaves with the empty state, so the focus moves to the choice it made.
    issueRef.current?.querySelector<HTMLElement>('[value="monthly"]')?.focus();
  };

  const option = (
    name: string,
    label: string,
    hint: string,
    checked: boolean,
    onChange: (checked: boolean) => void,
  ) => (
    <div className="flex min-w-0 items-start gap-2.5">
      <input
        id={`${id}-${name}`}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        aria-describedby={`${id}-${name}-hint`}
        data-testid={`curator-digest-${name}`}
        className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
      />
      <div className="min-w-0">
        <label
          htmlFor={`${id}-${name}`}
          className="block cursor-pointer text-[13px] font-medium text-[var(--ink)] [overflow-wrap:anywhere]"
        >
          {label}
        </label>
        <p
          id={`${id}-${name}-hint`}
          className="m-0 text-[12px] leading-[1.5] text-[var(--ink-muted)]"
        >
          {hint}
        </p>
      </div>
    </div>
  );

  return createPortal(
    <div className="mobile-tool-workspace fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-heading`}
        lang={digestCopy.locale}
        data-testid="curator-digest-studio"
        tabIndex={-1}
        data-mobile="page"
        className="dialog-surface relative flex max-h-full w-full max-w-[820px] flex-col overflow-hidden sm:h-[760px]"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2
            id={`${id}-heading`}
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {t.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
            style={{ padding: 0 }}
            aria-label={t.close}
            title={t.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6">
          <p className="m-0 text-[12.5px] leading-[1.6] text-[var(--ink-muted)]">{t.subtitle}</p>

          <div className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <span
                id={`${id}-issue`}
                className="text-[12.5px] font-medium text-[var(--ink-secondary)]"
              >
                {t.issueLabel}
              </span>
              <div
                ref={issueRef}
                role="radiogroup"
                aria-labelledby={`${id}-issue`}
                className="flex min-h-9 flex-wrap items-center gap-x-5 gap-y-2"
              >
                {ISSUES.map((value) => (
                  <label
                    key={value}
                    className="flex min-w-0 cursor-pointer items-center gap-2 text-[13px] text-[var(--ink)]"
                  >
                    <input
                      type="radio"
                      name={`${id}-issue`}
                      value={value}
                      checked={issue === value}
                      onChange={() => setIssue(value)}
                      data-testid={`curator-digest-issue-${value}`}
                      className="m-0 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
                    />
                    {t.issues[value]}
                  </label>
                ))}
              </div>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5">
              <label
                htmlFor={`${id}-title`}
                className="text-[12.5px] font-medium text-[var(--ink-secondary)]"
              >
                {t.titleLabel}
              </label>
              <input
                id={`${id}-title`}
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder={digestCopy.defaultTitle(windowDays)}
                maxLength={160}
                data-testid="curator-digest-title"
                className="field-input w-full min-w-0 text-[13px]"
              />
            </div>

            {option("notes", t.notes, t.notesHint, includePersonalNotes, setIncludePersonalNotes)}
            {handle && option("sign", t.sign(handle), t.signHint, signed, setSigned)}
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            <TabList<DigestFormat>
              ariaLabel={t.formatLabel}
              items={DIGEST_FORMATS.map((value) => ({ id: value, label: t.formats[value] }))}
              activeId={format}
              onSelect={setFormat}
              panelIdPrefix={id}
              className="flex flex-wrap gap-x-5 border-0 border-b border-solid border-[var(--divider)]"
            />
            <div {...tabPanelProps(id, format)} className="flex min-w-0 flex-col gap-3">
              {isEmpty ? (
                <div
                  data-testid="curator-digest-empty"
                  className="flex flex-col items-center px-4 py-12 text-center text-[13px] leading-[1.6] text-[var(--ink-muted)]"
                >
                  <p className="m-0 font-medium text-[var(--ink)]">{t.empty[issue]}</p>
                  <p className="m-0 mt-1">{t.emptyHint}</p>
                  {issue === "weekly" && (
                    <button
                      type="button"
                      onClick={showMonthly}
                      data-testid="curator-digest-try-monthly"
                      className="btn-secondary mt-4 h-9 [@media(hover:none)]:h-11"
                    >
                      {t.tryMonthly}
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <dl
                    data-testid="curator-digest-stats"
                    className="m-0 flex flex-wrap gap-x-5 gap-y-1 text-[12px]"
                  >
                    {(
                      [
                        [t.repos, report.includedRepoCount],
                        [t.releases, report.includedReleaseCount],
                        [t.minutes, report.estimatedReadMinutes],
                      ] as const
                    ).map(([label, value]) => (
                      <div key={label} className="flex items-baseline gap-1.5">
                        <dt className="text-[var(--ink-muted)]">{label}</dt>
                        <dd className="tabular m-0 font-semibold text-[var(--ink)]">
                          {value.toLocaleString(digestCopy.locale)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {report.redactedSecretCount > 0 && (
                    <p
                      data-testid="curator-digest-masked"
                      className="m-0 flex items-center gap-1.5 text-[12px] text-[var(--ink-secondary)]"
                    >
                      <ShieldCheck size={14} aria-hidden="true" className="shrink-0" />
                      {t.masked(report.redactedSecretCount)}
                    </p>
                  )}
                  {includePersonalNotes && format === "team_chat" && (
                    <p
                      data-testid="curator-digest-notes-chat"
                      className="m-0 text-[12px] text-[var(--ink-secondary)]"
                    >
                      {t.notesNotInChat}
                    </p>
                  )}
                  <pre
                    tabIndex={0}
                    role="region"
                    aria-label={t.previewLabel}
                    data-testid="curator-digest-preview"
                    className="m-0 max-h-[48vh] min-h-[180px] min-w-0 overflow-y-auto whitespace-pre-wrap rounded-[var(--radius-md)] border border-solid border-[var(--border)] bg-[var(--surface-subtle)] p-3 font-mono-code text-[12px] leading-[1.6] text-[var(--ink)] [overflow-wrap:anywhere]"
                  >
                    {text}
                  </pre>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-0 border-t border-solid border-[var(--divider)] px-4 py-3 sm:px-6">
          <p
            role="status"
            data-testid="curator-digest-status"
            className="m-0 min-h-[18px] min-w-0 flex-1 basis-full text-[12px] leading-[1.5] sm:basis-0"
            style={{
              color:
                status === "copyFailed" || status === "downloadFailed"
                  ? "var(--status-danger)"
                  : "var(--ink-muted)",
            }}
          >
            {status && t[status]}
          </p>
          <button
            type="button"
            onClick={() => void copyText()}
            disabled={isEmpty}
            data-testid="curator-digest-copy"
            className="btn-secondary h-9 max-sm:flex-1 [@media(hover:none)]:h-11"
          >
            {status === "copied" ? (
              <Check size={15} weight="bold" aria-hidden="true" />
            ) : (
              <Copy size={15} aria-hidden="true" />
            )}
            {t.copy}
          </button>
          <button
            type="button"
            onClick={download}
            disabled={isEmpty}
            data-testid="curator-digest-download"
            className="btn-primary h-9 max-sm:flex-1 [@media(hover:none)]:h-11"
          >
            <DownloadSimple size={15} aria-hidden="true" />
            {t.download}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
