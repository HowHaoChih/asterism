import { useId, useMemo, useState } from "react";
import {
  applyNoteTemplate,
  describeNoteTemplateProgress,
  listNoteTemplates,
  summarizeNoteTemplates,
  type NoteTemplatePosition,
  type SupportedLocale,
} from "@asterism/core";
import { createTranslator } from "../i18n";
import { LibraryDialog } from "../views/library/LibraryDialog";

interface Copy {
  title: string;
  choose: string;
  preview: string;
  used: string;
  keeps: string;
  blank: string;
  present: string;
  tooLong: string;
  insert: string;
  insertTop: string;
  append: string;
}

export const NOTE_TEMPLATE_STRINGS: Record<SupportedLocale, Copy> = {
  "zh-TW": {
    title: "筆記範本",
    choose: "選擇範本",
    preview: "預覽",
    used: "已在筆記中",
    keeps: "原本的筆記會完整保留。",
    blank: "淡色提示不會寫入筆記。",
    present: "筆記中已有這個範本。若要再加一份，請先修改筆記中的標題。",
    tooLong: "加入後筆記會過長，請先縮短筆記。",
    insert: "插入",
    insertTop: "插入到開頭",
    append: "附加到結尾",
  },
  "zh-CN": {
    title: "笔记模板",
    choose: "选择模板",
    preview: "预览",
    used: "已在笔记中",
    keeps: "原来的笔记会完整保留。",
    blank: "浅色提示不会写入笔记。",
    present: "笔记中已有这个模板。如需再加一份，请先修改笔记中的标题。",
    tooLong: "加入后笔记会过长，请先缩短笔记。",
    insert: "插入",
    insertTop: "插入到开头",
    append: "追加到末尾",
  },
  en: {
    title: "Note templates",
    choose: "Choose a template",
    preview: "Preview",
    used: "In your note",
    keeps: "Everything in your note stays as it is.",
    blank: "The lighter hints are not written into the note.",
    present: "Your note already has this template. To add another copy, rename its heading in the note first.",
    tooLong: "The note would get too long. Shorten it first.",
    insert: "Insert",
    insertTop: "Insert at the top",
    append: "Append to the end",
  },
  ja: {
    title: "メモのテンプレート",
    choose: "テンプレートを選択",
    preview: "プレビュー",
    used: "メモに追加済み",
    keeps: "今のメモはそのまま残ります。",
    blank: "薄い文字のヒントはメモに入りません。",
    present: "このテンプレートはすでにメモにあります。もう一つ追加するには、先にメモ内の見出しを変更してください。",
    tooLong: "追加するとメモが長くなりすぎます。先にメモを短くしてください。",
    insert: "挿入",
    insertTop: "先頭に挿入",
    append: "末尾に追加",
  },
  ko: {
    title: "메모 템플릿",
    choose: "템플릿 선택",
    preview: "미리보기",
    used: "메모에 있음",
    keeps: "지금 메모는 그대로 유지됩니다.",
    blank: "흐린 힌트는 메모에 들어가지 않습니다.",
    present: "메모에 이미 이 템플릿이 있습니다. 하나 더 추가하려면 먼저 메모에서 제목을 바꾸세요.",
    tooLong: "추가하면 메모가 너무 길어집니다. 먼저 메모를 줄이세요.",
    insert: "삽입",
    insertTop: "맨 앞에 삽입",
    append: "맨 뒤에 추가",
  },
};

const BUTTON_CLASS = "[@media(hover:none)]:h-11";
const HEADING_CLASS = "m-0 mb-2 p-0 text-[12.5px] font-medium text-[var(--ink)]";

export interface NoteTemplateDialogProps {
  locale: SupportedLocale;
  note: string;
  onApply: (note: string, caret: number) => void;
  onClose: () => void;
}

