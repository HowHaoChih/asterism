import { describe, expect, it } from "vitest";
import * as core from "../src/index.ts";
import { redactForPublic } from "../src/awesomeExport.ts";
import { SUPPORTED_LOCALES } from "../src/i18n.ts";
import {
  applyNoteTemplate,
  describeNoteTemplateProgress,
  describeNoteTemplateSummary,
  getNoteTemplate,
  isNoteTemplateId,
  listNoteTemplates,
  MAX_TEMPLATED_NOTE_LENGTH,
  NOTE_TEMPLATE_IDS,
  renderNoteTemplate,
  summarizeNoteTemplates,
  validateNoteTemplate,
} from "../src/noteTemplates.ts";

const TRIAL = `## Trial plan

- Goal: 
- Where I will try it: 
- Time limit: 
- It works if: 
- Result: 

- [ ] Install it and run the quick start
- [ ] Use it for one real task
- [ ] Write down what was missing or unclear
- [ ] Decide: adopt, wait or drop`;

const add = (note: unknown, position?: "start" | "end", id: unknown = "trial-plan") =>
  applyNoteTemplate(note, id, { locale: "en", position });

describe("catalog", () => {
  it("is exported from the package", () => {
    expect(core.applyNoteTemplate).toBe(applyNoteTemplate);
    expect(core.NOTE_TEMPLATE_IDS).toBe(NOTE_TEMPLATE_IDS);
  });

  it.each(SUPPORTED_LOCALES)("is complete and valid in %s", (locale) => {
    const templates = listNoteTemplates(locale);
    expect(templates.map(({ id }) => id)).toEqual([...NOTE_TEMPLATE_IDS]);
    const english = listNoteTemplates("en");
    templates.forEach((template, index) => {
      expect(validateNoteTemplate(template)).toEqual([]);
      expect(template.prompts).toHaveLength(english[index].prompts.length);
      expect(template.checklist).toHaveLength(english[index].checklist.length);
    });
  });

  it("translates every title, purpose, label and hint", () => {
    for (const id of NOTE_TEMPLATE_IDS) {
      const english = getNoteTemplate(id, "en")!;
      for (const locale of SUPPORTED_LOCALES.filter((other) => other !== "en")) {
        const other = getNoteTemplate(id, locale)!;
        expect(other.title).not.toBe(english.title);
        expect(other.purpose).not.toBe(english.purpose);
        other.prompts.forEach(({ label, hint }, index) => {
          expect(label).not.toBe(english.prompts[index].label);
          expect(hint).not.toBe(english.prompts[index].hint);
        });
      }
    }
  });

  it("never gives two templates the same heading, in any two languages", () => {
    const owners = new Map<string, string>();
    for (const locale of SUPPORTED_LOCALES) {
      for (const { id, title } of listNoteTemplates(locale)) {
        expect(owners.get(title) ?? id).toBe(id);
        owners.set(title, id);
      }
    }
  });

  it("falls back to English and accepts regional codes", () => {
    for (const locale of [undefined, null, "", "fr", "xx-YY"]) {
      expect(getNoteTemplate("trial-plan", locale)!.title).toBe("Trial plan");
    }
    expect(getNoteTemplate("trial-plan", "zh_Hant_TW")!.title).toBe("試用計畫");
    expect(getNoteTemplate("trial-plan", "ko-KR")!.title).toBe("시험 사용 계획");
  });

  it("hands out copies, so no caller can change the catalog", () => {
    const template = getNoteTemplate("trial-plan", "en")!;
    template.prompts[0].label = "changed";
    template.checklist.length = 0;
    expect(renderNoteTemplate("trial-plan", "en")).toBe(TRIAL);
  });

  it("knows only its own ids", () => {
    for (const id of ["nope", "", null, undefined, 1, {}, "constructor", "__proto__"]) {
      expect(isNoteTemplateId(id)).toBe(false);
      expect(getNoteTemplate(id)).toBeNull();
      expect(renderNoteTemplate(id)).toBe("");
    }
  });

  it("writes nothing that the exports would mask as a secret", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const id of NOTE_TEMPLATE_IDS) {
        const text = renderNoteTemplate(id, locale);
        expect(redactForPublic(text)).toBe(text);
      }
    }
  });
});

