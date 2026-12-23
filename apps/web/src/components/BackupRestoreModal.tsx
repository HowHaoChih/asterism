import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Archive, Check, Equals, Question, Warning, WarningOctagon, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";

/**
 * BackupRestoreModal — lists the local snapshots, shows what restoring one of
 * them would change, and asks for an explicit confirmation before data is lost.
 *
 * The shapes mirror the desktop backup commands and the snapshot diff engine
 * without importing either, so the host decides how both are wired in.
 *
 * A restore whose effect is not known (no preview, or a preview that failed) is
 * treated like a destructive one: it needs the same confirmation.
 */

export interface BackupSnapshotItem {
  id: string;
  sizeBytes: number;
  createdUnixMs: number;
}

export interface BackupDiffPreviewView {
  risk: "no_change" | "safe" | "moderate" | "destructive";
  starsAdded: number;
  starsRemoved: number;
  starsUnchanged: number;
  notesAdded: number;
  notesRemoved: number;
  notesModified: number;
  tastemakersAdded: number;
  tastemakersRemoved: number;
  rulesAdded: number;
  rulesRemoved: number;
  summaryLine: string;
}

export interface BackupRestoreModalProps {
  open: boolean;
  snapshots: readonly BackupSnapshotItem[];
  isCreating?: boolean;
  isRestoring?: boolean;
  errorMessage?: string | null;
  locale?: string;
  onCreateSnapshot: () => void | Promise<void>;
  onInspectSnapshot?: (id: string) => BackupDiffPreviewView | Promise<BackupDiffPreviewView>;
  /** Expected to back up the current state before it is replaced. */
  onRestoreSnapshot: (id: string) => void | Promise<void>;
  onClose: () => void;
}

type ModalLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";
type Risk = BackupDiffPreviewView["risk"];
/** `unknown` stands for a restore whose effect could not be computed. */
type RiskLevel = Risk | "unknown";

interface ModalCopy {
  title: string;
  subtitle: string;
  close: string;
  cancel: string;
  create: string;
  createFirst: string;
  creating: string;
  createFailed: string;
  listTitle: string;
  latest: string;
  unknownTime: string;
  unknownSize: string;
  emptyTitle: string;
  emptyBody: string;
  previewTitle: string;
  pickHint: string;
  loading: string;
  previewFailed: string;
  previewUnavailable: string;
  retry: string;
  risk: Record<RiskLevel, { label: string; hint: string }>;
  stars: string;
  notes: string;
  tastemakers: string;
  rules: string;
  added: string;
  removed: string;
  unchanged: string;
  modified: string;
  lost: string;
  confirmDestructive: string;
  confirmUnknown: string;
  confirmHint: string;
  restore: string;
  restoring: string;
  restoreFailed: string;
}

