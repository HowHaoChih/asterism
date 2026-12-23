// @vitest-environment happy-dom
/**
 * The README reader is rendered from text that a repository owner controls, so every test here
 * is also a security test: nothing in the source may become markup, a link, or a network call.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { MarkdownReader, MAX_MARKDOWN_CHARS } from "../src/components/MarkdownReader";

/** Reads the component source so the test can assert on what it must never contain. */
function readComponentSource(): string {
  const here = import.meta.url;
  const candidates: string[] = [];
  if (here.startsWith("file:")) {
    candidates.push(fileURLToPath(new URL("../src/components/MarkdownReader.tsx", here)));
  }
  candidates.push(resolve(process.cwd(), "src/components/MarkdownReader.tsx"));
  candidates.push(resolve(process.cwd(), "apps/web/src/components/MarkdownReader.tsx"));
  for (const candidate of candidates) {
    if (existsSync(candidate)) return readFileSync(candidate, "utf8");
  }
  throw new Error("MarkdownReader source not found");
}

const TICK = String.fromCharCode(96);
const FENCE = TICK.repeat(3);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubClipboard(writeText: (text: string) => Promise<void> = async () => undefined) {
  const spy = vi.fn(writeText);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: spy } });
  return spy;
}

describe("MarkdownReader block syntax", () => {
  it("renders the four heading levels", () => {
    const { container } = render(
      <MarkdownReader markdown={"# One\n\n## Two\n\n### Three\n\n#### Four"} />,
    );
    expect(container.querySelector("h1")?.textContent).toBe("One");
    expect(container.querySelector("h2")?.textContent).toBe("Two");
    expect(container.querySelector("h3")?.textContent).toBe("Three");
    expect(container.querySelector("h4")?.textContent).toBe("Four");
    expect(container.querySelector("h5")).toBeNull();
  });

  it("renders a paragraph and keeps wrapped lines in one block", () => {
    const { container } = render(<MarkdownReader markdown={"First line\nsecond line"} />);
    const paragraphs = container.querySelectorAll("p");
    expect(paragraphs).toHaveLength(1);
    expect(paragraphs[0].textContent).toContain("First line");
    expect(paragraphs[0].textContent).toContain("second line");
  });

  it("renders unordered and ordered lists", () => {
    const { container } = render(
      <MarkdownReader markdown={"- alpha\n- beta\n\n1. first\n2. second"} />,
    );
    const unordered = container.querySelectorAll("ul");
    const ordered = container.querySelectorAll("ol");
    expect(unordered).toHaveLength(1);
    expect(ordered).toHaveLength(1);
    expect(unordered[0].querySelectorAll("li")).toHaveLength(2);
    expect(ordered[0].querySelectorAll("li")).toHaveLength(2);
    expect(unordered[0].textContent).toContain("alpha");
    expect(ordered[0].textContent).toContain("second");
  });

  it("renders a blockquote", () => {
    const { container } = render(<MarkdownReader markdown={"> a quoted line"} />);
    const quote = container.querySelector("blockquote");
    expect(quote?.textContent).toContain("a quoted line");
  });

  it("renders a horizontal rule", () => {
    const { container } = render(<MarkdownReader markdown={"above\n\n---\n\nbelow"} />);
    expect(container.querySelectorAll("hr")).toHaveLength(1);
  });

  it("renders a simple table with headers and rows", () => {
    const { container } = render(
      <MarkdownReader markdown={"| Name | Stars |\n| --- | --- |\n| asterism | 42 |"} />,
    );
    const headers = Array.from(container.querySelectorAll("th")).map((cell) => cell.textContent);
    const cells = Array.from(container.querySelectorAll("td")).map((cell) => cell.textContent);
    expect(headers).toEqual(["Name", "Stars"]);
    expect(cells).toEqual(["asterism", "42"]);
  });

  it("renders a fenced code block with a language badge and the code verbatim", () => {
    const { container } = render(
      <MarkdownReader markdown={FENCE + "ts\nconst a: number = 1;\n" + FENCE} />,
    );
    const code = container.querySelector("pre code");
    expect(code?.textContent).toBe("const a: number = 1;");
    expect(container.textContent).toContain("ts");
  });

  it("copies the code block with one click and confirms it", async () => {
    const writeText = stubClipboard();
    const { container } = render(
      <MarkdownReader markdown={FENCE + "sh\nnpm install\n" + FENCE} />,
    );
    const button = container.querySelector("button");
    expect(button?.textContent).toBe("Copy");
    fireEvent.click(button as HTMLButtonElement);
    await waitFor(() => expect(container.querySelector("button")?.textContent).toBe("Copied"));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith("npm install");
  });

  it("keeps the code block scrollable and keyboard focusable", () => {
    const { container } = render(
      <MarkdownReader markdown={FENCE + "\nconst value = 1;\n" + FENCE} />,
    );
    const pre = container.querySelector("pre");
    expect(pre?.getAttribute("tabindex")).toBe("0");
    expect(pre?.className).toContain("overflow-x-auto");
  });

  it("keeps a table horizontally scrollable instead of overflowing the page", () => {
    const { container } = render(
      <MarkdownReader markdown={"| A | B |\n| --- | --- |\n| 1 | 2 |"} />,
    );
    const wrapper = container.querySelector("table")?.parentElement;
    expect(wrapper?.getAttribute("tabindex")).toBe("0");
    expect(wrapper?.className).toContain("overflow-x-auto");
  });
});

