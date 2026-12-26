import { useId, useMemo, useState } from "react";
import { Check, X } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { createTranslator } from "../i18n";
import { STARTER_PACKS_LABEL } from "../lib/curationLabels";
import { UserAvatar } from "./UserAvatar";

type MemberStatus = "new" | "tracked" | "excluded";

export interface StarterPackView {
  id: string;
  title: string;
  description: string;
  addedCount: number;
  skippedCount: number;
  members: Array<{ login: string; note: string; weight: number; status: MemberStatus }>;
}

interface Strings {
  intro: string;
  close: string;
  added: string;
  skipped: string;
  covered: string;
  status: Record<MemberStatus, string>;
}

const STRINGS: Record<SupportedLocale, Strings> = {
  "zh-TW": {
    intro: "挑一組補進目前的名單。原本追蹤的人與權重都不會變動，已排除的人也不會加回來。",
    close: "關閉 Starter Packs",
    added: "新增 {count} 位",
    skipped: "{count} 位已追蹤或已排除",
    covered: "已全部涵蓋",
    status: { new: "新加入", tracked: "已在名單", excluded: "已排除" },
  },
  "zh-CN": {
    intro: "挑一组补充到当前名单。原本关注的人和权重都不会改变，已排除的人也不会加回来。",
    close: "关闭 Starter Packs",
    added: "新增 {count} 位",
    skipped: "{count} 位已关注或已排除",
    covered: "已全部覆盖",
    status: { new: "新加入", tracked: "已在名单", excluded: "已排除" },
  },
  en: {
    intro:
      "Add a pack on top of your list. The people you track keep their weights, and excluded people stay out.",
    close: "Close Starter Packs",
    added: "New: {count}",
    skipped: "Already tracked or excluded: {count}",
    covered: "All covered",
    status: { new: "New", tracked: "Tracked", excluded: "Excluded" },
  },
  ja: {
    intro:
      "今のリストにパックを追加できます。追跡中の人と重みは変わらず、除外した人は追加されません。",
    close: "Starter Packs を閉じる",
    added: "新規 {count} 人",
    skipped: "追跡済み・除外済み {count} 人",
    covered: "全員カバー済み",
    status: { new: "新規", tracked: "追跡済み", excluded: "除外済み" },
  },
  ko: {
    intro:
      "지금 목록에 팩을 더할 수 있습니다. 추적 중인 사람과 가중치는 그대로이고, 제외한 사람은 다시 추가되지 않습니다.",
    close: "Starter Packs 닫기",
    added: "새로 추가 {count}명",
    skipped: "추적 중이거나 제외 {count}명",
    covered: "모두 포함됨",
    status: { new: "새로 추가", tracked: "추적 중", excluded: "제외됨" },
  },
};

export interface StarterPacksDialogProps {
  locale: SupportedLocale;
  packs: readonly StarterPackView[];
  demoMode: boolean;
  error: string | null;
  onApply: (packId: string) => void;
  onClose: () => void;
}

/**
 * Every Starter Pack with what it would change, for readers who already have a list.
 *
 * Not portaled: the store's demo confirmation is rendered later in the app and must stay on top.
 */