const COPY: Record<ModalLocale, ModalCopy> = {
  "zh-TW": {
    title: "本機快照與還原",
    subtitle: "本機保留最近 5 份快照。還原前可先查看會改變哪些資料。",
    close: "關閉",
    cancel: "取消",
    create: "立即建立快照",
    createFirst: "建立首份快照",
    creating: "建立中…",
    createFailed: "無法建立快照，請再試一次。",
    listTitle: "最近的快照",
    latest: "最新",
    unknownTime: "時間不明",
    unknownSize: "大小不明",
    emptyTitle: "還沒有任何快照",
    emptyBody: "快照會保存目前的星標、筆記、伯樂與規則，之後隨時可以還原。",
    previewTitle: "還原差異預覽",
    pickHint: "選取一份快照，查看還原後會有哪些變動。",
    loading: "正在比對快照與目前資料…",
    previewFailed: "無法產生差異預覽，還原的影響不明。",
    previewUnavailable: "目前無法提供差異預覽，還原的影響不明。",
    retry: "重新比對",
    risk: {
      no_change: { label: "無變動", hint: "這份快照與目前資料相同。" },
      safe: { label: "安全", hint: "不會遺失星標、筆記或規則。" },
      moderate: { label: "需留意", hint: "少量現有資料會被移除或覆寫。" },
      destructive: { label: "高風險", hint: "大量現有資料會被移除。" },
      unknown: { label: "影響不明", hint: "還原可能會移除現有資料。" },
    },
    stars: "星標",
    notes: "筆記",
    tastemakers: "伯樂",
    rules: "規則",
    added: "新增",
    removed: "移除",
    unchanged: "不變",
    modified: "修改",
    lost: "遺失",
    confirmDestructive: "我了解此還原將移除部分現有資料並已自動備份現況",
    confirmUnknown: "我了解此還原的影響不明，可能移除部分現有資料",
    confirmHint: "勾選後才能還原。",
    restore: "還原此快照",
    restoring: "還原中…",
    restoreFailed: "無法還原快照，請再試一次。",
  },
  "zh-CN": {
    title: "本地快照与还原",
    subtitle: "本地保留最近 5 份快照。还原前可先查看会改变哪些数据。",
    close: "关闭",
    cancel: "取消",
    create: "立即创建快照",
    createFirst: "创建首份快照",
    creating: "创建中…",
    createFailed: "无法创建快照，请重试。",
    listTitle: "最近的快照",
    latest: "最新",
    unknownTime: "时间未知",
    unknownSize: "大小未知",
    emptyTitle: "还没有任何快照",
    emptyBody: "快照会保存当前的星标、笔记、伯乐与规则，之后随时可以还原。",
    previewTitle: "还原差异预览",
    pickHint: "选择一份快照，查看还原后会有哪些变化。",
    loading: "正在比对快照与当前数据…",
    previewFailed: "无法生成差异预览，还原的影响未知。",
    previewUnavailable: "当前无法提供差异预览，还原的影响未知。",
    retry: "重新比对",
    risk: {
      no_change: { label: "无变化", hint: "这份快照与当前数据相同。" },
      safe: { label: "安全", hint: "不会丢失星标、笔记或规则。" },
      moderate: { label: "需留意", hint: "少量现有数据会被移除或覆盖。" },
      destructive: { label: "高风险", hint: "大量现有数据会被移除。" },
      unknown: { label: "影响未知", hint: "还原可能会移除现有数据。" },
    },
    stars: "星标",
    notes: "笔记",
    tastemakers: "伯乐",
    rules: "规则",
    added: "新增",
    removed: "移除",
    unchanged: "不变",
    modified: "修改",
    lost: "丢失",
    confirmDestructive: "我了解此还原将移除部分现有数据并已自动备份现状",
    confirmUnknown: "我了解此还原的影响未知，可能移除部分现有数据",
    confirmHint: "勾选后才能还原。",
    restore: "还原此快照",
    restoring: "还原中…",
    restoreFailed: "无法还原快照，请重试。",
  },
  en: {
    title: "Local snapshots and restore",
    subtitle: "The last 5 snapshots stay on this device. See what a restore would change before you run it.",
    close: "Close",
    cancel: "Cancel",
    create: "Create snapshot now",
    createFirst: "Create first snapshot",
    creating: "Creating…",
    createFailed: "Could not create the snapshot. Try again.",
    listTitle: "Recent snapshots",
    latest: "Latest",
    unknownTime: "Unknown time",
    unknownSize: "Unknown size",
    emptyTitle: "No snapshots yet",
    emptyBody: "A snapshot keeps your current stars, notes, curators and rules, so you can return to them later.",
    previewTitle: "What a restore would change",
    pickHint: "Select a snapshot to see what restoring it would change.",
    loading: "Comparing the snapshot with your current data…",
    previewFailed: "The preview failed, so the effect of this restore is unknown.",
    previewUnavailable: "No preview is available, so the effect of this restore is unknown.",
    retry: "Compare again",
    risk: {
      no_change: { label: "No change", hint: "This snapshot matches your current data." },
      safe: { label: "Safe", hint: "No stars, notes or rules are lost." },
      moderate: { label: "Needs care", hint: "Some current data is removed or overwritten." },
      destructive: { label: "High risk", hint: "A large amount of current data is removed." },
      unknown: { label: "Unknown effect", hint: "The restore may remove current data." },
    },
    stars: "Stars",
    notes: "Notes",
    tastemakers: "Curators",
    rules: "Rules",
    added: "Added",
    removed: "Removed",
    unchanged: "Unchanged",
    modified: "Modified",
    lost: "Lost",
    confirmDestructive:
      "I understand this restore removes some of my current data, and that the current state is backed up automatically",
    confirmUnknown: "I understand the effect of this restore is unknown and it may remove current data",
    confirmHint: "Tick the box to enable the restore.",
    restore: "Restore this snapshot",
    restoring: "Restoring…",
    restoreFailed: "Could not restore the snapshot. Try again.",
  },
  ja: {
    title: "ローカルスナップショットと復元",
    subtitle: "直近 5 件のスナップショットをこの端末に保存します。復元の前に変更内容を確認できます。",
    close: "閉じる",
    cancel: "キャンセル",
    create: "今すぐスナップショットを作成",
    createFirst: "最初のスナップショットを作成",
    creating: "作成中…",
    createFailed: "スナップショットを作成できませんでした。もう一度お試しください。",
    listTitle: "最近のスナップショット",
    latest: "最新",
    unknownTime: "日時不明",
    unknownSize: "サイズ不明",
    emptyTitle: "スナップショットはまだありません",
    emptyBody: "現在のスター、メモ、キュレーター、ルールを保存し、あとからいつでも復元できます。",
    previewTitle: "復元による変更のプレビュー",
    pickHint: "スナップショットを選ぶと、復元による変更を確認できます。",
    loading: "現在のデータと比較しています…",
    previewFailed: "プレビューを作成できなかったため、復元の影響は不明です。",
    previewUnavailable: "プレビューを利用できないため、復元の影響は不明です。",
    retry: "もう一度比較",
    risk: {
      no_change: { label: "変更なし", hint: "現在のデータと同じ内容です。" },
      safe: { label: "安全", hint: "スター、メモ、ルールは失われません。" },
      moderate: { label: "要注意", hint: "現在のデータの一部が削除または上書きされます。" },
      destructive: { label: "高リスク", hint: "現在のデータが大量に削除されます。" },
      unknown: { label: "影響不明", hint: "現在のデータが削除される可能性があります。" },
    },
    stars: "スター",
    notes: "メモ",
    tastemakers: "キュレーター",
    rules: "ルール",
    added: "追加",
    removed: "削除",
    unchanged: "変更なし",
    modified: "変更",
    lost: "消失",
    confirmDestructive: "この復元で現在のデータの一部が削除されること、現在の状態が自動でバックアップされることを理解しました",
    confirmUnknown: "この復元の影響は不明で、現在のデータが削除される可能性があることを理解しました",
    confirmHint: "チェックを入れると復元できます。",
    restore: "このスナップショットを復元",
    restoring: "復元中…",
    restoreFailed: "スナップショットを復元できませんでした。もう一度お試しください。",
  },
  ko: {
    title: "로컬 스냅샷 및 복원",
    subtitle: "최근 스냅샷 5개를 이 기기에 보관합니다. 복원하기 전에 무엇이 바뀌는지 확인할 수 있습니다.",
    close: "닫기",
    cancel: "취소",
    create: "지금 스냅샷 만들기",
    createFirst: "첫 스냅샷 만들기",
    creating: "만드는 중…",
    createFailed: "스냅샷을 만들지 못했습니다. 다시 시도하세요.",
    listTitle: "최근 스냅샷",
    latest: "최신",
    unknownTime: "시간 알 수 없음",
    unknownSize: "크기 알 수 없음",
    emptyTitle: "아직 스냅샷이 없습니다",
    emptyBody: "현재 스타, 메모, 큐레이터, 규칙을 저장해 두고 언제든지 복원할 수 있습니다.",
    previewTitle: "복원 변경 사항 미리보기",
    pickHint: "스냅샷을 선택하면 복원 시 바뀌는 내용을 볼 수 있습니다.",
    loading: "현재 데이터와 비교하는 중…",
    previewFailed: "미리보기를 만들지 못해 복원의 영향을 알 수 없습니다.",
    previewUnavailable: "미리보기를 사용할 수 없어 복원의 영향을 알 수 없습니다.",
    retry: "다시 비교",
    risk: {
      no_change: { label: "변경 없음", hint: "현재 데이터와 같은 스냅샷입니다." },
      safe: { label: "안전", hint: "스타, 메모, 규칙이 사라지지 않습니다." },
      moderate: { label: "주의 필요", hint: "현재 데이터 일부가 삭제되거나 덮어쓰입니다." },
      destructive: { label: "고위험", hint: "현재 데이터가 대량으로 삭제됩니다." },
      unknown: { label: "영향 알 수 없음", hint: "현재 데이터가 삭제될 수 있습니다." },
    },
    stars: "스타",
    notes: "메모",
    tastemakers: "큐레이터",
    rules: "규칙",
    added: "추가",
    removed: "삭제",
    unchanged: "유지",
    modified: "수정",
    lost: "손실",
    confirmDestructive: "이 복원으로 현재 데이터 일부가 삭제되며 현재 상태가 자동으로 백업됨을 이해했습니다",
    confirmUnknown: "이 복원의 영향을 알 수 없으며 현재 데이터가 삭제될 수 있음을 이해했습니다",
    confirmHint: "체크해야 복원할 수 있습니다.",
    restore: "이 스냅샷 복원",
    restoring: "복원 중…",
    restoreFailed: "스냅샷을 복원하지 못했습니다. 다시 시도하세요.",
  },
};

