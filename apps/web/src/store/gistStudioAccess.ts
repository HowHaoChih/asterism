/**
 * What the Gist sync studio needs from the running store. The studio loads on demand from Settings;
 * registering here spares the app shell a set of props for a dialog that is rarely open.
 */
import type { Dispatch, SetStateAction } from "react";
import type { AsterismState, GistSyncHttpPort } from "@asterism/core";
import type { GistSyncActionResult } from "./useStarManager";

export interface GistStudioAccess {
  /** Reads bypass the HTTP cache. */
  http: GistSyncHttpPort;
  /** Empty when the local bridge or the desktop shell adds the token itself. */
  token: string;
  hasAuth: boolean;
  getState: () => AsterismState;
  setState: Dispatch<SetStateAction<AsterismState>>;
  /** Changes when the data is reset or replaced; results from before are then discarded. */
  getGeneration: () => number;
  /** One gist request chain at a time, shared by manual and background sync. */
  runExclusive: <T>(
    direction: "push" | "pull",
    task: (generation: number) => Promise<T>,
  ) => Promise<T | Extract<GistSyncActionResult, { ok: false }>>;
}

let access: GistStudioAccess | null = null;

/** Called by the store. Returns a function that unregisters it. */
export function registerGistStudio(next: GistStudioAccess): () => void {
  access = next;
  return () => {
    if (access === next) access = null;
  };
}

export function getGistStudioAccess(): GistStudioAccess | null {
  return access;
}