export function StarterPacksDialog({
  locale,
  packs,
  demoMode,
  error,
  onApply,
  onClose,
}: StarterPacksDialogProps) {
  const tr = useMemo(() => createTranslator(locale), [locale]);
  const strings = STRINGS[locale] ?? STRINGS.en;
  const title = STARTER_PACKS_LABEL[locale] ?? STARTER_PACKS_LABEL.en;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const titleId = useId();
  const count = (text: string, value: number) =>
    text.replace("{count}", value.toLocaleString(locale));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="starter-packs-dialog"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full max-w-[720px] flex-col overflow-hidden"
      >
        <div className="flex min-h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] py-2 pl-4 pr-3 sm:pl-6">
          <h2 id={titleId} className="m-0 mr-auto min-w-0 text-[14px] font-semibold text-[var(--ink)]">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
            style={{ padding: 0 }}
            aria-label={strings.close}
            title={strings.close}
          >
            <X size={15} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
          <p className="m-0 text-[12.5px] leading-relaxed text-[var(--ink-muted)]">{strings.intro}</p>
          {demoMode && (
            <p className="mt-2 mb-0 text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
              {tr("coldstart.demoNotice")}
            </p>
          )}
          {error && (
            <p role="alert" className="mt-2 mb-0 text-[12.5px] text-[var(--status-danger)]">
              {error}
            </p>
          )}

          <ul className="m-0 mt-3 flex list-none flex-col gap-3 p-0">
            {packs.map((pack) => {
              const expanded = expandedId === pack.id;
              const covered = pack.addedCount === 0;
              const nameId = `${titleId}-${pack.id}`;
              const rosterId = `${nameId}-roster`;
              return (
                <li
                  key={pack.id}
                  data-testid={`starter-pack-${pack.id}`}
                  className="card-surface min-w-0 p-4"
                >
                  <h3 id={nameId} className="m-0 text-[14px] font-semibold text-[var(--ink)]">
                    {pack.title}
                  </h3>
                  <p className="mt-1 mb-0 text-[13px] leading-[1.5] text-[var(--ink-muted)]">
                    {pack.description}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                    <p
                      className="m-0 flex flex-wrap gap-x-3 text-[12px] tabular"
                      data-testid={`starter-pack-${pack.id}-diff`}
                    >
                      <span className="font-medium text-[var(--ink)]">
                        {count(strings.added, pack.addedCount)}
                      </span>
                      <span className="text-[var(--ink-muted)]">
                        {count(strings.skipped, pack.skippedCount)}
                      </span>
                    </p>
                    <span className="ml-auto inline-flex flex-wrap items-center justify-end gap-1">
                      <button
                        type="button"
                        className="btn-ghost h-8 [@media(hover:none)]:h-11"
                        style={{ padding: "0 8px", fontSize: 12 }}
                        aria-expanded={expanded}
                        aria-controls={expanded ? rosterId : undefined}
                        aria-describedby={nameId}
                        data-testid={`starter-pack-${pack.id}-preview`}
                        onClick={() => setExpandedId(expanded ? null : pack.id)}
                      >
                        {tr(expanded ? "coldstart.packHideRoster" : "coldstart.packPreviewRoster")}
                      </button>
                      {/* `aria-disabled` keeps the focus here when the pack has just been applied. */}
                      <button
                        type="button"
                        className={`${covered ? "btn-ghost cursor-not-allowed opacity-60" : "btn-secondary"} h-8 [@media(hover:none)]:h-11`}
                        style={{ padding: "0 10px", fontSize: 12.5 }}
                        aria-disabled={covered}
                        aria-describedby={nameId}
                        data-testid={`starter-pack-${pack.id}-apply`}
                        onClick={() => {
                          if (!covered) onApply(pack.id);
                        }}
                      >
                        {covered && <Check size={13} weight="bold" aria-hidden="true" />}
                        {covered ? strings.covered : tr("coldstart.packApply")}
                      </button>
                    </span>
                  </div>
                  {expanded && (
                    <ul
                      id={rosterId}
                      className="m-0 mt-3 grid list-none grid-cols-1 gap-x-8 gap-y-2 border-0 border-t border-solid border-[var(--divider)] p-0 pt-3 sm:grid-cols-2"
                      data-testid={`starter-pack-${pack.id}-roster`}
                      aria-label={tr("coldstart.packRosterAria", { title: pack.title })}
                    >
                      {pack.members.map(({ login, note, weight, status }) => (
                        <li
                          key={login}
                          data-status={status}
                          className="flex min-w-0 items-start gap-2.5 text-[12.5px] leading-5"
                        >
                          <UserAvatar login={login} size={20} />
                          <div className="min-w-0 flex-1 break-words">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="min-w-0 break-all font-mono-code text-[var(--ink)]">
                                @{login}
                              </span>
                              <span
                                className={`shrink-0 text-[11px] ${
                                  status === "new"
                                    ? "font-semibold text-[var(--ink)]"
                                    : "text-[var(--ink-muted)]"
                                }`}
                              >
                                {strings.status[status]}
                              </span>
                            </div>
                            <div className="text-[var(--ink-muted)]">
                              {note}
                              {weight > 1 && (
                                <span className="tabular"> · {tr("coldstart.packWeight", { weight })}</span>
                              )}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
