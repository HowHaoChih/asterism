import { useMemo, useState } from "react";
import { Copy, DownloadSimple } from "@phosphor-icons/react";
import {
  exportObsidianMarkdown,
  exportStarsAtomXml,
  exportTastemakersOpml,
  formatAwesomeMarkdown,
  type AwesomeExportGroupBy,
  type AwesomeExportItem,
  type AwesomeExportSort,
  type FeedExportRepo,
  type SupportedLocale,
  type Tastemaker,
} from "@asterism/core";
import { TabList, tabPanelProps } from "../../components/TabList";
import { downloadTextFile } from "../../lib/download";
import { SelectField } from "../settings/controls";
import { awesomeLabels, defaultGroupBy } from "./awesome";
import { LibraryDialog } from "./LibraryDialog";
import type { Translate } from "./model";

const GROUPS = ["collection", "language", "stage"] as const satisfies readonly AwesomeExportGroupBy[];
const SORTS = ["name", "stars"] as const satisfies readonly AwesomeExportSort[];
const PANEL_PREFIX = "library-awesome";

type ExportFormat = "awesome" | "obsidian" | "atom" | "opml";

/** Format names are proper nouns and stay untranslated. */
const FORMATS = [
  { id: "awesome", label: "Awesome List" },
  { id: "obsidian", label: "Obsidian" },
  { id: "atom", label: "Atom XML" },
  { id: "opml", label: "OPML" },
] as const satisfies ReadonlyArray<{ id: ExportFormat; label: string }>;

/** No date in the names: a file is meant to replace its previous version. */
const FILES: Record<ExportFormat, { filename: string; extension: string; mimeType: string }> = {
  awesome: {
    filename: "awesome-stars.md",
    extension: ".md",
    mimeType: "text/markdown;charset=utf-8",
  },
  obsidian: {
    filename: "asterism-stars.md",
    extension: ".md",
    mimeType: "text/markdown;charset=utf-8",
  },
  atom: {
    filename: "asterism-stars.atom.xml",
    extension: ".atom.xml",
    mimeType: "application/atom+xml;charset=utf-8",
  },
  opml: {
    filename: "asterism-tastemakers.opml",
    extension: ".opml",
    mimeType: "text/x-opml;charset=utf-8",
  },
};

/** Only Obsidian files carry the notes; the Awesome List and Atom hints say that they are left out. */
const INCLUDES_NOTES: Record<SupportedLocale, string> = {
  en: "Your personal notes are included.",
  ja: "個人のメモも含まれます。",
  ko: "개인 메모가 포함됩니다.",
  "zh-CN": "包含你的个人笔记。",
  "zh-TW": "包含你的個人筆記。",
};

const FOOTER_BUTTON = { height: 32, padding: "0 12px", fontSize: 12.5 } as const;

const NOBODY: readonly Tastemaker[] = [];

interface AwesomeListDialogProps {
  tr: Translate;
  locale: SupportedLocale;
  items: readonly AwesomeExportItem[];
  /**
   * The same repositories with dates, personal notes and AI verdicts, for Obsidian and Atom.
   * The Atom exporter never writes the last two.
   */
  feedRepos?: readonly FeedExportRepo[];
  /** The people the reader follows, for OPML. */
  tastemakers?: readonly Tastemaker[];
  /** GitHub login of the reader, for the Atom feed. */
  login?: string;
  onCopy: (content: string) => void;
  /** The result of the last copy. */
  feedback: string | null;
  onClose: () => void;
}