function resolveLocale(locale: string | undefined): ModalLocale {
  // Like the other dialogs: no locale means the app default, an unknown one means English.
  if (!locale) return "zh-TW";
  const tag = locale.trim().toLowerCase().replace(/_/g, "-");
  const [language, ...rest] = tag.split("-");
  if (language === "zh") {
    if (rest.includes("hans")) return "zh-CN";
    return rest.some((part) => part === "tw" || part === "hk" || part === "mo" || part === "hant")
      ? "zh-TW"
      : "zh-CN";
  }
  return language === "ja" || language === "ko" ? language : "en";
}

/** The desktop app rotates out everything older. */
const MAX_VISIBLE_SNAPSHOTS = 5;

function visibleSnapshots(snapshots: readonly BackupSnapshotItem[]): BackupSnapshotItem[] {
  const seen = new Set<string>();
  const age = (item: BackupSnapshotItem) =>
    Number.isFinite(item.createdUnixMs) ? item.createdUnixMs : Number.NEGATIVE_INFINITY;
  return (snapshots ?? [])
    .filter((item) => {
      if (!item || typeof item.id !== "string" || item.id === "" || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    })
    .sort((a, b) => (age(a) === age(b) ? 0 : age(b) - age(a)))
    .slice(0, MAX_VISIBLE_SNAPSHOTS);
}

/** `null` when the size cannot be right. */
function formatBytes(bytes: number): string | null {
  if (!Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = Math.round((bytes / 1024) * 10) / 10;
  // Rounding can reach the next unit: 1048575 bytes are 1 MB, not 1024 KB.
  return kb < 1024 ? `${kb} KB` : `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB`;
}

function formatTime(unixMs: number, lang: ModalLocale): string | null {
  if (!Number.isFinite(unixMs) || unixMs <= 0) return null;
  const date = new Date(unixMs);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "medium" }).format(date);
}

