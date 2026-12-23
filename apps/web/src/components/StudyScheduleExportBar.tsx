import { useEffect, useRef, useState } from "react";
import { CalendarPlus, Copy } from "@phosphor-icons/react";
import {
  buildStudyScheduleExport,
  STUDY_SCHEDULE_DEFAULT_SESSION_MINUTES,
  type SupportedLocale,
} from "@asterism/core";
import { downloadTextFile } from "../lib/download";
import type { ReadingQueueEntry } from "../lib/readingQueue";
import type { ReadingQueueRepoMeta } from "./ReadingQueueDrawer";

interface Strings {
  label: string;
  plan: (minutes: number) => string;
  ics: string;
  markdown: string;
  goals: string;
  allDone: string;
  exported: (count: number) => string;
  copied: string;
  copyFailed: string;
}

export const STUDY_SCHEDULE_STRINGS: Record<SupportedLocale, Strings> = {
  "zh-TW": {
    label: "匯出研讀計畫",
    plan: (minutes) => `從下個週六 10:00 起，每週一個專案，每次 ${minutes} 分鐘。`,
    ics: "匯出 .ics 行事曆",
    markdown: "複製 Markdown 計畫",
    goals: "包含研讀目標",
    allDone: "專案都已讀完，沒有要排程的項目。",
    exported: (count) => `已匯出 ${count} 個研讀時段`,
    copied: "已複製計畫",
    copyFailed: "無法複製，請檢查剪貼簿權限。",
  },
  "zh-CN": {
    label: "导出研读计划",
    plan: (minutes) => `从下个周六 10:00 起，每周一个项目，每次 ${minutes} 分钟。`,
    ics: "导出 .ics 日历",
    markdown: "复制 Markdown 计划",
    goals: "包含研读目标",
    allDone: "项目都已读完，没有要排程的内容。",
    exported: (count) => `已导出 ${count} 个研读时段`,
    copied: "已复制计划",
    copyFailed: "无法复制，请检查剪贴板权限。",
  },
  en: {
    label: "Export the study plan",
    plan: (minutes) => `One project a week, ${minutes} minutes each, from next Saturday 10:00.`,
    ics: "Export .ics calendar",
    markdown: "Copy Markdown plan",
    goals: "Include study goals",
    allDone: "Every project is done, so there is nothing to schedule.",
    exported: (count) => `Exported ${count} study ${count === 1 ? "session" : "sessions"}`,
    copied: "Plan copied",
    copyFailed: "Could not copy. Check the clipboard permission.",
  },
  ja: {
    label: "学習プランを書き出す",
    plan: (minutes) => `次の土曜 10:00 から、毎週 1 件、1 回 ${minutes} 分。`,
    ics: ".ics カレンダーを書き出す",
    markdown: "Markdown プランをコピー",
    goals: "学習目標を含める",
    allDone: "すべて読み終えているため、予定はありません。",
    exported: (count) => `学習セッションを ${count} 件書き出しました`,
    copied: "プランをコピーしました",
    copyFailed: "コピーできません。クリップボードの権限を確認してください。",
  },
  ko: {
    label: "학습 계획 내보내기",
    plan: (minutes) => `다음 토요일 10:00부터 매주 한 프로젝트, 회당 ${minutes}분.`,
    ics: ".ics 캘린더 내보내기",
    markdown: "Markdown 계획 복사",
    goals: "학습 목표 포함",
    allDone: "모든 프로젝트를 완료해 예약할 항목이 없습니다.",
    exported: (count) => `학습 세션 ${count}개를 내보냈습니다`,
    copied: "계획을 복사했습니다",
    copyFailed: "복사하지 못했습니다. 클립보드 권한을 확인하세요.",
  },
};

/** The first Saturday 10:00, in local time, that has not started yet. */
export function nextStudySlot(now: Date): Date {
  const slot = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10);
  slot.setDate(slot.getDate() + ((6 - slot.getDay() + 7) % 7));
  if (slot <= now) slot.setDate(slot.getDate() + 7);
  return slot;
}

