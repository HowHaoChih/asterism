import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowRight,
  ClockCounterClockwise,
  Copy as CopyIcon,
  Intersect,
  Star,
} from "@phosphor-icons/react";
import {
  detectOverlapClusters,
  findSimilarStarredRepos,
  type LibrarySearchItem,
  type OverlapCluster,
  type Repo,
  type StarEvent,
  type SupportedLocale,
  type Tastemaker,
} from "@asterism/core";
import { TabList, tabPanelProps } from "../../components/TabList";
import { compactAge, formatStars, languageColor } from "../../lib/format";
import { lazyView } from "../../lib/lazyView";
import type { CurationRun } from "../../store/curationBatch";
import type { StarSyncResult } from "../../store/githubStarSync";
import { repoKey } from "../../store/starCollections";
import { CompareDialog } from "./CompareDialog";
import { LibraryDialog } from "./LibraryDialog";
import { auditLibrary, type LibraryEntry, type StarManagerActions, type Translate } from "./model";

const OverlapClustersPanel = lazyView(() =>
  import("../../components/OverlapClustersPanel").then((m) => m.OverlapClustersPanel),
);

const LibraryHealthTab = lazyView(() =>
  import("./LibraryHealthTab").then((m) => m.LibraryHealthTab),
);

const ForkAuditTab = lazyView(() => import("./ForkAuditTab").then((m) => m.ForkAuditTab));

const ChangelogTab = lazyView(() => import("./ChangelogTab").then((m) => m.ChangelogTab));

/** Not localized: the same tag whatever the language of the interface. */
const REFERENCE_TAG = "reference";
const PAGE_SIZE = 20;
/**
 * The closest pairs of a library score 0.3 to 0.45, tools that merely share a field about 0.2.
 */
const MIN_PAIR_SIMILARITY = 0.32;
const MIN_SHARED_CONCEPTS = 2;
const NEIGHBOURS = 3;
/** Time spent comparing before the page gets to respond again. */
const SCAN_SLICE_MS = 12;

// ---------------------------------------------------------------------------
// Copy. Kept here, so the text loads with the dialog and not with every locale.
// ---------------------------------------------------------------------------

type Category = "archived" | "stale" | "duplicate";
type View = "suggestions" | "report" | "duplicates" | "changelog";
type RemovalKind = "library" | "github" | "both";

interface Copy {
  view: Record<View, string>;
  overlap: string;
  overlapScanning: string;
  dismissed: string;
  health: string;
  gained: (points: string) => string;
  forecast: string;
  progress: (done: string, total: string) => string;
  categories: string;
  category: Record<Category, string>;
  hint: Record<Category, string>;
  empty: Record<Category, string>;
  scanning: (percent: string) => string;
  pushed: (age: string) => string;
  shared: string;
  reference: string;
  keep: string;
  keepBoth: string;
  keepTitle: string;
  remove: string;
  removing: string;
  confirm: Record<RemovalKind, (repo: string) => string>;
  confirmAction: string;
  done: Record<"reference" | "keep" | "remove", (repo: string) => string>;
  undo: string;
  undone: (repo: string) => string;
  failed: (repo: string) => string;
  needsToken: string;
}