describe("validation", () => {
  const valid = getNoteTemplate("trial-plan", "en")!;

  it("refuses what is not a template", () => {
    for (const value of [null, undefined, 3, "text", [], {}, { ...valid, prompts: "x" }, { ...valid, checklist: null }]) {
      expect(validateNoteTemplate(value)).toEqual(["malformed"]);
    }
  });

  it("names every problem once", () => {
    expect(validateNoteTemplate({ ...valid, id: "other" })).toEqual(["unknown_id"]);
    expect(validateNoteTemplate({ ...valid, title: " " })).toEqual(["invalid_text"]);
    expect(validateNoteTemplate({ ...valid, title: "a\n## b", purpose: 3 })).toEqual(["invalid_text"]);
    expect(validateNoteTemplate({ ...valid, prompts: [null] })).toEqual(["invalid_text"]);
    expect(validateNoteTemplate({ ...valid, checklist: ["a", "a"] })).toEqual(["duplicate_text"]);
    expect(validateNoteTemplate({ ...valid, prompts: [], checklist: [] })).toEqual(["empty"]);
  });
});

describe("adding a template", () => {
  it("fills an empty note and puts the caret at the first answer", () => {
    for (const empty of ["", "  \n\t\n", null, undefined, 42, {}, ["x"]]) {
      const result = add(empty);
      expect(result).toMatchObject({ status: "added", note: TRIAL });
      expect(result.note.slice(0, result.caret!)).toBe("## Trial plan\n\n- Goal: ");
    }
  });

  it("goes after the text, behind a separator", () => {
    const result = add("Found via a friend.");
    expect(result.note).toBe(`Found via a friend.\n\n---\n\n${TRIAL}`);
    expect(result.note.slice(0, result.caret!).endsWith("- Goal: ")).toBe(true);
  });

  it("goes before the text, in front of a separator", () => {
    const result = add("Found via a friend.", "start");
    expect(result.note).toBe(`${TRIAL}\n\n---\n\nFound via a friend.`);
    expect(result.note.slice(0, result.caret!)).toBe("## Trial plan\n\n- Goal: ");
  });

  it("keeps the old text letter by letter, whatever it holds", () => {
    const notes = [
      "one line",
      "ends with a break\n",
      "ends with a blank line\n\n",
      "  indented\n\n    ",
      "windows\r\nlines\r\n",
      "windows blank\r\n\r\n",
      "\r\n\r\nstarts blank",
      "\n\nstarts blank",
      "ends with a rule\n\n---",
      "## My own heading\n- [x] done",
      "<b>html</b> & [[wiki]] `code`",
      "null \u0000 and a lone \ud800 surrogate",
      "👩‍👩‍👧 e\u0301 한글",
    ];
    for (const note of notes) {
      const end = add(note);
      const start = add(note, "start");
      expect(end.status).toBe("added");
      expect(end.note.startsWith(note)).toBe(true);
      expect(end.note.endsWith(TRIAL)).toBe(true);
      expect(start.note.endsWith(note)).toBe(true);
      expect(start.note.startsWith(TRIAL)).toBe(true);
      // Without a blank line in front, Markdown reads the rule as the underline of a heading.
      expect(end.note).toMatch(/\n[ \t]*\r?\n---\n\n## Trial plan/);
      expect(start.note).toMatch(/drop\n\n---\r?\n[ \t]*\r?\n/);
    }
  });

  it("treats an unknown position as the end", () => {
    expect(applyNoteTemplate("a", "trial-plan", { position: "middle" as never }).note.startsWith("a\n")).toBe(true);
  });

  it("changes nothing the second time, in any language", () => {
    for (const first of SUPPORTED_LOCALES) {
      const { note } = applyNoteTemplate("mine", "production-risk", { locale: first });
      for (const second of SUPPORTED_LOCALES) {
        for (const position of ["start", "end"] as const) {
          expect(applyNoteTemplate(note, "production-risk", { locale: second, position })).toEqual({
            status: "already_present",
            note,
            caret: null,
          });
        }
      }
    }
  });

  it("recognizes its heading at any level, case and width, but no other mention", () => {
    for (const note of ["# trial PLAN", "   ### Trial plan  ", "x\r\n## Ｔｒｉａｌ plan\r\ny"]) {
      expect(add(note).status).toBe("already_present");
    }
    for (const note of ["Trial plan", "##Trial plan", "## Trial plan 2", "    ## Trial plan", "see ## Trial plan"]) {
      expect(add(note).status).toBe("added");
    }
  });

  it("holds every template at once", () => {
    let note = "mine";
    for (const id of NOTE_TEMPLATE_IDS) note = add(note, "end", id).note;
    expect(summarizeNoteTemplates(note).templates.map(({ id }) => id)).toEqual([...NOTE_TEMPLATE_IDS]);
    expect(note.length).toBeLessThan(MAX_TEMPLATED_NOTE_LENGTH);
  });

  it("refuses to outgrow the limit and leaves the note alone", () => {
    const room = MAX_TEMPLATED_NOTE_LENGTH - add("x").note.length;
    const fits = "x".repeat(room + 1);
    expect(add(fits).note).toHaveLength(MAX_TEMPLATED_NOTE_LENGTH);
    for (const position of ["start", "end"] as const) {
      expect(add(`${fits}x`, position)).toEqual({ status: "too_long", note: `${fits}x`, caret: null });
    }
  });

  it("refuses an unknown template", () => {
    expect(add("mine", "end", "nope")).toEqual({ status: "unknown_template", note: "mine", caret: null });
    expect(add(null, "end", null)).toEqual({ status: "unknown_template", note: "", caret: null });
  });

  it("reads a huge note of awkward lines without slowing down", () => {
    const note = [`# ${" ".repeat(200_000)}x`, "#".repeat(200_000), "- [ ] ".repeat(50_000)].join("\n");
    const started = performance.now();
    expect(add(note).status).toBe("too_long");
    // Takes a few milliseconds; the bound only catches a pattern that backtracks.
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe("summary", () => {
  const note = [
    "secret plan for Alice",
    "- [x] not part of a template",
    "## Trial plan",
    "- Goal: replace the internal tool",
    "- [x] one",
    "* [X] two",
    "### Details",
    "- [ ] three",
    "- [ ]",
    "- [maybe] four",
    "---",
    "- [x] after the separator",
    "## 為什麼加星",
    "no boxes left",
    "## My heading",
    "- [x] mine",
  ].join("\n");

  it("counts the boxes of each template only", () => {
    expect(summarizeNoteTemplates(note)).toEqual({
      characters: note.length,
      templates: [
        { id: "starred-reason", checked: 0, total: 0 },
        { id: "trial-plan", checked: 2, total: 4 },
      ],
    });
  });

  it("is empty for anything that is not a text", () => {
    for (const value of [null, undefined, 7, {}, "", "   "]) {
      expect(summarizeNoteTemplates(value)).toEqual({ characters: 0, templates: [] });
    }
  });

  it("describes a note without a word the user wrote", () => {
    const summary = summarizeNoteTemplates(note);
    expect(describeNoteTemplateSummary(summary, "en")).toBe(
      `${note.length} characters · Why I starred this · Trial plan: 2 of 4 done`,
    );
    for (const locale of SUPPORTED_LOCALES) {
      const text = describeNoteTemplateSummary(summary, locale);
      expect(text).toContain(getNoteTemplate("trial-plan", locale)!.title);
      expect(text).not.toMatch(/Alice|secret|internal|My heading/);
      expect(describeNoteTemplateSummary({ characters: 1, templates: [] }, locale)).not.toContain("undefined");
    }
    expect(describeNoteTemplateSummary(summarizeNoteTemplates("x"), "en")).toBe("1 character · no template used");
  });

  it("says nothing about a checklist that is gone", () => {
    expect(describeNoteTemplateProgress({ checked: 0, total: 0 }, "en")).toBe("");
    expect(describeNoteTemplateProgress({ checked: 1, total: 3 }, "ja")).toBe("3 項目中 1 項目が完了");
  });
});
