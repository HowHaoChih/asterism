import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ChangeEvent } from "react";
import { ArrowSquareOut } from "@phosphor-icons/react";
import {
  RELEASE_NOTES_MAX_IMPORT,
  RELEASE_NOTE_ALERTS,
  buildReleaseNotesTimeline,
  describeReleaseNotes,
  formatReleaseNotesDigest,
  needsAttention,
  parseReleaseNotesImport,
  releaseNotesCopy,
  releaseNotesFilename,
  toReleaseNoteRecord,
  type ReleaseNoteAlert,
  type ReleaseNoteLine,
  type ReleaseNoteRecord,
  type ReleaseNotesCopy,
  type ReleaseNotesEntry,
  type Repo,
  type SupportedLocale,
} from "@asterism/core";
import { downloadTextFile } from "../lib/download";
import { getReleaseNotesReader, subscribeReleaseNotesReader } from "../store/githubReleaseNotesReader";
import { DrawerSectionHeader, SECTION_STATUS_CLASS } from "./DrawerSectionHeader";
import { EditorialText } from "./EditorialText";

type Failure = "auth" | "rate_limit" | "forbidden" | "not_found" | "network" | "other";
type ImportFailure = "empty" | "too-large" | "unreadable";

/** The words of the controls; the labels of the notes come from core. */
interface SectionCopy {
  intro: string;
  show: string;
  hide: string;
  loading: string;
  offline: string;
  failed: Record<Failure, string>;
  load: string;
  reload: string;
  retry: string;
  none: string;
  attention: string;
  noAttention: string;
  allNotes: (tag: string) => string;
  notes: string;
  lessNotes: string;
  more: (count: number) => string;
  open: (tag: string) => string;
  truncated: string;
  paste: string;
  pasteLabel: string;
  pasteHint: string;
  pasteRead: string;
  file: string;
  pasteFailed: Record<ImportFailure, string>;
  pasted: string;
  copy: string;
  copied: string;
  copyFailed: string;
  download: string;
  downloaded: (filename: string) => string;
}