const COPY: Record<SupportedLocale, Copy> = {
  en: {
    view: {
      suggestions: "Suggestions",
      report: "Health check",
      duplicates: "Forks and duplicates",
      changelog: "Changes and license risks",
    },
    overlap: "Overlapping",
    overlapScanning: "Looking for overlapping groups…",
    dismissed: "Dismissed the group",
    health: "Health",
    gained: (n) => `+${n} so far`,
    forecast: "Estimate if every archived and stale suggestion left is removed",
    progress: (done, total) => `${done} of ${total} reviewed`,
    categories: "Suggestion types",
    category: { archived: "Archived", stale: "Stale over 2 years", duplicate: "Similar purpose" },
    hint: {
      archived: "The owner archived these repositories. They no longer receive fixes.",
      stale: "No push for more than two years. Finished tools can be fine that way.",
      duplicate: "These pairs describe much the same purpose. You may only need one of each.",
    },
    empty: {
      archived: "No archived repositories to review.",
      stale: "No stale repositories to review.",
      duplicate: "No pairs with a similar purpose to review.",
    },
    scanning: (p) => `Comparing repositories, ${p}`,
    pushed: (age) => `Last push ${age}`,
    shared: "In common",
    reference: "Keep as reference",
    keep: "Keep",
    keepBoth: "Keep both",
    keepTitle: "Hides this suggestion until Asterism restarts",
    remove: "Remove",
    removing: "Removing…",
    confirm: {
      library: (r) => `Remove ${r} from Asterism? Its note and tags are kept.`,
      github: (r) => `Remove your star on ${r} from GitHub?`,
      both: (r) => `Remove ${r} from Asterism and your star from GitHub?`,
    },
    confirmAction: "Yes, remove",
    done: {
      reference: (r) => `Tagged ${r} with “reference”.`,
      keep: (r) => `Kept ${r}.`,
      remove: (r) => `Removed ${r}.`,
    },
    undo: "Undo",
    undone: (r) => `Undone: ${r}.`,
    failed: (r) => `GitHub did not remove the star on ${r}. It stays in your library.`,
    needsToken: "Add a GitHub token that may change stars in Settings.",
  },
  "zh-TW": {
    view: {
      suggestions: "清理建議",
      report: "健康體檢",
      duplicates: "重複與 Fork 稽核",
      changelog: "館藏異動與授權風險",
    },
    overlap: "同質重疊",
    overlapScanning: "正在尋找同質重疊的群組…",
    dismissed: "已忽略群組",
    health: "健康度",
    gained: (n) => `目前 +${n}`,
    forecast: "預估值：移除其餘所有已封存與停更建議後的分數",
    progress: (done, total) => `已審視 ${done} / ${total} 筆`,
    categories: "建議類型",
    category: { archived: "已封存", stale: "停更超過 2 年", duplicate: "用途相似" },
    hint: {
      archived: "擁有者已封存這些專案，不會再有修正。",
      stale: "超過兩年沒有推送。功能已完備的工具也可能如此。",
      duplicate: "每一組的用途都很接近，也許只需要留下其中一個。",
    },
    empty: {
      archived: "沒有待審視的已封存專案。",
      stale: "沒有待審視的停更專案。",
      duplicate: "沒有待審視的相似專案。",
    },
    scanning: (p) => `正在比對專案，${p}`,
    pushed: (age) => `最後推送：${age}`,
    shared: "共同點",
    reference: "保留為參考",
    keep: "保留",
    keepBoth: "兩個都保留",
    keepTitle: "重新啟動 Asterism 前不再顯示這筆建議",
    remove: "移除",
    removing: "移除中…",
    confirm: {
      library: (r) => `要從 Asterism 移除 ${r} 嗎？筆記與標籤會保留。`,
      github: (r) => `要取消 ${r} 在 GitHub 上的星標嗎？`,
      both: (r) => `要從 Asterism 移除 ${r}，並取消 GitHub 上的星標嗎？`,
    },
    confirmAction: "確定移除",
    done: {
      reference: (r) => `已為 ${r} 加上「reference」標籤。`,
      keep: (r) => `已保留 ${r}。`,
      remove: (r) => `已移除 ${r}。`,
    },
    undo: "復原",
    undone: (r) => `已復原：${r}。`,
    failed: (r) => `GitHub 未能取消 ${r} 的星標，專案仍留在星標庫。`,
    needsToken: "請先在設定中加入可變更星標的 GitHub 權杖。",
  },
  "zh-CN": {
    view: {
      suggestions: "清理建议",
      report: "健康体检",
      duplicates: "重复与 Fork 审计",
      changelog: "馆藏变动与许可证风险",
    },
    overlap: "同质重叠",
    overlapScanning: "正在查找同质重叠的分组…",
    dismissed: "已忽略分组",
    health: "健康度",
    gained: (n) => `目前 +${n}`,
    forecast: "预估值：移除其余所有已归档与停更建议后的分数",
    progress: (done, total) => `已审视 ${done} / ${total} 条`,
    categories: "建议类型",
    category: { archived: "已归档", stale: "停更超过 2 年", duplicate: "用途相似" },
    hint: {
      archived: "所有者已归档这些项目，不会再有修复。",
      stale: "超过两年没有推送。功能已完善的工具也可能如此。",
      duplicate: "每一组的用途都很接近，也许只需要留下其中一个。",
    },
    empty: {
      archived: "没有待审视的已归档项目。",
      stale: "没有待审视的停更项目。",
      duplicate: "没有待审视的相似项目。",
    },
    scanning: (p) => `正在比对项目，${p}`,
    pushed: (age) => `最后推送：${age}`,
    shared: "共同点",
    reference: "保留为参考",
    keep: "保留",
    keepBoth: "两个都保留",
    keepTitle: "重新启动 Asterism 前不再显示这条建议",
    remove: "移除",
    removing: "移除中…",
    confirm: {
      library: (r) => `要从 Asterism 移除 ${r} 吗？笔记和标签会保留。`,
      github: (r) => `要取消 ${r} 在 GitHub 上的星标吗？`,
      both: (r) => `要从 Asterism 移除 ${r}，并取消 GitHub 上的星标吗？`,
    },
    confirmAction: "确定移除",
    done: {
      reference: (r) => `已为 ${r} 加上“reference”标签。`,
      keep: (r) => `已保留 ${r}。`,
      remove: (r) => `已移除 ${r}。`,
    },
    undo: "撤销",
    undone: (r) => `已撤销：${r}。`,
    failed: (r) => `GitHub 未能取消 ${r} 的星标，项目仍留在星标库。`,
    needsToken: "请先在设置中添加可更改星标的 GitHub 令牌。",
  },
  ja: {
    view: {
      suggestions: "整理候補",
      report: "健全度チェック",
      duplicates: "重複とフォーク",
      changelog: "変更とライセンスリスク",
    },
    overlap: "重複グループ",
    overlapScanning: "重複グループを検索中…",
    dismissed: "グループを無視しました",
    health: "健全度",
    gained: (n) => `現在 +${n}`,
    forecast: "残りのアーカイブ済みと更新停止の候補をすべて削除した場合の推定値",
    progress: (done, total) => `${total} 件中 ${done} 件を確認済み`,
    categories: "候補の種類",
    category: { archived: "アーカイブ済み", stale: "2 年以上更新なし", duplicate: "用途が類似" },
    hint: {
      archived: "所有者がアーカイブしたリポジトリです。今後修正されることはありません。",
      stale: "2 年以上プッシュがありません。完成したツールなら問題ない場合もあります。",
      duplicate: "用途がよく似た組み合わせです。どちらか一方で足りるかもしれません。",
    },
    empty: {
      archived: "確認が必要なアーカイブ済みリポジトリはありません。",
      stale: "確認が必要な更新停止リポジトリはありません。",
      duplicate: "確認が必要な類似リポジトリはありません。",
    },
    scanning: (p) => `リポジトリを比較中、${p}`,
    pushed: (age) => `最終プッシュ：${age}`,
    shared: "共通点",
    reference: "参考として残す",
    keep: "残す",
    keepBoth: "両方残す",
    keepTitle: "Asterism を再起動するまでこの候補を表示しません",
    remove: "削除",
    removing: "削除中…",
    confirm: {
      library: (r) => `${r} を Asterism から削除しますか？メモとタグは残ります。`,
      github: (r) => `GitHub で ${r} のスターを外しますか？`,
      both: (r) => `${r} を Asterism から削除し、GitHub のスターも外しますか？`,
    },
    confirmAction: "削除する",
    done: {
      reference: (r) => `${r} に「reference」タグを付けました。`,
      keep: (r) => `${r} を残しました。`,
      remove: (r) => `${r} を削除しました。`,
    },
    undo: "元に戻す",
    undone: (r) => `元に戻しました：${r}`,
    failed: (r) => `GitHub で ${r} のスターを外せませんでした。ライブラリには残っています。`,
    needsToken: "スターを変更できる GitHub トークンを設定で追加してください。",
  },
  ko: {
    view: {
      suggestions: "정리 제안",
      report: "건강 진단",
      duplicates: "중복 및 포크",
      changelog: "변경 및 라이선스 위험",
    },
    overlap: "중복 묶음",
    overlapScanning: "중복 묶음을 찾는 중…",
    dismissed: "묶음을 무시했습니다",
    health: "건강도",
    gained: (n) => `현재 +${n}`,
    forecast: "남은 보관됨 및 업데이트 중단 제안을 모두 제거했을 때의 예상 점수",
    progress: (done, total) => `${total}개 중 ${done}개 검토함`,
    categories: "제안 유형",
    category: { archived: "보관됨", stale: "2년 이상 중단", duplicate: "비슷한 용도" },
    hint: {
      archived: "소유자가 보관 처리한 저장소입니다. 더 이상 수정되지 않습니다.",
      stale: "2년 넘게 푸시가 없습니다. 완성된 도구라면 문제가 없을 수도 있습니다.",
      duplicate: "용도가 매우 비슷한 쌍입니다. 하나만 있어도 충분할 수 있습니다.",
    },
    empty: {
      archived: "검토할 보관된 저장소가 없습니다.",
      stale: "검토할 중단된 저장소가 없습니다.",
      duplicate: "검토할 비슷한 저장소가 없습니다.",
    },
    scanning: (p) => `저장소 비교 중, ${p}`,
    pushed: (age) => `마지막 푸시: ${age}`,
    shared: "공통점",
    reference: "참고용으로 유지",
    keep: "유지",
    keepBoth: "둘 다 유지",
    keepTitle: "Asterism을 다시 시작할 때까지 이 제안을 숨깁니다",
    remove: "제거",
    removing: "제거 중…",
    confirm: {
      library: (r) => `Asterism에서 ${r} 저장소를 제거할까요? 메모와 태그는 유지됩니다.`,
      github: (r) => `GitHub에서 ${r} 저장소의 스타를 취소할까요?`,
      both: (r) => `Asterism에서 ${r} 저장소를 제거하고 GitHub 스타도 취소할까요?`,
    },
    confirmAction: "제거 확인",
    done: {
      reference: (r) => `${r} 저장소에 “reference” 태그를 추가했습니다.`,
      keep: (r) => `${r} 저장소를 유지했습니다.`,
      remove: (r) => `${r} 저장소를 제거했습니다.`,
    },
    undo: "실행 취소",
    undone: (r) => `실행 취소됨: ${r}`,
    failed: (r) => `GitHub에서 ${r} 저장소의 스타를 취소하지 못했습니다. 라이브러리에 그대로 있습니다.`,
    needsToken: "설정에서 스타를 변경할 수 있는 GitHub 토큰을 추가하세요.",
  },
};