/** Shows what each template adds before it goes into the note, in front of the text or after it. */
export function NoteTemplateDialog({ locale, note, onApply, onClose }: NoteTemplateDialogProps) {
  const lang = NOTE_TEMPLATE_STRINGS[locale] ? locale : "en";
  const copy = NOTE_TEMPLATE_STRINGS[lang];
  const tr = useMemo(() => createTranslator(lang), [lang]);
  const id = useId();
  const templates = useMemo(() => listNoteTemplates(lang), [lang]);
  const used = useMemo(
    () => new Map(summarizeNoteTemplates(note).templates.map((progress) => [progress.id, progress])),
    [note],
  );
  const [selectedId, setSelectedId] = useState(
    () => (templates.find((template) => !used.has(template.id)) ?? templates[0]).id,
  );
  const selected = templates.find((template) => template.id === selectedId)!;
  const { status } = applyNoteTemplate(note, selectedId, { locale: lang });
  const blocked = status !== "added";
  const hasText = note.trim() !== "";

  const apply = (position: NoteTemplatePosition) => {
    const result = applyNoteTemplate(note, selectedId, { locale: lang, position });
    if (result.caret === null) return;
    // A field counts every line break as one character, however the note stores it.
    const caret = result.note.slice(0, result.caret).replace(/\r\n?/g, "\n").length;
    onApply(result.note, caret);
  };

  return (
    <LibraryDialog
      tr={tr}
      title={copy.title}
      testId="note-template-dialog"
      maxWidth={760}
      onClose={onClose}
      footer={
        <>
          <p
            role="status"
            data-testid="note-template-status"
            className="m-0 mr-auto min-w-0 flex-1 basis-[220px] text-[12.5px] leading-[1.5] text-[var(--ink-secondary)]"
          >
            {status === "already_present"
              ? copy.present
              : status === "too_long"
                ? copy.tooLong
                : hasText
                  ? copy.keeps
                  : ""}
          </p>
          <button type="button" onClick={onClose} className={`btn-ghost ${BUTTON_CLASS}`}>
            {tr("library.cancel")}
          </button>
          {hasText && (
            <button
              type="button"
              disabled={blocked}
              onClick={() => apply("start")}
              data-testid="note-template-insert"
              className={`btn-secondary ${BUTTON_CLASS}`}
            >
              {copy.insertTop}
            </button>
          )}
          <button
            type="button"
            disabled={blocked}
            onClick={() => apply("end")}
            data-testid={hasText ? "note-template-append" : "note-template-insert"}
            className={`btn-primary ${BUTTON_CLASS}`}
          >
            {hasText ? copy.append : copy.insert}
          </button>
        </>
      }
    >
      <div lang={lang} className="grid gap-x-6 gap-y-5 md:grid-cols-[minmax(0,280px)_minmax(0,1fr)]">
        <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className={HEADING_CLASS}>{copy.choose}</legend>
          <div className="-mx-2 flex flex-col gap-0.5">
            {templates.map((template) => {
              const progress = used.get(template.id);
              const active = template.id === selectedId;
              return (
                <label
                  key={template.id}
                  className={`flex min-w-0 cursor-pointer items-start gap-2.5 rounded-[var(--radius-sm)] px-2 py-2 ${
                    active ? "bg-[var(--surface-active)]" : "hover:bg-[var(--wash-hover)]"
                  }`}
                >
                  <input
                    type="radio"
                    name={`${id}-template`}
                    value={template.id}
                    checked={active}
                    onChange={() => setSelectedId(template.id)}
                    aria-labelledby={`${id}-${template.id}`}
                    aria-describedby={`${id}-${template.id}-about`}
                    data-testid={`note-template-${template.id}`}
                    className="m-0 mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
                  />
                  <span className="min-w-0 leading-[1.45]">
                    <span
                      id={`${id}-${template.id}`}
                      className="block break-words font-medium text-[var(--ink)]"
                    >
                      {template.title}
                    </span>
                    <span
                      id={`${id}-${template.id}-about`}
                      className="mt-0.5 block break-words text-[12px] text-[var(--ink-secondary)]"
                    >
                      {progress
                        ? [copy.used, describeNoteTemplateProgress(progress, lang)].filter(Boolean).join(" · ")
                        : template.purpose}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <section aria-labelledby={`${id}-preview`} data-testid="note-template-preview" className="min-w-0">
          <h3 id={`${id}-preview`} className={HEADING_CLASS}>
            {copy.preview}
          </h3>
          <div className="rounded-[var(--radius-md)] bg-[var(--surface-active)] px-4 py-3 leading-[1.6] [overflow-wrap:anywhere]">
            <h4 className="m-0 text-[13.5px] font-semibold text-[var(--ink)]">{selected.title}</h4>
            <dl className="m-0 mt-2 space-y-1.5">
              {selected.prompts.map(({ label, hint }) => (
                <div key={label}>
                  <dt className="font-medium text-[var(--ink)]">{label}</dt>
                  <dd className="m-0 text-[12.5px] text-[var(--ink-muted)]">{hint}</dd>
                </div>
              ))}
            </dl>
            <ul className="m-0 mt-3 list-none space-y-1 p-0 text-[var(--ink-secondary)]">
              {selected.checklist.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span
                    aria-hidden="true"
                    className="mt-[4px] h-3 w-3 shrink-0 rounded-[3px] border border-solid border-[var(--ink-faint)]"
                  />
                  <span className="min-w-0">{item}</span>
                </li>
              ))}
            </ul>
          </div>
          <p className="m-0 mt-2 text-[12px] leading-[1.5] text-[var(--ink-secondary)]">{copy.blank}</p>
        </section>
      </div>
    </LibraryDialog>
  );
}
