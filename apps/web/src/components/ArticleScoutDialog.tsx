import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, Trash, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";

/**
 * ArticleScoutDialog — surface the GitHub repos and curator accounts mentioned
 * in an arbitrary article, awesome list, newsletter or discussion thread.
 *
 * The extraction engine lives outside of this file (see the parser that mirrors
 * these shapes). The dialog stays a pure view over the `onExtract` contract so
 * it can be wired in later without touching the component.
 */

export interface ScoutedRepoItem {
  fullName: string;
  owner: string;
  repo: string;
  normalizedUrl: string;
  mentionCount: number;
}

export interface ScoutedCuratorItem {
  login: string;
  profileUrl: string;
  mentionCount: number;
  mentionedRepos: readonly string[];
}

export interface ScoutExtractOutput {
  repos: readonly ScoutedRepoItem[];
  curators: readonly ScoutedCuratorItem[];
  truncated: boolean;
  stats: {
    totalRepoMentions: number;
    uniqueRepos: number;
    uniqueCurators: number;
    ignoredCount: number;
  };
}

export type ScoutSubmitResult = number | void;

export interface ArticleScoutDialogProps {
  open: boolean;
  locale?: string;
  onExtract: (rawText: string) => ScoutExtractOutput;
  /** May return how many were really new; otherwise every selected one counts. */
  onAddRepos?: (fullNames: string[]) => ScoutSubmitResult | Promise<ScoutSubmitResult>;
  onFollowCurators?: (logins: string[]) => ScoutSubmitResult | Promise<ScoutSubmitResult>;
  onClose: () => void;
}

type ScoutLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";
type ScoutTab = "repos" | "curators";

interface ScoutCopy {
  title: string;
  subtitle: string;
  close: string;
  pasteLabel: string;
  pastePlaceholder: string;
  clear: string;
  selectAll: string;
  deselectAll: string;
  selectScopeHint: string;
  reposTab: string;
  curatorsTab: string;
  reposFound: (n: number) => string;
  curatorsFound: (n: number) => string;
  truncated: string;
  emptyRepos: string;
  emptyCurators: string;
  mentionCount: (n: number) => string;
  representativeRepos: (n: number) => string;
  selectRepo: (name: string) => string;
  selectCurator: (login: string) => string;
  openRepo: (name: string) => string;
  openCurator: (login: string) => string;
  addRepos: (n: number) => string;
  followCurators: (n: number) => string;
  addDone: (n: number) => string;
  followDone: (n: number) => string;
  extractError: string;
}