interface StudyScheduleExportBarProps {
  items: readonly ReadingQueueEntry[];
  repoMetaByFullName?: Readonly<Record<string, ReadingQueueRepoMeta>>;
  locale: SupportedLocale;
}

/** Turns the unfinished projects of the queue into calendar sessions or a Markdown checklist. */
export function StudyScheduleExportBar({
  items,
  repoMetaByFullName,
  locale,
}: StudyScheduleExportBarProps) {
  const strings = STUDY_SCHEDULE_STRINGS[locale];
  // Off until asked for: a calendar is often shared or stored online.
  const [includeGoals, setIncludeGoals] = useState(false);
  const [status, setStatus] = useState("");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const allDone = items.every((item) => item.status === "done");

  const report = (message: string) => {
    setStatus(message);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setStatus(""), 4000);
  };

  const build = () => {
    const start = nextStudySlot(new Date());
    const output = buildStudyScheduleExport(
      items.map(({ fullName, goalNote, status }) => ({
        fullName,
        goalNote,
        status,
        language: repoMetaByFullName?.[fullName]?.language,
        stars: repoMetaByFullName?.[fullName]?.stars,
      })),
      {
        startDateUtc: start.toISOString(),
        includeGoalNotes: includeGoals,
        maxEvents: items.length,
        locale,
      },
    );
    return { start, output };
  };

  const downloadCalendar = () => {
    const { start, output } = build();
    const day = [start.getFullYear(), start.getMonth() + 1, start.getDate()]
      .map((part) => String(part).padStart(2, "0"))
      .join("-");
    downloadTextFile({
      filename: `asterism-study-${day}.ics`,
      content: output.ics,
      mimeType: "text/calendar;charset=utf-8",
    });
    report(strings.exported(output.eventCount));
  };

  const copyPlan = async () => {
    try {
      await navigator.clipboard.writeText(build().output.markdown);
      report(strings.copied);
    } catch {
      report(strings.copyFailed);
    }
  };

  const buttonClass =
    "btn-secondary h-8 min-w-0 flex-auto px-2.5 text-[12px] [@media(hover:none)]:h-10";

  return (
    <div
      role="group"
      aria-label={strings.label}
      data-testid="study-schedule-export"
      className="shrink-0 border-t px-4 pb-2 pt-3 sm:px-5"
      style={{ borderColor: "var(--divider)" }}
    >
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={downloadCalendar}
          disabled={allDone}
          data-testid="study-schedule-ics"
          className={buttonClass}
        >
          <CalendarPlus size={14} aria-hidden="true" className="shrink-0" />
          {strings.ics}
        </button>
        <button
          type="button"
          onClick={() => void copyPlan()}
          disabled={allDone}
          data-testid="study-schedule-markdown"
          className={buttonClass}
        >
          <Copy size={14} aria-hidden="true" className="shrink-0" />
          {strings.markdown}
        </button>
      </div>
      <label
        className="mt-2 flex w-fit cursor-pointer items-center gap-2 text-[12px]"
        style={{ color: "var(--ink-secondary)" }}
      >
        <input
          type="checkbox"
          checked={includeGoals}
          onChange={(event) => setIncludeGoals(event.target.checked)}
          className="h-4 w-4 shrink-0 cursor-pointer"
          style={{ accentColor: "var(--accent)" }}
        />
        {strings.goals}
      </label>
      <p
        role="status"
        data-testid="study-schedule-status"
        className="m-0 mt-1 min-h-[18px] text-[11.5px] leading-[1.5]"
        style={{ color: "var(--ink-muted)" }}
      >
        {status ||
          (allDone ? strings.allDone : strings.plan(STUDY_SCHEDULE_DEFAULT_SESSION_MINUTES))}
      </p>
    </div>
  );
}
