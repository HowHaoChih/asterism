import { Suspense, useId, useMemo, useState } from "react";
import type { Repo, SupportedLocale } from "@asterism/core";
import { lazyView } from "../lib/lazyView";
import { repoKey } from "../store/starCollections";

/** The matcher and its dialog load on demand, never with the drawer. */
const StackManifestHost = lazyView(() =>
  import("../views/library/StackManifestHost").then((m) => m.StackManifestHost),
);

const COPY: Record<
  SupportedLocale,
  {
    title: string;
    intro: string;
    show: string;
    hide: string;
    scope: (count: number) => string;
    formats: string;
    pick: string;
    empty: string;
  }
> = {
  "zh-TW": {
    title: "專案依賴比對",
    intro: "看看手邊專案的依賴有哪些已在我的清單中、哪些已封存。",
    show: "展開比對",
    hide: "收合比對",
    scope: (count) => `會和我的清單中的 ${count} 個專案比對。`,
    formats:
      "支援 package.json、Cargo.toml、pyproject.toml 與 go.mod，上限 512 KiB；檔案只在這台裝置上解析。",
    pick: "選擇或貼上依賴檔",
    empty: "我的清單還是空的。先加星或收藏專案，再回來比對。",
  },
  "zh-CN": {
    title: "项目依赖比对",
    intro: "看看手边项目的依赖有哪些已在我的清单中、哪些已归档。",
    show: "展开比对",
    hide: "收起比对",
    scope: (count) => `会和我的清单中的 ${count} 个项目比对。`,
    formats:
      "支持 package.json、Cargo.toml、pyproject.toml 与 go.mod，上限 512 KiB；文件只在这台设备上解析。",
    pick: "选择或粘贴依赖文件",
    empty: "我的清单还是空的。先加星或收藏项目，再回来比对。",
  },
  en: {
    title: "Match a project's dependencies",
    intro: "See which dependencies of your own project are in your library, and which are archived.",
    show: "Show the matcher",
    hide: "Hide the matcher",
    scope: (count) =>
      count === 1
        ? "Compares with the 1 project in your library."
        : `Compares with the ${count} projects in your library.`,
    formats:
      "Reads package.json, Cargo.toml, pyproject.toml and go.mod, up to 512 KiB. The file is only parsed on this device.",
    pick: "Choose or paste a manifest",
    empty: "Your library is empty. Star or keep some projects first.",
  },
  ja: {
    title: "プロジェクトの依存関係を照合",
    intro: "手元のプロジェクトの依存関係のうち、マイリストにあるものとアーカイブ済みのものを確認できます。",
    show: "照合を表示",
    hide: "照合を閉じる",
    scope: (count) => `マイリストの ${count} 件のプロジェクトと照合します。`,
    formats:
      "package.json、Cargo.toml、pyproject.toml、go.mod に対応（上限 512 KiB）。ファイルはこの端末でのみ解析されます。",
    pick: "ファイルを選択または貼り付け",
    empty: "マイリストはまだ空です。先にプロジェクトをスターまたは保存してください。",
  },
  ko: {
    title: "프로젝트 의존성 대조",
    intro: "내 프로젝트의 의존성 중 내 목록에 있는 것과 보관된 것을 확인합니다.",
    show: "대조 보기",
    hide: "대조 접기",
    scope: (count) => `내 목록의 프로젝트 ${count}개와 대조합니다.`,
    formats:
      "package.json, Cargo.toml, pyproject.toml, go.mod를 지원하며 최대 512 KiB입니다. 파일은 이 기기에서만 분석됩니다.",
    pick: "파일 선택 또는 붙여넣기",
    empty: "내 목록이 비어 있습니다. 먼저 프로젝트에 스타를 주거나 저장하세요.",
  },
};

interface StackManifestSectionProps {
  /** The repo on screen; opening it again only closes the dialog. */
  repoFullName: string;
  /** Every known repo. */
  repos: Record<string, Repo>;
  /** `repoKey` of each starred or kept repo; only these are matched. */
  libraryRepos: ReadonlySet<string>;
  locale: SupportedLocale;
  onOpenRepo: (repo: Repo) => void;
}

/** Matches the manifest of the reader's own project with the library, folded until asked for. */
export function StackManifestSection({
  repoFullName,
  repos,
  libraryRepos,
  locale,
  onOpenRepo,
}: StackManifestSectionProps) {
  const [expanded, setExpanded] = useState(false);
  const [matching, setMatching] = useState(false);
  const titleId = useId();
  const panelId = `${titleId}-panel`;
  // Only known repos can be opened here, so the others are left out. Nothing is read while folded.
  const library = useMemo(
    () =>
      expanded
        ? Object.values(repos).filter(({ fullName }) => libraryRepos.has(repoKey(fullName)))
        : [],
    [expanded, repos, libraryRepos],
  );
  const copy = COPY[locale] ?? COPY.en;

  const open = (fullName: string) => {
    const next = library.find((repo) => repo.fullName === fullName);
    if (next && repoKey(fullName) !== repoKey(repoFullName)) onOpenRepo(next);
  };

  return (
    <div data-testid="stack-manifest-section" lang={COPY[locale] ? locale : "en"}>
      <div className="card-surface px-4 py-4 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="min-w-0 grow basis-[220px]">
            <h3 id={titleId} className="m-0 text-[13px] font-semibold text-[var(--ink)]">
              {copy.title}
            </h3>
            <p className="m-0 mt-0.5 text-[12px] text-[var(--ink-muted)]">{copy.intro}</p>
          </div>
          <button
            type="button"
            data-testid="stack-manifest-toggle"
            aria-expanded={expanded}
            aria-controls={panelId}
            aria-label={`${expanded ? copy.hide : copy.show} — ${copy.title}`}
            onClick={() => setExpanded(!expanded)}
            className="btn-ghost shrink-0"
            style={{ padding: "6px 12px", minHeight: 24 }}
          >
            {expanded ? copy.hide : copy.show}
          </button>
        </div>
        <div id={panelId} hidden={!expanded}>
          {expanded && (
            <div className="mt-3 text-[12px] leading-[1.5] text-[var(--ink-muted)]">
              {library.length === 0 ? (
                <p data-testid="stack-manifest-no-library" className="m-0">
                  {copy.empty}
                </p>
              ) : (
                <>
                  <p data-testid="stack-manifest-scope" className="m-0">
                    {copy.scope(library.length)}
                  </p>
                  <p className="m-0 mt-1 [overflow-wrap:anywhere]">{copy.formats}</p>
                  <button
                    type="button"
                    data-testid="stack-manifest-pick"
                    aria-haspopup="dialog"
                    onClick={() => setMatching(true)}
                    className="btn-secondary mt-3 h-8 max-w-full px-3 text-[12.5px] [@media(hover:none)]:h-11"
                  >
                    {copy.pick}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      {matching && (
        <Suspense fallback={null}>
          <StackManifestHost
            locale={locale}
            entries={library}
            onOpen={open}
            onClose={() => setMatching(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