describe("MarkdownReader inline syntax", () => {
  it("renders inline code, bold and italic", () => {
    const { container } = render(
      <MarkdownReader markdown={TICK + "code" + TICK + " **bold** *italic*"} />,
    );
    expect(container.querySelector("code")?.textContent).toBe("code");
    expect(container.querySelector("strong")?.textContent).toBe("bold");
    expect(container.querySelector("em")?.textContent).toBe("italic");
  });

  it("opens safe links in a new tab without leaking the opener", () => {
    const { container } = render(
      <MarkdownReader markdown={"[docs](https://example.com/guide)"} />,
    );
    const anchor = container.querySelector("a");
    expect(anchor?.getAttribute("href")).toBe("https://example.com/guide");
    expect(anchor?.getAttribute("target")).toBe("_blank");
    expect(anchor?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(anchor?.textContent).toBe("docs");
  });

  it("accepts http and an upper case scheme, and only those", () => {
    const { container } = render(
      <MarkdownReader markdown={"[a](http://example.com) [b](HTTPS://EXAMPLE.COM/x)"} />,
    );
    const hrefs = Array.from(container.querySelectorAll("a")).map((anchor) =>
      anchor.getAttribute("href"),
    );
    expect(hrefs).toEqual(["http://example.com", "HTTPS://EXAMPLE.COM/x"]);
    cleanup();
  });
});

describe("MarkdownReader XSS hardening", () => {
  it("never injects HTML through the DOM", () => {
    const { container } = render(
      <MarkdownReader markdown={"<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>"} />,
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.innerHTML).not.toContain("onerror");
    expect(container.innerHTML).not.toContain("alert(1)");
    cleanup();
    const framed = render(
      <MarkdownReader markdown={'<iframe src="https://evil.example"></iframe>'} />,
    );
    expect(framed.container.querySelector("iframe")).toBeNull();
    expect(framed.container.textContent).not.toContain("evil.example");
  });

  it("degrades a javascript link to plain text", () => {
    const { container } = render(
      <MarkdownReader markdown={"[click](javascript:alert(1))"} />,
    );
    expect(container.querySelector("a")).toBeNull();
    expect(container.innerHTML).not.toContain("javascript:");
    expect(container.textContent).toContain("click");
  });

  it("degrades data, vbscript and file links to plain text", () => {
    const payloads = [
      "[x](data:text/html,<script>alert(1)</script>)",
      "[x](vbscript:msgbox(1))",
      "[x](file:///C:/Windows/system.ini)",
      "[x](/relative/path)",
    ];
    for (const payload of payloads) {
      const { container } = render(<MarkdownReader markdown={payload} />);
      expect(container.querySelector("a")).toBeNull();
      expect(container.innerHTML).not.toContain("data:");
      expect(container.innerHTML).not.toContain("vbscript:");
      expect(container.innerHTML).not.toContain("file:");
      cleanup();
    }
    const { container } = render(
      <MarkdownReader markdown={"[x](https://example.com/\njavascript:alert(1))"} />,
    );
    expect(container.querySelector("a")).toBeNull();
  });
});

describe("MarkdownReader robustness", () => {
  it("truncates a very long document and leaves one at the limit untouched", () => {
    const long = render(<MarkdownReader markdown={"a".repeat(50_000)} />);
    expect((long.container.textContent ?? "").length).toBeLessThan(50_000);
    expect(long.container.textContent).toContain("truncated");
    cleanup();
    const atLimit = render(
      <MarkdownReader markdown={"b".repeat(MAX_MARKDOWN_CHARS)} />,
    );
    expect(atLimit.container.textContent).not.toContain("truncated");
    expect((atLimit.container.textContent ?? "").length).toBe(MAX_MARKDOWN_CHARS);
  });

  it("renders an unclosed fence as a code block instead of losing it", () => {
    const { container } = render(
      <MarkdownReader markdown={FENCE + "ts\nconst a = 1;"} />,
    );
    expect(container.querySelector("pre code")?.textContent).toBe("const a = 1;");
  });

  it("parses a pathological input in linear time", () => {
    const payload = "[".repeat(20_000) + "*".repeat(20_000);
    const started = Date.now();
    const { container } = render(<MarkdownReader markdown={payload} />);
    const elapsed = Date.now() - started;
    expect(container.textContent).toBeTruthy();
    expect(elapsed).toBeLessThan(1000);
  });

  it("never reaches for innerHTML or eval", () => {
    const source = readComponentSource();
    expect(source).not.toContain("dangerouslySetInnerHTML");
    expect(source).not.toContain("innerHTML");
    expect(source).not.toContain("eval(");
    expect(source).not.toContain("document.write");
  });
});