const COPY: Record<SupportedLocale, SectionCopy> = {
  "zh-TW": {
    intro: "看看最近改了什麼，並標出安全性、破壞性變更與遷移說明。",
    show: "展開版本說明",
    hide: "收合版本說明",
    loading: "正在讀取版本說明…",
    offline: "尚未連接 GitHub，所以不會送出請求。到「設定」連接後就能直接讀取，也可以在下方貼上內容。",
    failed: {
      auth: "GitHub 不接受目前的權杖。請到「設定」更新後再試。",
      rate_limit: "GitHub 的請求額度已用完，請稍後再試。",
      forbidden: "GitHub 拒絕了這個請求，目前的權杖可能沒有讀取權限。",
      not_found: "在 GitHub 找不到這個專案，或沒有權限讀取。",
      network: "連不到 GitHub。請確認網路後再試，或在下方貼上內容。",
      other: "讀不到版本說明，請稍後再試。",
    },
    load: "從 GitHub 讀取",
    reload: "重新讀取",
    retry: "再試一次",
    none: "這個專案沒有發布任何版本。有些專案只維護變更紀錄檔，可以在下方貼上。",
    attention: "只看升級前要注意的版本",
    noAttention: "這些版本都沒有標記。",
    allNotes: (tag) => `${tag} 的完整說明`,
    notes: "完整說明",
    lessNotes: "收合說明",
    more: (count) => `再顯示 ${count} 個版本`,
    open: (tag) => `在 GitHub 開啟 ${tag}`,
    truncated: "內容較長，這裡只顯示一部分。",
    paste: "貼上或開啟檔案",
    pasteLabel: "變更紀錄或版本資料",
    pasteHint: "支援有版本標題的 Markdown 變更紀錄，或 GitHub API 的 JSON，上限 2 MB。內容只在這台裝置上解析。",
    pasteRead: "解析內容",
    file: "選擇檔案",
    pasteFailed: {
      empty: "還沒有內容，請先貼上。",
      "too-large": "內容超過 2 MB。",
      unreadable: "找不到版本。請確認有像「## 1.2.0」的標題，或是 GitHub 的版本 JSON。",
    },
    pasted: "以下來自你提供的內容。",
    copy: "複製摘要",
    copied: "已複製 Markdown。",
    copyFailed: "無法複製，請改用下載。",
    download: "下載摘要",
    downloaded: (filename) => `已下載 ${filename}。`,
  },
  "zh-CN": {
    intro: "看看最近改了什么，并标出安全性、破坏性变更与迁移说明。",
    show: "展开版本说明",
    hide: "收起版本说明",
    loading: "正在读取版本说明…",
    offline: "尚未连接 GitHub，所以不会发送请求。到“设置”连接后就能直接读取，也可以在下方粘贴内容。",
    failed: {
      auth: "GitHub 不接受当前的令牌。请到“设置”更新后再试。",
      rate_limit: "GitHub 的请求额度已用完，请稍后再试。",
      forbidden: "GitHub 拒绝了这个请求，当前的令牌可能没有读取权限。",
      not_found: "在 GitHub 找不到这个项目，或没有权限读取。",
      network: "连不上 GitHub。请检查网络后再试，或在下方粘贴内容。",
      other: "读不到版本说明，请稍后再试。",
    },
    load: "从 GitHub 读取",
    reload: "重新读取",
    retry: "再试一次",
    none: "这个项目没有发布任何版本。有些项目只维护变更日志文件，可以在下方粘贴。",
    attention: "只看升级前要注意的版本",
    noAttention: "这些版本都没有标记。",
    allNotes: (tag) => `${tag} 的完整说明`,
    notes: "完整说明",
    lessNotes: "收起说明",
    more: (count) => `再显示 ${count} 个版本`,
    open: (tag) => `在 GitHub 打开 ${tag}`,
    truncated: "内容较长，这里只显示一部分。",
    paste: "粘贴或打开文件",
    pasteLabel: "变更日志或版本数据",
    pasteHint: "支持有版本标题的 Markdown 变更日志，或 GitHub API 的 JSON，上限 2 MB。内容只在这台设备上解析。",
    pasteRead: "解析内容",
    file: "选择文件",
    pasteFailed: {
      empty: "还没有内容，请先粘贴。",
      "too-large": "内容超过 2 MB。",
      unreadable: "找不到版本。请确认有像“## 1.2.0”的标题，或是 GitHub 的版本 JSON。",
    },
    pasted: "以下来自你提供的内容。",
    copy: "复制摘要",
    copied: "已复制 Markdown。",
    copyFailed: "无法复制，请改用下载。",
    download: "下载摘要",
    downloaded: (filename) => `已下载 ${filename}。`,
  },
  en: {
    intro: "See what changed lately, with security, breaking and migration notes marked.",
    show: "Show release notes",
    hide: "Hide release notes",
    loading: "Loading the release notes…",
    offline:
      "GitHub is not connected, so nothing is requested. Connect it in Settings to read the releases here, or paste them below.",
    failed: {
      auth: "GitHub does not accept the current token. Update it in Settings and try again.",
      rate_limit: "The GitHub request limit is used up. Try again later.",
      forbidden: "GitHub denied the request. The current token may not be allowed to read this project.",
      not_found: "GitHub has no such project, or the current token cannot see it.",
      network: "GitHub could not be reached. Check the connection and try again, or paste the notes below.",
      other: "The release notes could not be read. Try again later.",
    },
    load: "Load from GitHub",
    reload: "Reload",
    retry: "Try again",
    none: "This project has not published any releases. Some projects only keep a changelog file, which you can paste below.",
    attention: "Only releases to check before an upgrade",
    noAttention: "None of these releases is marked.",
    allNotes: (tag) => `Full notes of ${tag}`,
    notes: "Full notes",
    lessNotes: "Hide notes",
    more: (count) => `Show ${count} more`,
    open: (tag) => `Open ${tag} on GitHub`,
    truncated: "The notes are long, so only a part is shown here.",
    paste: "Paste or open a file",
    pasteLabel: "Changelog or release data",
    pasteHint:
      "Reads a Markdown changelog with version headings, or JSON from the GitHub API, up to 2 MB. It is only parsed on this device.",
    pasteRead: "Read the text",
    file: "Choose a file",
    pasteFailed: {
      empty: "There is no text yet. Paste some first.",
      "too-large": "The text is over 2 MB.",
      unreadable: 'No versions found. The text needs headings such as "## 1.2.0", or release JSON from GitHub.',
    },
    pasted: "This comes from the text you provided.",
    copy: "Copy digest",
    copied: "Copied as Markdown.",
    copyFailed: "Could not copy. Use the download instead.",
    download: "Download digest",
    downloaded: (filename) => `Downloaded ${filename}.`,
  },
  ja: {
    intro: "最近の変更を確認できます。セキュリティ、破壊的変更、移行の説明には印が付きます。",
    show: "リリースノートを表示",
    hide: "リリースノートを閉じる",
    loading: "リリースノートを読み込み中…",
    offline:
      "GitHub に接続していないため、リクエストは送信されません。設定で接続するとここで読めます。下に貼り付けることもできます。",
    failed: {
      auth: "現在のトークンは GitHub に受け付けられません。設定で更新してからもう一度お試しください。",
      rate_limit: "GitHub のリクエスト上限に達しました。しばらくしてからお試しください。",
      forbidden: "GitHub がリクエストを拒否しました。現在のトークンに読み取り権限がない可能性があります。",
      not_found: "GitHub にこのプロジェクトが見つからないか、閲覧する権限がありません。",
      network: "GitHub に接続できません。接続を確認してもう一度試すか、下に貼り付けてください。",
      other: "リリースノートを読み込めませんでした。しばらくしてからお試しください。",
    },
    load: "GitHub から読み込む",
    reload: "再読み込み",
    retry: "もう一度試す",
    none: "このプロジェクトには公開されたリリースがありません。変更履歴ファイルだけの場合は、下に貼り付けてください。",
    attention: "更新前に確認が必要なリリースのみ",
    noAttention: "印の付いたリリースはありません。",
    allNotes: (tag) => `${tag} の説明全文`,
    notes: "説明の全文",
    lessNotes: "説明を閉じる",
    more: (count) => `さらに ${count} 件を表示`,
    open: (tag) => `GitHub で ${tag} を開く`,
    truncated: "長いため、一部だけを表示しています。",
    paste: "貼り付けるかファイルを開く",
    pasteLabel: "変更履歴またはリリースのデータ",
    pasteHint:
      "バージョン見出しのある Markdown の変更履歴、または GitHub API の JSON に対応（上限 2 MB）。この端末でのみ解析されます。",
    pasteRead: "内容を解析",
    file: "ファイルを選択",
    pasteFailed: {
      empty: "内容がありません。先に貼り付けてください。",
      "too-large": "内容が 2 MB を超えています。",
      unreadable: "バージョンが見つかりません。「## 1.2.0」のような見出しか、GitHub のリリース JSON が必要です。",
    },
    pasted: "提供された内容を表示しています。",
    copy: "要約をコピー",
    copied: "Markdown をコピーしました。",
    copyFailed: "コピーできませんでした。ダウンロードをご利用ください。",
    download: "要約をダウンロード",
    downloaded: (filename) => `${filename} をダウンロードしました。`,
  },
  ko: {
    intro: "최근 변경 사항을 보고 보안, 호환성 변경, 마이그레이션 안내를 표시로 확인합니다.",
    show: "릴리스 노트 보기",
    hide: "릴리스 노트 접기",
    loading: "릴리스 노트를 불러오는 중…",
    offline:
      "GitHub에 연결되어 있지 않아 요청을 보내지 않습니다. 설정에서 연결하면 여기에서 읽을 수 있고, 아래에 붙여넣을 수도 있습니다.",
    failed: {
      auth: "GitHub에서 현재 토큰을 받아들이지 않습니다. 설정에서 바꾼 뒤 다시 시도하세요.",
      rate_limit: "GitHub 요청 한도를 모두 사용했습니다. 나중에 다시 시도하세요.",
      forbidden: "GitHub에서 요청을 거부했습니다. 현재 토큰에 읽기 권한이 없을 수 있습니다.",
      not_found: "GitHub에 이 프로젝트가 없거나 볼 권한이 없습니다.",
      network: "GitHub에 연결할 수 없습니다. 연결을 확인하고 다시 시도하거나 아래에 붙여넣으세요.",
      other: "릴리스 노트를 읽지 못했습니다. 나중에 다시 시도하세요.",
    },
    load: "GitHub에서 불러오기",
    reload: "다시 불러오기",
    retry: "다시 시도",
    none: "이 프로젝트에는 게시된 릴리스가 없습니다. 변경 기록 파일만 있는 경우 아래에 붙여넣을 수 있습니다.",
    attention: "업그레이드 전에 확인할 릴리스만",
    noAttention: "표시된 릴리스가 없습니다.",
    allNotes: (tag) => `${tag} 전체 설명`,
    notes: "전체 설명",
    lessNotes: "설명 접기",
    more: (count) => `${count}개 더 보기`,
    open: (tag) => `GitHub에서 ${tag} 열기`,
    truncated: "내용이 길어 일부만 표시합니다.",
    paste: "붙여넣기 또는 파일 열기",
    pasteLabel: "변경 기록 또는 릴리스 데이터",
    pasteHint:
      "버전 제목이 있는 Markdown 변경 기록이나 GitHub API의 JSON을 지원하며 최대 2MB입니다. 이 기기에서만 분석됩니다.",
    pasteRead: "내용 분석",
    file: "파일 선택",
    pasteFailed: {
      empty: "내용이 없습니다. 먼저 붙여넣으세요.",
      "too-large": "내용이 2MB를 넘습니다.",
      unreadable: '버전을 찾지 못했습니다. "## 1.2.0" 같은 제목이나 GitHub 릴리스 JSON이 필요합니다.',
    },
    pasted: "제공한 내용에서 가져왔습니다.",
    copy: "요약 복사",
    copied: "Markdown을 복사했습니다.",
    copyFailed: "복사하지 못했습니다. 다운로드를 이용하세요.",
    download: "요약 다운로드",
    downloaded: (filename) => `${filename} 파일을 다운로드했습니다.`,
  },
};