const COPY: Record<ScoutLocale, ScoutCopy> = {
  "zh-TW": {
    title: "文章偵察",
    subtitle: "貼上技術文章、Awesome List、電子報或討論串，列出其中出現的 GitHub 專案與伯樂帳號。",
    close: "關閉",
    pasteLabel: "貼上文章內容",
    pastePlaceholder: "在此貼上文章、issue 清單或電子報內容…",
    clear: "清空",
    selectAll: "全選",
    deselectAll: "取消全選",
    selectScopeHint: "全選／取消全選作用於目前分頁的結果。",
    reposTab: "專案",
    curatorsTab: "伯樂",
    reposFound: (n) => `發現 ${n} 個專案`,
    curatorsFound: (n) => `發現 ${n} 位伯樂`,
    truncated: "貼上內容較長，結果已截斷，僅顯示部分項目。",
    emptyRepos: "尚未從貼上內容中解析出任何專案。",
    emptyCurators: "尚未從貼上內容中解析出任何伯樂帳號。",
    mentionCount: (n) => `提及 ${n} 次`,
    representativeRepos: (n) => `代表專案 ${n} 個`,
    selectRepo: (name) => `選取專案 ${name}`,
    selectCurator: (login) => `選取伯樂 ${login}`,
    openRepo: (name) => `在 GitHub 開啟 ${name}`,
    openCurator: (login) => `在 GitHub 開啟 ${login}`,
    addRepos: (n) => `收錄已選專案 (${n})`,
    followCurators: (n) => `追蹤已選伯樂 (${n})`,
    addDone: (n) => `已收錄 ${n} 個專案。`,
    followDone: (n) => `已追蹤 ${n} 位伯樂。`,
    extractError: "解析貼上內容時發生錯誤，請稍後再試。",
  },
  "zh-CN": {
    title: "文章侦察",
    subtitle: "粘贴技术文章、Awesome List、电子报或讨论串，列出其中出现的 GitHub 项目与伯乐账号。",
    close: "关闭",
    pasteLabel: "粘贴文章内容",
    pastePlaceholder: "在此粘贴文章、issue 清单或电子报内容…",
    clear: "清空",
    selectAll: "全选",
    deselectAll: "取消全选",
    selectScopeHint: "全选／取消全选作用于当前分页的结果。",
    reposTab: "项目",
    curatorsTab: "伯乐",
    reposFound: (n) => `发现 ${n} 个项目`,
    curatorsFound: (n) => `发现 ${n} 位伯乐`,
    truncated: "粘贴内容较长，结果已截断，仅显示部分条目。",
    emptyRepos: "尚未从粘贴内容中解析出任何项目。",
    emptyCurators: "尚未从粘贴内容中解析出任何伯乐账号。",
    mentionCount: (n) => `提及 ${n} 次`,
    representativeRepos: (n) => `代表项目 ${n} 个`,
    selectRepo: (name) => `选取项目 ${name}`,
    selectCurator: (login) => `选取伯乐 ${login}`,
    openRepo: (name) => `在 GitHub 打开 ${name}`,
    openCurator: (login) => `在 GitHub 打开 ${login}`,
    addRepos: (n) => `收录已选项目 (${n})`,
    followCurators: (n) => `追踪已选伯乐 (${n})`,
    addDone: (n) => `已收录 ${n} 个项目。`,
    followDone: (n) => `已追踪 ${n} 位伯乐。`,
    extractError: "解析粘贴内容时发生错误，请稍后再试。",
  },
  en: {
    title: "Article Scout",
    subtitle:
      "Paste an article, awesome list, newsletter or discussion thread to surface the GitHub repos and curator accounts it mentions.",
    close: "Close",
    pasteLabel: "Article text",
    pastePlaceholder: "Paste the article, issue list or newsletter here…",
    clear: "Clear",
    selectAll: "Select all",
    deselectAll: "Deselect all",
    selectScopeHint: "Select all / Deselect all applies to the results of the current tab.",
    reposTab: "Repos",
    curatorsTab: "Curators",
    reposFound: (n) => `${n} repos found`,
    curatorsFound: (n) => `${n} curators found`,
    truncated: "The pasted text is long, so the result list was truncated to the top items.",
    emptyRepos: "No repos found in the pasted text yet.",
    emptyCurators: "No curator accounts found in the pasted text yet.",
    mentionCount: (n) => `${n} mentions`,
    representativeRepos: (n) => `${n} represented repos`,
    selectRepo: (name) => `Select repo ${name}`,
    selectCurator: (login) => `Select curator ${login}`,
    openRepo: (name) => `Open ${name} on GitHub`,
    openCurator: (login) => `Open ${login} on GitHub`,
    addRepos: (n) => `Add selected repos (${n})`,
    followCurators: (n) => `Follow selected curators (${n})`,
    addDone: (n) => `Added ${n} repos.`,
    followDone: (n) => `Following ${n} curators.`,
    extractError: "Parsing the pasted text failed. Please try again.",
  },
  ja: {
    title: "記事スカウト",
    subtitle:
      "記事・Awesome List・ニュースレター・議論スレッドを貼り付けると、言及された GitHub リポジトリとキュレーターを一覧表示します。",
    close: "閉じる",
    pasteLabel: "記事本文を貼り付け",
    pastePlaceholder: "記事・issue リスト・ニュースレターをここに貼り付け…",
    clear: "クリア",
    selectAll: "すべて選択",
    deselectAll: "選択解除",
    selectScopeHint: "「すべて選択／選択解除」は現在のタブの結果に適用されます。",
    reposTab: "リポジトリ",
    curatorsTab: "キュレーター",
    reposFound: (n) => `${n} 件のリポジトリを検出`,
    curatorsFound: (n) => `${n} 人のキュレーターを検出`,
    truncated: "貼り付けた内容が長いため、結果は上位のみに切り詰められました。",
    emptyRepos: "貼り付けた内容からリポジトリがまだ見つかっていません。",
    emptyCurators: "貼り付けた内容からキュレーターがまだ見つかっていません。",
    mentionCount: (n) => `言及 ${n} 回`,
    representativeRepos: (n) => `代表リポジトリ ${n} 件`,
    selectRepo: (name) => `リポジトリ ${name} を選択`,
    selectCurator: (login) => `キュレーター ${login} を選択`,
    openRepo: (name) => `${name} を GitHub で開く`,
    openCurator: (login) => `${login} を GitHub で開く`,
    addRepos: (n) => `選択したリポジトリを追加 (${n})`,
    followCurators: (n) => `選択したキュレーターをフォロー (${n})`,
    addDone: (n) => `${n} 件のリポジトリを追加しました。`,
    followDone: (n) => `${n} 人のキュレーターをフォローしました。`,
    extractError: "貼り付けた内容の解析に失敗しました。もう一度お試しください。",
  },
  ko: {
    title: "아티클 스카우트",
    subtitle:
      "아티클, 애스컴 리스트, 뉴스레터 또는 토론 스레드를 붙여넣으면 언급된 GitHub 저장소와 큐레이터 계정을 찾아냅니다.",
    close: "닫기",
    pasteLabel: "아티클 내용 붙여넣기",
    pastePlaceholder: "여기에 아티클, 이슈 목록 또는 뉴스레터를 붙여넣으세요…",
    clear: "지우기",
    selectAll: "전체 선택",
    deselectAll: "선택 해제",
    selectScopeHint: "전체 선택／선택 해제는 현재 탭의 결과에 적용됩니다.",
    reposTab: "저장소",
    curatorsTab: "큐레이터",
    reposFound: (n) => `저장소 ${n}개 발견`,
    curatorsFound: (n) => `큐레이터 ${n}명 발견`,
    truncated: "붙여넣은 내용이 길어 결과가 상위 항목으로 잘렸습니다.",
    emptyRepos: "붙여넣은 내용에서 아직 저장소를 찾지 못했습니다.",
    emptyCurators: "붙여넣은 내용에서 아직 큐레이터 계정을 찾지 못했습니다.",
    mentionCount: (n) => `언급 ${n}회`,
    representativeRepos: (n) => `대표 저장소 ${n}개`,
    selectRepo: (name) => `저장소 ${name} 선택`,
    selectCurator: (login) => `큐레이터 ${login} 선택`,
    openRepo: (name) => `GitHub에서 ${name} 열기`,
    openCurator: (login) => `GitHub에서 ${login} 열기`,
    addRepos: (n) => `선택한 저장소 담기 (${n})`,
    followCurators: (n) => `선택한 큐레이터 팔로우 (${n})`,
    addDone: (n) => `저장소 ${n}개를 담았습니다.`,
    followDone: (n) => `큐레이터 ${n}명을 팔로우합니다.`,
    extractError: "붙여넣은 내용을 해석하지 못했습니다. 다시 시도해 주세요.",
  },
};

