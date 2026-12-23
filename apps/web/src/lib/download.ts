export interface DownloadBlobOptions {
  /** File name proposed to the browser. */
  filename: string;
  blob: Blob;
  /** Injectable document (defaults to the ambient one). */
  doc?: Pick<Document, "createElement" | "body">;
  /** Injectable object-URL factory (defaults to the ambient `URL`). */
  urlApi?: Pick<typeof URL, "createObjectURL" | "revokeObjectURL">;
  /** Injectable scheduler used for the delayed revoke (defaults to `setTimeout`). */
  schedule?: (fn: () => void, ms: number) => unknown;
  /** Delay before the object URL is revoked and the anchor removed. */
  revokeDelayMs?: number;
}

export interface DownloadTextFileOptions extends Omit<DownloadBlobOptions, "blob"> {
  /** UTF-8 text payload. */
  content: string;
  /** Blob MIME type; defaults to plain text. */
  mimeType?: string;
}

/** Trigger a client-side text download. */
export function downloadTextFile({ content, mimeType, ...options }: DownloadTextFileOptions): void {
  downloadBlob({
    ...options,
    blob: new Blob([content], { type: mimeType ?? "text/plain;charset=utf-8" }),
  });
}

/**
 * Trigger a client-side download.
 *
 * The anchor is mounted in the DOM before it is clicked (Firefox/Safari need this
 * for programmatic clicks to start the download) and the object URL is revoked
 * only after a delay, so the browser has time to pick up the blob.
 */
export function downloadBlob(options: DownloadBlobOptions): void {
  const doc =
    options.doc ?? (typeof document === "undefined" ? undefined : (document as Document));
  if (!doc) return;
  const urlApi =
    options.urlApi ??
    (typeof URL === "undefined" ? undefined : (URL as Pick<typeof URL, "createObjectURL" | "revokeObjectURL">));
  if (!urlApi) return;

  const schedule =
    options.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms) as unknown);
  const revokeDelayMs = options.revokeDelayMs ?? 1000;
  const url = urlApi.createObjectURL(options.blob);

  const link = doc.createElement("a");
  link.href = url;
  link.download = options.filename;
  link.rel = "noopener";
  link.style.display = "none";
  doc.body.appendChild(link);
  link.click();

  schedule(() => {
    urlApi.revokeObjectURL(url);
    link.remove();
  }, revokeDelayMs);
}
