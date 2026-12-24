import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  Article,
  CalendarBlank,
  CaretDown,
  Copy,
  DownloadSimple,
  FileText,
  Globe,
  Graph,
  IdentificationCard,
  ListStar,
  Notebook,
  Package,
  Rss,
  Scales,
  Table,
} from "@phosphor-icons/react";
import { formatAwesomeMarkdown, type AppConfig, type SupportedLocale } from "@asterism/core";
import { downloadTextFile } from "../../lib/download";
import { lazyView } from "../../lib/lazyView";
import {
  formatObsidianMarkdownBundle,
  formatWeeklySignalDigest,
  type ObsidianFile,
} from "../../store/digestExport";
import {
  formatAwesomeListSnippet,
  formatLibraryMarkdownDigest,
  type LibraryExportState,
} from "../../store/libraryExport";
import { Switch } from "../settings/controls";
import { awesomeLabels, defaultGroupBy, PROFILE_ITEMS, toAwesomeItems } from "./awesome";
import { AwesomeListDialog } from "./AwesomeListDialog";
import type { LibraryEntry, Translate } from "./model";
import { MENU_ITEM_CLASS, Popover } from "./Popover";

const VaultExportHost = lazyView(() => import("./VaultExportHost").then((m) => m.VaultExportHost));

const ShowcaseHtmlHost = lazyView(() =>
  import("./ShowcaseHtmlHost").then((m) => m.ShowcaseHtmlHost),
);

const AwesomeReadmeHost = lazyView(() =>
  import("./AwesomeReadmeHost").then((m) => m.AwesomeReadmeHost),
);

const SyndicationStudioHost = lazyView(() =>
  import("./SyndicationStudioHost").then((m) => m.SyndicationStudioHost),
);

const LicenseNoticeHost = lazyView(() =>
  import("./LicenseNoticeHost").then((m) => m.LicenseNoticeHost),
);

const LibraryDataExportHost = lazyView(() =>
  import("./LibraryDataExportHost").then((m) => m.LibraryDataExportHost),
);

/** All notes in one file. The comment before each note keeps its intended file name. */
function joinObsidianFiles(files: readonly ObsidianFile[]): string {
  return files.map((file) => `<!-- file: ${file.filename} -->\n${file.content}`).join("\n");
}

const PACK_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "合集分享包（匯出／匯入）…",
  "zh-CN": "合集分享包（导出／导入）…",
  en: "Collection Pack: export or import…",
  ja: "コレクションパック（書き出し／読み込み）…",
  ko: "컬렉션 팩(내보내기/가져오기)…",
};

const VAULT_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "Obsidian / Logseq 知識庫（Vault）…",
  "zh-CN": "Obsidian / Logseq 知识库（Vault）…",
  en: "Obsidian / Logseq vault…",
  ja: "Obsidian / Logseq 保管庫（Vault）…",
  ko: "Obsidian / Logseq 보관함(Vault)…",
};

const SHOWCASE_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "靜態策展網頁（HTML Showcase）…",
  "zh-CN": "静态策展网页（HTML Showcase）…",
  en: "Static web page (HTML showcase)…",
  ja: "静的ウェブページ（HTML ショーケース）…",
  ko: "정적 웹 페이지(HTML 쇼케이스)…",
};

const README_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "Awesome README 工作室…",
  "zh-CN": "Awesome README 工作室…",
  en: "Awesome README studio…",
  ja: "Awesome README スタジオ…",
  ko: "Awesome README 스튜디오…",
};

const FEED_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "訂閱源工作室…",
  "zh-CN": "订阅源工作室…",
  en: "Syndication feed studio…",
  ja: "購読フィード スタジオ…",
  ko: "구독 피드 스튜디오…",
};

const NOTICES_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "第三方授權聲明…",
  "zh-CN": "第三方许可声明…",
  en: "Third-party notices…",
  ja: "サードパーティーライセンス表記…",
  ko: "서드파티 라이선스 고지…",
};

const DATA_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "匯出收藏資料（CSV／JSON）…",
  "zh-CN": "导出收藏数据（CSV／JSON）…",
  en: "Library data (CSV / JSON)…",
  ja: "ライブラリのデータ（CSV／JSON）…",
  ko: "라이브러리 데이터(CSV/JSON)…",
};

/** The two halves of the menu: done with one click, or set up in a dialog first. */
const DIRECT_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "直接下載或複製",
  "zh-CN": "直接下载或复制",
  en: "Download or copy",
  ja: "そのままダウンロード・コピー",
  ko: "바로 다운로드 또는 복사",
};