const SUPPORTED_LOCALES: readonly ScoutLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];

function resolveScoutLocale(locale?: string): ScoutLocale {
  if (!locale) return "zh-TW";
  const exact = SUPPORTED_LOCALES.find((candidate) => candidate === locale);
  if (exact) return exact;
  const base = locale.split("-")[0]?.toLowerCase() ?? "";
  const byBase = SUPPORTED_LOCALES.find((candidate) => candidate.split("-")[0] === base);
  // Unknown locales fall back to English, as the spec requires.
  return byBase ?? "en";
}

/** Only plain https://github.com/owner/repo links may leave the app. */
const REPO_URL_PATTERN = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\/([A-Za-z0-9._-]+?)\/?$/;
const PROFILE_URL_PATTERN = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)\/?$/;

/**
 * Only a candidate that already points at the very same GitHub page may become a
 * link. Anything else (javascript:, another host, another path) is dropped and
 * rendered as plain text — never as an outbound href.
 */
function safeRepoUrl(candidate: string, owner: string, repo: string): string | null {
  const match = REPO_URL_PATTERN.exec(candidate ?? "");
  if (match && match[1] === owner && match[2] === repo) return candidate;
  // A parser may omit the URL entirely; rebuild it from the validated identifiers.
  if (typeof candidate === "string" && candidate.trim() === "") {
    const derived = `https://github.com/${owner}/${repo}`;
    return REPO_URL_PATTERN.test(derived) ? derived : null;
  }
  return null;
}