const FAILURES: ReadonlySet<unknown> = new Set(Object.keys(COPY.en.failed));

/** Only the kind of a failure is shown; its message could quote the request. */
const failureOf = (error: unknown): Failure => {
  const kind = (error as { kind?: unknown } | null)?.kind;
  return FAILURES.has(kind) ? (kind as Failure) : "other";
};

/** Releases shown at first, and added by each "show more". */
const PAGE = 5;

const BADGE_STYLE: Partial<Record<ReleaseNoteAlert, { color: string; backgroundColor: string }>> = {
  security: { color: "var(--status-danger)", backgroundColor: "var(--status-danger-soft)" },
  breaking: { color: "var(--status-warn)", backgroundColor: "var(--status-warn-soft)" },
};

const BUTTON = "h-8 max-w-full px-3 text-[12.5px] [@media(hover:none)]:h-11";

const alertsOf = (signals: readonly string[]) => RELEASE_NOTE_ALERTS.filter((id) => signals.includes(id));

function SignalBadges({ signals, labels }: { signals: readonly string[]; labels: ReleaseNotesCopy["signals"] }) {
  return alertsOf(signals).map((id) => (
    <span key={id} data-signal={id} className="badge-subtle" style={BADGE_STYLE[id]}>
      {labels[id]}
    </span>
  ));
}

