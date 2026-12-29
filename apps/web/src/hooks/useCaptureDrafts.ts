import { useLayoutEffect, useRef, useState } from "react";
import type { QuickCaptureDraft } from "../components/QuickCaptureModal";

interface CaptureSession {
  id: number;
  /** Replaced by the store with every credential. It says nothing about the credential itself. */
  credential: unknown;
  /** The profile the data belongs to; null until the saved state is loaded. */
  owner: string | null;
}

/**
 * What Quick Capture holds between two openings: the text another app shared, and the draft that
 * "back" left behind. In memory only.
 *
 * Both belong to one session of the account. Signing in or out, another token or another profile
 * ends it, whoever it is: a name alone does not tell two accounts apart. The form is remounted by
 * `key`, and callbacks of an earlier session neither save nor bring anything back.
 */
export function useCaptureDrafts(credential: unknown, owner: string | null) {
  const [session, setSession] = useState<CaptureSession>({ id: 0, credential, owner });
  const [shared, setShared] = useState({ text: "", serial: 0 });
  const [kept, setKept] = useState<QuickCaptureDraft | null>(null);
  if (session.credential !== credential || session.owner !== owner) {
    // Loading the saved state is not a change of the account: a text may be shared before it.
    const ended = session.credential !== credential || session.owner !== null;
    setSession({ id: ended ? session.id + 1 : session.id, credential, owner });
    if (ended) {
      setShared((previous) => ({ ...previous, text: "" }));
      setKept(null);
    }
  }

  const live = useRef(session.id);
  useLayoutEffect(() => {
    live.current = session.id;
  }, [session.id]);
  const isCurrent = () => live.current === session.id;

  return {
    key: `${session.id}:${shared.serial}`,
    initialDraft: shared.text ? { text: shared.text } : (kept ?? undefined),
    isCurrent,
    /** False when the text was sent to an earlier session. */
    share: (text: string): boolean => {
      if (!isCurrent()) return false;
      setShared((previous) => ({ text, serial: previous.serial + 1 }));
      return true;
    },
    /** Call when the form closes, with what is to be kept. */
    close: (draft: QuickCaptureDraft | null): void => {
      // A shared text that was added or cancelled is not the end of a draft from before it.
      if (draft || !shared.text) setKept(draft);
      setShared((previous) => ({ ...previous, text: "" }));
    },
  };
}