function safeProfileUrl(candidate: string, login: string): string | null {
  const match = PROFILE_URL_PATTERN.exec(candidate ?? "");
  if (match && match[1] === login) return candidate;
  if (typeof candidate === "string" && candidate.trim() === "") {
    const derived = `https://github.com/${login}`;
    return PROFILE_URL_PATTERN.test(derived) ? derived : null;
  }
  return null;
}

const EMPTY_RESULT: ScoutExtractOutput = {
  repos: [],
  curators: [],
  truncated: false,
  stats: { totalRepoMentions: 0, uniqueRepos: 0, uniqueCurators: 0, ignoredCount: 0 },
};

const TOUCH_HEIGHT = "min-h-9 [@media(hover:none)]:min-h-11";
const FOCUS_RING =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]";

export function ArticleScoutDialog(props: ArticleScoutDialogProps) {
  // Mounting on open starts every visit from a clean slate.
  return props.open ? <ArticleScoutPanel {...props} /> : null;
}

function ArticleScoutPanel({
  locale,
  onExtract,
  onAddRepos,
  onFollowCurators,
  onClose,
}: Omit<ArticleScoutDialogProps, "open">) {
  const lang = resolveScoutLocale(locale);
  const copy = COPY[lang];
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const [text, setText] = useState("");
  const [result, setResult] = useState<ScoutExtractOutput>(EMPTY_RESULT);
  const [selectedRepos, setSelectedRepos] = useState<ReadonlySet<string>>(() => new Set());
  const [selectedCurators, setSelectedCurators] = useState<ReadonlySet<string>>(() => new Set());
  const [tab, setTab] = useState<ScoutTab>("repos");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tabRefs = useRef<Partial<Record<ScoutTab, HTMLButtonElement | null>>>({});

  // The caller may pass inline callbacks; keep them fresh without retriggering effects.
  const onExtractRef = useRef(onExtract);
  onExtractRef.current = onExtract;
  const onAddReposRef = useRef(onAddRepos);
  onAddReposRef.current = onAddRepos;
  const onFollowCuratorsRef = useRef(onFollowCurators);
  onFollowCuratorsRef.current = onFollowCurators;

  useEffect(() => {
    const trimmed = text.trim();
    if (!trimmed) {
      setResult(EMPTY_RESULT);
      setSelectedRepos(new Set());
      setSelectedCurators(new Set());
      setError(null);
      return;
    }
    let output: ScoutExtractOutput;
    try {
      output = onExtractRef.current(text);
    } catch {
      setResult(EMPTY_RESULT);
      setSelectedRepos(new Set());
      setSelectedCurators(new Set());
      setError(copy.extractError);
      return;
    }
    setResult(output ?? EMPTY_RESULT);
    setSelectedRepos(new Set());
    setSelectedCurators(new Set());
    setError(null);
  }, [text]);

  const repos = useMemo(() => {
    const seen = new Set<string>();
    const list: ScoutedRepoItem[] = [];
    for (const item of result.repos ?? []) {
      if (!item || typeof item.fullName !== "string" || item.fullName.length === 0) continue;
      if (seen.has(item.fullName)) continue;
      seen.add(item.fullName);
      list.push(item);
    }
    return list;
  }, [result]);

  const curators = useMemo(() => {
    const seen = new Set<string>();
    const list: ScoutedCuratorItem[] = [];
    for (const item of result.curators ?? []) {
      if (!item || typeof item.login !== "string" || item.login.length === 0) continue;
      if (seen.has(item.login)) continue;
      seen.add(item.login);
      list.push(item);
    }
    return list;
  }, [result]);

  const activeTab = tab === "repos" ? "repos" : "curators";
  const activeList = activeTab === "repos" ? repos : curators;

  const toggleRepo = (fullName: string) => {
    setSelectedRepos((prev) => {
      const next = new Set(prev);
      if (next.has(fullName)) next.delete(fullName);
      else next.add(fullName);
      return next;
    });
  };

  const toggleCurator = (login: string) => {
    setSelectedCurators((prev) => {
      const next = new Set(prev);
      if (next.has(login)) next.delete(login);
      else next.add(login);
      return next;
    });
  };

  const selectAll = () => {
    if (activeTab === "repos") {
      setSelectedRepos(new Set(repos.map((item) => item.fullName)));
    } else {
      setSelectedCurators(new Set(curators.map((item) => item.login)));
    }
  };

  const deselectAll = () => {
    if (activeTab === "repos") setSelectedRepos(new Set());
    else setSelectedCurators(new Set());
  };

  const clearAll = () => {
    setText("");
    setResult(EMPTY_RESULT);
    setSelectedRepos(new Set());
    setSelectedCurators(new Set());
    setError(null);
    setStatus(null);
  };

  const handleTabKey = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    let next: ScoutTab | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = "curators";
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = "repos";
    else if (event.key === "Home") next = "repos";
    else if (event.key === "End") next = "curators";
    if (!next) return;
    event.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  const submitRepos = async () => {
    const handler = onAddReposRef.current;
    if (!handler || busy) return;
    const names = repos.map((item) => item.fullName).filter((name) => selectedRepos.has(name));
    if (names.length === 0) return;
    setBusy(true);
    setStatus(null);
    try {
      setStatus(copy.addDone((await handler(names)) ?? names.length));
    } catch {
      setStatus(copy.extractError);
    } finally {
      setBusy(false);
    }
  };

  const submitCurators = async () => {
    const handler = onFollowCuratorsRef.current;
    if (!handler || busy) return;
    const logins = curators.map((item) => item.login).filter((login) => selectedCurators.has(login));
    if (logins.length === 0) return;
    setBusy(true);
    setStatus(null);
    try {
      setStatus(copy.followDone((await handler(logins)) ?? logins.length));
    } catch {
      setStatus(copy.extractError);
    } finally {
      setBusy(false);
    }
  };

  const reposSelectedCount = repos.filter((item) => selectedRepos.has(item.fullName)).length;
  const curatorsSelectedCount = curators.filter((item) => selectedCurators.has(item.login)).length;

  return createPortal(
    <div
      className="drawer-backdrop fixed inset-0 z-50 flex items-center justify-center p-3"
      data-testid="article-scout-backdrop"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={copy.title}
        lang={lang}
        data-testid="article-scout-dialog"
        tabIndex={-1}
        className="dialog-surface flex max-h-full w-full min-w-0 max-w-[720px] flex-col overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-0 border-b border-solid border-[var(--divider)] py-2.5 pl-4 pr-3">
          <div className="min-w-0">
            <h2 className="heading-section m-0 min-w-0 truncate text-[15px]" style={{ fontSize: 15 }}>
              {copy.title}
            </h2>
            <p className="m-0 mt-1 min-w-0 text-[12.5px] text-[var(--ink-muted)]">{copy.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={copy.close}
            data-testid="article-scout-close"
            className={`btn-ghost h-8 w-8 shrink-0 ${TOUCH_HEIGHT} ${FOCUS_RING}`}
            style={{ padding: 0 }}
          >
            <X size={15} weight="regular" aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3 text-[13px]">
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="article-scout-input"
                className="min-w-0 text-[12.5px] font-medium text-[var(--ink-secondary)]"
              >
                {copy.pasteLabel}
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={selectAll}
                  disabled={activeList.length === 0}
                  data-testid="article-scout-select-all"
                  className={`btn-secondary ${TOUCH_HEIGHT} ${FOCUS_RING} disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  {copy.selectAll}
                </button>
                <button
                  type="button"
                  onClick={deselectAll}
                  disabled={activeList.length === 0}
                  data-testid="article-scout-deselect-all"
                  className={`btn-secondary ${TOUCH_HEIGHT} ${FOCUS_RING} disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  {copy.deselectAll}
                </button>
                <button
                  type="button"
                  onClick={clearAll}
                  data-testid="article-scout-clear"
                  className={`btn-ghost ${TOUCH_HEIGHT} ${FOCUS_RING}`}
                >
                  <Trash size={14} aria-hidden="true" />
                  {copy.clear}
                </button>
              </div>
            </div>
            <textarea
              id="article-scout-input"
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={copy.pastePlaceholder}
              aria-label={copy.pasteLabel}
              data-testid="article-scout-input"
              rows={5}
              className="field-input min-w-0 max-w-full resize-y rounded-[var(--radius-md)] px-2.5 py-2 text-[13px]"
            />
            <p className="m-0 text-[12px] text-[var(--ink-muted)]">{copy.selectScopeHint}</p>
          </div>

          <div
            className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-[var(--ink-secondary)]"
            data-testid="article-scout-stats"
          >
            <span data-testid="article-scout-stats-repos">{copy.reposFound(repos.length)}</span>
            <span data-testid="article-scout-stats-curators">{copy.curatorsFound(curators.length)}</span>
            {result.truncated === true && (
              <span role="status" data-testid="article-scout-truncated" className="text-[var(--ink-muted)]">
                {copy.truncated}
              </span>
            )}
          </div>

          {error !== null && (
            <p role="alert" data-testid="article-scout-error" className="m-0 text-[var(--status-danger)]">
              {error}
            </p>
          )}

          <div role="tablist" aria-label={copy.title} className="flex min-w-0 gap-1">
            <button
              type="button"
              role="tab"
              id="article-scout-tab-repos"
              aria-controls="article-scout-panel-repos"
              aria-selected={tab === "repos"}
              tabIndex={tab === "repos" ? 0 : -1}
              data-testid="article-scout-tab-repos"
              onClick={() => setTab("repos")}
              onKeyDown={handleTabKey}
              ref={(node) => {
                tabRefs.current.repos = node;
              }}
              className={`tab-underline ${TOUCH_HEIGHT} ${FOCUS_RING} min-w-0 truncate px-2 text-[13px]`}
            >
              {copy.reposTab}
            </button>
            <button
              type="button"
              role="tab"
              id="article-scout-tab-curators"
              aria-controls="article-scout-panel-curators"
              aria-selected={tab === "curators"}
              tabIndex={tab === "curators" ? 0 : -1}
              data-testid="article-scout-tab-curators"
              onClick={() => setTab("curators")}
              onKeyDown={handleTabKey}
              ref={(node) => {
                tabRefs.current.curators = node;
              }}
              className={`tab-underline ${TOUCH_HEIGHT} ${FOCUS_RING} min-w-0 truncate px-2 text-[13px]`}
            >
              {copy.curatorsTab}
            </button>
          </div>

          <div
            role="tabpanel"
            id="article-scout-panel-repos"
            aria-labelledby="article-scout-tab-repos"
            hidden={tab !== "repos"}
            data-testid="article-scout-panel-repos"
            className="flex min-w-0 flex-col gap-1.5"
          >
            {repos.length === 0 ? (
              <p className="m-0 text-[12.5px] text-[var(--ink-muted)]" data-testid="article-scout-empty-repos">
                {copy.emptyRepos}
              </p>
            ) : (
              repos.map((item) => {
                const href = safeRepoUrl(item.normalizedUrl, item.owner, item.repo);
                const checked = selectedRepos.has(item.fullName);
                return (
                  <div
                    key={item.fullName}
                    data-testid={`article-scout-repo-${item.fullName}`}
                    className="flex min-w-0 items-center gap-2 rounded-[var(--radius-md)] px-1 py-1"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleRepo(item.fullName)}
                      aria-label={copy.selectRepo(item.fullName)}
                      data-testid={`article-scout-repo-checkbox-${item.fullName}`}
                      className={`m-0 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)] ${FOCUS_RING}`}
                    />
                    <span className="min-w-0 flex-1">
                      {href ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={item.fullName}
                          aria-label={copy.openRepo(item.fullName)}
                          data-testid={`article-scout-repo-link-${item.fullName}`}
                          className={`block max-w-full truncate text-[13px] text-[var(--accent)] underline ${FOCUS_RING}`}
                        >
                          {item.fullName}
                        </a>
                      ) : (
                        <span
                          title={item.fullName}
                          data-testid={`article-scout-repo-name-${item.fullName}`}
                          className="block max-w-full truncate text-[13px]"
                        >
                          {item.fullName}
                        </span>
                      )}
                    </span>
                    <span
                      className="badge-subtle shrink-0 tabular"
                      data-testid={`article-scout-repo-mentions-${item.fullName}`}
                      title={copy.mentionCount(item.mentionCount)}
                    >
                      {copy.mentionCount(item.mentionCount)}
                    </span>
                  </div>
                );
              })
            )}
          </div>

          <div
            role="tabpanel"
            id="article-scout-panel-curators"
            aria-labelledby="article-scout-tab-curators"
            hidden={tab !== "curators"}
            data-testid="article-scout-panel-curators"
            className="flex min-w-0 flex-col gap-1.5"
          >
            {curators.length === 0 ? (
              <p
                className="m-0 text-[12.5px] text-[var(--ink-muted)]"
                data-testid="article-scout-empty-curators"
              >
                {copy.emptyCurators}
              </p>
            ) : (
              curators.map((item) => {
                const href = safeProfileUrl(item.profileUrl, item.login);
                const checked = selectedCurators.has(item.login);
                return (
                  <div
                    key={item.login}
                    data-testid={`article-scout-curator-${item.login}`}
                    className="flex min-w-0 items-center gap-2 rounded-[var(--radius-md)] px-1 py-1"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCurator(item.login)}
                      aria-label={copy.selectCurator(item.login)}
                      data-testid={`article-scout-curator-checkbox-${item.login}`}
                      className={`m-0 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)] ${FOCUS_RING}`}
                    />
                    <span className="min-w-0 flex-1">
                      {href ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={item.login}
                          aria-label={copy.openCurator(item.login)}
                          data-testid={`article-scout-curator-link-${item.login}`}
                          className={`block max-w-full truncate text-[13px] text-[var(--accent)] underline ${FOCUS_RING}`}
                        >
                          @{item.login}
                        </a>
                      ) : (
                        <span
                          title={item.login}
                          data-testid={`article-scout-curator-name-${item.login}`}
                          className="block max-w-full truncate text-[13px]"
                        >
                          @{item.login}
                        </span>
                      )}
                    </span>
                    <span
                      className="badge-subtle shrink-0 tabular"
                      data-testid={`article-scout-curator-mentions-${item.login}`}
                      title={copy.mentionCount(item.mentionCount)}
                    >
                      {copy.mentionCount(item.mentionCount)}
                    </span>
                    <span
                      className="shrink-0 text-[11.5px] text-[var(--ink-muted)]"
                      data-testid={`article-scout-curator-repos-${item.login}`}
                    >
                      {copy.representativeRepos(item.mentionedRepos?.length ?? 0)}
                    </span>
                  </div>
                );
              })
            )}
          </div>

          {status !== null && (
            <p role="status" data-testid="article-scout-status" className="m-0 text-[12.5px] text-[var(--ink-secondary)]">
              {status}
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-0 border-t border-solid border-[var(--divider)] px-4 py-3">
          <button
            type="button"
            onClick={() => void submitRepos()}
            disabled={reposSelectedCount === 0 || onAddRepos === undefined || busy}
            aria-busy={busy}
            data-testid="article-scout-add-repos"
            className={`btn-primary ${TOUCH_HEIGHT} ${FOCUS_RING} max-sm:w-full disabled:cursor-not-allowed disabled:opacity-50`}
          >
            <Check size={15} weight="bold" aria-hidden="true" />
            {copy.addRepos(reposSelectedCount)}
          </button>
          <button
            type="button"
            onClick={() => void submitCurators()}
            disabled={curatorsSelectedCount === 0 || onFollowCurators === undefined || busy}
            aria-busy={busy}
            data-testid="article-scout-follow-curators"
            className={`btn-secondary ${TOUCH_HEIGHT} ${FOCUS_RING} max-sm:w-full disabled:cursor-not-allowed disabled:opacity-50`}
          >
            {copy.followCurators(curatorsSelectedCount)}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
