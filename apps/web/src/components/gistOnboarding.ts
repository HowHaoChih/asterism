/**
 * Joins the two ends of setting up Gist sync, which sit in different sections of Settings: the
 * sign-in card hands over to the sync dialog, and the dialog sends an expired sign-in back.
 */
type OpenStudio = (previewId?: string) => void;
type SignIn = () => void;

let openStudio: OpenStudio | null = null;
let signIn: SignIn | null = null;

/** Called by the section that owns the dialog. Returns a function that unregisters it. */
export function registerGistStudioOpener(open: OpenStudio): () => void {
  openStudio = open;
  return () => {
    if (openStudio === open) openStudio = null;
  };
}

/** Opens the sync dialog, on the comparison with `previewId` when given. False without a dialog. */
export function openGistStudio(previewId?: string): boolean {
  openStudio?.(previewId);
  return openStudio !== null;
}

/** Called by the sign-in card while it can sign in. Returns a function that unregisters it. */
export function registerGistSignIn(start: SignIn): () => void {
  signIn = start;
  return () => {
    if (signIn === start) signIn = null;
  };
}

/** False where signing in needs a setup first, such as the proxy of the browser version. */
export const canSignInForGist = () => signIn !== null;

/** Starts signing in, with access to gists; the sync dialog opens again afterwards. */
export function signInForGist(): void {
  signIn?.();
}
