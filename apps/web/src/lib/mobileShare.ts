import { downloadBlob, type DownloadBlobOptions, type DownloadTextFileOptions } from "./download";
import { mobilePlatform } from "./platform";

type NativeShareResult = "shared" | "cancelled";

export function canShareOnMobile(): boolean {
  return mobilePlatform() !== null && typeof navigator !== "undefined" && typeof navigator.share === "function";
}

export function canShareFileOnMobile(): boolean {
  return canShareOnMobile() && typeof navigator.canShare === "function" && typeof File === "function";
}

async function tryShare(data: ShareData): Promise<NativeShareResult | undefined> {
  try {
    if (data.files && !navigator.canShare(data)) return;
    await navigator.share(data);
    return "shared";
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "AbortError") return "cancelled";
  }
}

export async function shareOrDownloadFile(
  options: DownloadBlobOptions,
): Promise<NativeShareResult | "downloaded"> {
  if (canShareFileOnMobile()) {
    const file = new File([options.blob], options.filename, { type: options.blob.type });
    const result = await tryShare({ files: [file] });
    if (result) return result;
  }
  downloadBlob(options);
  return "downloaded";
}

export function shareOrDownloadTextFile({ content, mimeType, ...options }: DownloadTextFileOptions) {
  return shareOrDownloadFile({
    ...options,
    blob: new Blob([content], { type: mimeType ?? "text/plain;charset=utf-8" }),
  });
}

export async function shareOrCopyText(
  text: string,
): Promise<NativeShareResult | "copied"> {
  if (canShareOnMobile()) {
    const result = await tryShare({ text });
    if (result) return result;
  }
  await navigator.clipboard.writeText(text);
  return "copied";
}
