import { Suspense, useEffect, useId, useRef, useState } from "react";
import { ArrowsClockwise, BookOpenText, CaretDown } from "@phosphor-icons/react";
import type { Repo, SupportedLocale, TriageBrief } from "@asterism/core";
import { lazyView } from "../lib/lazyView";
import type { MarkdownReaderLabels } from "./MarkdownReader";

/** Only fetched once somebody opens a README. */
const MarkdownReader = lazyView(() => import("./MarkdownReader").then((m) => m.MarkdownReader));

interface ReadmeCopy {
  toggle: string;
  loading: string;
  offline: string;
  missing: string;
  empty: string;
  retry: string;
  region: string;
  reader: MarkdownReaderLabels;
}

const COPY: Record<SupportedLocale, ReadmeCopy> = {
  "zh-TW": {
    toggle: "README 預覽",
    loading: "正在讀取 README…",
    offline: "尚未連接 GitHub，先顯示已知的簡介。到「設定」連接後，就能在這裡閱讀完整的 README。",
    missing: "讀不到這個專案的 README，先顯示已知的簡介。",
    empty: "目前沒有這個專案的簡介。",
    retry: "重新讀取",
    region: "README 內容",
    reader: { copy: "複製", copied: "已複製", copyFailed: "複製失敗", copyCode: "複製程式碼", truncated: "內容較長，僅顯示前面的部分。", table: "表格", code: "程式碼" },
  },
  "zh-CN": {
    toggle: "README 预览",
    loading: "正在读取 README…",
    offline: "尚未连接 GitHub，先显示已知的简介。到“设置”连接后，就能在这里阅读完整的 README。",
    missing: "读不到这个项目的 README，先显示已知的简介。",
    empty: "目前没有这个项目的简介。",
    retry: "重新读取",
    region: "README 内容",
    reader: { copy: "复制", copied: "已复制", copyFailed: "复制失败", copyCode: "复制代码", truncated: "内容较长，仅显示前面的部分。", table: "表格", code: "代码" },
  },
  en: {
    toggle: "Preview README",
    loading: "Loading the README…",
    offline: "GitHub is not connected, so this shows what is already known. Connect it in Settings to read the full README here.",
    missing: "The README could not be read, so this shows what is already known.",
    empty: "There is no description of this repository yet.",
    retry: "Try again",
    region: "README content",
    reader: { copy: "Copy", copied: "Copied", copyFailed: "Copy failed", copyCode: "Copy code", truncated: "This README is long; only the first part is shown.", table: "Table", code: "Code" },
  },
  ja: {
    toggle: "README プレビュー",
    loading: "README を読み込み中…",
    offline: "GitHub に接続していないため、取得済みの概要を表示しています。「設定」で接続すると、README の全文をここで読めます。",
    missing: "README を読み込めなかったため、取得済みの概要を表示しています。",
    empty: "このリポジトリの概要はまだありません。",
    retry: "再読み込み",
    region: "README の内容",
    reader: { copy: "コピー", copied: "コピーしました", copyFailed: "コピーできませんでした", copyCode: "コードをコピー", truncated: "長いため、先頭の部分だけを表示しています。", table: "表", code: "コード" },
  },
  ko: {
    toggle: "README 미리보기",
    loading: "README를 불러오는 중…",
    offline: "GitHub에 연결되어 있지 않아 이미 알고 있는 소개를 표시합니다. 설정에서 연결하면 여기에서 전체 README를 읽을 수 있습니다.",
    missing: "README를 읽지 못해 이미 알고 있는 소개를 표시합니다.",
    empty: "이 저장소의 소개가 아직 없습니다.",
    retry: "다시 불러오기",
    region: "README 내용",
    reader: { copy: "복사", copied: "복사됨", copyFailed: "복사 실패", copyCode: "코드 복사", truncated: "내용이 길어 앞부분만 표시합니다.", table: "표", code: "코드" },
  },
};