function safeCount(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

const KNOWN_RISKS: readonly string[] = ["no_change", "safe", "moderate", "destructive"] satisfies Risk[];

function isPreview(value: unknown): value is BackupDiffPreviewView {
  return (
    typeof value === "object" &&
    value !== null &&
    KNOWN_RISKS.includes((value as { risk?: unknown }).risk as string)
  );
}

const RISK_STYLE: Record<RiskLevel, { icon: typeof Check; color: string; background: string }> = {
  no_change: { icon: Equals, color: "var(--ink-secondary)", background: "var(--surface-active)" },
  safe: { icon: Check, color: "var(--status-ok)", background: "var(--status-ok-soft)" },
  moderate: { icon: Warning, color: "var(--status-warn)", background: "var(--status-warn-soft)" },
  destructive: {
    icon: WarningOctagon,
    color: "var(--status-danger)",
    background: "var(--status-danger-soft)",
  },
  unknown: { icon: Question, color: "var(--status-warn)", background: "var(--status-warn-soft)" },
};

type Inspection =
  | { status: "loading" }
  | { status: "ready"; preview: BackupDiffPreviewView }
  | { status: "failed" }
  | { status: "unavailable" };

const TOUCH_HEIGHT = "min-h-9 [@media(hover:none)]:min-h-11";
const FOCUS_RING =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]";
const DISABLED = "disabled:cursor-not-allowed disabled:opacity-50";

