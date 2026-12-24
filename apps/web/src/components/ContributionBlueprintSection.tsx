import { useId, useMemo, useState } from "react";
import { ArrowSquareOut } from "@phosphor-icons/react";
import {
  buildContributionBlueprint,
  contributionBlueprintCopy,
  contributionBlueprintFilename,
  describeContributionBlueprint,
  describeContributionReadiness,
  formatContributionBlueprint,
  type ContributionBlueprintLevel,
  type ContributionBlueprintLink,
  type ContributionBlueprintStep,
  type Repo,
  type SupportedLocale,
} from "@asterism/core";
import { readContributionSteps, writeContributionSteps } from "../lib/contributionBlueprintStorage";
import { downloadTextFile } from "../lib/download";

/** The words of the controls; the plan itself is worded by core. */
interface BlueprintCopy {
  show: string;
  hide: string;
  empty: string;
  progress: (done: number, total: number) => string;
  copy: string;
  copied: string;
  copyFailed: string;
  download: string;
  downloaded: (filename: string) => string;
  unsaved: string;
}

const COPY: Record<SupportedLocale, BlueprintCopy> = {
  "zh-TW": {
    show: "展開藍圖",
    hide: "收合藍圖",
    empty: "這個專案沒有有效的 GitHub 名稱，無法產生藍圖。",
    progress: (done, total) => `已完成 ${done} / ${total} 步`,
    copy: "複製藍圖",
    copied: "已複製 Markdown。",
    copyFailed: "無法複製，請改用下載。",
    download: "下載藍圖",
    downloaded: (filename) => `已下載 ${filename}。`,
    unsaved: "無法儲存在這台裝置上，這項進度在關閉專案後就會消失。",
  },
  "zh-CN": {
    show: "展开蓝图",
    hide: "收起蓝图",
    empty: "这个项目没有有效的 GitHub 名称，无法生成蓝图。",
    progress: (done, total) => `已完成 ${done} / ${total} 步`,
    copy: "复制蓝图",
    copied: "已复制 Markdown。",
    copyFailed: "无法复制，请改用下载。",
    download: "下载蓝图",
    downloaded: (filename) => `已下载 ${filename}。`,
    unsaved: "无法保存在这台设备上，这项进度在关闭项目后就会消失。",
  },
  en: {
    show: "Show blueprint",
    hide: "Hide blueprint",
    empty: "This project has no valid GitHub name, so there is nothing to plan.",
    progress: (done, total) => `${done} of ${total} steps done`,
    copy: "Copy blueprint",
    copied: "Copied as Markdown.",
    copyFailed: "This could not be copied. Download it instead.",
    download: "Download blueprint",
    downloaded: (filename) => `Downloaded ${filename}.`,
    unsaved: "This progress could not be saved on this device and is lost once you close the project.",
  },
  ja: {
    show: "計画を表示",
    hide: "計画を閉じる",
    empty: "有効な GitHub 名がないため、計画を作成できません。",
    progress: (done, total) => `${total} 件中 ${done} 件完了`,
    copy: "計画をコピー",
    copied: "Markdown をコピーしました。",
    copyFailed: "コピーできませんでした。ダウンロードをお試しください。",
    download: "計画をダウンロード",
    downloaded: (filename) => `${filename} をダウンロードしました。`,
    unsaved: "この端末に保存できませんでした。プロジェクトを閉じると進捗は失われます。",
  },
  ko: {
    show: "계획 보기",
    hide: "계획 접기",
    empty: "유효한 GitHub 이름이 없어 계획을 만들 수 없습니다.",
    progress: (done, total) => `${total}단계 중 ${done}단계 완료`,
    copy: "계획 복사",
    copied: "Markdown을 복사했습니다.",
    copyFailed: "복사하지 못했습니다. 다운로드를 이용하세요.",
    download: "계획 다운로드",
    downloaded: (filename) => `${filename}을(를) 다운로드했습니다.`,
    unsaved: "이 기기에 저장하지 못했습니다. 프로젝트를 닫으면 진행 상황이 사라집니다.",
  },
};

const METER_COLOR: Record<ContributionBlueprintLevel, string> = {
  ready: "var(--status-ok)",
  promising: "var(--signal-accent)",
  difficult: "var(--status-warn)",
  closed: "var(--ink-faint)",
};

const HEADING = "m-0 text-[12px] font-medium text-[var(--ink-secondary)]";

