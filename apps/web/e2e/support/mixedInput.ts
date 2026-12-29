import type { Browser, BrowserContext, Page, PlaywrightWorkerArgs } from "@playwright/test";

/**
 * Devices with a finger and a mouse. Neither Playwright nor DevTools can emulate what they answer
 * to `hover` and `pointer`, so a browser of its own is told by the settings behind those queries.
 */
export const MIXED_INPUT = {
  "a tablet with a mouse": "primaryPointerType=2,availablePointerTypes=6,primaryHoverType=2,availableHoverTypes=2",
  "a laptop with a touch screen": "primaryPointerType=4,availablePointerTypes=6,primaryHoverType=2,availableHoverTypes=2",
} as const;
export type MixedInput = keyof typeof MIXED_INPUT;

export interface MixedPage {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  /** Addresses of the pages opened besides the app. They are answered here and never requested. */
  opened: string[];
  /** A finger, whatever the main pointer is. */
  tap: (x: number, y: number) => Promise<void>;
}

export async function openMixed(
  playwright: PlaywrightWorkerArgs["playwright"],
  device: MixedInput,
  options: { baseURL: string; width: number; height?: number; locale?: string },
): Promise<MixedPage> {
  const browser = await playwright.chromium.launch({ args: [`--blink-settings=${MIXED_INPUT[device]}`] });
  const context = await browser.newContext({
    baseURL: options.baseURL,
    viewport: { width: options.width, height: options.height ?? 768 },
    locale: options.locale ?? "en",
  });
  await context.route("**/*", (route) => {
    const { hostname, pathname, protocol } = new URL(route.request().url());
    if (/^(data|blob|about):/.test(protocol)) return route.continue();
    if (hostname === "github.com" && route.request().isNavigationRequest()) return route.fulfill({ body: "mock" });
    if (hostname !== "127.0.0.1") return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
  const page = await context.newPage();
  const opened: string[] = [];
  context.on("page", (other) => {
    void other.waitForURL(/github/).then(() => opened.push(other.url()));
  });
  const session = await context.newCDPSession(page);
  const tap = async (x: number, y: number) => {
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  return { browser, context, page, opened, tap };
}