/** The lines of the notes, with neighbouring items as one list. */
function NoteLines({ lines, labels }: { lines: readonly ReleaseNoteLine[]; labels: ReleaseNotesCopy["signals"] }) {
  const groups: ReleaseNoteLine[][] = [];
  for (const line of lines) {
    const last = groups.at(-1);
    if (line.kind === "item" && last?.[0].kind === "item") last.push(line);
    else groups.push([line]);
  }
  return groups.map((group, at) => {
    const { kind, text, signals } = group[0];
    if (kind === "item") {
      return (
        <ul key={at} className="m-0 list-disc space-y-1 pl-4">
          {group.map((line, i) => (
            <li key={i} className="[overflow-wrap:anywhere]">
              <EditorialText>{line.text}</EditorialText> <SignalBadges signals={line.signals} labels={labels} />
            </li>
          ))}
        </ul>
      );
    }
    if (kind === "heading") {
      return (
        <h5 key={at} className="m-0 pt-1 text-[12.5px] font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">
          <EditorialText>{text}</EditorialText>
        </h5>
      );
    }
    if (kind === "code") {
      return (
        <pre
          key={at}
          className="font-mono-code m-0 whitespace-pre-wrap rounded-[var(--radius-sm)] bg-[var(--surface-subtle)] px-2.5 py-2 text-[12px] [overflow-wrap:anywhere]"
        >
          {text}
        </pre>
      );
    }
    return (
      <p key={at} className="m-0 [overflow-wrap:anywhere]">
        <EditorialText>{text}</EditorialText> <SignalBadges signals={signals} labels={labels} />
      </p>
    );
  });
}

