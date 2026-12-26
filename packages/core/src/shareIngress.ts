export interface SharePayload { title?: string; text?: string; url?: string }
export const MAX_SHARE_LENGTH = 16000;
/** Clean untrusted shared text, preserving prose and removing repeated web URLs. */
export function normalizeSharePayload(payload: SharePayload): string {
  const seen = new Set<string>();
  return [payload.title, payload.text, payload.url].map((part) => {
    if (typeof part !== "string") return "";
    return part.slice(0, MAX_SHARE_LENGTH)
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "")
      .replace(/\b(?:javascript|data|file|vbscript):[^\s]*/gi, "")
      .replace(/\bhttps?:\/\/[^\s<>"']+/gi, (url) => {
        if (seen.has(url)) return "";
        seen.add(url);
        return url;
      }).trim();
  }).filter(Boolean).join("\n").slice(0, MAX_SHARE_LENGTH).trim();
}