// ---------------------------------------------------------------------------
// Suggestions
// ---------------------------------------------------------------------------

interface Pair {
  names: [string, string];
  similarity: number;
  concepts: string[];
}

interface Suggestion {
  id: string;
  /** One repository, or the two of a pair. */
  entries: LibraryEntry[];
  concepts?: string[];
}

const pairId = (a: string, b: string) => `duplicate:${[repoKey(a), repoKey(b)].sort().join("|")}`;

/**
 * The most similar pairs of the library, best first. Each repository takes a few milliseconds in
 * a library of thousands, so they are compared in slices while the dialog stays usable.
 */
function useSimilarPairs(entries: readonly LibraryEntry[]): { pairs: Pair[]; progress: number } {
  // The library as it was on opening: starting over after every action would never finish.
  // Without the user's notes and tags: filing two tools together does not make them alike.
  const [snapshot] = useState<LibrarySearchItem[]>(() =>
    entries.map(({ fullName, description, language, topics, summary, brief }) => ({
      fullName,
      description,
      language,
      topics,
      summary,
      brief,
    })),
  );
  const [state, setState] = useState<{ pairs: Pair[]; progress: number }>({
    pairs: [],
    progress: snapshot.length > 1 ? 0 : 1,
  });
  useEffect(() => {
    if (snapshot.length < 2) return;
    const found = new Map<string, Pair>();
    let next = 0;
    let timer = 0;
    const step = () => {
      const until = performance.now() + SCAN_SLICE_MS;
      const known = found.size;
      const before = Math.floor((next / snapshot.length) * 100);
      do {
        const { fullName } = snapshot[next++];
        const similar = findSimilarStarredRepos(fullName, snapshot, {
          topK: NEIGHBOURS,
          minSimilarity: MIN_PAIR_SIMILARITY,
        });
        for (const { item, similarity, sharedConcepts } of similar) {
          const id = pairId(fullName, item.fullName);
          // One word in common is often just the language or the framework.
          if (found.has(id) || sharedConcepts.length < MIN_SHARED_CONCEPTS) continue;
          found.set(id, {
            names: [fullName, item.fullName],
            similarity,
            concepts: sharedConcepts.slice(0, 4),
          });
        }
      } while (next < snapshot.length && performance.now() < until);
      const done = next >= snapshot.length;
      if (done || found.size > known || Math.floor((next / snapshot.length) * 100) > before) {
        setState({
          pairs: Array.from(found.values()).sort((a, b) => b.similarity - a.similarity),
          progress: next / snapshot.length,
        });
      }
      if (!done) timer = window.setTimeout(step);
    };
    timer = window.setTimeout(step);
    return () => window.clearTimeout(timer);
  }, [snapshot]);
  return state;
}

