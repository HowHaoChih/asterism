/**
 * The step before the comparison: one state at a time, from signing in to the gist that was found.
 * The single main action of each state sits in the footer of the dialog.
 */
import { useId, useState, type RefObject } from "react";
import { CircleNotch, Cloud, CloudArrowUp, CloudCheck, Key, ShieldCheck, Warning } from "@phosphor-icons/react";
import {
  parseGistReference,
  type DiscoveredPrivateSyncGist,
  type GistSyncComparison,
  type SupportedLocale,
} from "@asterism/core";
import { BUTTON, CARD, FOCUS_RING, HINT } from "./gistDialogParts";
import type { GistOnboardingStrings } from "./gistOnboardingStrings";
import type { GistSyncStrings } from "./gistSyncStrings";

export type GistStartView =
  | "signIn"
  | "searching"
  | "comparing"
  | "one"
  | "many"
  | "none"
  | "unsure"
  | "foreign"
  | "failed";

const ICONS = {
  signIn: Key,
  searching: CircleNotch,
  comparing: CircleNotch,
  one: CloudCheck,
  many: Cloud,
  none: CloudArrowUp,
  unsure: Warning,
  foreign: Warning,
  failed: Warning,
} satisfies Record<GistStartView, typeof Key>;

export function GistStartState({
  view,
  title,
  hint,
  headingRef,
}: {
  view: GistStartView;
  title: string;
  hint?: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const Icon = ICONS[view];
  const waiting = view === "searching" || view === "comparing";
  const problem = view === "failed" || view === "foreign" || view === "unsure";
  return (
    <div className="flex items-start gap-3" data-testid="gist-sync-state" data-view={view}>
      <Icon
        size={22}
        weight={problem ? "fill" : "regular"}
        aria-hidden
        className={`mt-px shrink-0 ${waiting ? "animate-spin motion-reduce:animate-none" : ""}`}
        style={{ color: problem ? "var(--status-warn)" : "var(--accent)" }}
      />
      <div className="min-w-0 flex-1">
        <h3
          ref={headingRef}
          tabIndex={-1}
          className="m-0 text-[16px] font-semibold leading-[1.4] text-[var(--ink)] outline-none"
        >
          {title}
        </h3>
        {hint && <p className={`${HINT} mt-1 text-[13px]!`}>{hint}</p>}
      </div>
    </div>
  );
}

/** The gists of the account: a card for the only one, a choice when there are several. */
export function GistCandidates({
  s,
  locale,
  gists,
  selected,
  disabled,
  onSelect,
}: {
  s: GistOnboardingStrings;
  locale: SupportedLocale;
  gists: readonly DiscoveredPrivateSyncGist[];
  selected: string;
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  const name = useId();
  const details = (gist: DiscoveredPrivateSyncGist) => (
    <span className="min-w-0 flex-1 text-[13px] leading-[1.5]">
      <span className="block font-medium text-[var(--ink)]">
        {gist.updatedAt ? s.updated(new Date(gist.updatedAt).toLocaleString(locale)) : s.unknownTime}
      </span>
      {gist.description && (
        <span className="block text-[12.5px] text-[var(--ink-secondary)] [overflow-wrap:anywhere]">
          {gist.description}
        </span>
      )}
      <span className="block font-mono-code text-[12px] text-[var(--ink-muted)] [overflow-wrap:anywhere]">
        {gist.id}
      </span>
    </span>
  );
  if (gists.length === 1) {
    return (
      <div data-testid="gist-sync-candidate" className={`${CARD} flex px-3 py-3`}>
        {details(gists[0])}
      </div>
    );
  }
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0" disabled={disabled}>
      <legend className="sr-only">{s.foundMany}</legend>
      <div className="flex flex-col gap-2">
        {gists.map((gist) => (
          <label
            key={gist.id}
            data-testid="gist-sync-candidate"
            className="flex min-w-0 cursor-pointer items-start gap-2.5 rounded-[var(--radius-md)] border border-solid px-3 py-3"
            style={{
              borderColor: gist.id === selected ? "var(--accent)" : "var(--border)",
              background: gist.id === selected ? "var(--surface-active)" : undefined,
            }}
          >
            <input
              type="radio"
              name={name}
              value={gist.id}
              checked={gist.id === selected}
              onChange={() => onSelect(gist.id)}
              className={`m-0 mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)] ${FOCUS_RING}`}
            />
            {details(gist)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** What a new gist will hold, and what never goes into it. */
export function GistUploadContent({
  t,
  locale,
  content,
  privacy,
}: {
  t: GistSyncStrings;
  locale: SupportedLocale;
  content: GistSyncComparison;
  privacy: string;
}) {
  return (
    <section aria-label={t.included}>
      <dl
        data-testid="gist-sync-content"
        className={`${CARD} m-0 grid grid-cols-2 gap-x-6 gap-y-1 px-3 py-2.5 text-[12.5px] leading-[1.5]`}
      >
        {content.sections.map(({ section, localOnly }) => (
          <div key={section} data-section={section} className="flex min-w-0 justify-between gap-2">
            <dt className="min-w-0 text-[var(--ink-secondary)] [overflow-wrap:anywhere]">{t.sections[section]}</dt>
            <dd className="tabular m-0 text-[var(--ink)]">{localOnly.toLocaleString(locale)}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-2 flex items-start gap-2 text-[12px] leading-[1.6]">
        <ShieldCheck
          size={15}
          weight="fill"
          aria-hidden
          className="mt-0.5 shrink-0 text-[var(--status-ok)]"
        />
        <p data-testid="gist-sync-privacy" className="m-0 min-w-0 text-[var(--ink-secondary)]">
          {privacy}
        </p>
      </div>
    </section>
  );
}

/** For a gist the search does not list, such as one of another account that shared its address. */
export function GistReferenceForm({
  t,
  s,
  disabled,
  onCompare,
}: {
  t: GistSyncStrings;
  s: GistOnboardingStrings;
  disabled: boolean;
  onCompare: (gistId: string) => void;
}) {
  const id = useId();
  const [reference, setReference] = useState("");
  const [bad, setBad] = useState(false);
  const check = () => {
    const gistId = parseGistReference(reference);
    setBad(!gistId);
    if (gistId) onCompare(gistId);
  };
  return (
    <details data-testid="gist-sync-advanced">
      <summary
        className={`cursor-pointer py-1 text-[12.5px] text-[var(--ink-secondary)] [@media(hover:none)]:py-3 ${FOCUS_RING}`}
      >
        {s.advanced}
      </summary>
      <form
        className="m-0 mt-1"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled) check();
        }}
      >
        <label htmlFor={`${id}-reference`} className="block text-[12.5px] font-medium text-[var(--ink-secondary)]">
          {t.reference}
        </label>
        <div className="mt-1 flex flex-col gap-2 sm:flex-row">
          <input
            id={`${id}-reference`}
            type="text"
            data-testid="gist-sync-reference"
            value={reference}
            disabled={disabled}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-invalid={bad || undefined}
            aria-describedby={bad ? `${id}-problem` : undefined}
            onChange={(event) => {
              setReference(event.target.value);
              setBad(false);
            }}
            className="field-input h-9 w-full min-w-0 py-0 sm:flex-1 font-mono-code text-[12.5px] [@media(hover:none)]:h-11 [@media(hover:none)]:text-[16px]"
          />
          <button
            type="submit"
            data-testid="gist-sync-check"
            disabled={disabled}
            className={`btn-secondary shrink-0 ${BUTTON}`}
          >
            {t.check}
          </button>
        </div>
        <div role="alert">
          {bad && (
            <p
              id={`${id}-problem`}
              data-testid="gist-sync-bad-reference"
              className="m-0 mt-1.5 text-[12.5px] leading-[1.6] text-[var(--status-danger)]"
            >
              {t.invalidReference}
            </p>
          )}
        </div>
      </form>
    </details>
  );
}
