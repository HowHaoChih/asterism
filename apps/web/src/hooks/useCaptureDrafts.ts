import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { QuickCaptureDraft } from "../components/QuickCaptureModal";

/** Drafts of Quick Capture that were neither added nor discarded, oldest first. */
interface CaptureDrafts {
  /** Counts the accounts. */
  session: number;
  /** Replaced by the store with every credential. It says nothing about the credential itself. */
  credential: unknown;
  /** The profile the data belongs to; null until the saved state is loaded. */
  owner: string | null;
  list: ReadonlyArray<{ id: number; draft: QuickCaptureDraft }>;
  /** What the form shows, or will show when it opens. Not in the list while it is a new one. */
  active: number;
  /** Never used twice, so that a form is never mistaken for a later one. */
  nextId: number;
}

/** The input of the open form. Its draft is null while there is no text. */
interface OpenForm {
  id: number;
  draft: QuickCaptureDraft | null;
}

/** Puts back what the form holds: in its place, at the end when it is new, or nowhere. */
function withInput(state: CaptureDrafts, form: OpenForm | null): CaptureDrafts {
  if (!form) return state;
  const { id, draft } = form;
  const list = !draft
    ? state.list.filter((entry) => entry.id !== id)
    : state.list.some((entry) => entry.id === id)
      ? state.list.map((entry) => (entry.id === id ? { id, draft } : entry))
      : [...state.list, { id, draft }];
  return { ...state, list };
}

/**
 * What Quick Capture holds between two openings: every text another app shared, and every draft
 * that "back" left behind or that a share interrupted. Each keeps its own input until it is added
 * or cancelled; two are never put together. In memory only.
 *
 * They belong to one session of the account. Signing in or out, another token or another profile
 * ends it, whoever it is: a name alone does not tell two accounts apart. The form is remounted by
 * `key`, and callbacks of an earlier form neither save nor close anything.
 */
export function useCaptureDrafts(credential: unknown, owner: string | null) {
  const [state, setState] = useState<CaptureDrafts>({
    session: 0,
    credential,
    owner,
    list: [],
    active: 0,
    nextId: 1,
  });
  if (state.credential !== credential || state.owner !== owner) {
    // Loading the saved state is not a change of the account: a text may be shared before it.
    const ended = state.credential !== credential || state.owner !== null;
    setState({
      ...state,
      credential,
      owner,
      ...(ended && { session: state.session + 1, list: [], active: state.nextId, nextId: state.nextId + 1 }),
    });
  }
  const { session, active, list } = state;

  const live = useRef({ session, active });
  useLayoutEffect(() => {
    live.current = { session, active };
  }, [session, active]);
  /** Written by the form after every change. */
  const input: RefObject<QuickCaptureDraft | null | undefined> = useRef(undefined);
  const openForm = (): OpenForm | null =>
    input.current === undefined ? null : { id: live.current.active, draft: input.current };

  return {
    key: active,
    input,
    initialDraft: list.find(({ id }) => id === active)?.draft,
    others: list.filter(({ id }) => id !== active).map(({ id, draft }) => ({ id, text: draft.text })),
    /** False once another draft or account took the place of the form this was given to. */
    isCurrent: () => live.current.active === active,
    /** False when the text was sent to an earlier account. */
    share: (text: string): boolean => {
      if (live.current.session !== session) return false;
      const form = openForm();
      setState((previous) => {
        const next = withInput(previous, form);
        const same = next.list.find(({ draft }) => draft.text === text);
        if (same) return { ...next, active: same.id };
        const id = next.nextId;
        return { ...next, list: [...next.list, { id, draft: { text } }], active: id, nextId: id + 1 };
      });
      return true;
    },
    /** Shows another draft in place of the one in the form. */
    open: (id: number): void => {
      const form = openForm();
      setState((previous) => {
        const next = withInput(previous, form);
        return next.list.some((entry) => entry.id === id) ? { ...next, active: id } : previous;
      });
    },
    /** Call when the form closes, with what is to be kept of it. The others stay as they are. */
    close: (draft: QuickCaptureDraft | null): void =>
      setState((previous) => {
        const next = withInput(previous, { id: active, draft });
        if (draft) return next;
        const last = next.list.at(-1);
        return last
          ? { ...next, active: last.id }
          : { ...next, active: next.nextId, nextId: next.nextId + 1 };
      }),
  };
}