function Release({ release, copy, labels }: { release: ReleaseNotesEntry; copy: SectionCopy; labels: ReleaseNotesCopy }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { tagName, title, publishedAt, prerelease, author, url, signals, highlights, summary, lines } = release;
  // The summary or the marked notes already are all there is.
  const hasMore = lines.length > Math.max(1, highlights.length) || release.truncated || (lines[0]?.text ?? "") !== summary;
  // The padding on the right is for inline code, whose own padding reaches past a full line.
  return (
    <li
      data-release={tagName}
      tabIndex={-1}
      className="border-t border-solid border-[var(--divider)] py-3 pr-1.5 outline-offset-2 first:border-t-0 first:pt-0"
    >
      <h4 className="m-0 text-[13px] font-semibold leading-[1.45] text-[var(--ink)] [overflow-wrap:anywhere]">
        {url ? (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={copy.open(tagName)}
            className="inline-flex min-h-6 max-w-full items-center gap-1 text-[var(--ink)] underline decoration-[var(--border-strong)] underline-offset-2 [@media(hover:none)]:min-h-11"
          >
            <span className="min-w-0">{tagName}</span>
            <ArrowSquareOut size={12} aria-hidden="true" className="shrink-0" />
          </a>
        ) : (
          tagName
        )}
        {title && <span className="font-medium text-[var(--ink-secondary)]"> {title}</span>}
      </h4>
      <div className="tabular mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
        {publishedAt ? <time dateTime={publishedAt}>{publishedAt.slice(0, 10)}</time> : <span>{labels.undated}</span>}
        {author && <span className="[overflow-wrap:anywhere]">{author}</span>}
        {prerelease && <span className="badge-subtle">{labels.prerelease}</span>}
        <SignalBadges signals={signals} labels={labels.signals} />
      </div>
      {!open &&
        (highlights.length > 0 ? (
          <ul data-testid="release-highlights" className="m-0 mt-2 list-none space-y-1.5 p-0 text-[var(--ink-secondary)]">
            {highlights.map((line, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">
                <SignalBadges signals={line.signals} labels={labels.signals} />{" "}
                <EditorialText>{line.text}</EditorialText>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 mt-2 [overflow-wrap:anywhere]">
            {summary ? <EditorialText>{summary}</EditorialText> : labels.noNotes}
          </p>
        ))}
      {hasMore && (
        <>
          <button
            type="button"
            data-testid="release-notes-full"
            aria-expanded={open}
            aria-controls={`${id}-notes`}
            aria-label={open ? `${copy.lessNotes} — ${tagName}` : copy.allNotes(tagName)}
            onClick={() => setOpen(!open)}
            className={`btn-ghost -ml-3 mt-1 ${BUTTON}`}
          >
            {open ? copy.lessNotes : copy.notes}
          </button>
          <div id={`${id}-notes`} hidden={!open} className="mt-1 space-y-2 text-[var(--ink-secondary)]">
            {open && <NoteLines lines={lines} labels={labels.signals} />}
            {open && release.truncated && <p className="m-0 text-[var(--ink-muted)]">{copy.truncated}</p>}
          </div>
        </>
      )}
    </li>
  );
}

interface Loaded {
  records: ReleaseNoteRecord[];
  source: "github" | "json" | "changelog";
  /** When they were read; the age of the latest release counts from here. */
  at: number;
}

/** The recent releases of one repository, folded; nothing is requested before it is opened. Mount one per repo. */
export function ReleaseNotesSection({ repo, locale }: { repo: Repo; locale: SupportedLocale }) {
  const read = useSyncExternalStore(subscribeReleaseNotesReader, getReleaseNotesReader);
  const [expanded, setExpanded] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | Failure>("idle");
  const [pasting, setPasting] = useState(false);
  const [draft, setDraft] = useState("");
  const [pasteError, setPasteError] = useState<ImportFailure | null>(null);
  const [attention, setAttention] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const [message, setMessage] = useState("");
  const id = useId();
  const request = useRef<AbortController | null>(null);
  const results = useRef<HTMLDivElement | null>(null);
  /** The paste form while it is open. */
  const form = useRef<HTMLDivElement | null>(null);
  /** Counts what the reader asked to see; a file that finishes reading late is dropped. */
  const asked = useRef(0);
  /** What takes the focus once it is on the page: the results, or the release at this place. */
  const focusNext = useRef<"results" | number | null>(null);
  const lang = COPY[locale] ? locale : "en";
  const copy = COPY[lang];
  const labels = releaseNotesCopy(lang);

  useEffect(() => () => request.current?.abort(), []);
  // Without the connection its answer is no longer wanted either.
  useEffect(() => {
    if (read) return;
    request.current?.abort();
    setStatus("idle");
  }, [read]);
  // A layout effect: it runs only for the commit it belongs to. A passive effect still pending
  // from an earlier commit runs after the press, and would take the target before it is there.
  useLayoutEffect(() => {
    const target = focusNext.current;
    if (target === null) return;
    focusNext.current = null;
    const box = results.current;
    (typeof target === "number" ? box?.querySelectorAll<HTMLElement>("[data-release]")[target] : box)?.focus();
  });

  const timeline = useMemo(
    () =>
      loaded &&
      buildReleaseNotesTimeline(loaded.records, {
        fullName: repo.fullName,
        now: loaded.at,
        // The tags of a changelog file need not exist on GitHub.
        buildLinks: loaded.source !== "changelog",
      }),
    [loaded, repo.fullName],
  );
  const marked = useMemo(() => timeline?.releases.filter(needsAttention) ?? [], [timeline]);
  const listed = attention ? marked : (timeline?.releases ?? []);

  const accept = (next: Loaded) => {
    setLoaded(next);
    setAttention(false);
    setShown(PAGE);
    setMessage("");
  };

  const load = async () => {
    if (!read || status === "loading") return;
    const controller = new AbortController();
    request.current = controller;
    setStatus("loading");
    try {
      const releases = await read(repo.fullName, controller.signal);
      if (controller.signal.aborted) return;
      accept({ records: releases.map(toReleaseNoteRecord), source: "github", at: Date.now() });
      setStatus("idle");
    } catch (error) {
      if (!controller.signal.aborted) setStatus(failureOf(error));
    }
  };

  const toggle = () => {
    if (!expanded && !loaded) void load();
    setExpanded(!expanded);
  };

  const readText = (source: string, takeFocus = true) => {
    const result = parseReleaseNotesImport(source);
    setPasteError(result.ok ? null : result.error);
    if (!result.ok) return;
    // A request still under way must not replace what the reader just provided.
    request.current?.abort();
    setStatus("idle");
    accept({ records: result.records, source: result.format, at: Date.now() });
    setPasting(false);
    setDraft("");
    if (takeFocus) focusNext.current = "results";
  };

  const readFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // The same file can then be chosen again.
    input.value = "";
    if (!file) return;
    const turn = ++asked.current;
    if (file.size > RELEASE_NOTES_MAX_IMPORT) return setPasteError("too-large");
    const from = document.activeElement;
    try {
      const text = await file.text();
      if (turn !== asked.current) return;
      const at = document.activeElement;
      // The form goes away with the focus in it. Elsewhere it moves only if the reader has not.
      readText(text, !!form.current && (at === from || form.current.contains(at)));
    } catch {
      if (turn === asked.current) setPasteError("unreadable");
    }
  };

  const digest = () => formatReleaseNotesDigest({ ...timeline!, releases: listed }, { locale: lang });
  const copyDigest = async () => {
    try {
      await navigator.clipboard.writeText(digest());
      setMessage(copy.copied);
    } catch {
      setMessage(copy.copyFailed);
    }
  };
  const download = () => {
    const filename = releaseNotesFilename(timeline!);
    downloadTextFile({ filename, content: digest(), mimeType: "text/markdown;charset=utf-8" });
    setMessage(copy.downloaded(filename));
  };

  const failure = status === "idle" || status === "loading" ? null : status;
  return (
    <div data-testid="release-notes-section" lang={lang}>
      <DrawerSectionHeader
        title={labels.title}
        titleId={`${id}-title`}
        expanded={expanded}
        panelId={`${id}-panel`}
        toggleLabel={`${expanded ? copy.hide : copy.show} — ${labels.title}`}
        toggleTestId="release-notes-toggle"
        onToggle={toggle}
      >
        <p data-testid="release-notes-status" className={`tabular ${SECTION_STATUS_CLASS} text-[var(--ink-muted)]`}>
          {timeline ? describeReleaseNotes(timeline, lang) : copy.intro}
        </p>
      </DrawerSectionHeader>
      <div id={`${id}-panel`} hidden={!expanded} className="drawer-section-body">
        {expanded && (
          <div className="flex flex-col gap-3 text-[12px] leading-[1.5] text-[var(--ink-muted)]">
            <div role="status" data-testid="release-notes-notice" className="empty:hidden">
              {status === "loading" ? (
                <p className="m-0">{copy.loading}</p>
              ) : failure ? (
                <p className="m-0 text-[var(--status-warn)]">{copy.failed[failure]}</p>
              ) : loaded ? (
                loaded.source !== "github" && <p className="m-0">{copy.pasted}</p>
              ) : (
                !read && <p className="m-0">{copy.offline}</p>
              )}
            </div>
            {status === "loading" && !loaded && (
              <div aria-hidden="true">
                <div className="skeleton-line w-1/4" />
                <div className="skeleton-line mt-2.5 w-4/5" />
              </div>
            )}

            {timeline && (
              <div
                ref={results}
                role="group"
                aria-labelledby={`${id}-title`}
                tabIndex={-1}
                data-testid="release-notes-results"
                className="flex flex-col gap-3 rounded-[var(--radius-sm)] outline-offset-4"
              >
                {timeline.releases.length === 0 ? (
                  <p data-testid="release-notes-empty" className="m-0">
                    {copy.none}
                  </p>
                ) : (
                  <>
                    <label className="flex min-h-6 cursor-pointer items-center gap-2 text-[var(--ink-secondary)] [@media(hover:none)]:min-h-11">
                      <input
                        type="checkbox"
                        data-testid="release-notes-attention"
                        checked={attention}
                        onChange={() => {
                          setAttention(!attention);
                          setShown(PAGE);
                          setMessage("");
                        }}
                        className="m-0 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
                      />
                      <span className="min-w-0">{copy.attention}</span>
                    </label>
                    {listed.length === 0 ? (
                      <p data-testid="release-notes-unmarked" className="m-0">
                        {copy.noAttention}
                      </p>
                    ) : (
                      <ol data-testid="release-notes-list" className="m-0 list-none p-0">
                        {listed.slice(0, shown).map((release) => (
                          <Release key={release.tagName} release={release} copy={copy} labels={labels} />
                        ))}
                      </ol>
                    )}
                    {listed.length > shown && (
                      <button
                        type="button"
                        data-testid="release-notes-more"
                        onClick={() => {
                          focusNext.current = shown;
                          setShown(shown + PAGE);
                        }}
                        className={`btn-secondary self-start ${BUTTON}`}
                      >
                        {copy.more(Math.min(PAGE, listed.length - shown))}
                      </button>
                    )}
                    <p className="m-0">{labels.note}</p>
                    {listed.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          data-testid="release-notes-copy"
                          onClick={() => void copyDigest()}
                          className={`btn-secondary ${BUTTON}`}
                        >
                          {copy.copy}
                        </button>
                        <button
                          type="button"
                          data-testid="release-notes-download"
                          onClick={download}
                          className={`btn-ghost ${BUTTON}`}
                        >
                          {copy.download}
                        </button>
                        <p
                          role="status"
                          data-testid="release-notes-message"
                          className="m-0 min-w-0 basis-full [overflow-wrap:anywhere] empty:hidden"
                        >
                          {message}
                        </p>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {read && (
                <button
                  type="button"
                  data-testid="release-notes-load"
                  aria-disabled={status === "loading"}
                  onClick={() => {
                    if (status !== "loading") asked.current++;
                    void load();
                  }}
                  className={`btn-secondary ${BUTTON} aria-disabled:opacity-60`}
                >
                  {failure ? copy.retry : loaded?.source === "github" ? copy.reload : copy.load}
                </button>
              )}
              <button
                type="button"
                data-testid="release-notes-paste-toggle"
                aria-expanded={pasting}
                aria-controls={`${id}-paste`}
                onClick={() => {
                  setPasting(!pasting);
                  setPasteError(null);
                }}
                className={`${read ? "btn-ghost" : "btn-secondary"} ${BUTTON}`}
              >
                {copy.paste}
              </button>
            </div>
            <div id={`${id}-paste`} hidden={!pasting}>
              {pasting && (
                <div ref={form} className="flex flex-col gap-2">
                  <label htmlFor={`${id}-text`} className="font-medium text-[var(--ink-secondary)]">
                    {copy.pasteLabel}
                  </label>
                  <textarea
                    id={`${id}-text`}
                    data-testid="release-notes-text"
                    value={draft}
                    rows={5}
                    spellCheck={false}
                    aria-describedby={`${id}-hint`}
                    aria-invalid={pasteError ? true : undefined}
                    onChange={(event) => {
                      setDraft(event.target.value);
                      setPasteError(null);
                    }}
                    className="field-input font-mono-code w-full resize-y text-[13px]"
                  />
                  <p id={`${id}-hint`} className="m-0 [overflow-wrap:anywhere]">
                    {copy.pasteHint}
                  </p>
                  {pasteError && (
                    <p role="alert" data-testid="release-notes-paste-error" className="m-0 text-[var(--status-danger)]">
                      {copy.pasteFailed[pasteError]}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="release-notes-read"
                      onClick={() => {
                        asked.current++;
                        readText(draft);
                      }}
                      className={`btn-secondary ${BUTTON}`}
                    >
                      {copy.pasteRead}
                    </button>
                    <input
                      id={`${id}-file`}
                      data-testid="release-notes-file"
                      type="file"
                      accept=".md,.markdown,.txt,.json,text/markdown,text/plain,application/json"
                      onChange={(event) => void readFile(event)}
                      className="peer sr-only"
                    />
                    <label
                      htmlFor={`${id}-file`}
                      className={`btn-ghost ${BUTTON} peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--accent)]`}
                    >
                      {copy.file}
                    </label>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