/** By members: the id of a cluster changes with its shared words. */
const overlapId = (cluster: OverlapCluster) =>
  `overlap:${cluster.members.map(({ fullName }) => repoKey(fullName)).sort().join("|")}`;

/**
 * Groups of repositories doing the same job, or null while they are looked for. A library of
 * thousands takes a moment, so this waits until the tab is opened and has been painted.
 */
function useOverlapClusters(
  entries: readonly LibraryEntry[],
  wanted: boolean,
): readonly OverlapCluster[] | null {
  const [snapshot] = useState(entries);
  const [clusters, setClusters] = useState<readonly OverlapCluster[] | null>(null);
  useEffect(() => {
    if (!wanted || clusters) return;
    const timer = window.setTimeout(() =>
      setClusters(
        detectOverlapClusters(
          snapshot.map(({ fullName, star }) => ({
            fullName,
            description: star.description,
            language: star.language,
            topics: star.topics,
            stars: star.stars ?? 0,
            archived: star.archived,
            pushedAt: star.pushedAt,
            hasPersonalNote: Boolean(star.note?.trim()),
            // Set by this dialog, so it says nothing about what a repository does.
            customTags: star.tags.filter((tag) => tag.toLowerCase() !== REFERENCE_TAG),
          })),
        ),
      ),
    );
    return () => window.clearTimeout(timer);
  }, [clusters, snapshot, wanted]);
  return clusters;
}

/** Suggestions the user keeps. Nothing in the library changes, so this lasts until a restart. */
const keptSuggestions = new Set<string>();

type HistoryItem = { key: number; repo: string } & (
  | { kind: "reference"; run: CurationRun }
  | { kind: "keep"; id: string }
  | { kind: "dismiss"; id: string }
  | { kind: "remove" }
);

function removalKind({ star }: LibraryEntry): RemovalKind {
  if (!star.fromGithubStar) return "library";
  return star.fromAsterismKeep ? "both" : "github";
}

const CATEGORIES = [
  { id: "archived", icon: Archive, color: "var(--status-danger)" },
  { id: "stale", icon: ClockCounterClockwise, color: "var(--status-warn)" },
  { id: "duplicate", icon: CopyIcon, color: "var(--signal-accent)" },
] as const satisfies ReadonlyArray<{ id: Category; icon: unknown; color: string }>;

const VIEWS = ["suggestions", "report", "duplicates", "changelog"] as const satisfies readonly View[];

const ACTION = { height: 28, padding: "0 9px", fontSize: 12 } as const;
const ACTION_CLASS = "[@media(hover:none)]:min-h-10";

