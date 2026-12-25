import {
  useDeferredValue,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  cleanSmartCollectionName,
  describeSmartCollectionMatch,
  evaluateSmartCollection,
  getSmartCollectionCopy,
  MAX_SMART_COLLECTION_NAME,
  SMART_COLLECTION_LICENSE_GROUPS,
  validateSmartCollectionRules,
  type SmartCollection,
  type SmartCollectionCondition,
  type SmartCollectionLicenseGroup,
  type StarCollection,
  type SupportedLocale,
} from "@asterism/core";
import type { SmartCollectionDraft } from "../../lib/smartCollectionStorage";
import { SelectField } from "../settings/controls";
import { LibraryDialog } from "./LibraryDialog";
import type { LibraryEntry, Translate } from "./model";
import { SMART_COLLECTION_STRINGS } from "./smartCollectionStrings";

type TextCondition = "topicsAny" | "topicsAll" | "languagesIn" | "languagesExclude" | "tagsAny";
type NumberCondition = "minStars" | "maxStars" | "pushedWithinDays";
type ChoiceCondition = "archived" | "hasNote" | "kept";
type Choice = "" | "yes" | "no";

/** The rules as they are typed. */
type FormState = Record<TextCondition | NumberCondition, string> &
  Record<ChoiceCondition, Choice> & {
    licenseGroups: readonly SmartCollectionLicenseGroup[];
    listsAny: readonly string[];
  };

const MAX_REASONS = 4;
const MAX_SUGGESTIONS = 30;
const SEPARATOR = /[,，、;；]/;

const FIELD_CLASS =
  "field-input h-8 py-0 text-[13px] [@media(hover:none)]:h-11 [@media(hover:none)]:text-[16px]";
const CHECK_CLASS =
  "flex min-w-0 cursor-pointer items-center gap-2 py-1 [@media(hover:none)]:min-h-11";
const LABEL_CLASS = "mb-1 block text-[12px] text-[var(--ink-secondary)]";
const SECTION_CLASS = "m-0 mb-2 text-[12.5px] font-medium text-[var(--ink)]";

const toChoice = (value: boolean | undefined): Choice =>
  value === undefined ? "" : value ? "yes" : "no";
const fromChoice = (choice: Choice) => (choice ? choice === "yes" : undefined);

function toForm(rules: SmartCollection["rules"] = {}): FormState {
  const text = (values: readonly string[] | undefined) => values?.join(", ") ?? "";
  return {
    topicsAny: text(rules.topicsAny),
    topicsAll: text(rules.topicsAll),
    languagesIn: text(rules.languagesIn),
    languagesExclude: text(rules.languagesExclude),
    tagsAny: text(rules.tagsAny),
    minStars: rules.minStars?.toString() ?? "",
    maxStars: rules.maxStars?.toString() ?? "",
    pushedWithinDays: rules.pushedWithinDays?.toString() ?? "",
    archived: toChoice(rules.archived),
    hasNote: toChoice(rules.hasNote),
    kept: toChoice(rules.kept),
    licenseGroups: rules.licenseGroups ?? [],
    listsAny: rules.listsAny ?? [],
  };
}

/** Anything that is not a whole number becomes NaN, which the validation points out. */
function toNumber(text: string): number | undefined {
  const digits = text.normalize("NFKC").replace(/[\s,]/g, "");
  if (!digits) return undefined;
  return /^\d+$/.test(digits) ? Number(digits) : Number.NaN;
}

function toRules(form: FormState): Record<SmartCollectionCondition, unknown> {
  const values = (text: string) => text.split(SEPARATOR);
  return {
    topicsAny: values(form.topicsAny),
    topicsAll: values(form.topicsAll),
    languagesIn: values(form.languagesIn),
    languagesExclude: values(form.languagesExclude),
    tagsAny: values(form.tagsAny),
    listsAny: form.listsAny,
    licenseGroups: form.licenseGroups,
    archived: fromChoice(form.archived),
    hasNote: fromChoice(form.hasNote),
    kept: fromChoice(form.kept),
    minStars: toNumber(form.minStars),
    maxStars: toNumber(form.maxStars),
    pushedWithinDays: toNumber(form.pushedWithinDays),
  };
}

/** The most used values of the library, offered while typing. */
function commonValues(lists: Iterable<readonly string[] | undefined>): string[] {
  const counts = new Map<string, number>();
  for (const list of lists) {
    for (const value of list ?? []) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, MAX_SUGGESTIONS)
    .map(([value]) => value);
}