interface ContributionBlueprintSectionProps {
  repo: Repo;
  locale: SupportedLocale;
}

/** How to make a first contribution. The readiness shows while folded; the plan waits for the reader. */
export function ContributionBlueprintSection({ repo, locale }: ContributionBlueprintSectionProps) {
  const [expanded, setExpanded] = useState(false);
  const [completed, setCompleted] = useState(() => readContributionSteps(repo.fullName));
  const [saved, setSaved] = useState(true);
  const [message, setMessage] = useState("");
  const id = useId();
  const lang = COPY[locale] ? locale : "en";
  const copy = COPY[lang];
  const texts = contributionBlueprintCopy(lang);
  const blueprint = useMemo(() => buildContributionBlueprint(repo), [repo]);

  if (!blueprint) {
    return (
      <div
        data-testid="contribution-blueprint-section"
        data-level="none"
        lang={lang}
        className="card-surface px-4 py-4 sm:px-5"
      >
        <h3 className="m-0 text-[13px] font-semibold text-[var(--ink)]">{texts.title}</h3>
        <p data-testid="blueprint-empty" className="m-0 mt-0.5 text-[12px] text-[var(--ink-muted)]">
          {copy.empty}
        </p>
      </div>
    );
  }

  const { level, score, steps } = blueprint;
  const closed = level === "closed";

  const toggleStep = (step: ContributionBlueprintStep) => {
    const next = completed.includes(step)
      ? completed.filter((other) => other !== step)
      : [...completed, step];
    setCompleted(next);
    setSaved(writeContributionSteps(repo.fullName, next));
    // The message was about the plan before this change.
    setMessage("");
  };
  const markdown = () => formatContributionBlueprint(blueprint, { locale: lang, completed });
  const copyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(markdown());
      setMessage(copy.copied);
    } catch {
      setMessage(copy.copyFailed);
    }
  };
  const download = () => {
    const filename = contributionBlueprintFilename(blueprint);
    downloadTextFile({ filename, content: markdown(), mimeType: "text/markdown;charset=utf-8" });
    setMessage(copy.downloaded(filename));
  };

  const links = (step: ContributionBlueprintLink["step"]) => {
    const own = blueprint.links.filter((link) => link.step === step);
    return own.length === 0 ? null : (
      <div className="flex flex-wrap gap-x-4">
        {own.map((link) => (
          <a
            key={link.id}
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            data-link={link.id}
            className="inline-flex min-h-6 max-w-full items-center gap-1 text-[var(--ink-secondary)] underline decoration-[var(--border-strong)] underline-offset-2 hover:text-[var(--ink)] [@media(hover:none)]:min-h-11"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">{texts.links[link.id]}</span>
            <ArrowSquareOut size={12} aria-hidden="true" className="shrink-0" />
          </a>
        ))}
      </div>
    );
  };

  return (
    <div
      data-testid="contribution-blueprint-section"
      data-level={level}
      lang={lang}
      className="card-surface px-4 py-4 sm:px-5"
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 grow basis-[140px]">
          <h3 id={`${id}-title`} className="m-0 text-[13px] font-semibold text-[var(--ink)]">
            {texts.title}
          </h3>
          <p data-testid="blueprint-status" className="tabular m-0 mt-0.5 text-[12px] text-[var(--ink-muted)]">
            {describeContributionReadiness(blueprint, lang)}
          </p>
        </div>
        <button
          type="button"
          data-testid="blueprint-toggle"
          aria-expanded={expanded}
          aria-controls={`${id}-panel`}
          aria-label={`${expanded ? copy.hide : copy.show} — ${texts.title}`}
          onClick={() => setExpanded(!expanded)}
          className="btn-ghost shrink-0"
          style={{ padding: "6px 12px", minHeight: 24 }}
        >
          {expanded ? copy.hide : copy.show}
        </button>
      </div>
      <div id={`${id}-panel`} hidden={!expanded}>
        {expanded && (
          <div className="mt-3 flex flex-col gap-4 text-[12px] leading-[1.5] text-[var(--ink-muted)]">
            {!closed && (
              <div
                role="meter"
                data-testid="blueprint-meter"
                aria-label={texts.title}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={score}
                aria-valuetext={describeContributionReadiness(blueprint, lang)}
                className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-active)]"
              >
                <div
                  className="h-full rounded-full"
                  style={{ width: `${score}%`, backgroundColor: METER_COLOR[level] }}
                />
              </div>
            )}

            {blueprint.warnings.length > 0 && (
              <div data-testid="blueprint-warnings">
                <h4 id={`${id}-warnings`} className={HEADING}>
                  {texts.headings.warnings}
                </h4>
                <ul aria-labelledby={`${id}-warnings`} className="m-0 mt-1 list-disc space-y-1 pl-4">
                  {blueprint.warnings.map((warning) => (
                    <li key={warning.code} data-warning={warning.code}>
                      {describeContributionBlueprint(warning, lang)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {links(null)}

            {!closed && (
              <>
                <div>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <h4 id={`${id}-steps`} className={HEADING}>
                      {texts.headings.steps}
                    </h4>
                    <span data-testid="blueprint-progress" className="tabular">
                      {copy.progress(completed.length, steps.length)}
                    </span>
                  </div>
                  <ol
                    aria-labelledby={`${id}-steps`}
                    data-testid="blueprint-steps"
                    className="m-0 mt-1 list-none space-y-2 p-0"
                  >
                    {steps.map((step) => {
                      const done = completed.includes(step);
                      const { title, detail } = texts.steps[step];
                      return (
                        <li key={step} data-step={step}>
                          <label className="flex min-h-6 cursor-pointer items-center gap-2 [@media(hover:none)]:min-h-11">
                            <input
                              type="checkbox"
                              checked={done}
                              onChange={() => toggleStep(step)}
                              aria-describedby={`${id}-${step}`}
                              className="m-0 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
                            />
                            <span
                              className={`min-w-0 text-[13px] font-medium ${
                                done ? "text-[var(--ink-muted)] line-through" : "text-[var(--ink)]"
                              }`}
                            >
                              {title}
                            </span>
                          </label>
                          <div className="pl-6">
                            <p id={`${id}-${step}`} className="m-0">
                              {detail}
                            </p>
                            {step === "reproduce" && (
                              <pre
                                aria-label={texts.headings.commands}
                                role="group"
                                data-testid="blueprint-commands"
                                className="font-mono-code m-0 mt-1.5 whitespace-pre-wrap rounded-[var(--radius-sm)] bg-[var(--surface-subtle)] px-2.5 py-2 text-[12px] text-[var(--ink-secondary)] [overflow-wrap:anywhere]"
                              >
                                {blueprint.commands.join("\n")}
                              </pre>
                            )}
                            {links(step)}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                  {!saved && (
                    <p role="alert" data-testid="blueprint-unsaved" className="m-0 mt-2 text-[var(--status-warn)]">
                      {copy.unsaved}
                    </p>
                  )}
                </div>

                <div>
                  <h4 id={`${id}-ideas`} className={HEADING}>
                    {texts.headings.ideas}
                  </h4>
                  <ul
                    aria-labelledby={`${id}-ideas`}
                    data-testid="blueprint-ideas"
                    className="m-0 mt-1 list-disc space-y-1 pl-4"
                  >
                    {blueprint.ideas.map((idea) => (
                      <li key={idea} data-idea={idea}>
                        {texts.ideas[idea]}
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h4 id={`${id}-factors`} className={HEADING}>
                    {texts.headings.factors}
                  </h4>
                  <ul
                    aria-labelledby={`${id}-factors`}
                    data-testid="blueprint-factors"
                    className="m-0 mt-1 list-none space-y-1 p-0"
                  >
                    {blueprint.factors.map((factor) => (
                      <li key={factor.id} data-factor={factor.id} className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0">
                          <span className="font-medium text-[var(--ink-secondary)]">{texts.factors[factor.id]}</span>
                          {" · "}
                          {describeContributionBlueprint(factor, lang)}
                        </span>
                        <span className="tabular shrink-0">
                          {factor.points} / {factor.max}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="m-0 mt-2">{texts.note}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="blueprint-copy"
                    onClick={() => void copyMarkdown()}
                    className="btn-secondary h-8 max-w-full px-3 text-[12.5px] [@media(hover:none)]:h-11"
                  >
                    {copy.copy}
                  </button>
                  <button
                    type="button"
                    data-testid="blueprint-download"
                    onClick={download}
                    className="btn-ghost h-8 max-w-full px-3 text-[12.5px] [@media(hover:none)]:h-11"
                  >
                    {copy.download}
                  </button>
                  <p
                    role="status"
                    data-testid="blueprint-message"
                    className="m-0 min-w-0 basis-full [overflow-wrap:anywhere]"
                  >
                    {message}
                  </p>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