/** The last question before something is removed. */
function RemovalConfirm({
  tr,
  copy,
  question,
  working,
  onCancel,
  onConfirm,
}: {
  tr: Translate;
  copy: Copy;
  question: string;
  working: boolean;
  onCancel: (button: HTMLElement) => void;
  onConfirm: () => void;
}) {
  return (
    <div
      role="alertdialog"
      aria-label={question}
      className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] px-3 py-2 text-[12.5px] shadow-[inset_0_0_0_1px_var(--status-danger)]"
    >
      <span className="min-w-0 flex-1 basis-[200px] [overflow-wrap:anywhere]">{question}</span>
      <span className="inline-flex shrink-0 items-center gap-2">
        {/* Focused first, so a second Enter or Space never removes anything. */}
        <button
          type="button"
          autoFocus
          disabled={working}
          onClick={(event) => onCancel(event.currentTarget)}
          className={`btn-ghost ${ACTION_CLASS}`}
          style={ACTION}
        >
          {tr("library.cancel")}
        </button>
        <button
          type="button"
          // Not `disabled`: that would drop the focus while GitHub answers.
          aria-disabled={working}
          onClick={() => {
            if (!working) onConfirm();
          }}
          className={`btn-secondary ${ACTION_CLASS}`}
          style={{ ...ACTION, color: "var(--status-danger)" }}
        >
          {working ? copy.removing : copy.confirmAction}
        </button>
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dialog
// ---------------------------------------------------------------------------

export interface CleanupStudioDialogProps {
  tr: Translate;
  locale: SupportedLocale;
  title: string;
  /** The whole library, whatever the list on screen shows. */
  entries: readonly LibraryEntry[];
  repos: Record<string, Repo>;
  events: readonly StarEvent[];
  /** Read when a comparison opens. */
  getTastemakers: () => readonly Tastemaker[];
  /** Opens the details of a repository, in place of this dialog. */
  onOpen: (fullName: string) => void;
  /** Closes this dialog and lists the matches of a search. */
  onShowInLibrary: (query: string) => void;
  starManager: StarManagerActions;
  /** Takes a repository out of Asterism. */
  onRemove: (fullName: string) => void;
  onUnstarFromGithub?: (fullName: string) => void | Promise<StarSyncResult>;
  onClose: () => void;
}

/** Walks through what is worth tidying up, one decision per repository. */
export function CleanupStudioDialog({
  tr,
  locale,
  title,
  entries,
  repos,
  events,
  getTastemakers,
  onOpen,
  onShowInLibrary,
  starManager,
  onRemove,
  onUnstarFromGithub,
  onClose,
}: CleanupStudioDialogProps) {
  const copy = COPY[locale];
  const number = (value: number) => value.toLocaleString(locale);
  const { pairs, progress: scanned } = useSimilarPairs(entries);
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set(keptSuggestions));
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [chosen, setChosen] = useState<Category | "overlap" | null>(null);
  const [shown, setShown] = useState(PAGE_SIZE);
  const [view, setView] = useState<View>("suggestions");
  /** The repository the audit is asked to remove, and the button that asked. */
  const [retiring, setRetiring] = useState<{ entry: LibraryEntry; from: Element | null } | null>(null);
  /** `suggestion id + repository` of the open confirmation. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState<{ text: string; error?: boolean }>({ text: "" });
  const statusRef = useRef<HTMLParagraphElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const nextKey = useRef(0);

  const health = useMemo(() => auditLibrary(entries, repos), [entries, repos]);
  const [startScore] = useState(health.healthScore);

  const suggestions = useMemo(() => {
    const result: Record<Category, Suggestion[]> = { archived: [], stale: [], duplicate: [] };
    // A tagged repository was reviewed before, on this device or another one.
    const open = new Map(
      entries
        .filter(({ star }) => !star.tags.some((tag) => tag.toLowerCase() === REFERENCE_TAG))
        .map((entry) => [repoKey(entry.fullName), entry]),
    );
    for (const report of health.reports) {
      const entry = open.get(repoKey(report.repo));
      const category = report.archived ? "archived" : report.deepDormant ? "stale" : null;
      if (!entry || !category) continue;
      const id = `${category}:${repoKey(report.repo)}`;
      if (!kept.has(id)) result[category].push({ id, entries: [entry] });
    }
    // Longest without a push first.
    result.stale.sort((a, b) =>
      a.entries[0].star.pushedAt.localeCompare(b.entries[0].star.pushedAt),
    );
    for (const { names, concepts } of pairs) {
      const id = pairId(...names);
      const members = names.flatMap((name) => open.get(repoKey(name)) ?? []);
      if (members.length === 2 && !kept.has(id)) {
        result.duplicate.push({ id, entries: members, concepts });
      }
    }
    return result;
  }, [entries, health, kept, pairs]);

  const forecast = useMemo(() => {
    const doomed = new Set(
      [...suggestions.archived, ...suggestions.stale].map(({ entries: [entry] }) => entry),
    );
    if (doomed.size === 0) return health.healthScore;
    return auditLibrary(
      entries.filter((entry) => !doomed.has(entry)),
      repos,
    ).healthScore;
  }, [entries, health, repos, suggestions]);

  const left = CATEGORIES.reduce((sum, { id }) => sum + suggestions[id].length, 0);
  // Dismissed groups are no part of the count: they are only looked for on demand.
  const reviewed = history.filter((item) => item.kind !== "dismiss").length;
  const total = reviewed + left;
  const scanning = scanned < 1;
  // Opens on the first type with something to do, and stays there once the user is working.
  const [initial] = useState<Category>(
    () => CATEGORIES.find(({ id }) => suggestions[id].length > 0)?.id ?? "duplicate",
  );
  const overlapping = chosen === "overlap";
  const category = chosen && chosen !== "overlap" ? chosen : initial;
  const found = useOverlapClusters(entries, overlapping);
  const overlaps = useMemo(() => {
    const present = new Set(entries.map((entry) => entry.fullName));
    return found?.flatMap((cluster) => {
      if (kept.has(overlapId(cluster))) return [];
      const members = cluster.members.filter(({ fullName }) => present.has(fullName));
      return members.length > 1 ? [{ ...cluster, members }] : [];
    });
  }, [entries, found, kept]);
  const [comparing, setComparing] = useState<{
    title: string;
    repos: Repo[];
    tastemakers: readonly Tastemaker[];
  } | null>(null);
  const list = suggestions[category];
  const undoable = history.filter((item) => item.kind !== "remove").at(-1);

  /** Where the focus was, for the suggestion that moves up into the place of a finished one. */
  const returnTo = useRef<number | null>(null);
  useEffect(() => {
    if (returnTo.current === null) return;
    const rows = listRef.current?.children;
    const row = rows?.[Math.min(returnTo.current, rows.length - 1)];
    returnTo.current = null;
    (row?.querySelector<HTMLElement>("button:not(:disabled)") ?? statusRef.current)?.focus();
  }, [history]);

  const finish = (item: Exclude<HistoryItem, { kind: "dismiss" }>, suggestionId: string) => {
    // Only when the focus is still here: a slow answer from GitHub must not pull it back.
    const active = document.activeElement;
    const index = list.findIndex(({ id }) => id === suggestionId);
    const row = listRef.current?.children[index];
    const asked = active?.closest('[role="alertdialog"]');
    if (row?.contains(active) || asked || !active || active === document.body) {
      returnTo.current = Math.max(0, index);
    }
    setHistory((items) => [...items, item]);
    setMessage({ text: copy.done[item.kind](item.repo) });
    setConfirming(null);
    setRetiring(null);
  };

  const reference = (suggestion: Suggestion, repo: string) => {
    const run = starManager.applyCuration([{ fullName: repo, tags: [REFERENCE_TAG], lists: [] }]);
    finish({ key: nextKey.current++, kind: "reference", repo, run }, suggestion.id);
  };

  const setKeep = (id: string, keep: boolean) => {
    if (keep) keptSuggestions.add(id);
    else keptSuggestions.delete(id);
    setKept(new Set(keptSuggestions));
  };

  const keep = ({ id, entries: members }: Suggestion) => {
    setKeep(id, true);
    const repo = members.map(({ fullName }) => fullName).join(" + ");
    finish({ key: nextKey.current++, kind: "keep", repo, id }, id);
  };

  const dismissOverlap = (clusterId: string) => {
    const cluster = found?.find(({ id }) => id === clusterId);
    if (cluster) {
      dismiss(overlapId(cluster), cluster.members.map(({ fullName }) => fullName).join(" + "));
    }
  };

  const dismiss = (id: string, repo: string) => {
    setKeep(id, true);
    setHistory((items) => [...items, { key: nextKey.current++, kind: "dismiss", repo, id }]);
    setMessage({ text: `${copy.dismissed}: ${repo}` });
    // The button that was pressed is gone.
    statusRef.current?.focus();
  };

  const compare = (fullNames: string[]) =>
    setComparing({
      title: fullNames.map((name) => name.split("/")[1]).join(", "),
      repos: fullNames.flatMap((name) => repos[name] ?? []),
      tastemakers: getTastemakers(),
    });

  const remove = async (suggestionId: string, entry: LibraryEntry) => {
    const { fullName, star } = entry;
    setBusy((names) => new Set(names).add(fullName));
    setMessage({ text: "" });
    let code: StarSyncResult["code"] = "ok";
    if (star.fromGithubStar) {
      try {
        // GitHub first: when it refuses, nothing has changed here either.
        code = (await onUnstarFromGithub?.(fullName))?.code ?? "ok";
      } catch {
        code = "network_error";
      }
    }
    setBusy((names) => {
      const next = new Set(names);
      next.delete(fullName);
      return next;
    });
    if (code === "aborted") return;
    if (code !== "ok") {
      const token = code === "no_token" || code === "invalid_token" || code === "missing_scope";
      setMessage({
        text: token ? `${copy.failed(fullName)} ${copy.needsToken}` : copy.failed(fullName),
        error: true,
      });
      return;
    }
    if (star.fromAsterismKeep) onRemove(fullName);
    finish({ key: nextKey.current++, kind: "remove", repo: fullName }, suggestionId);
  };

  const undo = () => {
    if (!undoable) return;
    if (undoable.kind === "reference") starManager.undoCuration(undoable.run);
    else setKeep(undoable.id, false);
    setHistory((items) => items.filter((item) => item !== undoable));
    setMessage({ text: copy.undone(undoable.repo) });
    // The button may disappear together with the last step.
    statusRef.current?.focus();
  };

  /** Archived repositories are decided on right here; the other findings are lists to work on. */
  const runHealthAction = (actionId: string, query: string) => {
    if (actionId !== "review-archived" || suggestions.archived.length === 0) {
      onShowInLibrary(query);
      return;
    }
    focusCategory.current = true;
    setChosen("archived");
    setShown(PAGE_SIZE);
    setConfirming(null);
    setView("suggestions");
  };
  /** The button that was pressed is gone with its tab. */
  const focusCategory = useRef(false);
  const archivedRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (view !== "suggestions" || !focusCategory.current) return;
    focusCategory.current = false;
    archivedRef.current?.focus();
  }, [view]);

  const repoRow = (suggestion: Suggestion, entry: LibraryEntry) => {
    const { fullName, star } = entry;
    const confirmId = `${suggestion.id} ${fullName}`;
    const asking = confirming === confirmId;
    const working = busy.has(fullName);
    const single = suggestion.entries.length === 1;
    const question = copy.confirm[removalKind(entry)](fullName);
    const age = compactAge(star.pushedAt, locale);
    return (
      <div key={fullName} data-repo={fullName} className="min-w-0 py-2">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1 basis-[240px]">
            <a
              href={star.htmlUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={tr("library.goGithubAria", { repo: fullName })}
              className="break-words font-medium text-[var(--ink)] underline decoration-[var(--border-strong)] underline-offset-[3px] [overflow-wrap:anywhere] hover:decoration-current"
            >
              {fullName}
            </a>
            <p className="m-0 mt-0.5 flex flex-wrap items-center gap-x-3 text-[12px] tabular text-[var(--ink-muted)]">
              {star.language && (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 rounded-full"
                    style={{ background: languageColor(star.language) }}
                  />
                  {star.language}
                </span>
              )}
              {star.stars !== null && (
                <span className="inline-flex items-center gap-1">
                  <Star size={11} weight="regular" aria-hidden="true" />
                  {formatStars(star.stars)}
                </span>
              )}
              {age && <span title={star.pushedAt.slice(0, 10)}>{copy.pushed(age)}</span>}
            </p>
            {(entry.summary || star.description) && (
              <p className="m-0 mt-0.5 line-clamp-2 text-[12.5px] leading-[1.5] text-[var(--ink-secondary)] [overflow-wrap:anywhere]">
                {entry.summary || star.description}
              </p>
            )}
          </div>
          {!asking && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={working}
                aria-label={`${copy.reference}: ${fullName}`}
                onClick={() => reference(suggestion, fullName)}
                className={`btn-secondary ${ACTION_CLASS}`}
                style={ACTION}
              >
                {copy.reference}
              </button>
              {single && (
                <button
                  type="button"
                  disabled={working}
                  title={copy.keepTitle}
                  aria-label={`${copy.keep}: ${fullName}`}
                  onClick={() => keep(suggestion)}
                  className={`btn-ghost ${ACTION_CLASS}`}
                  style={ACTION}
                >
                  {copy.keep}
                </button>
              )}
              {(!star.fromGithubStar || onUnstarFromGithub) && (
                <button
                  type="button"
                  disabled={working}
                  aria-label={`${copy.remove}: ${fullName}`}
                  data-remove={fullName}
                  onClick={() => setConfirming(confirmId)}
                  className={`btn-ghost ${ACTION_CLASS}`}
                  style={{ ...ACTION, color: "var(--status-danger)" }}
                >
                  {copy.remove}
                </button>
              )}
            </div>
          )}
        </div>
        {asking && (
          <RemovalConfirm
            tr={tr}
            copy={copy}
            question={question}
            working={working}
            onCancel={(button) => {
              const row = button.closest("[data-repo]");
              setConfirming(null);
              requestAnimationFrame(() => row?.querySelector<HTMLElement>("[data-remove]")?.focus());
            }}
            onConfirm={() => void remove(suggestion.id, entry)}
          />
        )}
      </div>
    );
  };

  const progressText = copy.progress(number(reviewed), number(total));

  return (
    <LibraryDialog
      tr={tr}
      title={title}
      testId="library-cleanup-dialog"
      maxWidth={760}
      onClose={onClose}
      footer={
        <>
          <p
            ref={statusRef}
            role="status"
            tabIndex={-1}
            data-testid="cleanup-status"
            className="m-0 mr-auto min-w-0 flex-1 basis-[180px] text-[12.5px] leading-[1.5] outline-none [overflow-wrap:anywhere]"
            style={{ color: message.error ? "var(--status-danger)" : "var(--ink-secondary)" }}
          >
            {message.text}
          </p>
          {undoable && (
            <button
              type="button"
              aria-label={`${copy.undo}: ${undoable.repo}`}
              title={undoable.repo}
              onClick={undo}
              className="btn-secondary"
            >
              {copy.undo}
            </button>
          )}
          <button type="button" onClick={onClose} className="btn-primary">
            {tr("app.close")}
          </button>
        </>
      }
    >
      <TabList
        ariaLabel={title}
        activeId={view}
        onSelect={(next) => {
          setView(next);
          setRetiring(null);
        }}
        panelIdPrefix="cleanup"
        className="mb-4 flex flex-wrap gap-x-4 border-0 border-b border-solid border-[var(--divider)]"
        items={VIEWS.map((id) => ({ id, label: copy.view[id] }))}
      />
      <div {...tabPanelProps("cleanup", view)}>
        {view === "report" ? (
          <Suspense fallback={null}>
            <LibraryHealthTab entries={entries} locale={locale} onRunAction={runHealthAction} />
          </Suspense>
        ) : view === "duplicates" ? (
          <Suspense fallback={null}>
            <ForkAuditTab
              entries={entries}
              repos={repos}
              locale={locale}
              dismissed={kept}
              onInspect={(fullName) => {
                onClose();
                onOpen(fullName);
              }}
              onRetire={
                onUnstarFromGithub &&
                ((fullName) => {
                  const entry = entries.find((item) => item.fullName === fullName);
                  if (entry) setRetiring({ entry, from: document.activeElement });
                })
              }
              onDismiss={dismiss}
            />
            {retiring && (
              <div className="sticky bottom-0 bg-[var(--surface-elevated)] pb-1 pt-1">
                <RemovalConfirm
                  // A new question focuses its harmless answer again.
                  key={retiring.entry.fullName}
                  tr={tr}
                  copy={copy}
                  question={copy.confirm[removalKind(retiring.entry)](retiring.entry.fullName)}
                  working={busy.has(retiring.entry.fullName)}
                  onCancel={() => {
                    setRetiring(null);
                    if (retiring.from instanceof HTMLElement) retiring.from.focus();
                  }}
                  onConfirm={() => void remove("", retiring.entry)}
                />
              </div>
            )}
          </Suspense>
        ) : view === "changelog" ? (
          <Suspense fallback={null}>
            <ChangelogTab
              entries={entries}
              repos={repos}
              locale={locale}
              onOpen={(fullName) => {
                onClose();
                onOpen(fullName);
              }}
            />
          </Suspense>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
              <p
                data-testid="cleanup-health"
                title={copy.forecast}
                className="m-0 flex flex-wrap items-baseline gap-x-2 tabular"
              >
                <span className="text-[12.5px] text-[var(--ink-secondary)]">{copy.health}</span>
                <strong className="text-[26px] font-semibold leading-none">{health.healthScore}</strong>
                {forecast > health.healthScore && (
                  <>
                    <ArrowRight size={14} weight="bold" aria-label="→" className="self-center text-[var(--ink-muted)]" />
                    <strong
                      data-testid="cleanup-forecast"
                      className="text-[26px] font-semibold leading-none text-[var(--status-ok)]"
                    >
                      {forecast}
                    </strong>
                  </>
                )}
                {health.healthScore > startScore && (
                  <span className="text-[12.5px] text-[var(--status-ok)]">
                    {copy.gained(number(health.healthScore - startScore))}
                  </span>
                )}
              </p>
              <span data-testid="cleanup-progress" className="text-[12.5px] tabular text-[var(--ink-secondary)]">
                {progressText}
              </span>
            </div>
            {forecast > health.healthScore && (
              <p className="m-0 mt-1 text-[12px] leading-[1.5] text-[var(--ink-muted)]">{copy.forecast}</p>
            )}
            <div
              role="progressbar"
              aria-label={title}
              aria-valuemin={0}
              aria-valuemax={Math.max(1, total)}
              aria-valuenow={total === 0 ? 1 : reviewed}
              aria-valuetext={progressText}
              className="mt-2.5 h-1 overflow-hidden rounded-full bg-[var(--surface-active)]"
            >
              <div
                className="h-full origin-left rounded-full bg-[var(--status-ok)]"
                style={{
                  transform: `scaleX(${total === 0 ? 1 : reviewed / total})`,
                  transition: "transform 200ms var(--ease-out)",
                }}
              />
            </div>

            <div role="group" aria-label={copy.categories} className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {CATEGORIES.map(({ id, icon: Icon, color }) => {
                const active = !overlapping && id === category;
                return (
                  <button
                    key={id}
                    ref={id === "archived" ? archivedRef : undefined}
                    type="button"
                    aria-pressed={active}
                    data-testid={`cleanup-category-${id}`}
                    onClick={() => {
                      setChosen(id);
                      setShown(PAGE_SIZE);
                      setConfirming(null);
                    }}
                    className="btn-press flex min-w-0 cursor-pointer flex-col items-start gap-1 rounded-[var(--radius-md)] border-0 px-3 py-2.5 text-left"
                    style={{
                      background: active ? "var(--surface-active)" : "transparent",
                      boxShadow: `inset 0 0 0 1px ${active ? "var(--ink-muted)" : "var(--border)"}`,
                      color: "var(--ink)",
                    }}
                  >
                    <span className="flex items-center gap-2">
                      <Icon size={16} weight="regular" color={color} aria-hidden="true" />
                      <span className="text-[18px] font-semibold leading-none tabular">
                        {number(suggestions[id].length)}
                      </span>
                    </span>
                    <span className="text-[12px] leading-[1.35] text-[var(--ink-secondary)]">
                      {copy.category[id]}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                aria-pressed={overlapping}
                data-testid="cleanup-category-overlap"
                onClick={() => {
                  setChosen("overlap");
                  setConfirming(null);
                }}
                className="btn-press flex min-w-0 cursor-pointer flex-col items-start gap-1 rounded-[var(--radius-md)] border-0 px-3 py-2.5 text-left"
                style={{
                  background: overlapping ? "var(--surface-active)" : "transparent",
                  boxShadow: `inset 0 0 0 1px ${overlapping ? "var(--ink-muted)" : "var(--border)"}`,
                  color: "var(--ink)",
                }}
              >
                <span className="flex min-h-[18px] items-center gap-2">
                  <Intersect size={16} weight="regular" color="var(--starlight-ink)" aria-hidden="true" />
                  {overlaps && (
                    <span className="text-[18px] font-semibold leading-none tabular">
                      {number(overlaps.length)}
                    </span>
                  )}
                </span>
                <span className="text-[12px] leading-[1.35] text-[var(--ink-secondary)]">
                  {copy.overlap}
                </span>
              </button>
            </div>

            {overlapping &&
              (overlaps ? (
                <Suspense fallback={null}>
                  <OverlapClustersPanel
                    className="mt-4"
                    locale={locale}
                    clusters={overlaps}
                    onCompareCluster={compare}
                    onSelectRepo={(fullName) => {
                      onClose();
                      onOpen(fullName);
                    }}
                    onDismissCluster={dismissOverlap}
                  />
                </Suspense>
              ) : (
                <p role="status" className="m-0 py-8 text-center text-[var(--ink-muted)]">
                  {copy.overlapScanning}
                </p>
              ))}
            {comparing && (
              <CompareDialog tr={tr} events={events} {...comparing} onClose={() => setComparing(null)} />
            )}
            {!overlapping && category === "duplicate" && scanning && (
              <p data-testid="cleanup-scanning" className="m-0 mt-3 text-[12px] tabular text-[var(--ink-muted)]">
                {copy.scanning(
                  scanned.toLocaleString(locale, { style: "percent", maximumFractionDigits: 0 }),
                )}
              </p>
            )}
            {overlapping ? null : list.length > 0 ? (
              <>
                <p className="m-0 mt-3 text-[12.5px] leading-[1.5] text-[var(--ink-secondary)]">
                  {copy.hint[category]}
                </p>
                <ul ref={listRef} aria-label={copy.category[category]} className="m-0 mt-1 list-none p-0">
                  {list.slice(0, shown).map((suggestion) => (
                    <li
                      key={suggestion.id}
                      data-testid="cleanup-suggestion"
                      className="border-0 border-b border-solid border-[var(--divider)] py-1 last:border-b-0"
                    >
                      {suggestion.entries.map((entry) => repoRow(suggestion, entry))}
                      {suggestion.entries.length > 1 && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                          <span className="min-w-0 text-[12px] text-[var(--ink-muted)] [overflow-wrap:anywhere]">
                            {copy.shared}: {suggestion.concepts?.join(", ")}
                          </span>
                          <button
                            type="button"
                            title={copy.keepTitle}
                            disabled={suggestion.entries.some(({ fullName }) => busy.has(fullName))}
                            aria-label={`${copy.keepBoth}: ${suggestion.entries.map((e) => e.fullName).join(" + ")}`}
                            onClick={() => keep(suggestion)}
                            className={`btn-ghost ${ACTION_CLASS}`}
                            style={ACTION}
                          >
                            {copy.keepBoth}
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                {list.length > shown && (
                  <div className="mt-3 text-center">
                    <button
                      type="button"
                      onClick={() => setShown(shown + PAGE_SIZE)}
                      className="btn-secondary"
                      style={ACTION}
                    >
                      {tr("library.showMore", { count: Math.min(PAGE_SIZE, list.length - shown) })}
                    </button>
                  </div>
                )}
              </>
            ) : (
              !(category === "duplicate" && scanning) && (
                <p className="m-0 py-8 text-center text-[var(--ink-muted)]">{copy.empty[category]}</p>
              )
            )}
          </>
        )}
      </div>
    </LibraryDialog>
  );
}
