// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shareOrCopyText, shareOrDownloadFile } from "./mobileShare";

describe("mobile sharing", () => {
  const share = vi.fn();
  const canShare = vi.fn();
  const writeText = vi.fn();
  const createObjectURL = vi.fn(() => "blob:test-export");
  const file = {
    blob: new Blob(["backup"], { type: "application/json" }),
    filename: "backup.json",
    urlApi: { createObjectURL, revokeObjectURL: vi.fn() },
    schedule: (cleanup: () => void) => cleanup(),
  };

  beforeEach(() => {
    vi.resetAllMocks();
    createObjectURL.mockReturnValue("blob:test-export");
    document.documentElement.dataset.platform = "android";
    vi.stubGlobal("navigator", { userAgent: "Desktop Chrome", share, canShare, clipboard: { writeText } });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  afterEach(() => {
    delete document.documentElement.dataset.platform;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("checks the actual file and shares it without downloading", async () => {
    canShare.mockReturnValue(true);
    await expect(shareOrDownloadFile(file)).resolves.toBe("shared");
    const payload = canShare.mock.calls[0][0] as ShareData;
    expect(payload.files?.[0]).toMatchObject({ name: "backup.json", type: "application/json" });
    expect(share).toHaveBeenCalledWith(payload);
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("never copies or downloads after the system share is cancelled", async () => {
    canShare.mockReturnValue(true);
    share.mockRejectedValue(new DOMException("Dismissed", "AbortError"));
    await expect(shareOrCopyText("Weekly brief")).resolves.toBe("cancelled");
    await expect(shareOrDownloadFile(file)).resolves.toBe("cancelled");
    expect(writeText).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("falls back on unsupported files or a rejected share", async () => {
    canShare.mockReturnValue(false);
    await expect(shareOrDownloadFile(file)).resolves.toBe("downloaded");
    expect(share).not.toHaveBeenCalled();
    expect(createObjectURL).toHaveBeenCalledWith(file.blob);
    share.mockRejectedValue(new DOMException("Unavailable", "NotAllowedError"));
    await expect(shareOrCopyText("Weekly brief")).resolves.toBe("copied");
    expect(writeText).toHaveBeenCalledWith("Weekly brief");
  });

  it("keeps desktop copy and download even when Web Share is available there", async () => {
    delete document.documentElement.dataset.platform;
    await expect(shareOrDownloadFile(file)).resolves.toBe("downloaded");
    await expect(shareOrCopyText("Repo")).resolves.toBe("copied");
    expect(share).not.toHaveBeenCalled();
    expect(canShare).not.toHaveBeenCalled();
  });
});