export function BackupRestoreModal(props: BackupRestoreModalProps) {
  // Mounting on open starts every visit without a selection or a confirmation.
  return props.open ? <BackupRestorePanel {...props} /> : null;
}

function BackupRestorePanel({
  snapshots,
  isCreating = false,
  isRestoring = false,
  errorMessage,
  locale,
  onCreateSnapshot,
  onInspectSnapshot,
  onRestoreSnapshot,
  onClose,
}: Omit<BackupRestoreModalProps, "open">) {
  const lang = resolveLocale(locale);
  const copy = COPY[lang];
  const uid = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const previewRef = useRef<HTMLElement | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspection, setInspection] = useState<Inspection>({ status: "loading" });
  const [inspectRun, setInspectRun] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState<"create" | "restore" | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  // State lags behind a second click in the same frame; the ref does not.
  const pendingRef = useRef(false);

  // The caller may pass an inline callback; that must not start a new comparison.
  const onInspectRef = useRef(onInspectSnapshot);
  onInspectRef.current = onInspectSnapshot;

  const items = useMemo(() => visibleSnapshots(snapshots), [snapshots]);
  const selected = items.find((item) => item.id === selectedId) ?? null;
  const activeId = selected?.id ?? null;

  const creating = isCreating || pending === "create";
  const restoring = isRestoring || pending === "restore";
  const busy = creating || restoring;

  /** Forgets everything known about the previous comparison, including the consent to it. */
  const resetInspection = () => {
    setInspection({ status: "loading" });
    setConfirmed(false);
  };

  const select = (id: string) => {
    if (id === selectedId) return;
    setSelectedId(id);
    resetInspection();
    setLocalError(null);
  };

  const inspectAgain = () => {
    resetInspection();
    setInspectRun((run) => run + 1);
  };

  // The selected snapshot was rotated out: a later one must not inherit its confirmation.
  useEffect(() => {
    if (selectedId !== null && activeId === null) {
      setSelectedId(null);
      resetInspection();
    }
  }, [selectedId, activeId]);

  // A finished restore changed the current data, so the preview no longer holds.
  const wasRestoring = useRef(false);
  useEffect(() => {
    if (wasRestoring.current && !restoring) inspectAgain();
    wasRestoring.current = restoring;
  }, [restoring]);

  useEffect(() => {
    if (activeId === null) return;
    const inspect = onInspectRef.current;
    if (!inspect) {
      setInspection({ status: "unavailable" });
      return;
    }
    let cancelled = false;
    void (async () => {
      let next: Inspection = { status: "failed" };
      try {
        const preview = await inspect(activeId);
        if (isPreview(preview)) next = { status: "ready", preview };
      } catch {
        // Stays "failed"; details of the error are not for the reader.
      }
      // An answer for a snapshot that is no longer selected is dropped.
      if (!cancelled) setInspection(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [activeId, inspectRun]);

  // On a phone the preview sits below the list.
  useEffect(() => {
    if (activeId !== null && inspection.status !== "loading") {
      previewRef.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [activeId, inspection]);

  const run = async (kind: "create" | "restore", action: () => void | Promise<void>, failed: string) => {
    if (busy || pendingRef.current) return;
    pendingRef.current = true;
    setPending(kind);
    setLocalError(null);
    try {
      await action();
    } catch {
      setLocalError(failed);
    } finally {
      pendingRef.current = false;
      setPending(null);
    }
  };

  const preview = inspection.status === "ready" ? inspection.preview : null;
  const compared = activeId !== null && inspection.status !== "loading";
  const risk: RiskLevel | null = compared ? (preview?.risk ?? "unknown") : null;
  const needsConfirmation = risk === "destructive" || risk === "unknown";
  const canRestore = risk !== null && !busy && (!needsConfirmation || confirmed);

  const create = () => void run("create", onCreateSnapshot, copy.createFailed);
  const restore = () => {
    if (activeId === null || !canRestore) return;
    void run("restore", () => onRestoreSnapshot(activeId), copy.restoreFailed);
  };

  const error = errorMessage || localError;
  const summary = preview && typeof preview.summaryLine === "string" ? preview.summaryLine.trim() : "";
  let announcement = "";
  if (creating) announcement = copy.creating;
  else if (restoring) announcement = copy.restoring;
  else if (risk !== null) announcement = `${copy.risk[risk].label} · ${copy.risk[risk].hint}`;
  else if (activeId !== null) announcement = copy.loading;

  const createButton = (label: string, className: string) => (
    <button
      type="button"
      onClick={create}
      disabled={busy}
      aria-busy={creating}
      data-testid="backup-restore-create"
      className={`${className} ${TOUCH_HEIGHT} ${FOCUS_RING} ${DISABLED}`}
    >
      <Archive size={15} aria-hidden="true" />
      {creating ? copy.creating : label}
    </button>
  );

  return createPortal(
    <div
      className="drawer-backdrop fixed inset-0 z-50 flex items-center justify-center p-3"
      data-testid="backup-restore-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-title`}
        aria-describedby={`${uid}-subtitle`}
        lang={lang}
        data-testid="backup-restore-dialog"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full min-w-0 max-w-[720px] flex-col overflow-hidden"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-0 border-b border-solid border-[var(--divider)] py-2.5 pl-4 pr-3">
          <div className="min-w-0">
            <h2 id={`${uid}-title`} className="heading-section m-0 min-w-0" style={{ fontSize: 15 }}>
              {copy.title}
            </h2>
            <p id={`${uid}-subtitle`} className="m-0 mt-1 min-w-0 text-[12.5px] text-[var(--ink-muted)]">
              {copy.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={copy.close}
            data-testid="backup-restore-close"
            className={`btn-ghost h-8 w-8 shrink-0 ${TOUCH_HEIGHT} ${FOCUS_RING}`}
            style={{ padding: 0 }}
          >
            <X size={15} weight="regular" aria-hidden="true" />
          </button>
        </div>

        <p role="status" data-testid="backup-restore-status" className="sr-only">
          {announcement}
        </p>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-3 text-[13px]">
          {error && (
            <p
              role="alert"
              data-testid="backup-restore-error"
              className="m-0 flex min-w-0 items-start gap-2 text-[var(--status-danger)]"
            >
              <Warning size={15} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span className="min-w-0 break-words">{error}</span>
            </p>
          )}

          {items.length === 0 ? (
            <div
              data-testid="backup-restore-empty"
              className="flex flex-col items-center gap-2 px-2 py-8 text-center"
            >
              <Archive size={24} aria-hidden="true" className="text-[var(--ink-muted)]" />
              <h3 className="heading-section m-0" style={{ fontSize: 14 }}>
                {copy.emptyTitle}
              </h3>
              <p className="m-0 mb-2 max-w-[420px] text-[var(--ink-muted)]">{copy.emptyBody}</p>
              {createButton(copy.createFirst, "btn-primary")}
            </div>
          ) : (
            <>
              <fieldset className="m-0 min-w-0 border-0 p-0" data-testid="backup-restore-list">
                <legend className="sr-only">{copy.listTitle}</legend>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h3 aria-hidden="true" className="heading-section m-0" style={{ fontSize: 13 }}>
                    {copy.listTitle}
                  </h3>
                  {createButton(copy.create, "btn-secondary")}
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  {items.map((item, index) => {
                    const active = item.id === activeId;
                    return (
                      <label
                        key={item.id}
                        data-testid={`backup-restore-item-${item.id}`}
                        className="flex min-w-0 cursor-pointer items-start gap-2.5 border border-solid px-3 py-2"
                        style={{
                          borderColor: active ? "var(--accent)" : "var(--border)",
                          borderRadius: "var(--radius-md)",
                          background: active ? "var(--surface-active)" : undefined,
                        }}
                      >
                        <input
                          type="radio"
                          name={`${uid}-snapshot`}
                          value={item.id}
                          checked={active}
                          disabled={restoring}
                          onChange={() => select(item.id)}
                          className={`m-0 mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)] ${FOCUS_RING}`}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="tabular font-medium">
                              {formatTime(item.createdUnixMs, lang) ?? copy.unknownTime}
                            </span>
                            {index === 0 && <span className="badge-subtle">{copy.latest}</span>}
                            <span
                              className="tabular text-[12px] text-[var(--ink-muted)]"
                              data-testid={`backup-restore-size-${item.id}`}
                            >
                              {formatBytes(item.sizeBytes) ?? copy.unknownSize}
                            </span>
                          </span>
                          <span className="font-mono-code mt-0.5 block break-all text-[11.5px] text-[var(--ink-muted)]">
                            {item.id}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              <section ref={previewRef} aria-labelledby={`${uid}-preview`} className="min-w-0">
                <h3 id={`${uid}-preview`} className="heading-section m-0 mb-2" style={{ fontSize: 13 }}>
                  {copy.previewTitle}
                </h3>
                {activeId === null && (
                  <p data-testid="backup-restore-pick" className="m-0 text-[var(--ink-muted)]">
                    {copy.pickHint}
                  </p>
                )}
                {activeId !== null && risk === null && (
                  <p
                    data-testid="backup-restore-loading"
                    aria-busy="true"
                    className="m-0 text-[var(--ink-muted)]"
                  >
                    {copy.loading}
                  </p>
                )}
                {risk !== null && (
                  <div
                    data-testid="backup-restore-preview"
                    data-risk={risk}
                    className="flex min-w-0 flex-col gap-3 border border-solid border-[var(--border)] p-3"
                    style={{ borderRadius: "var(--radius-md)" }}
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <RiskBadge risk={risk} label={copy.risk[risk].label} />
                      <span className="min-w-0 text-[var(--ink-secondary)]">{copy.risk[risk].hint}</span>
                    </div>
                    {preview ? (
                      <>
                        {summary && (
                          <p data-testid="backup-restore-summary" className="m-0 min-w-0 break-words">
                            {summary}
                          </p>
                        )}
                        <dl className="m-0 flex min-w-0 flex-col gap-1.5">
                          <DiffRow id="stars" label={copy.stars}>
                            <Delta sign="+" label={copy.added} value={preview.starsAdded} />
                            <Delta sign="−" label={copy.removed} value={preview.starsRemoved} loss />
                            <Delta sign="=" label={copy.unchanged} value={preview.starsUnchanged} />
                          </DiffRow>
                          <DiffRow id="notes" label={copy.notes}>
                            <Delta sign="+" label={copy.added} value={preview.notesAdded} />
                            <Delta sign="~" label={copy.modified} value={preview.notesModified} />
                            <Delta sign="−" label={copy.lost} value={preview.notesRemoved} loss />
                          </DiffRow>
                          <DiffRow id="tastemakers" label={copy.tastemakers}>
                            <Delta sign="+" label={copy.added} value={preview.tastemakersAdded} />
                            <Delta sign="−" label={copy.removed} value={preview.tastemakersRemoved} loss />
                          </DiffRow>
                          <DiffRow id="rules" label={copy.rules}>
                            <Delta sign="+" label={copy.added} value={preview.rulesAdded} />
                            <Delta sign="−" label={copy.removed} value={preview.rulesRemoved} loss />
                          </DiffRow>
                        </dl>
                      </>
                    ) : (
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <p data-testid="backup-restore-no-preview" className="m-0 min-w-0">
                          {inspection.status === "failed" ? copy.previewFailed : copy.previewUnavailable}
                        </p>
                        {inspection.status === "failed" && (
                          <button
                            type="button"
                            onClick={inspectAgain}
                            disabled={restoring}
                            data-testid="backup-restore-retry"
                            className={`btn-secondary ${TOUCH_HEIGHT} ${FOCUS_RING} ${DISABLED}`}
                          >
                            {copy.retry}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>
            </>
          )}
        </div>

        {items.length > 0 && (
          <div className="flex shrink-0 flex-col gap-3 border-0 border-t border-solid border-[var(--divider)] px-4 py-3">
            {/* Kept next to the button it unlocks, so it never scrolls out of view. */}
            {needsConfirmation && (
              <div
                className="min-w-0 px-3 py-2 text-[13px]"
                style={{ borderRadius: "var(--radius-md)", background: "var(--status-danger-soft)" }}
              >
                <label className="flex min-w-0 cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    disabled={restoring}
                    onChange={(event) => setConfirmed(event.target.checked)}
                    aria-describedby={`${uid}-confirm-hint`}
                    data-testid="backup-restore-confirm"
                    className={`m-0 mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--status-danger)] ${FOCUS_RING}`}
                  />
                  <span className="min-w-0 font-medium">
                    {risk === "destructive" ? copy.confirmDestructive : copy.confirmUnknown}
                  </span>
                </label>
                <p id={`${uid}-confirm-hint`} className="m-0 mt-1 pl-[26px] text-[12px] text-[var(--ink-secondary)]">
                  {copy.confirmHint}
                </p>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                data-testid="backup-restore-cancel"
                className={`btn-secondary ${TOUCH_HEIGHT} ${FOCUS_RING}`}
              >
                {copy.cancel}
              </button>
              <button
                type="button"
                onClick={restore}
                disabled={!canRestore}
                aria-busy={restoring}
                aria-describedby={needsConfirmation ? `${uid}-confirm-hint` : undefined}
                data-testid="backup-restore-submit"
                className={`btn-primary ${TOUCH_HEIGHT} ${FOCUS_RING} ${DISABLED}`}
                style={
                  needsConfirmation
                    ? {
                        background: "var(--status-danger)",
                        borderColor: "var(--status-danger)",
                        color: "var(--accent-ink)",
                      }
                    : undefined
                }
              >
                {restoring ? copy.restoring : copy.restore}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

function RiskBadge({ risk, label }: { risk: RiskLevel; label: string }) {
  const { icon: Icon, color, background } = RISK_STYLE[risk];
  return (
    <span data-testid="backup-restore-risk" className="badge-subtle" style={{ color, background }}>
      <Icon size={12} weight="bold" aria-hidden="true" />
      {label}
    </span>
  );
}

function DiffRow({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div
      data-testid={`backup-restore-diff-${id}`}
      className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-0.5"
    >
      <dt className="w-20 shrink-0 text-[var(--ink-muted)]">{label}</dt>
      <dd className="m-0 flex min-w-0 flex-1 flex-wrap gap-x-4 gap-y-0.5">{children}</dd>
    </div>
  );
}

/** One change count. The sign repeats what the colour says. */
function Delta({
  sign,
  label,
  value,
  loss = false,
}: {
  sign: string;
  label: string;
  value: number;
  loss?: boolean;
}) {
  const count = safeCount(value);
  return (
    <span
      className="tabular whitespace-nowrap"
      style={{
        color: count === 0 ? "var(--ink-muted)" : loss ? "var(--status-danger)" : undefined,
        fontWeight: loss && count > 0 ? 600 : undefined,
      }}
    >
      <span aria-hidden="true">{sign} </span>
      {label} {count}
    </span>
  );
}