/** Live preview of the public Awesome List, with its few options, and of the open formats. */
export function AwesomeListDialog({
  tr,
  locale,
  items,
  feedRepos = items,
  tastemakers = NOBODY,
  login,
  onCopy,
  feedback,
  onClose,
}: AwesomeListDialogProps) {
  const [format, setFormat] = useState<ExportFormat>("awesome");
  // One timestamp per opening, so the copied text always equals the preview.
  const [exportedAt] = useState(() => new Date());
  const [groupBy, setGroupBy] = useState<AwesomeExportGroupBy>(() => defaultGroupBy(items));
  const [sort, setSort] = useState<AwesomeExportSort>("name");
  const [includeStars, setIncludeStars] = useState(false);
  const [includeLicense, setIncludeLicense] = useState(false);

  const { content, count } = useMemo(() => {
    switch (format) {
      case "obsidian": {
        const { content, itemCount } = exportObsidianMarkdown(feedRepos, {
          exportedAt,
          labels: {
            stars: tr("library.awesome.sort.stars"),
            language: tr("library.awesome.group.language"),
            license: tr("library.compare.dim.license"),
            tags: tr("library.search.hint.tag"),
            note: tr("drawer.notes.noteAria"),
            verdict: tr("settings.nav.ai"),
          },
        });
        return { content, count: itemCount };
      }
      case "atom": {
        const { content, itemCount } = exportStarsAtomXml(feedRepos, { exportedAt, login });
        return { content, count: itemCount };
      }
      case "opml": {
        const { content, itemCount } = exportTastemakersOpml(tastemakers, {
          exportedAt,
          title: tr("people.export.docTitle"),
        });
        return { content, count: itemCount };
      }
      default: {
        const { markdown, repoCount } = formatAwesomeMarkdown(items, {
          groupBy,
          sort,
          includeStars,
          includeLicense,
          labels: awesomeLabels(tr),
        });
        return { content: markdown, count: repoCount };
      }
    }
  }, [
    feedRepos,
    exportedAt,
    format,
    groupBy,
    includeLicense,
    includeStars,
    items,
    login,
    sort,
    tastemakers,
    tr,
  ]);

  const { filename, extension, mimeType } = FILES[format];
  // Every locale spells "Markdown" and ".md" literally in these texts, so naming another
  // format needs no message of its own.
  const named = (key: "library.awesome.copy" | "library.awesome.preview") =>
    format === "awesome"
      ? tr(key)
      : tr(key).replace("Markdown", FORMATS.find(({ id }) => id === format)!.label);
  const nothingToExport = format === "opml" && count === 0;

  const scope = tr("library.awesome.scope", { count });
  // The full-width stop of Chinese and Japanese brings its own space.
  const scoped = (sentence: string) => `${scope}${scope.endsWith("。") ? "" : " "}${sentence}`;
  const hint = {
    awesome: scoped(tr("library.awesome.privacy")),
    obsidian: scoped(INCLUDES_NOTES[locale]),
    atom: scoped(tr("library.awesome.privacy")),
    opml: tr(nothingToExport ? "people.export.empty" : "people.export.opmlHint"),
  }[format];

  return (
    <LibraryDialog
      tr={tr}
      title={tr("library.awesome.title")}
      testId="library-awesome-dialog"
      maxWidth={680}
      onClose={onClose}
      footer={
        <>
          <span role="status" className="mr-auto text-[12px] text-[var(--ink-secondary)]">
            {feedback}
          </span>
          <button
            type="button"
            className="btn-secondary"
            style={FOOTER_BUTTON}
            disabled={nothingToExport}
            onClick={() => downloadTextFile({ filename, content, mimeType })}
          >
            <DownloadSimple size={14} weight="regular" />
            {tr("library.awesome.download").replace(".md", extension)}
          </button>
          <button
            type="button"
            className="btn-primary"
            style={FOOTER_BUTTON}
            disabled={nothingToExport}
            onClick={() => onCopy(content)}
          >
            <Copy size={14} weight="regular" />
            {named("library.awesome.copy")}
          </button>
        </>
      }
    >
      <div className="page-tabs-row mb-3.5">
        <TabList
          ariaLabel={tr("library.export.menu")}
          items={FORMATS}
          activeId={format}
          onSelect={setFormat}
          panelIdPrefix={PANEL_PREFIX}
        />
      </div>
      <div {...tabPanelProps(PANEL_PREFIX, format)}>
        {format === "awesome" && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 text-[12.5px] text-[var(--ink-secondary)]">
            <label className="inline-flex items-center gap-2 whitespace-nowrap">
              {tr("library.awesome.groupBy")}
              <SelectField
                value={groupBy}
                onChange={(event) => setGroupBy(event.target.value as AwesomeExportGroupBy)}
                wrapperClassName="shrink-0"
                className="h-[30px] w-auto py-0 text-[12.5px]"
              >
                {GROUPS.map((key) => (
                  <option key={key} value={key}>
                    {tr(`library.awesome.group.${key}`)}
                  </option>
                ))}
              </SelectField>
            </label>
            <label className="inline-flex items-center gap-2 whitespace-nowrap">
              {tr("library.awesome.sortBy")}
              <SelectField
                value={sort}
                onChange={(event) => setSort(event.target.value as AwesomeExportSort)}
                wrapperClassName="shrink-0"
                className="h-[30px] w-auto py-0 text-[12.5px]"
              >
                {SORTS.map((key) => (
                  <option key={key} value={key}>
                    {tr(`library.awesome.sort.${key}`)}
                  </option>
                ))}
              </SelectField>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap">
              <input
                type="checkbox"
                className="library-checkbox"
                checked={includeStars}
                onChange={(event) => setIncludeStars(event.target.checked)}
              />
              {tr("library.awesome.includeStars")}
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap">
              <input
                type="checkbox"
                className="library-checkbox"
                checked={includeLicense}
                onChange={(event) => setIncludeLicense(event.target.checked)}
              />
              {tr("library.awesome.includeLicense")}
            </label>
          </div>
        )}
        <pre
          tabIndex={0}
          role="region"
          aria-label={named("library.awesome.preview")}
          data-testid="library-awesome-preview"
          className="library-awesome-preview"
        >
          {content}
        </pre>
        <p className="m-0 mt-2.5 text-[12px] leading-[1.5] tabular text-[var(--ink-muted)]">
          {hint}
        </p>
      </div>
    </LibraryDialog>
  );
}