const STUDIO_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "設定後匯出",
  "zh-CN": "设置后导出",
  en: "Set up, then export",
  ja: "設定してからエクスポート",
  ko: "설정 후 내보내기",
};

interface ExportStudioMenuProps {
  tr: Translate;
  locale: SupportedLocale;
  state: LibraryExportState;
  /** Signal settings; the weekly digest ranks by them and is unavailable without them. */
  getConfig: (() => AppConfig) | undefined;
  me: string;
  /** Everything in the current view, saved or only starred; the public lists cover both. */
  entries: readonly LibraryEntry[];
  /** Saved repositories of the current view. */
  savedRepos: string[];
  /** Skipped repositories matching the same search. */
  skippedRepos: string[];
  summaries: Record<string, string>;
  /** Opens the Collection Pack studio with the repositories of the current view. */
  onOpenPack?: (fullNames: string[]) => void;
}

export function ExportStudioMenu({
  tr,
  locale,
  state,
  getConfig,
  me,
  entries,
  savedRepos,
  skippedRepos,
  summaries,
  onOpenPack,
}: ExportStudioMenuProps) {
  const [includeSkipped, setIncludeSkipped] = useState(false);
  const [feedback, setFeedback] = useState<"copied" | "copyFailed" | null>(null);
  const [generating, setGenerating] = useState(false);
  const [buildingVault, setBuildingVault] = useState(false);
  const [showcasing, setShowcasing] = useState(false);
  const [writingReadme, setWritingReadme] = useState(false);
  const [publishingFeed, setPublishingFeed] = useState(false);
  const [listingNotices, setListingNotices] = useState(false);
  const [exportingData, setExportingData] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const awesomeItems = useMemo(
    () => (generating ? toAwesomeItems(entries, state.repos) : []),
    [entries, generating, state.repos],
  );
  // Kept apart from the public items, so that no note can reach the Awesome List.
  const feedRepos = useMemo(
    () =>
      awesomeItems.map((item, index) => {
        const { star, note, tags, summary } = entries[index];
        const brief = state.briefs?.[star.fullName];
        // A heuristic brief is not an AI conclusion.
        const verdict = brief?.mode === "agent" ? tr(`drawer.verdict.${brief.verdict}`) : "";
        return {
          ...item,
          tags,
          note,
          verdict: [verdict, summary || (verdict && brief?.oneLiner)].filter(Boolean).join("\n"),
          savedAt: star.starredAt ?? star.keptAt,
        };
      }),
    [awesomeItems, entries, state.briefs, tr],
  );
  // Read once per opening, like every other export.
  const tastemakers = useMemo(
    () => (generating ? getConfig?.().tastemakers : undefined),
    [generating, getConfig],
  );
  const nothingSaved = savedRepos.length === 0;

  const download = (name: string, content: string) => {
    const date = new Date().toISOString().slice(0, 10);
    downloadTextFile({
      filename: `asterism-${name}-${date}.md`,
      content,
      mimeType: "text/markdown;charset=utf-8",
    });
  };

  const copy = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setFeedback("copied");
    } catch {
      setFeedback("copyFailed");
    }
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setFeedback(null), 2000);
  };

  const obsidianBundle = () => {
    // Apart from the locale given here, the formatter only reads `me` from the config.
    const bundleState = { ...state, config: { ...(getConfig?.() as AppConfig), me } };
    return joinObsidianFiles(formatObsidianMarkdownBundle(bundleState, { locale, savedRepos }));
  };

  const copyProfileSnippet = () => {
    const items = toAwesomeItems(entries, state.repos);
    const { markdown } = formatAwesomeMarkdown(items, {
      profileSnippet: true,
      maxItems: PROFILE_ITEMS,
      groupBy: defaultGroupBy(items),
      title: tr("library.awesome.profileTitle"),
      labels: awesomeLabels(tr),
    });
    return copy(markdown);
  };

  const actions = [
    {
      key: "library.export.downloadDigest",
      icon: FileText,
      disabled: nothingSaved,
      run: () =>
        download(
          "library",
          formatLibraryMarkdownDigest(state, {
            locale,
            includeSkippedDetails: includeSkipped,
            savedRepos,
            skippedRepos,
            summaries,
          }),
        ),
    },
    {
      key: "library.export.copyAwesomeList",
      icon: Copy,
      disabled: nothingSaved,
      run: () => copy(formatAwesomeListSnippet(state, { locale, savedRepos, summaries })),
    },
    {
      key: "library.awesome.copyProfile",
      icon: IdentificationCard,
      disabled: entries.length === 0,
      title: tr("library.awesome.profileHint", { count: PROFILE_ITEMS }),
      run: copyProfileSnippet,
    },
    {
      key: "library.export.weekly",
      icon: CalendarBlank,
      disabled: !getConfig,
      title: getConfig ? undefined : tr("library.export.unavailable"),
      run: () => {
        if (!getConfig) return;
        const weeklyState = { ...state, config: getConfig() };
        download("weekly", formatWeeklySignalDigest(weeklyState, { locale }));
      },
    },
    {
      key: "library.export.obsidian",
      icon: Notebook,
      disabled: nothingSaved,
      run: () => download("obsidian", obsidianBundle()),
    },
    {
      key: "library.export.obsidianCopy",
      icon: Copy,
      disabled: nothingSaved,
      run: () => copy(obsidianBundle()),
    },
  ] as const;

  return (
    <>
      <Popover
        label={tr("library.export.menu")}
        width={272}
        trigger={
          <>
            <DownloadSimple size={14} weight="regular" />
            <span className="hidden lg:inline">{tr("library.export.menu")}</span>
            <CaretDown size={11} weight="bold" />
          </>
        }
        triggerProps={{
          className: "btn-secondary library-tool library-tool-lg",
          style: { paddingInline: 10, fontSize: 12.5 },
          title: tr("library.export.menu"),
          "data-testid": "library-export",
        }}
      >
        {(close) => (
          <>
            <p className="m-0 px-2 pb-1.5 pt-1 text-[12px] tabular text-[var(--ink-muted)]">
              {tr("library.export.scope", { count: savedRepos.length })}
            </p>
            <div role="group" aria-label={DIRECT_LABEL[locale]} className="library-menu-group">
              <p aria-hidden="true" className="library-menu-heading">
                {DIRECT_LABEL[locale]}
              </p>
              {actions.map(({ key, icon: Icon, disabled, run, ...rest }) => (
                <button
                  key={key}
                  type="button"
                  disabled={disabled}
                  title={"title" in rest ? rest.title : undefined}
                  onClick={() => void run()}
                  className={MENU_ITEM_CLASS}
                >
                  <Icon size={14} weight="regular" className="shrink-0 text-[var(--ink-muted)]" />
                  {tr(key)}
                </button>
              ))}
            </div>
            <div role="group" aria-label={STUDIO_LABEL[locale]} className="library-menu-group">
              <p aria-hidden="true" className="library-menu-heading">
                {STUDIO_LABEL[locale]}
              </p>
              <button
                type="button"
                aria-haspopup="dialog"
                disabled={entries.length === 0}
                onClick={() => {
                  // Hands the focus to the menu button first; the dialog returns it there.
                  close();
                  setFeedback(null);
                  setGenerating(true);
                }}
                className={MENU_ITEM_CLASS}
              >
                <ListStar size={14} weight="regular" className="shrink-0 text-[var(--ink-muted)]" />
                {tr("library.awesome.generate")}
              </button>
              <button
                type="button"
                data-testid="library-awesome-readme"
                aria-haspopup="dialog"
                disabled={entries.length === 0}
                onClick={() => {
                  close();
                  setWritingReadme(true);
                }}
                className={MENU_ITEM_CLASS}
              >
                <Article size={14} weight="regular" className="shrink-0 text-[var(--ink-muted)]" />
                {README_LABEL[locale]}
              </button>
              <button
                type="button"
                data-testid="library-syndication-feed"
                aria-haspopup="dialog"
                disabled={entries.length === 0}
                title="JSON Feed 1.1 / RSS 2.0 / Atom 1.0"
                onClick={() => {
                  close();
                  setPublishingFeed(true);
                }}
                className={MENU_ITEM_CLASS}
              >
                <Rss size={14} weight="regular" className="shrink-0 text-[var(--ink-muted)]" />
                {FEED_LABEL[locale] ?? FEED_LABEL.en}
              </button>
              <button
                type="button"
                data-testid="library-license-notices"
                aria-haspopup="dialog"
                disabled={entries.length === 0}
                title="THIRD_PARTY_NOTICES"
                onClick={() => {
                  close();
                  setListingNotices(true);
                }}
                className={MENU_ITEM_CLASS}
              >
                <Scales size={14} weight="regular" className="shrink-0 text-[var(--ink-muted)]" />
                {NOTICES_LABEL[locale] ?? NOTICES_LABEL.en}
              </button>
              <button
                type="button"
                data-testid="library-data-export"
                aria-haspopup="dialog"
                disabled={entries.length === 0}
                onClick={() => {
                  close();
                  setExportingData(true);
                }}
                className={MENU_ITEM_CLASS}
              >
                <Table size={14} weight="regular" className="shrink-0 text-[var(--ink-muted)]" />
                {DATA_LABEL[locale] ?? DATA_LABEL.en}
              </button>
              <button
                type="button"
                data-testid="library-notes-vault"
                aria-haspopup="dialog"
                disabled={entries.length === 0}
                onClick={() => {
                  close();
                  setBuildingVault(true);
                }}
                className={MENU_ITEM_CLASS}
              >
                <Graph size={14} weight="regular" className="shrink-0 text-[var(--ink-muted)]" />
                {VAULT_LABEL[locale]}
              </button>
              <button
                type="button"
                data-testid="library-showcase-html"
                aria-haspopup="dialog"
                disabled={entries.length === 0}
                onClick={() => {
                  close();
                  setShowcasing(true);
                }}
                className={MENU_ITEM_CLASS}
              >
                <Globe size={14} weight="regular" className="shrink-0 text-[var(--ink-muted)]" />
                {SHOWCASE_LABEL[locale]}
              </button>
              {onOpenPack && (
                <button
                  type="button"
                  data-testid="library-collection-pack"
                  aria-haspopup="dialog"
                  onClick={() => {
                    close();
                    onOpenPack(entries.map((entry) => entry.fullName));
                  }}
                  className={MENU_ITEM_CLASS}
                >
                  <Package size={14} weight="regular" className="shrink-0 text-[var(--ink-muted)]" />
                  {PACK_LABEL[locale]}
                </button>
              )}
            </div>
            <label className="library-menu-item mt-1 flex cursor-pointer items-center justify-between gap-3 border-0 border-t border-solid border-[var(--divider)] px-2 pb-1 pt-2 text-[12.5px] text-[var(--ink-secondary)]">
              {tr("library.export.includeSkipped")}
              <Switch
                checked={includeSkipped}
                onChange={(event) => setIncludeSkipped(event.target.checked)}
              />
            </label>
            <p role="status" className="m-0 px-2 text-[12px] text-[var(--ink)]">
              {feedback && tr(`library.${feedback}`)}
            </p>
          </>
        )}
      </Popover>
      {buildingVault && (
        <Suspense fallback={null}>
          <VaultExportHost
            tr={tr}
            locale={locale}
            entries={entries}
            briefs={state.briefs}
            onClose={() => setBuildingVault(false)}
          />
        </Suspense>
      )}
      {showcasing && (
        <Suspense fallback={null}>
          <ShowcaseHtmlHost
            locale={locale}
            entries={entries}
            repos={state.repos}
            me={me}
            onClose={() => setShowcasing(false)}
          />
        </Suspense>
      )}
      {writingReadme && (
        <Suspense fallback={null}>
          <AwesomeReadmeHost
            locale={locale}
            entries={entries}
            repos={state.repos}
            onClose={() => setWritingReadme(false)}
          />
        </Suspense>
      )}
      {publishingFeed && (
        <Suspense fallback={null}>
          <SyndicationStudioHost
            locale={locale}
            entries={entries}
            me={me}
            onClose={() => setPublishingFeed(false)}
          />
        </Suspense>
      )}
      {listingNotices && (
        <Suspense fallback={null}>
          <LicenseNoticeHost
            locale={locale}
            entries={entries}
            repos={state.repos}
            onClose={() => setListingNotices(false)}
          />
        </Suspense>
      )}
      {exportingData && (
        <Suspense fallback={null}>
          <LibraryDataExportHost
            locale={locale}
            entries={entries}
            repos={state.repos}
            onClose={() => setExportingData(false)}
          />
        </Suspense>
      )}
      {generating && (
        <AwesomeListDialog
          tr={tr}
          locale={locale}
          items={awesomeItems}
          feedRepos={feedRepos}
          tastemakers={tastemakers}
          login={me}
          onCopy={(content) => void copy(content)}
          feedback={feedback && tr(`library.${feedback}`)}
          onClose={() => setGenerating(false)}
        />
      )}
    </>
  );
}