/** Completes the last value of a comma-separated text; a datalist only knows whole texts. */
function completions(text: string, known: readonly string[]): string[] {
  const parts = text.split(SEPARATOR);
  parts.pop();
  const typed = parts.map((part) => part.trim()).filter(Boolean);
  const used = new Set(typed.map((part) => part.toLowerCase()));
  return known
    .filter((value) => !used.has(value.toLowerCase()))
    .map((value) => [...typed, value].join(", "));
}

export interface SmartCollectionDialogProps {
  tr: Translate;
  locale: SupportedLocale;
  /** The collection being edited; a new one otherwise. */
  collection?: SmartCollection;
  /** Names of the other smart collections. */
  takenNames: readonly string[];
  /** The whole library, whatever the list on screen shows. */
  entries: readonly LibraryEntry[];
  /** The lists the user fills by hand. */
  lists: readonly StarCollection[];
  /** Returns false when there is no room for another one. */
  onSave: (draft: SmartCollectionDraft) => boolean;
  onClose: () => void;
}

/** Builds the rules of one Smart Collection and shows what they match while they are typed. */
export function SmartCollectionDialog({
  tr,
  locale,
  collection,
  takenNames,
  entries,
  lists,
  onSave,
  onClose,
}: SmartCollectionDialogProps) {
  const t = SMART_COLLECTION_STRINGS[locale];
  const copy = getSmartCollectionCopy(locale);
  const number = (value: number) => value.toLocaleString(locale);
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(collection?.name ?? "");
  const [form, setForm] = useState(() => toForm(collection?.rules));
  const [nameError, setNameError] = useState(false);
  /** Problem of the form as a whole, shown after an attempt to save. */
  const [formError, setFormError] = useState("");
  const [now] = useState(() => Date.now());

  const { issues } = useMemo(() => validateSmartCollectionRules(toRules(form)), [form]);
  // Looking at every repository may lag behind the typing in a large library.
  const settled = useDeferredValue(form);
  const result = useMemo(
    () => evaluateSmartCollection(toRules(settled), entries, { now }),
    [entries, now, settled],
  );
  const suggestions = useMemo(() => {
    const topics = commonValues(entries.map((entry) => entry.topics));
    const languages = commonValues(entries.map(({ language }) => (language ? [language] : [])));
    return {
      topicsAny: topics,
      topicsAll: topics,
      languagesIn: languages,
      languagesExclude: languages,
      tagsAny: commonValues(entries.map((entry) => entry.tags)),
    };
  }, [entries]);
  /** A list that was deleted since stays in sight, so it can be taken out of the rules. */
  const listNames = useMemo(() => {
    const names = new Map(lists.map((list) => [list.name.trim().toLowerCase(), list.name]));
    for (const kept of collection?.rules.listsAny ?? []) {
      if (!names.has(kept.toLowerCase())) names.set(kept.toLowerCase(), kept);
    }
    return [...names];
  }, [collection, lists]);

  const change = (patch: Partial<FormState>) => {
    setFormError("");
    setForm((current) => ({ ...current, ...patch }));
  };
  const issueOf = (condition: SmartCollectionCondition) =>
    issues.find((issue) => issue.condition === condition);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const cleanName = cleanSmartCollectionName(name);
    const badName =
      !cleanName || takenNames.some((taken) => taken.toLowerCase() === cleanName.toLowerCase());
    setNameError(badName);
    const checked = validateSmartCollectionRules(toRules(form));
    if (!checked.ok) {
      // Problems without a field of their own to stand below.
      const general = checked.issues.find(
        ({ condition }) => !condition || condition === "listsAny" || condition === "licenseGroups",
      );
      setFormError(general ? copy.issue[general.code] : "");
    }
    if (badName || !checked.ok) {
      const invalid = badName
        ? `${id}-name`
        : `${id}-${checked.issues.find((issue) => issue.condition)?.condition ?? "topicsAny"}`;
      document.getElementById(invalid)?.focus();
      return;
    }
    if (!onSave({ name: cleanName, rules: checked.rules })) setFormError(t.limit);
  };

  const field = (
    condition: TextCondition | NumberCondition | ChoiceCondition,
    control: (props: {
      id: string;
      "aria-invalid": boolean;
      "aria-describedby": string | undefined;
    }) => ReactNode,
  ) => {
    const issue = issueOf(condition);
    const fieldId = `${id}-${condition}`;
    return (
      <div className="min-w-0">
        <label htmlFor={fieldId} className={LABEL_CLASS}>
          {copy.condition[condition]}
        </label>
        {control({
          id: fieldId,
          "aria-invalid": issue !== undefined,
          "aria-describedby": issue && `${fieldId}-error`,
        })}
        {issue && (
          <p id={`${fieldId}-error`} className="m-0 mt-1 text-[12px] text-[var(--status-danger)]">
            {copy.issue[issue.code]}
          </p>
        )}
      </div>
    );
  };
  const textField = (condition: TextCondition) =>
    field(condition, (props) => (
      <>
        <input
          {...props}
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          list={`${id}-${condition}-list`}
          value={form[condition]}
          onChange={(event) => change({ [condition]: event.target.value })}
          data-testid={`smart-collection-${condition}`}
          className={FIELD_CLASS}
        />
        <datalist id={`${id}-${condition}-list`}>
          {completions(form[condition], suggestions[condition]).map((value) => (
            <option key={value} value={value} />
          ))}
        </datalist>
      </>
    ));
  const numberField = (condition: NumberCondition, placeholder: string) =>
    field(condition, (props) => (
      <input
        {...props}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder={placeholder}
        value={form[condition]}
        onChange={(event) => change({ [condition]: event.target.value })}
        data-testid={`smart-collection-${condition}`}
        className={`${FIELD_CLASS} tabular`}
      />
    ));
  const choiceField = (condition: ChoiceCondition, yes: string, no: string) =>
    field(condition, (props) => (
      <SelectField
        {...props}
        value={form[condition]}
        onChange={(event) => change({ [condition]: event.target.value as Choice })}
        data-testid={`smart-collection-${condition}`}
        className="h-8 py-0 text-[13px] [@media(hover:none)]:h-11 [@media(hover:none)]:text-[16px]"
      >
        <option value="">{t.any}</option>
        <option value="yes">{yes}</option>
        <option value="no">{no}</option>
      </SelectField>
    ));
  const section = (key: string, title: string, children: ReactNode) => (
    <div role="group" aria-labelledby={`${id}-${key}`} className="mt-5">
      <h3 id={`${id}-${key}`} className={SECTION_CLASS}>
        {title}
      </h3>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </div>
  );
  const checks = <T extends string>(
    condition: "licenseGroups" | "listsAny",
    options: ReadonlyArray<{ value: T; label: string; checked: boolean }>,
    onToggle: (value: T, checked: boolean) => void,
  ) => (
    <fieldset className="m-0 min-w-0 border-0 p-0 sm:col-span-2">
      <legend className={`${LABEL_CLASS} p-0`}>{copy.condition[condition]}</legend>
      <div className="flex max-h-[132px] flex-wrap gap-x-4 overflow-y-auto">
        {options.map(({ value, label, checked }) => (
          <label key={value} className={CHECK_CLASS}>
            <input
              type="checkbox"
              className="library-checkbox"
              checked={checked}
              onChange={(event) => onToggle(value, event.target.checked)}
              data-testid={`smart-collection-${condition}-${value}`}
            />
            <span className="min-w-0 break-words">{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );

  const valid = result.rules !== null;
  const status = valid
    ? describeSmartCollectionMatch(result, locale)
    : copy.issue[result.issues[0]?.code ?? "no_conditions"];
  const several = valid && Object.keys(result.rules ?? {}).length > 1;

  return (
    <LibraryDialog
      tr={tr}
      title={collection ? t.editTitle : t.createTitle}
      testId="smart-collection-dialog"
      maxWidth={860}
      onClose={onClose}
      footer={
        <>
          <p
            role="status"
            data-testid="smart-collection-status"
            className="m-0 mr-auto min-w-0 flex-1 basis-[180px] text-[12.5px] tabular text-[var(--ink-secondary)]"
          >
            {status}
          </p>
          <button type="button" onClick={onClose} className="btn-ghost [@media(hover:none)]:h-11">
            {tr("library.cancel")}
          </button>
          <button
            type="button"
            onClick={() => formRef.current?.requestSubmit()}
            data-testid="smart-collection-save"
            className="btn-primary [@media(hover:none)]:h-11"
          >
            {collection ? t.save : t.create}
          </button>
        </>
      }
    >
      <p className="m-0 mb-4 max-w-[70ch] leading-relaxed text-[var(--ink-secondary)]">{t.intro}</p>
      <div className="grid gap-x-7 gap-y-6 md:grid-cols-[minmax(0,1fr)_250px]">
        <form ref={formRef} noValidate onSubmit={submit} className="min-w-0">
          <label htmlFor={`${id}-name`} className={LABEL_CLASS}>
            {t.name}
          </label>
          <input
            id={`${id}-name`}
            type="text"
            autoComplete="off"
            maxLength={MAX_SMART_COLLECTION_NAME}
            placeholder={t.namePlaceholder}
            value={name}
            aria-invalid={nameError}
            aria-describedby={nameError ? `${id}-name-error` : undefined}
            onChange={(event) => {
              setNameError(false);
              setName(event.target.value);
            }}
            data-testid="smart-collection-name"
            className={FIELD_CLASS}
          />
          {nameError && (
            <p
              id={`${id}-name-error`}
              role="alert"
              className="m-0 mt-1 text-[12px] text-[var(--status-danger)]"
            >
              {t.nameInvalid}
            </p>
          )}
          <p className="m-0 mt-4 text-[12px] leading-[1.5] text-[var(--ink-muted)]">{t.valuesHint}</p>
          {formError && (
            <p role="alert" className="m-0 mt-2 text-[12.5px] text-[var(--status-danger)]">
              {formError}
            </p>
          )}
          {section(
            "about",
            t.about,
            <>
              {textField("topicsAny")}
              {textField("topicsAll")}
              {textField("languagesIn")}
              {textField("languagesExclude")}
              {checks(
                "licenseGroups",
                SMART_COLLECTION_LICENSE_GROUPS.map((group) => ({
                  value: group,
                  label: copy.licenseGroup[group],
                  checked: form.licenseGroups.includes(group),
                })),
                (group, checked) =>
                  change({
                    licenseGroups: checked
                      ? [...form.licenseGroups, group]
                      : form.licenseGroups.filter((known) => known !== group),
                  }),
              )}
            </>,
          )}
          {section(
            "health",
            t.health,
            <>
              {numberField("minStars", t.starsUnit)}
              {numberField("maxStars", t.starsUnit)}
              {numberField("pushedWithinDays", t.daysUnit)}
              {choiceField("archived", copy.archived, copy.notArchived)}
            </>,
          )}
          {section(
            "mine",
            t.mine,
            <>
              {choiceField("hasNote", copy.withNote, copy.withoutNote)}
              {choiceField("kept", copy.kept, copy.notKept)}
              <div className="min-w-0 sm:col-span-2">{textField("tagsAny")}</div>
              {listNames.length > 0 ? (
                checks(
                  "listsAny",
                  listNames.map(([key, label]) => ({
                    value: key,
                    label,
                    checked: form.listsAny.some((list) => list.toLowerCase() === key),
                  })),
                  (key, checked) => {
                    const others = form.listsAny.filter((list) => list.toLowerCase() !== key);
                    const label = listNames.find(([known]) => known === key)?.[1] ?? key;
                    change({ listsAny: checked ? [...others, label] : others });
                  },
                )
              ) : (
                <p className="m-0 text-[12px] text-[var(--ink-muted)] sm:col-span-2">{t.noLists}</p>
              )}
            </>,
          )}
          {/* Lets Enter submit from every field; the visible button is in the footer. */}
          <button type="submit" hidden tabIndex={-1} />
        </form>

        <section
          aria-labelledby={`${id}-preview`}
          data-testid="smart-collection-preview"
          className="min-w-0 self-start rounded-[var(--radius-md)] bg-[var(--surface-active)] px-4 py-3 md:sticky md:top-0"
        >
          <h3 id={`${id}-preview`} className={SECTION_CLASS}>
            {t.preview}
          </h3>
          {valid && result.matchCount > 0 && (
            <ul className="m-0 list-none p-0">
              {result.preview.map(({ fullName, language }) => (
                <li key={fullName} className="py-1 leading-[1.4]">
                  <span className="block break-words font-medium">{fullName}</span>
                  {language && (
                    <span className="block text-[12px] text-[var(--ink-secondary)]">{language}</span>
                  )}
                </li>
              ))}
              {result.matchCount > result.preview.length && (
                <li className="py-1 text-[12px] tabular text-[var(--ink-secondary)]">
                  {t.more(number(result.matchCount - result.preview.length))}
                </li>
              )}
            </ul>
          )}
          {(!valid || result.matchCount === 0) && (
            <p className="m-0 text-[12.5px] leading-[1.5] text-[var(--ink-secondary)]">
              {valid ? t.noMatch : status}
            </p>
          )}
          {result.reasons.length > 0 && (
            <>
              <h4 className="m-0 mt-3 text-[12px] font-medium text-[var(--ink)]">{t.leftOut}</h4>
              <ul
                data-testid="smart-collection-reasons"
                className="m-0 mt-1 list-none p-0 text-[12px] leading-[1.5] tabular text-[var(--ink-secondary)]"
              >
                {result.reasons.slice(0, MAX_REASONS).map(({ condition, missed, onlyMiss, noData }) => (
                  <li key={condition} className="py-0.5">
                    {t.reason(
                      copy.condition[condition],
                      number(missed),
                      several && onlyMiss > 0 ? number(onlyMiss) : null,
                    )}
                    {noData > 0 && ` · ${t.noData(number(noData))}`}
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="m-0 mt-3 text-[12px] leading-[1.5] text-[var(--ink-secondary)]">{t.stored}</p>
        </section>
      </div>
    </LibraryDialog>
  );
}