/** What is already stored about the repository, as Markdown; "" when there is nothing. */
export function buildReadmeFallback(
  repo: Repo,
  brief: Pick<TriageBrief, "oneLiner" | "highlights"> | null,
): string {
  const lead = repo.description.trim() || brief?.oneLiner?.trim() || "";
  const highlights = (brief?.highlights ?? []).map((line) => line.trim()).filter(Boolean);
  return [lead, highlights.map((line) => `- ${line}`).join("\n")].filter(Boolean).join("\n\n");
}

type Load = { status: "idle" | "loading" | "failed" } | { status: "ready"; markdown: string };

export interface ReadmePreviewProps {
  repo: Repo;
  brief: TriageBrief | null;
  locale: SupportedLocale;
  /** Reads the README over the user's GitHub connection. Without it nothing is requested. */
  onLoadReadme?: (repoFullName: string) => Promise<string | null>;
}

/** The README, folded away: closed it takes one line and sends nothing. Mount one per repo. */
export function ReadmePreview({ repo, brief, locale, onLoadReadme }: ReadmePreviewProps) {
  const copy = COPY[locale];
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [load, setLoad] = useState<Load>({ status: "idle" });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const read = async () => {
    if (!onLoadReadme) return;
    setLoad({ status: "loading" });
    let markdown: string | null = null;
    try {
      markdown = await onLoadReadme(repo.fullName);
    } catch {
      // Same outcome as a missing README: the fallback, with a way to try again.
    }
    if (!mounted.current) return;
    setLoad(markdown?.trim() ? { status: "ready", markdown } : { status: "failed" });
  };

  const toggle = () => {
    if (!open && (load.status === "idle" || load.status === "failed")) void read();
    setOpen(!open);
  };

  const fallback = buildReadmeFallback(repo, brief);
  const notice = !onLoadReadme ? copy.offline : load.status === "failed" ? copy.missing : "";

  return (
    <section
      data-testid="drawer-readme"
      className="border-t pt-4"
      style={{ borderColor: "var(--border-subtle)" }}
    >
      <h3 className="m-0">
        <button
          type="button"
          data-testid="drawer-readme-toggle"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={toggle}
          className="flex w-full cursor-pointer items-center justify-between border-0 bg-transparent p-0 text-left text-[13px] font-semibold [@media(hover:none)]:min-h-10"
          style={{ color: "var(--ink)" }}
        >
          <span className="inline-flex items-center gap-2">
            <BookOpenText size={15} weight="regular" aria-hidden="true" style={{ color: "var(--ink-muted)" }} />
            {copy.toggle}
          </span>
          <CaretDown
            size={13}
            weight="regular"
            aria-hidden="true"
            className={open ? "rotate-180" : ""}
            style={{ color: "var(--ink-muted)" }}
          />
        </button>
      </h3>
      {open && (
        <div id={panelId} role="region" aria-label={copy.region} className="mt-3 min-w-0">
          <div role="status">
            {load.status === "loading" && (
              <p className="m-0 text-[13px]" style={{ color: "var(--ink-muted)" }}>
                {copy.loading}
              </p>
            )}
            {notice && (
              <p className="m-0 mb-3 text-[12.5px] leading-[1.6]" style={{ color: "var(--ink-muted)" }}>
                {notice}
              </p>
            )}
          </div>
          {load.status !== "loading" &&
            (load.status === "ready" || fallback ? (
              <Suspense
                fallback={<div aria-hidden="true" className="skeleton-line" style={{ width: "70%" }} />}
              >
                <MarkdownReader
                  markdown={load.status === "ready" ? load.markdown : fallback}
                  labels={copy.reader}
                  headingOffset={3}
                />
              </Suspense>
            ) : (
              <p className="m-0 text-[13px]" style={{ color: "var(--ink-muted)" }}>
                {copy.empty}
              </p>
            ))}
          {load.status === "failed" && (
            <button
              type="button"
              onClick={() => void read()}
              className="btn-secondary mt-3"
              style={{ padding: "5px 10px", fontSize: 12.5 }}
            >
              <ArrowsClockwise size={13} weight="regular" aria-hidden="true" />
              {copy.retry}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
